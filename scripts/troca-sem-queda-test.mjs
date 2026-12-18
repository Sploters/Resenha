// Atualizar o app sem derrubar ninguém (server/supervisor.js): a voz no processo dela (server/voz.js com VOZ_SOCK, como o
// container resenha-voz) e o app pelo supervisor (como o container resenha). Confere:
//  - antes x depois, com o cliente de cada época: o reinício de antes (o velho sai, a porta fecha, o novo sobe) e a troca
//    sem queda. Mede o tempo até a conexão em tempo real voltar e quantos pedidos HTTP falharam (um a cada 25 ms; como o
//    navegador, um pedido numa conexão reaproveitada que o servidor acabou de fechar é repetido uma vez);
//  - nunca dois apps juntos: o novo só carrega (banco e migrações, trabalhos de fundo, retomada) depois que o velho saiu,
//    e nenhum "database is locked";
//  - página que chega no meio da troca espera e recebe o estado completo (READY com o servidor, mensagens de antes);
//  - a voz segue de pé e o app novo liga nela; HTTPS também é atendido pelo app novo; dados continuam;
//  - código novo quebrado: o ensaio pega, a troca não acontece e o app de antes continua atendendo.
// Uso: node scripts/troca-sem-queda-test.mjs
// tempo-ci: 90
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import WebSocket from 'ws';
const WIN = process.platform === 'win32';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await sleep(50); } return false; };
const count = (re) => (log.match(re) || []).length;

