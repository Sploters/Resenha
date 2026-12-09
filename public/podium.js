// Pódio da turma (server/activity.js → guildRanking; GET /api/guilds/:id/podium): as 3 pessoas que mais movimentam os jogos
// da lista do servidor, num bloco da página Boas-vindas (sem insígnia ao lado do nome em nenhuma tela, a pedido do usuário).
// O servidor recalcula 1 vez por dia e decide quem aparece a cada pedido (quem deixa de mostrar a atividade sai na hora);
// aqui a lista fica guardada por 2 min por servidor.
import { h, avatar } from './util.js';
import { api, user, member, myNick } from './state.js';

const TTL = 2 * 60e3, cache = new Map(); // gid -> { at, list, p }
const isGuild = (gid) => !!gid && gid !== '@me';
// busca (ou devolve a guardada) a lista do pódio
export function podiumOf(gid, { fresh = false } = {}) {
  if (!isGuild(gid)) return Promise.resolve([]);
  const c = cache.get(gid);
  if (c?.p) return c.p;
  if (c && !fresh && Date.now() - c.at < TTL) return Promise.resolve(c.list);
  const p = api('GET', `/guilds/${gid}/podium`).then(r => r?.podium || [], () => c?.list || []).then(list => { cache.set(gid, { at: Date.now(), list }); return list; });
  cache.set(gid, { at: c?.at || 0, list: c?.list || [], p });
  return p;
}

const pts = (n) => `${(+n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${n === 1 ? 'ponto' : 'pontos'}`;
// o bloco da página Boas-vindas: 1º no meio e mais alto, 2º à esquerda, 3º à direita (a ordem da lista segue 1, 2, 3)
export function podiumCard(gid, list) {
  if (!list?.length) return null;
  const nm = (id) => myNick(id) || member(gid, id)?.nickname || user(id)?.display_name || 'Alguém';
  const open = (id) => (e) => { const a = e.currentTarget; import('./usermenu.js').then(m => m.profile(a, id, gid)); };
  return h('section.onb-sec.onb-podium', { 'aria-labelledby': 'onb-podium-h' },
    h('div.onb-sech', h('h2#onb-podium-h', 'Pódio da turma')),
    h('ol.pod-list', list.map(x => h('li.pod-pl.p' + x.place,
      h('button.pod-who', { type: 'button', 'data-uid': x.user_id, title: `Ver o perfil de ${nm(x.user_id)}`, onclick: open(x.user_id) },
        avatar(user(x.user_id), x.place === 1 ? 64 : 52, { status: false }),
        h('span.pod-name', h('span.pod-nm', nm(x.user_id))), // sem a insígnia aqui: o degrau já mostra o lugar (a da lista de membros e do perfil fica)
        h('small.pod-pts', pts(x.pts))),
      h('span.pod-step', { 'aria-hidden': 'true' }, String(x.place))))));
}
