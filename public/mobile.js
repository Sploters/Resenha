// Celular e janelas estreitas:
// 1) Altura de verdade da área visível (--app-h). O 100vh do celular conta a barra do navegador, e o teclado virtual do
//    iPhone não encolhe a página: o campo de mensagem ficava atrás dele. Com o visualViewport a página acompanha o
//    teclado e o campo continua à vista. No computador (e no Electron) não muda nada: a altura é a da janela.
// 2) Gaveta da lista de canais (☰): fundo escurecido que fecha ao tocar fora, Esc fecha, e o gesto de arrastar da borda
//    esquerda abre (arrastar para a esquerda fecha), como nos apps de celular.
// 3) Barra do topo do canal: quando os botões não cabem (celular, janela estreita, tablet), os menos usados vão para um
//    botão "Mais opções" no fim da barra, em vez de saírem da tela. Nenhum botão some: todos ficam no menu.
// 5) Primeira vez no celular: tour de 4 passos pela barra de baixo, uma vez por conta (S.prefs.mobTour).
// 4) Navegação inferior no celular (como nos apps): Servidores (abre a lista), Amigos, Jogos, Caixa de entrada (com o
//    número de menções e pedidos) e Você. Aparece nas telas de cima (lista, Amigos, Jogos); some dentro de uma conversa
//    e com o teclado aberto.
// 6) Telas empilhadas no celular, no lugar da gaveta: a lista de servidores e canais ocupa a tela inteira; tocar num canal
//    abre a conversa em tela cheia, com ‹ no topo. O ‹, deslizar para a direita e o voltar do celular (botão ou gesto)
//    levam de volta à lista, sem sair do app. Telas de cima (Amigos, Jogos) têm ☰ para abrir a lista.
// 7) Membros do servidor em tela cheia, com ‹ Voltar (no computador é a coluna da direita, que não cabe no celular).
// 8) Janelas (modal) viram folhas presas embaixo, com alça: arrastar para baixo fecha (as que pedem confirmação, não).
import { h, icon } from './util.js';
import { phoneMq } from './phone.js';
import { S, menu, savePrefs, closeFloating, user, dmPeer } from './state.js';
import { unreadDMs, avStack } from './rail.js';
import { setMobileNav } from './nav.js';
import { showInbox, inboxBadge } from './inbox.js';
import { renderMain } from './mainview.js';
import { backCloses, unwindTo, topDepth, navBusy, tidyHistory } from './backclose.js';
import { dragToClose } from './sheet.js';
import { setReply } from './msgactions.js';

const narrow = phoneMq;
const root = document.documentElement;

// ---------- 1) altura visível ----------
const vv = window.visualViewport;
function syncHeight() {
  if (!vv) return;
  // só onde o teclado virtual existe ou a barra do navegador muda de tamanho: toque. Sem toque, a altura da janela basta
  const touch = matchMedia('(pointer: coarse)').matches;
  if (!touch) { root.style.removeProperty('--app-h'); return; }
  if (vv.scale > 1.01) return; // zoom de pinça: a área visível encolhe, mas a página não (e não briga com quem está arrastando)
  root.style.setProperty('--app-h', Math.round(vv.height) + 'px');
  // quanto do pé da tela o teclado cobre (iPhone: a página não encolhe): as folhas de baixo sobem isso (mobile.css)
  root.style.setProperty('--kb', Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) + 'px');
  // iPhone: ao abrir o teclado o navegador rola a página inteira para cima; com a altura já ajustada, volta para o topo
  if (vv.offsetTop > 0 || scrollY > 0) requestAnimationFrame(() => window.scrollTo(0, 0));
}
if (vv) { vv.addEventListener('resize', syncHeight); vv.addEventListener('scroll', syncHeight); syncHeight(); }
// teclado abriu e a conversa estava no fim: continua no fim (a última mensagem não fica escondida atrás do campo)
document.addEventListener('focusin', (e) => {
  if (!e.target.closest?.('#composer')) return;
  const box = document.getElementById('msgs'); if (!box) return;
  const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  if (atEnd) setTimeout(() => { box.scrollTop = box.scrollHeight; }, 300);
});

