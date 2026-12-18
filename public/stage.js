// Palco da chamada: quadros (câmera, tela, avatar), layouts, visibilidade e qualidade dos vídeos, e clipes.
import { fxBadge } from './fxui.js';
import { speakOverlaySync } from './speakoverlay.js';
import { h, icon, avatar, parsePos, imgUrl, noteStep } from './util.js';
import { S, user, channelById, nameOf, toast, menu, popout, closeFloating, desktop, savePrefs, CH, chCan, guild, canInvite } from './state.js';
import { callOnWhatsApp } from './whatsapp.js';
import { playSound } from './sounds.js';
import { openSoundboard } from './soundboard.js';
import { volumeControl } from './quick.js';
import { chName } from './chnames.js';
import { updatePip } from './livepip.js';
import { peekTile, peekSync } from './peek.js';
import { zoomControls, pruneZoom } from './zoom.js';
import { boardCanvas, boardTools, annotTools, clearBoard, pruneBoardCanvases } from './board.js';
import { codeTile, keepEditorFocus } from './code.js';
import { lazy } from './lazy.js';
import { syncAutoClip, stopAutoClip, autoClipsOn } from './autoclip.js';
import { startBuffer, stopBuffer, stopAllBuffers, pruneBuffers, clipping, saveClip, saveClipTrim, clipLengths, clipKeys, clipSecs, lenLabel, clipDest } from './clips.js';
import { syncThrottle } from './lite.js';
import { syncGlobalPtt } from './ptt.js';
import { syncCallButtons } from './thumbar.js';
import { sync as syncMobileCall, touchPhone, phoneCall } from './mobilecall.js';
import { controlling as remoteControlling } from './remotegate.js';
import { watchTile, watchVoiceChanged } from './watchgate.js';
import { toggle as uiToggle } from './ui.js';
import { styleName } from './themes.js';
import { activityOf, refreshFeedView, gameTitle } from './activity.js';
import { swapIcon, animOn } from './motion.js';
import { voice, $, gwSend, roomVoice } from './gateway.js';
import { botTile } from './botmusic.js';
import { teamBadge, rivalOf, TEAMS } from './voicerooms.js';
import { appBadge } from './appver.js';
import { readyButton, readyPanel } from './readycheck.js';
import { syncReplay, replayButton, replayStrip } from './ouvir15.js';
import { openSettings, ctxSettings } from './nav.js';
import { renderSide } from './side.js';
import { voiceAct, fxButton, trackLastCall, joinVoice, voiceToggle, activityButton, watchFriend } from './userbar.js';
import { refreshGamePanel } from './gamepanel.js';
import { muteIco, userMenu } from './usermenu.js';
import { sheet } from './sheet.js';
import { saidaAudio, saidaBotao } from './saidaaudio.js';
import { backCloses } from './backclose.js';
import { netSig, netBad } from './netsig.js';
import { callBubble } from './callbubble.js';
import { anchorRight } from './inbox.js';
import { noiseMenu, startShare, pipCtx, stopSharing, mediaDevs, camOptItems, screenOptItems, watchOnly, watchOptItems, ctxOpts, shareKeyHint, syncLive, hideGameOffer, healthPill, streamItems, streamControls, clipButton, liveShareModal } from './share.js';
const rpgMod = lazy('rpg', () => import('./rpg.js')); // carregado só quando usado (lazy.js)
const myClipsMod = lazy('myclips', () => import('./myclips.js')); // carregado só quando usado (lazy.js)
// =============== Voz: palco ===============
// tela cheia num <video> próprio fora da árvore que se redesenha: o nativo mostrava pause/minutagem e piscava preto quando a sala era redesenhada
// follow (celular): devolve a transmissão de agora da pessoa. Quem transmite pode refazer o envio (qualidade, fonte) e o
// fluxo antigo acaba; aí a tela cheia troca para o novo em vez de fechar (só fecha se nada novo chegar em 3 s)
export function fullscreenStream(stream, clip, follow) { // clip { key, who }: botão de clipe na tela cheia
  const v = h('video', { autoplay: true, playsInline: true, muted: true, disablePictureInPicture: true });
  v.muted = true; v.srcObject = stream;
  // controles só com o mouse mexendo: parado por 2,5 s (ou fora da tela), somem junto com o cursor
  const bar = h('div.fs-ctl', { onclick: (e) => e.stopPropagation() }, clip && clipButton(clip.key, clip.who, 'fs-btn'),
    h('button.fs-btn', { title: 'Sair da tela cheia (Esc)', onclick: (e) => { e.stopPropagation(); exit(); } }, icon('shrink', 18)));
  const box = h('div.fsbox.idle', { onclick: () => exit(), title: 'Clique para sair (Esc)' }, v, bar);
  let idleT = 0;
  const wake = () => { box.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => box.classList.add('idle'), 2500); };
  box.addEventListener('mousemove', wake); box.addEventListener('mouseleave', () => { clearTimeout(idleT); box.classList.add('idle'); });
  let unBack = null, cur = stream, seek = 0; // unBack: celular sem tela cheia de verdade, o voltar fecha a camada
  const exit = () => { if (document.fullscreenElement === box) document.exitFullscreen?.().catch(() => { }); else gone(); };
  const ended = () => {
    if (!follow) return exit();
    let n = 0; clearInterval(seek);
    seek = setInterval(() => { const ns = follow(); if (ns && ns !== cur && ns.active) { clearInterval(seek); cur.removeEventListener('inactive', ended); cur = ns; v.srcObject = ns; v.play?.().catch(() => { }); ns.addEventListener('inactive', ended); } else if (++n >= 30) { clearInterval(seek); exit(); } }, 100);
  };
  const gone = () => { clearTimeout(idleT); clearInterval(seek); cur.removeEventListener('inactive', ended); box.remove(); v.srcObject = null; unBack?.(); unBack = null; if (touchPhone()) try { screen.orientation?.unlock?.(); } catch { } };
  box.addEventListener('fullscreenchange', () => { if (document.fullscreenElement !== box) gone(); });
  stream.addEventListener('inactive', ended);
  document.body.append(box); v.play?.().catch(() => { });
  // celular: a transmissão é quase sempre deitada (jogo, filme); com a tela cheia o navegador deixa girar sozinho.
  // iPhone não tem tela cheia para um bloco da página: a camada cobre a tela e girar o aparelho continua valendo
  const over = () => { box.classList.add('fs-over'); unBack = backCloses(() => { unBack = null; gone(); }); };
  if (!box.requestFullscreen) { if (touchPhone()) over(); else gone(); return; }
  box.requestFullscreen().then(() => { if (touchPhone()) screen.orientation?.lock?.('landscape').catch(() => { }); }).catch(() => { if (touchPhone() && box.isConnected) over(); else gone(); });
}
const waitAvatar = (u) => { const a = avatar(u, 96, { status: false }); a.classList.add('vwait-av'); return a; }; // câmera ligando: o avatar até o 1º quadro
const vidCache = new Map(); // reaproveita <video> para não piscar a cada atualização
function videoFor(key, stream, muted = true) {
  let v = vidCache.get(key);
  if (!v || v.srcObject !== stream) {
    // fluxo trocado no mesmo quadro (câmera renegociada): já tinha imagem, não volta ao avatar
    const had = v && !v.classList.contains('nofr');
    if (v) v.srcObject = null; v = h('video' + (had ? '' : '.nofr'), { autoplay: true, playsInline: true, muted }); v.srcObject = stream; vidCache.set(key, v); v.play?.().catch(() => { });
    // até o 1º quadro o vídeo fica transparente e o quadro mostra o avatar (câmera) ou "conectando" (transmissão), não preto
    const shown = v, ready = () => { if (had) return; shown.classList.remove('nofr'); const t = shown.closest('.tile'); if (t) { t.classList.remove('waitvid'); t.querySelectorAll(':scope > .vwait, :scope > .vwait-av').forEach(e => e.remove()); } }; // aviso e vídeo trocam no mesmo quadro (com fade, ficavam sobrepostos ou com um vazio no meio)
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(ready); else v.addEventListener('loadeddata', ready, { once: true });
  }
  else if (v.paused) v.play?.().catch(() => { }); // o navegador pausa <video> removido da tela; ao voltar à sala ele ficava congelado
  return v;
}
// avisa o servidor de quais transmissões estou assistindo (tela visível agora)
export function syncWatching(want) {
  const cur = S.watching, next = new Set(want || []);
  for (const id of next) if (!cur.has(id)) gwSend('STREAM_WATCH', { target: id, watching: true });
  for (const id of cur) if (!next.has(id)) gwSend('STREAM_WATCH', { target: id, watching: false });
  S.watching = next;
}
// ---------- quadros da chamada ----------
// fundo com as cores do perfil: tema (degradê) > banner > cor do banner > cor predominante do avatar
const avTint = new Map();
function avatarTint(u) {
  if (!u.avatar) return null;
  if (avTint.has(u.avatar)) return avTint.get(u.avatar);
  avTint.set(u.avatar, null);
  const img = new Image(); img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 24;
      const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 24, 24);
      const d = x.getImageData(0, 0, 24, 24).data; let r = 0, g = 0, b = 0, w = 0;
      for (let i = 0; i < d.length; i += 4) { // pesa as cores vivas: média de cinza não diz nada
        const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]), k = (d[i + 3] / 255) * (0.15 + (mx - mn) / 255);
        r += d[i] * k; g += d[i + 1] * k; b += d[i + 2] * k; w += k;
      }
      if (!w) return;
      const hex = '#' + [r, g, b].map(v => Math.round(v / w).toString(16).padStart(2, '0')).join('');
      avTint.set(u.avatar, hex);
      document.querySelectorAll(`.utile[data-uid="${u.id}"]`).forEach(t => paintTile(t, u));
    } catch { /* imagem de outro domínio sem CORS: fica o fundo padrão */ }
  };
  img.src = imgUrl(u.avatar, 32); // só a cor média: a versão pequena basta
  return null;
}
function paintTile(t, u) {
  const tp = u.theme_primary, ta = u.theme_accent;
  let bg = null, kind = '';
  if (tp && ta) { bg = `linear-gradient(160deg, ${tp}, ${ta})`; kind = 'theme'; t.style.setProperty('--ring', ta); }
  else if (u.banner) { { const bp = parsePos(u.banner_pos); bg = `${bp.x}% ${bp.y}% / cover url("${imgUrl(u.banner, 600 * Math.min(3, bp.z || 1)).replace(/"/g, '%22')}")`; } kind = 'banner'; }
  else { const c = u.banner_color || avatarTint(u); if (c) { bg = `linear-gradient(160deg, ${c}, color-mix(in srgb, ${c} 45%, #000))`; kind = 'color'; } }
  t.dataset.bg = kind;
  if (bg) t.style.setProperty('--tbg', bg); else t.style.removeProperty('--tbg');
  return t;
}
// grade que cabe no palco: testa de 1 a n colunas e fica com o maior quadro 16:9 que cabe sem rolar
function fitStage() {
  const grid = document.querySelector('#stage .grid.fit'); if (!grid) return;
  const n = grid.querySelectorAll(':scope > .tile').length; if (!n) return;
  const gap = 12, W = grid.clientWidth - 32, H = grid.clientHeight - 32;
  if (W <= 0 || H <= 0) return;
  let best = 0;
  for (let c = 1; c <= n; c++) {
    const r = Math.ceil(n / c), w = Math.min((W - gap * (c - 1)) / c, ((H - gap * (r - 1)) / r) * 16 / 9);
    if (w > best) best = w;
  }
  lastTw = Math.max(120, Math.floor(Math.min(best, 1280))) + 'px';
  grid.style.setProperty('--tw', lastTw);
}
// painel de qualidade por transmissão: o que está CHEGANDO (resolução, fps, bitrate, perda), áudio e escolha da camada
function qstatsPanel(uid) {
  const body = h('div.qs-body', 'medindo…'), pref = voice.layerPref?.[uid] ?? 'auto';
  const lb = (v, label) => h('button.qs-layer' + (pref === v ? '.on' : ''), { onclick: (e) => { e.stopPropagation(); voice.setLayerPref(uid, v); } }, label);
  return h('div.qstats', { 'data-uid': uid, onclick: (e) => e.stopPropagation(), ondblclick: (e) => e.stopPropagation() }, body,
    h('div.qs-layers', lb('auto', 'Auto'), lb(0, 'Baixa'), lb(1, 'Média'), lb(2, 'Alta')));
}
let qsTimer = null;
let barMore = false; // celular: o "Mais" da barra da chamada está aberto
export function pollQstats() {
  if (qsTimer) return;
  qsTimer = setInterval(async () => {
    const el = S.qstats && document.querySelector('.qstats[data-uid]');
    if (!el) { clearInterval(qsTimer); qsTimer = null; return; }
    const uid = el.dataset.uid, s = await voice.streamStats(uid), body = el.querySelector('.qs-body');
    if (!body) return;
    if (!s) { body.textContent = 'Sem dados de recepção.'; return; }
    const L = ['Baixa', 'Média', 'Alta'];
    if (s.tunnel) {
      body.replaceChildren(
        h('div', h('b', s.w ? `${s.w}×${s.h}` : '—'), ` · ${s.fps ?? '—'} FPS recebidos`),
        h('div', `${s.kbps != null ? (s.kbps >= 1000 ? (s.kbps / 1000).toFixed(1) + ' Mbps' : s.kbps + ' kbps') : '—'} · ping ${s.rtt ?? '—'} ms · folga ${s.delay} ms`),
        h('div', { title: 'Sem ligação direta com o servidor (VPN desligada ou rede sem IPv6). A Resenha testa de tempos em tempos e volta sozinha.' }, icon('wifi', 12), ' Pela conexão do site (sem ligação direta)', s.freezes ? ` · ${s.freezes} cortes` : ''),
        h('div', `Áudio da transmissão: ${s.audio ? 'ligado' : 'sem áudio'} · Camada: ${s.layerPref === 'auto' ? 'auto' : L[s.layerPref]}`));
      return;
    }
    body.replaceChildren(
      h('div', h('b', s.w ? `${s.w}×${s.h}` : '—'), ` · ${s.fps ?? '—'} FPS recebidos`),
      h('div', `${s.kbps != null ? (s.kbps >= 1000 ? (s.kbps / 1000).toFixed(1) + ' Mbps' : s.kbps + ' kbps') : '—'} · perda ${s.loss ?? '—'}%${s.jitter != null ? ' · jitter ' + s.jitter + ' ms' : ''}`),
      h('div', icon('wifi', 12), ` Conexão ${s.quality}`, s.freezes ? ` · ${s.freezes} travadas` : ''),
      h('div', `Áudio da transmissão: ${s.audio ? 'ligado' : 'sem áudio'} · Camada: ${s.layerPref === 'auto' ? 'auto (' + (L[s.layer] || '—') + ')' : L[s.layerPref]}`));
  }, 1000);
}
const STAGE_LAYOUTS = [
  { id: 'auto', label: 'Automático', hint: 'Grade; clique numa transmissão para destacá-la' },
  { id: 'grid', label: 'Grade', hint: 'Todos do mesmo tamanho' },
  { id: 'spot', label: 'Destaque + faixa', hint: 'Um grande, os outros embaixo' },
  { id: 'sidebar', label: 'Principal + miniaturas', hint: 'Um grande, os outros na lateral' },
  { id: 'side', label: 'Lado a lado', hint: 'Duas colunas iguais' },
  { id: 'cinema', label: 'Cinema', hint: 'Só a transmissão em destaque' },
];
// miniatura de cada layout (caixas desenhadas com CSS grid; a primeira caixa é a "principal")
const LAYOUT_MINI = { auto: 4, grid: 4, spot: 4, sidebar: 4, side: 2, cinema: 1 };
const layoutMini = (id) => h('div.lmini.lm-' + id, Array.from({ length: LAYOUT_MINI[id] }, (_, i) => h('i' + (i === 0 ? '.main' : ''))), id === 'auto' && h('b.lmauto', 'A'));
// painel de layout do palco: miniaturas clicáveis + opções
function layoutMenu(e) {
  const btn = e.currentTarget;
  if (document.querySelector('.layoutpop')) return closeFloating();
  const cur = () => (STAGE_LAYOUTS.some(l => l.id === S.prefs.stageLayout) ? S.prefs.stageLayout : 'auto');
  const grid = h('div.lgrid');
  const draw = () => grid.replaceChildren(...STAGE_LAYOUTS.map(l => h('button.lopt' + (cur() === l.id ? '.on' : ''), { title: l.hint, onclick: () => { S.prefs.stageLayout = l.id; savePrefs(); renderVoiceUI(); draw(); } },
    layoutMini(l.id), h('span.lname', l.label), h('small', l.hint))));
  const opt = (k, label, hint) => h('div.lrow', h('div', h('b', label), h('small', hint)), uiToggle(S.prefs[k] !== false, (v) => { S.prefs[k] = v; savePrefs(); renderVoiceUI(); applyVisibility(); }));
  draw();
  const pop = popout(btn, h('div.lpanel', h('div.lhead', icon('layout', 18), h('b', 'Layout do palco')), grid,
    h('div.lsep'),
    opt('showNoVideo', 'Mostrar participantes sem vídeo', 'Desligado: só câmeras e transmissões no palco (a voz de todos continua)'),
    opt('followSpot', 'Acompanhar destaques da sala', 'Quando alguém destaca uma transmissão, ela abre grande para você'),
    opt('autoPause', 'Pausar vídeo fora da tela', 'Economiza banda: quadros escondidos pausam o vídeo (o áudio continua)')));
  pop.classList.add('layoutpop'); anchorRight(pop, btn, 8);
}
// pausa automática: o vídeo de uma transmissão que não está à vista (quadro oculto, rolado para fora, janela minimizada) pausa no servidor após 4 s
const tileVis = new Map(), pauseTimers = new Map();
const visObs = new IntersectionObserver((es) => { for (const en of es) tileVis.set(en.target.dataset.sid, en.isIntersecting); applyVisibility(); }, { threshold: 0.05 });
// câmeras: o tamanho do quadro (ResizeObserver, sem forçar layout) escolhe a camada do simulcast; fora de vista, pausa
const camVis = new Map(), camW = new Map(), camTimers = new Map();
const camObs = new IntersectionObserver((es) => { for (const en of es) camVis.set(en.target.dataset.uid, en.isIntersecting); applyCamFlow(); }, { threshold: 0.05 });
const camSize = new ResizeObserver((es) => { for (const en of es) camW.set(en.target.dataset.uid, en.contentRect.width); applyCamFlow(); });
const camLayerFor = (w) => { const px = w * Math.min(2, window.devicePixelRatio || 1); return px <= 400 ? 0 : px <= 800 ? 1 : 2; }; // camadas: 1/4, 1/2 e cheia de ~1280
export function applyCamFlow() {
  if (!voice?.active || !voice.sfu?.ready) return;
  const inStage = S.view.cid === voice.channelId, keep = S.prefs.autoPause === false || !!document.pictureInPictureElement;
  for (const [uid, p] of voice.peers) {
    if (![...p.consumers.values()].includes('cam')) continue;
    const show = !S.prefs.hiddenVideo?.[uid] && (keep || (inStage && !document.hidden && camVis.get(uid) === true));
    if (camW.has(uid)) voice.camFlow(uid, { layer: camLayerFor(camW.get(uid)) });
    if (show) { clearTimeout(camTimers.get(uid)); camTimers.delete(uid); voice.camFlow(uid, { paused: false }); }
    else if (!camTimers.has(uid) && !p.camPaused) camTimers.set(uid, setTimeout(() => { camTimers.delete(uid); voice.camFlow(uid, { paused: true }); }, 4000));
  }
}
function observeTiles() {
  visObs.disconnect(); tileVis.clear(); camObs.disconnect(); camSize.disconnect(); camVis.clear();
  document.querySelectorAll('#stage .tile.screen[data-sid]').forEach(t => visObs.observe(t));
  document.querySelectorAll('#stage .tile.utile[data-uid]').forEach(t => { if (t.dataset.uid !== S.me.id && t.querySelector('video')) { camObs.observe(t); camSize.observe(t); } });
  applyVisibility(); applyCamFlow();
}
function applyVisibility() {
  if (!voice?.active) return;
  const inStage = S.view.cid === voice.channelId, keep = !inStage || S.prefs.autoPause === false || document.pictureInPictureElement || document.fullscreenElement || document.documentElement.classList.contains('native-pip'); // janela flutuante/PiP (também a do app Android, nativepip.js)/tela cheia continuam exibindo
  for (const uid of S.watching) {
    if (voice.closedStreams.has(uid)) continue;
    const show = keep || (!document.hidden && tileVis.get(uid) === true);
    if (show) { clearTimeout(pauseTimers.get(uid)); pauseTimers.delete(uid); if (voice.autoPaused?.has(uid)) voice.flowVideo(uid, false); }
    else if (!pauseTimers.has(uid) && !voice.autoPaused?.has(uid)) pauseTimers.set(uid, setTimeout(() => { pauseTimers.delete(uid); voice.flowVideo(uid, true); }, 4000));
  }
  for (const uid of [...(voice.autoPaused || [])]) if (!S.watching.has(uid)) voice.autoPaused.delete(uid); // parou de assistir: nada a retomar
}
document.addEventListener('visibilitychange', () => { applyVisibility(); applyCamFlow(); });
document.addEventListener('fullscreenchange', applyVisibility);
document.addEventListener('lc-native-pip', applyVisibility);
let lastTw = null; // tamanho calculado na última vez: a grade redesenhada já nasce com ele (sem piscar)
// palco estreito (painel de chat aberto, janela pequena): os botões da transmissão sobem para uma linha própria acima da barra, sem sobrepor os botões da chamada
function markNarrow() { const st = document.getElementById('stage'); if (st) st.classList.toggle('narrow', st.clientWidth < 1000); }
const stageObs = new ResizeObserver(() => { markNarrow(); fitStage(); });
let observedStage = null;
export function releaseStage() { if (observedStage && !observedStage.isConnected) { stageObs.unobserve(observedStage); observedStage = null; } } // palco antigo (ver releaseOldScreens)
function watchStage() {
  const st = document.getElementById('stage');
  if (st !== observedStage) { if (observedStage) stageObs.unobserve(observedStage); if (st) stageObs.observe(st); observedStage = st; }
  fitStage();
}

