// Pódio da turma (server/activity.js → guildRanking; GET /api/guilds/:id/podium): quem mais movimenta os jogos da lista do
// servidor, numa lista no topo da página Boas-vindas (sem medalhas em nenhuma tela, a pedido do usuário). Cada linha: a
// posição, a pessoa com o último jogo, o tempo de jogo e os 3 jogos mais jogados ("+N" abre o resto). Quem vê e não está
// entre os 5 primeiros ganha a própria linha, destacada, no fim. O servidor recalcula 1 vez por dia e decide quem aparece
// a cada pedido (quem deixa de mostrar a atividade sai na hora); aqui a lista fica guardada por 2 min por servidor.
import { h, avatar, icon } from './util.js';
import { api, user, member, myNick, S } from './state.js';

const TTL = 2 * 60e3, cache = new Map(); // gid -> { at, data, p }
const isGuild = (gid) => !!gid && gid !== '@me';
const EMPTY = { podium: [], me: null };
// busca (ou devolve a guardada) a lista do pódio: { podium, me }
export function podiumOf(gid, { fresh = false } = {}) {
  if (!isGuild(gid)) return Promise.resolve(EMPTY);
  const c = cache.get(gid);
  if (c?.p) return c.p;
  if (c && !fresh && Date.now() - c.at < TTL) return Promise.resolve(c.data);
  const p = api('GET', `/guilds/${gid}/podium`).then(r => ({ podium: r?.podium || [], me: r?.me || null }), () => c?.data || EMPTY)
    .then(data => { cache.set(gid, { at: Date.now(), data }); return data; });
  cache.set(gid, { at: c?.at || 0, data: c?.data || EMPTY, p });
  return p;
}

// 32h 14m; menos de 1 hora: 45m
export const playTime = (secs) => { const m = Math.max(0, Math.round((+secs || 0) / 60)), hh = Math.floor(m / 60); return hh ? `${hh}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`; };
const open = {}; // gid:uid -> "+N" aberto (sobrevive ao redesenho da página)
// gi: gameIcon e gt: gameTitle de activity.js (carregado junto com os Jogos populares); sem eles, a linha fica sem os ícones
export function podiumCard(gid, data, { gi, gt, redraw } = {}) {
  const list = data?.podium || [];
  if (!list.length) return null;
  const nm = (id) => myNick(id) || member(gid, id)?.nickname || user(id)?.display_name || 'Alguém';
  const prof = (id) => (e) => { const a = e.currentTarget; import('./usermenu.js').then(m => m.profile(a, id, gid)); };
  const title = (x) => (gt ? gt(x) : x?.game?.title) || 'um jogo';
  const row = (x, mine) => {
    const k = gid + ':' + x.user_id, all = x.games || [], more = all.length - 3, isOpen = !!open[k] && more > 0, me = x.user_id === S.me?.id;
    const games = gi && all.length > 0 && h('span.pod-games', (isOpen ? all : all.slice(0, 3)).map(g => h('span.pod-gi', { title: `${title(g)} · ${playTime(g.play)}` }, gi(g, 24))),
      more > 0 && h('button.pod-more', { type: 'button', 'aria-expanded': String(isOpen), 'aria-label': isOpen ? 'Mostrar só os 3 mais jogados' : `Mostrar mais ${more} ${more === 1 ? 'jogo' : 'jogos'}`, onclick: () => { open[k] = !isOpen; redraw?.(); } }, isOpen ? '−' : '+' + more));
    return h('li.pod-row' + (mine ? '.mine' : ''), { 'data-uid': x.user_id },
      h('span.pod-pos', { 'aria-label': `${x.place}º lugar` }, String(x.place)),
      h('button.pod-who', { type: 'button', title: `Ver o perfil de ${nm(x.user_id)}`, onclick: prof(x.user_id) },
        avatar(user(x.user_id), 36, { status: false }),
        h('span.pod-txt', h('b.pod-nm', nm(x.user_id) + (me ? ' (você)' : '')), x.last && h('small.pod-last', 'Último jogo: ' + title(x.last)))),
      h('span.pod-time', { title: 'Tempo de jogo nos últimos 30 dias' }, icon('clock', 14), playTime(x.play)),
      games);
  };
  return h('section.onb-sec.onb-podium', { 'aria-labelledby': 'onb-podium-h' },
    h('div.pg-head', h('span.pg-ic', { 'aria-hidden': 'true' }, icon('trophy', 16)), h('h2#onb-podium-h', 'Pódio')),
    h('ol.pod-list', list.map(x => row(x, false)), data.me && row(data.me, true)),
    h('p.pod-foot', icon('refresh', 12), 'Atualiza todo dia'));
}
