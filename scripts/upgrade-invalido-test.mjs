// Pedido de abertura de WebSocket (upgrade) com um endereço que não vira URL, sem login: a conexão fecha, o servidor
// continua no ar e nada do endereço vai para a saída do processo. Vale na porta normal e na porta interna do Cloudflare
// Tunnel (TUNNEL_PORT). O upgrade é tratado fora do express, que não tem tratador de erro ali.
// Uso: node scripts/upgrade-invalido-test.mjs
import { spawn } from 'node:child_process';
import net from 'node:net';
import { rmRetry } from './rmretry.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const PORT = 3424, TPORT = 3425, DATA = './.testdata-upginv', MARK = 'marca-' + Math.random().toString(36).slice(2);
rmRetry(DATA);
let out = '';
const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT: String(PORT), TUNNEL_PORT: String(TPORT), HTTPS: '0', DATA_DIR: DATA, EXIT_WITH_PARENT: '1', RTC_PORT: '41424', RTC_IPS: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', (c) => { out += c; }); srv.stderr.on('data', (c) => { out += c; });
let exited = false; srv.on('exit', () => { exited = true; });
const alive = (port) => fetch(`http://localhost:${port}/api/server-info`).then((r) => r.ok, () => false);
// pedido cru: o cliente de WebSocket do Node recusaria montar esse endereço
const HDR = ['Host: x', 'Upgrade: websocket', 'Connection: Upgrade', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version: 13'];
const raw = (port, target) => new Promise((res) => {
  const c = net.connect(port, '127.0.0.1', () => c.write([`GET ${target} HTTP/1.1`, ...HDR, '', ''].join('\r\n')));
  let got = ''; c.on('data', (d) => { got += d; });
  const done = () => res(got.split('\r\n')[0]); c.on('close', done); c.on('error', done); setTimeout(() => { c.destroy(); done(); }, 3000);
});
try {
  for (let i = 0; i < 600 && !(await alive(PORT) && await alive(TPORT)); i++) await sleep(100);
  ok(await alive(PORT) && await alive(TPORT), 'servidor no ar (porta normal e porta interna do túnel)');
  for (const [port, nome] of [[PORT, 'porta normal'], [TPORT, 'porta interna do túnel']]) {
    for (const target of [`//[?token=${MARK}`, '//[', `http://[/gateway?ticket=${MARK}`]) {
      const r = await raw(port, target);
      ok(!/^HTTP\/1\.1 101/.test(r), `${nome}: upgrade com endereço inválido não abre`, r || '(fechou)');
    }
    await sleep(300);
    ok(!exited && await alive(port), `${nome}: o servidor continua no ar`);
  }
  // um upgrade normal sem login segue recusado (nada mudou para quem não tem bilhete/chave)
  ok(/401/.test(await raw(PORT, '/gateway?token=inventada')), 'upgrade válido sem login: 401 como antes');
  await sleep(500);
  ok(!out.includes(MARK) && !out.includes('//['), 'nada do endereço pedido aparece na saída do servidor', { bytes: out.length });
  ok(!/Invalid URL|TypeError/.test(out), 'nenhum erro na saída', out.match(/.*(Invalid URL|TypeError).*/)?.[0]);
} finally { srv.kill(); await sleep(500); rmRetry(DATA); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nupgrade-invalido-test: tudo ok');
process.exit(fails ? 1 : 0);
