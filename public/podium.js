// Pódio da turma (server/activity.js → guildRanking; GET /api/guilds/:id/podium): as 3 pessoas que mais movimentam os jogos
// da lista do servidor. Insígnia ouro, prata ou bronze ao lado do nome, só naquele servidor: no pódio (página Boas-vindas),
// na lista de membros e no perfil. A cor do nome não muda. O servidor recalcula 1 vez por dia e decide quem aparece a cada
// pedido (quem deixa de mostrar a atividade sai na hora); aqui a lista fica guardada por 2 min por servidor.
import { h, avatar } from './util.js';
import { api, user, member, myNick } from './state.js';

const TTL = 2 * 60e3, cache = new Map(); // gid -> { at, list, p }
const isGuild = (gid) => !!gid && gid !== '@me';
// busca (ou devolve a guardada) a lista do pódio; mudou: avisa (rs-podium) para a lista de membros redesenhar
export function podiumOf(gid, { fresh = false } = {}) {
  if (!isGuild(gid)) return Promise.resolve([]);
  const c = cache.get(gid);
  if (c?.p) return c.p;
  if (c && !fresh && Date.now() - c.at < TTL) return Promise.resolve(c.list);
  const p = api('GET', `/guilds/${gid}/podium`).then(r => r?.podium || [], () => c?.list || []).then(list => {
    const before = JSON.stringify(c?.list || []);
    cache.set(gid, { at: Date.now(), list });
    if (before !== JSON.stringify(list)) document.dispatchEvent(new CustomEvent('rs-podium', { detail: { gid } }));
    return list;
  });
  cache.set(gid, { at: c?.at || 0, list: c?.list || [], p });
  return p;
}
// lugar da pessoa no pódio daquele servidor (0: fora); sem a lista ou com ela velha, busca em segundo plano
export function placeOf(gid, uid) {
  if (!isGuild(gid)) return 0;
  const c = cache.get(gid);
  if (!c || (!c.p && Date.now() - c.at >= TTL)) podiumOf(gid);
  return c?.list.find(x => x.user_id === uid)?.place || 0;
}
const METAL = ['', 'ouro', 'prata', 'bronze'];
// a insígnia: círculo com o número, na cor do metal (o nome continua na cor do cargo)
export const medal = (place, size = 14) => place >= 1 && place <= 3 && h('span.pmedal.p' + place, {
  role: 'img', title: `${place}º lugar no pódio da turma deste servidor (${METAL[place]})`, 'aria-label': `${place}º lugar no pódio da turma (${METAL[place]})`,
  style: { '--pm': size + 'px' } }, String(place));

const pts = (n) => `${(+n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${n === 1 ? 'ponto' : 'pontos'}`;
// o bloco da página Boas-vindas: 1º no meio e mais alto, 2º à esquerda, 3º à direita (a ordem da lista segue 1, 2, 3)
export function podiumCard(gid, list) {
  if (!list?.length) return null;
  const nm = (id) => myNick(id) || member(gid, id)?.nickname || user(id)?.display_name || 'Alguém';
  const open = (id) => (e) => { const a = e.currentTarget; import('./usermenu.js').then(m => m.profile(a, id, gid)); };
  return h('section.onb-sec.onb-podium', { 'aria-labelledby': 'onb-podium-h' },
    h('div.onb-sech', h('h2#onb-podium-h', 'Pódio da turma'), h('small', 'Quem mais movimenta os jogos daqui')),
    h('ol.pod-list', list.map(x => h('li.pod-pl.p' + x.place,
      h('button.pod-who', { type: 'button', 'data-uid': x.user_id, title: `Ver o perfil de ${nm(x.user_id)}`, onclick: open(x.user_id) },
        avatar(user(x.user_id), x.place === 1 ? 48 : 40, { status: false }),
        h('span.pod-name', h('span.pod-nm', nm(x.user_id)), medal(x.place, 16)),
        h('small.pod-pts', pts(x.pts))),
      h('span.pod-step', { 'aria-hidden': 'true' }, String(x.place))))),
    h('p.pod-how', h('b', 'Como pontua: '), 'em cada jogo da lista, até 7 pontos por pessoa: 2 por jogar 20 min ou mais, até 2 pelas horas em call (até 4 h por dia) e até 3 pelos dias jogando junto com mais alguém daqui. Vale a metade depois de 7 dias. Atualiza 1 vez por dia; só entra quem deixa o servidor ver o que joga.'));
}
