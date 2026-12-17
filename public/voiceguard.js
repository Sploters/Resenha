// Voz primeiro: quando a internet de quem ouve não dá conta do vídeo, a voz falha antes de o servidor perceber (a conta de
// banda dele leva 4 a 5 s para baixar; medido em scripts/voice-badnet-bench.mjs: até 90% da voz perdida nesse tempo). A cada
// GUARD_MS o app olha a voz de quem está falando; falhou por falta de banda, diz ao servidor quanto está chegando de
// verdade (op 'slow', server/sfu.js) e o vídeo cede na hora. Só conta: quem decide o que mandar continua sendo o servidor.
export const GUARD_MS = 500;
const ONE = .45, TWO = .25; // parte da voz inventada para tapar buraco: numa medida só, ou em duas seguidas
const LOST = .12; // e pacotes perdidos de verdade: quem muta no meio da fala também gera um buraco, sem perda nenhuma
const REST = 1500, LONG = 60e3; // espera o pedido fazer efeito; três seguidos sem resolver: não é banda (perda da rede), descansa
export const newGuard = () => ({ bad: 0, rest: 0, asks: 0, last: 0 });
// m: { gap, lost } da pior voz nesta medida (0 a 1), null = ninguém falando. true = pedir menos vídeo agora
export function guardStep(g, m, now) {
  if (!m || now < g.rest) return false;
  g.bad = m.gap >= TWO && m.lost >= LOST ? g.bad + 1 : 0;
  if (!g.bad || (g.bad < 2 && m.gap < ONE)) return false;
  g.asks = now - g.last < 8000 ? g.asks + 1 : 1; g.last = now; g.bad = 0;
  g.rest = now + (g.asks >= 3 ? LONG : REST); if (g.asks >= 3) g.asks = 0;
  return true;
}
// quanto sobra para o vídeo do que está chegando (kbps): tira a voz de quem fala e uma folga para a fila esvaziar
export const guardBudget = (kbps, voices) => Math.max(30, Math.round(kbps * .8 - 48 * voices));
