// Apelido só seu (I8): menu do usuário → "Apelido para você…" troca o nome no chat, na lista de DMs e no topo da conversa,
// só para quem pôs; a outra pessoa continua vendo o nome de sempre. Vazio volta ao nome normal.
// Uso: node scripts/mynick-test.mjs
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3299, BASE = `http://localhost:${PORT}`, DATA = './.testdata-mynick';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA); fs.mkdirSync(DATA, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC: '0' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().catch(() => ({})));
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const A = await call('', 'POST', '/register', { username: 'alice', password: 'Teste.senha-123' }); await call(A.token, 'PATCH', '/me', {});
  const B = await call('', 'POST', '/register', { username: 'bruno', password: 'Teste.senha-123' }); await call(B.token, 'PATCH', '/me', {});
  const g = await call(A.token, 'POST', '/guilds', { name: 'Turma' });
  const inv = await call(A.token, 'POST', `/guilds/${g.id}/invites`, {}); await call(B.token, 'POST', `/invites/${inv.code}`, {});
  const ch = await call(A.token, 'POST', `/guilds/${g.id}/channels`, { name: 'geral2', type: 0 });
  await call(B.token, 'POST', `/channels/${ch.id}/messages`, { content: 'oi turma' });
  const page = async (tok) => { const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 1280, height: 800 }); p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; }); await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok); await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); return p; };
  const pa = await page(A.token);
  const bid = await pa.evaluate(() => [...window.__lc.S.users.values()].find(u => u.username === 'bruno').id);
  await pa.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, ch.id); await pa.waitForSelector('#msgs .author');
  ok(await pa.$eval('#msgs .author', e => e.textContent) === 'bruno', 'antes: nome normal', await pa.$eval('#msgs .author', e => e.textContent));
  // menu do usuário → Apelido para você…
  await pa.click('#msgs .author', { button: 'right' }); await sleep(300);
  const items = await pa.$$eval('.it', els => els.map(e => e.textContent));
  ok(items.some(t => t.startsWith('Apelido para você')), 'menu tem "Apelido para você…"', items);
  await pa.evaluate(() => [...document.querySelectorAll('.it')].find(e => e.textContent.startsWith('Apelido para você')).click()); await sleep(300);
  await pa.type('.modal input', 'Brunão do suporte'); await pa.keyboard.press('Enter'); await sleep(1500);
  ok(await pa.$eval('#msgs .author', e => e.textContent) === 'Brunão do suporte', 'chat mostra o apelido', await pa.$eval('#msgs .author', e => e.textContent));
  // DM: lista e topo
  const dm = await call(A.token, 'POST', '/dms', { user_id: bid }); await sleep(800);
  await pa.evaluate((id) => window.__lc.go('@me', id), dm.id); await sleep(1200);
  ok(await pa.$$eval('#side .name', els => els.some(e => e.textContent === 'Brunão do suporte')), 'lista de DMs usa o apelido', await pa.$$eval('#side .name', els => els.map(e => e.textContent)));
  ok(await pa.$eval('#topbar', e => e.textContent.includes('Brunão do suporte')), 'topo da DM usa o apelido');
  await sleep(1000);
  const saved = await call(A.token, 'GET', '/me/settings');
  ok(saved.settings?.nicks?.[bid] === 'Brunão do suporte', 'apelido sincroniza com a conta', saved.settings?.nicks);
  // o outro não vê
  const pb = await page(B.token);
  await pb.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, ch.id); await pb.waitForSelector('#msgs .author');
  ok(await pb.$eval('#msgs .author', e => e.textContent) === 'bruno', 'a outra pessoa não vê o apelido');
  // tirar
  await pa.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, ch.id); await pa.waitForSelector('#msgs .author');
  await pa.click('#msgs .author', { button: 'right' }); await sleep(300);
  await pa.evaluate(() => [...document.querySelectorAll('.it')].find(e => e.textContent.startsWith('Mudar apelido')).click()); await sleep(300);
  await pa.$eval('.modal input', e => { e.value = ''; }); await pa.keyboard.press('Enter'); await sleep(1500);
  ok(await pa.$eval('#msgs .author', e => e.textContent) === 'bruno', 'vazio volta ao nome normal', await pa.$eval('#msgs .author', e => e.textContent));
} finally { await browser.close(); srv.kill(); rmRetry(DATA); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
