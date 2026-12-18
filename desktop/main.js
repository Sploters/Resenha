const remote = require('./remote');
const native = require('./native');
const clipFlash = require('./clipflash');
const { createSpeakOverlay } = require('./speakoverlay');
const appAudio = require('./appaudio');
const { createFrontWatch } = require('./frontwatch');
let frontWatch = null; // janela coberta por um jogo em tela cheia (desktop/frontwatch.js)
const updSplash = require('./updsplash');
const srv = require('./servidor'); // servidor oficial (resenha.io), migração dos endereços antigos e tela de escolha
const queda = require('./queda'); // servidor salvo fora do ar: conferência e tela própria (desktop/queda.html)
const ghUpd = require('./ghupdate'); // atualização pelo GitHub: API e, sem ela (limite 403), o download direto
const { app, BrowserWindow, Tray, Menu, ipcMain, desktopCapturer, session, shell, globalShortcut, nativeImage, screen, dialog, net } = require('electron');
// testes e medições no Windows: nenhuma janela do app na tela de quem usa o PC (desktop/testhide.js)
const testHide = require('./testhide'); testHide.install(app);
const path = require('node:path');
const fs = require('node:fs');
const https = require('node:https');
const http = require('node:http');
const crypto = require('node:crypto');
const { verifyUpdate, verifyAsar } = require('./updatekey');
const overlay = require('./overlay');
// versão que está rodando: a recebida por diferença (boot.js carregou o app.asar da pasta de dados) ou a instalada
const appVersion = () => global.__resenhaOverlay?.version || app.getVersion();
const updReady = require('./updready');
// botões Silenciar / Ensurdecer / Sair na miniatura da barra de tarefas durante uma chamada (só Windows; desktop/thumbar.js)
const thumbar = require('./thumbar').create({ getWin: () => liveWin(), send: (k) => liveWin()?.webContents.send('hotkey', k), nativeImage });

// O app se chamava LocalCord: na primeira abertura depois da troca de nome, a pasta de dados antiga (servidor salvo,
// login, configurações) passa a se chamar Resenha. Se não der para renomear agora (arquivo em uso), usa a antiga e tenta
// de novo na próxima abertura.
const OLD_ID = 'br.local.localcord';
{
  // LC_TEST_APPDATA: testes e medições rodam ao lado do app instalado (pasta e trava de instância próprias)
  const base = process.env.LC_TEST_APPDATA || app.getPath('appData'), dir = path.join(base, 'Resenha'), old = path.join(base, 'LocalCord');
  let use = dir;
  // uma pasta Resenha sem config.json nunca foi usada de verdade (o app guarda o servidor ali ao conectar): dá lugar à antiga
  if (fs.existsSync(old) && !fs.existsSync(path.join(dir, 'config.json'))) {
    try { fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(old, dir); } catch { use = old; }
  }
  app.setPath('userData', use);
}
app.setAppUserModelId('br.resenha.app');
if (!app.requestSingleInstanceLock()) { app.quit(); return; }

const cfgPath = () => path.join(app.getPath('userData'), 'config.json');
const defaults = { server: '', autoStart: false, startMinimized: false, closeToTray: true, globalHotkeys: true, hotkeyMute: 'CommandOrControl+Shift+M', hotkeyDeafen: 'CommandOrControl+Shift+D', hotkeyClip: 'F8', hotkeyShare: 'CommandOrControl+Shift+S', hotkeyReplay: '', hardwareAcceleration: true, gpuCompat: 'auto', cacheLimitMB: 1024, bounds: { width: 1360, height: 860 } };
let cfg = { ...defaults };
try { cfg = { ...defaults, ...JSON.parse(fs.readFileSync(cfgPath(), 'utf8')) }; } catch { /* primeira execução */ }
const saveCfg = () => { try { fs.mkdirSync(path.dirname(cfgPath()), { recursive: true }); fs.writeFileSync(cfgPath(), JSON.stringify(cfg, null, 2)); } catch (e) { console.error(e); } };
const ms = () => Math.round(process.uptime() * 1000); // tempo desde que o programa abriu (diagnóstico da abertura no main.log)

// Abertura rápida: o endereço do servidor (ex.: "umbrel", nome sem domínio) é guardado depois da 1ª resolução e usado
// direto nas próximas aberturas. No Windows, resolver um nome curto passa por DNS/LLMNR/NetBIOS e podia levar vários
// segundos antes de a página começar a carregar. Se o endereço guardado falhar, ele é esquecido e o app reabre.
const srvHost = (() => { try { return new URL(cfg.server).hostname; } catch { return ''; } })();
const isIp = (h) => /^[\d.]+$/.test(h) || h.includes(':');
const pinnedIp = srvHost && !isIp(srvHost) && cfg.serverIp && cfg.serverIp.host === srvHost ? cfg.serverIp.ip : null;
if (pinnedIp) app.commandLine.appendSwitch('host-resolver-rules', `MAP ${srvHost} ${pinnedIp}`);

