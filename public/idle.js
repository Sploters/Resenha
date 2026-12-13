// App de PC parado: com a janela fora de foco, minimizada ou na bandeja, nada fica se mexendo à toa.
// A janela roda sem desaceleração (backgroundThrottling: false, ver state.js), então o Chromium não pausa nada sozinho.
// Medido (scripts/idle-cpu-bench.mjs): um único ponto "ao vivo" piscando deixava o app parado em ~1,7% de CPU, contra
// ~0,05% sem nada animando; e vídeo sem som em loop (clipe no cartão de perfil, vídeo curto) seguia decodificando com a
// janela minimizada. Então, fora de foco ou escondida:
//  - animações sem fim (pontos piscando, "digitando", esqueletos de carregamento) ficam paradas onde estão;
//  - vídeos sem som em loop pausam.
// Tudo volta a andar quando a janela volta ao foco. Animações com fim (abrir menu, aviso) seguem normais, e o ponto
// anti-piscada do vídeo (vrrfix.js) não é tocado: ele só existe com vídeo tocando.
import { desktop } from './state.js';

let idle = false;
const held = new Set(); // vídeos pausados aqui (só esses voltam a tocar)
const endless = (a) => a.effect?.getTiming?.().iterations === Infinity && !a.effect?.target?.classList?.contains('lc-vrr');
function hold() {
  for (const a of document.getAnimations()) if (a.playState === 'running' && endless(a)) a.pause();
  for (const v of document.querySelectorAll('video')) if (!v.paused && v.muted && v.loop) { v.pause(); held.add(v); }
}
function release() {
  for (const a of document.getAnimations()) if (a.playState === 'paused' && endless(a)) a.play();
  for (const v of held) if (v.isConnected) v.play?.().catch(() => { });
  held.clear(); wake();
}
// Relógios da tela ("há 5 min", "Começa em 10 min"): com a janela parada (fora de foco no app de PC ou escondida) não
// redesenham nada; quem pulou uma volta se atualiza uma vez quando a janela volta (onWake). Sem isso o "Ativo agora" e os
// cartões de evento se refaziam inteiros a cada 30 s mesmo com o app minimizado e nada mudando.
const wakers = new Set();
export const winIdle = () => idle || document.hidden;
export const onWake = (fn) => { wakers.add(fn); return () => wakers.delete(fn); };
function wake() { for (const fn of wakers) { try { fn(); } catch (e) { console.error(e); } } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && !idle) wake(); }); // navegador: aba voltou
function sync() {
  const now = document.hidden || !document.hasFocus();
  if (now === idle) { if (idle) hold(); return; }
  idle = now; document.documentElement.classList.toggle('win-idle', idle);
  idle ? hold() : release();
}
export function initIdle() {
  if (!desktop || initIdle.done) return; initIdle.done = true;
  addEventListener('focus', sync); addEventListener('blur', sync); document.addEventListener('visibilitychange', sync);
  // apareceu algo animado ou um vídeo começou com a janela parada: para também
  const late = () => { if (idle) queueMicrotask(hold); };
  document.addEventListener('animationstart', late, true); document.addEventListener('play', late, true);
  sync();
}
