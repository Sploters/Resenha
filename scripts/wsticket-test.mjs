// WebSocket sem a chave da sessão na URL (server/wsticket.js, public/state.js wsTicket): /gateway e /voz-tunel recusam
// ?token=<chave> (401) e abrem com um bilhete de uso único pedido com o cabeçalho Authorization (POST /api/ws-ticket):
// vale uma vez, vence (aqui em 1,5 s), morre com a sessão. E o app de verdade conecta e reconecta só com bilhetes.
// Transição (legacyTokenUntil): por 7 dias depois da atualização, ?token= ainda abre, para a página aberta antes dela
// (código antigo) reconectar e receber a versão nova no READY; depois disso, 401. Nesse prazo, a chave que vem na URL não
// pode aparecer em nenhum log do servidor (saída do processo, arquivos da pasta de dados).
// Uso: node scripts/wsticket-test.mjs   (BROWSER=caminho do Chrome/Edge)
import puppeteer from 'puppeteer-core';
import WebSocket from 'ws';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { ownServer } from './test-server.mjs';
import { legacyTokenUntil } from '../server/wsticket.js';
const EXE = process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
console.log('transição (data guardada na pasta de dados)');
{
  const dir = './.testdata-wsticket-t', D = 864e5, t0 = Date.UTC(2026, 0, 1);
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
  ok(legacyTokenUntil(dir, { days: 7, now: t0 }) === t0 + 7 * D, 'primeira subida: vale 7 dias a partir de agora');
  ok(fs.readFileSync(dir + '/ws-bilhete-desde', 'utf8') === String(t0), 'guarda a data da primeira subida');
  ok(legacyTokenUntil(dir, { days: 7, now: t0 + 3 * D }) === t0 + 7 * D, 'reinícios depois não renovam o prazo');
  ok(legacyTokenUntil(dir, { days: 0, now: t0 }) === 0, 'WS_TOKEN_TRANSICAO_DIAS=0: não vale');
  fs.rmSync(dir, { recursive: true, force: true });
}
const BASE = await ownServer('wsticket', 3279, 41079, { WS_URL_TOKEN: '', WS_TOKEN_TRANSICAO_DIAS: '0', WS_TICKET_MS: '1500' }); // como na instalação, passada a transição: ?token= desligado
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

console.log('servidor recém-atualizado (transição)');
{
  // sobe aqui (não pelo ownServer) para guardar tudo o que o servidor escreve na saída
  const D2 = './.testdata-wsticket2', B2 = 'http://localhost:3280'; let out = '';
  fs.rmSync(D2, { recursive: true, force: true });
  const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, WS_URL_TOKEN: '', WS_TOKEN_TRANSICAO_DIAS: '', PORT: '3280', HTTPS: '0', DATA_DIR: D2, RTC_PORT: '41080', RTC_IPS: '127.0.0.1', HEALTH_DISK_PCT: '0', HEALTH_MEM_PCT: '0', HEALTH_CPU_PCT: '101' }, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stdout.on('data', (c) => { out += c; }); srv.stderr.on('data', (c) => { out += c; });
  process.on('exit', () => { try { srv.kill(); } catch { } });
  for (let i = 0; i < 150 && !(await fetch(B2 + '/api/server-info').then(() => true, () => false)); i++) await sleep(200);
  const t = (await fetch(B2 + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'bia', password: 'Teste.senha-123' }) }).then((r) => r.json())).token;
  const W2 = B2.replace('http', 'ws');
  // a página antiga abre /gateway?token=: tem que entrar e receber o READY com a versão da interface (public/uiupdate.js)
  const ready = await new Promise((res) => {
    const ws = new WebSocket(`${W2}/gateway?token=${t}&tab=velha`), done = (x) => { res(x); try { ws.terminate(); } catch { } };
    ws.on('message', (m) => { const { t: k, d } = JSON.parse(m); if (k === 'READY') done({ s: 101, ui: d.ui }); });
    ws.on('unexpected-response', (_q, r) => done({ s: r.statusCode })); ws.on('error', () => done({ s: 0 }));
    setTimeout(() => done({ s: -1 }), 15000);
  });
  ok(ready.s === 101 && typeof ready.ui === 'string' && ready.ui.length > 0, 'página aberta antes da atualização: /gateway?token= entra e recebe a versão nova no READY', ready);
  ok((await new Promise((res) => { const ws = new WebSocket(`${W2}/voz-tunel?token=${t}`), done = (x) => { res(x); try { ws.terminate(); } catch { } }; ws.on('unexpected-response', (_q, r) => done(r.statusCode)); ws.on('open', () => done(101)); ws.on('error', () => done(0)); })) !== 401, '/voz-tunel?token= passa do login na transição');
  ok((await new Promise((res) => { const ws = new WebSocket(`${W2}/gateway?token=inventada`); ws.on('unexpected-response', (_q, r) => res(r.statusCode)); ws.on('open', () => { res(101); ws.terminate(); }); ws.on('error', () => res(0)); })) === 401, 'na transição, chave inventada continua 401');
  // outros caminhos com a chave na URL (endereço errado, página, API): nada disso pode ir para log
  await new Promise((res) => { const ws = new WebSocket(`${W2}/outro?token=${t}`); ws.on('error', res); ws.on('unexpected-response', res); ws.on('close', res); });
  for (const p of [`/?token=${t}`, `/api/nada?token=${t}`, `/api/users/@me?token=${t}`]) await fetch(B2 + p).catch(() => { });
  // upgrade sem login com um endereço que nem vira URL: antes derrubava o servidor (erro fora do express) e imprimia a URL
  const UPG = ['Host: x', 'Upgrade: websocket', 'Connection: Upgrade', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version: 13'];
  const raw = (target) => new Promise((res) => { const c = net.connect(3280, '127.0.0.1', () => c.write([`GET ${target} HTTP/1.1`, ...UPG, '', ''].join('\r\n'))); c.on('close', res); c.on('error', res); setTimeout(() => { c.destroy(); res(); }, 3000); });
  await raw(`//[?token=${t}`); await raw('//['); await sleep(500);
  ok(await fetch(B2 + '/api/server-info').then((r) => r.ok, () => false), 'upgrade com endereço que não vira URL ("//["): o servidor continua no ar');
  await sleep(1500); srv.kill(); await sleep(800);
  const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]);
  const leaks = files(D2).filter((p) => fs.readFileSync(p).includes(t));
  ok(out.length > 0 && !out.includes(t), 'a chave que veio na URL não aparece na saída do servidor (logs)', { bytes: out.length });
  ok(!leaks.length, 'nem em nenhum arquivo da pasta de dados (banco, telemetria, logs)', leaks);
  fs.rmSync(D2, { recursive: true, force: true });
}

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