// ---------- 2) gaveta ----------
const app = () => document.getElementById('app');
const isOpen = () => !!app()?.classList.contains('nav-open');
const setOpen = (v) => app()?.classList.toggle('nav-open', v);
function ensureScrim() {
  const a = app(); if (!a || a.querySelector(':scope > #nav-scrim')) return;
  a.append(h('div#nav-scrim', { 'aria-hidden': 'true', onclick: () => setOpen(false) }));
}
// o #app é remontado no login (nav.js): o fundo volta junto
if (app()) new MutationObserver(ensureScrim).observe(app(), { childList: true });
ensureScrim();
addEventListener('keydown', (e) => { if (e.key === 'Escape' && narrow.matches && isOpen() && !document.querySelector('.backdrop, .menu, .popout')) setOpen(false); });
// arrastar bem na horizontal: para a direita volta (conversa → lista; em Amigos/Jogos abre a lista); para a esquerda, com a
// lista aberta, volta para a tela de baixo. Não vale dentro do que rola de lado (bloco de código, abas, anexos), em campos
// de texto nem com janela, menu ou tela cheia por cima
const scrollsX = (el) => { for (let p = el; p && p !== document.body; p = p.parentElement) { if (p.scrollWidth > p.clientWidth + 2 && /(auto|scroll)/.test(getComputedStyle(p).overflowX)) return true; } return false; };
let sw = null;
addEventListener('touchstart', (e) => {
  if (!narrow.matches || e.touches.length !== 1 || !S.me) return (sw = null);
  const t = e.touches[0], tg = e.target;
  if (document.querySelector('.backdrop, #lightbox, #settings, #clipspage, .as-sheet, .sheet, .mscreen') || root.classList.contains('mob-mem')) return (sw = null);
  if (!(tg instanceof Element) || tg.closest('input, textarea, select, [contenteditable=true]') || scrollsX(tg)) return (sw = null);
  // bem na borda esquerda o gesto é do sistema (voltar do Safari/Android): ele chega aqui como voltar do navegador
  if (t.clientX < 24 && !isOpen()) return (sw = null);
  // numa mensagem: deslizar para a esquerda responde (ícone aparece atrás dela); segurar abre as ações (10)
  const msg = !isOpen() && tg.closest('#msgs .msg[data-mid]:not(.editing)');
  sw = { x: t.clientX, y: t.clientY, open: isOpen(), hz: false, msg };
}, { passive: true });
// decidido que é gesto de lado, a página não rola nem faz o "voltar" do próprio navegador junto (voltaria duas vezes)
addEventListener('touchmove', (e) => {
  if (!sw || e.touches.length !== 1) return;
  const t = e.touches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y;
  if (!sw.hz) { if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { sw = null; return; } if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.2) sw.hz = true; }
  if (!sw?.hz) return;
  if (e.cancelable) e.preventDefault();
  if (sw.msg) {
    const x = Math.max(-90, Math.min(0, dx));
    if (!sw.ico) { sw.ico = h('span.sw-ico', { 'aria-hidden': 'true' }, icon('reply', 20)); sw.msg.append(sw.ico); sw.msg.classList.add('sw-reply'); }
    sw.msg.style.transition = 'none'; sw.msg.style.transform = x ? `translateX(${x}px)` : ''; sw.msg.classList.toggle('sw-armed', dx <= -60);
  }
}, { passive: false });
// a mensagem volta para o lugar (animada) e o ícone de responder sai
function swRelease(s) {
  if (!s?.msg) return; const el = s.msg, ico = s.ico;
  el.style.transition = 'transform .18s ease-out'; el.style.transform = ''; el.classList.remove('sw-armed');
  setTimeout(() => { el.style.transition = ''; el.classList.remove('sw-reply'); ico?.remove(); }, 200);
}
addEventListener('touchend', (e) => {
  if (!sw) return; const t = e.changedTouches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y, s = sw; sw = null;
  swRelease(s);
  if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
  if (s.msg && dx < 0) return replyTo(s.msg);
  if (!s.open && dx > 0) { if (isRoot()) openList(); else goBack(); } else if (s.open && dx < 0) setOpen(false);
}, { passive: true });
addEventListener('touchcancel', () => { swRelease(sw); sw = null; }, { passive: true });
const msgOf = (el) => (S.messages.get(S.view?.cid) || []).find(m => m.id === el.dataset.mid);
function replyTo(el) {
  const m = msgOf(el); if (!m || m.type === 1 || m.pending) return;
  navigator.vibrate?.(10); setReply(m);
}

