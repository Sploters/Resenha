// Recursos inspirados em plugins do Discord: abas de canais e favoritos, esconder lista de canais, menção rápida.
import { h, icon } from './util.js';
import { chName } from './chnames.js';
import { sortable, reordering } from './reorder.js';
import { isPhone, phoneMq } from './phone.js';

const KEY = 'lc_tabs', HIDE_KEY = 'lc_hide_side';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const store = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* sem armazenamento */ } };

let D, st = { tabs: [], active: null, favs: [] }, uid = 0;
const same = (a, b) => a.gid === b.gid && (a.cid || null) === (b.cid || null);
const save = () => store(st);

// nome da aba/favorito: ícone em SVG + texto (title() usa só o texto)
function parts(t) {
  if (t.gid === '@me' && !t.cid) return ['users', 'Amigos'];
  if (t.cid === 'clips') return ['clip', 'Clipes']; // galeria de clipes do servidor
  if (t.cid === 'files') return ['file', 'Arquivos']; // aba Arquivos (servidor ou DM)
  if (t.cid === 'wishlist') return ['gift', 'Wishlist']; // wishlist do servidor (games.js)
  if (t.cid === 'events') return ['eventfill', 'Eventos']; // eventos do servidor (events.js)
  if (t.cid === 'welcome') return ['home', 'Boas-vindas']; // central de boas-vindas do servidor (onboarding.js)
  if (t.cid === 'lfg') return ['gamepad', 'Procurar jogadores'];
  if (t.cid === 'discover') return ['compass', 'Descobrir'];
  if (t.cid === 'trophies') return ['medal', 'Conquistas'];
  if (t.cid === 'radar') return ['radar', 'Radar'];
  if (t.cid === 'messages') return ['dm', 'Mensagens'];
  const ch = D.channelById(t.cid);
  if (!ch) return [null, 'Canal removido'];
  if (ch.type === 1) return [null, '@' + D.user(D.dmPeer(ch).id).display_name];
  return [ch.type === 2 ? 'voice' : ch.type === 15 || ch.type === 11 ? 'forumfill' : 'hash', ch.type === 11 ? ch.name : chName(ch)];
}
const label = (t) => parts(t)[1];
const labelEl = (t) => { const [ic, txt] = parts(t); return [ic && h('span.ct-ico', icon(ic, 14)), h('span.ct-txt', txt)]; };
const title = (t) => { const ch = D.channelById(t.cid), g = t.cid === 'clips' || t.cid === 'files' || t.cid === 'wishlist' || t.cid === 'events' ? D.guild(t.gid) : ch?.guild_id && D.guild(ch.guild_id); return label(t) + (g ? ' — ' + g.name : ''); };
const here = () => ({ gid: D.S.view.gid || '@me', cid: D.S.view.cid || null });
const alive = (t) => !t.cid || t.cid === 'lfg' || t.cid === 'discover' || t.cid === 'messages' || (t.cid === 'clips' || t.cid === 'files' || t.cid === 'wishlist' || t.cid === 'events' ? (t.gid === '@me' || !!D.guild(t.gid)) : !!D.channelById(t.cid));

function open(t) { D.go(t.gid, t.cid); }
function addTab(t, activate = true) {
  const tab = { id: ++uid, ...t };
  st.tabs.push(tab); if (activate) st.active = tab.id; save(); return tab;
}
function closeTab(id) {
  const i = st.tabs.findIndex(t => t.id === id); if (i < 0 || st.tabs.length < 2) return;
  const wasActive = st.active === id; st.tabs.splice(i, 1);
  if (wasActive) { const n = st.tabs[Math.min(i, st.tabs.length - 1)]; st.active = n.id; save(); open(n); } else save();
  draw();
}
function toggleFav(t) {
  const i = st.favs.findIndex(f => same(f, t));
  if (i >= 0) st.favs.splice(i, 1); else st.favs.push({ gid: t.gid, cid: t.cid });
  save(); draw();
}
function tabMenu(e, tab) {
  e.preventDefault();
  D.menu(e, [
    { label: 'Duplicar aba', fn: () => { addTab({ gid: tab.gid, cid: tab.cid }); draw(); } },
    { label: st.favs.some(f => same(f, tab)) ? 'Remover dos favoritos' : 'Adicionar aos favoritos', fn: () => toggleFav(tab) },
    '-',
    st.tabs.length > 1 && { label: 'Fechar aba', fn: () => closeTab(tab.id) },
    st.tabs.length > 1 && { label: 'Fechar as outras abas', fn: () => { st.tabs = [tab]; st.active = tab.id; save(); draw(); open(tab); } },
  ]);
}

