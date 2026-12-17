// Atividade social: estado em tempo real, painel "Ativo agora" (o que os amigos fazem AGORA, em destaque, e a retrospectiva
// da semana: os jogos e os clipes que marcaram) e página de contas vinculadas.
// A decisão de QUEM pode ver cada atividade é do servidor; aqui só se exibe o que ele enviou.
import { canCallInvite, sendCallInvite, pendingInvites, acceptInvite, declineInvite } from './callinvite.js';
import { h, icon, avatar, skeleton, thumbUrl } from './util.js';
import { knownGame } from './gamecatalog.js';
import { chName } from './chnames.js';
import { styleName } from './themes.js';
import { S, api, tryApi, toast, notify, guild, channelById, savePrefs, menu } from './state.js';
import { playSound } from './sounds.js';
import { lazy } from './lazy.js';
import { stagger } from './motion.js';
import { intentSection } from './intents.js';

import { ensureLfgPosts } from './lfg.js';
import { gameTitle, sameGame, openGame, gameIcon, titleEl, steamIdOf, steamArt, norm, gameBanner } from './activityjogo.js';
import { AN_STAGE_ORDER, anStage, AN_HINT, anStageAuto, STAGES, STAGE_HINT, recentGames, sinceStrip, startSection, emptyNow, usageStats, lfgSection, recentRow, loadSince, clearAway } from './activitymemoria.js';
import { boraSection, playCta } from './activitycontas.js';
import { joinBtn } from './joingame.js';
import { winIdle, onWake } from './idle.js';
export { connectionsPage } from './activitycontas.js';
export { anStage } from './activitymemoria.js';
export { hideGameCard, guildGamesRow, coverSrcs, artSrcs, isIgdb, chainImg, popularGamesCard, guildGamesPanel, voiceGameIcon } from './activitysala.js';
export { playingSteam, gameIcon, gameTitle, titleEl, gameBanner, sameGameAs, gameModal } from './activityjogo.js';
export const clipsMod = lazy('clips', () => import('./clipsgallery.js')); // carregado só quando usado (lazy.js)
export const ctx = {}; // injetado por app.js: openDM, profile, userMenu, go, joinVoice, watchFriend, voice(), openSettings, renderActiveNow
export const initActivity = (c) => Object.assign(ctx, c);
S.activities = new Map();      // 'uid:platform' -> { user_id, platform, game:{id,title}, since, state }
S.integrations = null;         // [{ id, name, configured, capabilities, account }]
export let feed = null, feedTimer = null;

const PLATFORM = { steam: 'Steam', pc: 'No PC' };
export const platformName = (p) => PLATFORM[p] || p;
export function setActivities(list) { S.activities.clear(); for (const a of list || []) S.activities.set(a.user_id + ':' + a.platform, a); }
export const activityOf = (uid) => { let pc = null; for (const a of S.activities.values()) if (a.user_id === uid) { if (a.platform !== 'pc') return a; pc = a; } return pc; };
// jogo do PC: a opção "Quem pode ver meu jogo do PC" saiu em 24/11/2026 (sempre amigos + quem divide servidor). Quem
// tinha escolhido algo mais restrito recebe esta mensagem uma vez (server/db.js pc-always-on-1). Chamado ao abrir o app
export function pcNoticeCheck() {
  api('GET', '/activity/pc').then(r => {
    if (!r?.notice_at || S.prefs.pcNoticeSeen === r.notice_at) return;
    S.prefs.pcNoticeSeen = r.notice_at; savePrefs();
  }).catch(() => { });
}
export function onActivityUpdate(d) {
  const k = d.user_id + ':' + d.platform, prev = activityOf(d.user_id);
  if (d.activity) S.activities.set(k, d.activity); else S.activities.delete(k);
  sameGameCheck(d.user_id, prev, d.activity);
  ctx.renderActiveNow?.(); ctx.renderMembers?.(); scheduleFeed(); dispatchEvent(new Event('rs-activity')); // cartões da Steam no chat (steamcard.js)
  if (S.voice.has(d.user_id)) ctx.renderSide?.(); // ícone do jogo ao lado do nome na sala de voz
}
export function onIntegrationUpdate(d) {
  if (S.integrations) { const i = S.integrations.find(x => x.id === d.platform); if (i) i.account = d.account; }
  if (!d.account) for (const k of [...S.activities.keys()]) if (k === S.me.id + ':' + d.platform) S.activities.delete(k);
  S.refreshConnections?.(); scheduleFeed();
}
// a situação real mudou (alguém entrou/saiu de uma chamada, começou a transmitir…): redesenha os cartões para só mostrar ações possíveis
export const refreshFeedView = () => { if (document.getElementById('actfeed')) S.redrawFeed?.(); };
onWake(() => { if (S.feedMissed) { S.feedMissed = false; refreshFeedView(); } }); // feedWake: a janela voltou depois de pular o relógio
export function clearActivities() { S.activities.clear(); S.integrations = null; feed = null; clearAway(); }

const dur = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); if (m < 1) return 'menos de 1 min'; if (m < 60) return m + ' min'; const hh = Math.floor(m / 60), mm = m % 60; return hh + 'h' + (mm ? ' ' + mm + 'min' : ''); };
export const since = (t) => (Date.now() - t < 60000 ? 'começou agora' : 'há ' + dur(Date.now() - t));
export const playingLine = (a) => `Jogando ${gameTitle(a)}`;

