// Entrada do app (index.html): carrega os módulos, liga os módulos de fora (initX com as funções do app), o gancho de
// testes (window.__lc) e a abertura. O app em si está dividido em módulos próprios (gateway.js, nav.js, side.js, chat.js…).
// modo demonstração (/demo): troca o armazenamento por memória ANTES de qualquer módulo ler (public/demoboot.js)
import { DEMO } from './demoboot.js';
import './iconesapp.js'; // antes de qualquer módulo desenhar um ícone
// módulos de fora primeiro, na mesma ordem de antes da divisão: o que cada um faz ao carregar (ouvintes, timers) segue a mesma ordem
import './nativetest.js';
import './nativepip.js'; // app Android: transmissão na janelinha do sistema (BG4)
import './streamwatch.js'; // transmissão travando: relatório automático para o administrador
import './mymessages.js';
import './changelog.js';
import { initTips } from './tips.js';
initTips(); // aviso dos botões de ícone no estilo do app (painel de voz, chamada, barra do usuário, atalhos do servidor)
import './fxui.js';
import './voicefx.js';
import './fxicons.js';
import './gifs.js';
import './mediasafe.js';
import { initKinds } from './chkinds.js';
import './mediafavs.js';
import './media.js';
import './steamcard.js';
import { initEvents } from './events.js';
import { initGames } from './games.js';
import './upload.js';
import './backoff.js';
import { loadPublicOrigin, loadIcons } from './util.js';
import { inviteOfficial, takeHandoff } from './official.js';
import './timestamp.js';
import { S, api, user, guild, channelById, nameOf, applyTheme, savePrefs, alertAllowed, prefetch, prefetchDiscover } from './state.js';
import { openingChannel } from './lastspot.js';
import { isPhone } from './phone.js';
import './voice.js';
import { playSound } from './sounds.js';
import './music.js';
import './soundboard.js';
import './quick.js';
import './chpreview.js';
import { chName } from './chnames.js';
import './reorder.js';
import './livepip.js';
import './zoom.js';
import './freeze.js';
import './awaypause.js'; // GIFs e vídeos sem som param com a janela minimizada ou fora de foco
import './board.js';
import './code.js';
import './clips.js';
import './lite.js';
import './ptt.js';
import { initRemote } from './remotegate.js';
import './polls.js';
import { initLfg, openLfgCreate } from './lfg.js';
import { peekDiscoverTab } from './gamestabs.js';
import { initIntents, openIntentModal } from './intents.js';
import { initBora } from './bora.js';
import { initVoiceWatch } from './voicewatch.js';
import './banners.js'; // avisos flutuantes empilhados (radar M13)
import { initReminders } from './reminders.js';
import { eventModal } from './events.js';
import './callrate.js';
import './vrrfix.js';
import './codecs.js';
import './ux.js';
import { arrivalStart } from './chegada.js';
import { lazy } from './lazy.js';
import { initForum } from './forum.js';
import { initWatch, pendingWatch } from './watchgate.js';
import { initCallInvite, canCallInvite, sendCallInvite } from './callinvite.js';
import './ui.js';
import './themeeditor.js';
import './themes.js';
import './card.js';
import './mod.js';
import './voicemsg.js';
import './plugins.js';
import './mobile.js'; // celular: altura com teclado, gaveta e barra do topo que se ajusta
import { initActivity, refreshFeedView, activityOf, gameTitle } from './activity.js';
import './translate.js';
import { initDiag } from './diag.js';
import { initPwa } from './pwa.js';
import { e2eePrefetch } from './e2ee.js';
import './rum.js';
import './motion.js';
import { initAppUpdate, latestDesktop } from './appupdate.js';
import { voice, pendingInvite, setPendingInvite, $, gwSend, showAuth, logout, connect, onEvent, bootFromSnapshot } from './gateway.js';
import { updateTitle } from './unread.js';
import { openSettings, go, ctxSettings } from './nav.js';
import { renderSide } from './side.js';
import { toggleFavPost, favPostChanged, isFav, openFavs, moveFav } from './favs.js';
import { watchFriend, joinVoice, voiceToggle } from './userbar.js';
import { profile, openDM, userMenu } from './usermenu.js';
import { setGalleryChat, renderMain } from './mainview.js';
import { renderMessages, ctxFor } from './chat.js';
import { reactionFace, shareClipModal, attachEl } from './msgcards.js';
import { react, jumpTo } from './msgactions.js';
import { setInboxTab, showInbox, remindersChanged } from './inbox.js';
import { renderMembers } from './members.js';
import { renderActiveNow } from './home.js';
import { renderVoiceUI } from './stage.js';
import { watchOnly } from './share.js';
const clipsMod = lazy('clips', () => import('./clipsgallery.js')); // carregado só quando usado (lazy.js)
const filesMod = lazy('files', () => import('./files.js')); // carregado só quando usado (lazy.js)
export { voiceDragging } from './side.js';
applyTheme();

