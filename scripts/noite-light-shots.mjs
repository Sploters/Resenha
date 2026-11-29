// Capturas das peças novas da noite de 29/11 no tema claro (e no celular): avisos do sino e do lembrete, faixa das
// agendadas, prazos do status e a aba Lembretes. Uso: node scripts/noite-light-shots.mjs  (em .testshots/claro-*.png)
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('noiteclaro', 3439, 41746, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const r = await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' }), b = await call('', 'POST', '/register', { username: 'beto', password: 'Teste.senha-123' });
const me = await call(r.token, 'PATCH', '/me', {}), beto = await call(b.token, 'PATCH', '/me', {});
await call(r.token, 'PUT', '/me/settings', { patch: { theme: 'light' } });
const g = await call(r.token, 'POST', '/guilds', { name: 'Turma' }); await call(b.token, 'POST', '/invites/' + (await call(r.token, 'POST', `/guilds/${g.id}/invites`)).code);
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
for (const [tag, vp] of [['pc', { width: 1280, height: 800, deviceScaleFactor: 2 }], ['cel', { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }]]) {
  const ctx = await browser.createBrowserContext(), P = await ctx.newPage(); await P.setViewport(vp);
  P.on('pageerror', e => console.log('  PAGEERROR', e.message));
  await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, r.token);
  await P.goto(BASE); await P.waitForSelector('#app:not(.hidden)'); await sleep(800);
  const text = await P.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0), g.id), room = await P.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2), g.id);
  const m = await call(b.token, 'POST', `/channels/${text.id}/messages`, { content: 'bora fechar a raid sábado? quem topa responde aqui' });
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text.id); await sleep(800);
  await call(r.token, 'POST', `/channels/${text.id}/scheduled`, { content: 'lembrem da raid hoje às 21h!', send_at: Date.now() + 3600e3 });
  await call(r.token, 'POST', `/channels/${text.id}/scheduled`, { content: 'link do grupo: ...', send_at: Date.now() + 7200e3 });
  await sleep(600); await P.evaluate(() => document.querySelector('#sched-bar .sched-head')?.click()); await sleep(300);
  await P.screenshot({ path: `${SH}/claro-${tag}-agendadas.png` });
  for (const s of await call(r.token, 'GET', '/scheduled')) await call(r.token, 'DELETE', '/scheduled/' + s.id);
  // avisos (simulados pelo próprio evento do gateway)
  await P.evaluate((d) => window.__lc.onEvent('VOICE_WATCH_FIRE', d), { reason: 'room', channel: { id: room.id, name: room.name, guild_id: g.id }, guild: { id: g.id, name: g.name }, count: 3, people: [me, beto, beto] });
  await P.evaluate((d) => window.__lc.onEvent('REMINDER_FIRE', d), { id: 'x', message_id: m.id, channel_id: text.id, note: null, due_at: Date.now(), fired_at: Date.now(), channel: { id: text.id, name: text.name, guild_id: g.id, guild_name: g.name }, message: m });
  await sleep(500); await P.screenshot({ path: `${SH}/claro-${tag}-avisos.png` });
  await P.evaluate(() => { document.getElementById('vwatch-banner')?.remove(); document.getElementById('remind-banner')?.remove(); });
  if (tag === 'pc') {
    await P.evaluate(() => document.querySelector('.pb-av')?.click()); await P.waitForSelector('.mepop .meitem');
    const row = await P.evaluate(() => { const it = [...document.querySelectorAll('.mepop .meitem')].find(i => /Status:/.test(i.textContent)); const q = it.getBoundingClientRect(); return { x: q.x + 40, y: q.y + q.height / 2 }; });
    await P.mouse.move(row.x, row.y); await sleep(500); await P.screenshot({ path: `${SH}/claro-pc-status.png` });
  }
  await ctx.close();
}
await browser.close(); process.exit(0);
