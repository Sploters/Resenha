// Voz/vídeo/tela via WebRTC: pelo SFU do servidor (mediasoup) quando disponível; senão em malha (P2P).
// Sinalização pelo gateway.
// Microfone passa por uma cadeia WebAudio: high-pass → denoise (RNNoise/GTCRN) → noise gate → ganho.

import { playSound } from './sounds.js';
import { createFx, loadFx, FX_IDS } from './voicefx.js';
import { track, stopTimer, cancelTimer, timing } from './ux.js';
import { CallQuality, SAMPLE_MS, recordCallQuality } from './callqual.js';
import { attachTap } from './clipbuf.js';
import { newMicWatch, micWatchStep, newTalkMuted, talkMutedStep } from './micwatch.js';
import { newAudioWatch, audioWatchStep } from './audiowatch.js';
import { GUARD_MS, newGuard, guardStep, guardBudget } from './voiceguard.js'; // a voz falhando por falta de banda: o vídeo cede
import { screenMethods } from './voicetela.js'; // transmissão de tela (métodos da classe Voice, separados por tamanho)
// voz pelo túnel (voztunnel.js e voztunnel-video.js): só baixam ao entrar numa chamada, fora da abertura do app. As
// checagens de suporte ficam aqui (iguais às de lá) porque são síncronas
const tunnelSupported = () => typeof AudioEncoder === 'function' && typeof AudioDecoder === 'function' && typeof AudioWorkletNode === 'function' && typeof WebSocket === 'function';
const videoTunnelSupported = () => typeof VideoEncoder === 'function' && typeof VideoDecoder === 'function' && typeof VideoFrame === 'function';
let VT = null; const loadTunnel = () => import('./voztunnel.js').then(m => (VT = m));

const NS = '/vendor/ns';
const loadedModules = new WeakMap();
let nsLib;
const wasmCache = {}; // modo de ruído -> Promise<ArrayBuffer> do modelo
// o que a 1ª entrada na voz precisaria baixar: a biblioteca do SFU (~33 KB pela rede) e, se a pessoa usa a IA de ruído, a
// biblioteca e o modelo dela (~108 KB). Antes tudo isso entrava no tempo de "entrar na voz"
function fetchVoiceLibs(prefs) {
  import('/vendor/msc/mediasoup-client.js').catch(() => { });
  const mode = prefs?.noiseMode;
  if (mode === 'rnnoise' || mode === 'gtcrn') import(`${NS}/index.js`).then((lib) => {
    nsLib ||= lib;
    loadWasm(mode).catch(() => { });
    if (mode === 'gtcrn' && prefs.vadGate !== false) loadWasm('rnnoise').catch(() => { }); // detector de voz da porta
  }).catch(() => { });
}
// quem entrou na voz nos últimos 30 dias (neste aparelho) tem as bibliotecas pré-carregadas na abertura; os outros só
// baixam quando passam o mouse (ou o dedo) numa sala de voz (Voice.prewarm) ou ao entrar. Antes todo mundo baixava ~141 KB
// 4 s depois de abrir, até quem nunca entra na voz
const VOICE_USED = 'lc_voz_usada', VOICE_DAYS = 30;
const usedVoiceLately = () => { try { return Date.now() - (+localStorage.getItem(VOICE_USED) || 0) < VOICE_DAYS * 864e5; } catch { return true; } };
const markVoiceUsed = () => { try { localStorage.setItem(VOICE_USED, String(Date.now())); } catch { } };
export function prewarmVoice(prefs) {
  // 4 s depois da abertura: antes o "ocioso" chegava em ~1 s e os 41 KB disputavam a rede com as fotos da tela inicial
  if (usedVoiceLately()) setTimeout(() => (window.requestIdleCallback || ((f) => setTimeout(f, 0)))(() => fetchVoiceLibs(prefs), { timeout: 8000 }), 4000);
  warmVideoEncoders(); // já na abertura: a placa pode levar mais de 10 s para responder (abaixo)
}

// Entrar na voz mais rápido. O que o servidor de mídia aceita quase nunca muda: guardado neste aparelho, a biblioteca se
// prepara junto com o pedido de entrada, e o pedido já diz o que este app recebe de áudio (o servidor devolve as vozes da
// sala ligadas, server/index.js sfuPrepare). Serve só para o mesmo navegador (ua).
const VOICE_CAPS = 'lc_voz_caps';
let capsMem;
function voiceCaps() {
  if (capsMem === undefined) { capsMem = null; try { const c = JSON.parse(localStorage.getItem(VOICE_CAPS)); if (c?.ua === navigator.userAgent && c.router && c.audio) capsMem = c; } catch { } }
  return capsMem;
}
let devMemo = null;
// o "aparelho" da biblioteca: um só enquanto o servidor aceitar as mesmas coisas
function mediaDevice(router) {
  const key = JSON.stringify(router); if (devMemo?.key === key) return devMemo.p;
  const p = (async () => {
    const [{ Device }] = await Promise.all([import('/vendor/msc/mediasoup-client.js'), encodersReady()]);
    const d = new Device(); await d.load({ routerRtpCapabilities: router });
    const all = d.rtpCapabilities, audio = { codecs: all.codecs.filter(c => c.kind === 'audio'), headerExtensions: all.headerExtensions.filter(x => x.kind === 'audio') };
    if (JSON.stringify(capsMem?.router) !== key || JSON.stringify(capsMem?.audio) !== JSON.stringify(audio)) { capsMem = { ua: navigator.userAgent, router, audio }; try { localStorage.setItem(VOICE_CAPS, JSON.stringify(capsMem)); } catch { } }
    return d;
  })();
  devMemo = { key, p }; p.catch(() => { if (devMemo?.p === p) devMemo = null; });
  return p;
}
// o caminho que funcionou da última vez neste aparelho vai primeiro: o navegador testa um caminho por vez (um a cada
// ~50 ms, para cada placa de rede do PC vezes cada endereço do servidor) e o certo podia ser o último da fila. Só caminho
// direto por UDP: o TCP e o furo no CGNAT são o plano B e não podem ganhar de um caminho melhor que tenha voltado
const ICE_LAST = 'lc_voz_caminho', icePath = (c) => (c.address || c.ip) + ' ' + c.protocol;
function iceOrder(info) {
  let last = null; try { last = localStorage.getItem(ICE_LAST); } catch { }
  if (!last || !info.iceCandidates?.some(c => icePath(c) === last)) return info;
  return { ...info, iceCandidates: info.iceCandidates.map(c => (icePath(c) === last ? { ...c, priority: 2130706431 } : c)) };
}
async function iceRemember(t, hole) {
  try {
    await new Promise(r => setTimeout(r, 1500)); if (t.connectionState !== 'connected') return; // o navegador ainda pode trocar de caminho logo que conecta
    const all = [...(await t.getStats()).values()], sel = all.find(x => x.type === 'transport')?.selectedCandidatePairId;
    const pair = all.find(x => (sel ? x.id === sel : x.type === 'candidate-pair' && x.nominated && x.state === 'succeeded'));
    const c = pair && all.find(x => x.id === pair.remoteCandidateId); if (!c?.address) return;
    if (c.protocol === 'udp' && c.address !== hole) localStorage.setItem(ICE_LAST, icePath(c)); else localStorage.removeItem(ICE_LAST);
  } catch { }
}

// Codificadores de vídeo da placa: na 1ª conexão de mídia da sessão o Chromium pergunta à placa de vídeo quais
// codificadores por hardware ela tem e, até a resposta chegar, cada passo síncrono da conexão (criar a conexão, cada
// canal de áudio/vídeo) PARA A PÁGINA INTEIRA por até 3 s. No app do Windows (Electron 45, placa AMD com driver de 2022)
// a placa levava ~14 s para responder: entrar na chamada travava o app ~12 s, só na 1ª vez (depois a resposta fica
// guardada). A mesma pergunta pelo mediaCapabilities não trava a página: feita na abertura, a resposta costuma já ter
// chegado quando a pessoa entra; se não chegou, a entrada espera por ela sem travar (no Edge chega em menos de 1 s).
// Não muda codec nenhum: os do servidor (Opus, VP8, H264) são os mesmos com ou sem a resposta.
let encWarm;
export function warmVideoEncoders() {
  if (encWarm) return encWarm;
  const mc = typeof navigator !== 'undefined' && navigator.mediaCapabilities;
  if (!mc?.encodingInfo) return (encWarm = Promise.resolve());
  const ask = () => mc.encodingInfo({ type: 'webrtc', video: { contentType: 'video/VP8', width: 1280, height: 720, bitrate: 2e6, framerate: 30 } }).catch(() => { });
  const t0 = performance.now();
  // o Chromium desiste da pergunta em 10 s; se a placa ainda não tinha respondido, pergunta de novo (volta quando ela responder)
  return (encWarm = ask().then(() => (performance.now() - t0 > 9000 ? ask() : undefined)));
}
// antes de criar uma conexão de mídia: espera a resposta da placa sem travar a página (no máximo 20 s; depois segue
// como antes, travando só o que faltar)
export const encodersReady = () => Promise.race([warmVideoEncoders(), new Promise((r) => setTimeout(r, 20000))]);

export const NOISE_MODES = {
  off: 'Nenhuma',
  standard: 'Padrão (navegador)',
  rnnoise: 'Alta — RNNoise (IA)',
  gtcrn: 'Máxima — GTCRN (IA, mais pesado)',
};
export const SCREEN_PRESETS = {
  res: { 720: '720p', 1080: '1080p', 1440: '1440p', source: 'Fonte (original)' },
  fps: { 15: '15 fps', 30: '30 fps', 60: '60 fps', 120: '120 fps' },
};
// transmissão pelo programa nativo do app desktop (placa de vídeo) a partir deste fps; e quanto esperar o servidor confirmar
// que os pacotes dele estão chegando antes de voltar ao Chromium
export const NATIVE_MIN_FPS = 60, NATIVE_LIVE_MS = 8000;
// chegada dos primeiros pacotes da transmissão nativa no servidor (startNative): o programa já mandando há NATIVE_SENT_MS
// sem nada chegar = UDP bloqueado; o programa vivo mas sem mandar nada (captura/codificador ainda abrindo, processador
// apertado) espera até NATIVE_LIVE_MAX_MS. Bloqueado: tenta outra porta uma vez (NATIVE_UDP_TRIES) antes do Chromium;
// depois não insiste por NATIVE_NOUDP_MS (só NATIVE_NOUDP_SHORT_MS se o nativo já chegou ao servidor nesta sessão)
export const NATIVE_SENT_MS = 6000, NATIVE_LIVE_MAX_MS = 25000, NATIVE_UDP_TRIES = 1, NATIVE_NOUDP_MS = 10 * 60e3, NATIVE_NOUDP_SHORT_MS = 2 * 60e3;
// reinício automático do programa nativo (nativeRestart): até 3 tentativas em 30 s, 1 s depois da falha
// "quem fala" pelo nível dos pacotes (watch): limiar, folga e idade máxima do último pacote
const SSRC_LOUD = .015, SSRC_HOLD_MS = 400, SSRC_FRESH_MS = 250;
export const MUSIC_VOL_PADRAO = 10; // volume do bot de música (%) para quem nunca ajustou
export const FSE_TICK = 3000, FSE_CONFIRM_TICKS = 2, FSE_FROZEN_TICKS = 4; // aviso de tela cheia exclusiva: a cada 3 s; 2 leituras com as duas evidências; 12 s sem quadro = "congelada"
// Camadas leves da transmissão (simulcast) com teto de FPS: são a reserva de quem tem internet fraca (270p a 15, 540p a
// 30), e cada uma é mais uma codificação da tela inteira. A toda velocidade, no processador, elas tiravam quadros da
// camada cheia nos primeiros ~15 s (até o controle desligá-las): medido no CI (medir-transmissao.yml), de ~43 para ~49 FPS
// nesse começo. voice.lightCap = false volta ao de antes (a medição compara os dois). undefined = sem teto (camada cheia)
export const LIGHT_FPS = [15, 30];
export function lightFps(v, i, n, f) { if (v.lightCap === false || i >= n - 1) return undefined; const c = LIGHT_FPS[i - (n - 1 - LIGHT_FPS.length)]; return c ? Math.min(c, f) : undefined; }
export const GOV_TICK = 2000, GOV_BAD = 3, GOV_VIEWERS_MS = 10e3, GOV_TRIAL_READS = 5; // controle da transmissão (govTick): leitura a cada 2 s, 6 s ruins para descer
// codificador real da transmissão pelo Chromium (encWatchStart): leitura a cada 2 s; 15 leituras (30 s) com a placa enviando
// menos de 60% do capturado para testar o VP8; 10 leituras (20 s) de teste; só com 8 núcleos ou mais (o VP8 é no processador)
export const ENC = { tick: 2000, slow: 15, trial: 10, cpus: 8 };
export const NATIVE_RESTARTS = 3, NATIVE_RESTART_WIN = 30e3, NATIVE_RESTART_DELAY = 1000;
// "nenhum metodo de captura nativa": o programa já tentou WGC e DXGI (e recriou cada um) e nenhum serviu: reiniciar não ajuda
export const NATIVE_FATAL = /janela transmitida foi fechada|nenhum codificador|não encontrado|desktop sem suporte|nenhum metodo de captura nativa|^furo:/i;
// furo no CGNAT que não abriu para o programa nativo: não tenta de novo por este tempo (vai direto pelo Chromium)
export const NATIVE_NOPUNCH_MS = 10 * 60e3;
// método de captura (Configurações > Transmissão): 'auto' escolhe entre WGC e DXGI pelo que a captura entrega de verdade;
// 'wgc'/'dxgi' forçam um; 'chromium' nunca usa o programa nativo; 'classic' = o caminho da versão anterior (só WGC).
export const CAPTURE_METHODS = { auto: 'Automático', wgc: 'Forçar WGC', dxgi: 'Forçar DXGI', chromium: 'Forçar Chromium', classic: 'Clássico (versão anterior)' };
export const captureMode = (prefs) => (CAPTURE_METHODS[prefs?.captureMethod] ? prefs.captureMethod : 'auto');
export const CAP_HIST_MAX = 60;
export const VOICE_BITRATES = [['auto', 'Automático'], [32, '32 kbps'], [64, '64 kbps'], [128, '128 kbps'], [256, '256 kbps'], [384, '384 kbps']];
// voz é mono: 48-64 kbps já soam perfeitos. Acima disso só faz sentido para música (e pesa no upload do servidor:
// cada voz é repassada para todos os outros da sala)
export const AUTO_MAX = 64, AUTO_STEPS = [32, 48, 64];
// voz pelo túnel (public/voztunnel.js): sem conectar direto em tanto tempo na entrada, a voz segue pela conexão do site
const TUNNEL_WAIT = 5000;
// troca da voz (onSfuMigrate): quanto espera cada voz/vídeo da nova começar a chegar antes de pôr no lugar do da velha
// mesmo assim, e o prazo para a nova assumir (o servidor espera 20 s pelo aviso de todos)
export const MIG_FLOW_MS = 4000, MIG_LOCAL_MS = 12000;
// o consumer já está recebendo de verdade: áudio com pacotes, vídeo com quadro decodificado (pelo getStats, que conta o
// que chegou; não depende do evento unmute da trilha); ms: no máximo isso
export const mediaFlowing = async (c, ms) => {
  for (const end = Date.now() + ms; Date.now() < end && !c.closed;) {
    let n = 0; try { (await c.getStats()).forEach(x => { if (x.type === 'inbound-rtp') n += (c.kind === 'video' ? x.framesDecoded : x.packetsReceived) || 0; }); } catch { }
    if (n > 0) return true;
    await new Promise(r => setTimeout(r, 40));
  }
  return false;
};
// Muda os parâmetros de um envio de vídeo: edit(prm) altera o que getParameters devolveu. Com H.264 o Chromium devolve um
// scalabilityMode que o próprio setParameters recusa ("unsupported value for the current codecs"), e a mudança INTEIRA se
// perdia calada: teto de FPS, troca de qualidade e o controle da transmissão não faziam nada. Recusou por isso: de novo sem ele
export const TUNNEL_FITS = 8e6; // o que passa pelo túnel (server/sfu.js TUNNEL_VIDEO_KBPS)
export async function setSender(sender, edit) {
  const prm = sender.getParameters(); edit(prm);
  try { return await sender.setParameters(prm); }
  catch (e) {
    if (!/scalabilityMode/i.test(e.message || '')) throw e;
    const again = sender.getParameters(); edit(again);
    for (const x of again.encodings) delete x.scalabilityMode;
    return sender.setParameters(again);
  }
}
// pelo túnel, testa se a mídia direta já alcança o servidor (VPN que terminou de ligar, rede que voltou) e volta sozinha.
// A espera dobra a cada teste sem sucesso, até o teto
const PROBE_FIRST = 15000, PROBE_MAX = 120000;
const OPUS_MAX = 384; // teto anunciado no SDP; a taxa real é limitada por encodings[].maxBitrate
// pede Opus em estéreo e até 384 kbps ao outro lado (mono do Opus para em ~256 kbps)
const opusHi = (sdp) => {
  const pt = sdp.match(/a=rtpmap:(\d+) opus\/48000/i)?.[1]; if (!pt) return sdp;
  return sdp.replace(new RegExp(`a=fmtp:${pt} (.*)`), (_, f) => `a=fmtp:${pt} ${f.replace(/;?(maxaveragebitrate|stereo|sprop-stereo)=\d+/g, '')};stereo=1;sprop-stereo=1;maxaveragebitrate=${OPUS_MAX * 1000}`);
};
// fps pedido à captura de tela do Chromium. O capturador do Windows entrega quadros numa grade irregular de ~16 ms (até
// ~48 fps, docs/historico/PASSO0-DIAGNOSTICO-FPS.md). Com "max" igual ao pedido, o Chromium descartava todo quadro que chegava um
// nada antes do intervalo (16,1 ms < 16,7 ms; 32,2 ms < 33,3 ms): pedindo 60 saíam ~32 fps e pedindo 30, ~21 (medido).
// Com 25% de folga no teto passam os quadros da grade, e o limite exato fica com o codificador (maxFramerate, sfuTuneScreen).
// motivo (código curto) do "não" do app desktop para o programa nativo; o app novo manda `code`, os antigos só o texto
// jogo que cobre o monitor dele: tela cheia, ou "janela sem bordas" com alguns pixels a menos (nearFull, app novo). Nesse
// caso a tela do monitor é a mesma imagem que a janela, e a captura de JANELA do Chromium falha com jogos: no Windows 10
// borda amarela, mouse atrasado e imagem congelada; com "janela sem bordas" mostra a janela de BAIXO do jogo (relato com
// Valorant). O monitor (DXGI no Windows 10, WGC de monitor no 11) pega o jogo.
export const gameCoversMon = (si) => !!si && si.type === 'window' && (!!si.fullscreen || !!(si.game && si.nearFull));
export const nativeWhy = (c) => c.code || (/Só no app/.test(c.reason || '') ? 'web' : /Windows 10.*borda|borda amarela/.test(c.reason || '') ? 'win10'
  : /não encontrado/.test(c.reason || '') ? 'noexe' : /captura de tela necessária/.test(c.reason || '') ? 'nocap' : /codificador/.test(c.reason || '') ? 'nohw' : 'other');
export const capFps = (fps) => ({ ideal: +fps, max: Math.ceil(+fps * 1.25) });
// game: jogo com "Vídeo mais fluido" (a tela inteira muda o tempo todo). Com a taxa de tela comum (1080p60 = 7,2 Mbps)
// um jogo de corrida saía muito comprimido (Need for Speed, codificador AMD): +50% a 60 FPS ou mais, +25% abaixo.
// Quem assiste sem banda para isso continua na camada leve; o ajuste automático baixa se a rede não aguentar.
export const bitrateFor = (res, fps, mbps, game = false) => {
  if (+mbps > 0) return Math.round(Math.min(+mbps, 64) * 1e6); // taxa escolhida (até 64 Mbps)
  const base = { 720: 2.2, 1080: 4.5, 1440: 8, source: 9 }[res] || 4.5;
  return Math.round(base * (fps >= 120 ? 2.4 : fps >= 60 ? 1.6 : fps <= 15 ? .6 : 1) * (game ? (fps >= 60 ? 1.5 : 1.25) : 1) * 1e6);
};
export const isGameShare = (o) => !!o && o.hint !== 'detail' && !!(o.srcInfo?.game || o.srcInfo?.fullscreen);

// guarda a promessa (não só "carregado"): o aquecimento (warmMic) e a montagem pedem o mesmo módulo ao mesmo tempo, e
// registrar o mesmo processador duas vezes no worklet dá erro
function ensureModule(ctx, name, url = `${NS}/${name}/workletProcessor.js`) {
  let m = loadedModules.get(ctx); if (!m) loadedModules.set(ctx, m = new Map());
  if (!m.has(name)) m.set(name, ctx.audioWorklet.addModule(url).catch((e) => { m.delete(name); throw e; }));
  return m.get(name);
}
const loadNs = () => (nsLib ? Promise.resolve(nsLib) : import(`${NS}/index.js`).then((m) => (nsLib = m)));
// o modelo (.wasm) é baixado uma vez por abertura do app; cada nó recebe uma cópia (o nó pode transferir o buffer)
const loadWasm = (m) => (wasmCache[m] ||= (m === 'rnnoise' ? nsLib.loadRnnoise({ url: `${NS}/rnnoise.wasm`, simdUrl: `${NS}/rnnoise_simd.wasm` }) : nsLib.loadGtcrn({ url: `${NS}/gtcrn.wasm` }))
  .catch((e) => { delete wasmCache[m]; throw e; })).then((b) => b.slice(0));
