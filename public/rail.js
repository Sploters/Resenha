// Trilho de servidores (barra da esquerda): servidores, conversas fixadas, cartão de quem está em call, menu do
// servidor, convidar e criar/entrar em servidor.
import { lazy } from './lazy.js';
import { openMyMessages } from './mymessages.js';
import { h, icon, avatar, debounce, imgUrl, publicOrigin } from './util.js';
import { INV_DEFAULT, invPickers, invLinkText } from './invopts.js';
import { S, api, tryApi, user, member, channelById, nameOf, can, canInvite, PERM, dmPeer, toast, modal, confirmBox, promptBox, menu, savePrefs, chVisible, serverMuted, MUTE_TIMES, muteValue, notifPolicy, alertAllowed } from './state.js';
import { chName } from './chnames.js';
import { myApplicationsBox } from './apply.js';
import { sortable, reordering } from './reorder.js';
import { setLfgGuild } from './lfg.js';
import { track, flow } from './ux.js';
import { arrivalStep, inviteErrKind } from './chegada.js';
import { isRepMod, repModal, auditModal } from './mod.js';
import { voice, $, deferRender, logout } from './gateway.js';
import { ack } from './unread.js';
import { openSettings, go } from './nav.js';
import { sideHidden, gFlyHide, gFlyCancel } from './gsearch.js';
import { renderSide } from './side.js';
import { favList, openFavs } from './favs.js';
import { channelModal, muteHint } from './chmenu.js';
import { profile, pinnedDMs, dmWith, ensureDM, initialsOf, openDM, userMenu } from './usermenu.js';
import { jumpTo } from './msgactions.js';
import { notifCard, inboxBadge, showInbox } from './inbox.js';
import { initFolders, folder, inAnyFolder, folderRailItem, moveMenuItems, refreshFolder, closeFolder, canJoin, join } from './gfolders.js';
import { isPhone } from './phone.js';
// boca da logo na posição da Resenha-Rounded.png (vb = o círculo inteiro): desce e vai à direita, já inclinada
const logoMark = () => { const s = icon('resenha'); s.style.width = s.style.height = '100%'; return s; };
const myClipsMod = lazy('myclips', () => import('./myclips.js')); // carregado só quando usado (lazy.js)
const discordImpMod = lazy('discordimport', () => import('./discordimport.js')); // carregado só quando usado (lazy.js)
initFolders({ change: () => { renderRail(); refreshFolder(); }, go: (gid) => { gFlyHide(); S.favMode = false; go(gid); } });
// ---------- trilho de servidores ----------
// ---------- quem mandou mensagem (pedido do usuário, 06/12; comportamento aprovado pelo CMO) ----------
// Mensagem direta não lida: um avatar por pessoa logo abaixo do botão de mensagens, a mais recente em cima, com o número;
// até 3 e depois "+N" (abre as conversas). Menção direta ou resposta num canal: o avatar de quem mandou, preso ao ícone do
// servidor (até 3; clicar abre o canal). Some ao ler. A mensagem comum de canal fica só no marcador do servidor.
// Conversa, canal ou servidor silenciado e Não perturbe (e o modo foco, para servidores): sem avatar, fica só o número
const newer = (a, b) => (b.length - a.length) || (b > a ? 1 : b < a ? -1 : 0); // ids numéricos em texto: mais novo primeiro
export function unreadDMs() {
  if (!alertAllowed('dm')) return [];
  const pinned = new Set(pinnedDMs()), quiet = (d) => { const p = notifPolicy(d); return p.muted || p.level === 'none'; };
  return [...S.dms.values()].filter(d => S.unread[d.id]?.count && S.view.cid !== d.id && dmPeer(d) && !pinned.has(dmPeer(d).id) && !quiet(d))
    .sort((a, b) => newer(String(S.unread[a.id].last_id || ''), String(S.unread[b.id].last_id || '')));
}
function dmAvatars(wrap, badge) {
  const list = unreadDMs(), rest = list.length - 3;
  return [...list.slice(0, 3).map(dm => { const u = user(dmPeer(dm).id), n = S.unread[dm.id].count;
    return wrap('.raildm.dmnew', `${u.display_name}: ${n > 99 ? '99+' : n} ${n > 1 ? 'mensagens novas' : 'mensagem nova'}`, h('div.rail-item', { role: 'button', 'aria-label': `Abrir a conversa com ${u.display_name}`, onclick: () => go('@me', dm.id), oncontextmenu: (e) => userMenu(e, u.id) }, u.avatar ? h('img', { src: imgUrl(u.avatar, 48, true), alt: '', draggable: 'false' }) : initialsOf(u.display_name)), badge(n)); }),
    rest > 0 && wrap('.dmmore', `Mais ${rest} ${rest > 1 ? 'conversas' : 'conversa'} com mensagens novas`, h('div.rail-item.rail-tool', { role: 'button', 'aria-label': `Mais ${rest} conversas com mensagens novas`, onclick: () => openMeSection() }, '+' + rest))];
}
function mentioners(g) {
  if (!alertAllowed('server') || serverMuted(g.id)) return null;
  const chs = g.channels.filter(c => S.mentionFrom?.[c.id]?.length && !notifPolicy(c).muted && notifPolicy(c).level !== 'none')
    .sort((a, b) => newer(String(S.unread[a.id]?.last_id || ''), String(S.unread[b.id]?.last_id || '')));
  const ids = [...new Set(chs.flatMap(c => S.mentionFrom[c.id]))].slice(0, 3);
  return ids.length ? { ids, cid: chs[0].id } : null;
}
const mentionAvatars = (g) => { const m = mentioners(g); if (!m) return null; const names = m.ids.map(id => nameOf(id, g.id)).join(', ');
  return h('button.rail-ments', { type: 'button', title: `${names} mencionou você em ${g.name}`, 'aria-label': `${names} mencionou você em ${g.name}: abrir`, onclick: (e) => { e.stopPropagation(); gFlyHide(); S.favMode = false; go(g.id, m.cid); } }, avStack(m.ids.map(id => user(id)), 18)); };
