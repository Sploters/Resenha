// Descobrir: abas Início, Notícias e Torneios da tela Jogos (ao lado de Procurar jogadores, gamestabs.js):
// - Início: seções (Para você, Na Steam, Promoções, Lançamentos, Torneios, Notícias); cada uma é um carrossel
//   horizontal (3 cartões visíveis, até 12) e "Ver tudo" abre a lista completa. "Para você" junta o que combina com os interesses da pessoa (jogos e
//   assuntos que ela escolhe), salvos na conta junto com as outras preferências.
// - Notícias: em páginas (título, resumo curto e imagem; o texto completo abre no site original).
// - Torneios: com filtro de região, jogo e prêmio.
// O servidor busca as fontes (server/discover.js); aqui só mostramos.
import { h, icon } from './util.js';
import { S, api, tryApi, savePrefs, menu, modal, toast, guild, chCan, CH, isChatCh, DISCOVER_SOURCES } from './state.js';
import { chName } from './chnames.js';
import { gamesTabs, takeDiscoverTab } from './gamestabs.js';
import { loadSuggestions, suggestionRow, openRetro } from './retro.js';

const TABS = [['home', 'Para você'], ['news', 'Notícias'], ['tournaments', 'Torneios']];
const ALL = DISCOVER_SOURCES; // as mesmas que a abertura já pede (state.js prefetchDiscover)
const PER_PAGE = 12;
const st = { tab: 'home', data: {}, loading: {}, error: {}, at: {}, root: null, srcFilter: null, game: null, prize: false, page: 1, open: {}, editInt: false };
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const interests = () => (Array.isArray(S.prefs.discoverInterests) ? S.prefs.discoverInterests : []);
const setInterests = (list) => { S.prefs.discoverInterests = [...new Set(list.map(x => x.trim()).filter(Boolean))].slice(0, 40); savePrefs(); draw(); };
const money = (v, cur) => { try { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: cur || 'BRL' }).format(v); } catch { return `${cur} ${v.toFixed(2)}`; } };
const ago = (t) => { if (!t) return ''; const s = (Date.now() - t) / 1000; if (s < 3600) return `há ${Math.max(1, Math.floor(s / 60))} min`; if (s < 86400) return `há ${Math.floor(s / 3600)} h`; const d = Math.floor(s / 86400); return d < 7 ? `há ${d} d` : new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }); };
const until = (t) => { if (!t) return ''; const s = (t - Date.now()) / 1000; if (s <= 0) return 'termina hoje'; if (s < 86400) return `termina em ${Math.max(1, Math.floor(s / 3600))} h`; return `até ${new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}`; };
// combina com um interesse? (palavra inteira, sem acento e sem diferenciar maiúsculas)
const matchOf = (item) => { const txt = ' ' + norm([item.title, item.summary, ...(item.tags || [])].join(' ')).replace(/[^a-z0-9]+/g, ' ') + ' '; return interests().find(i => { const k = norm(i).replace(/[^a-z0-9]+/g, ' ').trim(); return k && txt.includes(' ' + k + ' '); }); };

async function load(kind, force) {
  if (st.loading[kind] || (!force && st.data[kind] && Date.now() - st.at[kind] < 5 * 60e3)) return;
  st.loading[kind] = true; st.error[kind] = null; drawSoon(kind);
  const r = await api('GET', `/discover/${kind}`).catch((e) => ({ error: e.message }));
  st.loading[kind] = false;
  if (r?.items) { st.data[kind] = r; st.at[kind] = Date.now(); if (kind === 'tournaments') refreshImages(); } else st.error[kind] = r?.error || 'Não consegui buscar agora. Tente de novo em instantes.';
  drawSoon(kind);
}
const ensure = () => { if (st.tab === 'home') ALL.forEach(k => load(k)); else load(st.tab); };
// torneios: as imagens chegam aos poucos (o servidor busca em segundo plano); recarrega uma vez para pegá-las
let imgRetry = 0;
const refreshImages = () => { const it = st.data.tournaments?.items || []; if (imgRetry < 2 && it.some(t => !t.image)) { imgRetry++; setTimeout(() => load('tournaments', true), 8000); } };

