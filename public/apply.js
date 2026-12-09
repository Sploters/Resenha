// "Pedir para entrar" (Config. do servidor › Acesso; server/routes/invites.js): o formulário de quem pede, os próprios
// pedidos (ver e retirar), a revisão (Aprovar, Recusar, Conversar) com o aviso na lista de membros e os avisos de resultado
import { h, icon, avatar, imgUrl } from './util.js';
import { S, api, tryApi, guild, can, PERM, toast, modal, confirmBox } from './state.js';

const A_LEN = 500;
const day = (t) => (t ? new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/\./g, '') : '—');
const gIcon = (g, size = 40) => (g?.icon ? h('img.apl-gicon', { src: imgUrl(g.icon, 96), alt: '', width: size, height: size }) : h('div.apl-gicon', (g?.name || '?').slice(0, 2).toUpperCase()));
const STATE = { pending: 'Esperando resposta', approved: 'Aprovado', rejected: 'Recusado', withdrawn: 'Retirado', expired: 'Expirado' };
const answersEl = (list, deleted) => (deleted ? h('p.apl-note', 'As respostas foram apagadas (30 dias depois da decisão).')
  : list?.length ? h('dl.apl-qa', list.flatMap(x => [h('dt', x.q), h('dd', x.a)])) : h('p.apl-note', 'Sem perguntas.'));

// ---------- quem pede ----------
// info: { code, guild, questions, pending } (POST /invites/:code no modo "Pedir para entrar")
export function applyForm(info) {
  if (info.pending) return myApplication(info.pending);
  const g = info.guild, qs = info.questions || [];
  const fields = qs.map((q, i) => {
    const ta = h('textarea.apl-a', { maxLength: A_LEN, rows: 3, 'data-i': String(i), 'aria-label': q }), n = h('small.apl-n', `0/${A_LEN}`);
    ta.oninput = () => { n.textContent = `${ta.value.length}/${A_LEN}`; };
    return { ta, el: h('label.apl-q', h('b', q), ta, n) };
  });
  const body = h('div.apl', h('div.apl-head', gIcon(g, 48), h('div', h('b', g.name), h('small', 'Este servidor aprova quem entra. Responda e envie o pedido; quem cuida do servidor responde por aqui.'))),
    fields.length ? fields.map(f => f.el) : h('p.apl-note', 'Não há perguntas: é só enviar o pedido.'),
    h('p.apl-note', 'Até alguém aprovar, você não vê os canais nem as mensagens do servidor.'));
  const dlg = modal('Pedir para entrar', null, body, [{ label: 'Cancelar', cls: 'link' }, {
    label: 'Enviar pedido', cls: 'green', keep: true, fn: async () => {
      const answers = fields.map(f => f.ta.value.trim()), empty = fields.find(f => !f.ta.value.trim());
      if (empty) { toast('Responda todas as perguntas', true); empty.ta.focus(); return false; }
      const r = await tryApi('POST', `/guilds/${g.id}/applications`, { code: info.code, answers }); if (!r) return false;
      dlg.close(); toast('Pedido enviado!'); myApplication(r.application);
      return false;
    },
  }], { width: 'min(520px, 94vw)' });
}
// um pedido meu: situação, respostas e "Retirar pedido" (pendente)
export function myApplication(a) {
  const pend = a.state === 'pending';
  const body = h('div.apl', h('div.apl-head', gIcon(a.guild, 48), h('div', h('b', a.guild.name), h('small', `Pedido de ${day(a.created_at)} · `, h('span.apl-st.' + a.state, STATE[a.state] || a.state)))),
    pend && h('p.apl-note', 'Você recebe um aviso quando responderem. Não dá para editar: retire e mande outro, se precisar.'),
    answersEl(a.answers, a.answers_deleted));
  modal('Seu pedido para entrar', null, body, [{ label: 'Fechar', cls: pend ? 'link' : '' }, pend && {
    label: 'Retirar pedido', cls: 'red', fn: async () => {
      if (!await confirmBox('Retirar pedido', `Retirar o pedido para entrar em ${a.guild.name}?`, 'Retirar')) return false;
      if (await tryApi('DELETE', `/applications/${a.id}`)) toast('Pedido retirado');
    },
  }].filter(Boolean), { width: 'min(520px, 94vw)' });
}
// "Entrar em um servidor": os meus pedidos esperando resposta
export function myApplicationsBox() {
  const box = h('div.apl-mine');
  api('GET', '/applications').then(list => {
    const pend = (list || []).filter(a => a.state === 'pending'); if (!pend.length || !box.isConnected) return;
    box.replaceChildren(h('label.f', 'Seus pedidos esperando resposta'), ...pend.map(a => h('button.apl-row', { type: 'button', onclick: () => myApplication(a) },
      gIcon(a.guild, 32), h('span', h('b', a.guild.name), h('small', `Pedido de ${day(a.created_at)}`)), icon('chevr', 16))));
  }).catch(() => { });
  return box;
}

