import express from 'express';
import { errorHandler, helpful } from './httperror.js';
import { iceServers, refreshCf } from './turn.js';
import { pipeTunnel } from './tunnelproxy.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import https from 'node:https';
import cluster from 'node:cluster';
import { escutar, soltarSobras, fecharPresas } from './portas.js';
import { execFileSync } from 'node:child_process';
import { WebSocketServer } from 'ws';
import { db, all, get, run, newId, UPLOAD_DIR, DATA_DIR, closeDb, dbProblem } from './db.js';
import { startBackups } from './backup.js';
import { offsiteJob } from './offsite.js';
import { sendAlert } from './alerts.js';
import './parentwatch.js'; // testes: encerra junto com quem abriu (EXIT_WITH_PARENT)
// SFU no processo da voz (server/voz.js, quando o app roda como filho dele) ou neste mesmo processo: server/sfuapi.js
import { startSfu, sfuEnabled, sfuJoin, sfuLeave, sfuModerate, sfuDropVideo, sfuSetTeams, sfuRequest, sfuAttachRtp, sfuLoad, sfuWorkers, sfuEvents, onSfuEvent, sfuLastVoice, sfuSplit, sfuRestore, sfuAdopt, sfuSnapshot, sfuRtpAdopt, sfuRtpDrop, onVozNova, sfuVozAtual, sfuRoomVozes, sfuRoomPeers, sfuSetRoomVoz, sfuStaleRooms, sfuLeaveOn } from './sfuapi.js';
import { mountHealth } from './health.js';
import { getAdapter, listAdapters } from './integrations/index.js';
import { createActivityService } from './activity.js';
import { createPrivacy } from './privacy.js';
import { createRemote } from './remote.js';
import { mountStatic } from './static.js';
import { mountSecurity } from './security.js';
import { createThumbs } from './thumbs.js';
import { mountStorage } from './storage.js';
import { mountMyMessages } from './mymessages.js';
import { mountMsgLog } from './msglog.js';
import { mountE2ee, isE2ee } from './e2ee.js';
import { mountUploads } from './uploads.js';
import { mountMedia } from './media.js';
import { createReputation } from './reputation.js';
import { createDmReports } from './dmreports.js';
import { mountDesktopUpdate } from './desktopupdate.js';
import { mountForum } from './forum.js';
import { mountDocChannel } from './docchannel.js';
import { mountMediaFavs } from './mediafavs.js';
import { mountImporter } from './importer.js';
import { mountGifs } from './gifs.js';
import { mountQrLogin } from './qrlogin.js';
import { mountAssetLinks } from './assetlinks.js';
import { mountOAuth } from './oauth.js';
import { mountHandoff } from './handoff.js';
import { createWsTickets, legacyTokenUntil } from './wsticket.js';
import { mountPerf } from './perf.js';
import { mountUx, uxSeen, uxFirst } from './ux.js';
import { mountArrival } from './chegada.js';
import { mountLfg, GAMES as LFG_GAMES } from './lfg.js';
import { mountRadar } from './radar.js';
import { mountRivalries } from './rivalries.js';
import { mountOpenCritic } from './opencritic.js';
import { mountIntents } from './intents.js';
import { mountBora } from './bora.js';
import { mountVoiceWatch } from './voicewatch.js';
import { mountPeek } from './peek.js';
import { mountReminders } from './reminders.js';
import { mountScheduled } from './scheduled.js';
import { mountDrafts } from './drafts.js';
import { createLobby } from './lobby.js';
import { createReadyCheck, READY_RESULT_MS } from './readycheck.js';
import { createRpg } from './rpg.js';
import { imageSize } from './imgsize.js';
import { createSbLimiter } from './sblimit.js';
import { mountOnboarding } from './onboarding.js';
import { mountAdmin } from './admin.js';
import { createPush } from './push.js';
import { createPushAlerts } from './pushalerts.js';
import { createWebPush } from './webpush.js';
import { createFcm } from './fcm.js';
import { createSocial, mountSocial } from './social.js';
import { createVoiceSessions } from './sessions.js';
import { initSessions } from './accounts.js';
import { mountDiscover } from './discover.js';
import { knownGame, WRAPPER_EXE } from '../public/gamecatalog.js';
import { mountGames } from './games.js';
import { mountAchievements } from './achievements.js';
import { mountEvents } from './events.js';
import { createGameArt, mountGameArt } from './gameart.js';
import { createChPerms, CH } from './chperms.js';
import { createVoiceRooms } from './voicerooms.js';
import { createLimits, LIMITS } from './limits.js';
import { createWatch } from './watch.js';
import { searchTracks as musicSearch, musicAvailable, listPlaylist as musicPlaylist } from './music.js';
import { initMusic, handle as musicHandle, onVoiceJoin as musicOnJoin, onVoiceLeave as musicOnLeave, stopAll as musicStopAll, saveAll as musicSaveAll, resumeAll as musicResumeAll, migrate as musicMigrate, migrateDone as musicMigrateDone } from './music.js';
import { mountAuth } from './routes/auth.js';
import { mountRecovery } from './recovery.js';
import { createSignup, mountSignup } from './signup.js';
import { createPreview } from './preview.js';
import { createSiteUrl, mountSiteUrl } from './siteurl.js';
import { mountAccount } from './routes/account.js';
import { mountGuilds } from './routes/guilds.js';
import { mountChannels } from './routes/channels.js';
import { mountDiscordImport } from './discordimport.js';
import { mountDiscordBot } from './discordbot.js';
import { mountTemplates } from './templates.js';
import { mountHighlights } from './highlights.js';
import { mountInvites } from './routes/invites.js';
import { mountEmojis } from './routes/emojis.js';
import { mountMessages, mountMessageActions } from './routes/messages.js';
import { mountPolls } from './routes/polls.js';
import { mountFollows, GONE as XPOST_GONE } from './follows.js';
import { mountClips } from './routes/clips.js';
import { createSlowMode } from './slowmode.js';
import { createAutoMod } from './automod.js';
import { mountDms } from './routes/dms.js';
import { mountUsers } from './routes/users.js';
import { mountTranslate } from './routes/translate.js';
import { mountUpload, mountFiles } from './routes/files.js';
import { mountNativeScreen } from './routes/nativescreen.js';
import { mountActivity } from './routes/activity.js';
import { mountVoiceSessions } from './routes/sessions.js';
import { startVpnProxyIn } from './clientip.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
// limite por arquivo: 500 MB por padrão (o envio vai em partes retomáveis; vídeo maior é comprimido no aparelho)
const MAX_UPLOAD = Number(process.env.MAX_UPLOAD_MB || 500) * 1024 * 1024;
const OPEN_REGISTRATION = process.env.OPEN_REGISTRATION !== '0';
// avatares padrão (public/avatars): um é sorteado para cada conta nova
const DEFAULT_AVATARS = (() => { try { return fs.readdirSync(path.join(__dirname, '..', 'public', 'avatars')).filter(f => /\.(png|jpe?g|webp|gif)$/i.test(f)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(f => '/avatars/' + f); } catch { return []; } })();
// quem usava um avatar padrão que foi removido ganha outro sorteado
if (DEFAULT_AVATARS.length) for (const u of all("SELECT id, avatar FROM users WHERE avatar LIKE '/avatars/%'"))
  if (!DEFAULT_AVATARS.includes(u.avatar)) run('UPDATE users SET avatar=? WHERE id=?', DEFAULT_AVATARS[Math.floor(Math.random() * DEFAULT_AVATARS.length)], u.id);

const P = { ADMIN: 1, MANAGE_GUILD: 2, MANAGE_CHANNELS: 4, MANAGE_MESSAGES: 8, KICK: 16, CREATE_INVITE: 32, MANAGE_ROLES: 64, BAN: 128, MODERATE: 256, VOICE_MOD: 512, VIEW_MSGLOG: 1024, PRIORITY: 2048 };
const COLORS = ['#5865f2', '#57f287', '#fee75c', '#eb459e', '#ed4245', '#3ba55d', '#faa61a', '#9b59b6', '#1abc9c'];

// ---------- helpers ----------
const conns = new Map(); // userId -> Set<ws>
// sessões (server/accounts.js): token guardado com hash, expiração, encerrar ao trocar a senha
const sessions = initSessions({ db, all, get, run, onRevoke: (uid, match) => { for (const ws of conns.get(uid) || []) if (match(ws.tokenHash)) ws.close(4001, 'sessão encerrada'); } });
// atividades compartilhadas da sala: lousa, editor de código e desenhos sobre as transmissões
const acts = new Map(); // channelId -> { wb: bool, code: {text, lang}|null, boards: { [board]: [{id, uid, color, w, pts}] } }
const actOf = (c) => { let a = acts.get(c); if (!a) acts.set(c, a = { wb: false, code: null, boards: {}, spot: null, spotBy: null }); return a; };
const roomSend = (c, type, d, except) => { for (const [id, st] of voice.get(c) || []) if (id !== except) send(st.ws, type, d); };
const lobby = createLobby({ db, get, run, all }); // "Times e fila" da sala (server/lobby.js)
const sbLimit = createSbLimiter(); setInterval(() => sbLimit.prune(), 300e3).unref?.(); // soundboard: anti-spam
const botIds = new Map(); // bots (música) não entram no lobby
const isBotUser = (id) => { if (!botIds.has(id)) botIds.set(id, !!get("SELECT 1 x FROM users WHERE id=? AND username LIKE 'bot\\_%' ESCAPE '\\'", id)); return botIds.get(id); };
const actState = (c) => { const a = actOf(c); return { channel_id: c, wb: a.wb, code: a.code, boards: a.boards, spot: a.spot, spot_by: a.spotBy, lobby: lobby.state(a.lobby), rpg: !!a.rpg }; };
// Mesa de RPG (server/rpg.js): cada um recebe a sua visão (o mestre vê inimigos escondidos e rolagens secretas)
const rpg = createRpg({ db, get, run, all });
const roomIds = (c) => [...(voice.get(c)?.keys() || [])].filter(id => !isBotUser(id));
const ready = createReadyCheck({ members: roomIds, roomSend }); // "Todo mundo pronto?" da sala (server/readycheck.js)
// a mesa escreve nos canais da campanha (rolagens, cenas, personagens) em nome de quem fez: só no mesmo servidor da sala
// e só se essa pessoa pode mandar mensagem (e anexar, quando vai imagem) naquele canal
function rpgPost(voiceCid, p) {
  const vc = get('SELECT guild_id FROM channels WHERE id=?', voiceCid), ch = get('SELECT * FROM channels WHERE id=?', p.channel_id);
  if (!vc || !ch || ch.guild_id !== vc.guild_id || [1, 2, 4, 11, 15, 17].includes(ch.type) || !chp.chCan(ch, p.uid, CH.SEND)) return;
  // as mesmas travas do chat (castigo, regras não aceitas, rápido demais, envio limitado pela reputação): barrado, a
  // rolagem vale na mesa, só não vai para o canal
  if (timedOut(ch.guild_id, p.uid) || onbSvc?.mustAccept(ch.guild_id, p.uid) || reputation.slowWait(ch.guild_id, p.uid) || slow.wait(ch, p.uid) || !rateOk(p.uid)) return; // modo lento do canal: idem
  const atts = [];
  if (p.img && isFileUrl(p.img) && chp.chCan(ch, p.uid, CH.ATTACH)) {
    const fname = path.basename(p.img.split('/')[2] || ''), fp = path.join(UPLOAD_DIR, fname), ext = (/\.(\w+)$/.exec(fname)?.[1] || '').toLowerCase();
    const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' }[ext];
    let size = 0; try { size = fs.statSync(fp).size; } catch { /* sumiu */ }
    if (type && size) atts.push({ url: p.img, name: fname, size, type, ...(imageSize(fp) || {}) });
  }
  if (ch.type === 16 && !atts.length) return; // galeria: post só com imagem
  const content = p.img && !atts.length && /^https:\/\//.test(p.img) ? `${p.content}\n${p.img}` : p.content;
  const mid = newId();
  run('INSERT INTO messages(id,channel_id,author_id,content,created_at,attachments) VALUES(?,?,?,?,?,?)', mid, ch.id, p.uid, content, Date.now(), JSON.stringify(atts));
  slow.mark(ch, p.uid);
  run('INSERT INTO read_states VALUES(?,?,?) ON CONFLICT(user_id,channel_id) DO UPDATE SET last_id=excluded.last_id', p.uid, ch.id, mid);
  dispatch(channelAudience(ch), 'MESSAGE_CREATE', { ...messageObj(get('SELECT * FROM messages WHERE id=?', mid)), guild_id: ch.guild_id, mentions: [] });
}
const pushRpg = (c, only) => { const m = voice.get(c); if (!m || !acts.get(c)?.rpg) return; for (const [id, st] of m) if (!only || id === only) send(st.ws, 'RPG_STATE', rpg.view(c, id)); };
const BOARD_OK = (b) => b === 'wb' || /^s:[w-]{1,40}$/.test(b);
const voice = new Map(); // channelId -> Map<userId, {ws, mute, deaf, video, screen}>

const NAME_FONTS = ['default', 'comic', 'serif', 'mono', 'rounded', 'script', 'hand', 'marker', 'display', 'heavy', 'wide', 'thin', 'caps', 'elegant', 'type'];
const NAME_EFFECTS = ['solid', 'gradient', 'neon', 'glow', 'toon', 'hollow', 'pop', 'retro', 'glitch', 'chrome', 'shimmer', 'wave', 'pulse', 'rainbow'];
// estilo do nome vindo do cliente: só valores conhecidos e cores hex
const cleanNameStyle = (v) => {
  if (!v || typeof v !== 'object') return null;
  const hex = (c, d) => (/^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : d);
  const s = { font: NAME_FONTS.includes(v.font) ? v.font : 'default', effect: NAME_EFFECTS.includes(v.effect) ? v.effect : 'solid', c1: hex(v.c1, '#ffffff'), c2: hex(v.c2, hex(v.c1, '#ffffff')) };
  return s.font === 'default' && s.effect === 'solid' && !hex(v.c1) ? null : s;
};
const parseNameStyle = (t) => { try { return t ? JSON.parse(t) : null; } catch { return null; } };
const cleanPos = (v) => (/^\d{1,3}(\.\d{1,2})?,\d{1,3}(\.\d{1,2})?,[1-3](\.\d{1,2})?$/.test(String(v)) ? String(v) : null);
// só as colunas que o perfil público usa (sem senha, configurações etc.): consultas de muitas pessoas leem menos
const PUB_COLS = 'id,username,display_name,avatar,color,banner_color,banner,avatar_pos,banner_pos,pronouns,status_emoji,theme_primary,theme_accent,name_style,bio,custom_status,created_at,status';
const privacy = createPrivacy({ get, all });
// status de verdade (online/ausente/não perturbe), sem olhar a privacidade
const realStatus = (u) => (conns.has(u.id) || u.username?.startsWith('bot_music_')) ? (u.status === 'invisible' ? 'offline' : u.status) : 'offline';
// status que `viewer` pode ver: quem escolheu esconder dele aparece offline
const statusFor = (viewer, u) => (privacy.presenceVisible(viewer, u.id) ? realStatus(u) : 'offline');
// de onde a pessoa está conectada agora (app desktop, celular, navegador): some junto com o status (offline/invisível/escondido)
const PLATS = ['desktop', 'mobile', 'web'];
const platformsOf = (u) => { if (realStatus(u) === 'offline') return []; const k = new Set([...(conns.get(u.id) || [])].map(w => w.devKind || (w.app ? 'desktop' : 'web'))); return PLATS.filter(p => k.has(p)); };
const platformsFor = (viewer, u) => (statusFor(viewer, u) === 'offline' ? [] : platformsOf(u));
const platKey = new Map(); // uid -> plataformas já avisadas (só avisa de novo quando muda)
const pubUser = (u) => u && ({
  id: u.id, username: u.username, display_name: u.display_name || u.username, avatar: u.avatar, color: u.color,
  banner_color: u.banner_color, banner: u.banner, avatar_pos: u.avatar_pos, banner_pos: u.banner_pos, pronouns: u.pronouns, status_emoji: u.status_emoji, theme_primary: u.theme_primary, theme_accent: u.theme_accent, name_style: parseNameStyle(u.name_style),
  bio: u.bio, custom_status: u.custom_status, created_at: u.created_at,
  // quem esconde a presença aparece offline em tudo que vai para todo mundo (mensagens, perfis…); quem pode ver recebe o
  // status de verdade à parte (READY e USER_UPDATE, por pessoa: ver statusFor)
  status: privacy.restricted(u.id) ? 'offline' : realStatus(u),
  platforms: privacy.restricted(u.id) ? [] : platformsOf(u),
});
const getUser = (id) => get('SELECT * FROM users WHERE id=?', id);
// quem a pessoa ignorou (public/usermenu.js "Ignorar", guardado nas preferências da conta), como lista JSON para json_each
const ignoredJson = (uid) => { try { const ig = JSON.parse(getUser(uid)?.settings || '{}')?.ignored; return JSON.stringify(ig && typeof ig === 'object' ? Object.keys(ig).slice(0, 500) : []); } catch { return '[]'; } };
const userPub = (id) => pubUser(getUser(id));

function send(ws, type, d) { if (ws.readyState === 1) ws.send(JSON.stringify({ t: type, d })); }
// ---- cache do que todo mundo pede igual na abertura (READY) ----
// A parte de cada servidor que é igual para todos (canais, cargos, membros, emojis, sons) e o perfil público de cada
// pessoa ficam prontos em texto. Nunca entrega dado velho: qualquer evento que muda o servidor/a pessoa passa pelo
// dispatch e descarta o guardado; por segurança, nada vale mais que 30 s (servidor) / 60 s (pessoa).
// Quem está em cada sala de voz, não lidas, DMs e status (online/ausente) são calculados na hora, a cada abertura.
const GUILD_EVENTS = new Set(['GUILD_CREATE', 'GUILD_ONBOARDING_UPDATE', 'GUILD_UPDATE', 'GUILD_DELETE', 'CHANNEL_CREATE', 'CHANNEL_UPDATE', 'CHANNEL_DELETE', 'CHANNELS_ORDER', 'ROLE_UPDATE', 'ROLE_DELETE',
  'MEMBER_ADD', 'MEMBER_REMOVE', 'MEMBER_UPDATE', 'EMOJIS_UPDATE', 'SOUNDS_UPDATE', 'CHANNEL_PERMS']);
const guildCache = new Map(), userCache = new Map();
function invalidateFor(type, d) {
  if (GUILD_EVENTS.has(type)) { const gid = d?.guild_id || (type.startsWith('GUILD_') ? d?.id : null); if (gid) guildCache.delete(gid); else guildCache.clear(); }
  else if (type === 'USER_UPDATE' || type === 'USER_DELETE') userCache.delete(d?.id);
}
function guildCached(gid) {
  let c = guildCache.get(gid);
  if (!c || Date.now() - c.at > 30e3) {
    const g = guildFull(gid, { users: false }); if (!g) return null;
    delete g.voice_states;
    c = { at: Date.now(), obj: g, head: JSON.stringify(g).slice(0, -1) };
    if (g.members.length >= READY_LARGE) { const { members, ...rest } = g; c.headNoMembers = JSON.stringify(rest).slice(0, -1); }
    guildCache.set(gid, c);
  }
  return c;
}
// perfil público em texto com o status de agora (o status muda o tempo todo; o resto quase nunca)
function userJson(u, viewer) {
  let c = userCache.get(u.id);
  if (!c || Date.now() - c.at > 60e3) { const p = pubUser(u); delete p.status; delete p.platforms; c = { at: Date.now(), head: JSON.stringify(p).slice(0, -1) }; userCache.set(u.id, c); }
  return c.head + ',"status":' + JSON.stringify(statusFor(viewer, u)) + ',"platforms":' + JSON.stringify(platformsFor(viewer, u)) + '}';
}
// os guardados vencidos saem de vez (antes ficava um por pessoa/servidor já visto, para sempre, num servidor ligado por meses)
setInterval(() => { const t = Date.now(); for (const [k, c] of guildCache) if (t - c.at > 30e3) guildCache.delete(k); for (const [k, c] of userCache) if (t - c.at > 60e3) userCache.delete(k); }, 5 * 60e3).unref();

// o mesmo evento para muita gente: vira texto (JSON) uma vez só, não uma vez por pessoa (1000 pessoas no servidor = 1000x)
// o texto do canal de documento vai só no GET /doc e no CHANNEL_DOC (não pesa na abertura nem a cada mudança do canal)
const noDoc = (c) => { if (!c || c.doc === undefined) return c; const { doc, ...rest } = c; return rest; };
const PRIV_CH_EVENTS = new Set(['CHANNEL_CREATE', 'CHANNEL_UPDATE', 'CHANNELS_ORDER', 'CHANNEL_PERMS']);
// o servidor como chega a quem não vê os canais do servidor privado: sem canais, permissões de canal nem quem está em voz
const hideChannels = (g) => ({ ...g, channels: [], channel_perms: {}, voice_states: [], channels_hidden: true });
function dispatch(userIds, type, d) {
  if (type === 'CHANNEL_CREATE' || type === 'CHANNEL_UPDATE') d = noDoc(d);
  // servidor privado sem cargo (#152): os avisos de canal (nome, ordem, permissões) só vão para quem vê os canais, e o
  // servidor completo (GUILD_CREATE) sai sem a lista de canais para quem não vê. Ao ganhar o cargo, o app pede a lista
  // (GET /api/guilds/:id/channels; public/gateway.js syncPrivChannels)
  if (PRIV_CH_EVENTS.has(type) && d?.guild_id && !viewAll(d.guild_id)) { const v = new Set(viewerIds(d.guild_id)); userIds = [...userIds].filter(id => v.has(id)); }
  else if (type === 'GUILD_CREATE' && d?.channels && d.everyone_view === 0 && !d.channels_hidden) {
    const hid = [...new Set(userIds)].filter(id => !canView(d.id, id));
    if (hid.length) { dispatch(hid, type, hideChannels(d)); userIds = [...userIds].filter(id => !hid.includes(id)); }
  }
  invalidateFor(type, d);
  // já em bytes (UTF-8) uma vez só: mandar texto fazia a biblioteca converter de novo para cada pessoa; pequenas não
  // passam pela compressão (fila do zlib) — com 1000 pessoas, ~30 mil envios por segundo (teste de carga, scripts/load)
  let raw = null, opts = null;
  for (const id of new Set(userIds)) for (const ws of conns.get(id) || []) {
    if (ws.readyState !== 1) continue;
    // conexão que não consegue ler (internet ruim, aparelho travado): passou de 8 MB acumulados, fecha; o app reconecta
    // sozinho e recebe tudo atualizado no READY (sem isso a memória do servidor crescia sem limite)
    if (ws.bufferedAmount > 8 << 20) { ws.terminate(); continue; }
    if (!raw) { raw = Buffer.from(JSON.stringify({ t: type, d })); opts = { binary: false, compress: raw.length >= 1024 }; }
    ws.send(raw, opts);
  }
}
const guildMemberIds = (gid) => all('SELECT user_id FROM members WHERE guild_id=?', gid).map(r => r.user_id);
// Servidor privado (server/routes/guilds.js "Deixar servidor privado"): com guilds.everyone_view = 0, só vê os canais (lê as
// mensagens, recebe as novas, posts do fórum, documentos) quem é dono, administrador, gerencia canais ou tem um cargo com
// "Ver os canais" (roles.ch_allow & CH_VIEW). O resto continua membro, mas não vê nada até ganhar um cargo.
const CH_VIEW = 64;
const viewAll = (gid) => get('SELECT everyone_view v FROM guilds WHERE id=?', gid)?.v !== 0;
function canView(gid, uid) {
  if (viewAll(gid)) return true;
  if (memberPerms(gid, uid) & (P.ADMIN | P.MANAGE_CHANNELS)) return true;
  return !!get('SELECT 1 x FROM member_roles mr JOIN roles r ON r.id=mr.role_id WHERE mr.guild_id=? AND mr.user_id=? AND (r.ch_allow & ?)<>0', gid, uid, CH_VIEW);
}
// quem recebe o conteúdo dos canais do servidor (todos os membros, ou só quem vê, no servidor privado)
// servidores privados em que a pessoa é membro mas ainda não vê os canais: ficam fora da busca e da caixa de entrada
const blindGuilds = (uid) => all('SELECT m.guild_id g FROM members m JOIN guilds gg ON gg.id=m.guild_id WHERE m.user_id=? AND gg.everyone_view=0', uid).map(r => r.g).filter(g => !canView(g, uid));
function viewerIds(gid) {
  if (viewAll(gid)) return guildMemberIds(gid);
  return all(`SELECT m.user_id FROM members m WHERE m.guild_id=? AND (m.user_id=(SELECT owner_id FROM guilds WHERE id=?) OR EXISTS (SELECT 1 FROM member_roles mr JOIN roles r ON r.id=mr.role_id
    WHERE mr.guild_id=m.guild_id AND mr.user_id=m.user_id AND ((r.ch_allow & ?)<>0 OR (r.perms & ?)<>0)))`, gid, gid, CH_VIEW, P.ADMIN | P.MANAGE_CHANNELS).map(r => r.user_id);
}
const channelAudience = (ch) => ch.guild_id ? viewerIds(ch.guild_id)
  : all('SELECT user_id FROM dm_participants WHERE channel_id=?', ch.id).map(r => r.user_id);

function memberPerms(gid, uid) {
  const g = get('SELECT owner_id FROM guilds WHERE id=?', gid);
  if (!g) return 0;
  if (g.owner_id === uid) return 0xffffff;
  if (!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, uid)) return 0;
  let p = 0;
  for (const r of all('SELECT r.perms FROM member_roles mr JOIN roles r ON r.id=mr.role_id WHERE mr.guild_id=? AND mr.user_id=?', gid, uid)) p |= r.perms;
  return (p & P.ADMIN) ? 0xffffff : p;
}
const can = (gid, uid, bit) => (memberPerms(gid, uid) & bit) !== 0;
// sinal de internet na chamada (VOICE_NET): conexão ruim a partir de NET_BAD_MS de atraso; quem é admin fica guardado 30 s
// (o sinal chega de cada pessoa a cada 5 s: sem guardar, seriam 3 consultas ao banco por pessoa da sala a cada envio)
const NET_BAD_MS = 250, netAdm = new Map();
function netAdmin(gid, uid) {
  const k = gid + ':' + uid, m = netAdm.get(k), now = Date.now();
  if (m && now - m.at < 30e3) return m.v;
  if (netAdm.size > 5000) netAdm.clear();
  const v = can(gid, uid, P.ADMIN); netAdm.set(k, { v, at: now }); return v;
}
// hierarquia de cargos: cada um vale o cargo mais alto que tem (posições 1..n, a maior em cima); o dono fica acima de todos.
// Expulsar, banir, castigar, mudar apelido e mexer em cargos só valem para baixo (como no Discord).
const OWNER_RANK = 1e9;
function rankOf(gid, uid) {
  if (get('SELECT owner_id o FROM guilds WHERE id=?', gid)?.o === uid) return OWNER_RANK;
  return get('SELECT MAX(r.position) p FROM member_roles mr JOIN roles r ON r.id=mr.role_id WHERE mr.guild_id=? AND mr.user_id=?', gid, uid)?.p || 0;
}
const outranks = (gid, actor, target) => actor !== target && rankOf(gid, actor) > rankOf(gid, target);
const ABOVE = 'Essa pessoa tem um cargo igual ou acima do seu';
const ROLE_ABOVE = 'Esse cargo é igual ou acima do seu cargo mais alto';
const tx = (fn) => { db.exec('BEGIN'); try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } };
// posições contíguas 1..n mantendo a ordem (cargos antigos nasciam com Date.now() % 100000)
function renumberRoles(gid) {
  const rs = all('SELECT id FROM roles WHERE guild_id=? ORDER BY position ASC, id ASC', gid);
  rs.forEach((r, i) => run('UPDATE roles SET position=? WHERE id=?', i + 1, r.id));
}
if (!get("SELECT 1 x FROM meta WHERE k='roles-position-1'")) tx(() => {
  for (const { guild_id } of all('SELECT DISTINCT guild_id FROM roles')) renumberRoles(guild_id);
  run("INSERT INTO meta VALUES('roles-position-1',?)", String(Date.now()));
});
const chp = createChPerms({ db, all, get, run, memberPerms, P }); // permissões por canal/categoria (server/chperms.js)
const vrooms = createVoiceRooms({ db, get, run, can, P }); // limite, senha, prioridade, pedir a vez e sussurro (server/voicerooms.js)
// castigo: não fala, não reage, não entra em voz
const timedOut = (gid, uid) => !!gid && (get('SELECT timeout_until t FROM members WHERE guild_id=? AND user_id=?', gid, uid)?.t || 0) > Date.now();
function audit(gid, actor, action, target = null, details = '') {
  run('INSERT INTO audit_log(id,guild_id,actor_id,action,target_id,details,created_at) VALUES(?,?,?,?,?,?,?)', newId(), gid, actor, action, target, String(details).slice(0, 500), Date.now());
}
// registro de auditoria guardado por 45 dias (como no Discord; AUDIT_DAYS muda): o que passou disso é apagado ao subir e a cada 6 h,
// e a leitura já não mostra o que venceu entre uma limpeza e outra
const AUDIT_DAYS = Math.max(1, +process.env.AUDIT_DAYS || 45), auditSince = () => Date.now() - AUDIT_DAYS * 864e5;
const pruneAudit = () => run('DELETE FROM audit_log WHERE created_at < ?', auditSince());
pruneAudit(); setInterval(pruneAudit, 6 * 3600e3).unref();
const reputation = createReputation({ db, all, get, run, newId, can, P, dispatch, guildMemberIds, memberObj, audit });
// limite de mensagens: rajada de 5, recarrega 1 a cada 0,8 s
const buckets = new Map();
function rateOk(uid) {
  const now = Date.now(), b = buckets.get(uid) || { n: 5, t: now };
  b.n = Math.min(5, b.n + (now - b.t) / 800); b.t = now;
  if (b.n < 1) { buckets.set(uid, b); return false; }
  b.n -= 1; buckets.set(uid, b); return true;
}
setInterval(() => { const old = Date.now() - 60000; for (const [k, b] of buckets) if (b.t < old) buckets.delete(k); }, 60000).unref();

