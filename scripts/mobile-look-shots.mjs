// Fotos do visual do celular (390x844) para comparar antes/depois: lista, chat, folha do canal e "Você" (Configurações).
// Uso: node scripts/mobile-look-shots.mjs <pasta>  (gera 1-lista.png … e lado-a-lado.png)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', OUT = process.argv[2] || '.testshots/look';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('looks', 3525, 41825, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); return r.token; };
const ana = await reg('ana'), bia = await reg('bia');
const g = await call(ana, 'POST', '/guilds', { name: 'Turma do Fundão' });
const inv = await call(ana, 'POST', `/guilds/${g.id}/invites`, {}); await call(bia, 'POST', `/invites/${inv.code}`, {});
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana);
await p.goto(BASE + `/#/${g.id}`); await p.waitForSelector('#rail .rail-wrap'); await sleep(800);
const txt = { id: await p.evaluate((gid) => window.__lc.S.guilds.get(gid)?.channels?.find(c => c.type === 0)?.id, g.id) };
for (const [t, m] of [[bia, 'Alguém topa uma partida hoje à noite? 🎮'], [bia, 'Começo às 21h, tem vaga pra 4'], [ana, 'Eu topo! Vou testar o fone novo 😄'], [bia, 'kkkkk essa foi boa demais']]) { await call(t, 'POST', `/channels/${txt.id}/messages`, { content: m }); await sleep(30); }
await sleep(600);
const shots = [];
const shot = async (n) => { const f = path.join(OUT, n + '.png'); await p.screenshot({ path: f }); shots.push(f); };
if (!(await p.evaluate(() => document.getElementById('app').classList.contains('nav-open')))) { await p.evaluate(() => history.back()); await sleep(900); }
await shot('1-lista');
await p.evaluate(([gid, c]) => window.__lc.go(gid, c), [g.id, txt.id]); await sleep(1200); await shot('2-chat');
await p.evaluate(() => history.back()); await sleep(900);
const c = await p.evaluate(() => { const el = [...document.querySelectorAll('#side .ch:not(.dmrow)')].find(e => e.getBoundingClientRect().width); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
await p.touchscreen.touchStart(c.x, c.y); await sleep(700); await p.touchscreen.touchEnd(); await sleep(600); await shot('3-folha');
await p.evaluate(() => history.back()); await sleep(600);
await p.evaluate(() => window.__lc.openSettings('home')); await sleep(1000); await shot('4-voce');
const html = `<body style="margin:0;background:#000;display:flex;gap:12px">${shots.map(f => `<img src="file:///${path.resolve(f).split(path.sep).join('/')}" width="390">`).join('')}</body>`;
const sb = path.resolve(OUT, 'lado.html'); fs.writeFileSync(sb, html);
const q = await browser.newPage(); await q.setViewport({ width: 390 * 4 + 36, height: 844 }); await q.goto('file:///' + sb.split(path.sep).join('/')); await sleep(300);
await q.screenshot({ path: path.join(OUT, 'lado-a-lado.png') });
await browser.close(); console.log('ok', OUT); process.exit(0);
