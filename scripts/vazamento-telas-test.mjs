// Telas não ficam na memória depois de fechadas. Quatro telas (contas vinculadas, conquistas, eventos, wishlist) deixavam,
// a cada visita, um ouvinte em window/document que segurava a tela inteira: até 326 nós e 52 ouvintes por visita.
// Abre cada tela, volta para a inicial, limpa a memória do JS e confere os contadores do DOM: visita a mais não pode
// deixar nada. Uso: node scripts/vazamento-telas-test.mjs (BROWSER=<caminho do Chrome>)
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', VISITAS = 4;
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('vazatelas', 3459, 41459);
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const a = await api('', 'POST', '/register', { username: 'alice', password: 'Teste.senha-123' }); await api(a.token, 'PATCH', '/me', {});
  const g = await api(a.token, 'POST', '/guilds', { name: 'Servidor de exemplo' });
  const text = (await api(a.token, 'GET', `/guilds/${g.id}/channels`)).channels.find(c => c.type === 0);
  const p = await browser.newPage(); await p.setViewport({ width: 1366, height: 768 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, a.token);
  await p.goto(BASE + '/#/@me'); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 }); await sleep(1000);
  const cdp = await p.createCDPSession();
  const visit = async (s) => {
    if (s[0] === '#') { await p.evaluate((r) => { location.hash = r; }, s); await sleep(400); }
    else { await p.evaluate((k) => window.__lc.openSettings(k), s); await sleep(400); await p.evaluate(() => { const x = document.getElementById('settings'); if (x?._close) x._close(); else x?.remove(); }); await sleep(150); }
    await p.evaluate(() => { location.hash = '#/@me'; }); await sleep(250);
  };
  const count = async () => { await sleep(700); for (let i = 0; i < 3; i++) { await cdp.send('HeapProfiler.collectGarbage'); await sleep(120); } const d = await cdp.send('Memory.getDOMCounters'); return [d.nodes, d.jsEventListeners]; };
  for (const [name, s] of [['contas vinculadas', 'connections'], ['conquistas', '#/@me/trophies'], ['eventos', `#/${g.id}/events`], ['wishlist', `#/${g.id}/wishlist`], ['canal de texto', `#/${g.id}/${text.id}`]]) {
    await visit(s); await visit(s); const x = await count(); // as duas primeiras enchem os caches (módulos, avatares)
    for (let i = 0; i < VISITAS; i++) await visit(s);
    const y = await count(), nos = (y[0] - x[0]) / VISITAS, ouv = (y[1] - x[1]) / VISITAS;
    ok(nos <= 12 && ouv <= 3, `${name}: visitar de novo não deixa a tela na memória`, { nos_por_visita: nos, ouvintes_por_visita: ouv });
  }
} catch (e) { console.log('  EXCEÇÃO', e.message); fails++; }
finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nTELAS SAEM DA MEMÓRIA OK'); process.exit(fails ? 1 : 0);