function memberObj(gid, uid) {
  const m = get('SELECT * FROM members WHERE guild_id=? AND user_id=?', gid, uid);
  if (!m) return null;
  return { user_id: uid, nickname: m.nickname, joined_at: m.joined_at, timeout_until: m.timeout_until > Date.now() ? m.timeout_until : null,
    softmute_until: m.softmute_until > Date.now() ? m.softmute_until : null,
    roles: all('SELECT role_id FROM member_roles WHERE guild_id=? AND user_id=?', gid, uid).map(r => r.role_id) };
}
const roomStart = new Map(); // channelId -> quando a sala deixou de estar vazia (cronômetro da chamada)
const VOICE_FX = new Set(['robo', 'grossa', 'esquilo', 'monstro', 'alien', 'radio', 'megafone', 'eco', 'estadio']);
const vsObj = (cid, uid, s) => ({ channel_id: cid, user_id: uid, mute: s.mute, deaf: s.deaf, ...(s.modMute ? { mod_mute: true } : {}), ...(s.modDeaf ? { mod_deaf: true } : {}), ...(s.noSpeak ? { no_speak: true } : {}), ...(s.noVideo ? { no_video: true } : {}), ...(s.mirror ? { mirror: true } : {}), ...(s.clips ? { clips: true } : {}), ...(s.noclip ? { noclip: true } : {}), video: s.video, screen: s.screen, screen_note: s.screenNote || null, ...(s.screen && s.screenTitle ? { screen_title: s.screenTitle } : {}), watching: !!s.watching, ...(s.wt ? { wt: true } : {}), fx: s.fx || null, app: s.ws?.app || null, started_at: roomStart.get(cid), ...(s.bot ? { bot: s.bot } : {}), ...(s.prio ? { prio: true } : {}), ...(s.team ? { team: s.team } : {}), ...(!s.bot && acts.get(cid)?.rpg ? { rpg: true } : {}) }); // rpg: a sala está com a Mesa de RPG aberta (d20 ao lado do nome)
// versão do app desktop: quem está na call vê quem está desatualizado; abaixo da mínima não entra na call
// (mínima: DESKTOP_MIN_VERSION ou o arquivo <dados>/desktop-min-version.txt; sem nada, não há mínima)
const VER_RE = /^\d+\.\d+\.\d+$/;
const olderVer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };
function desktopMin() {
  let v = process.env.DESKTOP_MIN_VERSION || '';
  if (!v) try { v = fs.readFileSync(path.join(DATA_DIR, 'desktop-min-version.txt'), 'utf8'); } catch { }
  v = String(v).trim().replace(/^v/i, ''); return VER_RE.test(v) ? v : null;
}
function voiceStatesFor(gid) {
  const out = [];
  for (const [cid, m] of voice) {
    const ch = get('SELECT guild_id FROM channels WHERE id=?', cid);
    if (ch && ch.guild_id === gid) for (const [uid, s] of m) out.push(vsObj(cid, uid, s));
  }
  return out;
}
// servidor completo (abertura e GUILD_CREATE): membros, cargos e pessoas em 3 consultas no total, não 3 por membro.
// users: false = sem a lista de pessoas (o READY manda cada pessoa uma vez só, mesmo que esteja em vários servidores).
function guildFull(gid, { users = true } = {}) {
  const g = get('SELECT * FROM guilds WHERE id=?', gid);
  if (!g) return null;
  delete g.automod; // regras do AutoMod (lista de palavras): só a moderação vê, por GET /guilds/:id/automod
  try { g.discord = !!get('SELECT 1 x FROM discord_links WHERE guild_id=?', gid); } catch { /* tabela criada em server/discordbot.js */ } // veio do Discord pelo robô: "Trazer meus cargos do Discord"
  const rolesOf = new Map();
  for (const r of all('SELECT user_id, role_id FROM member_roles WHERE guild_id=?', gid)) { let l = rolesOf.get(r.user_id); if (!l) rolesOf.set(r.user_id, l = []); l.push(r.role_id); }
  const now = Date.now();
  const members = all('SELECT user_id, nickname, joined_at, timeout_until, softmute_until FROM members WHERE guild_id=?', gid).map(m => ({ user_id: m.user_id, nickname: m.nickname, joined_at: m.joined_at,
    timeout_until: m.timeout_until > now ? m.timeout_until : null, softmute_until: m.softmute_until > now ? m.softmute_until : null, roles: rolesOf.get(m.user_id) || [] }));
  return { ...g,
    roles: all('SELECT * FROM roles WHERE guild_id=? ORDER BY position DESC', gid),
    channels: all('SELECT * FROM channels WHERE guild_id=? AND type<>11 ORDER BY position, created_at', gid).map(noDoc), // posts de fórum (11) vêm sob demanda
    members,
    emojis: all('SELECT id,name,url FROM emojis WHERE guild_id=?', gid),
    sounds: all('SELECT id,name,emoji,url,volume FROM sounds WHERE guild_id=? ORDER BY created_at', gid),
    channel_perms: chp.guildOverwrites(gid),
    users: users ? all('SELECT u.* FROM users u JOIN members m ON m.user_id=u.id WHERE m.guild_id=?', gid).map(pubUser) : [],
    onboarding: onbSvc?.summary(gid) || null, // central de boas-vindas (server/onboarding.js)
    voice_states: voiceStatesFor(gid) };
}

let eventsSvc = null; // server/events.js (montado mais abaixo)
let onbSvc = null; // server/onboarding.js (montado mais abaixo)
// regras obrigatórias ainda não aceitas (server/onboarding.js): 403 com code 'rules' e o servidor; o app abre as regras com
// o aceite. Valem para mensagem, "digitando", reação, enquete, fórum, evento, sala de voz e DM para quem a pessoa só
// conhece pelo servidor (onbSvc.dmBlocked)
const rulesBlock = (gid, uid, res, what = 'participar') => { if (!gid || !onbSvc?.mustAccept(gid, uid)) return false; res.status(403).json({ error: `Aceite as regras do servidor para ${what}`, code: 'rules', guild_id: gid }); return true; };
const dmRules = (uid, other) => onbSvc?.dmBlocked(uid, other) || null;
// vídeo do chat: largura e altura da capa (a miniatura <arquivo>.thumb.jpg) vão junto do anexo, só na resposta (o banco
// não muda), para o chat reservar o espaço antes da capa chegar. Sem isso o <video> nascia com 300x150 e crescia quando a
// capa chegava, empurrando o chat (CLS 0,62 no Lighthouse mobile de 2026-12-05). Lido do começo do JPEG, guardado em
// memória; miniatura ainda não gerada (é feita no 1º pedido): tenta de novo depois de 1 min.
const posterDims = new Map(); // arquivo -> { pw, ph } | { at }
function withPosterSize(atts) {
  for (const a of atts) {
    const f = /^\/files\/([a-f0-9]{24}\.(?:mp4|webm))\//.exec(a?.url || '')?.[1]; if (!f) continue;
    let d = posterDims.get(f);
    if (!d || (d.at && Date.now() - d.at > 60e3)) {
      const s = imageSize(path.join(UPLOAD_DIR, f + '.thumb.jpg')); d = s ? { pw: s.width, ph: s.height } : { at: Date.now() };
      if (posterDims.size > 20000) posterDims.clear(); posterDims.set(f, d);
    }
    if (d.pw) { a.pw = d.pw; a.ph = d.ph; }
  }
  return atts;
}
function messageObj(m) {
  // cópia de um canal seguido cuja original sumiu por outro caminho (canal excluído, conta apagada…): mostra o aviso
  if (m.xsrc && m.content !== XPOST_GONE && !get('SELECT 1 x FROM messages WHERE id=?', m.xsrc)) m = { ...m, content: XPOST_GONE, attachments: '[]' };
  const rx = {};
  for (const r of all('SELECT emoji,user_id FROM reactions WHERE message_id=?', m.id)) (rx[r.emoji] ||= []).push(r.user_id);
  const combo = {}; for (const c of all('SELECT emoji,level FROM reaction_combos WHERE message_id=?', m.id)) combo[c.emoji] = c.level; // combo de reação (server/routes/messages.js)
  const reply = m.reply_to ? get('SELECT id,content,author_id,tone FROM messages WHERE id=?', m.reply_to) : null;
  return { id: m.id, channel_id: m.channel_id, author_id: m.author_id, author: userPub(m.author_id),
    content: m.content, type: m.type || 0, created_at: m.created_at, edited_at: m.edited_at, pinned: !!m.pinned,
    ...(m.spoiler_by ? { spoiler: true, spoiler_by_mod: m.spoiler_by !== m.author_id } : {}),
    ...(m.fwd ? { forwarded: JSON.parse(m.fwd) } : {}),
    ...(m.xpost ? { crosspost: { ...JSON.parse(m.xpost), ...(m.content === XPOST_GONE ? { gone: true } : {}) } } : {}), // veio de um canal de anúncios seguido (server/follows.js)
    ...(m.pub ? { published: true } : {}), // post do canal de anúncios já publicado
    ...(m.tone ? { tone: m.tone } : {}), // 📢 gritar / 🤫 baixinho (public/tone.js)
    ...(m.imp ? { imported: { ...JSON.parse(m.imp), batch: m.imp_batch } } : {}), // importada do Discord (server/importer.js)
    attachments: withPosterSize(JSON.parse(m.attachments || '[]')),
    reply: reply ? { id: reply.id, content: isE2ee(reply.content) ? reply.content : (reply.content || '').slice(0, 120), author: userPub(reply.author_id), ...(reply.tone ? { tone: reply.tone } : {}) } : (m.reply_to ? { id: m.reply_to, deleted: true } : null),
    reactions: Object.entries(rx).map(([emoji, users]) => ({ emoji, users, ...(combo[emoji] ? { combo: combo[emoji] } : {}) })),
    ...((m.content || '').startsWith('📊') ? { poll: pollObj(get('SELECT * FROM polls WHERE message_id=?', m.id)) } : {}),
    ...((m.content || '').startsWith('📅') && eventsSvc ? eventsSvc.ofMessage(m.id) : {}), // anúncio de evento (server/events.js)
    ...(m.attachments && m.attachments.includes('video/') ? clipOfMessage(m.id) : {}) };
}
// mensagem de clipe: o chat mostra um cartão leve (miniatura + título) em vez do player; o vídeo fica na galeria
function clipOfMessage(mid) {
  const c = get('SELECT id, title, secs, url, has_audio, streamer_id FROM clips WHERE message_id=?', mid);
  return c ? { clip: { id: c.id, title: c.title, secs: c.secs, url: c.url, has_audio: !!c.has_audio, streamer_id: c.streamer_id } } : {};
}
// enquete: opções com quem votou em cada uma; encerrada pelo autor/moderador ou pelo prazo
function pollObj(p) {
  if (!p) return undefined;
  const votes = all('SELECT user_id, option_id FROM poll_votes WHERE poll_id=? ORDER BY voted_at', p.id);
  const opts = JSON.parse(p.options).map(o => ({ ...o, voters: votes.filter(v => v.option_id === o.id).map(v => v.user_id) }));
  return { id: p.id, question: p.question, multi: !!p.multi, ends_at: p.ends_at, author_id: p.author_id,
    closed: !!p.closed_at || (p.ends_at && p.ends_at <= Date.now()), closed_at: p.closed_at || (p.ends_at && p.ends_at <= Date.now() ? p.ends_at : null),
    voters: new Set(votes.map(v => v.user_id)).size, options: opts };
}
function canAccessChannel(uid, ch) {
  if (!ch) return false;
  if (ch.guild_id) return !!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', ch.guild_id, uid) && canView(ch.guild_id, uid);
  return !!get('SELECT 1 x FROM dm_participants WHERE channel_id=? AND user_id=?', ch.id, uid);
}
// last_message: prévia e ordem da lista de Mensagens (só o começo do texto)
const lastDmMsg = (cid) => { const m = get('SELECT id, author_id, substr(content,1,140) content, created_at, attachments FROM messages WHERE channel_id=? ORDER BY id DESC LIMIT 1', cid); return m ? { id: m.id, author_id: m.author_id, content: m.content || '', created_at: m.created_at, attachment: m.attachments && m.attachments !== '[]' } : null; };
const dmChannelObj = (ch) => ({ ...ch, recipients: all('SELECT user_id FROM dm_participants WHERE channel_id=?', ch.id).map(r => userPub(r.user_id)), last_message: lastDmMsg(ch.id) });
const relObj = (uid) => all('SELECT * FROM relationships WHERE user_id=?', uid).map(r => ({ user: userPub(r.other_id), type: r.type, since: r.since || null }));

function sharedAudience(uid) {
  const ids = new Set([uid]);
  for (const r of all('SELECT m2.user_id FROM members m1 JOIN members m2 ON m1.guild_id=m2.guild_id WHERE m1.user_id=?', uid)) ids.add(r.user_id);
  for (const r of all('SELECT other_id FROM relationships WHERE user_id=?', uid)) ids.add(r.other_id);
  for (const r of all('SELECT p2.user_id FROM dm_participants p1 JOIN dm_participants p2 ON p1.channel_id=p2.channel_id WHERE p1.user_id=?', uid)) ids.add(r.user_id);
  return [...ids];
}
// ---- presença (entrou/saiu/trocou de aparelho) só para quem vai mostrar ----
// Antes cada entrada/saída mandava o perfil inteiro para todos os membros de todos os servidores da pessoa. Agora o app
// avisa qual servidor está olhando (VIEW; nenhum com a janela escondida) e o aviso, pequeno (PRESENCE), vai para: a
// própria pessoa, amigos, conversas diretas e quem está olhando um servidor dela. Ao abrir um servidor, o app recebe
// quem está online nele (PRESENCE_SYNC). Conexão que nunca mandou VIEW (app antigo aberto durante uma atualização)
// continua recebendo tudo como antes (USER_UPDATE).
const viewers = new Map(); // guildId -> Set<ws>
function setView(ws, gid) {
  if (ws.view !== undefined && ws.view !== null) { const v = viewers.get(ws.view); v?.delete(ws); if (v && !v.size) viewers.delete(ws.view); }
  ws.view = gid;
  if (gid) (viewers.get(gid) || viewers.set(gid, new Set()).get(gid)).add(ws);
}
const dropViewers = (gid) => { for (const ws of [...(viewers.get(gid) || [])]) setView(ws, null); }; // servidor apagado
function presenceSync(ws, gid) {
  const rows = all('SELECT u.* FROM members m JOIN users u ON u.id=m.user_id WHERE m.guild_id=?', gid), out = [];
  for (const u of rows) { const st = statusFor(ws.uid, u); if (st !== 'offline') out.push([u.id, st, platformsFor(ws.uid, u)]); }
  send(ws, 'PRESENCE_SYNC', { guild_id: gid, online: out });
}
function sendRaw(list, type, d) { // como o dispatch, mas para conexões escolhidas
  let raw = null;
  for (const ws of list) { if (ws.readyState !== 1) continue; if (ws.bufferedAmount > 8 << 20) { ws.terminate(); continue; } raw ||= Buffer.from(JSON.stringify({ t: type, d })); ws.send(raw, { binary: false, compress: false }); }
}
function broadcastStatus(uid) {
  const t0 = performance.now(), u = getUser(uid); if (!u) return;
  if (conns.has(uid)) platKey.set(uid, platformsOf(u).join()); else platKey.delete(uid);
  const direct = new Set([uid]);
  for (const r of all('SELECT other_id FROM relationships WHERE user_id=?', uid)) direct.add(r.other_id);
  for (const r of all('SELECT p2.user_id FROM dm_participants p1 JOIN dm_participants p2 ON p1.channel_id=p2.channel_id WHERE p1.user_id=?', uid)) direct.add(r.user_id);
  const gids = all('SELECT guild_id FROM members WHERE user_id=?', uid).map(r => r.guild_id);
  const targets = new Set(), legacy = new Set();
  for (const id of direct) for (const ws of conns.get(id) || []) (ws.view === undefined ? legacy : targets).add(ws);
  for (const gid of gids) for (const ws of viewers.get(gid) || []) targets.add(ws);
  if (legacyConns.size) { // app antigo: todos os membros dos servidores dela, como antes
    const members = new Set(gids.length ? all(`SELECT DISTINCT user_id FROM members WHERE guild_id IN (${gids.map(() => '?').join(',')})`, ...gids).map(r => r.user_id) : []);
    for (const ws of legacyConns) if (members.has(ws.uid)) legacy.add(ws);
  }
  const by = (ws) => privacy.restricted(uid) && !privacy.presenceVisible(ws.uid, uid);
  const real = { id: uid, status: realStatus(u), platforms: platformsOf(u) }, hidden = { id: uid, status: 'offline', platforms: [] };
  const tv = [...targets], lv = [...legacy];
  sendRaw(tv.filter(w => !by(w)), 'PRESENCE', real); sendRaw(tv.filter(by), 'PRESENCE', hidden);
  if (lv.length) { const pu = pubUser(u); invalidateFor('USER_UPDATE', pu); sendRaw(lv.filter(w => !by(w)), 'USER_UPDATE', { ...pu, ...real }); sendRaw(lv.filter(by), 'USER_UPDATE', { ...pu, ...hidden }); }
  mountPerf.time?.(`WS aviso de presença (${tv.length + lv.length > 500 ? '500+' : tv.length + lv.length > 100 ? '100+' : '<100'} conexões)`, performance.now() - t0);
}
const legacyConns = new Set(); // conexões que ainda não mandaram VIEW
const broadcastPresence = (uid) => { const t0 = performance.now(), to = sharedAudience(uid), u = getUser(uid), pu = pubUser(u); if (!u) return;
  if (conns.has(uid)) platKey.set(uid, platformsOf(u).join()); else platKey.delete(uid);
  if (!privacy.restricted(uid)) dispatch(to, 'USER_UPDATE', pu);
  else { // quem pode ver recebe o status de verdade; os outros, offline
    const see = to.filter(v => privacy.presenceVisible(v, uid)), hide = to.filter(v => !privacy.presenceVisible(v, uid));
    if (see.length) dispatch(see, 'USER_UPDATE', { ...pu, status: realStatus(u), platforms: platformsOf(u) });
    if (hide.length) dispatch(hide, 'USER_UPDATE', pu);
  } mountPerf.time?.(`WS aviso de presença (${to.length > 500 ? '500+' : to.length > 100 ? '100+' : '<100'} pessoas)`, performance.now() - t0); };


