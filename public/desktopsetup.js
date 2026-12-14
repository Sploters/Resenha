// Chamada recebida, jogo aberto no PC (atividade "Jogando"), migrações de preferências e atalhos globais do app desktop.
import { h, avatar } from './util.js';
import { S, user, notify, desktop, savePrefs, alertAllowed, confirmBox } from './state.js';
import { playSound } from './sounds.js';
import { handleKey as sbKey, syncSoundKeys, playSoundById, toggleSoundboardKey } from './soundboard.js';
import { gameChanged, liteAutoOn } from './lite.js';
import { setupPtt } from './ptt.js';
import { comboFromEvent, comboToAccel, hotkey, desktopHotkeys } from './ui.js';
import { ws, voice, gwSend } from './gateway.js';
import { attention } from './unread.js';
import { go } from './nav.js';
import { fxHotkey, joinVoice, voiceToggle } from './userbar.js';
import { clipHotkey } from './stage.js';
import { shareKey, shareHotkey, offerGameShare } from './share.js';
import { toggleReplay } from './ouvir15.js';
import { setLocalGame } from './gamepanel.js';
import { initIdle } from './idle.js';
export function incomingCall(dm, uid) {
  if (!alertAllowed('dm')) return; // não perturbe: sem toque (o cartão da chamada continua na conversa)
  const u = user(uid); document.getElementById('call-banner')?.remove();
  let n = 0; const t = setInterval(() => { if (!document.getElementById('call-banner') || ++n > 6) return clearInterval(t); playSound('ring'); }, 2600);
  const el = h('div#call-banner', avatar(u, 48, { status: false }), h('div', { style: { flex: 1 } }, h('b', u.display_name), h('div', { style: { fontSize: '13px', color: 'var(--text-muted)' } }, 'está te ligando…')),
    h('button.btn.green', { onclick: () => { el.remove(); go('@me', dm.id); joinVoice(dm.id); } }, 'Atender'), h('button.btn.red', { onclick: () => el.remove() }, 'Recusar'));
  document.body.append(el); playSound('ring');
  notify(`${u.display_name} está te ligando`, 'Chamada de voz', () => { go('@me', dm.id); }); attention(`${u.display_name} está ligando`);
  setTimeout(() => el.remove(), 30000);
}

// ---------- jogo aberto no PC -> atividade "Jogando X" (app desktop) ----------
// usa a mesma detecção da transmissão (pasta de loja/jogos, executável conhecido, janela em tela cheia). Repete a cada 20 s
// enquanto há jogo (o servidor esquece em 90 s sem notícia: app fechado/travado não deixa "Jogando" preso). O app avisa
// na hora quando um jogo abre ou fecha (onGameChanged: eventos do Windows), sem esperar os 20 s.
export let gameTimer = null, sentGame, gameTick = null; // undefined = nada enviado nesta conexão
export function startGameDetect() {
  sentGame = undefined; // (re)conectou: manda o estado de novo
  if (!desktop?.detectGame || gameTimer) return;
  const tick = gameTick = async () => {
    const share = ws?.readyState === 1; // em "Ninguém" também: o servidor só mostra para a própria pessoa, mas as horas em call contam na semana
    if (!share && !liteAutoOn() && !voice?.active) return;
    const g = await desktop.detectGame().catch(() => null), id = g?.id || null;
    gameChanged(g, voice); // modo leve automático enquanto o jogo está aberto (lite.js)
    setLocalGame(g); // painel do jogo, acima do painel de voz (gamepanel.js)
    offerGameShare(g); // na chamada e sem transmitir: "Jogando X? Transmitir" 
    if (!share) return;
    // o ícone (PNG ~10 KB) só vai quando o jogo muda ou a conexão é nova; nas outras vezes o servidor usa o que já tem
    if (g || sentGame !== null) gwSend('ACTIVITY_LOCAL', { game: g ? { id: g.id, title: g.title, steam: g.steam || null, ...(id !== sentGame && g.icon ? { icon: g.icon } : {}) } : null });
    sentGame = id;
  };
  setTimeout(tick, 3000); gameTimer = setInterval(tick, 20000);
  desktop.onGameChanged?.(() => gameTick?.());
}
export const WPE_TIP_KEY = 'lc_wpe_aviso';
async function wallpaperTip() {
  try { if (localStorage.getItem(WPE_TIP_KEY)) return; localStorage.setItem(WPE_TIP_KEY, '1'); } catch { return; }
  const ok = await confirmBox('A tela do Resenha está piscando?', 'O Wallpaper Engine está aberto. No Windows 11, com ele ligado, a janela de apps como o Resenha e o Discord às vezes pisca. Se acontecer, desligar a aceleração de hardware costuma resolver (o app reinicia). Dá para religar em Configurações → Aplicativo (desktop).', 'Desligar e reiniciar');
  if (ok) { await desktop.setSettings({ hardwareAcceleration: false }); desktop.relaunch(); }
}

