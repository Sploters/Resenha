// IP de quem fez o pedido, para os limites de tentativa (login, cadastro, QR Code).
// Atrás do Cloudflare Tunnel, todo pedido chega do próprio túnel: o servidor via todo mundo com o mesmo IP, e 30 senhas
// erradas de UMA pessoa bloqueavam o login de TODAS por 15 minutos. O Cloudflare manda o IP de verdade no cabeçalho
// CF-Connecting-IP (e sobrescreve o que o cliente mandar nele).
// Só vale o cabeçalho de uma conexão que vem do túnel CONFIGURADO (TRUST_PROXY_FROM: endereços exatos, separados por
// vírgula; docs/CONFIGURACAO.md). Antes ele valia para qualquer conexão da própria máquina ou da rede do Docker
// (172.16–31.x) e também nos cabeçalhos X-Forwarded-For / X-Real-IP; no Umbrel a VPN também chega pela rede do Docker, e
// quem estava na VPN inventava um IP por tentativa e escapava do limite (pentest ARTEX, achado 2).
// Sem configuração, vale só o IP da conexão.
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
export function clientIp(req) {
  const raw = strip(req.socket?.remoteAddress) || '?';
  if (!isTrustedProxy(raw)) return raw;
  const cf = strip(req.headers['cf-connecting-ip']);
  return net.isIP(cf) ? cf : raw;
}