// ---------------------------------------------------------------- "também está jogando"
// Você e um amigo no mesmo jogo, sem estarem na mesma sala: um aviso no canto com o que dá para fazer AGORA (entrar na
// sala dele, chamá-lo para a sua, ou mandar mensagem). Dois sentidos: o amigo abre o jogo que você está jogando
// ("começou a jogar"), ou você abre um jogo em que amigos já estão ("já está jogando"). Uma vez a cada 3 h por amigo e
// jogo (fica no aparelho), nada em "não perturbe"; desliga no próprio aviso ou em Contas vinculadas (S.prefs.sameGameAlert).
const SG_KEY = 'lc_samegame', SG_TTL = 3 * 3600e3;
const sgSeen = () => { try { return JSON.parse(localStorage.getItem(SG_KEY) || '{}'); } catch { return {}; } };
const sgKey = (uid, a) => uid + ':' + norm(gameTitle(a));
const sgFresh = (k) => !(Date.now() - (sgSeen()[k] || 0) < SG_TTL);
function sgMark(keys) {
  const m = sgSeen(), lim = Date.now() - SG_TTL;
  for (const k of Object.keys(m)) if (m[k] < lim) delete m[k];
  for (const k of keys) m[k] = Date.now();
  try { localStorage.setItem(SG_KEY, JSON.stringify(m)); } catch { }
}
export const myRoomId = () => { const v = ctx.voice?.(); return v?.active ? v.channelId : null; };
const sgSame = (x, a) => !!x && !!a && sameGame({ ...x.game, platform: x.platform }, a);
// amigos no mesmo jogo que eu e fora da minha sala (os que ainda valem para o aviso aberto)
const sgApart = (uid, a) => S.rels.get(uid)?.type === 1 && sgSame(activityOf(uid), a) && (!myRoomId() || S.voice.get(uid)?.channel_id !== myRoomId());
let sg = null; // { kind: 'started' | 'already', uids, a, el, timer, tick }
export const sameGameOn = () => S.prefs.sameGameAlert !== false;
function sameGameCheck(uid, prev, now) {
  if (!S.me || !now || !sameGameOn() || S.me.status === 'dnd' || S.me.status === 'invisible') return;
  const a = { platform: now.platform, game: now.game };
  if (prev && sgSame(prev, a)) return; // mesmo jogo de antes (só mudou o "o que está fazendo"): não é novidade
  if (uid === S.me.id) { // abri um jogo: quem já está nele?
    const ids = [...S.rels.values()].filter(r => r.type === 1).map(r => r.user.id).filter(id => sgApart(id, a) && sgFresh(sgKey(id, a)));
    if (ids.length) showSameGame('already', ids, a);
  } else if (sgSame(activityOf(S.me.id), a) && sgApart(uid, a) && sgFresh(sgKey(uid, a))) showSameGame('started', [uid], a);
}
function sgClose() { if (!sg) return; clearInterval(sg.tick); clearTimeout(sg.timer); sg.el.remove(); sg = null; }
function showSameGame(kind, uids, a) {
  if (sg && sg.kind === kind && sgSame(sg.a, a)) uids = [...new Set([...sg.uids, ...uids])]; // outro amigo no mesmo jogo: junta
  sgClose(); sgMark(uids.map(id => sgKey(id, a)));
  sg = { kind, uids, a, el: h('div#samegame-banner', { role: 'alert' }), sig: '' };
  document.body.append(sg.el); sgPaint(true);
  playSound('friend');
  const u = uOf(uids[0]);
  notify(kind === 'started' ? `${u.display_name} começou a jogar ${gameTitle(a)}` : `${nameList(uids.map(uOf))} ${uids.length > 1 ? 'já estão' : 'já está'} jogando ${gameTitle(a)}`, 'Vocês estão no mesmo jogo', () => window.focus(), 'samegame');
  sg.timer = setTimeout(sgClose, 40000);
  sg.tick = setInterval(() => sgPaint(false), 1500); // entrou/saiu de sala, fechou o jogo: o aviso acompanha (ou some)
}
// redesenha só quando a situação muda; sem ninguém que ainda valha, some
function sgPaint(force) {
  if (!sg) return;
  if (!sg.el.isConnected) return sgClose();
  const ids = sg.uids.filter(id => sgApart(id, sg.a));
  if (!ids.length || !sgSame(activityOf(S.me.id), sg.a)) return sgClose();
  const room = ids.map(id => roomOf(id)).find(r => r?.g && r.ch.id !== myRoomId()), inv = ids.filter(id => canCallInvite(id));
  const sig = ids.join() + '|' + (room?.ch.id || '') + '|' + inv.join() + '|' + (myRoomId() || '');
  if (!force && sig === sg.sig) return;
  sg.sig = sig;
  const us = ids.map(uOf), u = us[0], a = sg.a, title = gameTitle(a);
  const head = sg.kind === 'started' && ids.length === 1 ? `${u.display_name} começou a jogar ${title}` : `${nameList(us)} ${ids.length > 1 ? 'já estão' : 'já está'} jogando ${title}`;
  const where = room ? `${chName(room.ch)} · ${room.g.name}` : null;
  const go = (fn) => (e) => { e.stopPropagation(); sgClose(); fn(); };
  const main = room ? h('button.btn.green.join', { onclick: go(() => { goRoom(room); ctx.joinVoice(room.ch.id); }) }, icon('voice', 14), 'Entrar na sala')
    : inv.length ? h('button.btn.green', { onclick: go(() => inv.forEach(id => sendCallInvite(id))) }, icon('invite', 14), 'Chamar para a call')
    : h('button.btn', { onclick: go(() => ctx.openDM(ids[0])) }, icon('dm', 14), 'Mensagem');
  sg.el.replaceChildren(
    h('div.sg-pic', avatar(u, 44, { status: false }), h('span.sg-game', gameIcon(a, 22))),
    h('div.sg-txt', h('b', head), h('div.sg-sub', where ? [icon('voice', 13), h('span', `Na sala ${where}`)] : h('span', sg.kind === 'started' ? 'Você também está jogando' : 'Vocês estão no mesmo jogo'))),
    h('button.ibtn.sg-x', { title: 'Fechar', onclick: go(() => { }) }, icon('x', 16)),
    h('div.sg-btns',
      h('button.btn.link.sm.sg-off', { title: 'Não mostrar mais este aviso (dá para religar em Configurações → Contas vinculadas)', onclick: go(() => { S.prefs.sameGameAlert = false; savePrefs(); toast('Aviso desligado. Religue em Configurações → Contas vinculadas.'); }) }, 'Não avisar'),
      h('button.btn.grey', { onclick: go(() => { }) }, 'Depois'), main));
}

// ---------------------------------------------------------------- ações reais (só aparecem quando a situação permite)
function voiceActions(uid) {
  const v = S.voice.get(uid), ch = v && channelById(v.channel_id), voice = ctx.voice(), out = [];
  const g = ch && ch.type !== 1 ? guild(ch.guild_id) : null;
  const myCh = voice?.active ? voice.channelId : null;
  if (ch && myCh !== ch.id) out.push(h('button.btn.green.join.sm', { title: g ? `Entrar em ${g.name}` : 'Entrar na chamada', onclick: (e) => { e.stopPropagation(); ctx.go(g ? g.id : '@me', ch.id); ctx.joinVoice(ch.id); } }, icon('voice', 14), 'Entrar'));
  if (ch && v.screen && (myCh !== ch.id || voice.closedStreams.has(uid))) out.push(h('button.btn.sm', { title: 'Entrar e assistir à transmissão', onclick: (e) => { e.stopPropagation(); ctx.watchFriend(uid, ch); } }, icon('screen', 14), 'Assistir'));
  // convite: estou numa sala de servidor e a pessoa (amiga ou membro do servidor) está online e fora da sala.
  // Quem não é membro recebe o convite e, ao aceitar, entra no servidor e na chamada.
  const u = S.users.get(uid);
  if (u && u.status !== 'offline' && canCallInvite(uid)) out.push(h('button.btn.grey.sm', { title: 'Chamar para a sua chamada (a pessoa recebe um aviso para entrar)', onclick: async (e) => { e.stopPropagation(); await sendCallInvite(uid); } }, icon('invite', 14), 'Convidar'));
  return out;
}

// ---------------------------------------------------------------- painel "Ativo agora"
const STATUS = { online: 'Online', idle: 'Ausente', dnd: 'Não perturbe', invisible: 'Invisível', offline: 'Offline' };
export const uOf = (id) => S.users.get(id) || { id, display_name: '?', username: '?' };
export const nameEl = (u) => styleName(h('b', u.display_name), u.name_style);
const roomOf = (uid) => { const v = S.voice.get(uid), ch = v && channelById(v.channel_id); if (!ch) return null; const g = ch.type === 1 ? null : guild(ch.guild_id); return { v, ch, g }; };
const roomLine = (r) => h('div.an-room', icon('voice', 16), h('span', r.g ? `${chName(r.ch)} · ${r.g.name}` : 'Ligação privada'), r.v.screen && h('span.an-live', 'AO VIVO'), r.v.mute && icon('micoff', 14));
const goRoom = (r) => (r.g ? ctx.go(r.g.id, r.ch.id) : ctx.go('@me', r.ch.id));
// para a lista de Amigos (public/home.js): a sala de voz de alguém, entrar nela e a sala em que estou
export const friendRoom = roomOf, myVoiceRoom = () => myRoomId();
export const enterRoom = (r) => { goRoom(r); ctx.joinVoice(r.ch.id); };

