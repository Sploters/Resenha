// Atualizar o app sem derrubar ninguém (deploy/servidor.sh, container do app com a voz no container dela). Este processo
// pequeno e fixo segura as portas (cluster do Node) e o app (server/index.js) roda como filho dele. Antes, o app velho
// saía e só depois o novo subia: as páginas tentavam voltar com o servidor ainda fora e esperavam a próxima tentativa
// (várias quedas de mais de 5 s em cada atualização).
//
// Troca (SIGUSR2, ou { lc: 'trocar' } pelo IPC nos testes):
//   1. ensaio: o código novo sobe à parte, num banco vazio numa pasta temporária, sem portas de verdade, sem voz e sem
//      chaves. Se não subir (erro de código, 90 s), a troca para ali e o velho continua: o deploy mostra "troca falhou";
//   2. o app novo segura as portas (server/arranque.js, LC_TROCA=1) e avisa "pronto", ainda sem carregar nada;
//   3. o velho faz o encerramento de sempre (guarda música e assistir junto, manda o retrato das salas para a voz, avisa
//      as páginas com 1012, fecha o banco) e SAI;
//   4. só então o novo carrega o app: banco e migrações, trabalhos de fundo e o que o velho guardou. As conexões que
//      chegaram desde o passo 2 esperam guardadas e são atendidas com tudo carregado. Dois apps nunca rodam juntos.
// { lc: 'reiniciar' } (só nos testes): o jeito de antes, o velho sai e só depois o novo sobe, com a porta fechada.
// Outros sinais: SIGHUP vai para o app (interface nova sem reiniciar); SIGTERM/SIGINT encerram o app e este processo.
// O app que cair sozinho volta em 1 s, 2 s, 5 s, 10 s (como o --restart=always do container fazia).
// Uso: node server/supervisor.js (o que deploy/servidor.sh roda no container do app). `node server/index.js` continua
// funcionando sozinho (desenvolvimento, testes e o container antigo).
import cluster from 'node:cluster';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const log = (...a) => console.log('  [troca]', ...a);
const READY_MS = Number(process.env.TROCA_PRONTO_MS || 90e3), FREE_MS = 6000;
cluster.setupPrimary({ exec: fileURLToPath(new URL('./arranque.js', import.meta.url)) });

let cur = null, swap = null, stopping = false, crashes = 0, lastStart = 0;
const alive = () => Object.values(cluster.workers).filter(w => w && !w.isDead()).length;
function start(env = {}) { lastStart = Date.now(); return cluster.fork(env); }
cur = start();

cluster.on('exit', (w, code, sig) => {
  if (stopping) { if (!alive()) process.exit(0); return; }
  if (swap?.old === w) return; // o velho saiu no meio da troca: o novo assume (ou, se não subir, a troca põe outro no ar)
  if (w !== cur) return; // o novo que não segurou as portas: a troca cuida dele
  if (swap?.nw === w) { log('o app novo caiu ao carregar (o ensaio tinha passado)'); swap = null; } // sobe de novo, abaixo
  if (Date.now() - lastStart > 60e3) crashes = 0;
  const wait = [1, 2, 5, 10][Math.min(crashes++, 3)] * 1000;
  log(`o app saiu (${sig || 'código ' + code}); volta em ${wait / 1000} s`);
  cur = null;
  setTimeout(() => { if (!stopping && !cur) cur = start(); }, wait);
});

// o código novo sobe à parte (banco vazio numa pasta temporária, porta qualquer, sem voz, sem chaves nem serviços de fora)
function ensaiar() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resenha-ensaio-'));
  const env = { DATA_DIR: dir, PORT: '0', HOST: '127.0.0.1', HTTPS: '0', RTC: '0', DISCOVER_OFF: '1', LC_ENSAIO: '1', EXIT_WITH_PARENT: '1' };
  for (const k of ['PATH', 'HOME', 'TZ', 'NODE_ENV', 'SystemRoot', 'TEMP', 'TMP']) if (process.env[k]) env[k] = process.env[k];
  return new Promise((ok) => {
    const p = fork(fileURLToPath(new URL('./index.js', import.meta.url)), [], { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    let err = '', done = false; p.stderr.on('data', (c) => { err = (err + c).slice(-400); });
    // a pasta sai depois que o ensaio terminou de vez (no Windows, o banco aberto impede apagar antes)
    const rm = () => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }, () => { });
    const end = (r) => {
      if (done) return; done = true; clearTimeout(t);
      if (p.exitCode === null && p.signalCode === null) { p.once('exit', rm); try { p.kill('SIGKILL'); } catch { } } else rm();
      ok(r);
    };
    const t = setTimeout(() => end(`o app novo não subiu em ${READY_MS / 1000} s`), READY_MS);
    p.on('message', (m) => { if (m?.lc === 'ensaio-ok') end(null); });
    p.on('exit', (code, sig) => end(`o app novo saiu ao subir (${sig || 'código ' + code}): ${(err.split('\n').filter((l) => /Error|error/.test(l)).slice(-1)[0] || err.trim().split('\n').slice(-1)[0] || '').trim()}`));
  });
}

