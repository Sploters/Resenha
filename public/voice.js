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
// voz pelo túnel (voztunnel.js e voztunnel-video.js): só baixam ao entrar numa chamada, fora da abertura do app. As
// checagens de suporte ficam aqui (iguais às de lá) porque são síncronas
const tunnelSupported = () => typeof AudioEncoder === 'function' && typeof AudioDecoder === 'function' && typeof AudioWorkletNode === 'function' && typeof WebSocket === 'function';
const videoTunnelSupported = () => typeof VideoEncoder === 'function' && typeof VideoDecoder === 'function' && typeof VideoFrame === 'function';
let VT = null; const loadTunnel = () => import('./voztunnel.js').then(m => (VT = m));

const NS = '/vendor/ns';
const loadedModules = new WeakMap();
let nsLib;
const wasmCache = {}; // modo de ruído -> Promise<ArrayBuffer> do modelo
// pré-carrega, com o app ocioso, o que a 1ª entrada na voz precisaria baixar: a biblioteca do SFU e, se a pessoa usa a IA
// de ruído, a biblioteca e o modelo dela (antes tudo isso entrava no tempo de "entrar na voz")
export function prewarmVoice(prefs) {
  const go = () => {
    import('/vendor/msc/mediasoup-client.js').catch(() => { });
    const mode = prefs?.noiseMode;
    if (mode === 'rnnoise' || mode === 'gtcrn') import(`${NS}/index.js`).then((lib) => {
      nsLib ||= lib;
      loadWasm(mode).catch(() => { });
      if (mode === 'gtcrn' && prefs.vadGate !== false) loadWasm('rnnoise').catch(() => { }); // detector de voz da porta
    }).catch(() => { });
  };
  // 4 s depois da abertura: antes o "ocioso" chegava em ~1 s e os 41 KB disputavam a rede com as fotos da tela inicial
  setTimeout(() => (window.requestIdleCallback || ((f) => setTimeout(f, 0)))(go, { timeout: 8000 }), 4000);
  warmVideoEncoders(); // já na abertura: a placa pode levar mais de 10 s para responder (abaixo)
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
export const GOV_TICK = 2000, GOV_BAD = 3, GOV_VIEWERS_MS = 10e3, GOV_TRIAL_READS = 5; // controle da transmissão (govTick): leitura a cada 2 s, 6 s ruins para descer
// codificador real da transmissão pelo Chromium (encWatchStart): leitura a cada 2 s; 15 leituras (30 s) com a placa enviando
// menos de 60% do capturado para testar o VP8; 10 leituras (20 s) de teste; só com 8 núcleos ou mais (o VP8 é no processador)
export const ENC = { tick: 2000, slow: 15, trial: 10, cpus: 8 };
export const NATIVE_RESTARTS = 3, NATIVE_RESTART_WIN = 30e3, NATIVE_RESTART_DELAY = 1000;
// "nenhum metodo de captura nativa": o programa já tentou WGC e DXGI (e recriou cada um) e nenhum serviu: reiniciar não ajuda
const NATIVE_FATAL = /janela transmitida foi fechada|nenhum codificador|não encontrado|desktop sem suporte|nenhum metodo de captura nativa|^furo:/i;
// furo no CGNAT que não abriu para o programa nativo: não tenta de novo por este tempo (vai direto pelo Chromium)
const NATIVE_NOPUNCH_MS = 10 * 60e3;
// método de captura (Configurações > Transmissão): 'auto' escolhe entre WGC e DXGI pelo que a captura entrega de verdade;
// 'wgc'/'dxgi' forçam um; 'chromium' nunca usa o programa nativo; 'classic' = o caminho da versão anterior (só WGC).
export const CAPTURE_METHODS = { auto: 'Automático', wgc: 'Forçar WGC', dxgi: 'Forçar DXGI', chromium: 'Forçar Chromium', classic: 'Clássico (versão anterior)' };
export const captureMode = (prefs) => (CAPTURE_METHODS[prefs?.captureMethod] ? prefs.captureMethod : 'auto');
const CAP_HIST_MAX = 60;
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
const TUNNEL_FITS = 8e6; // o que passa pelo túnel (server/sfu.js TUNNEL_VIDEO_KBPS)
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
const gameCoversMon = (si) => !!si && si.type === 'window' && (!!si.fullscreen || !!(si.game && si.nearFull));
const nativeWhy = (c) => c.code || (/Só no app/.test(c.reason || '') ? 'web' : /Windows 10.*borda|borda amarela/.test(c.reason || '') ? 'win10'
  : /não encontrado/.test(c.reason || '') ? 'noexe' : /captura de tela necessária/.test(c.reason || '') ? 'nocap' : /codificador/.test(c.reason || '') ? 'nohw' : 'other');
export const capFps = (fps) => ({ ideal: +fps, max: Math.ceil(+fps * 1.25) });
// game: jogo com "Vídeo mais fluido" (a tela inteira muda o tempo todo). Com a taxa de tela comum (1080p60 = 7,2 Mbps)
// um jogo de corrida saía muito comprimido (Need for Speed, codificador AMD): +50% a 60 FPS ou mais, +25% abaixo.
// Quem assiste sem banda para isso continua na camada leve; o ajuste automático baixa se a rede não aguentar.
const bitrateFor = (res, fps, mbps, game = false) => {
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
// de áudio ainda). Falha aqui não importa: a montagem tenta de novo e trata o erro.
export function warmMic(prefs, ctx) {
  const mode = prefs.noiseMode || 'standard', ai = mode === 'rnnoise' || mode === 'gtcrn', smart = vadGateOn(prefs);
  if (!ai && !prefs.gate && prefs.agc !== true) return Promise.resolve();
  const job = [], soft = (p) => job.push(Promise.resolve(p).catch(() => { }));
  if (ai || prefs.gate) soft(loadNs().then(() => Promise.all([
    mode === 'rnnoise' || (mode === 'gtcrn' && smart) ? loadWasm('rnnoise') : null,
    mode === 'gtcrn' ? loadWasm('gtcrn') : null])));
  if (ctx) {
    if (fanFilterOn(prefs)) soft(ensureModule(ctx, 'fanfilter', '/fanfilter-worklet.js'));
    if (ai && smart) soft(ensureModule(ctx, 'vadgate', '/vadgate-worklet.js'));
    if (mode === 'gtcrn' || (mode === 'rnnoise' && !smart)) soft(ensureModule(ctx, mode));
    if (prefs.gate) soft(ensureModule(ctx, 'noiseGate'));
    if (prefs.agc === true) soft(ensureModule(ctx, 'agc', '/agc-worklet.js'));
  }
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
  // mouse em cima de uma sala de voz: deixa filtro de ruído e modelos prontos antes do clique (o contexto fica dormindo)
  prewarm() {
    if (this.channelId || this._joinTo || this._warmed) return;
    this._warmed = true;
    const c = this.getCtx(); warmMic(this.prefs, c); this.sleepCtx();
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
    this.sfuResync().catch(() => { });
  }
  // a conexão com o servidor caiu (public/gateway.js): pedidos ao SFU e SFU_REJOIN esperam a retomada (VOICE_RESUME); um
  // SFU_REJOIN pela conexão nova antes dela era recusado (ainda não é a conexão da sala) e tirava a pessoa da sala
  linkDown() { if (!this.channelId) return; this._linkDown = true; this._drops = (this._drops || 0) + 1; }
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
      } catch (e) { this.mic = null; micErr = e.message || 'Não foi possível acessar o microfone (entrando como ouvinte).'; }
    })();
    this.channelId = channelId; this.joinedAt = Date.now();
    clearInterval(this.timer); this.timer = setInterval(() => this.poll(), 100);
    this._mw = newMicWatch(); this._tm = newTalkMuted(); this._mfix = null; clearInterval(this._mwT); this._mwT = setInterval(() => this.micWatch(), 250); // vigia da captura do microfone
    this._aw = newAudioWatch(); clearInterval(this._awT); this._awT = setInterval(() => this.audioWatch(), 5000); // vigia do envio de áudio (public/audiowatch.js)
    this._cq = new CallQuality(); clearInterval(this._cqT); this._cqT = setInterval(() => this.qualitySample(), SAMPLE_MS); // qualidade técnica (public/callqual.js)
    this._jt = { sent: performance.now() }; this.send('VOICE_JOIN', { channel_id: channelId, ...(this.roomPass[channelId] ? { password: this.roomPass[channelId] } : {}), ...(!silent && this.entryFor?.(channelId) ? { entry: this.entryFor(channelId) } : {}) }); // senha da sala (public/voicerooms.js)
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
    clearInterval(this._cqT); this._cqT = null; let quality = null;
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
  sleepCtx() { setTimeout(() => { if (!this.channelId && !this._joinTo && this.ctx?.state === 'running') this.ctx.suspend().catch(() => { }); }, 1500); }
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
  sfuReq(op, d = {}) {
    const rid = (this.rid = (this.rid || 0) + 1);
    return new Promise((resolve, reject) => {
      (this.pending ||= new Map()).set(rid, { resolve, reject });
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
  async sfuTransport(sfu, dir) {
    const info = await this.sfuReq('transport', { dir, v: sfu.v });
    if (info.iceCandidates?.some(c => /^[23][0-9a-f]*:/i.test(c.address || ''))) sfu.has6 = true; // o servidor anuncia IPv6 público (connInfo)
    const t = sfu.device[dir === 'send' ? 'createSendTransport' : 'createRecvTransport']({ ...info, iceServers: this.ice, ...(this.e2eeLegacy() ? { additionalSettings: { encodedInsertableStreams: true } } : {}) });
    this.punchFor(t, info, sfu.v);
    t.on('connect', ({ dtlsParameters }, ok, fail) => this.sfuReq('connect', { transport_id: t.id, dtlsParameters, v: sfu.v }).then(ok, fail));
    t.on('connectionstatechange', (st) => {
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
  async sfuStart({ rtpCapabilities, v }) {
    const tok = this._sfuTok;
    const [{ Device }] = await Promise.all([import('/vendor/msc/mediasoup-client.js'), encodersReady()]);
    // saiu, trocou de sala ou a mídia recomeçou enquanto esperava a placa: esta entrada não vale mais
    if (!tok || this._sfuTok !== tok) return;
    const cid = this.channelId, device = new Device();
    await device.load({ routerRtpCapabilities: rtpCapabilities });
    this._sfuCaps = rtpCapabilities;
    const sfu = { cid, v, device, producers: {}, consumers: new Map(), seen: new Set(), ready: false };
    this.sfu = sfu;
    // os dois canais (envio e recebimento) e a lista do que já está no ar: pedidos ao mesmo tempo (antes, um por vez)
    const [st, rt, pr] = await Promise.all([this.sfuTransport(sfu, 'send'), this.sfuTransport(sfu, 'recv'), this.sfuReq('producers')]);
    sfu.send = st; sfu.recv = rt;
    if (this.sfu !== sfu) return;
    const { producers } = pr;
    sfu.ready = true; this.syncVoiceFlow(); // já entra ensurdecido e escondido: nem começa a receber as vozes
    for (const p of producers) this.onSfuProducer(p);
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
    if (st === 'disconnected') { this.markRecovering('ice'); sfu.timers.set(t.id, setTimeout(() => this.iceRestart(t, sfu), 3000)); }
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
  async iceRestart(t, sfu) {
    if (this.sfu !== sfu || t.closed || (sfu.iceBusy ||= new Set()).has(t.id)) return;
    if (t.connectionState === 'connected' || t.connectionState === 'new') return this.checkRecovered(sfu); // voltou sozinha enquanto esperava (ou nunca precisou conectar)
    if ((sfu.iceTries = (sfu.iceTries || 0) + 1) > 2) return this.mediaReconnect('ice');
    this.markRecovering('ice');
    sfu.iceBusy.add(t.id);
    try {
      const { iceParameters } = await this.sfuReq('restart_ice', { transport_id: t.id });
      if (this.sfu !== sfu || t.closed) return;
      await t.restartIce({ iceParameters });
    } catch (e) { console.warn('restart ice', e); if (this.sfu === sfu) return this.mediaReconnect('ice_error'); } finally { sfu.iceBusy.delete(t.id); }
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
    const wait = now ? 0 : [0, 2000, 5000, 10000, 20000][n - 1] ?? 30000, jitter = Math.random() * 1500;
    track('voice_reconnect', reason, { bg: true }); // bg: conta com o app minimizado (jogando, transmitindo)
    this._mrTimer = setTimeout(() => {
      this._mrTimer = null;
      if (!this.channelId) return;
      if (this._linkDown) { this._mrDeferred = true; return; } // sem conexão com o servidor: refaz quando a sessão for retomada (resume)
      this.sfuTeardown();
      this.send('SFU_REJOIN', { channel_id: this.channelId });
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
    this.send('SFU_REJOIN', { channel_id: this.channelId });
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
      // fps vem da restrição da trilha (prioridade/fps por camada não são aceitos pelo Chromium no simulcast)
      // 3 camadas: quem tem internet fraca recebe a pequena, o resto a cheia; L1T3 deixa o servidor reduzir só os fps antes da resolução
      const t = temporal ? { scalabilityMode: 'L1T3' } : {};
      return [{ rid: 'r0', scaleResolutionDownBy: 4, maxBitrate: Math.round(top * .12), ...t },
        { rid: 'r1', scaleResolutionDownBy: 2, maxBitrate: Math.round(top * .38), ...t },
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
    if (source === 'screen' && !this.e2ee && this.prefs?.clipsOn === true) opts.onRtpSender = (sender) => { this._ownTap?.close(); this._ownTap = attachTap(sender, '', { send: true }); };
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
  // Codificador real do H.264 durante toda a transmissão (antes: uma olhada só, aos 3,5 s). Relatórios de 06/12 (AMD RX 5500 XT,
  // Windows 10, pelo Chromium): a placa capturava 57 FPS e enviava 13–36 a ~20 ms por quadro, sem limite de CPU; descer até
  // 720p40 não adiantou (12–14 FPS); horas depois o Chromium tinha trocado a placa pelo OpenH264 sozinho.
  //  1. virou OpenH264 (processador) a qualquer momento: vai ao VP8 (camadas temporais, vários núcleos), como no começo;
  //  2. placa lenta: menos de 60% do capturado por 30 s seguidos, sem limite de CPU nem de banda, num PC com 8+ núcleos: testa o VP8 por
  //     20 s e fica com ele só se enviar 20% a mais; senão volta à placa e não testa de novo nesta sessão.
  // Cada troca refaz o envio (quem assiste vê um corte curto) e fica anotada no controle da transmissão (relatório).
  encWatchStart() {
    clearInterval(this._ew); const slow = [];
    const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    this._ew = setInterval(async () => {
      const p = this.sfu?.producers.screen;
      if (!this.screen || this.native || !p || p.closed) return clearInterval(this._ew);
      if (this._codecSw) return;
      let top = null;
      try { (await p.rtpSender.getStats()).forEach(r => { if (r.type === 'outbound-rtp' && r.kind === 'video' && (r.frameHeight || 0) >= (top?.frameHeight || 0) && r.framesPerSecond != null) top = r; }); } catch { return; }
      if (!top || this.sfu?.producers.screen !== p) return;
      const h264 = /h264/i.test(p.rtpParameters?.codecs?.[0]?.mimeType || ''), enc = top.encoderImplementation || '', fps = top.framesPerSecond || 0;
      if (enc) this.screenEncoder = enc;
      const g = this.gov, cap = this.captureFps || +this.screenOpts?.fps || 30, want = Math.min(g ? g.ladder[g.level].f : +this.screenOpts?.fps || 30, cap), t = this._hwTrial;
      if (t && !t.done && !h264) { // teste do VP8 em andamento
        t.reads.push(fps); if (t.reads.length < ENC.trial) return;
        t.done = true; t.after = Math.round(avg(t.reads));
        if (t.after >= t.before * 1.2) return this.encNote(`VP8 no processador enviou ${t.after} FPS (a placa, ${t.before}): fica no VP8.`);
        return this.codecSwitch(true, `VP8 não ajudou (${t.before} → ${t.after} FPS): de volta à placa de vídeo.`);
      }
      if (!h264) return;
      if (/OpenH264/i.test(enc)) return this.codecSwitch(false, 'O Chromium trocou a placa de vídeo pelo H.264 no processador (OpenH264): mudando para VP8.');
      if (top.powerEfficientEncoder !== true || t || (navigator.hardwareConcurrency || 0) < ENC.cpus) { slow.length = 0; return; }
      // só placa lenta por ela mesma (sem limite): com limite de CPU, ir para o processador pioraria; de banda, não é o codificador
      if (cap >= 10 && fps < want * 0.6 && (top.qualityLimitationReason || 'none') === 'none') slow.push(fps); else slow.length = 0; // tela parada (captura < 10) não conta
      if (slow.length < ENC.slow) return;
      const before = Math.round(avg(slow)); slow.length = 0;
      this._hwTrial = { before, reads: [], done: false };
      return this.codecSwitch(false, `Placa de vídeo lenta (${before} de ${Math.round(want)} FPS): testando VP8 no processador.`);
    }, ENC.tick);
  }
  // troca o codec da transmissão (hw: H.264 da placa; senão VP8) refazendo o envio; vale para as próximas desta sessão
  async codecSwitch(hw, note) {
    if (this._codecSw || !this.screen || this.native) return; this._codecSw = true;
    try {
      this._hw = hw; console.warn('transmissão:', note);
      const vt = this.screen.getVideoTracks()[0]; this.sfuStop('screen'); if (vt) await this.sfuProduce('screen', vt).catch(e => console.warn('produce', e));
      // parou de transmitir enquanto o envio era refeito (QA, #65: até ~30 ms depois da troca): fecha o envio novo, senão
      // quem assiste continuava vendo o quadro até a próxima transmissão
      if (!this.screen || this.native) { this.sfuStop('screen'); return; }
      this.encNote(note);
    } finally { this._codecSw = false; }
  }
  encNote(note) {
    this.capLog({ t: 'capnote', msg: 'codificador: ' + note });
    this._encNote = { at: Date.now(), note };
    const g = this.gov; if (g && !g.steps.includes(this._encNote)) { g.note = note; g.steps.push(this._encNote); if (g.steps.length > 20) g.steps.shift(); }
    this.onUpdate();
  }
  async hwH264() {
    if (this._hw !== undefined) return this._hw;
    try {
      const r = await navigator.mediaCapabilities.encodingInfo({ type: 'webrtc', video: { contentType: 'video/H264;profile-level-id=640032;packetization-mode=1', width: 1920, height: 1080, bitrate: 5e6, framerate: +this.screenOpts?.fps || 30 } });
      this._hw = !!(r.supported && r.powerEfficient);
    } catch { this._hw = false; }
    return this._hw;
  }
  // lê os números reais do envio: codificador, limite (CPU/rede), fps e kbps de cada camada
  async screenStats() {
    if (this.native) { const n = this.native.stats; return n ? [{ rid: '0', w: n.w || 0, h: n.h || 0, fps: n.fps || 0, kbps: n.kbps || 0, limit: n.busy > (this.native.busy0 ?? n.busy) ? 'cpu' : 'none', enc: 'Placa de vídeo (nativo' + (this.native.encoder ? ': ' + this.native.encoder : '') + ')' }] : []; }
    const p = this.sfu?.producers.screen; if (!p) return null;
    try {
      const layers = [], now = performance.now(); this._ss ||= new Map();
      for (const r of (await p.getStats()).values()) {
        if (r.type !== 'outbound-rtp' || r.kind !== 'video') continue;
        const k = r.rid || '0', prev = this._ss.get(k); this._ss.set(k, { b: r.bytesSent, t: now });
        layers.push({ rid: k, w: r.frameWidth || 0, h: r.frameHeight || 0, fps: Math.round(r.framesPerSecond || 0), kbps: prev ? Math.round((r.bytesSent - prev.b) * 8 / (now - prev.t)) : 0, limit: r.qualityLimitationReason || 'none', enc: r.encoderImplementation || '' });
      }
      return layers.sort((a, b) => b.w - a.w);
    } catch { return null; }
  }
  // captura PRETA: jogos em tela cheia exclusiva ou protegidos por anti-cheat (ex.: Valorant) entregam quadros totalmente pretos.
  // A cada 2 s olha uma miniatura (32x18) da própria transmissão; preto absoluto por ~6 s = aviso. Não tenta contornar a proteção.
  // ---- tela cheia exclusiva (M12) ----
  // O Windows diz se há um app Direct3D em tela cheia exclusiva (SHQueryUserNotificationState, pelo app desktop). É o mesmo
  // critério do Discord, que admite falso positivo (jogo em "Tela cheia" que o Windows ainda compõe e a captura pega). Por
  // isso o aviso só sai com DUAS evidências: o Windows dizendo isso (com a janela transmitida na frente) E a captura falhando
  // de verdade (imagem preta, ou sem quadro novo por 12 s+ com a janela na frente). Só o Windows dizendo = "suspeita" (fica
  // no painel, sem aviso). Nunca para a transmissão. A captura em si não muda: nada é injetado no jogo.
  watchFse() {
    clearInterval(this._fse); this.fse = null;
    const d = window.lcDesktop; if (!d?.fseState) return;
    let busy = false, conf = 0, frozen = 0;
    const tick = async () => {
      if (!this.screen) return clearInterval(this._fse);
      if (busy) return; busy = true;
      try {
        const st = await d.fseState().catch(() => null); if (!this.screen) return;
        if (!st?.available) { this.fse = { state: null, available: false }; return; }
        const shell = st.state === 'd3d_fullscreen' && (st.kind !== 'window' || st.fgIsSource === true);
        // capturando quase nada: no nativo, quadros novos da WGC (cap); no Chromium, quadros do capturador
        const capNow = this.native ? this.native.stats?.cap : this.captureFps;
        frozen = shell && capNow != null && capNow < 2 && !this.screenNote ? frozen + 1 : 0;
        const bad = this.captureBlack || frozen >= FSE_FROZEN_TICKS;
        conf = shell && bad ? conf + 1 : 0;
        const prev = this.fse?.state, state = conf >= FSE_CONFIRM_TICKS ? 'confirmed' : shell ? 'suspected' : null;
        this.fse = { available: true, state, shell: st.state, fgIsSource: st.fgIsSource, black: !!this.captureBlack, frozenSecs: frozen * FSE_TICK / 1000 };
        if (state !== prev) {
          if (state === 'confirmed') {
            // no Chromium e o jogo em tela cheia exclusiva congelou a captura: passa para o nativo (DXGI) uma vez, sozinho
            if (!this.native && !this._fseNative && captureMode(this.prefs) !== 'chromium') {
              this._fseNative = true; this.capLog({ t: 'capnote', msg: 'tela cheia exclusiva congelou a captura do Chromium: tentando o programa nativo' });
              this.switchToNative().catch(() => { });
            } else this.onFse?.(this.fse);
          }
          this.onUpdate();
        }
      } finally { busy = false; }
    };
    tick(); this._fse = setInterval(tick, FSE_TICK);
  }
  // ---- painel da captura (M13): método atual, quadros por método, fps efetivo, motivo de não estar no nativo ----
  // Só o que já é medido (contadores do capturador do Chromium e do programa nativo, controle da transmissão, aviso de
  // tela cheia); nada disso vai para a telemetria (o resumo da chamada já leva caminho, motivo e codificador).
  async captureInfo() {
    if (!this.screen) return null;
    const n = this.native, o = this.screenOpts || {}, st = await this.screenStats().catch(() => null), top = st?.[0];
    const method = n ? (n.restarting ? 'restarting' : n.pending ? 'starting' : 'native') : 'chromium';
    const cm = n?.method || n?.stats?.m || null; // método da captura nativa em uso (wgc | dxgi): o evento de troca chega antes das estatísticas
    const CAPN = { wgc: 'WGC', dxgi: 'DXGI' };
    const label = { native: `Programa nativo (${CAPN[cm] || 'WGC'} → codificador da placa)`, starting: 'Programa nativo (iniciando)', restarting: 'Programa nativo (reiniciando após falha)', chromium: 'Modo normal (captura e codificação do Chromium)' }[method];
    const st0 = n?.stats || {}, cap = n?.capture || null;
    const cs = this.capStats || { chromium: { frames: 0, secs: 0 }, native: { frames: 0, sent: 0, secs: 0 } }, g = this.gov;
    return {
      method, label, want: { fps: +o.fps || 30, res: o.res || 1080 },
      captureFps: n ? (n.stats?.cap ?? null) : this.captureFps, sentFps: top?.fps ?? null, size: top?.w ? `${top.w}x${top.h}` : null, encoder: top?.enc || this.screenEncoder || '', limit: top?.limit || null,
      frames: [
        { id: 'native', name: 'Programa nativo (WGC/DXGI)', frames: cs.native.frames, secs: cs.native.secs, sent: cs.native.sent },
        { id: 'chromium', name: 'Chromium (capturador do navegador)', frames: cs.chromium.frames, secs: cs.chromium.secs },
      ],
      fallback: method === 'chromium' ? { code: this._natWhy || null, text: this._natWhyText || null } : null,
      restarts: this.natRestartCount || 0, lastError: this.natLastError || null,
      gov: g ? { note: g.note, step: g.ladder[g.level], layersOff: g.layersOff, top: g.ladder[0] } : null,
      fse: this.fse || null, chromiumSource: this._swapWhy || null, nativePrio: this.native?.prio || null, encoderBusy: this.native?.stats?.busy ?? null, nativeKbps: this.native?.stats?.kbps ?? null,
      // escolha do método (captura com WGC/DXGI): o pedido, o que o programa decidiu e por quê, e o histórico de trocas
      capture: {
        mode: captureMode(this.prefs), applied: n ? (cap?.mode || (this._capMode ? null : 'classic')) : null, active: method === 'chromium' ? 'chromium' : cm,
        candidate: st0.cand || null, plan: cap?.plan || null, order: cap?.order || null, os: cap?.os || null, openErrors: cap?.openErrors || [],
        srcSize: st0.srcW ? `${st0.srcW}x${st0.srcH}` : null, outSize: n?.w ? `${n.w}x${n.h}` : null, capFps: n ? (st0.cap ?? null) : this.captureFps, encFps: n ? (st0.fps ?? null) : top?.fps ?? null,
        repeats: st0.repeats ?? null, cpu: st0.cpu ?? null, encMs: st0.encMs ?? null, kbps: st0.kbps ?? null, black: st0.black ?? null, overlap: !!(n?.overlap ?? st0.overlap), errs: st0.errs ?? 0, lastErr: st0.lastErr || null, rebuilds: st0.rebuilds ?? 0,
        fullscreen: st0.fs ?? null, info: st0.info || cap?.info || null, note: this._capNote || null, sim: !!cap?.sim,
        history: (this.capHist || []).slice(-40),
      },
    };
  }
  // Captura saindo preta (tela cheia exclusiva, anti-cheat): a cada 2 s olha UM quadro da trilha numa grade de 32x18
  // pontos; tudo preto 3 vezes seguidas = aviso. Lê os pixels direto do quadro (MediaStreamTrackProcessor + copyTo, num
  // buffer reaproveitado). Antes um <video> fora da página era desenhado num canvas: cada quadro desenhado ia para um
  // cache do Chromium que só esvazia quando falta memória (+~3,7 MB a cada 2 s transmitindo, até centenas de MB), e o
  // <video> decodificava e compunha a transmissão inteira o tempo todo. Sem o processador (navegador antigo): como antes.
  meterBlack() {
    clearInterval(this._bk); this.captureBlack = false; let n = 0, src = null;
    const verdict = (mx) => {
      n = mx <= 6 ? n + 1 : 0;
      const black = n >= 3;
      if (black !== this.captureBlack) { this.captureBlack = black; this.onBlackCapture?.(black); this.onUpdate?.(); }
    };
    if (typeof MediaStreamTrackProcessor === 'function') {
      let track = null, reader = null, buf = null, busy = false;
      const close = () => { try { reader?.cancel(); } catch { } reader = null; track = null; };
      this._bk = setInterval(async () => {
        const st = this.screen; if (!st) { clearInterval(this._bk); close(); return; }
        if (src !== st) { src = st; n = 0; }
        const t = st.getVideoTracks()[0];
        if (t !== track) { close(); if (!t || t.readyState !== 'live') return; track = t; try { reader = new MediaStreamTrackProcessor({ track: t }).readable.getReader(); } catch { reader = null; } }
        if (!reader || busy) return;
        busy = true; let f = null;
        try {
          f = (await reader.read()).value; if (!f || this.screen !== st) return; // sem quadro agora (janela minimizada)
          const size = f.allocationSize(); if (!buf || buf.length < size) buf = new Uint8Array(size);
          const layout = await f.copyTo(buf), mx = frameMax(f, buf, layout);
          if (mx != null) verdict(mx);
        } catch { /* quadro inválido: tenta no próximo */ } finally { f?.close(); busy = false; }
      }, 2000);
      return;
    }
    const v = document.createElement('video'); v.muted = true; v.playsInline = true;
    const c = document.createElement('canvas'); c.width = 32; c.height = 18; const x = c.getContext('2d', { willReadFrequently: true });
    this._bk = setInterval(() => {
      const st = this.screen; if (!st) { clearInterval(this._bk); v.srcObject = null; return; }
      if (src !== st) { src = st; n = 0; v.srcObject = new MediaStream(st.getVideoTracks()); v.play?.().catch(() => { }); }
      if (v.readyState < 2 || !v.videoWidth) return; // ainda sem quadro
      let mx = 0;
      try { x.drawImage(v, 0, 0, 32, 18); const d = x.getImageData(0, 0, 32, 18).data; for (let i = 0; i < d.length; i += 4) mx = Math.max(mx, d[i], d[i + 1], d[i + 2]); } catch { return; }
      verdict(mx);
    }, 2000);
  }
  // janela transmitida minimizada ou fechada (app desktop): o Windows para de entregar quadros e quem assiste via a imagem
  // congelada sem saber por quê. A cada 3 s pergunta ao app; muda o estado da transmissão (quem assiste vê o aviso) e
  // avisa quem transmite (onScreenNote). Tela inteira não tem esse problema. O app também avisa na hora em que a janela
  // muda (onSourceState: eventos do Windows); a consulta de 3 s fica de garantia (com o programa nativo aberto ela não
  // abre processo nenhum).
  // Modo reserva do Windows 10 (jogo em tela cheia, nativo fora): o Chromium manda o MONITOR do jogo (chromiumOnWindow), e
  // no Alt+Tab quem assiste veria a janela da frente (navegador, conversa...). O app avisa quando o jogo some do monitor
  // (lc-audio 'over': minimizado ou outra janela por cima, a mesma regra do DXGI do lc-stream) e o vídeo da transmissão
  // pausa: nada sai do PC, quem assiste fica com a última imagem do jogo e o aviso "O jogo não está na tela". Volta
  // sozinho com o jogo. Só vale enquanto o Chromium manda o monitor no lugar da janela: com o nativo ou com a captura da
  // janela, nada muda. App ou programa nativo sem 'over': nunca avisa (como antes).
  watchOver() {
    this._overOn = false; this._overHid = false;
    const d = window.lcDesktop, id = this._natWinId;
    if (!d?.watchSourceOver || !id) return;
    // até o 1º aviso chegar (vem logo, o programa reavisa o estado atual) conta como fora da tela: ao começar, a Resenha
    // costuma estar na frente do jogo e o monitor mostraria ela. Sem o aviso nesta versão do app, volta ao normal.
    this._overOn = true; this._overWhy = 'front';
    let got = false;
    d.onSourceOver?.((s) => { got = true; this._overOn = !!s?.covered; this._overWhy = s?.why || null; this.applyOver(); });
    d.watchSourceOver(id).then((ok) => { if (!ok && !got && this._natWinId === id) { this._overOn = false; this.applyOver(); } }, () => { if (!got) { this._overOn = false; this.applyOver(); } });
  }
  // o Chromium está mandando o monitor do jogo (não a janela, nem o nativo)?
  monForGame() { return !!this._natWinId && !this.native && !!this.screen; }
  applyOver() {
    const want = !!this._overOn && this.monForGame(), p = this.sfu?.producers.screen;
    // sem quadros saindo: o rtpSender fica sem trilha (não p.pause(): com disableTrackOnPause ele desliga a trilha, que vira
    // quadros pretos e apaga a prévia de quem transmite). A trilha continua viva; ao voltar, a mesma trilha volta ao envio
    if (p && !p.closed && !!p.lcHidden !== want) {
      p.lcHidden = want;
      p.rtpSender?.replaceTrack(want ? null : (p.track || this.screen?.getVideoTracks()[0] || null)).catch(() => { });
      this.sfuReq('pause_producer', { source: 'screen', paused: want }).catch(() => { }); // servidor antigo: só a pausa daqui
    }
    if (want === this._overHid) return;
    this._overHid = want;
    this.capLog({ t: 'capnote', msg: want ? `jogo fora do monitor capturado (${this._overWhy === 'min' ? 'minimizado' : 'outra janela na frente'}): vídeo pausado, quem assiste vê a última imagem` : 'jogo de volta na tela: vídeo retomado' });
    const keep = this.screenNote === 'min' || this.screenNote === 'closed'; // aviso mais específico fica
    const note = want ? (keep ? this.screenNote : 'away') : (this.screenNote === 'away' ? null : this.screenNote);
    if (note !== this.screenNote) { this.screenNote = note; this.sendState(); this.onScreenNote?.(note); }
    this.onUpdate();
  }
  watchSource() {
    clearInterval(this._src); this.screenNote = null;
    const d = window.lcDesktop; if (!d?.sourceState) return;
    const apply = (st) => {
      if (!this.screen) return;
      let note = st?.kind === 'window' ? (st.exists === false ? 'closed' : st.minimized ? 'min' : null) : null;
      if (!note && this._overHid) note = 'away'; // jogo fora do monitor capturado (applyOver)
      if (note !== this.screenNote) { this.screenNote = note; this.sendState(); this.onScreenNote?.(note); this.onUpdate(); }
    };
    d.onSourceState?.(apply);
    let busy = false;
    this._src = setInterval(async () => {
      if (!this.screen) return clearInterval(this._src);
      if (busy) return; busy = true;
      try { apply(await d.sourceState()); } catch { } finally { busy = false; }
    }, 3000);
  }
  // selo de saúde da transmissão para quem transmite: { level: 'ok' | 'warn' | 'bad', fps, items: [[nível, texto]] }
  async screenHealth() {
    if (!this.screen) return null;
    const o = this.screenOpts || {}, want = +o.fps || 30, items = [];
    const st = await this.screenStats().catch(() => null), top = st?.[0];
    if (!this.screen) return null; // a transmissão parou enquanto lia as estatísticas (this.screen.getAudioTracks quebrava logo abaixo)
    const fps = this.captureFps ?? top?.fps ?? null;
    if (this.screenNote === 'min') items.push(['bad', 'Janela minimizada: quem assiste vê a imagem parada. Restaure a janela (ou transmita a tela inteira).']);
    if (this.screenNote === 'closed') items.push(['bad', 'A janela transmitida foi fechada. Escolha outra fonte.']);
    if (this.screenNote === 'away') items.push(['warn', 'O jogo saiu da tela: quem assiste vê a última imagem do jogo (e não a janela da frente) até você voltar para ele.']);
    if (this.fse?.state === 'confirmed') items.push(['bad', 'O jogo parece estar em tela cheia exclusiva: a captura não recebe a imagem. Mude o jogo para "Janela sem bordas" (a transmissão continua).']);
    else if (this.captureBlack) items.push(['bad', 'A imagem está saindo preta (tela cheia exclusiva ou anti-cheat). Use "Janela sem bordas".']);
    if (this.appAudio?.state === 'waiting') items.push(['bad', `${this.appAudio.name || 'O jogo'} fechou: o áudio volta sozinho quando ele abrir de novo.`]);
    if (fps != null && !this.screenNote && fps < want * 0.6 && fps < 50) items.push(['warn', `${fps} de ${want} fps: ${top?.limit === 'cpu' ? 'o processador está no limite' : top?.limit === 'bandwidth' ? 'a internet está no limite' : 'a fonte está entregando menos quadros (conteúdo parado também conta)'}.`]);
    else if (top?.limit === 'bandwidth') items.push(['warn', 'A internet está limitando a qualidade.']);
    else if (top?.limit === 'cpu') items.push(['warn', 'O processador está limitando a qualidade.']);
    const audio = !o.audio ? 'sem áudio' : this.appAudio ? (this.appAudio.mode === 'exclude' ? 'áudio do PC (menos a Resenha)' : this.appAudio.mode === 'screen' ? 'áudio só desta tela' : `áudio de ${this.appAudio.name || 'jogo'}`) : (this.screen.getAudioTracks().length ? 'áudio do sistema' : 'sem áudio');
    const level = items.some(i => i[0] === 'bad') ? 'bad' : items.length ? 'warn' : 'ok';
    return { level, fps, want, audio, items };
  }
  // fps REAL de captura: quadros que o capturador entregou ao pipeline (media-source.frames do remetente), contados a cada segundo
  // e suavizados em ~3 s. Independe do fps pedido: mostra o que o capturador (Chromium) de fato produz.
  meterCapture() {
    clearInterval(this._cm); this.captureFps = null; const hist = [];
    const read = async () => {
      const p = this.sfu?.producers.screen;
      const rep = p ? await p.getStats() : await this.peers.values().next().value?.senders.screenvideo?.getStats();
      let frames = null; rep?.forEach(r => { if (r.type === 'media-source' && r.kind === 'video') frames = r.frames; });
      return frames;
    };
    this._cm = setInterval(async () => {
      if (!this.screen) return clearInterval(this._cm);
      if (this.native) { this.captureFps = this.native.stats ? this.native.stats.fps : null; hist.length = 0; return; } // quadros que o programa nativo enviou
      let f; try { f = await read(); } catch { return; }
      if (f == null) return;
      const now = performance.now(); hist.push([now, f]); while (hist.length > 1 && now - hist[0][0] > 3500) hist.shift();
      if (hist.length < 2) return; // um intervalo de uma troca de fonte (contador recomeça) é descartado
      const [t0, f0] = hist[0]; if (f < f0) { hist.splice(0, hist.length - 1); return; }
      this.captureFps = Math.round((f - f0) / ((now - t0) / 1000));
      const prev = hist.at(-2)?.[1]; if (this.capStats && prev != null && f >= prev) { this.capStats.chromium.frames += f - prev; this.capStats.chromium.secs++; }
    }, 1000);
  }
  // se o PC ou a internet de quem transmite limitam a imagem por vários segundos, baixa um degrau (nunca sobe sozinho)
  watchScreen() {
    clearInterval(this._sw); let bad = 0, wait = 0;
    if (!this.prefs?.autoQuality) return; // o app não rebaixa fps/resolução sozinho: só se a pessoa ligar a opção
    this._sw = setInterval(async () => {
      if (!this.screen) return clearInterval(this._sw);
      const st = await this.screenStats(); const top = st?.[0]; if (!top || !top.w) return;
      if (wait > 0) { wait--; return; }
      if (top.limit === 'cpu' || top.limit === 'bandwidth') bad++; else bad = Math.max(0, bad - 1);
      if (bad < 6) return;
      bad = 0; wait = 8;
      const o = this.screenOpts || {};
      const next = o.fps > 30 ? { fps: 30 } : o.res === 'source' || o.res >= 1440 ? { res: 1080 } : o.res === 1080 ? { res: 720 } : null;
      if (!next) return;
      this.autoNote = `Seu ${top.limit === 'cpu' ? 'PC' : 'upload'} está limitando a imagem: reduzi para ${next.fps ? next.fps + ' fps' : next.res + 'p'}.`;
      await this.changeScreenQuality(next); this.onAutoAdjust?.(this.autoNote, next);
    }, 2000);
  }
  // ---- controle da qualidade da transmissão pelo Chromium quando o codificador não dá conta (M2 + M3) ----
  // Sem ele, o Chromium (maintain-framerate) encolhia a imagem sozinho: 1080p -> 720p -> 540p com o processador no limite,
  // e o servidor mandava a camada "Alta" já encolhida (960x540 relatado). Agora, com o codificador sobrecarregado por 6 s:
  //  1. desliga as camadas pequenas do simulcast se nenhum espectador precisa delas (medido: 1080p a 52-57 fps em vez de
  //     36-40 com 3 camadas no mesmo processador). Voltam quando alguém com banda fraca aparece (op 'screen_viewers').
  //  2. desce um degrau de custo (pixels x fps), mantendo a resolução enquanto der: 1080p60 -> 1080p48 -> 1080p40 ->
  //     900p48 -> 720p60 -> 720p40. Nunca abaixo de 720p por conta própria (o codificador fica em maintain-resolution).
  //  3. com folga por 30 s, sobe um degrau; se a sobrecarga voltar logo depois, espera o dobro antes de tentar de novo.
  // O ajuste é só no codificador (a captura não muda). Desligado com "qualidade automática" (watchScreen, o modo antigo),
  // no programa nativo e na malha P2P.
  govLadder() {
    const o = this.screenOpts || {}, vt = this.screen?.getVideoTracks()[0];
    const H = o.res === 'source' ? (vt?.getSettings?.().height || 1080) : +o.res || 1080, F = +o.fps || 30;
    const L = [{ h: H, f: F }];
    for (const f of [60, 48, 40]) if (F > f && L.at(-1).f > f) L.push({ h: H, f });
    for (const h of [1080, 900, 720]) if (h < H) L.push({ h, f: h === 720 ? F : Math.min(F, 48) });
    if (H >= 720 && F > 40) L.push({ h: Math.min(H, 720), f: 40 });
    const out = []; for (const x of L) if (!out.length || x.h * x.h * x.f < out.at(-1).h * out.at(-1).h * out.at(-1).f) out.push(x); // só degraus que custam menos (pixels x fps)
    return out;
  }
  govStart() {
    clearInterval(this._gt); this.gov = null;
    if (!this.screen || this.native || !this.sfu?.producers.screen || this.prefs?.autoQuality) return;
    // troca de codec que acabou de refazer o envio (encWatchStart): a nota segue no controle novo
    const carry = this._encNote && Date.now() - this._encNote.at < 15e3 ? [this._encNote] : [];
    const g = this.gov = { ladder: this.govLadder(), level: 0, layersOff: false, bad: 0, good: 0, upWait: 15, upAt: 0, cool: 0, steps: carry, note: carry[0]?.note || '' };
    this._gt = setInterval(() => this.govTick(g).catch(() => { }), GOV_TICK);
    // modo leve: começa sem as camadas pequenas do simulcast (são mais 2 codificações da tela; ~30% a mais de trabalho,
    // tudo no processador quando não há H.264 na placa de vídeo). Sem isso elas só saíam com o codificador já no limite,
    // e num PC com o processador apertado (jogo + aquecimento) quem perdia FPS era o jogo. Voltam sozinhas quando um
    // espectador com internet fraca precisa delas (govTick consulta 'screen_viewers' a cada GOV_VIEWERS_MS)
    if (this.prefs?.lightMode && (this.sfu.producers.screen.rtpSender?.getParameters().encodings?.length || 0) > 1)
      this.govApply(g, { layersOff: true }, 'Modo leve: camadas leves desligadas (menos trabalho para o processador).').catch(() => { });
  }
  async govTick(g) {
    if (this.gov !== g || !this.screen || this.native) { clearInterval(this._gt); return; }
    const p = this.sfu?.producers.screen; if (!p?.rtpSender) return;
    if (g.cool > 0) { g.cool--; return; }
    let top = null;
    (await p.rtpSender.getStats()).forEach(r => { if (r.type === 'outbound-rtp' && r.kind === 'video' && (r.frameHeight || 0) >= (top?.frameHeight || 0) && r.framesPerSecond) top = r; });
    if (!top || this.gov !== g) return;
    const lv = g.ladder[g.level], cap = this.captureFps || lv.f, want = Math.min(lv.f, cap);
    const shrunk = (top.frameHeight || 0) < Math.min(lv.h, this.screen.getVideoTracks()[0]?.getSettings?.().height || lv.h) * 0.9;
    const slow = (top.framesPerSecond || 0) < want * 0.8;
    const over = top.qualityLimitationReason === 'cpu' || slow || shrunk;
    if (over) { g.bad++; g.good = 0; } else { g.bad = 0; if (top.qualityLimitationReason === 'none') g.good++; }
    // quadros enviados nas últimas leituras ruins: a base para saber se desligar as camadas adiantou
    g.lost = over && (top.framesPerSecond || 0) < want * 0.7 ? [...(g.lost || []), top.framesPerSecond || 0].slice(-GOV_BAD) : [];
    // teste em andamento (abaixo): mede algumas leituras e só fica sem as camadas leves se o envio melhorou de verdade
    if (g.trial) {
      g.trial.reads.push(top.framesPerSecond || 0);
      if (g.trial.reads.length < GOV_TRIAL_READS) return;
      const { before, reads } = g.trial, after = reads.reduce((a, b) => a + b, 0) / reads.length; g.trial = null;
      g.trialResult = { before: Math.round(before), after: Math.round(after) };
      if (after >= before * 1.25) { g.proved = true; g.note = `Sem as camadas leves o envio foi de ${Math.round(before)} para ${Math.round(after)} FPS: continuam desligadas.`; this.capLog({ t: 'capnote', msg: 'controle da transmissão: ' + g.note }); return; }
      return this.govApply(g, { layersOff: false }, `Desligar as camadas leves não ajudou (${Math.round(before)} → ${Math.round(after)} FPS): religadas.`);
    }
    // espectador com banda fraca (ou perda) precisando da camada pequena: religa as camadas, mesmo custando processador
    if (g.layersOff && Date.now() - (g.vAt || 0) > GOV_VIEWERS_MS) {
      g.vAt = Date.now();
      const v = await this.sfuReq('screen_viewers').catch(() => null), topBps = bitrateFor(this.screenOpts?.res || 1080, lv.f, this.screenOpts?.bitrate, isGameShare(this.screenOpts));
      // provado que elas custavam quadros a todos: só voltam para quem está de fato recebendo mal (nota baixa)
      if (v?.viewers?.some(x => (!g.proved && (x.avail === null || (x.avail && x.avail < topBps * 1.1))) || (x.avail === null && topBps > TUNNEL_FITS) || (x.score != null && x.score < 7))) return this.govApply(g, { layersOff: false }, 'Um espectador com internet fraca: camadas leves religadas.');
    }
    if (g.bad >= GOV_BAD) {
      if (g.upAt && Date.now() - g.upAt < 20e3) g.upWait = Math.min(g.upWait * 2, 150); // subiu e não aguentou: espera mais
      g.upAt = 0;
      if (!g.layersOff && (p.rtpSender.getParameters().encodings?.length || 0) > 1) {
        const v = await this.sfuReq('screen_viewers').catch(() => null), topBps = bitrateFor(this.screenOpts?.res || 1080, lv.f, this.screenOpts?.bitrate, isGameShare(this.screenOpts));
        // (avail null = assiste pelo túnel: o servidor não mede a banda dele, e é das camadas leves que ele se serve)
        const need = v?.viewers?.some(x => x.avail === null || (x.avail && x.avail < topBps * 1.1) || (x.score != null && x.score < 7));
        if (!need) return this.govApply(g, { layersOff: true }, 'Processador no limite: camadas leves desligadas (ninguém precisava delas).');
        // a estimativa de banda de alguém está só um pouco justa (não é internet fraca de verdade) e ninguém recebe mal, e o envio perde muitos quadros: baixar
        // o teto de FPS não alivia a placa. Testa uma vez sem as camadas leves e mede
        if (!g.tried && g.lost?.length >= GOV_BAD && !v?.viewers?.some(x => (x.avail === null && topBps > TUNNEL_FITS) || (x.avail && x.avail < topBps * 0.7) || (x.score != null && x.score < 7))) {
          g.tried = true; g.trial = { before: g.lost.reduce((a, b) => a + b, 0) / g.lost.length, reads: [] };
          return this.govApply(g, { layersOff: true }, 'Perdendo muitos quadros no envio: testando sem as camadas leves.');
        }
      }
      if (g.level < g.ladder.length - 1) { const n = g.ladder[g.level + 1]; return this.govApply(g, { level: g.level + 1 }, `Processador no limite: ${n.h}p a ${n.f} FPS.`); }
      g.bad = 0; return;
    }
    if (g.good >= g.upWait / (GOV_TICK / 1000) && g.level > 0) { const n = g.ladder[g.level - 1]; g.upAt = Date.now(); return this.govApply(g, { level: g.level - 1 }, `Folga no processador: voltando a ${n.h}p a ${n.f} FPS.`); }
  }
  // uma aplicação por vez, na ordem (o controle e a troca de qualidade mexem nos mesmos parâmetros do codificador)
  govApply(g, ch, note) { return (this._govP = Promise.resolve(this._govP).catch(() => { }).then(() => this.govApplyNow(g, ch, note))); }
  async govApplyNow(g, ch, note) {
    const p = this.sfu?.producers.screen; if (!p?.rtpSender || this.gov !== g) return;
    Object.assign(g, ch); g.bad = 0; g.good = 0; g.cool = 2; g.note = note; g.steps.push({ at: Date.now(), note }); if (g.steps.length > 20) g.steps.shift();
    this.capLog({ t: 'capnote', msg: 'controle da transmissão: ' + note }); // cada troca reconfigura o codificador: quem assiste pode ver um corte
    g.applying = true; // os parâmetros mudam em duas etapas (passando por 'balanced'); quem lê o estado espera terminar
    const lv = g.ladder[g.level], capH = this.screen?.getVideoTracks()[0]?.getSettings?.().height || lv.h, s = Math.max(1, capH / lv.h);
    try {
      const layers = (prm) => { const n = prm.encodings.length; prm.encodings.forEach((e, i) => { e.scaleResolutionDownBy = s * 2 ** (n - 1 - i); e.maxFramerate = lv.f; if (i < n - 1) e.active = !g.layersOff; }); };
      // engajado: a resolução fica com este controle (o codificador derruba quadros, não a imagem)
      // passar por 'balanced' zera as restrições que o próprio WebRTC acumulou (ex.: fps cortado por CPU em 1080p). Sem
      // isso, depois de descer para 720p o fps ficava preso nos ~34 da restrição antiga (medido: 720p fixo desde o
      // início dá 60 fps sem limite no mesmo processador)
      await setSender(p.rtpSender, (prm) => { layers(prm); prm.degradationPreference = 'balanced'; });
      if (this.gov !== g) return; // a qualidade mudou (ou a transmissão parou) no meio: não sobrescreve o que veio depois
      await setSender(p.rtpSender, (prm) => { prm.degradationPreference = g.level > 0 || g.layersOff || this.screenOpts?.hint === 'detail' ? 'maintain-resolution' : 'maintain-framerate'; });
    } catch (e) { console.warn('controle da transmissão', e); } finally { g.applying = false; }
    this.onUpdate();
  }
  async sfuTuneScreen() {
    const p = this.sfu?.producers.screen; if (!p?.rtpSender) return;
    // qualidade nova: desliga o controle já (uma aplicação dele em andamento desiste) e espera ela soltar os parâmetros
    clearInterval(this._gt); this.gov = null; await Promise.resolve(this._govP).catch(() => { });
    try {
      const enc = this.sfuEncodings('screen');
      await setSender(p.rtpSender, (prm) => {
        prm.encodings.forEach((e, i) => { const { scalabilityMode, ...rest } = enc[i] || {}; Object.assign(e, rest); e.active = true; }); // scalabilityMode não muda depois de criado; camadas que o controle desligou voltam
        prm.degradationPreference = this.screenOpts?.hint === 'detail' ? 'maintain-resolution' : 'maintain-framerate';
      });
    } catch (e) { console.warn('screen params', e); }
    // teto de fps no codificador (a captura tem 25% de folga, capFps). À parte: se esta versão do Chromium recusar
    // maxFramerate no simulcast, o resto (taxa e preferência) já ficou aplicado acima
    try {
      const fps = +this.screenOpts?.fps || 30;
      if (p.rtpSender.getParameters().encodings?.some(e => e.maxFramerate !== fps)) await setSender(p.rtpSender, (prm) => prm.encodings.forEach(e => { e.maxFramerate = fps; }));
    } catch { }
    this.govStart(); // qualidade nova escolhida (ou transmissão nova): o controle recomeça do topo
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
  async onSfuProducer(d, s = this.sfuFor(d.v)) {
    const { producer_id, user_id, source, channel_id } = d;
    if (s?.shadow && !s.ready) { (s.early ||= []).push(d); return; } // troca de voz: a nova ainda abrindo os canais
    if (!s?.ready || channel_id && channel_id !== s.cid || s.seen.has(producer_id) || user_id === this.myId) return;
    s.seen.add(producer_id);
    try {
      const r = await this.sfuReq('consume', { transport_id: s.recv.id, producer_id, rtpCapabilities: s.device.rtpCapabilities, v: s.v });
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
      if (s.closedEarly?.delete(r.id)) { c.close(); tap?.close(); s.seen.delete(producer_id); return; } // a transmissão acabou enquanto preparava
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
      if (!held) await this.sfuReq('resume', { consumer_id: c.id, v: s.v });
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
    if (!e) { if (s) (s.closedEarly ||= new Set()).add(consumer_id); return; } // ainda chegando (onSfuProducer)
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
  // opts: { res: 720|1080|1440|'source', fps: 15|30|60, audio: bool, hint: 'motion'|'detail' }
  toggleScreen(opts) {
    if (this._scrWait) { this._scrWait.cancel(); return Promise.resolve(); } // esperando o jogo voltar: clicar de novo desiste
    if (!this.screen && this.noVideo) return Promise.reject(new Error('Você não tem permissão de vídeo nesta sala: câmera e transmissão de tela estão bloqueadas pela moderação.'));
    return this.screen ? Promise.resolve(this.stopLocal('screen')) : this.once('_scrBusy', () => this.toggleScreenNow(opts));
  }
  async toggleScreenNow(opts) {
    if (this.screen) return this.stopLocal('screen');
    opts = { res: 1080, fps: 30, audio: true, hint: 'motion', ...opts };
    const video = { frameRate: capFps(opts.fps), cursor: opts.cursor === true ? 'always' : 'never' }; // cursor: só com "Mostrar" (o padrão é oculto)
    if (opts.res !== 'source') { video.height = { ideal: +opts.res, max: +opts.res }; video.width = { ideal: Math.round(+opts.res * 16 / 9) }; }
    const gdm = () => navigator.mediaDevices.getDisplayMedia({ video, audio: opts.audio ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true, suppressLocalAudioPlayback: true } : false, systemAudio: 'include', selfBrowserSurface: 'exclude' });
    const cid = this.channelId;
    this._swapWhy = null; this._natWinId = await this.gameWindowViaScreen(opts);
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('indisponível (use HTTPS ou o app desktop)');
      try { this.screen = await gdm(); } catch (e0) {
        let e = e0;
        // "Could not start video source" passageiro (a placa de vídeo ou a janela ainda se preparando, troca de modo do
        // jogo): tenta mais 2 vezes antes de desistir. Era o 3º erro mais visto da transmissão
        for (let i = 0; window.lcDesktop && e.name === 'NotReadableError' && i < 2 && !(await this.srcMinimized()); i++) { // no navegador, repetir abriria o seletor de novo
          await new Promise(r => setTimeout(r, 600));
          if (!this.channelId || this.channelId !== cid) return;
          try { this.screen = await gdm(); e = null; break; } catch (e2) { e = e2; }
        }
        if (!e) { /* abriu na nova tentativa */ } else {
        // Jogo em TELA CHEIA (exclusiva): no Alt+Tab para a Resenha o Windows minimiza o jogo, e o Chromium não começa a
        // captura de uma janela minimizada ("Could not start video source"). Espera o jogo voltar à tela e começa.
        if (e.name !== 'NotReadableError' || !(await this.srcMinimized())) throw e;
        if (!(await this.waitSourceShown())) return; // desistiu, saiu da sala ou o jogo fechou
        if (!this.channelId || this.channelId !== cid) return;
        for (let i = 0; ; i++) { // o jogo leva um instante para voltar a desenhar depois de restaurado
          try { this.screen = await gdm(); break; } catch (e2) { if (e2.name !== 'NotReadableError' || i >= 5) throw e2; await new Promise(r => setTimeout(r, 400)); }
        }
        }
      }
    } catch (e) {
      if (e.name === 'NotAllowedError' || e.name === 'AbortError') return;
      // a janela escolhida já não existe (o jogo fechou ou recriou a janela ao mudar de modo): diz isso, não "tente de novo"
      if (e.name === 'NotReadableError' && await this.srcGone()) throw new Error('Não foi possível compartilhar a tela: a janela escolhida foi fechada. Abra o jogo e escolha a janela de novo.');
      throw new Error('Não foi possível compartilhar a tela: ' + (e.message || e.name) + (e.name === 'NotReadableError' ? '. Se for um jogo em tela cheia, deixe-o aberto na tela (ou use "Janela sem bordas") e tente de novo. Se continuar, transmita a tela inteira.' : '') + (this._swapWhy ? ` [${this._swapWhy}]` : ''));
    }
    if (!this.channelId || this.channelId !== cid) { this.screen?.getTracks().forEach(t => t.stop()); this.screen = null; return; } // saiu da sala enquanto abria
    const vt = this.screen.getVideoTracks()[0];
    vt.contentHint = opts.hint; vt.onended = () => this.stopLocal('screen');
    this.screenOpts = opts; this._natRestarts = []; this.natRestartCount = 0; this.natLastError = null; this._fseNative = false; this.noted = null; // avisos de uma vez por transmissão (gateway.js)
    if (this._swapWhy) this.capLog({ t: 'capnote', msg: 'captura do Chromium para jogo: ' + this._swapWhy });
    this.capStats = { since: Date.now(), chromium: { frames: 0, secs: 0 }, native: { frames: 0, sent: 0, secs: 0 } }; // painel de captura (M13)
    // app desktop: troca o áudio do PC inteiro pelo áudio só do jogo (ou "tudo menos a Resenha"); se não der, fica o do sistema
    if (opts.audio && opts.appAudio && window.lcDesktop?.appAudioStart) await this.useAppAudio(opts.appAudio);
    if (!this.screen) return; // parou enquanto preparava o áudio
    this.beforeScreen?.(); // vai ao ar agora: a repetição dos "últimos 15 segundos" para se puder sair no áudio do PC (public/ouvir15.js)
    const nat = await this.wantNative(opts);
    if (nat) { this.native = { pending: true }; this.previewOnly(vt, true); }
    this.publish('screen', this.screen); playSound('selfStreamStart'); this.watchScreen(); this.meterCapture(); this.meterBlack(); this.watchSource(); this.watchFse(); this.watchOver();
    if (nat) this.startNative().catch(() => { });
  }

  // Jogo: o Chromium (prévia, reserva ou a própria transmissão) captura a TELA do monitor do jogo, não a janela, em dois casos:
  // - captura nativa (Windows 10 ou 11): a captura de janela do Chromium é a WGC, que some com o cursor do jogo para quem
  //   joga enquanto está aberta (confirmado no 10; no 11, relato com Valorant: some na janela, aparece com a tela inteira).
  //   O nativo recebe a janela pelo id (recorte da janela no DXGI, com o cursor desenhado por ele: lc-stream cursor.rs).
  // - jogo cobrindo o monitor (tela cheia ou janela sem bordas, gameCoversMon), com ou sem o nativo, Windows 10 ou 11: a
  //   captura de janela do Chromium mostrava a janela de baixo do jogo. Sem o nativo é o Chromium que manda o vídeo, então
  //   só troca se o app avisa quando o jogo sai da frente (watchOver): no Alt+Tab o vídeo pausa em vez de mostrar a tela.
  // Com vários monitores, a tela do jogo vem do app (screenId, pelo monitor da janela); app antigo: só com um monitor.
  // Devolve o id da janela ou null.
  async gameWindowViaScreen(o) {
    const si = o.srcInfo, d = window.lcDesktop;
    // por que trocou ou não (vai no relatório da captura e na mensagem de erro: sem isso não dá para saber o que houve no PC)
    const why = (w) => { this._swapWhy = w; return null; };
    if (!si) return why('sem dados da fonte');
    if (si.type !== 'window') return why('fonte é ' + si.type);
    if (!(si.game || si.fullscreen)) return why('janela não é jogo');
    if (!/^window:/.test(si.id || '')) return why('sem id da janela');
    if (!d?.selectSource || !d.getSources) return why('app sem suporte');
    try {
      const cover = gameCoversMon(si);
      const c = await this.nativeCapable(captureMode(this.prefs)).catch(() => ({}));
      const nat = !!c.ok && await this.wantNative(o);
      if (!nat) {
        if (!cover) return why('não vai pelo nativo: ' + (this._natWhy || c.code || c.reason || '?'));
        // o Chromium vai mandar o monitor: sem o aviso de "jogo fora da tela", o Alt+Tab mostraria a tela para quem assiste
        if (!nat && !this.sfu?.ready) return why('sem SFU (na malha P2P o vídeo não pausa no Alt+Tab)');
        if (!nat && !(await d.watchSourceOver?.(si.id).catch(() => false))) return why('app sem o aviso de jogo fora da tela (atualize o app)');
      }
      const screens = (await d.getSources()).filter(x => x.type === 'screen');
      // a tela do monitor do jogo: o app diz qual é (desde a versão que manda screenId); com um monitor só, é ela
      const scr = screens.find(x => si.screenId && x.id === si.screenId) || (screens.length === 1 ? screens[0] : null);
      if (!scr) return why(screens.length + ' monitores e o app não diz em qual está o jogo (atualize o app)');
      if (!(await d.selectSource(scr.id, scr.name))) return why('selectSource falhou');
      this._swapWhy = nat ? 'ok: Chromium na tela, nativo na janela' : 'ok: jogo cobre o monitor, Chromium na tela do jogo';
      return si.id;
    } catch (e) { return why('erro: ' + (e.message || e)); }
  }
  // antes de mandar o vídeo pelo Chromium: se ele estava na tela só para a prévia (acima), volta para a JANELA do jogo
  // (nunca transmitir a tela inteira no lugar da janela escolhida). Sem conseguir, para a transmissão.
  // Exceção: jogo cobrindo o monitor (tela cheia ou janela sem bordas, gameCoversMon). A captura de janela do Chromium
  // mostra a janela de baixo do jogo (relato com Valorant) e, no Windows 10, é a WGC: borda amarela, o jogo deixa de ser
  // apresentado direto (mouse com atraso, cursor some) e a imagem congela. A tela do monitor do jogo é a mesma imagem e
  // não tem nada disso: fica nela (o Alt+Tab pausa o vídeo, watchOver).
  async chromiumOnWindow() {
    const id = this._natWinId; if (!id || !this.screen) return true;
    const d = window.lcDesktop, old = this.screen.getVideoTracks()[0], o = this.screenOpts || {};
    const si = o.srcInfo || {}; // minimizado = jogo em tela cheia depois do Alt+Tab (ex.: 4:3 esticado, que não mede o monitor todo)
    if ((gameCoversMon(si) || si.game && si.minimized) && old?.readyState === 'live') {
      this.capLog({ t: 'capnote', msg: 'jogo cobrindo o monitor (tela cheia ou janela sem bordas): o modo normal segue na tela do monitor do jogo (a captura de janela mostra a janela de baixo, tem borda amarela no Windows 10 e atrasa o jogo)' });
      return true;
    }
    try {
      await d.selectSource(id, o.srcInfo?.name || '');
      const video = { frameRate: capFps(o.fps), cursor: o.cursor === true ? 'always' : 'never' };
      if (o.res !== 'source') { video.height = { ideal: +o.res, max: +o.res }; video.width = { ideal: Math.round(+o.res * 16 / 9) }; }
      const ns = await navigator.mediaDevices.getDisplayMedia({ video, audio: false });
      const vt = ns.getVideoTracks()[0];
      if (!this.screen) { vt.stop(); return false; }
      this._natWinId = null; this.applyOver(); // agora é a janela: nada a esconder
      if (old) { old.onended = null; this.screen.removeTrack(old); old.stop(); }
      vt.contentHint = o.hint; vt.onended = () => this.stopLocal('screen');
      this.screen.addTrack(vt);
      return true;
    } catch (e) {
      this.capLog({ t: 'capnote', msg: 'não consegui voltar para a janela do jogo no Chromium: ' + (e.message || e.name) });
      this.error = 'A transmissão parou: a captura nativa falhou e não consegui capturar a janela do jogo pelo modo normal. Tente de novo.';
      this.stopLocal('screen'); this.onNativeFail?.(this.error); this.onUpdate();
      return false;
    }
  }
  // janela escolhida está minimizada agora? (só o app desktop sabe; sem ele, não)
  async srcMinimized() { try { const s = await window.lcDesktop?.sourceState?.(); return s?.kind === 'window' && !!s.minimized; } catch { return false; } }
  // janela escolhida fechada? (só o app desktop sabe; sem ele, não)
  async srcGone() { try { const s = await window.lcDesktop?.sourceState?.(); return s?.kind === 'window' && s.exists === false; } catch { return false; } }
  // espera a janela escolhida sair do minimizado (até 2 min). true = apareceu; false = desistiu/fechou/saiu da sala
  waitSourceShown() {
    const cid = this.channelId;
    this.onAutoAdjust?.('O jogo está minimizado (tela cheia). Volte para o jogo: a transmissão começa quando ele aparecer na tela. Clique em Transmitir de novo para desistir.');
    return new Promise((resolve) => {
      let done = false, timer = null;
      const end = (v) => { if (done) return; done = true; clearTimeout(timer); this._scrWait = null; this.onUpdate(); resolve(v); };
      this._scrWait = { cancel: () => end(false) };
      const t0 = Date.now();
      const tick = async () => {
        if (done) return;
        if (!this.channelId || this.channelId !== cid || Date.now() - t0 > 120000) return end(false);
        let s = null; try { s = await window.lcDesktop.sourceState(); } catch { }
        if (done) return;
        if (s && s.kind === 'window' && !s.exists) { this.onAutoAdjust?.('A janela do jogo fechou: transmissão cancelada.'); return end(false); }
        if (s && !s.minimized) return end(true);
        timer = setTimeout(tick, 500);
      };
      this.onUpdate(); tick();
    });
  }

  // ---------- áudio da transmissão só do jogo (app desktop no Windows 10 2004+) ----------
  // Como o Discord: o Windows entrega o áudio de UM programa (e dos filhos dele), em vez do PC inteiro. O programa nativo manda
  // o som em PCM, um AudioWorklet toca numa trilha comum e ela substitui o áudio do sistema que o Chromium capturou.
  // a: { mode: 'include', pid, name } (só o jogo) | { mode: 'exclude' } (tudo menos a Resenha: sem música da call, sem eco)
  async useAppAudio(a) {
    const d = window.lcDesktop; let node = null;
    try {
      const ctx = this.getCtx();
      this._pcmMod ||= ctx.audioWorklet.addModule('/appaudio-worklet.js').catch((e) => { this._pcmMod = null; throw e; });
      await this._pcmMod;
      const mk = () => { const n = new AudioWorkletNode(ctx, 'lc-pcm', { numberOfInputs: 0, outputChannelCount: [2] }); n.connect(dest); return n; };
      const dest = ctx.createMediaStreamDestination(); node = mk();
      // "só desta tela": um programa por slot, cada um com a sua fila; o destino soma as trilhas
      const extra = []; node.extra = extra;
      d.onAppAudio((b, slot) => { if (!slot) return node.port.postMessage(b); if (slot < 8) (extra[slot] ||= mk()).port.postMessage(b); });
      // vigia do app desktop: o jogo reiniciou com outro processo (religado) ou fechou (esperando voltar)
      d.onAppAudioEvent?.((ev) => { if (!this.appAudio) return; this.appAudio.state = ev.t === 'waiting' ? 'waiting' : 'ok'; this.onAppAudioEvent?.(ev); this.onUpdate(); });
      const r = await d.appAudioStart(a.mode === 'screen' ? { mode: 'screen', source: a.source } : { pid: a.pid, mode: a.mode });
      if (!r?.ok) throw new Error(r?.error || 'falhou');
      if (!this.screen) throw new Error('transmissão encerrada');
      const t = dest.stream.getAudioTracks()[0];
      for (const old of this.screen.getAudioTracks()) { this.screen.removeTrack(old); old.stop(); } // o loopback do PC inteiro sai
      this.screen.addTrack(t);
      this.appAudio = { node, dest, track: t, mode: a.mode, name: a.name || '', state: 'ok' };
      return true;
    } catch (e) {
      d.onAppAudio?.(null); d.appAudioStop?.(); node?.disconnect(); for (const n of node?.extra || []) n?.disconnect();
      if (this.screen) { this.error = `Áudio só ${a.mode === 'exclude' ? 'dos outros programas' : a.mode === 'screen' ? 'desta tela' : 'do jogo'} indisponível (${e.message}). Transmitindo o áudio do PC inteiro.`; this.onUpdate(); }
      return false;
    }
  }
  stopAppAudio() {
    const a = this.appAudio; if (!a) return;
    this.appAudio = null;
    window.lcDesktop?.onAppAudio?.(null); window.lcDesktop?.onAppAudioEvent?.(null); window.lcDesktop?.appAudioStop?.();
    a.node.disconnect(); for (const n of a.node.extra || []) n?.disconnect(); a.track.stop();
  }

  // ---------- 60/120 FPS: vídeo pelo programa nativo do app desktop (captura sem o limite de ~48 fps do Chromium) ----------
  // O Chromium continua capturando a mesma fonte, mas só para o áudio do sistema e a prévia local (leve: 10 fps, 360p).
  // Desde 60 FPS: pedindo 60, o capturador do Chromium entrega ~48 (docs/historico/PASSO0-DIAGNOSTICO-FPS.md); o programa entrega 60
  // e comprime na placa de vídeo. Chamada protegida (VP8 cifrado) e PC sem codificador de hardware seguem pelo Chromium.
  // mode: o método escolhido ('auto' | 'wgc' | 'dxgi'); 'classic'/'chromium' perguntam sem método (caminho clássico)
  async nativeCapable(mode = captureMode(this.prefs)) {
    const d = window.lcDesktop; if (!d?.nativeCapable) return { ok: false, code: 'web', reason: 'Só no app desktop para Windows.' };
    const m = ['auto', 'wgc', 'dxgi'].includes(mode) ? mode : '';
    this._natCap ||= {};
    if (!this._natCap[m]) this._natCap[m] = d.nativeCapable(m || undefined).catch((e) => ({ ok: false, reason: e.message }));
    return this._natCap[m];
  }
  // _natNoUdp: o servidor não recebeu nada do programa (portas UDP da transmissão nativa fechadas): não tenta de novo por
  // _natNoUdpMs (10 min; 2 min se o nativo já funcionou nesta sessão, então foi algo passageiro)
  // _natWhy: por que esta transmissão não saiu pelo programa nativo (telemetria da chamada, public/callqual.js NATIVE_WHY)
  async wantNative(o) {
    const mode = captureMode(this.prefs);
    // jogo (janela de jogo ou em tela cheia): abaixo de 60 FPS ainda vale o nativo NO WINDOWS 10 (decidido abaixo, quando
    // o app diz o build). Lá o Chromium captura a janela pela WGC, que congela num jogo em tela cheia exclusiva (1 quadro
    // e só o cursor andando, visto com Valorant); o nativo vai pelo DXGI, que pega a tela cheia (autoteste: 144 fps).
    // Também quando a tela cheia exclusiva foi confirmada com a transmissão no ar (watchFse).
    const si = o.srcInfo || {}, game = this._fseNative || (si.type === 'window' && (si.game || si.fullscreen));
    const low = +o.fps < NATIVE_MIN_FPS;
    const why = mode === 'chromium' ? 'forced' : this.e2ee ? 'e2ee' : this._natNoCodec ? 'codec' : low && !game ? 'lowfps' : !this.sfu?.ready ? 'nosfu' : Date.now() - (this._natNoUdp || 0) <= (this._natNoUdpMs || NATIVE_NOUDP_MS) ? 'udp' : null;
    if (why) { this._natWhy = why; this._natWhyText = null; return false; }
    // ligação pelo furo no CGNAT: o programa nativo não passa por ela. Nem tenta (e a captura nem vira prévia)
    // App com o programa que passa pelo furo (nativeFuro): tenta, a não ser que tenha falhado há pouco. App antigo: nem tenta
    if (this._punchAddr && await this.mediaHost() === this._punchAddr) {
      if (!window.lcDesktop?.nativeFuro) { this._natWhy = 'udp'; this._natWhyText = null; return false; }
      if (Date.now() - (this._natNoPunch || 0) <= NATIVE_NOPUNCH_MS) { this._natWhy = 'punch'; this._natWhyText = this._natPunchText || null; return false; }
    }
    this._natUdpTries = 0; // transmissão (ou qualidade) nova: a tentativa em outra porta vale de novo
    const c = await this.nativeCapable(mode);
    if (c.ok && low && !this._fseNative && !(+c.os > 0 && +c.os < 22000)) { this._natWhy = 'lowfps'; this._natWhyText = null; return false; } // Windows 11: o Chromium dá conta
    this._natWhy = c.ok ? null : nativeWhy(c); this._natWhyText = c.ok ? null : c.reason || null;
    // app antigo (sem escolha de método): segue no caminho clássico; o painel avisa
    this._capMode = c.ok && ['auto', 'wgc', 'dxgi'].includes(mode) && Array.isArray(c.modes) && c.modes.includes(mode) ? mode : null;
    this._capNote = c.ok ? c.note || null : null;
    return !!c.ok;
  }
  // clipe da própria transmissão pelo programa nativo (app desktop que sabe fazer isso): o vídeo do clipe vem dos quadros
  // que ele já comprimiu, então a prévia continua leve. Vale também enquanto o programa abre/reabre (pending), para o
  // buffer não ficar trocando entre o nativo e o do Chromium a cada reinício
  nativeClips() { return !!(this.native && window.lcDesktop?.nativeClip); }
  // prévia leve (10 fps, 360p). Com os clipes da própria transmissão ligados e app desktop antigo ela também é a fonte do clipe (clips.js grava
  // esta trilha): aí segue o FPS do clipe (Configurações → Clipes: 30, 60 ou o da transmissão) sem passar do da
  // transmissão, até 1080p — antes ficava sempre em 30 e o clipe de quem transmite a 120 saía a 30
  previewSpec() {
    if (this.prefs?.clipsOn !== true || this.nativeClips()) return { fps: 10, h: 360 };
    const o = this.screenOpts || {}, want = [30, 60, 0].includes(this.prefs?.clipFps) ? this.prefs.clipFps : 60, src = +o.fps || 60;
    return { fps: want ? Math.min(want, src) : src, h: Math.min(o.res === 'source' ? 1080 : +o.res || 1080, 1080) };
  }
  previewOnly(vt, on) {
    if (!vt) return;
    const o = this.screenOpts || {}, p = this.previewSpec();
    this._prevSpec = on ? p.fps + 'x' + p.h : null;
    const c = on ? { frameRate: capFps(p.fps), height: { ideal: p.h, max: p.h }, width: { ideal: Math.round(p.h * 16 / 9) } }
      : { frameRate: capFps(o.fps), ...(o.res !== 'source' ? { height: { ideal: +o.res, max: +o.res }, width: { ideal: Math.round(+o.res * 16 / 9) } } : {}) };
    return vt.applyConstraints(c).catch((e) => { this.capLog({ t: 'capnote', msg: 'não consegui ajustar a captura: ' + (e.message || e.name) }); });
  }
  // clipes ligados/desligados durante a transmissão nativa: ajusta a prévia (chamado a cada redesenho; só mexe se mudou)
  syncPreview() {
    if (!this.native) return;
    const vt = this.screen?.getVideoTracks()[0], p = this.previewSpec();
    if (vt && this._prevSpec !== p.fps + 'x' + p.h) this.previewOnly(vt, true);
  }
  async startNative({ v } = {}) {
    const d = window.lcDesktop, o = this.screenOpts || {}, sfu = this.sfu;
    if (!d?.nativeStart || !sfu) return this.nativeFallback('app desktop sem suporte');
    const my = this.native = { pending: true };
    if (!this._natEv) { this._natEv = true; d.onNativeEvent?.((ev) => this.onNativeEvent(ev)); }
    try {
      // duas camadas: a cheia e uma leve (540p ou 360p) que o servidor manda a quem não tem banda para a cheia. A leve vai
      // na metade do FPS (60 -> 30, 120 -> 60): as duas dividem o codificador da placa, e com a leve a 60 o da AMD
      // ficava ocupado e descartava quadros da cheia (46 capturados, 40 enviados)
      const topH = o.res === 'source' ? 2160 : +o.res || 1080, lowH = topH >= 1080 ? 540 : 360;
      const top = { height: topH, fps: +o.fps, kbps: Math.round(bitrateFor(o.res || 1080, +o.fps, o.bitrate, isGameShare(o)) / 1000) }, low = { height: lowH, fps: +o.fps >= 60 ? Math.min(60, Math.round(+o.fps / 2)) : +o.fps, kbps: lowH >= 540 ? 2500 : 1200 };
      const r = await this.sfuReq('native_start', { layers: 2, ...(v != null ? { v } : {}) }); // v: troca de voz (sessão na nova)
      if (this.native !== my) { this.sfuReq('native_stop', { producer_id: r.producer_id }).catch(() => { }); return; } // parou enquanto preparava: fecha só esta sessão
      const ss = r.ssrcs || [r.ssrc], layers = ss.length > 1 ? [{ ...low, ssrc: ss[0] }, { ...top, ssrc: ss[ss.length - 1] }] : [{ ...top, ssrc: ss[0] }];
      // cursor: o programa respeita "mostrar o cursor" a partir do app lançado com esta mudança (programas antigos ignoram e sempre mostram)
      const reached = await this.mediaHost();
      if (this.native !== my) { this.sfuReq('native_stop', { producer_id: r.producer_id }).catch(() => { }); return; }
      // pelo furo no CGNAT só passa a mídia do próprio WebRTC: o programa nativo não alcança o servidor. Já vai pelo modo
      // normal, sem esperar o vídeo dele nunca chegar
      // app com o programa novo e servidor com o furo aberto: o programa descobre o próprio endereço público (STUN), o
      // servidor libera (native_punch, em onNativeEvent 'srflx') e o vídeo vai pelo mesmo furo
      const furo = reached && reached === this._punchAddr && d.nativeFuro && r.furo?.ip ? { host: r.furo.ip, port: r.furo.port, furo: true, stun: r.stun || [] } : null;
      if (reached && reached === this._punchAddr && !furo) { Object.assign(my, { pending: false, producerId: r.producer_id }); return this.nativeFallback('esta ligação direta (sem VPN) não abre as portas UDP da transmissão pela placa'); }
      my.furoPid = furo ? r.producer_id : null;
      // game: janela de jogo vai pelo DXGI no programa (o WGC na janela do jogo some com o cursor de quem joga; o programa
      // desenha o cursor para quem assiste). App/programa antigos ignoram o campo
      const si = o.srcInfo, game = !!(si && si.type === 'window' && (si.game || si.fullscreen));
      const res = await d.nativeStart({ ...r, host: reached || r.host || location.hostname, ...top, layers, cursor: o.cursor === true, ...(game ? { game: true } : {}), ...(this._capMode ? { capture: this._capMode } : {}), ...(this._natWinId ? { sourceId: this._natWinId } : {}), ...(furo || { furo: false }) });
      if (this.native !== my) { if (!this.native) d.nativeStop(); this.sfuReq('native_stop', { producer_id: r.producer_id }).catch(() => { }); return; }
      if (!res?.ok) throw new Error(res?.error || 'falhou');
      Object.assign(my, { pending: false, encoder: res.encoder, gpu: res.gpu || null, w: res.w, h: res.h, producerId: r.producer_id, layers: res.layers || [], layerError: res.layerError || '', prio: res.prio || null, live: this._natLive.has(r.producer_id), capture: res.capture || null, method: my.method || res.capture?.method || (this._capMode ? null : 'wgc'), overlap: my.overlap ?? !!res.capture?.overlap });
      // o programa manda por UDP (portas RTC_NATIVE_PORTS) e enviar nunca falha do lado de cá: se o servidor não recebe nada
      // (porta fechada no firewall/roteador/Docker), quem assiste veria tela preta até o servidor desistir (60 s). O servidor
      // avisa quando os primeiros pacotes chegam (NATIVE_SCREEN_LIVE). Antes: sem o aviso em 8 s, Chromium e 10 min sem
      // tentar — mas num PC com o processador apertado o programa podia nem ter começado a mandar ainda (relato: caiu para o
      // modo normal codificando no processador, e o jogo perdeu FPS). Agora o "stats" do programa diz se ele já está mandando
      if (!my.live) { const t0 = Date.now(); my.liveTimer = setInterval(() => this.nativeLiveCheck(my, t0), 1000); }
      this.onUpdate();
    } catch (e) { if (this.native === my) this.nativeRestart(e.message); }
  }
  // o IPv4 do servidor que a mídia desta chamada já alcança (rede de casa, VPN...): o programa nativo manda para o mesmo
  // lugar. Sem isto ele mandava sempre para o IP da VPN, e sem a VPN a transmissão caía para o modo normal.
  // null (sem medida, ou ligação por IPv6/relay, que o programa não usa): vale o endereço que o servidor informa
  async mediaHost() {
    for (const t of [this.sfu?.send, this.sfu?.recv]) {
      if (!t || t.closed) continue;
      try {
        const rep = await t.getStats(), byId = new Map([...rep.values()].map(r => [r.id, r]));
        const all = [...rep.values()], sel = byId.get(all.find(r => r.type === 'transport' && r.selectedCandidatePairId)?.selectedCandidatePairId)
          || all.find(r => r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded');
        const rc = sel && byId.get(sel.remoteCandidateId), ip = rc?.address || rc?.ip;
        if (rc && byId.get(sel.localCandidateId)?.candidateType !== 'relay' && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip || '')) return ip;
      } catch { }
    }
    return null;
  }
  // sem o aviso de chegada ainda: espera, tenta outra porta ou volta ao Chromium (constantes NATIVE_* no topo)
  nativeLiveCheck(my, t0) {
    if (this.native !== my || my.live) return clearInterval(my.liveTimer);
    const now = Date.now(), el = now - t0;
    if (el < NATIVE_LIVE_MS) return;
    // mandando há NATIVE_SENT_MS sem chegar nada; programa antigo (sem "stats"): o critério de antes (8 s)
    const blocked = my.sentAt ? now - my.sentAt >= NATIVE_SENT_MS : !my.stats;
    if (!blocked && el < NATIVE_LIVE_MAX_MS) return; // ainda abrindo a captura/o codificador: espera
    clearInterval(my.liveTimer);
    if (!blocked) return this.nativeRestart(`o programa de transmissão não mandou vídeo em ${Math.round(el / 1000)} s`);
    if ((this._natUdpTries || 0) < NATIVE_UDP_TRIES) { // outra porta do intervalo (o roteador pode ter só parte aberta)
      this._natUdpTries = (this._natUdpTries || 0) + 1;
      return this.nativeRestart('o servidor não recebeu o vídeo do app; tentando outra porta UDP');
    }
    this._natNoUdp = now; this._natNoUdpMs = this._natWorked ? NATIVE_NOUDP_SHORT_MS : NATIVE_NOUDP_MS;
    this.nativeFallback('o servidor não recebeu o vídeo do app: portas UDP da transmissão nativa fechadas no servidor, ou o firewall/antivírus deste PC bloqueou o programa');
  }
  // o servidor recebeu os primeiros pacotes do programa nativo (pode chegar antes de nativeStart responder)
  onNativeLive(d) {
    const id = String(d?.producer_id || ''); if (!id) return;
    this._natLive.add(id); if (this._natLive.size > 20) this._natLive.delete(this._natLive.values().next().value);
    const n = this.native; if (n && n.producerId === id) { n.live = true; clearInterval(n.liveTimer); this._natWorked = true; this._natNoUdp = 0; }
  }
  // histórico das trocas de método e das decisões do seletor (painel de diagnóstico): só desta transmissão, nada vai para o servidor
  capLog(ev) {
    const h = this.capHist ||= [];
    if (ev.t === 'method') h.push({ kind: 'method', at: Date.now(), m: ev.m, from: ev.from || null, why: ev.why || '', ms: ev.ms ?? null, testMs: ev.testMs ?? null, auto: ev.auto !== false, overlap: !!ev.overlap });
    else h.push({ kind: 'note', at: Date.now(), msg: ev.msg || '' });
    if (h.length > CAP_HIST_MAX) h.splice(0, h.length - CAP_HIST_MAX);
  }
  onNativeEvent(ev) {
    if (ev.t === 'method' || ev.t === 'capnote') {
      if (!this.native) return;
      this.capLog(ev);
      if (ev.t === 'method') { this.native.method = ev.m; this.native.overlap = !!ev.overlap; this.onUpdate(); }
      return;
    }
    // programa nativo pelo furo: o endereço público dele vai ao servidor, que abre a passagem
    if (ev.t === 'srflx') { const pid = this.native?.furoPid; if (pid) this.sfuReq('native_punch', { producer_id: pid, ip: ev.ip, port: ev.port }).catch(e => console.warn('furo do nativo', e.message)); return; }
    const n = this.native;
    if (n && ev.t === 'stats' && !n.sentAt && (ev.kbps > 0 || ev.fps > 0)) n.sentAt = Date.now(); // o programa já está mandando vídeo
    if (!n || n.pending && ev.t === 'stats') { if (n && ev.t === 'stats') n.stats = ev; return; }
    if (ev.t === 'stats') {
      n.busy0 ??= ev.busy; n.stats = ev; if (n.prevBusy != null && ev.busy > n.prevBusy) n.busy0 = n.prevBusy; n.prevBusy = ev.busy;
      const c = this.capStats?.native; if (c) { c.frames += ev.cap || 0; c.sent += ev.fps || 0; c.secs++; }
    }
    else if (ev.t === 'resized') { n.w = ev.w; n.h = ev.h; this.onUpdate(); } // janela cresceu (ex.: jogo restaurado depois de minimizado): codificador recriado
    else if ((ev.t === 'error' || ev.t === 'exit') && !n.restarting) this.nativeRestart(ev.error || 'o programa de transmissão fechou');
  }
  // o programa nativo falhou: tenta de novo até NATIVE_RESTARTS vezes em NATIVE_RESTART_WIN ms (Alt+Tab, troca de
  // resolução, placa ocupada por um instante) antes de voltar ao Chromium. Erros que não passam sozinhos (janela fechada,
  // sem codificador) vão direto ao Chromium. Quem assiste perde a imagem por ~1-2 s, em vez de cair para ~48 fps de vez.
  nativeRestart(why) {
    const n = this.native; if (!n || !this.screen) return;
    if (NATIVE_FATAL.test(why)) return this.nativeFallback(why);
    const now = Date.now(); this._natRestarts = (this._natRestarts || []).filter(t => now - t < NATIVE_RESTART_WIN);
    if (this._natRestarts.length >= NATIVE_RESTARTS) return this.nativeFallback(why + '; falhou ' + (NATIVE_RESTARTS + 1) + ' vezes seguidas');
    this._natRestarts.push(now); this.natRestartCount = (this.natRestartCount || 0) + 1; this.natLastError = why;
    this.capLog({ t: 'capnote', msg: `programa nativo reiniciado (${this._natRestarts.length}/${NATIVE_RESTARTS}): ${why}` });
    this.stopNative();
    const wait = this.native = { pending: true, restarting: true }; // segura o lugar: a transmissão não volta ao Chromium no meio
    setTimeout(() => { if (this.native === wait && this.screen) { this.native = null; this.startNative().catch(() => { }); } }, NATIVE_RESTART_DELAY);
    this.onUpdate();
  }
  // o servidor encerrou a sessão nativa (reconexão, programa parou de mandar): tenta de novo uma vez, depois volta ao normal
  onNativeEnded(d) {
    const n = this.native; if (!n || n.producerId !== d.producer_id || d.reason === 'replaced' || d.reason === 'stopped' && !n.stats) return;
    if ((this._natRetry = (this._natRetry || 0) + 1) > 2) return this.nativeFallback('a conexão com o servidor caiu');
    window.lcDesktop?.nativeStop?.(); this.startNative().catch(() => { });
  }
  // o caminho nativo falhou: segue transmitindo pelo Chromium (até ~48 fps), sem derrubar a transmissão
  nativeFallback(why) {
    if (!this.native) return;
    // a janela transmitida fechou (o jogo foi fechado): não há o que transmitir pelo modo normal. Antes tentava a captura
    // do Chromium na janela que não existe mais e terminava em dois avisos vermelhos ("placa de vídeo indisponível" e
    // "a captura nativa falhou e não consegui…"). Agora para a transmissão com um aviso só, sem cara de erro
    if (/janela transmitida foi fechada/i.test(why)) {
      this.capLog({ t: 'capnote', msg: 'janela transmitida fechada: transmissão encerrada' });
      this.stopNative(); this.stopLocal('screen'); this.onScreenNote?.('gone'); this.onUpdate();
      return;
    }
    if (/^furo:/i.test(why)) { this._natNoPunch = Date.now(); this._natPunchText = why; }
    this._natWhy = /^furo:/i.test(why) ? 'punch' : /UDP/.test(why) ? 'udp' : /desktop sem suporte/.test(why) ? 'noexe' : 'fail'; this._natWhyText = why;
    this.capLog({ t: 'method', m: 'chromium', from: this.native.method || null, why: 'último recurso: ' + why, auto: true });
    this.stopNative();
    this.chromiumOnWindow().then((okw) => {
      const vt = okw && this.screen?.getVideoTracks()[0];
      if (!vt || this.native) return;
      this.previewOnly(vt, false);
      if (this.sfu) this.sfuProduce('screen', vt).then(() => this.applyOver(), e => console.warn('produce', e));
      this.error = 'Transmissão pela placa de vídeo indisponível (' + why + '). Continuando pelo modo normal (até ~48 FPS).';
      this.onNativeFail?.(this.error); this.onUpdate();
    });
  }
  stopNative() {
    const n = this.native; if (!n) return;
    this.native = null; clearInterval(n.liveTimer);
    window.lcDesktop?.nativeStop?.();
    // ainda preparando: a sessão é fechada quando a resposta chegar (startNative); senão fecha esta
    if (!n.pending) this.sfuReq('native_stop', { producer_id: n.producerId }).catch(() => { });
  }
  // Chromium -> nativo com a transmissão no ar (jogo em tela cheia congelou a captura); se o nativo não der, avisa como antes
  async switchToNative() {
    const vt = this.screen?.getVideoTracks()[0]; if (!vt || this.native) return;
    const nat = await this.wantNative(this.screenOpts || {});
    if (!this.screen || this.native) return;
    if (!nat) { this.onFse?.(this.fse); return; }
    this._natRestarts = []; this._natRetry = 0;
    this.sfuStop('screen'); this.native = { pending: true }; this.previewOnly(vt, true); this.startNative().catch(() => { });
    this.applyOver(); this.onUpdate();
  }
  // método de captura trocado nas configurações com a transmissão no ar: reinicia só o vídeo (1-2 s), voz e sala seguem
  async applyCaptureMode() {
    const vt = this.screen?.getVideoTracks()[0]; if (!vt) return;
    this.capLog({ t: 'capnote', msg: 'método trocado nas configurações: ' + CAPTURE_METHODS[captureMode(this.prefs)] });
    this._natRestarts = []; this._natRetry = 0;
    const nat = await this.wantNative(this.screenOpts || {});
    if (!this.screen) return;
    if (this.native) this.stopNative();
    if (nat) { this.sfuStop('screen'); this.native = { pending: true }; this.previewOnly(vt, true); this.startNative().catch(() => { }); }
    else {
      if (!(await this.chromiumOnWindow())) return;
      const vt = this.screen?.getVideoTracks()[0]; if (!vt) return;
      this.previewOnly(vt, false);
      if (this.sfu && !this.sfu.producers.screen) await this.sfuProduce('screen', vt).catch(e => console.warn('produce', e));
      this.applyOver();
      this.capLog({ t: 'method', m: 'chromium', from: null, why: this._natWhy === 'forced' ? 'forçado nas configurações' : 'nativo indisponível: ' + (this._natWhyText || this._natWhy || '?'), auto: this._natWhy !== 'forced' });
    }
    this.onUpdate();
  }
  // muda resolução/fps/otimização da transmissão em andamento
  async changeScreenQuality(opts) {
    let vt = this.screen?.getVideoTracks()[0]; if (!vt) return;
    const was = this.screenOpts || {}, o = this.screenOpts = { ...this.screenOpts, ...opts };
    // entrar/sair do modo 120 FPS ou mudar a qualidade dele: reinicia o programa nativo (1-2 s)
    const nat = await this.wantNative(o);
    if (nat) {
      if (!this.native) { this.sfuStop('screen'); this.native = { pending: true }; this.previewOnly(vt, true); }
      else if (was.res === o.res && was.fps === o.fps && +was.bitrate === +o.bitrate) { this.onUpdate(); return; }
      else window.lcDesktop?.nativeStop?.();
      this.startNative().catch(() => { }); this.onUpdate(); return;
    }
    if (this.native) {
      this.stopNative();
      if (!(await this.chromiumOnWindow())) return;
      vt = this.screen?.getVideoTracks()[0]; if (!vt) return;
      this.previewOnly(vt, false); if (this.sfu) await this.sfuProduce('screen', vt).catch(e => console.warn('produce', e));
      this.applyOver();
    }
    const c = { frameRate: capFps(o.fps) };
    if (o.res !== 'source') { c.height = { ideal: +o.res, max: +o.res }; c.width = { ideal: Math.round(+o.res * 16 / 9) }; }
    try { await vt.applyConstraints(c); } catch (e) { console.warn('applyConstraints', e); }
    vt.contentHint = o.hint;
    if (this.tunnel) this.tunnelVideo('screen');
    else if (this.sfu) this.sfuTuneScreen();
    else for (const p of this.peers.values()) this.tuneSender(p, 'screenvideo', 'screen');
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
    if (kind === 'screen') { this._natNoCodec = false; if (this._overOn != null) window.lcDesktop?.watchSourceOver?.(null)?.catch?.(() => { }); this._overOn = null; this._overHid = false; this.stopNative(); this._natWinId = null; this.capHist = null; this.stopAppAudio(); clearInterval(this._gt); this.gov = null; clearInterval(this._ew); clearInterval(this._fse); if (this._hwTrial && !this._hwTrial.done) { this._hwTrial = null; this._hw = true; } /* teste do VP8 interrompido: a próxima começa na placa e pode testar de novo */ this.fse = null; clearInterval(this._sw); clearInterval(this._bk); clearInterval(this._src); this.captureFps = null; this.captureBlack = false; this.screenNote = null; }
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
    clearTimeout(ctx._nap); ctx._nap = setTimeout(() => { if (ctx.state === 'running') ctx.suspend().catch(() => { }); }, 4000); // dorme sem som tocando
  } catch { }
}