const badge = (t) => { const n = t.cid && D.S.mentions[t.cid]; return n > 0 ? h('span.ct-pill', n) : (t.cid && D.S.unread[t.cid] ? h('i.ct-dot') : null); };
// não lidas e menções mudaram (unread.js updateTitle): só os selos das abas, sem redesenhar a barra. Antes a barra só era
// redesenhada ao navegar, e o canal aberto ficava com o ponto de não lida depois de lido
export function paintTabBadges() {
  if (!st) return;
  for (const el of document.querySelectorAll('#chtabs .ct-tab')) {
    const t = st.tabs.find(x => String(x.id) === el.dataset.id); if (!t) continue;
    const old = el.querySelector(':scope > .ct-pill, :scope > .ct-dot'), b = badge(t);
    if (old && b && old.className === b.className && old.textContent === b.textContent) continue;
    if (old) old.remove(); if (b) el.querySelector(':scope > .ct-name')?.after(b);
  }
}

// ---------- voltar/avançar (app de PC) ----------
// pelo histórico de telas desta janela (canal, DM, Amigos…: cada tela é um endereço #/…). Só entre telas da mesma página:
// voltar para antes de uma recarga abriria o app inteiro de novo, então ali a seta fica apagada
const hist = () => window.navigation;
function canStep(d) { const n = hist(), i = n?.currentEntry?.index; if (i == null || i < 0) return false; return !!n.entries()[i + d]?.sameDocument; }
function goStep(d) { if (canStep(d)) d < 0 ? hist().back() : hist().forward(); }
function paintArrows() { for (const [sel, d] of [['.ct-back', -1], ['.ct-fwd', 1]]) { const b = document.querySelector('#chtabs ' + sel); if (b) b.disabled = !canStep(d); } }
// botão "Atualizar" do app: desktop/main.js o põe na barra de título antiga, que no app de PC deu lugar a esta faixa
// (guardado aqui: a faixa às vezes sai da página antes de a nova ser montada, e o botão iria junto)
let upd = null;
function adoptUpd(bar = document.getElementById('chtabs')) { upd = document.getElementById('lc-upd') || upd; if (upd && bar && upd.parentNode !== bar) bar.append(upd); }

function build() {
  const cur = here();
  const tabEls = st.tabs.map(t => h('div.ct-tab' + (t.id === st.active ? '.active' : ''), {
    title: title(t), 'data-id': t.id, onclick: () => { st.active = t.id; save(); open(t); draw(); },
    onauxclick: (e) => { if (e.button === 1) { e.preventDefault(); closeTab(t.id); } }, oncontextmenu: (e) => tabMenu(e, t),
  }, h('span.ct-name', labelEl(t)), badge(t), st.tabs.length > 1 && h('button.ct-x', { title: 'Fechar aba', onclick: (e) => { e.stopPropagation(); closeTab(t.id); } }, icon('x', 12))));
  const favEls = st.favs.filter(alive).map(f => h('div.ct-fav', {
    title: title(f), onclick: () => { const a = st.tabs.find(t => t.id === st.active); if (a) { a.gid = f.gid; a.cid = f.cid; save(); } open(f); },
    onauxclick: (e) => { if (e.button === 1) { e.preventDefault(); addTab({ gid: f.gid, cid: f.cid }); open(f); draw(); } },
    oncontextmenu: (e) => { e.preventDefault(); D.menu(e, [{ label: 'Abrir em nova aba', fn: () => { addTab({ gid: f.gid, cid: f.cid }); open(f); } }, { label: 'Remover dos favoritos', fn: () => toggleFav(f) }]); },
  }, labelEl(f)));
  const isFav = st.favs.some(f => same(f, cur));
  // voltar/avançar e lupa à esquerda das abas (como no Discord). A lupa abre a mesma busca do Ctrl+Shift+F, que no app de
  // PC tomou o lugar da barra "Buscar" do topo das conversas (gsearch.js)
  const arrow = (cls, d, ic, name, key) => h('button.ct-nav.' + cls, { type: 'button', 'aria-label': name, 'data-tn': name, 'data-tk': key, disabled: !canStep(d), onclick: () => goStep(d) }, icon(ic, 16));
  const bar = h('div#chtabs',
    arrow('ct-back', -1, 'arrowl', 'Voltar', 'Alt+←'), arrow('ct-fwd', 1, 'arrowr', 'Avançar', 'Alt+→'),
    h('button.ct-search', { type: 'button', 'aria-label': 'Buscar', 'data-tn': 'Buscar', 'data-td': 'Pessoas, conversas e mensagens', 'data-tk': 'Ctrl+Shift+F', onclick: () => D.focusSearch?.() }, icon('search', 16)),
    h('div.ct-list', tabEls, h('button.ct-add', { title: 'Nova aba (duplica a atual)', onclick: () => { addTab({ ...cur }); draw(); } }, icon('plus', 14))),
    h('button.ct-star' + (isFav ? '.on' : ''), { title: isFav ? 'Remover dos favoritos' : 'Favoritar este canal', onclick: () => toggleFav(cur) }, icon('star', 15)),
    favEls.length > 0 && h('div.ct-favs', h('span.ct-sep'), favEls));
  // segurar e arrastar uma aba troca ela de lugar
  sortable(bar, { items: '.ct-tab', ignore: '.ct-x', axis: 'x', onDrop: (ids) => {
    const by = new Map(st.tabs.map(t => [String(t.id), t])); st.tabs = ids.map(id => by.get(id)).filter(Boolean); save(); draw();
  } });
  adoptUpd(bar);
  return bar;
}

