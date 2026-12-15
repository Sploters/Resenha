// Busca na coluna das conversas (tela Resenha) e o atalho flutuante do servidor com a lista de canais oculta.
import { h, icon, avatar, stripInvites, debounce, imgUrl } from './util.js';
import { S, api, user, guild, channelById, chVisible, nameOf, shownName, dmPeer, menu, popout, CH_KINDS, emojify } from './state.js';
import { chName } from './chnames.js';
import { voice, $ } from './gateway.js';
import { go } from './nav.js';
import { shortWhen, lastTime, renderSide } from './side.js';
import { joinVoice } from './userbar.js';
import { initialsOf, openDM } from './usermenu.js';
import { jumpTo } from './msgactions.js';
import { isPhone } from './phone.js';
import { tabsOn } from './plugins.js';
// ---------- busca no topo da coluna das conversas ----------
// O campo fica no topo da coluna da tela Resenha (side.js). Vazio, a coluna é a de sempre. Digitando, aparecem uma linha de
// filtros (onde: Tudo, DMs ou um servidor; ordem: Novas, Antigas, Relevantes) e, no lugar da lista, os resultados: Conversas
// (pelo nome, na hora), Nos servidores (servidores e canais pelo nome) e Mensagens (do servidor; "Ver as N mensagens"
// carrega ali mesmo). Abrir um resultado mostra a conversa no meio e a busca continua na coluna; X ou Esc limpam.
// Substituiu o painel "Buscar em tudo": Ctrl+Shift+F foca este campo (userbar.js); o Ctrl+K abre a busca rápida (quickswitch.js).
export const GS = { q: '', scope: 'all', sort: 'new', groups: null, msgs: null, raw: 0, more: false, loading: false, open: false, convAll: false, placeAll: false, seq: 0, hold: null };
export const gsActive = () => !!GS.q.trim();
// app de PC: a lupa da faixa do topo (plugins.js) faz as vezes da barra. O campo só aparece aberto pela lupa ou pelo
// Ctrl+Shift+F e volta a ser só a lupa quando fica vazio e perde o foco, ou com X/Esc. No site e no celular, nada muda
const tucked = () => tabsOn() && !GS.shown && !gsActive();
function tuck() { if (!tabsOn() || gsActive() || document.activeElement?.id === 'dm-q') return; GS.shown = false; document.querySelector('#side-head .dm-q')?.classList.add('lupa'); }
// resultado de um servidor aberto: a coluna continua com a busca enquanto a pessoa estiver nele; qualquer outra navegação
// (barra dos servidores, link, notificação) devolve a lista de canais
export const gsHolding = () => gsActive() && !!GS.hold && S.view.gid === GS.hold.gid && S.view.cid === GS.hold.cid;
addEventListener('hashchange', () => { if (GS.hold && location.hash !== GS.hold.hash) GS.hold = null; }, true);
function openAt(gid, cid, mid) {
  GS.hold = gid !== '@me' && cid ? { gid, cid, hash: `#/${gid}/${cid}` } : null;
  go(gid, cid);
  if (mid) setTimeout(() => jumpTo(mid), 600);
}
// o canal que abrir o servidor mostraria (nav.js applyRoute): o último visto, senão o primeiro de texto
const guildTarget = (g) => { const vis = g.channels.filter(c => c.type !== 4 && chVisible(c)); return (vis.find(c => c.id === S.lastChannel[g.id]) || vis.find(c => c.type === 0) || vis[0])?.id; };
// Ctrl+Shift+F: vai para a tela Resenha (se precisar) e foca o campo; com a lista oculta, mostra a coluna; no
// celular, abre a coluna (o mesmo que o botão de menu do topo)
export function focusSearch() {
  document.getElementById('settings')?._close?.(); document.getElementById('clipspage')?._close?.(); // com as Configurações abertas, o campo ficaria escondido atrás delas
  if (sideHidden()) document.querySelector('#hide-side.sel')?.click();
  GS.shown = true; document.querySelector('#side-head .dm-q.lupa')?.classList.remove('lupa');
  const here = S.view.gid === '@me' || gsHolding();
  if (!here) go('@me');
  if (isPhone()) setTimeout(() => $('#app')?.classList.add('nav-open'), here ? 0 : 120);
  let n = 0; const f = () => { const i = $('#dm-q'); if (i && i.offsetParent) { i.focus(); i.select(); } else if (n++ < 30) setTimeout(f, 50); };
  setTimeout(f, here ? 0 : 80);
}
export function clearSearch(focus = true) {
  if (focus && tabsOn()) { GS.shown = false; focus = false; } // X ou Esc no app de PC: volta a ser só a lupa
  GS.q = ''; GS.seq++; GS.groups = GS.msgs = null; GS.raw = 0; GS.more = GS.loading = GS.open = GS.convAll = GS.placeAll = false; GS.hold = null;
  const i = $('#dm-q'); if (i) i.value = '';
  renderSide(); if (focus) setTimeout(() => $('#dm-q')?.focus());
}
function setQuery(v) {
  if (v === GS.q) return;
  const was = gsActive(); GS.q = v; GS.convAll = GS.placeAll = false;
  if (!gsActive()) return clearSearch(false);
  if (!was) GS.hold = null;
  renderSide(); runLater();
}
// nomes: sem ligar para acento; nome exato, começo do nome, começo de uma palavra, trecho e, com 3 letras ou mais, as letras
// na ordem ("cdg" acha clipes-da-galera) — a mesma regra da antiga busca rápida
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function score(name, q) {
  const n = fold(name); if (!n || !q) return 99;
  if (n === q) return 0; if (n.startsWith(q)) return 1;
  const i = n.indexOf(q); if (i > 0) return /[\s\-_./|]/.test(n[i - 1]) ? 2 : 3;
  if (q.length < 3) return 99; let k = 0; for (const ch of n) if (ch === q[k]) k++;
  return k === q.length ? 4 : 99;
}
const best = (q, ...names) => Math.min(...names.map(n => score(n, q)));
function markName(text, q) { const i = q ? fold(text).indexOf(q) : -1; if (i < 0) return text; return [text.slice(0, i), h('mark.gs-hl', text.slice(i, i + q.length)), text.slice(i + q.length)]; }
function convHits(q) {
  const out = [], seen = new Set();
  for (const d of S.dms.values()) { const p = dmPeer(d); if (!p) continue; const u = user(p.id); seen.add(u.id); const s = best(q, shownName(u.id), u.display_name, u.username); if (s < 99) out.push({ s, u, dm: d, t: lastTime(d) }); }
  for (const r of S.rels.values()) if (r.type === 1 && r.user?.id && !seen.has(r.user.id)) { const u = user(r.user.id), s = best(q, shownName(u.id), u.display_name, u.username); if (s < 99) out.push({ s, u, t: 0 }); }
  return out.sort((a, b) => a.s - b.s || b.t - a.t);
}
function placeHits(q, only) {
  const out = [];
  for (const g of S.guilds.values()) {
    if (only && g.id !== only) continue;
    const sg = score(g.name, q); if (sg < 99 && !only) out.push({ s: sg, g });
    for (const c of g.channels) if (c.type !== 4 && chVisible(c)) { const s = best(q, chName(c), c.name); if (s < 99) out.push({ s, g, c }); }
  }
  return out.sort((a, b) => a.s - b.s || !!a.c - !!b.c);
}
// mensagens: contagem por servidor/conversa (/search/groups) e as mensagens em páginas de 50 (/search?offset=)
const PAGE = 50, FIRST = 5, LIM = 5;
const scopeQ = () => (GS.scope === 'all' ? '&all=1' : GS.scope === 'dms' ? '' : '&guild=' + encodeURIComponent(GS.scope));
const known = (m) => !!channelById(m.channel_id);
async function runSearch() {
  const q = GS.q.trim(), seq = ++GS.seq; if (!q) return;
  GS.loading = true;
  const e = encodeURIComponent(q);
  const [groups, msgs] = await Promise.all([
    api('GET', `/search/groups?q=${e}&scope=${encodeURIComponent(GS.scope)}&sort=${GS.sort}`).catch(() => []),
    api('GET', `/search?q=${e}${scopeQ()}&sort=${GS.sort}`).catch(() => [])]);
  if (seq !== GS.seq) return; // chegou uma busca mais nova
  GS.groups = (groups || []).filter(g => (g.guild_id ? guild(g.guild_id) : S.dms.has(g.channel_id)));
  GS.raw = (msgs || []).length; GS.msgs = (msgs || []).filter(known); GS.more = GS.raw >= PAGE; GS.open = false; GS.loading = false;
  renderSide();
}
const runLater = debounce(runSearch, 300);
async function loadMore() {
  if (GS.loading || !GS.more) return;
  const seq = GS.seq; GS.loading = true; renderSide();
  const list = await api('GET', `/search?q=${encodeURIComponent(GS.q.trim())}${scopeQ()}&sort=${GS.sort}&offset=${GS.raw}`).catch(() => null);
  if (seq !== GS.seq) return;
  GS.loading = false; if (list) { GS.raw += list.length; GS.msgs.push(...list.filter(known)); GS.more = list.length >= PAGE; }
  renderSide();
}
// termos digitados (sem os filtros de:, tem:, em:) para destacar nos resultados
const gsTerms = () => GS.q.split(/\s+/).filter(t => t && !/^(de|tem|em|from|has|in):/i.test(t)).map(t => t.toLowerCase());
function gsMark(text) {
  const terms = gsTerms(); if (!terms.length) return [text];
  const re = new RegExp('(' + terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
  return String(text).split(re).map((p, i) => (i % 2 ? h('mark.gs-hl', p) : p));
}
const fmtN = (n) => (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace('.', ',') + ' mil' : String(n));
const later = (fn) => requestAnimationFrame(() => requestAnimationFrame(fn)); // depois do redesenho (renderSide espera o quadro)
// o campo do topo da coluna (side.js). Setas descem para os resultados; Enter abre o primeiro nome achado
export function searchField() {
  const inp = h('input#dm-q', { type: 'search', placeholder: 'Buscar', 'aria-label': 'Buscar pessoas, conversas e mensagens', value: GS.q, autocomplete: 'off', spellcheck: false, enterkeyhint: 'search',
    oninput: (e) => setQuery(e.target.value), onblur: () => setTimeout(tuck, 0),
    onkeydown: (e) => {
      if (e.isComposing || !gsActive()) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); clearSearch(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); document.querySelector('#side-list .gs-nav')?.focus(); }
      else if (e.key === 'Enter') { e.preventDefault(); setQuery(e.target.value); later(() => { const hit = document.querySelector('#side-list .gs-hit'); if (hit) hit.click(); else runSearch(); }); }
    } });
  return h('label.dm-q' + (tucked() ? '.lupa' : ''), icon('search', 14), inp,
    gsActive() && h('button.gs-x', { type: 'button', title: 'Limpar a busca', 'aria-label': 'Limpar a busca', onclick: (e) => { e.preventDefault(); clearSearch(); } }, icon('x', 14)));
}
// setas entre os resultados (a primeira para cima volta ao campo); Esc limpa a busca
export function gsKeys(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); clearSearch(); return; }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const items = [...document.querySelectorAll('#side-list .gs-nav')], i = items.indexOf(document.activeElement); if (i < 0) return;
  e.preventDefault();
  if (e.key === 'ArrowUp' && i === 0) { $('#dm-q')?.focus(); return; }
  items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
}
// a coluna enquanto há texto no campo: filtros e as seções de resultado
export function searchResults() {
  const raw = GS.q.trim(), q = fold(raw), plain = !/:/.test(raw), sc = GS.scope;
  const scopeLabel = sc === 'all' ? 'Tudo' : sc === 'dms' ? 'DMs' : (guild(sc)?.name || 'Servidor');
  const scopeMenu = (e) => {
    const it = (k, l) => ({ label: (sc === k ? '✓ ' : '') + l, fn: () => { GS.scope = k; renderSide(); runSearch(); } });
    const r = e.currentTarget.getBoundingClientRect(); menu({ preventDefault() { }, clientX: r.left, clientY: r.bottom + 4 }, [it('all', 'Tudo'), it('dms', 'Só DMs'), '-', ...[...S.guilds.values()].map(g => it(g.id, g.name))]);
  };
  const chip = (k, l) => h('button.gs-chip' + (GS.sort === k ? '.on' : ''), { type: 'button', 'aria-pressed': String(GS.sort === k), onclick: () => { if (GS.sort === k) return; GS.sort = k; renderSide(); runSearch(); } }, l);
  const filters = h('div.gs-filters', { role: 'group', 'aria-label': 'Filtros da busca' },
    h('button.gs-scope', { type: 'button', 'aria-haspopup': 'menu', 'aria-label': 'Onde buscar: ' + scopeLabel, onclick: scopeMenu }, h('span', scopeLabel), icon('chevdown', 12)),
    chip('new', 'Novas'), chip('old', 'Antigas'), chip('relevant', 'Relevantes'));
  const cat = (label, n) => h('div.cat.gs-cat', { role: 'heading', 'aria-level': '3' }, n != null ? `${label} · ${fmtN(n)}` : label);
  const moreBtn = (label, fn) => h('button.gs-more.gs-nav', { type: 'button', onclick: fn }, label);
  const convs = plain && (sc === 'all' || sc === 'dms') ? convHits(q) : [];
  const places = plain && sc !== 'dms' ? placeHits(q, sc === 'all' ? null : sc) : [];
  const convRow = (x) => h('button.gs-row.gs-hit.gs-nav' + (x.dm && S.view.cid === x.dm.id ? '.active' : ''), { type: 'button', onclick: () => (x.dm ? openAt('@me', x.dm.id) : openDM(x.u.id)) },
    avatar(x.u, 20, { status: false }), h('span.gs-n', markName(shownName(x.u.id), q)), !x.dm && h('small.gs-w', 'Amigo'), S.mentions[x.dm?.id] > 0 && h('span.pill', S.mentions[x.dm.id]));
  const placeRow = (x) => (x.c
    ? h('button.gs-row.gs-hit.gs-nav' + (S.view.cid === x.c.id ? '.active' : ''), { type: 'button', onclick: () => openAt(x.g.id, x.c.id) },
      h('span.gs-i', icon(CH_KINDS[x.c.type]?.[0] || 'hash', 16)), h('span.gs-n', markName(chName(x.c), q)), h('small.gs-w', x.g.name))
    : h('button.gs-row.gs-hit.gs-nav', { type: 'button', onclick: () => openAt(x.g.id, guildTarget(x.g)) },
      h('span.gs-i.gs-gi', x.g.icon ? h('img', { src: imgUrl(x.g.icon, 48), alt: '' }) : initialsOf(x.g.name)), h('span.gs-n', markName(x.g.name, q)), h('small.gs-w', 'Servidor')));
  const convSec = convs.length > 0 && [cat('Conversas', convs.length), ...(GS.convAll ? convs : convs.slice(0, LIM)).map(convRow),
    !GS.convAll && convs.length > LIM && moreBtn(`Ver as ${convs.length} conversas`, () => { GS.convAll = true; renderSide(); later(() => document.querySelectorAll('#side-list .gs-row')[LIM]?.focus()); })];
  const placeSec = places.length > 0 && [cat('Nos servidores'), ...(GS.placeAll ? places : places.slice(0, LIM)).map(placeRow),
    !GS.placeAll && places.length > LIM && moreBtn(`Ver mais ${places.length - LIM}`, () => { GS.placeAll = true; renderSide(); })];
  const total = (GS.groups || []).reduce((n, g) => n + g.count, 0);
  const msgs = GS.msgs, shown = msgs && (GS.open ? msgs : msgs.slice(0, FIRST));
  const msgSec = msgs == null ? [cat('Mensagens'), h('div.gs-wait', { role: 'status' }, 'Buscando mensagens…')]
    : msgs.length > 0 && [cat('Mensagens', Math.max(total, msgs.length)), ...shown.map(gsMsg),
      !GS.open && Math.max(total, msgs.length) > shown.length && moreBtn(`Ver as ${fmtN(Math.max(total, msgs.length))} mensagens`, () => { GS.open = true; renderSide(); later(() => document.querySelectorAll('#side-list .gs-msg')[FIRST]?.focus()); }),
      GS.open && GS.more && moreBtn(GS.loading ? 'Carregando…' : 'Carregar mais', loadMore)];
  const empty = !convs.length && !places.length && msgs && !msgs.length && h('div.dm-empty.gs-empty', h('p', `Nada encontrado para “${raw}”.`), h('small', 'Filtros: de:nome · tem:imagem, arquivo, link ou video · em:canal'));
  return [filters, convSec, placeSec, msgSec, empty];
}
function gsMsg(m) {
  const ch = channelById(m.channel_id), gg = ch?.guild_id && guild(ch.guild_id), peer = !gg && ch && dmPeer(ch);
  const txt = stripInvites(m.content || '').replace(/<@&(\d+)>/g, (x, id) => '@' + (gg?.roles.find(r => r.id === id)?.name || 'cargo')).replace(/<@!?(\d+)>/g, (x, id) => '@' + (S.users.get(id)?.display_name || 'alguém')).replace(/[*_~`|]/g, '').replace(/(^|\n)>+ ?/g, '$1') || (m.attachments?.length ? 'Anexo' : ''); // o > do <:emoji:id> fica (só sai o da citação)
  const where = gg ? `#${chName(ch)} · ${gg.name}` : peer ? 'DM · ' + shownName(peer.id) : 'DM';
  return h('button.gs-row.gs-msg.gs-nav', { type: 'button', onclick: () => openAt(gg ? gg.id : '@me', m.channel_id, m.id) },
    avatar(user(m.author_id), 20, { status: false }),
    h('span.gs-mt', h('span.gs-mh', h('b', nameOf(m.author_id, ch?.guild_id)), h('small', where + ' · ' + shortWhen(m.created_at))), emojify(h('span.gs-mb', gsMark(txt.slice(0, 200))))));
}
// ---------- atalho do servidor com a lista de canais oculta ----------
export const sideHidden = () => !!$('#app.hide-side') && matchMedia('(min-width: 641px)').matches;
// Servidores com a lista de canais oculta: o mouse parado 0,45 s em cima do servidor abre um atalho com Clipes, Arquivos,
// o canal de texto principal e a sala de voz principal (o primeiro de cada tipo, na ordem da lista). Clicar na sala já
// entra nela. Fecha 0,4 s depois que o mouse sai; passar para outro servidor com o atalho aberto troca na hora
const RG = { el: null, gid: null, t: 0, wait: 0 };
const gFlyOpen = () => !!RG.el && RG.el.isConnected && !RG.el.classList.contains('leaving');
export function gFlyHide() { clearTimeout(RG.t); gFlyCancel(); if (gFlyOpen()) RG.el.remove(); RG.el = null; RG.gid = null; }
export function gFlyCancel() { clearTimeout(RG.wait); RG.wait = 0; }
function gFlyLater() { clearTimeout(RG.t); RG.t = setTimeout(gFlyHide, 400); }
// canais na ordem em que aparecem na lista: os sem categoria primeiro, depois categoria por categoria
export const guildChOrder = (g) => { const kids = (pid) => g.channels.filter(c => c.type !== 4 && (c.parent_id || null) === pid && chVisible(c)); return [...kids(null), ...g.channels.filter(c => c.type === 4).flatMap(c => kids(c.id))]; };
function gFlyShow(anchor, g) {
  clearTimeout(RG.t); gFlyCancel(); if (gFlyOpen() && RG.gid === g.id) return;
  const chans = guildChOrder(g), text = chans.find(c => c.type === 0), room = chans.find(c => c.type === 2);
  const here = S.view.gid === g.id && !S.favMode, inRoom = room && voice?.channelId === room.id;
  const people = room ? [...S.voice.values()].filter(v => v.channel_id === room.id) : [];
  const opt = (on, ic, label, fn, extra, tip) => h('button.rf-opt' + (on ? '.on' : ''), { type: 'button', role: 'menuitem', title: tip || null, 'aria-current': on ? 'page' : null, onclick: () => { gFlyHide(); S.favMode = false; fn(); } }, icon(ic, 20), h('span.gf-l', label), extra);
  const el = RG.el = popout(anchor, h('div.rf-pop.gf-pop', { role: 'menu', 'aria-label': g.name },
    h('div.gf-head', g.name),
    opt(here && S.view.kind === 'events', 'eventfill', 'Eventos', () => go(g.id, 'events')),
    opt(here && S.view.kind === 'clips', 'clip', 'Clipes', () => go(g.id, 'clips')),
    opt(here && S.view.kind === 'files', 'file', 'Arquivos', () => go(g.id, 'files')),
    opt(here && S.view.kind === 'wishlist', 'gift', 'Wishlist', () => go(g.id, 'wishlist')),
    (text || room) && h('div.gf-sep'),
    text && opt(here && S.view.cid === text.id, 'hash', chName(text), () => go(g.id, text.id),
      S.mentions[text.id] > 0 ? h('span.pill', S.mentions[text.id]) : S.unread[text.id] ? h('i.gf-dot') : null),
    room && opt(inRoom, 'voice', chName(room), () => { go(g.id, room.id); joinVoice(room.id); },
      people.length > 0 && h('span.gf-av', people.slice(0, 3).map(v => avatar(user(v.user_id), 20, { status: false })), people.length > 3 && h('small', '+' + (people.length - 3))),
      inRoom ? 'Você está nesta sala' : 'Entrar na sala de voz')));
  el.classList.add('rf-popout', 'gf-popout'); RG.gid = g.id;
  el.addEventListener('mouseenter', () => clearTimeout(RG.t)); el.addEventListener('mouseleave', gFlyLater);
  const r = anchor.getBoundingClientRect(), b = el.getBoundingClientRect();
  el.style.top = Math.max(8, Math.min(r.top + r.height / 2 - 24, innerHeight - b.height - 8)) + 'px'; // o nome do servidor na altura do ícone
}
{
  const flyOf = (e) => sideHidden() && e.target.closest?.('#rail [data-fly]')?.dataset.fly;
  document.addEventListener('mouseover', (e) => {
    const k = flyOf(e);
    if (k === 'g') {
      const anchor = e.target.closest('[data-fly]'), g = guild(anchor.dataset.gid); if (!g) return;
      clearTimeout(RG.t);
      if (gFlyOpen()) { if (RG.gid !== g.id) gFlyShow(anchor, g); return; } // já aberto: troca de servidor na hora
      if (RG.wait) return;
      RG.wait = setTimeout(() => { RG.wait = 0; if (anchor.isConnected && anchor.matches(':hover') && !document.querySelector('#layer :is(.popout, .menu, .emoji-picker):not(.leaving):not(.rf-popout)')) gFlyShow(anchor, g); }, 450);
    }
  });
  document.addEventListener('mouseout', (e) => {
    const k = flyOf(e), to = e.relatedTarget;
    if (k === 'g' && to?.closest?.('[data-fly]') !== e.target.closest('[data-fly]')) { gFlyCancel(); if (gFlyOpen() && !to?.closest?.('.gf-popout')) gFlyLater(); }
  });
}