// ---------- HTTP ----------
const app = express();
app.disable('x-powered-by');
// caminho com um trecho ".." (também codificado como %2e%2e) é recusado antes de qualquer rota ou arquivo. Nenhuma rota
// do app usa isso, e "/files//../app.js" passava: a barra dupla deixava a rota /files sem casar, e o express.static do
// fim (public/) resolvia o ".." e entregava o código original do cliente, com comentários (pentest ARTEX, achado 1)
const DOTDOT = /(^|[\\/])\.\.([\\/]|$)/;
app.use((req, res, next) => {
  let p = req.path; try { p = decodeURIComponent(p); } catch { /* codificação inválida: confere o caminho cru */ }
  return DOTDOT.test(p) || DOTDOT.test(req.path) ? res.sendStatus(404) : next();
});
mountSecurity(app, { publicDir: path.join(__dirname, '..', 'public') }); // CSP da página e cabeçalhos de segurança (server/security.js)
// o corpo do envio de arquivo é o próprio arquivo: um .json anexado vai como application/json, e o leitor de JSON da API o
// consumia antes da rota gravar (o anexo chegava com 0 bytes)
const apiJson = express.json({ limit: '1mb' }), RAW_BODY = /^\/api\/upload\/?$/i;
app.use((req, res, next) => (RAW_BODY.test(req.path) ? next() : apiJson(req, res, next)));

// contas suspensas pelo administrador da instalação (server/admin.js): não usam a API nem entram
const banned = new Set(all('SELECT id FROM users WHERE banned_at IS NOT NULL').map(r => r.id));
const auth = (req, res, next) => {
  const s = sessions.lookup((req.headers.authorization || '').replace(/^Bearer /, ''));
  if (!s) return res.status(401).json({ error: helpful('Não autenticado') });
  if (banned.has(s.user_id)) return res.status(403).json({ error: 'Conta suspensa pelo administrador', code: 'banned' });
  req.uid = s.user_id; req.tokenHash = s.hash; next();
};
const wrap = (fn) => (req, res) => { try { fn(req, res); } catch (e) { console.error(e); if (!res.headersSent) res.status(500).json({ error: helpful('Erro interno') }); } };
const wrapA = (fn) => (req, res) => Promise.resolve().then(() => fn(req, res)).catch((e) => { console.error(e); if (!res.headersSent) res.status(500).json({ error: helpful('Erro interno') }); });
const bad = (res, msg, code = 400) => res.status(code).json({ error: helpful(msg) }); // frase curta ganha o que fazer (server/httperror.js)
const lim = createLimits({ get }); // limites de conta e de servidor (server/limits.js)
const clean = (s, max) => String(s ?? '').trim().slice(0, max);
// servidor privado sem cargo (#135): quem não vê os canais também não recebe o que sai deles (clipes, eventos, arquivos,
// wishlist, sessões…). Fica antes das rotas: vale para todos os métodos dessas páginas
const PRIV_PATHS = ['events', 'event-art', 'wishlist', 'clips', 'clip-week', 'bora', 'games', 'popular-games', 'podium', 'pearls', 'retro', 'suggestions', 'msglog', 'highlights'].map(p => '/api/guilds/:id/' + p);
app.use(PRIV_PATHS, auth, (req, res, next) => (canView(req.params.id, req.uid) ? next() : bad(res, 'Sem permissão', 403)));
// os canais do servidor (#152): o app pede quando passa a ver os canais do servidor privado (ganhou o cargo, o servidor
// deixou de ser privado); até lá, o READY e o GUILD_CREATE chegam sem eles
app.get('/api/guilds/:id/channels', auth, wrap((req, res) => {
  const gid = String(req.params.id), c = guildCached(gid);
  if (!c || !get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, req.uid) || !canView(gid, req.uid)) return bad(res, 'Sem permissão', 403);
  res.set('Cache-Control', 'no-store').json({ channels: c.obj.channels, channel_perms: c.obj.channel_perms, voice_states: voiceStatesFor(gid) });
}));
app.use('/api/media', auth, (req, res, next) => (!req.query.guild || canView(String(req.query.guild), req.uid) ? next() : bad(res, 'Conversa não encontrada', 404)));
// compressão da API, tempo de cada rota (lentas em <dados>/slow.log) e velocidade real de quem usa (server/perf.js)
mountPerf(app, { auth, wrap, bad, dataDir: DATA_DIR, isAdmin: (uid) => reportAdmin()?.id === uid, notifyAdmin: (text) => { const a = reportAdmin(); if (a) dispatch([a.id], 'ADMIN_ALERT', { text }); } });
// métricas sociais (server/social.js): encontros, retornos e convites; mesma regra de privacidade da telemetria
const social = createSocial({ db, all, get, run, optedOut: (uid) => { try { return JSON.parse(getUser(uid)?.settings || '{}')?.uxStats === false; } catch { return false; } }, isOnline: (uid) => conns.has(uid) });
mountSocial(app, { auth, wrap, bad, isAdmin: (uid) => reportAdmin()?.id === uid, social });
mountArrival(app, { auth, wrap, bad, isAdmin: (uid) => reportAdmin()?.id === uid }); // chegada de quem foi convidado (server/chegada.js)
mountUx(app, { auth, wrap, bad, isAdmin: (uid) => reportAdmin()?.id === uid, prefsOf: (uid) => { const s = getUser(uid)?.settings; return s ? JSON.parse(s) : {}; },
  sendDigest: (d) => { // resumo da semana: no app do administrador e, com webhook, no celular (ntfy ou canal do Discord)
    const a = reportAdmin(); if (a) dispatch([a.id], 'ADMIN_DIGEST', { titulo: d.titulo, texto: d.texto });
    const hook = process.env.UX_DIGEST_WEBHOOK || process.env.ALERT_WEBHOOK; if (!hook) return;
    const discord = /discord(app)?\.com\/api\/webhooks\//.test(hook);
    fetch(hook, { method: 'POST', signal: AbortSignal.timeout(8000), headers: { 'Content-Type': discord ? 'application/json' : 'text/plain; charset=utf-8', ...(discord ? {} : { Title: 'Resenha: resumo da semana', Tags: 'bar_chart' }) },
      body: discord ? JSON.stringify({ content: '📊 ' + d.texto.slice(0, 1900) }) : d.texto }).catch(() => { });
  } }); // telemetria de UX: só contagens, sem quem fez
// endereço de arquivo enviado (/files/..., sem aspas, barras invertidas nem espaços: esses valores
// vão parar em url("...") no CSS e em atributos; com aspas dava para fechar o url() e injetar CSS)
const isFileUrl = (v) => typeof v === 'string' && /^\/files\/[^\s"\\<>]{1,700}$/.test(v);
// som de entrada na call (I10): { url, volume, name, emoji } vindo do app de quem entra; null = não toca
const entryAt = new Map(); // uid -> quando tocou o último
function entrySound(uid, e, peers) {
  if (!e || typeof e !== 'object' || !isFileUrl(String(e.url || '')) || !peers.length) return null;
  const now = Date.now(); if (now - (entryAt.get(uid) || 0) < 5 * 60000) return null;
  entryAt.set(uid, now); if (entryAt.size > 5000) for (const [k, t] of entryAt) if (now - t > 5 * 60000) entryAt.delete(k);
  return { user_id: uid, url: String(e.url), volume: Math.max(1, Math.min(200, +e.volume || 100)), name: clean(e.name, 32), emoji: clean(e.emoji, 16), entry: true };
}
const cssColor = (v) => { const x = clean(v, 9); return !x || /^#[0-9a-f]{3,8}$/i.test(x) ? x : null; }; // só #rgb/#rrggbb(aa)

// ---- ajudantes usados por mais de um módulo de rotas (server/routes/*) ----
// sai do servidor (ou é expulso/banido): sai da voz de lá, avisa os membros e para de receber a presença dele
function removeMember(gid, uid, kicked) {
  for (const [cid, m] of voice) if (m.has(uid) && get('SELECT 1 x FROM channels WHERE id=? AND guild_id=?', cid, gid)) leaveVoice(uid, cid);
  const ids = guildMemberIds(gid);
  run('DELETE FROM member_roles WHERE guild_id=? AND user_id=?', gid, uid);
  run('DELETE FROM members WHERE guild_id=? AND user_id=?', gid, uid);
  dispatch(ids, 'MEMBER_REMOVE', { guild_id: gid, user_id: uid });
  dispatch([uid], 'GUILD_DELETE', { id: gid, kicked });
  for (const ws of conns.get(uid) || []) if (ws.view === gid) setView(ws, null); // fora do servidor: para de receber a presença dele
}
// entra no servidor: membro novo, avisa os membros, manda o servidor para quem entrou e a mensagem de boas-vindas
function joinGuild(gid, uid) {
  run('INSERT INTO members(guild_id,user_id,joined_at) VALUES(?,?,?)', gid, uid, Date.now());
  automod.onJoin(gid); // anti-invasão: muitas entradas em pouco tempo pausam as próximas (server/automod.js)
  dispatch(guildMemberIds(gid).filter(x => x !== uid), 'MEMBER_ADD', { guild_id: gid, member: memberObj(gid, uid), user: userPub(uid) });
  dispatch([uid], 'GUILD_CREATE', guildFull(gid));
  const gen = get("SELECT id FROM channels WHERE guild_id=? AND type=0 ORDER BY position LIMIT 1", gid);
  if (gen) { // mensagem de sistema de boas-vindas
    const mid = newId();
    run("INSERT INTO messages(id,channel_id,author_id,content,created_at,type) VALUES(?,?,?,?,?,1)", mid, gen.id, uid, 'entrou no servidor.', Date.now());
    const ch = get('SELECT * FROM channels WHERE id=?', gen.id);
    dispatch(channelAudience(ch), 'MESSAGE_CREATE', { ...messageObj(get('SELECT * FROM messages WHERE id=?', mid)), guild_id: ch.guild_id, mentions: [] });
  }
}
const channelFor = (req, res) => {
  const ch = get('SELECT * FROM channels WHERE id=?', req.params.id);
  if (!canAccessChannel(req.uid, ch)) {
    // quem pediu para entrar e espera a resposta não vê nada do servidor ("Pedir para entrar", server/routes/invites.js)
    if (ch?.guild_id && get("SELECT 1 x FROM applications WHERE guild_id=? AND user_id=? AND state='pending'", ch.guild_id, req.uid)) { bad(res, 'Seu pedido para entrar ainda não foi aprovado', 403); return null; }
    bad(res, 'Canal não encontrado', 404); return null;
  }
  return ch;
};
// apaga o arquivo do disco se nada mais usa (mensagens, perfis, emojis, sons, servidores, clipes)
function unlinkIfUnused(url) {
  const fname = path.basename(String(url).split('/')[2] || '');
  const like = '%' + fname.replace(/[%_\\]/g, '\\$&') + '%', used = (sql) => get(sql + " LIKE ? ESCAPE '\\'", like);
  const usedOpt = (sql) => { try { return used(sql); } catch { return true; } }; // tabela de um módulo que pode não existir ainda: na dúvida, não apaga
  if (fname && !used('SELECT 1 x FROM messages WHERE attachments') && !used('SELECT 1 x FROM users WHERE avatar') && !used('SELECT 1 x FROM users WHERE banner') && !used('SELECT 1 x FROM users WHERE settings')
    && !used('SELECT 1 x FROM emojis WHERE url') && !used('SELECT 1 x FROM sounds WHERE url') && !used('SELECT 1 x FROM guilds WHERE icon') && !used('SELECT 1 x FROM guilds WHERE banner') && !used('SELECT 1 x FROM clips WHERE url') && !usedOpt('SELECT 1 x FROM events WHERE banner') && !usedOpt('SELECT 1 x FROM game_art WHERE cover') && !usedOpt('SELECT 1 x FROM game_art WHERE art') && !usedOpt('SELECT 1 x FROM media_favs WHERE url') && !usedOpt('SELECT 1 x FROM forum_posts WHERE attachments')) { fs.unlink(path.join(UPLOAD_DIR, fname), () => { }); thumbs.remove(fname); }
}
// administrador da instalação (LC_ADMIN = nome de usuário; sem isso, a conta mais antiga): recebe os relatórios de problema
const reportAdmin = () => (process.env.LC_ADMIN && get('SELECT id FROM users WHERE username=?', process.env.LC_ADMIN)) || get('SELECT id FROM users ORDER BY created_at ASC, id ASC LIMIT 1');
// Falar/Vídeo por canal valem ao vivo: mudou ajuste de canal, cargo ou cargos de alguém → recalcula quem está nas salas
// do servidor. Sem Falar: o SFU pausa o microfone (como o mute da moderação). Sem Vídeo: fecha câmera e tela.
function voicePermsOf(ch, uid) { return ch?.guild_id ? { noSpeak: !chp.chCan(ch, uid, CH.SPEAK), noVideo: !chp.chCan(ch, uid, CH.VIDEO) } : { noSpeak: false, noVideo: false }; }
function refreshVoicePerms(gid) {
  for (const [cid, room] of voice) {
    const ch = get('SELECT * FROM channels WHERE id=? AND guild_id=?', cid, gid); if (!ch) continue;
    for (const [uid, st] of room) {
      if (st.bot) continue;
      const { noSpeak, noVideo } = voicePermsOf(ch, uid);
      if (noSpeak === !!st.noSpeak && noVideo === !!st.noVideo) continue;
      st.noSpeak = noSpeak; st.noVideo = noVideo;
      sfuModerate(cid, uid, { mute: !!st.modMute || noSpeak });
      if (noVideo) { sfuDropVideo(cid, uid); if (natives.has(uid)) endNative(uid, 'no_video'); st.video = false; st.screen = false; }
      else sfuDropVideo(cid, uid, false); // vídeo liberado de novo (pelo túnel o servidor da voz é quem barra)
      dispatch(channelAudience(ch), 'VOICE_STATE', { ...vsObj(cid, uid, st), guild_id: gid });
    }
  }
}
// moderação fechou a transmissão de alguém (PATCH /api/guilds/:id/voice/:uid { stop_stream }): o app da pessoa para
// sozinho ao receber VOICE_MODERATED stop_stream. App que não obedece em 6 s (antigo ou modificado): o servidor fecha a
// tela ele mesmo (o fecho de vídeo do SFU leva a câmera junto, e logo depois libera o vídeo de novo)
function modStopStream(cid, uid) {
  setTimeout(() => {
    const st = voice.get(cid)?.get(uid); if (!st?.screen) return;
    sfuDropVideo(cid, uid); if (!st.noVideo) sfuDropVideo(cid, uid, false);
    if (natives.has(uid)) endNative(uid, 'moderated');
    st.screen = false; st.video = false;
    const ch = get('SELECT * FROM channels WHERE id=?', cid);
    if (ch) dispatch(channelAudience(ch), 'VOICE_STATE', { ...vsObj(cid, uid, st), guild_id: ch.guild_id });
  }, 6000).unref?.();
}
// o que as rotas de server/routes/* recebem (cada módulo pega só o que usa). Serviços criados mais abaixo (activity, forum,
// intents, clips, thumbs) vão à parte, por getter, para serem lidos só na hora da requisição.
// registro de mensagens editadas/excluídas nos servidores (server/msglog.js); vai às rotas em core.msglog
const msglog = mountMsgLog(app, { auth, wrap, bad, db, all, get, run, newId, can, P, userPub, audit });
// mover alguém (moderação de voz) para uma sala em que a pessoa não pode entrar: o app dela entra sozinho logo depois, e
// essa entrada vale uma vez, por 30 s, só para aquela sala. Ao sair, não volta mais (a sala nem aparece para ela)
const movePass = new Map();
const allowMove = (uid, cid) => { movePass.set(uid, { cid, until: Date.now() + 30e3 }); setTimeout(() => { if (movePass.get(uid)?.cid === cid && movePass.get(uid).until <= Date.now()) movePass.delete(uid); }, 31e3).unref(); };
// modo lento por canal (server/slowmode.js): quem modera não tem limite
const slow = createSlowMode({ get, exempt: (gid, uid) => can(gid, uid, P.ADMIN | P.MANAGE_CHANNELS | P.MANAGE_MESSAGES | P.MODERATE) });
// AutoMod nativo por servidor (server/automod.js): palavras, links, spam, anti-invasão e advertências
const automod = createAutoMod({ db, all, get, run, newId, can, P, dispatch, guildMemberIds, memberObj, audit, currentVoice, leaveVoice, siteHost: () => { try { return new URL(site.publicUrl()).host; } catch { return ''; } } });
const core = {
  slow, rulesBlock, dmRules, automod,
  allowMove,
  msglog, vrooms,
  auth, wrap, wrapA, bad, clean, lim, db, all, get, run, newId, tx, P, CH, chp, can, memberPerms, rankOf, outranks, ABOVE, ROLE_ABOVE,
  dispatch, send, guildMemberIds, channelAudience, canAccessChannel, channelFor, getUser, ignoredJson, userPub, pubUser, messageObj, audit, timedOut, rateOk,
  conns, voice, leaveVoice, currentVoice, isFileUrl, cssColor, privacy, statusFor, platformsFor, social, sessions, reputation,
  removeMember, joinGuild, unlinkIfUnused, reportAdmin, refreshVoicePerms, UPLOAD_DIR, DATA_DIR, canView, viewerIds, viewAll, blindGuilds, CH_VIEW,
  migratingTo: (cid) => migs.get(cid)?.to ?? null, // troca da voz em andamento nesta sala (migrateRoom)
};
const site = createSiteUrl({ get, run }); // endereço oficial dos links (server/siteurl.js)
const signup = createSignup({ db, get, run, envClosed: !OPEN_REGISTRATION }); // cadastro aberto / por código de convite / fechado (server/signup.js)
const { ipLimited, waitRes, pickAvatar } = mountAuth(app, { ...core, signup, COLORS, DEFAULT_AVATARS, banned }); // registro, login e logout (server/routes/auth.js)
mountSignup(app, { ...core, signup, site, ipLimited, waitRes, isAdmin: (uid) => reportAdmin()?.id === uid });
mountSiteUrl(app, { ...core, site, isAdmin: (uid) => reportAdmin()?.id === uid });
mountQrLogin(app, { auth, wrap, bad, run, userPub, ipLimited, clean, createSession: sessions.create, endSession: sessions.end }); // entrar lendo um QR Code com o celular já logado (server/qrlogin.js)
mountAssetLinks(app, { dataDir: DATA_DIR }); // App Link verificado do app Android: /.well-known/assetlinks.json (server/assetlinks.js)
mountRecovery(app, { ...core, banned, ipLimited, waitRes }); // códigos de recuperação da conta (server/recovery.js)
// entrar com Discord e Google; vincular nas configurações (server/oauth.js)
const oauth = mountOAuth(app, { ...core, site, signup, ipLimited, waitRes, createSession: sessions.create, endSession: sessions.end, banned, joinGuild, COLORS, pickAvatar, dataDir: DATA_DIR, uploadDir: UPLOAD_DIR });
mountHandoff(app, { auth, wrap, bad, ipLimited, clean, createSession: sessions.create, whoIs: (uid) => { const u = getUser(uid); return u ? { username: u.username, display_name: u.display_name } : null; } }); // continuar logado ao ir de um endereço antigo para o oficial (server/handoff.js)
// bilhete para abrir o WebSocket sem a chave da sessão na URL (server/wsticket.js)
const wsTickets = createWsTickets(), WS_URL_TOKEN = process.env.WS_URL_TOKEN === '1', WS_TOKEN_UNTIL = legacyTokenUntil(DATA_DIR);
app.post('/api/ws-ticket', auth, (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ ticket: wsTickets.issue((req.headers.authorization || '').replace(/^Bearer /, '')) }); });

