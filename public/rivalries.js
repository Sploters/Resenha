// Rivalidades do grupo (I9): janela aberta pelo "Times e fila" (e pela Noite) e a aba "Rivalidades" no perfil de outra
// pessoa. Dados: server/rivalries.js (partidas marcadas no Times e fila). Sem ranking geral: só quem jogou junto.
import { h, icon, avatar } from './util.js';
import { S, api, modal, nameOf, guild } from './state.js';

const addUsers = (list) => { for (const u of list || []) if (u && !S.users.has(u.id)) S.users.set(u.id, u); };
const uOf = (id) => S.users.get(id) || { id, display_name: '?' };
const when = (t) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
const faces = (ids, gid, uid) => h('span.rv-faces', ids.map(id => h('span.rv-face' + (id === uid ? '.me' : ''), { title: nameOf(id, gid) }, avatar(uOf(id), 20, { status: false }))));
const who = (id, text) => h('span.rv-who', avatar(uOf(id), 18, { status: false }), h('span', text));

function gameBlock(g, gid, uid) {
  const n = (id) => (id === S.me.id ? 'você' : nameOf(id, gid));
  const you = uid === S.me.id;
  const card = (ic, title, body) => h('div.rv-card', h('span.rv-ic', icon(ic, 18)), h('div', h('small', title), h('b', body)));
  return h('section.rv-game',
    h('div.rv-gh', h('b', g.name), h('span.mut', `${g.played} ${g.played === 1 ? 'partida' : 'partidas'} · ${g.wins}V ${g.played - g.wins}D`)),
    h('div.rv-cards',
      card('crown', you ? 'Quem mais ganhou de você' : `Quem mais ganhou de ${n(uid)}`, g.nemesis ? who(g.nemesis.user_id, `${n(g.nemesis.user_id)} · ${g.nemesis.losses}×${g.nemesis.wins}`) : '—'),
      card('users', you ? 'Sua melhor dupla' : 'Melhor dupla', g.duo ? who(g.duo.user_id, `${n(g.duo.user_id)} · ${g.duo.wins} ${g.duo.wins === 1 ? 'vitória' : 'vitórias'} juntos`) : '—'),
      card('fire', 'Maior sequência do grupo', g.streak ? who(g.streak.user_id, `${n(g.streak.user_id)} · ${g.streak.n} seguidas`) : '—')),
    g.recent.length > 0 && h('div.rv-recent', h('small.rv-h', 'Últimas partidas'), ...g.recent.map(m => {
      const side = m.a.includes(uid) ? 'a' : 'b', won = m.win === side;
      return h('div.rv-m' + (won ? '.won' : '.lost'), h('span.rv-res', won ? 'V' : 'D'), faces(m.a, gid, uid), h('span.rv-x', m.win === 'a' ? '🏆 x' : 'x 🏆'), faces(m.b, gid, uid), h('small', when(m.at)));
    })));
}
export async function rivalriesModal(gid, { uid = S.me.id, game = null } = {}) {
  const body = h('div.rv', h('p.mut', 'Carregando…'));
  modal('Rivalidades', `${guild(gid)?.name || ''} · pelas partidas marcadas no Times e fila`, body, [{ label: 'Fechar' }], { width: '560px' });
  const r = await api('GET', `/rivalries?guild=${encodeURIComponent(gid)}&user=${encodeURIComponent(uid)}${game ? '&game=' + encodeURIComponent(game) : ''}`).catch(() => null);
  if (!r) return body.replaceChildren(h('p.mut', 'Não deu para carregar agora.'));
  if (!r.enabled) return body.replaceChildren(h('p.mut', 'As rivalidades estão desligadas neste servidor.'));
  addUsers(r.users);
  body.replaceChildren(...(r.games.length ? r.games.map(g => gameBlock(g, gid, uid)) : [h('div.rv-empty', icon('trophy', 28), h('p', 'Nenhuma partida marcada ainda. No Times e fila, sorteie os times e marque quem venceu no fim de cada partida.'))]));
}
// perfil de outra pessoa: você x Fulano por jogo (contra e juntos), em todos os servidores em comum com rivalidades ligadas
export function vsView(uid) {
  const box = h('div.rv', h('p.mut', 'Carregando…'));
  api('GET', `/rivalries/vs/${encodeURIComponent(uid)}`).then(r => {
    const gs = r?.games || [];
    if (!gs.length) return box.replaceChildren(h('div.upempty', 'Vocês ainda não jogaram uma partida marcada no Times e fila.'));
    box.replaceChildren(...gs.map(g => h('div.rv-vs',
      h('b', g.name),
      (g.mine + g.theirs) > 0 && h('div.rv-score', h('span.rv-me', `Você ${g.mine}`), h('span.rv-sep', '×'), h('span', `${g.theirs} ${uOf(uid).display_name}`), h('small.mut', ' contra')),
      g.together > 0 && h('small.mut', `Juntos: ${g.together_wins} ${g.together_wins === 1 ? 'vitória' : 'vitórias'} em ${g.together} ${g.together === 1 ? 'partida' : 'partidas'}`))));
  }).catch(() => box.replaceChildren(h('div.upempty', 'Não deu para carregar agora.')));
  return box;
}
