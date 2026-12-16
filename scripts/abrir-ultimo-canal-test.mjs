// Abrir o app no último canal (public/lastspot.js openingChannel + app.js prefetch; chat.js onscroll), com a conexão
// (WebSocket) atrasada como num túnel lento e a tela montada pela cópia guardada (public/bootcache.js):
// - as mensagens do canal que a 1ª tela abre saem já na abertura, antes de a conexão abrir, uma vez só;
// - quando o READY de verdade remonta a tela, a caixa antiga não busca 50 mensagens antigas (antes buscava a cada abertura);
// - no celular, sem endereço, nada é pedido de antemão (lá a 1ª tela é a lista, não o último canal).
// Uso: node scripts/abrir-ultimo-canal-test.mjs   (PORT=3447)
import puppeteer from 'puppeteer-core';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const PORT = +(process.env.PORT || 3447), BASE = `http://localhost:${PORT}`, DIR = './.testdata-abrircanal';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
execFileSync(process.execPath, ['scripts/load/seed.mjs', '2'], { windowsHide: true, env: { ...process.env, DATA_DIR: DIR, MSGS: '80' }, stdio: 'ignore' });
const meta = JSON.parse(fs.readFileSync(DIR + '/load.json', 'utf8')), CID = meta.channels[2];
const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT: String(PORT), HTTPS: '0', DATA_DIR: DIR, RTC_PORT: '41447', RTC_IPS: '127.0.0.1' }, stdio: 'ignore' });
process.on('exit', () => { try { srv.kill(); } catch { } });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
// pedidos à API (hora e endereço) e a hora em que o WebSocket foi criado; ele só abre 1 s depois (túnel lento)
const watch = () => {
  if (!location.protocol.startsWith('http')) return;
  localStorage.lc_token = 'load-0'; window.__api = []; window.__ws = 0;
  const F = window.fetch; window.fetch = function (u, ...x) { const s = String(u?.url || u); if (s.includes('/api/')) window.__api.push({ u: s.replace(location.origin, ''), at: performance.now() }); return F.call(this, u, ...x); };
  const W = window.WebSocket;
  window.WebSocket = function (url, p) {
    window.__ws ||= performance.now();
    const fake = new EventTarget(); let real = null;
    Object.assign(fake, { readyState: 0, send: (m) => real?.send(m), close: (c, r) => { if (real) real.close(c, r); else { fake.readyState = 3; setTimeout(() => fake.onclose?.({ code: c || 1000 })); } } });
    setTimeout(() => {
      if (fake.readyState === 3) return;
      real = new W(url, p);
      real.onopen = (e) => { fake.readyState = 1; fake.onopen?.(e); };
      real.onmessage = (e) => fake.onmessage?.(e);
      real.onclose = (e) => { fake.readyState = 3; fake.onclose?.(e); };
      real.onerror = (e) => fake.onerror?.(e);
    }, 1000);
    return fake;
  };
  Object.assign(window.WebSocket, { OPEN: 1, CLOSED: 3, CONNECTING: 0, CLOSING: 2 });
};
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 800 });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.evaluateOnNewDocument(watch);
  // 1ª abertura: entra no canal (fica guardado como o último) e a cópia do READY é guardada
  await p.goto(`${BASE}/#/${meta.guild}/${CID}`);
  await p.waitForFunction(() => document.querySelectorAll('#msgs .msg').length >= 40, { timeout: 30000 }); await sleep(3000);
  // 2ª abertura, sem endereço: volta ao último canal
  await p.goto('about:blank'); await p.goto(BASE + '/');
  await p.waitForFunction(() => document.querySelectorAll('#msgs .msg').length >= 40, { timeout: 30000 });
  await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 30000 }); await sleep(2500); // o READY de verdade chegou e remontou a tela
  const r = await p.evaluate(() => ({ hash: location.hash, ws: window.__ws, api: window.__api }));
  const msgs = r.api.filter(x => x.u.startsWith(`/api/channels/`) && x.u.includes('/messages?limit=50') && !x.u.includes('&'));
  ok(r.hash === `#/${meta.guild}/${CID}`, 'sem endereço, abre no último canal', r.hash);
  ok(msgs.length >= 1 && msgs[0].at < r.ws && msgs[0].u.includes(CID), 'as mensagens dele saem antes de a conexão abrir', { pedido: Math.round(msgs[0]?.at ?? -1), conexao: Math.round(r.ws) });
  ok(msgs.filter(x => x.at < r.ws + 1000).length === 1, 'e uma vez só até a conexão abrir', msgs.map(x => Math.round(x.at)));
  const older = r.api.filter(x => x.u.includes('&before='));
  ok(!older.length, 'o READY de verdade remonta a tela sem buscar mensagens antigas', older.map(x => x.u));
  ok(await p.evaluate((cid) => window.__lc.S.messages.get(cid)?.length, CID) <= 60, 'e sem guardar mensagens antigas de sobra', await p.evaluate((cid) => window.__lc.S.messages.get(cid)?.length, CID));
  // o caso do app de PC: o READY de verdade remonta a tela logo depois da cópia, com o rolar da caixa antiga ainda
  // pendente; ela já saiu da tela (scrollTop 0) e não pode buscar nada
  const d = await p.evaluate(async () => {
    const old = document.querySelector('#msgs'), n0 = window.__api.length;
    (await window.__lc.import('mainview.js')).renderMain(); await new Promise(r => setTimeout(r, 100));
    old.dispatchEvent(new Event('scroll')); await new Promise(r => setTimeout(r, 1000));
    return { remontou: !old.isConnected && !!document.querySelector('#msgs'), antigas: window.__api.slice(n0).filter(x => x.u.includes('&before=')).map(x => x.u) };
  });
  ok(d.remontou && !d.antigas.length, 'caixa que saiu da tela não busca mensagens antigas ao rolar', d);
  ok(!errs.length, 'sem erros na página', errs.slice(0, 3));
  // celular, sem endereço: a 1ª tela não é o último canal, então nada de mensagens pedidas de antemão
  const m = await browser.newPage(); await m.setViewport({ width: 390, height: 800, isMobile: true, hasTouch: true });
  await m.evaluateOnNewDocument(watch); await m.goto(BASE + '/');
  await m.waitForFunction(() => window.__lc?.S?.synced, { timeout: 30000 });
  const mr = await m.evaluate(() => ({ ws: window.__ws, api: window.__api.filter(x => x.u.includes('/messages')).map(x => ({ u: x.u, at: x.at })) }));
  ok(!mr.api.some(x => x.at < mr.ws), 'celular sem endereço: nenhuma mensagem pedida antes da conexão', mr.api.map(x => x.u));
  await m.close();
} catch (e) { ok(false, 'erro: ' + e.message); }
await browser.close(); srv.kill(); await sleep(500);
fs.rmSync(DIR, { recursive: true, force: true });
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