// ---------- atalhos / desktop ----------
// clipe: o atalho padrão passou de Ctrl+Alt+C para F8 (tecla única, dá para apertar no meio do jogo). Quem estava no
// padrão antigo muda junto; quem escolheu outro atalho fica com o seu.
// qualidade da voz: automático passa a valer para todos (uma vez; depois cada um pode escolher outra de novo)
function migrateAbrAuto() {
  if (S.prefs.abrAutoV === 1) return;
  S.prefs.voiceBitrate = 'auto'; S.prefs.abrAutoV = 1; savePrefs(); voice?.active && voice.retuneAudio();
}
export function migrateClipKey() {
  migrateAbrAuto(); migrateAgc();
  if (S.prefs.keyClipV === 2) return;
  if (!S.prefs.keyClip || S.prefs.keyClip === 'Ctrl+Alt+KeyC') S.prefs.keyClip = 'F8';
  S.prefs.keyClipV = 2; savePrefs();
  desktop?.setSettings?.({ hotkeyClip: comboToAccel(hotkey('keyClip')) });
}
// ganho automático: v2 desligou o do navegador (aumentava o microfone nas pausas, com o ruído junto, e baixava o volume
// do microfone no Windows). v3 liga o do próprio app (public/agc-core.js: só digital, só anda enquanto você fala, com
// limitador de pico), como o Discord faz por padrão: o microfone de quem entrava costumava chegar baixo. Liga uma vez para
// quem está com o volume do microfone no padrão (100%); quem ajustou o volume à mão fica como estava. Depois vale a escolha.
function migrateAgc() {
  if (S.prefs.agcV === 3) return;
  const was = S.prefs.agc === true;
  if ((S.prefs.inputVolume ?? 100) === 100) S.prefs.agc = true;
  else if (S.prefs.agcV !== 2) S.prefs.agc = false; // não passou pela v2: o "ligado" antigo era o do navegador
  S.prefs.agcV = 3; savePrefs();
  if (voice?.active && was !== (S.prefs.agc === true)) voice.rebuildMic?.();
}
export function setupDesktop() {
  if (setupDesktop.done) return; setupDesktop.done = true;
  initIdle(); // janela fora de foco/minimizada: animações sem fim e vídeos em loop param (idle.js)
  // Wallpaper Engine aberto (desktop/main.js): no Windows 11, com ele ligado, a janela de apps Chromium/Electron às vezes
  // pisca (causa fora do app). Oferece uma vez, neste aparelho, o contorno: desligar a aceleração de hardware
  desktop?.onWallpaperEngine?.(wallpaperTip);
  desktop?.getSettings?.().then(s => { if (s?.wallpaperEngine && s.hardwareAcceleration !== false) wallpaperTip(); }).catch(() => { });
  const typing = (t) => /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName) || t?.isContentEditable;
  // "Últimos 15 segundos": com o app em foco a mesma tecla pode chegar pela página e pelo atalho global, e segurar a tecla
  // repete o aviso: o que vier em menos de 600 ms do anterior é o mesmo aperto
  let rpAt = -1e9; const replayKey = () => { const n = performance.now(), dup = n - rpAt < 600; rpAt = n; if (!dup) toggleReplay(voice); };
  addEventListener('keydown', (e) => {
    if (!(typing(e.target) && !e.ctrlKey && !e.altKey) && sbKey(e, voice)) return;
    const c = comboFromEvent(e);
    if (c && c === hotkey('keyMute')) { e.preventDefault(); voiceToggle('mute'); }
    if (c && c === hotkey('keyDeafen')) { e.preventDefault(); voiceToggle('deaf'); }
    if (c && c === hotkey('keyClip')) { e.preventDefault(); clipHotkey(); }
    if (c && c === hotkey('keyFx')) { e.preventDefault(); fxHotkey(); }
    if (c && c === hotkey('keySb') && !e.repeat && !(typing(e.target) && !e.ctrlKey && !e.altKey)) { e.preventDefault(); toggleSoundboardKey(); }
    if (c && c === hotkey('keyReplay') && !e.repeat && voice?.active && !(typing(e.target) && !e.ctrlKey && !e.altKey)) { e.preventDefault(); replayKey(); }
    if (c && c === shareKey() && !e.repeat) { e.preventDefault(); shareHotkey(); }
  });
  setupPtt(() => voice);
  desktop?.setSettings?.(desktopHotkeys());
  // soundboard no Windows: atalhos registrados só enquanto está numa chamada (confere a cada 2 s; só reenvia se mudar)
  setInterval(() => syncSoundKeys(voice), 2000); document.addEventListener('sb-changed', () => syncSoundKeys(voice));
  desktop?.onHotkey?.((k) => { if (typeof k === 'string' && k.startsWith('sb:')) return playSoundById(k.slice(3), voice); if (k === 'mute') voiceToggle('mute'); if (k === 'deafen') voiceToggle('deaf'); if (k === 'clip') clipHotkey(); if (k === 'share') shareHotkey(); if (k === 'replay') replayKey(); if (k === 'leave') voice?.leave(); }); // leave: botão "Sair da chamada" da miniatura (desktop/thumbar.js), o mesmo do botão do app
}