// ---------- cartões ----------
// Cada cartão recebe `o` (opcional): { lead } nos 3 primeiros do "Para você", o 1º carrossel da tela. A imagem deles não é
// lazy (lazy espera o layout e a checagem de visibilidade: ~0,3 s no celular) e a do 1º vai na frente na rede (fetchpriority):
// é ela o maior elemento da abertura (LCP). As outras continuam lazy. Com Array.map, `o` chega como número e é ignorado.
// A caixa da imagem já tem o tamanho certo antes de a imagem chegar (16:9 no CSS): não há salto quando ela carrega.
const pic = (src, o) => h('img', { src, alt: '', loading: o?.lead ? 'eager' : 'lazy', fetchPriority: o?.first ? 'high' : null, referrerPolicy: 'no-referrer', onerror: (e) => e.target.remove() });
const img = (src, o) => h('div.dimg', src ? pic(src, o) : null);
const link = (url, ...kids) => h('a.dcard', { href: url, target: '_blank', rel: 'noopener noreferrer' }, ...kids);
const why = (item) => { const m = item.mold ? 'Interesse' : matchOf(item); return m ? h('span.dwhy', icon('star', 12), m) : null; };
// ---------- levar para a turma (I13) ----------
// botão dentro do cartão (que é um link): não abre o site
const act = (label, ic, fn) => h('button.btn.grey.sm.dact', { type: 'button', onclick: (e) => { e.preventDefault(); e.stopPropagation(); fn(e); } }, icon(ic, 14), label);
// escolhe o servidor (um só: direto) e roda fn(gid)
function pickGuild(e, fn) {
  const gs = [...S.guilds.values()]; if (!gs.length) return toast('Entre ou crie um servidor para chamar a turma.', true);
  if (gs.length === 1) return fn(gs[0].id);
  menu(e, [{ head: 'Em qual servidor?' }, ...gs.map(g => ({ label: g.name, fn: () => fn(g.id) }))]);
}
// torneio → evento já preenchido (nome, jogo, horário, vagas do time pelo formato 5v5/2v2, link de inscrição)
function teamUp(e, t) {
  const n = +(String(t.mode || '').match(/(\d+)\s*v\s*\d+/i)?.[1] || 0);
  pickGuild(e, (gid) => import('./events.js').then(m => m.eventModal(gid, null, {
    title: `Time para: ${t.title}`.slice(0, 100), game: t.game || '', starts: t.starts || 0, slots: n > 1 ? n : '',
    description: [`Torneio ${t.source ? 'no ' + t.source : ''}: ${t.title}`, t.format && `Formato: ${fmt(t.format)}`, t.prize && `Prêmio: ${t.prize}`, `Inscrição no site do torneio: ${t.url}`, 'O horário vem do site; confira no link.'].filter(Boolean).join('\n').slice(0, 1000) })));
}
// notícia → mensagem num canal, com um comentário; a prévia do link aparece sozinha
function shareNews(n) {
  const opts = []; for (const g of S.guilds.values()) { const cs = g.channels.filter(c => isChatCh(c) && chCan(c, CH.SEND)); if (cs.length) opts.push(h('optgroup', { label: g.name }, cs.map(c => h('option', { value: c.id }, '#' + chName(c))))); }
  if (!opts.length) return toast('Você não tem nenhum canal onde possa mandar mensagens.', true);
  const sel = h('select', { 'aria-label': 'Canal' }, opts), note = h('input', { placeholder: 'Comentário (opcional): "olha isso, galera"', maxLength: 1500 });
  modal('Mandar no servidor', n.title, h('div', h('label.f', 'Canal', sel), h('label.f', 'Comentário', note)), [{ label: 'Cancelar', cls: 'link' }, { label: 'Mandar', fn: async () => {
    const r = await tryApi('POST', `/channels/${sel.value}/messages`, { content: (note.value.trim() ? note.value.trim() + '\n' : '') + n.url }); if (!r) return false;
    toast('Notícia mandada');
  } }]);
}
const newsCard = (n, o) => link(n.url, img(n.image, o),
  h('div.dbody', h('div.dmeta', h('b', n.source), n.date && h('span', ago(n.date)), why(n)), h('div.dtitle', n.title), n.summary && h('p.dsum', n.summary),
    h('div.dacts', act('Mandar no servidor', 'send', () => shareNews(n)))));
const dealCard = (d, o) => link(d.url, img(d.image, o),
  h('div.dbody', h('div.dmeta', h('b', d.store), d.upcoming ? h('span', `grátis a partir de ${new Date(d.starts).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}`) : d.ends && h('span', until(d.ends)), why(d)),
    h('div.dtitle', d.title),
    h('div.dprice', d.free ? h('span.dfree', d.upcoming ? 'Em breve grátis' : 'Grátis') : h('span.doff', `-${d.discount}%`),
      d.old > 0 && h('s', money(d.old, d.currency)), !d.free && h('b', money(d.price, d.currency)))));
// quando começa: "Hoje, 21:00", "Amanhã, 18:30", "sex., 18 de dez., 19:00" (no horário de quem está vendo)
const dayKey = (t) => new Date(t).toDateString();
const hm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const when = (t) => {
  if (!t) return 'Data a definir';
  const now = Date.now(); if (t <= now) return 'Em andamento';
  if (dayKey(t) === dayKey(now)) return t - now < 3600e3 ? `Começa em ${Math.max(1, Math.round((t - now) / 60e3))} min` : `Hoje, ${hm(t)}`;
  if (dayKey(t) === dayKey(now + 864e5)) return `Amanhã, ${hm(t)}`;
  return new Date(t).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' }) + ', ' + hm(t);
};
const FORMATS = { 'single elimination': 'Eliminação simples', 'double elimination': 'Eliminação dupla', 'round robin': 'Todos contra todos', 'swiss': 'Suíço', 'groups': 'Grupos', 'battle royale': 'Battle royale', 'leaderboard': 'Ranking' };
const fmt = (f) => String(f || '').split(' + ').map(x => FORMATS[x.toLowerCase().trim()] || x).join(' + ');
// região dos torneios: Brasil (padrão), Brasil + América Latina, ou todas; salva na conta
const REGIONS = [['br', 'Brasil'], ['latam', 'Brasil e América Latina'], ['all', 'Todas as regiões']];
const region = () => (REGIONS.some(([k]) => k === S.prefs.discoverRegion) ? S.prefs.discoverRegion : 'br');
const inRegion = (t) => { const r = region(); return r === 'all' || t.region === 'br' || (r === 'latam' && t.region === 'latam'); };
const REGION_NAME = { br: 'Brasil', latam: 'América Latina', intl: 'Internacional' };
const tourCard = (t, o) => link(t.url,
  h('div.dimg.dtimg', t.image ? pic(t.image, o) : null, h('span.dtgame', t.game || 'Torneio'),
    h('span.dtwhen' + (t.starts && t.starts - Date.now() < 864e5 ? '.soon' : ''), icon('calendar', 12), when(t.starts))),
  h('div.dbody', h('div.dmeta', h('b', t.source), t.host && h('span', 'por ' + t.host), region() !== 'br' && REGION_NAME[t.region] && h('span.dreg', REGION_NAME[t.region]), why(t)),
    h('div.dtitle', t.title),
    h('div.dtags', t.mode && h('span', t.mode), t.slots > 0 && h('span', `${t.slots} vagas`), t.format && h('span', fmt(t.format))),
    h('div.dprice', t.prize ? h('span.dprize', icon('trophy', 13), h('span', t.prize)) : null, t.free === true ? h('span.dfree', 'Inscrição grátis') : t.free === false ? h('span.dpaid', 'Inscrição paga') : null),
    h('div.dacts', act('Montar time', 'users', (e) => teamUp(e, t)))));
const upCard = (u, o) => link(u.url, img(u.image, o),
  h('div.dbody', h('div.dmeta', h('b', u.store), u.date && h('span', u.soon ? `Lança: ${u.date}` : u.date), why(u)), h('div.dtitle', u.title),
    u.tags?.length && h('div.dtags', u.tags.map(t => h('span', t)))));

const grid = (items, card) => h('div.dgrid', items.map(card));
const skelCard = () => h('div.dcard.skel', h('div.dimg'), h('div.dbody', h('i'), h('i'), h('i')));

