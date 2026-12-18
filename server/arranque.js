// Começo do app quando roda pelo server/supervisor.js. Na troca sem queda (LC_TROCA=1), o app novo:
//   1. segura as portas (server/portas.js) e avisa "pronto", ainda SEM carregar o app;
//   2. espera o supervisor dizer "assumir", o que só acontece depois que o app velho SAIU;
//   3. carrega o app: banco e migrações, trabalhos de fundo, a música, o assistir junto e o retrato das salas que o velho
//      guardou. As conexões que chegaram nesse meio-tempo esperam guardadas e são atendidas com o estado já carregado.
// Nunca há dois apps escrevendo no banco nem rodando trabalhos de fundo ao mesmo tempo.
import { segurar } from './portas.js';

if (process.env.LC_TROCA === '1') {
  const n = (v) => Number(v || 0), tls = process.env.HTTPS !== '0';
  const portas = [n(process.env.PORT) || 3000];
  if (tls) portas.push(n(process.env.HTTPS_PORT) || 3443);
  if (tls && n(process.env.VPN_PROXY_PORT) > 0) portas.push(n(process.env.VPN_PROXY_PORT));
  if (n(process.env.TUNNEL_PORT) > 0) portas.push(n(process.env.TUNNEL_PORT));
  await segurar(portas, process.env.HOST || '0.0.0.0');
  await new Promise((r) => { process.on('message', (m) => { if (m?.lc === 'assumir') r(); }); process.send({ lc: 'pronto' }); });
  console.log('  [troca] o app de antes saiu: carregando o app novo');
}
await import('./index.js');
