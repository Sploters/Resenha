// Avisos flutuantes no canto de cima (convite para a call, "a fim de jogar", mesmo jogo, Bora?, sino das salas, lembrete):
// cada um tem a sua posição no CSS, que só previa dois juntos. Aqui eles se empilham pela altura real de cada um, na
// ordem em que apareceram (radar M13). Não mexe em nada além do "top" de cada aviso.
const IDS = ['call-banner', 'intent-banner', 'samegame-banner', 'bora-banner', 'vwatch-banner', 'remind-banner'];
const GAP = 8;
let raf = 0;
function stack() {
  raf = 0;
  const list = [...document.body.children].filter(el => IDS.includes(el.id) && !el.classList.contains('leaving'));
  if (list.length < 2) { for (const el of list) el.style.removeProperty('top'); return; } // sozinho: fica onde o CSS põe
  let top = parseFloat(getComputedStyle(list[0]).top) || 16;
  for (const el of list) { el.style.top = top + 'px'; top += el.offsetHeight + GAP; }
}
const later = () => { if (!raf) raf = requestAnimationFrame(stack); };
new MutationObserver((ms) => { if (ms.some(m => [...m.addedNodes, ...m.removedNodes].some(n => IDS.includes(n.id)))) later(); }).observe(document.body, { childList: true });
addEventListener('resize', later);
