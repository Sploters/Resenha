// Portão do Watch Together (public/watch.js, ~65 KB): a abertura do app só leva isto. O resto (sessão, players, fila)
// baixa quando é usado: evento do servidor (WATCH_*), entrar numa sala de voz (confere se já tem sessão nela), abrir
// pelo lançador ou aceitar convite. Aqui ficam também o lançador de atividades (foguete), que não depende da sessão.
// watchCtx: o contexto que o app passa (initWatch); o watch.js usa o mesmo objeto.
import { h, icon } from './util.js';
import { S, closeFloating, savePrefs } from './state.js';
import { lazy } from './lazy.js';

export const watchCtx = { send: () => { }, voice: () => null, channelById: () => null, inviteCandidates: () => [], invite: async () => false, streams: () => [], watchStream: () => { } };
export const initWatch = (c) => { Object.assign(watchCtx, c); };
const W = lazy('watch', () => import('./watch.js'));
const loaded = () => W.m;
let chain = Promise.resolve();
// eventos em ordem: o primeiro baixa o módulo, os seguintes esperam por ele
export function onWatchEvent(t, d) { chain = chain.then(() => W.load()).then(m => m.onWatchEvent(t, d), () => { }); }
export const pendingWatch = (cid) => { W.load().then(m => m.pendingWatch(cid), () => { }); };
export const yieldStage = () => { loaded()?.yieldStage(); };
export const watchTile = () => (loaded() ? loaded().watchTile() : null);
// entrou numa sala: baixa o módulo, que pergunta ao servidor se já tem Watch Together nela (watch.js watchVoiceChanged)
let asked = null;
export function watchVoiceChanged() {
  if (loaded()) return loaded().watchVoiceChanged();
  const cid = watchCtx.voice()?.channelId;
  if (!cid) { asked = null; return; }
  if (asked === cid) return;
  asked = cid;
  setTimeout(() => { if (watchCtx.voice()?.channelId === cid) W.load().then(m => { m.watchVoiceChanged(); watchCtx.rerender?.(); }, () => { asked = null; }); }, 1500);
}
export function watchLauncherEntry() {
  if (loaded()) return loaded().watchLauncherEntry();
  return { id: 'watch', icon: 'tv', title: 'Watch Together', badge: 'Novo', color: '#e5484d', on: false,
    desc: 'Vídeos do YouTube no mesmo ponto para todos, com fila compartilhada', fn: () => W.call('startWatch') };
}

