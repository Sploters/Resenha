// Início: Amigos e o painel Ativo agora.
import { h, icon, avatar, debounce, publicOrigin } from './util.js';
import { S, api, tryApi, canInvite, toast, desktop } from './state.js';
import { waUrl } from './whatsapp.js';
import { inviteFrom, acceptInvite, declineInvite } from './callinvite.js';
import { styleName } from './themes.js';
import { STATUS_TXT } from './card.js';
import { activityPanel, setAnOff, refreshFeedView, activityOf, gameIcon, titleEl, gameTitle, friendRoom, myVoiceRoom, enterRoom } from './activity.js';
import { chName } from './chnames.js';
import { viewTransition, stagger } from './motion.js';
import { $ } from './gateway.js';
import { topTabs } from './gamestabs.js';
import { openDM, friendMenu, removeFriend } from './usermenu.js';
import { rowKeys } from './side.js';
// =============== Início / amigos ===============
// painel "Ativo agora": amigos online, com servidor e sala de voz quando estão numa chamada
// painel "Ativo agora" (à direita dos Amigos): o que os amigos fazem agora + destaques da semana (public/activity.js)
let homeTimer = null;
export function renderActiveNow() {
  // a lista de Amigos também mostra o jogo e a sala de cada um: redesenha junto (agrupado: várias mudanças, 1 desenho)
  if (S.redrawHome) { clearTimeout(homeTimer); homeTimer = setTimeout(() => S.redrawHome?.(), 120); }
  const box = document.getElementById('active-now'); if (!box) return;
  if (box.querySelector('#actfeed')) return refreshFeedView(); // já montado: só redesenha (presença/voz mudaram)
  activityPanel(box);
}
// lista de amigos única, separada como a lista de membros: Pedidos, Online e Offline, cada grupo recolhível (fica salvo)
// o seu nome de usuário com "Copiar": é o que o amigo precisa digitar para te adicionar
function myNameChip() {
  const b = h('button.nf-copy', { type: 'button', onclick: () => { (navigator.clipboard?.writeText(S.me.username) || Promise.reject()).then(() => { b.textContent = 'Copiado'; b.classList.add('ok'); setTimeout(() => { b.textContent = 'Copiar'; b.classList.remove('ok'); }, 1600); }, () => { }); } }, 'Copiar');
  return h('span.nf-chip', h('span.nf-at', '@' + S.me.username), b);
}
// "Chame a turma": o link de convite do primeiro servidor em que a pessoa pode convidar (o servidor reaproveita o convite
// que ainda vale, como em "Convidar pessoas"); sem servidor, o endereço do Resenha com o nome de usuário para adicionar
async function turmaLink() {
  const origin = publicOrigin().replace(/\/+$/, ''), g = [...S.guilds.values()].find(x => canInvite(x));
  if (!g) return { link: origin, text: `Bora pro Resenha? Cria sua conta e me adiciona: @${S.me.username} · ${origin}` };
  const r = await api('POST', `/guilds/${g.id}/invites`, {}), link = `${origin}/invite/${encodeURIComponent(r.code)}`;
  return { link, text: `Bora pro Resenha? Entra no ${g.name} por aqui e me adiciona (@${S.me.username}): ${link}` };
}
async function turmaWhatsApp() {
  const tab = desktop ? null : window.open('', '_blank'); // aberta já no clique: depois da rede o bloqueador de janelas barra
  try {
    const url = waUrl((await turmaLink()).text);
    if (tab) { try { tab.opener = null; } catch { /* outra origem */ } tab.location.href = url; } else window.open(url, '_blank');
  } catch (e) { tab?.close(); toast(e.message, true); }
}
async function turmaCopy() {
  try { await navigator.clipboard.writeText((await turmaLink()).link); toast('Link de convite copiado: mande para a sua turma'); } catch (e) { toast(e?.message || 'Não deu para copiar o link', true); }
}
// ninguém na lista ainda (nem pedido): um convite só, com os caminhos (chamar a turma pelo WhatsApp ou pelo link, procurar o
// amigo ou passar o seu nome)
function noFriends(add) {
  return h('div.nofriends',
    h('div.nf-art', icon('users', 34)),
    h('h2', 'Adicione seus amigos'),
    h('p', 'Chame a turma pelo WhatsApp ou mande o link de convite. Também dá para procurar o nome de usuário do seu amigo ou mandar o seu para ele.'),
    h('div.nf-share',
      h('button.btn.nf-add.nf-wa', { type: 'button', onclick: turmaWhatsApp }, icon('whatsapp', 16), 'Chamar no WhatsApp'),
      h('button.btn.grey.nf-add.nf-link', { type: 'button', onclick: turmaCopy }, icon('link', 16), 'Copiar link de convite')),
    h('button.btn.grey.nf-add', { type: 'button', onclick: add }, icon('plus', 16), 'Adicionar pelo nome'),
    h('div.nf-mine', h('span', 'Seu nome de usuário'), myNameChip()));
}
const friendCol = (() => { try { return JSON.parse(localStorage.getItem('lc_fcol') || '{}'); } catch { return {}; } })();
// teclado na lista de amigos, como na de conversas: uma parada só do Tab, ↑ e ↓ andam, Enter abre e a tecla Menu (ou Shift+F10)
// abre o menu da pessoa. frowTab: a linha em que o Tab para (a última usada, ou a primeira)
let frowTab = null;
export function renderHome(main) {
  if (S.view.tab !== 'add') S.view.tab = 'list'; // Online e Todos viraram uma lista só; bloqueados: Privacidade e segurança; a atividade virou o painel "Ativo agora"
  const tab = S.view.tab, rels = [...S.rels.values()], reqs = rels.filter(r => r.type === 3).length;
  const q = h('input.fsearch', { placeholder: 'Buscar', oninput: debounce(() => draw(), 120) });
  const ORD = { online: 0, idle: 1, dnd: 2, invisible: 3, offline: 4 };
  const pane = h('div.pane');
  const draw = () => {
    const act = document.activeElement, back = act?.matches?.('.frow') && pane.contains(act) ? act.dataset.uid : null; // a linha com o foco continua com ele
    const typing = act === q, sel = typing && [q.selectionStart, q.selectionEnd];
    pane.replaceChildren(); if (typing) queueMicrotask(() => { q.focus(); q.setSelectionRange(...sel); }); // redesenho por presença não tira o foco da busca
    if (tab === 'add') {
      const inp = h('input', { placeholder: 'Digite o nome de usuário exato', onkeydown: (e) => e.key === 'Enter' && send() }), msg = h('div', { style: { marginTop: '8px', fontSize: '14px' } });
      const send = async () => { try { await api('POST', '/relationships', { username: inp.value }); msg.style.color = 'var(--green)'; msg.textContent = `Pedido de amizade enviado para ${inp.value}.`; inp.value = ''; } catch (e) { msg.style.color = 'var(--red-txt)'; msg.textContent = e.message; } };
      return pane.append(h('h2', { style: { margin: '0 0 4px', color: 'var(--header)', fontSize: '16px' } }, 'Adicionar amigo'), h('p', { style: { color: 'var(--text-muted)', margin: '0 0 16px' } }, 'Você pode adicionar amigos pelo nome de usuário.'), h('div.addf', inp, h('button.btn', { onclick: send }, 'Enviar pedido')), msg,
        h('div.nf-mine.nf-inline', h('span', 'Ou passe o seu para eles:'), myNameChip()));
    }
    const t = q.value.trim().toLowerCase();
    const st = (r) => S.users.get(r.user.id)?.status || 'offline';
    const list = rels.filter(r => (r.type === 1 || r.type === 3 || r.type === 4) && (!t || r.user.username.toLowerCase().includes(t) || (r.user.display_name || '').toLowerCase().includes(t)));
    const nm = (r) => (r.user.display_name || r.user.username).toLowerCase();
    const busy = (r) => (activityOf(r.user.id) ? 2 : 0) + (friendRoom(r.user.id) ? 1 : 0); // jogando / em chamada primeiro: é com quem dá para jogar agora
    // pedidos (recebidos antes dos enviados), online (quem chamou você para a sala dele primeiro, depois pelo status) e offline
    const groups = [
      ['req', 'Pedidos', list.filter(r => r.type !== 1).sort((a, b) => (a.type - b.type) || nm(a).localeCompare(nm(b)))],
      ['online', 'Online', list.filter(r => r.type === 1 && (st(r) !== 'offline' || inviteFrom(r.user.id))).sort((a, b) => (!!inviteFrom(b.user.id) - !!inviteFrom(a.user.id)) || (busy(b) - busy(a)) || (ORD[st(a)] - ORD[st(b)]) || nm(a).localeCompare(nm(b)))],
      ['offline', 'Offline', list.filter(r => r.type === 1 && st(r) === 'offline' && !inviteFrom(r.user.id)).sort((a, b) => nm(a).localeCompare(nm(b)))],
    ].filter(([, , l]) => l.length);
    const isCol = (k) => !t && !!friendCol[k]; // buscando: tudo aberto
    const toggle = (k) => { friendCol[k] = !isCol(k); try { localStorage.setItem('lc_fcol', JSON.stringify(friendCol)); } catch { } draw(); };
    // ninguém na lista ainda: o convite no lugar da busca (não há o que buscar)
    if (!list.length && !t && !rels.some(r => r.type === 1 || r.type === 3 || r.type === 4)) return pane.append(noFriends(() => { S.view.tab = 'add'; viewTransition(() => renderHome(main)); }));
    pane.append(h('div.fctl', q));
    if (!list.length) return pane.append(h('div.empty', { style: { marginTop: '60px' } }, h('div.empty-ic', icon('moon', 48)), h('p', t ? 'Ninguém com esse nome.' : 'Ninguém por aqui ainda. Que tal adicionar um amigo?')));
    const vis = groups.flatMap(([k, , l]) => (isCol(k) ? [] : l.map(r => r.user.id))); if (!vis.includes(frowTab)) frowTab = vis[0];
    for (const [k, name, l] of groups) {
      const c = isCol(k);
      pane.append(h('button.mgroup.fgroup' + (c ? '.col' : ''), { type: 'button', 'aria-expanded': String(!c), title: c ? 'Mostrar' : 'Recolher', onclick: () => toggle(k) },
        icon('caret', 12), h('span.mg-name', name), h('span.mg-n', l.length),
        c && h('span.mg-faces', l.slice(0, 4).map(r => avatar(S.users.get(r.user.id) || r.user, 18, { ring: 'var(--bg-pri)', status: false })))));
      if (!c) for (const r of l) friendRow(r);
    }
    if (back) pane.querySelector(`.frow[data-uid="${CSS.escape(back)}"]`)?.focus({ preventScroll: true });
  };
  const friendRow = (r) => {
    const u = S.users.get(r.user.id) || r.user;
    const btn = (ic, title, fn, cls = '') => h('button.circle' + cls, { title, onclick: (e) => { e.stopPropagation(); fn(); } }, icon(ic, 20));
    const inv = r.type === 1 && inviteFrom(u.id); // chamou você para a sala dele (convite ainda valendo)
    // o que o amigo está fazendo agora, como no Discord ("Jogando X"), e a sala em que está, com Entrar (servidor, não DM)
    const a = r.type === 1 && activityOf(u.id), room = r.type === 1 && friendRoom(u.id), join = !inv && room?.g && myVoiceRoom() !== room.ch.id;
    const live = (a || room) && h('span.f-live', a && h('span.f-play', { title: 'Jogando ' + gameTitle(a) }, gameIcon(a, 16), 'Jogando ', titleEl(a, 'b')),
      room && h('span.f-room' + (a ? '' : '.solo'), icon('voice', 14), h('span', room.g ? `${chName(room.ch)} · ${room.g.name}` : 'Em uma ligação privada')));
    pane.append(h('div.frow' + (r.type === 3 ? '.req' : inv ? '.inv' : ''), { 'data-uid': u.id, onclick: () => openDM(u.id), oncontextmenu: (e) => friendMenu(e, u.id), role: 'link', tabIndex: u.id === frowTab ? 0 : -1, 'aria-haspopup': 'menu', onkeydown: rowKeys('#home .frow'), onfocus: () => { frowTab = u.id; } }, avatar(u, 36, { ring: 'var(--bg-pri)' }),
      h('div.fn', h('div.fn-top', styleName(h('b', u.display_name), u.name_style), r.type === 3 && h('span.ftag.req', icon('users', 12), 'Pedido de amizade'),
        inv && h('span.ftag.inv', { title: `${inv.channel.name} · ${inv.guild.name}` }, icon('voice', 12), 'Chamou você')),
        h('small', inv ? `Chamou você para ${inv.channel.name} · ${inv.guild.name}` : r.type === 3 ? 'Quer ser seu amigo' : r.type === 4 ? 'Pedido de amizade enviado' : r.type === 2 ? 'Bloqueado' : live || (u.custom_status || STATUS_TXT[u.status]))),
      join && h('button.btn.green.join.sm.f-join', { title: `Entrar em ${chName(room.ch)} (${room.g.name})`, onclick: (e) => { e.stopPropagation(); enterRoom(room); } }, icon('voice', 14), h('span.f-join-t', 'Entrar')),
      inv && h('button.btn.green.join.sm.f-join', { title: 'Entrar na chamada', onclick: (e) => { e.stopPropagation(); return acceptInvite(inv.id); } }, icon('voice', 14), h('span.f-join-t', 'Entrar')),
      inv && btn('x', 'Recusar convite', () => declineInvite(inv.id), '.no'),
      r.type === 1 && btn('circlebalao', 'Mensagem', () => openDM(u.id)),
      r.type === 3 && btn('check', 'Aceitar', () => tryApi('PUT', `/relationships/${u.id}`, {}), '.ok'),
      (r.type === 3 || r.type === 4 || r.type === 2 || (r.type === 1 && !inv)) && btn('x', r.type === 1 ? 'Remover' : r.type === 2 ? 'Desbloquear' : 'Ignorar', () => (r.type === 1 ? removeFriend(u.id) : tryApi('DELETE', `/relationships/${u.id}`)), '.no')));
  };
  main.replaceChildren(h('div#home' + (S.prefs.anOff ? '.an-off' : ''),
    // abas da tela inicial: Amigos | Jogar | Descobrir (gamestabs.js); "Adicionar amigo" ao lado
    h('div#topbar', h('button.ibtn.menu-btn', { 'aria-label': 'Menu', title: 'Menu', onclick: () => $('#app').classList.toggle('nav-open') }, icon('more')),
      topTabs('friends', () => { if (S.view.tab === 'add') { S.view.tab = 'list'; viewTransition(() => renderHome(main)); } }), h('div.mtab-sep'),
      h('div.tabs',
        h('div.tab.green' + (tab === 'add' ? '.active' : ''), { onclick: () => { if (S.view.tab === 'add') return; S.view.tab = 'add'; viewTransition(() => renderHome(main)); } }, icon('plus', 18), 'Adicionar amigo',
          reqs > 0 && h('span.tab-badge', { title: `${reqs} pedido${reqs > 1 ? 's' : ''} de amizade` }, reqs > 99 ? '99+' : reqs))),
      // janela estreita: o painel "Ativo agora" não cabe ao lado e abre como gaveta por este botão
      // coluna oculta (⋯ → Ocultar o Ativo agora): o mesmo botão traz ela de volta
      h('button.ibtn.an-toggle', { title: 'Ativo agora', onclick: () => { const hm = $('#home'); if (hm.classList.contains('an-off') && matchMedia('(min-width: 1101px)').matches) setAnOff(false); else hm.classList.toggle('an-open'); } }, icon('gamepad', 22))),
    h('div#homebody', pane, h('aside#active-now'), h('div.an-scrim', { onclick: () => $('#home').classList.remove('an-open') }))));
  S.redrawHome = draw; draw(); renderActiveNow();
  if (S.staggerNext) { S.staggerNext = false; stagger(pane); } // só ao chegar na tela/trocar de aba (não nos redesenhos por eventos)
}
