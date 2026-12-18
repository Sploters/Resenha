// Atualizar o app sem derrubar ninguém (server/supervisor.js): a voz no processo dela (server/voz.js com VOZ_SOCK, como o
// container resenha-voz) e o app pelo supervisor (como o container resenha). Durante a troca:
//  - nenhum pedido HTTP falha (um a cada 25 ms o tempo todo), só alguns demoram um pouco;
//  - a conexão em tempo real recebe 1012 e volta no app novo em menos de 1,5 s (antes: o app novo só subia depois);
//  - o app novo liga na voz só depois de o velho soltar (retrato das salas) e a voz continua de pé;
//  - os dados continuam (mensagem de antes da troca) e uma 2ª troca também funciona;
//  - app novo que não sobe (erro de código): o de antes continua atendendo e o log diz "troca falhou".
// Uso: node scripts/troca-sem-queda-test.mjs
// tempo-ci: 40
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
const WIN = process.platform === 'win32';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await sleep(100); } return false; };

const PORT = 3797, DIR = path.resolve('.testdata-troca'), CTRL = path.join(DIR, 'voz');
const SOCK = WIN ? '\\\\.\\pipe\\rtroca-' + process.pid + '.sock' : path.join(CTRL, 'voz.sock');
fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(CTRL, { recursive: true });
let log = '';
const procs = new Set();
const run = (file, env, tag, ipc = false) => {
  const p = spawn(process.execPath, [file], { windowsHide: true, env: { ...process.env, DATA_DIR: DIR, WS_URL_TOKEN: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe', ...(ipc ? ['ipc'] : [])] });
  procs.add(p); p.stdout.on('data', (c) => { log += `[${tag}] ` + c; }); p.stderr.on('data', (c) => { log += `[${tag}] ` + c; }); p.on('exit', () => procs.delete(p)); return p;
};
const killAll = () => { for (const p of procs) try { if (WIN) execFileSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); else p.kill('SIGKILL'); } catch { } };
process.on('exit', killAll);
const voz = run('server/voz.js', { VOZ_SOCK: SOCK, RTC_PORT: '41530', RTC_IPS: '127.0.0.1', RTC_NATIVE_PORTS: '41531-41533', RTC_EXTRA_PORT: '41534', RTC_IP6_PORT: '41535', RTC_LAN_PORT: '41536' }, 'voz');
await sleep(1200);
const sup = run('server/supervisor.js', { LC_VOZ_SOCK: SOCK, LC_VOZ_DIR: CTRL, PORT: String(PORT), HTTPS: '0' }, 'app', true);
const BASE = `http://localhost:${PORT}`;
const up = () => fetch(BASE + '/api/server-info').then(r => r.ok, () => false);
try {
  if (!await until(up, 40000)) throw new Error('servidor não subiu');
  ok(await until(() => /app conectado pelo socket/.test(log), 10000), 'o app (filho do supervisor) liga na voz pelo socket');
  const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
  const ana = (await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' })).token;
  const g = await api(ana, 'POST', '/guilds', { name: 'Turma' });
  const cid = (await api(ana, 'GET', `/guilds/${g.id}/channels`)).channels.find(c => c.type === 0)?.id;
  await api(ana, 'POST', `/channels/${cid}/messages`, { content: 'antes da troca' });

  // conexão em tempo real que se refaz sozinha, como o app (1012: 1ª tentativa em 0,15 a 0,6 s, public/gateway.js)
  const gw = { closes: [], opens: 0, back: [] };
  const open = () => { const w = new WebSocket(`ws://localhost:${PORT}/gateway?token=${ana}`); w.on('open', () => { gw.opens++; if (gw.downAt) { gw.back.push(Date.now() - gw.downAt); gw.downAt = 0; } });
    w.on('close', (code) => { gw.closes.push(code); if (!gw.downAt) gw.downAt = Date.now(); setTimeout(open, code === 1012 ? 150 + Math.random() * 450 : 1000); }); w.on('error', () => { }); };
  open(); await until(() => gw.opens === 1, 10000);

  const troca = async (label) => {
    const http = { n: 0, fail: 0, slow: 0, max: 0 }; let polling = true;
    const poll = (async () => { while (polling) { const t = Date.now(); const r = await fetch(BASE + '/api/server-info').then(x => x.ok, () => false); const d = Date.now() - t; http.n++; if (!r) http.fail++; if (d > 300) http.slow++; http.max = Math.max(http.max, d); await sleep(25); } })();
    const before = (log.match(/troca feita/g) || []).length;
    sup.send({ lc: 'trocar' });
    const done = await until(() => (log.match(/troca feita/g) || []).length > before, 60000);
    await sleep(2500); polling = false; await poll;
    ok(done, `${label}: troca feita`, (log.match(/\[troca\][^\n]*/g) || []).slice(-3));
    ok(http.fail === 0, `${label}: nenhum pedido falhou (${http.n} pedidos, o mais lento ${http.max} ms)`, http);
    return http;
  };
  await troca('1ª troca');
  ok(await until(() => gw.back.length >= 1, 5000) && gw.closes.at(-1) === 1012 && gw.back[0] < 1500, 'a conexão em tempo real volta no app novo em menos de 1,5 s', gw);
  ok((log.match(/app conectado pelo socket/g) || []).length >= 2 && !/\[voz\][^\n]*(encerrando|SIGTERM)/.test(log), 'o app novo ligou na voz e a voz seguiu de pé');
  const order = log.indexOf('troca recebido: encerrando') < log.lastIndexOf('app conectado pelo socket');
  ok(order, 'o novo só ligou na voz depois de o velho começar a sair');
  const msgs = await api(ana, 'GET', `/channels/${cid}/messages`);
  ok(Array.isArray(msgs) && msgs.some(m => m.content === 'antes da troca'), 'os dados continuam no app novo');
  await troca('2ª troca');
  ok(await until(() => gw.back.length >= 2, 5000) && gw.back[1] < 1500, '2ª troca: a conexão volta em menos de 1,5 s', gw.back);

  // código quebrado: o app novo não sobe; o de antes continua atendendo
  const IDX = path.resolve('server/index.js'), orig = fs.readFileSync(IDX);
  try {
    fs.writeFileSync(IDX, Buffer.concat([Buffer.from('throw new Error("teste: app novo quebrado");\n'), orig]));
    const before = (log.match(/troca falhou/g) || []).length;
    sup.send({ lc: 'trocar' });
    ok(await until(() => (log.match(/troca falhou/g) || []).length > before, 30000), 'app novo quebrado: "troca falhou"', (log.match(/\[troca\][^\n]*/g) || []).slice(-2));
  } finally { fs.writeFileSync(IDX, orig); }
  ok(await up() && (await api(ana, 'GET', `/channels/${cid}/messages`)).length >= 1, 'e o app de antes continua atendendo');
} catch (e) { ok(false, 'erro: ' + e.message); console.log(log.slice(-3000)); }
finally {
  if (WIN) killAll(); else { sup.kill('SIGTERM'); await until(() => sup.exitCode !== null || sup.signalCode !== null, 15000); voz.kill('SIGTERM'); await sleep(500); killAll(); }
}
if (fails) console.log(log.slice(-2500));
fs.rmSync(DIR, { recursive: true, force: true });
console.log(fails ? `\n${fails} FALHA(S)` : '\ntroca-sem-queda-test: tudo ok');
process.exit(fails ? 1 : 0);