// Vídeo: por padrão o app desenha igual ao Chrome/Edge (mesmas opções de GPU). Antes ele desligava a sobreposição de
// vídeo da placa e os recursos de vídeo dos drivers para todo mundo, e justo no PC em que isso devia ajudar o vídeo
// ficava escuro e piscando no app, enquanto no navegador (sem essas mudanças) ficava normal. Esses desligamentos agora
// só entram com "Compatibilidade de vídeo" ligada (abaixo).
// recursos do Chromium desligados (junta tudo numa opção só: a última --disable-features apagaria as anteriores)
const offFeatures = new Set();
// bug do Chromium no Windows: a janela deixa de repintar até trocar de programa
offFeatures.add('CalculateNativeWinOcclusion');
// o ganho automático do WebRTC mexia no volume do microfone NO WINDOWS (baixava quando a pessoa falava alto e quase nunca
// subia de volta): o app nunca mais mexe no volume do sistema. O ganho automático do Resenha é só digital (public/agc-core.js)
offFeatures.add('WebRtcAllowInputVolumeAdjustment');
// borda amarela em volta da tela ao transmitir: é a moldura que o Windows desenha na captura moderna (WGC). No Windows 11
// o Chromium tira a moldura; no Windows 10 não dá para tirar, então lá a tela inteira é capturada pelo método antigo
// (DXGI, sem moldura e igualmente rápido). Ver também desktop/native.js (120 FPS).
const winBuild = process.platform === 'win32' ? +require('node:os').release().split('.')[2] || 0 : 0;
const wgcBorder = process.platform === 'win32' && winBuild < 20348;
if (wgcBorder) offFeatures.add('AllowWgcScreenCapturer');
// Janela também (Windows 10): a captura moderna (WGC) da janela de um jogo some com o cursor e atrasa o mouse de QUEM
// JOGA enquanto está aberta (Valorant). A página evita capturar a janela do jogo, mas ainda capturava quando o app não
// sabe em qual monitor o jogo está (dois monitores), quando o jogo está em janela sem o nativo, ou quando o nativo cai.
// Sem a WGC, o Chromium recorta a janela da tela (DXGI) enquanto ela está na frente, sem tocar no cursor do jogo.
if (wgcBorder) offFeatures.add('AllowWgcWindowCapturer');
// Voz logo depois de abrir: a 1ª conexão de mídia espera a placa de vídeo dizer quais codificadores tem (public/voice.js
// warmVideoEncoders). Perguntar também pelo HEVC fazia a placa AMD do PC de testes levar mais de 10 s para responder; sem
// ele, 7 s (medido com o app mínimo de sondagem, 18/12). O Resenha não codifica em HEVC: a transmissão é VP8 ou H.264 e o
// clipe é H.264, VP9 ou VP8. Tocar vídeo HEVC continua igual (é outra opção, a de decodificar)
offFeatures.add('PlatformHEVCEncoderSupport');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// teto do cache de disco (imagens, vídeos, miniaturas): o Chromium apaga os mais antigos sozinho ao passar disso.
// Configurações → Armazenamento (0 = sem teto, o padrão do Chromium)
if (+cfg.cacheLimitMB > 0) app.commandLine.appendSwitch('disk-cache-size', String(Math.round(+cfg.cacheLimitMB * 1048576)));
// PC com duas placas (vídeo integrado do processador + placa dedicada): usa a dedicada. Se o app rodasse na integrada
// com o monitor ligado na dedicada, cada quadro teria que passar de uma placa para a outra (piscadas, cores erradas)
app.commandLine.appendSwitch('force_high_performance_gpu');
if (cfg.hardwareAcceleration === false) app.disableHardwareAcceleration();
// letras borradas por alguns segundos: o Chromium pinta primeiro uma versão em baixa resolução e só depois a nítida
app.commandLine.appendSwitch('disable-low-res-tiling');
// compatibilidade de vídeo (placas/drivers antigos: texto borrado, tela cheia com defeito): rasterização na CPU e
// sem texturas compartilhadas de vídeo. "auto" liga sozinho em placas Intel antigas (detectado na execução anterior).
const gpuCompat = cfg.gpuCompat === 'on' || (cfg.gpuCompat !== 'off' && cfg.gpuOld === true);
if (gpuCompat && cfg.hardwareAcceleration !== false) {
  // interface desenhada pela CPU: só nas placas antigas (letras borradas). Ligado numa placa moderna (RTX 3080), a
  // janela parava de se redesenhar sozinha: transmissão nova só aparecia ao passar o mouse e "Assistir" não abria
  if (cfg.gpuOld === true) app.commandLine.appendSwitch('disable-gpu-rasterization');
  app.commandLine.appendSwitch('disable-zero-copy'); // quadros de vídeo copiados (sem isso o vídeo voltava a piscar ao repetir/voltar)
  app.commandLine.appendSwitch('disable-gpu-memory-buffer-video-frames');
  app.commandLine.appendSwitch('disable-accelerated-video-decode'); // clipes e transmissões decodificados pela CPU
  app.commandLine.appendSwitch('force-color-profile', 'srgb'); // sem conversão de cor do monitor/HDR
  // vídeo desenhado junto com a página: sem sobreposição de hardware nem realce/HDR automático do driver
  for (const f of ['DirectCompositionVideoOverlays', 'DirectCompositionVideoOverlaySupport', 'DirectCompositionVideoSwapChainForFullscreen', 'NvidiaVpSuperResolution', 'NvidiaVpTrueHDR', 'IntelVpSuperResolution', 'DirectCompositionLetterboxVideoOptimization']) offFeatures.add(f);
  app.commandLine.appendSwitch('disable-direct-composition-video-overlays');
}
app.commandLine.appendSwitch('disable-features', [...offFeatures].join(','));
// WebGPU desligado: o app não usa, e o dxcompiler.dll que ele carregaria sai do instalador (desktop/afterpack.js)
app.commandLine.appendSwitch('disable-blink-features', 'WebGPU');
const log = (...a) => { try { fs.appendFileSync(path.join(app.getPath('userData'), 'main.log'), `${new Date().toISOString()} ${a.join(' ')}\n`); } catch { /* sem log */ } };
let win, tray, quitting = false, pickedSource = null, pickedName = '', badge = 0;
const serverHost = () => { try { return new URL(cfg.server).hostname; } catch { return ''; } };
const trustedHosts = new Set();
// ---------- certificado do servidor (TLS) ----------
// O servidor Resenha costuma usar certificado autoassinado. Antes o app aceitava QUALQUER certificado para o endereço do
// servidor (alguém no meio da rede podia se passar por ele). Agora: certificado válido de verdade (Let's Encrypt etc.)
// passa normalmente; autoassinado só passa se for O MESMO visto quando a pessoa confirmou o servidor na tela de conexão
// (impressão digital SHA-256 guardada em cfg.certPins). Instalações antigas, sem nada guardado, guardam o da 1ª conexão.
// Certificado diferente: a página não carrega e a tela de conexão explica; confirmar o servidor de novo aceita o novo.
const fpOfDer = (der) => crypto.createHash('sha256').update(der).digest('base64');
const fpOfPem = (pem) => fpOfDer(Buffer.from(String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64'));
let certMismatch = '';
function pinOk(host, fp) {
  if (!host || !fp) return false;
  const pins = cfg.certPins ||= {};
  if (!pins[host]) { pins[host] = fp; saveCfg(); log('certificado do servidor guardado', host, fp); return true; }
  if (pins[host] === fp) return true;
  if (certMismatch !== host) log('CERTIFICADO DO SERVIDOR MUDOU', host, 'esperado', pins[host], 'recebido', fp);
  certMismatch = host; return false;
}
// para os pedidos feitos pelo Node (atualizador): mesma regra, conferida assim que a conexão segura abre (antes de enviar o pedido)
function guardTls(req, host) {
  req.on('socket', (s) => s.once('secureConnect', () => {
    if (s.authorized) return; // cadeia válida e nome certo
    let fp = ''; try { fp = fpOfDer(s.getPeerCertificate().raw); } catch { }
    if (!trustedHosts.has(host) || !pinOk(host, fp)) s.destroy(new Error('certificado do servidor não confere'));
  }));
  return req;
}
// no Windows a barra de tarefas usa o .ico com vários tamanhos (16–256); só o PNG deixava o ícone em branco em alguns PCs
const icon = () => nativeImage.createFromPath(path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'));
const OVERLAY = { color: '#1e1f22', symbolColor: '#b5bac1', height: 28 };

// ---------- teste/normalização do endereço do servidor ----------
const probed = new Map(); // origem -> { host, fp } do último teste (o certificado que a pessoa está confirmando)
function probe(url) {
  return new Promise((resolve) => {
    let u; try { u = new URL(url); } catch { return resolve(null); }
    const lib = u.protocol === 'https:' ? https : http;
    // aqui aceita o certificado que vier: é a pessoa confirmando o servidor; ele fica guardado ao salvar (save-server)
    const req = lib.get({ hostname: u.hostname, port: u.port || undefined, path: '/api/server-info', rejectUnauthorized: false, timeout: 4000 }, (res) => {
      let fp = null, valid = true;
      if (u.protocol === 'https:') { try { valid = !!res.socket.authorized; fp = valid ? null : fpOfDer(res.socket.getPeerCertificate().raw); } catch { } }
      let b = ''; res.on('data', d => (b += d)); res.on('end', () => { try { const j = JSON.parse(b); if (!j.name) return resolve(null);
        probed.set(u.origin, { host: u.hostname, fp });
        const pin = cfg.certPins?.[u.hostname];
        resolve({ url: u.origin, name: j.name, ...(fp && pin && pin !== fp ? { certChanged: true } : {}) }); } catch { resolve(null); } });
    });
    req.on('error', (e) => { log('probe err', url, e.code, e.message); resolve(null); }); req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}
async function resolveServer(input) {
  input = String(input || '').trim().replace(/\/+$/, '');
  if (!input) return null;
  const cands = /^https?:\/\//i.test(input) ? [input] : [`https://${input}:3443`, `https://${input}`, `http://${input}:3000`, `http://${input}`];
  if (/^[^/]+:\d+$/.test(input)) cands.splice(0, cands.length, `https://${input}`, `http://${input}`);
  for (const c of cands) { const r = await probe(c); log('probe', c, JSON.stringify(r)); if (r) return r; }
  return null;
}

// ---------- servidor oficial e endereços antigos (desktop/servidor.js) ----------
// lê o endereço antigo numa janela escondida que abre só o /api/server-info (JSON: nenhum script do servidor roda). A
// página tem a origem antiga: se o servidor se declarar o oficial, por HTTPS, e withCode, ela pede a ELE (com a chave
// guardada nela, que não sai dali) um código de uso único para o resenha.io (srv.readOldScript). { reachable, publicUrl, code, prefs }
function readOld(origin, { withCode = true } = {}) {
  return new Promise((resolve) => {
    if (!origin) return resolve({ reachable: false });
    let done = false, w = null;
    const end = (r) => { if (done) return; done = true; clearTimeout(t); try { w?.destroy(); } catch { } resolve(r); };
    const t = setTimeout(() => end({ reachable: false }), 6000);
    try {
      trustedHosts.add(new URL(origin).hostname); // certificado autoassinado já confirmado (cfg.certPins) vale aqui também
      w = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true, devTools: false } });
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      w.webContents.on('will-navigate', (e) => e.preventDefault());
      w.webContents.on('did-fail-load', (_e, code, _d, _u, isMain) => { if (isMain && code !== -3) end({ reachable: false }); });
      w.webContents.once('did-finish-load', () => {
        if (done) return; // a página de erro também "termina de carregar": já respondido (e a janela já fechada)
        try {
          w.webContents.executeJavaScript(srv.readOldScript(srv.OFFICIAL, { withCode })).then((r) => {
            if (!r || r.origin !== origin || !r.name) return end({ reachable: false });
            end({ reachable: true, publicUrl: r.publicUrl, code: typeof r.code === 'string' ? r.code : null, prefs: r.prefs && typeof r.prefs === 'object' ? r.prefs : null });
          }, () => end({ reachable: false }));
        } catch { end({ reachable: false }); }
      });
      w.loadURL(origin + '/api/server-info').catch(() => { });
    } catch { end({ reachable: false }); }
  });
}
// resgata no resenha.io (certificado válido de verdade) o código que o endereço antigo deu: a sessão NOVA, ou null (o
// código não é de lá: outro servidor, vencido, já usado)
function redeemHandoff(code) {
  return new Promise((resolve) => {
    const body = JSON.stringify({ code });
    const req = https.request(new URL('/api/session-handoff/redeem', srv.OFFICIAL), { method: 'POST', timeout: 6000,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'User-Agent': `Mozilla/5.0 Resenha/${appVersion()} Electron/${process.versions.electron} (Windows)` } }, (res) => {
      let b = ''; res.on('data', (d) => { b += d; if (b.length > 1e4) res.destroy(); });
      res.on('end', () => { let j = null; try { j = res.statusCode === 200 ? JSON.parse(b) : null; } catch { } resolve(typeof j?.token === 'string' ? j.token : null); });
      res.on('error', () => resolve(null));
    });
    req.on('error', () => resolve(null)); req.on('timeout', () => { req.destroy(); resolve(null); });
    req.end(body);
  });
}
// sessão e preferências trazidas do endereço antigo, entregues uma vez à página do oficial (preload.js, 'take-store')
let pendingStore = null, movedNotice = null;
function applyOfficial(from, store, why) {
  cfg.migratedFrom = { from: srv.originOf(from), at: Date.now(), session: !!store };
  // endereço antigo já migrado: sai dos hosts recentes e não volta para lá (T7)
  cfg.migratedOrigins = [...new Set([...(cfg.migratedOrigins || []), srv.originOf(from)])].slice(-20);
  cfg.recentHosts = srv.removeRecent(cfg.recentHosts, from);
  cfg.server = srv.OFFICIAL; delete cfg.keepServer; delete cfg.serverIp; saveCfg();
  pendingStore = store && Object.keys(store).length ? { origin: srv.OFFICIAL, store } : null;
  movedNotice = { session: !!pendingStore };
  log('servidor: passou para o oficial', srv.OFFICIAL, 'vindo de', cfg.migratedFrom.from, '-', why, pendingStore ? '(com a sessão)' : '(sem a sessão)');
}
// na abertura: túnel provisório salvo? decide com srv.decide (o que muda e o que fica: lá)
async function migrateOld() {
  const from = cfg.server;
  if (!srv.migratable(from) || cfg.keepServer === srv.originOf(from)) return false; // escolhido à mão: fica (srv.decide)
  const [old, up] = await Promise.all([readOld(srv.originOf(from)), probe(srv.OFFICIAL)]);
  const d = srv.decide(from, { old, officialUp: !!up, keep: cfg.keepServer });
  log('servidor: endereço antigo', srv.originOf(from), '->', d.action, '-', d.why);
  if (d.action !== 'migrate') return false;
  const store = await srv.carrySession({ decision: d, old, redeem: redeemHandoff });
  applyOfficial(from, store, d.why + (d.session && !store ? ' (o código não valeu no oficial: entra de novo)' : ''));
  return true;
}
// aviso curto na página do oficial depois da troca, com "Usar outro host" (abre a tela de escolha)
const movedJs = (text) => `(()=>{if(document.getElementById('lc-moved'))return;const d=document.createElement('div');d.id='lc-moved';d.setAttribute('role','status');d.style.cssText='position:fixed;top:40px;right:16px;z-index:2147483001;max-width:380px;background:#313338;color:#dbdee1;border:1px solid #5865f2;border-radius:8px;padding:12px 14px;box-shadow:0 8px 24px rgba(0,0,0,.45);font:14px/1.4 "Segoe UI",sans-serif';const p=document.createElement('div');p.textContent=${JSON.stringify(text)};const r=document.createElement('div');r.style.cssText='display:flex;gap:8px;justify-content:flex-end;margin-top:10px';const b=(t,c,f)=>{const x=document.createElement('button');x.textContent=t;x.style.cssText='border:0;border-radius:4px;padding:6px 12px;cursor:pointer;font:inherit;color:#fff;background:'+c;x.onclick=f;return x};r.append(b('Usar outro host','#4e5058',()=>{d.remove();window.lcDesktop&&lcDesktop.changeServer()}),b('OK','#5865f2',()=>d.remove()));d.append(p,r);document.documentElement.appendChild(d)})()`;
function showMovedNotice() {
  const n = movedNotice, w = liveWin(); if (!n || !w) return;
  let here = ''; try { here = new URL(w.webContents.getURL()).origin; } catch { }
  if (here !== srv.OFFICIAL) return;
  movedNotice = null;
  const host = new URL(srv.OFFICIAL).host;
  w.webContents.executeJavaScript(movedJs(`Agora você usa o servidor oficial, ${host}. ${n.session ? 'Sua conta continua conectada.' : 'Entre de novo com a sua conta.'}`)).catch(() => { });
}

// ---------- janela ----------
function showConnect(error) {
  if (!win) createWindow(true);
  win.loadFile(path.join(__dirname, 'connect.html'), { query: { current: cfg.server, error: error || '', official: srv.OFFICIAL, hosts: JSON.stringify(hostsList()) } });
}
// hosts recentes da tela de escolha (fora o oficial, que a tela põe fixo no topo); o servidor salvo de quem já usava o app
// entra também
const hostsList = () => srv.recentList({ recent: cfg.recentHosts, migrated: cfg.migratedOrigins, current: cfg.server });
// ---------- servidor salvo fora do ar (regras em desktop/queda.js) ----------
// prova de que a internet funciona: o resenha.io responde (nos testes, um endereço local: só com LC_TEST_APPDATA)
const OFFICIAL_PROBE = (process.env.LC_TEST_APPDATA && process.env.LC_TEST_OFFICIAL_PROBE) || srv.OFFICIAL;
// o servidor responde de fato? /api/server-info com o JSON do Resenha. Certificado: válido de verdade ou o autoassinado que
// a pessoa confirmou (cfg.certPins); outro certificado não conta como "o servidor respondeu"
function alive(origin) {
  return new Promise((resolve) => {
    let u; try { u = new URL('/api/server-info', origin); } catch { return resolve(false); }
    const lib = u.protocol === 'https:' ? https : http, pin = u.protocol === 'https:' ? cfg.certPins?.[u.hostname] : null;
    let done = false; const end = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const req = lib.get(u, { timeout: 4000, rejectUnauthorized: !pin, headers: { 'User-Agent': `Resenha/${appVersion()}`, Accept: 'application/json' } }, (res) => {
        if (pin) { let fp = null; try { fp = res.socket.authorized ? pin : fpOfDer(res.socket.getPeerCertificate().raw); } catch { } if (fp !== pin) { res.destroy(); return end(false); } }
        let b = ''; res.on('data', (d) => { b += d; if (b.length > 1e5) res.destroy(); });
        res.on('end', () => end(queda.isResenhaInfo(res.statusCode, b))); res.on('error', () => end(false)); res.on('close', () => end(false));
      });
      req.on('error', () => end(false)); req.on('timeout', () => { req.destroy(); end(false); });
    } catch { end(false); }
  });
}
// a página aberta na janela é o app do Resenha (e não uma página de erro da Cloudflare, de roteador…)?
const IS_APP_JS = "!!(document.querySelector('meta[name=\"apple-mobile-web-app-title\"][content=\"Resenha\"]')||(window.__lc&&window.__lc.S))";
async function pageIsApp(origin) {
  const w = liveWin(); if (!w) return false;
  let here = ''; try { here = new URL(w.webContents.getURL()).origin; } catch { }
  if (here !== origin) return false;
  try { return !!(await w.webContents.executeJavaScript(IS_APP_JS)); } catch { return false; }
}
function showOutage(q) {
  if (!win) createWindow(true);
  win.loadFile(path.join(__dirname, 'queda.html'), { query: { server: cfg.server || '', official: srv.OFFICIAL, ...q } });
}
const reloads = queda.reloadGuard(); // servidor responde mas a página falha de novo: no máximo 2 recargas por minuto
// servidor que aceita a conexão e nunca responde (nem erro, nem página): nenhum evento de carga chega e a janela ficava em
// branco. Navegação da página principal para o servidor sem resposta em LOAD_MS: a mesma conferência (createWindow)
const LOAD_MS = (process.env.LC_TEST_APPDATA && +process.env.LC_TEST_LOAD_MS) || 15e3;
let loadWatch = null;
const stopLoadWatch = () => { clearTimeout(loadWatch); loadWatch = null; };
let trouble = null;
// a página principal falhou, voltou com erro HTTP ou não é o app: confere o servidor (algumas tentativas) e
// - respondeu: recarrega (o tropeço passou) — ou, com keepIfApp, não faz nada;
// - não respondeu: mostra a tela de queda, que diz por quê (servidor fora, sem internet…). Nunca troca de servidor.
// show: mostra "Conectando…" já (a página quebrou); keepIfApp: a página carregada pode ser o app (nunca é trocada)
function serverTrouble(why, { show = true, keepIfApp = false, retry = false } = {}) {
  if (trouble) return trouble;
  const server = cfg.server, origin = srv.originOf(server);
  if (!origin) { showConnect(); return Promise.resolve(); }
  log('servidor: conferindo', origin, '-', why);
  if (show) showOutage({ kind: 'checking' });
  if (retry) reloads.reset();
  return (trouble = (async () => {
    const r = await queda.checkHealth(() => alive(origin), { stop: () => cfg.server !== server });
    if (r.up === null) return; // a pessoa trocou de servidor no meio
    if (r.up) {
      log('servidor: respondeu na tentativa', r.tries, '-', origin);
      if (keepIfApp && !show) return;
      if (reloads.take()) return loadServer();
      const v = queda.outageView({ server, serverUp: true, pageBroken: true });
      log('servidor: responde, mas a página falhou de novo:', origin);
      return showOutage({ kind: v.kind, title: v.title, text: v.text });
    }
    if (keepIfApp && await pageIsApp(origin)) { log('servidor: não respondeu, mas a página aberta é o app: fica', origin); return; }
    const isOfficial = origin === srv.OFFICIAL;
    const officialUp = isOfficial ? false : await alive(OFFICIAL_PROBE);
    if (cfg.server !== server) return;
    const v = queda.outageView({ server, serverUp: false, officialUp, online: net.isOnline() });
    log('servidor: fora do ar', origin, '->', v.kind, `(${r.tries} tentativas; oficial ${officialUp ? 'respondeu' : 'não respondeu'})`);
    showOutage({ kind: v.kind, title: v.title, text: v.text, go: v.goOfficial ? '1' : '' });
  })().catch((e) => log('servidor: conferência falhou', e.message)).finally(() => { trouble = null; }));
}