// ---------- 10) segurar a mensagem: folha com as ações (reações rápidas no topo) ----------
// O iPhone não dispara o "clique direito" ao segurar; o Android dispara, mas tarde e às vezes com a seleção de texto junto.
// Aqui: 450 ms parado em cima da mensagem abre o mesmo menu do clique direito (msgMenu), que no celular é uma folha.
// O toque que abriu não vira clique (não abre link nem imagem, nem o item da folha que ficou embaixo do dedo, por mais que
// a pessoa segure), e o "clique direito" do próprio Android é ignorado.
// O mesmo vale para canal, categoria, conversa, membro, amigo e pessoa na sala de voz: no computador é o clique direito (ações do
// canal, convite, editar, avisar quando tiver gente), que no toque não existia (no iPhone não dispara; no Android chega tarde)
const LP_SEL = '#msgs .msg[data-mid]:not(.editing), #side .ch, #side .cat, #side .vuser[data-uid], #members .mem[data-uid], #home .frow[data-uid]';
const LP_ANY = '#msgs .msg, #side .ch, #side .cat, #side .vuser, #members .mem, #home .frow';
let lp = null, lpHeld = false, lpEnd = 0; // lpHeld: o dedo que abriu a folha ainda está na tela; lpEnd: quando ele saiu
const lpCancel = () => { if (lp) { clearTimeout(lp.t); lp.el.classList.remove('lp-hold'); lp = null; } };
addEventListener('touchstart', (e) => {
  lpCancel();
  if (!narrow.matches || e.touches.length !== 1) return;
  const tg = e.target, el = tg instanceof Element && tg.closest(LP_SEL);
  if (!el || tg.closest('input, textarea, button, [contenteditable=true], video, audio, .vc-bar')) return;
  if (isOpen() !== !!el.closest('#side')) return; // lista aberta: só os itens dela; fechada: o resto (mensagem, membro)
  const t = e.touches[0], x = t.clientX, y = t.clientY;
  lp = { el, x, y, t: setTimeout(() => {
    const cur = lp; lp = null; if (!cur?.el.isConnected) return;
    cur.el.classList.remove('lp-hold'); lpHeld = true; navigator.vibrate?.(10);
    cur.el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, 450) };
  el.classList.add('lp-hold');
}, { passive: true });
addEventListener('touchmove', (e) => { if (lp && e.touches[0] && Math.hypot(e.touches[0].clientX - lp.x, e.touches[0].clientY - lp.y) > 10) lpCancel(); }, { passive: true });
// o dedo que segurou sai da tela em cima da folha (no fundo ou num item): sem isto o navegador mandaria um toque ali, que
// fecharia a folha ou faria a ação do item. Vale para o dedo que abriu, segure o quanto segurar
const lpLift = (e) => { lpCancel(); if (!lpHeld) return; lpHeld = false; lpEnd = Date.now(); if (e.cancelable) e.preventDefault(); };
addEventListener('touchend', lpLift, { passive: false });
addEventListener('touchcancel', lpLift, { passive: false });
addEventListener('scroll', lpCancel, { passive: true, capture: true });
document.addEventListener('click', (e) => { if (lpHeld || Date.now() - lpEnd < 400) { e.preventDefault(); e.stopImmediatePropagation(); lpEnd = 0; } }, true);
document.addEventListener('contextmenu', (e) => {
  if (!narrow.matches || !e.isTrusted || !e.target.closest?.(LP_ANY)) return;
  // menu nativo do Android logo depois do nosso (ou no meio do toque): fica só o nosso
  if (lp || lpHeld || Date.now() - lpEnd < 1500) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
addEventListener('touchcancel', () => { sw = null; }, { passive: true });

// ---------- 6) telas empilhadas ----------
// A lista de servidores e canais fica no fundo (a entrada de baixo do histórico). Cada tela aberta por cima dela — Amigos,
// Jogos, canal, conversa, arquivos — é uma camada com entrada própria no histórico (backclose.js): o voltar do celular
// (botão ou gesto), o ‹ e deslizar para a direita tiram a de cima; sem nenhuma, aparece a lista. Toda troca de tela passa
// por mobileGo (nav.js go, links do chat, abas de Jogos): primeiro fecha o que está por cima (menu, membros, perfil) e tira
// as entradas dele, depois troca o endereço — nenhuma entrada sobra e nenhum voltar atrasado desfaz a troca.
// Amigos/Jogos ficam logo acima da lista; conversa aberta a partir delas empilha (voltar volta para elas); de uma conversa
// para outra, a de cima é trocada (voltar vai para a lista)
const ROOT_KINDS = new Set(['home', 'lfg', 'discover', 'trophies', 'radar']);
const isRoot = () => ROOT_KINDS.has(S.view?.kind);
const rootHash = (hash) => !hash || hash === '#' || hash === '#/' || /^#\/@me(\/(lfg|discover|trophies|radar))?\/?$/.test(hash);
const screens = []; // telas por cima da lista: { root, depth, drop } (drop: tira a camada sem mexer no histórico)
const live = () => narrow.matches && !!S.me && !!app() && !app().classList.contains('hidden');
function pushScreen(hash) {
  const s = { root: rootHash(hash || location.hash) };
  s.drop = backCloses((how) => {
    const i = screens.indexOf(s); if (i >= 0) screens.splice(i, 1);
    if (how === 'nav') return; // troca de tela (mobileGo): ela cuida do resto
    closeFloating(); closeMembers(true);
    if (!screens.length) setOpen(true);
  });
  s.depth = history.state?.lcOver || 1;
  screens.push(s);
  if (hash && hash !== location.hash) history.replaceState(history.state, '', hash);
  setOpen(false);
}
// troca o endereço da entrada de agora; o hashchange avisa o app (nav.js). Se o voltar do unwindTo já mudou o endereço, o
// navegador manda o hashchange dele em seguida (lendo o endereço novo) e não precisa de outro
const swap = (hash) => { const old = location.href; if (hash !== location.hash) history.replaceState(history.state, '', hash); return old; };
const announce = (old, sent) => { if (!sent) dispatchEvent(new HashChangeEvent('hashchange', { oldURL: old, newURL: location.href })); };
// server: escolheu um servidor na lista (go sem canal): a lista continua aberta, com os canais dele
function mobileGo(hash, server) {
  if (!live()) return false;
  if (/^#\/clip\//.test(hash)) { announce(swap(hash)); return true; } // clipe: abre por cima da tela de agora
  const top = screens[screens.length - 1];
  if (server && !top && isOpen()) { announce(swap(hash)); return true; }
  // a entrada da lista guarda o servidor que estava aberto nela: voltar mostra a lista com os canais dele
  if (!top) unwindTo(0, (sent) => { const old = location.href; pushScreen(hash); announce(old, sent); });
  else if (rootHash(hash)) unwindTo(screens[0].depth, (sent) => { const old = swap(hash); screens[0].root = true; announce(old, sent); });
  else if (top.root || hash.startsWith(location.hash + '/')) unwindTo(top.depth, (sent) => { const old = location.href; pushScreen(hash); announce(old, sent); });
  else unwindTo(top.depth, (sent) => { const old = swap(hash); top.root = false; announce(old, sent); });
  return true;
}
setMobileNav({ go: mobileGo, ownsNav: live });
const openList = () => unwindTo(0, () => { closeFloating(); closeMembers(true); setOpen(true); });
function goBack() {
  const top = screens[screens.length - 1]; if (!top) return openList();
  unwindTo(top.depth - 1, () => { closeFloating(); closeMembers(true); if (!screens.length) setOpen(true); });
}
// o app abriu direto numa tela (link, notificação, última conversa) ou a lista fechou por outro caminho: a tela de agora
// ganha a camada dela (voltar mostra a lista); a lista abriu por outro caminho: as telas saem do histórico
function syncStack() {
  if (!narrow.matches) { for (const s of screens.splice(0)) s.drop(true); return; }
  if (!live() || !S.view?.kind || navBusy()) return;
  if (!isOpen() && !screens.length && !topDepth()) pushScreen();
  else if (isOpen() && screens.length) openList();
}
// sem entradas sobrando no histórico do celular (camada trocada por outra; avançar do Safari para uma tela que já saiu)
tidyHistory(() => narrow.matches);
// botão do topo: ☰ nas telas de cima (abre a lista), ‹ nas outras (volta). No computador ele nem aparece (extra2.css)
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('#topbar .menu-btn'); if (!b || !narrow.matches) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (isRoot()) openList(); else goBack();
}, true);
function paintMenuBtn() {
  const t = narrow.matches && document.getElementById('topbar'); if (!t) return;
  let b = t.querySelector(':scope > .menu-btn');
  if (!b) { b = h('button.ibtn.menu-btn', { type: 'button' }); t.prepend(b); } // Jogos, Descobrir, Conquistas: a barra deles não tinha o ☰
  const want = isRoot() ? 'menu' : 'chevl'; if (b.dataset.mi === want) return;
  b.dataset.mi = want; b.replaceChildren(icon(want, 24));
  b.setAttribute('aria-label', want === 'menu' ? 'Abrir a lista de servidores e conversas' : 'Voltar'); b.title = want === 'menu' ? 'Servidores e conversas' : 'Voltar';
}

// ---------- 7) membros em tela cheia ----------
let memClose = null;
function closeMembers(fromBack) { memClose?.(fromBack ? 'back' : undefined); }
function openMembers() {
  if (memClose) return;
  if (!S.membersOpen) { S.membersOpen = true; renderMain(); }
  root.classList.add('mob-mem');
  const head = h('div#mmem-head.mscreen-head', h('button.ibtn.mscreen-back', { type: 'button', 'aria-label': 'Voltar', title: 'Voltar', onclick: () => close() }, icon('chevl', 26)), h('b', 'Membros'));
  document.body.append(head);
  const close = (how) => { if (memClose !== close) return; memClose = null; if (how !== 'back') unBack(); root.classList.remove('mob-mem'); head.remove(); };
  memClose = close;
  const unBack = backCloses(() => close('back'));
}
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.members-btn'); if (!b || !narrow.matches) return;
  e.preventDefault(); e.stopImmediatePropagation(); openMembers();
}, true);
addEventListener('hashchange', () => closeMembers());
narrow.addEventListener?.('change', () => { if (!narrow.matches) closeMembers(); });

