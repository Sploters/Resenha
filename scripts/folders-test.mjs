// Categorias como pastas: cor e ícone (emoji) na categoria, escolhidos ao criar ou nas configurações, e canais marcados
// entram nela. A barra mostra o emoji, a cor no título e uma faixa ao lado dos canais; fechada, mostra quantos canais tem.
// Valores inválidos são limpos no servidor; quem não gerencia canais não muda. Uso: node scripts/folders-test.mjs
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const BASE = await ownServer('folders', 3417, 41680);
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { n, tok: r.token, id: me.id }; };
const until = async (fn, ms = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn().catch(() => false)) return true; await sleep(100); } return false; };
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
const shots = '.testshots/folders'; fs.mkdirSync(shots, { recursive: true });
try {
  const [ana, beto] = await Promise.all(['ana', 'beto'].map(reg));
  const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma' }), code = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`, {})).code;
  await call(beto.tok, 'POST', '/invites/' + code);
  let P0 = null; // página da Ana: lê os canais como o app recebeu
  const guildCh = async (id) => { await sleep(300); return P0.evaluate((gid, id) => window.__lc.S.guilds.get(gid).channels.find(c => c.id === id), g.id, id); };

  const open = async (u) => {
    const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
    p.on('pageerror', e => { console.log('  PAGEERROR', u.n, e.message); fails++; });
    await p.setViewport({ width: 1280, height: 800 });
    await p.goto(BASE); await p.evaluate((t) => localStorage.lc_token = t, u.tok); await p.reload(); await p.waitForSelector('#rail .rail-wrap');
    await p.evaluate((gid) => window.__lc.go(gid), g.id); await p.waitForSelector('#side-list .catblk');
    return p;
  };
  P0 = await open(ana);
  // API
  const f1 = (await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'Jogos', type: 4, color: '#3BA55D', emoji: '🎮' })).id;
  let c1 = await guildCh(f1);
  ok(c1 && c1.color === '#3ba55d' && c1.emoji === '🎮', 'cria categoria com cor e ícone', c1 && { color: c1.color, emoji: c1.emoji });
  await call(ana.tok, 'PATCH', `/channels/${f1}`, { color: 'vermelho', emoji: '<script>🔥 ' });
  c1 = await guildCh(f1);
  ok(c1.color === '' && c1.emoji === 'script🔥', 'cor inválida vira sem cor; ícone sem < > nem espaço', { color: c1.color, emoji: c1.emoji });
  const r403 = await call(beto.tok, 'PATCH', `/channels/${f1}`, { color: '#ff0000' });
  ok(r403.status === 403, 'quem não gerencia canais não muda a cor', r403.status);
  await call(ana.tok, 'PATCH', `/channels/${f1}`, { color: '#faa61a', emoji: '🎮' });
  const t1 = (await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'lol', type: 0 })).id;
  const t2 = (await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'valorant', type: 0 })).id;
  const t3 = (await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'minecraft', type: 0 })).id;

  const A = P0, B = await open(beto);
  const folderInfo = (p, name) => p.evaluate((name) => {
    const blk = [...document.querySelectorAll('#side-list .catblk')].find(b => b.querySelector('.cat-t')?.textContent === name);
    if (!blk) return null;
    return { tinted: blk.classList.contains('tinted'), c: blk.style.getPropertyValue('--cat-c'), emoji: blk.querySelector('.cat-e')?.textContent || '', kids: [...blk.querySelectorAll('.ch .name')].map(n => n.textContent), n: blk.querySelector('.cat-n')?.textContent || '' };
  }, name);
  ok(await until(async () => (await folderInfo(B, 'Jogos'))?.c === '#faa61a'), 'outro membro vê a pasta colorida', await folderInfo(B, 'Jogos'));
  const fi = await folderInfo(A, 'Jogos');
  ok(fi?.tinted && fi.emoji === '🎮', 'barra mostra o emoji e a cor', fi);

  // configurações da categoria: muda a cor, o ícone e marca canais para dentro
  await A.evaluate((id) => { const el = [...document.querySelectorAll('#side-list .catblk > .cat')].find(c => c.querySelector('.cat-t')?.textContent === 'Jogos'); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 100, clientY: 200 })); void id; }, f1);
  await sleep(200);
  await A.evaluate(() => [...document.querySelectorAll('.ctxmenu *, .menu *')].find(e => e.children.length <= 2 && /^Editar categoria/.test(e.textContent.trim()))?.click());
  await A.waitForSelector('.cf-sw', { timeout: 4000 });
  await A.evaluate(() => {
    document.querySelector('.cf-c[aria-label="Cor #eb459e"]').click();
    [...document.querySelectorAll('.cf-i')].find(b => b.textContent === '🎲').click();
    for (const r of document.querySelectorAll('.cf-row')) if (['lol', 'valorant'].includes(r.querySelector('.cf-n').textContent)) r.click();
  });
  await sleep(100);
  const pv = await A.evaluate(() => ({ c: document.querySelector('.cf-prev .catblk').style.getPropertyValue('--cat-c'), e: document.querySelector('.cf-prev .cat-e')?.textContent }));
  ok(pv.c === '#eb459e' && pv.e === '🎲', 'prévia acompanha a escolha', pv);
  await A.screenshot({ path: shots + '/1-config.png' });
  await A.evaluate(() => [...document.querySelectorAll('.modal button')].find(b => b.textContent.trim() === 'Salvar').click());
  ok(await until(async () => { const f = await folderInfo(A, 'Jogos'); return f?.c === '#eb459e' && f.emoji === '🎲' && f.kids.join() === 'lol,valorant'; }), 'salvou cor, ícone e os canais entraram na pasta', await folderInfo(A, 'Jogos'));
  ok(await until(async () => (await folderInfo(B, 'Jogos'))?.kids.join() === 'lol,valorant'), 'o outro membro vê os canais dentro', await folderInfo(B, 'Jogos'));
  ok((await guildCh(t3)).parent_id == null, 'canal não marcado ficou de fora');
  void t1; void t2;
  await A.screenshot({ path: shots + '/2-barra.png' });

  // fechada: mostra quantos canais tem
  await A.evaluate(() => [...document.querySelectorAll('#side-list .catblk > .cat')].find(c => c.querySelector('.cat-t')?.textContent === 'Jogos').click());
  ok(await until(async () => (await folderInfo(A, 'Jogos'))?.n === '2'), 'pasta fechada mostra o número de canais', await folderInfo(A, 'Jogos'));

  // criar categoria pelo menu do servidor, já com cor e canal
  await A.evaluate((gid) => window.__lc.go(gid), g.id);
  const created = await A.evaluate(async () => {
    const m = await import('/chmenu.js'); const S = window.__lc.S; const g = S.guilds.get(S.view.gid);
    m.channelModal(g, 4); return true;
  }).catch(e => String(e));
  ok(created === true, 'abre o criar categoria', created);
  await A.waitForSelector('.cf-sw');
  await A.evaluate(() => {
    const inp = document.querySelector('.modal input[placeholder="Nova categoria"]'); inp.value = 'Música'; inp.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('.cf-c[aria-label="Cor #5865f2"]').click();
    [...document.querySelectorAll('.cf-i')].find(b => b.textContent === '🎵').click();
    for (const r of document.querySelectorAll('.cf-row')) if (r.querySelector('.cf-n').textContent === 'minecraft') r.click();
  });
  const pvName = await A.evaluate(() => document.querySelector('.cf-prev .cat-t').textContent);
  ok(pvName === 'Música', 'prévia usa o nome digitado', pvName);
  await sleep(400); await A.screenshot({ path: shots + '/3-criar.png' });
  await A.evaluate(() => [...document.querySelectorAll('.modal button')].find(b => b.textContent.trim() === 'Criar').click());
  ok(await until(async () => { const f = await folderInfo(A, 'Música'); return f?.c === '#5865f2' && f.emoji === '🎵' && f.kids.join() === 'minecraft'; }), 'categoria criada com cor, ícone e canal dentro', await folderInfo(A, 'Música'));
  await A.screenshot({ path: shots + '/4-final.png' });
} finally { await browser.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo'); process.exit(fails ? 1 : 0);
