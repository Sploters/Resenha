// BG6, celular fora de chamada: com o app escondido, a conexão fica aberta pela janela (aqui 1,5 s no lugar de 5 min) e
// depois fecha sem a faixa "Conexão perdida"; uma troca de rede no meio não reabre; ao voltar, reconecta na hora sem
// recarregar a tela e traz o que chegou fora. No computador, a aba escondida segue conectada.
// Uso: node scripts/segundo-plano-janela-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const BASE = await ownServer('bg6janela', 3497, 41997);
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const a = await call('', 'POST', '/register', { username: 'alice', password: 'Teste.senha-123' });
  const g = await call(a.token, 'POST', '/guilds', { name: 'Turma' });
  const text = await call(a.token, 'POST', `/guilds/${g.id}/channels`, { name: 'conversa', type: 0 });
  ok(!!text?.id, 'servidor com canal de texto', text?.name);
  const open = async (mobile) => {
    const p = await browser.newPage();
    await p.setViewport(mobile ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1280, height: 800 });
    p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await p.evaluateOnNewDocument((t) => {
      localStorage.lc_token = t; window.__lcParkMs = 1500; window.__hidden = false;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__hidden ? 'hidden' : 'visible' });
      const W = window.WebSocket; window.__wss = [];
      window.WebSocket = function (...x) { const s = new W(...x); window.__wss.push(s); return s; };
      window.WebSocket.prototype = W.prototype; Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    }, a.token);
    await p.goto(BASE); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
    return p;
  };
  const vis = (p, hidden) => p.evaluate((h) => { window.__hidden = h; document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  const st = (p) => p.evaluate(() => ({ n: window.__wss.length, last: window.__wss.at(-1)?.readyState, faixa: !!document.querySelector('#reconnect') }));

  // celular
  const m = await open(true);
  ok(await m.evaluate(() => matchMedia('(pointer: coarse)').matches), 'página de celular (toque)');
  const s0 = await st(m);
  await vis(m, true); await sleep(800);
  const s1 = await st(m);
  ok(s1.last === 1 && s1.n === s0.n, 'dentro da janela, escondido: a conexão segue aberta', s1);
  await sleep(1500);
  const s2 = await st(m);
  ok(s2.last === 3 && s2.n === s0.n && !s2.faixa, 'passou a janela: fechou sem a faixa "Conexão perdida"', s2);
  await m.evaluate(() => window.dispatchEvent(new Event('online'))); await sleep(800);
  const s3 = await st(m);
  ok(s3.n === s0.n, 'troca de rede com o app escondido não reabre', s3);
  // chega uma mensagem enquanto está fora (de outro aparelho da alice)
  await call(a.token, 'POST', `/channels/${text.id}/messages`, { content: 'chegou enquanto estava fora' });
  await m.evaluate((gid, cid) => window.__lc.go?.(gid, cid), g.id, text.id).catch(() => { });
  const t0 = Date.now();
  await vis(m, false);
  await m.waitForFunction((n) => window.__wss.length > n && window.__wss.at(-1).readyState === 1, { timeout: 10000 }, s0.n);
  const ms = Date.now() - t0;
  ok(ms < 3000, 'ao voltar: conexão nova aberta na hora', ms + ' ms');
  const got = await m.waitForFunction(() => document.body.innerText.includes('chegou enquanto estava fora'), { timeout: 8000 }).then(() => true, () => false);
  ok(got, 'a mensagem que chegou fora aparece, sem recarregar a página');
  ok(await m.evaluate(() => !document.querySelector('#reconnect') && performance.getEntriesByType('navigation').length === 1), 'sem faixa e sem recarregar');
  // voltou antes da janela: nada é refeito
  const s4 = await st(m);
  await vis(m, true); await sleep(500); await vis(m, false); await sleep(800);
  const s5 = await st(m);
  ok(s5.n === s4.n && s5.last === 1, 'escondido e de volta antes da janela: a mesma conexão', s5);

  // computador: a aba escondida segue conectada
  const d = await open(false);
  ok(await d.evaluate(() => !matchMedia('(pointer: coarse)').matches), 'página de computador');
  const d0 = await st(d);
  await vis(d, true); await sleep(2800);
  const d1 = await st(d);
  ok(d1.last === 1 && d1.n === d0.n, 'computador escondido: a conexão segue aberta', d1);
} finally { await browser.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo'); process.exit(fails ? 1 : 0);
