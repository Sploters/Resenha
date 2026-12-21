// Mensagens do canal: carregar, desenhar, histórico em janela (corte do topo e do fim) e o elemento de cada mensagem.
import { gifEl, isGifMessage } from './gifs.js';
import { coverMedia, coverReason, freezeGif, isGifName } from './mediasafe.js';
import { lazy } from './lazy.js';
import { socialCard } from './media.js';
import { steamCard, steamApp } from './steamcard.js';
import { eventCard } from './events.js';
import { h, icon, avatar, md, stamp, clock, dayLabel, sameDay, onlyEmoji, isImageUrl, inviteCodes, callCodes, joinCodes, stripInvites, clipLinkIds, stripClipLinks, inviteText, skeleton, plainTs } from './util.js';
import { S, isIgnored, toast, tryApi, user, guild, channelById, mentionText, nameOf, roleColor, can, PERM, dmPeer, emojiPicker, lightbox, emojiUrl, roleDot, chVisible, customEmojiCodes, emojify } from './state.js';
import { chName } from './chnames.js';
import { pollCard } from './polls.js';
import { isJoin, groupJoins } from './joins.js';
// separador de dia: o de hoje vira a pílula amarela "HOJE" (pop.css, estilo Pop 15a)
const daySep = (t) => { const today = sameDay(t, Date.now()); return h('div.daysep' + (today ? '.today' : ''), h('span', today ? 'Hoje' : dayLabel(t))); };
import { track, stopTimer } from './ux.js';
import { postHead } from './forum.js';
import { callCard } from './callinvite.js';
import { THEME_CODE_RE, decodeTheme, styleName, stripThemeCodes, themeText } from './themes.js';
import { flaggedMap } from './mod.js';
import { translationBlock } from './translate.js';
import { unlockModal } from './e2ee.js';
import { voice, $, deferRender, mergeUser, detached, arriving } from './gateway.js';
import { ack, releaseUnreadHold } from './unread.js';
import { go } from './nav.js';
import { canPublish, publishPost } from './follows.js';
import { renderSide, shortWhen } from './side.js';
import { profile, userMenu } from './usermenu.js';
import { renderHomeIfHome, postTop, renderMain } from './mainview.js';
import { impColor, deleteMenu, inviteCard, oldJoinCard, themeCard, reactionFace, appendAttachments, clipEmbed } from './msgcards.js';
import { addMention, resolveMentions, emojiShown } from './plugins.js';
import { msgMenu, spoiled, spoilShown, coverSpoiler, refreshMsg, react, saveEdit, setReply, msgDblClick, jumpTo, detachedBar, mentionAvatar } from './msgactions.js';
import { trackSpot, restoreSpot } from './lastspot.js';
import { renderPending, renderTyping } from './composer.js';
import { TONES, toneCls } from './tone.js';
import { loadSeen, paintSeen, seenSent } from './seen.js';
import { renderMembers } from './members.js';
const importerMod = lazy('importer', () => import('./importer.js')); // carregado só quando usado (lazy.js)
// ---------- mensagens ----------
// Canal aberto depois de reconectar: pede as mais novas. Se o que estava na tela já era o fim do canal, a lista nova
// substitui (pega também edições e apagadas do meio-tempo); se a pessoa estava lendo mais acima, entram só as novas.
export async function catchUp(cid) {
  const cur = S.messages.get(cid); if (!cur || detached.has(cid)) return; // lendo mensagens antigas: as novas vêm ao rolar até o fim
  const after = (a, b) => a.length !== b.length ? a.length > b.length : a > b; // ids são números grandes em texto
  const last = cur.at(-1)?.id;
  const fresh = await tryApi('GET', `/channels/${cid}/messages?limit=50`); if (!fresh || S.messages.get(cid) !== cur) return;
  fresh.forEach(m => mergeUser(m.author));
  const box = $('#msgs'), atEnd = !box || box.stick !== false, overlap = !last || fresh.some(m => m.id === last) || fresh.length < 50;
  if (!overlap) { S.messages.delete(cid); S.loaded.delete(cid); if (S.view.cid === cid) loadChannel(cid); return; } // mais de 50 novas: recomeça do fim
  if (atEnd || !fresh.length) cur.splice(0, cur.length, ...cur.filter(m => fresh.length && after(fresh[0].id, m.id)), ...fresh);
  else for (const m of fresh) if (after(m.id, last)) cur.push(m);
  if (S.view.cid === cid) renderMessages(true);
}
// troca de canal que passou de 1 s: onde foi o tempo (servidor, montar as mensagens ou esperando outra coisa — a página
// ocupada com outra tarefa) e o que estava acontecendo (chamada, transmitindo, assistindo, conversa protegida). Só rótulos fixos.
function slowSwitch(ms, netMs, drawMs, cid) {
  const where = netMs > ms / 2 ? 'rede' : drawMs > ms / 2 ? 'desenho' : 'espera', ctx = [];
  if (voice?.channelId) ctx.push('chamada');
  if (voice?.screen) ctx.push('transmitindo');
  if ([...(voice?.peers?.values() || [])].some(p => p.streams?.screen)) ctx.push('assistindo');
  if (S.messages.get(cid)?.some(m => m.e2ee === true)) ctx.push('cripto');
  track('slow_switch', where + (ctx.length ? ':' + ctx.join('+') : ''));
}
// "Retomar de onde parou": ao abrir um canal com não lidas, guarda a primeira delas (vem do READY ou do gateway), marca uma
// linha "Novas" antes dela e mostra a tarja que pula até lá, como no Discord: sempre, mesmo com a 1ª não lida à vista (antes
// ela sumia nesse caso, e numa DM nova com 20 mensagens curtas ninguém via nada). Mesmo depois de dias sem abrir: o servidor
// calcula pela posição lida (read_states).
const newFrom = new Map(); // cid -> id da primeira não lida
const sinceLabel = (t) => {
  if (!t) return ''; const d = new Date(+t), now = new Date(), y = new Date(now); y.setDate(y.getDate() - 1);
  if (sameDay(t, now)) return 'hoje às ' + clock(t);
  if (sameDay(t, y)) return 'ontem às ' + clock(t);
  if (now - d < 6 * 864e5) return d.toLocaleDateString('pt-BR', { weekday: 'long' }).replace('-feira', '') + ' às ' + clock(t);
  return d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' });
};
function resumeBar(cid, un) {
  $('#resume-bar')?.remove();
  const box = $('#msgs'); if (!box) return;
  const n = un.count >= 100 ? '99+' : un.count;
  const bar = h('div#resume-bar',
    h('span', icon('totop', 16), `${n} ${un.count === 1 ? 'mensagem nova' : 'mensagens novas'}${un.first_at ? ' desde ' + sinceLabel(un.first_at) : ''}`),
    h('button.btn', { onclick: async () => { bar.remove(); await jumpTo(un.first_id); const sep = box.querySelector(':scope > .newsep'); if (sep) { box.stick = false; box.scrollTop += sep.getBoundingClientRect().top - box.getBoundingClientRect().top - 12; } } }, 'Retomar de onde parou'), // a linha "Novas" no topo: dá para ler dali para baixo
    h('button.ibtn', { title: 'Fechar', 'aria-label': 'Fechar', onclick: () => bar.remove() }, icon('x', 16)));
  box.before(bar); // faixa no topo do chat, no fluxo: não cobre o nome de ninguém (radar V9)
  // some quando a PESSOA rola até o fim (já passou pelas novas) ou no X. O chat abre no fim: aí só conta depois de ela subir
  // e voltar, para a tarja não sumir antes de ser vista. Rolagem do próprio app (imagem carregando, mensagem chegando) não conta.
  const gap = () => box.scrollHeight - box.scrollTop - box.clientHeight;
  let away = gap() > 40;
  const watch = () => {
    if (!bar.isConnected || S.view.cid !== cid) return box.removeEventListener('scroll', watch);
    if (Date.now() - (box.userAt || 0) > 1500) return; // box.userAt: última roda, toque ou tecla no chat (mainview.js stickToBottom)
    const g = gap(); if (g > 40) away = true; else if (away && g < 8) { bar.remove(); box.removeEventListener('scroll', watch); }
  };
  box.addEventListener('scroll', watch, { passive: true });
}
// "Marcar como não lida" com o canal aberto: a linha "Novas" vai para a mensagem escolhida
export function showNewFrom(cid, id) { newFrom.set(cid, id); if (S.view.cid === cid) renderMessages(true); }
// voltou de outra janela com a conversa aberta e chegaram mensagens enquanto isso: linha "Novas" e tarja, como ao abrir o
// canal (gateway.js, no focus da janela, antes do ack que apaga a não lida)
export function showUnreadOnReturn(cid, un) { const u = { ...un }; showNewFrom(cid, u.first_id); resumeBar(cid, u); }
// Alt + clique numa mensagem (como no Discord): marca como não lida a partir dela. Links e botões seguem normais
document.addEventListener('click', (e) => {
  if (!e.altKey || e.target.closest('a, button, input, textarea, video, audio')) return;
  const el = e.target.closest('#msgs .msg[data-mid]'), cid = S.view.cid; if (!el || !cid) return;
  const m = S.messages.get(cid)?.find(x => x.id === el.dataset.mid); if (!m || m.type === 1) return;
  e.preventDefault(); e.stopPropagation();
  import('./unread.js').then(u => u.markUnread(m)).then(d => showNewFrom(cid, d.first_id), (err) => toast(err.message, true));
}, true);
export async function loadChannel(cid) {
  const box = $('#msgs');
  releaseUnreadHold(cid); // trocou de canal: o "não lida" segurado no anterior acaba
  $('#resume-bar')?.remove();
  const un = S.unread[cid]?.first_id ? { ...S.unread[cid] } : null; // antes do ack, que apaga a não lida
  if (un) newFrom.set(cid, un.first_id); else if (!S.unread[cid]) newFrom.delete(cid);
  if (detached.delete(cid)) { S.messages.delete(cid); S.loaded.delete(cid); }
  // voltando a um chat lido para trás (até 300 guardadas): abre no fim, então monta só as 50 mais novas. As outras voltam
  // do servidor ao rolar para cima (~4 ms cada página). Antes eram montadas todas (300 mensagens = quadro de ~1 s na CPU 4x)
  const cached = S.messages.get(cid);
  if (cached) { S.messages.delete(cid); S.messages.set(cid, cached); } // vai para o fim: os abertos há mais tempo saem primeiro (pruneCachedChannels)
  if (cached && cached.length > OPEN_KEEP + 30) { cached.splice(0, cached.length - OPEN_KEEP); S.loaded.set(cid, false); }
  let netMs = 0; // telemetria: quanto da troca foi esperando o servidor
  if (!S.messages.has(cid)) {
    // conversa direta: o início dela (avatar grande e nome) costuma estar à vista, com poucas mensagens embaixo
    const dmSk = channelById(cid)?.type === 1;
    box.replaceChildren(dmSk ? h('div.skeleton.sk-msgs.sk-dm', h('div.sk-welcome', h('i.sk-av.big'), h('i.sk-bar.sk-wname')), ...skeleton('msgs', 4).children) : skeleton('msgs', 9));
    // mensagens que chegam ao vivo enquanto a lista vem do servidor: sem lista ainda, onMessage as descartava, e a resposta
    // (montada antes delas) também não as trazia. Sumiam até reabrir o canal. Agora ficam guardadas e entram no fim.
    const early = []; arriving.set(cid, early);
    const tf = performance.now(), list = await tryApi('GET', `/channels/${cid}/messages?limit=50`); netMs = performance.now() - tf;
    if (arriving.get(cid) === early) arriving.delete(cid);
    if (!list) return;
    if (S.messages.has(cid)) return loadChannel(cid); // outra carga do mesmo canal terminou antes: usa a dela
    const last = list[list.length - 1]?.id, newer = (a, b) => a.length !== b.length ? a.length > b.length : a > b; // ids numéricos em texto
    for (const m of early) if ((!last || newer(m.id, last)) && !list.some(x => x.id === m.id)) list.push(m);
    list.forEach(m => mergeUser(m.author));
    S.messages.set(cid, list); S.loaded.set(cid, list.length < 50);
  }
  if (S.view.cid !== cid || !channelById(cid)) return; // o canal sumiu enquanto a lista vinha (ex.: perdeu o cargo no servidor privado)
  const tr = performance.now(); renderMessages(false); ack(cid); renderTyping(); const drawMs = performance.now() - tr;
  if (un) resumeBar(cid, un); else restoreSpot(box, cid, jumpTo); // reabriu o app: volta para onde estava lendo (lastspot.js)
  requestAnimationFrame(() => { const ms = stopTimer('channel_switch', cid); if (ms > 1000) slowSwitch(ms, netMs, drawMs, cid); }); // telemetria: do clique até as mensagens na tela
  const msgs = $('#msgs');
  msgs.onscroll = async () => {
    // caixa que já saiu da tela (a tela foi remontada, como no READY que chega depois da cópia guardada): o rolar pendente
    // dela chegava com scrollTop 0 e buscava 50 mensagens antigas a cada abertura do app, guardadas sem desenhar
    if (!msgs.isConnected) return;
    farBar(cid, msgs); trackSpot(msgs, cid);
    if (!S.messages.get(cid)) return; // "Ir para o presente" recarregando o canal: a lista ainda não voltou
    if (detached.has(cid) && !msgs.dataset.loading && msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 80) {
      msgs.dataset.loading = 1; const cur = S.messages.get(cid), newer = await tryApi('GET', `/channels/${cid}/messages?limit=50&after=${cur[cur.length - 1]?.id}`); delete msgs.dataset.loading;
      if (S.messages.get(cid) !== cur || S.view.cid !== cid || !msgs.isConnected) return; // trocou de canal ou a lista foi refeita no meio
      if (newer?.length) { newer.forEach(x => mergeUser(x.author)); cur.push(...newer); keepAnchor(msgs, () => { if (cur.length > HIST_MAX) { cur.splice(0, cur.length - HIST_KEEP); S.loaded.set(cid, false); } renderMessages(true); }); }
      if (newer && newer.length < 50) { detached.delete(cid); $('#detached-bar')?.remove(); }
      return;
    }
    if (msgs.scrollTop > 40 || S.loaded.get(cid) || msgs.dataset.loading) return;
    msgs.dataset.loading = 1;
    const list = S.messages.get(cid), older = await tryApi('GET', `/channels/${cid}/messages?limit=50&before=${list[0]?.id}`);
    delete msgs.dataset.loading; if (!older) return;
    if (S.messages.get(cid) !== list) return; // a lista foi refeita no meio (pulo para uma mensagem, início do canal)
    if (S.view.cid !== cid || !msgs.isConnected) { if (older.length < 50) S.loaded.set(cid, true); list.unshift(...older); return; } // guarda; desenha quando voltar
    if (older.length < 50) S.loaded.set(cid, true);
    list.unshift(...older); const prevH = msgs.scrollHeight;
    if (!prependMessages(cid, older)) renderMessages(false);
    msgs.scrollTop = msgs.scrollHeight - prevH;
    if (list.length > HIST_MAX) dropNewest(cid);
  };
}
// "Ir para o presente" também ao ler para cima com tudo carregado, como no Discord: mais de 2 telas acima do fim mostra a
// barra; voltando a menos de 1 tela do fim, ela sai. Com as novas descartadas (detached), a barra fica até a rolagem trazê-las
// de volta (onscroll acima) ou o botão recarregar o fim. Post de fórum recém-aberto fica no topo de propósito: sem barra.
function farBar(cid, box) {
  if (detached.has(cid) || postTop === cid) return;
  const gap = box.scrollHeight - box.scrollTop - box.clientHeight;
  if (gap > 2 * box.clientHeight) detachedBar(cid, 'Você está vendo mensagens antigas');
  else if (gap < box.clientHeight) $('#detached-bar')?.remove();
}
function welcomeBlock(ch) {
  if (ch.type === 11) return postHead(ch); // post de fórum: o post inteiro no topo dos comentários
  if (ch.type === 1) { const p = user(dmPeer(ch).id); return h('div.welcome', avatar(p, 80, { status: false }), h('h1', p.display_name), h('p', `Este é o início do seu histórico de mensagens diretas com ${p.display_name}.`)); }
  // texto próprio do Resenha (antes era a frase do Discord traduzida); sala de voz não leva '#'
  if (ch.type === 2) return h('div.welcome.wl-room', h('div.big', icon('voice', 22)), h('h1', `Chat da sala ${chName(ch)}`), h('p', 'Links e recados para quem está na call.')); // versão compacta: ao lado da chamada ela gritava mais que os vídeos (radar V2)
  // "Manda aí" só com o canal vazio; com mensagens (rolou até o topo) é o começo do canal, e a 1ª mensagem que chega troca o texto
  const empty = !(S.messages.get(ch.id) || []).length;
  return h('div.welcome', h('div.big', icon('hash', 40)), h('h1', `#${chName(ch)}`), h('p' + (empty ? '.wl-empty' : ''), empty ? 'Primeira mensagem do canal. Manda aí.' : chStart(ch)),
    startGuide(ch));
}
// servidor recém-criado, só com você: o que fazer agora, com a diferença entre canal de texto e sala de voz explicada
// (quem nunca usou Discord não sabe que "Geral" com alto-falante é uma chamada que fica sempre aberta)
function startGuide(ch) {
  const g = ch.guild_id && guild(ch.guild_id);
  if (!g || (g.members?.size ?? 2) > 1) return null;
  const room = g.channels.filter(c => c.type === 2 && chVisible(c)).sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0];
  const step = (n, t, d, btn) => h('li.sg-step', h('span.sg-n', String(n)), h('div.sg-t', h('b', t), h('small', d)), btn);
  return h('div.start-guide', h('h3', 'Seu servidor está pronto. E agora?'),
    h('ol',
      step(1, 'Chame seus amigos', 'Mande o link de convite. Quem entrar já cai aqui.',
        h('button.btn.sm', { type: 'button', onclick: () => import('./rail.js').then(m => m.inviteModal(g)) }, icon('invite', 16), 'Convidar')),
      step(2, 'Escreva aqui embaixo', `Canais com # (como #${chName(ch)}) são para mensagens. Elas ficam guardadas para quem chegar depois.`),
      room && step(3, 'Fale por voz', `Salas com alto-falante (como ${chName(room)}) são chamadas sempre abertas: entre quando quiser, saia quando quiser.`,
        h('button.btn.sm.green', { type: 'button', onclick: () => go(g.id, room.id) }, icon('voice', 16), 'Abrir a sala'))));
}
const chStart = (ch) => `Este é o começo do canal #${chName(ch)}.`;
// linha fina que liga as mensagens seguidas do mesmo autor: marca com classe quem tem uma .cont logo depois (.tnext) em
// vez de .msg.first:has(+ .msg.cont) no CSS, que o navegador reavaliava a cada recálculo de estilo do chat (~26 ms
// no teste com a CPU 4x mais lenta). Um observador no #msgs remarca só os vizinhos do que entrou ou saiu.
const isCont = (el) => !!(el?.classList?.contains('cont') && el.classList.contains('msg'));
function threadMark(el) { if (el?.classList?.contains('msg')) { const n = isCont(el.nextElementSibling); if (el.classList.contains('tnext') !== n) el.classList.toggle('tnext', n); } }
export function threadWatch(box) {
  new MutationObserver((recs) => {
    const touched = new Set();
    for (const r of recs) {
      if (r.addedNodes.length > 40) { for (const el of box.children) threadMark(el); return; } // montou o chat inteiro
      touched.add(r.previousSibling?.nodeType === 1 ? r.previousSibling : r.previousSibling?.previousElementSibling);
      for (const n of r.addedNodes) if (n.nodeType === 1) { touched.add(n); touched.add(n.previousElementSibling); }
    }
    for (const el of touched) threadMark(el);
  }).observe(box, { childList: true });
  // .rolando enquanto a PESSOA rola (e 1,2 s depois): a data grudada no topo só aparece nesse tempo (ux.css .daysep). A
  // rolagem que o próprio app faz (descer até o fim ao abrir, imagem carregando) não conta: só a que vem logo depois de
  // roda do mouse, toque, tecla ou clique na barra. Só troca a classe no começo e no fim, não a cada evento
  let idle = 0, intent = -Infinity;
  const mark = () => { intent = performance.now(); };
  for (const ev of ['wheel', 'touchmove', 'keydown', 'pointerdown']) box.addEventListener(ev, mark, { passive: true });
  box.addEventListener('scroll', () => {
    if (performance.now() - intent > 1500) return;
    if (!box.classList.contains('rolando')) box.classList.add('rolando', 'rolou'); // .rolou: a data grudada só ganha o fade depois da 1ª rolagem
    clearTimeout(idle); idle = setTimeout(() => box.classList.remove('rolando'), 1200);
  }, { passive: true });
  return box;
}
// as fotos das últimas mensagens são o maior elemento da tela ao abrir o canal no fim (o LCP no celular): pedem na hora,
// na frente das outras imagens, em vez de esperar o loading=lazy (que só pede depois do layout, junto com avatares e
// capas). Só as 2 últimas; as de cima continuam preguiçosas (Lighthouse mobile, 2026-12-05: LCP de 11,4 s)
function heroImgs(frag) {
  const imgs = frag.querySelectorAll('.msg .mgrid img');
  for (const im of [...imgs].slice(-2)) { im.fetchPriority = 'high'; im.loading = 'eager'; }
}
export function renderMessages(keepPos) {
  const box = $('#msgs'); if (!box) return;
  const ch = channelById(S.view.cid); if (!ch) return; // canal que sumiu da lista (perdeu o acesso): nada a desenhar
  const list = S.messages.get(ch.id) || [];
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 120, old = box.scrollTop;
  // monta tudo fora da página e entra de uma vez (antes: um append por mensagem direto no chat)
  const frag = document.createDocumentFragment(); frag.append(h('div.grow')); if (S.loaded.get(ch.id)) frag.append(welcomeBlock(ch));
  let prev = null; const nf = newFrom.get(ch.id);
  for (const m of list) {
    if (!prev || !sameDay(prev.created_at, m.created_at)) frag.append(daySep(m.created_at));
    if (m.id === nf) frag.append(h('div.newsep', h('span', 'Novas'))); // também quando a 1ª não lida é a 1ª carregada (DM nova)
    frag.append(msgEl(m, prev && sameDay(prev.created_at, m.created_at) ? prev : null)); prev = m;
  }
  const stick = !(keepPos && !near);
  if (stick) heroImgs(frag);
  groupJoins(frag); // entradas seguidas numa linha só (public/joins.js)
  box.replaceChildren(frag);
  if (S.pending.length) renderPending();
  box.stick = stick;
  box.scrollTop = box.stick ? box.scrollHeight : old;
  paintSeen(); loadSeen(ch.id); // "quem já viu" (public/seen.js)
  if (ch.type === 11 && postTop === ch.id) { box.stick = false; box.scrollTop = 0; } // post aberto agora: fica no topo (o post) até a pessoa rolar ou comentar // post aberto agora: começa pelo post (como no Reddit), não pelo último comentário
}
// Histórico mais antigo chegou (rolou até o topo): põe só as mensagens novas no começo. Antes o chat inteiro era montado de
// novo a cada página (50, 100, 150… mensagens), travando a rolagem num PC fraco (quadro de ~650 ms com 350 mensagens).
function prependMessages(cid, older) {
  const box = $('#msgs'), list = S.messages.get(cid); if (!box || S.view.cid !== cid || !older.length || !list) return false;
  const first = list[older.length], firstEl = first && box.querySelector(`:scope > [data-mid="${first.id}"]`); // a que estava no topo
  const grow = box.querySelector(':scope > .grow'); if (!firstEl || !grow) return false;
  const ch = channelById(cid), frag = document.createDocumentFragment(); let prev = null;
  if (S.loaded.get(cid) && !box.querySelector(':scope > .welcome')) frag.append(welcomeBlock(ch));
  const nf = newFrom.get(cid);
  for (const m of older) {
    if (!prev || !sameDay(prev.created_at, m.created_at)) frag.append(daySep(m.created_at));
    if (m.id === nf) frag.append(h('div.newsep', h('span', 'Novas')));
    frag.append(msgEl(m, prev && sameDay(prev.created_at, m.created_at) ? prev : null)); prev = m;
  }
  // fronteira: a antiga primeira mensagem pode agrupar com a anterior, e o separador de dia dela pode sobrar (a linha
  // "Novas", se ela era a 1ª não lida, fica entre o separador e a mensagem)
  let above = firstEl.previousElementSibling; if (above?.classList.contains('newsep')) above = above.previousElementSibling;
  const sep = above?.classList.contains('daysep') ? above : null;
  const same = sameDay(prev.created_at, first.created_at);
  if (sep && same) sep.remove();
  firstEl.replaceWith(msgEl(first, same ? prev : null));
  grow.after(frag); groupJoins(box);
  return true;
}
export function appendMessage(m) {
  const box = $('#msgs'), list = S.messages.get(m.channel_id); if (!box) return;
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 160 || m.author_id === S.me.id;
  const prev = list[list.length - 2];
  if (!prev || !sameDay(prev.created_at, m.created_at)) box.append(daySep(m.created_at));
  const mel = msgEl(m, prev && sameDay(prev.created_at, m.created_at) ? prev : null);
  // animação de entrada só na própria mensagem: em cada quadro dela o Chrome recompõe as camadas do chat inteiro (receber
  // 30 mensagens dos outros: 4,8 s de trabalho da página com a animação, 1,0 s sem, CPU 4x)
  if (m.author_id === S.me.id) { mel.classList.add('fresh'); setTimeout(() => mel.classList.remove('fresh'), 700); }
  box.append(mel); if (isJoin(m)) groupJoins(box);
  const wp = box.querySelector(':scope > .welcome p.wl-empty'); if (wp) { wp.classList.remove('wl-empty'); wp.textContent = chStart(channelById(m.channel_id)); }
  seenSent(m); paintSeen(); // quem mandou leu até a própria mensagem: o "visto" dele anda (public/seen.js)
  if (near) { box.stick = true; trimChat(m.channel_id); box.scrollTop = box.scrollHeight; }
}
// Canal aberto por horas: as mensagens que chegam iam se acumulando no chat e na memória para sempre (~900 por hora num
// canal movimentado). Com a pessoa no fim da conversa, passando de CHAT_MAX ficam as CHAT_KEEP mais novas; rolar até o topo
// busca as antigas de novo no servidor (o mesmo caminho do histórico).
const CHAT_MAX = 250, CHAT_KEEP = 150, OPEN_KEEP = 50;
// Canais que já foram abertos e ficaram para trás continuam recebendo as novas (gateway: onMessage) e a lista crescia sem
// parar enquanto a pessoa estava em outro canal (trimChat só olha o canal na tela). De minuto em minuto: lista grande fora
// da tela volta às OPEN_KEEP mais novas (o mesmo corte que o loadChannel faria ao reabrir) e, passando de CACHE_CHANNELS
// canais guardados, os abertos há mais tempo saem (reabrir busca de novo no servidor, como no primeiro acesso).
const CACHE_CHANNELS = 40;
export function pruneCachedChannels() {
  const here = S.view.cid; let extra = S.messages.size - CACHE_CHANNELS;
  for (const [cid, list] of [...S.messages]) {
    if (cid === here || detached.has(cid) || arriving.has(cid)) continue;
    if (extra > 0) { S.messages.delete(cid); S.loaded.delete(cid); extra--; continue; }
    if (list.length > CHAT_MAX) { list.splice(0, list.length - OPEN_KEEP); S.loaded.set(cid, false); }
  }
}
setInterval(pruneCachedChannels, 60e3);
// Lendo o histórico para cima: o chat guarda no máximo HIST_MAX mensagens. Passando disso, as mais novas saem de baixo e o
// chat fica "vendo mensagens antigas" (rolar até o fim busca de novo; o botão volta ao presente). Descendo de volta, saem as
// de cima. Antes cada página de 50 se somava para sempre: lendo 2.000 mensagens para trás eram 2.000 no chat e cada
// redesenho passava por todas (scripts/history-window-test.mjs).
const HIST_MAX = 300, HIST_KEEP = 200;
function dropNewest(cid) {
  const list = S.messages.get(cid), box = $('#msgs'); if (!list || !box || list.length <= HIST_MAX) return;
  const cut = list.splice(HIST_KEEP);
  for (const m of cut) box.querySelector(`:scope > [data-mid="${m.id}"]`)?.remove();
  while (box.lastElementChild?.classList.contains('daysep')) box.lastElementChild.remove(); // separador de dia que ficou sem mensagem
  groupJoins(box);
  box.stick = false; detached.add(cid); detachedBar(cid, 'Você está vendo mensagens antigas');
}
// redesenho que tira coisas de cima: a mensagem que estava no topo da tela continua no mesmo lugar
function keepAnchor(box, fn) {
  const top = box.getBoundingClientRect().top, el = [...box.querySelectorAll(':scope > [data-mid]')].find(e => e.getBoundingClientRect().bottom > top);
  const id = el?.dataset.mid, off = el ? el.getBoundingClientRect().top - top : 0;
  fn();
  const again = id && box.querySelector(`:scope > [data-mid="${id}"]`); if (again) box.scrollTop += again.getBoundingClientRect().top - top - off;
  // o redesenho marcava "grudado no fim" se estava perto dele: um avatar carregando depois (mainview.js stickToBottom) levava
  // a pessoa para o fim e tirava da tela o que ela lia (ex.: a linha "Novas" depois de "Retomar de onde parou")
  if (again) box.stick = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
}
function trimChat(cid) {
  const list = S.messages.get(cid), box = $('#msgs'); if (!list || list.length <= CHAT_MAX || !box || S.view.cid !== cid || detached.has(cid)) return;
  const cut = list.length - CHAT_KEEP, first = list[cut], firstEl = box.querySelector(`:scope > [data-mid="${first.id}"]`); if (!firstEl) return;
  list.splice(0, cut); S.loaded.set(cid, false);
  const grow = box.querySelector(':scope > .grow');
  while (grow && grow.nextSibling && grow.nextSibling !== firstEl) grow.nextSibling.remove(); // mensagens, separadores e o "começo do canal"
  grow.after(daySep(first.created_at)); firstEl.replaceWith(msgEl(first, null)); // a nova primeira não agrupa com quem saiu
  groupJoins(box);
}
export function applyUser(d, quiet) { // quiet: muitos de uma vez (PRESENCE_SYNC), quem chamou redesenha
  const old = S.users.get(d.id), presence = !!old && presenceOnly(old, d);
  S.users.set(d.id, d); if (d.id === S.me.id) S.me = d;
  for (const dm of S.dms.values()) dm.recipients = dm.recipients.map(r => r.id === d.id ? d : r);
  for (const r of S.rels.values()) if (r.user.id === d.id) r.user = d;
  // só status/aparelho mudou (o caso comum: alguém entrou ou saiu): as mensagens não mostram status, e a lista de canais
  // de um servidor só mostra quem está em sala. Antes cada entrada/saída redesenhava o chat e a lista lateral inteiros.
  if (quiet) return;
  const g = guild(S.view.gid);
  if (!presence || d.id === S.me.id || !g || S.voice.has(d.id)) renderSide();
  if (!g || g.members.has(d.id)) renderMembers();
  if (!presence) refreshAuthors(d.id);
  if (S.view.kind === 'home' && !deferRender(renderHomeIfHome)) renderMain();
}
const PRESENCE_KEYS = new Set(['status', 'platforms']);
function presenceOnly(a, b) { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!PRESENCE_KEYS.has(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false; return true; }
export function refreshAuthors(uid) { if ($('#msgs') && S.view.cid && S.messages.get(S.view.cid)?.some(m => m.author_id === uid)) renderMessages(true); }

export const ctxFor = (gid) => ({ userName: (id) => (S.users.has(id) ? nameOf(id, gid) : null), roleOf: (id) => S.guilds.get(gid)?.roles.find(r => r.id === id), emojiUrl });
// emoji que a lista do aparelho não tinha chegou do servidor (state.js emojiUrl): redesenha o chat uma vez, com a imagem
let emoRedraw = 0;
document.addEventListener('emoji-found', () => { clearTimeout(emoRedraw); emoRedraw = setTimeout(() => renderMessages(true), 150); });
// edição: <@id> e <@&id> aparecem como @Nome no campo e voltam a ser a menção ao salvar (resolveMentions, como no
// compositor). Só troca onde a volta é garantida (início, espaço ou "(" antes; fim, espaço ou pontuação depois); o resto fica cru
const MEN_AFTER = /^($|[\s.,!?;:)])/;
export function namesForEdit(ta, text, gid) {
  return String(text || '').replace(/<@(!?|&)(\d+)>/g, (all, k, id, at, str) => {
    if ((at && !/[\s(]/.test(str[at - 1])) || !MEN_AFTER.test(str.slice(at + all.length, at + all.length + 1))) return all;
    const name = k === '&' ? S.guilds.get(gid)?.roles.find(r => r.id === id)?.name : (S.users.has(id) ? nameOf(id, gid) : null);
    const key = (k === '&' ? '&' : '') + id, had = ta._men?.get('@' + name);
    if (!name || name.startsWith('@') || (had && had !== key)) return all; // dois com o mesmo nome: o segundo fica cru
    addMention(ta, name, key); return '@' + name;
  // emoji do servidor: <:nome:id> aparece como :nome: e volta ao código ao salvar (customEmojiCodes); colado em letra/número fica cru
  }).replace(/<a?:(\w+):\d+>/g, (all, name, at, str) => {
    if ((at && /[<\w]/.test(str[at - 1])) || /\d/.test(str[at + all.length] || '')) return all;
    const had = ta._emo?.get(name); if (had && had !== all) return all;
    return emojiShown(ta, all);
  });
}
// combo de reação (server/routes/messages.js): 1 = esquentou (5+ em 1 min), 2 = COMBO (10+). Subiu de nível com a
// mensagem na tela: anima uma vez (.combo-up); ao abrir o chat, só mostra o nível guardado
const comboSeen = new Map(); // 'mensagem|emoji' -> nível já mostrado
function comboCls(mid, r) {
  const k = mid + '|' + r.emoji, lv = r.combo || 0, was = comboSeen.get(k);
  if (comboSeen.size > 5000) comboSeen.clear();
  if (lv) comboSeen.set(k, lv);
  return lv ? '.combo' + lv + (was !== undefined && lv > was ? '.combo-up' : '') : (comboSeen.set(k, 0), '');
}
export function msgEl(m, prev) {
  const ch = channelById(m.channel_id), gid = ch?.guild_id, mine = m.author_id === S.me.id;
  const grouped = prev && prev.author_id === m.author_id && (prev.imported?.n || '') === (m.imported?.n || '') && m.created_at - prev.created_at < 600000 && !m.reply && !S.prefs.compact && prev.type !== 1;
  // importada do Discord com o nome original (ninguém daqui): nome e inicial dele, sem perfil (server/importer.js)
  const impName = m.imported?.n, a = impName ? { id: 'imp', display_name: impName, color: impColor(impName) } : user(m.author_id), col = impName ? null : roleColor(gid, m.author_id);
  const mentioned = m.mentions?.includes(S.me.id) || (m.content || '').includes(`<@${S.me.id}>`);
  if (m.type === 1) {
    const el = h('div.msg.system', { 'data-mid': m.id }, h('span.arrow', icon(/^importou /.test(m.content) ? 'inbox' : /^platinou /.test(m.content) ? 'trophy' : 'arrowr', 18)), h('span', h('b', { style: { color: col || 'var(--header)' } }, nameOf(m.author_id, gid)), ' ' + m.content), h('span.ts', stamp(m.created_at)),
    /^importou /.test(m.content) ? h('button.btn.link.sm', { onclick: () => importerMod.call('undoImportModal', ch) }, 'Ver importações')
      : h('button.btn.grey.wave', { onclick: () => tryApi('POST', `/channels/${m.channel_id}/messages`, { content: `👋 Bem-vindo(a), <@${m.author_id}>!` }) }, icon('smile', 18), 'Dar boas-vindas'));
    if (isJoin(m)) el._join = m; // entradas seguidas viram uma linha (public/joins.js)
    return el;
  }
  if (isIgnored(m.author_id) && !m._show && m.author_id !== S.me.id) return h('div.msg.flagged.ignored', { 'data-mid': m.id, oncontextmenu: (e) => msgMenu(e, m) }, icon('eyeoff', 16),
    h('span', 'Mensagem ignorada'), h('button.btn.link.sm', { onclick: () => { m._show = true; refreshMsg(m); } }, 'Mostrar'));
  if (flaggedMap.has(m.id) && !m._show) return h('div.msg.flagged', { 'data-mid': m.id, oncontextmenu: (e) => msgMenu(e, m) }, icon('shield', 16),
    h('span', flaggedMap.get(m.id) === 'spam' ? `Você marcou esta mensagem de ${nameOf(m.author_id, gid)} como spam. ` : `Você denunciou esta mensagem de ${nameOf(m.author_id, gid)}. `), // a denúncia tem vários motivos (radar V15)
    h('button.btn.link.sm', { onclick: () => { m._show = true; refreshMsg(m); } }, 'Mostrar'));
  const el = h('div.msg' + (grouped ? '.cont' : '.first') + (mentioned ? '.mentioned' : '') + (S.editing === m.id ? '.editing' : '') + (S.replyTo?.id === m.id ? '.qr-target' : ''), { 'data-mid': m.id, oncontextmenu: (e) => msgMenu(e, m), ondblclick: (e) => msgDblClick(e, m) });
  if (!grouped) el.append(h('div.av', { onclick: (e) => !impName && profile(e.currentTarget, m.author_id, gid) }, avatar(a, 40, { status: false })));
  else el.append(h('div.time-s', clock(m.created_at)));
  if (m.reply) el.append(h('div.reply-ref', { onclick: () => jumpTo(m.reply.id) },
    m.reply.deleted ? h('i', 'A mensagem original foi excluída') : [avatar(user(m.reply.author.id), 16, { status: false }), h('span.rn', '@' + nameOf(m.reply.author.id, gid)), emojify(h('span.rt' + toneCls(m.reply.tone), plainTs(inviteText(themeText(mentionText(m.reply.content, gid, true)))) || 'Clique para ver o anexo'))]));
  if (!grouped) el.append(h('div.head', impName ? h('span.author.imp-author', impName) : styleName(h('span.author', { style: col ? { color: col } : null, onclick: (e) => profile(e.currentTarget, m.author_id, gid), oncontextmenu: (e) => { e.stopPropagation(); userMenu(e, m.author_id, gid); } }, nameOf(m.author_id, gid)), a.name_style), !impName && roleDot(gid, m.author_id),
    m.imported && h('span.imp-tag', { title: `Importada do Discord por ${user(m.imported.by)?.display_name || 'alguém'}${m.imported.re ? ' · respondia a ' + m.imported.re : ''}` }, icon('inbox', 11), 'Discord'), h('span.ts', stamp(m.created_at)), m.published && h('span.pub-tag', { title: 'Publicado para os servidores que seguem este canal' }, 'Publicado'), m.pinned && h('span.pin', icon('pin', 12)), m.e2ee === true && h('span.e2-ic', { title: 'Protegida de ponta a ponta' }, icon('lock', 12))));
  if (m.forwarded) el.append(h('div.fwd-tag', icon('arrowr', 14), 'Encaminhada'));
  if (m.crosspost) { const x = m.crosspost, src = channelById(x.channel_id); // veio de um canal de anúncios seguido (public/follows.js)
    el.append(h(src ? 'button.fwd-tag.xpost-tag' : 'div.fwd-tag.xpost-tag', src ? { type: 'button', title: 'Ir para o post original', onclick: () => { go(src.guild_id, src.id); setTimeout(() => jumpTo(x.message_id), 600); } } : { title: 'Veio de um canal de anúncios seguido' },
      icon('announcefill', 14), `${x.guild_name} · #${x.channel_name}`)); }
  const spoilFrom = el.childNodes.length; // daqui para baixo (texto, cartões, anexos) é o que o spoiler cobre
  if (S.editing === m.id) {
    const save = () => saveEdit(m, customEmojiCodes(resolveMentions(ta, ta.value), ta._emo, gid));
    const ta = h('textarea', { rows: 1, onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); } if (e.key === 'Escape') { S.editing = null; renderMessages(true); } } });
    ta.value = namesForEdit(ta, m.content, gid);
    el.append(h('div.edit-box', ta, h('div.edit-hint', 'esc para ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); S.editing = null; renderMessages(true); } }, 'cancelar'), ' • enter para ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); save(); } }, 'salvar'))));
    setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 0);
  } else if (typeof m.e2ee === 'string') { // protegida e não abriu aqui (trancada neste aparelho, chave apagada ou adulterada)
    el.append(h('div.body.e2-locked', h('span', m.content), m.e2ee === 'locked' && h('button.btn.link.sm', { onclick: () => unlockModal() }, 'Desbloquear')));
  } else if (m.content) {
    const body = h('div.body'), shared = THEME_CODE_RE.test(m.content) && decodeTheme(m.content), invites = inviteCodes(m.content), calls = callCodes(m.content), joins = joinCodes(m.content);
    let shown = shared ? stripThemeCodes(m.content) : m.content; // o código do tema não aparece, só o bloco
    if (invites.length || calls.length || joins.length) shown = stripInvites(shown); // o link do convite também vira só o cartão
    const clipIds = m.clip ? [] : clipLinkIds(shown); if (clipIds.length) shown = stripClipLinks(shown); // link de clipe: só o cartão
    if (m.poll || m.event) shown = ''; // enquete / anúncio de evento: o cartão mostra tudo
    if (m.clip) shown = ''; // clipe: o cartão mostra o título
    const gifOnly = !m.poll && !shared && isGifMessage(shown); if (gifOnly) shown = ''; // só um GIF: mostra a imagem, sem o link
    if (shown) body.innerHTML = md(shown, ctxFor(gid));
    if (shown && onlyEmoji(shown.replace(/<a?:\w+:\d+>/g, '😀'))) body.classList.add('emoji-big');
    if (shown && TONES[m.tone]) body.classList.add('tone-' + m.tone); // tom: 📢 gritar / 🤫 baixinho (public/tone.js)
    if (m.edited_at) body.append(h('span.edited', '(editado)'));
    if (shared) body.append(themeCard(shared));
    for (const code of invites) body.append(inviteCard(code));
    for (const id of calls) body.append(callCard(id));
    if (joins.length) body.append(oldJoinCard());
    for (const id of clipIds) body.append(clipEmbed(id, m));
    if (m.poll) body.append(pollCard(m));
    if (m.event) body.append(eventCard(m.event));
    if (gifOnly && S.prefs.embedLinks !== false) body.append(coverMedia(gifEl(m.content.trim(), (u) => lightbox(u)), coverReason(m), m.id + ':gif')); else if (gifOnly) body.append(h('a', { href: m.content.trim(), target: '_blank', rel: 'noopener' }, m.content.trim()));
    if (S.prefs.embedLinks !== false) for (const url of (shown.match(/https?:\/\/\S+/g) || []).filter(isImageUrl).slice(0, 3)) { const im = h('img', { src: url, loading: 'lazy', referrerPolicy: 'no-referrer', onclick: () => lightbox(url) }), box = h('div.attach', im); if (isGifName(url)) freezeGif(im, url, box); body.append(coverMedia(box, coverReason(m), m.id + ':' + url)); }
    if (S.prefs.embedLinks !== false) for (const card of [...new Set((shown.match(/https?:\/\/[^\s<>)]+/g) || []))].slice(0, 6).map(socialCard).filter(Boolean).slice(0, 3)) body.append(coverMedia(card, coverReason(m), m.id + ':social')); // YouTube/Shorts/TikTok/Reels (media.js)
    if (S.prefs.embedLinks !== false) { const seen = new Set(); for (const url of (shown.match(/https?:\/\/[^\s<>)]+/g) || []).slice(0, 10)) { const id = steamApp(url); if (id && !seen.has(id) && seen.size < 3) { seen.add(id); body.append(steamCard(url)); } } } // loja da Steam (steamcard.js)
    body.querySelectorAll('.spoiler').forEach(s => (s.onclick = () => s.classList.add('shown')));
    body.querySelectorAll('.mention[data-uid]').forEach(s => { s.onclick = () => profile(s, s.dataset.uid, gid); const u = S.users.get(s.dataset.uid); if (u) s.prepend(mentionAvatar(u)); });
    el.append(body);
    const tr = translationBlock(m, (t) => { const d = h('div.body'); d.innerHTML = md(t, ctxFor(gid)); return d; });
    if (tr) el.append(tr);
  }
  appendAttachments(el, m, mine || (gid && can(gid, PERM.MANAGE_MESSAGES)));
  if (m.forwarded) { const f = m.forwarded, src = channelById(f.channel_id); // de onde veio: abre a original se você também vê aquele canal
    el.append(h(src ? 'button.fwd-from' : 'div.fwd-from', src ? { type: 'button', title: 'Ir para a mensagem original', onclick: () => { go(src.guild_id || '@me', src.id); setTimeout(() => jumpTo(f.message_id), 600); } } : null, f.from || 'Outra conversa', ' · ', shortWhen(f.created_at))); }
  if (S.editing !== m.id && spoiled(m) && !spoilShown.has(m.id)) coverSpoiler(el, spoilFrom, m);
  if (m.reactions?.length) el.append(h('div.reactions', m.reactions.map(r => h('div.react' + (r.users.includes(S.me.id) ? '.me' : '') + comboCls(m.id, r), { title: r.users.map(u => nameOf(u, gid)).join(', '), onclick: () => react(m, r.emoji, !r.users.includes(S.me.id)) }, reactionFace(r.emoji), h('span', r.users.length), r.combo >= 2 && h('b.combo-tag', 'COMBO')))));
  // reações rápidas (os 3 emojis que você mais usou; 👍 😂 🔥 até ter): montadas só quando o mouse passa na mensagem, para
  // não somar centenas de botões no chat. Desligam em Aparência (prefs.quickReacts === false)
  const quick = S.prefs.quickReacts !== false && m.type !== 1 && h('span.tq');
  if (quick) el.addEventListener('pointerenter', () => {
    if (quick.childElementCount) return;
    const rec = (Array.isArray(S.prefs.emojiRecent) ? S.prefs.emojiRecent : []).slice(0, 3), list = [...rec, ...['👍', '😂', '🔥'].filter(x => !rec.includes(x))].slice(0, 3);
    quick.replaceChildren(...list.map(em => h('button.tq-r', { title: 'Reagir com ' + em, onclick: () => { const r = m.reactions?.find(x => x.emoji === em); react(m, em, !r?.users.includes(S.me.id)); } }, reactionFace(em))));
  });
  el.append(h('div.toolbar',
    quick,
    h('button', { title: 'Reagir', onclick: (e) => emojiPicker(e.currentTarget, (em) => react(m, em, true)) }, icon('react', 18)),
    h('button', { title: 'Responder', onclick: () => setReply(m) }, icon('reply', 18)),
    canPublish(m) && h('button.tpub', { title: 'Publicar: manda aos servidores que seguem este canal', 'aria-label': 'Publicar', onclick: () => publishPost(m) }, icon('announcefill', 18)),
    mine && !m.poll && !m.event && !m.crosspost && typeof m.e2ee !== 'string' && h('button', { title: 'Editar', onclick: () => { S.editing = m.id; renderMessages(true); } }, icon('editfill', 18)),
    (mine || (gid && can(gid, PERM.MANAGE_MESSAGES))) && h('button.tdel', { title: 'Excluir (Shift: sem confirmar)', onclick: (e) => deleteMenu(e, m) }, icon('trashfill', 18)),
    h('button', { title: 'Mais', onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); msgMenu({ preventDefault() { }, clientX: r.left, clientY: r.bottom }, m); } }, icon('more', 18))));
  return el;
}
