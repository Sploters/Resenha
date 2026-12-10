// "Também conhecido como": passar o mouse (ou focar com o teclado, ou tocar no celular) no nome da pessoa no topo da DM
// abre um balão pequeno, com seta para o nome: o nome de usuário, o rótulo e uma linha por apelido diferente que ela usa
// nos servidores EM COMUM, com os ícones dos servidores onde cada um vale. Os apelidos vêm de GET /users/:id (campo aka),
// que só devolve os dos servidores em comum. Sem apelido nesses servidores, o nome fica como sempre e nada abre.
import { h, imgUrl } from './util.js';
import { api, guild, user } from './state.js';
// perfil completo (/users/:id) dividido com o painel da DM (mainview.js renderDmPanel): uma requisição por abertura
const reqs = new Map(); // uid -> { at, p }
export function profileReq(uid) {
  const c = reqs.get(uid); if (c && Date.now() - c.at < 15000) return c.p;
  const p = api('GET', `/users/${uid}`).catch(() => null); reqs.set(uid, { at: Date.now(), p }); return p;
}
const initials = (s) => (s || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 3).toUpperCase();
// só servidores que quem vê tem na lista (o servidor já filtra; isto cobre ter saído de um deles agora há pouco)
const akaList = (u) => (u?.aka || []).map(a => ({ nick: a.nick, guilds: (a.guilds || []).map(guild).filter(Boolean) })).filter(a => a.nick && a.guilds.length);
const P = { pop: null, anchor: null, t: 0 };
const isOpen = () => !!P.pop?.isConnected;
function closePop() {
  clearTimeout(P.t); if (!P.pop) return;
  P.anchor?.setAttribute('aria-expanded', 'false'); P.anchor?.removeAttribute('aria-describedby');
  P.pop.remove(); P.pop = null; P.anchor = null;
}
function openPop(el, uid, list) {
  clearTimeout(P.t); if (isOpen() && P.anchor === el) return; closePop();
  const u = user(uid);
  const gIcon = (g) => h('span.aka-g', { role: 'img', 'aria-label': g.name, title: g.name }, g.icon ? h('img', { src: imgUrl(g.icon, 48), alt: '' }) : initials(g.name));
  const pop = h('div#aka-pop.aka-pop', { role: 'tooltip' },
    h('i.aka-arrow', { 'aria-hidden': 'true' }),
    h('div.aka-head', h('b.aka-user', u.username || u.display_name), h('span.aka-l', 'Também conhecido como')),
    h('div.aka-sep', { 'aria-hidden': 'true' }),
    h('ul.aka-list', list.map(a => h('li.aka-it', h('span.aka-nick', a.nick), h('span.aka-gs', a.guilds.map(gIcon))))));
  pop.addEventListener('pointerenter', () => clearTimeout(P.t));
  pop.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hideSoon(); });
  document.body.append(pop); P.pop = pop; P.anchor = el;
  const r = el.getBoundingClientRect(), w = pop.offsetWidth, cx = r.left + r.width / 2;
  const left = Math.max(8, Math.min(cx - w / 2, innerWidth - w - 8));
  pop.style.left = left + 'px'; pop.style.top = (r.bottom + 10) + 'px';
  pop.style.setProperty('--ax', Math.max(14, Math.min(cx - left, w - 14)) + 'px'); // a seta aponta para o meio do nome
  el.setAttribute('aria-expanded', 'true'); el.setAttribute('aria-describedby', 'aka-pop');
}
function hideSoon() { clearTimeout(P.t); P.t = setTimeout(closePop, 180); }
addEventListener('hashchange', closePop);
document.addEventListener('pointerdown', (e) => { if (isOpen() && !e.target.closest?.('.aka-pop, .aka-on')) closePop(); }, true);
// liga o balão no nome do topo da DM (mainview.js). O nome só vira "botão" (foco, Enter) se houver apelido para mostrar
export function akaName(el, uid) {
  if (P.anchor && !P.anchor.isConnected) closePop(); // o topo foi redesenhado com o balão aberto
  if (!el) return;
  profileReq(uid).then((u) => {
    const list = akaList(u); if (!list.length || !el.isConnected) return;
    let ptr = '';
    const show = () => openPop(el, uid, list);
    el.classList.add('aka-on'); el.tabIndex = 0; el.setAttribute('role', 'button'); el.setAttribute('aria-expanded', 'false');
    el.setAttribute('aria-label', `${el.textContent}: também conhecido como ${list.map(a => a.nick).join(', ')}`);
    el.removeAttribute('title'); // o balão já mostra quem é (o "title" abria uma dica por cima dele)
    el.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { clearTimeout(P.t); P.t = setTimeout(show, 150); } });
    el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hideSoon(); });
    el.addEventListener('pointerdown', (e) => { ptr = e.pointerType; });
    el.addEventListener('focus', () => { if (!ptr) show(); }); // foco pelo teclado (Tab)
    el.addEventListener('blur', () => { ptr = ''; closePop(); });
    // toque (celular): abre e fecha; o mouse já abriu ao passar por cima
    el.addEventListener('click', () => { const p = ptr; ptr = ''; if (p === 'mouse') return; if (isOpen() && P.anchor === el) closePop(); else show(); });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen()) { e.preventDefault(); e.stopPropagation(); closePop(); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (isOpen() && P.anchor === el) closePop(); else show(); }
    });
    if (el.matches(':hover')) show(); // o mouse já estava em cima quando os apelidos chegaram
  });
}
