// VPN com o IP de quem acessa (server/vpnproxy.js + porta interna VPN_PROXY_PORT, server/clientip.js):
// - antes, toda conexão da VPN chegava com o endereço da entrada do Docker e os limites de tentativa juntavam todo mundo;
//   aqui duas pessoas "da VPN" (127.0.0.2 e 127.0.0.3) passam pelo encaminhador: os erros de uma não fazem a outra esperar;
// - a linha PROXY só vale vinda do encaminhador (VPN_PROXY_FROM) e só na porta interna; linha errada derruba a conexão;
// - a 3443 direta continua funcionando como antes.
// Uso: node scripts/vpn-ip-test.mjs
import https from 'node:https';
import net from 'node:net';
import { ownServer } from './test-server.mjs';
import { startForwarder, proxyLine } from '../server/vpnproxy.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const HTTPS_P = 3512, VPN_P = 3513, FWD_P = 3514;
const BASE = await ownServer('vpnip', 3511, 41811, { HTTPS: '1', HTTPS_PORT: String(HTTPS_P), VPN_PROXY_PORT: String(VPN_P), VPN_PROXY_FROM: '127.0.0.1', HOST: '127.0.0.1' });
// pedido HTTPS por uma porta, saindo de um endereço (localAddress): status e corpo, ou o erro
const req = (port, method, path, body, localAddress) => new Promise((res) => {
  const data = body ? JSON.stringify(body) : null;
  const r = https.request({ host: '127.0.0.1', port, method, path: '/api' + path, localAddress, rejectUnauthorized: false, agent: false,
    headers: { 'content-type': 'application/json', ...(data ? { 'content-length': Buffer.byteLength(data) } : {}) } }, (x) => {
    let s = ''; x.on('data', (d) => { s += d; }); x.on('end', () => { let j = {}; try { j = JSON.parse(s); } catch { } res({ s: x.statusCode, j }); });
  });
  r.on('error', (e) => res({ s: 0, err: e.code || e.message })); r.setTimeout(8000, () => r.destroy(new Error('timeout')));
  if (data) r.write(data); r.end();
});
for (let i = 0; i < 100 && (await req(HTTPS_P, 'GET', '/server-info')).s !== 200; i++) await sleep(200);
const PW = 'Teste.senha-123';
const reg = await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'bia', password: PW }) });
ok(reg.status === 200, 'conta de teste criada', reg.status);

console.log('linha PROXY');
ok(proxyLine('::ffff:100.64.0.7', '::ffff:192.168.0.10', 51000, 3443) === 'PROXY TCP4 100.64.0.7 192.168.0.10 51000 3443\r\n', 'IPv4 (inclusive o mapeado em IPv6)');
ok(proxyLine('fd7a::1', 'fd7a::2', 1, 2) === 'PROXY TCP6 fd7a::1 fd7a::2 1 2\r\n', 'IPv6');
ok(proxyLine('100.64.0.7', 'fd7a::2', 1, 2) === 'PROXY UNKNOWN\r\n', 'famílias diferentes: UNKNOWN');

console.log('pelo encaminhador, cada pessoa com o seu IP');
const fwd = startForwarder({ listen: FWD_P, host: '127.0.0.1', toHost: '127.0.0.1', toPort: VPN_P }); await sleep(300);
const via = (method, path, body, from) => req(FWD_P, method, path, body, from);
ok((await via('GET', '/server-info', null, '127.0.0.2')).s === 200, 'o site abre pelo encaminhador (HTTPS do próprio Resenha)');
const errs = []; for (let i = 0; i < 30; i++) errs.push((await via('POST', '/login', { username: 'ninguem' + i, password: 'errada' }, '127.0.0.2')).s);
ok(errs.every((s) => s === 401), '30 senhas erradas de uma pessoa (127.0.0.2)', [...new Set(errs)]);
const a = await via('POST', '/login', { username: 'bia', password: PW }, '127.0.0.2');
ok(a.s === 429, 'quem errou espera (limite do IP)', a.s);
const b = await via('POST', '/login', { username: 'bia', password: PW }, '127.0.0.3');
ok(b.s === 200 && !!b.j.token, 'outra pessoa da VPN (127.0.0.3) entra: os erros da primeira não contam para ela', b.s);

console.log('a linha PROXY só vale do encaminhador');
const direto = await new Promise((res) => {
  const c = net.connect({ host: '127.0.0.1', port: VPN_P, localAddress: '127.0.0.4' }, () => c.write('PROXY TCP4 9.9.9.9 127.0.0.1 1 2\r\n'));
  c.on('close', () => res('fechou')); c.on('error', () => res('fechou')); c.setTimeout(4000, () => { c.destroy(); res('aberta'); });
});
ok(direto === 'fechou', 'de outro endereço na porta interna: a conexão cai', direto);
const lixo = await new Promise((res) => {
  const c = net.connect({ host: '127.0.0.1', port: VPN_P }, () => c.write('GET / HTTP/1.1\r\n'));
  c.on('close', () => res('fechou')); c.on('error', () => res('fechou')); c.setTimeout(4000, () => { c.destroy(); res('aberta'); });
});
ok(lixo === 'fechou', 'sem a linha PROXY (pedido direto): a conexão cai', lixo);
const semIp = await new Promise((res) => {
  const c = net.connect({ host: '127.0.0.1', port: VPN_P }, () => c.write('PROXY UNKNOWN\r\nGET / HTTP/1.1\r\n'));
  c.on('close', () => res('fechou')); c.on('error', () => res('fechou')); c.setTimeout(4000, () => { c.destroy(); res('aberta'); });
});
ok(semIp === 'fechou', 'linha PROXY sem IP (UNKNOWN), mesmo do encaminhador: a conexão cai (não segue como 127.0.0.1)', semIp);

console.log('a 3443 direta continua');
ok((await req(HTTPS_P, 'GET', '/server-info')).s === 200, 'HTTPS direto (sem o encaminhador) abre como antes');

fwd.close();
console.log(fails ? `\n${fails} FALHA(S)` : '\nvpn-ip-test: tudo ok');
process.exit(fails ? 1 : 0);
