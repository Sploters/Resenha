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
export function clientIp(req) {
  const raw = strip(req.socket?.remoteAddress) || '?';
  if (!viaTunnelPort(req) && !isTrustedProxy(raw)) return raw;
  const cf = strip(req.headers['cf-connecting-ip']);
  return net.isIP(cf) ? cf : raw;
}
