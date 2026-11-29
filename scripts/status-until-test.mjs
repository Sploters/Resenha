// Status com prazo (server/routes/account.js, public/quick.js): Não perturbe / Ausente / Invisível por um tempo volta a
// online sozinho; status personalizado com "Limpar depois de…" some sozinho; mudar sem prazo tira o prazo. No navegador:
// os botões 30 min / 1 h / 8 h / 24 h no cartão de status e o "até HH:MM".
// Uso: node scripts/status-until-test.mjs  (captura em .testshots/status-prazo.png)
import fs from 'node:fs';
import WebSocket from 'ws';
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('statusuntil', 3438, 41744, { DISCOVER_OFF: '1', STATUS_TICK_MS: '300' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ _status: r.status, data: await r.json().catch(() => ({})) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.data.token, 'PATCH', '/me', {}); return { tok: r.data.token, id: me.data.id }; };
const ana = await reg('ana'), beto = await reg('beto');
const g = (await call(ana.tok, 'POST', '/guilds', { name: 'Turma' })).data;
await call(beto.tok, 'POST', '/invites/' + (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).data.code);
const wsA = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + ana.tok), wsB = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + beto.tok), qB = [];
wsB.on('message', (raw) => qB.push(JSON.parse(raw))); await sleep(600);

let r = await call(ana.tok, 'PATCH', '/me', { status: 'dnd', status_until: Date.now() + 1500 });
ok(r.data.status === 'dnd' && r.data.status_until > Date.now(), 'Não perturbe por um tempo: guarda o prazo', r.data.status_until);
await sleep(2300);
ok((await call(ana.tok, 'GET', '/me/status-until')).data.status_until === null, 'na hora: o prazo some');
ok(qB.some(m => m.t === 'USER_UPDATE' && m.d.id === ana.id && m.d.status === 'online'), 'os outros veem a ana online de novo');
r = await call(ana.tok, 'PATCH', '/me', { status: 'idle', status_until: Date.now() + 3600e3 });
r = await call(ana.tok, 'PATCH', '/me', { status: 'idle' });
ok(r.data.status_until === null, 'mudar o status sem prazo tira o prazo');
r = await call(ana.tok, 'PATCH', '/me', { status: 'online', status_until: Date.now() + 3600e3 });
ok(r.data.status_until === null, 'online não tem prazo');
r = await call(ana.tok, 'PATCH', '/me', { status: 'dnd', status_until: Date.now() + 30 * 864e5 });
ok(r.data.status_until === null, 'prazo de mais de 7 dias é ignorado');
r = await call(ana.tok, 'PATCH', '/me', { custom_status: 'jogando ranked', custom_status_until: Date.now() + 1500 });
ok(r.data.custom_status === 'jogando ranked' && r.data.custom_status_until, 'status personalizado com prazo');
await sleep(2300);
ok(!(await call(beto.tok, 'GET', `/users/${ana.id}`)).data.custom_status, 'na hora: o status personalizado some', (await call(beto.tok, 'GET', `/users/${ana.id}`)).data.custom_status);
await call(ana.tok, 'PATCH', '/me', { status: 'online' });
wsA.close(); wsB.close();

const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const ctx = await browser.createBrowserContext(), P = await ctx.newPage(); await P.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap'); await sleep(500);
  await P.evaluate(() => document.querySelector('.pb-av')?.click()); await P.waitForSelector('.mepop .meitem');
  const row = await P.evaluate(() => { const it = [...document.querySelectorAll('.mepop .meitem')].find(i => /Status:/.test(i.textContent)); const r = it.getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2 }; });
  await P.mouse.move(row.x, row.y); await P.waitForSelector('.mefly .stat-times', { timeout: 4000 }).catch(() => { });
  const times = await P.evaluate(() => [...document.querySelectorAll('.mefly .stat')].map(s => [s.querySelector('div > div')?.textContent, [...s.querySelectorAll('.stat-times button')].map(b => b.textContent).join('|')]));
  ok(times.some(([l, t]) => /Não perturbe/.test(l) && t === '30 min|1 h|8 h|24 h') && times.some(([l, t]) => /Online/.test(l) && !t), 'Ausente/Não perturbe/Invisível com 30 min · 1 h · 8 h · 24 h (Online sem)', times);
  await P.screenshot({ path: `${SH}/status-prazo.png` });
  // a lista pode ter fechado (o mouse "saiu" da linha durante a captura, no CI): reabre pelo clique na linha e clica no mesmo passo
  await P.evaluate(() => { if (!document.querySelector('.mefly .stat-times')) [...document.querySelectorAll('.mepop .meitem')].find(i => /Status:/.test(i.textContent))?.click(); });
  await P.waitForSelector('.mefly .stat-times', { timeout: 4000 });
  await P.evaluate(() => [...document.querySelectorAll('.mefly .stat')].find(s => /Não perturbe/.test(s.textContent)).querySelectorAll('.stat-times button')[1].click()); // o segundo botão: 1 h
  await sleep(700);
  const me = (await call(ana.tok, 'GET', '/me/status-until')).data;
  ok(me.status_until && Math.abs(me.status_until - Date.now() - 3600e3) < 60e3, 'clicar em "1 h" põe Não perturbe por 1 hora', me);
  ok(await P.evaluate(() => window.__lc.S.me.status === 'dnd'), 'o app mostra Não perturbe');
  // status personalizado com "Limpar depois de…"
  await P.evaluate(() => document.querySelector('.mepop .mecs')?.click()); await sleep(200);
  ok(await P.evaluate(() => !!document.querySelector('.mepop .mecs.edit select.mecs-until')), 'o status personalizado tem "Limpar depois de…"');
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nSTATUS COM PRAZO OK'); process.exit(fails ? 1 : 0);
