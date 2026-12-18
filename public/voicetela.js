// Transmissão de tela da chamada, separada de public/voice.js (só arrumação: os métodos são os mesmos da classe Voice e
// voltam para ela em voice.js com Object.defineProperty). Aqui: começar e parar a transmissão, captura nativa do app de PC,
// janela do jogo, áudio do app, qualidade, e o controle durante a transmissão (codificador, tela cheia exclusiva, tela
// preta, sobreposição, saúde da captura e o governador de qualidade).
// sem import de voice.js (import circular): voice.js entrega o que estes métodos usam
export function screenMethods({ playSound, captureMode, capFps, setSender, ENC, isGameShare, bitrateFor, NATIVE_RESTARTS, GOV_BAD, gameCoversMon, TUNNEL_FITS, NATIVE_NOUDP_MS, GOV_TICK, FSE_TICK, CAP_HIST_MAX, nativeWhy, frameMax, NATIVE_UDP_TRIES, NATIVE_SENT_MS, NATIVE_RESTART_WIN, NATIVE_RESTART_DELAY, NATIVE_NOUDP_SHORT_MS, NATIVE_NOPUNCH_MS, NATIVE_MIN_FPS, NATIVE_LIVE_MS, NATIVE_LIVE_MAX_MS, NATIVE_FATAL, GOV_VIEWERS_MS, GOV_TRIAL_READS, FSE_FROZEN_TICKS, FSE_CONFIRM_TICKS, CAPTURE_METHODS, lightFps }) {
  return {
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
      // placa e processador juntos ("OpenH264, MediaFoundation…Accelerator"): o navegador só pôs no processador a camada pequena
      // demais para a placa (abaixo de 360p, janela pequena transmitida). Refazer o envio tirava a placa da imagem cheia e
      // parava a transmissão por ~1 s; fica como está, e a conferência de placa lenta logo abaixo continua valendo
      if (/OpenH264/i.test(enc) && !/Accelerator/i.test(enc)) return this.codecSwitch(false, 'O Chromium trocou a placa de vídeo pelo H.264 no processador (OpenH264): mudando para VP8.');
      if (top.powerEfficientEncoder !== true || t || (navigator.hardwareConcurrency || 0) < ENC.cpus) { slow.length = 0; return; }
      // só placa lenta por ela mesma (sem limite): com limite de CPU, ir para o processador pioraria; de banda, não é o codificador
      if (cap >= 10 && fps < want * 0.6 && (top.qualityLimitationReason || 'none') === 'none') slow.push(fps); else slow.length = 0; // tela parada (captura < 10) não conta
      if (slow.length < ENC.slow) return;
      const before = Math.round(avg(slow)); slow.length = 0;
      this._hwTrial = { before, reads: [], done: false };
      return this.codecSwitch(false, `Placa de vídeo lenta (${before} de ${Math.round(want)} FPS): testando VP8 no processador.`);
    }, ENC.tick);
  },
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
  },
  encNote(note) {
    this.capLog({ t: 'capnote', msg: 'codificador: ' + note });
    this._encNote = { at: Date.now(), note };
    const g = this.gov; if (g && !g.steps.includes(this._encNote)) { g.note = note; g.steps.push(this._encNote); if (g.steps.length > 20) g.steps.shift(); }
    this.onUpdate();
  },
  async hwH264() {
    if (this._hw !== undefined) return this._hw;
    try {
      const r = await navigator.mediaCapabilities.encodingInfo({ type: 'webrtc', video: { contentType: 'video/H264;profile-level-id=640032;packetization-mode=1', width: 1920, height: 1080, bitrate: 5e6, framerate: +this.screenOpts?.fps || 30 } });
      this._hw = !!(r.supported && r.powerEfficient);
    } catch { this._hw = false; }
    return this._hw;
  },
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
  },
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
  },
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
  },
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
  },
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
  },
  // o Chromium está mandando o monitor do jogo (não a janela, nem o nativo)?
  monForGame() { return !!this._natWinId && !this.native && !!this.screen; },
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
  },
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
  },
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
  },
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
  },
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
  },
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
  },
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
  },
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
  },
  // uma aplicação por vez, na ordem (o controle e a troca de qualidade mexem nos mesmos parâmetros do codificador)
  govApply(g, ch, note) { return (this._govP = Promise.resolve(this._govP).catch(() => { }).then(() => this.govApplyNow(g, ch, note))); },
  async govApplyNow(g, ch, note) {
    const p = this.sfu?.producers.screen; if (!p?.rtpSender || this.gov !== g) return;
    Object.assign(g, ch); g.bad = 0; g.good = 0; g.cool = 2; g.note = note; g.steps.push({ at: Date.now(), note }); if (g.steps.length > 20) g.steps.shift();
    this.capLog({ t: 'capnote', msg: 'controle da transmissão: ' + note }); // cada troca reconfigura o codificador: quem assiste pode ver um corte
    g.applying = true; // os parâmetros mudam em duas etapas (passando por 'balanced'); quem lê o estado espera terminar
    const lv = g.ladder[g.level], capH = this.screen?.getVideoTracks()[0]?.getSettings?.().height || lv.h, s = Math.max(1, capH / lv.h);
    try {
      const layers = (prm) => { const n = prm.encodings.length; prm.encodings.forEach((e, i) => { e.scaleResolutionDownBy = s * 2 ** (n - 1 - i); e.maxFramerate = lightFps(this, i, n, lv.f) ?? lv.f; if (i < n - 1) e.active = !g.layersOff; }); }; // camadas leves com teto (voice.js LIGHT_FPS)
      // engajado: a resolução fica com este controle (o codificador derruba quadros, não a imagem)
      // passar por 'balanced' zera as restrições que o próprio WebRTC acumulou (ex.: fps cortado por CPU em 1080p). Sem
      // isso, depois de descer para 720p o fps ficava preso nos ~34 da restrição antiga (medido: 720p fixo desde o
      // início dá 60 fps sem limite no mesmo processador)
      await setSender(p.rtpSender, (prm) => { layers(prm); prm.degradationPreference = 'balanced'; });
      if (this.gov !== g) return; // a qualidade mudou (ou a transmissão parou) no meio: não sobrescreve o que veio depois
      await setSender(p.rtpSender, (prm) => { prm.degradationPreference = g.level > 0 || g.layersOff || this.screenOpts?.hint === 'detail' ? 'maintain-resolution' : 'maintain-framerate'; });
    } catch (e) { console.warn('controle da transmissão', e); } finally { g.applying = false; }
    this.onUpdate();
  },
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
      // camadas leves com o teto delas (LIGHT_FPS): antes, aqui, todas voltavam ao fps cheio no começo de cada transmissão
      const want = (i, n) => lightFps(this, i, n, fps) ?? fps;
      if (p.rtpSender.getParameters().encodings?.some((e, i, a) => e.maxFramerate !== want(i, a.length))) await setSender(p.rtpSender, (prm) => prm.encodings.forEach((e, i) => { e.maxFramerate = want(i, prm.encodings.length); }));
    } catch { }
    this.govStart(); // qualidade nova escolhida (ou transmissão nova): o controle recomeça do topo
  },
  // opts: { res: 720|1080|1440|'source', fps: 15|30|60, audio: bool, hint: 'motion'|'detail' }
  toggleScreen(opts) {
    if (this._scrWait) { this._scrWait.cancel(); return Promise.resolve(); } // esperando o jogo voltar: clicar de novo desiste
    if (!this.screen && this.noVideo) return Promise.reject(new Error('Você não tem permissão de vídeo nesta sala: câmera e transmissão de tela estão bloqueadas pela moderação.'));
    return this.screen ? Promise.resolve(this.stopLocal('screen')) : this.once('_scrBusy', () => this.toggleScreenNow(opts));
  },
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
  },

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
  },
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
  },
  // janela escolhida está minimizada agora? (só o app desktop sabe; sem ele, não)
  async srcMinimized() { try { const s = await window.lcDesktop?.sourceState?.(); return s?.kind === 'window' && !!s.minimized; } catch { return false; } },
  // janela escolhida fechada? (só o app desktop sabe; sem ele, não)
  async srcGone() { try { const s = await window.lcDesktop?.sourceState?.(); return s?.kind === 'window' && s.exists === false; } catch { return false; } },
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
  },

  // ---------- áudio da transmissão só do jogo (app desktop no Windows 10 2004+) ----------
  // Como o Discord: o Windows entrega o áudio de UM programa (e dos filhos dele), em vez do PC inteiro. O programa nativo manda
  // o som em PCM, um AudioWorklet toca numa trilha comum e ela substitui o áudio do sistema que o Chromium capturou.
  // a: { mode: 'include', pid, name } (só o jogo) | { mode: 'exclude' } (tudo menos a Resenha: sem música da call, sem eco)
  async useAppAudio(a) {
    const d = window.lcDesktop; let node = null;
    try {
      const ctx = this.getCtx();
      // o módulo vale só para o contexto de áudio em que foi carregado: saindo e voltando da sala o contexto é outro, e o
      // nó novo quebrava ("AudioWorklet does not have a valid AudioWorkletGlobalScope", etapa 3, item 5)
      if (this._pcmCtx !== ctx) { this._pcmCtx = ctx; this._pcmMod = null; }
      this._pcmMod ||= ctx.audioWorklet.addModule('/appaudio-worklet.js').catch((e) => { this._pcmMod = null; throw e; });
      await this._pcmMod;
      const mk = () => { try { const n = new AudioWorkletNode(ctx, 'lc-pcm', { numberOfInputs: 0, outputChannelCount: [2] }); n.connect(dest); return n; } catch (e) { console.warn('áudio do jogo', e); return null; } };
      const dest = ctx.createMediaStreamDestination(); node = mk(); if (!node) throw new Error('o áudio do jogo não abriu');
      // "só desta tela": um programa por slot, cada um com a sua fila; o destino soma as trilhas
      const extra = []; node.extra = extra;
      d.onAppAudio((b, slot) => { if (!slot) return node.port.postMessage(b); if (slot < 8) (extra[slot] ||= mk())?.port.postMessage(b); });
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
  },
  stopAppAudio() {
    const a = this.appAudio; if (!a) return;
    this.appAudio = null;
    window.lcDesktop?.onAppAudio?.(null); window.lcDesktop?.onAppAudioEvent?.(null); window.lcDesktop?.appAudioStop?.();
    a.node.disconnect(); for (const n of a.node.extra || []) n?.disconnect(); a.track.stop();
  },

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
  },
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
  },
  // clipe da própria transmissão pelo programa nativo (app desktop que sabe fazer isso): o vídeo do clipe vem dos quadros
  // que ele já comprimiu, então a prévia continua leve. Vale também enquanto o programa abre/reabre (pending), para o
  // buffer não ficar trocando entre o nativo e o do Chromium a cada reinício
  nativeClips() { return !!(this.native && window.lcDesktop?.nativeClip); },
  // prévia leve (10 fps, 360p). Com os clipes da própria transmissão ligados e app desktop antigo ela também é a fonte do clipe (clips.js grava
  // esta trilha): aí segue o FPS do clipe (Configurações → Clipes: 30, 60 ou o da transmissão) sem passar do da
  // transmissão, até 1080p — antes ficava sempre em 30 e o clipe de quem transmite a 120 saía a 30
  previewSpec() {
    if (this.prefs?.clipsOn !== true || this.nativeClips()) return { fps: 10, h: 360 };
    const o = this.screenOpts || {}, want = [30, 60, 0].includes(this.prefs?.clipFps) ? this.prefs.clipFps : 60, src = +o.fps || 60;
    return { fps: want ? Math.min(want, src) : src, h: Math.min(o.res === 'source' ? 1080 : +o.res || 1080, 1080) };
  },
  previewOnly(vt, on) {
    if (!vt) return;
    const o = this.screenOpts || {}, p = this.previewSpec();
    this._prevSpec = on ? p.fps + 'x' + p.h : null;
    const c = on ? { frameRate: capFps(p.fps), height: { ideal: p.h, max: p.h }, width: { ideal: Math.round(p.h * 16 / 9) } }
      : { frameRate: capFps(o.fps), ...(o.res !== 'source' ? { height: { ideal: +o.res, max: +o.res }, width: { ideal: Math.round(+o.res * 16 / 9) } } : {}) };
    return vt.applyConstraints(c).catch((e) => { this.capLog({ t: 'capnote', msg: 'não consegui ajustar a captura: ' + (e.message || e.name) }); });
  },
  // clipes ligados/desligados durante a transmissão nativa: ajusta a prévia (chamado a cada redesenho; só mexe se mudou)
  syncPreview() {
    if (!this.native) return;
    const vt = this.screen?.getVideoTracks()[0], p = this.previewSpec();
    if (vt && this._prevSpec !== p.fps + 'x' + p.h) this.previewOnly(vt, true);
  },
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
  },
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
  },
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
  },
  // o servidor recebeu os primeiros pacotes do programa nativo (pode chegar antes de nativeStart responder)
  onNativeLive(d) {
    const id = String(d?.producer_id || ''); if (!id) return;
    this._natLive.add(id); if (this._natLive.size > 20) this._natLive.delete(this._natLive.values().next().value);
    const n = this.native; if (n && n.producerId === id) { n.live = true; clearInterval(n.liveTimer); this._natWorked = true; this._natNoUdp = 0; }
  },
  // histórico das trocas de método e das decisões do seletor (painel de diagnóstico): só desta transmissão, nada vai para o servidor
  capLog(ev) {
    const h = this.capHist ||= [];
    if (ev.t === 'method') h.push({ kind: 'method', at: Date.now(), m: ev.m, from: ev.from || null, why: ev.why || '', ms: ev.ms ?? null, testMs: ev.testMs ?? null, auto: ev.auto !== false, overlap: !!ev.overlap });
    else h.push({ kind: 'note', at: Date.now(), msg: ev.msg || '' });
    if (h.length > CAP_HIST_MAX) h.splice(0, h.length - CAP_HIST_MAX);
  },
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
  },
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
  },
  // o servidor encerrou a sessão nativa (reconexão, programa parou de mandar): tenta de novo uma vez, depois volta ao normal
  onNativeEnded(d) {
    const n = this.native; if (!n || n.producerId !== d.producer_id || d.reason === 'replaced' || d.reason === 'stopped' && !n.stats) return;
    if ((this._natRetry = (this._natRetry || 0) + 1) > 2) return this.nativeFallback('a conexão com o servidor caiu');
    window.lcDesktop?.nativeStop?.(); this.startNative().catch(() => { });
  },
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
  },
  stopNative() {
    const n = this.native; if (!n) return;
    this.native = null; clearInterval(n.liveTimer);
    window.lcDesktop?.nativeStop?.();
    // ainda preparando: a sessão é fechada quando a resposta chegar (startNative); senão fecha esta
    if (!n.pending) this.sfuReq('native_stop', { producer_id: n.producerId }).catch(() => { });
  },
  // Chromium -> nativo com a transmissão no ar (jogo em tela cheia congelou a captura); se o nativo não der, avisa como antes
  async switchToNative() {
    const vt = this.screen?.getVideoTracks()[0]; if (!vt || this.native) return;
    const nat = await this.wantNative(this.screenOpts || {});
    if (!this.screen || this.native) return;
    if (!nat) { this.onFse?.(this.fse); return; }
    this._natRestarts = []; this._natRetry = 0;
    this.sfuStop('screen'); this.native = { pending: true }; this.previewOnly(vt, true); this.startNative().catch(() => { });
    this.applyOver(); this.onUpdate();
  },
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
  },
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
  };
}
