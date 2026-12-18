// Atualizar o app sem derrubar ninguém (deploy/servidor.sh, container do app com a voz no container dela). Este processo
// pequeno e fixo segura as portas (cluster do Node) e o app (server/index.js) roda como filho dele. Antes, o app velho
// saía e só depois o novo subia: as páginas tentavam voltar com o servidor ainda fora e esperavam a próxima tentativa
// (várias quedas de mais de 5 s em cada atualização).
//
// Troca (SIGUSR2, ou { lc: 'trocar' } pelo IPC nos testes):
//   1. sobe o app novo ao lado do velho, nas mesmas portas; ele prepara tudo e avisa "pronto", ainda sem ligar na voz e
//      segurando os pedidos que chegarem até assumir (LC_TROCA=1, server/index.js);
//   2. o velho faz o encerramento de sempre (guarda música e assistir junto, manda o retrato das salas para a voz, avisa
//      as páginas com 1012) e para de aceitar conexões; quando soltou a voz, avisa "soltou";
//   3. o novo assume: liga na voz, retoma as salas e libera os pedidos. As páginas reconectam no novo, que já está de pé.
//   Se o novo não ficar pronto (erro ao subir, 90 s), ele sai e o velho continua: o deploy mostra "troca falhou".
// Outros sinais: SIGHUP vai para o app (interface nova sem reiniciar); SIGTERM/SIGINT encerram o app e este processo.
// O app que cair sozinho volta em 1 s, 2 s, 5 s, 10 s (como o --restart=always do container fazia).
// Uso: node server/supervisor.js (o que deploy/servidor.sh roda no container do app). `node server/index.js` continua
// funcionando sozinho (desenvolvimento, testes e o container antigo).
import cluster from 'node:cluster';
import { fileURLToPath } from 'node:url';

const log = (...a) => console.log('  [troca]', ...a);
const READY_MS = Number(process.env.TROCA_PRONTO_MS || 90e3), FREE_MS = 6000;
cluster.setupPrimary({ exec: fileURLToPath(new URL('./index.js', import.meta.url)) });

let cur = null, swap = null, stopping = false, crashes = 0, lastStart = 0;
const alive = () => Object.values(cluster.workers).filter(w => w && !w.isDead()).length;
function start(env = {}) { lastStart = Date.now(); return cluster.fork(env); }
cur = start();

cluster.on('exit', (w, code, sig) => {
  if (stopping) { if (!alive()) process.exit(0); return; }
  if (swap?.old === w) return; // o velho saiu no meio da troca: o novo assume (ou, se não subir, a troca põe outro no ar)
  if (w !== cur) return; // o novo que não ficou pronto: a troca cuida dele
  if (Date.now() - lastStart > 60e3) crashes = 0;
  const wait = [1, 2, 5, 10][Math.min(crashes++, 3)] * 1000;
  log(`o app saiu (${sig || 'código ' + code}); volta em ${wait / 1000} s`);
  cur = null;
  setTimeout(() => { if (!stopping && !cur) cur = start(); }, wait);
});

function trocar() {
  if (stopping) return;
  if (swap) return log('já há uma troca em andamento');
  if (!cur) return log('sem app no ar agora: a troca fica para o reinício normal');
  const old = cur, t0 = Date.now(), nw = start({ LC_TROCA: '1' });
  const s = swap = { old, nw, t0, phase: 'subindo' };
  const fail = (why) => {
    if (swap !== s || s.phase !== 'subindo') return;
    swap = null; clearTimeout(s.to);
    log(`troca falhou: ${why} (o app de antes continua)`);
    try { nw.process.kill('SIGKILL'); } catch { }
    if (old.isDead()) { log('o app de antes também saiu: subindo de novo'); cur = start(); }
  };
  s.to = setTimeout(() => fail(`o app novo não ficou pronto em ${READY_MS / 1000} s`), READY_MS);
  nw.on('exit', (code, sig) => { if (s.phase === 'subindo') fail(`o app novo saiu ao subir (${sig || 'código ' + code})`); });
  nw.on('message', (m) => {
    if (m?.lc === 'pronto' && s.phase === 'subindo') {
      clearTimeout(s.to); s.phase = 'trocando'; cur = nw;
      log(`app novo pronto em ${Date.now() - t0} ms; o de antes sai agora`);
      let done = false;
      const go = (why) => {
        if (done) return; done = true; clearTimeout(s.free);
        s.phase = 'assumindo'; s.freeAt = Date.now();
        try { nw.send({ lc: 'assumir' }); } catch { }
        if (why) log(why);
      };
      old.on('message', (x) => { if (x?.lc === 'soltou') go(); });
      old.once('exit', () => go());
      s.free = setTimeout(() => go(`o de antes não soltou em ${FREE_MS / 1000} s: o novo assume assim mesmo`), FREE_MS);
      try { old.send({ lc: 'sair' }); } catch { go(); }
    } else if (m?.lc === 'no-ar' && s.phase === 'assumindo') {
      swap = null;
      log(`troca feita em ${Date.now() - t0} ms (o novo assumiu ${Date.now() - s.freeAt} ms depois de o de antes soltar)`);
    }
  });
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
process.on('message', (m) => { if (m?.lc === 'trocar') trocar(); }); // testes (no Windows não há SIGUSR2)