const { deleteAccount } = mountAccount(app, { ...core, cleanPos, cleanNameStyle, DEFAULT_AVATARS, broadcastPresence, userCache, dropViewers, sharedAudience, get activity() { return activity; } }); // a própria conta (server/routes/account.js)
mountGuilds(app, { ...core, renumberRoles, guildFull, memberObj, vsObj, auditSince, AUDIT_DAYS, dropViewers, modStopStream, get activity() { return activity; } }); // servidores, membros e cargos (server/routes/guilds.js)
mountChannels(app, { ...core, get forum() { return forum; }, get intents() { return intents; } }); // canais e permissões (server/routes/channels.js)
mountDiscordImport(app, core); // estrutura de um servidor do Discord por link de modelo (server/discordimport.js)
// emojis, figurinhas, ícone, banner e cargos de quem chega, pelo robô oficial que o dono adiciona (server/discordbot.js)
mountDiscordBot(app, { ...core, memberObj, publicUrl: () => site.publicUrl(), uploadDir: UPLOAD_DIR, dataDir: DATA_DIR });
mountTemplates(app, { ...core, guildFull }); // modelos do Resenha: link com a estrutura do servidor (server/templates.js)
mountHighlights(app, { ...core, guildMemberIds: viewerIds }); // destaques na Boas-vindas (server/highlights.js)
// aviso no celular (ntfy) para quem configurou: "Bora?" e convite direto para a chamada (server/push.js)
const prefsOfUser = (uid) => { try { return JSON.parse(getUser(uid)?.settings || '{}') || {}; } catch { return {}; } };
// Web Push (iPhone com o site na Tela de Início, navegadores): chaves VAPID em DATA_DIR/vapid.json (server/webpush.js)
const webPush = createWebPush({ db, all, get, run, dataDir: DATA_DIR, subject: () => site.publicUrl() });
webPush.mount(app, { auth, wrap, wrapA, bad });
const fcm = createFcm({ db, all, get, run, dataDir: DATA_DIR }); // avisos do app Android: só com DATA_DIR/firebase-conta.json
fcm.mount(app, { auth, wrap, wrapA, bad });
const push = createPush({ prefsOf: prefsOfUser, isOnline: (uid) => conns.has(uid), inUse: (uid) => [...(conns.get(uid) || [])].some(w => w.active && w.readyState === 1), statusOf: (uid) => getUser(uid)?.status || 'online', publicUrl: () => site.publicUrl(), web: webPush, fcm, dataDir: DATA_DIR });
app.post('/api/me/push-test', auth, wrap((req, res) => { push.test(req.uid, String(req.body?.topic || '')).then(() => res.json({ ok: true, server: push.server() }), (e) => { if (!res.headersSent) res.status(400).json({ error: e.message }); }); }));
const { callInv } = mountInvites(app, { ...core, postDm: (a, b, c) => postDm(a, b, c), ensureDm: (a, b) => ensureDm(a, b), get activity() { return activity; }, push }); // convites do servidor e da chamada (server/routes/invites.js)
mountEmojis(app, core); // emojis e soundboard (server/routes/emojis.js)
const messagesApi = mountMessages(app, { ...core, get follows() { return follows; }, get forum() { return forum; }, get clips() { return clips; }, get onb() { return onbSvc; }, get pushAlerts() { return pushAlerts; } }); // mensagens, busca e caixa de entrada (server/routes/messages.js)
// ---------- Procurar jogadores (server/lfg.js) ----------
// quem vê os anúncios de alguém: quem divide algum servidor com a pessoa ou é amigo dela, menos bloqueios (nos dois sentidos)
function lfgAudience(uid) {
  const ids = new Set([uid]);
  for (const r of all('SELECT m2.user_id FROM members m1 JOIN members m2 ON m1.guild_id=m2.guild_id WHERE m1.user_id=?', uid)) ids.add(r.user_id);
  for (const r of all('SELECT other_id FROM relationships WHERE user_id=? AND type=1', uid)) ids.add(r.other_id);
  for (const r of all('SELECT other_id id FROM relationships WHERE user_id=? AND type=2 UNION SELECT user_id id FROM relationships WHERE other_id=? AND type=2', uid, uid)) ids.delete(r.id);
  return [...ids];
}
mountGifs(app, { auth, wrap, bad, all, run, get, canSeeChannel: canAccessChannel, dataDir: DATA_DIR, clean });
mountLfg(app, {
  auth, wrap, bad, get, all, run, newId, dispatch, userPub, clean,
  audienceOf: lfgAudience, canSeeChannel: canAccessChannel,
  voiceCount: (cid) => voice.get(cid)?.size || 0, voiceChannelOf: (uid) => currentVoice(uid),
  callInvite: (from, to, opts) => callInv.create(from, to, opts), postDm: (a, b, c) => postDm(a, b, c),
  isMember: (gid, uid) => !!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, uid),
  isBanned: (gid, uid) => !!get('SELECT 1 x FROM bans WHERE guild_id=? AND user_id=?', gid, uid),
  joinGuild: (gid, uid) => joinGuild(gid, uid), guildFull: (uid, other) => other ? lim.guildJoinOther(uid) : lim.guildJoin(uid),
});
mountRivalries(app, { auth, wrap, bad, get, all, run, userPub }); // Rivalidades do grupo (I9, server/rivalries.js)
mountRadar(app, { auth, wrap, wrapA, bad, get, all, run, newId, userPub, clean, audienceOf: lfgAudience, postDm: (a, b, c) => postDm(a, b, c) }); // Radar: scouting do Clash (server/radar.js)
mountOpenCritic(app, { auth, wrapA, db }); // nota da crítica no popup do jogo (server/opencritic.js; só com OPENCRITIC_KEY)
const discover = mountDiscover(app, { auth, dataDir: DATA_DIR }); // aba Descobrir: notícias, promoções e lançamentos (server/discover.js)
mountPolls(app, { ...core, pollObj }); // enquetes (server/routes/polls.js)
const follows = mountFollows(app, core); // seguir canal de anúncios (server/follows.js)
const clips = mountClips(app, { ...core, get activity() { return activity; } }); // galeria de clipes (server/routes/clips.js)
const { dropClipsOfMessage, clipKeys, migrateOldClips, clipsWeekFor } = clips;
mountMessageActions(app, core); // fixar, spoiler, reações e lido (server/routes/messages.js)
const { postDm, ensureDm } = mountDms(app, { ...core, dmChannelObj }); // conversas diretas e relatório de problema (server/routes/dms.js)
const { friendLossesFor } = mountUsers(app, { ...core, guildCached, userJson, PUB_COLS, get activity() { return activity; } }); // amizades, bloqueios e perfis (server/routes/users.js)
mountTranslate(app, core); // tradução (server/routes/translate.js)
const { finalizeUpload } = mountUpload(app, { ...core, MAX_UPLOAD, get thumbs() { return thumbs; } }); // envio de arquivo inteiro (server/routes/files.js)
const thumbs = createThumbs(UPLOAD_DIR);
migrateOldClips();
// envio retomável em pedaços (server/uploads.js): arquivo grande que continua de onde parou se a conexão cair
mountUploads(app, { auth, wrap, bad, clean, uploadDir: UPLOAD_DIR, maxUpload: MAX_UPLOAD, finalize: finalizeUpload });
// gerenciador de armazenamento (server/storage.js): uso por pessoa/servidor/instalação, apagar mídias antigas e expiração
// aba Arquivos (server/media.js): mídias, documentos e links de um servidor ou DM numa grade, com filtros
mountMedia(app, { auth, wrap, bad, all, get, clean, maxUpload: MAX_UPLOAD });
// reputação (server/reputation.js): marcações de spam/ofensa de várias pessoas viram um soft-mute até a moderação analisar
// denúncia em conversa direta (server/dmreports.js): vai para o administrador da instalação, só a mensagem denunciada
const dmReports = createDmReports({ db, all, get, run, dispatch, reportAdmin });
dmReports.mount(app, { auth, wrap, bad });
reputation.mount(app, { auth, wrap, bad, channelFor, dmReport: dmReports.report });
automod.mount(app, { auth, wrap, bad, outranks, ABOVE, clean }); // configuração do AutoMod e advertências
// apagar as próprias mensagens em massa, com prévia e cópia antes (server/mymessages.js)
mountE2ee(app, { auth, wrap, bad, all, get, run, db, dispatch }); // chaves da criptografia de ponta a ponta das DMs
eventsSvc = mountEvents(app, { onReminder: (ids, ev, kind, by) => pushAlerts.onEvent(ids, ev, kind, by), rulesBlock, slow, auth, wrap, bad, db, all, get, run, newId, dispatch, guildMemberIds: viewerIds, can, P, userPub, clean, messageObj, timedOut, canView, onChange: (e) => e.channel_id && pushRpg(e.channel_id), roomPeople: (cid) => (voice.has(cid) ? [...voice.get(cid)].filter(([, st]) => !st.bot).map(([id]) => id) : []), uploadDir: UPLOAD_DIR, artPrivate: process.env.EVENT_ART_PRIVATE === '1' }); // eventos do servidor com Vou/Talvez/Não vou e lembretes
const forum = mountForum(app, { rulesBlock, slow, auth, wrap, bad, all, get, run, db, newId, can, canView, P, dispatch, guildMemberIds: viewerIds, userPub, clean, audit, isFileUrl, unlinkIfUnused, timedOut, rateOk, canSend: (ch, uid) => chp.chCan(ch, uid, CH.SEND) });
mountDocChannel(app, { auth, wrap, bad, db, get, run, dispatch, guildMemberIds: viewerIds, canAccessChannel, chCan: chp.chCan, CH, userPub, audit }); // canal de documento
mountMediaFavs(app, { auth, wrap, bad, db, all, get, run, clean, isFileUrl, dispatch, unlinkIfUnused }); // mídia favorita com categorias
mountImporter(app, { auth, wrap, bad, db, all, get, run, newId, dispatch, channelAudience, canAccessChannel, can, P, userPub, clean, audit }); // histórico do Discord
mountMyMessages(app, { auth, wrap, bad, all, get, run, db, dispatch, channelAudience, unlinkIfUnused, dropClipsOfMessage, clean, follows });
mountStorage(app, { auth, wrap, bad, all, get, run, can, P, dispatch, channelAudience, messageObj, unlinkIfUnused, db, uploadDir: UPLOAD_DIR,
  isAdmin: (uid) => reportAdmin()?.id === uid, removeDerived: (f) => thumbs.remove(f) });

// capas de jogos fora da Steam pelo IGDB, com cache e troca manual pelo administrador (server/gameart.js)
mountGameArt(app, { auth, wrap: wrapA, bad, isAdmin: (uid) => reportAdmin()?.id === uid, svc: createGameArt({ db, get, run, uploadDir: UPLOAD_DIR }) });

mountFiles(app, { ...core, thumbs, clipKeys }); // /files e miniaturas de vídeo (server/routes/files.js)

const { natives, endNative, startNative, nativeOut, adoptNative, dropOldNatives } = mountNativeScreen(app, core); // transmissão nativa (server/routes/nativescreen.js)

// saúde do servidor (server/health.js): CPU, memória, disco, rede, workers do SFU, pessoas e chamadas, erros e alertas
mountHealth(app, { auth, wrap: wrapA, bad, isAdmin: (uid) => reportAdmin()?.id === uid, dataDir: DATA_DIR, uiVersion: () => ui?.version,
  sfu: { workers: sfuWorkers, load: sfuLoad, events: sfuEvents, onEvent: onSfuEvent },
  appStats: () => {
    let connections = 0, calls = 0, inCalls = 0, screens = 0, cams = 0;
    for (const set of conns.values()) connections += set.size;
    for (const room of voice.values()) { let n = 0; for (const st of room.values()) { if (st.bot) continue; n++; if (st.screen) screens++; if (st.video) cams++; } if (n) { calls++; inCalls += n; } }
    return { online: conns.size, connections, calls, inCalls, screens, cams };
  } });
// Chamada "ativa" = conversa acontecendo: 2 ou mais pessoas E (alguém falou nos últimos CALL_ACTIVE_MS, alguém entrou
// há menos que isso, ou alguém está transmitindo a tela). Pessoa sozinha, ou gente dormindo em silêncio na call, não conta:
// para ela uma queda de segundos com volta automática não faz diferença. Usado pelo deploy (só troca o servidor sem
// chamadas ativas) e pela página (só recarrega sozinha para a versão nova numa chamada parada; public/uiupdate.js).
// Sem SFU (voz P2P) o servidor não ouve ninguém: 2 ou mais pessoas contam como ativa, como antes.
const CALL_ACTIVE_MS = +process.env.CALL_ACTIVE_MS || 15 * 60e3;
function callActive(cid) {
  const room = voice.get(cid); if (!room) return false;
  let n = 0, screen = false, joined = 0;
  for (const st of room.values()) { if (st.bot) continue; n++; if (st.screen) screen = true; joined = Math.max(joined, st.at || 0); }
  if (n < 2) return false;
  if (screen || !sfuEnabled()) return true;
  return Date.now() - Math.max(sfuLastVoice(cid), joined, roomStart.get(cid) || 0) < CALL_ACTIVE_MS;
}
// quem está em chamada agora, num arquivo da pasta de dados: o deploy (deploy/umbrel.sh e deploy/trocar.sh) lê antes de
// trocar o container e espera as chamadas ATIVAS acabarem (reiniciar derruba todo mundo por ~6 s). Só contagens, sem
// nomes; atualizado a cada 10 s.
{
  const file = path.join(DATA_DIR, 'em-chamada.json');
  // Sem ninguém em chamada, só grava quando a contagem muda (antes: 8.640 gravações por dia no disco, à toa). Com gente
  // em chamada continua a cada 10 s: o deploy só confia num arquivo de menos de 60 s para esperar; com zero, segue.
  let last = '';
  const write = () => {
    // sessoes: salas com bot de música ou "assistir junto" — vivem no app, então reiniciar o app (mesmo com a voz num
    // processo próprio) as encerra; o deploy espera por elas também (deploy/servidor.sh)
    const watchOn = (cid) => { try { return watch._sessions.has(cid); } catch { return false; } }; // watch é criado mais abaixo
    let calls = 0, inCalls = 0, screens = 0, ativas = 0, emAtivas = 0, sessoes = 0;
    for (const [cid, room] of voice) {
      let n = 0, bot = false; for (const st of room.values()) { if (st.bot) { bot = true; continue; } n++; if (st.screen) screens++; }
      if (n) { calls++; inCalls += n; } if (n && callActive(cid)) { ativas++; emAtivas += n; }
      if (n && (bot || watchOn(cid))) sessoes++;
    }
    const counts = `${calls},${inCalls},${screens},${ativas},${emAtivas},${sessoes}`;
    if (!inCalls && counts === last) return;
    try { fs.writeFileSync(file + '.tmp', JSON.stringify({ t: Date.now(), calls, inCalls, screens, ativas, emAtivas, sessoes, vozSeparada: sfuSplit })); fs.renameSync(file + '.tmp', file); last = counts; } catch { }
  };
  write(); setInterval(write, 10e3).unref();
}
// a chamada de quem pergunta está parada? (public/uiupdate.js: recarregar sozinho para a versão nova sem atrapalhar)
app.get('/api/voice/quiet', auth, (req, res) => {
  const c = currentVoice(req.uid);
  res.set('Cache-Control', 'no-store').json({ in_call: !!c, quiet: !c || !callActive(c) });
});
app.get('/api/sfu/load', auth, (req, res) => { // só donos de servidor: carga do worker do mediasoup
  if (!get('SELECT 1 AS x FROM guilds WHERE owner_id=?', req.uid)) return bad(res, 'Sem permissão', 403);
  sfuLoad().then(d => res.json(d), e => bad(res, e.message, 500));
});
// ---- integrações com plataformas de jogos (Fase 1): vincular/desvincular/privacidade. A API da plataforma fica isolada em server/integrations/* ----
const activity = createActivityService({ all, get, run, newId, dispatch, isInvisible: (u) => getUser(u)?.status === 'invisible', inVoice: (u) => !!currentVoice(u), isOnline: (u) => conns.has(u), getAdapter, listAdapters, notifyAccount: (u, p) => dispatch([u], 'INTEGRATION_UPDATE', { platform: p, account: accountPub(accountOf(u, p)) }), clipsWeek: (v, o) => clipsWeekFor(v, o), log: console.log });
const games = mountGames(app, { auth, wrap, bad, db, all, get, run, newId, getAdapter, dispatch, userPub, store: discover, roomOf: (cid) => voice.has(cid) ? [...voice.get(cid)].filter(([, st]) => !st.bot).map(([id]) => id) : null }); // biblioteca e wishlist: quem tem e quem quer cada jogo (server/games.js)
// mensagem de sistema (tipo 1, como o "entrou no servidor.") num canal de texto: platina no canal escolhido (I12)
function postSystem(cid, uid, content) {
  const mid = newId(); run("INSERT INTO messages(id,channel_id,author_id,content,created_at,type) VALUES(?,?,?,?,?,1)", mid, cid, uid, String(content).slice(0, 300), Date.now());
  const ch = get('SELECT * FROM channels WHERE id=?', cid);
  dispatch(channelAudience(ch), 'MESSAGE_CREATE', { ...messageObj(get('SELECT * FROM messages WHERE id=?', mid)), guild_id: ch.guild_id, mentions: [] });
}
const achievements = mountAchievements(app, { auth, wrap, bad, db, all, get, run, newId, getAdapter, dispatch, clean, postSystem, canManage: (gid, uid) => can(gid, uid, P.MANAGE_GUILD), canSee: (v, o) => games.canSee(v, o), ensureLibrary: (uid) => games.syncSteam(uid), findSteamApp: (t) => discover.findApp(t) }); // conquistas e platinas (server/achievements.js)
// ---------- A fim de jogar (server/intents.js): intenção de jogar, convites direcionados e grupo formado sozinho ----------
// gerenciamento de usuários pelo administrador da instalação (server/admin.js)
mountAdmin(app, { ...core, isAdmin: (uid) => reportAdmin()?.id === uid, banned, deleteAccount, dropViewers });
// central de boas-vindas do servidor (server/onboarding.js)
onbSvc = mountOnboarding(app, { ...core, memberObj });
// "Bora?": chamar a turma do servidor (server/bora.js)
mountBora(app, { auth, wrap, bad, db, all, get, run, newId, dispatch, guildMemberIds: viewerIds, canView, userPub, clean, can, P, prefsOf: prefsOfUser, push,
  voiceChannelOf: (uid) => currentVoice(uid), canConnect: (uid, cid) => { const ch = get('SELECT * FROM channels WHERE id=?', cid); return !!ch && !timedOut(ch.guild_id, uid) && chp.chCan(ch, uid, CH.CONNECT); } });
// sino na sala de voz: "me avise quando tiver gente" / "quando Fulano entrar numa call" (server/voicewatch.js)
const voiceSee = (uid, ch) => !!ch?.guild_id && !!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', ch.guild_id, uid) && chp.chCan(ch, uid, CH.CONNECT);
// espiar a transmissão antes de entrar (server/peek.js): as mesmas regras do VOICE_JOIN, conferidas a cada pedido
mountPeek(app, { auth, wrap, bad, sendTo: (st, t, d) => send(st.ws, t, d),
  canEnter: (uid, cid) => { const ch = get('SELECT * FROM channels WHERE id=?', cid), room = voice.get(cid); return ch?.type === 2 && !room?.has(uid) && voiceSee(uid, ch) && !timedOut(ch.guild_id, uid) && !onbSvc?.mustAccept(ch.guild_id, uid) && !vrooms.checkJoin(ch, uid, room); },
  streamer: (cid, uid) => { const st = voice.get(cid)?.get(uid); return st?.screen && !st.bot && st.ws ? st : null; } });
const voiceWatch = mountVoiceWatch(app, { auth, wrap, bad, db, all, get, run, dispatch, userPub, push,
  canConnect: (uid, ch) => voiceSee(uid, ch) && !timedOut(ch.guild_id, uid), canSeeChannel: voiceSee,
  presenceVisible: (v, o) => privacy.presenceVisible(v, o), isInvisible: (u) => getUser(u)?.status === 'invisible',
  blocked: (a, b) => !!get('SELECT 1 x FROM relationships WHERE ((user_id=? AND other_id=?) OR (user_id=? AND other_id=?)) AND type=2', a, b, b, a),
  shareGuildOrFriend: (a, b) => !!get('SELECT 1 x FROM relationships WHERE user_id=? AND other_id=? AND type=1', a, b) || !!get('SELECT 1 x FROM members m1 JOIN members m2 ON m1.guild_id=m2.guild_id WHERE m1.user_id=? AND m2.user_id=? LIMIT 1', a, b),
  roomPeople: (cid) => voice.has(cid) ? [...voice.get(cid)].filter(([, st]) => !st.bot).map(([id]) => id) : [], currentVoice });
// avisos no celular de menção e de alguém entrando numa call (server/pushalerts.js); "olhando": tela visível mostrando o
// canal (viewCh) ou o servidor (view), mandados pelo app no VIEW. Conexão que nunca mandou VIEW (app antigo): conta como
// olhando tudo, para não tocar o celular de quem está com ele aberto
const wsOf = (uid) => [...(conns.get(uid) || [])];
const pushAlerts = createPushAlerts({ push, prefsOf: prefsOfUser, all, get, userPub,
  looking: (uid, cid) => wsOf(uid).some(w => legacyConns.has(w) || w.viewCh === cid), lookingGuild: (uid, gid) => wsOf(uid).some(w => legacyConns.has(w) || w.view === gid),
  inCall: (uid) => currentVoice(uid), canJoin: (uid, ch) => voiceSee(uid, ch), presenceVisible: (v, o) => privacy.presenceVisible(v, o),
  isInvisible: (u) => getUser(u)?.status === 'invisible' });
mountReminders(app, { auth, wrap, bad, db, all, get, run, newId, dispatch, messageObj, canAccessChannel, push }); // "Me lembre disso" (server/reminders.js)
mountDrafts(app, { auth, wrap, bad, db, all, get, run, dispatch, canAccessChannel }); // rascunho entre aparelhos (server/drafts.js)
mountScheduled(app, { auth, wrap, bad, db, all, get, run, newId, dispatch, canAccessChannel, sendAs: (uid, cid, body) => messagesApi.sendAs(uid, cid, body) }); // "Enviar mais tarde" (server/scheduled.js)
const intents = mountIntents(app, {
  auth, wrap, bad, db, get, all, run, newId, dispatch, userPub, clean, log: console.log,
  audienceOf: lfgAudience, isFriend: (a, b) => !!get('SELECT 1 x FROM relationships WHERE user_id=? AND other_id=? AND type=1', a, b),
  presenceVisible: (viewer, owner) => privacy.presenceVisible(viewer, owner), realStatus: (uid) => { const u = getUser(uid); return u ? realStatus(u) : 'offline'; },
  prefsOf: (uid) => { try { return JSON.parse(getUser(uid)?.settings || '{}') || {}; } catch { return {}; } },
  activity, games, lfgGames: LFG_GAMES, isOnline: (uid) => conns.has(uid), social,
  guildsOf: (uid) => all('SELECT g.id, g.name FROM guilds g JOIN members m ON m.guild_id=g.id WHERE m.user_id=?', uid),
  isMember: (gid, uid) => !!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, uid), joinGuild: (gid, uid) => joinGuild(gid, uid),
  guildFull: (uid) => lim.guildJoin(uid),
  canConnect: (ch, uid) => !timedOut(ch.guild_id, uid) && chp.chCan(ch, uid, CH.CONNECT),
  voiceChannelOf: (uid) => currentVoice(uid), roomPeople: (cid) => voice.has(cid) ? [...voice.get(cid)].filter(([, st]) => !st.bot).map(([id]) => id) : [],
  // sala temporária do grupo: criada pelo Resenha (registro de auditoria em nome de quem chamou) e apagada quando esvazia
  createVoiceChannel: (gid, name, by) => {
    const id = newId(), pos = (get('SELECT MAX(position) m FROM channels WHERE guild_id=?', gid).m ?? 0) + 1;
    run('INSERT INTO channels(id,guild_id,type,name,position,parent_id,created_at) VALUES(?,?,?,?,?,?,?)', id, gid, 2, name, pos, null, Date.now());
    const ch = get('SELECT * FROM channels WHERE id=?', id);
    dispatch(guildMemberIds(gid), 'CHANNEL_CREATE', ch); audit(gid, by, 'intent_room', id, name);
    return ch;
  },
  deleteChannel: (ch) => {
    if (voice.has(ch.id)) for (const u of [...voice.get(ch.id).keys()]) leaveVoice(u, ch.id);
    run('DELETE FROM channels WHERE id=?', ch.id);
    dispatch(guildMemberIds(ch.guild_id), 'CHANNEL_DELETE', { id: ch.id, guild_id: ch.guild_id });
  },
  callInvite: (from, to, opts) => { const r = callInv.create(from, to, opts); if (r.invite && !r.repeated && !conns.has(to)) social.pull(to, 'call_invite'); return r; },
});
// memória do grupo (server/sessions.js): sessões de voz de servidor guardadas com quem esteve e o que rolou
const voiceSessions = createVoiceSessions({ db, all, get, run, newId, log: console.log,
  roomOf: (cid) => [...(voice.get(cid) || [])].map(([id, st]) => ({ id, bot: !!st.bot, at: st.at })),
  channelOf: (cid) => get('SELECT guild_id, name FROM channels WHERE id=?', cid),
  remembers: (uid) => privacy.memorySessions(uid),
  // jogos da sessão sem nomes; quem escondeu a presença de alguém fica de fora (o resumo vai para o servidor todo)
  gamesDuring: (uids, from, to) => activity.gamesDuring(uids, from, to) }); // atividade sempre ligada: a privacidade da presença não tira ninguém