// a faixa de abas é só do app de PC (Electron): lá aparece sempre, mesmo com 1 aba, para o "+" de nova aba ficar à vista
// (de 29/11 a 11/12 ela só aparecia com 2+ abas ou favoritos, e com 1 aba não havia como abrir outra). No site e no
// celular/Android não há faixa, nem "Abrir em nova aba", Ctrl+W ou Ctrl+Tab. O app de PC tem a ponte lcDesktop (preload);
// os testes no Chrome comum se passam pelo app com "Electron/" no navegador
const desk = () => !!window.lcDesktop || /\bElectron\//.test(navigator.userAgent);
export const tabsOn = () => desk() && !isPhone();
const showBar = () => !!st && tabsOn();
export function openInNewTab(gid, cid) { if (!st) return; addTab({ gid, cid }); open({ gid, cid }); draw(); }
function draw() {
  const main = document.getElementById('main'); if (!main || reordering()) return; // arrastando uma aba: redesenha ao soltar
  if (!showBar()) { document.getElementById('chtabs')?.remove(); markTabs(); return; }
  const bar = build();
  const old = document.getElementById('chtabs');
  if (old) old.replaceWith(bar); else main.prepend(bar);
  markTabs();
}
// #app.ct-on = as abas estão na tela (o CSS desce a lateral e o menu; antes era #app:has(#chtabs), caro a cada recálculo)
const markTabs = () => { const on = !!document.getElementById('chtabs'); document.getElementById('app')?.classList.toggle('ct-on', on); document.documentElement.classList.toggle('ct-top', on && !!window.lcDesktop); };
// html.ct-top (só no app de PC, com a barra de título própria do app): a faixa sobe para o topo da janela e vira a barra de
// título, numa linha só (voltar/avançar, lupa, abas e, à direita, os botões do Windows). CSS em features.css

// a aba ativa acompanha a navegação; se a rota já existe em outra aba, não duplica
function follow() {
  const cur = here();
  st.tabs = st.tabs.filter(alive);
  if (!st.tabs.length) { addTab(cur); return; }
  let a = st.tabs.find(t => t.id === st.active);
  if (!a) { a = st.tabs[0]; st.active = a.id; }
  if (!same(a, cur)) { a.gid = cur.gid; a.cid = cur.cid; }
  save();
}

// ---------- esconder a lista de canais ----------
const hidden = () => { try { return localStorage.getItem(HIDE_KEY) === '1'; } catch { return false; } };
function applyHidden(v) {
  document.getElementById('app')?.classList.toggle('hide-side', v);
  try { localStorage.setItem(HIDE_KEY, v ? '1' : '0'); } catch { /* sem armazenamento */ }
  document.querySelectorAll('#hide-side').forEach(b => b.classList.toggle('sel', v));
}
function hideButton() {
  const top = document.getElementById('topbar'); if (!top || top.querySelector('#hide-side')) return;
  const b = h('button.ibtn#hide-side' + (hidden() ? '.sel' : ''), { title: 'Mostrar/ocultar lista de canais (Ctrl+B)', onclick: () => applyHidden(!hidden()) }, icon('sidebar', 22));
  const mb = top.querySelector('.menu-btn');
  mb ? mb.after(b) : top.prepend(b);
}

