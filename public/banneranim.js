// Banner animado do servidor (GIF) no topo da lista de canais: anima 5 s quando o servidor abre e de novo enquanto o mouse
// está em cima; no resto do tempo fica o primeiro quadro, parado. Com "Reduzir animações" (do app ou o "reduzir movimento"
// do sistema) ou "Avatares e banners animados: nunca", não anima nunca, nem passando o mouse.
// O banner continua sendo o fundo do lazyBg (util.js: só baixa quando aparece); o quadro parado entra por cima com a classe
// .ban-still (background-image com !important, extra.css). O estado fica fora do elemento: a lateral é redesenhada com
// morph() a toda hora e cada desenho calcula a classe de novo.
import { h, lazyBg } from './util.js';
import { S, reduceMotionOn } from './state.js';

export const BANNER_ANIM_MS = 5000;
const GIF = /\.gif(\?|#|$)/i;
const st = { gid: null, until: 0, hover: false, timer: 0 };
const srcOf = new Map(); // banner -> a URL que o lazyBg pôs no fundo
const stills = new Map(); // essa URL -> blob: do primeiro quadro | null (não deu) | undefined (preparando)
export const bannerQuiet = () => reduceMotionOn() || S.prefs?.animMode === 'never';

// primeiro quadro: a imagem desenhada num canvas (fora da página, o navegador usa o quadro inicial). blob: em vez de
// data: — o endereço curto vai no style, que o morph compara a cada desenho da lateral
function makeStill(src) {
  if (stills.has(src)) return;
  stills.set(src, undefined);
  const im = new Image();
  const done = (u) => { stills.set(src, u); paint(); };
  im.onload = () => {
    try {
      const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      c.getContext('2d').drawImage(im, 0, 0);
      c.toBlob((b) => done(b ? URL.createObjectURL(b) : null), 'image/webp', 0.9);
    } catch { done(null); }
  };
  im.onerror = () => done(null);
  im.src = src;
}
function look(el, banner) {
  const src = srcOf.get(banner), still = src ? stills.get(src) : undefined, quiet = bannerQuiet();
  const animate = !quiet && (st.hover || Date.now() < st.until);
  // parado: com o quadro pronto, ele. Com movimento reduzido e sem quadro (ainda preparando ou não deu), nem o GIF: fica a
  // cor de fundo. Sem movimento reduzido e sem quadro, o GIF segue (como antes)
  el.classList.toggle('ban-still', !animate && (quiet || !!still));
  el.classList.toggle('ban-anim', animate);
  if (still) el.style.setProperty('--ban-still', `url("${still}")`); else el.style.removeProperty('--ban-still');
}
function paint() {
  const el = document.querySelector('#side-head .srv-banner.ban-gif'), g = el && S.guilds.get(el.dataset.gid);
  if (g?.banner) look(el, g.banner);
}
const hover = (on) => (e) => { if (on && e.pointerType !== 'mouse') return; if (st.hover === on) return; st.hover = on; paint(); };

// o banner do servidor na lateral (side.js); kids = os botões que ficam sobre ele
export function serverBanner(g, kids) {
  if (!GIF.test(g.banner)) return lazyBg(h('div.srv-banner', { 'data-key': 'bg:' + g.banner }, kids), g.banner, 480);
  const el = h('div.srv-banner.ban-gif', { 'data-key': 'bg:' + g.banner, 'data-gid': g.id, onpointerenter: hover(true), onpointerleave: hover(false) }, kids);
  // "abriu": o banner deste servidor ainda não estava na tela (outro servidor, mensagens diretas, recém-aberto)
  if (!document.querySelector(`#side-head .srv-banner.ban-gif[data-gid="${CSS.escape(g.id)}"]`)) {
    st.gid = g.id; st.hover = false; st.until = Date.now() + BANNER_ANIM_MS;
    clearTimeout(st.timer); st.timer = setTimeout(paint, BANNER_ANIM_MS + 20);
  }
  lazyBg(el, g.banner, 480, (src) => { srcOf.set(g.banner, src); makeStill(src); paint(); });
  look(el, g.banner);
  return el;
}
