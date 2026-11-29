// Ignorar (public/usermenu.js ignoreItem): clique direito numa pessoa → Ignorar; as mensagens dela ficam recolhidas com
// "Mostrar", não contam como não lidas nem tocam aviso, e "Deixar de ignorar" volta ao normal. Vale na conta (prefs).
// Uso: node scripts/ignore-test.mjs  (captura em .testshots/ignorar.png)
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('ignore', 3440, 41748, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana'), beto = await reg('beto'), caio = await reg('caio');
const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma' }); const code = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).code;
for (const u of [beto, caio]) await call(u.tok, 'POST', '/invites/' + code);
const other = await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'outro', type: 0 });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const ctx = await browser.createBrowserContext(), P = await ctx.newPage(); await P.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap');
  const text = await P.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0 && c.name !== 'outro'), g.id);
  await call(beto.tok, 'POST', `/channels/${text.id}/messages`, { content: 'mensagem chata do beto' });
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text.id); await sleep(800);
  // clique direito no beto (na mensagem: nome do autor)
  const b = await P.evaluate((id) => { const el = document.querySelector(`.mem[data-uid="${id}"], .members [data-uid="${id}"]`) || [...document.querySelectorAll('#msgs .msg .author, #msgs .msg .uname, #msgs .msg h3 span')].find(x => /beto/.test(x.textContent)); const r = el?.getBoundingClientRect(); return r && { x: r.x + 10, y: r.y + r.height / 2 }; }, beto.id);
  ok(!!b, 'achei o beto na tela');
  await P.mouse.click(b.x, b.y, { button: 'right' }); await P.waitForSelector('.menu .it');
  ok(await P.evaluate(() => { const it = [...document.querySelectorAll('.menu .it')].find(i => /^Ignorar/.test(i.textContent)); it?.click(); return !!it; }), 'clique direito na pessoa: "Ignorar"');
  await sleep(500);
  ok(await P.evaluate(() => /alguém que você ignorou/.test(document.querySelector('#msgs .msg.ignored')?.textContent || '')), 'a mensagem dele fica recolhida');
  await P.screenshot({ path: `${SH}/ignorar.png` });
  await P.evaluate(() => document.querySelector('#msgs .msg.ignored button').click()); await sleep(300);
  ok(await P.evaluate(() => [...document.querySelectorAll('#msgs .msg')].some(x => /mensagem chata do beto/.test(x.textContent))), '"Mostrar" abre a mensagem');
  // em outro canal: mensagem do beto não conta como não lida; a do caio conta
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, other.id); await sleep(600);
  await call(beto.tok, 'POST', `/channels/${text.id}/messages`, { content: '@ana olha isso <@' + ana.id + '>' }); await sleep(600);
  ok(await P.evaluate((cid) => !window.__lc.S.unread[cid] && !window.__lc.S.mentions[cid], text.id), 'ignorado: não conta como não lida nem menção');
  await call(caio.tok, 'POST', `/channels/${text.id}/messages`, { content: 'oi do caio' }); await sleep(600);
  ok(await P.evaluate((cid) => window.__lc.S.unread[cid]?.count === 1, text.id), 'a mensagem de outra pessoa conta normal');
  ok(await P.evaluate((id) => !!window.__lc.S.prefs.ignored?.[id], beto.id) && !!(await (async () => { await sleep(1500); return call(ana.tok, 'GET', '/me/settings'); })()).settings?.ignored?.[beto.id], 'fica na conta (vale nos outros aparelhos)');
  // recarregar o app (as não lidas vêm do servidor): o ignorado continua sem contar; a Caixa de entrada não mostra a menção dele
  await call(beto.tok, 'POST', `/channels/${text.id}/messages`, { content: 'mais uma do beto <@' + ana.id + '>' });
  await P.reload(); await P.waitForSelector('#rail .rail-wrap'); await sleep(800);
  ok(await P.evaluate((cid) => !window.__lc.S.unread[cid] || window.__lc.S.unread[cid].count === 1, text.id), 'recarregando: as do ignorado não contam (só a do caio)', await P.evaluate((cid) => window.__lc.S.unread[cid], text.id));
  ok(!(await call(ana.tok, 'GET', '/inbox')).some?.(m => m.author_id === beto.id), 'a Caixa de entrada não mostra menção de quem foi ignorado');
  // deixar de ignorar (pelo menu de novo)
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text.id); await sleep(800);
  await P.waitForSelector(`.mem[data-uid="${beto.id}"], .members [data-uid="${beto.id}"]`, { timeout: 6000 }).catch(() => { });
  const b2 = await P.evaluate((id) => { const el = document.querySelector(`.mem[data-uid="${id}"], .members [data-uid="${id}"]`) || [...document.querySelectorAll('#msgs .msg .author, #msgs .msg .uname, #msgs .msg h3 span')].find(x => /beto/.test(x.textContent)); const r = el?.getBoundingClientRect(); return r && { x: r.x + 10, y: r.y + r.height / 2 }; }, beto.id);
  ok(!!b2, 'achei o beto de novo');
  if (b2) {
    await P.mouse.click(b2.x, b2.y, { button: 'right' }); await P.waitForSelector('.menu .it');
    ok(await P.evaluate(() => { const it = [...document.querySelectorAll('.menu .it')].find(i => /Deixar de ignorar/.test(i.textContent)); it?.click(); return !!it; }), '"Deixar de ignorar"');
    await sleep(500);
    ok(await P.evaluate(() => !document.querySelector('#msgs .msg.ignored')), 'as mensagens voltam ao normal');
  }
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nIGNORAR OK'); process.exit(fails ? 1 : 0);
