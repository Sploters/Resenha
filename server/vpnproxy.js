// Encaminhador da porta 3443 (VPN e rede de casa) com o IP de quem acessa. Roda no contêiner resenha-vpn, na rede do
// servidor (deploy/servidor.sh, VPN_IP=1). Antes a 3443 era publicada pelo Docker direto no contêiner do Resenha, e o
// docker-proxy entregava toda conexão da VPN com o endereço da entrada do Docker (172.17.0.1): nos limites de tentativa
// (login, cadastro, convites) a VPN inteira era um IP só, e erros de uma pessoa faziam todas esperarem.
// Aqui a conexão chega com o IP de verdade (100.x da VPN, 192.168.x de casa). Ela segue para a porta interna do Resenha
// (VPN_PROXY_PORT, publicada só em 127.0.0.1 do servidor) com uma linha "PROXY" na frente (PROXY protocol v1, texto) que
// diz o IP; o Resenha só aceita essa linha de quem está em VPN_PROXY_FROM e só nessa porta (server/clientip.js).
// O resto passa como veio: o HTTPS continua sendo aberto pelo próprio Resenha (o certificado não sai de lá).
// Uso: VPN_LISTEN_PORT=3443 VPN_PROXY_PORT=3444 node server/vpnproxy.js
import net from 'node:net';

const LISTEN = Number(process.env.VPN_LISTEN_PORT || 3443);
const TO_PORT = Number(process.env.VPN_PROXY_PORT || 3444), TO_HOST = process.env.VPN_PROXY_HOST || '127.0.0.1';
const strip = (a) => String(a || '').trim().replace(/^::ffff:/i, '');

// a linha PROXY v1: as duas pontas da mesma família (num mesmo socket sempre são); senão UNKNOWN, e o Resenha derruba a
// conexão (sem IP de quem acessa ela não entra)
export function proxyLine(src, dst, sport, dport) {
  const s = strip(src), d = strip(dst);
  const fam = net.isIPv4(s) && net.isIPv4(d) ? 'TCP4' : net.isIPv6(s) && net.isIPv6(d) ? 'TCP6' : null;
  return fam ? `PROXY ${fam} ${s} ${d} ${sport} ${dport}\r\n` : 'PROXY UNKNOWN\r\n';
}

export function startForwarder({ listen = LISTEN, host = '::', toHost = TO_HOST, toPort = TO_PORT } = {}) {
  const srv = net.createServer((c) => {
    c.pause(); // nada se perde enquanto a ligação com o Resenha abre
    const up = net.connect({ host: toHost, port: toPort }, () => {
      up.write(proxyLine(c.remoteAddress, c.localAddress, c.remotePort, c.localPort));
      c.pipe(up); up.pipe(c);
    });
    c.setNoDelay(true); up.setNoDelay(true);
    const end = () => { c.destroy(); up.destroy(); };
    c.on('error', end); up.on('error', end); c.on('close', end); up.on('close', end);
  });
  srv.on('error', (e) => { console.error('encaminhador da VPN:', e.message); process.exitCode = 1; });
  srv.listen(listen, host, () => console.log(`encaminhador da VPN: :${listen} -> ${toHost}:${toPort} (com o IP de quem acessa)`));
  return srv;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('vpnproxy.js')) startForwarder();