// gancho de depuração/testes automatizados
initRemote({ savePrefs, send: gwSend, channelId: () => voice?.channelId || null, voice: () => voice, name: (uid) => nameOf(uid, channelById(voice?.channelId)?.guild_id) || user(uid).display_name, rerender: () => renderVoiceUI() });
initKinds({ go, renderMain: () => renderMain(), profile: (a, uid) => profile(a, uid), mdCtx: (gid) => ctxFor(gid), chName, attachEl: (f) => attachEl(f), jumpTo: (mid) => jumpTo(mid),
  react: (m, e, add) => react(m, e, add), reactionFace: (e) => reactionFace(e), galleryChat: (cid, on) => setGalleryChat(cid, on) });
initForum({ go, isFav: (id) => isFav(id), toggleFavPost: (p) => toggleFavPost(p), favPostChanged: (id, t) => favPostChanged(id, t), renderMain: () => renderMain(), profile: (a, uid) => profile(a, uid), userMenu: (e, uid) => userMenu(e, uid), mdCtx: (gid) => ctxFor(gid), attachEl: (f) => attachEl(f), chName });
// "A fim de jogar": o painel Ativo agora redesenha; o plano B abre o formulário do LFG já preenchido
initBora({ go, joinVoice, channelById, voice: () => voice, eventModal: (gid, pre) => eventModal(gid, null, pre), redraw: () => { refreshFeedView(); if (S.view.gid && S.view.gid !== '@me') renderSide(); } });
initReminders({ go, jumpTo: (mid) => jumpTo(mid), inboxChanged: () => remindersChanged() });
initVoiceWatch({ go, joinVoice, renderSide: () => { if (S.view.gid && S.view.gid !== '@me') renderSide(); } });
initIntents({ go, joinVoice, channelById, redraw: () => refreshFeedView(), openLfg: (pre) => { go('@me', 'lfg'); setTimeout(() => openLfgCreate(pre), 50); },
  showPanel: () => { if (S.view.kind !== 'home') go('@me'); setTimeout(() => document.getElementById('home')?.classList.add('an-open'), 50); } });