function loadServer() {
  if (!cfg.server) return showConnect();
  trustedHosts.add(serverHost());
  log('abertura', ms(), 'ms: carregando', cfg.server, pinnedIp ? `(endereço guardado ${pinnedIp})` : '');
  win.loadURL(cfg.server).catch(() => { });
}
// guarda (ou atualiza) o endereço do servidor para a próxima abertura; roda depois que a página já carregou
function rememberServerIp() {
  if (!srvHost || isIp(srvHost) || srvHost !== serverHost()) return; // o servidor mudou nesta abertura (migração): fica para a próxima
  const t = ms();
  require('node:dns').lookup(srvHost, (err, ip) => {
    log('abertura: nome', srvHost, err ? 'não resolveu (' + err.code + ')' : '-> ' + ip, 'em', ms() - t, 'ms');
    if (!err && ip && cfg.serverIp?.ip !== ip) { cfg.serverIp = { host: srvHost, ip }; saveCfg(); }
  });
}
function createWindow(forceShow) {
  win = new BrowserWindow({
    ...cfg.bounds, minWidth: 940, minHeight: 600, show: (!isStartHidden() || !!forceShow) && !testHide.on, titleBarStyle: 'hidden', titleBarOverlay: OVERLAY, backgroundColor: '#1e1f22', title: 'Resenha', icon: icon(), autoHideMenuBar: true,
    webPreferences: { devTools: false, preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  // voz: uma saída de rede só, e o Windows escolhe a placa certa para cada endereço (VPN, rede de casa, internet). Sem isto o
  // Chromium testava cada placa do PC (VPN, Hyper-V, Radmin...) vezes cada endereço do servidor, um par a cada ~50 ms, e
  // entrar na chamada podia levar ~0,7 s a mais. Endereço da rede local continua anunciado (chamada direta entre PCs)
  win.webContents.setWebRTCIPHandlingPolicy('default_public_and_private_interfaces');
  win.removeMenu(); Menu.setApplicationMenu(null);
  // a página recarregou, navegou ou travou: a sessão no servidor já acabou, então o controle remoto desarma aqui também
  for (const ev of ['did-navigate', 'render-process-gone', 'unresponsive']) win.webContents.on(ev, () => { remote.stop(); if (ev !== 'unresponsive') native.stop(); });
  for (const ev of ['did-navigate', 'render-process-gone']) win.webContents.on(ev, () => thumbar.set(null)); // a chamada acabou junto com a página
  const CSS = 'html.lc-fs #lc-titlebar{display:none} html.lc-desk .fsbox video{will-change:auto;transform:none} :fullscreen{margin:0!important;border:0!important;border-radius:0!important;transform:none!important;animation:none!important} html.lc-desk #app{margin-top:28px;height:calc(100vh - 28px)} html.lc-desk #settings{top:28px} html.lc-desk #settings .close{top:40px} body.lc-connect{padding-top:28px} #lc-titlebar{position:fixed;top:0;left:0;right:0;height:28px;z-index:2147483000;-webkit-app-region:drag;background:#1e1f22;display:flex;align-items:center;padding-left:12px;font:600 12px "Segoe UI",sans-serif;color:#b5bac1;user-select:none}#lc-upd{display:none;-webkit-app-region:no-drag;margin-left:auto;margin-right:150px;width:28px;height:20px;padding:0;border:0;border-radius:4px;background:#248046;color:#fff;cursor:pointer;align-items:center;justify-content:center}#lc-upd:hover{background:#1a6334}#lc-upd.on{display:flex}#lc-upd svg{width:14px;height:14px;fill:currentColor}';
  win.webContents.on('dom-ready', () => {
    win.webContents.insertCSS(CSS).catch(() => { });
    win.webContents.executeJavaScript("document.documentElement.classList.add('lc-desk');if(location.protocol==='file:')document.body.classList.add('lc-connect');if(!document.getElementById('lc-titlebar')){const t=document.createElement('div');t.id='lc-titlebar';t.textContent='Resenha';document.documentElement.appendChild(t)}").catch(() => { });
    // ícone de download na barra do topo quando há versão nova
    win.webContents.executeJavaScript(`(()=>{const t=document.getElementById('lc-titlebar');if(!t||document.getElementById('lc-upd')||!window.lcDesktop)return;const b=document.createElement('button');b.id='lc-upd';b.innerHTML='<svg viewBox="0 0 24 24"><path d="M5 20h14v-2H5v2ZM19 9h-4V3H9v6H5l7 7 7-7Z"/></svg>';let busy=false;b.onclick=async()=>{if(busy)return;busy=true;b.style.opacity='.6';const ok=await lcDesktop.installUpdate();if(!ok){busy=false;b.style.opacity=''}};t.appendChild(b);const on=v=>{b.title='Atualizar para a versão '+v.version;b.classList.add('on')};lcDesktop.onUpdate(on);lcDesktop.getUpdate().then(v=>v&&on(v))})()`).catch(() => { });
  });
  // força o repaint (evita artefatos e texto borrado que só somem ao trocar de janela ou esperar):
  // ao trocar de tela, entrar/sair da tela cheia, restaurar, maximizar, mover entre monitores ou mudar a escala
  const repaint = () => [0, 60, 300, 1000].forEach(t => setTimeout(() => { if (win && !win.isDestroyed()) win.webContents.invalidate(); }, t));
  win.webContents.on('did-navigate-in-page', repaint);
  win.webContents.on('media-started-playing', repaint); // vídeo/transmissão começou: garante que a janela redesenha (no PC com redesenho atrasado só aparecia ao mexer o mouse)
  for (const ev of ['show', 'restore', 'maximize', 'unmaximize', 'moved', 'focus']) win.on(ev, repaint);
  // estado real da janela para a página (ver public/state.js): minimizada ou na bandeja = escondida
  // e, no Windows, com outro programa em tela cheia por cima no mesmo monitor (jogo; ver desktop/frontwatch.js)
  let lastHidden = null;
  const winState = (force) => {
    if (!win || win.isDestroyed()) return;
    const hidden = !win.isVisible() || win.isMinimized() || !!front?.covered;
    if (hidden === lastHidden && force !== true) return; lastHidden = hidden;
    win.webContents.send('win-state', { hidden, covered: !!front?.covered });
  };
  for (const ev of ['show', 'hide', 'minimize', 'restore']) win.on(ev, winState);
  win.on('focus', () => { front?.focused(); winState(); win.flashFrame(false); speakOverlay.refresh(); }); // a Resenha veio para a frente: não espera a próxima leitura
  for (const ev of ['blur', 'minimize', 'hide', 'restore', 'show']) win.on(ev, () => speakOverlay.refresh()); // painel por cima do jogo só com a Resenha fora da frente
  win.webContents.on('did-finish-load', () => winState(true));
  const helper = process.platform === 'win32' ? appAudio.helperPath() : null;
  frontWatch?.stop(); frontWatch = null;
  let front = null;
  if (helper) {
    let hwnd = ''; try { const b = win.getNativeWindowHandle(); hwnd = String(b.length >= 8 ? b.readBigUInt64LE(0) : b.readUInt32LE(0)); } catch { }
    front = createFrontWatch({ exe: helper, helper: appAudio.getHelper(), hwnd, onChange: (c, i) => { log(c ? 'coberta por ' + (i?.exe || 'outro programa') + ' em tela cheia' : 'à vista de novo'); winState(); } });
    front.start(); frontWatch = front;
    win.on('closed', () => front.stop());
  }
  screen.on('display-metrics-changed', repaint);
  // tela cheia de vídeo/transmissão/clipe: os botões nativos da barra de título (sobrepostos) ficavam desenhados por cima
  // e a página repintava com defeito; esconde a barra durante a tela cheia e repinta ao entrar e ao sair
  win.on('enter-html-full-screen', () => { try { win.setTitleBarOverlay({ color: '#000000', symbolColor: '#000000', height: 28 }); } catch { } win.webContents.executeJavaScript("document.documentElement.classList.add('lc-fs')").catch(() => { }); repaint(); });
  win.on('leave-html-full-screen', () => { try { win.setTitleBarOverlay(OVERLAY); } catch { } win.webContents.executeJavaScript("document.documentElement.classList.remove('lc-fs')").catch(() => { }); repaint(); });
  win.webContents.on('devtools-opened', () => win.webContents.closeDevTools());
  win.webContents.on('before-input-event', (e, i) => {
    const k = String(i.key).toLowerCase();
    if (k === 'alt' || k === 'f12' || k === 'f11' || (i.control && i.shift && ['i', 'j', 'c'].includes(k))) e.preventDefault();
  });
  win.on('show', closeSplash);
  win.on('show', () => thumbar.apply()); // voltou da bandeja: o Windows esquece os botões da miniatura ao esconder
  win.once('ready-to-show', () => { win.setIcon(icon()); // reaplica o ícone (janela criada escondida às vezes ficava sem ícone na barra de tarefas)
    if (!isStartHidden() || forceShow) win.show(); });
  win.on('close', (e) => {
    cfg.bounds = win.isMaximized() ? cfg.bounds : win.getBounds(); saveCfg();
    if (!quitting && cfg.closeToTray) { e.preventDefault(); win.hide(); }
    // "Fechar para a bandeja" desligado: o X encerra o app. Antes a janela era destruída mas o app seguia vivo só na bandeja
    // (o window-all-closed só sai com quitting) e clicar no ícone dava "Object has been destroyed"
    else quitting = true;
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  const sameServer = (url) => { try { return new URL(url).origin === new URL(cfg.server).origin; } catch { return false; } };
  win.webContents.on('will-navigate', (e, url) => { if (!sameServer(url) && !url.startsWith('file:')) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); } });
  // começou a abrir uma página do servidor: sem resposta (did-navigate) nem falha (did-fail-load) no prazo, confere
  win.webContents.on('did-start-navigation', (e, u, inPlace, isMain) => {
    const url = e?.url ?? u, main = e?.isMainFrame ?? isMain, same = e?.isSameDocument ?? inPlace;
    if (!main || same) return;
    stopLoadWatch();
    if (!sameServer(url)) return;
    loadWatch = setTimeout(() => { loadWatch = null; if (win && !win.isDestroyed()) serverTrouble(`o servidor não respondeu em ${LOAD_MS / 1000} s`); }, LOAD_MS);
  });
  // respondeu, falhou ou parou de carregar (o -3 é a troca por outra navegação, que já armou o próprio prazo)
  for (const ev of ['did-navigate', 'did-stop-loading']) win.webContents.on(ev, stopLoadWatch);
  win.webContents.on('did-fail-load', (_e, code, _d, _u, isMain) => { if (isMain && code !== -3) stopLoadWatch(); });
  win.on('closed', stopLoadWatch);
  win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (!isMain || code === -3 || url.startsWith('file:')) return;
    if (pinnedIp && srvHost === serverHost()) { log('endereço guardado falhou', pinnedIp, desc, '- reabrindo sem ele'); delete cfg.serverIp; saveCfg(); relaunchApp(); app.exit(0); return; }
    if (certMismatch && certMismatch === serverHost()) { certMismatch = ''; return showConnect(`O certificado de segurança de ${cfg.server} mudou. Se o servidor foi reinstalado ou o certificado foi trocado, confirme o endereço de novo; se não, alguém pode estar se passando pelo servidor.`); }
    if (!sameServer(url)) return showConnect(`Não foi possível carregar ${cfg.server} (${desc}).`);
    // DNS, tempo esgotado, sem rede…: confere antes de concluir (um tropeço recarrega; queda vira a tela própria)
    serverTrouble(`a página não carregou (${desc})`);
  });
  // a página principal do servidor chegou com erro HTTP (o túnel morto da Cloudflare: 1016/530; 502…): mesma conferência
  win.webContents.on('did-navigate', (_e, url, code) => {
    if (code >= 400 && sameServer(url)) serverTrouble(`a página voltou com HTTP ${code}`);
  });
  // carregou com 200, mas pode não ser o app (página de erro de um túnel ou roteador): se não for o app e o servidor não
  // responder, a tela de queda. Uma página do app nunca é trocada (keepIfApp)
  win.webContents.on('did-finish-load', () => {
    let here = ''; try { here = new URL(win.webContents.getURL()).origin; } catch { }
    if (!here || here !== srv.originOf(cfg.server)) return;
    win.webContents.executeJavaScript(IS_APP_JS).then((isApp) => {
      if (queda.needsCheck({ isApp: !!isApp })) serverTrouble('a página carregada não é o app do Resenha', { show: false, keepIfApp: true });
      else reloads.reset(); // abriu o app: as recargas voltam a valer
    }).catch(() => { });
  });
  // tempos da abertura (main.log): rede (DNS, conexão, 1º byte) e quando a página ficou pronta
  win.webContents.once('dom-ready', () => log('abertura', ms(), 'ms: página montada'));
  win.webContents.once('did-finish-load', () => {
    log('abertura', ms(), 'ms: página carregada');
    // abriu de verdade: a versão por diferença está saudável (zera as tentativas que o boot.js soma a cada abertura)
    if (global.__resenhaOverlay && cfg.overlay?.version === global.__resenhaOverlay.version && cfg.overlay.tries) { cfg.overlay.tries = 0; saveCfg(); }
    win.webContents.executeJavaScript("(()=>{const n=performance.getEntriesByType('navigation')[0];return n?JSON.stringify({dns:Math.round(n.domainLookupEnd-n.domainLookupStart),conexao:Math.round(n.connectEnd-n.connectStart),primeiroByte:Math.round(n.responseStart-n.requestStart),pronta:Math.round(n.domContentLoadedEventEnd)}):''})()").then(r => r && log('abertura: rede', r)).catch(() => { });
    setTimeout(rememberServerIp, 1500);
  });
  win.webContents.on('did-finish-load', showMovedNotice); // acabou de passar para o servidor oficial: aviso curto
  win.on('page-title-updated', (e, t) => { win.setTitle(t); });
}
// (a janelinha "Iniciando…" saiu: a janela principal já abre na hora)
let splash = null;
function closeSplash() { if (splash && !splash.isDestroyed()) splash.destroy(); splash = null; }
const liveWin = () => (win && !win.isDestroyed() ? win : null); // janela já fechada (destruída) não pode ser usada
function showWin() { const w = liveWin(); if (!w) return; w.show(); w.focus(); }

// ---------- bandeja / badge / atalhos ----------
// Ícone novo (logo nova, #199): o Windows guarda o ícone do Resenha.exe num cache, e a barra de tarefas mostra o do atalho
// (mesmo AppUserModelId) a partir desse cache. Depois da atualização que trocou o ícone ele ficava em branco até o cache
// renovar. Uma vez por troca de ícone (ICON_REV), pede ao Windows para renovar (ie4uinit -show, sem janela), logo na
// primeira abertura depois da atualização.
const ICON_REV = 2;
function refreshIconCache() {
  if (process.platform !== 'win32' || cfg.iconRev === ICON_REV) return;
  cfg.iconRev = ICON_REV; saveCfg();
  try {
    const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'ie4uinit.exe');
    if (fs.existsSync(exe)) require('node:child_process').spawn(exe, ['-show'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    log('ícone: cache do Windows renovado');
  } catch (e) { log('ícone: não renovou o cache', e.message); }
}

function buildTray() {
  if (testHide.on) return; // testes no Windows: sem ícone na bandeja
  // bandeja: no Windows o .ico (16 a 64 px, ele escolhe pela escala da tela); no Linux o PNG de 24 px (o @2x entra sozinho)
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'build', process.platform === 'win32' ? 'tray.ico' : 'tray-24.png')));
  tray.setToolTip('Resenha');
  // menu do botão direito, pedido do usuário (11/12): só o título, Verificar atualizações, Trocar servidor e Sair
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Resenha', enabled: false },
    { type: 'separator' },
    { label: 'Verificar atualizações', click: () => trayCheckUpdate() },
    { label: 'Trocar servidor', click: () => { showWin(); showConnect(); } },
    { label: 'Sair', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', () => (liveWin()?.isVisible() ? win.focus() : showWin()));
}
// "Verificar atualizações" da bandeja: a mesma busca e download do botão da página (check-update). Achou: abre a janela e
// a página mostra o aviso de sempre (botão de atualizar no topo). Não achou: avisa a versão instalada
let trayChecking = false;
async function trayCheckUpdate() {
  if (trayChecking) return; trayChecking = true;
  try {
    await checkUpdate().catch(() => { });
    if (update && !update.file) await prepareUpdate().catch((e) => log('download da atualização falhou', e.message));
    if (update) { showWin(); liveWin()?.webContents.send('update-available', { version: update.version, ready: !!update.file }); return; }
    const w = liveWin(), opts = { type: 'info', title: 'Resenha', message: 'Nenhuma atualização encontrada', detail: `Versão instalada: ${appVersion()}`, buttons: ['OK'], noLink: true };
    await (w?.isVisible() ? dialog.showMessageBox(w, opts) : dialog.showMessageBox(opts));
  } finally { trayChecking = false; }
}
function registerHotkeys() {
  globalShortcut.unregisterAll();
  if (!cfg.globalHotkeys) return;
  const send = (k) => liveWin()?.webContents.send('hotkey', k);
  // atalhos salvos por versões antigas com o nome da tecla (ex.: CommandOrControl+Backslash): troca pelo caractere
  const KEYS = { Backslash: '\\', IntlBackslash: '\\', Slash: '/', IntlRo: '/', Period: '.', Comma: ',', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Backquote: '`' };
  const fix = (acc) => String(acc || '').split('+').map(p => KEYS[p] || p).join('+');
  const reg = (acc, k) => { acc = fix(acc); try { if (acc && !globalShortcut.register(acc, () => send(k))) log('atalho em uso por outro app:', acc); } catch (e) { log('atalho inválido', acc, e.message); } };
  reg(cfg.hotkeyMute, 'mute'); reg(cfg.hotkeyDeafen, 'deafen'); reg(cfg.hotkeyClip, 'clip'); reg(cfg.hotkeyShare, 'share'); reg(cfg.hotkeyReplay, 'replay'); // replay: "Ouvir os últimos 15 segundos" (sem tecla por padrão)
  const used = new Set([cfg.hotkeyMute, cfg.hotkeyDeafen, cfg.hotkeyClip, cfg.hotkeyShare, cfg.hotkeyReplay].map(a => fix(a).toLowerCase()));
  for (const { acc, id } of soundKeys) if (!used.has(acc.toLowerCase())) { used.add(acc.toLowerCase()); reg(acc, 'sb:' + id); }
}
// soundboard: a página manda os atalhos dos sons (só enquanto está numa chamada) com o nome da tecla do navegador
// (e.code: Alt+Numpad1, Ctrl+Shift+KeyQ…); aqui vira o formato do Electron (Alt+num1, CommandOrControl+Shift+Q…)
let soundKeys = [];
const SB_KEYS = { Backslash: '\\', Slash: '/', Period: '.', Comma: ',', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Backquote: '`',
  NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv', NumpadDecimal: 'numdec' };
const sbAccel = (c) => String(c || '').split('+').map(p => p === 'Ctrl' ? 'CommandOrControl' : SB_KEYS[p] || p.replace(/^Numpad(\d)$/, 'num$1').replace(/^Key/, '').replace(/^Digit/, '').replace(/^Arrow/, '')).join('+');
ipcMain.on('sound-keys', (_e, list) => {
  const next = (Array.isArray(list) ? list : []).slice(0, 60)
    .map(x => ({ acc: sbAccel(x?.combo), id: String(x?.id || '').slice(0, 64) }))
    .filter(x => x.id && /^[\w-]+$/.test(x.id) && x.acc && !/^Mouse/.test(x.acc) && x.acc.includes('+')); // sem modificador roubaria a tecla do jogo
  if (JSON.stringify(next) === JSON.stringify(soundKeys)) return;
  soundKeys = next; registerHotkeys();
});
// n > 0: menções (número); -1: só mensagens não lidas (ponto, sem número); 0: nada
function setBadge(n) {
  badge = n | 0;
  tray?.setToolTip(badge > 0 ? `Resenha — ${badge} menção(ões)` : badge < 0 ? 'Resenha — mensagens não lidas' : 'Resenha');
  if (process.platform !== 'win32') try { app.setBadgeCount(Math.max(0, badge)); } catch { /* sem suporte */ }
  if (process.platform === 'win32' && win) {
    if (!badge) return win.setOverlayIcon(null, '');
    // ponto rosa (#FF2E88) 16x16 desenhado em memória (BGRA)
    const s = 16, buf = Buffer.alloc(s * s * 4);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const d = (x - 7.5) ** 2 + (y - 7.5) ** 2, i = (y * s + x) * 4; if (d <= 49) { buf[i] = 136; buf[i + 1] = 46; buf[i + 2] = 255; buf[i + 3] = 255; } }
    win.setOverlayIcon(nativeImage.createFromBitmap(buf, { width: s, height: s }), badge > 0 ? `${badge} menção(ões)` : 'mensagens não lidas');
  }
}

