// Troca sem queda (server/supervisor.js e server/arranque.js): o app novo segura as portas ANTES de carregar o código e
// guarda as conexões que chegam, pausadas (nada é lido nem respondido). Quando o app sobe, cada servidor dele adota a sua
// porta e atende as guardadas na ordem em que chegaram. Assim a porta nunca fecha e ninguém é recusado, e o app novo só
// carrega (banco, trabalhos de fundo, retomada das salas) depois que o velho saiu.
import net from 'node:net';

const presas = new Map(); // porta -> { srv: net.Server (a que escuta), fila: conexões guardadas, dono: servidor do app }
const entregar = (dono, s) => { if (s.destroyed) return; dono.emit('connection', s); s.resume(); };

export function segurar(portas, host) {
  return Promise.all(portas.map((p) => new Promise((ok, falha) => {
    const e = { fila: [], dono: null };
    e.srv = net.createServer({ pauseOnConnect: true }, (s) => {
      if (e.dono) return entregar(e.dono, s);
      s.on('error', () => s.destroy()); e.fila.push(s);
    });
    e.srv.once('error', falha);
    e.srv.listen(p, host, () => { presas.set(p, e); ok(); });
  })));
}

// o servidor do app (http, https ou o da porta da VPN) fica com a porta: no lugar de srv.listen(porta, host, pronto)
export function escutar(srv, porta, host, pronto) {
  const e = presas.get(porta);
  if (!e) return srv.listen(porta, host, pronto);
  e.dono = srv;
  for (const s of e.fila.splice(0)) entregar(srv, s);
  pronto?.();
  return srv;
}

// portas que o app não adotou (sem certificado, sem VPN_PROXY_FROM): solta, para ninguém ficar esperando à toa
export function soltarSobras() { for (const [p, e] of presas) if (!e.dono) { for (const s of e.fila.splice(0)) s.destroy(); e.srv.close(); presas.delete(p); } }
// no encerramento: as portas seguradas param de aceitar, como o server.close() de cada servidor
export function fecharPresas() { for (const e of presas.values()) try { e.srv.close(); } catch { } }
