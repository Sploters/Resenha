// Registro de travadas (public/rum.js → POST /api/rum/freeze → freeze.log): além do script que o navegador aponta (o
// despachante de cliques, igual para todos), vai o passo do próprio app que travou ("click button.x[ação]") e a pintura
// do quadro; sem texto da tela nem números longos (ids).
// Uso: node scripts/freeze-steps-test.mjs
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('travadas', 3793, 41993, { DISCOVER_OFF: '1', GAMES_SYNC: '0', DEALS: '0' });
const tok = (await (await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ana', password: 'Teste.senha-123' }) })).json()).token;
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const p = await browser.newPage(); await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok);
  await p.goto(BASE); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 30000 });
  // um botão do app (h() com onclick) que segura a página 1,2 s ao ser clicado
  await p.evaluate(async () => {
    const { h } = await window.__lc.import('util.js');
    document.body.append(h('button.lento-teste', { 'data-k': 'teste-lento', 'data-key': 'x:1794025582234002', onclick: () => { const e = performance.now() + 1200; while (performance.now() < e); } }, 'Fulano de Tal'));
  });
  await sleep(500); await p.evaluate(() => { setTimeout(() => document.querySelector('button.lento-teste').click(), 50); });
  const log = './.testdata-travadas/freeze.log'; let rec = null;
  for (let i = 0; i < 60 && !rec; i++) { await sleep(250); try { rec = fs.readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l)).find(x => x.ms >= 1000); } catch { } }
  ok(!!rec, 'a travada chegou ao freeze.log');
  const step = rec?.passos?.find(s => s.ms >= 1000);
  ok(step?.nome === 'click button.lento-teste[teste-lento]', 'diz o passo do app que travou: clique, elemento e ação', rec?.passos);
  ok(rec && 'pintura_ms' in rec, 'guarda a pintura do quadro', rec?.pintura_ms);
  ok(rec && !JSON.stringify(rec.passos).includes('Fulano') && !/\d{6,}/.test(JSON.stringify(rec.passos)), 'sem texto da tela nem ids nos passos');
} catch (e) { console.log('  FAIL exceção', e.stack || e.message); fails++; }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