// ---------- sessão (certificado, permissões, captura de tela) ----------
const certRefused = new Set(); // servidores cujo certificado foi recusado nesta abertura
function setVerifyProc() {
  const ses = session.defaultSession;
  ses.setCertificateVerifyProc((req, cb) => {
    if (req.errorCode === 0 || !trustedHosts.has(req.hostname)) return cb(-3);
    let fp = ''; try { fp = fpOfPem(req.certificate.data); } catch { }
    const good = pinOk(req.hostname, fp); if (!good) certRefused.add(req.hostname);
    cb(good ? 0 : -2);
  });
}
function setupSession() {
  const ses = session.defaultSession;
  // -3 = vale a verificação normal do Chromium; 0 = aceita; -2 = recusa (ver pinOk acima)
  setVerifyProc();
  app.on('certificate-error', (e, _wc, url, _err, cert, cb) => {
    try { const h = new URL(url).hostname; if (trustedHosts.has(h) && pinOk(h, fpOfPem(cert.data))) { e.preventDefault(); return cb(true); } } catch { }
    cb(false);
  });
  const allowed = new Set(['media', 'display-capture', ...(testHide.on ? [] : ['notifications']), 'fullscreen', 'clipboard-sanitized-write', 'audioCapture', 'videoCapture']); // testes no Windows: sem avisos na tela
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(allowed.has(perm)));
  ses.setPermissionCheckHandler((wc, perm) => allowed.has(perm));
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      // janela minimizada (jogo em tela cheia depois do alt+tab) não aparece na lista do Chromium, mas dá para capturá-la pelo
      // id mesmo assim: enquanto está minimizada não chega imagem, e quando a pessoa volta para o jogo a transmissão mostra o jogo.
      // Antes caía para a TELA INTEIRA (e com ela o áudio e tudo mais que estivesse aberto) — é o que o Discord evita.
      const picked = /^(window|screen):\d+:\d+$/.test(pickedSource || '') ? pickedSource : null;
      const s = sources.find(x => x.id === picked) || (picked?.startsWith('window:') ? { id: picked, name: pickedName || 'Janela' } : null)
        || sources.find(x => x.id.startsWith('screen:')) || sources[0];
      if (!s) return callback({});
      remote.setShared(s); // o controle remoto precisa saber qual monitor está sendo transmitido
      // áudio = loopback do sistema todo (o Windows não isola uma janela), tanto de tela quanto de janela; o renderer pede restrictOwnAudio para excluir a própria Resenha
      callback(request.audioRequested ? { video: s, audio: 'loopback' } : { video: s });
    } catch (e) { console.error(e); callback({}); }
  }, { useSystemPicker: false });
}

