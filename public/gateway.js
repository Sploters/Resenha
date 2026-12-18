// Conexão com o servidor (gateway): WebSocket, reconexão, tela de entrar/sair e o tratamento de cada evento (onEvent).
// Guarda o estado da conexão (ws, voice, ready…): só este módulo escreve nele; os outros leem pelo import (valor ao vivo).
import { lobbyChanged } from './lobby.js';
import { onbUpdated } from './onboarding.js';
import { setNewsActions, maybeShowNews, markSeen as markNewsSeen } from './changelog.js';
import { onKindsEvent } from './chkinds.js';
import { onMediaFavs } from './mediafavs.js';
import { onEventUpdate, onEventReminder } from './events.js';
import { onGamesUpdate, onGameDeal, onDealsSeen, loadDeals } from './games.js';
import { reconnectDelay } from './backoff.js';
import { h, icon, inviteText, noteStep } from './util.js';
import { S, wsTicket, isIgnored, api, guild, channelById, mentionText, member, nameOf, shownName, toast, warmEmojis, notify, closeNotifs, quietHere, tabId, notifPolicy, desktop, applyTheme, savePrefs, relite, alertAllowed, prefsDirty, prefsBase, setPrefsBase, mergeRemote, pushPrefsNow, restoreDevicePrefs, resolveDevices, DEVICE_PREF_KEYS, keepLoginDevice, canViewGuild } from './state.js';
import { Voice, prewarmVoice } from './voice.js';
import { playSound, presenceSound, resetPresenceSounds } from './sounds.js';
import { initMusic, onState as musicOnState, onRes as musicOnRes, musicState } from './music.js';
import { onIncoming as sbIncoming, sbLimited, entryPayload } from './soundboard.js';
import { paintTyping as previewTyping, previewMessage } from './chpreview.js';
import { initBoard, boardState, onDraw } from './board.js';
import { initCode, codeSet, codeReset } from './code.js';
import { lazy } from './lazy.js';
import { syncThrottle, startUsageWatch, startPressureWatch } from './lite.js';
import { onRemoteEvent, remoteReconnected } from './remotegate.js';
import { onLfgEvent, onLfgActivity } from './lfg.js';
import { loadIntents, onIntentEvent } from './intents.js';
import { loadBora, onBoraEvent } from './bora.js';
import { loadVoiceWatches, onVoiceWatchEvent } from './voicewatch.js';
import { onCallMessage } from './callbubble.js';
import { onNet } from './netsig.js';
import { loadReminders, onReminderEvent } from './reminders.js';
import { loadScheduled, onScheduledEvent } from './scheduled.js';
import { initCallRating } from './callrate.js';
import { initVrrFix } from './vrrfix.js';
import { reportVideoCaps } from './codecs.js';
import { track, watchClicks, stopTimer, cancelTimer, timing } from './ux.js';
import { arrivalStep } from './chegada.js';
import { onForumEvent, onPostReply } from './forum.js';
// alguém clipou a sua transmissão: aviso com "Ver" (só para clipes postados; os guardados no aparelho não chegam ao servidor)
const clipOfMe = (c) => toast(h('span', { style: { display: 'inline-flex', alignItems: 'center' } }, `${c.author.display_name || 'Alguém'} clipou você`, h('button.btn.grey.sm', { style: { marginLeft: '10px' }, onclick: () => { document.getElementById('toast')?.remove(); clipsMod.call('openClip', c.id); } }, 'Ver')), false, 8000);
import { onWatchEvent } from './watchgate.js';
import { onCallInvite, onCallInviteUpdate, loadPendingInvites } from './callinvite.js';
import { themeText } from './themes.js';
import { setActivities, onActivityUpdate, onIntegrationUpdate, refreshFeedView, onClipStats as onFeedClipStats, pcNoticeCheck } from './activity.js';
import { e2eeLoad, onE2eeKey, decryptDeep, callKey } from './e2ee.js';
import { rumReady } from './rum.js';
import { myDesktopVersion, refreshDesktopVersion, latestDesktop } from './appupdate.js';
import { musicOn } from './botmusic.js';
import { warnOutdated, scanOutdated, outdatedModal } from './appver.js';
import { onUiVersion } from './uiupdate.js';
import { attention, updateTitle, ack, applyUnread, unreadHeld, dropMutedDMs } from './unread.js';
import { openSettings, go, applyRoute, buildShell } from './nav.js';
import { renderRail, joinInvite, joinPublicLink } from './rail.js';
import { renderSide, inMessages, movedNotice, applyChannelOrder } from './side.js';
import { streamEnded } from './livepip.js';
import { onPeek, peekDrop } from './peek.js';
import { newsActions, setCallDropped, checkRejoinOnLoad, joinVoice } from './userbar.js';
import { renderCallBar, renderMain, vcChatHidden } from './mainview.js';
import { catchUp, renderMessages, appendMessage, applyUser, refreshAuthors, msgEl, showUnreadOnReturn } from './chat.js';
import { onSeen, seenSent } from './seen.js';
import { onImported, updateClipEmbeds } from './msgcards.js';
import { seenLoss, noticeFriendLosses, refreshInboxRequests } from './inbox.js';
import { ghostFor, renderTyping, loadDrafts, onDraftEvent } from './composer.js';
import { renderMembers } from './members.js';
import { renderActiveNow } from './home.js';
import { voiceUpdate, renderVoiceUI, hasScreenOf } from './stage.js';
import { syncReplay, replayVolume } from './ouvir15.js';
import { initReadyCheck, onReadyCheck } from './readycheck.js';
import { initVoiceRooms, onRoomDenied, onTeamEvent } from './voicerooms.js';
import { wsPings, wsPing, lastPing } from './ping.js';
import { incomingCall, startGameDetect, migrateClipKey, setupDesktop } from './desktopsetup.js';
import { loadSnap, saveSnap, clearSnap } from './bootcache.js';
import { rememberAccount, forgetAccount, forgetToken, wipeAccountData } from './accounts.js';
import { renderSlowBar } from './slowmode.js';
const rpgMod = lazy('rpg', () => import('./rpg.js')); // carregado só quando usado (lazy.js)
const clipsMod = lazy('clips', () => import('./clipsgallery.js')); // carregado só quando usado (lazy.js)
const filesMod = lazy('files', () => import('./files.js')); // carregado só quando usado (lazy.js)
const nativeTestMod = lazy('nativetest', () => import('./nativetest.js')); // carregado só quando usado (lazy.js)
// tela de entrar: só para quem não está logado
const renderAuth = (...a) => import('./auth.js').then(m => m.renderAuth(...a));
const approveQr = (...a) => import('./auth.js').then(m => m.approveQr(...a));
const qrCodeInUrl = () => { const m = /^\/qr\/([\w-]{20,64})\/?$/.exec(location.pathname); return m ? m[1] : null; };

export let ws, voice, retry = 0, ready = false, pendingInvite = null, offlineSince = 0, restarting = false; // restarting: o servidor avisou que vai reiniciar (atualização)
// live: já chegou o READY de verdade desta página. Com a abertura pela cópia guardada (public/bootcache.js) a tela fica
// pronta (ready) antes; o que precisa da conexão (entrar em chamada, voltar para a chamada) espera whenLive()
export let live = false;
let snapBoot = false, liveRes; const liveP = new Promise(r => { liveRes = r; });
export const whenLive = () => liveP;
// abre a tela com o último READY guardado neste aparelho, se a conexão ainda não respondeu (public/bootcache.js)
export async function bootFromSnapshot() {
  const d = await loadSnap(S.token);
  if (!d || ready || !S.token) return;
  snapBoot = true; d.__snap = true;
  inEvent = true; try { onEvent('READY', d); } catch (err) { console.error('READY (cópia guardada)', err); } finally { inEvent = false; }
}
// link /invite/<código> aberto sem estar logado (boot); room: ?sala=<id> do "Chamar no WhatsApp", aberta depois de entrar
let pendingRoom = null;
// conta criada com um convite que já põe num servidor (public/auth.js guarda o id): o app abre direto nele, na sala de voz
// com mais gente (a pessoa só aperta Entrar para ouvir a turma); sem ninguém em sala, abre o servidor.
// open=false: só esquece o pedido (chegou por um link /invite/, que já abre o servidor dele); se ficasse guardado, puxava
// a pessoa para o servidor do cadastro na próxima reconexão
function signupRoom(open = true) {
  let gid = null; try { gid = sessionStorage.getItem('lc_after_signup'); sessionStorage.removeItem('lc_after_signup'); } catch { return; }
  if (!open) return;
  const g = gid && guild(gid); if (!g) return;
  const n = new Map(); for (const v of S.voice.values()) if (v?.channel_id && !v.bot) n.set(v.channel_id, (n.get(v.channel_id) || 0) + 1);
  const room = (g.channels || []).filter(c => c.type === 2 && n.get(c.id)).sort((a, b) => n.get(b.id) - n.get(a.id))[0];
  setTimeout(() => { go(gid, room?.id); if (room) toast(`A turma está em ${room.name}. Clique em Entrar para falar.`); }, 150);
}
export const setPendingInvite = (code, room) => { pendingInvite = code; pendingRoom = /^\d{1,24}$/.test(room || '') ? room : null; };
export const $ = (s) => document.querySelector(s);
export const gwSend = (t, d) => ws?.readyState === 1 && ws.send(JSON.stringify({ t, d }));
// qual servidor esta tela mostra (null: nenhum, ou janela escondida): o servidor só manda a presença dos membros dele
// para quem está olhando (e manda quem está online ao abrir). Reenviado a cada conexão nova (sentView volta a undefined).
let sentView;
export function syncView() {
  if (!ready || ws?.readyState !== 1) return;
  const want = document.hidden ? null : (S.view.gid && S.view.gid !== '@me' && S.guilds.has(S.view.gid) ? S.view.gid : null);
  // e o canal ou conversa na tela: quem está olhando não recebe o aviso no celular de menção ali (server/pushalerts.js)
  const ch = document.hidden || !/^\d{1,24}$/.test(S.view.cid || '') ? null : S.view.cid, key = want + '|' + ch;
  if (key !== sentView) { sentView = key; gwSend('VIEW', { guild_id: want, channel_id: ch }); }
}
document.addEventListener('visibilitychange', () => syncView());
initMusic(gwSend);
let musicLit = false; // acende o botão de música quando o bot começa/para de tocar (só redesenha se mudou)
let musicTrack = ''; // faixa atual: o cartão do bot na sala e na lista de canais mostra o que está tocando
document.addEventListener('music-changed', () => {
  const m = musicState(), key = m?.active ? `${m.current?.id || ''}|${m.paused ? 1 : 0}` : '';
  if (musicOn() === musicLit && key === musicTrack) return;
  musicLit = musicOn(); musicTrack = key; if (voice?.active) { renderSide(); renderVoiceUI(); }
});