// ---------- lançador de atividades (foguete da barra da chamada e do painel de voz) ----------
// Busca no topo, "Recentes" (as últimas usadas, em ícone) e a grade de "Atividades" com capa, ícone, nome e descrição.
// entries: { id, icon, title, desc, color, on?, badge?, fn }
const recentIds = () => (Array.isArray(S.prefs?.actRecent) ? S.prefs.actRecent : []);
function pushRecent(id) {
  if (!id || !S.prefs) return;
  S.prefs.actRecent = [id, ...recentIds().filter(x => x !== id)].slice(0, 6);
  savePrefs();
}
export function activityLauncher(anchor, entries) {
  if (document.querySelector('.actpop:not(.leaving)')) return closeFloating();
  closeFloating();
  const list = entries.filter(Boolean);
  const run = (e) => { pushRecent(e.id); closeFloating(); e.fn(anchor); };
  const cover = (e, big) => h('span.act-cover' + (big ? '.big' : ''), h('span.act-cover-ic', icon(e.icon, big ? 34 : 24)),
    big && (e.on ? h('span.act-tbadge.on', 'Ativo') : e.badge && h('span.act-tbadge', e.badge)));
  // recente: só o ícone (o nome aparece ao passar o mouse)
  const recent = (e) => h('button.act-recent' + (e.on ? '.on' : ''), { type: 'button', title: e.title, 'aria-label': e.title + (e.on ? ' (ativo)' : ''), onclick: () => run(e), style: { '--acc': e.color || 'var(--brand)' } }, cover(e, false));
  // cartão da grade: capa larga, e embaixo ícone + nome + descrição numa linha
  const tile = (e) => h('button.act-tile' + (e.on ? '.on' : ''), { type: 'button', title: e.desc, 'aria-label': e.title + (e.on ? ' (ativo)' : '') + ': ' + e.desc, onclick: () => run(e), style: { '--acc': e.color || 'var(--brand)' } },
    cover(e, true),
    h('span.act-det', h('span.act-ic', icon(e.icon, 18)), h('span.act-txt', h('span.act-tname', e.title), h('small.act-tdesc', e.desc))));
  const q = h('input.act-q', { type: 'search', name: 'activity-search', autocomplete: 'off', placeholder: 'Buscar atividade', 'aria-label': 'Buscar atividade',
    oninput: () => draw(), onkeydown: (ev) => { if (ev.key === 'Enter') { const first = body.querySelector('.act-tile'); first?.click(); } } });
  const body = h('div.act-scroll');
  const norm = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const draw = () => {
    const term = norm(q.value.trim());
    const shown = term ? list.filter(e => norm(e.title + ' ' + e.desc).includes(term)) : list;
    const rec = term ? [] : recentIds().map(id => list.find(e => e.id === id)).filter(Boolean);
    body.replaceChildren(
      rec.length > 0 && h('section.act-sec', h('h4.act-h', 'Recentes'), h('div.act-recents', rec.map(recent))),
      h('section.act-sec', h('h4.act-h', 'Atividades'), shown.length ? h('div.act-tiles', shown.map(tile)) : h('p.act-none', 'Nenhuma atividade com esse nome.')));
    place();
  };
  const el = h('div.popout.actpop', h('div.act-search', icon('search', 16), q), body);
  // em cima do botão, centralizada nele; a altura cabe no espaço acima (a lista rola por dentro)
  const place = () => {
    const r = anchor.getBoundingClientRect();
    const room = r.top - 18, below = innerHeight - r.bottom - 18, up = room >= 320 || room >= below;
    el.style.maxHeight = Math.max(240, Math.min(560, up ? room : below)) + 'px';
    const w = { width: el.offsetWidth, height: el.offsetHeight }; // offset*: sem a escala da animação de abrir (senão cobria o botão)
    el.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w.width / 2, innerWidth - w.width - 8)) + 'px';
    el.style.top = (up ? Math.max(8, r.top - w.height - 10) : r.bottom + 10) + 'px';
  };
  document.getElementById('layer').append(el);
  draw();
  requestAnimationFrame(() => q.focus({ preventScroll: true }));
  return el;
}
// passar o mouse no foguete: cartão com até 5 atividades (as recentes primeiro) e "Ver todas", que abre o lançador.
// Vive no body e fecha quando o mouse sai dele e de qualquer botão [data-actq] (o painel de voz é redesenhado o tempo todo)
let actq = null, actqOpenT = 0, actqCloseT = 0;
const actqClose = () => { clearTimeout(actqOpenT); clearTimeout(actqCloseT); actqCloseT = 0; if (!actq) return; const el = actq; actq = null; document.removeEventListener('pointermove', actqTrack, true); el.classList.add('leaving'); setTimeout(() => el.remove(), 120); };
function actqTrack(e) {
  if (e.target.closest?.('.actq, [data-actq]')) { clearTimeout(actqCloseT); actqCloseT = 0; return; }
  if (!actqCloseT) actqCloseT = setTimeout(actqClose, 250);
}
export function quickActivitiesHover(btn, getEntries) {
  btn.dataset.actq = '';
  btn.addEventListener('pointerenter', (e) => {
    if (e.pointerType !== 'mouse' || actq || document.querySelector('.actpop:not(.leaving)')) return;
    clearTimeout(actqOpenT); actqOpenT = setTimeout(() => btn.isConnected && btn.matches(':hover') && quickActivities(btn, getEntries), 280);
  });
  btn.addEventListener('pointerleave', () => clearTimeout(actqOpenT));
  btn.addEventListener('click', actqClose, true); // clicar abre o lançador completo
}
function quickActivities(anchor, getEntries) {
  actqClose();
  const list = getEntries().filter(Boolean);
  const rec = recentIds().map(id => list.find(e => e.id === id)).filter(Boolean);
  const shown = [...rec, ...list.filter(e => !rec.includes(e))].slice(0, 5);
  const run = (e) => { pushRecent(e.id); actqClose(); e.fn(anchor); };
  const all = () => { const a = anchor.isConnected ? anchor : document.querySelector('[data-actq]') || anchor; actqClose(); activityLauncher(a, getEntries()); };
  const tile = (e) => h('button.actq-it' + (e.on ? '.on' : ''), { type: 'button', title: e.title + (e.on ? ' (ativo)' : ''), 'aria-label': e.title + (e.on ? ' (ativo)' : ''), onclick: () => run(e), style: { '--acc': e.color || 'var(--brand)' } },
    h('span.act-cover', h('span.act-cover-ic', icon(e.icon, 26))), h('span.actq-n', e.title));
  const el = actq = h('div.actq', { role: 'dialog', 'aria-label': 'Atividades sugeridas' },
    h('div.actq-h', h('span.actq-t', icon('sparkle', 16), h('b', 'Atividades sugeridas')),
      h('button.actq-all', { type: 'button', onclick: all }, 'Ver todas', icon('chevr', 12))),
    h('div.actq-row', shown.map(tile)));
  document.body.append(el);
  const r = anchor.getBoundingClientRect(), w = el.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w.width / 2, innerWidth - w.width - 8)) + 'px';
  el.style.top = Math.max(8, r.top - w.height - 8) + 'px';
  document.addEventListener('pointermove', actqTrack, true);
}