// sessões de voz com 2+ pessoas (métricas e memória): chamado depois de cada entrada/saída
const voicePeople = (cid) => (voice.has(cid) ? [...voice.get(cid).values()].filter(st => !st.bot).length : 0);
function socialVoice(cid, joined = null) {
  const isIntent = intents.isIntentRoom(cid);
  const friendThere = joined && voice.has(cid) && [...voice.get(cid).keys()].some(u => u !== joined && get('SELECT 1 x FROM relationships WHERE user_id=? AND other_id=? AND type=1', joined, u));
  social.onVoice(cid, voicePeople(cid), { intent: isIntent, joined, friendThere });
  voiceSessions.onVoice(cid);
}
mountVoiceSessions(app, { ...core, voiceSessions, activity, discover }); // "Desde a última vez" e apagar sessões (server/routes/sessions.js)
const { accountPub, accountOf, resolveLocalGame, saveGameIcon, localNames } = mountActivity(app, { ...core, activity, games, achievements, discover }); // integrações, Ativo agora e jogo no PC (server/routes/activity.js)
app.get('/api/server-info', (req, res) => res.json({ name: 'Resenha', registration: signup.mode() !== 'closed' || signup.firstAccount(), registration_mode: signup.firstAccount() ? 'open' : signup.mode(), public_url: site.publicUrl() || null, oauth: oauth.available(), default_avatars: DEFAULT_AVATARS, max_upload: MAX_UPLOAD, limits: LIMITS }));
mountDesktopUpdate(app, DATA_DIR); // atualizações do app desktop pelo servidor (repositório pode ser privado)
// política de privacidade e de segurança desta instalação (o dono pode editar os arquivos na raiz do projeto)
for (const [route, file] of [['/privacidade', 'PRIVACIDADE.md'], ['/seguranca', 'SECURITY.md']])
  app.get(route, (req, res) => res.type('text/plain; charset=utf-8').sendFile(path.join(__dirname, '..', file), (e) => e && !res.headersSent && res.status(404).end()));
// prévia dos links de convite e de servidor público no WhatsApp/Discord: a página com as tags og: (server/preview.js)
const preview = createPreview({ get, uploadDir: UPLOAD_DIR, publicUrl: () => site.publicUrl() });
app.get('/og/:f', preview.image);
// antes da interface (server/static.js), que responde a página em qualquer caminho sem extensão; ui só é lida no pedido
app.get(/^\/(invite|convite|s)\//, (req, res, next) => {
  const x = preview.info(req.path), html = x && ui?.indexHtml();
  if (!html) return next();
  res.set('Cache-Control', 'no-cache'); res.type('html').send(preview.inject(html, req, x));
});
const ui = process.env.STATIC_OFF !== '1' ? mountStatic(app, process.env.PUBLIC_DIR || path.join(__dirname, '..', 'public')) : null; // PUBLIC_DIR: só testes (scripts/uiupdate-test.mjs) // comprimido, versionado e com modulepreload (server/static.js)
// sem a interface montada (STATIC_OFF=1, só testes): os arquivos como estão no disco. Com ela, nada cru de public/ (o
// server/static.js entrega tudo, minificado; antes isto servia pastas e o index.html do disco; pentest ARTEX, achado 6)
if (!ui) app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));
// arquivo de interface que não existe (ex.: o .map de uma biblioteca) é 404, não a página: o navegador tentava ler o HTML
// como mapa/script ("Unexpected token '<'")
app.get(/\.(js|mjs|map|css|json|wasm|woff2?|png|jpe?g|gif|webp|svg|ico|txt)$/i, (req, res, next) => (/^\/(api|files|gateway)\//.test(req.path) ? next() : res.sendStatus(404)));
// rota da interface: a página de produção (pacotes minificados), nunca o index.html do disco, que carrega os módulos soltos
app.get(/^\/(?!api|files|gateway).*/, (req, res) => (ui ? ui.sendIndex(req, res) || res.sendStatus(404) : res.sendFile(path.join(__dirname, '..', 'public', 'index.html'))));
app.use(errorHandler); // por último: erro de qualquer rota, sem pilha nem caminhos do servidor na resposta (server/httperror.js)

// ---------- Gateway (WebSocket) ----------
// Troca sem queda (server/supervisor.js): este app só carrega depois que o anterior saiu; as conexões que chegaram nesse
// meio-tempo ficaram guardadas pelo server/arranque.js e são adotadas no listenAll (server/portas.js escutar)
const SWAP = cluster.isWorker && process.env.LC_TROCA === '1';
const listening = []; // as portas abertas: no encerramento todas param de aceitar (não só a principal)
const server = http.createServer(app);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 3443);
// mensagens do WebSocket comprimidas a partir de 1 KB (a abertura, READY, tinha ~600 KB sem compressão num servidor com
// 250 pessoas); janela menor para gastar pouca memória por conexão
const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20,
  perMessageDeflate: process.env.WS_DEFLATE === '0' ? false : { threshold: 1024, concurrencyLimit: 4, serverMaxWindowBits: 13, zlibDeflateOptions: { level: 4, memLevel: 7 } } });
const onUpgrade = (req, socket, head) => {
  // endereço que não vira URL: fecha a conexão sem registrar nada. Fora do express não há tratador de erro: o erro
  // derrubava o app inteiro e saía impresso com o endereço pedido
  let url; try { url = new URL(req.url, 'http://x'); } catch { return socket.destroy(); }
  if (url.pathname !== '/gateway' && url.pathname !== '/voz-tunel') return socket.destroy();
  // bilhete de uso único (server/wsticket.js); a chave da sessão na URL (?token=) só na transição, para as páginas abertas
  // antes da atualização (legacyTokenUntil), e nos testes (WS_URL_TOKEN=1)
  const urlToken = WS_URL_TOKEN || Date.now() < WS_TOKEN_UNTIL ? url.searchParams.get('token') || '' : '';
  const s = sessions.lookup(wsTickets.take(url.searchParams.get('ticket')) || urlToken);
  if (!s) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return socket.destroy(); }
  if (url.pathname === '/voz-tunel') { const vc = currentVoice(s.user_id); return void pipeTunnel(req, socket, head, s.user_id, { noVideo: !!(vc && voice.get(vc)?.get(s.user_id)?.noVideo) }).catch(() => socket.destroy()); } // voz pelo túnel (server/tunnelproxy.js)
  wss.handleUpgrade(req, socket, head, ws => { ws.uid = s.user_id; ws.tokenHash = s.hash; ws.tab = String(url.searchParams.get('tab') || '').slice(0, 40) || null; ws.resume = url.searchParams.get('resume') === '1'; wss.emit('connection', ws); });
};
server.on('upgrade', onUpgrade);

// READY já em texto: as partes guardadas (servidores e perfis) entram prontas; o resto é calculado agora
// Servidor grande (a partir de READY_LARGE membros, padrão 1.000): o READY leva só quem está online, a própria pessoa e o
// dono; o app pede a lista inteira ao abrir o servidor (GET /api/guilds/:id/members). Com 5.000 membros o READY tinha
// 3,5 MB de texto (5.000 perfis + 5.000 membros) para cada pessoa que abria o app, olhando ou não aquele servidor.
const READY_LARGE = +(process.env.READY_LARGE || 1000);
function partialMembers(c, uid) {
  const g = c.obj, keep = (m) => m.user_id === uid || m.user_id === g.owner_id || conns.has(m.user_id);
  return g.members.filter(keep);
}
// o servidor em texto para o READY; servidor privado sem cargo (#152): a versão sem canais, guardada junto (mesma validade)
function guildHead(c, hid, noMembers) {
  if (!hid) return noMembers ? c.headNoMembers : c.head;
  const k = noMembers ? 'hidNoMembers' : 'hid';
  if (!c[k]) { const { members, voice_states, ...rest } = hideChannels(c.obj); c[k] = JSON.stringify(noMembers ? rest : { ...rest, members }).slice(0, -1); }
  return c[k];
}
function buildReadyRaw(uid, extra) {
  const gcs = all('SELECT guild_id FROM members WHERE user_id=?', uid).map(r => guildCached(r.guild_id)).filter(Boolean), guilds = gcs.map(c => c.obj);
  const big = new Map(gcs.filter(c => c.obj.members.length >= READY_LARGE).map(c => [c.obj.id, partialMembers(c, uid)]));
  // cada pessoa uma vez só (antes ia repetida em cada servidor em comum: 250 pessoas em 5 servidores = 1.250 perfis)
  const small = gcs.filter(c => !big.has(c.obj.id)).map(c => c.obj.id), bigIds = [...new Set([...big.values()].flatMap(ms => ms.map(m => m.user_id)))];
  const users = all(`SELECT ${PUB_COLS} FROM users WHERE id IN (SELECT m.user_id FROM members m WHERE m.guild_id IN (SELECT value FROM json_each(?))) OR id IN (SELECT value FROM json_each(?))`, JSON.stringify(small), JSON.stringify(bigIds));
  const dms = all('SELECT c.* FROM channels c JOIN dm_participants p ON p.channel_id=c.id WHERE p.user_id=? AND c.type=1', uid).map(dmChannelObj);
  const chIds = [...guilds.filter(g => canView(g.id, uid)).flatMap(g => g.channels.filter(c => [0, 2, 5, 16].includes(c.type)).map(c => c.id)), ...dms.map(d => d.id)]; // servidor privado sem cargo: nada não lido
  const dmVoice = [];
  for (const d of dms) for (const [uid, s] of voice.get(d.id) || []) dmVoice.push(vsObj(d.id, uid, s));
  // não lidas de todos os canais numa consulta só (antes: 2 consultas por canal)
  const unread = {};
  const ign = ignoredJson(uid); // "Ignorar" (prefs.ignored): mensagens de quem a pessoa ignorou não contam como não lidas
  // canal por canal pelo índice (channel_id, id), contando no máximo até 100 (o app mostra "99+"). A versão anterior,
  // um JOIN com json_each, fazia o SQLite varrer as mensagens de TODOS os canais: 48 ms por abertura num servidor com
  // 20 mil mensagens; com 1000 pessoas abrindo o app juntas, 48 s de fila (achado no teste de carga, scripts/load).
  for (const r of all(`SELECT j.value c,
      (SELECT COUNT(*) FROM (SELECT 1 FROM messages m WHERE m.channel_id=j.value AND m.id > COALESCE(rs.last_id, '0') AND m.author_id<>? AND m.author_id NOT IN (SELECT value FROM json_each(?)) LIMIT 100)) n,
      (SELECT MAX(id) FROM messages WHERE channel_id=j.value) l,
      (SELECT m.id || ' ' || m.created_at FROM messages m WHERE m.channel_id=j.value AND m.id > COALESCE(rs.last_id, '0') AND m.author_id<>? AND m.author_id NOT IN (SELECT value FROM json_each(?)) ORDER BY m.id LIMIT 1) f
      FROM json_each(?) j LEFT JOIN read_states rs ON rs.user_id=? AND rs.channel_id=j.value`, uid, ign, uid, ign, JSON.stringify(chIds), uid)) if (r.n) {
    // f: a primeira não lida (id e hora), para o "Retomar de onde parou" do chat
    const [fid, fat] = String(r.f || '').split(' ');
    unread[r.c] = { count: r.n, last_id: r.l, ...(fid ? { first_id: fid, first_at: +fat || null } : {}) };
  }
  // menções diretas e respostas ainda não lidas (tabela mentions), por canal: quantas e de quem, a mais recente primeiro.
  // A barra da esquerda mostra o avatar de quem mencionou (public/rail.js); antes, ao abrir o app, só se sabia que havia não
  // lidas. Pelo índice (user_id, message_id): só as menções desta pessoa. Como ao vivo (public/gateway.js): n = menção
  // direta, @cargo ou resposta (sempre contam); e = só @everyone/@here (o app desconta se a pessoa desligou no servidor);
  // f = vira avatar só menção direta (<@id> no texto) ou resposta; @everyone e @cargo só contam o número (QA, #70)
  const tag = `<@${uid}>`;
  for (const r of all(`SELECT m.channel_id c, m.author_id a,
      SUM(x.kind<>'everyone' OR instr(m.content, ?)>0) n, SUM(x.kind='everyone' AND instr(m.content, ?)=0) e,
      MAX(CASE WHEN x.kind='reply' OR instr(m.content, ?)>0 THEN m.id END) f, MAX(m.id) l
      FROM mentions x JOIN messages m ON m.id=x.message_id
      LEFT JOIN read_states rs ON rs.user_id=? AND rs.channel_id=m.channel_id
      WHERE x.user_id=? AND m.id > COALESCE(rs.last_id, '0') AND m.author_id<>? AND m.author_id NOT IN (SELECT value FROM json_each(?))
      GROUP BY m.channel_id, m.author_id ORDER BY COALESCE(f, '0') DESC, l DESC LIMIT 300`, tag, tag, tag, uid, uid, uid, ign)) {
    const u = unread[r.c]; if (!u) continue; // canal que a pessoa não vê (ou sem não lidas)
    if (r.n) u.mentions = (u.mentions || 0) + r.n;
    if (r.e) u.everyone = (u.everyone || 0) + r.e;
    if (r.f && (u.from ||= []).length < 4) u.from.push(r.a);
  }
  // quem mencionou num servidor grande pode não estar na lista de perfis (só parte dos membros vai): entra aqui
  const haveU = new Set(users.map(u => u.id)), missU = [...new Set(Object.values(unread).flatMap(u => u.from || []))].filter(id => !haveU.has(id));
  if (missU.length) users.push(...all(`SELECT ${PUB_COLS} FROM users WHERE id IN (SELECT value FROM json_each(?))`, JSON.stringify(missU)));
  const rels = relObj(uid), me = getUser(uid);
  for (const x of [...dms.flatMap(d => d.recipients), ...rels.map(r => r.user)]) if (x) { const xu = { id: x.id, username: x.username, status: getUser(x.id)?.status }; x.status = statusFor(uid, xu); x.platforms = platformsFor(uid, xu); }
  const rest = JSON.stringify({ user: { ...pubUser(me), status: realStatus(me), platforms: platformsOf(me) }, dms, relationships: rels, friend_losses: friendLossesFor(uid), activities: activity.readyFor(uid), unread, dm_voice: dmVoice, ice: iceServers(uid), ...extra });
  return '{"t":"READY","d":{"users":[' + users.map(u => userJson(u, uid)).join(',') + '],"guilds":[' + gcs.map(c => { const hid = c.obj.everyone_view === 0 && !canView(c.obj.id, uid);
    return (big.has(c.obj.id) ? guildHead(c, hid, true) + ',"members":' + JSON.stringify(big.get(c.obj.id)) + ',"partial":true,"member_count":' + c.obj.members.length : guildHead(c, hid, false)) + ',"voice_states":' + (hid ? '[]' : JSON.stringify(voiceStatesFor(c.obj.id))) + '}'; }).join(',') + '],' + rest.slice(1) + '}';
}

// espectadores de transmissões: "canal:transmissor" -> Set de quem está assistindo
const watchers = new Map();
function pushViewers(cid, streamer) {
  const set = watchers.get(cid + ':' + streamer), m = voice.get(cid); if (!m) return;
  const d = { channel_id: cid, streamer_id: streamer, viewers: set ? [...set] : [] };
  for (const [, s] of m) send(s.ws, 'STREAM_VIEWERS', d);
  syncWatchFlags(cid);
}
// "assistindo" no estado de voz (olho ao lado do nome na lista da sala, para o servidor todo): só quem mudou é reenviado
function syncWatchFlags(cid) {
  const m = voice.get(cid); if (!m) return;
  const on = new Set();
  for (const [k, set] of watchers) if (k.startsWith(cid + ':')) for (const id of set) on.add(id);
  let ch = null;
  for (const [id, st] of m) {
    if (!!st.watching === on.has(id)) continue;
    st.watching = on.has(id);
    ch = ch || get('SELECT * FROM channels WHERE id=?', cid); if (!ch) return;
    dispatch(channelAudience(ch), 'VOICE_STATE', { ...vsObj(cid, id, st), guild_id: ch.guild_id });
  }
}
// Watch Together: quem está assistindo na sala (ícone de TV ao lado do nome na lista da sala, para o servidor todo)
function syncWtFlags(cid) {
  const m = voice.get(cid); if (!m) return;
  const on = new Set(watch.summary(cid)?.members || []);
  let ch = null;
  for (const [id, st] of m) {
    if (st.bot || !!st.wt === on.has(id)) continue;
    st.wt = on.has(id);
    ch = ch || get('SELECT * FROM channels WHERE id=?', cid); if (!ch) return;
    dispatch(channelAudience(ch), 'VOICE_STATE', { ...vsObj(cid, id, st), guild_id: ch.guild_id });
  }
}
function dropWatching(uid, cid) { // tira uid das transmissões que assistia e encerra a dele
  for (const [k, set] of [...watchers]) {
    if (!k.startsWith(cid + ':')) continue;
    const streamer = k.slice(cid.length + 1);
    if (streamer === uid) { watchers.delete(k); pushViewers(cid, streamer); }
    else if (set.delete(uid)) { if (!set.size) watchers.delete(k); pushViewers(cid, streamer); }
  }
}
// reason 'drop': a conexão caiu/fechou (F5, internet, app fechado) — o app oferece "Reconectar" quando a pessoa volta
// Times da sala (clique direito na sala → Separar por times): quem é de um time não ouve nem vê o outro (voz, câmera,
// transmissão e soundboard; o SFU pausa: server/sfu.js sfuSetTeams); quem está sem time ouve e é ouvido por todos.
// Vive na memória da sala (st.team); quem sai perde o time e entra de novo sem time.
const TEAMS = ['blue', 'red'];
const teamsOfRoom = (cid) => { const o = {}; for (const [id, s] of voice.get(cid) || []) if (s.team) o[id] = s.team; return o; };
const syncTeams = (cid) => { const t = teamsOfRoom(cid); sfuSetTeams(cid, Object.keys(t).length ? t : null); };
const otherTeam = (a, b) => !!a?.team && !!b?.team && a.team !== b.team;
function leaveVoice(uid, cid, reason) {
  const m = voice.get(cid); if (!m || !m.has(uid)) return;
  clearTimeout(m.get(uid).dropT);
  const hadTeam = !!m.get(uid).team;
  remote.onLeave(uid); // controle remoto acaba antes de qualquer outra coisa
  m.delete(uid); dropWatching(uid, cid); if (!m.size) { voice.delete(cid); roomStart.delete(cid); acts.delete(cid); ready.drop(cid); }
  else { ready.onLeave(cid, uid); const a = acts.get(cid); let ch = lobby.onLeave(a, uid); if (a?.spot && (a.spot.slice(2) === uid)) { a.spot = a.spotBy = null; ch = true; } if (ch) roomSend(cid, 'ROOM_STATE', actState(cid)); } // quem estava em destaque saiu; a fila do lobby anda; sai da lista do "Todo mundo pronto?"
  sfuLeave(cid, uid);
  if (hadTeam) syncTeams(cid);
  const ch = get('SELECT * FROM channels WHERE id=?', cid);
  if (ch) dispatch(channelAudience(ch), 'VOICE_STATE', { channel_id: null, prev_channel_id: cid, user_id: uid, guild_id: ch.guild_id, ...(reason ? { reason } : {}) });
  for (const [, s] of m) send(s.ws, 'VOICE_PEER_LEFT', { channel_id: cid, user_id: uid });
  musicOnLeave(cid);
  watch.onVoiceLeave(uid, cid, reason);
  activity.onVoice(uid); // horas de jogo só contam em call
  socialVoice(cid);
}
// Bot de música: participante sem conexão WebSocket (ws "morto" faz send() ser ignorado)
// bot: { kind: 'music', n, name } — vai no estado de voz para o app desenhá-lo como bot (não é um membro do servidor)
// onReset: o worker do mediasoup da sala morreu (SFU_RESET); o bot precisa entrar de novo no SFU e refazer o envio
async function joinBot(cid, botId, bot, onReset) {
  if (!voice.has(cid)) { voice.set(cid, new Map()); roomStart.set(cid, Date.now()); }
  const st = { ws: { readyState: 0 }, mute: false, deaf: false, video: false, screen: false, bot: bot || { kind: 'music', n: 1, name: 'Música' } };
  voice.get(cid).set(botId, st);
  const ch = get('SELECT * FROM channels WHERE id=?', cid);
  dispatch(channelAudience(ch), 'VOICE_STATE', { ...vsObj(cid, botId, st), guild_id: ch.guild_id });
  await sfuJoin(cid, botId, (t) => { if (t === 'SFU_RESET') onReset?.(); });
}
initMusic({ db, all, get, run, newId, canManage: (gid, uid) => can(gid, uid, P.MANAGE_CHANNELS) || can(gid, uid, P.MANAGE_GUILD), voice, send, dispatch, guildMemberIds, memberObj, userPub, joinBot, rejoinBotSfu: (cid, botId, onReset, v) => sfuJoin(cid, botId, (t) => { if (t === 'SFU_RESET') onReset?.(); }, v), leaveBot: (cid, botId) => leaveVoice(botId, cid), attachRtp: sfuAttachRtp, sfuEnabled,
  // reinício só do app: o envio RTP do bot ficou aberto no processo da voz (server/music.js resumeAll)
  adoptRtp: async (cid, botId, r, onReset) => { sfuAdopt(cid, botId, (t) => { if (t === 'SFU_RESET') onReset?.(); }, r.v); return sfuRtpAdopt(r); }, dropRtp: sfuRtpDrop });
// Watch Together (server/watch.js): sessão por sala de voz; eventos só para quem está na sala
const watchDb = () => db.exec(`CREATE TABLE IF NOT EXISTS watch_history(guild_id TEXT NOT NULL, service TEXT NOT NULL, ref TEXT NOT NULL, url TEXT, title TEXT, channel TEXT, thumb TEXT, duration INTEGER, by_id TEXT, at INTEGER, PRIMARY KEY(guild_id, service, ref));
  CREATE INDEX IF NOT EXISTS idx_watch_hist ON watch_history(guild_id, at);`);
