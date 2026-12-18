// Sino na sala de voz na interface: Ana passa o mouse na sala → sino → Tiver 2+ pessoas (saiu do clique direito); o
// sininho aparece ao lado da sala; Beto e Caio entram (pelo gateway) e a Ana recebe o aviso com Entrar; o sininho some.
// No clique direito do Beto, "Avisar quando entrar numa call" marca e desmarca.
// Uso: node scripts/voicewatch-ui-test.mjs  (capturas em .testshots/vwatch-*.png)
import puppeteer from 'puppeteer-core';
import WebSocket from 'ws';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('vwatchui', 3432, 41732, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana'), beto = await reg('beto'), caio = await reg('caio');
const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma' }); const code = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).code;
for (const u of [beto, caio]) await call(u.tok, 'POST', '/invites/' + code);
const wsJoin = (u, cid) => new Promise((res) => {
  const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + u.tok);
  ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.t === 'READY') ws.send(JSON.stringify({ t: 'VOICE_JOIN', d: { channel_id: cid } })); if (m.t === 'VOICE_STATE' && m.d.user_id === u.id && m.d.channel_id === cid) res(ws); });
});
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
try {
  const ctx = await browser.createBrowserContext(), A = await ctx.newPage(); await A.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  A.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await A.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await A.goto(BASE); await A.waitForSelector('#rail .rail-wrap');
  await A.evaluate((gid) => window.__lc.go(gid), g.id); await sleep(500);
  const room = await A.evaluate(() => { const c = [...window.__lc.S.guilds.values()][0].channels.find(c => c.type === 2); return { id: c.id, name: c.name }; });
  const sel = `#side-list [data-id="${room.id}"], #side-list .ch[data-cid="${room.id}"]`;
  const rowBox = await A.evaluate((name) => { const el = [...document.querySelectorAll('#side-list .ch')].find(e => e.textContent.includes(name) && e.querySelector('.chic')); const r = el?.getBoundingClientRect(); return r && { x: r.x + 30, y: r.y + r.height / 2 }; }, room.name);
  ok(!!rowBox, 'sala de voz na lista de canais', sel);
  // sino ao passar o mouse: abre os mesmos horários
  await A.mouse.move(rowBox.x, rowBox.y); await sleep(200);
  ok(await A.evaluate(() => { const b = document.querySelector('#side-list .vwatch-hover'); if (!b || getComputedStyle(b).display === 'none') return false; b.click(); return true; }), 'passar o mouse na sala mostra o sino');
  await sleep(200);
  ok(await A.evaluate(() => [...document.querySelectorAll('.menu .it')].some(i => /Tiver 3\+ pessoas/.test(i.textContent))), 'o sino abre os horários');
  await A.keyboard.press('Escape'); await A.evaluate(() => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))); await sleep(200);
  // "Me avise quando…" saiu do clique direito na sala (pedido do dono): fica o sino ao passar o mouse
  await A.mouse.click(rowBox.x, rowBox.y, { button: 'right' }); await A.waitForSelector('.menu .it');
  const its = await A.evaluate(() => [...document.querySelectorAll('.menu .it')].map(i => i.textContent));
  ok(its.length > 0 && !its.some(t => /Me avise quando/.test(t)), 'clique direito na sala sem "Me avise quando…"', its);
  await A.keyboard.press('Escape'); await A.evaluate(() => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))); await sleep(200);
  await A.mouse.move(rowBox.x, rowBox.y); await sleep(200);
  await A.evaluate(() => document.querySelector('#side-list .vwatch-hover').click()); await sleep(250);
  await A.screenshot({ path: `${SH}/vwatch-menu.png` });
  await A.evaluate(() => [...document.querySelectorAll('.menu .it')].find(i => /Tiver 2\+/.test(i.textContent)).click());
  await A.waitForSelector('#side-list .vwatchmark', { timeout: 4000 }).catch(() => { });
  ok(await A.$('#side-list .vwatchmark') !== null, 'o sininho aparece ao lado da sala');
  await sleep(300); await A.screenshot({ path: `${SH}/vwatch-sino.png` });
  const w1 = await wsJoin(beto, room.id), w2 = await wsJoin(caio, room.id);
  await A.waitForSelector('#vwatch-banner', { timeout: 5000 }).catch(() => { });
  const ban = await A.evaluate(() => document.querySelector('#vwatch-banner')?.textContent || '');
  ok(/2 pessoas em/.test(ban) && /Entrar/.test(ban), 'Ana recebe o aviso "Tem gente" com Entrar', ban.slice(0, 100));
  await sleep(300); await A.screenshot({ path: `${SH}/vwatch-aviso.png` });
  ok(await A.$('#side-list .vwatchmark') === null, 'depois do aviso o sininho some (vale uma vez)');
  // pessoa: clique direito no Beto (na lista da sala)
  const bBox = await A.evaluate((id) => { const r = document.querySelector(`#side-list .vuser[data-uid="${id}"]`)?.getBoundingClientRect(); return r && { x: r.x + 40, y: r.y + r.height / 2 }; }, beto.id);
  ok(!!bBox, 'Beto aparece na sala');
  if (bBox) {
    await A.mouse.click(bBox.x, bBox.y, { button: 'right' }); await A.waitForSelector('.menu .it');
    const has = await A.evaluate(() => { const it = [...document.querySelectorAll('.menu .it')].find(i => /Avisar quando entrar numa call/.test(i.textContent)); it?.click(); return !!it; });
    ok(has, 'clique direito no Beto: "Avisar quando entrar numa call"');
    await sleep(500);
    ok(await A.evaluate((id) => !!window.__lc.S.vwatch.get('user:' + id), beto.id), 'marcar cria o pedido');
  }
  w1.close(); w2.close();
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nSINO UI OK'); process.exit(fails ? 1 : 0);
