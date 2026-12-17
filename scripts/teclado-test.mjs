// Sem mouse (etapa 4, item 16): controles com papel de botão/chave que não são de formulário entram no Tab e respondem a
// Enter/Espaço uma vez só (public/util.js); a chave das configurações diz se está ligada e o nome (public/ui.js).
// Navegador sem janela. Uso: node scripts/teclado-test.mjs
// tempo-ci: 30
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('teclado', 3473, 41873, { DISCOVER_OFF: '1' });
const r = await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ana', password: 'Teste.senha-123' }) }).then(x => x.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, r.token);
  await p.goto(BASE + '/#/@me'); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 }); await sleep(800);
  const add = await p.evaluate(() => { const e = document.querySelector('.rail-item.add'); return e && { tab: e.tabIndex, role: e.getAttribute('role') }; });
  ok(add?.tab === 0 && add.role === 'button', '"Adicionar um servidor" na barra entra no Tab', add);
  // Enter abre uma vez só (o próprio elemento não trata a tecla: o ouvinte geral clica)
  await p.evaluate(() => { window.__clicks = 0; const e = document.querySelector('.rail-item.add'); e.addEventListener('click', () => window.__clicks++); e.focus(); });
  await p.keyboard.press('Enter'); await sleep(500);
  ok(await p.evaluate(() => window.__clicks === 1 && !!document.querySelector('.modal')), 'Enter abre a janela, uma vez', await p.evaluate(() => window.__clicks));
  await p.keyboard.press('Escape'); await sleep(400);
  // chave com tecla própria (ui.js toggle): Espaço liga uma vez só, e o leitor de tela sabe o estado e o nome
  await p.evaluate(() => window.__lc.openSettings('notifications')); await sleep(900);
  const sw = await p.evaluate(() => { const s = [...document.querySelectorAll('#settings .switch[role=switch]')].find(x => x.getClientRects().length); if (!s) return null; s.focus(); window.__sw = s; return { checked: s.getAttribute('aria-checked'), name: s.getAttribute('aria-label') || s.title, on: s.classList.contains('on') }; });
  ok(sw && (sw.checked === 'true') === sw.on && !!sw.name, 'chave: estado e nome para o leitor de tela', sw);
  await p.keyboard.press(' '); await sleep(300);
  const after = await p.evaluate(() => ({ checked: window.__sw.getAttribute('aria-checked'), on: window.__sw.classList.contains('on') }));
  ok(after.on === !sw.on && after.checked === String(after.on), 'Espaço vira a chave uma vez e o estado acompanha', after);
  await p.keyboard.press(' '); await sleep(300); // volta como estava
} finally { await browser.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