// cartão de quem está jogando: arte da Steam (se houver), quem, jogo, há quanto tempo, a sala em que está e as ações possíveis
// "Ativo agora": clicar na pessoa abre a conversa (pedido dos usuários); o perfil fica na foto (e no clique direito)
export const profAv = (u, size) => h('span.an-av', { title: 'Ver perfil', onclick: (e) => { e.stopPropagation(); ctx.profile(e.currentTarget, u.id); } }, avatar(u, size, { ring: 'var(--bg-sec)' }));
function playCard(uid, a) {
  const u = uOf(uid), r = roomOf(uid), lk = feed?.friends.find(f => f.user_id === uid)?.linked.find(l => l.platform === a.platform);
  return h('div.an-card.an-play', { title: `Mensagem para ${u.display_name}`, onclick: () => ctx.openDM(uid), oncontextmenu: (e) => ctx.userMenu(e, uid) },
    h('div.an-gamelink', { title: `Sobre ${a.game.title}`, onclick: openGame(a) }, gameBanner(a)),
    h('div.an-top', profAv(u, 40), h('div.an-who', nameEl(u), h('small', `${platformName(a.platform)} · ${since(a.since)}`)),
      h('button.ibtn.an-dm', { title: 'Mensagem', onclick: (e) => { e.stopPropagation(); ctx.openDM(uid); } }, icon('dm', 18))),
    h('div.an-game.an-gamelink', { title: `Sobre ${a.game.title}`, onclick: openGame(a) }, gameIcon(a, 22), titleEl(a)),
    r && roomLine(r),
    lk && lk.profile_url && h('a.act-link', { href: lk.profile_url, target: '_blank', rel: 'noopener noreferrer', onclick: (e) => e.stopPropagation() }, `Perfil ${platformName(a.platform)}${lk.name ? ' de ' + lk.name : ''}`),
    h('div.act-btns', joinBtn(uid, '.sm'), ...voiceActions(uid)));
}
// em chamada (sem jogo): a sala, quem é, ao vivo
function voiceCard(uid, r) {
  const u = uOf(uid);
  return h('div.an-card', { title: 'Ir para a sala', onclick: () => goRoom(r), oncontextmenu: (e) => ctx.userMenu(e, uid, r.g?.id) },
    h('div.an-top', { title: `Mensagem para ${u.display_name}`, onclick: (e) => { e.stopPropagation(); ctx.openDM(uid); } }, profAv(u, 40), h('div.an-who', nameEl(u), h('small', r.g ? 'Em chamada de voz' : 'Em uma ligação privada'))),
    roomLine(r),
    h('div.act-btns', ...voiceActions(uid)));
}

// ---------------------------------------------------------------- grupos: vários amigos no mesmo jogo / no mesmo servidor
// Dois ou mais amigos no mesmo jogo viram um cartão só ("Valorant · 2 amigos"), com cada um numa linha e as salas em que
// estão (uma sala com vários deles = um "Entrar" só). Em chamada sem jogo, o mesmo por servidor: as salas do servidor com
// quem está em cada uma. Ligação privada (DM) não agrupa: é de duas pessoas.
export const gameKey = (a) => String(a.game?.title || a.game?.id || '').trim().toLowerCase();
const nameList = (us) => us.length <= 2 ? us.map(u => u.display_name).join(' e ') : `${us[0].display_name}, ${us[1].display_name} e mais ${us.length - 2}`;
function memberRow(u, sub) {
  return h('div.an-mem', { title: `Mensagem para ${u.display_name}`, onclick: (e) => { e.stopPropagation(); ctx.openDM(u.id); }, oncontextmenu: (e) => { e.stopPropagation(); ctx.userMenu(e, u.id); } },
    profAv(u, 28), h('div.an-who', nameEl(u), sub && h('small', sub)), joinBtn(u.id, '.sm'),
    h('button.ibtn.an-dm', { title: 'Mensagem', onclick: (e) => { e.stopPropagation(); ctx.openDM(u.id); } }, icon('dm', 16)));
}
// as salas em que essas pessoas estão: uma linha por sala, com os rostos de quem está nela e Entrar/Assistir
function roomBlocks(uids, { showGuild = true } = {}) {
  const rooms = new Map();
  for (const id of uids) { const r = roomOf(id); if (!r) continue; let x = rooms.get(r.ch.id); if (!x) rooms.set(r.ch.id, x = { r, ids: [] }); x.ids.push(id); }
  const voice = ctx.voice(), myCh = voice?.active ? voice.channelId : null;
  return [...rooms.values()].map(({ r, ids }) => {
    const live = ids.find(id => S.voice.get(id)?.screen);
    const btns = [
      myCh !== r.ch.id && h('button.btn.green.join.sm', { title: r.g ? `Entrar em ${chName(r.ch)} (${r.g.name})` : 'Entrar na chamada', onclick: (e) => { e.stopPropagation(); goRoom(r); ctx.joinVoice(r.ch.id); } }, icon('voice', 14), 'Entrar'),
      live && (myCh !== r.ch.id || voice.closedStreams.has(live)) && h('button.btn.sm', { title: 'Entrar e assistir à transmissão', onclick: (e) => { e.stopPropagation(); ctx.watchFriend(live, r.ch); } }, icon('screen', 14), 'Assistir'),
    ].filter(Boolean);
    return h('div.an-rblock', { title: 'Ir para a sala', onclick: (e) => { e.stopPropagation(); goRoom(r); } },
      h('div.an-room', icon('voice', 16), h('span', r.g ? (showGuild ? `${chName(r.ch)} · ${r.g.name}` : chName(r.ch)) : 'Ligação privada'), live && h('span.an-live', 'AO VIVO')),
      h('div.an-rwho', h('span.an-faces', ...ids.slice(0, 5).map(id => avatar(uOf(id), 20, { status: false }))), h('small', nameList(ids.map(uOf))),
        btns.length ? h('div.act-btns', ...btns) : null));
  });
}
function playGroupCard(list) {
  const a = list[0].a, uids = list.map(x => x.u.id);
  return h('div.an-card.an-play.an-group', { 'data-game': gameKey(a), onclick: openGame(a) },
    h('div.an-gamelink', { title: `Sobre ${a.game.title}` }, gameBanner(a)),
    h('div.an-game.an-gamelink', { title: `Sobre ${a.game.title}` }, gameIcon(a, 22), titleEl(a), h('small.an-count', `${list.length} amigos`)),
    h('div.an-mems', ...list.map(({ u, a: x }) => memberRow(u, since(x.since)))),
    ...roomBlocks(uids));
}
function voiceGroupCard(g, list) {
  const first = list[0].r;
  return h('div.an-card.an-group.an-vgroup', { 'data-guild': g.id, title: 'Ir para o servidor', onclick: () => goRoom(first) },
    h('div.an-top', g.icon ? h('img.an-gicon', { src: g.icon, alt: '' }) : h('div.an-gicon', (g.name || '?').slice(0, 2).toUpperCase()),
      h('div.an-who', h('b', g.name), h('small', `${list.length} amigos em chamada`))),
    ...roomBlocks(list.map(x => x.u.id), { showGuild: false }));
}

