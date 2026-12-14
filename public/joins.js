// Entradas seguidas no servidor ("fulano entrou no servidor.") viram uma linha só no chat: os avatares, "Ana Lu, Brunão e
// mais 4 entraram" e um "Dar boas-vindas" para todo mundo; clicar nos nomes abre a lista. Uma entrada sozinha fica como
// sempre foi. Cada mensagem continua no seu elemento (data-mid): o resumo mora dentro da primeira e as outras só ficam
// escondidas, então pular para uma mensagem, apagar, cortar o histórico e "quem já viu" não mudam.
import { h, icon, avatar, stamp } from './util.js';
import { S, user, nameOf, roleColor, channelById, tryApi } from './state.js';

export const isJoin = (m) => m.type === 1 && m.content === 'entrou no servidor.';
const aberto = new Set(); // ids das mensagens dos grupos que a pessoa abriu (o chat pode ser redesenhado)
const MOSTRA = 3, MAX_CITA = 20; // avatares na linha; pessoas citadas num "boas-vindas"

// "Ana e Beto entraram", "Ana, Beto e Caio entraram", "Ana, Beto e mais 4 entraram"
function frase(ids, gid) {
  const nome = (id) => h('b', { style: { color: roleColor(gid, id) || 'var(--header)' } }, nameOf(id, gid));
  if (ids.length === 2) return [nome(ids[0]), ' e ', nome(ids[1]), ' entraram'];
  return [nome(ids[0]), ', ', nome(ids[1]), ' e ', ids.length === 3 ? nome(ids[2]) : h('b', { style: { color: 'var(--header)' } }, `mais ${ids.length - 2}`), ' entraram'];
}
const boasVindas = (cid, ids) => {
  const l = ids.filter((id) => id !== S.me.id).slice(0, MAX_CITA).map((id) => `<@${id}>`); if (!l.length) return null;
  return tryApi('POST', `/channels/${cid}/messages`, { content: `👋 Boas-vindas, ${l.length > 1 ? l.slice(0, -1).join(', ') + ' e ' + l.at(-1) : l[0]}!` });
};

function limpa(el) { el.classList.remove('jg-head', 'jg-in', 'open'); el.querySelector(':scope > .jg')?.remove(); }
function desenha(run) {
  run.forEach(limpa);
  const ids = [...new Set(run.map((el) => el._join.author_id))]; if (ids.length < 2) return;
  const first = run[0]._join, last = run.at(-1)._join, gid = channelById(first.channel_id)?.guild_id, open = run.some((el) => aberto.has(el._join.id));
  const names = h('button.jg-names', { type: 'button', 'aria-expanded': String(open), title: `${open ? 'Fechar a lista' : 'Ver quem entrou'} (${stamp(last.created_at)})`, onclick: () => {
    for (const el of run) open ? aberto.delete(el._join.id) : aberto.add(el._join.id);
    desenha(run); run[0].querySelector('.jg-names')?.focus();
  } }, h('span.jg-avs', ids.slice(0, MOSTRA).map((id) => avatar(user(id), 24, { status: false }))), h('span', frase(ids, gid)), icon('chevdown', 14));
  run[0].prepend(h('div.jg', h('span.arrow', icon('arrowr', 18)), names, h('button.btn.grey.wave', { type: 'button', onclick: () => boasVindas(first.channel_id, ids) }, icon('smile', 18), 'Dar boas-vindas')));
  run.forEach((el, i) => { el.classList.add(i ? 'jg-in' : 'jg-head'); el.classList.toggle('open', open); });
}
// passa pelas mensagens do chat (ou do pedaço que vai entrar nele) e junta as entradas seguidas. O separador de dia e o
// "Novas" separam os grupos; a fileira de "quem já viu" não
export function groupJoins(root) {
  let run = [];
  const flush = () => { const r = run; run = []; if (r.length > 1) desenha(r); else if (r.length && r[0].querySelector(':scope > .jg')) limpa(r[0]); };
  for (const el of [...root.children]) { if (el._join) run.push(el); else if (!el.classList.contains('seen-row')) flush(); }
  flush();
}