watchDb();
const YT_KEY = process.env.YOUTUBE_API_KEY || '';
const OEMBED = process.env.WATCH_OEMBED_URL || 'https://www.youtube.com/oembed';
const YT_API = process.env.WATCH_YT_API || 'https://www.googleapis.com/youtube/v3'; // WATCH_YT_API/WATCH_OEMBED_URL: só para os testes (scripts/watch-test.mjs)
const isoDur = (d) => { const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(d || ''); return m ? ((+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0)) : 0; };
const fetchJson = async (url, ms = 8000) => { const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'user-agent': 'Mozilla/5.0 Resenha' } }); return { status: r.status, json: r.ok ? await r.json().catch(() => null) : null }; };
// título/canal/miniatura pelo oEmbed oficial do YouTube (sem chave). 401/403 = incorporação desativada; 404/400 = não existe ou privado
async function watchMeta(it) {
  if (process.env.WATCH_OEMBED === '0') return {};
  const out = {};
  if (YT_KEY) {
    try { const r = await fetchJson(`${YT_API}/videos?part=snippet,contentDetails,status&id=${it.ref}&key=${YT_KEY}`);
      const v = r.json?.items?.[0]; if (r.status === 200 && !v) return { notFound: true };
      if (v) return { title: v.snippet.title, channel: v.snippet.channelTitle, thumb: v.snippet.thumbnails?.high?.url, duration: isoDur(v.contentDetails.duration), embeddable: v.status.embeddable !== false };
    } catch { }
  }
  try {
    const r = await fetchJson(`${OEMBED}?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + it.ref)}`);
    if (r.status === 401 || r.status === 403) return { embeddable: false };
    if (r.status === 404 || r.status === 400) return { notFound: true };
    if (r.json) Object.assign(out, { title: String(r.json.title || ''), channel: String(r.json.author_name || ''), thumb: r.json.thumbnail_url });
  } catch { } // sem internet/oEmbed fora do ar: entra com o título provisório e o player confirma
  return out;
}
// busca: YouTube Data API v3 (oficial) se houver YOUTUBE_API_KEY; senão o mesmo yt-dlp do bot de música
async function watchSearch(q) {
  if (YT_KEY) {
    const r = await fetchJson(`${YT_API}/search?part=snippet&type=video&videoEmbeddable=true&maxResults=12&q=${encodeURIComponent(q)}&key=${YT_KEY}`);
    if (!r.json) throw new Error('A busca do YouTube não respondeu (verifique a YOUTUBE_API_KEY)');
    return r.json.items.map(x => ({ service: 'youtube', ref: x.id.videoId, url: 'https://www.youtube.com/watch?v=' + x.id.videoId, title: x.snippet.title, channel: x.snippet.channelTitle, thumb: x.snippet.thumbnails?.high?.url || x.snippet.thumbnails?.default?.url, duration: 0 }));
  }
  if (!(await musicAvailable())) throw new Error('A busca precisa do yt-dlp no servidor (ou de uma YOUTUBE_API_KEY). Cole um link do YouTube.');
  const list = await musicSearch(q, 10);
  return list.map(t => { const m = /[?&]v=([\w-]{11})/.exec(t.url || ''); return m && { service: 'youtube', ref: m[1], url: 'https://www.youtube.com/watch?v=' + m[1], title: t.title, channel: t.artist, thumb: t.thumb || `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg`, duration: t.duration }; }).filter(Boolean);
}
// playlist do YouTube: YouTube Data API v3 se houver YOUTUBE_API_KEY (mixes automáticos "RD…" ela não lista); senão yt-dlp
async function watchPlaylist(pl, n = 100) {
  const ytItem = (id, x = {}) => ({ service: 'youtube', ref: id, url: 'https://www.youtube.com/watch?v=' + id, title: x.title || '', channel: x.channel || '', thumb: x.thumb || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, duration: x.duration || 0, embeddable: x.embeddable });
  if (YT_KEY && !/^RD/.test(pl.list)) {
    const items = []; let page = '', title = '';
    for (let i = 0; i < 4 && items.length < n; i++) {
      const r = await fetchJson(`${YT_API}/playlistItems?part=snippet,status&maxResults=50&playlistId=${encodeURIComponent(pl.list)}${page ? '&pageToken=' + page : ''}&key=${YT_KEY}`);
      if (r.status === 404) throw new Error('Playlist não encontrada (ela é privada ou foi apagada?)');
      if (!r.json) throw new Error('O YouTube não respondeu (verifique a YOUTUBE_API_KEY)');
      for (const x of r.json.items || []) {
        const id = x.snippet?.resourceId?.videoId; if (!/^[\w-]{11}$/.test(id || '') || x.status?.privacyStatus === 'private' || /^(private|deleted) video$/i.test(x.snippet?.title || '')) continue;
        items.push(ytItem(id, { title: x.snippet.title, channel: x.snippet.videoOwnerChannelTitle || '', thumb: x.snippet.thumbnails?.high?.url }));
      }
      page = r.json.nextPageToken; if (!page) break;
    }
    const list = items.slice(0, n);
    for (let i = 0; i < list.length; i += 50) { // duração e "pode incorporar" (a playlist não traz)
      const r = await fetchJson(`${YT_API}/videos?part=contentDetails,status&id=${list.slice(i, i + 50).map(x => x.ref).join(',')}&key=${YT_KEY}`).catch(() => null);
      const by = new Map((r?.json?.items || []).map(v => [v.id, v]));
      for (const it of list.slice(i, i + 50)) { const v = by.get(it.ref); if (v) { it.duration = isoDur(v.contentDetails?.duration); it.embeddable = v.status?.embeddable !== false; } }
    }
    try { const r = await fetchJson(`${YT_API}/playlists?part=snippet&id=${encodeURIComponent(pl.list)}&key=${YT_KEY}`); title = r.json?.items?.[0]?.snippet?.title || ''; } catch { }
    return { title, items: list };
  }
  if (!(await musicAvailable())) throw new Error('Adicionar playlists precisa do yt-dlp no servidor (ou de uma YOUTUBE_API_KEY)');
  const r = await musicPlaylist(pl.url, n);
  return { title: r.title, items: r.entries.map(t => { const m = /[?&]v=([\w-]{11})/.exec(t.url || ''); return m && ytItem(m[1], { title: t.title, channel: t.artist, thumb: t.thumb, duration: t.duration }); }).filter(Boolean) };
}
const voiceWs = (uid) => { const c = currentVoice(uid), st = c && voice.get(c)?.get(uid); return st?.ws; };
const watch = createWatch({
  inRoom: (uid, cid) => !!voice.get(cid)?.get(uid) && !voice.get(cid).get(uid).bot,
  roomMembers: (cid) => [...(voice.get(cid) || [])].filter(([, st]) => !st.bot).map(([id]) => id),
  sendTo: (uid, t, d) => { const ws = voiceWs(uid); if (ws) send(ws, t, d); },
  userPub, guildOf: (cid) => get('SELECT guild_id FROM channels WHERE id=?', cid)?.guild_id || null,
  search: watchSearch, meta: watchMeta, playlist: watchPlaylist,
  remember: (gid, it, cid) => { if (cid) voiceSessions.onWatch(cid); if (gid) run('INSERT OR REPLACE INTO watch_history(guild_id,service,ref,url,title,channel,thumb,duration,by_id,at) VALUES(?,?,?,?,?,?,?,?,?,?)', gid, it.service, it.ref, it.url, it.title, it.channel || '', it.thumb || null, it.duration || 0, it.by, Date.now()); },
  recent: (gid) => gid ? all('SELECT service, ref, url, title, channel, thumb, duration FROM watch_history WHERE guild_id=? ORDER BY at DESC LIMIT 30', gid) : [],
  log: (...a) => console.log(...a),
  onChange: (cid) => syncWtFlags(cid),
});
// Controle remoto (server/remote.js). Pedido, resposta e comandos só valem da conexão que está na chamada.
const remote = createRemote({
  newId,
  voiceOf: (uid) => { const c = currentVoice(uid); return c ? { cid: c, screen: !!voice.get(c).get(uid).screen } : null; },
  sendUser: (uid, type, d) => { const c = currentVoice(uid), st = c && voice.get(c).get(uid); if (st?.ws?.readyState === 1) send(st.ws, type, d); else dispatch([uid], type, d); },
});
function currentVoice(uid) { for (const [cid, m] of voice) if (m.has(uid)) return cid; return null; }
// resumo do envio de quem transmite (painel Desempenho de quem assiste): só um objeto raso de valores simples e curtos
// (texto até 100 caracteres, número, sim/não ou nulo; até 24 campos). O resto é descartado
function flatInfo(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const out = {};
  for (const [k, v] of Object.entries(o).slice(0, 40)) { // resumo do envio (public/perfpanel.js hostSummary): 33 campos
    if (!/^[a-zA-Z0-9]{1,20}$/.test(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 100);
    else if ((typeof v === 'number' && Number.isFinite(v)) || typeof v === 'boolean' || v === null) out[k] = v;
  }
  return out;
}
// A conexão em tempo real de quem está na sala caiu. A voz e a transmissão NÃO passam por ela (vão direto ao SFU, por
// UDP) e seguem funcionando: a pessoa fica na sala por VOICE_GRACE_MS esperando a conexão nova pedir VOICE_RESUME. Antes
// saía na hora: para os outros ela sumia e voltava (voz cortada, transmissão encerrada), mesmo que a queda durasse 1 s.
// Não voltou a tempo (fechou o app, internet caiu de vez): sai como antes, com o motivo 'drop'.
// 20 s: uma queda de até 15 s (troca de Wi-Fi, VPN reconectando) mais os ~3 s que o app leva para reconectar quando a rede
// volta (public/gateway.js). Com 15 s, uma queda de 15 s sempre tirava da sala.
const VOICE_GRACE_MS = +process.env.VOICE_GRACE_MS || 20000;
function holdVoice(uid, c, st, ms = VOICE_GRACE_MS) {
  if (st.dropT) return;
  st.dropT = setTimeout(() => { st.dropT = null; if (voice.get(c)?.get(uid) === st && st.ws.readyState !== 1) leaveVoice(uid, c, 'drop'); }, ms);
}
// eventos do SFU para quem está na sala: vão para a conexão ATUAL da pessoa (depois de um VOICE_RESUME ela é outra; antes
// iam para a da entrada, já morta, e quem retomava a sessão deixava de saber de câmeras e transmissões novas)
// Entrada rápida (public/voice.js fastAsk): a resposta da entrada já leva os dois canais de mídia, o que está no ar e as
// vozes da sala ligadas. Antes o app pedia cada coisa depois da outra: 3 idas e voltas a mais até o primeiro som.
// d.caps: o que o app recebe de áudio (sem isso ele pede as vozes como antes); d.deaf: ensurdecido, as vozes ficam paradas
async function sfuPrepare(cid, uid, sfu, d) {
  const ask = (op, x) => sfuRequest(cid, uid, op, { ...x, ...(sfu.v != null ? { v: sfu.v } : {}) });
  const [send, recv, { producers }] = await Promise.all([ask('transport', { dir: 'send' }), ask('transport', { dir: 'recv' }), ask('producers')]);
  const caps = d.caps && typeof d.caps === 'object' ? d.caps : null;
  const voices = caps ? await Promise.all(producers.filter(p => p.source === 'mic').slice(0, 50).map(async (p) => {
    try {
      const c = await ask('consume', { transport_id: recv.id, producer_id: p.producer_id, rtpCapabilities: caps });
      if (!d.deaf) await ask('resume', { consumer_id: c.id });
      return { ...c, on: !d.deaf };
    } catch { return null; } // saiu nesse instante, ou o app não recebe assim: ele pede de novo do jeito normal
  })) : [];
  return { ...sfu, fast: { send, recv, producers, voices: voices.filter(Boolean) } };
}
const sfuNotify = (cid, uid) => (t, x) => { const st = voice.get(cid)?.get(uid); if (st) send(st.ws, t, { ...x, channel_id: cid }); };
// ---- troca da voz sem derrubar ninguém (azul-verde; server/sfuproxy.js, deploy/servidor.sh) ----
// A voz nova já está ligada e é a atual: cada sala aberta muda para ela. Quem chega agora já entra na nova; quem está
// na sala ganha a entrada na nova (SFU_MIGRATE) e o app dele liga a mídia lá ANTES de soltar a velha: manda microfone,
// câmera e tela para as duas e troca cada voz/vídeo que recebe quando o da nova já está chegando (public/voice.js
// sfuMigrate). Quando todos avisam que mudaram (SFU_MIGRATED), ou no prazo, a sala sai da voz velha. Quem não mudou
// a tempo (app antigo, mídia que não ligou) refaz a mídia como numa queda (SFU_RESET), já na nova.
const migs = new Map(); // cid -> { to, from, want, acked }
const MIG_MS = Number(process.env.VOZ_TROCA_MS || 20000);
const sleepMs = (ms) => new Promise(r => setTimeout(r, ms));
async function migrateRoom(cid, to = sfuVozAtualNow()) {
  const room = voice.get(cid); if (!room || to == null || migs.has(cid)) return;
  const from = sfuRoomVozes(cid).filter(v => v !== to); if (!from.length) { sfuSetRoomVoz(cid, to); return; }
  const m = { to, from, want: new Set(), acked: new Set() }; migs.set(cid, m);
  sfuSetRoomVoz(cid, to); // quem entrar ou refizer a mídia agora já vai para a nova
  const t0 = Date.now();
  try {
    await musicMigrate(cid, to).catch((e) => console.log('  troca da voz: bot de música', e.message)); // antes: quem muda já ouve a música na nova
    await Promise.all([...room].map(async ([uid, st]) => {
      if (st.bot || !st.ws || st.ws.readyState !== 1) return; // bots: server/music.js; quem está retomando a sessão: SFU_RESET no fim
      const sfu = await sfuJoin(cid, uid, sfuNotify(cid, uid), to);
      if (voice.get(cid)?.get(uid) !== st) return sfuLeaveOn(to, cid, uid);
      if (st.modMute || st.modDeaf || st.noSpeak) sfuModerate(cid, uid, { mute: st.modMute || st.noSpeak, deaf: st.modDeaf });
      m.want.add(uid);
      send(st.ws, 'SFU_MIGRATE', { channel_id: cid, v: to, sfu });
    }).map(p => p.catch((e) => console.log('  troca da voz: entrada na nova', e.message))));
    if (Object.keys(teamsOfRoom(cid)).length) syncTeams(cid);
    const end = Date.now() + MIG_MS;
    while (Date.now() < end && [...m.want].some(u => !m.acked.has(u) && voice.get(cid)?.has(u))) await sleepMs(100);
  } finally {
    migs.delete(cid);
    // quem ainda estava na velha sai dela (quem entrou ou refez a mídia no meio da troca já está só na nova)
    const onOld = new Set();
    for (const v of from) for (const uid of sfuRoomPeers(v, cid)) { onOld.add(uid); sfuLeaveOn(v, cid, uid); }
    try { musicMigrateDone(cid); } catch { }
    dropOldNatives(cid);
    const r = voice.get(cid), late = [];
    if (r) for (const [uid, st] of r) {
      if (st.bot) continue;
      if (m.acked.has(uid)) send(st.ws, 'SFU_MIGRATE_DONE', { channel_id: cid, v: to });
      else if (onOld.has(uid)) { late.push(uid); send(st.ws, 'SFU_RESET', { channel_id: cid, reason: 'voz' }); }
    }
    console.log(`  Voz: sala ${cid} passou para ${to} em ${((Date.now() - t0) / 1000).toFixed(1)} s (${m.acked.size} sem cair${late.length ? `, ${late.length} refazendo a mídia` : ''})`);
  }
}
const sfuVozAtualNow = () => sfuVozAtual();
onVozNova((to) => { for (const cid of [...voice.keys()]) if (voice.get(cid)?.size) migrateRoom(cid, to).catch((e) => console.log('  troca da voz falhou', cid, e.message)); });
// a pessoa abriu uma conexão nova e o servidor ainda a tem numa sala por uma conexão antiga (caiu a internet sem aviso,
// F5 atrás de proxy, app reiniciado): a mesma aba/janela (tab) sai da sala na hora; outra conexão da mesma conta pode ser
// outro aparelho de verdade, então a antiga só sai se não responder a um ping em 5 s
function dropStaleVoice(uid, ws) {
  const c = currentVoice(uid), st = c && voice.get(c).get(uid), old = st?.ws;
  if (!old || old === ws) return;
  // mesma aba/janela (ou a antiga já caiu). Reconexão da MESMA página ainda na chamada (resume=1): segura a sala para o
  // VOICE_RESUME. Página nova (F5, app reaberto: ela não está mais na chamada): sai na hora, como sempre
  if (old.readyState !== 1 || (ws.tab && old.tab === ws.tab)) {
    old.lcWhy ||= 'substituída pela conexão nova da mesma janela';
    if (ws.resume) holdVoice(uid, c, st); else leaveVoice(uid, c, 'drop');
    try { old.terminate(); } catch { } return;
  }
  if (old.probing) return;
  old.probing = true; old.alive = false; try { old.ping(); } catch { }
  setTimeout(() => { old.probing = false; if (!old.alive) old.terminate(); }, 5000); // terminate -> 'close' -> sai da sala
}

// aparelhos da conta em uso agora: cada conexão sabe se OUTRA está ativa (e de que tipo) — quem está no PC lendo não
// recebe a notificação no celular; quando o PC sai do foco, o celular volta a avisar na hora
// mudou o conjunto de plataformas (abriu o celular com o PC ligado, fechou o navegador…): avisa quem vê a presença
function pushPlatforms(uid) { const u = getUser(uid); if (u && conns.has(uid) && platKey.get(uid) !== platformsOf(u).join()) broadcastStatus(uid); }
function pushDevices(uid) {
  const list = [...(conns.get(uid) || [])].filter(w => w.active).map(w => ({ tab: w.tab, kind: w.devKind || 'web', at: w.activeAt }));
  dispatch([uid], 'DEVICES', { active: list });
}
// ---- limite por conexão (app modificado ou em laço por bug) ----
// Cada mensagem do app custa ao servidor; algumas viram um envio para o servidor inteiro (VOICE_STATE) ou uma consulta
// grande (VIEW manda quem está online). Balde de fichas por tipo e um geral: [fichas por segundo, acumulado máximo].
// O app normal fica bem abaixo (VOICE_STATE: cliques seguidos já se juntam no app; TYPING: 1 a cada 3 s).
const WS_RATE = {
  VIEW: [3, 10], VOICE_STATE: [5, 15], CLIENT_INFO: [1, 5], ACTIVE: [2, 10], ACTIVITY_LOCAL: [1 / 3, 3], ROOM_CODE: [10, 30],
  TYPING: [1, 4], VOICE_JOIN: [2, 10], VOICE_TEAM: [4, 12], READY_CHECK: [2, 6], STREAM_WATCH: [6, 30], ROOM_ACT: [2, 10], ROOM_LOBBY: [8, 10], ROOM_SPOTLIGHT: [2, 10], MUSIC: [3, 10], RPG: [6, 20],
  REMOTE_REQUEST: [1, 5], REMOTE_INVITE: [1, 5], REMOTE_PERMS: [5, 20], REMOTE_PING: [8, 16], REMOTE_PONG: [8, 16], REMOTE_DC: [4, 12], PING: [5, 10], VOICE_NET: [1, 3], WATCH: [12, 40],
  PERF_HOST_ASK: [1, 4], PERF_HOST: [4, 12],
};
const WS_ALL = [300, 600];
// tipos em que só importa o último valor: passando do limite, o último pedido é guardado e aplicado depois (o estado
// não fica errado); os outros, passando do limite, são ignorados. VOICE_JOIN também: ignorado, o app ficava
// "conectando" para sempre sem resposta nenhuma (sair e entrar rápido, rejoin() da recuperação); guardado, entra
// quando sobrar ficha (o limite continua o mesmo) e um VOICE_LEAVE depois dele o cancela.
const WS_KEEP = new Set(['VIEW', 'VOICE_STATE', 'CLIENT_INFO', 'ACTIVE', 'ACTIVITY_LOCAL', 'ROOM_CODE', 'VOICE_JOIN']);
const WS_FLOOD = 3000; // ignoradas em 10 s: fecha a conexão (o app reconecta sozinho)
function wsGate(ws, t) {
  const now = performance.now(), b = (ws.buckets ||= {});
  const fill = (k, [rate, max]) => { const x = b[k] || (b[k] = { n: max, at: now }); x.n = Math.min(max, x.n + (now - x.at) / 1000 * rate); x.at = now; return x; };
  const tot = fill('_', WS_ALL), one = WS_RATE[t] ? fill(t, WS_RATE[t]) : null;
  if (tot.n >= 1 && (!one || one.n >= 1)) { tot.n--; if (one) one.n--; return 'ok'; }
  if (WS_KEEP.has(t)) return 'later';
  if (now - (ws.dropAt || 0) > 10000) { ws.dropAt = now; ws.drops = 0; }
  if (++ws.drops > WS_FLOOD) { console.warn(`  gateway: conexão de ${ws.uid} fechada por excesso de mensagens (${t})`); ws.close(4008, 'Mensagens demais'); }
  return 'drop';
}
wss.on('connection', (ws) => {
  const uid = ws.uid;
  const first = !conns.has(uid);
  if (first) conns.set(uid, new Set());
  conns.get(uid).add(ws); legacyConns.add(ws);
  ws.alive = true; ws.t0 = Date.now(); ws.on('pong', () => (ws.alive = true));
  dropStaleVoice(uid, ws); // antes do READY: quem caiu e voltou (ou deu F5) não aparece mais na sala como "fantasma"
  uxSeen(uid); // telemetria: usou o app hoje (uma vez por dia, sem guardar quem)
  if (first) social.onConnect(uid); // métricas: voltou por causa de um convite/atividade?
  { const t0 = performance.now(); if (ws.readyState === 1) ws.send(buildReadyRaw(uid, { desktop_min: desktopMin(), now: Date.now(), ui: ui?.version || null })); mountPerf.time?.('WS READY (montar + enviar)', performance.now() - t0); }
  if (first) { broadcastStatus(uid); activity.poke(); }
  if (!first) send(ws, 'DEVICES', { active: [...conns.get(uid)].filter(w => w.active).map(w => ({ tab: w.tab, kind: w.devKind || 'web', at: w.activeAt })) });

  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;
    // o app manda o ícone do jogo uma vez só: o aviso repetido, sem ícone, não pode apagar o que estava guardado com ele
    const held = msg.t === 'ACTIVITY_LOCAL' && ws.later?.get(msg.t)?.d?.game, game = msg.d?.game;
    if (held?.icon && game && !game.icon && game.id === held.id) game.icon = held.icon;
    const v = wsGate(ws, msg.t);
    if (v === 'drop') return;
    if (msg.t === 'VOICE_LEAVE') ws.later?.delete('VOICE_JOIN'); // saiu antes de a entrada guardada valer: não entra mais
    // estado da voz (mudo, ensurdecido…) mandado depois de uma entrada que ficou guardada: espera a entrada, senão chegaria
    // antes dela, não acharia a sala e se perderia (os outros veriam a pessoa desmutada)
    const afterJoin = msg.t === 'VOICE_STATE' && ws.later?.has('VOICE_JOIN');
    if (v === 'later' || afterJoin) { // estado (VIEW, VOICE_STATE…): não pode se perder; vale o último pedido, aplicado quando sobrar ficha
      (ws.later ||= new Map()).set(msg.t, msg);
      if (!ws.laterT) ws.laterT = setTimeout(function again() {
        ws.laterT = null; if (ws.readyState !== 1) return;
        const order = [...ws.later.keys()].sort((a, b) => (b === 'VOICE_JOIN') - (a === 'VOICE_JOIN')); // a entrada primeiro
        for (const t of order) {
          if (t === 'VOICE_STATE' && ws.later.has('VOICE_JOIN')) continue;
          if (wsGate(ws, t, true) !== 'ok') continue;
          const m = ws.later.get(t); ws.later.delete(t); handle(m);
        }
        if (ws.later.size) ws.laterT = setTimeout(again, 250);
      }, 250);
      return;
    }
    ws.later?.delete(msg.t); // chegou um mais novo e foi aplicado: o guardado ficou velho
    handle(msg);
  });
  const handle = (msg) => {
    const d = msg.d && typeof msg.d === 'object' ? msg.d : {};
    try {
      switch (msg.t) {
        case 'PING': send(ws, 'PONG', { n: d.n }); break; // medida de latência do cliente
        case 'VIEW': { // servidor que o app está mostrando (null: nenhum / janela escondida) — ver broadcastStatus
          const gid = d.guild_id ? String(d.guild_id) : null;
          const ok = gid && get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, uid) ? gid : null;
          ws.viewCh = typeof d.channel_id === 'string' && /^\d{1,24}$/.test(d.channel_id) ? d.channel_id : null; // canal na tela (avisos no celular)
          legacyConns.delete(ws);
          if (ws.view === ok) break;
          setView(ws, ok); if (ok) presenceSync(ws, ok);
          break;
        }
        case 'ACTIVE': { // este aparelho está em uso (janela em foco e mexendo) ou não: os outros seguram as notificações
          const on = !!d.active, kind = ['desktop', 'mobile', 'web'].includes(d.kind) ? d.kind : 'web';
          if (ws.active === on && ws.devKind === kind) break;
          const kindChanged = ws.devKind !== kind;
          ws.active = on; ws.devKind = kind; ws.activeAt = Date.now(); pushDevices(uid);
          if (kindChanged) pushPlatforms(uid);
          break;
        }
        case 'CLIENT_INFO': { // versão do app desktop desta conexão (null = navegador)
          ws.app = typeof d.desktop === 'string' && VER_RE.test(d.desktop) ? d.desktop : null;
          if (!ws.devKind && ['desktop', 'mobile', 'web'].includes(d.kind)) ws.devKind = d.kind;
          pushPlatforms(uid);
          const c = currentVoice(uid), st = c && voice.get(c).get(uid);
          if (st?.ws === ws) { const ch = get('SELECT * FROM channels WHERE id=?', c); dispatch(channelAudience(ch), 'VOICE_STATE', { ...vsObj(c, uid, st), guild_id: ch.guild_id }); }
          break;
        }
        case 'TYPING': {
          const ch = get('SELECT * FROM channels WHERE id=?', String(d.channel_id));
          if (!canAccessChannel(uid, ch)) break;
          if (!ch.guild_id) { dispatch(channelAudience(ch).filter(x => x !== uid), 'TYPING', { channel_id: ch.id, user_id: uid }); break; }
          // canal de servidor: "digitando…" só aparece no chat e na prévia dos canais desse servidor, então vai só para
          // quem está olhando o servidor (VIEW) e para app antigo; antes ia para todos os membros (500 pessoas = 500 envios)
          if (onbSvc?.mustAccept(ch.guild_id, uid)) break; // regras obrigatórias ainda não aceitas: sem "digitando…"
          const to = [];
          for (const w of viewers.get(ch.guild_id) || []) if (w.uid !== uid) to.push(w);
          if (legacyConns.size) { const mem = new Set(guildMemberIds(ch.guild_id)); for (const w of legacyConns) if (w.uid !== uid && mem.has(w.uid)) to.push(w); }
          sendRaw(to, 'TYPING', { channel_id: ch.id, user_id: uid });
          break;
        }
        case 'VOICE_JOIN': {
          const ch = get('SELECT * FROM channels WHERE id=?', String(d.channel_id));
          if (!ch || (ch.type !== 2 && ch.type !== 1) || !canAccessChannel(uid, ch)) return;
          if (timedOut(ch.guild_id, uid)) return send(ws, 'VOICE_DENIED', { channel_id: ch.id, reason: 'Você está de castigo neste servidor' });
          const pass = movePass.get(uid), moved = pass?.cid === ch.id && pass.until > Date.now(); if (pass?.cid === ch.id) movePass.delete(uid);
          // regras obrigatórias ainda não aceitas: não entra na sala (o app mostra as regras com o aceite e entra depois)
          if (ch.guild_id && !moved && onbSvc?.mustAccept(ch.guild_id, uid)) return send(ws, 'VOICE_DENIED', { channel_id: ch.id, guild_id: ch.guild_id, code: 'rules', reason: 'Aceite as regras do servidor para entrar nas salas de voz' });
          if (!chp.chCan(ch, uid, CH.CONNECT) && currentVoice(uid) !== ch.id && !moved) return send(ws, 'VOICE_DENIED', { channel_id: ch.id, code: 'no_connect', reason: 'Você não tem permissão para entrar nesta sala de voz' });
          { const why = vrooms.checkJoin(ch, uid, voice.get(ch.id), { password: typeof d.password === 'string' ? d.password : undefined, moved }); if (why) return send(ws, 'VOICE_DENIED', { channel_id: ch.id, ...why }); } // sala cheia ou com senha
          { const min = desktopMin(); if (min && ws.app && olderVer(ws.app, min)) return send(ws, 'VOICE_DENIED', { channel_id: ch.id, code: 'outdated', min, reason: `Seu app está na versão ${ws.app}. Para entrar nas calls, atualize para a ${min} ou mais nova.` }); }
          // ligação numa DM: começar a chamada (sala vazia) toca para a outra pessoa — só se ela aceita ligações de quem liga
          if (ch.type === 1 && !(voice.get(ch.id)?.size)) {
            const other = get('SELECT user_id FROM dm_participants WHERE channel_id=? AND user_id<>?', ch.id, uid)?.user_id;
            if (other && !privacy.canCall(uid, other)) return send(ws, 'VOICE_DENIED', { channel_id: ch.id, code: 'calls_off', reason: `${userPub(other)?.display_name || 'Essa pessoa'} não está aceitando ligações. Mande uma mensagem.` });
          }
          const prev = currentVoice(uid); if (prev) leaveVoice(uid, prev);
          if (!voice.has(ch.id)) { voice.set(ch.id, new Map()); roomStart.set(ch.id, Date.now()); }
          const room = voice.get(ch.id);
          const peers = [...room.keys()];
          const st = { ws, mute: false, deaf: false, video: false, screen: false, at: Date.now() };
          if (ch.guild_id) { const vm = get('SELECT voice_mute m, voice_deaf d FROM members WHERE guild_id=? AND user_id=?', ch.guild_id, uid); st.modMute = !!vm?.m; st.modDeaf = !!vm?.d; } // vale em todas as salas do servidor
          Object.assign(st, voicePermsOf(ch, uid));
          room.set(uid, st);
          if (!sfuEnabled()) send(ws, 'VOICE_JOINED', { channel_id: ch.id, peers });
          // som de entrada (I10): o app manda o som escolhido junto; toca para quem já está na sala (no máximo 1 a cada 5 min
          // por pessoa, cortado em 5 s) e o VOICE_STATE avisa para não tocar o som padrão de "entrou"
          const entry = entrySound(uid, d.entry, peers);
          dispatch(channelAudience(ch), 'VOICE_STATE', { ...vsObj(ch.id, uid, st), guild_id: ch.guild_id, ...(entry ? { entry_sound: 1 } : {}) });
          if (entry) for (const p of peers) { const ps = room.get(p); if (ps?.ws) send(ps.ws, 'SOUNDBOARD', { ...entry, channel_id: ch.id }); }
          uxFirst(uid, 'voice');
          intents.onVoiceJoin(uid, ch.id); socialVoice(ch.id, uid); voiceWatch.onJoin(ch.id, uid); pushAlerts.onVoiceJoin(ch, uid, peers.length);
          activity.onVoice(uid); // horas de jogo só contam em call
          musicOnJoin(ch.id, ws);
          watch.onVoiceJoin(uid, ch.id);
          if (acts.has(ch.id)) { if (!isBotUser(uid) && lobby.onJoin(acts.get(ch.id), uid)) roomSend(ch.id, 'ROOM_STATE', actState(ch.id)); else send(ws, 'ROOM_STATE', actState(ch.id)); pushRpg(ch.id, uid); }
          { const rs = ready.state(ch.id); if (rs) send(ws, 'READY_CHECK', rs); } // só a verificação aberta: vê, mas não entra nela
          for (const k of watchers.keys()) if (k.startsWith(ch.id + ':')) pushViewers(ch.id, k.slice(ch.id.length + 1));
          if (!sfuEnabled()) break;
          sfuJoin(ch.id, uid, sfuNotify(ch.id, uid)).then(async sfu => {
            if (voice.get(ch.id)?.get(uid) !== st) return sfuLeave(ch.id, uid); // saiu enquanto entrava
            if (st.modMute || st.modDeaf || st.noSpeak) sfuModerate(ch.id, uid, { mute: st.modMute || st.noSpeak, deaf: st.modDeaf });
            if (Object.keys(teamsOfRoom(ch.id)).length) syncTeams(ch.id); // o processo da voz pode ter reiniciado
            if (d.fast) { sfu = await sfuPrepare(ch.id, uid, sfu, d); if (voice.get(ch.id)?.get(uid) !== st) return; }
            send(ws, 'VOICE_JOINED', { channel_id: ch.id, peers, sfu });
          }).catch(e => { console.error('sfu join', e.message); if (voice.get(ch.id)?.get(uid) === st) send(ws, 'SFU_RESET', { channel_id: ch.id, reason: 'join' }); }); // o app tenta de novo (ex.: worker sendo recriado)
          break;
        }
        case 'SFU_REJOIN': { // a conexão de mídia caiu e não voltou (ou o worker morreu): refaz só o SFU, sem sair da sala
          const c = currentVoice(uid), st = c && voice.get(c).get(uid);
          if (!st || st.ws !== ws || String(d.channel_id) !== c) return send(ws, 'SFU_RESET', { channel_id: String(d.channel_id || ''), reason: 'not_in_room', gone: true });
          if (natives.has(uid)) endNative(uid, 'replaced'); // o app recomeça a transmissão nativa sozinho no sfuStart
          sfuLeave(c, uid);
          sfuJoin(c, uid, sfuNotify(c, uid)).then(async sfu => {
            if (voice.get(c)?.get(uid) !== st) return sfuLeave(c, uid);
            // o par do SFU é novo: o mudo/surdo da moderação (e a falta de "Falar") vale de novo. Sem isto, refazer a mídia
            // devolvia a voz a quem foi mutado
            if (st.modMute || st.modDeaf || st.noSpeak) sfuModerate(c, uid, { mute: st.modMute || st.noSpeak, deaf: st.modDeaf });
            if (Object.keys(teamsOfRoom(c)).length) syncTeams(c); // idem os times
            if (d.fast) { sfu = await sfuPrepare(c, uid, sfu, d); if (voice.get(c)?.get(uid) !== st) return; }
            send(ws, 'VOICE_JOINED', { channel_id: c, peers: [...voice.get(c).keys()].filter(x => x !== uid), sfu, rejoin: true });
          }).catch(e => { console.error('sfu rejoin', e.message); if (voice.get(c)?.get(uid) === st) send(ws, 'SFU_RESET', { channel_id: c, reason: 'rejoin_failed' }); });
          break;
        }
        case 'SFU_MIGRATED': { // troca da voz: o app desta pessoa já recebe e manda tudo pela voz nova (migrateRoom)
          const c = currentVoice(uid), m = c && migs.get(c);
          if (m && String(d.v) === m.to && voice.get(c).get(uid)?.ws === ws) m.acked.add(uid);
          break;
        }
        case 'SFU': { // sinalização do SFU: requisição/resposta
          const c = currentVoice(uid), rid = d.rid;
          if (!c || voice.get(c).get(uid).ws !== ws) return send(ws, 'SFU_RES', { rid, error: 'fora da sala' });
          { const me = voice.get(c).get(uid); // sem a permissão Vídeo da sala: nada de câmera nem tela
            if (me.noVideo && (d.op === 'native_start' || (d.op === 'produce' && String(d.source) !== 'mic'))) { send(ws, 'SFU_RES', { rid, error: 'Você não tem permissão de vídeo nesta sala (câmera e transmissão de tela)' }); break; } }
          if (d.op === 'native_start') { // transmissão a 120 fps pelo programa nativo do app desktop (só o vídeo; áudio segue pelo WebRTC)
            startNative(uid, c, true, Math.max(1, Math.min(3, d.layers | 0 || 1)), d.v != null ? String(d.v) : undefined).then(n => send(ws, 'SFU_RES', { rid, data: nativeOut(n, null) }), e => send(ws, 'SFU_RES', { rid, error: e.message }));
            break;
          }
          if (d.op === 'native_stop') { if (!d.producer_id || natives.get(uid)?.producer.id === String(d.producer_id)) endNative(uid, 'stopped'); send(ws, 'SFU_RES', { rid, data: {} }); break; }
          sfuRequest(c, uid, String(d.op), d).then(data => send(ws, 'SFU_RES', { rid, data }), e => send(ws, 'SFU_RES', { rid, error: e.message }));
          break;
        }
        case 'MUSIC': { // bot de música: tocar, pular, pausar, remover da fila, tirar da chamada
          const c = currentVoice(uid); if (!c) return;
          musicHandle(uid, c, d).then(data => send(ws, 'MUSIC_RES', { rid: d.rid, data }), e => send(ws, 'MUSIC_RES', { rid: d.rid, error: e.message }));
          break;
        }
        case 'WATCH': { // Watch Together: comandos, relatórios do player e relógio comum (server/watch.js)
          const c = currentVoice(uid);
          if (d.op === 'clock') { send(ws, 'WATCH_RES', { rid: d.rid, data: { t: Date.now(), t0: d.t0 } }); break; }
          if (!c || voice.get(c).get(uid).ws !== ws) { if (d.rid) send(ws, 'WATCH_RES', { rid: d.rid, error: 'Entre na chamada para usar o Watch Together', code: 'not_in_room' }); break; }
          watch.handle(uid, c, d).then(data => { if (d.rid) send(ws, 'WATCH_RES', { rid: d.rid, data }); }, e => { if (d.rid) send(ws, 'WATCH_RES', { rid: d.rid, error: e.message, code: e.code }); });
          break;
        }
        case 'SOUNDBOARD': { // toca um som para todos na sala de voz
          const c = currentVoice(uid); if (!c) return;
          const url = String(d.url || ''); if (!url.startsWith('/files/')) return;
          { const r = sbLimit.hit(uid); if (!r.ok) { if (r.fresh) send(ws, 'SOUNDBOARD_LIMIT', { until: r.until, secs: r.secs, strikes: r.strikes }); return; } } // rajada livre, castigo que cresce (server/sblimit.js)
          const msg = { user_id: uid, channel_id: c, url, volume: Math.max(1, Math.min(200, +d.volume || 100)), name: clean(d.name, 32), emoji: clean(d.emoji, 16) };
          const me = voice.get(c).get(uid);
          for (const [, st] of voice.get(c)) if (!otherTeam(me, st)) send(st.ws, 'SOUNDBOARD', msg); // o outro time não ouve
          break;
        }
        case 'STREAM_WATCH': { // quem assiste à transmissão de quem
          const c = currentVoice(uid); if (!c) return;
          const target = String(d.target || ''), room = voice.get(c);
          if (target === uid || !room.get(target)?.screen) return;
          if (d.watching && otherTeam(room.get(uid), room.get(target))) return; // do outro time: a transmissão não chega
          const k = c + ':' + target, set = watchers.get(k) || new Set();
          if (d.watching) set.add(uid); else set.delete(uid);
          if (set.size) watchers.set(k, set); else watchers.delete(k);
          pushViewers(c, target);
          break;
        }
        case 'PERF_HOST_ASK': case 'PERF_HOST': { // painel Desempenho de quem assiste: pede (ASK) e manda o resumo do envio de quem transmite
          const c = currentVoice(uid); if (!c) return;
          const room = voice.get(c), other = String(d.to || '');
          if (other === uid || !room.has(other) || room.get(uid).ws !== ws) return; // os dois na mesma sala, deste aparelho
          if (msg.t === 'PERF_HOST_ASK') { if (room.get(other).screen && !otherTeam(room.get(uid), room.get(other))) send(room.get(other).ws, 'PERF_HOST_ASK', { from: uid }); break; }
          const h = room.get(uid).screen ? flatInfo(d.h) : null; // só quem está transmitindo manda
          if (h) send(room.get(other).ws, 'PERF_HOST', { from: uid, h });
          break;
        }
        case 'ROOM_ACT': { // abre/fecha a lousa ou o editor de código para a sala toda
          const c = currentVoice(uid); if (!c) return;
          const a = actOf(c), on = !!d.on;
          if (d.act === 'wb') { a.wb = on; if (!on) delete a.boards.wb; }
          else if (d.act === 'code') a.code = on ? (a.code || { text: '', lang: 'javascript' }) : null;
          else if (d.act === 'rpg') { // a campanha fica no banco: fechar só tira a mesa da tela
            if (!on && a.rpg && !rpg.canClose(c, uid, roomIds(c))) return send(ws, 'RPG_ERR', { error: 'Só o mestre fecha a mesa' });
            if (on && !a.rpg) rpg.open(c, uid, roomIds(c));
            a.rpg = on;
          } else return;
          roomSend(c, 'ROOM_STATE', actState(c));
          if (d.act === 'rpg') { pushRpg(c); const ch = get('SELECT * FROM channels WHERE id=?', c); if (ch) for (const [id, st] of voice.get(c) || []) if (!st.bot) dispatch(channelAudience(ch), 'VOICE_STATE', { ...vsObj(c, id, st), guild_id: ch.guild_id }); } // quem vê a lista de voz fica sabendo da mesa
          break;
        }
        case 'ROOM_LOBBY': { // "Times e fila" (server/lobby.js): qualquer um da call mexe
          const c = currentVoice(uid); if (!c) return;
          const chx = get('SELECT guild_id FROM channels WHERE id=?', c), members = [...voice.get(c).entries()].sort((x, y) => x[1].at - y[1].at).map(([id]) => id).filter(id => !isBotUser(id));
          const r = lobby.op(actOf(c), { uid, members, scope: chx?.guild_id || c, channel: c }, d || {});
          if (r === 'full' || r === 'few') send(ws, 'ROOM_LOBBY_ERR', { code: r });
          else if (r) roomSend(c, 'ROOM_STATE', actState(c));
          break;
        }
        case 'ROOM_SPOTLIGHT': { // destaca uma transmissão/câmera para a sala toda (quem quiser acompanha); d.key = 's:<uid>' | 'c:<uid>' | null
          const c = currentVoice(uid); if (!c) return;
          const a = actOf(c), key = d.key == null ? null : String(d.key);
          if (key !== null) { const m = /^([sc]):(.+)$/.exec(key), st = m && voice.get(c).get(m[2]); if (!st || (m[1] === 's' ? !st.screen : !st.video)) return; }
          if (ws.lastSpot && Date.now() - ws.lastSpot < 500) return; ws.lastSpot = Date.now();
          a.spot = key; a.spotBy = key ? uid : null;
          roomSend(c, 'ROOM_STATE', actState(c));
          break;
        }
        case 'ROOM_DRAW': { // traços da lousa / anotações sobre uma transmissão
          const c = currentVoice(uid); if (!c) return;
          const board = String(d.board || ''); if (!BOARD_OK(board)) return;
          const a = actOf(c); if (board === 'wb' && !a.wb) return;
          const list = a.boards[board] || (a.boards[board] = []); let out = null, ids;
          if (d.op === 'clear') { a.boards[board] = []; }
          else if (d.op === 'erase' && Array.isArray(d.ids)) { const gone = new Set(d.ids.slice(0, 200).map(x => String(x).slice(0, 40))); ids = [...gone]; a.boards[board] = list.filter(s => !gone.has(s.id)); }
          else if (d.op === 'undo') { const i = list.findLastIndex(s => s.uid === uid); if (i >= 0) list.splice(i, 1); }
          else if (d.op === 'stroke' && d.stroke && Array.isArray(d.stroke.pts)) {
            const id = String(d.stroke.id || '').slice(0, 40), pts = d.stroke.pts.slice(0, 200).filter(p => Array.isArray(p) && isFinite(p[0]) && isFinite(p[1])).map(p => [Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4]);
            let s = list.find(x => x.id === id && x.uid === uid);
            if (!s) { s = { id, uid, color: /^#[0-9a-f]{6}$/i.test(d.stroke.color) ? d.stroke.color : '#ffffff', w: Math.max(1, Math.min(40, +d.stroke.w || 4)), pts: [] }; list.push(s); if (list.length > 400) list.shift(); }
            if (s.pts.length < 4000) s.pts.push(...pts);
            out = { id, color: s.color, w: s.w, pts };
          } else return;
          roomSend(c, 'ROOM_DRAW', { channel_id: c, board, op: d.op, stroke: out, ids, user_id: uid }, uid);
          break;
        }
        case 'RPG': { // Mesa de RPG (server/rpg.js): dados, fichas, inimigos, combate
          const c = currentVoice(uid); if (!c || !acts.get(c)?.rpg) return send(ws, 'RPG_ERR', { error: 'Abra a Mesa de RPG na chamada primeiro' });
          const r = rpg.op(c, uid, d || {}, roomIds(c));
          if (r.error) send(ws, 'RPG_ERR', { error: r.error }); else { pushRpg(c); for (const p of r.posts || []) rpgPost(c, p); }
          break;
        }
        case 'ROOM_CODE': {
          const c = currentVoice(uid); if (!c) return;
          const a = actOf(c); if (!a.code) return;
          a.code = { text: String(d.text ?? '').slice(0, 200000), lang: String(d.lang || 'javascript').slice(0, 20) };
          roomSend(c, 'ROOM_CODE', { channel_id: c, ...a.code, user_id: uid }, uid);
          break;
        }
        case 'ACTIVITY_LOCAL': { // jogo aberto no PC, detectado pelo app desktop: { game: { id, title, icon?: PNG base64, steam?: appid } | null }
          // trocas seguidas (anticheat ou launcher abrindo o jogo) valem na hora; passando do limite (WS_RATE), a última fica guardada.
          // Antes o que chegava menos de 3 s depois da anterior se perdia: ficava o jogo antigo, e o novo sem o ícone até fechar
          const gid = String(d.game?.id || '').toLowerCase().replace(/[^a-z0-9._ -]/g, '').trim().slice(0, 60), title = clean(d.game?.title, 80);
          if (!gid || !title) { ws.localGame = null; ws.localIcon = null; activity.reportLocal(uid, null); break; }
          // o ícone vem só na primeira vez (por conexão e jogo); depois vale o que já foi mandado
          const steam = /^\d{1,10}$/.test(String(d.game.steam || '')) ? String(d.game.steam) : null;
          // anticheat (Easy Anti-Cheat, BattlEye) ou Java abrindo o jogo: o ícone do executável é o deles, não o do jogo
          const wrapper = WRAPPER_EXE.test(gid), known = knownGame({ id: gid, title, steam });
          let icon = d.game.icon ? saveGameIcon(d.game.icon) : (ws.localGame === gid ? ws.localIcon : null);
          if (wrapper) icon = null;
          ws.localGame = gid; ws.localIcon = icon;
          if (icon) run('UPDATE game_icons SET used_at=? WHERE hash=?', Date.now(), icon);
          // o nome certo e a arte: catálogo (Valorant, LoL, Minecraft…), o nome da loja da Steam pelo número do jogo, ou
          // o jogo procurado pelo nome na Steam (EA app, Battle.net, Epic: The Sims 4). O título da janela pode ser um
          // aviso ("GPU drivers are out of date") ou o nome interno do motor ("Pagoda").
          const report = (r) => { if (ws.localGame !== gid) return; const k = r.known || known?.key; activity.reportLocal(uid, { id: wrapper ? (k || (r.steam ? 'steam-' + r.steam : gid)) : gid, title: r.title, icon, steam: r.steam || null, ...(k ? { known: k } : {}) }); };
          const key = gid + '|' + title + '|' + (steam || ''), done = localNames.get(key);
          if (done) { report(done); break; }
          // espera até 5 s pela loja; se demorar, publica o que tem e corrige sozinho quando a resposta chegar
          let sent = false;
          const timer = setTimeout(() => { sent = true; report({ title: known?.title || title, steam: steam || known?.steam || null }); }, 5000);
          resolveLocalGame(title, steam, known).then(r => { localNames.set(key, r); if (localNames.size > 2000) localNames.delete(localNames.keys().next().value); clearTimeout(timer); if (!sent || r.title !== title || r.steam !== steam) report(r); });
          break;
        }
        // conexão nova depois de uma queda: continua a mesma sessão de voz (ver holdVoice), sem sair nem entrar para ninguém
        case 'VOICE_RESUME': {
          const c = currentVoice(uid), st = c && voice.get(c).get(uid), want = String(d?.channel_id || '');
          // outra conexão viva (outro aparelho) está com a sala: não toma o lugar dela
          if (!st || c !== want || (st.ws !== ws && st.ws.readyState === 1)) { send(ws, 'VOICE_RESUMED', { channel_id: want, ok: false }); break; }
          clearTimeout(st.dropT); st.dropT = null; st.ws = ws;
          send(ws, 'VOICE_RESUMED', { channel_id: c, ok: true });
          // bot de música e "assistir junto" (podem ter vindo do app anterior, reiniciado pelo deploy): estado atual para quem voltou
          musicOnJoin(c, ws); watch.onVoiceJoin(uid, c);
          remote.resync(uid); // jogar junto / controle: o app perdeu o estado das sessões na queda
          send(ws, 'READY_CHECK', ready.state(c, READY_RESULT_MS) || { channel_id: c, none: true }); // "Todo mundo pronto?": o fim pode ter chegado na queda
          break;
        }
        case 'VOICE_LEAVE': { const c = currentVoice(uid); if (c) leaveVoice(uid, c); break; }
        case 'VOICE_STATE': {
          const c = currentVoice(uid); if (!c) return;
          const st = voice.get(c).get(uid), before = JSON.stringify(vsObj(c, uid, st));
          for (const k of ['mute', 'deaf', 'video', 'screen', 'mirror', 'clips', 'noclip']) if (typeof d[k] === 'boolean') st[k] = d[k]; if (st.noVideo) st.video = st.screen = false;
          if (typeof d.prio === 'boolean') { const chv = get('SELECT * FROM channels WHERE id=?', c); st.prio = d.prio && !!chv && vrooms.canPriority(chv, uid); }
          if (d.screenTitle !== undefined) st.screenTitle = st.screen && typeof d.screenTitle === 'string' ? clean(d.screenTitle, 80) || null : null; // nome do jogo transmitido
          if (!st.screen) st.screenTitle = null;
          st.screenNote = st.screen && ['min', 'closed', 'away'].includes(d.screenNote) ? d.screenNote : null; // janela transmitida minimizada/fechada/jogo fora da tela (aviso para quem assiste)
          // efeito de voz: só nomes conhecidos e no máximo 1 troca a cada 0,5 s (quem ouve aplica; ver public/voicefx.js)
          if (d.fx !== undefined && Date.now() - (st.fxAt || 0) > 500) { const fx = VOICE_FX.has(d.fx) ? d.fx : null; if (fx !== (st.fx || null)) { st.fx = fx; st.fxAt = Date.now(); } }
          if (!st.screen && acts.get(c)?.boards['s:' + uid]) { delete acts.get(c).boards['s:' + uid]; roomSend(c, 'ROOM_DRAW', { channel_id: c, board: 's:' + uid, op: 'clear', user_id: uid }); }
          { const a = acts.get(c); if (a?.spot && (!st.screen && a.spot === 's:' + uid || !st.video && a.spot === 'c:' + uid)) { a.spot = a.spotBy = null; roomSend(c, 'ROOM_STATE', actState(c)); } }
          if (!st.screen && watchers.has(c + ':' + uid)) { watchers.delete(c + ':' + uid); pushViewers(c, uid); }
          if (!st.screen) remote.onScreenOff(uid); // parou de transmitir: controle remoto acaba
          if (JSON.stringify(vsObj(c, uid, st)) === before) break; // nada mudou: não manda para o servidor inteiro
          const ch = get('SELECT * FROM channels WHERE id=?', c);
          dispatch(channelAudience(ch), 'VOICE_STATE', { ...vsObj(c, uid, st), guild_id: ch.guild_id });
          break;
        }
        case 'VOICE_NET': { // sinal de internet de quem está na chamada (public/netsig.js), medido pelo próprio app a cada 5 s
          // Regra do usuário: o admin do servidor vê o de todos o tempo todo; os outros só veem quem está com conexão ruim
          // (e a volta ao normal, para apagar o aviso). Só vai para quem está na mesma chamada.
          const c = currentVoice(uid), st = c && voice.get(c)?.get(uid); if (!st || st.ws !== ws) break;
          const ms = Number.isFinite(d.ms) && d.ms >= 0 && d.ms < 60000 ? Math.round(d.ms) : null; if (ms == null) break;
          const bad = ms >= NET_BAD_MS, was = !!st.netBad; st.netBad = bad;
          const ch = get('SELECT guild_id FROM channels WHERE id=?', c), msg = { channel_id: c, user_id: uid, ms, bad };
          for (const [id, o] of voice.get(c)) if (bad || was || (ch?.guild_id && netAdmin(ch.guild_id, id))) send(o.ws, 'VOICE_NET', msg);
          break;
        }
        case 'READY_CHECK': { // "Todo mundo pronto?" (server/readycheck.js): só quem está na chamada, por esta conexão
          const c = currentVoice(uid), st = c && voice.get(c).get(uid);
          const r = !st || st.ws !== ws ? 'notin' : ready.op(c, uid, d || {});
          if (r) send(ws, 'READY_CHECK_ERR', { code: r });
          break;
        }
        case 'VOICE_TEAM': { // times da sala: { set: { uid: 'blue' | 'red' | null } } muda quem estiver nele; { clear: true } desfaz todos
          const c = currentVoice(uid), me = c && voice.get(c).get(uid);
          if (!me || me.ws !== ws) break;
          const ch = get('SELECT * FROM channels WHERE id=?', c), room = voice.get(c);
          const want = new Map();
          if (d.clear) { for (const [id, s] of room) if (s.team) want.set(id, null); }
          else if (d.set && typeof d.set === 'object') for (const [id, t] of Object.entries(d.set).slice(0, 100)) { const s = room.get(id); if (s && !s.bot) want.set(id, TEAMS.includes(t) ? t : null); }
          if ([...want.values()].some(Boolean) && (!sfuEnabled() || !ch?.guild_id)) { send(ws, 'VOICE_TEAM_ERR', { reason: 'Times só funcionam nas salas de servidor' }); break; }
          const changed = [];
          for (const [id, t] of want) { const s = room.get(id); if ((s.team || null) !== t) { s.team = t; changed.push(id); } }
          if (!changed.length) break;
          syncTeams(c);
          // quem estava assistindo a transmissão de alguém que ficou no outro time para de contar como espectador
          for (const [k, set] of watchers) {
            if (!k.startsWith(c + ':')) continue;
            const target = k.slice(c.length + 1); let gone = false;
            for (const w of [...set]) if (otherTeam(room.get(w), room.get(target))) { set.delete(w); gone = true; }
            if (!set.size) watchers.delete(k);
            if (gone) pushViewers(c, target);
          }
          for (const id of changed) {
            dispatch(channelAudience(ch), 'VOICE_STATE', { ...vsObj(c, id, room.get(id)), guild_id: ch.guild_id });
            if (id !== uid) send(room.get(id).ws, 'VOICE_TEAM_SET', { channel_id: c, by: uid, team: room.get(id).team || null });
          }
          break;
        }
        case 'REMOTE_REQUEST': case 'REMOTE_ANSWER': case 'REMOTE_INPUT': case 'REMOTE_STOP': case 'REMOTE_PERMS': case 'REMOTE_INVITE': case 'REMOTE_JOIN': case 'REMOTE_PING': case 'REMOTE_PONG': case 'REMOTE_DC': {
          const c = currentVoice(uid);
          if (msg.t !== 'REMOTE_STOP' && (!c || voice.get(c).get(uid).ws !== ws)) { if (!['REMOTE_INPUT', 'REMOTE_PING', 'REMOTE_PONG', 'REMOTE_DC'].includes(msg.t)) send(ws, 'REMOTE_ERROR', { error: 'Entre na sala de voz neste aparelho' }); break; }
          const perms = { mouse: d.mouse === true, keyboard: d.keyboard === true, gamepad: d.gamepad === true };
          const r = msg.t === 'REMOTE_REQUEST' ? remote.request(uid, String(d.to || ''), d.kind === 'pad' || d.kind === 'play' ? d.kind : 'control')
            : msg.t === 'REMOTE_ANSWER' ? remote.answer(uid, d.id, { accept: d.accept === true, ...perms, capable: d.capable !== false, rel: d.rel === true })
            : msg.t === 'REMOTE_INPUT' ? remote.input(uid, d.id, d.ev)
            : msg.t === 'REMOTE_PERMS' ? remote.setPerms(uid, d.id, perms)
            : msg.t === 'REMOTE_INVITE' ? remote.invite(uid, String(d.to || ''), { ...perms, rel: d.rel === true })
            : msg.t === 'REMOTE_JOIN' ? remote.joinInvite(uid, d.id, d.accept === true)
            : msg.t === 'REMOTE_DC' ? remote.dc(uid, d.id, d)
            : msg.t === 'REMOTE_PING' || msg.t === 'REMOTE_PONG' ? remote.echo(uid, d.id, msg.t === 'REMOTE_PONG' ? 'pong' : 'ping', d)
            : remote.stop(uid, d.id, d.reason === 'panic' ? 'panic' : 'stopped');
          if (r.error) send(ws, 'REMOTE_ERROR', { error: r.error });
          break;
        }
        case 'VOICE_SIGNAL': { // retransmite SDP/ICE apenas entre membros da mesma sala
          const c = currentVoice(uid); if (!c) return;
          const target = voice.get(c).get(String(d.to));
          if (target) send(target.ws, 'VOICE_SIGNAL', { from: uid, data: d.data });
          break;
        }
      }
    } catch (e) { console.error('ws', e); }
  };
  ws.on('close', (code, reason) => {
    clearTimeout(ws.laterT);
    const set = conns.get(uid); set?.delete(ws); legacyConns.delete(ws); if (ws.view) setView(ws, null);
    const c = currentVoice(uid);
    const vst = c && voice.get(c).get(uid);
    if (vst && vst.ws === ws && code === 4000) leaveVoice(uid, c, 'drop'); // a página fechou (app fechado, aba fechada, F5): sai na hora
    else if (vst && vst.ws === ws && code === 4002) leaveVoice(uid, c, 'reload'); // recarregando para a versão nova: volta sozinha em segundos (os outros não ouvem sair/entrar)
    else if (vst && vst.ws === ws) {
      holdVoice(uid, c, vst);
      // por que caiu (para achar quedas que se repetem): código do fechamento, quem fechou e há quanto tempo estava aberta
      console.log(`[voz] conexão de quem está em chamada caiu: código ${code}${ws.lcWhy ? ', ' + ws.lcWhy : ''}${reason?.length ? ', motivo ' + String(reason).slice(0, 80) : ''}; aberta havia ${Math.round((Date.now() - ws.t0) / 1000)} s; aguardando ${VOICE_GRACE_MS / 1000} s pela volta`);
    }
    if (set && !set.size) { conns.delete(uid); broadcastStatus(uid); social.onDisconnect(uid); }
    else { if (ws.active) pushDevices(uid); pushPlatforms(uid); }
    if (ws.localGame && ![...(set || [])].some(o => o.localGame)) activity.clearLocal(uid); // o app desktop que informava o jogo fechou
  });
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.lcWhy ||= 'o aparelho não respondeu ao ping do servidor em 30 s'; ws.terminate(); continue; } ws.alive = false; ws.ping(); } }, 30000);