// ---------------------------------------------------------------- a semana da galera e os clipes da semana
// Retrospectiva dos últimos 7 dias, montada pelo servidor (activity.weekFor): o jogo que marcou a semana num cartão com a
// capa, mais dois em linhas, e os clipes que a galera mais assistiu, favoritou e compartilhou. Nada de lista cronológica.
export const durShort = (s) => { const m = Math.round(s / 60), hh = Math.floor(m / 60), mm = m % 60; return hh ? `${hh}h${mm ? ' ' + String(mm).padStart(2, '0') + 'min' : ''}` : `${m} min`; };
const hrs = (s) => { const x = s / 3600; return x >= 10 ? Math.round(x) + 'h' : x >= 1 ? String(Math.round(x * 10) / 10).replace('.', ',') + 'h' : Math.max(1, Math.round(s / 60)) + ' min'; };
export const WD = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'], WDN = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const dayOf = (k) => new Date(k + 'T12:00:00');
const weekRange = (days) => { const a = dayOf(days[0]), b = dayOf(days[days.length - 1]), m = (d) => d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
  return a.getMonth() === b.getMonth() ? `${a.getDate()} – ${b.getDate()} ${m(b)}` : `${a.getDate()} ${m(a)} – ${b.getDate()} ${m(b)}`; };
const people = (n) => n === 1 ? '1 pessoa' : `${n} pessoas`;
const nPeople = (x) => x.players.length + (x.anon || 0); // identificados + quem conta sem aparecer
// a semana em 7 barrinhas (altura = horas do dia); com rótulos no cartão principal
function weekBars(x, days, labels) {
  const max = Math.max(...x.day, 1), today = days.length - 1;
  return h('div.wk-bars' + (labels ? '.lab' : ''), { 'aria-hidden': 'true' }, x.day.map((s, i) => {
    const d = dayOf(days[i]).getDay();
    return h('span.wk-bar' + (s > 0 ? '.on' : '') + (i === today ? '.today' : ''), { title: `${WDN[d]}: ${s > 0 ? hrs(s) : 'ninguém jogou'}` },
      h('i', { style: { height: (s > 0 ? Math.max(14, Math.round(s / max * 100)) : 0) + '%' } }), labels && h('small', WD[d]));
  }));
}
// anon: quem jogou mas não dá para identificar (jogo do PC em "Ninguém", invisível): entra só no "+N"
function avatarStack(list, n = 4, anon = 0, size = 24) {
  const shown = list.slice(0, n), rest = list.length - shown.length + (anon || 0);
  return h('div.wk-stack', ...shown.map(p => { const u = uOf(p.user_id); return h('span.wk-av', { title: `${p.user_id === S.me.id ? 'Você' : u.display_name} · ${hrs(p.secs)}`, onclick: (e) => { e.stopPropagation(); ctx.profile(e.currentTarget, p.user_id); } }, avatar(u, size, { status: false })); }),
    rest > 0 && h('span.wk-av.more', { style: size !== 24 ? { width: size + 'px', height: size + 'px' } : null }, `+${rest}`));
}
function heroArt(a) {
  const box = h('div.wk-art'), kg = knownGame(a.game), sid = steamIdOf(a) || kg?.steam;
  const set = (src) => box.replaceChildren(h('img', { src, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror: () => { box.replaceChildren(fallback()); box.classList.add('ph'); } }));
  const fallback = () => h('span.wk-artic', gameIcon(a, 120)); // sem capa: o ícone grande e desfocado vira o fundo
  if (kg?.banner) set(kg.banner);
  else { box.classList.add('ph'); box.append(fallback()); if (sid) steamArt(sid).then(x => { if (x?.image) { box.classList.remove('ph'); set(x.image); } }); }
  return box;
}
function gameHero(x, days) {
  const a = { platform: x.platform, game: x.game };
  return h('div.wk-hero', { role: 'button', tabindex: 0, title: `Sobre ${x.game.title}`, onclick: openGame(a), onkeydown: (e) => { if (e.key === 'Enter') openGame(a)(e); } },
    heroArt(a), h('div.wk-shade'),
    h('div.wk-hin',
      h('div.wk-htop', h('span.wk-chip.gold', icon('trophy', 12), 'Jogo da semana'), x.playing.length > 0 && h('span.wk-live', h('i'), `${x.playing.length} jogando agora`)),
      titleEl(a, 'b.wk-title'),
      h('div.wk-stats',
        h('div', h('b', hrs(x.secs)), h('small', 'de jogo')),
        h('div', h('b', String(nPeople(x))), h('small', nPeople(x) === 1 ? 'pessoa' : 'pessoas')),
        x.streak >= 2 && h('div', h('b', String(x.streak)), h('small', 'dias seguidos'))),
      h('div.wk-hfoot', avatarStack(x.players, 4, x.anon), weekBars(x, days, true))));
}
function gameRow(x, rank, days) {
  const a = { platform: x.platform, game: x.game };
  return h('div.wk-row', { role: 'button', tabindex: 0, title: `Sobre ${x.game.title}`, onclick: openGame(a), onkeydown: (e) => { if (e.key === 'Enter') openGame(a)(e); } },
    h('span.wk-rank', String(rank)), gameIcon(a, 36),
    // quem jogou, com os rostos (antes só "3 pessoas": dava para ver o número, mas não quem)
    h('div.wk-rtxt', titleEl(a, 'b'), h('div.wk-rsub', avatarStack(x.players, 3, x.anon, 18), h('small', [hrs(x.secs), people(nPeople(x)), x.streak >= 2 && `${x.streak} dias seguidos`].filter(Boolean).join(' · ')))),
    weekBars(x, days, false));
}
// ---- clipes
// Ranking ponderado da semana (server/clipstats.js): Top 3 (expande para Top 5), categorias especiais e recomendados.
const CLIP_TAG = {
  you: ['sparkle', 'Você aparece', 'green', 'Clipe da sua transmissão'], foryou: ['gamepad', 'Pra você', 'green', 'De um jogo que você jogou esta semana e ainda não assistiu'],
  hot: ['fire', 'Em alta', 'fire', 'Muita gente assistiu nas últimas 24 horas'], fav: ['star', 'Favorito da galera', 'gold', 'O clipe mais favoritado da semana'],
  shared: ['clipshare', 'Mais compartilhado', 'blue', 'O clipe mais compartilhado da semana'], talk: ['smile', 'Deu o que falar', 'pink', 'O clipe com mais reações e respostas'],
  views: ['eye', 'Mais visto', 'blue', 'O clipe com mais visualizações da semana'],
  popular: ['eye', 'Mais popular', 'blue', 'O clipe com mais visualizações qualificadas da semana'], crowd: ['heart', 'Favorito da galera', 'pink', 'O clipe com mais curtidas da semana'],
  surprise: ['bolt', 'Surpresa da semana', 'fire', 'Cresceu rápido: muito acima do normal de quem postou, nas últimas 48 h'], discovery: ['compass', 'Descoberta', 'green', 'Pouca gente viu, e quem viu adorou'],
};
const clipTag = (t) => { const d = CLIP_TAG[t]; return d && h('span.wk-chip.' + d[2], { title: d[3] }, icon(d[0], 12), d[1]); };
const nfmt = (n) => n >= 1000 ? (Math.round(n / 100) / 10).toString().replace('.', ',') + ' mil' : String(n || 0);
const METRIC = [['views', 'eye', 'visualizações', 'visualização'], ['likes', 'heart', 'curtidas', 'curtida'], ['shares', 'clipshare', 'compartilhamentos', 'compartilhamento']];
const clipMetrics = (m, ret) => h('div.wk-met', ...METRIC.map(([k, ic, pl, sg]) => h('span', { title: `${m[k] || 0} ${m[k] === 1 ? sg : pl}` }, icon(ic, 13), nfmt(m[k]))),
  ret && m.retention != null && h('span.wk-ret', { title: `Quem assiste vê, em média, ${m.retention}% do clipe` }, icon('clock', 13), m.retention + '%'));