// ---------- IPC ----------
// janelas já vistas ficam na lista por alguns minutos: jogo em tela cheia some do Windows ao dar alt+tab (minimiza)
const seenWindows = new Map();
// tela (fonte "screen:N:0") do monitor de uma janela: o programa nativo dá o retângulo do monitor (mon, pixels físicos;
// de janela minimizada, o de onde ela estava). A página usa no Windows 10 para o Chromium capturar a TELA do jogo em vez
// da janela (a captura de janela do Chromium lá some com o cursor do jogo) com mais de um monitor.
function screenOfMon(mon, screens) {
  if (!Array.isArray(mon) || mon.length !== 4) return null;
  const cx = (mon[0] + mon[2]) / 2, cy = (mon[1] + mon[3]) / 2;
  for (const d of screen.getAllDisplays()) {
    const b = process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : d.bounds;
    if (cx >= b.x && cx < b.x + b.width && cy >= b.y && cy < b.y + b.height) return screens.find(x => String(x.display_id) === String(d.id))?.id || null;
  }
  return null;
}
ipcMain.handle('get-sources', async () => {
  // janelas pelo programa nativo (em paralelo): inclui as MINIMIZADAS, com o processo (para o áudio só do jogo) e se é jogo
  const [list, wins] = await Promise.all([desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: true }), appAudio.listWindows().catch(() => [])]);
  const byHwnd = new Map(wins.map(w => [String(w.hwnd), w]));
  const screens = list.filter(x => x.id.startsWith('screen:'));
  const extra = (w) => (w ? { pid: w.pid, exe: w.exe, game: !!w.game, minimized: !!w.minimized, fullscreen: !!w.fullscreen, nearFull: !!w.nearFull, screenId: screenOfMon(w.mon, screens) } : {});
  const now = Date.now(), out = [];
  for (const s of list) {
    if (s.name === 'Resenha' || /NVIDIA GeForce Overlay/i.test(s.name)) continue; // o overlay da NVIDIA só aparece preto
    const type = s.id.startsWith('screen') ? 'screen' : 'window', w = type === 'window' ? byHwnd.get(s.id.split(':')[1]) : null;
    if (w) byHwnd.delete(String(w.hwnd));
    const item = { id: s.id, name: s.name, type, thumbnail: s.thumbnail.toDataURL(), appIcon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : w?.icon || null, ...extra(w) };
    out.push(item);
    if (type === 'window') seenWindows.set(s.id, { item, at: now });
  }
  // o que o Chromium não lista (janela minimizada: jogo em tela cheia depois do alt+tab) — sem miniatura, com o ícone do programa
  for (const w of byHwnd.values()) {
    if (!w.minimized || /^(Resenha|Program Manager)$/.test(w.title)) continue;
    const item = { id: `window:${w.hwnd}:0`, name: w.title, type: 'window', thumbnail: null, appIcon: w.icon || null, ...extra(w) };
    out.push(item); seenWindows.set(item.id, { item, at: now });
  }
  const live = new Set(out.map(o => o.id));
  for (const [id, v] of seenWindows) {
    if (now - v.at > 10 * 60 * 1000) seenWindows.delete(id);
    else if (!live.has(id)) out.push({ ...v.item, name: v.item.name + ' (minimizado)' });
  }
  return out;
});
// atalho da transmissão: o que está em primeiro plano agora (janela, jogo em janela ou em tela cheia), sem abrir o seletor.
// O programa nativo lista as janelas na ordem do Windows (a da frente primeiro); a da Resenha já fica de fora (mesmo processo).
// Sem a lista (fora do Windows / componente ausente) ou com a área de trabalho na frente: a tela onde está o mouse.
const NOT_FRONT = /^(NVIDIA GeForce Overlay|Resenha)$/i; // sobreposições que ficam sempre por cima (não são "a janela atual")
ipcMain.handle('foreground-source', async () => {
  const wins = await appAudio.listWindows().catch(() => []);
  const w = wins.find(x => !x.minimized && !NOT_FRONT.test(String(x.title || '').trim()));
  if (w && !/^Program Manager$/i.test(w.title)) { // "Program Manager" = a área de trabalho na frente: vai a tela
    const screens = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).catch(() => []);
    return { id: `window:${w.hwnd}:0`, name: w.game ? appAudio.cleanTitle(w.title) : w.title, type: 'window', pid: w.pid, exe: w.exe, game: !!w.game, fullscreen: !!w.fullscreen, nearFull: !!w.nearFull, screenId: screenOfMon(w.mon, screens) };
  }
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const ss = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).catch(() => []);
  const s = ss.find(x => String(x.display_id) === String(d.id)) || ss[0];
  return s ? { id: s.id, name: s.name, type: 'screen' } : null;
});
ipcMain.handle('select-source', (_e, id, name) => { pickedSource = String(id || ''); pickedName = String(name || '').slice(0, 200); return true; });
// áudio só do jogo (desktop/appaudio.js): o PCM vai direto para a página, que monta a trilha de áudio da transmissão
ipcMain.handle('app-audio-capable', () => appAudio.capable());
ipcMain.handle('app-audio-start', async (e, o) => {
  // 'screen': só os programas com janela no monitor transmitido (pixels reais do monitor da fonte "screen:N:0")
  if (o?.mode === 'screen') {
    // o número em "screen:N:0" NÃO é o id do monitor no Windows (é o índice interno do Chromium): o id certo vem em
    // display_id da lista do desktopCapturer (o mesmo que desktop/native.js usa para a captura de 120 FPS)
    const sid = String(o.source || pickedSource || '');
    const ss = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).catch(() => []);
    const all = screen.getAllDisplays(), did = ss.find(x => x.id === sid)?.display_id, num = /^screen:(\d+):/.exec(sid)?.[1];
    const d = all.find(x => did && String(x.id) === String(did)) || all.find(x => String(x.id) === num) || (all.length === 1 ? all[0] : null);
    if (!d) return { ok: false, error: 'tela não encontrada' };
    const b = process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : d.bounds;
    return appAudio.startScreen([b.x, b.y, b.x + b.width, b.y + b.height], (buf, slot) => { if (!e.sender.isDestroyed()) e.sender.send('app-audio-data', buf, slot); });
  }
  return appAudio.start({ pid: +o?.pid || 0, mode: o?.mode === 'exclude' ? 'exclude' : 'include' },
    (buf) => { if (!e.sender.isDestroyed()) e.sender.send('app-audio-data', buf); });
});
ipcMain.on('app-audio-stop', () => appAudio.stop());
// vigia do áudio do jogo (reconectou / jogo fechou, esperando) e estado da janela transmitida (minimizada / fechada)
appAudio.setEventSink((ev) => { if (win && !win.isDestroyed()) win.webContents.send('app-audio-event', ev); });
ipcMain.handle('source-state', () => appAudio.sourceState(pickedSource).catch(() => ({ kind: 'unknown' })));
ipcMain.handle('fse-state', () => appAudio.fseState(pickedSource).catch(() => ({ available: false })));
// jogo transmitido pelo monitor (modo reserva do Windows 10): avisa quando ele some da tela. id da janela do jogo, ou null
ipcMain.handle('source-over', (_e, id) => appAudio.watchOver(typeof id === 'string' ? id : null, (s) => { if (win && !win.isDestroyed()) win.webContents.send('source-over', s); }).catch(() => false));
// jogo aberto agora (mesma detecção da transmissão): vira a atividade "Jogando X" para os amigos
ipcMain.handle('detect-game', () => appAudio.detectGame().catch(() => null));
// Wallpaper Engine aberto: no Windows 11, com ele ligado, o DWM às vezes compõe errado a janela de apps Chromium/Electron
// (Resenha, Discord…): retângulos da interface piscam entre dois tons. Causa fora do app; o contorno que funciona é
// desligar a aceleração de hardware. Aqui só detecta (20 s depois de abrir e a cada 10 min, até achar) e avisa a página,
// que oferece o contorno uma vez (public/desktopsetup.js). Com a aceleração já desligada, nem procura.
let wallpaperEngine = false;
function watchWallpaperEngine() {
  if (process.platform !== 'win32' || cfg.hardwareAcceleration === false) return;
  const check = () => require('node:child_process').execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 4000, maxBuffer: 4 << 20 }, (err, out) => {
    if (err || wallpaperEngine || !/^"wallpaper(32|64)\.exe"/im.test(String(out))) return;
    wallpaperEngine = true; clearInterval(timer); log('Wallpaper Engine aberto');
    if (win && !win.isDestroyed()) win.webContents.send('wallpaper-engine', true);
  });
  const timer = setInterval(check, 10 * 60e3); setTimeout(check, 20e3);
}
// avisos do programa nativo quando a lista de janelas muda (eventos do Windows): o "Jogando X" aparece em 1 a 2 s em vez
// de esperar a próxima consulta de 20 s, e a janela transmitida minimizada/fechada avisa na hora (antes, até 3 s)
let lastGameId, lastSrcState = '';
if (process.platform === 'win32') appAudio.watchWindows(async (list) => {
  if (!win || win.isDestroyed()) return;
  const g = await appAudio.detectGame({ cached: true }).catch(() => null);
  if ((g?.id || null) !== lastGameId) { lastGameId = g?.id || null; win.webContents.send('game-changed', g ? { id: g.id, title: g.title } : null); }
  if (!/^window:/.test(pickedSource)) return;
  const st = await appAudio.sourceState(pickedSource, list).catch(() => null), k = JSON.stringify(st);
  if (st && k !== lastSrcState) { lastSrcState = k; win.webContents.send('source-state', st); }
});
ipcMain.on('set-badge', (_e, n) => setBadge(n));
// Em chamada, os processos do app sobem para "acima do normal" (Windows) e voltam ao normal ao sair. O registro de
// travadas (freeze.log) mostrou o app parado 1 a 5 s em chamada, quase sempre transmitindo um jogo, com código que leva
// milissegundos (um aviso de botão, a própria medição) "levando" mais de 1 s: a página não ganhava vez na CPU. Jogo
// costuma rodar as threads dele acima do normal, e o Windows só dá vez às threads normais que esperam há uns 4 s. No
// mesmo nível, elas se revezam. LC_NO_CALL_PRIORITY=1 desliga (medição de antes/depois, scripts/desktop-starve-bench.mjs).
const callPrio = { on: false, timer: null };
function applyCallPriority() {
  const os = require('node:os'), p = callPrio.on ? os.constants.priority.PRIORITY_ABOVE_NORMAL : os.constants.priority.PRIORITY_NORMAL;
  for (const m of app.getAppMetrics()) if (['Browser', 'Tab', 'GPU', 'Utility'].includes(m.type)) try { os.setPriority(m.pid, p); } catch { /* processo já fechou */ }
}
function setCallPriority(on) {
  if (process.platform !== 'win32' || process.env.LC_NO_CALL_PRIORITY === '1' || on === callPrio.on) return;
  callPrio.on = on; applyCallPriority(); clearInterval(callPrio.timer);
  if (on) callPrio.timer = setInterval(applyCallPriority, 10e3); // processo que nasce na chamada (captura de tela, áudio) também sobe
  if (win && !win.isDestroyed()) win.webContents.send('call-priority', on ? 'acima' : 'normal');
}
ipcMain.on('call-buttons', (_e, st) => { thumbar.set(st); setCallPriority(!!st); }); // { muted, deafened } em chamada; null fora dela
// menção ou mensagem direta com a janela em segundo plano: o ícone pisca na barra de tarefas até a Resenha voltar para a frente
ipcMain.on('flash-frame', () => { if (win && !win.isFocused()) win.flashFrame(true); });
// painel "quem está falando" por cima do jogo (desktop/speakoverlay.js, native/lc-audio/src/overlay.rs): some com a Resenha na frente
const speakOverlay = createSpeakOverlay({ helper: () => appAudio.getHelper(), focused: () => testHide.on || !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && win.isFocused(), log: (...a) => log('[painel]', ...a) });
ipcMain.on('speak-overlay', (_e, s) => speakOverlay.set(s));
ipcMain.on('speak-overlay-av', (_e, id, png) => speakOverlay.avatar(id, png));
ipcMain.handle('speak-overlay-capable', () => speakOverlay.capable());
// aviso de clipe capturado por cima do jogo (desktop/clipflash.js)
ipcMain.on('clip-flash', (_e, o) => { if (o && typeof o === 'object') clipFlash.show({ ok: o.ok !== false, title: String(o.title || '').slice(0, 80), sub: String(o.sub || '').slice(0, 120), kind: o.kind === 'share' ? 'share' : undefined }, appAudio.getHelper()); });
// controle remoto (desktop/remote.js): o renderer só chama start depois que o dono aceitou
// Watch Together: janela do serviço (Netflix/Prime/Crunchyroll) na conta de cada um; ver desktop/watchwin.js
const watchWins = require('./watchwin').createWatchWindows({ sendToApp: (m) => { if (win && !win.isDestroyed()) win.webContents.send('watch-event', m); }, log: (...a) => log(...a) });
ipcMain.handle('remote-capable', () => remote.capable());
ipcMain.handle('remote-start', (_e, o) => remote.start(o || {}));
ipcMain.on('remote-input', (_e, ev, id) => remote.input(ev, typeof id === 'string' ? id : undefined));
ipcMain.on('remote-stop', (_e, id) => remote.stop(typeof id === 'string' ? id : undefined));
// "jogar junto": driver do controle virtual (ViGEmBus). Instalar baixa o instalador oficial, confere hash e assinatura e
// abre pelo Windows (UAC); a página espera a resposta (até ~3 min, o tempo de a pessoa passar pelo instalador)
ipcMain.handle('pad-check', () => remote.padCheck());
ipcMain.handle('pad-driver-install', () => remote.installPadDriver({ download: (url, dest) => download(url, dest), tmpDir: app.getPath('temp'), openPath: (f) => shell.openPath(f) }).catch(e => ({ ok: false, reason: e.message })));
remote.onRemoteEvent((k) => { if (win && !win.isDestroyed()) win.webContents.send('remote-event', k); });
// push-to-talk global: a página diz a tecla enquanto está numa chamada em modo PTT; segue "Atalhos globais"
let pttWanted = null;
const applyPtt = () => remote.setPtt(cfg.globalHotkeys ? pttWanted : null);
ipcMain.handle('ptt-set', (_e, code) => { pttWanted = code || null; const r = applyPtt(); return { ...r, global: !!cfg.globalHotkeys }; });
remote.onPtt((down) => { if (win && !win.isDestroyed()) win.webContents.send('ptt', down); });
app.on('before-quit', () => { watchWins.closeAll(); frontWatch?.stop(); remote.shutdown(); native.shutdown(); clipFlash.hide(); appAudio.shutdown(); });
// transmissão a 120 FPS (desktop/native.js): o renderer pede a sessão ao servidor e passa as chaves para cá
ipcMain.handle('native-capable', (_e, mode) => native.capable(mode));
ipcMain.handle('native-start', (_e, o) => native.start({ ...(o || {}), sourceId: (o && o.sourceId) || pickedSource }));
ipcMain.on('native-stop', () => native.stop());
// clipes da própria transmissão nativa: os quadros que o programa já comprimiu (sem captura nem compressão a mais)
ipcMain.handle('native-clip', (_e, secs) => native.clip(secs));
ipcMain.on('native-clip-keep', (_e, ms) => native.clipKeep(ms));
ipcMain.handle('codec-env', () => native.codecEnv());
// clipes em Vídeos\Resenha\<Jogo> (desktop/clipstore.js). LC_TEST_VIDEOS: só nos testes (com LC_TEST_APPDATA)
if (process.platform === 'win32') {
  const { createClipStore, wireClipStore } = require('./clipstore');
  const videos = () => (process.env.LC_TEST_APPDATA && process.env.LC_TEST_VIDEOS) || app.getPath('videos');
  const store = createClipStore({ root: () => path.join(videos(), 'Resenha'), index: () => path.join(app.getPath('userData'), 'clipes-arquivos.json'), trash: (p) => shell.trashItem(p), log });
  wireClipStore({ ipcMain, shell, store, originOf: (e) => {
    const w = liveWin(); if (!w || e.sender !== w.webContents || e.senderFrame !== w.webContents.mainFrame) return null;
    try { const o = new URL(e.senderFrame.url).origin; return /^https?:/.test(o) && o === new URL(cfg.server).origin ? o : null; } catch { return null; }
  } });
}
// só esta página das Configurações do Windows (onde fica o Pacote de Recursos de Mídia das edições "N")
ipcMain.on('open-optional-features', () => { if (process.platform === 'win32') shell.openExternal('ms-settings:optionalfeatures').catch(() => { }); });
native.onNativeEvent((ev) => { if (win && !win.isDestroyed()) win.webContents.send('native-event', ev); });
// modo leve: deixa o Chromium desacelerar a página escondida (o renderer só liga fora de chamada)
ipcMain.on('set-throttle', (_e, on) => { if (win && !win.isDestroyed()) win.webContents.setBackgroundThrottling(!!on); });
ipcMain.handle('get-settings', () => ({ ...cfg, version: appVersion(), gpuCompatActive: gpuCompat, gpuName: gpuName, updateFailed, wallpaperEngine }));
ipcMain.handle('set-settings', (_e, patch) => {
  if (!patch || typeof patch !== 'object') patch = {};
  for (const k of ['autoStart', 'startMinimized', 'closeToTray', 'globalHotkeys']) if (k in patch) cfg[k] = !!patch[k];
  for (const k of ['hotkeyMute', 'hotkeyDeafen', 'hotkeyClip', 'hotkeyShare', 'hotkeyReplay']) if (typeof patch[k] === 'string') cfg[k] = patch[k];
  if ('hardwareAcceleration' in patch) cfg.hardwareAcceleration = !!patch.hardwareAcceleration;
  if (['auto', 'on', 'off'].includes(patch.gpuCompat)) cfg.gpuCompat = patch.gpuCompat;
  // ajustes desta máquina (microfone, fone, câmera, modo leve…) guardados fora do navegador: voltam se o armazenamento da página for apagado
  if (patch.devicePrefs && typeof patch.devicePrefs === 'object' && JSON.stringify(patch.devicePrefs).length < 20000) cfg.devicePrefs = patch.devicePrefs;
  if ('cacheLimitMB' in patch) cfg.cacheLimitMB = Math.max(0, Math.min(65536, Math.round(+patch.cacheLimitMB || 0)));
  if ('hotkeyMute' in patch || 'hotkeyDeafen' in patch || 'hotkeyClip' in patch || 'hotkeyShare' in patch || 'hotkeyReplay' in patch) registerHotkeys();
  if ('autoStart' in patch) setAutoStart(cfg.autoStart);
  if ('globalHotkeys' in patch) { registerHotkeys(); applyPtt(); }
  saveCfg(); return true;
});
// limpa o que é só cache (mídias, scripts compilados, shaders, cache do app instalável); login e configurações ficam
ipcMain.handle('clear-cache', async () => {
  const ses = session.defaultSession;
  await ses.clearCache();
  await ses.clearStorageData({ storages: ['cachestorage', 'shadercache'] }).catch(() => { });
  await ses.clearCodeCaches?.({}).catch(() => { });
  return true;
});
// consumo agora (Configurações → Modo leve): CPU e memória de cada processo do app, agrupados pelo que fazem
ipcMain.handle('app-metrics', () => app.getAppMetrics().map(m => ({ type: m.type, service: m.serviceName || m.name || '', cpu: m.cpu?.percentCPUUsage || 0, mem: (m.memory?.workingSetSize || 0) * 1024 })));
ipcMain.handle('cache-info', async () => ({ http: await session.defaultSession.getCacheSize(), limitMB: +cfg.cacheLimitMB || 0 }));
ipcMain.handle('relaunch', () => {
  quitting = true;
  // reabre já atualizado; se o instalador não abrir (ou não conferir mais), reabre a versão atual em vez de só fechar
  if (update?.file && update.kind !== 'asar' && !updating && !portable) { updating = true; if (runInstaller(update.file, true)) { app.exit(0); return true; } updating = false; } // por diferença: o relaunch abaixo já abre a nova
  relaunchApp(); app.exit(0); return true;
});
ipcMain.handle('change-server', () => { showConnect(); return true; });
// "Tentar de novo" da tela de queda (desktop/queda.html, arquivo local): confere de novo e, se o servidor responder, abre
ipcMain.handle('outage-retry', (e) => {
  if (e.sender !== liveWin()?.webContents || !String(e.sender.getURL()).startsWith('file:')) return false;
  serverTrouble('a pessoa pediu para tentar de novo', { retry: true }); return true;
});
// endereço digitado em "Outro host": { error } com a explicação, null (nenhum servidor Resenha ali) ou { url, name }
ipcMain.handle('test-server', async (_e, input) => { const c = srv.checkInput(input); if (!c.ok) return { error: c.error }; return resolveServer(c.value); });
// a página de um endereço antigo do servidor oficial pediu a troca (public/official.js): sozinha ao abrir ({ auto: true })
// ou no clique em "Ir para resenha.io". O app relê o endereço (não confia no que a página diz) e decide com
// srv.decideRequest: a sessão só vai se o endereço confirmar que é o oficial. { ok, why }
let asking = null;
ipcMain.handle('use-official', (e, o) => {
  if (e.sender !== liveWin()?.webContents) return { ok: false, why: 'janela' };
  return (asking ||= (async () => {
    const from = cfg.server, auto = !!o?.auto;
    if (srv.kind(from) === 'official') return { ok: false, why: 'official' };
    if (auto && cfg.keepServer && cfg.keepServer === srv.originOf(from)) return { ok: false, why: 'keep' }; // nem lê o endereço
    const [old, up] = await Promise.all([readOld(srv.originOf(from)), probe(srv.OFFICIAL)]);
    if (cfg.server !== from) return { ok: false, why: 'mudou' }; // a pessoa trocou de servidor enquanto o app lia
    const d = srv.decideRequest(from, { old, officialUp: !!up, keep: cfg.keepServer, auto });
    log('servidor: a página pediu o oficial', auto ? '(sozinha)' : '(clique)', '->', d.action, d.why);
    if (d.action !== 'migrate') return { ok: false, why: d.why };
    const store = await srv.carrySession({ decision: d, old, redeem: redeemHandoff });
    applyOfficial(from, store, (auto ? 'a página do endereço antigo confirmou ser o oficial' : 'clique em "Ir para" na página do endereço antigo') + (d.session && !store ? ' (o código não valeu no oficial: entra de novo)' : ''));
    loadServer(); return { ok: true, why: d.why };
  })().finally(() => { asking = null; }));
});
// tela de escolha: tirar um host dos recentes apaga também o login e tudo que o app guardou dessa origem (armazenamento,
// cookies, cache de páginas). O oficial não sai. Só a própria tela de escolha (arquivo local) pode pedir. Devolve a lista
ipcMain.handle('remove-host', async (e, url) => {
  if (e.sender !== liveWin()?.webContents || !String(e.sender.getURL()).startsWith('file:')) return null;
  const o = srv.originOf(url);
  if (!o || o === srv.OFFICIAL) return hostsList();
  cfg.recentHosts = srv.removeRecent(cfg.recentHosts, o);
  if (srv.originOf(cfg.server) === o) cfg.server = ''; // era o salvo: a próxima abertura volta à tela de escolha
  if (cfg.keepServer === o) delete cfg.keepServer;
  saveCfg();
  try { await session.defaultSession.clearStorageData({ origin: o }); log('host removido dos recentes; dados apagados:', o); } catch (err) { log('host removido; falha ao apagar os dados', o, err.message); }
  return hostsList();
});
// a página do oficial pede (uma vez) o que veio do endereço antigo; preload.js grava só o que ainda não existe
ipcMain.on('take-store', (e, origin) => {
  const p = pendingStore;
  if (p && e.sender === liveWin()?.webContents && origin === p.origin) { pendingStore = null; e.returnValue = p.store; return; }
  e.returnValue = null;
});
ipcMain.handle('save-server', async (e, url) => {
  const w = liveWin();
  if (!w || e.sender !== w.webContents) return false;
  // só a tela de escolha local (arquivo do app) troca direto. A página de um servidor só troca com a confirmação da pessoa
  // (srv.switchPrompt: domínio em punycode e aviso de terceiros); sem ela, nada muda
  if (!String(e.sender.getURL()).startsWith('file:')) {
    const p = srv.switchPrompt(url);
    if (!p) return false;
    if (p.origin === srv.originOf(cfg.server)) return true; // já é este: nada a trocar
    const { response } = await dialog.showMessageBox(w, { type: 'warning', title: 'Trocar de servidor', message: p.message, detail: p.detail, buttons: p.buttons, defaultId: 0, cancelId: 0, noLink: true });
    log('servidor: a página pediu a troca para', p.origin, response === 1 ? '-> confirmada' : '-> cancelada');
    if (response !== 1) return false;
    url = p.origin;
  }
  cfg.server = url;
  // sessão e senha nunca passam de um host para outro: o que veio de uma migração só vale para ela (applyOfficial)
  pendingStore = null;
  // outro host escolhido à mão na tela de escolha: a pessoa quer este; mesmo que seja um endereço antigo do servidor
  // oficial, o app não o troca sozinho pelo resenha.io (só com o clique em "Ir para", na página). Entra nos hosts recentes
  if (srv.kind(url) === 'official') delete cfg.keepServer;
  else {
    cfg.keepServer = srv.originOf(url);
    cfg.recentHosts = srv.addRecent(cfg.recentHosts, url);
    if (cfg.migratedOrigins) cfg.migratedOrigins = cfg.migratedOrigins.filter((o) => o !== srv.originOf(url)); // escolhido de novo à mão
  }
  // guarda o certificado que a pessoa acabou de confirmar (autoassinado); válido de verdade não precisa
  const p = probed.get((() => { try { return new URL(url).origin; } catch { return ''; } })());
  if (p) {
    cfg.certPins ||= {};
    const changed = (cfg.certPins[p.host] || null) !== p.fp;
    if (p.fp) cfg.certPins[p.host] = p.fp; else delete cfg.certPins[p.host];
    certMismatch = '';
    // o Chromium guarda o "recusado" do certificado anterior até fechar: reabre o app (troca de certificado é rara)
    if (changed && certRefused.has(p.host)) { cfg.server = url; saveCfg(); log('certificado novo aceito; reabrindo'); relaunchApp(); app.exit(0); return true; }
  }
  saveCfg(); trustedHosts.add(serverHost()); loadServer(); return true;
});

