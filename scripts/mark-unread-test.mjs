// "Marcar como não lida" (POST /api/channels/:id/unread, public/unread.js): clique direito numa mensagem → a conta volta
// a não lida a partir dela (contando as dos outros), a linha "Novas" vai para ela, o outro aparelho recebe na hora
// (UNREAD_STATE), continuar no canal não marca como lido de novo, trocar de canal e voltar marca.
// Uso: node scripts/mark-unread-test.mjs  (captura em .testshots/naolida.png)
import fs from 'node:fs';
import WebSocket from 'ws';
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('markunread', 3435, 41738, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ _status: r.status, data: await r.json().catch(() => ({})) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.data.token, 'PATCH', '/me', {}); return { tok: r.data.token, id: me.data.id }; };
const ana = await reg('ana'), beto = await reg('beto'), eva = await reg('eva');
const g = (await call(ana.tok, 'POST', '/guilds', { name: 'Turma' })).data;
await call(beto.tok, 'POST', '/invites/' + (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).data.code);
const other = (await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'outro', type: 0 })).data;
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const ctx = await browser.createBrowserContext(), P = await ctx.newPage(); await P.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap');
  const text = await P.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0 && c.name !== 'outro'), g.id);
  const ms = []; for (const t of ['primeira', 'segunda', 'terceira', 'quarta']) ms.push((await call(beto.tok, 'POST', `/channels/${text.id}/messages`, { content: t })).data);
  ok((await call(eva.tok, 'POST', `/channels/${text.id}/unread`, { message_id: ms[1].id }))._status >= 403, 'quem não é do servidor não mexe');
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text.id);
  await P.waitForSelector(`[data-mid="${ms[3].id}"]`); await sleep(400);
  ok(await P.evaluate((cid) => !window.__lc.S.unread[cid], text.id), 'abrir o canal marca como lido');
  // segundo aparelho da ana
  const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + ana.tok), q = []; ws.on('message', (raw) => q.push(JSON.parse(raw)));
  await sleep(600);
  const b = await P.evaluate((id) => { const r = document.querySelector(`[data-mid="${id}"]`).getBoundingClientRect(); return { x: r.x + 200, y: r.y + r.height / 2 }; }, ms[1].id);
  await P.mouse.click(b.x, b.y, { button: 'right' }); await P.waitForSelector('.menu .it');
  ok(await P.evaluate(() => { const it = [...document.querySelectorAll('.menu .it')].find(i => i.textContent === 'Marcar como não lida'); it?.click(); return !!it; }), 'clique direito: "Marcar como não lida"');
  await sleep(600);
  const u = await P.evaluate((cid) => window.__lc.S.unread[cid], text.id);
  ok(u?.count === 3 && u.first_id === ms[1].id, 'não lida a partir da segunda: 3 mensagens', u);
  ok(await P.evaluate((id) => { const sep = document.querySelector('#msgs > .newsep'); return !!sep && sep.nextElementSibling?.dataset?.mid === id; }, ms[1].id), 'a linha "Novas" vai para a mensagem escolhida');
  ok(q.some(m => m.t === 'UNREAD_STATE' && m.d.channel_id === text.id && m.d.count === 3), 'o outro aparelho recebe na hora (UNREAD_STATE)');
  await P.screenshot({ path: `${SH}/naolida.png` });
  // continuar no canal: focar e chegar mensagem não marca como lido
  await P.evaluate(() => window.dispatchEvent(new Event('focus')));
  await call(beto.tok, 'POST', `/channels/${text.id}/messages`, { content: 'quinta' }); await sleep(600);
  const u2 = await P.evaluate((cid) => window.__lc.S.unread[cid], text.id);
  ok(u2?.count >= 3, 'continuando no canal, continua não lida (e a nova conta)', u2);
  // trocar de canal e voltar: lido
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, other.id); await sleep(500);
  ok(await P.evaluate((cid) => !!window.__lc.S.unread[cid], text.id), 'em outro canal: aparece como não lida');
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text.id); await sleep(800);
  ok(await P.evaluate((cid) => !window.__lc.S.unread[cid], text.id), 'voltar ao canal marca como lido');
  // marcar de novo, sair para os Amigos (tela que não é canal) e voltar: também marca como lido
  await call(ana.tok, 'POST', `/channels/${text.id}/unread`, { message_id: ms[1].id });
  await P.evaluate(async (cid, mid) => (await window.__lc.import('unread.js')).applyUnread({ channel_id: cid, count: 2, first_id: mid }, true), text.id, ms[1].id);
  await P.evaluate(() => { location.hash = '#/@me'; }); await sleep(600);
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text.id); await sleep(800);
  ok(await P.evaluate((cid) => !window.__lc.S.unread[cid], text.id), 'ir para os Amigos e voltar também marca como lido');
  // Alt + clique na terceira: não lida a partir dela
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text.id); await sleep(800);
  const b3 = await P.evaluate((id) => { const r = document.querySelector(`[data-mid="${id}"]`).getBoundingClientRect(); return { x: r.x + 300, y: r.y + r.height / 2 }; }, ms[2].id);
  await P.keyboard.down('Alt'); await P.mouse.click(b3.x, b3.y); await P.keyboard.up('Alt'); await sleep(700);
  ok(await P.evaluate((cid, mid) => window.__lc.S.unread[cid]?.first_id === mid, text.id, ms[2].id), 'Alt + clique na mensagem: não lida a partir dela');
  ws.close();
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nNÃO LIDA OK'); process.exit(fails ? 1 : 0);