// nome do jogo de uma transmissão: a janela de jogo escolhida (mandada por quem transmite) ou o "Jogando X" da pessoa
export function streamGameName(uid, v = S.voice.get(uid)) {
  if (!v?.screen) return null;
  const mine = uid === S.me?.id, t = mine ? voice?.streamTitle?.() : v.screen_title;
  if (t) return t;
  const a = activityOf(uid); return a ? gameTitle(a) : null;
}
// resolução e FPS ao vivo ao lado do nome, para quem assiste ("1920×1080 · 58 fps"; pedido do usuário, 06/12). O FPS é o de
// quadros mostrados na tela: presentedFrames do requestVideoFrameCallback, lido uma vez por segundo (nada a cada quadro).
// Fica no <video> (reaproveitado entre redesenhos), para o número não sumir a cada render; 2 s sem quadro: 0 fps.
// Quem transmite (prévia) e navegador sem requestVideoFrameCallback: só a resolução, como antes
function liveInfo(vid, info, viewer) {
  vid._info = info; // o rótulo de agora: o render troca o elemento, o <video> fica (QA, #68: redesenhando a cada 0,3 s, o "0 fps" não chegava)
  const show = () => { const el = vid._info; if (el) el.textContent = vid.videoWidth ? `${vid.videoWidth}×${vid.videoHeight}` + (viewer && vid._fps != null ? ` · ${vid._fps} fps` : '') : ''; };
  vid.onresize = vid.onloadedmetadata = show; show();
  if (!viewer || !vid.requestVideoFrameCallback) return;
  const sample = (first) => {
    if (!first && !info.isConnected) return; // a 1ª leitura vem do render, antes de o quadro entrar na página
    const stall = setTimeout(() => { if (vid._info?.isConnected) { vid._fps = 0; show(); } }, 2000);
    vid.requestVideoFrameCallback((now, m) => {
      clearTimeout(stall); const last = vid._fpsAt;
      // menos de 0,5 s desde a última leitura (outro redesenho começou outra leitura): mantém a base, senão o número não
      // mudava com o palco redesenhando sem parar
      if (last && now - last.t <= 500) { setTimeout(sample, 1000); return; }
      if (last && now - last.t < 2500) { vid._fps = Math.max(0, Math.round((m.presentedFrames - last.n) * 1000 / (now - last.t))); show(); }
      vid._fpsAt = { n: m.presentedFrames, t: now };
      setTimeout(sample, 1000);
    });
  };
  sample(true);
}
const screenLabel = (who, uid, v, info) => { const g = streamGameName(uid, v); return h('div.label', icon('screen', 14), h('span.sl-who', who), g ? h('span.sl-game', { title: g }, g) : h('span.sl-game.sl-plain', 'tela'), info); };
const seenLive = new Set(); // transmissões já vistas nesta sala: só as novas começam fechadas
// transmissão que acabou de parar: se a mesma pessoa volta a transmitir logo (trocou de janela em "Alterar janela", ou a
// captura reiniciou), quem estava assistindo continua assistindo, em vez de ter que clicar em Assistir de novo
const recentLive = new Map(), RELIVE_MS = 20e3; // chave -> { t, open }
function autoClosed() {
  const now = new Set();
  if (voice.active) for (const v of S.voice.values()) {
    if (v.channel_id !== voice.channelId || !v.screen || v.user_id === S.me.id) continue;
    const k = voice.channelId + ':' + v.user_id; now.add(k);
    if (!seenLive.has(k)) {
      seenLive.add(k);
      const prev = recentLive.get(k); recentLive.delete(k);
      if (S.autoWatch?.uid === v.user_id && S.autoWatch.exp > Date.now()) { S.focus = 's:' + v.user_id; S.autoWatch = null; } // veio do botão "Assistir" do feed: abre direto
      else if (!(prev?.open && Date.now() - prev.t < RELIVE_MS)) voice.closeStream(v.user_id);
    }
  }
  for (const k of [...seenLive]) if (!now.has(k)) { seenLive.delete(k); recentLive.set(k, { t: Date.now(), open: !voice.closedStreams.has(k.slice(k.indexOf(':') + 1)) }); }
  for (const [k, r] of recentLive) if (Date.now() - r.t > RELIVE_MS) recentLive.delete(k);
}
// pedidos seguidos na mesma rodada (mutar 10x pelo atalho, entrar + câmera + estado) viram UM redesenho, com o estado final.
// Antes cada um redesenhava a lista lateral e o palco inteiros na hora (~400 elementos por vez).
let vuiQ = 0; // 1 = só as falas, 2 = completo
export function voiceUpdate(speakOnly) {
  if (!speakOnly) { syncGlobalPtt(voice); trackLastCall(); speakOverlaySync(() => voice); syncCallButtons(voice); syncMobileCall(); syncReplay(voice); } // botões da miniatura na barra de tarefas (public/thumbar.js) // painel por cima do jogo (I1): liga/desliga junto com a chamada // entrou/saiu da chamada: liga/desliga o push-to-talk global (só avisa o app se mudou)
  const want = speakOnly ? 1 : 2; if (vuiQ >= want) return;
  const first = !vuiQ; vuiQ = want;
  if (first) queueMicrotask(() => { const k = vuiQ, t0 = performance.now(); vuiQ = 0; renderVoiceUI(k === 1); if (k !== 1) { applyCamFlow(); watchVoiceChanged(); } noteStep(k === 1 ? 'voz: quem fala' : 'voz: palco e lista', t0); }); // câmera nova com a sala fora da tela também pausa
}
// aba/janela escondida: quem está falando não é desenhado (ninguém vê); ao voltar, um redesenho põe em dia
let speakStale = false;
document.addEventListener('visibilitychange', () => { if (!document.hidden && speakStale && voice) { speakStale = false; renderVoiceUI(true); } });
// Configurações → Clipes mudou algo que exige recomeçar a gravação (duração, placa de vídeo, ligar/desligar)
document.addEventListener('voice-rerender', () => { if (voice?.active) renderVoiceUI(); });
// regras obrigatórias ainda não aceitas: barra fixa embaixo da sala, com "Ler e aceitar as regras" (onboarding.js)
function rulesBar(stage, gid) {
  const host = stage.parentElement; if (!host) return;
  const need = !!gid && S.rulesGate?.needsRules(gid), old = host.querySelector(':scope > .rules-vbar');
  if (!need) return void old?.remove();
  if (!old) host.append(h('div.rules-vbar', { role: 'status' }, icon('shield', 18), h('span', 'Aceite as regras do servidor para entrar na sala e participar.'),
    h('button.btn.sm', { type: 'button', 'data-k': 'rules-open', onclick: () => S.rulesGate?.rulesModal(gid) }, 'Ler e aceitar as regras')));
}
export function renderVoiceUI(speakOnly) {
  if (!voice?.active || voice.screen) hideGameOffer();
  if (speakOnly) {
    if (document.hidden) { speakStale = true; return; }
    // só as classes de "falando"; o ping já é medido 1x por segundo (antes cada fala disparava uma medição extra)
    document.querySelectorAll('.tile[data-uid],.avatar[data-uid]').forEach(e => { const u = e.dataset.uid; e.classList.toggle('speaking', voice.speaking.has(u)); e.classList.toggle('sbplay', voice.sbActive.has(u)); });
    return;
  }
  renderSide(); refreshFeedView();
  autoClosed(); // transmissão nova de outra pessoa começa fechada
  updatePip(pipCtx);
  if (!voice.active) { stopAllBuffers(); stopAutoClip(); for (const v of vidCache.values()) v.srcObject = null; vidCache.clear(); pruneBoardCanvases(new Set()); } // saiu da sala: nada do palco fica preso
  syncThrottle(voice);
  // alguém da sala mudou "Permitir que minha voz entre em clipes": a mistura de áudio dos clipes é montada no começo da
  // gravação, então recomeça sem (ou com) a voz da pessoa
  if (voice.active) { const nc = [...S.voice.values()].filter(v => v.channel_id === voice.channelId && v.noclip).map(v => v.user_id).sort().join() + '|' + !!S.prefs.clipVoiceOff; if (lastNoClip !== null && nc !== lastNoClip) stopAllBuffers(); lastNoClip = nc; } else lastNoClip = null;
  recOwn();
  const stage = $('#stage'); if (!stage) return syncRec(), syncWatching(null);
  const ch = channelById(S.view.cid); if (!ch || ![1, 2].includes(ch.type)) return syncRec(), syncWatching(null);
  const dm = ch.type === 1, gid = ch.guild_id;
  rulesBar(stage, gid);
  const members = roomVoice(ch.id);
  const inRoom = voice.channelId === ch.id;
  const tiles = [], live = new Set();
  let heroLeft = 1; // estilo Pop 5 (pop.css .btn.hero): só o 1º "Assistir" leva a assinatura; no máximo 1 por tela
  const nm = (uid) => dm ? user(uid).display_name : nameOf(uid, gid);
  for (const v of members) {
    if (v.bot) { tiles.push(botTile(v, gid)); continue; }
    const uid = v.user_id, mine = uid === S.me.id, p = voice.peers.get(uid);
    const rival = inRoom && !mine && rivalOf(uid); // do outro time: nada da câmera nem da transmissão chega (server/sfu.js)
    const cam = mine ? voice.cam : (S.prefs.hiddenVideo?.[uid] || rival ? null : p?.streams.cam), scr = mine ? voice.screen : p?.streams.screen;
    if (!v.screen) voice.closedStreams.delete(uid);
    if (rival && v.screen) {
      tiles.push(h('div.tile.cstream.rivalstream', { 'data-key': 's:' + uid }, h('div.cs', icon('lock', 32), h('b', `${nm(uid)} está transmitindo`), h('span.cs-game', `${TEAMS[v.team].name}: a transmissão fica só para quem é desse time`))));
    } else if (scr && v.screen && !mine && voice.closedStreams.has(uid)) {
      // multistream (como no Discord): "Assistir" fecha as outras e fica só com esta; o olho junta ao palco, mantendo as que
      // você já está assistindo (e o destaque)
      tiles.push(h('div.tile.cstream', { 'data-key': 's:' + uid }, h('div.cs', icon('screen', 36), h('b', `${nm(uid)} está transmitindo`), streamGameName(uid, v) && h('span.cs-game', streamGameName(uid, v)),
        h('div.cs-acts',
          h('button.btn.green' + (heroLeft-- > 0 ? '.hero' : ''), { title: 'Assistir só esta (fecha as outras transmissões abertas)', onclick: (e) => { e.stopPropagation(); watchOnly(uid); renderVoiceUI(); } }, 'Assistir'),
          h('button.cs-multi', { title: 'Assistir junto com as outras (multistream): entra no palco sem mudar o destaque', 'aria-label': 'Assistir junto com as outras transmissões', onclick: (e) => { e.stopPropagation(); voice.openStream(uid); renderVoiceUI(); } }, icon('eye', 18))))));
    } else if (scr && v.screen) {
      const key = 's:' + uid; live.add(key);
      const vid = mine && !S.selfPreview && S.annot !== key ? h('div.selfpause', h('span.live.sp-live', 'Ao vivo'), h('b', 'Sua transmissão continua ativa!'), h('span', 'Pausamos esta prévia para economizar recursos.')) : videoFor(key, scr), info = h('span.sinfo');
      // clipe = vídeo + áudio da transmissão + tudo da Resenha: voz de quem transmite e de todos na sala (com os efeitos de voz),
      // bot de música e soundboard. Na transmissão ao vivo nada disso vai (lá a voz segue separada, como voz da call)
      if (!mine && !clipsAuto(false) && clipping(key)) stopBuffer(key); // desligou os clipes: para de gravar
      if (!mine && clipsAuto(false) && inRoom) startBuffer(key, scr, [{ g: 'game', stream: p?.screenAudioEl?.raw }, ...voice.clipTracks()], voice.getCtx(), { native: false, tap: voice.screenTap(uid) }); // a sua: recOwn
      if (vid.tagName === 'VIDEO') liveInfo(vid, info, !mine);
            const sctl = streamControls({ key, uid, mine, scr, inRoom, who: nm(uid) });
            tiles.push(h('div.tile.screen' + (vid.classList.contains('nofr') ? '.waitvid' : '') + (S.focus === key ? '.focus' : '') + (S.annot === key ? '.annotating' : '') + (remoteControlling(uid) ? '.controlling' : '') + (S.room?.cid === voice.channelId && S.room.spot === key ? '.spotlit' : ''), { 'data-key': key, 'data-sid': uid, 'data-uid': uid, onclick: () => { if (touchPhone() && vid.tagName === 'VIDEO') return fullscreenStream(scr, inRoom ? { key, who: nm(uid) } : null, () => voice.peers.get(uid)?.streams.screen); S.focus = S.focus === key ? null : key; renderVoiceUI(); },
              // duplo clique: tela cheia (no 1º teste, cliques repetidos no vídeo procuravam isso)
              ondblclick: (e) => { if (S.annot === key || e.target.closest('button, input, .sctl, .annot-bar, .snote')) return; fullscreenStream(scr, inRoom ? { key, who: nm(uid) } : null); },
              oncontextmenu: (e) => menu(e, [!mine && { node: volumeControl(voice, uid, 'screen', 'Volume da transmissão de ' + nm(uid)) }, !mine && '-', ...streamItems({ key, uid, mine, scr, inRoom, who: nm(uid) }, e)]) }, vid, vid.classList.contains('nofr') && h('div.vwait', icon('screen', 28), h('span', mine ? 'Iniciando a prévia…' : `Conectando à transmissão de ${nm(uid)}…`)), !mine && v.screen_note && h('div.snote', icon('screen', 22), h('b', v.screen_note === 'closed' ? 'A janela transmitida foi fechada' : v.screen_note === 'away' ? 'O jogo não está na tela' : 'Janela minimizada'), h('span', v.screen_note === 'closed' ? `${nm(uid)} precisa escolher outra fonte.` : v.screen_note === 'away' ? `A imagem volta quando ${nm(uid)} voltar para o jogo.` : `A imagem volta quando ${nm(uid)} restaurar a janela.`)), mine && healthPill(), mine && (voice.fse?.state === 'confirmed' || voice.captureBlack) && h('button.blackwarn', { title: 'Como corrigir', onclick: (e) => { e.stopPropagation(); liveShareModal(); } }, icon('screen', 18), h('span', voice.fse?.state === 'confirmed' ? 'Tela cheia exclusiva: use "Janela sem bordas" no jogo. Clique para ver as opções.' : 'Transmissão preta — jogos em tela cheia exclusiva/anti-cheat bloqueiam a captura. Use "Janela sem bordas".')), sctl, vid.tagName === 'VIDEO' && boardCanvas('s:' + uid, { interactive: S.annot === key, video: vid }), S.annot === key && vid.tagName === 'VIDEO' && h('div.annot-bar', annotTools('s:' + uid, () => { S.annot = null; renderVoiceUI(); })), vid.tagName === 'VIDEO' && zoomControls(key, vid, scr), S.qstats === key && !mine && qstatsPanel(uid),
        screenLabel(nm(uid), uid, v, info)));
    } else if (v.screen && !mine && !inRoom && !dm && chCan(ch, CH.CONNECT)) {
      tiles.push(peekTile({ uid, cid: ch.id, name: nm(uid), game: streamGameName(uid, v), face: avatar(user(uid), 40, { status: false }), onWatch: () => watchFriend(uid, ch) })); // espiar antes de entrar (peek.js)
    } else if (v.screen && !mine && (!inRoom || !voice.closedStreams.has(uid))) {
      // transmitindo, mas o vídeo ainda não chegou (fora da sala ou entrando agora): o quadro já entra no lugar dele, para a
      // grade montar uma vez só (antes ela pulava de 2+2+1 para 2×3 quando o vídeo chegava)
      tiles.push(h('div.tile.screen.waitvid', { 'data-key': 's:' + uid, 'data-uid': uid }, h('div.vwait', icon('screen', 28), h('span', inRoom ? `Conectando à transmissão de ${nm(uid)}…` : `${nm(uid)} está transmitindo`)),
        screenLabel(nm(uid), uid, v, null)));
    }
    const ckey = 'c:' + uid;
    if (cam && v.video) live.add(ckey);
    const mirrored = cam && v.video && (mine ? !!S.prefs.camMirror : !!v.mirror); // "Inverter a imagem" de quem liga a câmera vale para todos
    const camVid = cam && v.video ? videoFor(ckey, cam) : null;
    const t = h('div.tile.utile' + (inRoom && v.team ? '.t-' + v.team : '') + (rival ? '.rival' : '') + (cam && v.video ? '.hasvid' : '') + (camVid?.classList.contains('nofr') ? '.waitvid' : '') + (mirrored ? '.mirrored' : '') + (voice.speaking.has(uid) ? '.speaking' : '') + (voice.sbActive.has(uid) ? '.sbplay' : '') + (netBad(uid) ? '.netbad' : ''), { 'data-uid': uid, 'data-key': ckey, oncontextmenu: (e) => userMenu(e, uid, gid), onclick: () => { S.focus = S.focus === ckey ? null : ckey; renderVoiceUI(); } },
      ...(cam && v.video ? [camVid, camVid.classList.contains('nofr') && waitAvatar(user(uid))] : [avatar(user(uid), 96, { status: false })]),
      h('div.label', muteIco(v), v.deaf && icon('headoff', 14), styleName(h('span', nm(uid)), user(uid).name_style), teamBadge(v), fxBadge(v.fx), v.prio && h('span.vr-prio', { title: 'Falando com prioridade' }, icon('megaphone', 13)), appBadge(v), netSig(uid)),
      callBubble(uid),
      // opções do participante à vista (antes só no clique direito): volume, silenciar, desativar vídeo, parar de assistir
      inRoom && h('button.tmore', { title: 'Opções de ' + nm(uid), 'aria-label': 'Opções de ' + nm(uid), onclick: (e) => { e.stopPropagation(); userMenu(e, uid, gid); } }, icon('more', 16)));
    tiles.push(paintTile(t, user(uid)));
  }
  const room = S.room?.cid === voice.channelId ? S.room : null;
  if (inRoom && room?.wb) tiles.push(h('div.tile.wbtile', { 'data-key': 'wb' }, boardCanvas('wb', { interactive: true }), h('div.wbbar', boardTools('wb', [h('button.ibtn', { title: 'Destacar / voltar à grade', onclick: () => { S.focus = S.focus === 'wb' ? null : 'wb'; renderVoiceUI(); } }, icon('expand', 16)), h('button.ibtn', { title: 'Fechar a lousa para todos', onclick: () => { clearBoard('wb'); voice.send('ROOM_ACT', { act: 'wb', on: false }); } }, icon('x', 16))]))));
  { const wt = inRoom && watchTile(); if (wt) tiles.push(wt); }
  if (inRoom && room?.code) tiles.push(codeTile({ onFocus: () => { S.focus = S.focus === 'code' ? null : 'code'; renderVoiceUI(); }, onClose: () => voice.send('ROOM_ACT', { act: 'code', on: false }) }));
  // a Mesa de RPG carrega na 1ª vez que aparece (lazy.js) e entra no próximo desenho
  if (inRoom && room?.rpg && !rpgMod.m) rpgMod.load().then(() => renderVoiceUI(), () => { });
  if (inRoom && room?.rpg && rpgMod.m) tiles.push(rpgMod.m.rpgTile({ onFocus: () => { S.focus = S.focus === 'rpg' ? null : 'rpg'; renderVoiceUI(); }, onClose: () => voice.send('ROOM_ACT', { act: 'rpg', on: false }) }));
  const hasScreen = tiles.some(t => t.classList.contains('screen') || t.classList.contains('cstream'));
  const allTiles = tiles.length; // antes dos filtros: o botão de layout (onde se religa o filtro) não pode sumir por causa dele
  const phoneParts = phoneCall() && hasScreen && inRoom; // celular: a transmissão fica com o palco e os participantes vão para uma folha (botão no pé)
  if ((S.hideMembers || phoneParts) && hasScreen) tiles.splice(0, tiles.length, ...tiles.filter(t => !t.classList.contains('utile'))); // oculta os participantes: só as transmissões
  // "Mostrar participantes sem vídeo" desligado (painel de layout): só quem tem câmera, transmissões, lousa e código ficam no
  // palco; a voz de todo mundo continua. Se não sobrar nada com vídeo, mostra todos (palco vazio confundiria)
  if (S.prefs.showNoVideo === false) { const vis = tiles.filter(t => !t.classList.contains('utile') || t.classList.contains('hasvid')); if (vis.length) tiles.splice(0, tiles.length, ...vis); }
  for (const [k, v] of [...vidCache]) if (!live.has(k)) { v.srcObject = null; vidCache.delete(k); } // solta o fluxo na hora (sem esperar o GC)
  pruneZoom(live); pruneBoardCanvases(new Set([...live, ...(inRoom && room?.wb ? ['wb'] : [])]));
  if (inRoom) pruneBuffers(live);
  syncAutoClip({ voice, clipCtx, clipFlash }); // clipes automáticos da sua transmissão (autoclip.js)
  syncRec();
  syncWatching(inRoom ? members.filter(v => v.screen && v.user_id !== S.me.id && !rivalOf(v.user_id) && !voice.closedStreams.has(v.user_id) && voice.peers.get(v.user_id)?.streams.screen).map(v => v.user_id) : null);
  const hasFocus = tiles.some(t => t.dataset.key === S.focus);
  const screens = tiles.filter(t => t.classList.contains('screen')); // várias transmissões e nenhuma em destaque: grade com todas, do mesmo tamanho
  // layouts nomeados (preferência sincronizada): auto = comportamento clássico (grade, ou destaque ao clicar)
  const layout = STAGE_LAYOUTS.some(l => l.id === S.prefs.stageLayout) ? S.prefs.stageLayout : 'auto';
  let focusTile = hasFocus && tiles.length > 1 ? tiles.find(t => t.dataset.key === S.focus) : null; // sozinho no palco não há o que minimizar: fica a grade normal
  if (layout === 'grid' || layout === 'side') focusTile = null;
  else if (['spot', 'sidebar', 'cinema'].includes(layout) && tiles.length > 1 && !focusTile) focusTile = screens[0] || tiles[0]; // sem destaque escolhido: a primeira transmissão
  const btn = (ic, title, on, fn, cls = '') => swapIcon(h('button.roundbtn' + (on ? '.off' : '') + cls, { title, onclick: fn, oncontextmenu: cls.startsWith('.mic') ? noiseMenu : null }, icon(ic, 24)), 'bar-' + ic.replace(/(off|set)$/, ''), !!on); // ícone novo entra com fade + desfoque
  syncLive();
  // fora da sala o botão Entrar não some com o mouse fora do palco (.joinbar, features.css): era o único jeito de entrar
  // celular: uma linha só com microfone, fone, câmera, tela e sair; efeitos, atividades, mão e soundboard vão para o "Mais"
  // (antes os 9 botões quebravam em duas linhas e o de sair ficava sozinho embaixo; radar V1)
  const more = (el) => { el?.classList?.add('more-narrow'); return el; };
  const noShare = phoneCall() && !desktop && !voice.screen && !navigator.mediaDevices?.getDisplayMedia;
  const bar = h('div.bar' + (inRoom ? '' : '.joinbar') + (inRoom && barMore ? '.more-open' : ''), inRoom ? [
    // centro = sala e transmissão; microfone, fone, câmera, efeitos, soundboard e música ficam no painel da esquerda
    // (em tela estreita o painel some: aí eles voltam a aparecer aqui, .solo-narrow)
    btn(voice.muted ? 'micoff' : 'mic', voice.muted ? 'Ativar microfone (clique direito: redução de ruído)' : 'Silenciar (clique direito: redução de ruído)', voice.muted, () => voiceToggle('mute'), '.mic.solo-narrow'),
    btn(voice.deafened ? 'headoff' : 'headset', 'Ensurdecer', voice.deafened, () => voiceToggle('deaf'), '.deaf.solo-narrow'),
    ctxOpts(btn('video', 'Câmera (clique direito: escolher a câmera)', !!voice.cam, () => voiceAct(() => voice.toggleCam()), '.solo-narrow'), async () => camOptItems(await mediaDevs())),
    inRoom && saidaAudio(renderVoiceUI) && saidaBotao(), // app Android: alto-falante, celular, fone com fio ou Bluetooth (saidaaudio.js, #156)
    !noShare && ctxOpts(btn('screen', voice.screen ? 'Configurar a transmissão (qualidade, fonte, áudio) · clique direito: opções rápidas' : 'Transmitir tela', false, startShare, voice.screen ? '.sharing' : ''), async () => [...screenOptItems(), ...(watchOptItems().length ? ['-', ...watchOptItems()] : [])]),
    more(fxButton(24, true, '.solo-narrow')),
    more(activityButton(24)), // Atividades: Watch Together, música, chamar pra jogar, lousa, código (userbar.js)
    more(readyButton(ch)), // "Todo mundo pronto?" com 3 ou mais na chamada (public/readycheck.js)
    h('button.roundbtn.solo-narrow.more-narrow', { title: voice.deafened ? 'Soundboard indisponível (ensurdecido)' : 'Soundboard', disabled: voice.deafened, style: voice.deafened ? { opacity: .4, cursor: 'not-allowed' } : null, onclick: (e) => openSoundboard(e.currentTarget, voice, { openSettings: (k) => openSettings(k, ctxSettings()) }) }, icon('soundboard', 24)),
    more(replayButton(voice, '', true)), // "Ouvir os últimos 15 segundos" (no computador fica no painel de voz)
    // transmitindo: a bola vermelha da ponta vira "Parar transmissão" (mesmo tamanho das outras) no lugar do "Sair da chamada";
    // para sair da chamada continua o botão do painel de voz (ou parar a transmissão e o Sair volta aqui)
    h('button.roundbtn.only-narrow.morebtn' + (barMore ? '.on' : ''), { type: 'button', title: barMore ? 'Menos opções' : 'Mais opções', 'aria-label': 'Mais opções', 'aria-expanded': String(barMore), onclick: () => { barMore = !barMore; renderVoiceUI(); } }, icon('more', 24)),
    voice.screen ? btn('screenoff', 'Parar transmissão' + shareKeyHint() + ' — você continua na chamada', false, () => stopSharing(), '.red.stopshare')
      : btn('callleave', 'Sair da chamada', false, () => voice.leave(), '.leave'),
  ] : !dm && !chCan(ch, CH.CONNECT) ? h('div.vc-noconnect', icon('lock', 16), 'Você não tem permissão para entrar nesta sala')
    : S.prefs.joinBtn === 'compact' ? h('button.btn.green.join.sm.join-compact.hero', { onclick: () => joinVoice(ch.id) }, icon(dm ? 'callstart' : 'voice', 16), dm ? 'Atender' : 'Entrar')
    : h('button.btn.green.join.hero', { style: { minWidth: '220px', minHeight: '46px', fontSize: '16px' }, onclick: () => joinVoice(ch.id) }, dm ? 'Atender / entrar na chamada' : 'Entrar na sala de voz'));
  // "Entrar" do topo só quando o palco não mostra o dele (Watch Together cobrindo a barra); dentro da sala, nunca. Os dois
  // juntos eram a mesma ação repetida
  document.querySelector('.vc-join-top')?.classList.toggle('hidden', !!inRoom || !stage.classList.contains('wt-cover'));
  // botão de layout no topo do palco (à direita): mostra o layout atual e abre o painel com as miniaturas
  const slot = document.getElementById('vc-layout-slot');
  if (slot) slot.replaceChildren(...(inRoom && allTiles > 1 ? [h('button#vc-layout' + (document.querySelector('.layoutpop') ? '.open' : ''), { title: 'Mudar o layout do palco', onclick: layoutMenu }, icon('layout', 18), h('span', STAGE_LAYOUTS.find(l => l.id === layout).label), icon('chevdown', 14))] : []));
  { const rp = inRoom && readyPanel(); if (rp) bar.append(rp); }
  if (inRoom && phoneCall() && replayStrip()) bar.append(replayStrip()); // celular: a linha dos 15 s em cima da barra // cartão do "Todo mundo pronto?" acima da barra
  if (phoneParts) bar.append(h('button.partbtn.mparts', { type: 'button', 'aria-label': `Participantes (${members.filter(v => !v.bot).length})`, onclick: () => openParts(ch) }, icon('users', 18), h('span', String(members.filter(v => !v.bot).length))));
  else if (hasScreen) bar.append(h('button.partbtn' + (S.hideMembers ? '.membershid' : ''), { title: S.hideMembers ? 'Mostrar participantes' : 'Ocultar participantes', onclick: () => { S.hideMembers = !S.hideMembers; renderVoiceUI(); } }, icon('caret', 16), icon('users', 18)));
  for (const t of screens) { const sid = t.dataset.sid; if (sid && sid !== S.me.id) voice.setStreamLayer(sid, focusTile && t !== focusTile ? 0 : screens.length > 2 && !focusTile ? 1 : 2); } // miniaturas e grades cheias pedem a camada menor
  const rest = focusTile ? tiles.filter(t => t !== focusTile) : tiles;
  const empty = !tiles.length; // sala vazia: o botão de entrar fica junto do texto, no meio (como no Discord)
  // quadros que entram ou saem (alguém entrou, transmissão começou): cada quadro desliza do lugar antigo para o novo e o
  // novo surge, em vez de a grade inteira saltar (FLIP, só transform/opacity). Só quando o número de quadros muda
  const wasJoin = !!stage.querySelector('.bar.joinbar'); // fora da sala (o Entrar, no pé do palco ou no meio da sala vazia)
  const flipFrom = animOn() && stage.isConnected ? new Map([...stage.querySelectorAll('.tile[data-key]')].map(t => [t.dataset.key, t.getBoundingClientRect()])) : null;
  keepEditorFocus(() => stage.replaceChildren(...[
    !empty ? (focusTile ? (layout === 'cinema' ? [h('div.spot', focusTile)] : layout === 'sidebar' ? [h('div.splitwrap', h('div.spot', focusTile), h('div.strip', rest))] : [h('div.spot', focusTile), h('div.strip', rest)]) : layout === 'side' && tiles.length > 1 ? h('div.grid.sidebyside', tiles) : (() => { const gr = h('div.grid.fit', tiles); if (lastTw) gr.style.setProperty('--tw', lastTw); return gr; })()) : h('div.grid', h('div.empty', h('h2', dm ? 'Chamada' : chName(ch)), h('p', dm ? 'Ninguém está na chamada.' : 'Ninguém está nesta sala de voz ainda.'), !inRoom && bar)),
    voice.error && inRoom && h('div.verr', voice.error),
    aloneCard(ch, inRoom, members),
    !(empty && !inRoom) && bar].flat().filter(Boolean)));
  if (partSheet) partSheet.fill(); // folha de participantes aberta: acompanha quem entra e sai
  watchStage(); observeTiles(); markNarrow();
  peekSync(tiles.filter(t => t.classList.contains('peek')).map(t => t.dataset.uid));
  if (flipFrom?.size) flipTiles(stage, flipFrom);
  if (inRoom && wasJoin && animOn()) stage.querySelector(':scope > .bar')?.animate([{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2, .8, .2, 1)' }); // acabou de entrar: os controles sobem no lugar do Entrar
  watchVoiceChanged();
}
// sala de servidor só com você: um cartão no alto do palco chama a turma, pelo WhatsApp (link que já abre esta sala,
// public/whatsapp.js) ou pelo convite do servidor (no celular, com o compartilhar do sistema). Auditoria de UX, item 9
// O X fecha o cartão até o fim desta chamada (sair e entrar de novo é outra chamada: joinedAt muda)
let aloneShut = '';
function aloneCard(ch, inRoom, members) {
  if (!inRoom || ch.type !== 2 || !ch.guild_id) return null;
  const call = voice.channelId + ':' + voice.joinedAt; if (aloneShut === call) return null;
  if (members.filter(v => !v.bot).length !== 1) return null;
  const g = guild(ch.guild_id); if (!g || !canInvite(g)) return null;
  const card = h('div.vc-alone', { role: 'status' },
    h('span.vc-alone-t', icon('users', 18), 'Só você aqui. Chame a turma:'),
    h('div.vc-alone-b',
      h('button.btn.green.sm', { type: 'button', onclick: () => callOnWhatsApp(ch) }, icon('whatsapp', 16), 'Chamar no WhatsApp'),
      h('button.btn.grey.sm', { type: 'button', onclick: () => import('./rail.js').then(m => m.inviteModal(g)) }, icon('invite', 16), 'Convidar')),
    h('button.ibtn.vc-alone-x', { type: 'button', title: 'Fechar', 'aria-label': 'Fechar', onclick: () => { aloneShut = call; card.remove(); } }, icon('x', 16)));
  return card;
}
function flipTiles(stage, from) {
  const now = [...stage.querySelectorAll('.tile[data-key]')];
  if (now.length === from.size && now.every(t => from.has(t.dataset.key))) return; // mesmos quadros: nada mudou de lugar
  const ease = 'cubic-bezier(.2, .8, .2, 1)';
  for (const t of now) {
    const a = from.get(t.dataset.key), b = t.getBoundingClientRect(); if (!b.width) continue;
    if (!a) { t.animate([{ opacity: 0, transform: 'scale(.94)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: ease }); continue; }
    const dx = a.left - b.left, dy = a.top - b.top, sx = a.width / b.width, sy = a.height / b.height;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < .01 && Math.abs(sy - 1) < .01) continue;
    t.animate([{ transformOrigin: '0 0', transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transformOrigin: '0 0', transform: 'none' }], { duration: 260, easing: ease });
  }
}
// a sua transmissão grava para o clipe mesmo com a sala fora da tela (o atalho e o painel do jogo valem de qualquer canal)
function recOwn() {
  const key = 's:' + S.me.id, scr = voice.active && voice.screen;
  if (scr) voice.syncPreview(); // transmissão nativa: prévia leve, ou 30 fps se ela também alimenta o clipe próprio
  if (scr && clipsAuto(true)) startBuffer(key, scr, [{ g: 'game', stream: scr }, ...voice.clipTracks()], voice.getCtx(), { native: voice.nativeClips(), tap: voice.ownTap() });
  else if (clipping(key)) stopBuffer(key);
}
// indicador "gravando clipes" para a sala e o painel do jogo (gamepanel.js)
function syncRec() {
  const rec = clipKeys().length > 0; if (voice.active && voice.clipRec !== rec) { voice.clipRec = rec; voice.sendState(); }
  refreshGamePanel();
}
export function enableClips() { S.prefs.clipsOn = true; savePrefs(); renderVoiceUI(); toast('Clipes ativados: em alguns segundos já dá para clipar'); }
// atalho de clipe: salva os últimos segundos da transmissão em destaque (ou da primeira que está sendo gravada)
export const clipTarget = () => { const keys = clipKeys(); return [S.focus, S.ctlKey].find(k => k && keys.includes(k)) || keys[0]; };
export const hasScreenOf = (key) => !!S.voice.get(key.slice(2))?.screen;
export function clipHotkey() {
  if (!voice?.active) return clipFlash(false, 'Nenhuma transmissão');
  const key = clipTarget();
  if (!key) {
    // clipes desligados (à mão ou pelo modo leve) e a pessoa apertou o atalho de propósito: liga na hora, como o botão de
    // clipe da transmissão já faz (share.js). Antes só avisava "desativados" (o erro mais visto da telemetria de clipes)
    if (S.prefs.clipsOn === false) {
      if (S.prefs.lightPrev?.applied?.clipsOn === false) delete S.prefs.lightPrev.applied.clipsOn; // desligar o modo leve não desfaz
      delete S.prefs.clipsOn; savePrefs(); renderVoiceUI();
      clipFlash(true, 'Clipes ligados', 'já dá para clipar em alguns segundos'); // por cima do jogo, no app desktop
      return toast('Os clipes estavam desligados: liguei agora. Em alguns segundos já dá para clipar.');
    }
    clipFlash(false, 'Clipe não salvo');
    return toast(voice.screen ? 'Ative os clipes na sua transmissão (botão de clipe no quadro dela).' : 'Nenhuma transmissão sendo gravada ainda.', true);
  }
  const secs = clipSecs();
  saveClip(key, secs, { ...clipCtx(key), onCaptured: clipCaptured(secs) });
}
// quem transmite, o jogo (para agrupar em "Meus clipes", como no Discord) e onde a sala fica
export function clipCtx(key, who) {
  const uid = key.slice(2), ch = channelById(voice.channelId);
  return { channelId: voice.channelId, guildId: ch?.guild_id || null, who: who || (ch?.type === 1 ? user(uid).display_name : nameOf(uid, ch?.guild_id)), game: activityOf(uid)?.game?.title || '' };
}
// clipe capturado: aviso (por cima do jogo, no app desktop) e o som de confirmação
export const clipCaptured = (secs) => (ok) => { if (ok) { playSound('clip'); clipFlash(true, clipDest() === 'local' ? 'Clipe salvo' : 'Clipe postado', lenLabel(secs)); } else clipFlash(false, 'Clipe não salvo'); };
// aviso de clipe capturado, só para quem apertou: com o app em segundo plano (jogando), o app desktop mostra por cima do
// jogo (fora da captura, não aparece na transmissão); com o app à vista, a animação é dentro da própria página
export function clipFlash(ok, title, sub, kind) { // kind 'share': ícone de tela (atalho da transmissão)
  if (desktop?.clipFlash && !document.hasFocus()) return desktop.clipFlash({ ok, title, sub, kind });
  document.querySelector('.clipflash')?.remove();
  const el = h('div.clipflash' + (ok ? '' : '.bad'), { role: 'status', 'aria-live': 'polite' }, h('div.cf-ic', icon(ok ? (kind === 'share' ? 'screen' : 'clip') : 'x', 14)), h('b', title), sub && h('small', sub));
  document.body.append(el);
  setTimeout(() => el.remove(), 2200);
}
// clipes: ligados por padrão para as transmissões dos outros; na sua própria só se você ativar (codificar o próprio jogo duas vezes pesa)
// Com os clipes automáticos ligados (padrão), a sua também grava ao transmitir: é dela que sai o clipe automático.
let lastNoClip = null; // quem da sala não quer a voz em clipes (muda → a gravação recomeça)
const clipsAuto = (mine) => (mine ? S.prefs.clipsOn === true || autoClipsOn() : S.prefs.clipsOn !== false);
export function clipMenu(e, key, who) {
  if (!clipping(key)) return menu(e, [{ label: 'Ativar clipes', icon: 'clipsparkle', hint: `Grava os últimos ${lenLabel(Math.max(60, clipSecs()))} das transmissões em segundo plano`, fn: () => { S.prefs.clipsOn = true; savePrefs(); renderVoiceUI(); toast('Clipes ativados: em alguns segundos já dá para salvar'); } }]);
  const where = clipDest() === 'local' ? 'Guarda neste aparelho' : 'Posta no chat da sala', max = Math.max(60, clipSecs());
  menu(e, [...clipLengths.filter(n => n <= max).map(n => ({ label: `Salvar os últimos ${lenLabel(n)}`, icon: 'clip', hint: where, fn: () => saveClip(key, n, { ...clipCtx(key, who), onCaptured: clipCaptured(n) }) })),
    { label: 'Salvar e cortar…', icon: 'cliptrim', hint: `Escolhe o trecho dos últimos ${lenLabel(max)}`, fn: () => saveClipTrim(key, clipCtx(key, who)) },
    { label: 'Meus clipes…', icon: 'clip', hint: 'Os clipes guardados neste aparelho', fn: () => myClipsMod.call('openShareClip', null) }, '-',
    { label: 'Configurações dos clipes', icon: 'gear', fn: () => openSettings('clips', ctxSettings()) },
    { label: 'Desativar clipes', icon: 'x', danger: true, fn: () => { S.prefs.clipsOn = false; savePrefs(); stopAllBuffers(); renderVoiceUI(); } }]);
}


// celular com transmissão na sala: lista de quem está na chamada numa folha (nome, microfone, fone); tocar abre as opções
// da pessoa (volume, silenciar para mim...), as mesmas do ⋯ do quadro
let partSheet = null;
function openParts(ch) {
  const body = h('div.mparts-list');
  const fill = () => {
    const gid = ch.guild_id, dm = ch.type === 1, list = roomVoice(ch.id).filter(v => !v.bot);
    if (!list.length || voice.channelId !== ch.id) return partSheet?.close();
    body.replaceChildren(...list.map(v => { const u = user(v.user_id), nm = dm ? u.display_name : nameOf(v.user_id, gid);
      return h('button.mpart' + (voice.speaking.has(v.user_id) ? '.speaking' : ''), { type: 'button', 'data-uid': v.user_id, onclick: (e) => userMenu(e, v.user_id, gid) },
        avatar(u, 36, { status: false }), h('span.mp-n', nm, v.user_id === S.me.id ? h('small', ' (você)') : null),
        h('span.mp-i', muteIco(v), v.deaf && icon('headoff', 16), v.screen && icon('screen', 16))); }));
  };
  fill();
  const sh = sheet(body, { title: 'Na chamada', cls: 'mparts-sheet', onClose: () => { if (partSheet?.sh === sh) partSheet = null; } });
  partSheet = { sh, fill, close: () => sh.close() };
}