// filtro de ruído constante (fanfilter-worklet.js): com o RNNoise (Forte), ligado por padrão; prefs.fanFilter === false
// desliga. prefs.fanStrength (0-100, padrão 50) escolhe quanto tira. Medido (scripts/noise-bench.mjs): o RNNoise sozinho
// tirava só ~7 dB de ventilador; com o filtro, o ventilador audível nas pausas cai de 60% para 16% dos quadros. O GTCRN
// (Máxima) já tira ~40 dB de ruído constante: lá o filtro não ajuda e não entra.
export const fanFilterOn = (prefs) => prefs.noiseMode === 'rnnoise' && prefs.fanFilter !== false;
const fanFilterNode = (ctx, prefs) => new AudioWorkletNode(ctx, 'lc-fanfilter', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
  channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers', processorOptions: { strength: prefs.fanStrength ?? 50, params: prefs.fanParams } });
// porta guiada por voz (vadgate-worklet.js): ligada por padrão com RNNoise/GTCRN; prefs.vadGate === false desliga
// Máxima (GTCRN) pausada depois deste silêncio (prefs.gtcrnPause, experimental): só com a porta por voz ligada
export const GTCRN_PAUSE_MS = 2000;
export const vadGateOn = (prefs) => (prefs.noiseMode === 'rnnoise' || prefs.noiseMode === 'gtcrn') && prefs.vadGate !== false;
const vadGateNode = (ctx, opts) => new AudioWorkletNode(ctx, 'lc-vadgate', { numberOfInputs: opts.denoise ? 1 : 2, numberOfOutputs: 1, outputChannelCount: [1],
  channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers', processorOptions: opts });

// Cadeia de processamento do microfone, de src até o nó devolvido em `last` (createMic liga o resto). Exportada para o
// banco de testes de ruído (scripts/noise-bench.mjs) medir exatamente o que o app usa.
export async function buildChain(ctx, src, prefs, out = { nodes: [], error: null, processed: false }) {
  const mode = prefs.noiseMode || 'standard', nodes = out.nodes;
  let last = src, first = null;
  // saídas do filtro de ventilador (createMic setIdle desliga e religa no mudo)
  const chain = (n) => { last.connect(n); nodes.push(n); if (last === src) first = n; if (last === out.fanFilter) out.fanOuts.push([n, 0, 0]); last = n; };
  try {
    if (mode === 'rnnoise' || mode === 'gtcrn') {
      await loadNs();
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 80; chain(hp);
      // ruído constante (ventilador, ar-condicionado, ventoinha do PC): tirado antes da IA (public/fanfilter-core.js).
      // Ligado por padrão; prefs.fanFilter === false desliga. Se não carregar, segue sem ele.
      let pre = hp;
      if (fanFilterOn(prefs)) {
        try { await ensureModule(ctx, 'fanfilter', '/fanfilter-worklet.js'); const ff = fanFilterNode(ctx, prefs); out.fanFilter = ff; out.fanOuts = []; chain(ff); pre = ff; }
        catch (e) { console.warn('fanfilter', e); }
      }
      // a porta é um extra: se ela não carregar, segue a redução de ruído de sempre (sem a proteção)
      let smart = vadGateOn(prefs);
      if (smart) await ensureModule(ctx, 'vadgate', '/vadgate-worklet.js').catch((e) => { console.warn('vadgate', e); smart = false; });
      const vg = (denoise, wasmBinary) => { const n = vadGateNode(ctx, { denoise, wasmBinary, sens: prefs.vadSens ?? 50, lock: prefs.voiceLock === true, // "Só a minha voz": desligado por padrão (ligado, cortava a própria voz de quem fala perto do microfone)
      params: prefs.vadParams, debug: !!prefs.vadDebug, pauseMs: mode === 'gtcrn' && prefs.gtcrnPause === true ? GTCRN_PAUSE_MS : 0 }); out.vadGate = n; return n; };
      if (mode === 'rnnoise') {
        // com a porta: o próprio nó dela faz o RNNoise (e reaproveita a probabilidade de voz); sem: o nó RNNoise de sempre
        if (smart) chain(vg(true, await loadWasm('rnnoise')));
        else { await ensureModule(ctx, mode); chain(new nsLib.RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary: await loadWasm('rnnoise') })); }
      } else {
        await ensureModule(ctx, mode);
        const [g, r] = await Promise.all([loadWasm('gtcrn'), smart ? loadWasm('rnnoise').catch(() => null) : null]);
        chain(new nsLib.GtcrnWorkletNode(ctx, { maxChannels: 1, wasmBinary: g }));
        // RNNoise separado, só como detector de voz, analisando o microfone ANTES do GTCRN (entrada 1): a saída do GTCRN
        // confunde o detector, e o atraso do GTCRN vira antecedência para a porta
        const gt = last;
        if (smart && r) { chain(vg(false, r)); pre.connect(last, 0, 1); if (pre === out.fanFilter) out.fanOuts.push([last, 0, 1]); }
        // pausar no silêncio (experimental, prefs.gtcrnPause): a porta avisa quando ficou quieto e quando a fala voltou
        if (smart && r && prefs.gtcrnPause === true) {
          out.gtcrnPaused = false;
          const setPaused = (on) => { if (on === out.gtcrnPaused) return; out.gtcrnPaused = on; out.gtcrnPauses = (out.gtcrnPauses || 0) + (on ? 1 : 0); if (out.idle && pre === out.fanFilter) return; /* mutado: o setIdle religa (ou não) ao desmutar */ try { on ? pre.disconnect(gt) : pre.connect(gt); } catch { } };
          out.gtcrnLink = { pre, node: gt };
          out.vadGate.port.addEventListener('message', (e) => { if (e.data?.gtcrn) setPaused(e.data.gtcrn === 'pause'); }); out.vadGate.port.start?.();
        }
      }
      out.processed = true;
    }
    if (prefs.gate) {
      await loadNs();
      await ensureModule(ctx, 'noiseGate');
      chain(new nsLib.NoiseGateWorkletNode(ctx, { openThreshold: prefs.gateDb ?? -45, closeThreshold: (prefs.gateDb ?? -45) - 6, holdMs: 250, maxChannels: 1 }));
      out.processed = true;
    }
  } catch (e) { // se a IA falhar, segue sem ela (usa o que já está na cadeia)
    console.warn('denoise', e); out.error = `Redução de ruído indisponível: ${e.message || e}`;
  }
  // sensibilidade / liga-desliga da porta por voz ao vivo, sem refazer o microfone
  out.setVadGate = (o) => { try { out.vadGate?.port.postMessage(o); } catch { } };
  out.setFanFilter = (o) => { try { out.fanFilter?.port.postMessage(o); } catch { } };
  return Object.assign(out, { first, last });
}

// Aquecimento do microfone: baixa e registra tudo o que a cadeia (buildChain) vai pedir — biblioteca de ruído, módulos do
// worklet e o modelo .wasm — ao mesmo tempo, e ao mesmo tempo que o getUserMedia abre o microfone. Antes era um depois
// do outro (abrir o microfone → biblioteca → filtro de ventilador → porta por voz → modelo), cada um uma ida ao servidor:
// no app desktop o "preparar o microfone" passava de 1 s em 1/3 das entradas. ctx null: só os downloads (sem contexto
// de áudio ainda; os módulos do worklet ficam no cache do navegador). Falha aqui não importa: a montagem tenta de novo e trata o erro.
export function warmMic(prefs, ctx) {
  const mode = prefs.noiseMode || 'standard', ai = mode === 'rnnoise' || mode === 'gtcrn', smart = vadGateOn(prefs);
  if (!ai && !prefs.gate && prefs.agc !== true) return Promise.resolve();
  const job = [], soft = (p) => job.push(Promise.resolve(p).catch(() => { }));
  if (ai || prefs.gate) soft(loadNs().then(() => Promise.all([
    mode === 'rnnoise' || (mode === 'gtcrn' && smart) ? loadWasm('rnnoise') : null,
    mode === 'gtcrn' ? loadWasm('gtcrn') : null])));
  const mod = (name, url) => soft(ctx ? ensureModule(ctx, name, url) : fetch(url || `${NS}/${name}/workletProcessor.js`).then((r) => r.arrayBuffer()));
  if (fanFilterOn(prefs)) mod('fanfilter', '/fanfilter-worklet.js');
  if (ai && smart) mod('vadgate', '/vadgate-worklet.js');
  if (mode === 'gtcrn' || (mode === 'rnnoise' && !smart)) mod(mode);
  if (prefs.gate) mod('noiseGate');
  if (prefs.agc === true) mod('agc', '/agc-worklet.js');
  return Promise.all(job);
}

// Cancelamento de eco: por padrão só o som da CHAMADA (vozes e transmissões, que chegam pelo WebRTC) é tirado do
// microfone ('remote-only'). Com true, o navegador usa como referência todo som que a página toca — o vídeo do Watch
// Together, soundboard, clipes —, e com um vídeo tocando sem parar o filtro passava a cortar a voz de quem fala por
// cima dele, mesmo sem eco nenhum (fone). "Cancelar também o som do app" (prefs.echoAll) volta ao modo antigo.
// Navegador que não conhece 'remote-only' lê o texto como true (o cancelamento de sempre).
export const echoConstraint = (prefs) => (prefs.echo === false ? false : prefs.echoAll === true ? true : 'remote-only');
// Cria o microfone processado. Retorna { raw, stream, analyser, dispose, setLoopback }
// opts.resolve: reencontra o microfone salvo pelo nome (id mudou). Só é chamado se o id salvo não abriu: antes listava os
// dispositivos ANTES de toda entrada (enumerateDevices, lento no Windows com muitos aparelhos)
// microfone que não abriu ao entrar na sala: a pessoa entra só ouvindo e o aviso diz o porquê e o que fazer. Antes ia a
// mensagem crua do navegador ("Permission denied", "Permission dismissed": 29 avisos em 14 dias, etapa 3, item 5)
export function micErrText(e) {
  const app = !!window.lcDesktop, phone = /Android|iPhone|iPad/.test(navigator.userAgent);
  const where = app ? 'nas configurações de privacidade do sistema (Microfone)' : phone ? 'nas permissões do site (cadeado ao lado do endereço) e nas do celular' : 'no cadeado ao lado do endereço';
  if (e?.name === 'NotAllowedError' && /dismiss/i.test(e.message || '')) return 'Você fechou o pedido do microfone e entrou só ouvindo. Para falar, entre de novo e escolha Permitir.';
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') return `O microfone está bloqueado para o Resenha e você entrou só ouvindo. Para falar, libere o microfone ${where} e entre de novo.`;
  if (e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError') return 'Nenhum microfone encontrado: você entrou só ouvindo. Conecte um microfone e entre de novo.';
  if (e?.name === 'NotReadableError' || e?.name === 'AbortError') return 'O microfone não abriu (outro programa pode estar usando): você entrou só ouvindo. Feche o outro programa e entre de novo.';
  return e?.message || 'Não foi possível acessar o microfone (entrando como ouvinte).';
}
export async function createMic(prefs, ctx, opts = {}) {
  const mode = prefs.noiseMode || 'standard';
  const warm = warmMic(prefs, ctx); // em paralelo com abrir o microfone
  const want = (id) => ({ audio: { deviceId: id ? { exact: id } : undefined,
    echoCancellation: echoConstraint(prefs), noiseSuppression: mode === 'standard',
    // ganho automático do navegador SEMPRE desligado: ele baixa o volume do microfone no sistema (Windows) e quase nunca
    // sobe de volta. O "Ganho automático" das Configurações agora é o do próprio app (agc-worklet.js, abaixo), só digital
    autoGainControl: false, channelCount: 1, sampleRate: 48000 }, video: false });
  let raw; const tOpen = performance.now();
  try { raw = await navigator.mediaDevices.getUserMedia(want(prefs.inputId)); } catch (e) {
    // microfone escolhido não encontrado (desconectado, id novo): usa o padrão agora, SEM apagar a escolha — volta quando ele voltar
    if (!prefs.inputId || !/Overconstrained|NotFound/.test(e?.name || '')) throw e;
    const before = prefs.inputId;
    if (await opts.resolve?.().catch(() => false) && prefs.inputId && prefs.inputId !== before) raw = await navigator.mediaDevices.getUserMedia(want(prefs.inputId)).catch(() => null);
    raw ||= await navigator.mediaDevices.getUserMedia(want(''));
  }
  const openMs = performance.now() - tOpen; // só o sistema abrindo o microfone (telemetria voice_mic_open)
  await warm;
  const nodes = [], gain = (prefs.inputVolume ?? 100) / 100;
  const out = { raw, nodes, error: null, processed: false, openMs };
  const src = ctx.createMediaStreamSource(raw); nodes.push(src);
  // nível do microfone CRU (antes de filtro, porta e mudo) para o vigia da captura (public/micwatch.js)
  const rawAn = ctx.createAnalyser(); rawAn.fftSize = 16384; src.connect(rawAn); nodes.push(rawAn); // ~340 ms: lido a cada 250 ms, cobre o tempo todo
  const rawBuf = new Float32Array(rawAn.fftSize);
  // rawRms: energia dos últimos 250 ms (aviso de "falando mutado", public/micwatch.js talkMutedStep), na mesma passada
  const RMS_N = Math.min(rawBuf.length, Math.round(ctx.sampleRate / 4));
  out.rawPeak = () => {
    rawAn.getFloatTimeDomainData(rawBuf); let m = 0, q = 0; const n = rawBuf.length, k = n - RMS_N;
    for (let i = 0; i < n; i++) { const v = rawBuf[i], a = v < 0 ? -v : v; if (a > m) m = a; if (i >= k) q += v * v; }
    out.rawRms = Math.sqrt(q / RMS_N); return m;
  };
  out.rawTrack = raw.getAudioTracks()[0];
  const { first: f0 } = await buildChain(ctx, src, prefs, out);
  let last = out.last, first = f0;
  const chain = (n) => { last.connect(n); nodes.push(n); if (last === src) first = n; if (last === out.fanFilter) out.fanOuts.push([n, 0, 0]); last = n; };
  // ganho automático próprio (public/agc-core.js): depois da redução de ruído e da porta, antes do volume do microfone
  if (prefs.agc === true) {
    try { await ensureModule(ctx, 'agc', '/agc-worklet.js'); const a = new AudioWorkletNode(ctx, 'lc-agc', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' }); out.agc = a; chain(a); }
    catch (e) { console.warn('agc', e); }
  }
  const g = ctx.createGain(); g.gain.value = gain;
  // alguns filtros de ruído só preenchem o canal esquerdo: pega o canal 0 e o destino estéreo repete nos dois lados
  g.channelCount = 1; g.channelCountMode = 'explicit'; g.channelInterpretation = 'discrete'; chain(g);
  const analyser = ctx.createAnalyser(); analyser.fftSize = 512; g.connect(analyser); nodes.push(analyser);
  const dest = ctx.createMediaStreamDestination(); dest.channelCount = 1; dest.channelCountMode = 'explicit'; g.connect(dest); nodes.push(dest); // trilha mono
  out.stream = dest.stream; out.analyser = analyser; out.gain = g;
  // Escuta própria: força mono -> mesmo sinal nos dois canais (alguns nós de redução de ruído só preenchem o esquerdo)
  const mono = ctx.createGain(); mono.channelCount = 1; mono.channelCountMode = 'explicit'; mono.channelInterpretation = 'speakers';
  const merger = ctx.createChannelMerger(2); mono.connect(merger, 0, 0); mono.connect(merger, 0, 1); nodes.push(mono, merger);
  let looping = false;
  out.setLoopback = (on) => {
    if (on === looping) return; looping = on;
    try { if (on) { g.connect(mono); merger.connect(ctx.destination); } else { g.disconnect(mono); merger.disconnect(ctx.destination); } } catch { }
    if (on) out.setOutput(prefs.outputId);
  };
  // a escuta própria sai pelo dispositivo de saída escolhido (não pelo padrão do sistema), como a voz dos outros
  out.setOutput = (id) => { try { ctx.setSinkId?.(id || '').catch(() => { }); } catch { } };
  // mutado: o microfone sai da cadeia e a IA de ruído (RNNoise/GTCRN, na thread de áudio) para de processar — sem entrada
  // os nós de ruído não fazem nada. O que sai para a sala é silêncio de qualquer jeito (trilha desligada).
  let idle = false;
  // o filtro de ventilador (worklet) segue mandando silêncio mesmo sem entrada: a saída dele também sai da cadeia
  const ff = out.fanFilter, ffOuts = out.fanOuts || [];
  out.setIdle = (on) => {
    if (!first || on === idle) return; idle = on;
    try { on ? src.disconnect(first) : src.connect(first); } catch { }
    // GTCRN pausado no silêncio: desmutar (ou apertar para falar) religa na hora, porque a fala vem logo em seguida; mutar
    // com ele pausado não mexe na ligação que já está de fora
    const L = out.gtcrnLink, wasPaused = !on && out.gtcrnPaused;
    if (wasPaused) { out.gtcrnPaused = false; try { out.vadGate.port.postMessage({ gtcrnReset: true }); } catch { } if (L.pre !== ff) { try { L.pre.connect(L.node); } catch { } } }
    const skip = (n, i) => on && out.gtcrnPaused && L?.node === n && i === 0;
    if (ff) for (const [n, o, i] of ffOuts) { if (skip(n, i)) continue; try { on ? ff.disconnect(n, o, i) : ff.connect(n, o, i); } catch { } }
    out.idle = on;
  };
  out.dispose = () => {
    out.setLoopback(false);
    for (const n of nodes) { try { n.port?.postMessage('destroy'); } catch { } try { n.disconnect(); } catch { } }
    raw.getTracks().forEach(t => t.stop()); out.stream.getTracks().forEach(t => t.stop());
  };
  return out;
}
export const newAudioContext = () => new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000, latencyHint: 'interactive' });

// Canal de cor mais claro (0–255) de um quadro de vídeo já copiado (VideoFrame.copyTo), olhando uma grade de 32x18 pontos:
// o mesmo critério da captura preta de antes (quadro reduzido a 32x18). RGB direto; YUV convertido para RGB no ponto.
// Formato desconhecido: null.
export function frameMax(f, buf, layout) {
  const W = f.visibleRect?.width || f.codedWidth, H = f.visibleRect?.height || f.codedHeight, fmt = f.format || '';
  if (!W || !H || !layout?.length) return null;
  const full = !!f.colorSpace?.fullRange, yuv = /^(I420A?|I422A?|I444A?|NV12)/.test(fmt), rgb = /^(RGB|BGR)[AX]$/.test(fmt);
  if (!yuv && !rgb) return null;
  const sx = /^(I420|NV12)/.test(fmt) || /^I422/.test(fmt) ? 2 : 1, sy = /^(I420|NV12)/.test(fmt) ? 2 : 1;
  let mx = 0;
  for (let j = 0; j < 18; j++) for (let i = 0; i < 32; i++) {
    const x = Math.floor((i + 0.5) * W / 32), y = Math.floor((j + 0.5) * H / 18);
    if (rgb) { const o = layout[0].offset + y * layout[0].stride + x * 4; mx = Math.max(mx, buf[o], buf[o + 1], buf[o + 2]); continue; }
    const Y = buf[layout[0].offset + y * layout[0].stride], cx = Math.floor(x / sx), cy = Math.floor(y / sy);
    let U, V;
    if (fmt.startsWith('NV12')) { const o = layout[1].offset + cy * layout[1].stride + cx * 2; U = buf[o]; V = buf[o + 1]; }
    else { U = buf[layout[1].offset + cy * layout[1].stride + cx]; V = buf[layout[2].offset + cy * layout[2].stride + cx]; }
    const l = full ? Y : 1.164 * (Y - 16), u = U - 128, v = V - 128, k = full ? 1 : 1.14;
    mx = Math.max(mx, l + 1.402 * k * v, l - 0.344 * k * u - 0.714 * k * v, l + 1.772 * k * u);
  }
  return Math.max(0, Math.min(255, Math.round(mx)));
}

// celular: iPhone, iPad (também o que se diz Mac com toque) e Android
const returnFixUA = () => { const n = globalThis.navigator || {}; return /iPhone|iPad|iPod|Android/i.test(n.userAgent || '') || (n.maxTouchPoints > 1 && /Mac/.test(n.platform || '')); };

export class Voice {
  constructor({ send, ice, myId, onUpdate, prefs, serverRoom, token, ticket }) {
    this.token = token || (() => null); // login (voz pelo túnel: só para saber se há sessão)
    this.ticket = ticket || (async () => ''); // bilhete de uso único para abrir o /voz-tunel (server/wsticket.js)
    this.send = send; this.ice = ice; this.myId = myId; this.onUpdate = onUpdate; this.prefs = prefs;
    this.serverRoom = serverRoom || (() => null); // sala em que o servidor tem esta pessoa (último VOICE_STATE recebido)
    this.autoKbps = AUTO_MAX; // nível escolhido pelo modo automático (32-64 kbps, voz mono)
    this.channelId = null; this.peers = new Map(); this.micGraph = null; this.mic = null; this.cam = null; this.screen = null;
    this.closedStreams = new Set(); this.muted = false; this.deafened = false; this.ptt = false; this.speaking = new Set(); this.sbActive = new Set(); this.roomPass = {}; this.prio = false;
    this.ctx = null; this.analysers = new Map(); this.timer = null; this.screenOpts = null; this._natLive = new Set();
    document.addEventListener('visibilitychange', () => { this.syncVoiceFlow(); this.onReturn(); });
    window.addEventListener('pageshow', () => this.onReturn()); // iPhone: o app volta da memória (bfcache) sem recarregar
    // a internet voltou (Wi-Fi trocou, cabo, 4G): não espera o navegador perceber que a mídia caiu
    // (só os transportes caídos: o de envio de quem está sem microfone fica 'new' e um reinício nele contava tentativa à
    // toa, até refazer a mídia inteira). Refazer a mídia que esperava a vez (até 30 s) também vai na hora.
    window.addEventListener('online', () => {
      const s = this.sfu; if (s?.ready) for (const t of [s.send, s.recv]) if (t && (t.connectionState === 'disconnected' || t.connectionState === 'failed')) this.iceRestart(t, s);
      if (this._mrTimer && !this._linkDown) { clearTimeout(this._mrTimer); this._mrTimer = null; this._mrTries = Math.max(0, (this._mrTries || 0) - 1); this.mediaReconnect(this._mrReason || 'online', true); }
    });
  }
  get active() { return !!this.channelId; }
  getCtx() {
    if (!this.ctx) {
      this.ctx = newAudioContext();
      // o sistema parou o áudio (troca de dispositivo, outro programa, "interrompido"): na chamada, pede para voltar na hora
      this.ctx.addEventListener?.('statechange', () => { const c = this.ctx; if (c && c.state !== 'running' && c.state !== 'closed' && (this.channelId || this._joinTo)) c.resume().catch(() => { }); });
    }
    this.ctx.resume?.(); return this.ctx;
  }
  // de volta ao app no meio da chamada (iPhone com o site na Tela de Início, celular): fora da tela o sistema pode parar o
  // áudio (contexto "interrompido", <audio> das vozes pausado, captura do microfone encerrada). Religa o que parou; a
  // conexão e a mídia têm a recuperação delas (gateway.js e watchMedia). Limite do iPhone: docs/IPHONE.md
  onReturn() {
    // só no celular (iPhone/Android), que é quem para o áudio fora da tela; no computador nada muda (transmissões travando
    // depois de 10/12: a voz do computador volta a ser exatamente a de antes)
    if (!this.channelId || document.hidden || !returnFixUA()) return;
    const c = this.ctx; if (c && c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => { });
    for (const p of this.peers.values()) for (const k of ['audioEl', 'screenAudioEl']) if (p[k]?.paused) p[k].play?.().catch(() => { });
    if (this.micGraph?.rawTrack?.readyState === 'ended' && !this._rb) this.micRecover('volta'); // _rb: já montando de novo
  }
  // mouse em cima de uma sala de voz: baixa o filtro de ruído e os modelos antes do clique. Só downloads: criar o contexto
  // de áudio aqui ligava a saída de som do computador só de passar o mouse (em fone simples, um chiado sem ninguém em
  // chamada). Antes de a pessoa clicar para entrar, nem som nem microfone (scripts/audio-parado-smoke-test.mjs)
  prewarm() {
    if (this.channelId || this._joinTo || this._warmed) return;
    this._warmed = true; fetchVoiceLibs(this.prefs);
    warmMic(this.prefs, null);
  }

  async buildMic() {
    const gen = (this._micGen = (this._micGen || 0) + 1);
    this.micGraph?.dispose(); this.micGraph = null; this.analysers.get(this.myId)?.src.disconnect(); this.analysers.delete(this.myId);
    // o id do microfone mudou (atualização, driver, outra porta USB): createMic acha o mesmo pelo nome só se o id salvo
    // não abrir; depois confere os nomes sem segurar a entrada
    // aparelho ligado/desligado: só a partir da primeira chamada. Escutar isso desde a abertura (ou listar os aparelhos) faz
    // o Chromium subir o serviço de câmera e o de áudio, ~200 MB no app desktop, mesmo para quem nunca entra numa chamada
    if (!this._devWatch && this.resolveDevices) { this._devWatch = true; navigator.mediaDevices?.addEventListener?.('devicechange', () => this.resolveDevices?.()); }
    const g = await createMic(this.prefs, this.getCtx(), { resolve: this.resolveDevices });
    // fone com id novo: o áudio de quem já está na sala passa para ele (os sons do app leem o id a cada toque)
    if (gen === this._micGen) Promise.resolve(this.resolveDevices?.()).then((ch) => { if (ch && this.prefs.outputId) for (const p of this.peers.values()) for (const el of [p.audioEl, p.screenAudioEl]) el?.setSinkId?.(this.prefs.outputId).catch(() => { }); }, () => { });
    // outra montagem começou enquanto esta carregava (ex.: trocar o filtro várias vezes): esta já nasce velha e é desligada
    // (antes ficava ligada, com a IA de ruído processando à toa, e o áudio ia acumulando atraso)
    if (gen !== this._micGen) { g.dispose(); return false; }
    this.micGraph = g; this.mic = g.stream; this.updateMonitor?.();
    g.id = gen;
    // a captura terminou (dispositivo desconectado ou reiniciado pelo sistema) ou um filtro travou: monta de novo na hora
    if (g.rawTrack) g.rawTrack.addEventListener('ended', () => { if (this.micGraph === g) this.micRecover('ended'); });
    for (const n of g.nodes) if (n instanceof AudioWorkletNode) n.onprocessorerror = () => { console.warn('filtro do microfone travou', n); if (this.micGraph === g) this.micRecover('worklet'); };
    this.error = g.error;
    this.analysers.set(this.myId, { src: { disconnect() { } }, an: g.analyser, buf: new Uint8Array(g.analyser.fftSize), level: 0 });
    this.applyMute();
  }
  // Vigia (a cada 1 s na chamada; o nível é lido a cada 250 ms para não perder som curto): a captura do microfone morreu sem aviso (zero absoluto, trilha muda, motor de áudio
  // parado)? Monta o microfone de novo sem sair da sala. Regras em public/micwatch.js.
  micWatch() {
    const g = this.micGraph, w = this._mw; if (!g || !w || !this.channelId || this._rb) return;
    const t = g.rawTrack, ctx = this.ctx, ended = t?.readyState === 'ended';
    if (w.g !== g.id) { w.g = g.id; w.pk = null; w.n = 0; }
    try { const v = g.rawPeak?.(); if (v != null) w.pk = Math.max(w.pk ?? 0, v); } catch { }
    // falando com o mudo ligado (só o mudo escolhido pela pessoa: ensurdecido, moderação, apertar-para-falar e
    // teste de microfone não avisam): "Você está mutado" com o botão de desmutar (public/voicenote.js)
    const tmOn = this.muted && !this.deafened && !this.modMute && !this.modDeaf && !this.testMute && !this.micHold && this.prefs.mutedTalkWarn !== false;
    if (talkMutedStep(this._tm ||= newTalkMuted(), { muted: tmOn, rms: ctx?.state === 'running' && !ended ? g.rawRms ?? null : null })) { track('muted_talk'); this.note('mutedtalk'); }
    if (++w.n < 4 && !ended) return;
    const peak = w.pk; w.pk = null; w.n = 0;
    const r = micWatchStep(w, { graph: g.id, ended, muted: !!t?.muted, ctxRunning: ctx?.state === 'running', peak });
    if (r === 'resume') ctx?.resume?.().catch(() => { });
    else if (r?.rebuild) this.micRecover(r.rebuild);
    // a remontagem automática deu certo (a captura nova tem som) ou desistiu (MAX tentativas): a pessoa fica sabendo
    if (this._mfix != null && g.id !== this._mfix && w.heard) { this._mfix = null; if (performance.now() - this._mfixAt < 30e3) this.note('micok'); } // voltou bem depois: era o jeito do dispositivo, não queda
    if (w.deadNew) { w.deadNew = false; this._mfix = null; track('mic_dead'); this.note('micdead'); }
  }
  // Vigia do envio de áudio (regras em public/audiowatch.js): o servidor recebe mesmo o microfone e o som da transmissão?
  // Produtor sumido: manda de novo, com o aviso de "reconectando". Sem pacotes chegando: refaz a conexão de mídia.
  async audioWatch() {
    const s = this.sfu; if (!s?.ready || !this.channelId || this.tunnel || this.recovering || this._awBusy || !this._aw) return;
    const tracks = { mic: this.mic?.getAudioTracks()[0], screenaudio: this.screen?.getAudioTracks()[0] }, src = {};
    for (const [k, t] of Object.entries(tracks)) { const p = s.producers[k]; src[k] = { live: t?.readyState === 'live', prod: !!p && !p.closed, paused: !!p?.paused || t?.enabled === false }; } // mudo/apertar-para-falar solto: sem conta de pacotes
    if (!src.mic.live && !src.screenaudio.live) return;
    this._awBusy = true;
    try {
      const r = await Promise.race([this.sfuReq('myaudio'), new Promise(res => setTimeout(() => res(null), 3000))]).catch(() => null);
      if (this.sfu !== s || this.recovering || this.tunnel || !this._aw) return;
      const a = audioWatchStep(this._aw, src, r); if (!a) return;
      const what = a.src === 'mic' ? 'microfone' : 'som da transmissão';
      console.warn(`vigia do áudio: ${what} ${a.act === 'produce' ? 'não chegava ao servidor, mandando de novo' : 'parado no servidor, refazendo a conexão'}`);
      track('audio_watch', a.act + ':' + a.src, { bg: true });
      if (this.screen) this.capLog({ t: 'capnote', msg: `vigia do áudio: ${what} ${a.act === 'produce' ? 'não chegava ao servidor: mandando de novo' : 'sem pacotes no servidor: refazendo a conexão'}` });
      if (a.act === 'reconnect') return this.mediaReconnect('audio');
      this.markRecovering('audio');
      const p = s.producers[a.src]; if (p && !p.closed) p.close(); delete s.producers[a.src];
      const t = tracks[a.src];
      if (t?.readyState === 'live' && (a.src === 'mic' ? this.mic?.getAudioTracks()[0] === t : this.screen?.getAudioTracks()[0] === t)) await this.sfuProduce(a.src, t);
      if (this.sfu === s) this.checkRecovered(s);
    } catch (e) { console.warn('vigia do áudio', e); if (this.sfu === s && this.recovering && this._mrReason === 'audio') this.mediaReconnect('audio'); }
    finally { this._awBusy = false; }
  }
  // aviso pequeno em cima do botão do microfone (falando mutado, microfone religando/voltou/sem som): public/voicenote.js,
  // carregado só na primeira vez que precisa
  note(kind) { if (typeof document === 'undefined') return; import('./voicenote.js').then(m => m.voiceNote(this, kind)).catch(() => { }); }
  micRecover(why) {
    if (!this.channelId) return;
    console.warn('microfone: captura parou (' + why + '), montando de novo');
    track('mic_recover', why);
    // silêncio: pode ser o jeito do dispositivo (porta de ruído embutida), então só avisa se voltar; os outros motivos são
    // queda de verdade e avisam já ("religando o microfone…")
    this._mfix = this.micGraph?.id ?? null; this._mfixAt = performance.now(); if (why !== 'silence') this.note('micfix');
    this.ctx?.resume?.().catch(() => { });
    return this.rebuildMic();
  }
  // Troca a cadeia de áudio (ex.: mudou o modo de ruído) sem reconectar
  // vários pedidos seguidos viram um só: espera a montagem atual terminar e monta de novo uma vez, com as opções mais novas
  rebuildMic() {
    if (this._rb) { this._rbAgain = true; return this._rb; }
    this._rb = (async () => { do { this._rbAgain = false; await this.rebuildOnce(); } while (this._rbAgain && this.channelId); })().finally(() => { this._rb = null; });
    return this._rb;
  }
  async rebuildOnce() {
    if (!this.channelId) return;
    try {
      const old = this.micGraph; if (await this.buildMic() === false) return;
      const track = this.mic.getAudioTracks()[0];
      if (this.tunnel) this.tunnel.setMic(track); // voz pelo túnel
      else if (this.sfu) await this.sfuProduce('mic', track);
      else for (const p of this.peers.values()) { const s = p.senders.micaudio; if (s) await s.replaceTrack(track); else p.senders.micaudio = this.p2pAdd(p.pc, track, this.mic); }
      // o replaceTrack do mediasoup-client liga a trilha (enabled = true) se o produtor não está pausado, e o mudo daqui
      // não pausa o produtor: remontar mutado (vigia do microfone, troca de filtro) deixava a trilha nova ligada. Com o
      // teste de microfone segurando a cadeia (micHold) a voz saía para a sala mesmo mutado. Aplica o mudo de novo.
      this.applyMute();
      void old;
    } catch (e) { this.error = e.message; }
    this.onUpdate();
  }

  // A conexão com o servidor caiu e voltou. Voz, câmera e transmissão não passam por ela (seguiram pelo SFU): pede para
  // continuar a mesma sessão (o servidor segura a sala uns segundos, server/index.js holdVoice) e ninguém vê sair e
  // entrar. Se o servidor já não tem a sessão (reiniciou, demorou demais), entra de novo como antes (rejoin).
  // Só a ÚLTIMA retomada vale: a conexão caiu de novo durante a espera (ou outra retomada começou), esta não responde mais
  // por nada; antes ela esgotava os 4 s e entrava de novo na sala (os outros viam sair e entrar) mesmo com a nova retomada OK.
  async resume() {
    const cid = this.channelId; if (!cid) return;
    const gen = this._resumeGen = (this._resumeGen || 0) + 1, drops = this._drops || 0;
    const ok = await new Promise((res) => { const t = setTimeout(() => res(false), 4000); this._resumeWait = (d) => { clearTimeout(t); res(!!d?.ok && d.channel_id === cid); }; this.send('VOICE_RESUME', { channel_id: cid }); });
    if (gen !== this._resumeGen || this.channelId !== cid) return;
    this._resumeWait = null;
    if (!ok && (this._drops || 0) !== drops) return; // caiu de novo antes da resposta: o próximo READY tenta de novo
    this._linkDown = false;
    if (!ok) { if (this.screen) this.capLog({ t: 'capnote', msg: 'o servidor não tinha mais a sessão de voz: entrando de novo na sala (a transmissão para)' }); return this.rejoin(); }
    if (this.screen) this.capLog({ t: 'capnote', msg: 'sessão de voz retomada: para os outros você não saiu, e a transmissão seguiu' });
    // a resposta da entrada (VOICE_JOINED) foi para a conexão que caiu: sem ela não há mídia nenhuma (nem SFU nem malha), e
    // antes a pessoa ficava na sala muda e sem ouvir ninguém até sair. Entra de novo.
    if (!this._gotJoined) return this.rejoin();
    this.sendStateNow(); // mudo, ensurdecido, câmera e tela como estão agora
    // a mídia caiu junto (rede fora) e refazê-la ficou esperando a conexão, ou a entrada no SFU estava no meio (as respostas
    // foram para a conexão morta): refaz agora, sem esperar os 15 s do pedido sem resposta
    if (this._sfuMode && !this.tunnel && (!this.sfu?.ready || this._mrDeferred)) { this._mrDeferred = false; clearTimeout(this._mrTimer); clearTimeout(this._mrWait); this._mrTimer = this._mrWait = null; return this.mediaReconnect(this._mrReason || 'resume', true); }
    this.sfuResync().catch(() => { }); this.mediaBack();
  }
  // a conexão com o servidor caiu (public/gateway.js): pedidos ao SFU e SFU_REJOIN esperam a retomada (VOICE_RESUME); um
  // SFU_REJOIN pela conexão nova antes dela era recusado (ainda não é a conexão da sala) e tirava a pessoa da sala
  linkDown() {
    if (!this.channelId) return; this._linkDown = true; this._drops = (this._drops || 0) + 1;
    // o reinício do ICE que esperava resposta pela conexão morta: solta já, e a retomada pede outro (mediaBack)
    for (const [rid, p] of this.pending || []) if (p.op === 'restart_ice') { this.pending.delete(rid); p.reject(new Error('sem conexão com o servidor (restart_ice)')); }
  }
  // a rede trocou ou a conexão com o servidor acabou de voltar: a mídia que não está chegando reinicia já. Antes esperava o
  // navegador perceber (~5 s) e mais 3 s: numa troca de Wi-Fi para 4G a voz sumia por mais de 8 s. O caminho antigo continua
  // valendo até o novo responder, então um reinício à toa não corta nada
  async mediaBack() {
    const s = this.sfu; if (!s?.ready || this._linkDown || this.tunnel) return;
    const again = s.iceAgain; s.iceAgain = false; let first = true;
    await Promise.all([s.send, s.recv].map(async (t) => {
      if (!t || t.closed || t.connectionState === 'new' || !again && t.connectionState === 'connected' && await this.mediaFlows(t)) return;
      if (first) { first = false; s.iceTries = 0; }
      return this.iceRestart(t, s, true);
    }));
  }
  // chegou algo neste canal em 400 ms? (com todo mundo calado pode dar "não" à toa)
  async mediaFlows(t) {
    const got = async () => { for (const x of (await t.getStats()).values()) if (x.type === 'transport') return x.packetsReceived ?? x.bytesReceived; };
    try { const a = await got(); if (a == null) return true; await new Promise(r => setTimeout(r, 400)); return await got() > a; } catch { return true; }
  }
  // depois de retomar: o que os outros ligaram ou desligaram durante a queda (os avisos não chegaram)
  async sfuResync() {
    const s = this.sfu; if (!s?.ready) return;
    const r = await this.sfuReq('producers'); if (this.sfu !== s || !r?.producers) return;
    const live = new Set(r.producers.map(p => p.producer_id));
    for (const [id, e] of [...s.consumers]) if (!live.has(e.c.producerId)) this.onSfuConsumerClosed({ consumer_id: id });
    for (const id of [...s.seen]) if (!live.has(id)) s.seen.delete(id);
    for (const p of r.producers) this.onSfuProducer(p);
  }
  // depois de a conexão com o servidor cair: volta para a mesma sala, em silêncio e mantendo mudo/ensurdecido
  rejoin() {
    const cid = this.channelId; if (!cid) return;
    const { muted, deafened } = this;
    this.leave({ silent: true }); this.muted = muted; this.deafened = deafened;
    return this.join(cid, { silent: true });
  }
  // Cliques seguidos em salas diferentes (ou sair enquanto entra): só a ÚLTIMA entrada vale. Antes as entradas corriam
  // juntas — terminava fora de qualquer sala, com o medidor de fala (100 ms) e um microfone a mais ligados à toa.
  join(channelId, opts) {
    if (this._joinTo === channelId) return this._joinP; // mesma sala já entrando: o segundo clique não faz nada
    if (this.channelId === channelId && !this._joinTo) return Promise.resolve();
    if (this.channelId) this.leave();
    markVoiceUsed(); // na próxima abertura, as bibliotecas da voz já vêm pré-carregadas (prewarmVoice)
    if (!VT && tunnelSupported()) loadTunnel().catch(() => { }); // o túnel fica pronto para quando a mídia direta não chegar
    const gen = this._joinGen = (this._joinGen || 0) + 1; this._joinTo = channelId;
    const done = () => { if (this._joinGen === gen) this._joinTo = this._joinP = null; };
    return (this._joinP = this.joinNow(channelId, opts || {}, gen).finally(done));
  }
  async joinNow(channelId, { silent = false }, gen) {
    const stale = () => {
      if (gen === this._joinGen) return false;
      // ninguém mais entrando nem na sala: o microfone que esta entrada montou não fica ligado
      if (!this._joinTo && !this.channelId) { this.micGraph?.dispose(); this.micGraph = null; this.mic = null; this.analysers.delete(this.myId); }
      return true;
    };
    this.error = null; this._jt = null;
    const t0 = performance.now(); // telemetria: "entrar na voz" por etapa (microfone → servidor → mídia conectada)
    // conversa direta protegida (public/e2ee.js): a chamada também vai cifrada de ponta a ponta; trancada = não entra
    const pre = await this.beforeJoin?.(channelId).catch((e) => ({ error: e.message }));
    if (stale()) return;
    if (pre?.error) { this.error = pre.error; return; }
    this.e2ee = pre?.key || null;
    // o microfone (permissão, dispositivo, filtro de ruído) é preparado AO MESMO TEMPO que o servidor aceita a entrada e a
    // conexão de mídia abre: antes era um depois do outro, e no app desktop o "entrar na voz" levava ~2,5 s (metade das vezes).
    // A mídia espera o microfone só na hora de enviar a voz (sfuStart / onJoined aguardam this._micReady).
    let micErr = null;
    const micP = this._micReady = (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error(location.protocol === 'http:' && !isSecureContext
          ? `Microfone indisponível: abra https://${location.hostname}:3443 (aceite o aviso do certificado) ou use o aplicativo desktop.`
          : 'Microfone indisponível neste navegador.');
        await this.buildMic();
      } catch (e) { this.mic = null; micErr = micErrText(e); }
    })();
    this.channelId = channelId; this.joinedAt = Date.now();
    clearInterval(this.timer); this.timer = setInterval(() => this.poll(), 100);
    this._mw = newMicWatch(); this._tm = newTalkMuted(); this._mfix = null; clearInterval(this._mwT); this._mwT = setInterval(() => this.micWatch(), 250); // vigia da captura do microfone
    this._aw = newAudioWatch(); clearInterval(this._awT); this._awT = setInterval(() => this.audioWatch(), 5000); // vigia do envio de áudio (public/audiowatch.js)
    this._cq = new CallQuality(); clearInterval(this._cqT); this._cqT = setInterval(() => this.qualitySample(), SAMPLE_MS);
    this._vg = newGuard(); this._vgAt = new Map(); clearInterval(this._vgT); this._vgT = setInterval(() => this.voiceGuard().catch(() => { }), GUARD_MS); // qualidade técnica (public/callqual.js)
    this._jt = { sent: performance.now() }; this.send('VOICE_JOIN', { channel_id: channelId, ...this.fastAsk(), ...(this.roomPass[channelId] ? { password: this.roomPass[channelId] } : {}), ...(!silent && this.entryFor?.(channelId) ? { entry: this.entryFor(channelId) } : {}) }); // senha da sala (public/voicerooms.js)
    this.sendState(); this.onUpdate(); if (!silent) playSound('selfJoin');
    await micP;
    if (stale() || this.channelId !== channelId) return; // saiu (ou o servidor recusou) enquanto o microfone ficava pronto
    if (micErr) this.error = micErr; else { timing('voice_mic', performance.now() - t0); if (this.micGraph?.openMs != null) timing('voice_mic_open', this.micGraph.openMs); } // o resto (até voice_mic) é filtro de ruído e listar dispositivos
    // malha (sem SFU): quem conectou antes de o microfone ficar pronto recebe a voz agora
    if (this.mic && !this.sfu) { const track = this.mic.getAudioTracks()[0]; for (const p of this.peers.values()) if (!p.senders.micaudio && track) p.senders.micaudio = this.p2pAdd(p.pc, track, this.mic); }
    this.sendState(); this.onUpdate();
  }
  leave({ silent = false } = {}) {
    if (this._joinTo) { this._joinGen = (this._joinGen || 0) + 1; this._joinTo = this._joinP = null; } // cancela uma entrada em andamento
    if (!this.channelId) return;
    this._resumeGen = (this._resumeGen || 0) + 1; this._resumeWait = null; this._linkDown = this._mrDeferred = this._sfuMode = this._gotJoined = false; // retomada em andamento não vale mais
    this._jt = null;
    // qualidade técnica da chamada que acabou: vai para a telemetria em faixas e junto do aviso (a avaliação cruza com ela)
    const ms = Date.now() - (this.joinedAt || Date.now());
    clearInterval(this._cqT); this._cqT = null; clearInterval(this._vgT); this._vgT = null; let quality = null;
    clearInterval(this._mwT); this._mwT = null; this._mw = null; clearInterval(this._awT); this._awT = null; this._aw = null; this._mfix = null; if (this.micGraph) this.note('close'); // sem aviso do microfone fora da sala
    try { quality = this._cq?.summary(ms) || null; recordCallQuality(quality); } catch (e) { console.warn('qualidade da chamada', e); }
    this._cq = null;
    // avisa que a chamada acabou (avaliação da chamada, public/callrate.js): quanto durou, em que sala e como a rede estava
    try { document.dispatchEvent(new CustomEvent('call-ended', { detail: { channelId: this.channelId, ms, silent, quality } })); } catch { }
    if (!silent) playSound('selfLeave');
    if (this.native) { this.native = null; window.lcDesktop?.nativeStop?.(); } // o servidor fecha a sessão ao sair da sala
    this.monitorOn = false; this.updateMonitor();
    // o servidor vai responder com "saiu de <sala>" (VOICE_STATE sem sala). Se a pessoa já entrou de novo na MESMA sala
    // antes de o aviso chegar (rejoin(), sair e entrar rápido), o aviso atrasado não pode tirá-la da entrada nova
    // (ver ownLeaveEcho e public/gateway.js). Só anota se o servidor ainda a tem na sala: senão não vem aviso nenhum.
    if (this.serverRoom() === this.channelId) (this._ownLeaves ||= []).push({ cid: this.channelId, until: Date.now() + 5000 });
    this.send('VOICE_LEAVE', {});
    this.stopRecovery();
    this.tunnelClose();
    this._sfuTok = null; this.sfuClose(); this._entryN = (this._entryN || 0) + 1; // entrada nova a partir daqui (onSignal)
    for (const uid of [...this.peers.keys()]) this.drop(uid);
    this.e2eeWorker?.terminate(); this.e2eeWorker = null; this.e2eeWorkerStats = null; this.e2ee = null; // chave da chamada protegida some junto
    this.micGraph?.dispose(); this.micGraph = null;
    this.stopAppAudio(); // programa de áudio do jogo também para
    const c = this._clipMe; if (c) { c.src?.disconnect(); c.node?.stop(); c.dest.stream.getTracks().forEach(t => t.stop()); } this._clipSb?.stream.getTracks().forEach(t => t.stop()); this._clipMe = this._clipSb = null; // áudio dos clipes
    for (const s of [this.cam, this.screen]) s?.getTracks().forEach(t => t.stop());
    this.mic = this.cam = this.screen = null; this.channelId = null; this.speaking.clear();  this._prioKey = '';
    for (const a of this.analysers.values()) a.src.disconnect(); this.analysers.clear();
    clearInterval(this.timer); this.timer = null; this.sleepCtx(); this.onUpdate();
  }
  // o aviso "saiu da sala" que chegou é a resposta a um VOICE_LEAVE desta página (consome a anotação)
  ownLeaveEcho(cid) {
    const now = Date.now(), l = (this._ownLeaves || []).filter(x => x.until > now), i = l.findIndex(x => x.cid === cid);
    if (i >= 0) l.splice(i, 1); this._ownLeaves = l; return i >= 0;
  }
  // fora da call o contexto de áudio da voz fica suspenso: rodando, ele mantém a thread de áudio e a saída de som
  // processando silêncio o tempo todo (~2-4% de CPU num PC comum). getCtx() acorda de novo quando precisar.
  // (também o que ainda está abrindo: saída lenta, como fone Bluetooth, passava de 1,5 s e ficava ligada para sempre)
  sleepCtx() { setTimeout(() => { if (!this.channelId && !this._joinTo && this.ctx && this.ctx.state !== 'closed') this.ctx.suspend().catch(() => { }); }, 1500); }
  onJoined({ channel_id, peers, sfu, rejoin }) {
    if (channel_id !== this.channelId) return;
    clearTimeout(this._mrWait); this._mrWait = null;
    const jt = this._jt; if (jt?.sent && !jt.joined) { timing('voice_server', performance.now() - jt.sent); jt.joined = performance.now(); if (!sfu) this._jt = null; }
    // pela voz pelo túnel: a entrada (de novo) no servidor só pede para o túnel entrar na sala outra vez
    if (sfu && this.tunnel) { this.stopTunnelRejoin(); this._sfuMode = true; this._gotJoined = true; if (sfu.rtpCapabilities) this._sfuCaps = sfu.rtpCapabilities; this.tunnel.attach(); return; }
    if (sfu && (rejoin || this.sfu)) this.sfuTeardown(); // resposta de um SFU_REJOIN (ou chegou de novo): começa do zero
    // a falha só conta se esta conexão de mídia ainda for a atual: saiu (ou entrou de novo) no meio do caminho, o
    // envio cancelado ("queue stopped") não é falha de conexão nem vira erro na tela
    const tok = this._sfuTok = {}; this._sfuMode = !!sfu; this._gotJoined = true;
    if (sfu) this.sfuStart(sfu).catch(e => { if (this._sfuTok !== tok || this.channelId !== channel_id) return; console.warn('sfu', e); if (this.recovering || this._linkDown) return this.mediaReconnect('start_failed'); track('voice_fail', 'sfu_error'); cancelTimer('voice_connect'); this.error = 'Falha ao conectar a voz: ' + (e.message || e); this.onUpdate(); });
    else {
      const mark = this._leaves || 0;
      // depois da espera (microfone e placa de vídeo): só a mesma entrada, e só quem não saiu da sala nesse meio-tempo
      Promise.all([this._micReady, encodersReady()]).then(() => { if (this._sfuTok === tok && channel_id === this.channelId) for (const uid of peers) if (!this.peers.has(uid) && !this.leftSince(uid, mark)) this.connect(uid, true); });
    }
  }
  onPeerLeft({ user_id }) { this._leaves = (this._leaves || 0) + 1; (this._leftAt ||= new Map()).set(user_id, this._leaves); this.drop(user_id); this.onUpdate(); }
  // a pessoa saiu da sala depois da marca (mark = this._leaves no começo de uma espera)?
  leftSince(uid, mark) { return (this._leftAt?.get(uid) || 0) > mark; }

  // ---------- SFU (mediasoup): um envio ao servidor, que repassa a todos ----------
  // pede a entrada rápida (server/index.js sfuPrepare) e já prepara a biblioteca enquanto a resposta não chega
  fastAsk() {
    this._early = []; this._earlyClosed = new Set();
    const c = voiceCaps(); if (c) mediaDevice(c.router).catch(() => { });
    return { fast: 1, ...(c ? { caps: (this._askCaps = c.audio) } : {}), ...(this.deafened || this.modDeaf ? { deaf: 1 } : {}) };
  }
  sfuReq(op, d = {}) {
    const rid = (this.rid = (this.rid || 0) + 1);
    return new Promise((resolve, reject) => {
      (this.pending ||= new Map()).set(rid, { resolve, reject, op });
      // sem conexão com o servidor agora: falha na hora (antes esperava 15 s por uma resposta que não vinha)
      const v = d.v !== undefined ? d.v : this.sfu?.v; // a voz desta conexão de mídia (na troca de voz, a nova manda a dela)
      if (this.send('SFU', { ...d, rid, op, ...(v != null ? { v } : {}) }) === false) { this.pending.delete(rid); return reject(new Error('sem conexão com o servidor (' + op + ')')); }
      setTimeout(() => { if (this.pending.delete(rid)) reject(new Error('sem resposta do servidor (' + op + ')')); }, 15000);
    });
  }
  onSfuRes({ rid, data, error }) {
    const p = this.pending?.get(rid); if (!p) return;
    this.pending.delete(rid); error ? p.reject(new Error(error)) : p.resolve(data);
  }
  // um canal de mídia (envio ou recebimento) desta conexão; os pedidos levam a voz dela (sfu.v: na troca de voz há duas)
  async sfuTransport(sfu, dir, ready) {
    const info = iceOrder(ready || await this.sfuReq('transport', { dir, v: sfu.v }));
    if (info.iceCandidates?.some(c => /^[23][0-9a-f]*:/i.test(c.address || ''))) sfu.has6 = true; // o servidor anuncia IPv6 público (connInfo)
    const t = sfu.device[dir === 'send' ? 'createSendTransport' : 'createRecvTransport']({ ...info, iceServers: this.ice, ...(this.e2eeLegacy() ? { additionalSettings: { encodedInsertableStreams: true } } : {}) });
    this.punchFor(t, info, sfu.v);
    // não espera a resposta para começar a conectar: o pedido vai na frente e chega antes do primeiro pacote de mídia (se
    // não chegar, o pacote é repetido). Recusado: refaz a mídia. Na troca de voz (shadow) espera, como antes
    t.on('connect', ({ dtlsParameters }, ok, fail) => {
      const r = this.sfuReq('connect', { transport_id: t.id, dtlsParameters, v: sfu.v });
      if (sfu.shadow) return r.then(ok, fail);
      ok(); r.catch((e) => { console.warn('connect', e.message || e); if (this.sfu === sfu && !t.closed) this.mediaReconnect('connect_failed'); });
    });
    t.on('connectionstatechange', (st) => {
      if (st === 'connected') iceRemember(t, this._punchAddr);
      if (sfu.shadow) { if (st === 'connected') this.migCheck(); return; } // troca de voz: a nova só vale depois de assumir
      if (st === 'disconnected' || st === 'failed') this._cq?.drop();
      if (st === 'failed') track('voice_fail', 'ice_failed');
      if (st === 'connected') { stopTimer('voice_connect', this.channelId); const jt = this._jt; if (jt?.joined) { this._jt = null; timing('voice_media', performance.now() - jt.joined); } }
      this.watchMedia(t, sfu, st); this.onUpdate(true);
    });
    // recebimento protegido: a decifragem entra no evento 'track', durante a negociação de cada consumer (depois dela o
    // Chromium não entrega mais os quadros ao worker)
    if (dir === 'recv' && this.e2ee) t.handler?._pc?.addEventListener('track', (e) => this.e2eeAttach(e.receiver, 'dec'));
    if (dir === 'send') t.on('produce', ({ kind, rtpParameters, appData }, ok, fail) =>
      this.sfuReq('produce', { transport_id: t.id, kind, rtpParameters, source: appData.source, v: sfu.v }).then(ok, fail));
    // canal dos comandos do jogar junto (public/remote.js), pelo mesmo caminho da mídia
    if (dir === 'send') t.on('producedata', ({ sctpStreamParameters }, ok, fail) =>
      this.sfuReq('produce_data', { transport_id: t.id, sctpStreamParameters, v: sfu.v }).then(ok, fail));
    return t;
  }
  async sfuStart({ rtpCapabilities, v, fast }) {
    const tok = this._sfuTok, asked = this._askCaps; this._askCaps = null;
    const device = await mediaDevice(rtpCapabilities);
    // saiu, trocou de sala ou a mídia recomeçou enquanto esperava a placa: esta entrada não vale mais
    if (!tok || this._sfuTok !== tok) return;
    const cid = this.channelId;
    this._sfuCaps = rtpCapabilities;
    const sfu = { cid, v, device, producers: {}, consumers: new Map(), seen: new Set(), ready: false };
    this.sfu = sfu;
    // os dois canais (envio e recebimento) e a lista do que já está no ar: pedidos ao mesmo tempo (antes, um por vez)
    // (entrada rápida: já vieram na resposta)
    const [st, rt, pr] = await Promise.all([this.sfuTransport(sfu, 'send', fast?.send), this.sfuTransport(sfu, 'recv', fast?.recv), fast || this.sfuReq('producers')]);
    sfu.send = st; sfu.recv = rt;
    if (this.sfu !== sfu) return;
    const { producers } = pr;
    sfu.ready = true; this.syncVoiceFlow(); // já entra ensurdecido e escondido: nem começa a receber as vozes
    // as vozes prontas valem se este app recebe o que o pedido disse (o navegador pode ter mudado): senão param e entram do jeito normal
    const same = JSON.stringify(voiceCaps()?.audio) === JSON.stringify(asked), voices = new Map();
    for (const r of fast?.voices || []) if (same) voices.set(r.producer_id, r); else this.sfuReq('pause', { consumer_id: r.id, paused: true, v }).catch(() => { });
    for (const p of producers) this.onSfuProducer(p, sfu, voices.get(p.producer_id));
    for (const d of (this._early || []).splice(0)) this.onSfuProducer(d); // o que entrou no ar enquanto conectava
    // o que já estava ligado antes de conectar
    await this._micReady; if (this.sfu !== sfu) return; // microfone ainda ficando pronto (entrada em paralelo)
    if (this.mic) await this.sfuProduce('mic', this.mic.getAudioTracks()[0]);
    if (this.cam) await this.sfuProduce('cam', this.cam.getVideoTracks()[0]);
    if (this.screen) await this.sfuPublishScreen();
    if (this.screen && this.native && !this.native.pending) { window.lcDesktop?.nativeStop?.(); this.startNative().catch(() => { }); } // sessão anterior morreu com a conexão
    if (this._nativeBack) { this._nativeBack = false; if (this.screen && !this.native) this.switchToNative().catch(() => { }); } // voltou do túnel: a transmissão volta ao programa nativo
    this.onUpdate();
    setTimeout(() => this.checkRecovered(sfu), 1500); // refez a mídia e não há nada para conectar agora: já conta como de volta
    // vigia da voz pelo túnel: tinha o que mandar ou receber e nada conectou em TUNNEL_WAIT (com ou sem eventos do ICE)
    if (tunnelSupported() && !this.e2ee && !sfu.timers?.has('tunnelWatch')) {
      (sfu.timers ||= new Map()).set('tunnelWatch', setInterval(() => {
        if (this.sfu !== sfu || sfu.ever) return clearInterval(sfu.timers.get('tunnelWatch'));
        const busy = (sfu.producers.mic && !sfu.producers.mic.closed) || sfu.consumers.size > 0;
        if (busy && (sfu.busyAt ||= Date.now()) && Date.now() - sfu.busyAt >= TUNNEL_WAIT) this.startTunnel('ice_timeout');
      }, 1000));
    }
  }
  // ---------- recuperação da mídia (sem reiniciar o app nem sair da sala) ----------
  // 1) conexão oscilou ('disconnected' por 3 s) ou caiu ('failed'): reinício do ICE com credenciais novas do servidor;
  //    o áudio volta em ~1-2 s quando a rede volta. 2) Duas tentativas sem voltar (ou o servidor avisou que o worker do
  //    SFU morreu: SFU_RESET): refaz só a conexão de mídia (SFU_REJOIN), com espera crescente entre tentativas. A pessoa
  //    continua na sala o tempo todo (os outros não veem sair/entrar) e microfone, câmera e tela voltam sozinhos.
  watchMedia(t, sfu, st) {
    if (this.sfu !== sfu) return;
    sfu.timers ||= new Map();
    clearTimeout(sfu.timers.get(t.id)); sfu.timers.delete(t.id);
    if (st === 'connected') { sfu.iceTries = 0; sfu.ever = true; clearTimeout(sfu.timers.get('tunnel')); return this.checkRecovered(sfu); }
    // ainda não conectou nesta entrada: a mídia direta não chega daqui (servidor atrás de CGNAT, rede só IPv4, sem VPN).
    // Falhou, ou TUNNEL_WAIT sem conectar: a voz vai pelo túnel (pela conexão do site)
    if (!sfu.ever && tunnelSupported() && !this.e2ee) {
      if (st === 'failed' && this.startTunnel('ice_failed')) return;
      if (!sfu.timers.has('tunnel')) sfu.timers.set('tunnel', setTimeout(() => { if (this.sfu === sfu && !sfu.ever) this.startTunnel('ice_timeout'); }, TUNNEL_WAIT));
    }
    // oscilou: se o site responde, o problema é só o caminho da mídia e o reinício vai já; se não responde, a conexão com o
    // servidor é refeita e a retomada reinicia a mídia (mediaBack). Os 3 s ficam para quando nada disso resolver
    if (st === 'disconnected') {
      this.markRecovering('ice'); sfu.timers.set(t.id, setTimeout(() => this.iceRestart(t, sfu), 3000));
      (sfu.probe ||= Promise.resolve(this.onMediaDrop?.()).catch(() => false).finally(() => { sfu.probe = null; })).then((up) => { if (up && t.connectionState === 'disconnected') this.iceRestart(t, sfu); });
    }
    else if (st === 'failed') { this.markRecovering('ice'); this.iceRestart(t, sfu); }
  }
  // voltou: todos os transportes conectados (um que nunca precisou conectar, como o de envio de quem está sem microfone, conta)
  checkRecovered(sfu = this.sfu) {
    if (!this.recovering || !sfu?.ready || this.sfu !== sfu) return;
    if (![sfu.send, sfu.recv].every(x => !x || x.connectionState === 'connected' || x.connectionState === 'new')) return;
    if (this.error?.startsWith('Falha ao conectar a voz')) this.error = null; // a mídia voltou: o aviso da falha não vale mais
    this.recovering = false; this._mrTries = 0; track('voice_recovered', this._mrReason || 'ice', { bg: true }); this._mrReason = null;
    if (this.screen) this.capLog({ t: 'capnote', msg: `conexão de mídia de volta em ${((Date.now() - (this._mrAt || Date.now())) / 1000).toFixed(1)} s` });
    this.onRecovered?.(); this.onUpdate();
  }
  markRecovering(reason) { if (!this.recovering) { this.recovering = true; this._mrReason = reason; this._mrAt = Date.now(); if (this.screen) this.capLog({ t: 'capnote', msg: `conexão de mídia caiu (${reason}): reconectando` }); this.onUpdate(); } }
  // um reinício por transporte de cada vez: 'disconnected' (3 s), 'failed' e o 'online' da rede chegam juntos e antes
  // pediam 2-3 reinícios ao mesmo tempo, gastando as tentativas e refazendo a mídia inteira sem precisar
  // force: reinicia mesmo "conectada" (a rede trocou e o navegador ainda não percebeu)
  async iceRestart(t, sfu, force = false) {
    if (this.sfu !== sfu || t.closed || (sfu.iceBusy ||= new Set()).has(t.id)) return;
    const on = t.connectionState === 'connected';
    if (on && !force || t.connectionState === 'new') return this.checkRecovered(sfu); // voltou sozinha enquanto esperava (ou nunca precisou conectar)
    if (this._linkDown) { sfu.iceAgain = true; return; } // sem o servidor não há como reiniciar: a retomada faz, e não conta como tentativa
    if ((sfu.iceTries = (sfu.iceTries || 0) + 1) > 2) return this.mediaReconnect('ice');
    if (!on) this.markRecovering('ice');
    sfu.iceBusy.add(t.id);
    try {
      const { iceParameters } = await this.sfuReq('restart_ice', { transport_id: t.id });
      if (this.sfu !== sfu || t.closed) return;
      await t.restartIce({ iceParameters });
    } catch (e) {
      console.warn('restart ice', e); if (this.sfu !== sfu) return;
      if (this._linkDown) { sfu.iceAgain = true; sfu.iceTries--; return; }
      return this.mediaReconnect('ice_error');
    } finally { sfu.iceBusy.delete(t.id); }
    // não voltou em 8 s: tenta de novo (na 3ª vez refaz a conexão inteira)
    clearTimeout(sfu.timers?.get(t.id));
    sfu.timers?.set(t.id, setTimeout(() => { if (this.sfu === sfu) this.iceRestart(t, sfu); }, 8000));
  }
  // now: a rede/conexão acabou de voltar (sem a espera crescente, só o sorteio)
  mediaReconnect(reason, now = false) {
    if (!this.channelId || this._mrTimer || this.tunnel) return;
    // estava conectada e não volta (mudou para uma rede que não alcança o servidor direto): segue pelo túnel
    if ((this._mrTries || 0) >= 2 && !this._linkDown && this.startTunnel('reconnect')) return;
    this.markRecovering(reason);
    const n = this._mrTries = (this._mrTries || 0) + 1;
    // 1ª na hora (com um sorteio de até 1,5 s: quando o worker morre, a sala inteira volta ao mesmo tempo), depois 2 s, 5 s, 10 s… até 30 s
    // (caiu só para esta pessoa, ice e ice_error: sem sorteio)
    const wait = now ? 0 : [0, 2000, 5000, 10000, 20000][n - 1] ?? 30000, jitter = /^ice/.test(reason) ? 0 : Math.random() * 1500;
    track('voice_reconnect', reason, { bg: true }); // bg: conta com o app minimizado (jogando, transmitindo)
    this._mrTimer = setTimeout(() => {
      this._mrTimer = null;
      if (!this.channelId) return;
      if (this._linkDown) { this._mrDeferred = true; return; } // sem conexão com o servidor: refaz quando a sessão for retomada (resume)
      this.sfuTeardown();
      this.send('SFU_REJOIN', { channel_id: this.channelId, ...((this._mrTries || 0) < 3 ? this.fastAsk() : {}) }); // depois de 2 falhas: passo a passo, como antes
      clearTimeout(this._mrWait); this._mrWait = setTimeout(() => { this._mrWait = null; if (this._linkDown) this._mrDeferred = true; else this.mediaReconnect('timeout'); }, 15000); // sem resposta: tenta de novo
    }, wait + jitter);
  }
  // o servidor pediu para refazer a mídia (worker do SFU morreu, ou a entrada no SFU falhou)
  onSfuReset({ channel_id, reason, gone, v }) {
    if (!this.channelId || (channel_id && channel_id !== this.channelId)) return;
    // de uma voz que não é a desta conexão: a nova de uma troca (desiste dela) ou uma velha que já foi largada
    if (v != null && this.sfu?.v != null && v !== this.sfu.v) { if (this._mig?.v === v) this.migAbort(); return; }
    if (gone) { this.stopRecovery(); return this.rejoin(); } // o servidor não tem mais a pessoa na sala: entra de novo
    if (this.tunnel) return this.tunnelRejoin(); // pelo túnel: o servidor refaz a sala e o túnel entra de novo (onJoined)
    clearTimeout(this._mrWait); this._mrWait = null;
    this.mediaReconnect(reason === 'worker' ? 'server' : reason || 'server');
  }
  // pelo túnel: pede ao servidor para refazer a entrada na sala (SFU_REJOIN → VOICE_JOINED → túnel entra de novo). Com o
  // worker do mediasoup sendo recriado, o pedido volta recusado na hora (SFU_RESET): espera crescente entre os pedidos,
  // como a mídia direta (mediaReconnect), e sem resposta em 15 s pede de novo. Antes ia de novo na hora, em laço (centenas
  // por segundo numa rede rápida), até o limite de mensagens do servidor ignorar um pedido; sem resposta ninguém pedia de
  // novo, o túnel desistia ("fora da sala") e a pessoa ficava sem voz até sair e entrar
  tunnelRejoin() {
    const T = this.tunnel; if (!T || !this.channelId || this._trTimer) return;
    clearTimeout(this._trWait); this._trWait = null;
    const n = this._trTries = (this._trTries || 0) + 1;
    const fire = () => {
      this._trTimer = null;
      if (this.tunnel !== T || !this.channelId) return;
      if (this._linkDown) { this._trTimer = setTimeout(fire, 1000); return; } // sem conexão com o servidor: o pedido espera a retomada
      this.send('SFU_REJOIN', { channel_id: this.channelId });
      this._trWait = setTimeout(() => { this._trWait = null; if (this.tunnel === T) this.tunnelRejoin(); }, 15000);
    };
    this._trTimer = setTimeout(fire, ([0, 1000, 2000, 5000, 10000][n - 1] ?? 15000) + Math.random() * 500);
  }
  stopTunnelRejoin() { clearTimeout(this._trTimer); clearTimeout(this._trWait); this._trTimer = this._trWait = null; this._trTries = 0; }
  // ---------- voz pelo túnel (public/voztunnel.js) ----------
  // A mídia direta não chega daqui: a voz passa a ir pela conexão do site. A pessoa continua na sala (os outros não veem
  // sair/entrar); microfone e vozes voltam pelo túnel; câmera e transmissão de tela não (só áudio).
  startTunnel(reason) {
    if (!this.channelId || this.tunnel || !tunnelSupported() || this.e2ee || !this.token()) return false;
    if (!VT) { loadTunnel().then(() => { if (!this.tunnel) this.startTunnel(reason); }, () => { }); return true; } // ainda baixando (o join já pediu)
    track('voice_tunnel', reason, { bg: true });
    clearTimeout(this._mrTimer); clearTimeout(this._mrWait); this._mrTimer = this._mrWait = null; this._mrTries = 0; this._mrDeferred = false;
    this.stopTunnelRejoin();
    this._sfuTok = {}; this.sfuTeardown();
    this.recovering = true; this._mrReason = 'tunnel'; this._mrAt = Date.now();
    const T = this.tunnel = new VT.VoiceTunnel({
      cid: () => this.channelId, token: () => this.token(), ticket: () => this.ticket(), kbps: () => this.micKbps(),
      rejoin: () => { if (this.tunnel === T) this.tunnelRejoin(); }, // a sala sumiu no servidor (worker refeito)
      onReady: () => {
        if (this.tunnel !== T) return;
        this.recovering = false; this._mrReason = null; stopTimer('voice_connect', this.channelId);
        if (this.error?.startsWith('Falha ao conectar a voz')) this.error = null;
        T.setOff(this.deafened || this.modDeaf);
        (this._micReady || Promise.resolve()).then(() => { if (this.tunnel === T && this.mic) T.setMic(this.mic.getAudioTracks()[0]); });
        this.onUpdate();
      },
      onAdd: (uid, source, stream) => {
        if (this.tunnel !== T) return;
        const p = this.ensurePeer(uid); p.consumers.set('tun:' + source, source);
        if (source === 'screen') p.layer = undefined; // transmissão nova pelo túnel: o palco pede a camada de novo
        if (source === 'cam' || source === 'screen') {
          p.streams[source] = stream;
          const t = stream.getVideoTracks()[0]; if (t) t.onmute = t.onunmute = () => this.onUpdate();
          // começa pausado no servidor: assiste se a transmissão não foi fechada aqui (como na mídia direta)
          const held = source === 'screen' && (this.closedStreams.has(uid) || this.autoPaused?.has(uid));
          if (!held) T.pause(uid, [source], false); else T.pause(uid, [source], true);
        } else {
          this.attachAudio(p, stream, source === 'mic' ? 'mic' : 'screen');
          if (source === 'screenaudio' && this.closedStreams.has(uid)) T.pause(uid, ['screenaudio'], true);
        }
        this.onUpdate();
      },
      onDel: (uid, source) => {
        const p = this.peers.get(uid); if (!p) return;
        p.consumers.delete('tun:' + source);
        if (source === 'mic') { p.audioEl?.remove(); p.audioEl = null; this.analysers.get(uid)?.src.disconnect(); this.analysers.delete(uid); this.speaking.delete(uid); }
        else if (source === 'cam' || source === 'screen') delete p.streams[source];
        else { p.screenAudioEl?.remove(); p.screenAudioEl = null; }
        this.onUpdate();
      },
      onVideoRefused: (source, msg) => {
        if (this.tunnel !== T) return;
        try { document.dispatchEvent(new CustomEvent('voice-notice', { detail: msg ? `Não deu para mandar ${source === 'cam' ? 'a câmera' : 'a transmissão'} pela conexão do site: ${msg}.` : `${source === 'cam' ? 'A câmera' : 'A transmissão'} não foi aceita pelo servidor (sem permissão de vídeo nesta sala?).` })); } catch { }
      },
      onFail: (msg) => { if (this.tunnel !== T) return; track('voice_fail', 'tunnel'); this.recovering = false; this.error = 'Falha ao conectar a voz: ' + msg; this.onUpdate(); },
      onUpdate: () => { if (this.tunnel !== T) return; this.recovering = !T.ready; this.onUpdate(); },
    });
    T.start().catch((e) => { if (this.tunnel === T) { this.recovering = false; this.error = 'Falha ao conectar a voz: ' + (e.message || e); this.onUpdate(); } });
    // o que já estava ligado continua pelo túnel (o programa nativo de 120 FPS não passa por ele: volta à captura do navegador)
    if (this.native) {
      // sem o nativo, a trilha que sobra é só a prévia local (pequena, até 10 FPS): volta à captura cheia antes de mandar
      this._nativeBack = true; this.stopNative();
      this.chromiumOnWindow().then((ok) => { const vt = ok && this.screen?.getVideoTracks()[0]; if (!vt || this.native) return; this.previewOnly(vt, false); if (this.tunnel === T) this.tunnelVideo('screen'); this.applyOver(); }).catch((e) => console.warn('túnel: captura da tela', e));
    } else if (this.screen) this.tunnelVideo('screen');
    if (this.cam) this.tunnelVideo('cam');
    // caiu de novo logo depois de voltar: a mídia direta está instável aqui, espera mais antes do próximo teste
    this._probeWait = Date.now() - (this._backAt || 0) < 180000 ? Math.min((this._probeWait || PROBE_FIRST) * 4, PROBE_MAX) : PROBE_FIRST;
    this.scheduleProbe();
    if (this._tunNote !== this.channelId) { this._tunNote = this.channelId; this.notice('A chamada está indo pela conexão do site (mais atraso e vídeo mais simples). Se você usa a VPN, confira se ela está ligada: a Resenha volta sozinha para a ligação direta.'); }
    this.onUpdate();
    return true;
  }
  notice(text) { try { document.dispatchEvent(new CustomEvent('voice-notice', { detail: text })); } catch { } }
  scheduleProbe() {
    clearTimeout(this._probeT); const T = this.tunnel; if (!T) return;
    this._probeT = setTimeout(async () => {
      if (this.tunnel !== T) return;
      const ok = await this.probeDirect().catch(() => false);
      if (!ok && this.tunnel === T) { this._probeWait = Math.min(this._probeWait * 2, PROBE_MAX); this.scheduleProbe(); }
    }, this._probeWait);
  }
  // a mídia direta chega ao servidor agora? Um transporte de teste, sem mandar nem receber voz (o túnel segue tocando)
  async probeDirect() {
    const T = this.tunnel, caps = this._sfuCaps;
    if (!T?.ready || !caps || this._probing || this._linkDown) return false;
    this._probing = true; let t = null, ok = false;
    try {
      const [{ Device }] = await Promise.all([import('/vendor/msc/mediasoup-client.js'), encodersReady()]);
      if (this.tunnel !== T) return false; // saiu ou trocou de sala esperando a placa
      const device = new Device();
      await device.load({ routerRtpCapabilities: caps });
      const info = await this.sfuReq('probe');
      if (this.tunnel !== T) return false;
      t = device.createSendTransport({ ...info, iceServers: this.ice });
      this.punchFor(t, info);
      t.on('connect', ({ dtlsParameters }, done, fail) => this.sfuReq('connect', { transport_id: t.id, dtlsParameters }).then(done, fail));
      t.on('producedata', ({ sctpStreamParameters }, done, fail) => this.sfuReq('probe_data', { transport_id: t.id, sctpStreamParameters }).then(done, fail));
      let timer;
      const connected = new Promise((res) => { t.on('connectionstatechange', (st) => { if (st === 'connected') res(true); else if (st === 'failed') res(false); }); timer = setTimeout(() => res(false), TUNNEL_WAIT); });
      t.produceData({ ordered: false, maxRetransmits: 0, label: 'probe' }).catch(() => { });
      ok = await connected; clearTimeout(timer);
    } catch (e) { console.warn('teste da mídia direta', e.message || e); }
    finally { t?.close(); if (t) this.sfuReq('probe_close').catch(() => { }); this._probing = false; }
    return ok && this.tunnel === T && this.leaveTunnel();
  }
  // Furo no CGNAT (server/punch.js): o servidor anunciou o candidato dele; conto o meu endereço público (o srflx que o
  // WebRTC descobre pelo STUN, o mesmo que esta conexão usa) para ele mandar o primeiro pacote para cá
  punchFor(t, info, v) {
    const furo = info.iceCandidates?.find(c => c.foundation === 'furo'); if (!furo) return;
    this._punchAddr = furo.address || furo.ip;
    const seen = new Set();
    t.handler?._pc?.addEventListener('icecandidate', (e) => {
      const c = e.candidate; if (!c || c.type !== 'srflx' || c.protocol !== 'udp') return;
      const ip = c.address, port = c.port, k = ip + ':' + port;
      if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip || '') || seen.has(k)) return;
      seen.add(k); this.sfuReq('punch', { candidates: [{ ip, port }], v }).catch(() => { });
    });
  }
  // sai do túnel e refaz a mídia direta, sem sair da sala
  leaveTunnel() {
    const T = this.tunnel; if (!T || !this.channelId) return false;
    track('voice_direct', 'probe', { bg: true });
    T.dropAll(); // com this.tunnel ainda valendo: as vozes e os vídeos que vinham por ele saem
    for (const p of this.peers.values()) { for (const k of [...(p.consumers?.keys() || [])]) if (String(k).startsWith('tun:')) p.consumers.delete(k); p.layer = undefined; }
    this.tunnelClose(); this._backAt = Date.now(); this._tunNote = null;
    this.recovering = true; this._mrReason = 'tunnel_back'; this._mrAt = Date.now(); this._mrTries = 0;
    this.send('SFU_REJOIN', { channel_id: this.channelId, ...this.fastAsk() });
    clearTimeout(this._mrWait); this._mrWait = setTimeout(() => { this._mrWait = null; if (this._linkDown) this._mrDeferred = true; else this.mediaReconnect('timeout'); }, 15000);
    this.notice('Ligação direta com o servidor de volta.');
    this.onUpdate();
    return true;
  }
  tunnelClose() { const T = this.tunnel; if (!T) return; clearTimeout(this._probeT); this.tunnel = null; T.close(); }
  // câmera/tela pelo túnel (public/voztunnel-video.js): o vídeo é comprimido aqui e vai pela conexão do site; o áudio da
  // transmissão também. Sem WebCodecs de vídeo neste navegador: avisa que não passa (uma vez por chamada)
  tunnelVideo(kind) {
    const T = this.tunnel; if (!T) return;
    const s = this[kind], vt = s?.getVideoTracks()[0];
    if (kind === 'screen') T.setAudio('screenaudio', s?.getAudioTracks()[0] || null);
    if (!vt) { T.setVideo(kind, null); return; }
    if (kind === 'screen') this.fullCapture(vt);
    if (!videoTunnelSupported()) return this.tunnelNoVideo();
    const o = this.screenOpts || {};
    // pela conexão do site a banda é mais curta que a da mídia direta: tela até 1080p e ~3 Mbps, câmera 720p
    const opts = kind === 'cam' ? { maxH: 720, fps: 30, kbps: 900 }
      : { maxH: Math.min(1080, +o.res || 1080), fps: Math.min(60, +o.fps || 30), kbps: Math.min(6000, Math.round(bitrateFor(Math.min(1080, +o.res || 1080), Math.min(60, +o.fps || 30), o.bitrate, isGameShare(o)) * 0.6 / 1000)) };
    T.setVideo(kind, vt, opts);
  }
  tunnelNoVideo() {
    if (this._tunVideoNote === this.channelId) return; this._tunVideoNote = this.channelId;
    try { document.dispatchEvent(new CustomEvent('voice-notice', { detail: 'A sua voz está indo pela conexão do site (sem VPN nem IPv6 aqui) e este navegador não comprime vídeo para esse caminho: câmera e transmissão de tela não chegam aos outros. Use o Chrome, o Edge ou o app.' })); } catch { }
  }
  stopRecovery() {
    clearTimeout(this._mrTimer); clearTimeout(this._mrWait); this._mrTimer = this._mrWait = null;
    this._mrTries = 0; this.recovering = false; this._mrReason = null; this._mrDeferred = false;
  }
  // desmonta a conexão de mídia atual (o que os outros mandam some da tela; o que é meu é republicado no sfuStart)
  sfuTeardown() {
    const s = this.sfu; if (!s) return;
    for (const id of [...s.consumers.keys()]) this.onSfuConsumerClosed({ consumer_id: id });
    this.sfuClose();
  }
  sfuClose() {
    this.migAbort(); // troca de voz em andamento: não vale mais
    const s = this.sfu; if (!s) return;
    this.sfu = null;
    for (const t of s.timers?.values() || []) clearTimeout(t); // reinícios de ICE agendados (sair da sala também passa aqui)
    s.timers?.clear();
    s.send?.close(); s.recv?.close();
    for (const p of this.pending?.values() || []) p.reject(new Error('saiu da sala'));
    this.pending?.clear();
  }
  sfuEncodings(source, temporal = false) {
    const o = this.screenOpts || {};
    if (source === 'mic') return [{ maxBitrate: this.micKbps() * 1000, priority: 'high', networkPriority: 'high' }];
    if (source === 'cam') return [ // simulcast: o servidor escolhe a camada que cabe na banda de cada um
      { rid: 'r0', scaleResolutionDownBy: 4, maxBitrate: 150_000 },
      { rid: 'r1', scaleResolutionDownBy: 2, maxBitrate: 500_000 },
      { rid: 'r2', scaleResolutionDownBy: 1, maxBitrate: 2_000_000 }];
    if (source === 'screen') {
      const top = bitrateFor(o.res || 1080, o.fps || 30, o.bitrate, isGameShare(o));
      // fps da camada cheia vem da restrição da trilha; as leves têm teto próprio (maxFramerate, LIGHT_FPS: o Chromium aceita, medido no CI)
      // 3 camadas: quem tem internet fraca recebe a pequena, o resto a cheia; L1T3 deixa o servidor reduzir só os fps antes da resolução
      const t = temporal ? { scalabilityMode: 'L1T3' } : {}, cap = (i) => (lightFps(this, i, 3, o.fps || 30) ? { maxFramerate: lightFps(this, i, 3, o.fps || 30) } : {});
      return [{ rid: 'r0', scaleResolutionDownBy: 4, maxBitrate: Math.round(top * .12), ...cap(0), ...t },
        { rid: 'r1', scaleResolutionDownBy: 2, maxBitrate: Math.round(top * .38), ...cap(1), ...t },
        { rid: 'r2', scaleResolutionDownBy: 1, maxBitrate: top, ...t }];
    }
    return undefined;
  }
  // sem o programa nativo, o que vai para os outros é esta trilha: se ela ainda está como prévia (360p, 10 FPS) por
  // algum caminho que não a restaurou, volta à qualidade escolhida antes de mandar
  async fullCapture(track) { if (track && !this.native && this._prevSpec) await this.previewOnly(track, false); }
  // s: a conexão de mídia (padrão: a atual). Troca de voz em andamento: o que eu ligo agora vai também para a nova
  async sfuProduce(source, track, s = this.sfu) {
    if (source === 'screen') await this.fullCapture(track);
    if (this.tunnel) { if (source === 'mic') this.tunnel.setMic(track); else if (source === 'screenaudio') this.tunnel.setAudio('screenaudio', track); else this.tunnelVideo(source); return; } // pelo túnel (public/voztunnel.js)
    if (!s?.ready || !track) return;
    const mig = this._mig; if (s === this.sfu && mig?.sfu?.ready && !mig.swapped) this.sfuProduce(source, track, mig.sfu).catch((e) => console.warn('troca de voz: envio', e));
    const cur = s.producers[source];
    if (cur && !cur.closed) return cur.replaceTrack({ track });
    const opts = { track, appData: { source }, encodings: this.sfuEncodings(source, source === 'screen'), stopTracks: false };
    // microfone é mono: anunciar estéreo fazia o Opus gastar bits com dois canais iguais
    if (source === 'mic') opts.codecOptions = { opusStereo: false, opusDtx: true, opusFec: true, opusMaxAverageBitrate: OPUS_MAX * 1000 };
    if (source === 'screenaudio') opts.codecOptions = { opusStereo: true, opusFec: true, opusMaxAverageBitrate: 128000 };
    if (source === 'screen') {
      // começa já perto do bitrate alvo: com a partida baixa o Chromium só liga as camadas grandes depois de minutos
      opts.codecOptions = { videoGoogleStartBitrate: Math.round(bitrateFor(this.screenOpts?.res || 1080, this.screenOpts?.fps || 30, this.screenOpts?.bitrate, isGameShare(this.screenOpts)) * 0.8 / 1000) };
      // placa de vídeo codifica H.264 sem pesar na CPU (que o jogo está usando); sem hardware fica o VP8 com camadas temporais
      if (!this.e2ee && await this.hwH264()) {
        const c = s.device.rtpCapabilities.codecs.find(x => x.mimeType.toLowerCase() === 'video/h264' && /^64/.test(String(x.parameters?.['profile-level-id']).toLowerCase()));
        if (c) { opts.codec = c; opts.encodings = this.sfuEncodings('screen', false); }
      }
    }
    // clipes da sua transmissão ligados: os quadros já comprimidos saem do enviador para o buffer (ownTap), sem o
    // MediaRecorder comprimir a tela de novo. Entra antes do 1º quadro (depois o encaixe não recebe nada)
    // Envio refeito no meio da transmissão (queda de rede, troca de codec) com os clipes ligados depois dela: segue no
    // MediaRecorder, que grava da captura e não sente a queda; passar para os quadros enviados jogava fora o já gravado
    if (source === 'screen' && this._tapFor?.s !== this.screen) this._tapFor = { s: this.screen, on: this.prefs?.clipsOn === true };
    if (source === 'screen' && !this.e2ee && this.prefs?.clipsOn === true && this._tapFor.on) opts.onRtpSender = (sender) => { this._ownTap?.close(); this._ownTap = attachTap(sender, '', { send: true }); };
    if (this.e2ee) { delete opts.codec; opts.onRtpSender = (sender) => this.e2eeAttach(sender, 'enc'); } // protegida: só VP8 (o H.264 não aceita quadro cifrado); a cifra entra antes do primeiro quadro sair
    // jogo mandado pelo monitor (monForGame) e fora da tela agora (Resenha na frente ao começar): nasce sem trilha no
    // envio, nenhum quadro da tela sai; applyOver devolve a trilha quando o jogo voltar para a frente
    const hide = source === 'screen' && !!this._overOn && this.monForGame();
    if (hide) { const prev = opts.onRtpSender; opts.onRtpSender = (snd) => { prev?.(snd); snd.replaceTrack(null).catch(() => { }); }; }
    let p;
    try { p = await s.send.produce(opts); }
    catch (e) { // codec/camadas recusados: tenta de novo no padrão
      if (source !== 'screen') throw e;
      console.warn('produce screen', e); delete opts.codec; opts.encodings = this.sfuEncodings('screen', false); p = await s.send.produce(opts);
    }
    if (!this.sfuLive(s)) return p.close();
    // a transmissão parou (ou trocou de som) enquanto o produtor nascia: o parar não achou o produtor para fechar, e ele
    // ficava aberto com a trilha velha; a transmissão seguinte reaproveitava esse produtor e saía sem som
    if (source === 'screenaudio' && this.screen?.getAudioTracks()[0] !== track) { p.close(); if (!this.screen) this.sfuReq('close_producer', { source, v: s.v }).catch(() => { }); return; }
    s.producers[source] = p;
    if (source === 'screen' && this._ownTap) { // codec que ficou (H.264 da placa ou VP8): o worker precisa para montar o clipe
      const mt = p.rtpParameters?.codecs?.[0]?.mimeType || '';
      if (/^video\/(vp8|h264)$/i.test(mt)) { this._ownTap.setCodec(mt); this.onUpdate(); } // redesenha: o palco troca o buffer do clipe para os quadros enviados
      else { this._ownTap.close(); this._ownTap = null; }
    }
    if (source === 'screen' && s === this.sfu) { this.sfuTuneScreen(); this.encWatchStart(); }
    if (hide) { p.lcHidden = true; this.sfuReq('pause_producer', { source: 'screen', paused: true, v: s.v }).catch(() => { }); this.applyOver(); }
  }
  async sfuPublishScreen() {
    const vt = this.screen?.getVideoTracks()[0], at = this.screen?.getAudioTracks()[0];
    if (vt && !this.native) await this.sfuProduce('screen', vt); // 120 FPS: o vídeo vai pelo programa nativo
    // transmissão nova: o som vai num produtor novo (o velho, de outra trilha, sai), para quem assiste receber o som de novo
    if (at) { const old = this.sfu?.producers.screenaudio; if (old && !old.closed && old.track !== at) this.sfuStop('screenaudio'); await this.sfuProduce('screenaudio', at); }
  }
  sfuStop(source) {
    // troca de voz em andamento: para nas duas (quem ainda está na velha também deixa de ver)
    for (const s of [this._mig?.sfu, this._mig?.old].filter(x => x && x !== this.sfu)) { const q = s.producers[source]; if (q) { q.close(); delete s.producers[source]; this.sfuReq('close_producer', { source, v: s.v }).catch(() => { }); } }
    const s = this.sfu, p = s?.producers[source]; if (!p) return;
    p.close(); delete s.producers[source];
    if (source === 'screen') { this._ownTap?.close(); this._ownTap = null; } // o encaixe era daquele enviador
    this.sfuReq('close_producer', { source }).catch(() => { });
  }
  // alguém na sala não consegue receber o H.264 desta transmissão (o servidor avisa): volta ao VP8, que todos decodificam
  async onCodecFallback({ source, native }) {
    if (this.tunnel) { if (this.tunnel.forceVp8(source)) console.warn('alguém na sala não abre H.264, voltando ao VP8 (túnel)'); return; } // public/voztunnel-video.js
    // programa nativo (120 FPS, só H.264): alguém pelo túnel não abre H.264 (Linux, Firefox). Volta à captura do navegador
    // em VP8 até o fim desta transmissão: poder assistir vale mais que os FPS
    if (native && source === 'screen' && this.native && this.screen) {
      console.warn('alguém na sala não abre H.264: transmissão nativa -> navegador (VP8)');
      this._hw = false; this._natNoCodec = true; this.stopNative();
      if (!(await this.chromiumOnWindow())) return;
      const vt = this.screen?.getVideoTracks()[0]; if (!vt) return;
      this.previewOnly(vt, false); if (this.sfu) await this.sfuProduce('screen', vt).catch(e => console.warn('produce', e));
      this.applyOver(); this.onUpdate(); return;
    }
    const p = this.sfu?.producers[source], vt = this.screen?.getVideoTracks()[0];
    if (source !== 'screen' || !p || p.closed || !vt || this.native || !/h264/i.test(p.rtpParameters?.codecs?.[0]?.mimeType || '')) return;
    this._hw = false; console.warn('alguém na sala não recebe H.264, voltando ao VP8');
    this.sfuStop('screen'); await this.sfuProduce('screen', vt);
  }
  // ---- chamada protegida: cada envio/recebimento passa pelo worker que cifra/decifra os quadros (e2ee-worker.js) ----
  e2eeLegacy() { return !!this.e2ee && !window.RTCRtpScriptTransform; } // Chromium sem RTCRtpScriptTransform: createEncodedStreams
  e2eeAttach(t, op) {
    if (!this.e2ee || !t || t._e2) return t;
    if (!this.e2eeWorker) {
      this.e2eeWorker = new Worker('/e2ee-worker.js');
      this.e2eeWorker.onmessage = (e) => { if (e.data?.stats) this.e2eeWorkerStats = e.data.stats; };
    }
    t._e2 = true;
    if (window.RTCRtpScriptTransform) t.transform = new RTCRtpScriptTransform(this.e2eeWorker, { op, key: this.e2ee });
    else if (t.createEncodedStreams) { const { readable, writable } = t.createEncodedStreams(); this.e2eeWorker.postMessage({ op, key: this.e2ee, readable, writable }, [readable, writable]); }
    return t;
  }
  // malha P2P: o receptor da mesma linha também precisa da cifra ANTES da negociação (o Chromium ignora a que entra depois)
  p2pAdd(pc, track, stream) {
    // quem veio pelo SFU também está em this.peers, mas sem conexão própria (pc): na volta para a malha, o microfone novo
    // passava por todos e quebrava em "addTrack de undefined" (etapa 3, item 5). Sem pc, a conexão nova liga o microfone
    if (!pc) return null;
    const snd = this.e2eeAttach(pc.addTrack(track, stream), 'enc');
    if (this.e2ee) this.e2eeAttach(pc.getTransceivers().find(t => t.sender === snd)?.receiver, 'dec');
    return snd;
  }
  ensurePeer(uid) {
    let p = this.peers.get(uid);
    if (!p) this.peers.set(uid, p = { uid, streams: {}, meta: {}, audioEl: null, screenAudioEl: null, senders: {}, consumers: new Map() });
    return p;
  }
  // s: a conexão de mídia do aviso (o "v" diz de qual voz veio; na troca de voz há duas)
  // ready: a voz que já veio ligada na entrada rápida
  async onSfuProducer(d, s = this.sfuFor(d.v), ready) {
    const { producer_id, user_id, source, channel_id } = d;
    if (!s?.ready && !s?.shadow && this._early?.length < 200) return void this._early.push(d); // entrando: espera ficar pronto (sem isto o aviso se perdia)
    if (s?.shadow && !s.ready) { (s.early ||= []).push(d); return; } // troca de voz: a nova ainda abrindo os canais
    if (!s?.ready || channel_id && channel_id !== s.cid || s.seen.has(producer_id) || user_id === this.myId) return;
    s.seen.add(producer_id);
    try {
      const r = ready || await this.sfuReq('consume', { transport_id: s.recv.id, producer_id, rtpCapabilities: s.device.rtpCapabilities, v: s.v });
      // clipes das transmissões dos outros ligados: o worker que guarda os quadros comprimidos (clipbuf.js attachTap) entra
      // DURANTE a negociação (onRtpReceiver). Colocado logo depois do consume() (como a cifra, logo abaixo, que funciona
      // assim), ele não recebeu nenhum quadro da transmissão de tela no Chromium 153 — causa não esclarecida; pelo
      // onRtpReceiver funciona sempre (scripts/clip-tap-test.mjs). Até um buffer de clipe pedir, só deixa passar (screenTap)
      let tap = null;
      const wantTap = source === 'screen' && !this.e2ee && this.prefs?.clipsOn !== false;
      // sincronia áudio/vídeo: o Chromium só alinha um vídeo com o áudio do mesmo "stream". Sem dizer qual, todos os
      // envios de uma pessoa (microfone, câmera, tela e áudio da tela) caíam no mesmo grupo e o vídeo da tela era
      // alinhado com o MICROFONE; o áudio do jogo ficava solto e cada um via um atraso diferente (para um o áudio
      // atrasado, para outro o vídeo). Agora: tela + áudio da tela juntos; câmera + microfone juntos.
      const streamId = `${user_id}-${source === 'screen' || source === 'screenaudio' ? 'screen' : 'cam'}`;
      const c = await s.recv.consume({ id: r.id, producerId: r.producer_id, kind: r.kind, rtpParameters: r.rtpParameters, streamId, ...(wantTap ? { onRtpReceiver: (rx) => { tap = attachTap(rx, r.rtpParameters?.codecs?.[0]?.mimeType); } } : {}) });
      if (!this.sfuLive(s)) { tap?.close(); return c.close(); }
      this.e2eeAttach(c.rtpReceiver, 'dec');
      if (s.closedEarly?.delete(r.id) || ready && this._earlyClosed?.delete(r.id)) { c.close(); tap?.close(); s.seen.delete(producer_id); return; } // a transmissão acabou enquanto preparava
      const p = this.ensurePeer(user_id), e = { c, uid: user_id, source, tap };
      s.consumers.set(c.id, e);
      const held = (source === 'screen' || source === 'screenaudio') && this.closedStreams.has(user_id) // transmissão fechada: nem baixa o vídeo
        || source === 'mic' && s.voiceOff // ensurdecido com a janela escondida (syncVoiceFlow)
        || source === 'cam' && p.camPaused; // quadro da câmera fora de vista (camFlow)
      // troca de voz: o que chega pela nova só entra no lugar do da velha quando já está chegando (sem buraco no som nem
      // tela preta); parado (mudo, pausado, fechado aqui) não tem o que esperar
      const wait = s.shadow && !held && !r.producerPaused;
      if (!wait) this.sfuShow(e, s.shadow);
      if (source === 'cam') await this.sfuReq('layers', { consumer_id: c.id, spatial: p.camLayer ?? 1, v: s.v }).catch(() => { }); // antes do 1º quadro: sem isso chegava a camada cheia
      if (!held) { if (!ready?.on) await this.sfuReq('resume', { consumer_id: c.id, v: s.v }); }
      else if (ready?.on) this.sfuReq('pause', { consumer_id: c.id, paused: true, v: s.v }).catch(() => { });
      if (wait) { await mediaFlowing(c, MIG_FLOW_MS); if (this.sfuLive(s) && s.consumers.get(c.id) === e) this.sfuShow(e, s.shadow); }
      if (this._mig?.sfu === s && e.shown) this.migReplace(e);
      this.onUpdate();
    } catch (e) { console.warn('consume', e); s.seen.delete(producer_id); }
  }
  // o que chegou por um consumer vai para a tela e para o som (no lugar do anterior da mesma pessoa e fonte)
  sfuShow(e, mig = false) {
    if (e.shown) return; e.shown = true;
    const { c, uid, source } = e, p = this.ensurePeer(uid);
    p.consumers.set(c.id, source); p.layer = undefined;
    // troca de voz: o vídeo novo entra no MESMO stream, e o palco fica com o mesmo <video>, parado no último quadro até o
    // novo desenhar. Um stream novo fazia o palco criar outro <video>, preto até o 1º quadro (tela parada só o chega a 1 s)
    const st = mig && (source === 'cam' || source === 'screen') ? p.streams[source] : null, old = st?.getVideoTracks()[0];
    if (old && old !== c.track) { st.addTrack(c.track); st.removeTrack(old); c.track.onmute = c.track.onunmute = () => this.onUpdate(); return; }
    const stream = new MediaStream([c.track]);
    if (source === 'mic') this.attachAudio(p, stream, 'mic', c.rtpReceiver);
    else if (source === 'screenaudio') this.attachAudio(p, stream, 'screen');
    else { p.streams[source] = stream; c.track.onmute = c.track.onunmute = () => this.onUpdate(); }
  }
  // uma conexão de mídia ainda vale: a atual ou a nova de uma troca de voz em andamento
  sfuLive(s) { return !!s && (this.sfu === s || this._mig?.sfu === s); }
  // de qual conexão é um aviso do servidor (v = a voz que mandou): a atual, a nova da troca, ou nenhuma (voz velha)
  sfuFor(v) {
    if (v == null || this.sfu?.v == null || this.sfu.v === v) return this.sfu;
    return this._mig?.sfu?.v === v ? this._mig.sfu : null;
  }

  // ---------- troca da voz sem cair (azul-verde; server/index.js migrateRoom) ----------
  // O servidor ligou uma voz nova e passou esta sala para ela: liga a mídia lá ANTES de soltar a velha. Manda microfone,
  // câmera e tela para as duas; cada voz e vídeo que chega pela nova entra no lugar do da velha só quando já está chegando
  // (sem buraco). Com tudo trocado, a nova vira a conexão da chamada e o servidor fica sabendo (SFU_MIGRATED); a velha
  // ainda manda o que é meu a quem não mudou e fecha quando a sala inteira mudar (SFU_MIGRATE_DONE). Se a mídia nova não
  // conectar a tempo, fica na velha e o servidor manda refazer (SFU_RESET), como numa queda.
  async onSfuMigrate({ channel_id, v, sfu: info }) {
    if (!this.channelId || channel_id !== this.channelId || v == null || this._mig?.v === v || this.sfu?.v === v) return;
    if (this.tunnel) return this.tunnelMigrate(v);
    const old = this.sfu; if (!old?.ready || !info?.rtpCapabilities) return; // ainda conectando: o SFU_RESET do fim refaz
    this.migAbort();
    const mig = this._mig = { v, old, t0: Date.now() };
    mig.timer = setTimeout(() => this.migDeadline(mig), MIG_LOCAL_MS);
    try {
      const { Device } = await import('/vendor/msc/mediasoup-client.js');
      const device = new Device(); await device.load({ routerRtpCapabilities: info.rtpCapabilities });
      if (this._mig !== mig) return;
      const ns = mig.sfu = { cid: old.cid, v, device, producers: {}, consumers: new Map(), seen: new Set(), ready: false, shadow: true, voiceOff: old.voiceOff };
      const [st, rt, pr] = await Promise.all([this.sfuTransport(ns, 'send'), this.sfuTransport(ns, 'recv'), this.sfuReq('producers', { v })]);
      ns.send = st; ns.recv = rt;
      if (this._mig !== mig) { st.close(); rt.close(); return; }
      ns.ready = true;
      // o que eu mando vai também para a nova (as mesmas trilhas); a transmissão pelo programa nativo reinicia mandando
      // para a nova (quem assiste vê a imagem parada por um instante, não a tela preta)
      for (const [source, p] of Object.entries(old.producers)) if (p && !p.closed && p.track) this.sfuProduce(source, p.track, ns).catch((e) => console.warn('troca de voz: envio', source, e));
      if (this.native && !this.native.pending && this.screen) this.nativeMigrate(ns).catch((e) => console.warn('troca de voz: nativo', e));
      for (const p of [...(pr.producers || []), ...(ns.early || [])]) this.onSfuProducer(p, ns);
      this.migCheck();
    } catch (e) { console.warn('troca de voz', e); if (this._mig === mig) this.migAbort(); }
  }
  // tudo o que chegava pela velha já chega pela nova (e a nova conectou): a nova assume
  migCheck() {
    const mig = this._mig, ns = mig?.sfu; if (!ns?.ready || mig.swapped) return;
    const ok = (t) => !t || t.connectionState === 'connected' || t.connectionState === 'new';
    if (!ok(ns.send) || !ok(ns.recv) || mig.old.consumers.size) return;
    // ninguém para receber nem nada para mandar: espera o prazo (sem nada conectado não dá para saber se a nova alcança)
    if (ns.send.connectionState === 'new' && ns.recv.connectionState === 'new' && Date.now() - mig.t0 < MIG_LOCAL_MS && (Object.keys(mig.old.producers).length || ns.consumers.size)) return;
    this.migSwap();
  }
  // prazo da troca: a nova conectou -> assume (quem não mudou ainda volta pelo servidor); não conectou -> desiste
  migDeadline(mig) {
    if (this._mig !== mig || mig.swapped) return;
    const ns = mig.sfu, up = (t) => t && t.connectionState === 'connected';
    if (ns?.ready && (up(ns.send) || up(ns.recv))) this.migSwap(); else this.migAbort();
  }
  // a consumer da nova substituiu o da velha (mesma pessoa e fonte): o da velha sai sem mexer na tela
  migReplace(e) {
    const o = this._mig?.old; if (!o) return;
    for (const [id, x] of [...o.consumers]) if (x.uid === e.uid && x.source === e.source) { o.consumers.delete(id); x.c.close(); x.tap?.close(); this.peers.get(x.uid)?.consumers.delete(id); }
    this.migCheck();
  }
  migSwap() {
    const mig = this._mig, ns = mig?.sfu, old = mig?.old; if (!ns || mig.swapped) return;
    mig.swapped = true; clearTimeout(mig.timer);
    // o que ainda chegava pela velha (quem não mudou a tempo) sai; o servidor faz essa pessoa voltar já na nova
    for (const id of [...old.consumers.keys()]) this.onSfuConsumerClosed({ consumer_id: id }, old);
    for (const t of old.timers?.values() || []) clearTimeout(t);
    old.timers?.clear(); old.recv?.close();
    ns.shadow = false; ns.ever = true; this.sfu = ns;
    for (const p of this.peers.values()) p.layer = undefined; // o palco pede de novo a camada de cada transmissão, agora na nova
    this.syncVoiceFlow?.();
    if (this.screen) { this.sfuTuneScreen(); this.encWatchStart(); }
    this.send('SFU_MIGRATED', { channel_id: this.channelId, v: ns.v });
    mig.doneTimer = setTimeout(() => this.migFinish(mig), 30000); // sem o aviso do servidor: solta a velha mesmo assim
    this.onUpdate();
  }
  // a sala inteira mudou: a velha fecha (o que eu mandava por ela não tem mais quem receba)
  migFinish(mig) {
    if (!mig || this._mig !== mig) return;
    this._mig = null; clearTimeout(mig.timer); clearTimeout(mig.doneTimer);
    mig.old.send?.close(); mig.old.recv?.close();
  }
  onSfuMigrateDone({ channel_id, v }) {
    const mig = this._mig; if (!mig || mig.v !== v || channel_id !== this.channelId) return;
    if (!mig.swapped) { this.migDeadline(mig); if (!mig.swapped) return; }
    this.migFinish(mig);
  }
  // desiste da troca (saiu da sala, a mídia foi refeita ou a nova não conectou): fica só a conexão atual
  migAbort() {
    const mig = this._mig; if (!mig) return;
    if (mig.swapped) return this.migFinish(mig);
    this._mig = null; clearTimeout(mig.timer); clearTimeout(mig.doneTimer);
    const ns = mig.sfu; if (!ns) return;
    for (const id of [...ns.consumers.keys()]) this.onSfuConsumerClosed({ consumer_id: id }, ns);
    ns.send?.close(); ns.recv?.close();
  }
  // pela conexão do site: o túnel liga de novo, já na voz nova (o servidor já pôs a pessoa lá). Corte curto na voz
  tunnelMigrate(v) {
    const T = this.tunnel; if (!T || !this.channelId) return;
    T.dropAll();
    for (const p of this.peers.values()) for (const k of [...(p.consumers?.keys() || [])]) if (String(k).startsWith('tun:')) p.consumers.delete(k);
    this.tunnelClose();
    if (this.startTunnel('voz')) this.send('SFU_MIGRATED', { channel_id: this.channelId, v });
  }
  // transmissão pelo programa nativo: sessão nova na voz nova e o programa passa a mandar para ela; a sessão velha fica
  // no servidor (quem ainda assiste pela velha vê o último quadro) até a sala mudar
  async nativeMigrate(ns) {
    const n = this.native; if (!n || n.pending) return;
    clearInterval(n.liveTimer); this.native = null;
    await this.startNative({ v: ns.v });
  }
  // Clipe da transmissão de outra pessoa direto dos quadros comprimidos que chegam (clipbuf.js createTapBuffer): o receptor
  // do vídeo, o codec, o pedido de quadro-chave ao servidor e o atraso entre chegar e aparecer na tela (para alinhar com
  // o áudio, que é gravado já tocando). null: chamada protegida (a cifra ocupa o receptor), malha P2P ou ainda chegando.
  // A sua transmissão pelo Chromium com os clipes ligados: os quadros que o próprio enviador comprimiu (sfuProduce). O
  // áudio é gravado na hora da captura, como o vídeo: sem atraso a compensar. null: sem o encaixe (clipes ligados com a
  // transmissão já no ar, chamada protegida, pelo programa nativo) -> clips.js usa o MediaRecorder, como antes.
  ownTap() {
    const t = this._ownTap; if (!t?.codec || this.native || this.e2ee || this.sfu?.producers.screen?.closed !== false) return null;
    if (t.delayMs) return t; // o mesmo objeto a cada redesenho (clips.js compara)
    return Object.assign(t, { delayMs: async () => 0, size: () => { const st = this.screen?.getVideoTracks()[0]?.getSettings?.() || {}; return { w: st.width, h: st.height }; } });
  }
  screenTap(uid) {
    const s = this.sfu; if (this.e2ee || !s?.ready) return null;
    const e = [...s.consumers.values()].filter(x => x.uid === uid && x.source === 'screen' && !x.c.closed).at(-1); if (!e?.tap) return null;
    const c = e.c;
    if (e.tap.requestKey) return e.tap; // o mesmo objeto a cada redesenho (clips.js compara)
    return Object.assign(e.tap, {
      requestKey: () => this.sfuReq('keyframe', { consumer_id: c.id }).catch(() => { }),
      delayMs: async () => { let d = 0; (await c.rtpReceiver.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'video' && r.jitterBufferEmittedCount > 0) d = r.jitterBufferDelay / r.jitterBufferEmittedCount * 1000; }); return d; },
      size: () => { const t = c.track.getSettings?.() || {}; return { w: t.width, h: t.height }; },
    });
  }
  // Assiste um producer qualquer da sala, inclusive o próprio (teste da transmissão nativa: o vídeo faz a volta pelo servidor)
  async watchProducer(producer_id) {
    const s = this.sfu; if (!s?.ready) throw new Error('A voz ainda não conectou ao servidor');
    const r = await this.sfuReq('consume', { transport_id: s.recv.id, producer_id, rtpCapabilities: s.device.rtpCapabilities });
    const c = await s.recv.consume({ id: r.id, producerId: r.producer_id, kind: r.kind, rtpParameters: r.rtpParameters });
    this.e2eeAttach(c.rtpReceiver, 'dec');
    await this.sfuReq('resume', { consumer_id: c.id });
    return { track: c.track, consumer: c, close: () => { try { c.close(); } catch { } } };
  }
  onSfuConsumerClosed({ consumer_id, v }, s = this.sfuFor(v)) {
    const e = s?.consumers.get(consumer_id);
    if (!e) { if (s) (s.closedEarly ||= new Set()).add(consumer_id); else this._earlyClosed?.add(consumer_id); return; } // ainda chegando (onSfuProducer)
    s.consumers.delete(consumer_id); e.c.close(); e.tap?.close();
    const p = this.peers.get(e.uid); if (!p || !e.shown) { p?.consumers.delete(consumer_id); return; }
    p.consumers.delete(consumer_id);
    // só apaga se o que está tocando é deste consumer: a pessoa trocou de caminho (direto -> túnel) ou de microfone e a
    // voz nova já chegou antes do aviso de que a antiga fechou
    const mine = (el) => !el || !el.raw || el.raw.getTracks().includes(e.c.track);
    if (e.source === 'mic') { if (mine(p.audioEl)) { p.audioEl?.remove(); p.audioEl = null; this.analysers.get(e.uid)?.src.disconnect(); this.analysers.delete(e.uid); this.speaking.delete(e.uid); } }
    else if (e.source === 'screenaudio') { if (mine(p.screenAudioEl)) { p.screenAudioEl?.remove(); p.screenAudioEl = null; } }
    else if (!p.streams[e.source] || p.streams[e.source].getTracks().includes(e.c.track)) delete p.streams[e.source];
    this.onUpdate();
  }

  connect(uid, initiator) {
    if (this.peers.has(uid)) return this.peers.get(uid);
    const pc = new RTCPeerConnection({ iceServers: this.ice, ...(this.e2eeLegacy() ? { encodedInsertableStreams: true } : {}) });
    const p = { uid, pc, polite: this.myId > uid, making: false, ignore: false, streams: {}, meta: {}, audioEl: null, screenAudioEl: null, senders: {} };
    this.peers.set(uid, p);
    pc.onicecandidate = (e) => e.candidate && this.send('VOICE_SIGNAL', { to: uid, data: { cand: e.candidate } });
    pc.onnegotiationneeded = async () => {
      try { p.making = true; await this.setLocal(pc); this.send('VOICE_SIGNAL', { to: uid, data: { desc: pc.localDescription } }); }
      catch (e) { console.warn('negotiation', e); } finally { p.making = false; }
    };
    pc.ontrack = (e) => {
      this.e2eeAttach(e.receiver, 'dec');
      const stream = e.streams[0] || new MediaStream([e.track]);
      if (e.track.kind === 'audio') this.attachAudio(p, stream, p.meta[stream.id] === 'screen' ? 'screen' : 'mic', e.receiver);
      else {
        const kind = p.meta[stream.id] || 'cam';
        p.streams[kind] = stream;
        e.track.onmute = e.track.onunmute = e.track.onended = () => this.onUpdate();
        stream.onremovetrack = () => { if (!stream.getTracks().length) delete p.streams[kind]; this.onUpdate(); };
      }
      this.onUpdate();
    };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') this._cq?.drop(); if (pc.connectionState === 'failed') pc.restartIce?.(); this.onUpdate(true); };
    this.addLocalTracks(p);
    this.sendMeta(uid);
    return p;
  }
  addLocalTracks(p) {
    const add = (stream, kind) => stream?.getTracks().forEach(t => { p.senders[kind + t.kind] = this.p2pAdd(p.pc, t, stream); });
    add(this.mic, 'mic'); add(this.cam, 'cam'); add(this.screen, 'screen'); this.tuneAudio(p);
    // sem microfone (ouvinte): garante uma linha de áudio só-recepção para a negociação acontecer e a pessoa ouvir os outros
    if (!this.mic && !p.pc.getTransceivers().length) { const tr = p.pc.addTransceiver('audio', { direction: 'recvonly' }); this.e2eeAttach(tr.sender, 'enc'); this.e2eeAttach(tr.receiver, 'dec'); }
    if (this.screen) this.tuneSender(p, 'screenvideo', 'screen'); if (this.cam) this.tuneSender(p, 'camvideo', 'cam');
  }
  async setLocal(pc) {
    const d = pc.signalingState === 'have-remote-offer' ? await pc.createAnswer() : await pc.createOffer();
    await pc.setLocalDescription({ type: d.type, sdp: opusHi(d.sdp) });
  }
  // taxa de bits da voz em kbps: a escolhida ou, no automático, a do último ajuste
  micKbps() { const v = this.prefs.voiceBitrate; return v === 'auto' || v == null ? this.autoKbps : Math.min(+v || 64, OPUS_MAX); }
  tuneAudio(p, delay = 800) { // taxa de bits da voz (kbps) e prioridade
    const s = this.sfu ? this.sfu.producers.mic?.rtpSender : p?.senders.micaudio; if (!s) return;
    setTimeout(async () => { try { const prm = s.getParameters(); if (!prm.encodings?.length) prm.encodings = [{}]; prm.encodings[0].maxBitrate = this.micKbps() * 1000; prm.encodings[0].priority = 'high'; await s.setParameters(prm); } catch { } }, delay);
  }
  retuneAudio() { if (this.sfu) this.tuneAudio(null, 0); else this.peers.forEach(p => this.tuneAudio(p, 0)); }
  // modo automático: escolhe 64/128/256/384 kbps pela banda disponível, perda e latência do envio
  async adaptAudio() {
    if (this.tunnel) { this.sentKbps = this.tunnel.ready ? this.tunnel.sentKbps : null; return; } // pelo túnel: taxa fixa (public/voztunnel.js)
    if (this.prefs.voiceBitrate !== 'auto' && this.prefs.voiceBitrate != null) return;
    const pcs = this.sfu ? [this.sfu.send].filter(Boolean) : [...this.peers.values()].map(p => p.pc);
    let avail = Infinity, loss = 0, rtt = 0, seen = false, sent = 0;
    for (const pc of pcs) {
      try {
        for (const r of (await pc.getStats()).values()) {
          if (r.type === 'candidate-pair' && (r.nominated || r.state === 'succeeded')) {
            seen = true; if (r.availableOutgoingBitrate) avail = Math.min(avail, r.availableOutgoingBitrate); if (r.currentRoundTripTime) rtt = Math.max(rtt, r.currentRoundTripTime * 1000);
          }
          if (r.type === 'remote-inbound-rtp' && r.kind === 'audio' && r.fractionLost != null) loss = Math.max(loss, r.fractionLost);
          if (r.type === 'outbound-rtp' && r.kind === 'audio' && r.bytesSent != null) sent += r.bytesSent;
        }
      } catch { }
    }
    const now = Date.now();
    if (this.lastSent && now > this.lastSent.t) this.sentKbps = Math.max(0, Math.round((sent - this.lastSent.b) * 8 / (now - this.lastSent.t)));
    this.lastSent = { t: now, b: sent };
    if (!seen) { this.adaptFrom = null; return; }
    if (this.adaptFrom == null) { this.adaptFrom = now; this.autoAt = now; } // nova conexão: espera estabilizar antes de subir
    // a voz não deve passar de ~1/4 da banda (vídeo e tela dividem o mesmo link).
    // A estimativa de banda começa baixa e sobe nos primeiros segundos: só vale depois de 10 s e se repetir duas leituras seguidas
    const share = avail === Infinity || now - this.adaptFrom < 10000 ? Infinity : avail / 4000;
    const byBw = [...AUTO_STEPS].reverse().find(k => k <= share) || AUTO_STEPS[0], bwLow = byBw < this.autoKbps && this.bwLowPrev;
    this.bwLowPrev = byBw < this.autoKbps;
    // (no SFU, `loss` é a pior perda entre quem te ouve, de propósito do mediasoup: baixar a taxa e mandar mais correção
    // ajuda o ouvinte com internet ruim; por isso aqui fica o RTCP, e não a perda de verdade do seu envio)
    // perda ou ping alto: menos bits por pacote ajuda a voz a chegar inteira (a correção de erros do Opus usa a folga)
    const want = loss > .08 || rtt > 400 ? 32 : loss > .03 || rtt > 250 ? 48 : bwLow || byBw >= this.autoKbps ? Math.min(byBw, AUTO_MAX) : this.autoKbps;
    // sobe um nível por vez e só depois de estabilizar; desce na hora
    const next = want < this.autoKbps ? want : want > this.autoKbps && now - (this.autoAt || 0) > 10000 ? AUTO_STEPS.find(k => k > this.autoKbps) : this.autoKbps;
    if (next !== this.autoKbps) { this.autoKbps = next; this.autoAt = now; this.retuneAudio(); }
    else if (want <= this.autoKbps) this.autoAt = now;
  }
  sendMeta(uid) {
    const streams = {};
    if (this.cam) streams[this.cam.id] = 'cam';
    if (this.screen) streams[this.screen.id] = 'screen';
    this.send('VOICE_SIGNAL', { to: uid, data: { meta: streams } });
  }
  // limita/ajusta bitrate e fps do vídeo enviado
  tuneSender(p, key, kind) {
    const apply = async () => {
      const s = p.senders[key]; if (!s) return;
      try {
        const prm = s.getParameters(); if (!prm.encodings?.length) prm.encodings = [{}];
        const o = this.screenOpts || {};
        if (kind === 'screen') {
          prm.encodings[0].maxBitrate = bitrateFor(o.res || 1080, o.fps || 30, o.bitrate, isGameShare(o)); prm.encodings[0].maxFramerate = +o.fps || 30;
          prm.degradationPreference = o.hint === 'detail' ? 'maintain-resolution' : 'maintain-framerate';
        } else prm.encodings[0].maxBitrate = 2_000_000;
        prm.encodings[0].networkPriority = 'high';
        await s.setParameters(prm);
      } catch (e) { /* ainda negociando */ }
    };
    [300, 1500, 4000].forEach(ms => setTimeout(apply, ms));
  }
  async onSignal({ from, data }) {
    if (!this.channelId || this.sfu) return;
    if (!this.peers.has(from)) { // ver warmVideoEncoders; depois da espera, só a mesma entrada e se a pessoa não saiu
      const entry = this._entryN, mark = this._leaves || 0;
      await encodersReady();
      if (!this.channelId || this.sfu || this._entryN !== entry || this.leftSince(from, mark)) return;
    }
    const p = this.connect(from, false), pc = p.pc;
    try {
      if (data.meta) {
        Object.assign(p.meta, data.meta);
        for (const [id, kind] of Object.entries(data.meta)) for (const [k, s] of Object.entries(p.streams)) if (s.id === id && k !== kind) { p.streams[kind] = s; delete p.streams[k]; }
        this.onUpdate();
      } else if (data.desc) {
        const collision = data.desc.type === 'offer' && (p.making || pc.signalingState !== 'stable');
        p.ignore = !p.polite && collision;
        if (p.ignore) return;
        await pc.setRemoteDescription(data.desc);
        if (data.desc.type === 'offer') { await this.setLocal(pc); this.send('VOICE_SIGNAL', { to: from, data: { desc: pc.localDescription } }); }
      } else if (data.cand) {
        try { await pc.addIceCandidate(data.cand); } catch (e) { if (!p.ignore) throw e; }
      }
    } catch (e) { console.warn('signal', e); }
  }
  drop(uid) {
    const p = this.peers.get(uid); if (!p) return;
    p.pc?.close(); p.audioEl?.remove(); p.screenAudioEl?.remove(); this.unboost(p, 'audioEl'); this.unboost(p, 'screenAudioEl');
    for (const id of p.consumers?.keys() || []) { const e = this.sfu?.consumers.get(id); e?.c.close(); e?.tap?.close(); this.sfu?.consumers.delete(id); }
    this.analysers.get(uid)?.src.disconnect(); this.analysers.delete(uid); this.speaking.delete(uid);
    this.peers.delete(uid);
  }

  attachAudio(p, stream, kind, rx) {
    const key = kind === 'screen' ? 'screenAudioEl' : 'audioEl';
    p[key]?.remove(); this.unboost(p, key);
    const a = document.createElement('audio'); a.autoplay = true; a.srcObject = stream; a.style.display = 'none'; a.raw = stream;
    if (this.prefs.outputId && a.setSinkId) a.setSinkId(this.prefs.outputId).catch(() => { });
    document.body.append(a); p[key] = a; this.applyVolume(p.uid); a.play?.().catch(() => { });
    if (kind === 'mic') this.watch(p.uid, stream, rx);
  }
  closeStream(uid) { this.autoPaused?.delete(uid); this.closedStreams.add(uid); this.applyVolume(uid); this.flow(uid, true); }
  openStream(uid) { this.autoPaused?.delete(uid); this.closedStreams.delete(uid); this.applyVolume(uid); this.flow(uid, false); }
  // pausa/retoma no servidor o que vem da transmissão de alguém: quem não está assistindo não gasta a banda (nem o servidor)
  flow(uid, paused) {
    if (this.tunnel) return this.tunnel.pause(uid, ['screen', 'screenaudio'], paused);
    const p = this.peers.get(uid); if (!p || !this.sfu?.ready) return;
    for (const [id, src] of p.consumers) if (src === 'screen' || src === 'screenaudio') this.sfuReq('pause', { consumer_id: id, paused }).catch(() => { });
  }
  // pausa só o VÍDEO da transmissão (o áudio dela continua): usado quando o quadro não está à vista
  flowVideo(uid, paused) {
    if (this.tunnel) { if (paused) (this.autoPaused ||= new Set()).add(uid); else this.autoPaused?.delete(uid); return this.tunnel.pause(uid, ['screen'], paused); }
    const p = this.peers.get(uid); if (!p || !this.sfu?.ready) return;
    if (paused) (this.autoPaused ||= new Set()).add(uid); else this.autoPaused?.delete(uid);
    for (const [id, src] of p.consumers) if (src === 'screen') this.sfuReq('pause', { consumer_id: id, paused }).catch(() => { });
  }
  // camada da transmissão pedida ao servidor: 0 = 1/4 da resolução (miniaturas), 2 = completa
  setStreamLayer(uid, spatial) {
    const pref = this.layerPref?.[uid], manual = pref === 0 || pref === 1 || pref === 2; if (manual) spatial = pref; // escolha manual do painel de qualidade vence a automática
    if (this.tunnel) { // pelo túnel, "automática" ainda é limitada pelo servidor ao que cabe na conexão do site
      const q = this.peers.get(uid), tag = spatial + (manual ? 'm' : '');
      if (q && q.layer !== tag) { q.layer = tag; this.tunnel.layer(uid, spatial, manual ? spatial : -1); }
      return;
    }
    const p = this.peers.get(uid); if (!p || !this.sfu?.ready || p.layer === spatial) return; p.layer = spatial;
    for (const [id, src] of p.consumers) if (src === 'screen') this.sfuReq('layers', { consumer_id: id, spatial }).catch(() => { });
  }
  // câmera de cada pessoa (SFU): a camada do simulcast que cabe no quadro em que aparece (0 = 1/4, 1 = metade, 2 = cheia)
  // e pausa no servidor quando o quadro não está à vista. Antes toda câmera chegava na camada cheia (~2 Mbps), mesmo numa
  // miniatura ou com a sala fora da tela.
  camFlow(uid, { layer, paused } = {}) {
    const p = this.peers.get(uid); if (!p || !this.sfu?.ready) return;
    const ids = [...p.consumers].filter(([, src]) => src === 'cam').map(([id]) => id);
    if (layer !== undefined && p.camLayer !== layer) { p.camLayer = layer; for (const id of ids) this.sfuReq('layers', { consumer_id: id, spatial: layer }).catch(() => { }); }
    if (paused !== undefined && !!p.camPaused !== paused) { p.camPaused = paused; for (const id of ids) this.sfuReq('pause', { consumer_id: id, paused }).catch(() => { }); }
  }
  // qualidade escolhida para uma transmissão: 'auto' | 0 | 1 | 2 (camada simulcast)
  setLayerPref(uid, v) {
    this.layerPref ||= {};
    if (v === 'auto') delete this.layerPref[uid]; else this.layerPref[uid] = v;
    const p = this.peers.get(uid); if (p) p.layer = undefined;
    this.setStreamLayer(uid, v === 'auto' ? 2 : v); this.onUpdate();
  }
  // estatísticas de RECEPÇÃO de uma transmissão (SFU): resolução/fps/bitrate reais do que chega, perda, codec, áudio
  async streamStats(uid) {
    if (this.tunnel) return this.tunnelStreamStats(uid);
    const p = this.peers.get(uid); if (!p || !this.sfu) return null;
    let vc = null, ac = null;
    for (const [id, src] of p.consumers) { const e = this.sfu.consumers.get(id); if (src === 'screen') vc = e?.c; else if (src === 'screenaudio') ac = e?.c; }
    if (!vc) return null;
    this._rs ||= new Map(); const now = performance.now(), out = { layerPref: this.layerPref?.[uid] ?? 'auto', layer: p.layer, audio: !!ac && !ac.closed && !ac.paused };
    try {
      for (const r of (await vc.getStats()).values()) {
        if (r.type !== 'inbound-rtp' || r.kind !== 'video') continue;
        const prev = this._rs.get(uid); this._rs.set(uid, { t: now, b: r.bytesReceived, f: r.framesDecoded, pl: r.packetsLost, pr: r.packetsReceived });
        Object.assign(out, { w: r.frameWidth || 0, h: r.frameHeight || 0, fps: Math.round(r.framesPerSecond || 0), jitter: r.jitter != null ? Math.round(r.jitter * 1000) : null, freezes: r.freezeCount || 0, decoder: r.decoderImplementation || '' });
        if (prev && now > prev.t) {
          const dt = (now - prev.t) / 1000, dl = r.packetsLost - prev.pl, dr = r.packetsReceived - prev.pr;
          out.kbps = Math.round((r.bytesReceived - prev.b) * 8 / dt / 1000);
          out.fps = Math.round((r.framesDecoded - prev.f) / dt);
          out.loss = dl + dr > 0 ? +(Math.max(0, dl) / (dl + dr) * 100).toFixed(1) : 0;
        }
      }
    } catch { return null; }
    out.quality = out.loss > 8 || out.freezes > 3 ? 'ruim' : out.loss > 2 ? 'média' : 'boa';
    return out;
  }
  // o mesmo, para o vídeo que chega pelo túnel (contado no próprio app: não há conexão WebRTC para consultar)
  tunnelStreamStats(uid) {
    const T = this.tunnel, p = this.peers.get(uid), v = T?.videoStats(uid); if (!p || !v) return null;
    this._rs ||= new Map(); const now = performance.now(), key = 'tun:' + uid, prev = this._rs.get(key);
    this._rs.set(key, { t: now, b: v.bytes, f: v.frames, c: v.cuts });
    const out = { tunnel: true, layerPref: this.layerPref?.[uid] ?? 'auto', audio: p.consumers.has('tun:screenaudio'), w: v.w, h: v.h, rtt: T.rtt, freezes: v.cuts, delay: v.delay, fps: null, kbps: null };
    if (prev && now > prev.t) { const dt = (now - prev.t) / 1000; out.fps = Math.max(0, Math.round((v.frames - prev.f) / dt)); out.kbps = Math.max(0, Math.round((v.bytes - prev.b) * 8 / dt / 1000)); }
    return out;
  }
  applyVolume(uid) {
    const p = this.peers.get(uid); if (!p) return;
    const master = this.testMute ? 0 : (this.prefs.volume ?? 100) / 100;
    this.setLevel(p, 'audioEl', this.prefs.mutedUsers?.[uid] ? 0 : this.volOf(uid) / 100 * master * this.duckOf(uid)); // "Mute" do menu do usuário
    this.setLevel(p, 'screenAudioEl', (this.streamVolumes[uid] ?? 100) / 100 * master);
    this.onVolume?.(uid);
  }
  // "Ouvir os últimos 15 segundos" (public/ouvir15.js): enquanto toca, a call ao vivo fica a 20%. Só no volume do elemento
  // de áudio: o ganho do WebAudio (que também vai para os clipes) fica como está. Desligar volta tudo ao que era
  setReplay(on) { const f = on ? .2 : 1; if (f === (this.replayDuck ?? 1)) return; this.replayDuck = f; for (const uid of this.peers.keys()) this.applyVolume(uid); }
  replayGain(uid) { return this.prefs.mutedUsers?.[uid] ? 0 : this.volOf(uid) / 100 * (this.prefs.volume ?? 100) / 100; } // o volume em que eu ouço a pessoa
  // orador prioritário: enquanto alguém com "Falar com prioridade" ligado fala, as outras vozes ficam a 25%
  // (prioLookup vem do estado de voz da sala, mantido pelo app; o servidor só deixa ligar quem tem a permissão)
  duckOf(uid) {
    if (!this._prioKey || this.prioLookup?.(uid)) return 1;
    return (this.prefs.prioDuck ?? 25) / 100;
  }
  prioCheck() {
    const k = [...this.speaking].filter(id => id !== this.myId && this.prioLookup?.(id)).sort().join();
    if (k === (this._prioKey || '')) return;
    this._prioKey = k; for (const id of this.peers.keys()) this.applyVolume(id);
  }
  // até 100% usa o volume do elemento; acima disso o áudio passa por um ganho WebAudio (com limitador para não estourar)
  setLevel(p, key, f) {
    const a = p[key]; if (!a) return;
    // ensurdecer silencia as vozes, mas não as transmissões (só ficam mudas se a transmissão foi fechada)
    a.muted = key === 'screenAudioEl' ? this.closedStreams.has(p.uid) : (this.deafened || this.modDeaf);
    const fx = key === 'audioEl' ? this.fxFor(p.uid) : null;
    let b = p[key + 'Boost']; const duck = this.replayDuck ?? 1;
    if (f <= 1 && !b && !fx) { a.volume = f * duck; return; }
    if (!b) {
      // até 100% sem efeito usa o volume do elemento; acima disso, ou com efeito de voz, o áudio passa pelo WebAudio (limitador no fim: nunca estoura)
      try {
        const ctx = this.getCtx(), src = ctx.createMediaStreamSource(a.raw), gain = ctx.createGain(), lim = ctx.createDynamicsCompressor(), dest = ctx.createMediaStreamDestination();
        lim.threshold.value = -3; lim.knee.value = 3; lim.ratio.value = 20; lim.attack.value = .002; lim.release.value = .15;
        src.connect(gain); gain.connect(lim).connect(dest);
        // o Chrome só entrega o áudio remoto ao WebAudio se o fluxo original estiver tocando em algum elemento (mudo)
        const hold = document.createElement('audio'); hold.muted = true; hold.srcObject = a.raw; hold.play?.().catch(() => { });
        b = p[key + 'Boost'] = { src, gain, hold, fx: null, fxNode: null };
        a.srcObject = dest.stream; a.play?.().catch(() => { });
      } catch { a.volume = Math.min(1, f) * duck; return; }
    }
    if (b.fx !== fx) this.rewireFx(p, b, fx);
    a.volume = duck; b.gain.gain.value = f;
  }
  // efeito que ESTE app deve aplicar na voz de uid: o que a pessoa escolheu, a menos que eu tenha desligado
  fxFor(uid) {
    const id = this.fxLookup?.(uid); // estado de voz da pessoa (S.voice), mantido pelo app
    if (!id || this.prefs.hearFx === false || this.prefs.noFxUsers?.[uid]) return null;
    return FX_IDS.includes(id) ? id : null;
  }
  rewireFx(p, b, fx) {
    const ctx = this.getCtx();
    b.src.disconnect(); b.fxNode?.stop(); b.fxNode = null; b.fx = fx;
    if (!fx) { b.src.connect(b.gain); return; }
    loadFx(ctx).then(() => {
      if (b.fx !== fx || b.fxNode) return; // mudou enquanto carregava
      b.src.disconnect();
      const n = createFx(ctx, fx); b.fxNode = n; b.src.connect(n.input); n.output.connect(b.gain);
    });
    b.src.connect(b.gain); // até carregar: voz normal
  }
  // efeito escolhido por outra pessoa mudou (VOICE_STATE): refaz o caminho do áudio dela
  setPeerFx(uid) { if (this.peers.has(uid)) this.applyVolume(uid); }
  // meu efeito: todo mundo que deixou os efeitos ligados ouve
  setFx(id) {
    this.fx = FX_IDS.includes(id) ? id : null;
    if (this.fx) this.prefs.lastFx = this.fx;
    this.sendState(); this.updateMonitor(); this.onUpdate();
  }
  // ouvir a própria voz com o efeito (use fone): o microfone que vai para a sala passa pelo mesmo efeito
  setMonitor(on) { this.monitorOn = !!on; this.updateMonitor(); }
  updateMonitor() {
    const m = this._mon; if (m) { m.src.disconnect(); m.node?.stop(); this._mon = null; }
    if (!this.monitorOn || !this.fx || !this.mic) return;
    const ctx = this.getCtx(), fx = this.fx;
    loadFx(ctx).then(() => {
      if (!this.monitorOn || this.fx !== fx || this._mon || !this.mic) return;
      const src = ctx.createMediaStreamSource(this.mic), node = createFx(ctx, fx), g = ctx.createGain(); g.gain.value = .8;
      src.connect(node.input); node.output.connect(g).connect(ctx.destination);
      this._mon = { src, node: { stop: () => { node.stop(); g.disconnect(); } } };
    });
  }
  // ---------- áudio dos clipes: tudo da Resenha (na transmissão ao vivo nada disso vai) ----------
  // minha voz COM o meu efeito (quem ouve aplica o efeito do lado de lá; no clipe tem que sair como a sala ouviu).
  // A trilha devolvida é sempre a mesma: trocar de microfone ou de efeito só religa por dentro, sem reiniciar a gravação.
  clipVoice() {
    if (!this.mic) return null;
    const ctx = this.getCtx(), c = this._clipMe ||= { dest: ctx.createMediaStreamDestination() };
    const fx = this.prefs.hearFx === false ? null : this.fx;
    if (c.mic !== this.mic || c.fx !== fx) {
      c.src?.disconnect(); c.node?.stop(); c.node = null; c.mic = this.mic; c.fx = fx;
      const src = c.src = ctx.createMediaStreamSource(this.mic);
      src.connect(c.dest); // até o efeito carregar: voz normal
      if (fx) loadFx(ctx).then(() => {
        if (c.src !== src || c.fx !== fx || c.node) return; // mudou enquanto carregava
        src.disconnect(); c.node = createFx(ctx, fx); src.connect(c.node.input); c.node.output.connect(c.dest);
      });
    }
    return c.dest.stream;
  }
  // sons do soundboard só para o clipe (tocam aqui por fora, sem sair nos alto-falantes; valem mesmo com o soundboard mudo)
  clipSounds() { const ctx = this.getCtx(); this._clipSb ||= ctx.createMediaStreamDestination(); return this._clipSb.stream; }
  // uid: a mesma pessoa tocou outro som, o anterior dela sai do clipe também (um som por pessoa, public/soundboard.js)
  async clipSound(url, volumePct = 100, maxSecs = 15, uid) {
    if (!this._clipSb) return; // nenhum clipe gravando
    const tok = {}, toks = this._clipSbTok ||= new Map(), by = this._clipSbBy ||= new Map(); if (uid) toks.set(uid, tok);
    try {
      const ctx = this.getCtx(), cache = this._sbBufs ||= new Map();
      let buf = cache.get(url);
      if (!buf) { buf = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer()); if (cache.size > 40) cache.clear(); cache.set(url, buf); }
      if (uid && toks.get(uid) !== tok) return; // enquanto carregava, a mesma pessoa já tocou outro
      const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = buf; g.gain.value = Math.min(2, volumePct / 100);
      if (uid) { try { by.get(uid)?.stop(); } catch { } by.set(uid, s); }
      s.connect(g).connect(this._clipSb); s.onended = () => { g.disconnect(); if (uid && by.get(uid) === s) by.delete(uid); }; s.start(); s.stop(ctx.currentTime + maxSecs);
    } catch { /* som inválido: o clipe segue sem ele */ }
  }
  // todas as fontes de áudio da Resenha que entram no clipe: minha voz (com efeito), a voz de cada um na sala
  // (como eu ouço, já com o efeito deles; inclui o bot de música) e o soundboard. O áudio da transmissão entra à parte.
  // g: a faixa separada de cada uma (clipstems.js)
  clipAudio() { return this.clipTracks().map(x => x.stream); }
  clipTracks() {
    const out = [{ g: 'me', stream: this.prefs?.clipVoiceOff ? null : this.clipVoice() }, { g: 'call', stream: this.clipSounds() }];
    for (const p of this.peers.values()) if (p.audioEl && !this.noClip?.(p.uid)) out.push({ g: 'call', stream: p.audioEl.srcObject || p.audioEl.raw }); // quem desligou "Permitir que minha voz entre em clipes" fica de fora
    return out.filter(x => x.stream);
  }
  unboost(p, key) { const b = p[key + 'Boost']; if (!b) return; b.src.disconnect(); b.fxNode?.stop(); b.hold.srcObject = null; delete p[key + 'Boost']; }
  // volumes por usuário ficam nas preferências (salvas e sincronizadas)
  get volumes() { return (this.prefs.userVolumes ||= {}); }
  get streamVolumes() { return (this.prefs.streamVolumes ||= {}); }
  // volume por usuário (0–1000%); 100% apaga o valor salvo
  // bot de música: um volume só para todos ("Música", "Música 2"… são usuários diferentes; com outro bot já tocando em outra
  // sala, o da sua sala era outro id e voltava a 100%). isMusicBot vem do app (estado de voz com bot.kind 'music').
  // Quem nunca mexeu ouve o bot a MUSIC_VOL_PADRAO (a 100% ele chegava alto demais); o ajuste fica sempre salvo, até o
  // 100%, para não voltar ao padrão.
  volOf(uid) { return this.volumes[uid] ?? (this.isMusicBot?.(uid) ? this.prefs.musicVolume ?? MUSIC_VOL_PADRAO : undefined) ?? 100; }
  defaultVol(uid) { return this.isMusicBot?.(uid) ? MUSIC_VOL_PADRAO : 100; } // tirar o mudo sem volume anterior volta a este
  setVolume(uid, v) {
    if (this.isMusicBot?.(uid)) {
      delete this.volumes[uid];
      this.prefs.musicVolume = v;
      for (const id of this.peers.keys()) if (this.isMusicBot(id)) this.applyVolume(id);
      return;
    }
    if (v === 100) delete this.volumes[uid]; else this.volumes[uid] = v; this.applyVolume(uid);
  }
  setStreamVolume(uid, v) { if (v === 100) delete this.streamVolumes[uid]; else this.streamVolumes[uid] = v; this.applyVolume(uid); }
  // "Quem fala" dos outros: pelo nível que vem em cada pacote de voz (extensão ssrc-audio-level, calculado por quem fala;
  // getSynchronizationSources, sem custo). Antes era um MediaStreamSource + Analyser por pessoa no AudioContext: ~2,5 pontos
  // de CPU por pessoa na sala (scripts/perf-call-states.mjs). O nível é a média do pacote (não o pico do medidor), por
  // isso limiar e folga próprios (SSRC_LOUD, SSRC_HOLD_MS: ~92% das amostras iguais ao medidor antigo com voz real).
  // Receptor sem isso (navegador antigo): o medidor de antes.
  watch(uid, stream, rx) {
    try {
      this.analysers.get(uid)?.src.disconnect(); // áudio da pessoa religado (reconexão/troca de trilha): o medidor antigo não fica pendurado no grafo
      if (rx && typeof rx.getSynchronizationSources === 'function') { this.analysers.set(uid, { src: { disconnect() { } }, rx, level: 0 }); return; }
      const ctx = this.getCtx(), src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser();
      an.fftSize = 512; src.connect(an); this.analysers.set(uid, { src, an, buf: new Uint8Array(an.fftSize), level: 0 });
    } catch { }
  }
  // voz primeiro (public/voiceguard.js): só mede com vídeo de alguém chegando, e só a voz de até 3 pessoas que falaram há
  // pouco (com muita perda o "falando" pisca)
  async voiceGuard() {
    const s = this.sfu, now = performance.now(); if (!s?.ready || this.tunnel) return;
    const cs = [...s.consumers.values()], seen = this._vgAt;
    if (!cs.some(e => (e.source === 'screen' && !this.closedStreams.has(e.uid) && !this.autoPaused?.has(e.uid)) || (e.source === 'cam' && !this.peers.get(e.uid)?.camPaused))) { seen.clear(); return; }
    for (const uid of this.speaking) if (uid !== this.myId) { const k = seen.get(uid); if (k) k.spoke = now; else if (seen.size < 3) seen.set(uid, { spoke: now }); }
    let worst = null, kbps = 0, voices = 0;
    for (const [uid, k] of seen) {
      const rx = now - k.spoke < 2000 && cs.find(e => e.uid === uid && e.source === 'mic')?.c.rtpReceiver; if (!rx) { seen.delete(uid); continue; }
      let a = null, tr = null; for (const r of (await rx.getStats()).values()) { if (r.type === 'inbound-rtp' && r.kind === 'audio') a = r; else if (r.type === 'transport') tr = r; }
      const p = k.p; k.p = a && { t: performance.now(), id: a.ssrc, n: a.totalSamplesReceived || 0, c: (a.concealedSamples || 0) - (a.silentConcealedSamples || 0), l: a.packetsLost || 0, r: a.packetsReceived || 0, b: tr?.bytesReceived || 0 };
      if (!p || !a || p.id !== a.ssrc || k.p.t - p.t > 1500) continue;
      const dn = k.p.n - p.n, dl = Math.max(0, k.p.l - p.l), dr = k.p.r - p.r; voices++; if (dn <= 0) continue;
      const gap = Math.max(0, k.p.c - p.c) / dn; kbps = Math.max(kbps, (k.p.b - p.b) * 8 / (k.p.t - p.t));
      if (!worst || gap > worst.gap) worst = { gap, lost: dl + dr ? dl / (dl + dr) : 0 };
    }
    if (this.sfu === s && kbps && guardStep(this._vg, worst, now)) { this._vgAsks = (this._vgAsks || 0) + 1; await this.sfuReq('slow', { kbps: guardBudget(kbps, voices) }); }
  }
  // lista de quem fala, do servidor; some 300 ms depois da última vez na lista (a mesma folga do medidor daqui)
  onSfuSpeaking(d) { const now = performance.now(); this.srvAt ||= new Map(); this.srvNow = new Set(d?.ids || []); for (const id of this.srvNow) this.srvAt.set(id, now); }
  poll() {
    let changed = false;
    let srv = null; // vozes pausadas: quem fala vem do servidor
    if (this.sfu?.voiceOff && this.sfu.srvLevels) { const now = performance.now(); srv = new Set(); for (const [id, t] of this.srvAt || []) if (this.srvNow?.has(id) || now - t < 300) srv.add(id); }
    if (srv) for (const uid of [...this.speaking]) if (uid !== this.myId && !srv.has(uid)) { this.speaking.delete(uid); changed = true; }
    if (srv) for (const uid of srv) if (uid !== this.myId && !this.speaking.has(uid) && this.analysers.has(uid)) { this.speaking.add(uid); changed = true; }
    for (const [uid, a] of this.analysers) {
      if (srv && uid !== this.myId) continue;
      if (a.rx) { // nível do último pacote; sem pacote recente (mutou, saiu, DTX) = silêncio
        const s = a.rx.getSynchronizationSources()[0];
        a.level = s && performance.timeOrigin + performance.now() - s.timestamp < SSRC_FRESH_MS ? s.audioLevel : 0;
      } else {
        a.an.getByteTimeDomainData(a.buf);
        let peak = 0; for (const v of a.buf) peak = Math.max(peak, Math.abs(v - 128));
        a.level = peak / 128;
      }
      const mine = uid === this.myId;
      const loud = a.level > (mine ? .03 : a.rx ? SSRC_LOUD : .04) && !(mine && (this.muted || this.deafened || this.modMute || this.modDeaf || !this.micEnabled()));
      const now = performance.now(); if (loud) a.at = now;
      const on = loud || (a.at > 0 && now - a.at < (a.rx ? SSRC_HOLD_MS : 300) && !(mine && (this.muted || this.deafened)));
      if (on !== this.speaking.has(uid)) { on ? this.speaking.add(uid) : this.speaking.delete(uid); changed = true; }
    }
    if (changed) { this.prioCheck(); this.onUpdate(true); }
    this.onLevel?.(this.analysers.get(this.myId)?.level || 0);
  }

  micEnabled() { return this.prefs.inputMode !== 'ptt' || this.ptt; }
  applyMute() {
    this.mic?.getAudioTracks().forEach(t => (t.enabled = !this.muted && !this.deafened && !this.modMute && !this.modDeaf && !this.testMute && this.micEnabled()));
    // microfone fechado por qualquer motivo (mudo, ensurdecido, moderação, teste, apertar-para-falar solto): a cadeia
    // para e a IA de ruído não processa nada. O teste de microfone aberto mantém o medidor vivo
    const closed = this.muted || this.deafened || this.modMute || this.modDeaf || this.testMute || !this.micEnabled();
    this.micGraph?.setIdle?.(closed && !this.micHold);
  }
  // teste de microfone das Configurações aberto durante a chamada: microfone e áudio da sala ficam silenciados até o teste acabar
  // (não mexe no mutar/ensurdecer escolhido pela pessoa; ao parar o teste tudo volta como estava)
  setTestMute(on) { if (!!this.testMute === !!on) return; this.testMute = !!on; this.afterAudioChange(); }
  holdMic(on) { this.micHold = Math.max(0, (this.micHold || 0) + (on ? 1 : -1)); this.applyMute(); }
  setPtt(down) { if (this.ptt === down) return; this.ptt = down; this.applyMute(); this.onUpdate(true); }
  // mutado/ensurdecido pela moderação (estado de voz mod_mute/mod_deaf): o servidor já não repassa; aqui o microfone também fecha
  setModeration(mute, deaf) { if (!!this.modMute === !!mute && !!this.modDeaf === !!deaf) return; this.modMute = !!mute; this.modDeaf = !!deaf; this.afterAudioChange(); }
  toggleMute() { const wasDeaf = this.deafened; this.muted = !this.muted; if (!this.muted && this.deafened) this.deafened = false; playSound(wasDeaf && !this.deafened ? 'undeafen' : this.muted ? 'mute' : 'unmute'); this.afterAudioChange(); }
  toggleDeaf() { this.deafened = !this.deafened; this.muted = this.deafened; playSound(this.deafened ? 'deafen' : 'undeafen'); this.afterAudioChange(); }
  afterAudioChange() { this.applyMute(); for (const uid of this.peers.keys()) this.applyVolume(uid); this.sendState(); this.onUpdate(); }
  // várias mudanças na mesma rodada (mutar + câmera, atalho repetido) viram UMA mensagem ao servidor, com o estado final
  sendState() { if (!this.channelId || this._stQ) return; this._stQ = true; queueMicrotask(() => { this._stQ = false; this.sendStateNow(); }); }
  // Ensurdecido e com a janela escondida/minimizada, ninguém ouve nem vê quem fala: o servidor para de mandar a voz dos outros
  // (~40 kbps e uma decodificação Opus por pessoa falando). Volta na hora ao reabrir a janela ou ao desensurdecer.
  // Transmitindo, não pausa (o clipe com F8 leva a voz da sala).
  // Ensurdecido: as vozes dos outros pausam no servidor (não chegam: menos banda e processador) e quem está falando vem
  // do próprio servidor (SFU_SPEAKING, medido pelo mediasoup). Servidor sem isso ('levels' falha): como antes, só pausa com a
  // janela escondida, porque o medidor daqui precisa do áudio para acender o "falando".
  syncVoiceFlow() {
    if (this.tunnel) return this.tunnel.setOff(this.deafened || this.modDeaf); // pelo túnel: ensurdecido, as vozes param de chegar
    const s = this.sfu; if (!s?.ready) return;
    // booleano de verdade: modDeaf começa undefined (só setModeration o define) e "undefined !== false" pedia 'levels' de
    // novo a cada resposta, em laço (~10 pedidos/s por pessoa na chamada, cada um com um 'pause' de paused: undefined)
    const want = !!((this.deafened || this.modDeaf) && !this.screen);
    if (want !== !!s.levelsOn && s.srvLevels !== false) {
      s.levelsOn = want;
      this.sfuReq('levels', { on: want }).then((r) => { s.srvLevels = true; if (s.levelsOn) this.onSfuSpeaking(r); this.syncVoiceFlow(); }, () => { s.srvLevels = false; this.syncVoiceFlow(); });
    }
    const off = want && (document.hidden || s.srvLevels === true);
    if (!!s.voiceOff === off) return; s.voiceOff = off;
    for (const [id, x] of s.consumers) if (x.source === 'mic') this.sfuReq('pause', { consumer_id: id, paused: off }).catch(() => { });
  }
  // nome do que está sendo transmitido, para quem assiste ("Fulano — Counter-Strike 2"): só de janela de JOGO (o título de
  // outras janelas pode ter coisa pessoal: aba do navegador, nome de arquivo). Tela inteira: quem assiste usa o "Jogando X".
  streamTitle() {
    const si = this.screenOpts?.srcInfo; if (!si || si.type !== 'window' || !(si.game || si.fullscreen)) return null;
    const t = String(si.name || '').replace(/[™®]/g, '').replace(/\s+/g, ' ').trim(); return t ? t.slice(0, 80) : null;
  }
  sendStateNow() { if (!this.channelId) return; this.syncVoiceFlow(); this.send('VOICE_STATE', { mute: this.muted || this.deafened || !!this.testMute, deaf: this.deafened || !!this.testMute, video: !!this.cam, screen: !!this.screen, screenNote: (this.screen && this.screenNote) || null, screenTitle: (this.screen && this.streamTitle()) || null, fx: this.fx || null, mirror: !!this.prefs?.camMirror, clips: !!this.clipRec, noclip: !!this.prefs?.clipVoiceOff, prio: !!this.prio }); }

  // um pedido de cada vez: clicar de novo enquanto a câmera/tela abre não abre outra (antes cada clique abria uma câmera,
  // só a última ficava no app e as outras continuavam ligadas, com a luz da câmera acesa, até fechar o app)
  // Parar continua imediato; a trava só vale enquanto abre.
  once(key, fn) { if (this[key]) return this[key]; const p = this[key] = fn(); p.finally(() => { if (this[key] === p) this[key] = null; }).catch(() => { }); return p; }
  // permissões Falar/Vídeo da sala (estado de voz no_speak/no_video, vindo do servidor)
  setRoomPerms(noSpeak, noVideo) { this.noSpeak = !!noSpeak; this.noVideo = !!noVideo; if (noVideo) { if (this.cam) this.stopLocal('cam'); if (this.screen) this.stopLocal('screen'); } this.onUpdate(); }
  toggleCam() { if (!this.cam && this.noVideo) return Promise.reject(new Error('Você não tem permissão de vídeo nesta sala: câmera e transmissão de tela estão bloqueadas pela moderação.')); return this.cam ? Promise.resolve(this.stopLocal('cam')) : this.once('_camBusy', () => this.toggleCamNow()); }
  async toggleCamNow() {
    if (this.cam) return this.stopLocal('cam');
    const cid = this.channelId;
    try {
      this.cam = await navigator.mediaDevices.getUserMedia({ video: { deviceId: this.prefs.videoId ? { exact: this.prefs.videoId } : undefined, height: { ideal: +(this.prefs.camRes || 720) }, width: { ideal: Math.round(+(this.prefs.camRes || 720) * 16 / 9) }, frameRate: { ideal: +(this.prefs.camFps || 30) } } });
    } catch (e) { throw new Error('Não foi possível acessar a câmera: ' + (e.message || e.name)); }
    if (!this.channelId || this.channelId !== cid) { this.cam?.getTracks().forEach(t => t.stop()); this.cam = null; return; } // saiu da sala enquanto abria
    this.publish('cam', this.cam); playSound('camOn');
  }
  // trocar de câmera durante a chamada (menu de opções da chamada): abre a nova e troca a faixa no lugar, sem desligar o vídeo
  // para quem assiste. Câmera desligada: só a preferência muda (vale na próxima vez que ligar).
  switchCam() { return this.cam ? this.once('_camBusy', () => this.switchCamNow()) : Promise.resolve(); }
  async switchCamNow() {
    const old = this.cam; if (!old) return;
    let next;
    try {
      next = await navigator.mediaDevices.getUserMedia({ video: { deviceId: this.prefs.videoId ? { exact: this.prefs.videoId } : undefined, height: { ideal: +(this.prefs.camRes || 720) }, width: { ideal: Math.round(+(this.prefs.camRes || 720) * 16 / 9) }, frameRate: { ideal: +(this.prefs.camFps || 30) } } });
    } catch (e) { throw new Error('Não foi possível abrir esta câmera: ' + (e.message || e.name)); }
    if (this.cam !== old) { next.getTracks().forEach(t => t.stop()); return; } // desligou ou saiu enquanto abria
    const track = next.getVideoTracks()[0];
    if (this.sfu) await this.sfuProduce('cam', track);
    else for (const p of this.peers.values()) { const s = p.senders.camvideo; if (s) await s.replaceTrack(track).catch(() => { }); }
    this.cam = next; old.getTracks().forEach(t => t.stop());
    this.onUpdate();
  }
  publish(kind, stream) {
    if (this.tunnel) { this.tunnelVideo(kind); this.sendState(); this.onUpdate(); return; } // pelo túnel: vídeo comprimido aqui (public/voztunnel-video.js)
    if (this.sfu) {
      (kind === 'screen' ? this.sfuPublishScreen() : this.sfuProduce(kind, stream.getVideoTracks()[0])).catch(e => { console.warn('produce', e); this.error = e.message; this.onUpdate(); });
    } else for (const p of this.peers.values()) {
      this.sendMeta(p.uid);
      stream.getTracks().forEach(t => { p.senders[kind + t.kind] = this.p2pAdd(p.pc, t, stream); });
      this.tuneSender(p, kind + 'video', kind);
    }
    this.sendState(); this.onUpdate();
  }
  stopLocal(kind) {
    const s = this[kind]; if (!s) return;
    if (this.tunnel) { this.tunnel.setVideo(kind, null); if (kind === 'screen') this.tunnel.setAudio('screenaudio', null); }
    if (this.sfu) { this.sfuStop(kind); if (kind === 'screen') this.sfuStop('screenaudio'); }
    else for (const p of this.peers.values()) for (const t of s.getTracks()) { const snd = p.senders[kind + t.kind]; if (snd) { try { p.pc.removeTrack(snd); } catch { } delete p.senders[kind + t.kind]; } }
    if (kind === 'screen') { this._tapFor = null; this._natNoCodec = false; if (this._overOn != null) window.lcDesktop?.watchSourceOver?.(null)?.catch?.(() => { }); this._overOn = null; this._overHid = false; this.stopNative(); this._natWinId = null; this.capHist = null; this.stopAppAudio(); clearInterval(this._gt); this.gov = null; clearInterval(this._ew); clearInterval(this._fse); if (this._hwTrial && !this._hwTrial.done) { this._hwTrial = null; this._hw = true; } /* teste do VP8 interrompido: a próxima começa na placa e pode testar de novo */ this.fse = null; clearInterval(this._sw); clearInterval(this._bk); clearInterval(this._src); this.captureFps = null; this.captureBlack = false; this.screenNote = null; }
    s.getTracks().forEach(t => t.stop()); this[kind] = null;
    playSound(kind === 'cam' ? 'camOff' : 'selfStreamStop');
    this.sendState(); this.onUpdate();
  }
  // amostra de qualidade (a cada 5 s durante a chamada): lê todas as conexões e entrega ao coletor (public/callqual.js)
  async qualitySample() {
    const q = this._cq; if (!q || this._cqBusy) return;
    const pcs = this.sfu ? [this.sfu.send, this.sfu.recv].filter(Boolean) : [...this.peers.values()].map(p => p.pc).filter(Boolean);
    if (!pcs.length) return;
    this._cqBusy = true;
    try { const reps = []; for (const pc of pcs) { try { reps.push(await pc.getStats()); } catch { } } const up = this.sfu ? await this.upStats() : null; if (this._cq === q) q.add(reps, this.sfu ? 'sfu' : 'p2p', up, this.videoKinds(), this.screenSample()); }
    finally { this._cqBusy = false; }
  }
  // sua transmissão nesta amostra (telemetria): caminho, motivo de não ser o nativo, altura pedida e, no nativo, o enviado
  screenSample() {
    const vt = this.screen?.getVideoTracks()[0]; if (!vt || vt.readyState !== 'live') return null;
    const o = this.screenOpts || {}, n = this.native;
    let want = o.res === 'source' ? 0 : +o.res || 0;
    if (!want) { const st = vt.getSettings?.() || {}; want = n ? 0 : st.height || 0; } // "Fonte": a altura que a captura entrega
    if (n && !n.pending) return { path: 'native', want: want || n.h || 0, h: n.stats?.h || n.h || 0, fps: n.stats?.fps ?? null };
    if (n) return null; // nativo ainda começando
    return { path: 'chromium', why: this._natWhy || (window.lcDesktop?.nativeCapable ? 'other' : 'web'), want };
  }
  // de que tipo é cada vídeo (id da faixa -> 'cam' | 'screen'), recebidos e os seus: a qualidade separa câmera de transmissão
  videoKinds() {
    const m = new Map(), put = (st, k) => { for (const t of st?.getVideoTracks?.() || []) m.set(t.id, k); };
    for (const p of this.peers.values()) for (const [k, st] of Object.entries(p.streams || {})) put(st, k === 'screen' ? 'screen' : 'cam');
    put(this.cam, 'cam'); put(this.screen, 'screen');
    return m;
  }
  // perda real da voz que você envia, contada pelo servidor: { count, lost } acumulados, ou null (sem voz saindo / servidor antigo).
  // (o fractionLost que o navegador recebe no SFU é a pior perda entre quem te ouve, não a sua: ver server/sfu.js 'upstats')
  async upStats() {
    if (!this.sfu?.producers?.mic) return null;
    try { const r = await Promise.race([this.sfuReq('upstats'), new Promise((_, no) => setTimeout(() => no(new Error('tempo')), 3000))]); return Number.isFinite(r?.count) ? r : null; } catch { return null; }
  }
  // latência (ms): até o servidor no SFU; pior par na malha; null se ainda não há medida
  async ping() {
    const rtts = [];
    // o par em uso (selectedCandidatePairId): os outros pares que deram certo no começo (rede local, IPv6, furo) ficam com
    // um tempo velho e mostravam um ping que não era o do caminho da voz
    const read = async (src) => {
      try {
        const rep = await src.getStats(), all = [...rep.values()], sel = all.find(r => r.type === 'transport' && r.selectedCandidatePairId)?.selectedCandidatePairId;
        const pairs = all.filter(r => r.type === 'candidate-pair' && r.currentRoundTripTime != null && (sel ? r.id === sel : r.nominated && r.state === 'succeeded'));
        for (const r of pairs) rtts.push(Math.round(r.currentRoundTripTime * 1000));
      } catch { }
    };
    if (this.tunnel) return this.tunnel.rtt;
    if (this.sfu) { await read(this.sfu.send); if (!rtts.length && this.sfu.recv) await read(this.sfu.recv); return rtts.length ? Math.min(...rtts) : null; }
    for (const p of this.peers.values()) if (p.pc) await read(p.pc);
    return rtts.length ? Math.max(...rtts) : null;
  }
  // diagnóstico da conexão com o servidor: protocolo (UDP é o ideal; TCP = UDP bloqueado, mais atraso), perda de pacotes
  // nos dois sentidos e oscilação (jitter) da voz que chega. Deltas desde a última leitura.
  async connInfo() {
    if (this.tunnel) return { proto: this.tunnel.ready ? 'tunnel' : null, candidate: null, sendLoss: null, recvLoss: null, jitterMs: null, tunnel: true };
    const s = this.sfu; if (!s?.send) return null;
    // v6: diagnóstico de quem está fora da VPN (o servidor anuncia o IPv6 público além do IP da VPN, server/sfu.js):
    // local = esta internet tem IPv6 público; sent/answered = testes de conexão enviados ao IPv6 do servidor e respondidos
    const out = { proto: null, candidate: null, sendLoss: null, recvLoss: null, jitterMs: null, v6: { local: false, remote: !!s.has6, sent: 0, answered: 0 }, relay: { v4: false, v6: false, sent: 0, answered: 0 } };
    const pub6 = (a) => typeof a === 'string' && a.includes(':') && /^[23]/.test(a);
    let lost = 0, recv = 0, jit = [];
    for (const t of [s.send, s.recv].filter(Boolean)) {
      try {
        const rep = await t.getStats(), byId = new Map([...rep.values()].map(r => [r.id, r]));
        for (const r of rep.values()) {
          if (r.type === 'local-candidate' && pub6(r.address)) out.v6.local = true;
          if (r.type === 'local-candidate' && r.candidateType === 'relay') out.relay[String(r.address || '').includes(':') ? 'v6' : 'v4'] = true; // TURN entregou endereço IPv4/IPv6
          if (r.type === 'candidate-pair' && byId.get(r.localCandidateId)?.candidateType === 'relay') { out.relay.sent += r.requestsSent || 0; out.relay.answered += r.responsesReceived || 0; } // testes pelo TURN
          if (r.type === 'candidate-pair' && pub6(byId.get(r.remoteCandidateId)?.address) && byId.get(r.localCandidateId)?.candidateType !== 'relay') { out.v6.sent += r.requestsSent || 0; out.v6.answered += r.responsesReceived || 0; }
          if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded' && !out.proto) { const lc = byId.get(r.localCandidateId); out.proto = lc?.protocol || null; out.candidate = lc?.candidateType || null; }
          if (r.type === 'inbound-rtp' && r.kind === 'audio') { lost += Math.max(0, r.packetsLost || 0); recv += r.packetsReceived || 0; if (r.jitter != null) jit.push(r.jitter * 1000); }
        }
      } catch { }
    }
    // perda saindo: pelo servidor (o RTCP do SFU traz a pior perda entre quem te ouve, que não é culpa da sua rede)
    const up = await this.upStats(), pu = this._ciUp; this._ciUp = up;
    if (up && pu && up.count >= pu.count && up.lost >= pu.lost) { const dl = up.lost - pu.lost, dr = up.count - pu.count; if (dl + dr > 0) out.sendLoss = dl / (dl + dr); }
    const prev = this._ci; this._ci = { lost, recv };
    if (prev && recv > prev.recv) { const dl = lost - prev.lost, dr = recv - prev.recv; out.recvLoss = Math.max(0, dl) / (Math.max(0, dl) + dr); }
    if (jit.length) out.jitterMs = Math.round(Math.max(...jit));
    return out;
  }
  // estatísticas simples de qualidade (para o painel de conexão)
  async stats() {
    const out = [];
    if (this.tunnel) { for (const p of this.peers.values()) out.push({ uid: p.uid, state: 'pelo túnel (conexão do site)', rtt: this.tunnel.rtt, kbpsIn: 0 }); return out; }
    if (this.sfu) { // uma conexão só (com o servidor); repete a latência para cada participante
      let rtt = null;
      try { for (const r of (await this.sfu.send.getStats()).values()) if (r.type === 'candidate-pair' && r.nominated && r.currentRoundTripTime != null) rtt = Math.round(r.currentRoundTripTime * 1000); } catch { }
      const state = this.sfu.recv?.connectionState || 'new';
      for (const p of this.peers.values()) out.push({ uid: p.uid, state: `${state} (via servidor)`, rtt, kbpsIn: 0 });
      return out;
    }
    for (const p of this.peers.values()) {
      let rtt = null, kbpsIn = 0;
      try { for (const r of (await p.pc.getStats()).values()) { if (r.type === 'candidate-pair' && r.nominated && r.currentRoundTripTime != null) rtt = Math.round(r.currentRoundTripTime * 1000); } } catch { }
      out.push({ uid: p.uid, state: p.pc.connectionState, rtt, kbpsIn });
    }
    return out;
  }
}
// os métodos da transmissão de tela (public/voicetela.js) voltam para a classe como se estivessem nela (não enumeráveis)
for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(screenMethods({ playSound, captureMode, capFps, setSender, ENC, isGameShare, bitrateFor, NATIVE_RESTARTS, GOV_BAD, gameCoversMon, TUNNEL_FITS, NATIVE_NOUDP_MS, GOV_TICK, FSE_TICK, CAP_HIST_MAX, nativeWhy, frameMax, NATIVE_UDP_TRIES, NATIVE_SENT_MS, NATIVE_RESTART_WIN, NATIVE_RESTART_DELAY, NATIVE_NOUDP_SHORT_MS, NATIVE_NOPUNCH_MS, NATIVE_MIN_FPS, NATIVE_LIVE_MS, NATIVE_LIVE_MAX_MS, NATIVE_FATAL, GOV_VIEWERS_MS, GOV_TRIAL_READS, FSE_FROZEN_TICKS, FSE_CONFIRM_TICKS, CAPTURE_METHODS, lightFps })))) Object.defineProperty(Voice.prototype, k, { ...d, enumerable: false });

// sons de interface (entrar/sair/chamada) sintetizados — sem arquivos
export function playTone(kind, volume = .15) {
  try {
    const ctx = playTone.ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    ctx.resume?.();
    const seqs = { join: [[660, 0], [880, .09]], leave: [[880, 0], [520, .09]], mute: [[500, 0]], unmute: [[740, 0]], ring: [[740, 0], [988, .16], [740, .5], [988, .66]], msg: [[880, 0]] };
    for (const [f, t] of seqs[kind] || []) {
      const o = ctx.createOscillator(), g = ctx.createGain(), at = ctx.currentTime + t;
      o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(volume, at); g.gain.exponentialRampToValueAtTime(.001, at + .14);
      o.connect(g).connect(ctx.destination); o.start(at); o.stop(at + .15);
    }
    clearTimeout(ctx._nap); ctx._nap = setTimeout(() => { if (ctx.state !== 'closed') ctx.suspend().catch(() => { }); }, 4000); // dorme sem som tocando
  } catch { }
}
