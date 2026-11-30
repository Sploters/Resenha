// Pedir para entrar no servidor de um amigo (I14): a lista "Servidores dos seus amigos" no "Entrar com um convite" e o
// cartão do pedido na DM (Aceitar/Recusar para o amigo; "Pedido enviado" para quem pediu). Servidor: server/routes/invites.js.
import { h, icon, avatar, imgUrl, initials } from './util.js';
import { S, api, tryApi, toast } from './state.js';

const names = (fr, n) => { const a = fr.map(u => u.display_name); return n <= 1 ? `${a[0]} está aqui` : n === 2 ? `${a[0]} e ${a[1]} estão aqui` : `${a[0]} e mais ${n - 1} amigos estão aqui`; };
const gIcon = (g, size = 40) => (g.icon ? h('img.jr-gi', { src: imgUrl(g.icon, size * 2), alt: '', style: { width: size + 'px', height: size + 'px' } }) : h('div.jr-gi', { style: { width: size + 'px', height: size + 'px' } }, initials(g.name)));

// caixa no passo "Entrar com um convite": servidores dos amigos ou, sem amigos, adicionar um pelo nome de usuário
export function friendServersBox() {
  const box = h('div.jr-box', h('div.jr-h', 'Servidores dos seus amigos'), h('div.jr-load', 'Procurando…'));
  api('GET', '/join-requests/suggestions').then(r => draw(box, r)).catch(() => box.remove());
  return box;
}
function draw(box, r) {
  const list = r?.servers || [];
  if (!list.length) {
    const hasFriends = [...(S.rels?.values() || [])].some(x => x.type === 1);
    if (hasFriends) return box.replaceChildren(h('div.jr-h', 'Servidores dos seus amigos'), h('p.jr-empty', 'Seus amigos ainda não estão em nenhum servidor que aceite pedidos.'));
    const inp = h('input', { placeholder: 'Nome de usuário do seu amigo', autocomplete: 'off', spellcheck: 'false' });
    const add = h('button.btn.grey', { type: 'button', onclick: async () => { const v = inp.value.trim().replace(/^@/, ''); if (!v) return inp.focus(); add.disabled = true; const ok = await tryApi('POST', '/relationships', { username: v }); add.disabled = false; if (ok) { toast('Pedido de amizade enviado. Quando ele aceitar, os servidores dele aparecem aqui.'); inp.value = ''; } } }, 'Adicionar');
    return box.replaceChildren(h('div.jr-h', 'Ainda sem convite?'), h('p.jr-empty', 'Adicione seu amigo pelo nome de usuário. Depois que ele aceitar, você pode pedir para entrar no servidor dele por aqui.'), h('div.jr-add', inp, add));
  }
  box.replaceChildren(h('div.jr-h', 'Servidores dos seus amigos'), ...list.map(s => {
    const btn = s.pending ? h('button.btn.grey.sm', { type: 'button', disabled: true }, 'Pedido enviado')
      : s.can_ask ? h('button.btn.sm', { type: 'button', onclick: async () => {
        btn.disabled = true; const x = await tryApi('POST', `/guilds/${s.guild.id}/join-requests`, {});
        if (!x) { btn.disabled = false; return; }
        btn.textContent = 'Pedido enviado'; btn.className = 'btn grey sm'; toast(`Pedido enviado para ${x.request.to.display_name}. Quando aceitar, o servidor aparece na sua lista.`);
      } }, 'Pedir para entrar')
      : h('small.jr-no', { title: 'Nenhum amigo seu lá pode convidar' }, 'Só com convite');
    return h('div.jr-row', gIcon(s.guild), h('div.jr-t', h('b', s.guild.name), h('small', h('span.jr-av', s.friends.map(u => avatar(u, 16, { status: false }))), names(s.friends, s.friend_count) + ` · ${s.members} ${s.members === 1 ? 'membro' : 'membros'}`)), btn);
  }), r.left < 3 ? h('small.jr-left', r.left ? `Você ainda pode fazer ${r.left} ${r.left === 1 ? 'pedido' : 'pedidos'} hoje.` : 'Você já fez os 3 pedidos de hoje.') : null);
}

// ---------- cartão na DM ----------
const cache = new Map();
const fetchReq = (id) => { if (!cache.has(id)) cache.set(id, api('GET', `/join-requests/${encodeURIComponent(id)}?peek=1`).then(r => (r?.gone ? null : r.request)).catch(() => null)); return cache.get(id); };
export function joinReqCard(id) {
  const card = h('div.callcard.jrcard.loading', h('div.cch', icon('plus', 16), h('span', 'Pedido para entrar no servidor')), h('div.ccbody', h('b', 'Carregando…')));
  card.dataset.jr = id; fetchReq(id).then(r => paint(card, r));
  return card;
}
function paint(card, r) {
  card.className = 'callcard jrcard';
  const head = h('div.cch', icon('plus', 16), h('span', 'Pedido para entrar no servidor'));
  if (!r) return card.replaceChildren(head, h('div.ccbody', h('b', 'Pedido indisponível')));
  const mine = r.from.id === S.me.id, st = r.state, live = st === 'pending';
  const btns = [];
  if (live && !mine) {
    btns.push(h('button.btn.green', { onclick: async (e) => { e.currentTarget.disabled = true; const x = await tryApi('POST', `/join-requests/${r.id}/accept`); if (x) { cache.set(r.id, Promise.resolve(x.request)); paint(card, x.request); toast(`${x.request.from.display_name} entrou em ${x.request.guild.name}`); } else e.currentTarget.disabled = false; } }, 'Aceitar'));
    btns.push(h('button.btn.grey', { onclick: async () => { const x = await tryApi('POST', `/join-requests/${r.id}/decline`); if (x) { cache.set(r.id, Promise.resolve(x.request)); paint(card, x.request); } } }, 'Recusar'));
  }
  const status = mine ? (st === 'accepted' ? `${r.to.display_name} aceitou: você está no servidor` : st === 'expired' ? 'O pedido expirou' : 'Pedido enviado · aguardando')
    : st === 'accepted' ? `Você aceitou: ${r.from.display_name} entrou` : st === 'declined' ? 'Você recusou (ninguém foi avisado)' : st === 'expired' ? 'O pedido expirou' : `${r.from.display_name} quer entrar`;
  card.classList.toggle('done', !live); card.dataset.state = st;
  card.replaceChildren(head, h('div.ccbody', gIcon(r.guild, 36), h('div.ccwhere', h('b', r.guild.name), h('small', `${r.members} ${r.members === 1 ? 'membro' : 'membros'}`)), btns.length ? h('div.ccbtns', btns) : null), h('div.ccstate', status));
}
export function onJoinRequestUpdate(r) {
  cache.set(r.id, Promise.resolve(r));
  document.querySelectorAll(`.jrcard[data-jr="${r.id}"]`).forEach(c => paint(c, r));
  if (r.from.id === S.me.id && r.state === 'accepted') toast(`${r.to.display_name} aceitou: você entrou em ${r.guild.name}`);
}
