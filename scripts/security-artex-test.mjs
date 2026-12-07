// Achados do pentest (ARTEX) num servidor local:
// 1) caminho com ".." (inclusive depois de "//" ou codificado) não entrega arquivo de fora da pasta pedida: nem o código
//    original de public/ (antes "/files//../app.js" devolvia o app.js sem minificar, com comentários), nem a pasta de dados;
//    o envio de verdade continua baixando.
// 2) limite de senhas erradas: um cabeçalho de IP inventado (X-Forwarded-For, X-Real-IP, CF-Connecting-IP) numa conexão
//    que não vem do túnel configurado não abre um contador novo (antes cada IP inventado tinha o seu). Pela porta interna
//    do túnel (TUNNEL_PORT) vale o CF-Connecting-IP, um contador por pessoa, e o X-Forwarded-For continua sem valer.
// Uso: node scripts/security-artex-test.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import { rmRetry } from './rmretry.mjs';
const PORT = 3418, TPORT = 3419, DATA = './.testdata-artex', BASE = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
rmRetry(DATA);
const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT: String(PORT), HTTPS: '0', DATA_DIR: DATA, EXIT_WITH_PARENT: '1', TRUST_PROXY: '', TRUST_PROXY_FROM: '', TUNNEL_PORT: String(TPORT) }, stdio: 'ignore' });
try {
  for (let i = 0; i < 300; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(100); } }
  // pedido com o caminho exatamente como escrito (fetch e curl tiram o ".." antes de mandar)
  const raw = (p, headers = {}, method = 'GET', body = null, port = PORT) => new Promise((res) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (x) => { let b = ''; x.on('data', (d) => { b += d; }).on('end', () => res({ s: x.statusCode, b })); });
    r.on('error', (e) => res({ s: 0, b: e.code || String(e) })); if (body) r.write(body); r.end();
  });

  console.log('achado 1: caminho com ".."');
  fs.writeFileSync(DATA + '/segredo.txt', 'NAO-DEVIA-SAIR');
  const src = fs.readFileSync('public/app.js', 'utf8');
  for (const p of ['/files//../app.js', '/x//../app.js', '/files//..%2fapp.js', '/files/%2e%2e/app.js', '/%2e%2e/server/index.js', '/files//../segredo.txt', '/files/..%2fsegredo.txt', '/files//..', '/files//../uploads/']) {
    const r = await raw(p);
    ok(r.s === 404 && !r.b.includes('NAO-DEVIA-SAIR') && !r.b.includes(src.slice(0, 60)), `${p} → 404, sem conteúdo de fora`, r.s);
  }
  ok((await raw('/app.js')).s === 200, '/app.js continua 200');
  const reg = await (await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ana', password: 'Teste.senha-123' }) })).json();
  const up = await (await fetch(BASE + '/api/upload?name=nota.txt', { method: 'POST', headers: { authorization: 'Bearer ' + reg.token, 'content-type': 'text/plain' }, body: 'conteudo do envio' })).json();
  const url = Object.values(up).find((v) => typeof v === 'string' && v.startsWith('/files/'));
  const got = url ? await raw(url) : { s: 0, b: '' };
  ok(got.s === 200 && got.b === 'conteudo do envio', 'envio de verdade continua baixando', { url: !!url, s: got.s });
  ok((await raw('/files/.' + (url || '/x').split('/')[2])).s === 404, 'nome começando com "." é 404');

  console.log('achado 2: cabeçalho de IP inventado no limite de login');
  const login = (h = {}, u = 'naoexiste') => raw('/api/login', { 'content-type': 'application/json', ...h }, 'POST', JSON.stringify({ username: u, password: 'x' }));
  let s = 0; for (let i = 0; i < 40 && s !== 429; i++) s = (await login({}, 'naoexiste' + i)).s;
  ok(s === 429, 'sem cabeçalho: bloqueia (429) depois de muitas senhas erradas', s);
  for (const [h, v] of [['x-forwarded-for', '9.9.9.9'], ['x-real-ip', '9.9.9.8'], ['cf-connecting-ip', '9.9.9.7'], ['x-forwarded-for', '9.9.9.6, 1.1.1.1']]) {
    const r = await login({ [h]: v }, 'outro-' + h);
    ok(r.s === 429, `${h}: ${v} não abre contador novo (continua 429)`, r.s);
  }
  // pela porta interna do túnel: o CF-Connecting-IP vale (um contador por pessoa); o X-Forwarded-For não
  const viaTunnel = (h, u) => raw('/api/login', { 'content-type': 'application/json', ...h }, 'POST', JSON.stringify({ username: u, password: 'x' }), TPORT);
  let t = 0; for (let i = 0; i < 40 && t !== 429; i++) t = (await viaTunnel({ 'cf-connecting-ip': '203.0.113.10' }, 't' + i)).s;
  ok(t === 429, 'túnel: quem errou demais (CF-Connecting-IP) fica bloqueado', t);
  ok((await viaTunnel({ 'cf-connecting-ip': '203.0.113.11' }, 'outra')).s === 401, 'túnel: outra pessoa pelo mesmo túnel continua tentando (401)');
  ok((await viaTunnel({ 'x-forwarded-for': '203.0.113.12' }, 'xff')).s === 429, 'túnel: X-Forwarded-For não vale (cai no IP da conexão, já bloqueado)');
  ok((await login({ 'cf-connecting-ip': '203.0.113.11' }, 'porta-normal')).s === 429, 'porta normal: o CF-Connecting-IP não vale');
  // regras do clientIp, sem servidor: só o túnel configurado e só o CF-Connecting-IP
  const { clientIp } = await import("../server/clientip.js");
  const req = (from, h = {}) => ({ socket: { remoteAddress: from }, headers: h });
  const env = (v) => { process.env.TRUST_PROXY_FROM = v; delete process.env.TRUST_PROXY; };
  env("");
  ok(clientIp(req("127.0.0.1", { "cf-connecting-ip": "203.0.113.5" })) === "127.0.0.1", "sem TRUST_PROXY_FROM: nem a própria máquina vale pelo cabeçalho");
  ok(clientIp(req("172.17.0.1", { "cf-connecting-ip": "203.0.113.5" })) === "172.17.0.1", "rede do Docker (172.16–31) não é confiável por si só");
  env("172.17.0.9, 127.0.0.1");
  ok(clientIp(req("::ffff:172.17.0.9", { "cf-connecting-ip": "203.0.113.5" })) === "203.0.113.5", "túnel configurado: vale o CF-Connecting-IP");
  ok(clientIp(req("172.17.0.9", { "x-forwarded-for": "203.0.113.6", "x-real-ip": "203.0.113.7" })) === "172.17.0.9", "túnel configurado: X-Forwarded-For e X-Real-IP não valem");
  ok(clientIp(req("172.17.0.9", { "cf-connecting-ip": "nao-e-ip" })) === "172.17.0.9", "CF-Connecting-IP inválido: IP da conexão");
  ok(clientIp(req("172.17.0.1", { "cf-connecting-ip": "203.0.113.5" })) === "172.17.0.1", "outro endereço da mesma rede: não vale");
  env(""); process.env.TUNNEL_PORT = "3001";
  ok(clientIp({ socket: { remoteAddress: "172.18.0.3", localPort: 3001 }, headers: { "cf-connecting-ip": "203.0.113.5" } }) === "203.0.113.5", "chegou pela porta do túnel: vale o CF-Connecting-IP");
  ok(clientIp({ socket: { remoteAddress: "172.18.0.3", localPort: 3000 }, headers: { "cf-connecting-ip": "203.0.113.5" } }) === "172.18.0.3", "mesmo endereço pela porta normal: não vale");
  env("172.17.0.9"); process.env.TRUST_PROXY = "0";
  ok(clientIp(req("172.17.0.9", { "cf-connecting-ip": "203.0.113.5" })) === "172.17.0.9", "TRUST_PROXY=0 desliga o TRUST_PROXY_FROM");
  ok(clientIp({ socket: { remoteAddress: "172.18.0.3", localPort: 3001 }, headers: { "cf-connecting-ip": "203.0.113.5" } }) === "172.18.0.3", "TRUST_PROXY=0 desliga a porta do túnel");
} finally { srv.kill(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nsecurity-artex-test: tudo ok');
process.exit(fails ? 1 : 0);