// ---------- menção rápida ----------
// o campo mostra @Nome; na hora de enviar vira <@id>
export function addMention(ta, name, id) { (ta._men ||= new Map()).set('@' + name, id); }
export function resolveMentions(ta, text) {
  const m = ta._men; if (!m?.size) return text;
  for (const [tag, id] of [...m].sort((a, b) => b[0].length - a[0].length)) {
    const esc = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp('(^|[\\s(])' + esc + '(?=$|[\\s.,!?;:)])', 'g'), (_, p) => `${p}<@${id}>`);
  }
  return text;
}
// emoji do servidor no campo: aparece como :nome: e o código fica guardado (ta._emo) para o envio (state.js customEmojiCodes)
export function emojiShown(ta, code) { const m = /^<a?:(\w+):\d+>$/.exec(code); if (!m) return code; (ta._emo ||= new Map()).set(m[1], code); return ':' + m[1] + ':'; }
export function mentionUser(uidStr) {
  const ta = document.querySelector('#composer textarea'); if (!ta) return false;
  const name = D.user(uidStr).display_name; addMention(ta, name, uidStr);
  const tag = `@${name} `, a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? a;
  const pre = ta.value.slice(0, a), needSpace = pre && !/\s$/.test(pre);
  ta.value = pre + (needSpace ? ' ' : '') + tag + ta.value.slice(b);
  const pos = pre.length + (needSpace ? 1 : 0) + tag.length;
  ta.focus(); ta.setSelectionRange(pos, pos); ta.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

export function initPlugins(deps) {
  D = deps;
  const saved = load(); st = { tabs: [], active: null, favs: Array.isArray(saved.favs) ? saved.favs : [] };
  for (const t of saved.tabs || []) { st.tabs.push({ id: ++uid, gid: t.gid, cid: t.cid }); if (t.id === saved.active) st.active = uid; }
  const main = document.getElementById('main'); if (!main) return;
  let busy = false;
  const sync = () => {
    if (busy) return; busy = true;
    try { follow(); if (!showBar()) draw(); else if (document.getElementById('chtabs') !== main.firstElementChild) { document.getElementById('chtabs')?.remove(); main.prepend(build()); markTabs(); } else draw(); hideButton(); }
    finally { busy = false; }
  };
  // Procurar jogadores e Descobrir redesenham a própria barra de cima (#topbar) depois de carregar: por isso olha
  // também dentro do #main (subtree) e recoloca o botão de mostrar/ocultar canais se ele sumiu
  new MutationObserver(() => {
    if (busy) return;
    if (showBar() && document.getElementById('chtabs') !== main.firstElementChild) sync();
    else if (!document.getElementById('hide-side') && document.getElementById('topbar')) hideButton();
  }).observe(main, { childList: true, subtree: true });
  window.addEventListener('hashchange', () => setTimeout(sync, 0));
  // setas: acendem/apagam conforme o histórico; botões laterais do mouse (voltar/avançar) também navegam
  hist()?.addEventListener?.('currententrychange', () => setTimeout(paintArrows, 0));
  // (menos quando o botão é atalho da pessoa, como o "apertar para falar" no Mouse4: aí ele só fala, não navega)
  const bound = (code) => Object.entries(D.S.prefs || {}).some(([k, v]) => /^(key|ptt)/i.test(k) && typeof v === 'string' && v.split('+').includes(code));
  addEventListener('mouseup', (e) => { if ((e.button === 3 || e.button === 4) && tabsOn() && !bound('Mouse' + (e.button + 1))) { e.preventDefault(); goStep(e.button === 3 ? -1 : 1); } });
  // a barra antiga (e o botão dentro dela) chega depois da página: o botão vem para a faixa quando aparecer
  const watchTb = () => { const tb = document.getElementById('lc-titlebar'); if (tb && !tb._lcw) { tb._lcw = true; new MutationObserver(() => adoptUpd()).observe(tb, { childList: true }); } adoptUpd(); };
  new MutationObserver(watchTb).observe(document.documentElement, { childList: true }); watchTb();
  phoneMq.addEventListener?.('change', () => draw());
  document.addEventListener('keydown', (e) => {
    if (tabsOn() && e.key === 'F5' && !e.ctrlKey && !e.altKey && !e.shiftKey) { e.preventDefault(); location.reload(); return; }
    if (tabsOn() && e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); goStep(e.key === 'ArrowLeft' ? -1 : 1); return; }
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.key.toLowerCase() === 'b' && !e.shiftKey) { e.preventDefault(); applyHidden(!hidden()); }
    else if (e.key.toLowerCase() === 'w' && st.tabs.length > 1 && tabsOn()) { e.preventDefault(); closeTab(st.active); }
    else if (e.key.toLowerCase() === 't' && !e.shiftKey && tabsOn()) { e.preventDefault(); addTab({ ...here() }); draw(); } // Ctrl+T: aba nova (duplica a atual, como o +)
    // Ctrl+R não recarrega o app de PC (era fácil apertar sem querer e cair da chamada); recarregar é Ctrl+Shift+R ou F5
    else if (e.key.toLowerCase() === 'r' && tabsOn()) { e.preventDefault(); if (e.shiftKey) location.reload(); }
    else if (e.key === 'Tab' && st.tabs.length > 1 && tabsOn()) {
      e.preventDefault(); const i = st.tabs.findIndex(t => t.id === st.active), n = st.tabs[(i + (e.shiftKey ? -1 : 1) + st.tabs.length) % st.tabs.length];
      st.active = n.id; save(); open(n); draw();
    }
  });
  applyHidden(hidden());
  sync();
}
