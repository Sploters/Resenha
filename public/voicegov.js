// Vigias da transmissão de tela (parte da classe Voice, separada de public/voice.js): codificador real (encWatchStart,
// encNote), tela congelada ou preta (watchFse, meterBlack), modo reserva do Windows 10 (watchOver, applyOver), fonte e
// captura (watchSource, meterCapture, watchScreen) e o governador de qualidade (govLadder, govStart). Os métodos entram
// na Voice em public/voice.js (mixGov); "this" é a Voice.
import { ENC, FSE_TICK, FSE_CONFIRM_TICKS, FSE_FROZEN_TICKS, GOV_TICK, GOV_BAD, GOV_VIEWERS_MS, GOV_TRIAL_READS, bitrateFor, captureMode, frameMax, isGameShare, setSender } from './voice.js';

const TUNNEL_FITS = 8e6; // o que passa pelo túnel (server/sfu.js TUNNEL_VIDEO_KBPS)

export class VoiceGov {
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
}