// ---------- 8) janelas como folha: alça e arrastar para fechar ----------
function gripModals(list) {
  if (!narrow.matches) return;
  for (const n of list) for (const bd of n instanceof Element ? (n.matches('.backdrop') ? [n] : n.querySelectorAll?.(':scope > .backdrop') || []) : []) {
    const m = bd.querySelector(':scope > .modal'); if (!m || m.querySelector(':scope > .sh-grip')) continue;
    const grip = h('div.sh-grip', { 'aria-hidden': 'true' }, h('i'));
    m.prepend(grip);
    // fecha como um toque no fundo escurecido: a janela que pede confirmação (sticky) ignora e a folha volta ao lugar
    dragToClose(grip, m, () => {
      bd.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      setTimeout(() => { if (bd.isConnected && !bd.classList.contains('leaving')) { m.classList.remove('sh-dragged'); m.style.transform = ''; } }, 0);
    });
  }
}
const layerEl = document.getElementById('layer');
if (layerEl) new MutationObserver((recs) => { for (const r of recs) gripModals(r.addedNodes); }).observe(layerEl, { childList: true });

// ---------- 3) barra do topo que se ajusta ----------
// ordem: os primeiros vão para o menu antes
const PRIO = ['#hide-side', '.dmp-btn', '.files-btn', '.members-btn', '.pins-btn', '.notif-btn', '.grid-btn', '.pt-btn', '#e2-btn'];
const labelOf = (b) => b.getAttribute('title') || b.getAttribute('aria-label') || b.textContent.trim() || 'Opção';
let cur = null, ro = null, mo = null, busy = false;
function fit() {
  const top = cur; if (!top?.isConnected || busy) return;
  busy = true;
  try {
    const all = PRIO.flatMap(s => [...top.querySelectorAll(':scope > ' + s + ', :scope > div > ' + s)]);
    for (const b of all) b.classList.remove('tb-off', 'tb-proxy');
    let more = top.querySelector(':scope > .tb-more');
    if (!all.length) { more?.remove(); return; }
    if (!more) {
      more = h('button.ibtn.tb-more', { type: 'button', title: 'Mais opções', 'aria-label': 'Mais opções', onclick: (e) => openMore(e, top) }, icon('more', 22));
      top.append(more);
    }
    more.classList.add('tb-off');
    const name = top.querySelector(':scope > span:not(.hash):not(.topic)');
    const tight = () => top.scrollWidth > top.clientWidth + 1 || (name && name.clientWidth < Math.min(name.scrollWidth, 96));
    if (!tight()) return;
    more.classList.remove('tb-off');
    for (const b of all) { if (b.hidden || getComputedStyle(b).display === 'none') continue; b.classList.add('tb-off'); if (!tight()) break; }
  } finally { busy = false; }
}
function openMore(e, top) {
  const r = e.currentTarget.getBoundingClientRect();
  const hiddenBtns = PRIO.flatMap(s => [...top.querySelectorAll(':scope > ' + s + ', :scope > div > ' + s)]).filter(b => b.classList.contains('tb-off') && !b.hidden);
  menu(e, hiddenBtns.map(b => ({ label: labelOf(b) + (b.classList.contains('sel') ? ' ✓' : ''), fn: () => {
    // o botão escondido "aparece" invisível em cima do Mais: o que ele abre (cartão, lista de fixadas) se posiciona ali
    b.classList.remove('tb-off'); b.classList.add('tb-proxy');
    Object.assign(b.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.bottom }));
  } })));
}
const schedule = () => requestAnimationFrame(fit);
function watch() {
  const t = document.getElementById('topbar');
  if (t === cur) return;
  ro?.disconnect(); mo?.disconnect(); cur = t; if (!t) return;
  ro = new ResizeObserver(schedule); ro.observe(t);
  mo = new MutationObserver(schedule); mo.observe(t, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  paintMenuBtn(); schedule();
}
new MutationObserver(watch).observe(document.body, { childList: true, subtree: true });
watch();

// ---------- 4) navegação inferior ----------
let mnav = null, typing = false;
// sem aria-label: o nome vem do texto da aba (com o número da Caixa junto). O aria-label "Caixa" não batia com o texto
// visível quando havia número (acessibilidade, Lighthouse 2026-12-05)
const tab = (id, ic, label, fn) => h('button.mn-tab', { type: 'button', 'data-tab': id, onclick: fn }, h('span.mn-ic', icon(ic, 22)), h('span.mn-l', label));
function buildNav() {
  mnav = h('nav#mnav', { 'aria-label': 'Navegação' },
    tab('servers', 'grid', 'Servidores', () => openList()),
    tab('home', 'users', 'Amigos', () => mobileGo('#/@me')),
    tab('games', 'gamepad', 'Jogos', () => mobileGo('#/@me/lfg')),
    // Caixa e Você abrem por cima do que está na tela (lista ou outra tela): fechar volta para ela
    tab('inbox', 'inboxfill', 'Caixa', (e) => showInbox(e.currentTarget)),
    tab('me', 'user', 'Você', () => window.__lc?.openSettings?.('home'))); // configurações abertas na lista de seções
  document.body.append(mnav);
}
function syncNav() {
  syncStack(); paintMenuBtn();
  // a barra fica nas telas de cima (lista, Amigos, Jogos); numa conversa, sala ou outra tela por cima ela sai, como nos apps
  const show = narrow.matches && !!app() && !!S.me && !typing && (isOpen() || isRoot());
  root.classList.toggle('has-mnav', show);
  if (!show) { if (mnav) mnav.hidden = true; return; }
  if (!mnav) buildNav();
  mnav.hidden = false;
  const v = S.view || {}, on = isOpen() ? 'servers' : v.gid === '@me' && v.cid === 'lfg' ? 'games' : v.gid === '@me' && !v.cid ? 'home' : null;
  for (const b of mnav.children) b.classList.toggle('on', b.dataset.tab === on);
  const ib = mnav.querySelector('[data-tab=inbox] .mn-ic'), badge = inboxBadge();
  ib.querySelector('.ibadge')?.remove(); if (badge) ib.append(badge);
  paintDMs();
  maybeTour();
}
// aba Amigos (onde ficam as conversas): avatares de quem mandou mensagem direta não lida, como na barra do computador
// (rail.js unreadDMs: some ao ler; silenciada e Não perturbe ficam de fora). Redesenha junto com a barra (evento lc-rail)
function paintDMs() {
  const hb = mnav && !mnav.hidden && mnav.querySelector('[data-tab=home] .mn-ic'); if (!hb) return;
  hb.querySelector('.mn-avs')?.remove();
  const l = unreadDMs().slice(0, 3); if (l.length) hb.append(h('span.mn-avs', avStack(l.map(d => user(dmPeer(d).id)), 16)));
}
document.addEventListener('lc-rail', paintDMs);
// ---------- 5) primeira vez no celular: tour curto pela barra de baixo (uma vez por conta, S.prefs.mobTour) ----------
// cada passo acende uma aba (o resto escurece) e diz numa frase o que tem ali; "Pular" sempre à mão
const TOUR = [
  ['servers', 'Servidores', 'Seus servidores e os canais de cada um. Toque para abrir a lista.'],
  ['home', 'Amigos', 'Seus amigos, as conversas e quem está jogando ou numa chamada agora.'],
  ['inbox', 'Caixa de entrada', 'Menções, pedidos de amizade e convites que chegaram para você.'],
  ['me', 'Você', 'Seu perfil e as configurações: conta, microfone, notificações e aparência.'],
];
let tourT = 0, touring = false;
function maybeTour() {
  if (touring || tourT || S.prefs?.mobTour || !S.me) return;
  if (navigator.webdriver && !window.__forceTour) return; // testes automáticos no tamanho de celular não ganham o tour no meio
  // espera as preferências da conta chegarem (num aparelho novo, quem já viu o tour não vê de novo)
  tourT = setTimeout(() => { tourT = 0; if (!S.prefs?.mobTour && mnav && !mnav.hidden && narrow.matches && !document.querySelector('.backdrop')) runTour(); }, 2500);
}
function runTour() {
  touring = true;
  const spot = h('div.mt-spot'), card = h('div.mt-card', { role: 'dialog', 'aria-live': 'polite' }), wrap = h('div.mt-wrap', spot, card);
  document.body.append(wrap);
  let i = 0, place;
  const onResize = () => place?.();
  // não trava o app: o toque fora do cartão passa para o que está embaixo e encerra o tour (conta como visto)
  const outside = (e) => { if (!(e.target instanceof Element && e.target.closest('.mt-card'))) end(); };
  const end = () => { if (!touring) return; touring = false; wrap.remove(); removeEventListener('resize', onResize); document.removeEventListener('pointerdown', outside, true); S.prefs.mobTour = true; savePrefs(); };
  document.addEventListener('pointerdown', outside, true);
  const step = () => {
    const [id, t, d] = TOUR[i], b = mnav.querySelector(`[data-tab=${id}]`);
    if (!b) return end();
    place = () => { const r = b.getBoundingClientRect(); Object.assign(spot.style, { left: `${r.left + 4}px`, top: `${r.top + 2}px`, width: `${r.width - 8}px`, height: `${r.height - 4}px` }); card.style.bottom = `${window.innerHeight - r.top + 14}px`; card.style.setProperty('--ax', `${Math.round(r.left + r.width / 2)}px`); };
    const last = i === TOUR.length - 1;
    card.replaceChildren(h('div.mt-n', `${i + 1} de ${TOUR.length}`), h('b', t), h('p', d),
      h('div.mt-acts', h('button.btn.link.sm', { type: 'button', onclick: end }, 'Pular'),
        h('button.btn.sm', { type: 'button', onclick: () => { if (last) return end(); i++; step(); } }, last ? 'Entendi' : 'Próximo')));
    place();
  };
  addEventListener('resize', onResize);
  step();
}
document.addEventListener('focusin', (e) => { if (!e.target.closest?.('#composer') && e.target.matches?.('textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]), [contenteditable=true]')) { typing = true; syncNav(); } });
document.addEventListener('focusout', () => { typing = false; setTimeout(syncNav, 50); });
narrow.addEventListener?.('change', syncNav);
addEventListener('hashchange', () => setTimeout(syncNav, 0));
if (app()) new MutationObserver(syncNav).observe(app(), { attributes: true, attributeFilter: ['class'] }); // gaveta abriu/fechou
setInterval(() => { if (narrow.matches && !document.hidden) syncNav(); }, 2000); // número da caixa de entrada
syncNav();
