// WebSocket sem a chave da sessão na URL (server/wsticket.js, public/state.js wsTicket): /gateway e /voz-tunel recusam
// ?token=<chave> (401) e abrem com um bilhete de uso único pedido com o cabeçalho Authorization (POST /api/ws-ticket):
// vale uma vez, vence (aqui em 1,5 s), morre com a sessão. E o app de verdade conecta e reconecta só com bilhetes.
// Uso: node scripts/wsticket-test.mjs   (BROWSER=caminho do Chrome/Edge)
import puppeteer from 'puppeteer-core';
import WebSocket from 'ws';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('wsticket', 3279, 41079, { WS_URL_TOKEN: '', WS_TICKET_MS: '1500' }); // como na instalação: ?token= desligado
const WSB = BASE.replace('http', 'ws');
const call = async (m, p, tok) => { const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: m === 'POST' && p === '/register' ? JSON.stringify({ username: 'ana', password: 'Teste.senha-123' }) : undefined }); return { s: r.status, cc: r.headers.get('cache-control') || '', j: await r.json().catch(() => ({})) }; };
// abre o WebSocket: { s: 101 } abriu; { s: 401 } recusado; { s: 0 } caiu sem resposta HTTP
const tryWs = (path) => new Promise((res) => {
  const ws = new WebSocket(WSB + path); const done = (x) => { res(x); try { ws.terminate(); } catch { } };
  ws.on('unexpected-response', (_q, r) => done({ s: r.statusCode }));
  ws.on('open', () => done({ s: 101 }));
  ws.on('error', () => done({ s: 0 }));
});
const tok = (await call('POST', '/register')).j.token;
const ticket = async (t = tok) => (await call('POST', '/ws-ticket', t)).j.ticket;

console.log('servidor');
ok((await tryWs(`/gateway?token=${tok}`)).s === 401, '/gateway?token=<chave> é recusado (401)');
ok((await tryWs(`/voz-tunel?token=${tok}`)).s === 401, '/voz-tunel?token=<chave> é recusado (401)');
const noAuth = await call('POST', '/ws-ticket');
ok(noAuth.s === 401, 'bilhete sem login: 401', noAuth.s);
const t1r = await call('POST', '/ws-ticket', tok);
ok(t1r.s === 200 && typeof t1r.j.ticket === 'string' && t1r.j.ticket.length >= 32 && !t1r.j.ticket.includes(tok), 'bilhete com login: 200, diferente da chave', t1r.s);
ok(/no-store/.test(t1r.cc), 'bilhete: Cache-Control no-store', t1r.cc);
ok((await tryWs(`/gateway?ticket=${t1r.j.ticket}`)).s === 101, '/gateway?ticket=<bilhete> abre');
ok((await tryWs(`/gateway?ticket=${t1r.j.ticket}`)).s === 401, 'o mesmo bilhete de novo: 401 (uso único)');
const t2 = await ticket(); await sleep(1700);
ok((await tryWs(`/gateway?ticket=${t2}`)).s === 401, 'bilhete vencido: 401');
ok((await tryWs('/gateway?ticket=inventado123')).s === 401, 'bilhete inventado: 401');
ok((await tryWs(`/voz-tunel?ticket=${await ticket()}`)).s !== 401, '/voz-tunel?ticket=<bilhete> passa do login');
ok((await tryWs('/voz-tunel?ticket=inventado123')).s === 401, '/voz-tunel com bilhete inventado: 401');
const tok2 = (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ana', password: 'Teste.senha-123' }) }).then((r) => r.json())).token;
const t3 = await ticket(tok2); await call('POST', '/logout', tok2);
ok((await tryWs(`/gateway?ticket=${t3}`)).s === 401, 'saiu da conta (sessão apagada): o bilhete pendente não abre');

console.log('app de verdade (navegador)');
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const p = await (await browser.createBrowserContext()).newPage();
  p.on('pageerror', (e) => { console.log('  PAGEERR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => {
    localStorage.lc_token = t;
    const W = window.WebSocket; window.__ws = [];
    window.WebSocket = function (...x) { const s = new W(...x); window.__ws.push(s); return s; };
    window.WebSocket.prototype = W.prototype; Object.assign(window.WebSocket, { OPEN: 1, CLOSED: 3, CONNECTING: 0, CLOSING: 2 });
  }, tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap', { timeout: 120000 });
  await p.waitForFunction(() => window.__ws.some((s) => /\/gateway\?/.test(s.url) && s.readyState === 1), { timeout: 15000 }).catch(() => { });
  let urls = await p.evaluate(() => window.__ws.map((s) => s.url));
  ok(urls.some((u) => /\/gateway\?ticket=[\w-]{32,}/.test(u)) && await p.evaluate(() => window.__ws.at(-1).readyState === 1), 'o app abre o /gateway com bilhete', urls.length);
  ok(urls.every((u) => !u.includes(tok) && !/[?&]token=/.test(u)), 'nenhuma URL de WebSocket leva a chave da sessão');
  const n = urls.length;
  await p.evaluate(() => window.__ws.at(-1).close()); // a conexão cai: o app reconecta com um bilhete novo
  await p.waitForFunction((k) => window.__ws.length > k && window.__ws.at(-1).readyState === 1, { timeout: 20000 }, n).catch(() => { });
  urls = await p.evaluate(() => window.__ws.map((s) => s.url));
  const [a, b] = [urls[n - 1], urls.at(-1)].map((u) => new URL(u).searchParams.get('ticket'));
  ok(urls.length > n && await p.evaluate(() => window.__ws.at(-1).readyState === 1) && a && b && a !== b, 'caiu: reconecta com outro bilhete', { antes: n, depois: urls.length });
  ok(urls.every((u) => !u.includes(tok)), 'nem na reconexão a chave vai na URL');
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nwsticket-test: tudo ok');
process.exit(fails ? 1 : 0);
