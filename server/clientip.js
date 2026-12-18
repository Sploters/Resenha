// IP de quem fez o pedido, para os limites de tentativa (login, cadastro, QR Code).
// Atrás do Cloudflare Tunnel, todo pedido chega do próprio túnel: o servidor via todo mundo com o mesmo IP, e 30 senhas
// erradas de UMA pessoa bloqueavam o login de TODAS por 15 minutos. O Cloudflare manda o IP de verdade no cabeçalho
// CF-Connecting-IP (e sobrescreve o que o cliente mandar nele).
// Só vale o cabeçalho de uma conexão que vem do túnel CONFIGURADO (docs/CONFIGURACAO.md):
// - TUNNEL_PORT: porta interna só do túnel (deploy/servidor.sh: rede Docker privada entre o cloudflared e o Resenha, porta
//   não publicada no servidor nem alcançável pela VPN). Vale pela porta em que a conexão chegou, não pelo endereço: no
//   Umbrel o túnel (pela porta publicada) e a VPN chegavam do mesmo endereço, a entrada do Docker;
// - TRUST_PROXY_FROM: endereços exatos do túnel, separados por vírgula (ex.: 127.0.0.1, cloudflared fora do Docker).
// Antes ele valia para qualquer conexão da própria máquina ou da rede do Docker (172.16–31.x) e também nos cabeçalhos
// X-Forwarded-For / X-Real-IP, e quem estava na VPN inventava um IP por tentativa e escapava do limite (pentest ARTEX,
// achado 2). Sem configuração, vale só o IP da conexão.
import net from 'node:net';

const strip = (a) => String(a || '').trim().replace(/^::ffff:/i, '');
let cfgRaw = null, cfgSet = new Set();
function trusted() {
  const raw = process.env.TRUST_PROXY === '0' ? '' : process.env.TRUST_PROXY_FROM || '';
  if (raw !== cfgRaw) { cfgRaw = raw; cfgSet = new Set(raw.split(',').map(strip).filter((a) => net.isIP(a))); }
  return cfgSet;
}
// a conexão vem do túnel configurado?
export function isTrustedProxy(addr) { return trusted().has(strip(addr)); }
// a conexão chegou pela porta interna do túnel?
export function viaTunnelPort(req) {
  const p = process.env.TRUST_PROXY === '0' ? 0 : Number(process.env.TUNNEL_PORT || 0);
  return p > 0 && req.socket?.localPort === p;
}
// VPN e rede de casa (porta 3443): o encaminhador server/vpnproxy.js (contêiner resenha-vpn, rede do servidor) vê o IP de
// verdade e o manda numa linha "PROXY" (PROXY protocol v1) na porta interna VPN_PROXY_PORT (publicada só em 127.0.0.1 do
// servidor). Ela só vale se a conexão vier de VPN_PROXY_FROM (endereço exato do encaminhador visto daqui: a entrada do
// Docker) e só nessa porta; o resto segue para o HTTPS do próprio Resenha por uma ligação interna, e clientIp() acha o IP
// pela porta de origem dessa ligação. Sem VPN_PROXY_PORT, nada muda.
const viaVpn = new Map(); // porta de origem da ligação interna (127.0.0.1 -> HTTPS) -> IP de quem acessa
let vpnHttpsPort = 0;
export function startVpnProxyIn({ port, host, httpsPort, escutar = (srv, p, h, cb) => srv.listen(p, h, cb) }) {
  const from = new Set(String(process.env.VPN_PROXY_FROM || '').split(',').map(strip).filter((a) => net.isIP(a)));
  if (!(port > 0) || !from.size) { console.error('VPN_PROXY_PORT sem VPN_PROXY_FROM: a porta interna da VPN não foi aberta'); return null; }
  vpnHttpsPort = httpsPort;
  const s = net.createServer((c) => {
    if (!from.has(strip(c.remoteAddress))) return c.destroy(); // só o encaminhador
    let buf = Buffer.alloc(0);
    const t = setTimeout(() => c.destroy(), 5000);
    const onData = (d) => {
      buf = Buffer.concat([buf, d]); const i = buf.indexOf('\r\n');
      if (i < 0) { if (buf.length > 107) c.destroy(); return; } // a linha PROXY v1 tem no máximo 107 bytes
      c.removeListener('data', onData); c.pause(); clearTimeout(t);
      // só TCP4/TCP6 com IP válido: sem IP (UNKNOWN ou inválido) a conexão cai, senão ela seguiria como 127.0.0.1 e, com
      // TRUST_PROXY_FROM=127.0.0.1, o CF-Connecting-IP dela passaria a valer (QA no #58)
      const m = /^PROXY (TCP4|TCP6) (\S+) (\S+) (\d+) (\d+)$/.exec(buf.subarray(0, i).toString('latin1'));
      const ip = m && net.isIP(strip(m[2])) ? strip(m[2]) : null, rest = buf.subarray(i + 2);
      if (!ip) return c.destroy();
      let lp = 0;
      const up = net.connect({ host: '127.0.0.1', port: httpsPort }, () => {
        lp = up.localPort; if (ip) viaVpn.set(lp, ip);
        if (rest.length) up.write(rest);
        c.pipe(up); up.pipe(c);
      });
      const end = () => { if (lp) viaVpn.delete(lp); c.destroy(); up.destroy(); };
      up.on('error', end); up.on('close', end); c.on('close', end);
    };
    c.on('data', onData); c.on('error', () => c.destroy());
  });
  s.on('error', (e) => console.error('porta interna da VPN erro:', e.message));
  escutar(s, port, host, () => console.log(`   porta interna da VPN (IP de quem acessa pela 3443): ${port}`));
  return s;
}
export function clientIp(req) {
  const raw = strip(req.socket?.remoteAddress) || '?';
  if (raw === '127.0.0.1' && vpnHttpsPort && req.socket?.localPort === vpnHttpsPort && viaVpn.has(req.socket?.remotePort)) return viaVpn.get(req.socket.remotePort);
  if (!viaTunnelPort(req) && !isTrustedProxy(raw)) return raw;
  const cf = strip(req.headers['cf-connecting-ip']);
  return net.isIP(cf) ? cf : raw;
}
