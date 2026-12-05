// Folha inferior e tela cheia do celular (até 640 px, ou deitado: public/phone.js). No computador nada daqui é usado.
// - Folha: sobe de baixo, com uma alça; fecha ao arrastar a alça para baixo, ao tocar no fundo escurecido, com o Esc ou
//   com o voltar do celular. Ocupa no máximo 90% da altura e respeita a barra de gestos do iPhone (safe area).
//   asSheet() transforma em folha um menu ou um painel (popout) que já foi aberto; sheet() abre uma folha nova.
// - Tela cheia: cabeçalho com ‹ Voltar e título; o voltar do celular também fecha (screen()).
// Nunca abre uma folha por cima de outra: a nova fecha a anterior (closeFloating, em state.js).
import { h, icon } from './util.js';
import { backCloses } from './backclose.js';
import { leave } from './motion.js';
import { isPhone } from './phone.js';

export const sheetMode = () => isPhone();
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches || !document.documentElement.classList.contains('anim');

// arrastar para baixo a partir de `handle` move `el`; passou de 80 px (ou foi rápido) fecha, senão volta para o lugar
export function dragToClose(handle, el, close) {
  let y0 = 0, t0 = 0, dy = 0, id = null;
  handle.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    id = e.pointerId; y0 = e.clientY; t0 = performance.now(); dy = 0;
    try { handle.setPointerCapture(id); } catch { } // o dedo pode sair da alça sem perder o arrasto
    el.style.transition = 'none';
  });
  handle.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    dy = Math.max(0, e.clientY - y0); el.style.transform = dy ? `translateY(${dy}px)` : '';
  });
  const end = (e) => {
    if (e.pointerId !== id) return; id = null;
    const fast = dy > 30 && dy / Math.max(1, performance.now() - t0) > 0.6;
    el.style.transition = '';
    if (dy > 80 || fast) { el.classList.add('sh-dragged'); close(); } else el.style.transform = '';
  };
  handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
}

// a folha começou a sair (classe .leaving da animação de saída) ou foi tirada da tela: chama fn uma vez. Observador
// próprio: o whenGone (util.js) guarda uma função só por elemento, e quem abriu o menu pode já ter registrado a dele
function onLeave(el, fn) {
  let done = false;
  const mo = new MutationObserver(() => { if (done || (el.isConnected && !el.classList.contains('leaving'))) return; done = true; mo.disconnect(); fn(); });
  mo.observe(el, { attributes: true, attributeFilter: ['class'] });
  if (el.parentNode) mo.observe(el.parentNode, { childList: true });
}
// fundo escurecido atrás da folha; some junto com ela
function scrimFor(el, onTap) {
  const s = h('div.sheet-scrim', { onclick: onTap });
  el.before(s);
  onLeave(el, () => { if (!s.isConnected) return; if (reduced()) return s.remove(); s.classList.add('leaving'); setTimeout(() => s.remove(), 180); });
  return s;
}

// menu ou painel já colocado na tela vira folha inferior. close: como quem abriu fecha (closeFloating)
export function asSheet(el, close) {
  el.classList.add('as-sheet');
  el.style.left = el.style.top = el.style.maxHeight = el.style.maxWidth = el.style.width = el.style.transformOrigin = '';
  const grip = h('div.sh-grip', { 'aria-hidden': 'true' }, h('i'));
  el.prepend(grip);
  dragToClose(grip, el, close);
  scrimFor(el, close);
  // voltar do celular fecha a folha; fechada por outro caminho, sai do histórico na hora (state.js chama el.__unBack)
  const unBack = backCloses(close);
  el.__unBack = unBack; onLeave(el, () => unBack());
  return el;
}

// folha nova com conteúdo próprio. Devolve { el, close }
export function sheet(content, { title, onClose, cls } = {}) {
  let closed = false;
  const close = (how) => {
    if (closed) return; closed = true;
    if (how !== 'back') unBack();
    onClose?.();
    if (reduced()) { el.remove(); return; }
    el.classList.add('leaving'); setTimeout(() => el.remove(), 200);
  };
  const el = h('div.sheet' + (cls ? '.' + cls : ''), { role: 'dialog', 'aria-modal': 'true', 'aria-label': title || undefined },
    h('div.sh-head', h('div.sh-grip', { 'aria-hidden': 'true' }, h('i')),
      title && h('div.sh-title', h('b', title), h('button.ibtn.sh-x', { type: 'button', 'aria-label': 'Fechar', onclick: () => close() }, icon('x', 20)))),
    h('div.sh-body', content));
  document.getElementById('layer').append(el);
  dragToClose(el.querySelector('.sh-head'), el, () => close());
  scrimFor(el, () => close());
  const unBack = backCloses(() => close('back'));
  const onEsc = (e) => { if (e.key === 'Escape' && !closed) { e.preventDefault(); close(); } };
  document.addEventListener('keydown', onEsc); onLeave(el, () => { document.removeEventListener('keydown', onEsc); if (!closed) { closed = true; unBack(); } });
  return { el, close: () => close() };
}

// tela cheia com ‹ Voltar no topo. Devolve { el, body, close }
export function screen(title, content, { onClose, cls } = {}) {
  let closed = false;
  const close = (how) => {
    if (closed) return; closed = true;
    if (how !== 'back') unBack();
    onClose?.();
    if (reduced()) { el.remove(); return; }
    el.classList.add('leaving'); setTimeout(() => el.remove(), 200);
  };
  const body = h('div.mscreen-body', content);
  const el = h('div.mscreen' + (cls ? '.' + cls : ''), { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div.mscreen-head', h('button.ibtn.mscreen-back', { type: 'button', 'aria-label': 'Voltar', onclick: () => close() }, icon('chevl', 26)), h('b', title)),
    body);
  document.getElementById('layer').append(el);
  const unBack = backCloses(() => close('back'));
  onLeave(el, () => { if (!closed) { closed = true; unBack(); } });
  return { el, body, close: () => close() };
}

// painéis de emoji, GIF e mídia favorita (montados à mão, fora do popout): no celular também viram folha. A busca não
// pega o foco sozinha no toque: o teclado cobriria metade dos emojis (abre quando a pessoa toca no campo)
const layerEl = document.getElementById('layer');
if (layerEl) new MutationObserver((recs) => {
  if (!sheetMode()) return;
  for (const r of recs) for (const n of r.addedNodes) {
    if (!(n instanceof Element) || !n.matches('.emoji-picker') || n.classList.contains('as-sheet')) continue;
    asSheet(n, () => { n.__unBack?.(); leave(n, 120); });
    if (matchMedia('(pointer: coarse)').matches && n.contains(document.activeElement)) document.activeElement.blur();
  }
}).observe(layerEl, { childList: true });