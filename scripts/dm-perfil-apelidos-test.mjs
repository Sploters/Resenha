// Perfil da DM: amigos e servidores em comum numa linha só (sem quebrar nem cortar, os dois clicáveis) e o balão "Também
// conhecido como" no nome do topo: 0, 1 e vários apelidos; o mesmo apelido em 2 servidores = 1 linha com 2 ícones;
// apelido de servidor que não é em comum não sai nem na resposta do servidor; mouse, teclado e toque no celular.
// Uso: node scripts/dm-perfil-apelidos-test.mjs   (capturas em .testshots/dm-perfil; BROWSER=caminho do Chrome/Edge)
// tempo-ci: 35
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { rmRetry } from './rmretry.mjs';
const PORT = 3467, BASE = `http://localhost:${PORT}`, OUT = '.testshots/dm-perfil', DIR = './.testdata-dm-perfil';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
rmRetry(DIR); fs.mkdirSync(OUT, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DIR, RTC_PORT: '41467', RTC_IPS: '127.0.0.1' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id, name: n }; };
const friends = async (X, Y) => { await call(X.tok, 'POST', '/relationships', { username: Y.name }); await call(Y.tok, 'PUT', '/relationships/' + X.id, {}); };
const guildWith = async (owner, name, ...who) => { const g = await call(owner.tok, 'POST', '/guilds', { name }), code = (await call(owner.tok, 'POST', `/guilds/${g.id}/invites`)).code; for (const w of who) await call(w.tok, 'POST', '/invites/' + code); return g; };
const nick = (X, g, n) => call(X.tok, 'PATCH', `/guilds/${g.id}/members/me`, { nickname: n });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const A = await reg('ana'), B = await reg('beto'), C = await reg('caio'), D = await reg('duda'), E = await reg('eva');
  for (const X of [B, C, D]) await friends(A, X);
  await friends(B, C); await friends(B, D); // 2 amigos em comum entre ana e beto
  const g1 = await guildWith(A, 'Alfa', B, C, D), g2 = await guildWith(A, 'Beta', B), g3 = await guildWith(A, 'Gama', B);
  const g4 = await guildWith(E, 'Secreto', B); // a ana não está aqui
  await nick(B, g1, 'Betão'); await nick(B, g2, 'Betão'); await nick(B, g3, 'B-Rex'); await nick(B, g4, 'Segredo');
  await nick(C, g1, 'Caião');
  await nick(D, g1, 'duda'); // igual ao nome: não é "outro nome"
  const dmB = await call(A.tok, 'POST', '/dms', { user_id: B.id }), dmC = await call(A.tok, 'POST', '/dms', { user_id: C.id }), dmD = await call(A.tok, 'POST', '/dms', { user_id: D.id });

  // ---- resposta do servidor: só os servidores em comum ----
  const raw = await fetch(BASE + '/api/users/' + B.id, { headers: { authorization: 'Bearer ' + A.tok } }).then(r => r.text()), ub = JSON.parse(raw);
  ok(JSON.stringify(ub.aka) === JSON.stringify([{ nick: 'Betão', guilds: [g1.id, g2.id] }, { nick: 'B-Rex', guilds: [g3.id] }]), 'servidor: "Betão" (Alfa e Beta) e "B-Rex" (Gama), agrupados', ub.aka);
  ok(!raw.includes('Segredo') && !raw.includes(g4.id), 'servidor: o apelido do servidor que não é em comum nem sai na resposta');
  const uc = await call(A.tok, 'GET', '/users/' + C.id), ud = await call(A.tok, 'GET', '/users/' + D.id);
  ok(uc.aka.length === 1 && ud.aka.length === 0, 'servidor: caio com 1 apelido, duda com nenhum (apelido igual ao nome fica de fora)', [uc.aka, ud.aka]);
  const ue = await call(E.tok, 'GET', '/users/' + B.id);
  ok(JSON.stringify(ue.aka) === JSON.stringify([{ nick: 'Segredo', guilds: [g4.id] }]), 'servidor: para a eva, só o apelido do servidor em comum com ela', ue.aka);

  const ctx = await browser.createBrowserContext(), P = await ctx.newPage();
  P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, A.tok);
  const open = async (dm, w) => { await P.setViewport({ width: w, height: 860 }); await P.evaluate((id) => window.__lc.go('@me', id), dm.id); await sleep(1300); };
  await P.setViewport({ width: 1440, height: 860 }); await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap'); await sleep(800);

  // ---- 1) linha única no painel, em larguras comuns ----
  for (const w of [1280, 1440, 1920]) {
    await open(dmB, w);
    const m = await P.evaluate(() => {
      const box = document.querySelector('#dmpanel .dmp-mutual'), card = document.querySelector('#dmpanel .dmp-card'); if (!box) return null;
      const bs = [...box.querySelectorAll('.dmp-mut')].map(b => b.getBoundingClientRect()), r = box.getBoundingClientRect(), c = card.getBoundingClientRect();
      return { text: box.textContent.replace(/\s*·\s*/g, ' · ').replace(/\s+/g, ' ').trim(), n: bs.length, oneLine: bs.every(b => Math.abs(b.top - bs[0].top) < 2) && r.height <= 24, fits: box.scrollWidth <= box.clientWidth + 1 && r.right <= c.right, fs: getComputedStyle(box.querySelector('.dmp-mut')).fontSize, h: r.height };
    });
    ok(m && m.text === '2 amigos · 3 servidores' && m.n === 2 && m.oneLine && m.fits && m.fs === '12px', `${w} px: "[fotos] 2 amigos · 3 servidores" numa linha, 12 px, sem quebrar nem cortar`, m);
    if (w === 1440) await P.screenshot({ path: `${OUT}/1-linha-unica.png` });
  }
  await P.click('#dmpanel .dmp-mut:last-of-type'); await sleep(700);
  ok(await P.evaluate(() => /servidores em comum/i.test(document.querySelector('.modal, .fullprofile, [role=dialog]')?.textContent || '') || !!document.querySelector('.backdrop:not(.leaving)')), 'clicar em "3 servidores" abre o perfil (aba servidores em comum)');
  await P.keyboard.press('Escape'); await sleep(400);

  // ---- 2) balão: vários apelidos (mouse) ----
  await open(dmB, 1440);
  await P.hover('#topbar .dm-name'); await sleep(500);
  const p1 = await P.evaluate(() => {
    const pop = document.querySelector('.aka-pop'); if (!pop) return null;
    const name = document.querySelector('#topbar .dm-name').getBoundingClientRect(), ar = pop.querySelector('.aka-arrow').getBoundingClientRect(), pr = pop.getBoundingClientRect();
    return { user: pop.querySelector('.aka-user').textContent, label: pop.querySelector('.aka-l').textContent, items: [...pop.querySelectorAll('.aka-it')].map(li => ({ nick: li.querySelector('.aka-nick').textContent, icons: li.querySelectorAll('.aka-g').length, names: [...li.querySelectorAll('.aka-g')].map(g => g.getAttribute('aria-label')), w: li.querySelector('.aka-g')?.getBoundingClientRect().width })),
      w: pr.width, below: pr.top > name.bottom, arrow: Math.abs((ar.left + ar.width / 2) - (name.left + name.width / 2)) < 3, txt: pop.textContent };
  });
  ok(p1 && p1.user === 'beto' && p1.label === 'Também conhecido como' && Math.abs(p1.w - 240) < 1 && p1.below && p1.arrow, 'mouse no nome: balão de 240 px com seta para o nome, nome de usuário e o rótulo', p1);
  ok(p1 && p1.items.length === 2 && p1.items[0].nick === 'Betão' && p1.items[0].icons === 2 && p1.items[0].names.join() === 'Alfa,Beta' && p1.items[1].nick === 'B-Rex' && p1.items[1].icons === 1 && p1.items[0].w === 20, 'mesmo apelido em 2 servidores = 1 linha com 2 ícones de 20 px; outro apelido na linha de baixo', p1?.items);
  ok(p1 && !/Segredo|Secreto/.test(p1.txt), 'nada do servidor que não é em comum');
  await P.screenshot({ path: `${OUT}/2-varios-apelidos.png` });
  await P.mouse.move(700, 600); await sleep(500);
  ok(await P.evaluate(() => !document.querySelector('.aka-pop')), 'tirar o mouse fecha');

  // ---- teclado ----
  await P.evaluate(() => document.querySelector('#composer textarea')?.blur());
  await P.focus('#topbar .dm-name'); await sleep(250);
  const k1 = await P.evaluate(() => ({ pop: !!document.querySelector('.aka-pop'), exp: document.querySelector('#topbar .dm-name').getAttribute('aria-expanded'), desc: document.querySelector('#topbar .dm-name').getAttribute('aria-describedby'), tab: document.querySelector('#topbar .dm-name').tabIndex }));
  ok(k1.pop && k1.exp === 'true' && k1.desc === 'aka-pop' && k1.tab === 0, 'teclado: o foco no nome abre o balão (aria-expanded, aria-describedby)', k1);
  await P.keyboard.press('Escape'); await sleep(300);
  ok(await P.evaluate((id) => !document.querySelector('.aka-pop') && window.__lc.S.view.cid === id, dmB.id), 'Esc fecha o balão e continua na conversa');
  await P.keyboard.press('Enter'); await sleep(250);
  ok(await P.evaluate(() => !!document.querySelector('.aka-pop')), 'Enter abre de novo');
  await P.keyboard.press('Tab'); await sleep(250);
  ok(await P.evaluate(() => !document.querySelector('.aka-pop')), 'sair com Tab fecha');

  // ---- 1 apelido ----
  await open(dmC, 1440); await P.hover('#topbar .dm-name'); await sleep(500);
  const p2 = await P.evaluate(() => [...document.querySelectorAll('.aka-pop .aka-it')].map(li => li.querySelector('.aka-nick').textContent + ':' + li.querySelectorAll('.aka-g').length));
  ok(p2.join() === 'Caião:1', '1 apelido: 1 linha com 1 ícone', p2);
  await P.screenshot({ path: `${OUT}/3-um-apelido.png` });
  await P.mouse.move(700, 600); await sleep(400);

  // ---- 0 apelidos: não abre e o nome não vira botão ----
  await open(dmD, 1440); await P.hover('#topbar .dm-name'); await sleep(500);
  const p3 = await P.evaluate(() => ({ pop: !!document.querySelector('.aka-pop'), on: document.querySelector('#topbar .dm-name').classList.contains('aka-on'), tab: document.querySelector('#topbar .dm-name').tabIndex }));
  ok(!p3.pop && !p3.on && p3.tab === -1, 'sem apelido em servidor em comum: o balão não abre e o nome fica como sempre', p3);

  // ---- celular: toque no nome ----
  const M = await ctx.newPage(); await M.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  M.on('pageerror', e => { console.log('  PAGEERROR (celular)', e.message); fails++; });
  await M.goto(BASE + '/#/@me/' + dmB.id); await M.waitForSelector('#rail .rail-wrap'); await sleep(1600);
  const before = await M.evaluate(() => location.hash);
  await M.tap('#topbar .dm-name'); await sleep(500);
  const m1 = await M.evaluate(() => { const p = document.querySelector('.aka-pop')?.getBoundingClientRect(); return p && { l: p.left, r: p.right, w: innerWidth, items: document.querySelectorAll('.aka-pop .aka-it').length }; });
  ok(m1 && m1.items === 2 && m1.l >= 0 && m1.r <= m1.w, 'celular: tocar no nome abre o balão inteiro na tela', m1);
  ok(await M.evaluate((h) => location.hash === h && !!document.querySelector('#composer'), before), 'celular: o toque não tira da conversa');
  await M.screenshot({ path: `${OUT}/4-celular.png` });
  await M.tap('#msgs'); await sleep(400);
  ok(await M.evaluate(() => !document.querySelector('.aka-pop')), 'celular: tocar fora fecha');
} catch (e) { console.log('  FAIL', e.stack); fails++; }
await browser.close(); srv.kill(); await sleep(300); rmRetry(DIR);
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
