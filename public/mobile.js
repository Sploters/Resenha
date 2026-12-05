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
import { S, menu, savePrefs, closeFloating } from './state.js';
import { go } from './nav.js';
import { showInbox, inboxBadge } from './inbox.js';
import { renderMain } from './mainview.js';
import { backCloses } from './backclose.js';
import { dragToClose } from './sheet.js';
import { setReply } from './msgactions.js';

const narrow = matchMedia('(max-width: 640px)');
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
  if (document.querySelector('.backdrop, #lightbox, #settings, .as-sheet, .sheet, .mscreen') || root.classList.contains('mob-mem')) return (sw = null);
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
  if (!s.open && dx > 0) { if (isRoot()) setOpen(true); else goBack(); } else if (s.open && dx < 0) setOpen(false);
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
// O toque que abriu não vira clique (não abre link nem imagem), e o "clique direito" do próprio Android é ignorado
let lp = null, lpAt = 0;
const lpCancel = () => { if (lp) { clearTimeout(lp.t); lp.el.classList.remove('lp-hold'); lp = null; } };
addEventListener('touchstart', (e) => {
  lpCancel();
  if (!narrow.matches || e.touches.length !== 1 || isOpen()) return;
  const tg = e.target, el = tg instanceof Element && tg.closest('#msgs .msg[data-mid]:not(.editing)');
  if (!el || tg.closest('input, textarea, button, [contenteditable=true], video, audio, .vc-bar')) return;
  const t = e.touches[0], x = t.clientX, y = t.clientY;
  lp = { el, x, y, t: setTimeout(() => {
    const cur = lp; lp = null; if (!cur?.el.isConnected) return;
    cur.el.classList.remove('lp-hold'); lpAt = lpLift = Date.now(); navigator.vibrate?.(10);
    cur.el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, 450) };
  el.classList.add('lp-hold');
}, { passive: true });
addEventListener('touchmove', (e) => { if (lp && e.touches[0] && Math.hypot(e.touches[0].clientX - lp.x, e.touches[0].clientY - lp.y) > 10) lpCancel(); }, { passive: true });
// o dedo que segurou sai da tela em cima do fundo da folha: sem isto o navegador mandaria um toque ali e fecharia a folha
let lpLift = 0;
addEventListener('touchend', (e) => { lpCancel(); if (lpLift && Date.now() - lpLift < 2000 && e.cancelable) { e.preventDefault(); lpAt = 0; } lpLift = 0; }, { passive: false });
addEventListener('touchcancel', lpCancel, { passive: true });
addEventListener('scroll', lpCancel, { passive: true, capture: true });
document.addEventListener('click', (e) => { if (Date.now() - lpAt < 700) { e.preventDefault(); e.stopImmediatePropagation(); lpAt = 0; } }, true);
document.addEventListener('contextmenu', (e) => {
  if (!narrow.matches || !e.isTrusted || !e.target.closest?.('#msgs .msg')) return;
  // menu nativo do Android logo depois do nosso (ou no meio do toque): fica só o nosso
  if (Date.now() - lpAt < 1500 || lp) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
addEventListener('touchcancel', () => { sw = null; }, { passive: true });

// ---------- 6) telas empilhadas ----------
// telas "de cima" (as abas de baixo): Amigos e Jogos. O resto (canal, conversa, sala, arquivos, eventos…) é uma tela por
// cima da lista. Lido do endereço, que muda antes do S.view (o voltar do navegador)
const ROOT_KINDS = new Set(['home', 'lfg', 'discover', 'trophies', 'radar']);
const isRoot = () => ROOT_KINDS.has(S.view?.kind);
const rootHash = () => { const m = /^#\/([^/]+)(?:\/([^/]+))?/.exec(location.hash); return !m || (m[1] === '@me' && !/^\d/.test(m[2] || '')); };
// a conversa aberta ocupa uma entrada do histórico (lcOver 1, backclose.js): o voltar do celular tira essa entrada e
// mostra a lista; se a tela de antes era Amigos ou Jogos, volta para ela
let chatLayer = null, lastOpen = null;
const fromChat = () => { chatLayer = null; closeFloating(); closeMembers(true); if (!rootHash()) setOpen(true); };
function goBack() {
  if (chatLayer && history.state?.lcOver === 1) history.back(); else setOpen(true);
}
function syncStack() {
  const on = narrow.matches && !!S.me && !!S.view?.kind && !!app() && !app().classList.contains('hidden');
  const open = isOpen(), detail = on && !open && !isRoot();
  if (detail && !chatLayer) {
    // veio da lista (ou o app abriu já numa conversa): entrada nova. Veio de outra tela pelo endereço (link, Amigos →
    // conversa): a entrada que o endereço criou passa a ser a da conversa
    if (lastOpen === false && !history.state?.lcOver) history.replaceState({ ...(history.state || {}), lcOver: 1 }, '');
    chatLayer = backCloses(fromChat);
  } else if (!detail && chatLayer) { const l = chatLayer; chatLayer = null; l(true); }
  lastOpen = on ? open : null;
}
// trocou de conversa pelo endereço (link no chat, notificação): a entrada nova também é de conversa
addEventListener('hashchange', () => { if (chatLayer && !isOpen() && !rootHash() && !history.state?.lcOver) history.replaceState({ ...(history.state || {}), lcOver: 1 }, ''); });
// botão do topo: ☰ nas telas de cima (abre a lista), ‹ nas outras (volta). No computador ele nem aparece (extra2.css)
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('#topbar .menu-btn'); if (!b || !narrow.matches) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (isRoot()) setOpen(true); else goBack();
}, true);
function paintMenuBtn() {
  const b = document.querySelector('#topbar .menu-btn'); if (!b || !narrow.matches) return;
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
const tab = (id, ic, label, fn) => h('button.mn-tab', { type: 'button', 'data-tab': id, 'aria-label': label, onclick: fn }, h('span.mn-ic', icon(ic, 22)), h('span.mn-l', label));
function buildNav() {
  mnav = h('nav#mnav', { 'aria-label': 'Navegação' },
    tab('servers', 'grid', 'Servidores', () => setOpen(true)),
    tab('home', 'users', 'Amigos', () => { setOpen(false); go('@me'); }),
    tab('games', 'gamepad', 'Jogos', () => { setOpen(false); go('@me', 'lfg'); }),
    tab('inbox', 'inbox', 'Caixa', (e) => { setOpen(false); showInbox(e.currentTarget); }),
    tab('me', 'user', 'Você', () => { setOpen(false); window.__lc?.openSettings?.('account'); }));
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
  maybeTour();
}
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
