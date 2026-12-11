// Seletor de expressões do campo de mensagem (como no Discord): um clique no botão abre um painel grande com as abas
// GIFs, Favoritos (mídia favorita) e Emoji no topo. Trocar de aba troca só o conteúdo, sem fechar; escolher algo fecha.
// O Resenha não tem figurinhas (stickers), então não há essa aba. No celular o painel vira folha (sheet.js).
import { h } from './util.js';
import { closeFloating, emojiPanel } from './state.js';
import { gifPanel } from './gifs.js';
import { favPanel } from './mediafavs.js';

const TABS = [['gif', 'GIFs'], ['fav', 'Favoritos'], ['emoji', 'Emoji']];
let last = 'emoji'; // abre na última aba usada (nesta sessão)
// gif(url) manda o GIF; emoji(code) insere o emoji no campo; fav: { pick, emoji } (mediafavs.js); gid: servidor do canal
// (null na DM), para onde vai o "Adicionar Emoji" da aba Emoji
export function exprPicker(anchor, { tab, gif, emoji, fav, gid = null }) {
  closeFloating();
  let cur = '', seq = 0;
  const panel = h('div.xp-panel', { role: 'tabpanel' });
  const btns = TABS.map(([k, label]) => h('button.xp-tab', { type: 'button', role: 'tab', id: 'xp-tab-' + k, 'data-tab': k, 'aria-selected': 'false', onclick: () => show(k) }, label));
  const nav = h('div.xp-nav', { role: 'tablist', 'aria-label': 'Categorias do seletor' }, ...btns);
  const el = h('div.emoji-picker.expr-picker', { role: 'dialog', 'aria-label': 'GIFs, favoritos e emojis' }, nav, panel);
  nav.addEventListener('keydown', (e) => { // setas trocam de aba, como numa lista de abas
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const i = TABS.findIndex(t => t[0] === cur), n = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length][0];
    e.preventDefault(); show(n, false); btns.find(b => b.dataset.tab === n).focus();
  });
  async function show(k, focus = true) {
    if (k === cur) return;
    cur = last = k; const my = ++seq;
    for (const b of btns) { const on = b.dataset.tab === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
    panel.setAttribute('aria-labelledby', 'xp-tab-' + k); panel.replaceChildren();
    const body = k === 'gif' ? await gifPanel(gif) : k === 'fav' ? await favPanel(fav) : emojiPanel(emoji, { addIn: gid });
    if (my !== seq || !el.isConnected) return;
    panel.replaceChildren(body);
    if (focus && !matchMedia('(pointer: coarse)').matches) body.querySelector('input')?.focus(); // toque: o teclado cobriria metade do painel
  }
  document.getElementById('layer').append(el);
  const r = anchor.getBoundingClientRect(), w = el.offsetWidth, ht = el.offsetHeight; // tamanho de layout (a entrada começa encolhida)
  el.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px';
  el.style.top = Math.max(8, r.top - ht - 8) + 'px';
  show(TABS.some(t => t[0] === tab) ? tab : last);
  return el;
}