initLfg({ onPosts: () => { refreshFeedView(); if (S.view.gid && S.view.gid !== '@me') renderSide(); }, intent: (pre) => openIntentModal(pre), go, joinVoice, channelById, settings: (k) => openSettings(k, ctxSettings()), profile: (a, uid) => profile(a, uid), inVoice: () => !!voice?.channelId, voiceChannel: () => (voice?.channelId && channelById(voice.channelId)?.type === 2 ? voice.channelId : '') });
clipsMod.ready((m) => m.initClipsGallery({ go, jumpTo: (mid) => jumpTo(mid), share: (c) => shareClipModal(c) }));
filesMod.ready((m) => m.initFiles({ go, jumpTo: (mid) => jumpTo(mid) }));
initDiag(() => voice); initPwa(); setTimeout(initAppUpdate, 1500); // aviso de versão nova do app desktop (depois da abertura, sem atrasá-la)
// Watch Together (public/watch.js): convidar = convite para a chamada com a atividade 'watch'
initWatch({ send: gwSend, voice: () => voice, channelById, goCall: (ch) => go(ch.guild_id || '@me', ch.id), rerender: () => { if (voice?.active) renderVoiceUI(); },
  inviteCandidates: () => { const ch = voice?.channelId && channelById(voice.channelId); if (!ch?.guild_id) return [];
    const ids = new Set([...[...S.rels.values()].filter(r => r.type === 1).map(r => r.user?.id || r.id), ...(guild(ch.guild_id)?.members?.keys() || [])]);
    const on = (u) => (S.users.get(u)?.status && S.users.get(u).status !== 'offline' ? 0 : 1);
    return [...ids].filter(u => u && canCallInvite(u)).sort((a, b) => on(a) - on(b)); },
  invite: (uid) => sendCallInvite(uid, { activity: 'watch' }),
  streams: () => (voice?.channelId ? [...S.voice.values()].filter(v => v.channel_id === voice.channelId && v.screen && v.user_id !== S.me.id).map(v => v.user_id) : []),
  watchStream: (uid) => { watchOnly(uid); renderVoiceUI(); } });
initCallInvite({ go, joinVoice, voice: () => voice, channelById, guild, activityOf, gameTitle, onWatchInvite: (cid) => pendingWatch(cid), onPending: () => { if (S.view.kind === 'home') { S.redrawHome?.(); refreshFeedView(); } } });
initEvents({ go, joinVoice: (cid) => joinVoice(cid), profile: (a, uid) => profile(a, uid), playSound: (n) => { if (alertAllowed('mention')) playSound(n); } });
initGames({ profile: (a, uid) => profile(a, uid), go, openSettings: (k) => openSettings(k, ctxSettings()), onDeals: () => updateTitle(), playSound: (n) => { if (alertAllowed('mention')) playSound(n); }, openInbox: (tab) => { setInboxTab(tab); showInbox(); } });
initActivity({ openDM, profile: (a, uid) => profile(a, uid), userMenu: (e, uid) => userMenu(e, uid), go, joinVoice, watchFriend, voice: () => voice, openSettings: (k) => openSettings(k, ctxSettings()), renderActiveNow, renderMembers: () => { if ($('#members')) renderMembers(); }, renderSide: () => renderSide() });
// testes: importa um módulo do app pelo mesmo endereço (com a versão dele, server/static.js) que o app usa, para pegar a mesma instância
const modUrl = (f) => document.querySelector(`link[rel="modulepreload"][href^="/${f}?"]`)?.getAttribute('href')
  || ((v) => v && `/${f}?v=${v}`)(document.querySelector('meta[name="lc-lazy"]')?.content.split(' ').find(x => x.startsWith(f + ':'))?.slice(f.length + 1)) || './' + f + new URL(import.meta.url).search;
// com os pacotes (server/bundle.mjs) não há módulo solto: o pacote lc-mods aponta para todos, com a mesma instância do app
const lcMods = document.querySelector('meta[name="lc-mods"]')?.content;
const lcImport = (f) => (lcMods ? import(lcMods).then(m => m.default[f] || Promise.reject(new Error('módulo fora do pacote: ' + f))) : import(modUrl(f)));
window.__lc = { S, updateTitle: () => updateTitle(), savePrefs, onEvent: (t, d) => onEvent(t, d), import: lcImport, get voice() { return voice; }, go, joinVoice, openFavs, moveFav, jumpTo, renderMessages, voiceToggle: (k) => voiceToggle(k), openSettings: (k) => openSettings(k, { voice, logout, go, gid: S.view.gid }) };