const clipBy = (c) => { const u = uOf(c.author_id); return [h('b.wk-who', { title: 'Ver perfil', onclick: (e) => { e.stopPropagation(); ctx.profile(e.currentTarget, c.author_id); } }, c.author_id === S.me.id ? 'Você' : u.display_name), c.game && h('span', ' · ', titleEl({ platform: c.platform, game: c.game }))]; };
function clipThumb(c, big, rank) {
  const src = thumbUrl(c.url);
  return h('div.wk-thumb', src ? h('img', { src, alt: '', loading: 'lazy', onerror: (e) => e.target.remove() }) : '', h('span.wk-play', icon('play', big ? 22 : 14)), h('span.wk-dur', `${c.secs || 0}s`),
    big && h('span.wk-chip.gold.wk-ribbon', icon('trophy', 12), 'Clipe da semana'), rank && h('span.wk-rk', String(rank)));
}
const clipAttrs = (c) => { const open = () => clipsMod.call('openClip', c.id); return { role: 'button', tabindex: 0, title: 'Assistir ao clipe', 'data-clip': c.id, onclick: open, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); open(); } }, oncontextmenu: (e) => ctx.userMenu(e, c.author_id) }; };
function clipCard(c, i) {
  const u = uOf(c.author_id);
  if (!c.tag && c.you) c = { ...c, tag: 'you' }; // clipe da sua transmissão no ranking: "Você aparece"
  if (i === 0) return h('div.wk-clip.big', clipAttrs(c),
    clipThumb(c, true),
    h('div.wk-cinfo', avatar(u, 28, { status: false }), h('div.wk-ctxt', c.tag && clipTag(c.tag), h('b.wk-ctitle', c.title || 'Clipe'), h('small', clipBy(c)))),
    clipMetrics(c.metrics, true));
  return h('div.wk-clip.row', clipAttrs(c),
    clipThumb(c, false, i + 1),
    h('div.wk-ctxt', c.tag && clipTag(c.tag), h('b.wk-ctitle', c.title || 'Clipe'), h('small', clipBy(c)), clipMetrics(c.metrics)));
}
// categoria especial / recomendado: linha compacta com o selo (ou o motivo) em cima
const REC_IC = { you: 'sparkle', game: 'gamepad', creator: 'user', friends: 'users', buddy: 'users', quality: 'fire' };
function miniClip(c, top) {
  return h('div.wk-clip.row.mini', clipAttrs(c), clipThumb(c, false),
    h('div.wk-ctxt', top, h('b.wk-ctitle', c.title || 'Clipe'), h('small', clipBy(c)), clipMetrics(c.metrics)));
}
// métricas em tempo real (CLIP_STATS): atualiza os números do clipe onde ele aparecer no painel (ranking, destaques,
// recomendados). A ORDEM do ranking não muda na hora: é recalculada quando o painel recarrega (evita cartões pulando)
export function onClipStats(d) {
  const w = feed?.week; if (!w) return;
  const id = String(d.id); let hit = false;
  for (const c of [...(w.clips || []), ...(w.clip_categories || []).map(x => x.clip), ...(w.clip_recs || [])])
    if (String(c.id) === id) { c.metrics = { ...c.metrics, ...d.stats }; hit = true; }
  if (hit && document.getElementById('actfeed')) S.redrawFeed?.();
}
let topOpen = false; // Top 3 → Top 5 (fica aberto enquanto o app está aberto)
function clipSections(w) {
  const list = w.clips || [], cats = w.clip_categories || [], recs = w.clip_recs || [];
  const shown = topOpen ? list : list.slice(0, 3);
  const more = list.length > 3 && h('button.wk-more', { type: 'button', 'aria-expanded': String(topOpen), onclick: () => { topOpen = !topOpen; S.redrawFeed?.(); } },
    topOpen ? 'Ver só o top 3' : `Ver top ${list.length}`, icon('chevdown', 14));
  const top = h('section.wk.wk-clips', h('div.wk-h', h('h4', 'Clipes da semana'), list.length > 0 && h('small', topOpen ? `top ${list.length}` : 'top 3')),
    list.length ? [...shown.map(clipCard), more, w.clip_quiet && h('p.wk-note', icon('info', 13), 'Semana devagar: poucos clipes com visualizações suficientes para o ranking.')]
      : h('p.wk-empty', icon('clip', 18), h('span', 'Nenhum clipe se destacou ainda. Entram no ranking os clipes com pelo menos 3 pessoas que assistiram de verdade.')));
  const out = [top];
  // categoria cujo clipe já está à vista no ranking: só o selo no cartão; as outras ganham a seção própria
  const seenIds = new Set(shown.map(c => c.id)), extra = cats.filter(x => !seenIds.has(x.clip.id));
  if (extra.length) out.push(h('section.wk.wk-cats', h('div.wk-h', h('h4', 'Destaques especiais')),
    ...extra.map(x => miniClip(x.clip, h('span.wk-cattop', clipTag(x.kind), x.why && h('small.wk-why', x.why))))));
  if (recs.length) out.push(h('section.wk.wk-recs', h('div.wk-h', h('h4', 'Recomendados pra você')),
    ...recs.map(c => miniClip(c, c.reason && h('span.wk-reason', { title: 'Por que este clipe' }, icon(REC_IC[c.reason.kind] || 'sparkle', 12), c.reason.text)))));
  return out;
}
function weekSections() {
  if (!feed) return [h('section.wk', h('div.wk-h', h('h4', 'A semana da galera')), skeleton('rows', 3))];
  const w = feed.week || { days: [], games: [], clips: [] }, range = w.days?.length ? weekRange(w.days) : '';
  const [first, ...rest] = w.games;
  const games = h('section.wk.wk-games', h('div.wk-h', h('h4', 'A semana da galera'), range && h('small', range)),
    first ? [gameHero(first, w.days), rest.length > 0 && h('div.wk-rows', ...rest.map((x, i) => gameRow(x, i + 2, w.days)))]
      : h('p.wk-empty', icon('gamepad', 18), h('span', 'Semana tranquila até agora. Os jogos que tomarem o tempo da galera aparecem aqui.')));
  return [games, ...clipSections(w)];
}

// ---------------------------------------------------------------- pedidos de amizade e convites para a chamada
// Primeira coisa do painel: quem quer ser seu amigo e quem chamou você para a sala, com a resposta ali mesmo.
const mins = (t) => { const m = Math.max(1, Math.ceil((t - Date.now()) / 60000)); return m === 1 ? '1 min' : m + ' min'; };
function requestCards() {
  const reqs = [...S.rels.values()].filter(r => r.type === 3).map(r => uOf(r.user.id)), invs = pendingInvites();
  if (!reqs.length && !invs.length) return [];
  const card = (u, kind, sub, btns) => h('div.an-card.an-req.' + kind, { onclick: (e) => ctx.profile(e.currentTarget, u.id), oncontextmenu: (e) => ctx.userMenu(e, u.id) },
    h('div.an-top', avatar(u, 40, { ring: 'var(--bg-sec)' }), h('div.an-who', nameEl(u), h('small', sub)),
      h('span.an-reqic', icon(kind === 'inv' ? 'voice' : 'users', 16))),
    h('div.act-btns', ...btns));
  return [h('div.an-cap', `Para você — ${reqs.length + invs.length}`),
    ...invs.map(i => { const u = S.users.get(i.from.id) || i.from; return card(u, 'inv', `Chamou você para ${i.channel.name} · ${i.guild.name} · expira em ${mins(i.expires_at)}`, [
      h('button.btn.green.join.sm', { onclick: (e) => { e.stopPropagation(); return acceptInvite(i.id); } }, icon('voice', 14), i.member ? 'Entrar' : 'Entrar no servidor'),
      h('button.btn.grey.sm', { onclick: (e) => { e.stopPropagation(); return declineInvite(i.id); } }, 'Recusar')]); }),
    ...reqs.map(u => card(u, 'req', 'Quer ser seu amigo', [
      h('button.btn.green.sm', { onclick: (e) => { e.stopPropagation(); return tryApi('PUT', `/relationships/${u.id}`, {}); } }, icon('check', 14), 'Aceitar'),
      h('button.btn.grey.sm', { onclick: (e) => { e.stopPropagation(); return tryApi('DELETE', `/relationships/${u.id}`); } }, 'Ignorar')]))];
}