// ---------- espaço reservado: a tela não pula enquanto as fontes chegam ----------
// Molde: um carrossel tem sempre a altura do cartão mais alto POSSÍVEL dos tipos que mostra, e não a do mais alto que veio.
// Atrás dos cartões fica um cartão invisível de cada tipo (.dmold) com todos os campos e o texto no máximo de linhas (título
// e resumo em 3; meta, etiquetas e preço em 1, no CSS). O esqueleto e o aviso de erro usam o mesmo molde: os três ocupam a
// mesma altura, e a resposta de uma fonte não empurra o resto da página. Antes o esqueleto era uma grade de 2 fileiras no
// lugar de um carrossel de 1, e a altura do carrossel mudava com o texto que vinha. Os cartões do molde levam a classe
// .dmc no lugar de .dcard (o mesmo visual), para nada que procura cartões (testes, CSS de rolagem) contar com eles.
const LONG = 'Texto de exemplo comprido o bastante para ocupar todas as linhas que este campo do cartão pode ter. '.repeat(3);
const MOLD = {
  deal: () => dealCard({ mold: 1, url: '#', store: 'Loja', ends: Date.now() + 864e5, title: LONG, discount: 50, old: 99, price: 49, currency: 'BRL' }),
  tour: () => tourCard({ mold: 1, url: '#', source: 'Fonte', host: 'Organizador', title: LONG, game: 'Jogo', mode: '5v5', slots: 16, format: 'Formato', prize: 'Prêmio', free: true, starts: Date.now() + 864e5 }),
  rise: () => riseCard({ mold: 1, url: '#', chart: 'sold', top: true, rank: 1, now: 1, title: LONG, tags: ['Gênero'], price: 'R$ 1', discount: 10, reviews: { pct: 90 } }),
  up: () => upCard({ mold: 1, url: '#', store: 'Loja', date: 'Data', soon: true, title: LONG, tags: ['Gênero'] }),
  news: () => newsCard({ mold: 1, url: '#', source: 'Fonte', date: Date.now(), title: LONG, summary: LONG }),
};
const KINDS = { foryou: Object.keys(MOLD), deals: ['deal'], upcoming: ['up'], tournaments: ['tour'], news: ['news'] };
const moldOf = (...kids) => h('div.dmold', { inert: true, 'aria-hidden': 'true' }, ...kids);
const railMold = (key) => { const m = moldOf(KINDS[key].map(k => { const c = MOLD[k](); c.classList.replace('dcard', 'dmc'); return c; })); m.classList.add('dcol'); return m; };
// o mesmo formato sem os dados: esqueleto (sem box) ou o aviso de erro (box) na caixa do carrossel, com o molde dele
const railFrame = (key) => (box) => h('div.drailwrap' + (box ? '.dfail' : '.dskel'), box || h('div.drail', { role: 'status', 'aria-busy': 'true', 'aria-label': 'Carregando' }, Array.from({ length: 3 }, skelCard)), railMold(key));

// O que cada seção do Início mostrou da última vez fica guardado no aparelho (só o formato: se apareceu e, na turma, quantas
// linhas). Carregando, a seção reserva o espaço só se da última vez apareceu. Sem histórico, as fontes reservam (quase
// sempre vêm com algo) e a turma não (só aparece quando alguém do servidor compartilha o que joga).
const SHAPE = 'lc_dshape';
const shape = (() => { try { return JSON.parse(localStorage.getItem(SHAPE)) || {}; } catch { return {}; } })();
const remember = (k, v) => { if (shape[k] === v) return; shape[k] = v; try { localStorage.setItem(SHAPE, JSON.stringify(shape)); } catch { } };
const pending = (kind) => !!st.loading[kind] && !st.data[kind];
const failed = (kind) => !pending(kind) && !!st.error[kind] && !st.data[kind];
// no Início, uma fonte que respondeu sem nada some em vez de mostrar uma seção vazia (antes eram até cinco seguidas:
// "Sem dados da Steam agora", "Nenhuma promoção…"). Erro continua aparecendo; carregando, aparece se da última vez veio algo
// Na 1ª vez (ou quando a fonte costumava vir com algo) o lugar dela já foi reservado nesta abertura (held). Vindo vazia:
// espera as outras fontes no lugar; com todas respondidas, some — todas as vazias de uma vez — se embaixo não sobrou nada, ou
// fica com o aviso na mesma altura se sumir puxaria para cima o que está embaixo. Na próxima abertura ela já não aparece
const held = new Set();
const shows = (k) => failed(k) || !emptyNow(k);
const below = (k) => { const o = order(); return o.slice(o.indexOf(k) + 1).some(x => (x === 'turma' ? turma.rows > 0 : !pending(x) && shows(x))); }; // sobrou seção embaixo?
const keep = (kind) => held.has(kind) && (ALL.some(pending) || below(kind));
function quiet(kind, empty) {
  if (st.data[kind]) remember(kind, empty ? 0 : 1);
  if (pending(kind)) { if (shape[kind] === 0) return true; held.add(kind); return false; }
  return failed(kind) || !empty ? false : !keep(kind);
}
const retry = (kind) => h('div.dempty', h('b', st.error[kind]), h('button.btn.grey', { onclick: () => load(kind, true) }, 'Tentar de novo'));
// carregando, erro ou vazio (null: há o que mostrar). `frame(box)` dá o formato da seção no Início: sem box, o esqueleto; com
// box, o aviso de erro na altura do conteúdo. Sem frame (abas Notícias e Torneios, em grade): a grade de esqueleto
function state(kind, items, empty, frame) {
  if (pending(kind)) return frame ? frame() : h('div.dgrid', Array.from({ length: 6 }, skelCard));
  if (failed(kind)) return frame ? frame(retry(kind)) : retry(kind);
  if (!items.length) return !frame || !held.has(kind) ? h('div.dempty', empty) : ALL.some(pending) ? frame() : frame(h('div.dempty', h('b', empty)));
  return null;
}