async function trocar() {
  if (stopping) return;
  if (swap) return log('já há uma troca em andamento');
  if (!cur) return log('sem app no ar agora: a troca fica para o reinício normal');
  const t0 = Date.now(), s = swap = { phase: 'ensaio', t0 };
  const why = await ensaiar();
  if (why || stopping || !cur) { swap = null; return log(`troca falhou: ${why || 'o app saiu durante o ensaio'} (o app de antes continua)`); }
  const old = s.old = cur, nw = s.nw = start({ LC_TROCA: '1' });
  s.phase = 'subindo'; s.tEnsaio = Date.now() - t0;
  const fail = (m) => {
    if (swap !== s || s.phase !== 'subindo') return;
    swap = null; clearTimeout(s.to); log(`troca falhou: ${m} (o app de antes continua)`);
    try { nw.process.kill('SIGKILL'); } catch { }
  };
  s.to = setTimeout(() => fail('o app novo não segurou as portas em 20 s'), 20e3);
  nw.on('exit', (code, sig) => { if (s.phase === 'subindo') fail(`o app novo saiu (${sig || 'código ' + code})`); });
  nw.on('message', (m) => {
    if (m?.lc === 'pronto' && s.phase === 'subindo') {
      clearTimeout(s.to); s.phase = 'trocando'; cur = nw;
      log(`ensaio ok em ${s.tEnsaio} ms; portas seguradas pelo app novo; o de antes sai agora`);
      const kill = setTimeout(() => { log(`o de antes não saiu em ${FREE_MS / 1000} s: encerrado à força`); try { old.process.kill('SIGKILL'); } catch { } }, FREE_MS);
      old.once('exit', () => {
        clearTimeout(kill); s.phase = 'assumindo'; s.freeAt = Date.now();
        try { nw.send({ lc: 'assumir' }); } catch { }
      });
      try { old.send({ lc: 'sair' }); } catch { try { old.process.kill('SIGTERM'); } catch { } }
    } else if (m?.lc === 'no-ar' && s.phase === 'assumindo') {
      swap = null;
      log(`troca feita em ${Date.now() - t0} ms (ensaio ${s.tEnsaio} ms; o novo atendeu ${Date.now() - s.freeAt} ms depois de o de antes sair)`);
    }
  });
}

// como era antes (docker restart): o velho sai e só depois o novo sobe; a porta fica fechada no meio. Só para medir nos testes
function reiniciar() {
  if (stopping || swap || !cur) return;
  const old = cur, t0 = Date.now(); swap = { old, phase: 'reiniciando' };
  old.once('exit', () => { cur = start(); cur.once('listening', () => { swap = null; log(`reinício como antes feito em ${Date.now() - t0} ms`); }); });
  try { old.send({ lc: 'sair' }); } catch { }
}

function stop(sig) {
  if (stopping) return; stopping = true;
  for (const w of Object.values(cluster.workers)) try { w.process.kill(sig === 'SIGINT' ? 'SIGINT' : 'SIGTERM'); } catch { }
  if (!alive()) process.exit(0);
  setTimeout(() => process.exit(0), 12e3).unref();
}
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGHUP', () => { try { cur?.process.kill('SIGHUP'); } catch { } });
if (process.platform !== 'win32') process.on('SIGUSR2', trocar);
process.on('message', (m) => { if (m?.lc === 'trocar') trocar(); else if (m?.lc === 'reiniciar') reiniciar(); }); // testes (no Windows não há SIGUSR2)