// ---------------------------------------------------------------- gente dos seus servidores (não amigos) + sugestões de amizade
// Quem divide um servidor com você e está jogando ou numa sala de voz desse servidor. Online parado não entra (seria barulho).
// O jogo só chega se a pessoa deixou "Amigos e quem está nos meus servidores" (o padrão); a regra é do servidor (canSee).
// Quem joga o mesmo que você ou que um amigo, ou está na mesma sala, vira "Talvez você conheça", com o motivo e Adicionar.
const SUG_HIDE_DAYS = 30, SRV_MAX = 6;
let srvMore = false;
const sugHidden = (uid) => { const t = S.prefs.anSugHide?.[uid]; return !!t && Date.now() - t < SUG_HIDE_DAYS * 864e5; };
function hideSug(uid) {
  const m = (S.prefs.anSugHide ||= {}), lim = Date.now() - SUG_HIDE_DAYS * 864e5;
  for (const k of Object.keys(m)) if (m[k] < lim) delete m[k]; // não acumula para sempre
  m[uid] = Date.now(); savePrefs();
}
function serverPeers() {
  const ids = new Set();
  for (const g of S.guilds.values()) for (const id of g.members?.keys?.() || []) ids.add(id);
  for (const [id, v] of S.voice) { const ch = channelById(v.channel_id); if (ch && ch.type !== 1 && guild(ch.guild_id) && !v.bot) ids.add(id); } // lista de membros ainda parcial
  const out = [];
  for (const id of ids) {
    const rt = S.rels.get(id)?.type || 0;
    if (id === S.me.id || rt === 1 || rt === 2 || rt === 3 || S.voice.get(id)?.bot) continue; // amigo, bloqueado, pedido recebido (já aparece em "Para você")
    const a = activityOf(id), r0 = roomOf(id), r = r0?.g ? r0 : null; // ligação privada de quem não é amigo não conta
    if (a || r) out.push({ u: uOf(id), a, r, rt });
  }
  return out;
}
const sharedGuilds = (uid) => [...S.guilds.values()].filter(g => g.members?.has?.(uid)).length;
// por que sugerir: a pontuação ordena; só entra quem tem algo em comum AGORA (não basta estar no mesmo servidor)
function suggestReason(p, ctx2) {
  let score = 0, why = null;
  const gk = p.a && gameKey(p.a);
  if (gk && ctx2.myGame === gk) { score += 3; why ||= `Também está jogando ${p.a.game.title}`; }
  if (p.r && ctx2.myRoom === p.r.ch.id) { score += 3; why ||= 'Na mesma chamada que você'; }
  const fr = p.r && ctx2.friendRooms.get(p.r.ch.id);
  if (fr) { score += 2; why ||= `Na chamada com ${nameList(fr.slice(0, 2))}`; }
  const fg = gk && ctx2.friendGames.get(gk);
  if (fg) { score += 2; why ||= `Joga ${p.a.game.title}, como ${nameList(fg.slice(0, 2))}`; }
  const n = sharedGuilds(p.u.id);
  if (n >= 2) { score += 1; why ||= `${n} servidores em comum`; }
  return { score, why };
}
function addFriend(u, btn, redraw) {
  btn.disabled = true;
  return tryApi('POST', '/relationships', { username: u.username }).then(r => {
    if (r) { toast(`Pedido de amizade enviado para ${u.display_name}`); if (!S.rels.has(u.id)) S.rels.set(u.id, { type: 4, user: { id: u.id } }); }
    else btn.disabled = false; // privacidade de pedidos da pessoa, por exemplo: o erro já apareceu
    redraw();
  });
}
const addBtn = (p, redraw, label) => p.rt === 4
  ? h('span.an-sent', { title: 'Pedido de amizade enviado' }, icon('check', 14), label ? 'Pedido enviado' : null)
  : h('button.btn.sm' + (label ? '.an-addbtn' : '.grey.ibtn-add'), { title: `Adicionar ${p.u.display_name} como amigo`, onclick: (e) => { e.stopPropagation(); addFriend(p.u, e.currentTarget, redraw); } }, icon('plus', 14), label ? 'Adicionar' : null);
function serverSection(friendsNow, redraw) {
  const peers = serverPeers();
  if (!peers.length) return [];
  const mine = activityOf(S.me.id), voice = ctx.voice();
  const ctx2 = { myGame: mine && gameKey(mine), myRoom: voice?.active ? voice.channelId : null, friendRooms: new Map(), friendGames: new Map() };
  for (const f of friendsNow) {
    if (f.r) { const l = ctx2.friendRooms.get(f.r.ch.id) || []; l.push(f.u); ctx2.friendRooms.set(f.r.ch.id, l); }
    if (f.a) { const k = gameKey(f.a), l = ctx2.friendGames.get(k) || []; l.push(f.u); ctx2.friendGames.set(k, l); }
  }
  const sugs = peers.filter(p => p.rt === 0 && !sugHidden(p.u.id)).map(p => ({ p, ...suggestReason(p, ctx2) })).filter(x => x.score >= 2)
    .sort((x, y) => y.score - x.score || (x.p.u.display_name || '').localeCompare(y.p.u.display_name || '')).slice(0, 3);
  const sugIds = new Set(sugs.map(x => x.p.u.id));
  const rest = peers.filter(p => !sugIds.has(p.u.id)).sort((x, y) => (!!y.a - !!x.a) || (x.a && y.a ? x.a.since - y.a.since : 0) || (x.u.display_name || '').localeCompare(y.u.display_name || ''));
  // título, contador e recolher ficam no cabeçalho da seção do painel (anSection 'servers')
  const sub = (p) => p.a ? h('small.an-sub', gameIcon(p.a, 14), h('span', playingLine(p.a))) : h('small.an-sub', icon('voice', 14), h('span', `${chName(p.r.ch)} · ${p.r.g.name}`));
  const sugCard = ({ p, why }) => h('div.an-sug', { onclick: (e) => ctx.profile(e.currentTarget, p.u.id), oncontextmenu: (e) => ctx.userMenu(e, p.u.id) },
    h('div.an-sugtop', avatar(p.u, 36, { ring: 'var(--bg-sec)' }), h('div.an-who', nameEl(p.u), h('small.an-why', why)),
      h('button.ibtn.an-sugx', { title: `Não sugerir ${p.u.display_name} por ${SUG_HIDE_DAYS} dias`, onclick: (e) => { e.stopPropagation(); hideSug(p.u.id); redraw(); } }, icon('x', 14))),
    addBtn(p, redraw, true));
  const rowEl = (p) => h('div.an-row.an-srv', { title: p.r ? 'Ver perfil (clique direito: mais opções)' : 'Ver perfil', onclick: (e) => ctx.profile(e.currentTarget, p.u.id), oncontextmenu: (e) => ctx.userMenu(e, p.u.id, p.r?.g?.id) },
    avatar(p.u, 32, { ring: 'var(--bg-sec)' }), h('div.an-who', nameEl(p.u), sub(p)),
    p.rt === 0 || p.rt === 4 ? addBtn(p, redraw, false) : null);
  const shown = srvMore ? rest : rest.slice(0, SRV_MAX), more = rest.length - shown.length;
  const out = [
    sugs.length ? h('div.an-sugs', h('div.an-sugh', icon('users', 14), 'Talvez você conheça'), ...sugs.map(sugCard)) : null,
    ...shown.map(rowEl),
    more > 0 && h('button.hl-more', { onclick: () => { srvMore = true; redraw(); } }, icon('chevdown', 14), `Mostrar mais ${more}`),
    srvMore && rest.length > SRV_MAX && h('button.hl-more', { onclick: () => { srvMore = false; redraw(); } }, h('span.hl-up', icon('chevdown', 14)), 'Mostrar menos')].filter(Boolean);
  out.count = peers.length;
  return out;
}