// ---------- seções do Início ----------
// cabeçalho com "Ver mais (N)" / "Ver menos", ou um atalho para a aba completa
const goTab = (k) => { st.tab = k; st.page = 1; ensure(); draw(); st.root?.querySelector('.dbodywrap')?.scrollTo(0, 0); };
const RAIL = 12; // cartões no carrossel (3 visíveis por vez); "Ver tudo" abre a lista completa em grade
function section(key, ic, title, sub, total, body, opts = {}) {
  const open = !!st.open[key];
  const more = opts.tab ? h('button.dmore', { onclick: () => goTab(opts.tab) }, opts.tabLabel || 'Ver tudo', icon('chevr', 16))
    : total > (opts.shown ?? 3) || open ? h('button.dmore', { onclick: () => { st.open[key] = !open; drawSoon(key); } }, open ? 'Ver menos' : `Ver tudo (${total})`, h('span.dchev' + (open ? '.up' : ''), icon('chevdown', 16))) : null;
  return h('section.dhsec', { 'data-sec': key }, h('div.dhead', icon(ic, 18), h('b', title), sub && h('small', sub), h('div.spacer'), more), body);
}
// carrossel horizontal: até 3 cartões visíveis, arrasta/rola para o lado, setas nas pontas
const edges = (wrap) => { const r = wrap.querySelector('.drail'); if (!r) return; wrap.classList.toggle('atstart', r.scrollLeft < 4); wrap.classList.toggle('atend', r.scrollLeft + r.clientWidth >= r.scrollWidth - 4); };
function rail(key, list, card) {
  const items = list.slice(0, RAIL), lead = key === 'foryou'; // o "Para você" é o 1º carrossel da tela (imagens sem lazy)
  const r = h('div.drail', { 'data-rail': key, onscroll: (e) => edges(e.currentTarget.parentNode) }, items.map((x, i) => card(x, lead && i < 3 ? { lead: true, first: i === 0 } : null)));
  const step = (d) => r.scrollBy({ left: d * (r.clientWidth + 14), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const wrap = h('div.drailwrap.atstart' + (items.length <= 3 ? '.atend' : ''),
    h('button.drailbtn.prev', { title: 'Anteriores', 'aria-label': 'Anteriores', onclick: () => step(-1) }, icon('chevl', 20)), r,
    h('button.drailbtn.next', { title: 'Próximos', 'aria-label': 'Próximos', onclick: () => step(1) }, icon('chevr', 20)), railMold(key));
  requestAnimationFrame(() => edges(wrap));
  return wrap;
}
const railOr = (key, list, card) => (st.open[key] ? grid(list, card) : rail(key, list, card));

function newsTab() {
  const all = st.data.news?.items || [], sources = [...new Set(all.map(n => n.source))];
  const hidden = new Set(S.prefs.discoverHide || []);
  const items = all.filter(n => !hidden.has(n.source) && (!st.srcFilter || n.source === st.srcFilter));
  const pages = Math.max(1, Math.ceil(items.length / PER_PAGE)); if (st.page > pages) st.page = pages;
  const setSrc = (v) => { st.srcFilter = v; st.page = 1; draw(); };
  const chips = sources.length > 1 && h('div.dchips', h('button.dchip' + (!st.srcFilter ? '.on' : ''), { onclick: () => setSrc(null) }, 'Todos'),
    sources.map(s => h('button.dchip' + (st.srcFilter === s ? '.on' : '') + (hidden.has(s) ? '.off' : ''), { onclick: () => setSrc(st.srcFilter === s ? null : s), oncontextmenu: (e) => { e.preventDefault(); const set = new Set(S.prefs.discoverHide || []); set.has(s) ? set.delete(s) : set.add(s); S.prefs.discoverHide = [...set]; savePrefs(); draw(); }, title: 'Clique: só este site · Clique direito: esconder/mostrar' }, s)));
  const failed = st.data.news?.failed?.length ? h('p.dnote', `Não consegui buscar agora: ${st.data.news.failed.join(', ')}.`) : null;
  const go = (p) => { st.page = Math.min(pages, Math.max(1, p)); draw(); st.root?.querySelector('.dbodywrap')?.scrollTo(0, 0); };
  // páginas: 1 … 4 5 [6] 7 8 … 12
  const nums = [...new Set([1, st.page - 2, st.page - 1, st.page, st.page + 1, st.page + 2, pages])].filter(p => p >= 1 && p <= pages).sort((a, b) => a - b);
  const pager = pages > 1 && h('nav.dpager', { 'aria-label': 'Páginas' },
    h('button.dpg', { disabled: st.page === 1, onclick: () => go(st.page - 1), title: 'Página anterior' }, icon('chevl', 16), 'Anterior'),
    nums.flatMap((p, i) => [i && p - nums[i - 1] > 1 ? h('span.dpgdots', '…') : null, h('button.dpg.num' + (p === st.page ? '.on' : ''), { onclick: () => go(p), 'aria-current': p === st.page ? 'page' : null }, String(p))]),
    h('button.dpg', { disabled: st.page === pages, onclick: () => go(st.page + 1), title: 'Próxima página' }, 'Próxima', icon('chevr', 16)));
  const pageItems = items.slice((st.page - 1) * PER_PAGE, st.page * PER_PAGE);
  return [chips, state('news', items, 'Nenhuma notícia por aqui.') || grid(pageItems, newsCard), pager, failed];
}

function tournamentsTab() {
  const data = st.data.tournaments, every = data?.items || [], all = every.filter(inRegion);
  const counts = {}; for (const t of all) if (t.game) counts[t.game] = (counts[t.game] || 0) + 1;
  const games = Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, 14);
  if (st.game && !counts[st.game]) st.game = null;
  const items = all.filter(t => (!st.game || t.game === st.game) && (!st.prize || t.prize));
  const regions = every.length > 0 && h('div.dchips.dregions', h('span.dlabel', icon('globe', 14), 'Região:'),
    REGIONS.map(([k, l]) => h('button.dchip' + (region() === k ? '.on' : ''), { onclick: () => { S.prefs.discoverRegion = k; savePrefs(); draw(); } }, l)));
  const chips = all.length > 0 && h('div.dchips',
    h('button.dchip' + (!st.game ? '.on' : ''), { onclick: () => { st.game = null; draw(); } }, 'Todos os jogos'),
    games.map(g => h('button.dchip' + (st.game === g ? '.on' : ''), { onclick: () => { st.game = st.game === g ? null : g; draw(); } }, g, h('small.dcount', String(counts[g])))),
    h('button.dchip.dtoggle' + (st.prize ? '.on' : ''), { onclick: () => { st.prize = !st.prize; draw(); }, title: 'Só torneios que anunciam prêmio' }, icon('trophy', 13), 'Com prêmio'));
  // por quando começam: hoje, nos próximos 7 dias, depois
  const now = Date.now(), today = items.filter(t => !t.starts || dayKey(t.starts) === dayKey(now) || t.starts < now), rest = items.filter(t => !today.includes(t));
  const week = rest.filter(t => t.starts - now < 7 * 864e5), later = rest.filter(t => !week.includes(t));
  const sec = (ic, label, list) => list.length ? [h('h3.dsec', icon(ic, 18), label, h('small.dcount', String(list.length))), grid(list, tourCard)] : [];
  const sites = h('div.dsites', (data?.links || []).map(l => h('div.dsite',
    h('a.dsite-main', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, h('b', l.name, icon('external', 14)), h('small', l.desc)),
    l.games?.length ? h('div.dsite-games', l.games.map(([g, u]) => h('a.dchip', { href: u, target: '_blank', rel: 'noopener noreferrer' }, g))) : null)));
  const body = state('tournaments', items, all.length ? 'Nenhum torneio com esses filtros.' : every.length ? `Nenhum torneio ${region() === 'br' ? 'do Brasil' : 'do Brasil ou da América Latina'} aberto agora. Veja "Todas as regiões" ou os sites abaixo.` : 'Nenhum torneio aberto encontrado agora.')
    || [...sec('star', 'Hoje', today), ...sec('calendar', 'Próximos 7 dias', week), ...sec('trophy', 'Mais adiante', later)];
  return [regions, chips, body, data?.links?.length && h('h3.dsec', icon('external', 18), 'Mais torneios nos sites'), data?.links?.length && sites,
    data?.links?.length && h('p.dnote', 'A região é deduzida pelo nome, organizador e prêmio de cada torneio (o Challengermode não informa o país). GamersClub e Battlefy não liberam a lista de torneios para outros apps, então os atalhos abrem direto no site. Inscrição e regras ficam sempre no site de cada torneio.')];
}

// ---------- Tendências: números da Steam (como o SteamDB, pelas APIs públicas da Steam) ----------
const big = (n) => n >= 1e6 ? (n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi' : n >= 1e4 ? Math.round(n / 1e3).toLocaleString('pt-BR') + ' mil' : n.toLocaleString('pt-BR');
const full = (n) => n.toLocaleString('pt-BR');
const trend = (last, rank) => last === -1 ? h('span.dtr.new', 'Novo') : last > rank ? h('span.dtr.up', '▲' + (last - rank)) : last < rank ? h('span.dtr.down', '▼' + (rank - last)) : h('span.dtr.same', '–');
const priceTag = (g) => g.free ? h('span.dpr', 'Gratuito') : g.price ? h('span.dpr', g.discount ? h('span.doff', `-${g.discount}%`) : null, g.price) : null;
const row = (g, right) => h('a.drow' + (matchOf(g) ? '.mine' : ''), { href: g.url, target: '_blank', rel: 'noopener noreferrer', title: g.title },
  h('span.drank', String(g.rank)), h('div.dthumb', g.thumb ? h('img', { src: g.thumb, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror: (e) => e.target.remove() }) : null),
  h('div.dname', h('b', g.title), h('small', [g.tags?.slice(0, 2).join(' · '), g.reviews && `${g.reviews.pct}% positivas`].filter(Boolean).join(' · '))), h('div.dright', ...right));
const panel = (ic, title, sub, list, right, n = 15) => h('section.dpanel', h('header', icon(ic, 18), h('b', title), sub && h('small', sub)), list.length ? h('div.drows', list.slice(0, n).map(g => row(g, right(g)))) : h('p.dnote', 'Sem dados agora.'));
// "Na Steam": mais jogados e mais vendidos (n linhas cada). Sem dados (ch null): os mesmos dois painéis com 5 linhas falsas,
// apagadas no CSS (.dskel) — o esqueleto tem a altura exata do conteúdo
const FAKE_GAMES = Array.from({ length: 5 }, (_, i) => ({ rank: i + 1, url: '#', title: 'Jogo', tags: ['Gênero'], reviews: { pct: 90 }, now: 1e5, peak: 1e5, last: i + 1, weeks: 2, price: 'R$ 1' }));
const chartPanels = (ch, n) => h('div.dpanels' + (ch ? '' : '.dskel'), ch ? null : { inert: true, 'aria-busy': 'true' },
  panel('users', 'Mais jogados agora', 'jogadores agora · pico de hoje', ch ? ch.playing : FAKE_GAMES, (g) => [h('b', full(g.now)), h('small', 'pico ' + big(g.peak))], n),
  panel('tag', 'Mais vendidos da semana', !ch || ch.country === 'BR' ? 'no Brasil' : '', ch ? ch.sellers : FAKE_GAMES, (g) => [trend(g.last, g.rank), h('div.dstack', priceTag(g), g.weeks > 1 && h('small', `${g.weeks} semanas na lista`))], n));
const chartsFrame = (box) => (box ? h('div.dframe', box, moldOf(chartPanels(null, 5))) : chartPanels(null, 5));
const riseCard = (g, o) => link(g.url, img(g.image, o),
  h('div.dbody', h('div.dmeta', h('b', g.chart === 'sold' ? 'Mais vendidos' : 'Mais jogados'), h('span', g.top ? `${g.rank}º${g.now ? ` · ${big(g.now)} jogando` : ''}` : g.last === -1 ? `estreou em ${g.rank}º` : `subiu ${g.last - g.rank} posições (agora ${g.rank}º)`), why(g)),
    h('div.dtitle', g.title), g.tags?.length && h('div.dtags', g.tags.map(t => h('span', t))), h('div.dprice', priceTag(g), g.reviews && h('small.drev', `${g.reviews.pct}% positivas`))));
// "Para você": interesses (editar) + o que combina com eles nas três listas
async function suggestions() {
  const lfg = await api('GET', '/lfg/meta').catch(() => null);
  return [...(lfg?.games || []).map(g => g.name), 'Steam', 'PlayStation', 'Xbox', 'Nintendo', 'Indie', 'FPS', 'RPG'];
}
let sugg = null;
function interestsBox() {
  const mine = interests();
  if (!sugg) suggestions().then(s => { sugg = s; drawSoon('int'); });
  if (mine.length && !st.editInt) // resumido: uma linha com os interesses e "Editar"
    return h('div.dint.mini', h('span.dlabel', icon('star', 14), 'Seus interesses:'), h('div.dintlist', mine.map(i => h('span.dchip.on.sm', i))),
      h('button.dmore', { onclick: () => { st.editInt = true; draw(); setTimeout(() => st.root?.querySelector('.dint-in')?.focus(), 0); } }, icon('edit', 14), 'Editar'));
  const input = h('input.dint-in', { name: 'discover-interest', placeholder: 'Adicionar jogo ou assunto (ex.: Valorant, Minecraft, RPG)', maxLength: 40,
    onkeydown: (e) => { if (e.key === 'Enter' && e.target.value.trim()) { st.editInt = true; const v = e.target.value; e.target.value = ''; setInterests([...mine, v]); setTimeout(() => st.root?.querySelector('.dint-in')?.focus(), 0); } } });
  return h('div.dint',
    h('div.dint-head', h('div', h('b', 'Seus interesses'), h('small', 'A seção "Para você" junta notícias, promoções, lançamentos, torneios e jogos em alta destes jogos ou assuntos.')),
      mine.length > 0 && h('button.btn.green.sm', { onclick: () => { st.editInt = false; draw(); } }, 'Pronto')),
    h('div.dchips', mine.map(i => h('span.dchip.on.rm', i, h('button', { title: 'Remover', onclick: () => setInterests(mine.filter(x => x !== i)) }, icon('x', 12)))), input),
    sugg && h('div.dsugg', h('small', 'Sugestões:'), sugg.filter(s => !mine.some(m => norm(m) === norm(s))).slice(0, 12).map(s => h('button.dchip', { onclick: () => { st.editInt = true; setInterests([...mine, s]); } }, '+ ' + s))));
}

// cartão genérico do "Para você" (cada item usa o cartão do seu tipo)
const mixCard = (x, o) => (x.kind === 'deal' ? dealCard : x.kind === 'tour' ? tourCard : x.kind === 'up' ? upCard : x.kind === 'news' ? newsCard : riseCard)(x, o);
// cada seção do Início é montada sozinha (SECS[chave]()), para a resposta de uma fonte redesenhar só a seção dela
const emptyNow = (k) => { const d = homeData(); return !(k === 'charts' ? d.ch : k === 'deals' ? d.deals.length : k === 'upcoming' ? d.ups.length : k === 'tournaments' ? d.tours.length : d.news.length); };
const homeData = () => ({ ch: st.data.charts?.playing ? st.data.charts : null, deals: st.data.deals?.items || [], ups: st.data.upcoming?.items || [], news: st.data.news?.items || [], tours: (st.data.tournaments?.items || []).filter(inRegion) });
// "Para a turma": jogos parecidos com o que a galera de um servidor mais joga, e em alta na Steam (server/routes/sessions.js
// /suggestions). Servidor: o aberto por último (ou o primeiro); com vários, dá para trocar ali mesmo.
// rows: linhas da turma na tela agora (0: seção fora). last: chegou depois de a página já estar montada e sem lugar reservado
// (1ª vez neste aparelho): nesta abertura fica no fim, sem empurrar ninguém; da próxima, no lugar dela (2ª seção)
const turma = { gid: null, data: null, loading: false, rows: 0, last: false };
const turmaGid = () => { const ids = [...S.guilds.keys()]; if (turma.gid && S.guilds.has(turma.gid)) return turma.gid; const v = S.view?.gid; return v && v !== '@me' && S.guilds.has(v) ? v : ids[0] || null; };
function loadTurma() {
  const gid = turmaGid(); if (!gid || turma.loading || (turma.data && turma.data.gid === gid)) return;
  turma.loading = true; turma.gid = gid;
  loadSuggestions(gid).then(r => { turma.data = { gid, items: r?.items || [], seeds: r?.seeds || [] }; }).finally(() => { turma.loading = false; drawSoon('turma'); });
}
const FAKE_SUG = { title: 'Jogo', like: ['Jogo'], trending: true, owners: 2, why_tags: ['Gênero'], price: 'R$ 1' };
const SECS = {
  turma() {
    const gid = turmaGid(); if (!gid) return null;
    loadTurma();
    const d = turma.data?.gid === gid ? turma.data : null, open = st.open.turma, guilds = [...S.guilds.values()];
    // carregando: reserva as linhas que a turma deste servidor mostrou da última vez; se não apareceu (ou é a primeira vez
    // neste aparelho), não reserva nada. Antes aparecia "Procurando jogos para a turma…" e, quando não vinha nada (o caso
    // comum: ninguém compartilha o que joga), a seção sumia e a página subia. Trocou de servidor no seletor: a seção fica,
    // com o seletor, e reserva as linhas que já estavam na tela
    const was = shape['turma:' + gid] || turma.rows;
    if (d) remember('turma:' + gid, Math.min(d.items.length, 4));
    turma.rows = d ? Math.min(d.items.length, open ? 8 : 4) : was;
    if (d && !d.items.length) return null; // nada para sugerir: a seção não aparece
    if (!d && !was) return null;
    const pick = guilds.length > 1 && h('select.dturma-g', { 'aria-label': 'Servidor', onchange: (e) => { turma.gid = e.target.value; turma.data = null; loadTurma(); drawSoon('turma'); } },
      guilds.map(g => h('option', { value: g.id, selected: g.id === gid }, g.name)));
    const seeds = d?.seeds?.slice(0, 3).map(x => x.title).join(', ');
    const rows = d ? d.items.slice(0, open ? 8 : 4).map(x => suggestionRow(x, { big: true })) : Array.from({ length: was }, () => suggestionRow(FAKE_SUG, { big: true }));
    const body = h('div.dturma', h('div.rt-sugs.dturma-list' + (d ? '' : '.dskel'), d ? null : { inert: true, 'aria-busy': 'true' }, ...rows),
      h('div.dturma-foot', pick, h('button.btn.grey.sm', { onclick: () => openRetro(gid) }, icon('star', 14), 'Ver o Rewind da turma')));
    return section('turma', 'users', 'Para a turma', seeds ? `porque vocês jogam ${seeds}` : null, d?.items.length || 0, body, { shown: 4 });
  },
  // Para você: o que combina com os interesses; cada tipo numa fila e intercalados (promoção, torneio, Steam, lançamento, notícia...)
  foryou() {
    if (!interests().length) return null;
    const { ch, deals, ups, news, tours } = homeData();
    const seen = new Set(), lists = [];
    const take = (list, kind) => { const out = []; for (const x of list) { const k = norm(x.title); if (matchOf(x) && !seen.has(k)) { seen.add(k); out.push({ ...x, kind }); } } lists.push(out); };
    take(deals, 'deal'); take(tours, 'tour'); lists[lists.length - 1].splice(4); // no máximo 4 torneios (a aba Torneios tem todos)
    take([...(ch?.sellers || []).map(g => ({ ...g, chart: 'sold', top: true })), ...(ch?.playing || []).map(g => ({ ...g, chart: 'played', top: true }))], 'rise'); take(ups, 'up'); take(news.slice(0, 80), 'news');
    const mix = []; for (let i = 0; lists.some(l => l[i]); i++) for (const l of lists) if (l[i]) mix.push(l[i]);
    // carregando sem nada ainda: o esqueleto do carrossel (o mesmo molde, a mesma altura); se da última vez não houve nada,
    // o espaço do aviso. Antes era o esqueleto em grade de 2 fileiras, ou uma caixa vazia quando as notícias já tinham chegado
    // fonte com erro e nada para mostrar: o aviso de erro na caixa do carrossel (não dá para dizer "nada sobre seus interesses")
    const waiting = ALL.some(pending), bad = ALL.filter(failed), none = 'Nada sobre seus interesses agora. Volte mais tarde ou adicione outros jogos e assuntos.';
    if (!waiting && !bad.length) remember('foryou', mix.length ? 1 : 0);
    const body = mix.length ? railOr('foryou', mix, mixCard)
      : waiting ? (shape.foryou === 0 && !held.has('foryou') ? h('p.dnote.dhold', { 'aria-hidden': 'true' }, none) : (held.add('foryou'), railFrame('foryou')()))
        : bad.length ? railFrame('foryou')(h('div.dempty', h('b', 'Não consegui buscar tudo agora.'), h('button.btn.grey', { onclick: () => bad.forEach(k => load(k, true)) }, 'Tentar de novo')))
          : held.has('foryou') && below('foryou') ? railFrame('foryou')(h('div.dempty', none)) : h('p.dnote', none);
    return section('foryou', 'star', 'Para você', 'do que você escolheu', mix.length, body);
  },
  // Steam: mais jogados e mais vendidos lado a lado (5 de cada; "Ver tudo" mostra 15)
  charts() {
    const { ch } = homeData(), open = st.open.charts;
    if (quiet('charts', !ch)) return null;
    const body = state('charts', ch ? [1] : [], 'Sem dados da Steam agora.', chartsFrame) || chartPanels(ch, open ? 15 : 5);
    return section('charts', 'rocket', 'Na Steam', null, ch ? 15 : 0, body, { shown: 5 }); // sem dados (carregando, erro, vazio): sem "Ver tudo"
  },
  // Promoções: grátis primeiro; aberto separa Grátis / Em promoção
  deals() {
    const { deals } = homeData(), open = st.open.deals, free = deals.filter(d => d.free), paid = deals.filter(d => !d.free);
    if (quiet('deals', !deals.length)) return null;
    const body = state('deals', deals, 'Nenhuma promoção encontrada agora.', railFrame('deals')) || (open
      ? [free.length && h('h4.dsub', icon('gift', 16), 'Grátis'), free.length && grid(free, dealCard), paid.length && h('h4.dsub', icon('tag', 16), 'Em promoção'), paid.length && grid(paid, dealCard)]
      : rail('deals', deals, dealCard));
    return section('deals', 'tag', 'Promoções', free.length ? `${free.length} grátis agora` : null, deals.length, body);
  },
  upcoming() {
    const { ups } = homeData();
    if (quiet('upcoming', !ups.length)) return null;
    return section('upcoming', 'calendar', 'Lançamentos', 'em breve na Steam', ups.length, state('upcoming', ups, 'Nenhum lançamento na lista agora.', railFrame('upcoming')) || railOr('upcoming', ups, upCard));
  },
  tournaments() {
    const { tours } = homeData();
    if (quiet('tournaments', !tours.length)) return null;
    return section('tournaments', 'trophy', 'Torneios', region() === 'br' ? 'no Brasil' : region() === 'latam' ? 'Brasil e América Latina' : null, tours.length,
      state('tournaments', tours, 'Nenhum torneio aberto na sua região agora.', railFrame('tournaments')) || rail('tournaments', tours, tourCard), { tab: 'tournaments', tabLabel: `Ver todos (${tours.length})` });
  },
  news() {
    const { news } = homeData();
    if (quiet('news', !news.length)) return null;
    return section('news', 'news', 'Últimas notícias', null, news.length, state('news', news, 'Nenhuma notícia por aqui.', railFrame('news')) || rail('news', news, newsCard), { tab: 'news', tabLabel: 'Ver todas' });
  },
};
const ORDER = ['foryou', 'turma', 'charts', 'deals', 'upcoming', 'tournaments', 'news'];
const order = () => (turma.last ? [...ORDER.filter(k => k !== 'turma'), 'turma'] : ORDER);
function homeTab() {
  const secs = order().map(k => SECS[k]()).filter(Boolean);
  // nenhuma fonte trouxe nada (e nada está carregando): um aviso só, com o botão de tentar de novo
  const none = !secs.length && h('div.dempty.dhome-empty', h('b', 'Nada novo por aqui agora'), h('p', 'As novidades de jogos não chegaram. Tente de novo em alguns minutos.'),
    h('button.btn.grey', { onclick: () => ALL.forEach(k => load(k, true)) }, 'Tentar de novo'));
  return [interestsBox(), ...secs, none];
}

// O que chega da rede (6 fontes, uma de cada vez) redesenha no máximo uma vez por quadro e, no Início, só as seções
// daquela fonte (e o "Para você", que junta todas): o resto da página — cartões, imagens, rolagem dos carrosséis — fica
// como está. Antes cada resposta remontava a página inteira (6 vezes ao abrir).
let drawQ = 0, drawAll = false;
const dirty = new Set();
function drawSoon(kind) {
  if (kind) dirty.add(kind); else drawAll = true;
  if (!drawQ) drawQ = requestAnimationFrame(flush);
}
function flush() {
  drawQ = 0; const kinds = [...dirty], all = drawAll; dirty.clear(); drawAll = false;
  const wrap = st.root?.isConnected && st.root.querySelector('.dbodywrap');
  if (all || !wrap) return draw();
  if (st.tab !== 'home') { if (kinds.includes(st.tab)) draw(); return; } // fonte de outra aba: nada na tela muda
  if (kinds.includes('int')) { // sugestões dos interesses chegaram: só a caixa (redesenho inteiro se a pessoa está digitando nela)
    const box = wrap.querySelector(':scope > .dint');
    if (!box || box.contains(document.activeElement)) return draw();
    box.replaceWith(interestsBox());
  }
  const secs = kinds.filter(k => SECS[k]); // a resposta de uma fonte também muda o "Para você"
  if (kinds.some(k => ALL.includes(k))) secs.unshift('foryou');
  if (wrap.querySelector(':scope > .dhome-empty')) return draw(); // chegou algo depois do aviso de "nada novo"
  if (secs.length) {
    // o "Para você" (o 1º carrossel, onde fica o LCP) entra já e as outras seções depois, uma por quadro PINTADO: as imagens
    // dele vão para a rede sem esperar a página inteira ser montada, e aparecem sem esperar as outras seções. As seções que
    // somem (fonte vazia) saem todas junto com ele: uma de cada vez, cada saída puxaria as de baixo
    if (!ALL.some(pending)) for (const k of held) if (k !== 'foryou' && !failed(k) && emptyNow(k)) secs.push(k);
    const keys = [...new Set(secs)], gone = keys.filter(k => ALL.includes(k) && !pending(k) && !failed(k) && emptyNow(k));
    const now = keys[0] === 'foryou' && keys.length > 1 && interests().length ? ['foryou', ...gone] : keys, tail = keys.filter(k => !now.includes(k));
    patchSecs(wrap, now);
    const next = () => { if (!wrap.isConnected) return; patchSecs(wrap, [tail.shift()]); if (tail.length) afterPaint(next); else if (!wrap.querySelector(':scope > section')) draw(); };
    if (tail.length) afterPaint(next);
    window.__discoverPatches = (window.__discoverPatches || 0) + 1; // para os testes contarem (uma vez por resposta)
  }
  if (!wrap.querySelector(':scope > section')) draw(); // a última seção sumiu: redesenha para mostrar o aviso único
}
// depois do próximo quadro pintado; com a aba escondida (o navegador não pinta), em 0,2 s mesmo assim
function afterPaint(fn) { let done = false; const go = () => { if (!done) { done = true; fn(); } }; requestAnimationFrame(() => setTimeout(go)); setTimeout(go, 200); }
function patchSecs(wrap, keys) {
  for (const k of keys) {
    const old = wrap.querySelector(`:scope > section[data-sec="${k}"]`), neu = SECS[k]?.();
    if (old && neu) old.replaceWith(neu);
    else if (old) old.remove();
    else if (neu) { if (k === 'turma') turma.last = true; const ord = order(), after = ord.slice(ord.indexOf(k) + 1).map(x => wrap.querySelector(`:scope > section[data-sec="${x}"]`)).find(Boolean); wrap.insertBefore(neu, after || null); }
    if (neu) for (const r of neu.querySelectorAll('.drail')) if (st.sx?.[r.dataset.rail]) { r.scrollLeft = st.sx[r.dataset.rail]; edges(r.parentNode); }
  }
}
function draw() {
  if (drawQ) { cancelAnimationFrame(drawQ); drawQ = 0; } dirty.clear(); drawAll = false;
  const root = st.root; if (!root?.isConnected) return;
  // rolagem guardada pelos eventos de scroll (ler scrollTop aqui obrigava o navegador a calcular o layout na hora)
  const scroll = st.sy || 0, rails = st.sx || {};
  const typing = document.activeElement?.name === 'discover-interest' ? document.activeElement.value : null;
  const body = st.tab === 'news' ? newsTab() : st.tab === 'tournaments' ? tournamentsTab() : homeTab();
  root.replaceChildren(
    h('div#topbar', ...gamesTabs(st.tab, goTab),
      h('div.spacer'), h('button.ibtn', { title: 'Atualizar', onclick: () => (st.tab === 'home' ? ALL : [st.tab]).forEach(k => load(k, true)) }, icon('refresh', 20))),
    h('div.dbodywrap', ...[body].flat().filter(Boolean)));
  const wrap = root.querySelector('.dbodywrap'); if (wrap && scroll) wrap.scrollTop = scroll;
  for (const r of root.querySelectorAll('.drail')) if (rails[r.dataset.rail]) { r.scrollLeft = rails[r.dataset.rail]; edges(r.parentNode); }
  if (typing !== null) { const inp = root.querySelector('.dint-in'); if (inp) { inp.value = typing; inp.focus(); } }
}

// saiu da tela: solta a tela antiga (dados e escolhas ficam para a volta)
export function release() { if (st.root && !st.root.isConnected) { st.root = null; dirty.clear(); drawAll = false; if (drawQ) { cancelAnimationFrame(drawQ); drawQ = 0; } } }
export function renderDiscover(main) {
  { const t = takeDiscoverTab(); if (TABS.some(([k]) => k === t)) { st.tab = t; st.page = 1; } } // aba escolhida no mural de jogadores
  st.root = h('div#discoverview'); main.replaceChildren(st.root); st.sy = 0; st.sx = {}; held.clear(); turma.last = false;
  st.root.addEventListener('scroll', (e) => { const t = e.target; if (t.classList?.contains('dbodywrap')) st.sy = t.scrollTop; else if (t.dataset?.rail) st.sx[t.dataset.rail] = t.scrollLeft; }, { capture: true, passive: true });
  ensure(); draw();
  if (st.tab === 'home' && !interests().length) setTimeout(() => st.root?.querySelector('.dint-in')?.focus(), 0);
}