// ---------- atualização (GitHub Releases) ----------
const REPO = 'Sploters/Resenha';
let update = null, updating = false;
// pedidos do atualizador: ao servidor Resenha ou ao GitHub, SÓ por HTTPS. Certificado: válido de verdade, ou (só para o
// servidor Resenha) o mesmo guardado ao confirmar o servidor (guardTls). Mesmo assim o instalador só roda se a
// assinatura conferir com a chave pública do app (desktop/updatekey.js): quem controla o servidor ou a rede não consegue
// fazer o app instalar outra coisa.
function newerVer(a, b) { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; }
const fromServer = (url) => { try { return new URL(url).hostname === serverHost(); } catch { return false; } };
const isHttps = (url) => { try { return new URL(url).protocol === 'https:'; } catch { return false; } };
const reqOpts = (url, accept) => ({ headers: { 'User-Agent': 'Resenha', Accept: accept }, timeout: 8000, ...(fromServer(url) ? { rejectUnauthorized: false } : {}) });
// pedido HTTPS (http:// é recusado); com o servidor Resenha, o certificado é conferido por guardTls antes de mandar o pedido
function httpsGet(url, opts, onRes) {
  if (!isHttps(url)) throw new Error('recusado: atualização só por HTTPS (' + String(url).slice(0, 80) + ')');
  const req = https.get(url, opts, onRes);
  return fromServer(url) ? guardTls(req, serverHost()) : req;
}
// segue até 5 redirecionamentos (o .sig de uma release do GitHub responde 302 para outro endereço; antes vinha null e a
// atualização direto do GitHub era sempre recusada "sem assinatura"), cada um também só por HTTPS. Resposta grande demais,
// conexão fechada ou tempo esgotado: null (antes o pedido podia ficar pendurado e travar as buscas seguintes)
const getJson = (url, hops = 5) => new Promise((resolve) => {
  try {
    httpsGet(url, reqOpts(url, 'application/json'), (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops > 0) { res.resume(); return resolve(getJson(new URL(res.headers.location, url).href, hops - 1)); }
      // resposta que não é 200 fica registrada (antes o 403 do limite da API do GitHub passava em silêncio, como "sem versão nova")
      if (res.statusCode !== 200) log('atualização: resposta', res.statusCode, String(url).slice(0, 120), res.statusCode === 403 && res.headers['x-ratelimit-remaining'] === '0' ? '(limite de consultas da API do GitHub esgotado neste IP)' : '');
      let b = ''; res.on('data', d => { b += d; if (b.length > 1e6) { res.destroy(); resolve(null); } }); res.on('end', () => { try { resolve(res.statusCode === 200 ? JSON.parse(b) : null); } catch { resolve(null); } });
      res.on('close', () => resolve(null)); res.on('aborted', () => resolve(null));
    }).on('error', (e) => { log('atualização: pedido falhou', String(url).slice(0, 120), e.message); resolve(null); }).on('timeout', function () { this.destroy(new Error('tempo esgotado')); }).on('close', () => resolve(null));
  } catch (e) { log('atualização:', e.message); resolve(null); }
});
// endereço para onde uma página redireciona, sem seguir (github.com/<repo>/releases/latest -> .../releases/tag/v<versão>)
const getLocation = (url) => new Promise((resolve) => {
  try {
    httpsGet(url, reqOpts(url, 'text/html'), (res) => { res.resume(); resolve(res.statusCode >= 300 && res.statusCode < 400 && res.headers.location ? String(res.headers.location) : null); })
      .on('error', (e) => { log('atualização: pedido falhou', String(url).slice(0, 120), e.message); resolve(null); }).on('timeout', function () { this.destroy(new Error('tempo esgotado')); });
  } catch (e) { log('atualização:', e.message); resolve(null); }
});
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
// 1º o servidor Resenha (funciona com o repositório privado: o servidor consulta o GitHub com a chave dele);
// se o servidor ainda não tiver a rota ou a chave, tenta o GitHub direto (repositório público)
// uma consulta por vez: a página também pode pedir (botão "Reiniciar agora" antes da busca automática terminar)
let checking = null;
function checkUpdate() { return (checking ||= doCheckUpdate().finally(() => { checking = null; })); }
async function doCheckUpdate() {
  let found = null;
  // Linux: só o AppImage se atualiza sozinho, direto pelo GitHub (o servidor só oferece o instalador do Windows); o .deb
  // não procura (a versão nova vem pelo pacote novo)
  if (LINUX && !appImage) return;
  // servidor só por HTTPS: num servidor http:// o app procura direto no GitHub
  if (!LINUX && cfg.server && isHttps(cfg.server)) {
    const r = await getJson(new URL('/api/desktop/update', cfg.server).href);
    if (r?.version && r.url) found = { version: String(r.version), url: new URL(r.url, cfg.server).href, name: r.name || `Resenha-Setup-${r.version}.exe`, signature: r.signature || null };
    // só o app.asar (atualização por diferença), quando o servidor oferece: desktop/overlay.js
    if (found && r.asar?.url && r.asar.signature) found.asar = { url: new URL(r.asar.url, cfg.server).href, name: String(r.asar.name || ''), signature: r.asar.signature };
  } else if (cfg.server) log('atualização: o servidor não é HTTPS; procurando direto no GitHub');
  // GitHub: a API e, se ela não responder (403 do limite por IP), a página de releases + download direto (desktop/ghupdate.js).
  // A assinatura é conferida igual nos dois caminhos (prepareUpdate)
  if (!found) found = await ghUpd.findGithubUpdate({ repo: REPO, getJson, getLocation, log, kind: LINUX ? 'appimage' : 'setup' });
  if (found && !/^\d+\.\d+\.\d+$/.test(found.version)) return;
  // o nome do arquivo vem de fora: só o formato esperado (vai para a pasta temporária e é executado)
  // e tem de ser o desta versão (Resenha-Setup-<versão>.exe): sem barra, "..", nem outro nome
  if (found && found.name !== (LINUX ? ghUpd.appImageName(found.version) : `Resenha-Setup-${found.version}.exe`)) { log('atualização: nome de arquivo inesperado', String(found.name).slice(0, 80)); return; }
  if (!found || !newer(found.version, appVersion())) return;
  if (update?.version === found.version) return; // já encontrada (e baixada ou baixando)
  update = found;
  log('atualização disponível', found.version, found.url);
  // baixa em segundo plano e só então avisa: "Reiniciar agora" instala em segundos, sem abrir instalador
  await prepareUpdate().catch((e) => log('download da atualização falhou', e.message));
  if (update === found) win?.webContents.send('update-available', { version: found.version, ready: !!found.file });
}
// dá para atualizar só o app.asar? Mesmo Electron e mesmos programas nativos da instalação, e essa versão não falhou antes
function asarFits(u) {
  const s = u.asar?.signature;
  if (!s || portable || !app.isPackaged || cfg.overlayBad === u.version) return false;
  if (u.asar.name !== `Resenha-app-${u.version}.asar` || s.name !== u.asar.name || s.version !== u.version) return false;
  if (s.electron !== process.versions.electron) return false;
  try { return String(s.natives).toLowerCase() === overlay.nativesHash(process.resourcesPath); } catch { return false; }
}
// baixa e confere o app.asar novo (~200 KB); pronto: anota em cfg.overlay e a próxima abertura já é a versão nova
async function prepareAsar(u) {
  const dir = path.join(app.getPath('userData'), 'app-updates'), file = path.join(dir, u.asar.name), part = file + '.part', s = u.asar.signature;
  const max = +s.size; if (!(max > 0 && max <= 64 * 2 ** 20)) throw new Error('assinatura com tamanho inválido');
  fs.mkdirSync(dir, { recursive: true });
  await download(u.asar.url, part, 5, null, max);
  const sha256 = updReady.sha256File(part);
  const bad = verifyAsar(s, { name: u.asar.name, version: u.version, size: fs.statSync(part).size, sha256, electron: process.versions.electron, natives: overlay.nativesHash(process.resourcesPath) });
  if (bad) { fs.rmSync(part, { force: true }); throw new Error(bad); }
  fs.renameSync(part, file);
  for (const old of fs.readdirSync(dir)) if (old !== u.asar.name) fs.rm(path.join(dir, old), { force: true }, () => { }); // só a mais nova fica
  cfg.overlay = { version: u.version, file, sha256, signature: s, electron: process.versions.electron, tries: 0 }; saveCfg();
  u.file = file; u.kind = 'asar'; u.sha256 = sha256;
  log('atualização por diferença baixada e conferida', u.version, `${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
  return file;
}
// instalador da versão nova, baixado uma vez para a pasta temporária (ou só o app.asar, quando dá: prepareAsar)
function prepareUpdate() {
  const u = update; if (!u) return Promise.reject(new Error('sem atualização'));
  return (u.downloading ||= (async () => {
    if (asarFits(u)) {
      try { return await prepareAsar(u); } catch (e) { log('atualização por diferença falhou: usando o instalador completo', u.version, e.message); }
    }
    // já baixada numa abertura anterior (e o arquivo é o mesmo que foi assinado): não baixa de novo
    const r = cfg.readyUpdate;
    if (r?.version === u.version && r.name === u.name) { const f = updReady.checkReady(r, verifyUpdate); if (f) { u.file = f; log('atualização já estava baixada', u.version); return f; } }
    const file = path.join(app.getPath('temp'), u.name), part = file + '.part';
    // progresso para a tela "Atualizando" da página (desde a 1.0.29)
    let last = -1;
    const signature = u.signature || (u.sigUrl ? await getJson(u.sigUrl) : null);
    if (!signature) throw new Error('atualização sem assinatura: recusada');
    // o tamanho assinado limita o download (servidor mandando mais que isso: corta na hora, sem encher o disco)
    const max = +signature.size;
    if (!(max > 0 && max <= MAX_UPDATE)) throw new Error('assinatura com tamanho inválido: recusada');
    await download(u.url, part, 5, (got, size) => { const pct = size ? Math.floor(got * 100 / size) : -1; if (pct !== last) { last = pct; win?.webContents.send('update-progress', { version: u.version, pct, got, size }); } }, max);
    // só vira "instalador pronto" se a assinatura conferir (nome, versão, tamanho e SHA-256 do que foi baixado)
    const sha256 = await new Promise((ok, no) => { const h = crypto.createHash('sha256'); fs.createReadStream(part).on('data', c => h.update(c)).on('end', () => ok(h.digest('hex'))).on('error', no); });
    const bad = verifyUpdate(signature, { name: u.name, version: u.version, size: fs.statSync(part).size, sha256 });
    if (bad) { fs.rmSync(part, { force: true }); log('ATUALIZAÇÃO RECUSADA', u.version, bad); throw new Error(bad); }
    fs.renameSync(part, file); u.file = file; u.sha256 = sha256; log('atualização baixada e assinatura conferida', u.version, sha256);
    // anotada para a próxima abertura: o app instala antes de mostrar a janela e já abre na versão nova
    if (!portable) { cfg.readyUpdate = { version: u.version, name: u.name, file, sha256, signature, tries: 0 }; saveCfg(); }
    return file;
  })().catch((e) => { u.downloading = null; throw e; }));
}
// versão portátil (um .exe solto, sem instalação): o instalador silencioso criaria uma instalação, então abre o
// instalador normal como antes
const portable = !!process.env.PORTABLE_EXECUTABLE_DIR;
// Linux: o AppImage é um arquivo só (process.env.APPIMAGE). A atualização grava o novo ao lado e renomeia por cima (troca
// atômica, no mesmo disco); o app aberto segue rodando do arquivo antigo até fechar. Pasta sem permissão de escrita: não
// atualiza (o app continua na versão atual). O .deb não passa por aqui (doCheckUpdate não procura).
const LINUX = process.platform === 'linux', appImage = LINUX ? require('./appimage').currentAppImage() : null;
// reabre o app; no AppImage o app.relaunch do Electron não volta (desktop/appimage.js relaunchAppImage)
function relaunchApp() { if (appImage && require('./appimage').relaunchAppImage({ target: appImage, args: process.argv.slice(1), log })) return; app.relaunch(); }
// iniciar com o computador: no Linux o Electron não faz (setLoginItemSettings é só Windows e macOS). O jeito dos desktops
// de Linux (GNOME, Cinnamon, KDE, XFCE) é um atalho em ~/.config/autostart, abrindo o AppImage ou o script do .deb
function setAutoStart(on) {
  if (!LINUX) return app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] });
  const f = path.join(app.getPath('appData'), 'autostart', 'resenha.desktop');
  try {
    if (!on) return fs.rmSync(f, { force: true });
    const exe = appImage || path.join(path.dirname(process.execPath), 'resenha');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const q = exe.replace(/["`$\\]/g, '\\$&'); // aspas, crase, $ e barra escapados (regra do .desktop dentro de aspas)
    fs.writeFileSync(f, ['[Desktop Entry]', 'Type=Application', 'Name=Resenha', `Exec="${q}" --hidden`, 'Icon=resenha', 'Terminal=false', 'X-GNOME-Autostart-enabled=true', ''].join('\n'));
  } catch (e) { log('iniciar com o computador: não deu', e.message); }
}
function swapAppImage(file, reopen) {
  if (!appImage || !require('./appimage').swapAppImage({ file, target: appImage, log })) return false;
  log('AppImage trocado pela versão', update?.version, appImage);
  if (update?.version) { cfg.pendingUpdate = { version: update.version, at: Date.now() }; saveCfg(); }
  // reabre pelo AppImage novo, depois que este processo fechar (a trava de instância única não barra a reabertura)
  if (reopen) relaunchApp();
  return true;
}
// instalação silenciosa (sem janelas): /S = silencioso, --updated = atualização da instalação que já existe (mesmo
// lugar, atalhos e dados), --force-run = abre o app de novo quando termina
// Instala a versão nova: o app abre o instalador DIRETO (o jeito que sempre funcionou) e só então fecha.
// reopen (o usuário pediu "Reiniciar agora"): também abre a janelinha "Atualizando…" (desktop/updsplash.js), que só
// acompanha o instalador e reabre o app se ele não voltar sozinho; se a janela falhar, a instalação segue igual.
// Sem reopen (fechou o app com a atualização baixada): instala quieto.
// A versão pedida fica anotada (cfg.pendingUpdate): se o app abrir de novo na versão velha, a página avisa que não deu.
// quiet: acompanha o instalador sem mostrar a janelinha (abertura escondida)
function runInstaller(file, reopen, quiet = false) {
  // TOCTOU: o instalador fica na pasta temporária desde o download (às vezes horas). Confere de novo, logo antes de rodar,
  // que é o MESMO arquivo conferido com a assinatura; trocado ou apagado: não roda (e o app continua aberto)
  if (update?.sha256) {
    let h = null; try { h = updReady.sha256File(file); } catch { h = null; }
    if (h !== update.sha256) {
      log('ATUALIZAÇÃO RECUSADA', update.version, 'o instalador mudou depois de conferido', file);
      update.file = null; update.downloading = null;
      if (cfg.readyUpdate?.file === file) { delete cfg.readyUpdate; saveCfg(); }
      return false;
    }
  }
  if (LINUX) return swapAppImage(file, reopen);
  const args = portable ? [] : ['/S', '--updated', ...(reopen ? ['--force-run'] : [])];
  log('instalando atualização', update?.version, args.join(' '), file);
  if (!portable && update?.version) { cfg.pendingUpdate = { version: update.version, at: Date.now() }; saveCfg(); }
  let p;
  try { p = require('node:child_process').spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: true }); }
  catch (e) { log('instalador não abriu', e.message); return false; }
  p.on('error', (e) => log('instalador não abriu', e.message)); p.unref();
  if (reopen && !portable && p.pid) {
    // o ícone está dentro do app.asar (o PowerShell não lê): copia para a pasta temporária
    const dir = app.getPath('userData');
    let icon = ''; try { icon = path.join(app.getPath('temp'), 'resenha-update.ico'); fs.writeFileSync(icon, fs.readFileSync(path.join(__dirname, 'build', 'icon.ico'))); } catch { icon = ''; }
    updSplash.watchInstall({ pid: p.pid, exe: process.execPath, version: update?.version, icon, dir, quiet }, log);
  }
  return !!p.pid;
}
// abriu: a atualização anotada entrou? (versão igual ou maior = sim; senão o instalador não rodou ou falhou)
let updateFailed = null;
if (cfg.pendingUpdate) {
  const pu = cfg.pendingUpdate; delete cfg.pendingUpdate; saveCfg();
  const ok = !newerVer(pu.version, appVersion());
  let tail = ''; try { tail = fs.readFileSync(path.join(app.getPath('userData'), 'update.log'), 'utf8').trim().split(/\r?\n/).slice(-4).join(' | '); } catch { }
  log(ok ? 'atualização instalada' : 'ATUALIZAÇÃO NÃO INSTALOU', 'pedida', pu.version, 'aberta', appVersion(), tail ? '| ' + tail : '');
  if (!ok && Date.now() - pu.at < 3 * 3600e3) updateFailed = { version: pu.version };
}
// max: tamanho máximo (o da assinatura, no instalador); MAX_UPDATE_MS: tempo total (o timeout do pedido só pega conexão
// parada, não um servidor mandando 1 byte por minuto)
const MAX_UPDATE = 512 * 2 ** 20, MAX_UPDATE_MS = 30 * 60e3;
function download(url, dest, redirects = 5, onProgress, max = MAX_UPDATE, deadline = Date.now() + MAX_UPDATE_MS) {
  return new Promise((resolve, reject) => {
    // falhou com o arquivo aberto: fecha e apaga (no Windows o .part aberto não deixava a próxima tentativa apagar/renomear)
    let f = null, req = null, done = false;
    const timer = setTimeout(() => fail(new Error('tempo esgotado (download)')), Math.max(1000, deadline - Date.now()));
    const end = (fn, v) => { if (done) return; done = true; clearTimeout(timer); fn(v); };
    const fail = (e) => { if (done) return; req?.destroy(); if (f) { f.destroy(); } fs.rm(dest, { force: true }, () => { }); end(reject, e); };
    try {
      req = httpsGet(url, { ...reqOpts(url, 'application/octet-stream'), timeout: 60000 }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) { res.resume(); clearTimeout(timer); done = true; return resolve(download(new URL(res.headers.location, url).href, dest, redirects - 1, onProgress, max, deadline)); }
        if (res.statusCode !== 200) { res.resume(); return fail(new Error('HTTP ' + res.statusCode)); }
        // download interrompido não pode virar "instalador pronto": confere o tamanho anunciado
        const size = +res.headers['content-length'] || 0;
        if (size > max) { res.resume(); return fail(new Error(`download maior que o esperado (${size} bytes)`)); }
        f = fs.createWriteStream(dest); res.pipe(f); f.on('error', fail);
        let got = 0; res.on('data', (c) => { got += c.length; if (got > max) return fail(new Error('download maior que o esperado')); onProgress?.(got, size); });
        // conexão caiu no meio: sem isso o download nunca terminava nem falhava
        res.on('aborted', () => fail(new Error('download interrompido'))); res.on('error', fail);
        f.on('finish', () => f.close(() => { if (done) return; let n = -1; try { n = fs.statSync(dest).size; } catch { } if ((size && n !== size) || n !== got) fail(new Error(`download incompleto (${n} de ${size || got} bytes)`)); else end(resolve); }));
      }).on('error', fail).on('timeout', function () { this.destroy(new Error('tempo esgotado')); });
    } catch (e) { fail(e); }
  });
}
ipcMain.handle('get-update', () => update && { version: update.version, ready: !!update.file });
// a página pede para procurar já (e baixar): devolve a versão nova e se ela está pronta para instalar (desde a 1.0.28)
ipcMain.handle('check-update', async () => { await checkUpdate().catch(() => { }); if (update && !update.file) await prepareUpdate().catch(() => { }); return update && { version: update.version, ready: !!update.file }; });
// diagnóstico para o relatório de problema: fim do main.log, placas de vídeo, aceleração e versões (sem senhas/chaves)
ipcMain.handle('get-diagnostics', async () => {
  let logTail = ''; try { logTail = fs.readFileSync(path.join(app.getPath('userData'), 'main.log'), 'utf8').split('\n').slice(-150).join('\n'); } catch { }
  let gpus = []; try { const g = await app.getGPUInfo('basic'); gpus = (g.gpuDevice || []).map(d => ({ nome: d.deviceString || `${d.vendorId.toString(16)}:${d.deviceId.toString(16)}`, driver: d.driverVersion, ativa: !!d.active })); } catch { }
  const os = require('node:os'), d = screen.getPrimaryDisplay();
  return {
    app: appVersion(), electron: process.versions.electron, chrome: process.versions.chrome,
    sistema: `${os.type()} ${os.release()} ${os.arch()}`, memoriaGB: Math.round(os.totalmem() / 2 ** 30), cpu: os.cpus()[0]?.model, nucleos: os.cpus().length,
    tela: { largura: d.size.width, altura: d.size.height, escala: d.scaleFactor, hz: d.displayFrequency },
    gpus, aceleracao: app.getGPUFeatureStatus(), compatibilidadeVideo: { escolha: cfg.gpuCompat, ativa: gpuCompat }, aceleracaoHardware: cfg.hardwareAcceleration !== false,
    servidor: cfg.server, enderecoGuardado: pinnedIp || null, abertoHaMin: Math.round(process.uptime() / 60), log: logTail,
  };
});
// "Reiniciar agora": instala sem janelas e o app reabre sozinho já na versão nova
// Nunca abre o instalador com janelas: se o app ainda não achou a versão nova (a página viu primeiro), procura e baixa
// agora; se não der, devolve false e a página só avisa para tentar de novo.
ipcMain.handle('install-update', async () => {
  if (updating) return true; // já está instalando
  if (!update) await checkUpdate().catch(() => { });
  if (!update || updating) return !!updating;
  updating = true;
  try {
    const file = update.file || await prepareUpdate();
    if (update.kind === 'asar') { log('reiniciando na versão', update.version, '(por diferença)'); quitting = true; setTimeout(() => { relaunchApp(); app.exit(0); }, 300); return true; }
    if (!runInstaller(file, true)) { updating = false; return false; } // instalador não abriu: o app continua aberto
    // a página mostra "Instalando…" por um instante; o instalador já está rodando e fecha o app se ele demorar
    quitting = true; setTimeout(() => app.quit(), 500); return true;
  } catch (e) { log('update err', e.message); updating = false; return false; }
});

