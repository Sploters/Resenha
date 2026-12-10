// Cadeia do microfone (WebAudio): high-pass → redução de ruído (RNNoise/GTCRN, filtro de ventilador, porta por voz) →
// noise gate → ganho, e o aquecimento dela. Separada de public/voice.js (que reexporta tudo daqui).

const NS = '/vendor/ns';
const loadedModules = new WeakMap();
let nsLib;
const wasmCache = {}; // modo de ruído -> Promise<ArrayBuffer> do modelo

export const NOISE_MODES = {
  off: 'Nenhuma',
  standard: 'Padrão (navegador)',
  rnnoise: 'Alta — RNNoise (IA)',
  gtcrn: 'Máxima — GTCRN (IA, mais pesado)',
};

// guarda a promessa (não só "carregado"): o aquecimento (warmMic) e a montagem pedem o mesmo módulo ao mesmo tempo, e
// registrar o mesmo processador duas vezes no worklet dá erro
function ensureModule(ctx, name, url = `${NS}/${name}/workletProcessor.js`) {
  let m = loadedModules.get(ctx); if (!m) loadedModules.set(ctx, m = new Map());
  if (!m.has(name)) m.set(name, ctx.audioWorklet.addModule(url).catch((e) => { m.delete(name); throw e; }));
  return m.get(name);
}
export const loadNs = () => (nsLib ? Promise.resolve(nsLib) : import(`${NS}/index.js`).then((m) => (nsLib = m)));
// o modelo (.wasm) é baixado uma vez por abertura do app; cada nó recebe uma cópia (o nó pode transferir o buffer)
export const loadWasm = (m) => (wasmCache[m] ||= (m === 'rnnoise' ? nsLib.loadRnnoise({ url: `${NS}/rnnoise.wasm`, simdUrl: `${NS}/rnnoise_simd.wasm` }) : nsLib.loadGtcrn({ url: `${NS}/gtcrn.wasm` }))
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