// =============== Boot ===============
(async function boot() {
  if (DEMO) return void import('./demo.js').then(m => m.startDemo()).catch((e) => { console.error('demonstração', e); location.replace('/'); }); // sem conta e sem servidor
  const m = location.pathname.match(/^\/invite\/([\w-]+)/);
  if (m) setPendingInvite(m[1], new URLSearchParams(location.search).get('sala')); // ?sala=: "Chamar no WhatsApp" (public/whatsapp.js)
  const sv = location.pathname.match(/^\/s\/(\d{1,24})\/?$/); // link de servidor público (rail.js "Copiar link do servidor")
  if (sv) setPendingInvite('s:' + sv[1]);
  // /convite/<código>: código de cadastro (server/signup.js). Guardado na aba para valer mesmo indo e voltando de "Entrar"
  const sc = location.pathname.match(/^\/convite\/([\w-]{4,40})\/?$/);
  if (sc) { try { sessionStorage.setItem('lc_signup', sc[1]); } catch { /* sem armazenamento: vale só nesta tela */ window.__lcSignup = sc[1]; } history.replaceState(null, '', '/' + location.hash); }
  // endereço oficial para os links que o app gera (util.js); aberto por um endereço antigo: convite para ir ao oficial
  loadPublicOrigin().then((pub) => inviteOfficial({ pub, S, api })).catch(() => { });
  await takeHandoff(S); // chegou do endereço antigo com #handoff=…: continua logado aqui (public/official.js)
  if (!S.token) { if (m || sv || sc) arrivalStart(m ? 'convite' : sv ? 'publico' : 'cadastro'); return showAuth(pendingInvite || sc ? 'register' : 'login'); } // public/chegada.js
  // a conexão (WebSocket) pelo túnel leva de 0,3 s a 1,3 s para abrir: enquanto isso, os pedidos que o app sempre faz
  // depois do READY já saem (state.js prefetch) e a tela monta com o último READY guardado (public/bootcache.js)
  connect();
  prefetch(['/me/settings', '/bora', '/intents', '/call-invites']); e2eePrefetch(); latestDesktop();
  // as mensagens do canal que a 1ª tela abre (o do endereço ou o último, lastspot.js) também: sem esperar o READY
  const oc = openingChannel(location.hash, isPhone()); if (oc) prefetch([`/channels/${oc}/messages?limit=50`]);
  if (/^#\/@me\/discover\/?$/.test(location.hash)) prefetchDiscover(peekDiscoverTab()); // abrindo direto no Descobrir: as fontes dele também
  bootFromSnapshot();
  setTimeout(() => (window.requestIdleCallback || setTimeout)(() => loadIcons()), 1500); // os ícones que a 1ª tela não usa
})();
// celular sem zoom (pedido do usuário): o Safari do iPhone ignora user-scalable=no do viewport (index.html); a pinça é barrada
// aqui. O toque duplo sai pelo touch-action: manipulation (style.css)
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
// Versão web: sem o menu do navegador no clique direito (Voltar, Recarregar, Salvar como, Imprimir…), pedido do usuário.
// Os menus do Resenha abrem como sempre (eles mesmos chamam preventDefault). Fica o do navegador só em campo de digitação
// (colar, corretor), quando o Resenha não tem menu ali. App de PC (o Electron não mostra menu nenhum) e toque longo no
// celular (menu do Android em link e imagem, seleção de texto) ficam como estavam.
const TYPING = 'textarea, [contenteditable]:not([contenteditable="false"]), input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=reset], [type=range], [type=color], [type=file], [type=image])';
let lastPointer = { type: '', at: 0 };
addEventListener('pointerdown', (e) => { lastPointer = { type: e.pointerType, at: Date.now() }; }, { capture: true, passive: true });
if (!window.lcDesktop) document.addEventListener('contextmenu', (e) => {
  if (e.defaultPrevented) return;
  const touch = e.pointerType === 'touch' || e.pointerType === 'pen' || (lastPointer.type !== 'mouse' && lastPointer.type && Date.now() - lastPointer.at < 2000);
  if (touch || (e.target instanceof Element && e.target.closest(TYPING))) return;
  e.preventDefault();
});