// HTTPS com certificado autoassinado (necessário para microfone/câmera/tela fora de localhost)
function loadTls() {
  const keyP = process.env.TLS_KEY || path.join(DATA_DIR, 'key.pem'), certP = process.env.TLS_CERT || path.join(DATA_DIR, 'cert.pem');
  if (!fs.existsSync(keyP) || !fs.existsSync(certP)) {
    const ips = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4').map(i => `IP:${i.address}`);
    const san = ['DNS:localhost', `DNS:${os.hostname()}`, ...ips, ...(process.env.TLS_SAN ? process.env.TLS_SAN.split(',') : [])].join(',');
    // No Windows o openssl costuma não estar no PATH; tenta também o que acompanha o Git
    const gitDirs = ['C:\\Program Files\\Git', 'C:\\Program Files (x86)\\Git'];
    const bins = ['openssl', ...(process.platform === 'win32' ? gitDirs.flatMap(d => [`${d}\\usr\\bin\\openssl.exe`, `${d}\\mingw64\\bin\\openssl.exe`]) : [])];
    let done = false;
    for (const bin of bins) {
      if (bin !== 'openssl' && !fs.existsSync(bin)) continue;
      try {
        execFileSync(bin, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyP, '-out', certP, '-days', '3650', '-subj', '/CN=Resenha', '-addext', `subjectAltName=${san}`], { windowsHide: true, stdio: 'ignore' });
        console.log('  Certificado HTTPS autoassinado gerado em', DATA_DIR);
        done = true; break;
      } catch { /* tenta o próximo */ }
    }
    if (!done) { console.log('  (openssl não encontrado: HTTPS desativado. Instale openssl ou forneça TLS_KEY/TLS_CERT)'); return null; }
  }
  return { key: fs.readFileSync(keyP), cert: fs.readFileSync(certP) };
}

