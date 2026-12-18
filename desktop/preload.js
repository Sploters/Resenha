const { contextBridge, ipcRenderer } = require('electron');

// o app acabou de passar de um endereço antigo do servidor oficial para o resenha.io (desktop/main.js, migração): a sessão
// e as preferências que estavam guardadas no endereço antigo entram aqui antes de a página começar, só o que ainda não
// existe nesta origem. O main só entrega à janela principal e à origem certa, uma vez.
try {
  const s = ipcRenderer.sendSync('take-store', location.origin);
  if (s && typeof s === 'object') for (const [k, v] of Object.entries(s)) if (typeof v === 'string' && localStorage.getItem(k) === null) localStorage.setItem(k, v);
} catch { /* nada para trazer */ }

// voz logo depois de abrir: a 1ª conexão de mídia espera a placa de vídeo dizer quais codificadores tem (public/voice.js
// warmVideoEncoders, que pergunta só depois do login). Perguntar já aqui, antes de a página carregar, adianta a resposta;
// é a mesma pergunta, e a resposta fica guardada para a página
try { navigator.mediaCapabilities?.encodingInfo({ type: 'webrtc', video: { contentType: 'video/VP8', width: 1280, height: 720, bitrate: 2e6, framerate: 30 } }).catch(() => { }); } catch { /* sem a pergunta, a página pergunta depois */ }
let callPrio = ''; ipcRenderer.on('call-priority', (_e, v) => { callPrio = String(v || ''); }); // desktop/main.js setCallPriority

