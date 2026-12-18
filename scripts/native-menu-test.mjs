// Versão web sem o menu do navegador no clique direito (public/app.js): fora dos campos de digitação o menu nativo não
// abre; os menus do Resenha abrem como sempre; na caixa de mensagem o nativo continua (colar, corretor); toque longo no
// celular fica como estava. "Bloqueado" = o evento chegou ao fim com preventDefault (o navegador não mostra o menu dele).
// Uso: node scripts/native-menu-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('menunativo', 3794, 41994, { DISCOVER_OFF: '1', GAMES_SYNC: '0', DEALS: '0' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const tok = (await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' })).token;
const g = await call(tok, 'POST', '/guilds', { name: 'Turma' });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; window.__ctx = []; addEventListener('contextmenu', (e) => window.__ctx.push(e.defaultPrevented)); }, tok);
  await p.goto(BASE); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 30000 });
  const cid = await p.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0).id, g.id);
  const msg = await call(tok, 'POST', `/channels/${cid}/messages`, { content: 'oi turma' });
  await p.evaluate((gid, c) => window.__lc.go(gid, c), g.id, cid); await p.waitForSelector('#composer textarea'); await sleep(800);
  const last = () => p.evaluate(() => window.__ctx.at(-1));
  const close = () => p.keyboard.press('Escape').then(() => sleep(250));
  // área vazia da tela (topo do chat): nada do Resenha ali
  const box = await p.evaluate(() => { const r = document.querySelector('#topbar')?.getBoundingClientRect(); return r && { x: r.left + r.width - 260, y: r.top + r.height / 2 }; });
  await p.mouse.click(box.x, box.y, { button: 'right' }); await sleep(150);
  ok(await last() === true && !(await p.$('.menu:not(.leaving)')), 'clique direito fora de menu do Resenha: o do navegador não abre', await last());
  await close();
  await p.waitForSelector(`[data-mid="${msg.id}"]`);
  const mb = await p.evaluate((id) => { const r = document.querySelector(`[data-mid="${id}"]`).getBoundingClientRect(); return { x: r.x + 200, y: r.y + r.height / 2 }; }, msg.id);
  await p.mouse.click(mb.x, mb.y, { button: 'right' }); await sleep(300);
  ok(await last() === true && !!(await p.$('.menu:not(.leaving)')), 'na mensagem: o menu do Resenha abre');
  await close();
  await p.click('#composer textarea', { button: 'right' }); await sleep(150);
  ok(await last() === false, 'na caixa de mensagem: o menu do navegador continua (colar, corretor)');
  // toque longo no celular: o navegador recebe o contextmenu depois de um toque, e ele segue como estava
  const touch = await p.evaluate(() => {
    const el = document.querySelector('#topbar'); el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented;
  });
  ok(touch === false, 'toque longo: o menu do aparelho fica como estava');
} catch (e) { console.log('  FAIL exceção', e.stack || e.message); fails++; }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