// Redesenhos pedidos por eventos do servidor (alguém mudou de status, entrou na sala…) viram um só por quadro: quando o
// servidor reinicia e todo mundo reconecta, eram centenas de redesenhos da lista lateral e de membros seguidos.
// Fora de eventos (cliques, navegação) o redesenho continua na hora.
let inEvent = false, evQ = null;
const queuedRenders = new Set();
export const deferRender = (fn) => {
  if (!inEvent) return false;
  if (!queuedRenders.has(fn)) { queuedRenders.add(fn); requestAnimationFrame(() => { queuedRenders.delete(fn); const t0 = performance.now(); try { fn(); } finally { noteStep('redesenho ' + (fn.name || '?'), t0); } }); }
  return true;
};

// quem está numa sala de voz. Ao entrar, o próprio estado só volta do servidor ~0,3–1 s depois: até lá entra o local
// (no fim, onde o do servidor cai), para o palco e a lista montarem uma vez só na posição final
export function roomVoice(cid) {
  const list = [...S.voice.values()].filter(v => v.channel_id === cid);
  if (voice?.channelId === cid && S.me && !list.some(v => v.user_id === S.me.id)) list.push({ user_id: S.me.id, channel_id: cid, mute: !!voice.muted, deaf: !!voice.deafened, video: false, screen: false, local: true });
  return list;
}
// esqueleto do index.html: fica na frente até a 1ª tela estar inteira (mensagens montadas, avatares e imagens à vista
// carregados) e sai de uma vez, sem a tela ir aparecendo em pedaços. Teto de 1,5 s: rede lenta não segura o app.
// Embaixo dele o app já funciona (pointer-events: none no #boot): clique ou tecla não esperam por ele.
function bootReady() {
  if ($('#app .skeleton, #app .sk-screen')) return false;
  const vh = innerHeight, vw = innerWidth;
  for (const img of document.querySelectorAll('#app img')) {
    if (img.complete) continue;
    const r = img.getBoundingClientRect(); if (r.width && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw) return false;
  }
  return true;
}
// tela de entrar que já vem no #auth do index.html (só sem conta logada): os estilos dela (html.preauth) saem quando a de
// verdade monta no lugar (auth.js) ou quando o app abre (chegou logado pelo endereço antigo, public/official.js)
const dropPreAuth = () => document.documentElement.classList.remove('preauth', 'preauth-reg', 'preauth-inv', 'preauth-conv', 'preauth-ld');
function releaseBoot() {
  dropPreAuth();
  const boot = document.getElementById('boot');
  // sai de uma vez: um fade deixava as barras do esqueleto por cima do texto de verdade (crítico, rodada 5)
  const done = () => { boot?.remove(); document.documentElement.classList.remove('boot'); };
  if (!boot || !document.documentElement.classList.contains('boot')) return done();
  const t0 = performance.now();
  const tick = () => { if (!boot.isConnected) return; if (performance.now() - t0 > 1500 || bootReady()) done(); else requestAnimationFrame(tick); };
  requestAnimationFrame(tick); // o 1º quadro já com a casca montada (mensagens e membros entram nos próximos)
  setTimeout(done, 2000); // janela escondida (abertura do app desktop sem mostrar): sem quadros, o tick não roda
}
// =============== Autenticação ===============
// tela de entrar / criar conta (public/auth.js); o celular que abriu /qr/<código> aprova o login de outro aparelho
const qrCode = qrCodeInUrl();
// QR de login que chega com a página já aberta: lido pelo leitor do celular (public/qrscan.js) ou link /qr/<código> aberto
// no app Android (public/pwa.js). Logado: a confirmação abre aqui, sem recarregar (não derruba a chamada); sem conta
// ainda, abre /qr/<código> (entra e aprova, como o link aberto no navegador)
export function qrFromLink(code) {
  if (!/^[\w-]{20,64}$/.test(String(code || '')) || code === qrCode) return;
  if (!S.token || !S.me) return location.replace('/qr/' + code);
  approveQr(code, S.me).then(ok => { if (ok) toast('Pronto! O outro aparelho entrou na sua conta.'); });
}
addEventListener('lc-qr', (e) => qrFromLink(e.detail));
export function showAuth(mode = 'login') {
  document.getElementById('boot')?.remove(); document.documentElement.classList.remove('boot');
  $('#app').classList.add('hidden');
  const a = $('#auth'); a.classList.remove('hidden');
  let signupCode = window.__lcSignup || ''; try { signupCode = sessionStorage.getItem('lc_signup') || signupCode; } catch { /* sem armazenamento */ }
  clearSnap();
  // o campo em que a pessoa apertou Enter/Ir sai da tela focado: sem o blur, o WebKit não dispara o focusout e o celular
  // ficava sem as abas de baixo, achando que o teclado continuava aberto (mobile.js)
  renderAuth(a, mode, { landing: !pendingInvite && !qrCode && !signupCode, invited: !!pendingInvite, inviteCode: pendingInvite && !pendingInvite.startsWith('s:') ? pendingInvite : null, qrPending: !!qrCode, signupCode, onToken: (token) => { try { sessionStorage.removeItem('lc_signup'); } catch { /* idem */ } S.token = token; localStorage.setItem('lc_token', token); document.activeElement?.blur(); a.classList.add('hidden'); a.replaceChildren(); connect(); } })
    .finally(dropPreAuth); // o auth.js vem sob demanda: os estilos da casca só saem com a tela de verdade já montada
}
const upTo = (p, ms = 1500) => Promise.race([Promise.resolve(p).catch(() => { }), new Promise(r => setTimeout(r, ms))]);
// avisos do Web Push (e do app Android, public/avisosapp.js) deste aparelho eram da conta aberta: saem junto (no máximo 1,5 s)
function pushOff() {
  const off = navigator.serviceWorker?.getRegistration?.().then(r => r?.pushManager?.getSubscription()).then(s => s && api('POST', '/push/web/off', { endpoint: s.endpoint }).finally(() => s.unsubscribe())).catch(() => { });
  const appTok = localStorage.getItem('lc_app_push'); localStorage.removeItem('lc_app_push');
  const offApp = appTok && api('POST', '/push/app/off', { token: appTok }).catch(() => { });
  return upTo(Promise.all([off, offApp]));
}
// Deixa a conta aberta neste aparelho, sem nada dela para a próxima: ajustes pendentes vão para a conta, os avisos push
// saem, a chamada e a conexão fecham e o que ficou dela no navegador (rascunhos, abas, cópia da última abertura…) é apagado.
// A tela recarrega em seguida: mensagens, avisos e o resto da memória da página vão junto
async function leaveHere() {
  await upTo(pushPrefsNow());
  await pushOff();
  voice?.leave(); ws?.close(); S.token = null; // ao fechar a página, nada mais sai em nome dela
  wipeAccountData(DEVICE_PREF_KEYS); await clearSnap();
}
// lc_acc_switch avisa as outras abas deste navegador, que recarregam na conta nova (senão continuariam mostrando a anterior).
// Abre o endereço sem a rota (#/servidor/canal da conta anterior) numa navegação só: o hash vazio antes do reload era uma
// navegação a mais na mesma página
const reloadAs = (token) => { if (token) localStorage.setItem('lc_token', token); else localStorage.removeItem('lc_token'); try { localStorage.setItem('lc_acc_switch', String(Date.now())); } catch { } location.replace(location.pathname + location.search); };
// Sair: encerra a sessão no servidor e tira a conta deste aparelho. Volta à tela de entrar, que oferece as outras contas
// guardadas aqui (sem senha)
export async function logout() {
  await pushOff();
  await upTo(api('POST', '/logout'));
  if (S.me?.id) forgetAccount(S.me.id);
  voice?.leave(); ws?.close(); S.token = null;
  wipeAccountData(DEVICE_PREF_KEYS); await clearSnap();
  reloadAs(null);
}
// Trocar de Conta (public/quick.js): a sessão guardada ainda vale? Então troca sem senha; senão sai da lista
export async function switchAccount(a) {
  if (!a?.token || a.id === S.me?.id) return;
  const st = await fetch('/api/auth/check', { headers: { authorization: 'Bearer ' + a.token } }).then(r => r.status, () => 0);
  if (st === 401) { forgetAccount(a.id); toast(`A sessão de ${a.display_name || a.username} acabou: entre de novo nela em "Adicionar conta"`); return false; }
  await leaveHere(); reloadAs(a.token); return true;
}
// Adicionar conta: a tela de entrar, sem encerrar a sessão da conta aberta (ela fica na lista, com "Voltar" na tela de entrar)
export async function addAccount() { await leaveHere(); reloadAs(null); }
// Remover da lista: encerra a sessão dela no servidor (com o token dela) e a tira deste aparelho; a conta continua existindo
export async function removeAccount(a) {
  if (!a?.token) return;
  await upTo(fetch('/api/logout', { method: 'POST', headers: { authorization: 'Bearer ' + a.token } }));
  forgetAccount(a.id);
}
addEventListener('storage', (e) => { if (e.key === 'lc_acc_switch' && e.newValue) location.reload(); });

