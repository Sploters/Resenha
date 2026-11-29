// Avisos flutuantes empilhados (public/banners.js, radar M13): sino e lembrete juntos não se sobrepõem, no PC e no celular.
// Uso: node scripts/banners-stack-test.mjs  (capturas em .testshots/avisos-pilha-*.png)
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
let fails = 0;
const BASE = await ownServer('bannerstack', 3452, 41772, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const r = await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' });
const g = await call(r.token, 'POST', '/guilds', { name: 'Turma' });
const br = await puppeteer.launch({ executablePath: process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', headless: 'new', args: ['--no-sandbox'] });
for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844, isMobile: true, hasTouch: true }]) {
  const P = await br.newPage(); await P.setViewport({ ...vp, deviceScaleFactor: 2 }); P.on('pageerror', e => console.log('PAGEERROR', e.message));
  await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, r.token);
  await P.goto(BASE); await P.waitForSelector('#app:not(.hidden)'); await new Promise(r => setTimeout(r, 800));
  const text = await P.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0), g.id), room = await P.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2), g.id);
  const m = await call(r.token, 'POST', `/channels/${text.id}/messages`, { content: 'oi' });
  await P.evaluate((d) => window.__lc.onEvent('VOICE_WATCH_FIRE', d), { reason: 'room', channel: { id: room.id, name: room.name, guild_id: g.id }, guild: { id: g.id, name: 'Turma' }, count: 2, people: [] });
  await P.evaluate((d) => window.__lc.onEvent('REMINDER_FIRE', d), { id: 'x', message_id: m.id, channel_id: text.id, due_at: Date.now(), fired_at: Date.now(), channel: { id: text.id, name: 'geral', guild_id: g.id }, message: m });
  await new Promise(r => setTimeout(r, 500));
  const boxes = await P.evaluate(() => ['vwatch-banner', 'remind-banner'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; }));
  const okk = boxes[1][0] >= boxes[0][1]; console.log((okk ? '  ok   ' : '  FAIL ') + `${vp.width}px: sino e lembrete empilhados sem sobrepor  ` + JSON.stringify(boxes)); if (!okk) fails++;
  await P.screenshot({ path: `.testshots/avisos-pilha-${vp.width}.png` }); await P.close();
}
await br.close(); console.log(fails ? `\n${fails} FALHA(S)` : '\nAVISOS OK'); process.exit(fails ? 1 : 0);