// ---- app reiniciado com a voz num processo próprio (server/voz.js): as chamadas continuaram lá ----
// Retrato do estado de cada pessoa nas salas (mudo, tela, cargos, desde quando…), mandado ao processo da voz a cada 3 s
// quando muda e no encerramento. Quando o app volta, refaz as salas com ele; cada pessoa fica "segurando o lugar" até o
// app dela retomar a sessão (VOICE_RESUME) ou VOICE_RESTORE_GRACE_MS passar (aí sai, como uma queda).
const DEAD_WS = { readyState: 3, send() { }, close() { }, terminate() { } };
const RESTORE_GRACE_MS = +process.env.VOICE_RESTORE_GRACE_MS || 60000;
function voiceSnapshot() {
  const rooms = {};
  for (const [cid, room] of voice) {
    const peers = {};
    for (const [uid, st] of room) {
      const o = {};
      for (const [k, v] of Object.entries(st)) { if (k === 'ws' || k === 'dropT' || typeof v === 'function') continue; try { JSON.stringify(v); o[k] = v; } catch { } }
      peers[uid] = o;
    }
    rooms[cid] = { start: roomStart.get(cid) || 0, peers };
  }
  return { rooms };
}
// antes de retomar as salas (restoreVoice), o retrato estaria vazio e apagaria na voz o do app anterior
let voiceRestored = false;
if (sfuSplit) {
  let lastSnap = '';
  // mesmo sem mudança, um retrato a cada 20 s: o processo de voz só limpa quem sobrou na sala com um retrato recente (< 30 s),
  // e numa chamada parada o retrato envelhecia e a limpeza nunca rodava
  let snapAt = 0;
  setInterval(() => { if (!voiceRestored) return; const s = voiceSnapshot(), k = JSON.stringify(s); if (k === lastSnap && Date.now() - snapAt < 20e3) return; lastSnap = k; snapAt = Date.now(); sfuSnapshot(s).catch(() => { lastSnap = ''; }); }, 3000).unref();
}
// Bot de música e "assistir junto" vivem no app: no reinício só do app (deploy de server/) eles vão para este arquivo no
// encerramento e o app novo continua do mesmo ponto (posição da música e do vídeo). Só vale se for recente (< 2 min) e a
// sala ainda tiver gente (depois da troca do container as salas começam vazias e ele é ignorado).
const RESUME_FILE = path.join(DATA_DIR, 'sessoes-retomar.json');
function readResume() {
  try { const j = JSON.parse(fs.readFileSync(RESUME_FILE, 'utf8')); fs.rmSync(RESUME_FILE, { force: true }); return Date.now() - (j.t || 0) < 120e3 ? j : null; } catch { return null; }
}
async function restoreVoice() {
  if (!sfuSplit) return;
  const resume = readResume(), keepBot = new Set((resume?.music || []).map(x => x.channelId + '|' + x.botId));
  const s = await sfuRestore().catch((e) => { console.log('  Voz: não consegui pegar o estado das salas:', e.message); return null; });
  if (!s) return;
  let n = 0;
  for (const { cid, peers, v } of s.rooms || []) {
    const ch = get('SELECT * FROM channels WHERE id=?', cid), saved = s.snap?.rooms?.[cid];
    for (const uid of peers) {
      const meta = saved?.peers?.[uid];
      // bot de música (para junto com o app), sala apagada ou conta que não existe: sai da sala lá também
      // bot de música que vai continuar (resume): volta para a sala como estava; quem cuida dele é o server/music.js
      if (ch && meta?.bot && keepBot.has(cid + '|' + uid)) {
        if (!voice.has(cid)) { voice.set(cid, new Map()); roomStart.set(cid, saved?.start || Date.now()); }
        voice.get(cid).set(uid, { mute: false, deaf: false, video: false, screen: false, ...meta, ws: DEAD_WS }); continue;
      }
      if (!ch || meta?.bot || String(uid).startsWith('bot_') || !get('SELECT id FROM users WHERE id=?', uid)) { sfuLeaveOn(v, cid, uid); continue; }
      if (voice.get(cid)?.has(uid)) { sfuAdopt(cid, uid, sfuNotify(cid, uid), v); continue; } // a mesma pessoa nas duas vozes (troca pela metade)
      if (!voice.has(cid)) { voice.set(cid, new Map()); roomStart.set(cid, saved?.start || Date.now()); }
      const st = { mute: false, deaf: false, video: false, screen: false, ...meta, ...voicePermsOf(ch, uid), ws: DEAD_WS, at: meta?.at || Date.now() };
      voice.get(cid).set(uid, st);
      sfuAdopt(cid, uid, sfuNotify(cid, uid), v);
      holdVoice(uid, cid, st, RESTORE_GRACE_MS); n++;
    }
  }
  for (const nh of s.natives || []) { if (voice.get(nh.cid)?.has(nh.uid)) adoptNative(nh.uid, nh); else nh.close(); }
  if (n) console.log(`  Voz: ${n} pessoa(s) continuam nas chamadas depois do reinício do app; cada app retoma a própria sessão`);
  if (resume) {
    try { watch.resumeAll((resume.watch || []).filter(x => voice.get(x.cid)?.size)); } catch (e) { console.log('  assistir junto: não voltou', e.message); }
    await musicResumeAll(resume.music).catch((e) => console.log('  música: não voltou', e.message));
  }
}

await startSfu();
await restoreVoice();
voiceRestored = true;
// salas que ficaram numa voz velha (o app reiniciou no meio de uma troca): passam para a atual
for (const cid of sfuStaleRooms()) migrateRoom(cid).catch((e) => console.log('  Voz: troca da sala falhou', e.message));
activity.start();
refreshCf(); // TURN da Cloudflare (server/turn.js): credenciais prontas antes do primeiro READY
listenAll();
function listenAll() {
escutar(server, PORT, HOST, () => {
  console.log(`\n  Resenha rodando`);
  const tls = process.env.HTTPS === '0' ? null : loadTls();
  const addrs = Object.entries(os.networkInterfaces()).flatMap(([n, l]) => (l || []).filter(i => i.family === 'IPv4' && !i.internal).map(i => [n, i.address]));
  for (const [n, a] of addrs) console.log(`   http://${a}:${PORT}   (${n})`);
  if (tls) {
    const hs = https.createServer(tls, app); listening.push(hs);
    hs.on('upgrade', onUpgrade);
    escutar(hs, HTTPS_PORT, HOST, () => {
      console.log('   --- HTTPS (use este para voz/vídeo/tela; aceite o aviso do certificado) ---');
      for (const [n, a] of addrs) console.log(`   https://${a}:${HTTPS_PORT}   (${n})`);
      console.log('');
    });
    hs.on('error', (e) => console.error('HTTPS erro:', e.message));
    // VPN e rede de casa com o IP de quem acessa (server/vpnproxy.js -> porta interna; server/clientip.js)
    if (Number(process.env.VPN_PROXY_PORT || 0) > 0) listening.push(startVpnProxyIn({ port: Number(process.env.VPN_PROXY_PORT), host: HOST, httpsPort: HTTPS_PORT, escutar }));
  }
  // porta interna só do Cloudflare Tunnel (TUNNEL_PORT; deploy/servidor.sh: rede Docker privada, porta não publicada):
  // só nas conexões que chegam por ela vale o IP de quem acessa mandado pelo Cloudflare (server/clientip.js)
  const TUNNEL_PORT = Number(process.env.TUNNEL_PORT || 0);
  if (TUNNEL_PORT > 0) {
    const ts = http.createServer(app); listening.push(ts);
    ts.on('upgrade', onUpgrade);
    ts.on('error', (e) => console.error('porta do túnel erro:', e.message));
    escutar(ts, TUNNEL_PORT, HOST, () => console.log(`   porta interna do Cloudflare Tunnel: ${TUNNEL_PORT}`));
  }
  soltarSobras();
  if (SWAP) process.send({ lc: 'no-ar' }); // server/supervisor.js: a troca terminou
  // ensaio do código novo (server/supervisor.js, num banco vazio à parte): subiu até aqui, então pode trocar
  if (process.env.LC_ENSAIO === '1') { process.send?.({ lc: 'ensaio-ok' }); setTimeout(() => process.exit(0), 50); }
});
}

// Encerramento: o mediasoup registra os próprios ouvintes de SIGTERM/SIGINT (só fecha o worker), o que desliga
// a saída padrão do Node; sem isto o processo continuaria de pé e o `docker stop` esperaria 10 s até matar à força.
let stopping = false;
function shutdown(sig) {
  if (stopping) return; stopping = true;
  console.log(`  ${sig} recebido: encerrando`);
  setTimeout(() => process.exit(0), 3000).unref(); // não espera conexões presas
  // voz num processo próprio: bot de música e "assistir junto" continuam no app novo (readResume); sem ele, acabam
  if (sfuSplit) { try { const music = musicSaveAll(), w = watch.saveAll(); if (music.length || w.length) fs.writeFileSync(RESUME_FILE, JSON.stringify({ t: Date.now(), music, watch: w })); } catch (e) { console.log('  sessões para continuar:', e.message); } }
  try { musicStopAll(); } catch { }
  try { watch.stopAll(); } catch { }
  try { activity.stop(); } catch { }
  try { rpg.flush(); } catch { } // mesas de RPG com ações ainda não gravadas (server/rpg.js grava com 2 s de atraso)
  try { voiceSessions.stop(); } catch { } // o tempo de quem está em chamada fica gravado (a sessão continua no app novo)
  // avisa antes de fechar: o app mostra "Servidor atualizando, volta em segundos" em vez de "Conexão perdida"
  // (código 1012 = reinício do serviço; o aviso vai junto para clientes que não leem o código)
  for (const c of wss.clients) try { c.send(JSON.stringify({ t: 'SERVER_RESTART', d: {} })); c.close(1012, 'Servidor reiniciando'); } catch { }
  try { fs.rmSync(path.join(DATA_DIR, 'em-chamada.json'), { force: true }); } catch { }
  // voz num processo próprio: o retrato final das salas vai para lá (o app novo continua de onde este parou)
  const snapP = sfuSplit ? Promise.race([sfuSnapshot(voiceSnapshot()).catch(() => { }), new Promise(r => setTimeout(r, 800))]) : null;
  server.close(); for (const s of listening) try { s.close(); } catch { }
  fecharPresas(); // portas adotadas na troca sem queda (server/portas.js)
  // espera os avisos saírem (até 0,5 s; antes o processo saía na hora e os apps só viam a conexão cair)
  const t0 = Date.now(), end = async () => { await snapP; closeDb(); process.exit(0); };
  const tick = () => ([...wss.clients].every(c => c.readyState === 3) || Date.now() - t0 > 500 ? end() : setTimeout(tick, 25));
  tick();
}
// Atualização só da interface (public/), sem reiniciar e sem derrubar ninguém: deploy/umbrel.sh troca a pasta e manda
// SIGHUP. A versão nova vai para todas as páginas abertas (UI_VERSION); cada uma recarrega quando não atrapalha
// (public/uiupdate.js). Sem esta linha, SIGHUP encerraria o processo.
process.on('SIGHUP', () => {
  if (!ui) return;
  try {
    if (!ui.reload()) return console.log('  SIGHUP: interface sem mudança');
    console.log(`  Interface atualizada sem reiniciar: versão ${ui.version}`);
    for (const c of wss.clients) send(c, 'UI_VERSION', { v: ui.version });
  } catch (e) { console.log('  SIGHUP: falha ao recarregar a interface', e.message); }
});
// cópias automáticas do banco e checkpoint do WAL (server/backup.js)
// cópia diária também fora do servidor, cifrada (DATA_DIR/offsite.json e offsite.key, server/offsite.js)
startBackups(db, DATA_DIR, { dbProblem, after: offsiteJob(DATA_DIR, { alert: (text) => sendAlert('offsite', text, { every: 6 * 3600e3 }) }) });
process.on('SIGTERM', () => shutdown('SIGTERM'));
if (cluster.isWorker) process.on('message', (m) => { if (m?.lc === 'sair') shutdown('troca'); }); // server/supervisor.js
process.on('SIGINT', () => shutdown('SIGINT'));