// =============== Gateway ===============
// (tabId, o id desta aba/janela, vem de state.js: vai no gateway e no cabeçalho X-LC-Tab das chamadas à API)
// conexão "travada" (a internet caiu sem o navegador perceber): 2 pings seguidos sem resposta = reconecta (e volta para a sala)
let wsMiss = 0, closeWhy = ''; // por que a última conexão caiu (diagnóstico da captura)
// faixa amarela de conexão caída: espera 3 s antes de aparecer (ws.onclose); some ao reconectar
const banner = { t: 0, clear() { clearTimeout(this.t); this.t = 0; $('#reconnect')?.remove(); } };
setInterval(async () => {
  if (!ready || ws?.readyState !== 1 || document.hidden && !voice?.active) { wsMiss = 0; return; }
  const cur = ws, ms = await wsPing();
  if (cur !== ws) return;
  if (ms != null) { wsMiss = 0; return; }
  if (++wsMiss < 2) return;
  dropDead(cur, 'sem resposta a 2 pings seguidos (5 s cada)');
}, 8000);
// derruba uma conexão que parou de responder e agenda a próxima (onclose), sem esperar o navegador perceber
function dropDead(cur, why) { wsMiss = 0; const onclose = cur.onclose; cur.onclose = cur.onmessage = null; try { cur.close(); } catch { } closeWhy = why; onclose?.(); }
// a rede trocou (Wi-Fi, cabo, VPN) ou o PC acordou com a conexão "aberta": depois disso ela costuma estar morta sem aviso
// (o servidor já não a conhece). Um ping na hora decide; antes eram 2 pings perdidos (~16-26 s) até reconectar.
// Na chamada a espera é curta (6x o ping medido, de 1 a 5 s) e a conexão nova abre na hora: cada segundo é voz perdida.
// Devolve true se o servidor respondeu.
async function probeNow(why) {
  if (!ready || ws?.readyState !== 1) return false;
  const cur = ws, call = !!voice?.channelId, ms = await wsPing(call ? Math.min(5000, Math.max(1000, 6 * (lastPing() || 0))) : 5000);
  if (ms != null) return cur === ws;
  if (cur === ws && cur.readyState === 1) { if (call && voice.sfu) voice.sfu.iceAgain = true; /* o caminho da mídia morreu junto: a retomada já reinicia */ dropDead(cur, why); if (call && S.token) connect(); }
  return false;
}
// a rede trocou: conexão caída abre outra já; aberta, confere se ainda responde, e a voz refaz o caminho dela
async function netChanged() {
  if (parked) return; // BG6: fechada de propósito com o app escondido; abre ao voltar
  if (S.token && ws && ws.readyState !== 1) { if (ws.readyState === 0) { ws.onclose = null; ws.close(); } /* abrindo pela rede antiga: não espera os 6 s */ clearTimeout(connect.t); connect(); }
  else if (await probeNow('sem resposta depois de a rede trocar')) voice?.mediaBack();
}
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => { if (document.hidden) hiddenAt = Date.now(); else if (hiddenAt && Date.now() - hiddenAt > 30000) probeNow('sem resposta ao voltar à janela (PC dormiu?)'); });
export async function connect() {
  clearTimeout(connect.t);
  if (S.demo) return; // modo demonstração: sem conexão (public/demo.js)
  // a chave da sessão não vai na URL: um bilhete de uso único (public/state.js wsTicket). Duas chamadas seguidas (rede
  // voltou + vez da tentativa): só a última abre a conexão
  const n = connect.n = (connect.n || 0) + 1, ticket = await wsTicket();
  if (n !== connect.n || !S.token) return;
  clearTimeout(connect.t); // o onclose do socket antigo, chegando durante a espera do bilhete, agendou outra: esta já vai
  // resume=1: esta página caiu e está voltando com a chamada aberta; o servidor segura a sala até o VOICE_RESUME
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/gateway?ticket=${encodeURIComponent(ticket)}&tab=${tabId}${voice?.channelId ? '&resume=1' : ''}`);
  // numa queda de verdade (pacotes somem sem resposta) a tentativa pode ficar "abrindo" por muito tempo, e a próxima nem
  // começa: sem abrir em 6 s, desiste desta e tenta de novo (onclose)
  const opening = ws; clearTimeout(connect.open); connect.open = setTimeout(() => { if (ws === opening && opening.readyState === 0) { closeWhy ||= 'não abriu em 6 s'; opening.close(); } }, 6000);
  // eventos de um socket que já foi trocado por outro (a rede voltou e o 'online' abriu um novo antes de este terminar de
  // fechar) são ignorados: antes o onclose dele agendava mais uma conexão e ficavam 2 abertas, cada evento tratado 2 vezes
  const sock = ws;
  ws.onmessage = (e) => {
    if (sock !== ws) return;
    const { t, d } = JSON.parse(e.data), run = () => { inEvent = true; const t0 = performance.now(); try { onEvent(t, d); } catch (err) { console.error(t, err); } finally { inEvent = false; noteStep('evento ' + t, t0); } };
    // mensagem protegida (public/e2ee.js): abre antes de tratar; os eventos seguintes esperam na fila para não trocar de ordem
    const enc = e.data.includes('"e2ee:1:');
    if (t === 'READY') saveSnap(S.token, e.data); // a próxima abertura monta a tela com ele (public/bootcache.js)
    if (!enc && !evQ) return run();
    const p = (evQ || Promise.resolve()).then(() => enc && decryptDeep(d)).catch(() => { }).then(run);
    evQ = p; p.then(() => { if (evQ === p) evQ = null; });
  };
  ws.onopen = () => {
    clearTimeout(connect.open);
    // telemetria: caiu e voltou (conta a queda e quanto tempo ficou sem conexão, mesmo com a aba escondida)
    if (offlineSince && voice?.screen) voice.capLog?.({ t: 'capnote', msg: `conexão com o servidor caiu por ${((Date.now() - offlineSince) / 1000).toFixed(1)} s${restarting ? ' (servidor reiniciando)' : ''} e voltou; ${closeWhy || 'motivo desconhecido'}` });
    closeWhy = '';
    if (offlineSince) { track('ws_reconnect', restarting ? 'restart' : '', { bg: true }); timing('ws_offline', Date.now() - offlineSince, { bg: true }); offlineSince = 0; }
    restarting = false;
    retry = 0; banner.clear();
    // versão do app desktop desta conexão: a sala mostra quem está desatualizado e o servidor pode exigir uma mínima
    const sent = myDesktopVersion(); gwSend('CLIENT_INFO', { desktop: sent, kind: devKind() });
    lastActive = null; reportActive(); // conta para os outros aparelhos se este está em uso
    refreshDesktopVersion().then(v => { if (v !== sent) gwSend('CLIENT_INFO', { desktop: v }); });
  };
  ws.onclose = async (e) => {
    if (!S.token || sock !== ws) return;
    voice?.linkDown?.(); // a voz espera a retomada antes de pedir algo ao SFU (public/voice.js resume)
    if (e?.code) closeWhy = `fechada com código ${e.code}${e.reason ? ' (' + e.reason + ')' : ''}`;
    if (e?.code === 1012) restarting = true; // 1012 = o servidor está reiniciando
    if (ready && !offlineSince) offlineSince = Date.now();
    // a faixa só aparece se a volta passar de 3 s: queda curta (troca de Wi-Fi/4G, servidor atualizando rápido) fica invisível
    if (ready && !$('#reconnect') && !banner.t) banner.t = setTimeout(() => { banner.t = 0; if ($('#reconnect') || ws?.readyState === 1 || !S.token) return;
      document.body.append(h('div#reconnect', { style: { position: 'fixed', top: 0, left: 0, right: 0, background: '#f0b232', color: '#000', textAlign: 'center', padding: '4px', zIndex: 300, fontWeight: 600 } }, restarting ? 'Servidor atualizando. Volta em alguns segundos…' : 'Conexão perdida. Reconectando…')); }, 3000);
    // com sorteio: num reinício, não voltam todos juntos. Em chamada, no máximo ~2 s entre tentativas (o servidor segura a
    // sala por 20 s, VOICE_GRACE_MS: com 10 s entre tentativas, a rede voltava aos 14 s e a próxima tentativa vinha aos ~25 s, tarde demais)
    // servidor atualizando (1012): o app novo já está de pé (server/supervisor.js), a 1ª tentativa sai logo (0,15 a 0,6 s)
    const wait = e?.code === 1012 && !retry ? 150 + Math.round(Math.random() * 450) : reconnectDelay(retry, voice?.channelId ? 2000 : 10000); retry++;
    clearTimeout(connect.t); connect.t = setTimeout(connect, wait);
    // sessão encerrada (senha trocada, saiu em outro aparelho): volta ao login. Em paralelo e sem esperar: numa queda de
    // rede este pedido pode ficar pendurado por minutos, e antes a reconexão só era agendada depois dele
    api('GET', '/auth/check').catch((e) => { if (e.status === 401 && S.token) { clearTimeout(connect.t); clearTimeout(connect.open); banner.clear(); forgetToken(S.token); localStorage.removeItem('lc_token'); S.token = null; showAuth(); } });
  };
}

// a rede voltou (troca de Wi-Fi, cabo, VPN): tenta reconectar na hora, sem esperar a vez da próxima tentativa
addEventListener('online', netChanged);
// celular que passa do Wi-Fi para o 4G sem ficar sem rede não manda o 'online': só o tipo da conexão muda
const netInfo = navigator.connection; let netType = netInfo?.type;
netInfo?.addEventListener?.('change', () => { const t = netInfo.type; if (t === netType) return; netType = t; if (t && t !== 'none') netChanged(); });

// lista inteira de um servidor grande chegou: redesenha o que mostra membros (nomes, cores, lista)
document.addEventListener('join-btn-changed', () => { if (channelById(S.view.cid)?.type === 2 || channelById(S.view.cid)?.type === 1) renderMain(); });
document.addEventListener('members-loaded', (e) => { if (S.view.gid !== e.detail) return; renderMembers(); renderSide(); if (S.view.cid) renderMessages(true); });
// servidor privado (#135): @everyone sem tudo nos canais ou sem ver os canais; ganhar/perder cargo muda a tela. Quem
// estava sem ver nada (canal nenhum aberto) e passou a ver volta para o servidor, que abre o primeiro canal
const privOn = (g) => !!g && ((g.everyone_perms ?? 63) !== 63 || g.everyone_view === 0);
function privRedraw(g) {
  if (!g || S.view.gid !== g.id) return;
  if (S.view.kind === 'guild' && !S.view.cid && canViewGuild(g)) go(g.id); else renderMain();
}
// servidor privado sem cargo (#152): o servidor não manda os canais a quem não os vê (channels_hidden). Ao passar a ver
// (ganhou o cargo, o servidor deixou de ser privado), busca a lista; ao deixar de ver, apaga a que tinha
function syncPrivChannels(g) {
  if (!g) return;
  const sees = canViewGuild(g);
  if (sees && g.channels_hidden && !g.chLoading) {
    g.chLoading = true;
    api('GET', `/guilds/${g.id}/channels`).then(r => {
      g.channels = (r.channels || []).sort((a, b) => a.position - b.position); g.channel_perms = r.channel_perms || {}; g.channels_hidden = false;
      for (const v of r.voice_states || []) S.voice.set(v.user_id, v);
      renderSide(); privRedraw(g);
    }, () => { }).finally(() => { g.chLoading = false; });
  } else if (!sees && !g.channels_hidden && g.everyone_view === 0) { g.channels = []; g.channel_perms = {}; g.channels_hidden = true; renderSide(); }
}
function ingestGuild(g) {
  const old = S.guilds.get(g.id);
  g.members = new Map(g.members.map(m => [m.user_id, m]));
  g.channels.sort((a, b) => a.position - b.position);
  for (const u of g.users || []) mergeUser(u);
  // limpa estados de voz antigos desta guilda
  for (const [uid, v] of S.voice) if (old?.channels.some(c => c.id === v.channel_id)) S.voice.delete(uid);
  for (const v of g.voice_states || []) S.voice.set(v.user_id, v);
  delete g.users; delete g.voice_states;
  S.guilds.set(g.id, g);
}

export function onEvent(t, d) {
  switch (t) {
    case 'SERVER_RESTART': restarting = true; return; // vem logo antes do servidor fechar a conexão
    case 'READY': {
      // fromSnap: tela montada com a cópia guardada (bootFromSnapshot), sem conexão ainda. afterSnap: o READY de verdade
      // logo depois dela (o que foi buscado pela API na abertura já é recente: não busca de novo)
      const fromSnap = !!d.__snap, afterSnap = !fromSnap && snapBoot && !live;
      const wasReady = ready && !afterSnap; // conexão nova depois de uma que caiu (não a primeira abertura)
      if (d.now) S.clockOff = d.now - Date.now(); // relógio do servidor - o deste aparelho (cronômetro da chamada vem com a hora do servidor)
      if (!fromSnap && !wasReady) import('./apply.js').then(m => m.checkNotices()); // avisos que chegaram com o app fechado
      if (!fromSnap) { keepLoginDevice(d.user.username); rememberAccount(d.user, S.token); } // código do aparelho para o login (public/state.js); a conta na lista de Trocar de Conta (public/accounts.js)
      S.me = d.user; S.users.set(d.user.id, d.user); S.ice = d.ice; S.unread = d.unread; S.mentions = {}; S.devices = []; S.desktopMin = d.desktop_min || null;
      if (!fromSnap) onUiVersion(d.ui); // interface nova no servidor desde que esta página abriu? (public/uiupdate.js)
      latestDesktop().then(v => { if (v && v !== S.desktopLatest) { S.desktopLatest = v; renderSide(); if (voice?.active) renderVoiceUI(); scanOutdated(); } });
      S.guilds.clear(); S.dms.clear(); S.rels.clear(); S.voice.clear();
      if (S.remote) onRemoteEvent('REMOTE_STATE', { ...S.remote, state: 'ended', reason: 'left' }); // reconectou: o servidor já encerrou a sessão
      if (wasReady) remoteReconnected(); // jogar junto: o estado volta do servidor depois do VOICE_RESUME (sem avisos repetidos)
      for (const u of d.users || []) S.users.set(u.id, u); // pessoas dos servidores, cada uma uma vez
      d.guilds.forEach(ingestGuild);
      for (const v of d.dm_voice || []) S.voice.set(v.user_id, v);
      for (const dm of d.dms) { S.dms.set(dm.id, dm); dm.recipients.forEach(u => S.users.set(u.id, u)); }
      // menções e respostas não lidas que o servidor contou (server/index.js buildReadyRaw): o número volta ao servidor na
      // barra e o avatar de quem mencionou (rail.js), como chegando ao vivo. Canal com notificações em "Nada": sem número;
      // @everyone/@here (u.everyone) só conta se a pessoa não desligou no servidor
      S.mentionFrom = {};
      for (const [c, u] of Object.entries(S.unread || {})) {
        const pol = notifPolicy(channelById(c)), n = (u.mentions || 0) + (pol.noEveryone ? 0 : u.everyone || 0);
        if (pol.muted && S.dms.has(c)) continue; // conversa direta silenciada: não lida, sem número (como ao vivo)
        if (n && pol.level !== 'none') { S.mentions[c] = n; if (u.from?.length) S.mentionFrom[c] = u.from.slice(0, 4); }
      }
      for (const r of d.relationships) { S.rels.set(r.user.id, r); S.users.set(r.user.id, r.user); }
      S.friendLosses = d.friend_losses || []; S.friendLosses.forEach(x => mergeUser(x.user)); noticeFriendLosses(S.friendLosses.filter(x => x.at > seenLoss()));
      setActivities(d.activities); // o servidor já filtrou pela privacidade (mesma regra dos eventos)
      if (!afterSnap) setTimeout(loadDeals, 1500); // promoções da wishlist (selo da caixa de entrada)
      if (!voice) { initBoard((t, d) => voice?.active && voice.send(t, d)); initCode((t, d) => voice?.active && voice.send(t, d)); }
      if (!voice) { voice = new Voice({ send: gwSend, ice: S.ice, myId: S.me.id, prefs: S.prefs, onUpdate: voiceUpdate, serverRoom: () => S.voice.get(S.me.id)?.channel_id || null, token: () => S.token, ticket: wsTicket }); prewarmVoice(S.prefs); document.addEventListener('voice-notice', (e) => toast(e.detail)); voice.entryFor = (cid) => entryPayload(channelById(cid)?.guild_id || '@me'); }
      voice.resolveDevices ||= resolveDevices; // aparelho religado/com id novo: volta o escolhido (o aviso de aparelho ligado só é ouvido a partir da 1ª chamada: voice.buildMic)
      // chamada numa conversa direta protegida: cifrada de ponta a ponta (cada quadro, public/e2ee-worker.js)
      voice.beforeJoin = async (cid) => {
        const ch = channelById(cid); if (ch?.type !== 1) return null;
        const r = await callKey(ch);
        if (r.mode === 'locked' && r.peer) return { error: 'Esta conversa é protegida: desbloqueie a criptografia neste aparelho (Configurações → Privacidade e segurança) para ligar.' };
        if (r.key) toast('Chamada protegida de ponta a ponta');
        return r.key ? { key: r.key } : null;
      };
      voice.onAutoAdjust = (msg) => toast(msg);
      voice.onMediaDrop = () => probeNow('sem resposta depois de a voz cair');
      voice.onRecovered = () => { toast('Voz reconectada'); renderVoiceUI(); };
      voice.onNativeFail = (msg) => toast(msg, true);
      setNewsActions(newsActions);
      voice.isMusicBot = (uid) => S.voice.get(uid)?.bot?.kind === 'music';
      voice.beforeScreen = () => syncReplay(voice);
      voice.onVolume = (uid) => { replayVolume(uid); syncReplay(voice); }; // silenciei ou mudei o volume de alguém: vale também nos "últimos 15 segundos"
      voice.noClip = (uid) => !!S.voice.get(uid)?.noclip; // não quer a voz em clipes (fica fora do clipe e dos clipes automáticos)
      voice.fxLookup = (uid) => S.voice.get(uid)?.channel_id === voice.channelId ? S.voice.get(uid)?.fx : null;
      voice.prioLookup = (uid) => S.voice.get(uid)?.channel_id === voice.channelId && !!S.voice.get(uid)?.prio; // orador prioritário
      initVoiceRooms(voice, () => renderVoiceUI());
      initReadyCheck(voice, () => renderVoiceUI());
      if (S.nativeOk === undefined) { S.nativeOk = null; voice.nativeCapable().then(r => { S.nativeOk = !!r.ok; S.nativeWhy = r.reason || ''; S.nativeCode = r.code || ''; }); }
      // tela cheia exclusiva confirmada pela captura (voice.watchFse): avisa uma vez por transmissão; não para nada
      voice.onFse = () => { if (!voice.fseToasted) { voice.fseToasted = true; toast('O jogo parece estar em tela cheia exclusiva e a captura não recebe a imagem. Mude para "Janela sem bordas" nas opções de vídeo do jogo. A transmissão continua; veja as opções em Ajustes da transmissão.', true); } renderVoiceUI(); };
      // preta e minimizada: o aviso aparece UMA vez por transmissão (voice.noted); depois fica só no painel de saúde da
      // transmissão. Antes vinha um aviso vermelho a cada Alt+Tab (jogo em tela cheia minimiza ao perder o foco) e a cada
      // tela de carregamento escura: eram os avisos de erro mais vistos da telemetria
      const once = (k) => { const s = (voice.noted ||= new Set()); if (s.has(k)) return false; s.add(k); return true; };
      voice.onBlackCapture = (black) => { if (black && once('black')) toast('Sua transmissão está saindo preta. Se for um jogo, coloque-o em "Janela sem bordas" (tela cheia exclusiva e alguns anti-cheats bloqueiam a captura).', true); renderVoiceUI(); };
      // vigias da transmissão (voice.js watchSource / app desktop appaudio.js): avisos só para quem transmite
      voice.onScreenNote = (n) => {
        if (n === 'min' && once('min')) toast('Sua janela transmitida foi minimizada: quem assiste vê a imagem parada até você voltar para ela.');
        else if (n === 'closed' && !voice.native) toast('A janela que você transmitia foi fechada. Escolha outra fonte na barra da transmissão.', true);
        else if (n === 'gone') toast('A janela que você transmitia foi fechada: a transmissão parou.');
        renderVoiceUI();
      };
      voice.onAppAudioEvent = (ev) => { const n = ev.name || 'O jogo'; toast(ev.t === 'waiting' ? `${n} fechou: o áudio da transmissão volta sozinho quando ele abrir de novo.` : `Áudio de ${n} reconectado na transmissão.`, ev.t === 'waiting'); renderVoiceUI(); };
      voice.ice = S.ice;
      // a conexão caiu e voltou: o servidor já nos tirou da sala, então reentra sem tocar os sons de sair/entrar
      if (ready && voice.channelId) { resetPresenceSounds(); voice.resume(); }
      if (!fromSnap) e2eeLoad(true);
      if (!fromSnap && !live) checkRejoinOnLoad(); // recarregou (ou o app fechou) no meio de uma chamada: oferece voltar
      if (!ready) { buildShell(); warmEmojis(); } ready = true; sentView = undefined; syncView(); // conexão nova: o servidor ainda não sabe o que está na tela
      $('#auth').classList.add('hidden'); $('#app').classList.remove('hidden'); releaseBoot(); rumReady(); watchClicks(); reportVideoCaps(track); initCallRating(); initVrrFix();
      applyTheme(); setupDesktop(); startGameDetect(); syncThrottle(voice); startUsageWatch(() => voice); startPressureWatch(() => voice); // pico de consumo e processador no limite (Modo leve)
      if (!afterSnap) {
        loadPendingInvites(); // convites para chamada que chegaram enquanto estava fora (ou antes de recarregar)
        loadBora(); // "Bora?" vivos dos meus servidores (public/bora.js)
        loadVoiceWatches(); // sino nas salas de voz: meus pedidos de aviso (public/voicewatch.js)
        loadReminders(); // "Me lembre disso": meus lembretes (public/reminders.js)
        loadScheduled(); // mensagens agendadas (public/scheduled.js)
        loadDrafts(); // rascunhos escritos em outros aparelhos (public/composer.js)
        loadIntents(); // "A fim de jogar": minha intenção e os convites que chegaram enquanto estava fora (public/intents.js)
        if (window.Capacitor?.isNativePlatform?.()) import('./avisosapp.js').then(m => m.autoAppPush()).catch(() => { }); // app Android: registra o aparelho nos avisos (uma vez)
      }
      // administrador da instalação? As configurações mostram a seção "Administração" na hora (antes ela entrava depois de abrir)
      if (S.uxAdmin === undefined) (window.requestIdleCallback || setTimeout)(() => { if (S.uxAdmin === undefined) api('GET', '/ux/access').then(r => { S.uxAdmin ??= !!r?.admin; if (S.uxAdmin) { renderSide(); if (voice?.active) renderVoiceUI(); scanOutdated(); } }, () => { }); }, { timeout: 3000 });
      if (qrCode && !S.qrDone) { S.qrDone = true; approveQr(qrCode, S.me).then(ok => { if (ok) toast('Pronto! O outro aparelho entrou na sua conta.'); }); }
      if (!S.synced && !S.syncing) (S.syncing = Promise.all([api('GET', '/me/settings'), restoreDevicePrefs()])).then(([r]) => { // sincroniza preferências entre dispositivos
        // microfone/fone/câmera salvos com id novo: reencontrados ao entrar numa chamada (voice.buildMic) e quando um aparelho
        // é ligado (devicechange), não aqui. Listar os aparelhos na abertura fazia o Chromium subir o serviço de câmera e o de
        // áudio (~200 MB no app desktop), que ficavam abertos mesmo sem chamada nenhuma
        S.friendPolicy = r.friend_policy; S.privacy = r.privacy || {};
        // mudança feita aqui que não chegou à conta (o app fechou/atualizou antes de enviar): vale a daqui, e vai para a conta agora
        // migrações (migrateClipKey) antes do envio: senão sai o valor antigo, as outras abas o adotam e ele volta para esta
        // com a versão da conta que este aparelho conhecia (base): junta as duas (o que mudou lá entra, o pendente daqui fica)
        if (prefsBase() && Object.keys(r.settings || {}).length) { mergeRemote(r.settings); S.synced = true; migrateClipKey(); if (prefsDirty()) pushPrefsNow(); applyTheme(); maybeShowNews(); pcNoticeCheck(); renderSide(); return; }
        if (prefsDirty() && Object.keys(r.settings || {}).length) { S.synced = true; migrateClipKey(); pushPrefsNow(); applyTheme(); maybeShowNews(); pcNoticeCheck(); renderSide(); return; }
        setPrefsBase(r.settings || {});
        const keep = Object.fromEntries(DEVICE_PREF_KEYS.map(k => [k, S.prefs[k]]));
        const local = { ...S.prefs }; Object.assign(S.prefs, r.settings || {}, keep); for (const k in keep) if (keep[k] === undefined) delete S.prefs[k]; relite(r.settings || {}, local); S.synced = true;
        localStorage.setItem('lc_prefs', JSON.stringify(S.prefs)); applyTheme();
        migrateClipKey();
        if (!Object.keys(r.settings || {}).length) { markNewsSeen(); savePrefs(); } else maybeShowNews(); pcNoticeCheck(); // conta nova não precisa da lista do que mudou
        renderSide();
      }).catch(() => { S.synced = true; }).finally(() => { S.syncing = null; dropMutedDMs(); });
      if (pendingInvite) { const c = pendingInvite, room = pendingRoom; pendingInvite = pendingRoom = null; history.replaceState({}, '', '/'); signupRoom(false); if (c.startsWith('s:')) joinPublicLink(c.slice(2)); else joinInvite(c, room, { auto: true }); } // no limite de convites, tenta de novo sozinho
      else signupRoom();
      // reconectou: o que chegou com a conexão caída não veio por evento. Os canais guardados (fora o aberto) são
      // esquecidos e carregam de novo ao abrir; o aberto busca o que falta (scripts/tab-lifecycle-test.mjs)
      if (wasReady) for (const cid of [...S.messages.keys()]) if (cid !== S.view.cid) { S.messages.delete(cid); S.loaded.delete(cid); }
      applyRoute(true);
      if ((wasReady || afterSnap) && S.view.cid && S.messages.has(S.view.cid)) catchUp(S.view.cid); // depois da cópia: o que chegou desde ela
      if (!fromSnap && !live) { live = true; liveRes(); }
      if (S.prefs.desktopNotif && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission();
      break;
    }
    case 'USER_DELETE': { S.rels.delete(d.id); renderMembers(); renderSide(); if (S.view.kind === 'home') renderMain(); break; }
    case 'USER_UPDATE': applyUser(d); break;
    // presença pequena (servidor novo): só status e aparelhos; ver broadcastStatus no servidor
    case 'PRESENCE': { const old = S.users.get(d.id); if (old && (old.status !== d.status || String(old.platforms || '') !== String(d.platforms || ''))) applyUser({ ...old, status: d.status, platforms: d.platforms || [] }); break; }
    case 'PRESENCE_SYNC': { // abriu um servidor: quem está online nele agora (o resto, offline)
      const g = S.guilds.get(d.guild_id); if (!g) break;
      const on = new Map((d.online || []).map(([id, st, pl]) => [id, { st, pl: pl || [] }])); let n = 0;
      for (const id of g.members.keys()) {
        const u = S.users.get(id), w = on.get(id) || { st: 'offline', pl: [] }; if (!u || (u.status === w.st && String(u.platforms || '') === String(w.pl))) continue;
        applyUser({ ...u, status: w.st, platforms: w.pl }, true); n++;
      }
      if (n) { renderSide(); renderMembers(); }
      break;
    }

    case 'GUILD_CREATE': ingestGuild(d); renderRail(); if (!S.view.gid || S.view.gid === 'new') go(d.id); else { renderSide(); } break;
    case 'HIGHLIGHTS_UPDATE': (S.hl ||= new Map()).set(d.guild_id, new Set(d.ids || [])); document.dispatchEvent(new CustomEvent('rs-highlights', { detail: d })); break; // destaques na Boas-vindas (onboarding.js, msgactions.js)
    case 'GUILD_UPDATE': Object.assign(S.guilds.get(d.id) || {}, d); renderRail(); renderSide(); if (('everyone_perms' in d || 'everyone_view' in d) && S.view.gid === d.id) privRedraw(S.guilds.get(d.id)); /* @everyone mudou: o compositor confere de novo */ syncPrivChannels(S.guilds.get(d.id)); document.dispatchEvent(new CustomEvent('rs-guild-updated', { detail: { id: d.id } })); break; // Boas-vindas aberta redesenha a capa (onboarding.js)
    case 'GUILD_ONBOARDING_ME': import('./onboarding.js').then(m => m.onMeUpdate(d)); break; // liberado sem aceite pela moderação
    case 'GUILD_ONBOARDING_UPDATE': if (onbUpdated(d)) { renderSide(); if (S.view.kind === 'welcome' || S.view.kind === 'guild') renderMain(); } break; // central de boas-vindas mudou (onboarding.js)
    case 'GUILD_DELETE': {
      const g = S.guilds.get(d.id);
      if (g) for (const [uid, v] of S.voice) if (g.channels.some(c => c.id === v.channel_id)) { S.voice.delete(uid); if (uid === S.me.id) voice.leave(); }
      S.guilds.delete(d.id); renderRail();
      if (d.kicked) toast(g ? `Você foi removido do servidor ${g.name}.` : 'Você foi removido do servidor.', true); // avisa mesmo olhando outro lugar
      if (S.view.gid === d.id) go('@me');
      break;
    }
    case 'CHANNEL_CREATE': { const g = guild(d.guild_id); if (g) { g.channels.push(d); g.channels.sort((a, b) => a.position - b.position); renderSide(); } break; }
    case 'CHANNEL_UPDATE': { const g = guild(d.guild_id); if (g) { const i = g.channels.findIndex(c => c.id === d.id); if (i >= 0) g.channels[i] = d; renderSide(); if (S.view.cid === d.id) renderMain(); renderSlowBar(); } break; } // modo lento mudou (inclusive o do fórum de um post aberto)
    case 'CHANNELS_ORDER': { const g = guild(d.guild_id); if (g) { applyChannelOrder(g, d.order); renderSide(); } break; }
    case 'CHANNEL_DELETE': {
      const g = guild(d.guild_id); if (!g) break;
      g.channels = g.channels.filter(c => c.id !== d.id); S.messages.delete(d.id);
      for (const [pid, pc] of S.posts) if (pc.parent_id === d.id) S.posts.delete(pid); // fórum apagado: os posts foram junto
      if (S.view.cid === d.id || channelById(S.view.cid) == null && S.view.gid === d.guild_id) go(d.guild_id); else renderSide();
      break;
    }
    case 'ACTIVITY_UPDATE': onActivityUpdate(d); onLfgActivity(d.user_id); break;
    case 'INTEGRATION_UPDATE': onIntegrationUpdate(d); break;
    case 'GAMES_UPDATE': onGamesUpdate(d); break;
    case 'ACHIEVEMENTS_UPDATE': dispatchEvent(new CustomEvent('rs-achievements', { detail: d })); break; // aba Conquistas e perfil (achievements.js)
    case 'GAME_DEAL': onGameDeal(d); break;
    case 'GAME_DEAL_SEEN': onDealsSeen(); break;
    case 'EVENT_UPDATE': onEventUpdate(d); break;
    case 'EVENT_REMINDER': onEventReminder(d); break;
    case 'DM_CREATE': { S.dms.set(d.id, d); d.recipients.forEach(mergeUser); renderSide(); renderRail(); break; }
    case 'MEMBER_ADD': { const g = guild(d.guild_id); if (g) { g.members.set(d.member.user_id, d.member); mergeUser(d.user); renderMembers(); } break; }
    case 'MEMBER_REMOVE': { const g = guild(d.guild_id); if (g) { g.members.delete(d.user_id); renderMembers(); } break; }
    case 'MEMBER_UPDATE': { const g = guild(d.guild_id); if (g) { g.members.set(d.user_id, { user_id: d.user_id, nickname: d.nickname, roles: d.roles, joined_at: d.joined_at, timeout_until: d.timeout_until, softmute_until: d.softmute_until }); renderMembers(); renderSide(); refreshAuthors(d.user_id); if (d.user_id === S.me.id && S.view.gid === d.guild_id) { renderSoftmute(); if (privOn(g)) privRedraw(g); /* servidor privado: ganhar/perder cargo muda o que posso no canal (QA, #135) */ } if (d.user_id === S.me.id) syncPrivChannels(g); } break; }
    case 'ROLE_MEMBERS_ADD': { // "Deixar servidor privado": o cargo Membro para todos de uma vez (server/routes/guilds.js)
      const g = guild(d.guild_id); if (!g) break;
      for (const uid of d.user_ids || []) { const m = g.members.get(uid); if (m && !m.roles.includes(d.role_id)) m.roles.push(d.role_id); }
      renderMembers(); renderSide(); if (S.view.gid === d.guild_id) renderMain(); syncPrivChannels(g); break;
    }
    case 'ROLE_UPDATE': { const g = guild(d.guild_id); if (g) { const i = g.roles.findIndex(r => r.id === d.role.id); if (i >= 0) g.roles[i] = d.role; else g.roles.push(d.role); g.roles.sort((a, b) => b.position - a.position); renderMembers(); if (privOn(g) && S.view.gid === g.id) { renderSide(); privRedraw(g); } syncPrivChannels(g); } break; } // servidor privado: o ch_allow do cargo muda o que a pessoa faz nos canais
    case 'CHANNEL_PERMS': { // ajustes de permissão de um canal/categoria (server/chperms.js)
      const g = guild(d.guild_id); if (!g) break;
      (g.channel_perms ||= {})[d.channel_id] = d.overwrites || [];
      const c = g.channels.find(x => x.id === d.channel_id); if (c) c.perm_sync = d.perm_sync;
      renderSide(); const cur = channelById(S.view.cid); if (cur?.guild_id === g.id) renderMain();
      break;
    }
    case 'ROLE_DELETE': { const g = guild(d.guild_id); if (g) { for (const k in g.channel_perms || {}) g.channel_perms[k] = g.channel_perms[k].filter(o => o.target !== d.id); g.roles = g.roles.filter(r => r.id !== d.id); for (const m of g.members.values()) m.roles = m.roles.filter(r => r !== d.id); renderMembers(); syncPrivChannels(g); } break; }
    case 'FRIEND_LOST': {
      mergeUser(d.user);
      S.friendLosses = [d, ...(S.friendLosses || []).filter(x => x.user.id !== d.user.id)];
      noticeFriendLosses([d]); refreshInboxRequests();
      break;
    }
    case 'FRIEND_LOSSES': { S.friendLosses = d.list || []; S.friendLosses.forEach(x => mergeUser(x.user)); refreshInboxRequests(); break; }
    case 'RELATIONSHIP': {
      mergeUser(d.user);
      if (!d.type) S.rels.delete(d.user.id); else S.rels.set(d.user.id, d);
      if (d.type === 3) { toast(`${d.user.display_name} enviou um pedido de amizade`); if (alertAllowed('dm')) playSound('friend'); }
      renderRail(); updateTitle(); if (S.view.kind === 'home') { renderMain(); renderSide(); }
      if (d.type === 1 && S.friendLosses?.some(x => x.user.id === d.user.id)) S.friendLosses = S.friendLosses.filter(x => x.user.id !== d.user.id); // voltaram a ser amigos
      refreshInboxRequests(); // caixa de entrada aberta em Pedidos: atualiza
      break;
    }
    case 'VOICE_STATE': {
      const prevVs = S.voice.get(d.user_id), before = prevVs?.channel_id, mineCh = voice.channelId;
      if (d.channel_id) S.voice.set(d.user_id, d); else S.voice.delete(d.user_id);
      if (prevVs?.screen && (!d.screen || d.channel_id !== before)) peekDrop(d.user_id);
      if (prevVs?.screen && !d.screen) streamEnded(d.user_id); // parou de transmitir (ou saiu): o cartão e o quadro dela somem
      if (d.channel_id && d.channel_id === voice.channelId) { if (d.user_id === S.me.id && before !== d.channel_id) scanOutdated(); else warnOutdated(d); }
      if (d.user_id !== S.me.id && (prevVs?.fx || null) !== (d.fx || null)) voice?.setPeerFx(d.user_id);
      if (!!prevVs?.prio !== !!d.prio) voice?.prioCheck(); // orador prioritário ligou/desligou
      if (voice?.active) syncReplay(voice); // mutou, saiu ou não quer a voz guardada (noclip): public/ouvir15.js
      if (d.user_id === S.me.id && d.channel_id && d.channel_id === voice?.channelId) {
        if (!!d.mod_mute !== !!prevVs?.mod_mute && prevVs?.channel_id === d.channel_id) toast(d.mod_mute ? 'A moderação mutou você nas salas deste servidor' : 'A moderação liberou o seu microfone');
        if (!!d.mod_deaf !== !!prevVs?.mod_deaf && prevVs?.channel_id === d.channel_id) toast(d.mod_deaf ? 'A moderação ensurdeceu você nas salas deste servidor' : 'A moderação liberou o seu áudio');
        if (!!d.no_speak !== !!prevVs?.no_speak && prevVs?.channel_id === d.channel_id) toast(d.no_speak ? 'Você não tem mais permissão para falar nesta sala' : 'Agora você pode falar nesta sala');
        if (!!d.no_video !== !!prevVs?.no_video && prevVs?.channel_id === d.channel_id) toast(d.no_video ? 'Você não tem mais permissão de vídeo nesta sala: câmera e tela foram desligadas' : 'Agora você pode usar câmera e tela nesta sala');
        voice.setModeration(d.mod_mute || d.no_speak, d.mod_deaf);
        voice.setRoomPerms(d.no_speak, d.no_video);
      }
      if (d.bot?.kind === 'music' && !prevVs?.bot) voice?.applyVolume(d.user_id); // áudio do bot chegou antes do estado: aplica o volume da música
      if (S.view.kind === 'home') { setTimeout(renderActiveNow); setTimeout(refreshFeedView); }
      if ((before || null) !== (d.channel_id || null) && $('#members')) renderMembers(); // ícone "em chamada" na lista de membros
      if ((before || null) !== (d.channel_id || null)) document.dispatchEvent(new CustomEvent('rs-voice-moved', { detail: { from: before || null, to: d.channel_id || null } })); // "Em call agora" das Boas-vindas (onboarding.js)
      if (d.user_id === S.me.id && d.channel_id !== before) resetPresenceSounds(); // saí ou troquei de sala: sons pendentes da sala antiga não tocam mais
      if (d.user_id === S.me.id && !d.channel_id) musicOnState({ active: false });
      // resposta atrasada à própria saída (a página já entrou de novo na mesma sala): não tira da entrada nova
      const ownEcho = d.user_id === S.me.id && !d.channel_id && !d.reason && !!voice?.ownLeaveEcho?.(d.prev_channel_id);
      if (d.user_id === S.me.id && !d.channel_id && !ownEcho && voice.active && voice.channelId === d.prev_channel_id) { setCallDropped(d.reason === 'drop'); voice.leave(); }
      if (d.user_id !== S.me.id && !d.bot && !prevVs?.bot) { // o bot entrando/saindo não toca o som de pessoa
        const prevState = prevVs, dmCh = S.dms.get(d.channel_id || d.prev_channel_id);
        if (mineCh && d.channel_id === mineCh && before !== mineCh) { if (!(d.entry_sound && !S.prefs.sbNoEntry && !S.prefs.sbMuted && !voice?.deafened)) presenceSound(d.user_id, 'join'); } // com som de entrada (I10), ele toca no lugar do padrão
        else if (mineCh && before === mineCh && d.channel_id !== mineCh) presenceSound(d.user_id, 'leave', d.reason === 'reload' ? 30000 : 0); // saiu, caiu ou foi para outra sala ('reload': volta sozinha, a entrada anula o som)
        else if (mineCh && d.channel_id === mineCh && before === mineCh) { // mudou algo dentro da minha sala
          if (d.screen && !prevState?.screen) playSound('streamStart');
          else if (!d.screen && prevState?.screen) playSound('streamStop');
          if (d.video && !prevState?.video) playSound('camOn');
          else if (!d.video && prevState?.video) playSound('camOff');
        } else if (dmCh && d.channel_id && !before && !mineCh) incomingCall(dmCh, d.user_id);
      }
      if (!d.channel_id && S.dms.has(d.prev_channel_id)) document.getElementById('call-banner')?.remove();
      renderSide(); renderRail(); renderVoiceUI(); if (S.view.cid && [1, 2].includes(channelById(S.view.cid)?.type)) renderCallBar();
      break;
    }
    case 'STREAM_VIEWERS': if (d.viewers.length) S.viewers.set(d.streamer_id, d.viewers); else S.viewers.delete(d.streamer_id); renderVoiceUI(); break;
    case 'SOUNDBOARD': sbIncoming(d, voice); break;
    case 'SOUNDBOARD_LIMIT': sbLimited(d); break;
    case 'CALL_INVITE': onCallInvite(d); break;
    case 'BORA_NEW': case 'BORA_UPDATE': case 'BORA_FORMED': case 'BORA_START': case 'BORA_ANSWER': onBoraEvent(t, d); break;
    case 'PEEK': onPeek(d, voice); break; // alguém fora da sala quer espiar a sua transmissão
    case 'VOICE_WATCHES': case 'VOICE_WATCH_FIRE': onVoiceWatchEvent(t, d); break;
    case 'REMINDERS': case 'REMINDER_FIRE': onReminderEvent(t, d); break;
    case 'SCHEDULED': case 'SCHEDULED_FAILED': onScheduledEvent(t, d); break;
    case 'DRAFT': onDraftEvent(d); break; // rascunho escrito em outro aparelho
    case 'INTENT_INVITE': case 'INTENT_UPDATE': case 'INTENT_RESPONSE': case 'INTENT_FORMED': case 'INTENT_EXPIRED': onIntentEvent(t, d); break;
    case 'ADMIN_DIGEST': { // resumo da semana (só o administrador recebe, server/ux.js)
      toast('Resumo da semana: ' + d.titulo + ' Veja em Configurações → Estatísticas de uso.');
      notify('Resenha: resumo da semana', d.titulo, () => openSettings('uxstats', { voice, logout, go, gid: S.view.gid })); break;
    }
    case 'ADMIN_ALERT': toast('⚠️ ' + d.text, true); notify(d.title || 'Resenha: servidor lento', d.text); break; // só o administrador recebe (server/perf.js; denúncia em conversa direta: server/dmreports.js)
    case 'LFG_POST': case 'LFG_REQUEST': case 'LFG_ANSWER': case 'LFG_MESSAGE': case 'LFG_JOINED': case 'LFG_LEFT': onLfgEvent(t, d); break;
    case 'CLIP_STATS': clipsMod.ifLoaded('onClipStats', d); onFeedClipStats(d); break; // visualizações, curtidas, compartilhamentos e retenção mudaram
    case 'CLIP_COMMENT_CREATE': case 'CLIP_COMMENT_DELETE': clipsMod.ifLoaded('onClipComment', t, d); break; // só chega a quem vê o clipe
    case 'CLIP_CREATE': case 'CLIP_UPDATE': case 'CLIP_DELETE': clipsMod.ifLoaded('onClipEvent', t, d);
      if (t === 'CLIP_CREATE' && d.streamer?.id === S.me.id && d.author?.id && d.author.id !== S.me.id) clipOfMe(d); if (t !== 'CLIP_CREATE') { updateClipEmbeds(t, d); filesMod.ifLoaded('onFilesClip', t, d); } break;
    case 'REMOTE_REQUEST': case 'REMOTE_STATE': case 'REMOTE_INPUT': case 'REMOTE_ERROR': case 'REMOTE_PING': case 'REMOTE_PONG': case 'REMOTE_DC': case 'PERF_HOST_ASK': case 'PERF_HOST': onRemoteEvent(t, d); break;
    case 'CALL_INVITE_UPDATE': onCallInviteUpdate(d); break;
    case 'APPLICATIONS_COUNT': import('./apply.js').then(m => m.onAppCount(d)); break; // pedidos para entrar esperando (quem revisa)
    case 'APPLICATION_UPDATE': import('./apply.js').then(m => m.onAppUpdate(d)); break; // um pedido meu mudou
    case 'NOTICE': import('./apply.js').then(m => m.onNotice(d)); break; // aviso: resultado do pedido, pedido antigo expirado
    case 'READY_CHECK': case 'READY_CHECK_ERR': onReadyCheck(t, d); break; // "Todo mundo pronto?" (public/readycheck.js)
    case 'ROOM_LOBBY_ERR': toast(d.code === 'full' ? 'O lobby está cheio.' : 'Precisa de pelo menos 2 pessoas para sortear times.', true); break;
    case 'ROOM_STATE': if (d.channel_id === voice?.channelId) { if (d.code && !(S.room?.cid === d.channel_id && S.room.code)) codeSet(d.code); if (!d.code) codeReset(); if (!d.rpg) rpgMod.ifLoaded('rpgReset'); if (d.rpg && !(S.room?.cid === d.channel_id && S.room.rpg)) S.focus = 'rpg'; const prevSpot = S.room?.cid === d.channel_id ? S.room.spot : null, prevLobby = S.room?.cid === d.channel_id ? S.room.lobby : null; S.room = { cid: d.channel_id, wb: d.wb, code: !!d.code, spot: d.spot || null, spotBy: d.spot_by || null, lobby: d.lobby || null, rpg: !!d.rpg }; if (JSON.stringify(prevLobby) !== JSON.stringify(d.lobby || null)) lobbyChanged(prevLobby, d.lobby || null); boardState(d.boards);
      if ((d.spot || null) !== prevSpot && S.prefs.followSpot !== false) { // destaque para todos: acompanha, a não ser que tenha desligado
        if (d.spot) { S.focus = d.spot; if (d.spot_by && d.spot_by !== S.me.id) toast(`${nameOf(d.spot_by, channelById(d.channel_id)?.guild_id)} destacou uma transmissão para a sala`); } else if (S.focus === prevSpot) S.focus = null;
      } if (S.annot && !hasScreenOf(S.annot)) S.annot = null; renderVoiceUI(); } break;
    case 'ROOM_DRAW': if (d.channel_id === voice?.channelId) onDraw(d); break;
    case 'ROOM_CODE': if (d.channel_id === voice?.channelId) codeSet(d); break;
    case 'RPG_STATE': if (d.channel_id === voice?.channelId && S.room?.rpg) rpgMod.call('rpgSet', d); break; // Mesa de RPG (public/rpg.js)
    case 'RPG_ERR': rpgMod.call('rpgError', d); break;
    case 'MUSIC_STATE': if (d.channel_id === voice.channelId) musicOnState(d); break;
    case 'MUSIC_RES': musicOnRes(d); break;
    case 'WATCH_STATE': case 'WATCH_SYNC': case 'WATCH_MEMBERS': case 'WATCH_END': case 'WATCH_RES': case 'WATCH_ASK': onWatchEvent(t, d); break;
    case 'SOUNDS_UPDATE': { const g = guild(d.guild_id); if (g) { g.sounds = d.sounds; document.dispatchEvent(new Event('sb-changed')); } break; }
    case 'EMOJIS_UPDATE': { const g = guild(d.guild_id); if (g) { g.emojis = d.emojis; renderMessages(true); } break; }
    case 'VOICE_JOINED': voice.onJoined(d); if (!d.sfu) stopTimer('voice_connect', d.channel_id); arrivalStep('primeira_voz'); break;
    case 'VOICE_MODERATED': { // a moderação moveu ou desconectou você (server: PATCH /api/guilds/:id/voice/:uid)
      const by = d.by ? nameOf(d.by, channelById(d.channel_id)?.guild_id) : 'A moderação';
      if (d.action === 'move' && voice?.channelId === d.from) { const to = channelById(d.channel_id); movedNotice(by, to); joinVoice(d.channel_id, { moved: true }); }
      else if (d.action === 'disconnect') toast(`${by} desconectou você da chamada`, true);
      // a moderação fechou a sua transmissão de tela: para aqui (o servidor fecha sozinho em 6 s se o app não parar)
      else if (d.action === 'stop_stream' && voice?.channelId === d.channel_id) { if (voice.screen) voice.toggleScreen(); toast(`${by} encerrou a sua transmissão de tela`, true); }
      break;
    }
    case 'VOICE_DENIED': if (voice.channelId === d.channel_id) { track('voice_fail', /^[a-z_]{1,24}$/.test(d.code || '') ? d.code : 'denied'); cancelTimer('voice_connect'); voice.leave(); if (d.code === 'outdated') outdatedModal(d); else if (d.code === 'rules') import('./onboarding.js').then(m => m.rulesModal(d.guild_id, () => joinVoice(d.channel_id))); else onRoomDenied(d, (cid) => joinVoice(cid)).then(done => { if (!done) toast(d.reason, true); }); } break;
    case 'VOICE_TEAM_SET': case 'VOICE_TEAM_ERR': onTeamEvent(t, d); break; // times da sala (public/voicerooms.js)
    case 'VOICE_PEER_LEFT': voice.onPeerLeft(d); break;
    case 'VOICE_SIGNAL': voice.onSignal(d); break;
    case 'SFU_RES': voice.onSfuRes(d); break;
    case 'SFU_RESET': voice?.onSfuReset(d); renderVoiceUI(); break;
    case 'PONG': wsPings.get(d.n)?.(); break;
    case 'UI_VERSION': onUiVersion(d.v); break; // interface atualizada no servidor sem reiniciar
    case 'VOICE_RESUMED': voice?._resumeWait?.(d); break;
    case 'SFU_NEW_PRODUCER': voice.onSfuProducer(d); break;
    case 'SFU_MIGRATE': voice?.onSfuMigrate(d); break; // troca da voz sem cair (public/voice.js)
    case 'SFU_MIGRATE_DONE': voice?.onSfuMigrateDone(d); break;
    case 'SFU_CODEC_FALLBACK': voice.onCodecFallback(d); break;
    case 'SFU_CONSUMER_CLOSED': voice.onSfuConsumerClosed(d); break;
    case 'SFU_SPEAKING': if (voice.channelId === d.channel_id) voice.onSfuSpeaking(d); break;
    case 'NATIVE_SCREEN_END': nativeTestMod.ifLoaded('nativeEnded', d); voice?.onNativeEnded(d); break;
    case 'NATIVE_SCREEN_LIVE': voice?.onNativeLive(d); break;
    case 'TYPING': {
      let m = S.typing.get(d.channel_id); if (!m) S.typing.set(d.channel_id, m = new Map());
      m.set(d.user_id, Date.now() + 8000); renderTyping(); previewTyping(); setTimeout(() => { renderTyping(); previewTyping(); }, 8100); break;
    }
    case 'MESSAGE_CREATE': seenSent(d); onMessage(d); onKindsEvent(t, d); onCallMessage(d); break;
    case 'VOICE_NET': onNet(d); break; // sinal de internet de quem está na chamada (netsig.js)
    case 'MEDIA_FAVS': onMediaFavs(d); break;
    case 'CHANNEL_DOC': onKindsEvent(t, d); break;
    case 'MESSAGES_IMPORTED': onImported(d); break;
    case 'FORUM_POST_CREATE': case 'FORUM_POST_UPDATE': case 'FORUM_POST_DELETE': onForumEvent(t, d); break;
    case 'E2EE_KEY': onE2eeKey(d); break;
    case 'UNREAD_STATE': if (!(d.tab && d.tab === tabId)) applyUnread(d, false); break; // marcada como não lida em outro aparelho
    case 'SEEN': onSeen(d); break; // "quem já viu": alguém da conversa leu mais (public/seen.js)
    case 'READ_STATE': onReadState(d); break; // lido em outro aparelho (ou nesta conta por outra aba)
    case 'SETTINGS_UPDATE': onSettingsSync(d); break;
    case 'DEVICES': S.devices = (d.active || []).filter(x => x.tab !== tabId); break;
    case 'REP_CASE': onRepCase(d); break;
    case 'MOD_WARNING': { const g = guild(d.guild_id); toast((d.auto ? 'AutoMod' : 'Moderação') + ' de ' + (g?.name || 'um servidor') + ': você recebeu uma advertência' + (d.reason ? ' (' + d.reason + ')' : '') + (d.limit ? '. ' + d.count + ' de ' + d.limit + ' em 30 dias' : '') + '.'); break; } // server/automod.js
    case 'AUTOMOD_RAID': { const g = guild(d.guild_id); if (g) toast('Anti-invasão em ' + g.name + ': ' + d.joins + ' entradas em pouco tempo. Entradas novas pausadas até ' + new Date(d.until).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + ' (Configurações do servidor → AutoMod libera antes).'); break; }
    case 'MESSAGE_UPDATE': {
      const list = S.messages.get(d.channel_id); const i = list?.findIndex(m => m.id === d.id);
      if (i >= 0) { list[i] = d; if (S.view.cid === d.channel_id) { const el = $(`[data-mid="${d.id}"]`); if (el) { const prev = list[i - 1]; el.replaceWith(msgEl(d, prev)); } } }
      onKindsEvent(t, d);
      break;
    }
    case 'MESSAGE_DELETE': {
      onKindsEvent(t, d);
      const list = S.messages.get(d.channel_id); if (!list) break;
      const i = list.findIndex(m => m.id === d.id); if (i >= 0) list.splice(i, 1);
      if (S.view.cid === d.channel_id) renderMessages(true);
      break;
    }
    case 'MESSAGE_DELETE_BULK': { // alguém apagou as próprias mensagens em massa (Privacidade → Apagar minhas mensagens)
      const list = S.messages.get(d.channel_id); if (!list) break;
      const gone = new Set(d.ids || []), n = list.length;
      for (let i = list.length - 1; i >= 0; i--) if (gone.has(list[i].id)) list.splice(i, 1);
      if (list.length !== n && S.view.cid === d.channel_id) renderMessages(true);
      break;
    }
  }
}

// perfil vindo de mensagens, cartões e listas: o status de verdade só chega por presença (READY e USER_UPDATE). Quem escolheu
// esconder a presença vai como offline nesses dados genéricos; quem pode ver não perde o status certo que já tem.
export const mergeUser = (u) => { if (!u?.id) return; const old = S.users.get(u.id); S.users.set(u.id, old ? { ...old, ...u, status: old.status, platforms: old.platforms ?? u.platforms } : u); };
export const detached = new Set(); // canais em que estou vendo o início do histórico (sem as mensagens recentes)
export const arriving = new Map(); // canal -> mensagens que chegaram enquanto a lista dele carregava (loadChannel)
function onMessage(m) {
  const list = S.messages.get(m.channel_id), gap = detached.has(m.channel_id);
  if (!list) arriving.get(m.channel_id)?.push(m);
  if (list && !gap && !list.some(x => x.id === m.id)) list.push(m);
  mergeUser(m.author);
  const mine = m.author_id === S.me.id, viewing = S.view.cid === m.channel_id && document.hasFocus() && !vcChatHidden(channelById(m.channel_id)) && !unreadHeld(m.channel_id); // marcada como não lida: continua contando
  const t = S.typing.get(m.channel_id); if (t) { t.delete(m.author_id); renderTyping(); previewTyping(); }
  previewMessage(m); filesMod.ifLoaded('onFilesMessage', m);
  if (S.view.cid === m.channel_id && m.author_id !== S.me.id) $('#vc-chat-btn:not(.sel)')?.classList.add('unread'); // chat da sala fechado
  ghostFor(m);
  if (S.view.cid === m.channel_id && list && !gap) appendMessage(m);
  const dmc = S.dms.get(m.channel_id);
  if (dmc) { dmc.last_message = { id: m.id, author_id: m.author_id, content: (m.content || '').slice(0, 140), created_at: m.created_at, attachment: !!m.attachments?.length }; if (inMessages()) renderSide(); }
  if (m.forum_id) { // comentário num post de fórum: conta no cartão; só avisa se me mencionaram
    onPostReply(m);
    if (mine || isIgnored(m.author_id)) return;
    if (S.view.cid === m.channel_id && document.hasFocus()) return ack(m.channel_id);
    if ((m.mentions || []).includes(S.me.id) && !quietHere() && alertAllowed('server')) {
      const pc = channelById(m.channel_id); playSound('mention');
      notify(`${m.author.display_name} (comentário em ${pc?.name || 'um post'})`, S.prefs.notifPreview === false ? 'Nova mensagem' : (mentionText(m.content, m.guild_id) || 'Anexo'), () => go(m.guild_id, m.channel_id), m.channel_id);
    }
    return;
  }
  if (mine) return;
  if (isIgnored(m.author_id)) { if (viewing) ack(m.channel_id); return; } // ignorada: sem som, aviso, menção nem não lida
  const ch = channelById(m.channel_id), isDM = ch?.type === 1, pol = notifPolicy(ch);
  const text = m.content || '', myRoles = ch?.guild_id ? guild(ch.guild_id)?.members.get(S.me.id)?.roles || [] : [], direct = text.includes(`<@${S.me.id}>`) || myRoles.some(r => text.includes(`<@&${r}>`)); // @cargo seu conta como menção direta
  const isMention = isDM ? !pol.muted && pol.level !== 'none' : ((m.mentions || []).includes(S.me.id) && (direct || !pol.noEveryone)); // DM silenciada ainda conta como não lida, mas sem som nem aviso
  const counts = isDM || (isMention && pol.level !== 'none') || (!pol.muted && pol.level === 'all');
  if (!viewing) {
    if (counts) { const u = S.unread[m.channel_id] ||= { count: 0 }; u.count++; u.last_id = m.id; if (!u.first_id) { u.first_id = m.id; u.first_at = m.created_at; } } // first_id: "Retomar de onde parou" (chat.js)
    // outro aparelho da conta em uso e este parado: conta como não lida, mas sem som nem aviso aqui (state.js quietHere)
    // modo foco: só mensagens diretas avisam; não perturbe: nada avisa (as não lidas continuam contando)
    const quiet = quietHere() || !alertAllowed(isDM ? 'dm' : 'server');
    if (isMention && pol.level !== 'none') {
      S.mentions[m.channel_id] = (S.mentions[m.channel_id] || 0) + 1;
      // de quem (avatar na barra, rail.js): menção direta ou resposta a mim; @everyone e cargo só contam o número
      if (!isDM && (text.includes(`<@${S.me.id}>`) || m.reply?.author?.id === S.me.id)) { const f = (S.mentionFrom ||= {})[m.channel_id] = (S.mentionFrom[m.channel_id] || []).filter(x => x !== m.author.id); f.unshift(m.author.id); f.length = Math.min(f.length, 4); }
      if (!quiet) playSound('mention');
      if (!quiet) attention(isDM ? shownName(m.author.id) : `${nameOf(m.author.id, ch?.guild_id)} em #${ch?.name}`);
      if (!quiet) notify(isDM ? shownName(m.author.id) : `${nameOf(m.author.id, ch?.guild_id)} (#${ch?.name})`, S.prefs.notifPreview === false ? 'Nova mensagem' : (inviteText(themeText(mentionText(text, ch?.guild_id))) || 'Anexo'), () => go(ch.guild_id || '@me', ch.id), m.channel_id);
    } else if (counts && !isDM && !quiet) playSound('message');
    renderRail(); renderSide(); updateTitle();
  } else ack(m.channel_id);
}
// ---- sincronização entre aparelhos ----
// lido em outro aparelho: tira a não lida e a menção, fecha a notificação daquela conversa e atualiza o número do ícone
// na hora (antes o celular só sabia no próximo READY, e as notificações do que já foi lido no PC continuavam lá)
function onReadState(d) {
  if (d.tab && d.tab === tabId) return; // eco do meu próprio "lido"
  closeNotifs(d.channel_id);
  const u = S.unread[d.channel_id];
  if (!u && !S.mentions[d.channel_id]) return;
  if (!d.latest && u?.last_id && u.last_id > d.last_id) return; // chegou mensagem nova depois do ponto lido lá
  delete S.unread[d.channel_id]; delete S.mentions[d.channel_id];
  renderRail(); renderSide(); updateTitle();
}
// configurações mudadas em outro aparelho: aplica aqui sem recarregar (menos as que são só desta máquina)
// outro aparelho/aba mudou ajustes: junta com os daqui (mergeRemote), sem perder o que ainda não foi enviado daqui
function onSettingsSync(d) {
  if (!d.settings || (d.tab && d.tab === tabId)) return;
  if (!S.synced) return; // ainda carregando: o GET /me/settings do início já traz a versão mais nova
  if (mergeRemote(d.settings)) { prefsChanged(); if (voice) for (const uid of voice.peers.keys()) voice.applyVolume(uid); } // volumes mudados em outro aparelho
}
function prefsChanged() {
  dropMutedDMs(); // conversa silenciada no outro aparelho
  applyTheme(); renderRail(); renderSide(); renderMembers();
}
S.onPrefsMerged = prefsChanged; // a resposta do envio trouxe mudanças de outro aparelho
// modo foco ligado/desligado (e o fim do horário escolhido): atualiza o selo na barra do perfil
document.addEventListener('focus-mode', () => { if (ready) renderSide(); });
setInterval(() => { const f = S.prefs.focusUntil; if (typeof f === 'number' && f <= Date.now()) { delete S.prefs.focusUntil; savePrefs(); if (ready) { renderSide(); toast('Modo foco terminou: os servidores voltaram a avisar'); } } }, 30000);
// outra aba do app neste navegador mudou as preferências (state.js): aplica aqui também
document.addEventListener('prefs-changed-elsewhere', () => { if (!ready) return; applyTheme(); syncThrottle(voice); renderRail(); renderSide(); renderMembers(); });
// este aparelho está em uso? (janela em foco, visível e com mexida nos últimos 2 min) — o servidor repassa aos outros
let lastActive = null, lastInput = Date.now();
const devKind = () => (desktop ? 'desktop' : matchMedia('(pointer: coarse)').matches ? 'mobile' : 'web');
function reportActive() {
  const on = document.hasFocus() && !document.hidden && Date.now() - lastInput < 120e3;
  if (on === lastActive || ws?.readyState !== 1) return;
  lastActive = on; gwSend('ACTIVE', { active: on, kind: devKind() });
}
for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, () => { lastInput = Date.now(); if (!lastActive) reportActive(); }, { passive: true, capture: true });
window.addEventListener('focus', reportActive); window.addEventListener('blur', () => setTimeout(reportActive, 50));
document.addEventListener('visibilitychange', reportActive);
setInterval(reportActive, 15e3);
// página fechando (app fechado, aba fechada, F5): avisa o servidor que é saída de verdade (código 4000) e ele tira da
// sala na hora. Queda de rede não passa por aqui: o servidor segura a sala uns segundos esperando a volta (voice.resume)
addEventListener('pagehide', () => { if (voice?.channelId && ws?.readyState === 1) try { ws.close(4000, 'saindo'); } catch { } });
// voltar/avançar do navegador com a página guardada inteira (bfcache): o Chrome fechava o WebSocket sozinho ao guardar
// ("Page entered Back-Forward Cache" como erro no console) e, na volta, o onclose mostrava a faixa amarela e só
// reconectava depois de 0,5–1,5 s, contando como queda. Fora de chamada, a página fecha a conexão aqui, sem aviso, e
// abre outra na hora em que volta (o READY novo traz o que mudou). Em chamada, segue o caminho de cima (saída 4000).
let bfcacheClosed = false;
addEventListener('pagehide', (e) => {
  if (!e.persisted || voice?.channelId || !ws || ws.readyState > 1) return;
  clearTimeout(connect.t); clearTimeout(connect.open);
  const cur = ws; cur.onclose = cur.onmessage = null; try { cur.close(1000, 'bfcache'); } catch { }
  bfcacheClosed = true;
});
addEventListener('pageshow', (e) => { if (!e.persisted || !bfcacheClosed) return; bfcacheClosed = false; if (S.token) connect(); });
// Celular (app Android e navegador do celular), fora de chamada (BG6): com o app escondido, a conexão fica aberta até 5 min
// (voltar nesse tempo é na hora, nada a refazer) e depois fecha sem aviso, como no bfcache acima: menos bateria e dados, e
// os outros te veem fora em vez de "online" num celular no bolso. Ao voltar, abre outra na hora (o READY novo traz o que
// mudou), sem recarregar a tela. O Android congela o app escondido e o timer pode não rodar: escondido por 5 min ou mais
// também reconecta direto, sem esperar o ping da conexão velha falhar. Em chamada nada muda (o serviço da chamada segura
// tudo, mobile/ CallService); no computador também não (a aba escondida segue recebendo e avisando).
export const PARK_MS = 5 * 60e3;
const parkMs = () => window.__lcParkMs || PARK_MS; // testes: scripts/segundo-plano-janela-test.mjs
let parkT = 0, parkHiddenAt = 0, parked = false;
const parkable = () => devKind() === 'mobile' && !voice?.channelId;
function park() {
  parkT = 0;
  if (!document.hidden || !parkable() || !ws || ws.readyState > 1) return;
  clearTimeout(connect.t); clearTimeout(connect.open);
  const cur = ws; cur.onclose = cur.onmessage = null; try { cur.close(1000, 'segundo plano'); } catch { }
  parked = true;
}
document.addEventListener('visibilitychange', () => {
  clearTimeout(parkT); parkT = 0;
  if (document.hidden) { parkHiddenAt = Date.now(); parkT = setTimeout(park, parkMs()); return; }
  const long = parkHiddenAt && Date.now() - parkHiddenAt >= parkMs(); parkHiddenAt = 0;
  if (!S.token) return;
  if (parked) { parked = false; connect(); return; }
  if (long && parkable() && ws && ws.readyState <= 1) { // congelado: a conexão velha quase certamente já caiu no servidor
    clearTimeout(connect.t); clearTimeout(connect.open);
    const cur = ws; cur.onclose = cur.onmessage = null; try { cur.close(1000, 'segundo plano'); } catch { }
    connect();
  }
});
// ---- reputação: limite de envio aplicado pela comunidade ----
const softmuteUntil = (gid) => { const t = gid && member(gid, S.me.id)?.softmute_until; return t && t > Date.now() ? t : 0; };
export function renderSoftmute() {
  const bar = $('#softmute-bar'); if (!bar) return;
  const ch = channelById(S.view.cid), on = !!softmuteUntil(ch?.guild_id);
  bar.classList.toggle('hidden', !on); if (!on) return bar.replaceChildren();
  const wait = S.slowUntil?.[ch.guild_id] > Date.now() ? Math.ceil((S.slowUntil[ch.guild_id] - Date.now()) / 1000) : 0;
  bar.replaceChildren(icon('shield', 16), h('span', h('b', 'Envio limitado pela comunidade. '),
    'Várias pessoas marcaram suas mensagens recentes; até a moderação analisar, você envia 1 mensagem a cada pouco tempo.',
    wait ? h('b.sm-wait', ` Próxima em ${wait >= 60 ? Math.floor(wait / 60) + ':' + String(wait % 60).padStart(2, '0') : wait + ' s'}.`) : null));
  clearTimeout(renderSoftmute.t); if (wait) renderSoftmute.t = setTimeout(renderSoftmute, 1000);
}
function onRepCase(d) {
  if (d.resolved) return;
  const g = guild(d.guild_id); if (!g) return;
  toast(`${nameOf(d.user_id, d.guild_id)} foi limitado(a) em ${g.name}: ${d.flaggers} pessoas marcaram as mensagens. Menu do servidor → Reputação para analisar.`);
}
// voltou para a janela com a conversa aberta: o que chegou enquanto isso ganha a linha "Novas" e a tarja antes do ack (antes
// marcava como lido direto, e a pessoa não via onde começavam as novas)
window.addEventListener('focus', () => {
  const cid = S.view.cid; if (!cid || vcChatHidden(channelById(cid))) return;
  const un = S.unread[cid]; if (un?.first_id && !unreadHeld(cid) && $('#msgs')) showUnreadOnReturn(cid, un);
  ack(cid);
});