contextBridge.exposeInMainWorld('lcDesktop', {
  isDesktop: true,
  getSources: () => ipcRenderer.invoke('get-sources'),
  selectSource: (id, name) => ipcRenderer.invoke('select-source', id, name),
  foregroundSource: () => ipcRenderer.invoke('foreground-source'), // atalho da transmissão: { id, name, type, pid?, game? } do que está na frente
  // áudio da transmissão só do jogo (loopback por processo do Windows; desde a 1.0.24): ver desktop/appaudio.js
  appAudioCapable: () => ipcRenderer.invoke('app-audio-capable'),
  appAudioStart: (o) => ipcRenderer.invoke('app-audio-start', o),
  appAudioStop: () => ipcRenderer.send('app-audio-stop'),
  onAppAudioEvent: (() => { let cb = null; ipcRenderer.on('app-audio-event', (_e, ev) => cb?.(ev)); return (f) => { cb = f; }; })(), // { t: 'waiting' | 'reattached', name }
  sourceState: () => ipcRenderer.invoke('source-state'), // janela transmitida: { kind, exists, minimized, title }
  watchSourceOver: (id) => ipcRenderer.invoke('source-over', id || null), // vigia se o jogo (window:<hwnd>:0) sumiu do monitor; null para
  onSourceOver: (() => { let cb = null; ipcRenderer.on('source-over', (_e, s) => cb?.(s)); return (f) => { cb = f; }; })(), // { covered, why: 'min' | 'front' }
  fseState: () => ipcRenderer.invoke('fse-state'), // { available, state ('d3d_fullscreen'...), fgIsSource, kind }: indício de tela cheia exclusiva
  detectGame: () => ipcRenderer.invoke('detect-game'), // { id, title } | null (desde a 1.0.24)
  // avisos do programa nativo, na hora em que a lista de janelas muda (sem esperar a próxima consulta)
  onGameChanged: (() => { let cb = null; ipcRenderer.on('game-changed', (_e, g) => cb?.(g)); return (f) => { cb = f; }; })(), // { id, title } | null
  onWallpaperEngine: (() => { let cb = null; ipcRenderer.on('wallpaper-engine', () => cb?.()); return (f) => { cb = f; }; })(), // Wallpaper Engine aberto (getSettings().wallpaperEngine se já achou antes)
  onSourceState: (() => { let cb = null; ipcRenderer.on('source-state', (_e, s) => cb?.(s)); return (f) => { cb = f; }; })(), // como sourceState()
  onAppAudio: (() => { let cb = null; ipcRenderer.on('app-audio-data', (_e, b, slot) => cb?.(b, slot | 0)); return (f) => { cb = f; }; })(), // slot: um programa no áudio "só desta tela"
  appAudioScreen: true, // sabe o modo 'screen' (áudio só dos programas da tela transmitida)
  setBadge: (n) => ipcRenderer.send('set-badge', n),
  flashFrame: () => ipcRenderer.send('flash-frame'), // ícone piscando na barra de tarefas (desde a 1.0.40)
  setCallButtons: (st) => ipcRenderer.send('call-buttons', st ? { muted: !!st.muted, deafened: !!st.deafened } : null), // botões na miniatura da barra de tarefas (desktop/thumbar.js); em chamada também sobe a prioridade
  callPriority: () => callPrio, // 'acima' em chamada no Windows, 'normal' fora; vai junto no registro de travadas (public/rum.js)
  clipFlash: (o) => ipcRenderer.send('clip-flash', o), // aviso de clipe por cima do jogo (desde a 1.0.24)
  // painel "quem está falando" por cima do jogo (I1): estado da sala, avatar (PNG base64) e se o programa nativo sabe desenhar
  speakOverlay: (s) => ipcRenderer.send('speak-overlay', s),
  speakOverlayAvatar: (id, png) => ipcRenderer.send('speak-overlay-av', id, png),
  speakOverlayCapable: () => ipcRenderer.invoke('speak-overlay-capable'),
  replayHotkey: true, // sabe registrar o atalho global de "Ouvir os últimos 15 segundos" (hotkeyReplay)
  onHotkey: (cb) => ipcRenderer.on('hotkey', (_e, k) => cb(k)),
  // atalhos do soundboard no Windows (com o jogo em foco), só enquanto está numa chamada: [{ combo (e.code), id }]; o
  // atalho chega pelo onHotkey como 'sb:<id>' (desde a 1.0.53)
  setSoundKeys: (list) => ipcRenderer.send('sound-keys', list),
  // push-to-talk global (apps com esta função; a página testa se pttSet existe): code = e.code da tecla ou Mouse3/4/5; null desliga. Devolve { ok, reason?, global }
  pttSet: (code) => ipcRenderer.invoke('ptt-set', code),
  onPtt: (cb) => ipcRenderer.on('ptt', (_e, down) => cb(!!down)),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSettings: (p) => ipcRenderer.invoke('set-settings', p),
  clearCache: () => ipcRenderer.invoke('clear-cache'),
  cacheInfo: () => ipcRenderer.invoke('cache-info'),
  appMetrics: () => ipcRenderer.invoke('app-metrics'), // [{ type, service, cpu (%), mem (bytes) }] (Configurações → Modo leve) // { http: bytes, limitMB } (Configurações → Armazenamento)
  relaunch: () => ipcRenderer.invoke('relaunch'),
  changeServer: () => ipcRenderer.invoke('change-server'),
  retryServer: () => ipcRenderer.invoke('outage-retry'), // tela "servidor saiu do ar" (desktop/queda.html): confere de novo e abre se ele voltou
  // página num endereço antigo do servidor oficial: troca o servidor salvo pelo oficial e leva a sessão quando o endereço
  // atual confirma que é o oficial (public/official.js). { auto: true } = sozinha ao abrir. Devolve { ok, why }
  useOfficial: (o) => ipcRenderer.invoke('use-official', { auto: !!o?.auto }),
  testServer: (input) => ipcRenderer.invoke('test-server', input),
  getUpdate: () => ipcRenderer.invoke('get-update'),
  checkUpdate: () => ipcRenderer.invoke('check-update'), // procura e baixa já (desde a 1.0.28)
  onUpdateProgress: (cb) => ipcRenderer.on('update-progress', (_e, p) => cb(p)), // download da versão nova: { pct } (desde a 1.0.29)
  getDiagnostics: () => ipcRenderer.invoke('get-diagnostics'), // relatório de problema (desde a 1.0.23)
  installUpdate: () => ipcRenderer.invoke('install-update'),
  silentUpdate: true, // o app atualiza sem abrir o instalador (só reinicia); a página ajusta os textos
  onUpdate: (cb) => ipcRenderer.on('update-available', (_e, v) => cb(v)),
  saveServer: (url) => ipcRenderer.invoke('save-server', url),
  removeHost: (url) => ipcRenderer.invoke('remove-host', url), // tela de escolha: tira dos hosts recentes e apaga o login dele

  setThrottle: (on) => ipcRenderer.send('set-throttle', !!on),
  // janela minimizada/na bandeja: { hidden } (desde a 1.0.25). Sem desaceleração o Electron não muda document.hidden sozinho
  onWindowState: (() => { let cb = null, last = null; ipcRenderer.on('win-state', (_e, s) => { last = s; cb?.(s); }); return (f) => { cb = f; if (last) f(last); }; })(),
  // controle remoto (mouse, teclado, controle) e jogadores do "jogar junto", com o programa nativo; ver desktop/remote.js
  remoteCapable: () => ipcRenderer.invoke('remote-capable'),
  remoteStart: (o) => ipcRenderer.invoke('remote-start', o),
  remoteInput: (ev, id) => ipcRenderer.send('remote-input', ev, id),
  remoteStop: (id) => ipcRenderer.send('remote-stop', id),
  // "jogar junto": o driver do controle virtual responde? instalar (baixa o oficial, confere e abre com o UAC)
  padCheck: () => ipcRenderer.invoke('pad-check'),
  padDriverInstall: () => ipcRenderer.invoke('pad-driver-install'),
  onRemoteEvent: (cb) => ipcRenderer.on('remote-event', (_e, k) => cb(k)),
  // transmissão a 120 FPS: programa nativo (captura sem limite + placa de vídeo); ver desktop/native.js
  nativeCapable: (mode) => ipcRenderer.invoke('native-capable', mode),
  nativeStart: (o) => ipcRenderer.invoke('native-start', o),
  nativeFuro: true, // o programa nativo passa pelo furo no CGNAT do servidor (opções furo/stun do nativeStart)
  nativeStop: () => ipcRenderer.send('native-stop'),
  // clipe da própria transmissão nativa: { ok, bytes (Uint8Array), frames, ms } dos últimos `secs` segundos
  nativeClip: (secs) => ipcRenderer.invoke('native-clip', secs),
  nativeClipKeep: (ms) => ipcRenderer.send('native-clip-keep', ms),
  // clipes como arquivos em Vídeos\Resenha\<Jogo> (só Windows; desktop/clipstore.js). A página manda nomes e pedaços do
  // vídeo, nunca caminhos, e recebe o id do arquivo
  ...(process.platform === 'win32' ? { clipFiles: {
    begin: (o) => ipcRenderer.invoke('clips-begin', o), // { key, folder, title, size } → { ok, id } | { ok, done: { id, rel, sha } }
    write: (id, bytes) => ipcRenderer.invoke('clips-write', id, bytes), finish: (id) => ipcRenderer.invoke('clips-finish', id), abort: (id) => ipcRenderer.invoke('clips-abort', id),
    stat: (list) => ipcRenderer.invoke('clips-stat', list), read: (id, off, len) => ipcRenderer.invoke('clips-read', id, off, len),
    rename: (id, title) => ipcRenderer.invoke('clips-rename', id, title), remove: (id) => ipcRenderer.invoke('clips-remove', id),
    show: (id) => ipcRenderer.invoke('clips-show', id || null),
  } } : {}),
  onNativeEvent: (cb) => ipcRenderer.on('native-event', (_e, ev) => cb(ev)),
  // codecs: o Windows tem a Media Foundation (edições "N" vêm sem)? e atalho para instalar (Configurações > Transmissão)
  codecEnv: () => ipcRenderer.invoke('codec-env'),
  openOptionalFeatures: () => ipcRenderer.send('open-optional-features'),
  // Watch Together: janela do serviço com a conta de cada um (desktop/watchwin.js). Eventos: { service, t: 'drm'|'state'|'login'|'error'|'closed'|'seek_unsupported', ... }
  watchOpen: (o) => ipcRenderer.invoke('watch-open', o),
  watchCmd: (service, c) => ipcRenderer.invoke('watch-cmd', service, c),
  watchClose: (service) => ipcRenderer.send('watch-close', service),
  onWatchEvent: (() => { let cb = null; ipcRenderer.on('watch-event', (_e, m) => cb?.(m)); return (f) => { cb = f; }; })(),
});