app.on('second-instance', () => showWin());
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (update?.file && update.kind !== 'asar' && !updating && !portable) { updating = true; runInstaller(update.file, false); } // por diferença: a próxima abertura já é a nova
});
app.on('window-all-closed', () => { if (quitting) app.quit(); });

// placa de vídeo: guarda o nome (mostrado nas configurações) e se é uma Intel antiga (até a 4ª geração, ex.: HD 4000),
// em que o modo automático liga a compatibilidade de vídeo a partir da próxima abertura
let gpuName = '';
async function detectGpu() {
  try {
    const info = await app.getGPUInfo('basic'), devs = info.gpuDevice || [], g = devs.find(d => d.active) || devs[0];
    if (!g) return;
    gpuName = g.deviceString || `${g.vendorId.toString(16)}:${g.deviceId.toString(16)}`;
    const old = g.vendorId === 0x8086 && g.deviceId < 0x1600; // Intel antes da Broadwell (IDs 0x01xx, 0x04xx, 0x0Axx, 0x0Dxx)
    log('gpu', gpuName, 'driver', g.driverVersion || '?', 'antiga', old, 'compat ativa', gpuCompat);
    // diagnóstico: todas as placas (qual está ativa) e o que o Chromium está acelerando
    log('gpus', devs.map(d => `${d.deviceString || d.vendorId.toString(16) + ':' + d.deviceId.toString(16)}${d.active ? ' (ativa)' : ''}`).join(' | '));
    log('gpu status', JSON.stringify(app.getGPUFeatureStatus()));
    if (cfg.gpuOld !== old) { cfg.gpuOld = old; saveCfg(); }
  } catch (e) { log('gpu info falhou', e.message); }
}
// abriu escondido: iniciar com o Windows (--hidden), "iniciar minimizado", ou a reabertura logo depois de instalar a
// atualização numa abertura escondida (updready.takeHidden). Calculado uma vez, no começo
let startHidden = null;
function isStartHidden() {
  if (startHidden == null) { const had = cfg.hiddenRelaunch != null, t = updReady.takeHidden(cfg, Date.now()); if (had) saveCfg(); startHidden = process.argv.includes('--hidden') || !!cfg.startMinimized || t; }
  return startHidden;
}
// Abriu com uma versão nova já baixada e conferida (updready.js): instala em silêncio, com a janelinha "Atualizando…",
// e o app reabre na versão nova. Devolve true se o app vai fechar para instalar.
function installReadyOnStart() {
  const r = cfg.readyUpdate, act = updReady.startupAction(r, appVersion(), newerVer, portable);
  if (act === 'none') return false;
  if (act === 'drop') { delete cfg.readyUpdate; saveCfg(); return false; }
  if (act === 'skip') { log('atualização baixada não entrou em', updReady.MAX_TRIES, 'aberturas: fica para o "Reiniciar agora"', r.version); return false; }
  let file = null; try { file = updReady.checkReady(r, verifyUpdate); } catch (e) { log('conferir a atualização baixada falhou', e.message); }
  if (!file) { log('atualização anotada não confere mais (apagada ou trocada): descartada', r.version); delete cfg.readyUpdate; saveCfg(); return false; }
  r.tries = (r.tries || 0) + 1; saveCfg();
  update = { version: r.version, name: r.name, file }; updating = true; // checkReady acabou de conferir o hash
  // abertura escondida: a versão nova também abre escondida, e sem a janelinha "Atualizando…" na tela
  const quiet = isStartHidden(); if (quiet) { updReady.markHidden(cfg, Date.now()); saveCfg(); }
  log('abertura com a versão', r.version, 'já baixada: instalando antes de abrir (tentativa', r.tries + ')' + (quiet ? ', escondida' : ''));
  if (!runInstaller(file, true, quiet)) { updating = false; return false; } // instalador não abriu: abre a versão atual
  quitting = true; app.quit(); return true;
}
app.whenReady().then(() => {
  if (installReadyOnStart()) return;
  // iniciar com o Windows: a entrada antiga no registro tinha o id antigo; apaga e recria com o novo
  if (LINUX) { if (cfg.autoStart) setAutoStart(true); } // regrava: o AppImage pode ter mudado de pasta
  else try { app.setLoginItemSettings({ openAtLogin: false, name: OLD_ID }); if (cfg.autoStart) app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] }); } catch { }
  log('abertura', ms(), 'ms: Electron pronto');
  watchWallpaperEngine();
  // a janela principal abre na hora (fundo escuro + barra) e a página começa a carregar já; sem a janelinha
  // "Iniciando…" no meio (era uma janela a mais para criar antes da principal). O resto vem depois.
  setupSession();
  if (cfg.server) trustedHosts.add(serverHost());
  createWindow();
  // túnel provisório (trycloudflare) salvo: decide antes de carregar se passa para o resenha.io (só nesse caso espera a
  // leitura do endereço antigo, até ~6 s). Outros endereços do servidor oficial: a página pede (use-official). Sem nada
  // salvo: a tela de escolha (connect.html)
  if (srv.migratable(cfg.server)) migrateOld().catch((e) => { log('servidor: migração falhou', e.message); return false; }).finally(loadServer);
  else loadServer();
  setTimeout(() => { buildTray(); registerHotkeys(); refreshIconCache(); }, 0);
  // testes que não tratam da atualização (LC_TEST_NO_UPDATE, só com LC_TEST_APPDATA): sem baixar o instalador do GitHub à toa
  if (!(process.env.LC_TEST_APPDATA && process.env.LC_TEST_NO_UPDATE)) { setTimeout(checkUpdate, 8000); setInterval(checkUpdate, 3600e3); }
  setTimeout(detectGpu, 5000);
  if (process.env.LC_TEST_SERVER && !cfg.server) { cfg.server = process.env.LC_TEST_SERVER; trustedHosts.add(serverHost()); loadServer(); }
});
