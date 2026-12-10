// Busca no topo da coluna das conversas (tela Resenha), no lugar do painel "Buscar em tudo":
// sem lupa na barra e botão "Resenha"; campo vazio = coluna normal sem filtros; digitando: filtros de 11 px, Conversas (nome,
// na hora), Nos servidores, Mensagens · N com "Ver as N mensagens" carregando ali mesmo (e mais 50 pelo offset); abrir um
// resultado de servidor mantém a busca; Esc e X limpam; Ctrl+Shift+F foca o campo; setas e Enter; celular.
// Uso: node scripts/busca-coluna-test.mjs   (capturas em .testshots/busca-coluna; BROWSER=caminho do Chrome/Edge)
// tempo-ci: 45
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { rmRetry } from './rmretry.mjs';
const PORT = 3459, BASE = `http://localhost:${PORT}`, OUT = '.testshots/busca-coluna', DIR = './.testdata-busca-coluna';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
rmRetry(DIR); fs.mkdirSync(OUT, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DIR, RTC_PORT: '41459', RTC_IPS: '127.0.0.1' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id, name: n }; };
// mensagens direto no banco (pela API o limite de envio segura em 5), depois do maior id do banco; o índice de busca
// (messages_fts) é preenchido pelo gatilho do próprio banco
async function insert(cid, author, n, text) {
  const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(DIR + '/resenha.db');
  const last = db.prepare('SELECT id FROM messages ORDER BY length(id) DESC, id DESC LIMIT 1').get()?.id || String(Date.now() * 1000), t0 = Date.now() - n * 1000;
  const ins = db.prepare("INSERT INTO messages(id, channel_id, author_id, content, created_at, attachments) VALUES(?,?,?,?,?, '[]')");
  for (let i = 1; i <= n; i++) ins.run(String(BigInt(last) + BigInt(i * 1000)), cid, author, text(i), t0 + i * 1000);
  db.close();
}
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const A = await reg('ana'), B = await reg('beto'), C = await reg('bia');
  for (const X of [B, C]) { await call(A.tok, 'POST', '/relationships', { username: X.name }); await call(X.tok, 'PUT', '/relationships/' + A.id, {}); }
  const g = await call(A.tok, 'POST', '/guilds', { name: 'Turma da Pizza' }), code = (await call(A.tok, 'POST', `/guilds/${g.id}/invites`)).code;
  await call(B.tok, 'POST', '/invites/' + code);
  const geral = await call(A.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'pizzaria', type: 0 });
  const outro = await call(A.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'avisos', type: 0 });
  const dm = await call(B.tok, 'POST', '/dms', { user_id: A.id });
  await call(B.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'oi ana' });
  await insert(dm.id, B.id, 6, i => `bora comer pizza ${i} hoje?`);
  await insert(geral.id, B.id, 60, i => `pizza de calabresa número ${i}`);
  await call(A.tok, 'POST', `/channels/${outro.id}/messages`, { content: 'nada de comida aqui' });

  // ---- servidor: offset nas páginas de 50 ----
  const p1 = await call(A.tok, 'GET', '/search?q=calabresa&all=1&sort=new'), p2 = await call(A.tok, 'GET', '/search?q=calabresa&all=1&sort=new&offset=50');
  ok(p1.length === 50 && p2.length === 10 && !p2.some(m => p1.some(x => x.id === m.id)), 'servidor: /api/search devolve 50 e o offset traz as 10 seguintes, sem repetir', [p1.length, p2.length]);
  // sala de voz sem "Conectar" fica escondida de quem não pode entrar: o chat dela também não sai na busca (nem na contagem)
  const vip = await call(A.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'Sala VIP', type: 2 });
  await call(A.tok, 'PUT', `/channels/${vip.id}/perms`, { overwrites: [{ target: 'everyone', allow: 0, deny: 8 }] });
  await insert(vip.id, A.id, 2, i => `segredovip ${i}`);
  const sv = async (X) => [(await call(X.tok, 'GET', '/search?q=segredovip&all=1')).length, (await call(X.tok, 'GET', `/search?q=segredovip&guild=${g.id}`)).length,
    (await call(X.tok, 'GET', '/search/groups?q=segredovip&scope=all')).length, (await call(X.tok, 'GET', `/search/groups?q=segredovip&scope=${g.id}`)).length];
  const svB = await sv(B), svA = await sv(A);
  ok(svB.every(n => n === 0), 'servidor: quem não pode entrar na sala de voz não acha o chat dela (/search e /search/groups, tudo e só o servidor)', svB);
  ok(svA[0] === 2 && svA[1] === 2 && svA[2] === 1 && svA[3] === 1, 'servidor: a dona (sem restrição) continua achando', svA);

  const ctx = await browser.createBrowserContext(), P = await ctx.newPage();
  await P.setViewport({ width: 1280, height: 800 });
  P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, A.tok);
  await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap'); await sleep(800);
  await P.evaluate(() => window.__lc.go('@me')); await sleep(700);

  // ---- barra e campo vazio ----
  const r0 = await P.evaluate(() => {
    const home = document.querySelector('#rail .rail-msgs'), q = document.querySelector('#side-head #dm-q'), lab = q?.closest('.dm-q'), sort = document.querySelector('#side-head .dm-sort');
    const rq = lab?.getBoundingClientRect(), rs = sort?.getBoundingClientRect(), hd = document.querySelector('#side-head').getBoundingClientRect();
    return { lupa: !!document.querySelector('#rail [data-fly="gs"]'), panel: !!document.querySelector('#gsearch'), tip: home?.dataset.tip, aria: home?.querySelector('.rail-item')?.getAttribute('aria-label'),
      ph: q?.placeholder, label: q?.getAttribute('aria-label'), qh: rq?.height, sh: rs?.height, aligned: rq && rs && Math.abs((rq.top + rq.height / 2) - (rs.top + rs.height / 2)) < 1.5, head: hd.height,
      filters: !!document.querySelector('#side-list .gs-filters'), rows: document.querySelectorAll('#side-list .dmrow').length, avLeft: document.querySelector('#side-list .dmrow .avatar')?.getBoundingClientRect().left };
  });
  ok(!r0.lupa && !r0.panel && r0.tip === 'Resenha' && r0.aria === 'Resenha', 'sem a lupa "Buscar em tudo" nem o painel; o botão da tela inicial se chama Resenha', r0);
  ok(r0.ph === 'Buscar' && r0.label === 'Buscar pessoas, conversas e mensagens' && r0.qh === 28 && r0.sh === 28 && r0.aligned, 'campo "Buscar" e ordenar com 28 px, alinhados', r0);
  ok(!r0.filters && r0.rows === 1, 'campo vazio: coluna normal (a conversa com o beto), sem filtros', r0);
  await P.screenshot({ path: `${OUT}/1-vazio.png` });

  // ---- por nome: na hora ----
  await P.click('#dm-q'); await P.keyboard.type('bi'); await sleep(250);
  const r1 = await P.evaluate(() => {
    const cats = [...document.querySelectorAll('#side-list .gs-cat')].map(c => c.textContent), row = document.querySelector('#side-list .gs-hit'), av = row?.querySelector('.avatar');
    const chips = [...document.querySelectorAll('#side-list .gs-filters button')], cat = document.querySelector('#side-list .gs-cat');
    return { cats, name: row?.querySelector('.gs-n')?.textContent, rowH: row?.getBoundingClientRect().height, avW: av?.getBoundingClientRect().width, chips: chips.map(c => c.textContent), chipFs: chips.map(c => getComputedStyle(c).fontSize),
      catFs: cat && getComputedStyle(cat).fontSize, catTt: cat && getComputedStyle(cat).textTransform, avLeft: av?.getBoundingClientRect().left };
  });
  ok(r1.cats[0] === 'Conversas · 1' && r1.name === 'bia', 'nome: "Conversas · 1" com a bia na hora', r1);
  ok(r1.chips.join() === 'Tudo,Novas,Antigas,Relevantes' && r1.chipFs.every(f => f === '11px'), 'digitando: uma linha de filtros de 11 px (Tudo ▾, Novas, Antigas, Relevantes)', r1.chips);
  ok(r1.rowH === 32 && r1.avW === 20 && r1.catFs === '11px' && r1.catTt === 'uppercase', 'linhas de 32 px, foto de 20 px, títulos de 11 px em maiúsculas', r1);
  ok(Math.abs(r1.avLeft - r0.avLeft) < 1, 'resultados com a mesma margem esquerda das conversas', [r0.avLeft, r1.avLeft]);
  await P.screenshot({ path: `${OUT}/2-nome.png` });
  await P.keyboard.press('Escape'); await sleep(250);
  ok(await P.evaluate(() => document.querySelector('#dm-q').value === '' && !document.querySelector('#side-list .gs-filters') && document.querySelectorAll('#side-list .dmrow').length === 1 && document.activeElement?.id === 'dm-q'), 'Esc limpa e a coluna volta ao normal (o foco fica no campo)');

  // ---- por texto: DM e servidor ----
  await P.keyboard.type('pizza'); await sleep(1300);
  const r2 = await P.evaluate(() => ({ cats: [...document.querySelectorAll('#side-list .gs-cat')].map(c => c.textContent), msgs: document.querySelectorAll('#side-list .gs-msg').length,
    where: [...document.querySelectorAll('#side-list .gs-msg .gs-mh small')].map(s => s.textContent), more: document.querySelector('#side-list .gs-more:last-child')?.textContent || [...document.querySelectorAll('#side-list .gs-more')].map(b => b.textContent).join('|'),
    snippet: (() => { const s = document.querySelector('#side-list .gs-msg .gs-mb'); return s && getComputedStyle(s).textOverflow + '/' + getComputedStyle(s).whiteSpace; })(),
    place: [...document.querySelectorAll('#side-list .gs-hit .gs-n')].map(x => x.textContent) }));
  ok(r2.cats.includes('Nos servidores') && r2.place.includes('pizzaria') && r2.place.includes('Turma da Pizza'), '"Nos servidores": o canal pizzaria e o servidor Turma da Pizza', r2);
  ok(r2.cats.includes('Mensagens · 66') && r2.msgs === 5 && /Ver as 66 mensagens/.test(r2.more), '"Mensagens · 66" (DM + servidor): 5 à vista e "Ver as 66 mensagens"', r2);
  ok(r2.snippet === 'ellipsis/nowrap' && r2.where.every(w => /·/.test(w)), 'mensagem: onde e quando, trecho em 1 linha com reticências', r2.where.slice(0, 2));
  await P.screenshot({ path: `${OUT}/3-texto.png` });
  await P.evaluate(() => [...document.querySelectorAll('#side-list .gs-more')].find(b => /Ver as/.test(b.textContent)).click()); await sleep(400);
  let n = await P.evaluate(() => document.querySelectorAll('#side-list .gs-msg').length);
  ok(n === 50, '"Ver as 66 mensagens" carrega ali mesmo (as 50 já buscadas)', n);
  await P.evaluate(() => [...document.querySelectorAll('#side-list .gs-more')].find(b => /Carregar mais/.test(b.textContent)).click()); await sleep(900);
  n = await P.evaluate(() => ({ n: document.querySelectorAll('#side-list .gs-msg').length, more: [...document.querySelectorAll('#side-list .gs-more')].length }));
  ok(n.n === 66 && n.more === 0, '"Carregar mais" traz as 16 restantes e some', n);
  // filtros: só DMs / só o servidor / antigas
  const scope = async (label) => { await P.click('#side-list .gs-scope'); await sleep(250); await P.evaluate((l) => [...document.querySelectorAll('.menu .it, .menu [role=menuitem], .menu button')].find(e => e.textContent.replace('✓', '').trim() === l)?.click(), label); await sleep(1000); };
  await scope('Só DMs');
  let r3 = await P.evaluate(() => ({ cats: [...document.querySelectorAll('#side-list .gs-cat')].map(c => c.textContent), scope: document.querySelector('#side-list .gs-scope').textContent, where: [...document.querySelectorAll('#side-list .gs-msg .gs-mh small')].map(s => s.textContent) }));
  ok(r3.scope === 'DMs' && r3.cats.includes('Mensagens · 6') && !r3.cats.includes('Nos servidores') && r3.where.every(w => w.startsWith('DM')), 'filtro "Só DMs": só as 6 da DM', r3);
  await scope('Turma da Pizza');
  r3 = await P.evaluate(() => ({ cats: [...document.querySelectorAll('#side-list .gs-cat')].map(c => c.textContent), where: [...document.querySelectorAll('#side-list .gs-msg .gs-mh small')].map(s => s.textContent) }));
  ok(r3.cats.includes('Mensagens · 60') && r3.where.every(w => /#pizzaria · Turma da Pizza/.test(w)), 'filtro do servidor: só as 60 do canal', r3.cats);
  await P.evaluate(() => [...document.querySelectorAll('#side-list .gs-chip')].find(b => b.textContent === 'Antigas').click()); await sleep(1000);
  ok(await P.evaluate(() => /número 1$/.test(document.querySelector('#side-list .gs-msg .gs-mb')?.textContent || '') && document.querySelector('#side-list .gs-chip.on')?.textContent === 'Antigas'), 'Antigas: a mais antiga primeiro');
  await scope('Tudo'); await P.evaluate(() => [...document.querySelectorAll('#side-list .gs-chip')].find(b => b.textContent === 'Novas').click()); await sleep(1000);

  // ---- abrir resultado do servidor: a conversa no meio e a busca continua ----
  await P.evaluate(() => [...document.querySelectorAll('#side-list .gs-msg')].find(b => /pizzaria/.test(b.textContent)).click()); await sleep(1500);
  const r4 = await P.evaluate((cid) => ({ view: window.__lc.S.view.cid === cid, q: document.querySelector('#dm-q')?.value, on: !!document.querySelector('#side-list.gs-on'), chat: !!document.querySelector('#msgs .msg') }), geral.id);
  ok(r4.view && r4.q === 'pizza' && r4.on && r4.chat, 'resultado do servidor abre o canal no meio e a coluna continua com a busca', r4);
  await P.screenshot({ path: `${OUT}/4-resultado-servidor.png` });
  // o resultado da DM também (fica depois das 60 do canal: abre a lista toda)
  await P.evaluate(() => [...document.querySelectorAll('#side-list .gs-more')].find(b => /Ver as/.test(b.textContent))?.click()); await sleep(400);
  await P.evaluate(() => document.querySelector('#side-list .gs-more:last-of-type')?.textContent === 'Carregar mais' && document.querySelector('#side-list .gs-more:last-of-type').click()); await sleep(900);
  await P.evaluate(() => [...document.querySelectorAll('#side-list .gs-msg')].find(b => /DM/.test(b.textContent)).click()); await sleep(1200);
  ok(await P.evaluate((cid) => window.__lc.S.view.cid === cid && document.querySelector('#dm-q')?.value === 'pizza', dm.id), 'resultado da DM abre a conversa e a busca continua');
  // X limpa
  await P.click('#side-head .gs-x'); await sleep(300);
  ok(await P.evaluate(() => document.querySelector('#dm-q').value === '' && !document.querySelector('#side-head .gs-x') && !!document.querySelector('#side-list .dmrow')), 'o X limpa a busca');
  // de volta ao servidor pela barra: a lista de canais volta (a busca não prende a coluna)
  await P.evaluate((gid) => window.__lc.go(gid), g.id); await sleep(800);
  ok(await P.evaluate(() => !!document.querySelector('#side-list.srv-list')), 'no servidor, a coluna mostra os canais');

  // ---- Ctrl+Shift+F (o Ctrl+K abre a busca rápida: quickswitch-test) ----
  const combo = async (...keys) => { for (const k of keys) await P.keyboard.down(k); for (const k of keys.reverse()) await P.keyboard.up(k); await sleep(700); };
  await combo('Control', 'Shift', 'F');
  ok(await P.evaluate(() => window.__lc.S.view.gid === '@me' && document.activeElement?.id === 'dm-q' && !document.querySelector('.qs-bd:not(.leaving)')), 'Ctrl+Shift+F num servidor: vai para a tela Resenha e foca o campo (sem janela)');
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, outro.id); await sleep(800);
  await combo('Control', 'Shift', 'F');
  ok(await P.evaluate(() => window.__lc.S.view.gid === '@me' && document.activeElement?.id === 'dm-q'), 'Ctrl+Shift+F de um canal também');
  await P.evaluate(() => window.__lc.openSettings('account')); await sleep(900);
  await combo('Control', 'Shift', 'F');
  ok(await P.evaluate(() => !document.getElementById('settings') && document.activeElement?.id === 'dm-q' && !!document.activeElement.offsetParent), 'Ctrl+Shift+F com as Configurações abertas: fecha as Configurações e foca o campo');
  // teclado: setas e Enter
  await P.keyboard.type('pizza'); await sleep(1300);
  await P.keyboard.press('ArrowDown'); await sleep(100);
  const f1 = await P.evaluate(() => document.activeElement?.classList.contains('gs-row') && document.activeElement.textContent);
  await P.keyboard.press('ArrowDown'); await sleep(100);
  const fm = await P.evaluate(() => document.activeElement?.textContent);
  await P.keyboard.press('ArrowUp'); await sleep(100);
  const f2 = await P.evaluate(() => document.activeElement?.textContent);
  ok(!!f1 && f1 === f2 && fm !== f1 && /pizzaria/.test(f1), 'setas andam pelos resultados (desce e volta)', [f1, fm, f2]);
  await P.keyboard.press('Enter'); await sleep(1200);
  ok(await P.evaluate((cid) => window.__lc.S.view.cid === cid, geral.id), 'Enter abre o resultado escolhido');
  await P.focus('#dm-q'); await P.keyboard.press('Escape'); await sleep(300);

  // ---- celular ----
  const M = await ctx.newPage(); await M.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  M.on('pageerror', e => { console.log('  PAGEERROR (celular)', e.message); fails++; });
  await M.goto(BASE + '/#/@me'); await M.waitForSelector('#rail .rail-wrap'); await sleep(1200);
  await M.tap('#home .menu-btn'); await sleep(700); // a coluna das conversas abre pelo menu do topo
  const m0 = await M.evaluate(() => { const q = document.querySelector('#dm-q'), r = q?.getBoundingClientRect(); return { vis: !!r && r.width > 100 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, filters: !!document.querySelector('.gs-filters') }; });
  ok(m0.vis && !m0.filters, 'celular: o campo no topo da coluna das conversas, sem filtros com ele vazio', m0);
  await M.tap('#dm-q'); await M.keyboard.type('pizza'); await sleep(1400);
  const m1 = await M.evaluate(() => ({ cats: [...document.querySelectorAll('#side-list .gs-cat')].map(c => c.textContent), over: document.documentElement.scrollWidth - innerWidth, chips: document.querySelectorAll('.gs-filters button').length }));
  ok(m1.cats.includes('Mensagens · 66') && m1.chips === 4 && m1.over <= 0, 'celular: filtros e resultados na coluna, sem rolar para o lado', m1);
  await M.screenshot({ path: `${OUT}/5-celular.png` });
  await M.evaluate(() => [...document.querySelectorAll('#side-list .gs-msg')].find(b => /pizzaria/.test(b.textContent)).click()); await sleep(1500);
  ok(await M.evaluate((cid) => window.__lc.S.view.cid === cid && !!document.querySelector('#msgs .msg'), geral.id), 'celular: tocar no resultado abre a conversa');
  await M.screenshot({ path: `${OUT}/6-celular-resultado.png` });
} catch (e) { console.log('  FAIL', e.stack); fails++; }
await browser.close(); srv.kill(); await sleep(300); rmRetry(DIR);
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