// ---------- quem revisa (dono, Gerenciar servidor e Expulsar) ----------
const counts = new Map(); // gid -> número de pedidos esperando (null = buscando)
export const canReview = (gid) => can(gid, PERM.MANAGE_GUILD) || can(gid, PERM.KICK);
// aviso no topo da lista de membros: "N pedidos para entrar"
export function appBadge(g, redraw) {
  if (!g || !canReview(g.id)) return null;
  if (!counts.has(g.id)) { counts.set(g.id, null); api('GET', `/guilds/${g.id}/applications?count=1`).then(r => { counts.set(g.id, r.count || 0); redraw(); }).catch(() => counts.set(g.id, 0)); }
  const n = counts.get(g.id); if (!n) return null;
  return h('button.mem-apps', { type: 'button', onclick: () => reviewModal(g.id) }, icon('invite', 16), h('span', `${n} ${n === 1 ? 'pedido' : 'pedidos'} para entrar`), h('b.mem-apps-n', String(n)));
}
export function onAppCount(d) {
  counts.set(d.guild_id, d.count);
  import('./members.js').then(m => m.renderMembers());
  document.querySelectorAll(`.apl-review[data-gid="${d.guild_id}"]`).forEach(el => el._refresh?.());
}
export async function reviewModal(gid) {
  const g = guild(gid), list = h('div.apl-list', h('p.apl-note', 'Carregando…'));
  const box = h('div.apl-review', { 'data-gid': gid }, list);
  const draw = async () => {
    const r = await tryApi('GET', `/guilds/${gid}/applications`); if (!r || !box.isConnected) return;
    counts.set(gid, r.count);
    if (!r.applications.length) return list.replaceChildren(h('p.apl-note', 'Nenhum pedido esperando resposta.'));
    list.replaceChildren(...r.applications.map(a => {
      const act = (path, label, cls, after) => h('button.btn.sm' + (cls ? '.' + cls : ''), { type: 'button', 'data-k': path, onclick: async (e) => {
        e.currentTarget.disabled = true; const res = await tryApi('POST', `/applications/${a.id}/${path}`); if (!res) { e.currentTarget.disabled = false; return; }
        after(res);
      } }, label);
      return h('div.apl-card', { 'data-id': a.id },
        h('div.apl-who', avatar(a.user, 40), h('div', h('b', a.user.display_name || a.user.username), h('small', '@' + a.user.username)),
          h('div.apl-dates', h('small', `Conta criada em ${day(a.account_created_at)}`), h('small', `Pediu em ${day(a.created_at)}`))),
        answersEl(a.answers, a.answers_deleted),
        h('div.apl-acts',
          act('approve', 'Aprovar', 'green', () => { toast(`${a.user.display_name || a.user.username} entrou no servidor`); draw(); }),
          act('reject', 'Recusar', 'red', () => { toast('Pedido recusado'); draw(); }),
          act('dm', 'Conversar', 'grey', (res) => { S.dms.set(res.dm.id, res.dm); box.closest('.backdrop')?.remove(); import('./nav.js').then(m => m.go('@me', res.dm.id)); })));
    }));
  };
  box._refresh = draw;
  modal(`Pedidos para entrar${g ? ' em ' + g.name : ''}`, 'Quem pediu não vê nada do servidor até ser aprovado. Aprovado, entra e ainda passa pelas regras da Boas-vindas, se houver.', box, [{ label: 'Fechar' }], { width: 'min(640px, 96vw)' });
  draw();
}

// ---------- avisos (resultado do pedido; pedido antigo expirado) ----------
const NOTICE = {
  application_approved: (d) => ['Pedido aprovado', `Seu pedido para entrar em ${d.guild?.name || 'um servidor'} foi aprovado. O servidor já aparece na sua lista.`],
  application_rejected: (d) => ['Pedido recusado', `Seu pedido para entrar em ${d.guild?.name || 'um servidor'} foi recusado. Você pode pedir de novo depois de 24 horas.`],
  join_mode_changed: (d) => ['Pedido expirado', `${d.guild?.name || 'Um servidor'} mudou a forma de entrada, e o seu pedido para entrar expirou. Para entrar, peça um convite a alguém de lá.`],
};
const shown = new Set();
function showNotices(list) {
  const fresh = list.filter(n => NOTICE[n.kind] && !shown.has(n.id)); if (!fresh.length) return;
  fresh.forEach(n => shown.add(n.id));
  const items = fresh.map(n => { const [t, txt] = NOTICE[n.kind](n.data || {}); return h('div.apl-notice', gIcon(n.data?.guild, 40), h('div', h('b', t), h('p', txt))); });
  const ids = fresh.map(n => n.id), seen = () => { api('POST', '/notices/seen', { ids }).catch(() => { }); };
  modal(fresh.length > 1 ? 'Avisos' : NOTICE[fresh[0].kind](fresh[0].data || {})[0], null, h('div.apl-notices', items), [{ label: 'Entendi', fn: seen }], { sticky: true });
}
export const checkNotices = () => api('GET', '/notices').then(showNotices).catch(() => { });
export const onNotice = (n) => showNotices([n]);
export function onAppUpdate(a) { // um pedido meu mudou (retirado aqui ou em outra aba; aprovado/recusado chega também como aviso)
  document.querySelectorAll('.apl-mine').forEach(b => b.replaceWith(myApplicationsBox()));
}
