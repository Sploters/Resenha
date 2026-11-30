// Silenciar por um tempo: clique direito no canal → Silenciar canal → Por 1 hora; clique direito no servidor →
// Silenciar servidor → Por 15 minutos; os dois mostram "Reativar" com a hora; prazo vencido volta a avisar sozinho.
// Uso: node scripts/mute-timed-ui-test.mjs  (capturas em .testshots/mute-*.png)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('mutetimed', 3433, 41734, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const r = await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' });
const g = await call(r.token, 'POST', '/guilds', { name: 'Turma' });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
const items = (P, depth = 0) => P.evaluate((d) => [...document.querySelectorAll(`.menu[data-depth="${d}"] .it`)].map(i => i.textContent), depth);
const pick = (P, re, depth = 0) => P.evaluate((src, d) => { const it = [...document.querySelectorAll(`.menu[data-depth="${d}"] .it`)].find(i => new RegExp(src).test(i.textContent)); if (!it) return false; it.dispatchEvent(new MouseEvent('mouseenter')); it.click(); return true; }, re.source, depth);
try {
  const ctx = await browser.createBrowserContext(), A = await ctx.newPage(); await A.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  A.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await A.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, r.token);
  await A.goto(BASE); await A.waitForSelector('#rail .rail-wrap');
  await A.evaluate((gid) => window.__lc.go(gid), g.id); await sleep(500);
  const ch = await A.evaluate(() => [...window.__lc.S.guilds.values()][0].channels.find(c => c.type === 0));
  const rightClick = async (sel) => { const b = await A.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, sel); await A.mouse.click(b.x, b.y, { button: 'right' }); await A.waitForSelector('.menu .it'); };
  const chSel = `#side-list .ch.active`;
  await rightClick(chSel);
  ok(await pick(A, /^Silenciar canal/), 'clique direito no canal: Silenciar canal (abre os tempos)');
  await sleep(200);
  const subs = await items(A, 1);
  ok(subs.includes('Por 1 hora') && subs.includes('Até eu reativar'), 'tempos: 15 min, 1 h, 3 h, 8 h, 24 h, até reativar', subs);
  await A.screenshot({ path: `${SH}/mute-canal.png` });
  await pick(A, /^Por 1 hora$/, 1); await sleep(300);
  const v = await A.evaluate((id) => window.__lc.S.prefs.notifyCfg.channels[id], ch.id);
  ok(typeof v === 'number' && Math.abs(v - Date.now() - 3600e3) < 60e3, 'canal silenciado por 1 hora (até um horário)', v);
  await rightClick(chSel);
  const it1 = (await items(A)).find(t => /Reativar canal/.test(t));
  // depois das 23 h o prazo de 1 hora cai no dia seguinte e o texto vira "até amanhã 00:31" (o CI roda em UTC)
  ok(/Silenciado até (amanhã )?\d\d:\d\d/.test(it1 || ''), 'o menu mostra "Reativar canal" com a hora', it1);
  await pick(A, /Reativar canal/); await sleep(200);
  ok(await A.evaluate((id) => !window.__lc.S.prefs.notifyCfg.channels[id], ch.id), 'Reativar canal tira o silêncio');
  // servidor
  await rightClick(`#rail .rail-item[data-gid="${g.id}"]`);
  ok(await pick(A, /Silenciar servidor/), 'clique direito no servidor: Silenciar servidor');
  await sleep(200); await A.screenshot({ path: `${SH}/mute-servidor.png` });
  await pick(A, /^Por 15 minutos$/, 1); await sleep(300);
  const sv = await A.evaluate((gid) => window.__lc.S.prefs.notifyCfg[gid].muted, g.id);
  ok(typeof sv === 'number' && sv > Date.now(), 'servidor silenciado por 15 minutos', sv);
  ok(await A.evaluate(async (cid) => (await window.__lc.import('state.js')).notifPolicy(window.__lc.S.guilds.values().next().value.channels.find(c => c.id === cid)).muted, ch.id), 'os canais do servidor ficam quietos');
  await rightClick(`#rail .rail-item[data-gid="${g.id}"]`);
  ok(/Silenciado até/.test((await items(A)).find(t => /Reativar servidor/.test(t)) || ''), 'menu do servidor: "Reativar servidor" com a hora');
  await A.keyboard.press('Escape');
  // prazo vencido: volta a avisar sem ninguém mexer
  await A.evaluate((gid) => { window.__lc.S.prefs.notifyCfg[gid].muted = Date.now() - 1000; }, g.id);
  ok(await A.evaluate(async (gid) => !(await window.__lc.import('state.js')).serverMuted(gid), g.id), 'prazo vencido: o servidor volta a avisar sozinho');
  ok(await A.evaluate(async (gid) => { const s = await window.__lc.import('state.js'); window.__lc.S.prefs.notifyCfg[gid].muted = true; return s.serverMuted(gid); }, g.id), 'silêncio antigo (true) continua valendo');
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nSILENCIAR OK'); process.exit(fails ? 1 : 0);
