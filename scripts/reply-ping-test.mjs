// Resposta avisa quem escreveu a original ("@ Ligado", como no Discord): pela API, com e sem reply_ping; responder a si
// mesmo não marca; no navegador, o botão "@ Ligado/Desligado" na faixa "Respondendo a" e a menção que chega para a ana.
// Uso: node scripts/reply-ping-test.mjs  (captura em .testshots/resposta-ping.png)
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('replyping', 3442, 41752, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana'), beto = await reg('beto');
const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma' }); await call(beto.tok, 'POST', '/invites/' + (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).code);
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const page = async (u) => { const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 }); p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; }); await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, u.tok); await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); return p; };
  const A = await page(ana), B = await page(beto);
  const text = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0), g.id);
  const other = await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'outro', type: 0 });
  const orig = await call(ana.tok, 'POST', `/channels/${text.id}/messages`, { content: 'quem vai na raid?' });
  await A.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, other.id); await sleep(500);
  // API (responder a si mesmo primeiro: a mensagem da própria ana marca o canal como lido nos aparelhos dela)
  const r3 = await call(ana.tok, 'POST', `/channels/${text.id}/messages`, { content: 'eu mesma', reply_to: orig.id });
  ok(!r3.mentions?.includes(ana.id), 'responder a si mesmo não marca');
  const r1 = await call(beto.tok, 'POST', `/channels/${text.id}/messages`, { content: 'eu vou', reply_to: orig.id });
  ok(r1.mentions?.includes(ana.id), 'responder marca quem escreveu a original', r1.mentions);
  await sleep(500);
  ok(await A.evaluate((cid) => window.__lc.S.mentions[cid] === 1, text.id), 'a ana recebe como menção (aviso e número)');
  const r2 = await call(beto.tok, 'POST', `/channels/${text.id}/messages`, { content: 'eu também', reply_to: orig.id, reply_ping: false });
  ok(!r2.mentions?.includes(ana.id), 'com "@ Desligado" não marca', r2.mentions);
  // navegador: botão na faixa
  await B.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text.id); await B.waitForSelector(`[data-mid="${orig.id}"]`);
  await B.evaluate((mid) => { const m = window.__lc.S.messages.get(window.__lc.S.view.cid).find(x => x.id === mid); window.__lc.S.replyTo = m; }, orig.id);
  await B.evaluate(() => window.__lc.import('composer.js').then(c => c.renderReplyBar())); await sleep(200);
  const bar = await B.evaluate(() => document.querySelector('#reply-bar .rp-ping')?.textContent);
  ok(bar === '@ Avisar: sim', 'a faixa "Respondendo a" mostra "@ Avisar: sim"', bar);
  await B.screenshot({ path: `${SH}/resposta-ping.png` });
  await B.click('#reply-bar .rp-ping'); await sleep(200);
  ok(await B.evaluate(() => document.querySelector('#reply-bar .rp-ping')?.textContent === '@ Avisar: não' && window.__lc.S.prefs.replyPing === false), 'clicar troca para "@ Desligado" (e lembra)');
  await B.type('#composer textarea', 'sem marcar'); await B.keyboard.press('Enter'); await sleep(600);
  const last = await call(beto.tok, 'GET', `/channels/${text.id}/messages?limit=1`);
  ok(last[0]?.content === 'sem marcar' && last[0].reply?.id === orig.id, 'a resposta sai', last[0]?.content);
  ok(await A.evaluate((cid) => window.__lc.S.mentions[cid] === 1, text.id), 'e com "@ Desligado" a ana não recebe menção nova', { n: await A.evaluate((cid) => window.__lc.S.mentions[cid], text.id), m: last[0]?.mentions });
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nRESPOSTA OK'); process.exit(fails ? 1 : 0);