// ---- seções do "Ativo agora": ordem, recolhidas e ocultas ficam salvas (S.prefs.anLay); a coluna inteira pode sumir (S.prefs.anOff)
const AN_SECS = { start: 'Primeiros passos', now: 'Online agora', forme: 'Para você', play: 'Bora jogar', lfg: 'Procurando grupo', servers: 'Nos seus servidores', since: 'Desde a última vez', recent: 'Nos últimos dias', week: 'Destaques da semana' };
const anLay = () => { const l = S.prefs.anLay ||= {}; l.col ||= {}; l.off ||= {}; if (S.prefs.anSrvClosed) { l.col.servers = true; delete S.prefs.anSrvClosed; } return l; };
// sem ordem arrastada: a ordem da fase de uso. Com ordem salva: ela, e seções novas (de versões futuras) no lugar da fase
const anOrder = () => {
  const def = AN_STAGE_ORDER[anStage()], saved = anLay().order;
  if (!saved) return [...def];
  const o = saved.filter(k => AN_SECS[k]);
  for (const k of def) if (!o.includes(k)) o.splice(Math.min(o.length, def.indexOf(k)), 0, k);
  return o;
};
const anSave = () => { savePrefs(); S.redrawFeed?.(); };
function anMove(k, to) { // to: índice na ordem completa
  const o = anOrder(), i = o.indexOf(k); if (i < 0) return; o.splice(i, 1); o.splice(Math.max(0, Math.min(o.length, to)), 0, k); anLay().order = o; anSave();
}
function anVisibleNeighbor(k, dir) { const vis = [...document.querySelectorAll('#actfeed > .ansec')].map(x => x.dataset.k), i = vis.indexOf(k); return vis[i + dir]; }
let anDrag = null;
function anSection(k, content, count) {
  const col = !!anLay().col[k];
  const head = h('div.ansec-h', { draggable: 'true', title: 'Arraste para mudar de lugar',
    ondragstart: (e) => { anDrag = k; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', k); sec.classList.add('dragging'); },
    ondragend: () => { anDrag = null; sec.classList.remove('dragging'); document.querySelectorAll('.ansec.drop-a, .ansec.drop-b').forEach(x => x.classList.remove('drop-a', 'drop-b')); },
    oncontextmenu: (e) => secMenu(e, k) },
    h('button.ansec-t', { type: 'button', 'aria-expanded': String(!col), onclick: () => { anLay().col[k] = !col; anSave(); } }, icon('chevdown', 14), h('span', AN_SECS[k]), count > 0 && h('small', String(count))),
    h('span.ansec-grip', { 'aria-hidden': 'true' }, icon('grid', 14)),
    h('button.ibtn.ansec-x', { type: 'button', title: 'Ocultar esta seção', 'aria-label': 'Ocultar ' + AN_SECS[k], onclick: (e) => secMenu(e, k) }, icon('more', 14)));
  const sec = h('div.ansec' + (col ? '.col' : ''), { 'data-k': k,
    ondragover: (e) => { if (!anDrag || anDrag === k) return; e.preventDefault(); const r = sec.getBoundingClientRect(), top = e.clientY < r.top + r.height / 2; sec.classList.toggle('drop-a', top); sec.classList.toggle('drop-b', !top); },
    ondragleave: () => sec.classList.remove('drop-a', 'drop-b'),
    ondrop: (e) => { if (!anDrag || anDrag === k) return; e.preventDefault(); const top = sec.classList.contains('drop-a'); sec.classList.remove('drop-a', 'drop-b');
      const o = anOrder().filter(x => x !== anDrag), i = o.indexOf(k); anMove(anDrag, top ? i : i + 1); } },
    head, !col && anStage() === 'novo' && AN_HINT[k] && h('p.ansec-hint', AN_HINT[k]), !col && h('div.ansec-b', ...[content].flat(2).filter(Boolean)));
  return sec;
}
function secMenu(e, k) {
  const up = anVisibleNeighbor(k, -1), down = anVisibleNeighbor(k, 1), o = anOrder();
  menu(e, [
    up && { label: 'Mover para cima', icon: 'upvote', fn: () => anMove(k, o.indexOf(up)) },
    down && { label: 'Mover para baixo', icon: 'chevdown', fn: () => anMove(k, o.indexOf(down)) },
    { label: anLay().col[k] ? 'Expandir' : 'Recolher', icon: 'chevdown', fn: () => { anLay().col[k] = !anLay().col[k]; anSave(); } },
    '-', { label: 'Ocultar esta seção', icon: 'eyeoff', hint: 'Volta pelo ⋯ no topo do Ativo agora', fn: () => { anLay().off[k] = true; anSave(); toast(`"${AN_SECS[k]}" oculta. Reexiba pelo ⋯ no topo do Ativo agora.`); } }]);
}
function panelMenu(e) {
  const l = anLay();
  const auto = anStageAuto(), cur = S.prefs.anStage;
  const pick = (v) => { if (v) S.prefs.anStage = v; else delete S.prefs.anStage; if (v === 'novo') delete S.prefs.anStartOff; anSave(); };
  menu(e, [{ head: 'Mostrar como' },
    { label: 'Automático', hint: `Pelo seu uso: ${STAGES[auto].toLowerCase()}`, checked: !STAGES[cur], fn: () => pick(null) },
    ...Object.entries(STAGES).map(([k, t]) => ({ label: t, hint: STAGE_HINT[k], checked: cur === k, fn: () => pick(k) })),
    '-', { head: 'Seções' },
    ...anOrder().map(k => k === 'start'
      ? { label: AN_SECS[k], checked: !l.off[k] && !S.prefs.anStartOff, fn: () => { const on = !l.off[k] && !S.prefs.anStartOff; l.off[k] = on; if (!on) delete S.prefs.anStartOff; anSave(); } }
      : { label: AN_SECS[k], checked: !l.off[k], fn: () => { l.off[k] = !l.off[k]; anSave(); } }),
    '-',
    { label: 'Expandir todas', icon: 'chevdown', fn: () => { l.col = {}; anSave(); } },
    { label: 'Ordem padrão', icon: 'refresh', fn: () => { l.order = null; anSave(); } },
    '-',
    { label: 'Ocultar o Ativo agora', icon: 'eyeoff', hint: 'Volta pelo botão no topo da tela de Amigos', fn: () => setAnOff(true) }]);
}
export function setAnOff(v) {
  S.prefs.anOff = !!v; savePrefs();
  document.getElementById('home')?.classList.toggle('an-off', !!v);
  if (v) toast('Ativo agora oculto. Para mostrar de novo, use o botão de controle no topo da tela de Amigos.');
}
// quem só está online (sem jogo nem chamada): em linhas. Muita gente (quem já usa há tempo costuma ter): as primeiras em
// linha e o resto numa fileira de rostos, que abre a lista inteira
const ONLINE_ROWS = 5;
let onlineMore = false;
function onlineList(list, redraw) {
  const row = ({ u }) => h('div.an-row', { onclick: () => ctx.openDM(u.id), oncontextmenu: (e) => ctx.userMenu(e, u.id) }, avatar(u, 32, { ring: 'var(--bg-sec)' }),
    h('div.an-who', nameEl(u), h('small', u.custom_status || STATUS[u.status] || 'Online')), ...voiceActions(u.id).slice(0, 1));
  if (onlineMore || list.length <= ONLINE_ROWS + 2) return [...list.map(row), onlineMore && list.length > ONLINE_ROWS + 2 && h('button.hl-more', { type: 'button', onclick: () => { onlineMore = false; redraw(); } }, h('span.hl-up', icon('chevdown', 14)), 'Mostrar menos')];
  const rest = list.slice(ONLINE_ROWS);
  return [...list.slice(0, ONLINE_ROWS).map(row),
    h('button.an-faces-more', { type: 'button', title: 'Ver todos que estão online', onclick: () => { onlineMore = true; redraw(); } },
      h('span.an-faces', ...rest.slice(0, 6).map(({ u }) => avatar(u, 24, { status: false }))), h('span', `+${rest.length} online`), icon('chevdown', 14))];
}
export function activityPanel(box) {
  ensureLfgPosts();
  box.id ||= 'active-now';
  const body = h('div#actfeed.an-body');
  box.replaceChildren(h('div.an-head', h('h3', 'Ativo agora'), h('button.ibtn.an-cfg', { type: 'button', title: 'Organizar o Ativo agora', 'aria-label': 'Organizar o Ativo agora', onclick: (e) => panelMenu(e) }, icon('more', 18))), body);
  const draw = () => {
    const friends = [...S.rels.values()].filter(r => r.type === 1).map(r => uOf(r.user.id));
    const byName = (x, y) => (x.u.display_name || '').localeCompare(y.u.display_name || '');
    const playing = [], inVoice = [], online = [];
    for (const u of friends) {
      const a = activityOf(u.id), r = roomOf(u.id);
      if (a) playing.push({ u, a }); else if (r) inVoice.push({ u, r }); else if (u.status && u.status !== 'offline') online.push({ u });
    }
    playing.sort((x, y) => x.a.since - y.a.since);
    // junta pela chave mantendo a ordem de quem apareceu primeiro (grupo no lugar do primeiro dele)
    const bunch = (arr, key) => { const m = new Map(); for (const x of arr) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return [...m.values()]; };
    const mine = activityOf(S.me.id);
    const forMe = requestCards();
    // agora: quem está online fazendo algo (jogando, em chamada) primeiro, depois quem só está online
    const now = [
      ...(playing.length ? [h('div.an-cap', `Jogando — ${playing.length}`), ...bunch(playing, x => gameKey(x.a)).map(l => (l.length > 1 ? playGroupCard(l) : playCard(l[0].u.id, l[0].a)))] : []),
      ...(inVoice.length ? [h('div.an-cap', `Em chamada — ${inVoice.length}`), ...bunch(inVoice.sort(byName), x => x.r.g?.id || 'dm:' + x.u.id).map(l => (l.length > 1 ? voiceGroupCard(l[0].r.g, l) : voiceCard(l[0].u.id, l[0].r)))] : []),
      ...(online.length ? [h('div.an-cap', `Online — ${online.length}`), ...onlineList(online.sort(byName), draw)] : []),
    ];
    // gente dos seus servidores que não é amiga (jogando ou em chamada) e, no topo dela, sugestões de amizade
    const srv = serverSection([...playing.map(x => ({ u: x.u, a: x.a, r: roomOf(x.u.id) })), ...inVoice.map(x => ({ u: x.u, a: null, r: x.r }))], draw);
    const recent = recentGames(), back = sinceStrip(); // com a faixa "Desde a última vez" não está "tudo quieto"
    const stage = anStage(), start = startSection(stage, draw);
    // sem amigos, o vazio vira o guia (mesmo com outras seções); com amigos, só quando o painel inteiro está vazio
    if (!now.length && (!friends.length || (!forMe.length && !srv.length && !recent.length && !back))) { const e = emptyNow(stage, usageStats()); if (e) now.push(e); }
    // você também está jogando: linha discreta
    if (mine) now.push(h('div.an-me', gameIcon(mine, 18), h('span', 'Você está jogando ', h('b', mine.game.title))));
    // cada pedaço do painel vira uma seção que recolhe, muda de lugar (arrastando) e pode ser ocultada (S.prefs.anLay)
    const bora = boraSection(), ints = intentSection(), cta = playCta(), lfg = lfgSection();
    const parts = {
      start,
      now: now.length && h('section.an-now', ...now),
      forme: forMe.length > 1 && h('section.an-forme', ...forMe.slice(1)), // sem o rótulo "Para você": o cabeçalho da seção já diz
      play: (bora.childElementCount || ints.childElementCount || cta) && [bora, ints, cta],
      lfg: lfg || null,
      servers: srv.length && srv,
      since: back,
      recent: recent.length && recent.map(recentRow),
      week: weekSections(),
    };
    const counts = { now: playing.length + inVoice.length + online.length, forme: forMe.length ? forMe.length - 1 : 0, servers: srv.count || 0, recent: recent.length };
    box.classList.toggle('an-stage-novo', stage === 'novo'); box.dataset.stage = stage;
    body.replaceChildren(...anOrder().filter(k => parts[k] && !anLay().off[k]).map(k => anSection(k, parts[k], counts[k])));
    // janela estreita: o painel é uma gaveta fechada; um ponto no botão avisa que há novidade lá dentro
    document.querySelector('#home .an-toggle')?.classList.toggle('an-new', !!back);
  };
  S.redrawFeed = draw; draw();
  stagger(body.querySelector('.an-now')); // cartões entram em cascata ao montar o painel (não nos redesenhos)
  // redesenha o painel que estiver na tela (pode ser outro, montado enquanto os pedidos estavam a caminho)
  Promise.all([loadFeed(), loadSince()]).then(() => { if (body.isConnected) draw(); else if (document.getElementById('actfeed')) S.redrawFeed?.(); });
  // "há X min": com a janela parada não redesenha (marca e redesenha uma vez quando ela volta: feedWake)
  clearInterval(S.feedClock); S.feedClock = setInterval(() => { if (!body.isConnected) return clearInterval(S.feedClock); if (winIdle()) S.feedMissed = true; else draw(); }, 30000);
}
async function loadFeed() {
  try {
    const [f, ints] = await Promise.all([api('GET', '/activity/feed'), S.integrations ? Promise.resolve(S.integrations) : api('GET', '/integrations')]);
    for (const u of f.users) if (!S.users.has(u.id)) S.users.set(u.id, u);
    feed = f; S.integrations = ints;
  } catch { /* Steam/servidor indisponível: mantém o que havia */ }
}
function scheduleFeed() {
  if (!document.getElementById('actfeed')) return;
  clearTimeout(feedTimer); feedTimer = setTimeout(() => loadFeed().then(() => document.getElementById('actfeed') && S.redrawFeed?.()), 400);
}
