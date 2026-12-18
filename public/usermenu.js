// Perfil e menus de usuário: cartão de perfil, perfil completo, abrir/fixar DM, ligar, silenciar e moderação.
import { openMyMessages } from './mymessages.js';
import { fxInfo } from './voicefx.js';
import { userGamesModal } from './games.js';
import { h, icon, iconsReady, loadIcons, avatar, framePos, initials, imgUrl, publicOrigin } from './util.js';
import { S, tryApi, user, botOf, guild, channelById, chVisible, member, can, outranks, PERM, dmPeer, relType, toast, modal, confirmBox, promptBox, menu, popout, lightbox, closeFloating, savePrefs, profileThemeOn, isIgnored, myNick, setMyNick, shownName, canInvite, channelMuted, MUTE_TIMES, muteValue } from './state.js';
import { ack, dropMutedDMs, updateTitle } from './unread.js';
import { muteHint } from './chmenu.js';
import { volumeControl } from './quick.js';
import { chName } from './chnames.js';
import { canCallInvite, sendCallInvite } from './callinvite.js';
import { userWatchItem } from './voicewatch.js';
import { isLightPair, styleName } from './themes.js';
import { profileCard, STATUS_TXT, topGames } from './card.js';
import { timeoutDialog, removeTimeout, warnDialog, warningsDialog, banDialog, timedOutUntil, voiceModItems } from './mod.js';
import { roomUserItems } from './voicerooms.js';
import { voice, logout, mergeUser } from './gateway.js';
import { openBot, botMenu } from './botmusic.js';
import { openSettings, openFullProfile, go } from './nav.js';
import { renderRail } from './rail.js';
import { renderSide } from './side.js';
import { joinVoice, voiceToggle } from './userbar.js';
import { renderVoiceUI } from './stage.js';
import { watchOnly } from './share.js';
// =============== Perfil / menus de usuário ===============
// apelido só seu mudou: redesenha lista de conversas, membros e o chat aberto com o nome novo
const nickChanged = () => { renderSide(); import('./members.js').then(x => x.renderMembers?.()).catch(() => { }); import('./mainview.js').then(x => { if (S.view?.cid) x.renderMain(); }); };
let profileSeq = 0; // clicar em A e logo em B: o cartão de A chegando depois não cobre o de B
export async function profile(anchor, uid, gid) {
  if (botOf(uid)) return openBot(anchor, uid);
  // a vitrine "Mais jogados" vem junto com o perfil: chegando depois, empurrava "Servidores em comum" e o botão (layout shift)
  const seq = ++profileSeq, [full] = await Promise.all([tryApi('GET', `/users/${uid}`), topGames(uid)]); if (!full) return;
  if (seq !== profileSeq) { mergeUser(full); return; }
  mergeUser(full);
  const u = full, m = gid && gid !== '@me' ? member(gid, uid) : null, g = m && guild(gid);
  const rt = relType(uid), isMe = uid === S.me.id;
  const roles = g && m ? g.roles.filter(r => m.roles.includes(r.id)) : [];
  const actions = isMe ? h('button.btn.block', { onclick: () => { closeFloating(); openSettings('profile', { voice, logout, go }); } }, 'Editar perfil')
    : h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px' } },
      h('button.btn', { style: { flex: 1 }, onclick: () => openDM(uid) }, 'Mensagem'),
      rt === 0 && h('button.btn.grey', { onclick: async () => { await tryApi('POST', '/relationships', { username: u.username }); closeFloating(); toast('Pedido de amizade enviado'); } }, 'Adicionar amigo'),
      rt === 3 && h('button.btn.green', { onclick: async () => { await tryApi('PUT', `/relationships/${uid}`, {}); closeFloating(); } }, 'Aceitar'));
  const note = !isMe && S.prefs.notes?.[uid];
  const extra = [note && [h('h4', 'Sua nota'), h('p.pnote', { style: { whiteSpace: 'pre-wrap' } }, note)], u.mutual_guilds?.length > 0 && !isMe && [h('h4', 'Servidores em comum'), h('p', u.mutual_guilds.map(x => x.name).join(', '))], actions];
  const node = profileCard(u, { nickname: (!isMe && myNick(uid)) || m?.nickname, roles, extra, top: !isMe && myNick(uid) ? h('small.pnick-real', { title: 'Apelido que só você vê' }, `Seu apelido para ${m?.nickname || u.display_name}`) : null, onImage: () => { closeFloating(); isMe ? openFullProfile() : openUserProfile(uid, gid); } }); // clicar na foto/banner abre o perfil completo (o próprio abre o editor)
  popout(anchor, node, anchor.closest('#members') || anchor.closest('.msg') ? 'left' : 'right');
}
// perfil completo de outra pessoa (clicar na foto/banner do cartão): banner e dados à esquerda, atividade e itens em comum à direita
export async function openUserProfile(uid, gid, tab = 0) { // tab: 0 atividade, 1 amigos em comum, 2 servidores em comum
  const seq = ++profileSeq, u = await tryApi('GET', `/users/${uid}`); if (!u) return;
  if (seq !== profileSeq) { mergeUser(u); return; }
  mergeUser(u);
  const m = gid && gid !== '@me' ? member(gid, uid) : null, g = m && guild(gid);
  const roles = g && m ? g.roles.filter(r => m.roles.includes(r.id)) : [];
  const tp = u.theme_primary, ta = u.theme_accent, themed = profileThemeOn(u), color = themed ? tp : u.banner_color || u.color || '#5865f2';
  const rt = relType(uid);
  const date = (t) => new Date(+t || Date.now()).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });
  const sec = (title, ...body) => h('section.upsec', h('h4', title), ...body);
  const bd = h('div.backdrop.upbd', { onmousedown: (e) => { if (e.target === bd) close(); } });
  const onKey = (e) => { if (e.key === 'Escape' && bd.style.display !== 'none') close(); };
  const close = () => { bd.remove(); removeEventListener('keydown', onKey); };
  const banner = h('div.upbanner', { style: { background: color } });
  if (u.banner) banner.append(framePos(h('img', { src: imgUrl(u.banner, 960), alt: '', draggable: false }), u.banner_pos));
  const av = avatar(u, 120, { ring: themed ? 'var(--ring)' : 'var(--bg-float)' });
  // falando numa chamada: a mesma borda dos outros avatares (stage.js renderVoiceUI acende e apaga todo .avatar[data-uid]); fica
  // dentro do anel do .upav, sem cortar nem mover
  av.dataset.uid = uid; if (voice?.speaking.has(uid)) av.classList.add('speaking');
  if (u.avatar) { av.classList.add('zoomable'); av.title = 'Ver foto de perfil'; av.onclick = () => { bd.style.display = 'none'; lightbox(u.avatar, { onClose: () => { bd.style.display = ''; } }); }; }
  const sent = () => h('button.btn.grey', { disabled: true }, 'Pedido enviado');
  const friendBtn = rt === 1 ? h('button.btn.grey.upico', { title: 'Amigos', onclick: (e) => menu(e, [{ label: 'Remover amizade', danger: true, fn: async () => { if (await removeFriend(uid)) close(); } }]) }, icon('upamigo', 18))
    : rt === 3 ? h('button.btn.green', { onclick: async () => { await tryApi('PUT', `/relationships/${uid}`, {}); close(); } }, 'Aceitar amizade')
    : rt === 4 ? sent()
    : rt === 0 && h('button.btn.grey', { onclick: async (e) => { const b = e.currentTarget; if (await tryApi('POST', '/relationships', { username: u.username })) { toast('Pedido de amizade enviado'); b.replaceWith(sent()); } } }, 'Adicionar amigo');
  // nota pessoal (setNote): vai com as preferências para a conta e aparece nos outros aparelhos da pessoa; ninguém mais recebe
  const note = h('textarea.upnote', { placeholder: 'Clique para adicionar uma nota', maxLength: 256, rows: 1 });
  note.value = noteOf(uid);
  const grow = () => { note.style.height = '0'; note.style.height = note.scrollHeight + 'px'; };
  note.oninput = grow;
  note.onchange = () => setNote(uid, note.value);
  const nick = h('input.upnick', { placeholder: 'Como você quer ver o nome dessa pessoa', maxLength: 32, value: myNick(uid), 'aria-label': 'Apelido para você' });
  nick.onchange = () => { setMyNick(uid, nick.value); nickChanged(); toast(nick.value.trim() ? 'Apelido salvo: só você vê' : 'Apelido removido'); };
  const emoji = u.status_emoji && /^<:/.test(u.status_emoji) ? null : u.status_emoji;
  const left = h('main.upleft',
    h('div.uphead', banner, h('div.upav', av)),
    h('div.upbody',
      h('h2', styleName(h('span', { title: myNick(uid) ? `Apelido só seu · nome: ${m?.nickname || u.display_name}` : undefined }, myNick(uid) || m?.nickname || u.display_name), u.name_style)),
      h('div.un', u.username + (u.pronouns ? ' • ' + u.pronouns : '') + (u.status && u.status !== 'offline' ? ' • ' + STATUS_TXT[u.status] : '')),
      (u.custom_status || emoji) && h('p.cstat', emoji && h('span', emoji + ' '), u.custom_status),
      h('div.upbtns',
        h('button.btn', { onclick: () => { close(); openDM(uid); } }, icon('upmensagem', 16), 'Mensagem'),
        friendBtn,
        h('button.btn.grey.upico', { title: 'Mais', onclick: (e) => userMenu(e, uid, gid) }, icon('more', 18))),
      u.bio && sec('Sobre mim', h('p', { style: { whiteSpace: 'pre-wrap' } }, u.bio)),
      sec('Na Resenha desde', h('p', date(u.created_at))),
      m?.joined_at && sec(`Membro de ${g.name} desde`, h('p', date(m.joined_at))),
      roles.length > 0 && sec('Cargos', h('div.chips', roles.map(r => h('span.chip', h('i.dot', { style: { background: r.color } }), r.name)))),
      uid !== S.me.id && sec('Apelido para você', nick),
      sec('Nota (só você vê)', note)));
  // abas: atividade (sala de voz atual) e o que vocês têm em comum
  const vs = S.voice.get(uid), vch = vs && channelById(vs.channel_id), vg = vch && [...S.guilds.values()].find(x => x.channels.some(c => c.id === vch.id));
  const friends = u.mutual_friends || [], guilds = u.mutual_guilds || [];
  const empty = (t) => h('div.upempty', t);
  const row = (img, name, sub, fn) => h('div.uprow' + (fn ? '.click' : ''), { onclick: fn }, img, h('div', h('b', name), sub && h('small', sub)));
  // "Jogos em rotação" (GET /users/:id/played, pelo histórico que o Resenha detecta; mais jogados com peso para o recente,
  // até 10): bloco com título e "..." (ações do bloco) e uma grade de capas em retrato com o nome embaixo. Capas do Resenha
  // (coverSrcs: escolhida à mão, Steam, IGDB, catálogo); sem capa, a inicial. Tempo jogado e última vez: na dica e no "...".
  const played = () => {
    const box = h('div.upplayed');
    Promise.all([tryApi('GET', `/users/${uid}/played`), import('./activityjogo.js'), import('./activity.js')]).then(([r, mod, act]) => {
      const list = r?.games || []; if (!list.length || !box.isConnected) return;
      const today = Date.parse(new Date().toLocaleDateString('en-CA'));
      const when = (d) => { const n = Math.round((today - Date.parse(d)) / 864e5); return n <= 0 ? 'hoje' : n === 1 ? 'ontem' : n < 30 ? `há ${n} dias` : 'em ' + new Date(d + 'T12:00:00').toLocaleDateString('pt-BR'); };
      const hrs = (s) => { const x = s / 3600; return x >= 10 ? Math.round(x) + ' h jogadas' : x >= 1 ? String(Math.round(x * 10) / 10).replace('.', ',') + ' h jogadas' : Math.max(1, Math.round(s / 60)) + ' min jogados'; };
      const games = list.map(g => { const a = { platform: g.platform, game: g.game }; return { a, name: mod.gameTitle(a), info: [g.secs ? hrs(g.secs) : '', 'última vez ' + when(g.last)].filter(Boolean).join(' · ') }; });
      const credit = h('small.uprot-credit', { hidden: true }, 'Capas: ', h('a', { href: 'https://www.igdb.com', target: '_blank', rel: 'noopener noreferrer' }, 'IGDB.com'));
      const press = (fn) => ({ role: 'button', tabIndex: 0, onclick: fn, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(e); } } });
      const card = ({ a, name, info }) => {
        const open = mod.openGame(a), ph = () => h('span.uprot-ph', { 'aria-hidden': 'true' }, (name || '?').trim().charAt(0).toUpperCase() || '?');
        const cover = h('div.uprot-cover', { ...press(open), title: `${name} — ${info}`, 'aria-label': `${name}, ${info}. Ver o jogo` }, ph());
        act.coverSrcs(a).then(s => { if (s.length) cover.replaceChildren(act.chainImg(s, { alt: '', loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer', onload: (e) => { if (act.isIgdb(e.currentTarget.currentSrc || e.currentTarget.src)) credit.hidden = false; } }, () => cover.replaceChildren(ph()))); }).catch(() => { });
        return h('li', h('div.uprot-card', cover, h('div.uprot-details', h('h4', h('span.uprot-name', { ...press(open), title: info }, name)))));
      };
      const more = h('div.uprot-menu', { ...press(() => { const r = more.getBoundingClientRect(); menu({ preventDefault() { }, clientX: r.left, clientY: r.bottom + 4, target: more, currentTarget: more }, games.map(x => ({ icon: 'gamepad', label: x.name, hint: x.info, fn: () => mod.gameModal(x.a) }))); }), 'aria-label': 'Ações do bloco', title: 'Tempo jogado e última vez' }, icon('more', 18));
      box.replaceChildren(h('section.uprot',
        h('div.uprot-head', h('div.uprot-title', h('h3', 'Jogos em rotação')), h('div.uprot-actions', more)),
        h('ul.uprot-list', games.map(card)), credit));
    });
    return box;
  };
  const tabs = [
    ['Atividade', () => [...(vch ? [h('h4', 'Agora'), row(h('div.upgi', icon('voice', 22)), vg ? chName(vch) : 'Chamada', vg ? `Em uma sala de voz em ${vg.name}` : 'Em uma chamada', vg && (() => { close(); go(vg.id, vch.id); }))] : [empty(`${u.display_name} não está fazendo nada no momento.`)]), played()]],
    [`${friends.length} ${friends.length === 1 ? 'amigo' : 'amigos'} em comum`, () => friends.length ? friends.map(f => row(avatar(f, 40, { ring: 'var(--bg-float)' }), f.display_name, f.username, () => { close(); openUserProfile(f.id); })) : [empty('Nenhum amigo em comum.')]],
    [`${guilds.length} ${guilds.length === 1 ? 'servidor' : 'servidores'} em comum`, () => guilds.length ? guilds.map(x => row(x.icon ? h('img.upgi', { src: imgUrl(x.icon, 32), alt: '' }) : h('div.upgi', initials(x.name)), x.name, '', () => { close(); go(x.id); })) : [empty('Nenhum servidor em comum.')]]]; // Conquistas e Rivalidades saíram do perfil (pedido do dono)
  const panel = h('div.uppanel'), bar = h('div.uptabs');
  const show = (i) => { [...bar.children].forEach((b, j) => b.classList.toggle('on', i === j)); panel.replaceChildren(...tabs[i][1]()); };
  bar.append(...tabs.map(([t], i) => h('button', { onclick: () => show(i) }, t)));
  // modo do perfil (features.css, variáveis --up-*): com tema, pelas cores da pessoa; sem tema, pelo tema do app
  const light = themed ? isLightPair(tp, ta) : document.documentElement.dataset.theme === 'light';
  const card = h('div.upmodal' + (themed ? '.pcard.themed' : '') + (light ? '.tlight' : '.tdark'),
    h('button.upclose', { title: 'Fechar', onclick: close }, icon('x', 16)),
    left, h('div.upright', bar, panel));
  card.style.setProperty('--pc', color);
  if (themed) { card.style.setProperty('--tp', tp); card.style.setProperty('--ta', ta); }
  bd.append(card); (document.getElementById('layer') || document.body).append(bd);
  addEventListener('keydown', onKey);
  show(tab); requestAnimationFrame(grow);
}
// ---------- ações do menu do usuário ----------
export const pinnedDMs = () => (S.prefs.pinnedDMs ||= []);
const isPinnedDM = (uid) => pinnedDMs().includes(uid);
export const dmWith = (uid) => [...S.dms.values()].find(d => dmPeer(d)?.id === uid);
export async function ensureDM(uid) {
  const dm = dmWith(uid) || await tryApi('POST', '/dms', { user_id: uid }); if (!dm) return null;
  S.dms.set(dm.id, dm); return dm;
}
// fixar: a conversa fica no topo das mensagens diretas
export async function togglePinDM(uid) {
  const list = pinnedDMs(), i = list.indexOf(uid);
  if (i >= 0) list.splice(i, 1); else { if (!await ensureDM(uid)) return; list.push(uid); }
  savePrefs(); renderSide(); renderRail(); toast(i >= 0 ? 'Conversa desafixada' : `Conversa com ${user(uid).display_name} fixada no topo`);
}
// nota pessoal sobre alguém (até 256 letras): S.prefs.notes[uid], a mesma no perfil completo, no cartão e no menu da conversa
const NOTE_MAX = 256, noteOf = (uid) => S.prefs.notes?.[uid] || '';
function setNote(uid, text) {
  const v = text.trim().slice(0, NOTE_MAX); if (v === noteOf(uid)) return;
  const all = { ...S.prefs.notes }; if (v) all[uid] = v; else delete all[uid];
  S.prefs.notes = all; savePrefs();
}
function noteBox(uid) {
  const had = noteOf(uid), t = h('textarea', { maxLength: NOTE_MAX, rows: 4, value: had, placeholder: 'Escreva uma nota' });
  modal(`Nota sobre ${shownName(uid)}`, 'Só você vê. Aparece em todos os seus aparelhos.', h('label.f', 'Nota', t), [{ label: 'Cancelar', cls: 'link' },
    { label: 'Salvar', fn: () => { setNote(uid, t.value); if (noteOf(uid) !== had) toast(noteOf(uid) ? 'Nota salva' : 'Nota apagada'); } }]);
}
// ligação: abre a DM e já entra na chamada dela
async function callUser(uid) {
  const dm = await ensureDM(uid); if (!dm) return;
  closeFloating(); go('@me', dm.id); if (voice?.channelId !== dm.id) joinVoice(dm.id);
}
// convite: escolhe um servidor seu e o link vai por mensagem direta
async function sendServerInvite(g, uid) {
  const r = await tryApi('POST', `/guilds/${g.id}/invites`); if (!r) return;
  const dm = await ensureDM(uid); if (!dm) return;
  if (await tryApi('POST', `/channels/${dm.id}/messages`, { content: `${publicOrigin()}/invite/${r.code}` })) toast(`Convite para ${g.name} enviado a ${user(uid).display_name}`);
}
function inviteToServer(uid) {
  const gs = [...S.guilds.values()];
  if (!gs.length) return toast('Você ainda não está em nenhum servidor', true);
  const send = (g) => { dlg.close(); return sendServerInvite(g, uid); };
  const row = (g) => {
    const inside = g.members?.has(uid);
    return h('button.gpick' + (inside ? '.in' : ''), { disabled: inside, title: inside ? 'Já está neste servidor' : `Convidar para ${g.name}`, onclick: () => send(g) },
      g.icon ? h('img', { src: imgUrl(g.icon, 48), alt: '' }) : h('span.gi', initialsOf(g.name)), h('b', g.name), h('small', inside ? 'Já é membro' : 'Convidar'));
  };
  const dlg = modal(`Convidar ${user(uid).display_name}`, 'Escolha o servidor. O convite vai por mensagem direta.', h('div.gplist', gs.map(row)), [{ label: 'Cancelar', cls: 'link' }]);
}
export const initialsOf = (s) => (s || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 3).toUpperCase();
// mute: silencia a voz da pessoa só para você (nas chamadas)
export const isLocalMuted = (uid) => !!S.prefs.mutedUsers?.[uid];
// Ignorar (bloqueio leve, como o do Discord): a pessoa não fica sabendo; as mensagens dela aparecem recolhidas ("Mostrar")
// e não tocam som, não avisam nem contam como não lidas. Fica na conta (S.prefs.ignored) e vale em todos os aparelhos
export function ignoreItem(uid) {
  const on = isIgnored(uid);
  return { label: on ? 'Deixar de ignorar' : 'Ignorar', hint: on ? null : 'Recolhe as mensagens e corta os avisos, sem a pessoa saber', fn: () => {
    const m = (S.prefs.ignored ||= {}); if (on) delete m[uid]; else m[uid] = Date.now(); savePrefs();
    for (const list of S.messages.values()) for (const x of list) if (x.author_id === uid) delete x._show;
    import('./chat.js').then(c => c.renderMessages(true));
    toast(on ? `Você deixou de ignorar ${user(uid)?.display_name || 'essa pessoa'}` : `Você ignorou ${user(uid)?.display_name || 'essa pessoa'}: as mensagens ficam recolhidas`);
  } };
}
// ícone de microfone cortado: cinza se a própria pessoa se silenciou, vermelho se fui eu que a silenciei (mesmo ícone, só muda a cor)
// fill: microfone desligado com o ícone novo (o mesmo do .pb-mic); silenciado por você: ícone próprio, em todo lugar
export const muteIco = (v, fill) => { const lm = isLocalMuted(v.user_id), mm = !!v.mod_mute, ns = !!v.no_speak; return (v.mute || lm || mm || ns) && h('span.mico' + (lm || mm || ns ? '.lmute' : ''), { title: mm ? 'Mutado pela moderação' : ns ? 'Sem permissão para falar nesta sala' : lm ? 'Silenciado por você' : null }, icon(mm || ns ? 'micban' : lm ? 'silenciarpramim' : fill ? 'micofffill' : 'micoff', 14)); };
export function toggleLocalMute(uid) {
  const m = (S.prefs.mutedUsers ||= {});
  if (m[uid]) delete m[uid]; else m[uid] = true;
  savePrefs(); voice?.applyVolume(uid); renderVoiceUI();
  toast(m[uid] ? `${user(uid).display_name} silenciado para você` : `${user(uid).display_name} não está mais silenciado`);
}

export async function openDM(uid) {
  const dm = await tryApi('POST', '/dms', { user_id: uid }); if (!dm) return;
  S.dms.set(dm.id, dm); closeFloating(); go('@me', dm.id);
}
// quem está em voz numa sala que dá para entrar (e que não é a minha)
// menus da pessoa durante uma chamada (como no Discord)
function callUserMenu(e, uid, gid) {
  const g = gid && gid !== '@me' ? guild(gid) : null;
  if (uid === S.me.id) {
    const others = g ? g.channels.filter(c => c.type === 2 && c.id !== voice.channelId && chVisible(c)) : [];
    return menu(e, [
      { label: 'Perfil', fn: () => profile(e.target, uid, gid) },
      '-',
      { label: 'Mute', checked: voice.muted, fn: () => voiceToggle('mute') },
      { label: 'Deafen', checked: voice.deafened, fn: () => voiceToggle('deaf') },
      ...roomUserItems(uid), // time (public/voicerooms.js)
      g && { label: 'Editar perfil do servidor', fn: async () => { const n = await promptBox('Apelido neste servidor', 'Apelido', member(g.id, S.me.id)?.nickname || ''); if (n != null) tryApi('PATCH', `/guilds/${g.id}/members/me`, { nickname: n }); } },
      others.length > 0 && '-',
      others.length > 0 && { label: 'Mover para', sub: others.map(c => ({ label: chName(c), fn: () => joinVoice(c.id) })) },
      S.prefs.devMode && '-', S.prefs.devMode && { label: 'Copiar ID do usuário', fn: () => navigator.clipboard?.writeText(uid) },
    ]);
  }
  const rt = relType(uid), p = S.prefs, flag = (k) => !!p[k]?.[uid], flip = (k) => { const m = (p[k] ||= {}); if (m[uid]) delete m[uid]; else m[uid] = true; savePrefs(); voice?.applyVolume(uid); renderVoiceUI(); };
  const invites = [...S.guilds.values()].filter(x => !x.members?.has(uid));
  menu(e, [
    { label: 'Perfil', fn: () => profile(e.target, uid, gid) },
    { label: 'Mensagem', fn: async () => { const dm = await ensureDM(uid); if (dm) go('@me', dm.id); } },
    { label: 'Iniciar Ligação', fn: () => callUser(uid) },
    canCallInvite(uid) && { label: 'Convidar para a chamada', fn: () => sendCallInvite(uid) },
    userWatchItem(uid),
    // transmissão desta pessoa na sala em que estou: assistir (em destaque) ou parar de assistir
    ...(S.voice.get(uid)?.screen && S.voice.get(uid).channel_id === voice.channelId ? ['-', voice.closedStreams.has(uid)
      ? { label: 'Assistir à transmissão', icon: 'eye', fn: () => { watchOnly(uid); renderVoiceUI(); } }
      : { label: 'Parar de assistir à transmissão', icon: 'eyeoff', fn: () => { voice.closeStream(uid); if (S.focus === 's:' + uid) S.focus = null; renderVoiceUI(); } }] : []),
    '-',
    voice.peers.has(uid) && { node: volumeControl(voice, uid, 'mic') },
    voice.peers.get(uid)?.screenAudioEl && { node: volumeControl(voice, uid, 'screen') },
    '-',
    { label: 'Silenciar para mim', checked: isLocalMuted(uid), fn: () => toggleLocalMute(uid) }, // era "Mute": em inglês, ao lado de Ignorar e Bloquear, confundia (radar V23)
    { label: 'Silenciar Soundboard', checked: flag('sbMutedUsers'), fn: () => flip('sbMutedUsers') },
    S.voice.get(uid)?.fx && { label: `Ouvir sem efeito de voz (${fxInfo(S.voice.get(uid).fx)?.label || ''})`, checked: flag('noFxUsers'), fn: () => flip('noFxUsers') },
    { label: 'Desativar Vídeo', checked: flag('hiddenVideo'), fn: () => flip('hiddenVideo') },
    { label: 'Convidar para Servidor', sub: invites.length ? invites.map(x => ({ label: x.name, fn: () => sendServerInvite(x, uid) })) : [{ label: 'Já está em todos os seus servidores', fn: () => { } }] },
    rt === 1 ? { label: 'Remover Amizade', danger: true, fn: () => removeFriend(uid) }
      : rt === 3 ? { label: 'Aceitar Amizade', fn: () => tryApi('PUT', `/relationships/${uid}`, {}) }
      : rt === 4 ? { label: 'Cancelar Pedido de Amizade', fn: () => tryApi('DELETE', `/relationships/${uid}`) }
      : rt === 0 && { label: 'Adicionar Amizade', fn: () => tryApi('POST', '/relationships', { username: user(uid).username }).then(r => r && toast('Pedido enviado')) },
    rt !== 2 && ignoreItem(uid),
    rt !== 2 ? { label: 'Bloquear', danger: true, fn: () => blockUser(uid) } : { label: 'Desbloquear', fn: () => tryApi('DELETE', `/relationships/${uid}`) },
    ...(roomUserItems(uid).length ? ['-', ...roomUserItems(uid)] : []), // time, sussurrar, baixar a mão (public/voicerooms.js)
    // moderação continua disponível para quem tem permissão
    ...(voiceModItems(gid, uid).length ? ['-', ...voiceModItems(gid, uid)] : []),
    g && outranks(gid, uid) && (can(gid, PERM.MODERATE) || can(gid, PERM.BAN) || can(gid, PERM.KICK)) && '-',
    g && can(gid, PERM.MODERATE) && outranks(gid, uid) && (timedOutUntil(gid, uid) ? { label: 'Remover castigo', fn: () => removeTimeout(gid, uid) } : { label: 'Castigo…', danger: true, fn: () => timeoutDialog(gid, uid) }),
    g && can(gid, PERM.MODERATE) && outranks(gid, uid) && { label: 'Advertir…', fn: () => warnDialog(gid, uid) },
    g && can(gid, PERM.MODERATE) && uid !== S.me?.id && { label: 'Advertências', fn: () => warningsDialog(gid, uid) },
    g && can(gid, PERM.MANAGE_GUILD) && g.onboarding?.require_rules && uid !== g.owner_id && uid !== S.me.id && { label: 'Liberar sem aceite', fn: async () => { if (await tryApi('POST', `/guilds/${gid}/members/${uid}/rules-release`)) toast(`${user(uid).display_name} pode participar sem aceitar as regras`); } }, // registrado na auditoria
    g && can(gid, PERM.BAN) && outranks(gid, uid) && { label: 'Banir…', danger: true, fn: () => banDialog(gid, uid) },
    g && can(gid, PERM.KICK) && outranks(gid, uid) && { label: 'Expulsar', danger: true, fn: async () => { if (await confirmBox('Expulsar membro', `Expulsar ${user(uid).display_name}?`, 'Expulsar')) tryApi('DELETE', `/guilds/${gid}/members/${uid}`); } },
    S.prefs.devMode && { label: 'Copiar ID do usuário', fn: () => navigator.clipboard?.writeText(uid) },
  ]);
}
// silenciar os avisos de uma conversa direta (som, aviso, número e celular; server/pushalerts.js lê o mesmo ajuste). Não é o
// "Silenciar para mim", que cala a voz da pessoa nas chamadas
function muteDM(dm, v) {
  const c = ((S.prefs.notifyCfg ||= {}).channels ||= {}); if (v) c[dm.id] = v; else delete c[dm.id];
  savePrefs();
  if (v) dropMutedDMs(); else if (S.unread[dm.id]?.count) { S.mentions[dm.id] = S.unread[dm.id].count; renderRail(); updateTitle(); } // reativou: o número volta
  renderSide();
}
// desfazer amizade e bloquear: sempre por aqui, que pergunta antes. Devolvem true se a pessoa confirmou (Cancelar: false; Esc
// ou clicar fora: nada acontece). O texto diz o que o servidor faz (server/routes/users.js, messages.js e callinvites.js)
export async function removeFriend(uid) {
  if (!await confirmBox('Remover amizade', `Remover ${user(uid).display_name} dos seus amigos?`, 'Remover')) return false;
  await tryApi('DELETE', `/relationships/${uid}`); return true;
}
export async function blockUser(uid) {
  if (!await confirmBox('Bloquear usuário', `Bloquear ${user(uid).display_name}? Essa pessoa não vai poder mandar mensagem direta, pedido de amizade nem convite de chamada para você.${relType(uid) === 1 ? ' A amizade de vocês também é desfeita.' : ''}`, 'Bloquear')) return false;
  await tryApi('PUT', `/relationships/${uid}`, { type: 2 }); return true;
}
// silenciar os avisos da conversa com alguém. Sem conversa ainda: ela é criada aqui (nunca ao abrir o menu), sem trocar de
// tela, e fica fora da coluna até ter mensagem (side.js quietNew). Marcada antes do pedido: o DM_CREATE chega antes da resposta.
// Servidor recusou (regras não aceitas): o tryApi mostra o erro e nada é silenciado
async function muteUser(uid, v, at) {
  const had = dmWith(uid), q = (S.prefs.quietDMs ||= {}); if (!had) q[uid] = 1;
  const dm = had || await ensureDM(uid); if (!dm) { delete S.prefs.quietDMs?.[uid]; return; }
  muteDM(dm, v); toast(`Avisos de ${at} silenciados`);
}
// itens do menu da conversa e do menu da lista de amigos: um lugar só. at(): de onde sai o cartão do perfil
// iconRed: o desenho no rosa de perigo da paleta. "Ignorar" não entra aqui: está no menu da pessoa (perfil > Mais)
function personItems(uid, anchor) {
  const rt = relType(uid), at = '@' + shownName(uid), dm = dmWith(uid), muted = !!dm && channelMuted(dm.id);
  const servers = [...S.guilds.values()].filter(g => canInvite(g) && !g.members?.has(uid)), verb = (v) => ({ icon: 'dmsilenciar', label: () => [v + ' ', h('strong', at)], text: v + ' ' + at });
  return {
    profile: { label: 'Perfil', icon: 'dmprofile', fn: () => profile(anchor(), uid) },
    call: { label: 'Iniciar Ligação', icon: 'dmligar', fn: () => callUser(uid) },
    note: { label: noteOf(uid) ? 'Editar Nota' : 'Adicionar Nota', icon: 'dmnota', hint: 'Só você vê', fn: () => noteBox(uid) },
    ties: [
      { label: 'Convidar para Servidor', icon: 'invite', sub: servers.length ? servers.map(g => ({ label: g.name, fn: () => sendServerInvite(g, uid) })) : [{ label: 'Nenhum servidor para convidar', disabled: true }] },
      rt === 1 ? { label: 'Remover Amigo', icon: 'dmremover', iconRed: true, danger: true, fn: () => removeFriend(uid) }
        : rt === 3 ? { label: 'Aceitar Amizade', icon: 'plus', fn: () => tryApi('PUT', `/relationships/${uid}`, {}) }
        : rt === 4 ? { label: 'Cancelar Pedido', icon: 'dmremover', fn: () => tryApi('DELETE', `/relationships/${uid}`) }
        : rt === 0 && { label: 'Adicionar Amigo', icon: 'plus', fn: () => tryApi('POST', '/relationships', { username: user(uid).username }).then(x => x && toast('Pedido enviado')) },
      rt !== 2 ? { label: 'Bloquear', icon: 'dmbloquear', iconRed: true, danger: true, fn: () => blockUser(uid) } : { label: 'Desbloquear', icon: 'dmbloquear', iconRed: true, fn: () => tryApi('DELETE', `/relationships/${uid}`) }],
    mute: muted ? { ...verb('Reativar'), hint: muteHint(S.prefs.notifyCfg.channels[dm.id]), fn: () => { muteDM(dm, null); toast(`Avisos de ${at} reativados`); } }
      : { ...verb('Silenciar'), sub: MUTE_TIMES.map(([m, l]) => ({ label: l, fn: () => muteUser(uid, muteValue(m), at) })) },
  };
}
// menus de linha (clique direito, segurar no celular, tecla Menu ou Shift+F10): os mesmos dentro e fora de chamada. O
// userMenu, com jogos, apelido e moderação, continua em todos os outros lugares
let rowAsk = 0;
function rowMenu(e, uid, open) {
  if (botOf(uid) || uid === S.me.id) return userMenu(e, uid);
  // aberto pelo teclado: o evento vem sem botão do mouse (no Firefox, com a origem 6); o menu sai da linha, não do ponto que o navegador escolhe
  const byKey = e.button < 0 || e.mozInputSource === 6, r = byKey && e.currentTarget.getBoundingClientRect(), ask = ++rowAsk;
  if (byKey) { e.preventDefault(); e = { preventDefault() { }, target: e.currentTarget, clientX: r.left + 48, clientY: r.top + r.height / 2 }; }
  // desenhos ainda chegando (logo depois de abrir o app): espera por eles, para o menu não abrir em branco e piscar. Rede parada: abre assim mesmo
  const wait = !iconsReady() && loadIcons(); if (!wait) return open(e, byKey);
  e.preventDefault(); Promise.race([wait, new Promise(ok => setTimeout(ok, 1500))]).then(() => { if (ask === rowAsk) open(e, byKey); });
}
// linha da conversa (coluna de Mensagens)
export function dmMenu(e, dm) {
  const uid = dmPeer(dm).id;
  rowMenu(e, uid, (ev, byKey) => {
    const p = personItems(uid, () => ev.target);
    menu(ev, [
      { label: 'Marcar como Lido', icon: 'dmlido', disabled: !S.unread[dm.id] && !S.mentions[dm.id], fn: () => ack(dm.id, true) },
      '-',
      { label: isPinnedDM(uid) ? 'Desafixar' : 'Fixar', icon: 'fixardm', fn: () => togglePinDM(uid) },
      '-', p.profile, p.call, p.note, '-', ...p.ties, '-', p.mute,
    ], { keys: true, byKey, label: 'Ações da conversa', back: () => document.querySelector(`#side-list .dmrow[data-cid="${dm.id}"]`) });
  });
}
// linha da lista de amigos (home.js). A lista se redesenha sozinha (presença, jogo, chamada): a linha é achada pelo id na hora
export function friendMenu(e, uid) {
  const line = () => document.querySelector(`#home .frow[data-uid="${CSS.escape(uid)}"]`);
  rowMenu(e, uid, (ev, byKey) => {
    const p = personItems(uid, () => (ev.target.isConnected ? ev.target : line() || ev.target));
    menu(ev, [p.profile, { label: 'Mensagem', icon: 'circlebalao', fn: () => openDM(uid) }, p.call, p.note, '-', ...p.ties, '-', p.mute], { keys: true, byKey, label: 'Ações da pessoa', back: line });
  });
}
export function userMenu(e, uid, gid) {
  if (botOf(uid)) return botMenu(e, uid);
  if (voice?.channelId) return callUserMenu(e, uid, gid);
  if (uid === S.me.id) return menu(e, [{ label: 'Perfil', fn: () => profile(e.target, uid, gid) }, { label: 'Jogos e wishlist', fn: () => userGamesModal(uid) }, S.prefs.devMode && { label: 'Copiar ID do usuário', fn: () => navigator.clipboard?.writeText(uid) }]);
  const g = gid && gid !== '@me' ? guild(gid) : null, rt = relType(uid), muted = isLocalMuted(uid);
  menu(e, [
    { label: isPinnedDM(uid) ? 'Desafixar' : 'Fixar', fn: () => togglePinDM(uid) },
    { label: 'Perfil', fn: () => profile(e.target, uid, gid) },
    { label: 'Iniciar Ligação', fn: () => callUser(uid) },
    userWatchItem(uid),
    { label: 'Convidar para Servidor', fn: () => inviteToServer(uid) },
    { label: 'Jogos e wishlist', fn: () => userGamesModal(uid) },
    { label: myNick(uid) ? 'Mudar apelido para você…' : 'Apelido para você…', hint: 'Só você vê', fn: async () => { const n = await promptBox('Apelido para você', `Só você vê. Vazio volta para "${member(gid, uid)?.nickname || user(uid).display_name}".`, myNick(uid)); if (n != null) { setMyNick(uid, n); nickChanged(); } } },
    rt === 1 ? { label: 'Remover Amizade', danger: true, fn: () => removeFriend(uid) }
      : rt === 3 ? { label: 'Aceitar Amizade', fn: () => tryApi('PUT', `/relationships/${uid}`, {}) }
      : rt === 4 ? { label: 'Cancelar Pedido de Amizade', fn: () => tryApi('DELETE', `/relationships/${uid}`) }
      : rt === 0 && { label: 'Adicionar Amizade', fn: () => tryApi('POST', '/relationships', { username: user(uid).username }).then(r => r && toast('Pedido enviado')) },
    rt !== 2 && ignoreItem(uid),
    rt !== 2 ? { label: 'Bloquear', danger: true, fn: () => blockUser(uid) } : { label: 'Desbloquear', fn: () => tryApi('DELETE', `/relationships/${uid}`) },
    { label: muted ? 'Deixar de silenciar' : 'Silenciar para mim', fn: () => toggleLocalMute(uid) },
    dmWith(uid) && { label: 'Apagar minhas mensagens na conversa…', fn: () => openMyMessages({ places: [dmWith(uid).id], title: user(uid).display_name }) },
    voice?.peers.has(uid) && '-',
    voice?.peers.has(uid) && { node: volumeControl(voice, uid, 'mic') },
    voice?.peers.get(uid)?.screenAudioEl && { node: volumeControl(voice, uid, 'screen') },
    g && '-',
    ...voiceModItems(gid, uid), voiceModItems(gid, uid).length > 0 && '-',
    g && can(gid, PERM.MANAGE_ROLES) && outranks(gid, uid) && { label: 'Apelido no servidor…', fn: async () => { const n = await promptBox('Apelido no servidor', 'Apelido', member(gid, uid)?.nickname || ''); if (n != null) tryApi('PATCH', `/guilds/${gid}/members/${uid}`, { nickname: n }); } },
    g && can(gid, PERM.MODERATE) && outranks(gid, uid) && (timedOutUntil(gid, uid) ? { label: 'Remover castigo', fn: () => removeTimeout(gid, uid) } : { label: 'Castigo…', danger: true, fn: () => timeoutDialog(gid, uid) }),
    g && can(gid, PERM.MODERATE) && outranks(gid, uid) && { label: 'Advertir…', fn: () => warnDialog(gid, uid) },
    g && can(gid, PERM.MODERATE) && uid !== S.me?.id && { label: 'Advertências', fn: () => warningsDialog(gid, uid) },
    g && can(gid, PERM.MANAGE_GUILD) && g.onboarding?.require_rules && uid !== g.owner_id && uid !== S.me.id && { label: 'Liberar sem aceite', fn: async () => { if (await tryApi('POST', `/guilds/${gid}/members/${uid}/rules-release`)) toast(`${user(uid).display_name} pode participar sem aceitar as regras`); } }, // registrado na auditoria
    g && can(gid, PERM.BAN) && outranks(gid, uid) && { label: 'Banir…', danger: true, fn: () => banDialog(gid, uid) },
    g && can(gid, PERM.KICK) && outranks(gid, uid) && { label: 'Expulsar', danger: true, fn: async () => { if (await confirmBox('Expulsar membro', `Expulsar ${user(uid).display_name}?`, 'Expulsar')) tryApi('DELETE', `/guilds/${gid}/members/${uid}`); } },
    '-', S.prefs.devMode && { label: 'Copiar ID do usuário', fn: () => navigator.clipboard?.writeText(uid) },
  ]);
}