function guildUnread(g) { return g.channels.some(c => S.unread[c.id]); }
function guildMentions(g) { return g.channels.reduce((n, c) => n + (S.mentions[c.id] || 0), 0); }
export function renderRail() {
  if (deferRender(renderRail)) return; // vários eventos seguidos: um redesenho só no próximo quadro
  const rail = $('#rail'); if (!rail) return;
  if (reordering()) return; // arrastando um item: redesenha ao soltar
  document.getElementById('vcard')?.remove();
  const dmMentions = [...S.dms.keys()].reduce((n, id) => n + (S.mentions[id] || 0), 0);
  const pending = [...S.rels.values()].filter(r => r.type === 3).length;
  const wrap = (cls, tip, el, extra, id) => h('div.rail-wrap' + cls, { 'data-tip': tip, 'data-id': id || null }, el, extra);
  const badge = (n) => n > 0 ? h('div.badge', n > 99 ? '99+' : n) : null;
  // um botão só para a tela inicial (Amigos, Jogar e Descobrir em abas no topo, conversas na lista ao lado): a barra
  // fica para os servidores e as conversas fixadas
  // numa conversa (ou nos arquivos dela) o destaque fica só na própria conversa: o botão leva para os Amigos
  const meView = S.view.gid === '@me' && !S.favMode && S.view.kind !== 'dm' && !(S.view.kind === 'files' && S.view.dm);
  rail.replaceChildren(
    wrap('.rail-fly.rail-msgs' + (meView ? '.active' : ''), 'Resenha', h('div.rail-item.rail-tool.rail-logo', { role: 'button', 'aria-label': 'Resenha', onclick: () => openMeSection(), style: { fontSize: '0' } }, logoMark()), badge(dmMentions + pending)),
    ...dmAvatars(wrap, badge),
    // canais favoritos (de qualquer servidor, juntos): aparece quando há pelo menos um
    favList().length > 0 && wrap('.rail-fly' + (S.favMode ? '.active' : '') + (!S.favMode && favList().some(f => S.unread[f.c]) ? '.unread' : ''), 'Canais favoritos',
      h('div.rail-item.rail-tool.fav-btn', { onclick: () => openFavs(), style: { fontSize: '0' } }, icon('star', 24)), badge(favList().reduce((n, f) => n + (S.mentions[f.c] || 0), 0))),
    // conversas fixadas: acesso rápido na barra
    ...pinnedDMs().map(uid => dmWith(uid)).filter(Boolean).map(dm => { const u = user(dmPeer(dm).id);
      return wrap('.raildm' + (S.view.cid === dm.id ? '.active' : '') + (S.unread[dm.id] && S.view.cid !== dm.id ? '.unread' : ''), u.display_name, h('div.rail-item', { onclick: () => go('@me', dm.id), oncontextmenu: (e) => userMenu(e, u.id) }, u.avatar ? h('img', { src: imgUrl(u.avatar, 48, true), alt: '', draggable: 'false' }) : initialsOf(u.display_name)), [h('div.rd-st.status.s-' + (u.status || 'offline')), badge(S.mentions[dm.id] || 0)], u.id); }),
    h('div.sep'),
    ...railGuilds().map(g => {
      if (g.folder) return folderRailItem(g.folder, { wrap, badge, activeGid: S.favMode ? null : S.view.gid });
      const rooms = voiceRooms(g);
      const w = wrap('.railg' + (S.view.gid === g.id && !S.favMode ? '.active' : '') + (guildUnread(g) && S.view.gid !== g.id ? '.unread' : ''), rooms.length ? null : g.name,
        h('div.rail-item', { 'data-fly': 'g', 'data-gid': g.id, onclick: () => { gFlyHide(); S.favMode = false; go(g.id); }, oncontextmenu: (e) => { gFlyCancel(); guildMenu(e, g); } }, g.icon ? h('img', { src: imgUrl(g.icon, 48), alt: '', draggable: 'false' }) : g.name.split(/\s+/).map(w => w[0]).join('').slice(0, 3)),
        [badge(guildMentions(g)) || (rooms.length ? h('div.vbadge', { title: '' }, icon('voice', 12)) : null), mentionAvatars(g)], g.id);
      if (rooms.length) { w.onmouseenter = () => { if (!sideHidden()) voiceCard(w, g); }; w.onmouseleave = () => document.getElementById('vcard')?.remove(); }
      return w;
    }),
    wrap('', S.guilds.size ? 'Adicionar um servidor' : 'Criar ou entrar num servidor', h('div.rail-item.add', { role: 'button', 'aria-label': 'Adicionar um servidor', onclick: () => addServerModal(), style: { fontSize: '0' } }, icon('plus', 24))),
    // os seus clipes (guardados neste aparelho): página em tela cheia (myclips.js)
    wrap('.rail-clips', 'Seus clipes', h('div.rail-item.rail-tool.clips-btn', { role: 'button', 'aria-label': 'Seus clipes', onclick: () => myClipsMod.call('openMyClips'), style: { fontSize: '0' } }, icon('clip', 24))),
    // caixa de entrada: no pé da barra, logo acima do seu perfil
    wrap('.rail-inbox', 'Caixa de entrada', h('div.rail-item.rail-tool.inbox-btn', { onclick: (e) => showInbox(e), style: { fontSize: '0' } }, icon('inboxfill', 24), inboxBadge())));
  document.dispatchEvent(new Event('lc-rail')); // celular: avatares na aba Amigos (mobile.js)
}
// ordem dos servidores na barra: a que você arrastou (fica na conta); servidores novos vão para o fim. Pastas (gfolders.js)
// entram na mesma ordem como 'f:<id>' ({ folder }); servidores dentro de uma pasta não aparecem soltos
function railGuilds() {
  const order = S.prefs.guildOrder || [], at = (id) => { const i = order.indexOf(id); return i < 0 ? Infinity : i; };
  const tops = (Array.isArray(S.prefs.gfolders) ? S.prefs.gfolders : []).filter(f => !f.parent || !folder(f.parent)).map(f => ({ id: 'f:' + f.id, folder: f }));
  return [...tops, ...[...S.guilds.values()].filter(g => !inAnyFolder(g.id))].map((g, i) => [g, i]).sort((a, b) => (at(a[0].id) - at(b[0].id)) || (a[1] - b[1])).map(x => x[0]);
}
// segurar e arrastar: servidores trocam de lugar entre si, conversas fixadas entre si. Soltar um servidor no meio de outro
// cria uma pasta com os dois; no meio de uma pasta, entra nela
const railKey = (el) => el.dataset.id.startsWith('f:') ? el.dataset.id : 'g:' + el.dataset.id;
export function railSortable(rail) {
  sortable(rail, { items: '.rail-wrap.railg, .rail-wrap.raildm', axis: 'y', group: (el) => el.classList.contains('railg') ? 'g' : 'dm',
    combine: (el, to) => el.classList.contains('railg') && canJoin(railKey(el), railKey(to)),
    onCombine: (el, to) => { closeFolder(); join(railKey(el), railKey(to)); },
    onDrop: (ids, el) => {
      if (el.classList.contains('railg')) { closeFolder(); S.prefs.guildOrder = ids; } else S.prefs.pinnedDMs = ids;
      savePrefs(); renderRail(); if (!el.classList.contains('railg')) renderSide();
    } });
}
export function openMessages() { go('@me'); } // Mensagens e Amigos são uma tela só: amigos no meio, conversas na lista ao lado
export const inGames = () => S.view.gid === '@me' && (S.view.kind === 'lfg' || S.view.kind === 'discover' || S.view.kind === 'trophies' || S.view.kind === 'radar');
// ícone de mensagens da barra: Amigos no meio e as conversas na lista
function openMeSection() { if (S.view.kind === 'dm') track('back_to_friends', 'rail'); S.favMode = false; go('@me'); }
// salas de voz ocupadas de um servidor: [{ ch, users: [voiceState] }]
export const voiceRooms = (g) => g.channels.filter(c => c.type === 2 && chVisible(c)).map(ch => ({ ch, users: [...S.voice.values()].filter(v => v.channel_id === ch.id) })).filter(r => r.users.length);
// cartão ao passar o mouse no servidor: quem está em qual sala
// jogos que a galera do servidor mais joga (como no cartão do servidor no Discord): pedido no máximo a cada 10 min por
// servidor; quando chega, a lista redesenha. Sem jogos com gente suficiente, não aparece nada
const ggCache = new Map();
// onReady: chamado quando a lista chega (quem mostra redesenha); devolve a lista guardada (ou null enquanto carrega)
export function guildGames(g, onReady) {
  let c = ggCache.get(g.id);
  if ((!c || Date.now() - c.at > 10 * 60e3) && !c?.p) {
    const e = { at: c?.at || 0, list: c?.list || null, p: null }; ggCache.set(g.id, c = e);
    e.p = api('GET', `/guilds/${g.id}/games`).then(r => { e.list = r?.games || []; }).catch(() => { }).finally(() => { e.at = Date.now(); e.p = null; if (S.view.gid === g.id && e.list?.length) onReady?.(); });
  }
  return c.list?.length ? c.list : null;
}
function voiceCard(anchor, g) {
  document.getElementById('vcard')?.remove();
  const r = anchor.getBoundingClientRect();
  const card = h('div#vcard', { style: { top: Math.max(8, r.top) + 'px' } }, h('div.vct', g.name),
    voiceRooms(g).map(({ ch, users }) => h('div.vcroom', h('div.vcname', icon('voice', 14), h('span', chName(ch)), callTimer(users)),
      h('div.vcusers', users.map(v => h('span.vcu', { title: nameOf(v.user_id, g.id), oncontextmenu: (e) => userMenu(e, v.user_id, g.id) }, avatar(user(v.user_id), 24, { status: false }), h('span', nameOf(v.user_id, g.id))))))));
  document.body.append(card);
}
// cronômetro da chamada: conta desde que a sala deixou de estar vazia
const fmtDur = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)), hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60, ss = String(s % 60).padStart(2, '0'); return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`; };
// started_at é a hora do SERVIDOR: com o relógio do PC 20 s adiantado a chamada começava em 0:20. data-srv marca os que
// usam a hora do servidor (o "Tempo na chamada" do painel de voz usa a hora deste aparelho)
const srvNow = () => Date.now() + (S.clockOff || 0);
export const callTimer = (users) => { const t = users.find(v => v.started_at)?.started_at; return t ? h('span.vtimer', { 'data-start': t, 'data-srv': '' }, fmtDur(srvNow() - t)) : null; };
setInterval(() => !document.hidden && document.querySelectorAll('.vtimer[data-start]').forEach(e => { e.textContent = fmtDur((e.hasAttribute('data-srv') ? srvNow() : Date.now()) - +e.dataset.start); }), 1000);

// "+" da barra: abre direto a janela de adicionar servidor (o "Bora?" saiu daqui; segue no "Bora jogar?" do Ativo agora)
// criar ou entrar: primeiro a escolha (dois cartões grandes), depois só o campo daquele caminho. Antes os dois campos e
// três botões vinham juntos, e quem tinha um convite digitava no "Nome do servidor" e apertava Criar
export function addServerModal() {
  flow('add_server', 'start');
  const body = h('div.addsrv');
  const dlg = modal('Adicionar um servidor', 'Servidor é o lugar onde você e seus amigos conversam por texto e por voz.', body, [{ label: 'Cancelar', cls: 'link' }], { width: '480px' });
  const back = () => h('button.btn.link.addsrv-back', { type: 'button', onclick: choose }, icon('chevl', 16), 'Voltar');
  const card = (ic, t, d, fn, cls = '') => h('button.addsrv-card' + cls, { type: 'button', onclick: fn }, h('span.addsrv-ic', icon(ic, 24)), h('span.addsrv-t', h('b', t), h('small', d)), icon('chevr', 18));
  function choose() {
    body.replaceChildren(
      card('plus', 'Criar o meu servidor', 'Um espaço novo para você e sua turma. Depois é só convidar.', create, '.create'),
      card('copy', 'Criar a partir de um modelo', 'Alguém te mandou um link de modelo? Cria um servidor com a mesma estrutura.', fromTemplate),
      card('invite', 'Entrar com um convite', 'Um amigo te mandou um link ou código? Cole aqui.', join),
      card('search', 'Explorar servidores públicos', 'Procure por nome ou assunto e entre direto.', explore, '.explore'));
  }
  // servidores públicos (publicsrv.js): busca, entrar direto e denunciar
  function explore() {
    body.replaceChildren(back(), h('div.addsrv-step', 'Carregando…'));
    import('./publicsrv.js').then(m => { if (body.isConnected) body.replaceChildren(back(), m.publicSearch((gid) => { dlg.close(); setTimeout(() => go(gid), 150); })); });
  }
  function create() {
    const name = h('input', { value: `Servidor de ${S.me.display_name}`, maxLength: 100, enterkeyhint: 'go' });
    const go2 = h('button.btn.block', { type: 'submit' }, 'Criar servidor');
    body.replaceChildren(back(), h('form.addsrv-step', { onsubmit: async (e) => { e.preventDefault(); if (!name.value.trim()) return name.focus(); go2.disabled = true; const r = await tryApi('POST', '/guilds', { name: name.value.trim() }); if (!r) { go2.disabled = false; return; } flow('add_server', 'done'); dlg.close(); setTimeout(() => go(r.id), 100); } },
      h('label.f', 'Nome do servidor', name, h('small.addsrv-hint', 'Dá para mudar depois. Ex.: "Turma do CS", "Família", "Galera da facul".')), go2));
    name.focus(); name.select();
  }
  // modelo do Resenha (public/templates.js): só a estrutura (cargos, canais e permissões)
  function fromTemplate() {
    body.replaceChildren(back(), h('div.addsrv-step', 'Carregando…'));
    import('./templates.js').then(m => { if (body.isConnected) m.templateStep(body, back, () => dlg.close()); });
  }
  function join() {
    const code = h('input', { placeholder: 'Ex.: https://…/invite/abc123 ou abc123', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', enterkeyhint: 'go' });
    code.spellcheck = false; // link ou código: o teclado do celular não põe maiúscula nem corrige
    const go2 = h('button.btn.block.green', { type: 'submit' }, 'Entrar no servidor');
    body.replaceChildren(back(), h('form.addsrv-step', { onsubmit: async (e) => { e.preventDefault(); const v = code.value.trim(); if (!v) { toast('Cole o convite que seu amigo mandou', true); return code.focus(); } go2.disabled = true; if (await joinInvite(v.replace(/[/#?]+$/, '').split('/').pop()) === false) { go2.disabled = false; return; } flow('add_server', 'done'); dlg.close(); } },
      h('label.f', 'Link ou código do convite', code, h('small.addsrv-hint', 'Não tem? Peça para alguém do servidor clicar em "Convidar amigos" e te mandar o link, .')), go2), myApplicationsBox());
    code.focus();
  }
  choose();
}
// room: sala de voz do link "Chamar no WhatsApp" (public/whatsapp.js). Abre só se for uma sala de voz desse servidor em que
// a pessoa pode entrar (chVisible: a sala sem permissão de conectar fica escondida, public/nav.js); senão, o servidor como
// antes, sem o aviso "Clique em Entrar". Entrar na chamada é com o botão Entrar
// Limite de convites errados (429): diz quanto falta. o.auto (link /invite/… aberto, public/gateway.js): o convite não se
// perde, tenta de novo sozinho quando o limite passa (até 3 vezes), sem recarregar
export async function joinInvite(code, room, o = {}) {
  try {
    const info = await api('GET', `/invites/${encodeURIComponent(code)}`);
    const r = await api('POST', `/invites/${encodeURIComponent(code)}`);
    if (r.apply) { import('./apply.js').then(m => m.applyForm(r.apply)); return true; } // "Pedir para entrar": o formulário
    arrivalStep('no_servidor'); // chegou pelo link (public/chegada.js); sem a marca, não conta
    let cid; // os canais de um servidor novo chegam pelo gateway logo depois: espera até 3 s
    for (let i = 0; room && !cid && i < 30; i++) { const c = channelById(room); if (c?.guild_id === r.id && c.type === 2) { if (chVisible(c)) cid = c.id; break; } await new Promise((ok) => setTimeout(ok, 100)); }
    toast(cid ? `Você está em ${info.guild.name}. Clique em Entrar para falar na sala.` : `Você entrou em ${info.guild.name}!`); setTimeout(() => go(r.id, cid), 150);
    api('GET', `/guilds/${r.id}/discord-roles`).then(x => { if (x?.on) setTimeout(() => discordImpMod.call('welcomeFromDiscord', { id: r.id, name: info.guild.name }, x.name), 900); }).catch(() => { }); // veio do Discord: boas-vindas e os cargos
  } catch (e) {
    if (o.auto) arrivalStep('convite_erro', inviteErrKind(e));
    if (e?.status === 429) {
      const s = Math.max(1, Math.ceil(+e.data?.retry_after || 60)), w = s >= 60 ? `${Math.ceil(s / 60)} min` : `${s} s`, again = o.auto && (o.tries || 0) < 3;
      toast(again ? `Muitas tentativas de convite. Tentamos de novo sozinhos em ${w}.` : `Muitas tentativas de convite. Tente de novo em ${w}.`, true);
      if (again) setTimeout(() => joinInvite(code, room, { ...o, tries: (o.tries || 0) + 1 }), s * 1e3 + 300);
      return false;
    }
    toast(e.message, true); return false;
  }
}

// link /s/<id> de servidor público: já é membro, abre; senão entra (como o link de convite) e abre
export async function joinPublicLink(gid) {
  if (S.guilds.has(gid)) return go(gid);
  try { await api('POST', `/public-guilds/${gid}/join`); arrivalStep('no_servidor'); toast('Você entrou no servidor!'); setTimeout(() => go(gid), 150); } catch (e) { arrivalStep('convite_erro', inviteErrKind(e)); toast(e.message, true); }
}

const openRep = (gid) => repModal(gid, (m) => { go(gid, m.channel_id); setTimeout(() => jumpTo(m.id), 600); });
// ---------- amigos neste servidor ----------
const ONLINE_FIRST = { online: 0, idle: 1, dnd: 2 };
export const friendsIn = (g) => [...S.rels.values()].filter(r => r.type === 1 && g.members?.has?.(r.user.id)).map(r => user(r.user.id))
  .sort((a, b) => ((ONLINE_FIRST[a.status] ?? 3) - (ONLINE_FIRST[b.status] ?? 3)) || a.display_name.localeCompare(b.display_name));
// avatares empilhados (até 3) + "Ana, Bia e mais 2"
export const friendNames = (list) => list.length === 1 ? list[0].display_name : list.length === 2 ? `${list[0].display_name} e ${list[1].display_name}` : `${list[0].display_name}, ${list[1].display_name} e mais ${list.length - 2}`;
export const avStack = (list, size = 20) => h('span.avstack', list.slice(0, 3).map(u => avatar(u, size, { status: false })));
export function friendsInServer(g) {
  const list = friendsIn(g), q = h('input.fis-in', { type: 'search', placeholder: 'Buscar amigos', 'aria-label': 'Buscar amigos neste servidor', autocomplete: 'off', spellcheck: 'false' }), box = h('div.fis-list');
  const clr = h('button.fis-clr', { type: 'button', title: 'Limpar', 'aria-label': 'Limpar busca', hidden: true, onclick: () => { q.value = ''; draw(); q.focus(); } }, icon('x', 14));
  const qbox = h('label.fis-q', icon('search', 16), q, clr);
  const draw = () => { const f = q.value.trim().toLowerCase(); const rows = list.filter(u => !f || u.display_name.toLowerCase().includes(f) || u.username?.toLowerCase().includes(f) || (nameOf(u.id, g.id) || '').toLowerCase().includes(f));
    box.replaceChildren(...(rows.length ? rows.map(u => { const nick = nameOf(u.id, g.id), m = member(g.id, u.id);
      return h('div.fis-row', h('div.fis-av', { onclick: (e) => profile(e.currentTarget, u.id, g.id) }, avatar(u, 36)),
        h('div.fis-t', h('b', { onclick: (e) => profile(e.currentTarget, u.id, g.id) }, u.display_name), h('small', [nick !== u.display_name && `aqui: ${nick}`, '@' + u.username, m?.joined_at && 'entrou em ' + new Date(m.joined_at).toLocaleDateString('pt-BR')].filter(Boolean).join(' · '))),
        h('button.ibtn', { title: 'Mandar mensagem', onclick: () => { closeModals(); openDM(u.id); } }, icon('dm', 18)));
    }) : [h('div.dm-empty', list.length ? 'Nenhum amigo com esse nome' : 'Nenhum amigo seu está neste servidor ainda.')])); };
  q.oninput = () => { clr.hidden = !q.value; draw(); }; q.onkeydown = (e) => { if (e.key === 'Escape' && q.value) { e.stopPropagation(); e.preventDefault(); q.value = ''; clr.hidden = true; draw(); } }; draw();
  modal(`Amigos em ${g.name}`, list.length ? `${list.length} ${list.length === 1 ? 'amigo seu está' : 'amigos seus estão'} neste servidor` : '', h('div.fis', list.length > 6 && qbox, box),
    [list.length || !canInvite(g) ? null : { label: 'Convidar amigos', fn: () => inviteModal(g) }, { label: 'Fechar', cls: 'grey' }].filter(Boolean), { width: '460px' });
  setTimeout(() => q.focus());
}
const closeModals = () => document.querySelectorAll('.backdrop:not(.leaving)').forEach(b => b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
// menu do servidor (nome no topo da lista e clique direito no ícone): como no Discord, cada item com ícone à esquerda e os
// grupos separados por linha — convidar e o que é do servidor; o que é só seu; administração (quem pode); sair/excluir
export function guildMenu(e, g, opts = {}) {
  const owner = g.owner_id === S.me.id, fr = friendsIn(g);
  const admin = [
    can(g.id, PERM.MANAGE_GUILD | PERM.MANAGE_ROLES | PERM.ADMIN) && { icon: 'gear', label: 'Configurações do servidor', fn: () => openSettings('server', { gid: g.id, voice, logout, go }) },
    can(g.id, PERM.MANAGE_CHANNELS) && { icon: 'plus', label: 'Criar canal', fn: () => channelModal(g, 0) },
    can(g.id, PERM.MANAGE_CHANNELS) && { icon: 'grid4', label: 'Criar categoria', fn: () => channelModal(g, 4) },
    isRepMod(g.id) && { icon: 'shield', label: 'Reputação (casos da comunidade)', fn: () => openRep(g.id) },
    (can(g.id, PERM.MANAGE_GUILD) || can(g.id, PERM.VIEW_MSGLOG)) && { icon: 'clock', label: 'Registro de auditoria', fn: () => auditModal(g.id) },
    can(g.id, PERM.ADMIN) && { icon: 'upload', label: 'Importar do Discord', fn: () => discordImpMod.call('discordStructureModal', g) },
  ].filter(Boolean);
  return menu(e, [
    canInvite(g) && { icon: 'invite', brand: true, label: 'Convidar pessoas', fn: () => inviteModal(g) },
    g.access_mode === 'public' && { icon: 'link', label: 'Copiar link do servidor', fn: () => { navigator.clipboard?.writeText(`${publicOrigin().replace(/\/+$/, '')}/s/${g.id}`); toast('Link do servidor copiado: no WhatsApp e no Discord ele mostra a prévia do servidor'); } },
    { icon: 'users', label: fr.length ? `Amigos neste servidor (${fr.length})` : 'Amigos neste servidor', hint: fr.length ? friendNames(fr) : 'Nenhum ainda', fn: () => friendsInServer(g) },
    { icon: 'radar', label: 'Procurar jogadores', fn: () => { setLfgGuild(g.id); S.favMode = false; go('@me', 'lfg'); } },
    { icon: 'check', label: 'Marcar tudo como lido', fn: () => g.channels.forEach(c => ack(c.id, true)) },
    g.discord && { icon: 'upload', label: 'Trazer meus cargos do Discord', fn: () => discordImpMod.call('bringRoles', g) }, // servidor que veio do Discord pelo robô (server/discordbot.js)
    { icon: 'folder', label: 'Mover para pasta', sub: moveMenuItems('g:' + g.id) },
    '-',
    { icon: 'bell', label: 'Notificações', fn: () => notifCard({ currentTarget: $('#side-head') || document.body }, { g }) },
    serverMuted(g.id)
      ? { icon: 'volmute', label: 'Reativar servidor', hint: muteHint(S.prefs.notifyCfg[g.id].muted), fn: () => { S.prefs.notifyCfg[g.id].muted = false; savePrefs(); renderRail(); renderSide(); } }
      : { icon: 'volmute', label: 'Silenciar servidor', sub: MUTE_TIMES.map(([m, l]) => ({ label: l, fn: () => { const n = (S.prefs.notifyCfg ||= {}); (n[g.id] ||= { level: 'all', muted: false, noEveryone: false }).muted = muteValue(m); savePrefs(); renderRail(); renderSide(); } })) },
    { icon: 'edit', label: 'Apelido neste servidor', fn: async () => { const n = await promptBox('Apelido neste servidor', 'Apelido', member(g.id, S.me.id)?.nickname || ''); if (n != null) tryApi('PATCH', `/guilds/${g.id}/members/me`, { nickname: n }); } },
    { icon: 'eraser', label: 'Apagar minhas mensagens', fn: () => openMyMessages({ guild_id: g.id, title: g.name }) },
    ...(admin.length ? ['-', ...admin] : []),
    '-',
    owner ? { icon: 'trash', label: 'Excluir servidor', danger: true, fn: async () => { if (await confirmBox(`Excluir ${g.name}`, 'Essa ação é permanente e apaga todas as mensagens.', 'Excluir servidor')) tryApi('DELETE', `/guilds/${g.id}`); } }
      : { icon: 'serverleave', label: 'Sair do servidor', danger: true, fn: async () => { if (await confirmBox(`Sair de ${g.name}`, 'Você precisará de um novo convite para voltar.', 'Sair do servidor')) tryApi('DELETE', `/guilds/${g.id}/members/me`); } },
    ...(S.prefs.devMode ? ['-', { icon: 'copy', label: 'Copiar ID do servidor', fn: () => navigator.clipboard?.writeText(g.id) }] : []),
  ], { cls: 'gmenu', width: opts.width && Math.max(220, opts.width) });
}
// convidar para o servidor: amigos com botão "Convidar" (vai por DM) e o link para copiar embaixo
export async function inviteModal(g, ch) {
  let inv = await tryApi('POST', `/guilds/${g.id}/invites`); if (!inv) return;
  let link = `${publicOrigin()}/invite/${inv.code}`;
  const land = g.channels.filter(c => c.type === 0).sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0];
  const friends = [...S.rels.values()].filter(x => x.type === 1).map(x => S.users.get(x.user.id) || x.user).filter(u => !g.members?.has(u.id))
    .sort((a, b) => (a.display_name || '').localeCompare(b.display_name || ''));
  const sent = new Set(), list = h('div.inv-list'), q = h('input', { placeholder: 'Buscar amigos', oninput: debounce(() => draw(), 120) });
  let open = true;
  const sec = h('div.inv-sec', { onclick: () => { open = !open; sec.classList.toggle('closed', !open); list.classList.toggle('hidden', !open); } }, h('span', 'Convidar para o servidor'), icon('chevdown', 18));
  const send = async (u, btn) => {
    btn.disabled = true; btn.textContent = 'Enviando…';
    const dm = await ensureDM(u.id);
    if (dm && await tryApi('POST', `/channels/${dm.id}/messages`, { content: link })) { sent.add(u.id); btn.textContent = 'Enviado'; btn.classList.add('done'); }
    else { btn.disabled = false; btn.textContent = 'Convidar'; }
  };
  const draw = () => {
    const f = q.value.trim().toLowerCase();
    const rows = friends.filter(u => !f || (u.display_name || '').toLowerCase().includes(f) || (u.username || '').toLowerCase().includes(f));
    list.replaceChildren(...(rows.length ? rows.map(u => {
      const btn = h('button.inv-btn' + (sent.has(u.id) ? '.done' : ''), { disabled: sent.has(u.id), onclick: () => send(u, btn) }, sent.has(u.id) ? 'Enviado' : 'Convidar');
      return h('div.inv-row', avatar(u, 32, { status: false }), h('div.inv-who', h('b', u.display_name), h('small', u.username)), btn);
    }) : [h('div.inv-empty', friends.length ? 'Nenhum amigo encontrado.' : 'Todos os seus amigos já estão aqui (ou você ainda não tem amigos).')]));
  };
  const inp = h('input', { value: link, readOnly: true, onfocus: (e) => e.target.select() });
  const copy = h('button.btn', { onclick: () => { inp.select(); (navigator.clipboard?.writeText(link) || Promise.reject()).catch(() => document.execCommand('copy')); copy.textContent = 'Copiado'; copy.classList.add('green'); setTimeout(() => { copy.textContent = 'Copiar'; copy.classList.remove('green'); }, 1500); } }, 'Copiar');
  // celular: "Compartilhar" abre a folha do sistema (WhatsApp, Telegram…) com o link
  const phone = isPhone() && matchMedia('(pointer: coarse)').matches;
  const share = phone && navigator.share && h('button.btn.block.inv-share', { type: 'button', onclick: () => navigator.share({ title: `Convite para ${g.name}`, text: `Vem pro ${g.name} no Resenha:`, url: link }).catch(() => { }) }, icon('upload', 18), 'Compartilhar convite');
  // validade e limite do link (invopts.js; o padrão é 7 dias, sem limite): "Editar link de convite" gera outro com a escolha
  const st = { ...INV_DEFAULT }, desc = h('small.inv-desc'), panel = h('div.inv-edit.hidden');
  const paintDesc = () => { desc.textContent = invLinkText(inv); };
  const editBtn = h('button.btn.link.sm.inv-editbtn', { type: 'button', 'aria-expanded': 'false', onclick: () => { const open = !panel.classList.toggle('hidden'); editBtn.setAttribute('aria-expanded', String(open)); } }, 'Editar link de convite');
  const regen = h('button.btn.sm', { type: 'button', 'data-k': 'regen', onclick: async () => {
    regen.disabled = true; const r2 = await tryApi('POST', `/guilds/${g.id}/invites`, { new: true, ...st }); regen.disabled = false; if (!r2) return;
    inv = r2; link = `${publicOrigin()}/invite/${inv.code}`; inp.value = link; paintDesc(); panel.classList.add('hidden'); editBtn.setAttribute('aria-expanded', 'false'); toast('Novo link de convite criado');
  } }, 'Gerar novo link');
  panel.append(invPickers(st, { skip: can(g.id, PERM.KICK) && g.access_mode === 'apply' }), regen); paintDesc();
  // vindo do menu do canal: o link direto do canal, para quem já está no servidor (public/chmenu.js)
  const chLink = ch && h('div.inv-chlink', h('small', 'Quem já está no servidor abre direto em ', h('b', ch.type === 2 ? ch.name : '#' + chName(ch))),
    h('button.btn.link.sm', { type: 'button', onclick: () => { navigator.clipboard?.writeText(`${publicOrigin().replace(/\/+$/, '')}/#/${g.id}/${ch.id}`); toast('Link do canal copiado'); } }, 'Copiar link do canal'));
  const dlg = modal(`Convidar amigos para ${g.name}`, null,
    h('div.inv',
      land && h('p.inv-land', 'Os convidados vão cair em ', h('span', icon('hash', 14), chName(land))),
      h('label.inv-search', icon('search', 16), q),
      h('div.inv-scroll', sec, list),
      h('div.inv-foot', h('label', 'Ou envie um link de convite para um amigo'), share, h('div.inv-copy', inp, copy), h('div.inv-meta', desc, editBtn), panel, chLink)), []);
  dlg.el.querySelector('.modal')?.classList.add('invmodal');
  dlg.el.querySelector('.mh')?.append(h('button.inv-x', { title: 'Fechar', onclick: dlg.close }, icon('x', 20)));
  draw(); if (phone) document.activeElement?.blur(); else q.focus(); // no celular o teclado cobriria a lista (modal() foca o 1º campo)
}