const PORT = 3797, HTTPS_PORT = 3798, DIR = path.resolve('.testdata-troca'), CTRL = path.join(DIR, 'voz');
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
const sup = run('server/supervisor.js', { LC_VOZ_SOCK: SOCK, LC_VOZ_DIR: CTRL, PORT: String(PORT), HTTPS_PORT: String(HTTPS_PORT) }, 'app', true);
const BASE = `http://localhost:${PORT}`;
const up = () => fetch(BASE + '/api/server-info').then(r => r.ok, () => false);
const httpsOk = () => new Promise((r) => { const q = https.get({ host: 'localhost', port: HTTPS_PORT, path: '/api/server-info', rejectUnauthorized: false }, (res) => { res.resume(); r(res.statusCode === 200); }); q.on('error', () => r(false)); q.setTimeout(5000, () => { q.destroy(); r(false); }); });
try {
  if (!await until(up, 40000)) throw new Error('servidor não subiu');
  ok(await until(() => /app conectado pelo socket/.test(log), 10000), 'o app (filho do supervisor) liga na voz pelo socket');
  const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
  const ana = (await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' })).token;
  const g = await api(ana, 'POST', '/guilds', { name: 'Turma' });
  const cid = (await api(ana, 'GET', `/guilds/${g.id}/channels`)).channels.find(c => c.type === 0)?.id;
  await api(ana, 'POST', `/channels/${cid}/messages`, { content: 'antes da troca' });

  // conexão em tempo real que se refaz sozinha. Cliente "antigo": 0,5 a 1,5 s, depois o dobro (backoff.js). Cliente
  // "novo" (public/gateway.js): no 1012 a 1ª tentativa sai em 0,15 a 0,6 s
  const gw = { cliente: 'antigo', retry: 0, opens: 0, back: [], closes: [] };
  const open = () => {
    const w = new WebSocket(`ws://localhost:${PORT}/gateway?token=${ana}`);
    w.on('open', () => { gw.opens++; gw.retry = 0; if (gw.downAt) { gw.back.push(Date.now() - gw.downAt); gw.downAt = 0; } });
    w.on('close', (code) => {
      gw.closes.push(code); if (!gw.downAt) gw.downAt = Date.now();
      const wait = gw.cliente === 'novo' && code === 1012 && !gw.retry ? 150 + Math.random() * 450 : Math.min(1000 * 2 ** gw.retry, 10000) * (0.5 + Math.random());
      gw.retry++; setTimeout(open, wait);
    });
    w.on('error', () => { });
  };
  open(); await until(() => gw.opens === 1, 10000);

  const medir = async (label, msg, fim) => {
    const http = { n: 0, fail: 0, max: 0 }; let polling = true; const backs = gw.back.length, before = count(fim);
    const get = () => fetch(BASE + '/api/server-info').then(x => x.ok, () => null);
    const poll = (async () => { while (polling) { const t = Date.now(); const r = (await get()) ?? (await get()); http.n++; if (!r) http.fail++; http.max = Math.max(http.max, Date.now() - t); await sleep(25); } })();
    sup.send({ lc: msg });
    const done = await until(() => count(fim) > before, 60000);
    await until(() => gw.back.length > backs, 15000); await sleep(1500); polling = false; await poll;
    const back = gw.back[backs];
    ok(done && back !== undefined, `${label}: feito; a conexão em tempo real voltou em ${back} ms; ${http.fail} de ${http.n} pedidos falharam`, (log.match(/\[troca\][^\n]*/g) || []).slice(-1));
    return { back, fail: http.fail, n: http.n };
  };

  // ANTES: o reinício de antes, com o cliente de antes (três vezes, alternando com a troca: a máquina varia)
  const antes = [], depois = [];
  for (let i = 0; i < 3; i++) {
    gw.cliente = 'antigo'; antes.push(await medir(`antes ${i + 1}`, 'reiniciar', /reinício como antes feito/g));
    gw.cliente = 'novo';
    // na 1ª troca, uma página nova chega no meio (portas já seguradas pelo novo, app ainda não carregado)
    let cedo = null;
    if (i === 0) {
      const before = count(/portas seguradas pelo app novo/g);
      cedo = (async () => {
        await until(() => count(/portas seguradas pelo app novo/g) > before, 30000);
        const t0 = Date.now(), w = new WebSocket(`ws://localhost:${PORT}/gateway?token=${ana}`);
        const ready = await new Promise((r) => { w.on('message', (d) => { const s = String(d); if (s.includes('"READY"')) r(s); }); w.on('error', () => r('')); setTimeout(() => r(''), 20000); });
        const msgs = await api(ana, 'GET', `/channels/${cid}/messages`).catch(() => null);
        w.close(); return { ms: Date.now() - t0, temServidor: ready.includes('"Turma"'), mensagens: Array.isArray(msgs) && msgs.some(m => m.content === 'antes da troca') };
      })();
    }
    depois.push(await medir(`depois ${i + 1}`, 'trocar', /troca feita/g));
    if (cedo) { const c = await cedo; ok(c.temServidor && c.mensagens, `página que chegou no meio da troca esperou ${c.ms} ms e recebeu o estado completo (servidor e mensagens de antes)`, c); }
  }
  const med = (l, k) => { const v = l.map(x => x[k]).filter(x => x !== undefined).sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
  console.log(`  antes x depois (mediana de 3): conexão em tempo real volta em ${med(antes, 'back')} ms x ${med(depois, 'back')} ms; pedidos falhos ${antes.reduce((a, x) => a + x.fail, 0)} x ${depois.reduce((a, x) => a + x.fail, 0)}`);
  ok(depois.every(x => x.fail === 0), 'troca sem queda: nenhum pedido falhou', depois);
  ok(depois.every(x => x.back < 1500), 'troca sem queda: a conexão volta em menos de 1,5 s', depois.map(x => x.back));

  // nunca dois apps juntos: em cada troca, o novo só começou a carregar depois que o velho encerrou
  const blocos = log.split('portas seguradas pelo app novo').slice(1).map(b => b.split('troca feita')[0]);
  ok(blocos.length === 3 && blocos.every(b => b.indexOf('encerrando') >= 0 && b.indexOf('encerrando') < b.indexOf('carregando o app novo') && !/Resenha rodando/.test(b.slice(0, b.indexOf('carregando o app novo')))),
    'o app novo só carregou (banco, trabalhos de fundo, retomada) depois que o de antes saiu, nas 3 trocas');
  ok(!/database is locked|SQLITE_BUSY/i.test(log), 'nenhum "database is locked"');
  ok(count(/app conectado pelo socket/g) >= 7 && !/\[voz\][^\n]*(encerrando|SIGTERM)/.test(log), 'cada app novo ligou na voz e a voz seguiu de pé');
  ok(await httpsOk(), 'HTTPS atendido pelo app novo (porta segurada e adotada)');
  const msgs = await api(ana, 'GET', `/channels/${cid}/messages`);
  ok(Array.isArray(msgs) && msgs.some(m => m.content === 'antes da troca'), 'os dados continuam no app novo');

  // código quebrado: o ensaio pega; nem chega a trocar
  const IDX = path.resolve('server/index.js'), orig = fs.readFileSync(IDX);
  try {
    fs.writeFileSync(IDX, Buffer.concat([Buffer.from('throw new Error("teste: app novo quebrado");\n'), orig]));
    const before = count(/troca falhou/g), encerrou = count(/encerrando/g);
    sup.send({ lc: 'trocar' });
    ok(await until(() => count(/troca falhou/g) > before, 60000) && /troca falhou[^\n]*app novo quebrado/.test(log), 'app novo quebrado: o ensaio pega ("troca falhou")', (log.match(/\[troca\][^\n]*/g) || []).slice(-1));
    ok(count(/encerrando/g) === encerrou, 'e o app de antes nem foi encerrado');
  } finally { fs.writeFileSync(IDX, orig); }
  ok(await up() && (await api(ana, 'GET', `/channels/${cid}/messages`)).length >= 1, 'o app de antes continua atendendo');
} catch (e) { ok(false, 'erro: ' + e.message); console.log(log.slice(-3000)); }
finally {
  if (WIN) killAll(); else { sup.kill('SIGTERM'); await until(() => sup.exitCode !== null || sup.signalCode !== null, 15000); voz.kill('SIGTERM'); await sleep(500); killAll(); }
}
if (fails) console.log(log.slice(-2500));
fs.rmSync(DIR, { recursive: true, force: true });
console.log(fails ? `\n${fails} FALHA(S)` : '\ntroca-sem-queda-test: tudo ok');
process.exit(fails ? 1 : 0);
