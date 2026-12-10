// Levar para a turma (I13): no cartão de torneio, "Montar time" abre o evento já preenchido (nome, jogo, data, vagas
// pelo 5v5, link na descrição); no cartão de notícia, "Mandar no servidor" manda o link com o comentário no canal.
// Os botões não abrem o site (o cartão é um link). Os feeds de fora são simulados.
// Uso: node scripts/teamup-test.mjs
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3302, BASE = `http://localhost:${PORT}`, DATA = './.testdata-teamup';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA); fs.mkdirSync(DATA, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC: '0' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().catch(() => ({})));
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
const starts = Date.now() + 3 * 864e5;
const TOUR = { items: [{ id: 't1', title: 'Copa Valorant Amador', url: 'https://torneio.example/copa', source: 'Challengermode', game: 'Valorant', mode: '5v5', slots: 64, format: 'single elimination', starts, region: 'br', prize: 'R$ 500' }], links: [] };
const NEWS = { items: [{ id: 'n1', title: 'Patch novo do jogo', url: 'https://noticia.example/patch', source: 'Site', date: Date.now() - 3600e3 }] };
try {
  const A = await call('', 'POST', '/register', { username: 'alice', password: 'Teste.senha-123' }); await call(A.token, 'PATCH', '/me', {});
  const g = await call(A.token, 'POST', '/guilds', { name: 'Turma' });
  const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 860 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, A.token);
  await p.setRequestInterception(true);
  p.on('request', q => {
    const u = new URL(q.url());
    if (u.pathname === '/api/discover/tournaments') return q.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(TOUR) });
    if (u.pathname === '/api/discover/news') return q.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(NEWS) });
    if (u.pathname.startsWith('/api/discover/')) return q.respond({ status: 200, contentType: 'application/json', body: '{"items":[]}' });
    return u.origin === BASE ? q.continue() : q.respond({ status: 200, contentType: 'text/html', body: '' });
  });
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap');
  await p.evaluate(() => window.__lc.go('@me', 'discover')); await sleep(800);
  await p.evaluate(() => [...document.querySelectorAll('button, [role=tab]')].find(b => b.textContent.trim() === 'Torneios')?.click()); await sleep(800);
  ok(!!await p.$('.dcard .dact'), 'cartão de torneio tem "Montar time"');
  const pages = (await browser.pages()).length;
  await p.evaluate(() => [...document.querySelectorAll('.dact')].find(b => b.textContent.includes('Montar time')).click()); await sleep(1200);
  ok((await browser.pages()).length === pages, 'botão não abre o site do torneio');
  const f = await p.evaluate(() => { const m = document.querySelector('.modal'); const ins = [...m.querySelectorAll('input, textarea')]; return { title: ins[0]?.value, game: ins[1]?.value, when: m.querySelector('input[type=datetime-local]')?.value, slots: m.querySelector('input[type=number]')?.value, desc: m.querySelector('textarea')?.value }; });
  ok(f.title === 'Time para: Copa Valorant Amador' && f.game === 'Valorant', 'evento com nome e jogo do torneio', f);
  const d = new Date(starts); const exp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T`;
  ok(f.when?.startsWith(exp), 'data do torneio', f.when);
  ok(f.slots === '5', 'vagas pelo formato 5v5', f.slots);
  ok(/torneio\.example\/copa/.test(f.desc || ''), 'link de inscrição na descrição', f.desc);
  await p.keyboard.press('Escape'); await sleep(400);
  // notícia
  await p.evaluate(() => [...document.querySelectorAll('button, [role=tab]')].find(b => b.textContent.trim() === 'Notícias')?.click()); await sleep(800);
  await p.evaluate(() => [...document.querySelectorAll('.dact')].find(b => b.textContent.includes('Mandar no servidor')).click()); await sleep(500);
  ok(!!await p.$('.modal select[aria-label=Canal]'), 'abre a escolha de canal');
  await p.type('.modal input', 'olha isso, galera');
  await p.evaluate(() => [...document.querySelectorAll('.modal button')].find(b => b.textContent === 'Mandar').click()); await sleep(1000);
  const cid = await p.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0).id, g.id);
  const msgs = await call(A.token, 'GET', `/channels/${cid}/messages`);
  ok(msgs[0]?.content === 'olha isso, galera\nhttps://noticia.example/patch', 'mensagem com comentário e link no canal', msgs[0]?.content);
} finally { await browser.close(); srv.kill(); rmRetry(DATA); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
