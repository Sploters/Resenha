// Painel "Desempenho" da transmissão (jogar junto e controle remoto), para quem transmite e para quem joga/assiste.
// Uma vez por segundo lê os contadores do navegador (getStats) e, com jogadores, o eco de comando (REMOTE_PING/PONG pelo
// mesmo caminho dos comandos); sem jogar, pede o resumo de quem transmite a cada 2 s (PERF_HOST_ASK, só na mesma sala de
// voz). Cada número diz de onde vem:
//  - medido: contador do navegador/programa ou tempo cronometrado aqui;
//  - estimado: conta a partir de números medidos (ex.: ida = metade da ida e volta);
//  - anfitrião: medido no PC de quem transmite e mandado no eco (o relógio dele, não o daqui).
// Sem dado confiável, mostra "—" (nunca um número inventado). Copiar (texto) e Exportar (JSON, últimos 2 min).
import { h, icon } from './util.js';
import { S, toast, user } from './state.js';
import { voice } from './gateway.js';
import { captureMode } from './voice.js';
import { perf, myPlay, playersOf, sessionsForPing, sendPing, askHost } from './remote.js';
import { NATIVE_WHY_TXT } from './callqual.js';

const KEEP = 120; // amostras (1 por segundo)
let panel = null, timer = 0, target = null, samples = [], prev = new Map(), rvfc = null, askN = 0;
const nm = (uid) => user(uid)?.display_name || user(uid)?.username || '?';
const r1 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
const pct = (a, q) => { const v = a.filter(x => x != null).sort((x, y) => x - y); return v.length ? v[Math.min(v.length - 1, Math.floor(q * v.length))] : null; };
const delta = (key, now, vals) => { const p = prev.get(key); prev.set(key, { t: now, ...vals }); return p; };
const hms = (iso) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : null);

// Linha do tempo para o relatório (o contador do navegador só soma desde o começo, sem dizer quando). As duas são
// alimentadas pelo vigia da transmissão (streamwatch.js, a cada 5 s), mesmo com o painel fechado:
//  - travamentos de cada transmissão assistida: hora, quantos e como estava a imagem;
//  - codificador da sua transmissão: quando o Chromium troca (ex.: placa de vídeo -> OpenH264), a hora da troca.
const fz = new Map(); // uid -> { last, list }
export function noteFreezes(uid, st) {
  if (st?.freezes == null) return;
  let e = fz.get(uid);
  if (!e) { if (fz.size >= 10) fz.delete(fz.keys().next().value); fz.set(uid, e = { last: 0, list: [] }); }
  const n = st.freezes - e.last; e.last = st.freezes;
  if (n <= 0) return; // n < 0: recebimento novo (o contador recomeça); a lista continua
  e.list.push({ em: new Date().toISOString(), n, total: st.freezes, fps: r1(st.fps), kbps: st.kbps != null ? Math.round(st.kbps) : null, loss: r1(st.loss) });
  if (e.list.length > 60) e.list.shift();
}
export const freezeTimes = (uid) => fz.get(uid)?.list.slice() || [];
let encHist = { pid: null, list: [] };
function noteEncoder(pid, r) {
  if (encHist.pid !== pid) encHist = { pid, list: [] };
  const enc = r.encoderImplementation;
  if (!enc || /^unknown$/i.test(enc) || encHist.list.at(-1)?.enc === enc) return;
  encHist.list.push({ em: new Date().toISOString(), enc: String(enc).slice(0, 80), hw: r.powerEfficientEncoder ?? null, w: r.frameWidth || null, h: r.frameHeight || null });
  if (encHist.list.length > 10) encHist.list.shift();
}
export const encoderHistory = () => encHist.list.slice();

// par de candidatos em uso: RTT do ICE (medido) e por onde a mídia passa (UDP/TCP, direto ou relay)
async function transportOf(t) {
  if (!t || t.closed) return null;
  try {
    const st = await t.getStats(); let pair = null; const by = new Map(); st.forEach(r => by.set(r.id, r));
    st.forEach(r => { if (r.type === 'candidate-pair' && (r.nominated || r.state === 'succeeded') && (!pair || r.nominated)) pair = r; });
    if (!pair) return null;
    const lc = by.get(pair.localCandidateId), rc = by.get(pair.remoteCandidateId);
    const proto = (lc?.relayProtocol || lc?.protocol || rc?.protocol || '').toUpperCase();
    return { rtt: pair.currentRoundTripTime != null ? pair.currentRoundTripTime * 1000 : null, via: `${proto || '?'}${lc?.candidateType === 'relay' ? ' por relay (TURN)' : lc?.candidateType === 'host' ? ' direto (rede local)' : ' direto'}` };
  } catch { return null; }
}
// FPS exibidos: quadros que chegaram à tela no <video> da transmissão (requestVideoFrameCallback)
function countFrames(uid) {
  const v = document.querySelector(`.tile.screen[data-sid="${uid}"] video`);
  if (rvfc?.v === v) return rvfc; if (!v?.requestVideoFrameCallback) return (rvfc = null);
  const st = rvfc = { v, n: 0 };
  const cb = () => { if (rvfc !== st) return; st.n++; v.requestVideoFrameCallback(cb); };
  v.requestVideoFrameCallback(cb); return st;
}
// quem assiste/joga: o que CHEGA da transmissão de uid
async function viewerSample(uid, now) {
  const out = { role: 'jogador', host: uid };
  const e = [...(voice.sfu?.consumers.values() || [])].filter(x => x.uid === uid && x.source === 'screen' && !x.c.closed).at(-1);
  if (e) {
    try {
      const st = await e.c.getStats(); let r = null, codec = null; st.forEach(x => { if (x.type === 'inbound-rtp' && x.kind === 'video') r = x; });
      if (r) { st.forEach(x => { if (x.id === r.codecId) codec = x; });
        const p = delta('in:' + uid, now, { fr: r.framesReceived, fd: r.framesDecoded, fx: r.framesDropped, dt: r.totalDecodeTime, jd: r.jitterBufferDelay, je: r.jitterBufferEmittedCount, b: r.bytesReceived, pl: r.packetsLost, pr: r.packetsReceived, fz: r.freezeCount });
        Object.assign(out, { w: r.frameWidth, h: r.frameHeight, codec: codec?.mimeType?.replace('video/', '') || null, decoder: r.decoderImplementation || null, hwDecoder: r.powerEfficientDecoder ?? null, jitter: r.jitter != null ? r.jitter * 1000 : null, freezes: r.freezeCount ?? null });
        if (p) { const dt = (now - p.t) / 1000, dd = r.framesDecoded - p.fd, de = r.jitterBufferEmittedCount - p.je, dl = r.packetsLost - p.pl, dr = r.packetsReceived - p.pr;
          Object.assign(out, { fpsIn: (r.framesReceived - p.fr) / dt, fpsDec: dd / dt, dropped: r.framesDropped - p.fx, decMs: dd > 0 ? (r.totalDecodeTime - p.dt) / dd * 1000 : null, jbMs: de > 0 ? (r.jitterBufferDelay - p.jd) / de * 1000 : null,
            kbps: (r.bytesReceived - p.b) * 8 / dt / 1000, loss: dl + dr > 0 ? Math.max(0, dl) / (dl + dr) * 100 : 0 }); }
      }
    } catch { }
  }
  const f = countFrames(uid), pf = delta('shown:' + uid, now, { n: f?.n ?? 0 });
  if (f && pf) out.fpsShown = (f.n - pf.n) / ((now - pf.t) / 1000);
  const tr = await transportOf(voice.sfu?.recv); if (tr) { out.rtt = tr.rtt; out.via = tr.via; }
  if (voice.tunnel) { // pelo túnel não há conexão WebRTC: os números vêm do receptor do próprio app
    out.rtt = voice.tunnel.rtt; out.via = 'Conexão do site (sem ligação direta)';
    const v = voice.tunnel.videoStats(uid);
    if (v) {
      Object.assign(out, { w: v.w, h: v.h, codec: v.codec?.toUpperCase() || null, jbMs: v.delay });
      const pv = delta('tun:' + uid, now, { f: v.frames, b: v.bytes });
      if (pv) { const dt = (now - pv.t) / 1000; out.fpsDec = (v.frames - pv.f) / dt; out.kbps = (v.bytes - pv.b) * 8 / dt / 1000; }
    }
  }
  const s = myPlay(uid);
  if (s?.state === 'active') {
    const a = perf.rtt.get(s.id) || []; out.cmdRtt = pct(a.slice(-30).map(x => x.ms), .5); out.cmdRtt95 = pct(a.slice(-30).map(x => x.ms), .95); out.cmdN = a.length;
    const hi = perf.host.get(s.id); if (hi && now - hi.at < 5000) out.hostInfo = hi.h;
  }
  if (!out.hostInfo) { const hi = perf.hostOf.get(uid); if (hi && now - hi.at < 5000) out.hostInfo = hi.h; } // só assistindo: veio pelo pedido do painel
  // captura -> exibição: o Chromium não expõe o horário de captura do quadro aqui (abs-capture-time não chega pelo SFU),
  // então é a soma do que foi medido em cada ponta: codificação + metade do RTT de cada um ao servidor + buffer + decodificação
  const hI = out.hostInfo;
  if (hI?.encMs != null && hI.rtt != null && out.rtt != null && out.jbMs != null && out.decMs != null) out.glassEst = hI.encMs + hI.rtt / 2 + out.rtt / 2 + out.jbMs + out.decMs;
  return out;
}
// de onde sai a transmissão (no PC de quem transmite): app ou navegador, sistema, método de captura, o que é capturado,
// placa de vídeo e HDR. A placa vem do programa nativo; sem ele, é a que o navegador usa (WebGL), que num notebook com duas
// placas pode não ser a do jogo. HDR: o navegador diz se a tela está em alto alcance dinâmico (não vê o Auto HDR do jogo)
let gpuName, osVer;
function webglGpu() {
  if (gpuName !== undefined) return gpuName;
  gpuName = null;
  try {
    const gl = document.createElement('canvas').getContext('webgl'), ext = gl?.getExtension('WEBGL_debug_renderer_info');
    // "ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 (0x00002206) Direct3D11 vs_5_0 ps_5_0, D3D11)" -> "NVIDIA GeForce RTX 3080"
    const r = String(gl?.getParameter(ext?.UNMASKED_RENDERER_WEBGL) || ''), m = r.match(/^ANGLE \([^,]*, (.+?)(?: \(0x[0-9a-f]+\))?(?: Direct3D[^,]*)?(?:, [^,]*)?\)$/i);
    if (ext) gpuName = (m ? m[1] : r).trim().slice(0, 100) || null;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { }
  return gpuName;
}
async function osName() {
  if (osVer !== undefined) return osVer;
  const ua = navigator.userAgentData, s = navigator.userAgent;
  osVer = ua?.platform || (/Windows/.test(s) ? 'Windows' : /Android/.test(s) ? 'Android' : /iPhone|iPad/.test(s) ? 'iOS' : /Mac OS/.test(s) ? 'macOS' : /Linux/.test(s) ? 'Linux' : null);
  if (osVer === 'Windows' && ua?.getHighEntropyValues) { // versão da plataforma 13+ = Windows 11
    try { const v = parseInt((await ua.getHighEntropyValues(['platformVersion'])).platformVersion, 10); if (v >= 13) osVer = 'Windows 11'; else if (v > 0) osVer = 'Windows 10'; } catch { }
  }
  return osVer;
}
function browserName() {
  const bs = navigator.userAgentData?.brands || [], b = bs.find(x => !/Not.?A.?Brand|Chromium/i.test(x.brand)) || bs.find(x => /Chromium/.test(x.brand));
  if (b) return `${b.brand} ${b.version}`.slice(0, 40);
  const m = navigator.userAgent.match(/(Firefox|Edg|Chrome|Safari)\/(\d+)/); return m ? `${m[1] === 'Edg' ? 'Edge' : m[1]} ${m[2]}` : null;
}
export async function hostEnv() {
  const n = voice.native, nat = !!(n && !n.pending), vt = voice.screen?.getVideoTracks?.()[0];
  return {
    client: window.lcDesktop ? 'app' : 'navegador', browser: browserName(), os: await osName(),
    capture: nat ? (n.method || n.stats?.m || null) : voice.screen ? 'chromium' : null, capMode: window.lcDesktop ? captureMode(voice.prefs) : null,
    surface: vt?.getSettings?.().displaySurface || null, fullscreen: typeof n?.stats?.fs === 'boolean' ? n.stats.fs : null,
    repeats: nat && Number.isFinite(n.stats?.repeats) ? n.stats.repeats : null,
    gpu: (nat && n.gpu) || webglGpu(), gpuFrom: nat && n.gpu ? 'nativo' : 'navegador',
    hdr: typeof matchMedia === 'function' ? matchMedia('(dynamic-range: high)').matches : null,
  };
}
// quem transmite: o que SAI (Chromium ou programa nativo) e os jogadores
export async function hostSample(now = performance.now(), tag = 'painel') { // tag: quem lê (o painel e o eco têm cada um o seu "último valor")
  const out = { role: 'anfitrião', path: voice.native && !voice.native.pending ? 'nativo' : voice.screen ? 'chromium' : null };
  if (voice.native?.stats) { const n = voice.native.stats; Object.assign(out, { w: n.w, h: n.h, fpsCap: n.cap ?? null, fpsOut: n.fps, kbps: n.kbps, encMs: n.encMs ?? null, encoder: 'Placa de vídeo (programa nativo' + (voice.native.encoder ? ': ' + voice.native.encoder : '') + ')' }); }
  else {
    const pr = voice.sfu?.producers.screen;
    if (pr && !pr.closed) {
      try {
        const st = await pr.getStats(); let best = null, src = null; st.forEach(r => { if (r.type === 'outbound-rtp' && r.kind === 'video' && (!best || (r.frameWidth || 0) > (best.frameWidth || 0))) best = r; if (r.type === 'media-source' && r.kind === 'video') src = r; });
        if (best) { noteEncoder(pr.id, best); const p = delta('out:' + tag, now, { fe: best.framesEncoded, te: best.totalEncodeTime, b: best.bytesSent });
          Object.assign(out, { w: best.frameWidth, h: best.frameHeight, fpsOut: best.framesPerSecond ?? null, fpsCap: src?.framesPerSecond ?? null, limit: best.qualityLimitationReason || 'none', encoder: best.encoderImplementation || null, hwEncoder: best.powerEfficientEncoder ?? null });
          if (p) { const df = best.framesEncoded - p.fe, dt = (now - p.t) / 1000; out.encMs = df > 0 ? (best.totalEncodeTime - p.te) / df * 1000 : null; out.kbps = (best.bytesSent - p.b) * 8 / dt / 1000; } }
      } catch { }
    }
  }
  const tr = await transportOf(voice.sfu?.send); if (tr) { out.rtt = tr.rtt; out.via = tr.via; }
  // no arquivo exportado: cada camada do envio e o que o controle da transmissão fez (para achar onde os quadros somem)
  const g = voice.gov, o = voice.screenOpts;
  if (o) out.asked = { res: o.res, fps: o.fps, mbps: o.bitrate || 'auto' };
  if (g) out.gov = { step: g.ladder?.[g.level], layersOff: g.layersOff, note: g.note || null, trial: g.trialResult || null };
  if (!voice.native && voice.sfu?.producers.screen?.closed === false) {
    out.layers = (await voice.sfu.producers.screen.getStats().then(st => [...st.values()], () => [])).filter(r => r.type === 'outbound-rtp' && r.kind === 'video')
      .map(r => ({ rid: r.rid || '0', w: r.frameWidth || 0, h: r.frameHeight || 0, fps: r.framesPerSecond ?? 0, active: r.active, limit: r.qualityLimitationReason, targetKbps: r.targetBitrate ? Math.round(r.targetBitrate / 1000) : null, encoded: r.framesEncoded, sent: r.framesSent, encodeSecs: r.totalEncodeTime, pli: r.pliCount, nack: r.nackCount, huge: r.hugeFramesSent }));
    // somados: pedidos de quadro-chave (cada um vira um quadro grande, que chega em rajada) e quadros grandes enviados
    const sum = (k) => out.layers.reduce((a, l) => a + (l[k] || 0), 0); out.pli = sum('pli'); out.nack = sum('nack'); out.huge = sum('huge');
  }
  // pelo Chromium: por que não foi pelo programa nativo (placa de vídeo, 60+ FPS)
  if (out.path === 'chromium') { out.natWhy = voice._natWhy || null; out.natWhyText = voice._natWhyText || null; }
  if (voice.tunnel) { out.rtt = voice.tunnel.rtt; out.via = 'Conexão do site (sem ligação direta)'; }
  Object.assign(out, await hostEnv());
  out.players = playersOf(S.me.id).map(p => { const a = perf.rtt.get(p.id) || [], c = perf.inputs.get(p.id); return { slot: p.slot, name: nm(p.controller), cmdRtt: r1(pct(a.slice(-30).map(x => x.ms), .5)), cmdRtt95: r1(pct(a.slice(-30).map(x => x.ms), .95)), cmdPerS: c ? c.rate : null }; });
  return out;
}
// resumo que vai no eco para o painel de quem joga (números medidos no PC de quem transmite)
export async function hostSummary() { const s = await hostSample(performance.now(), 'eco'); return { path: s.path, fpsCap: r1(s.fpsCap), fpsOut: r1(s.fpsOut), encMs: r1(s.encMs), rtt: r1(s.rtt), kbps: Math.round(s.kbps || 0) || null, w: s.w, h: s.h, encoder: s.encoder ? String(s.encoder).slice(0, 60) : null, hwEncoder: s.hwEncoder ?? null,
  client: s.client, browser: s.browser, os: s.os, capture: s.capture, capMode: s.capMode, surface: s.surface, fullscreen: s.fullscreen, repeats: s.repeats, gpu: s.gpu, gpuFrom: s.gpuFrom, hdr: s.hdr,
  // o que explica um travamento ou um teto de FPS do lado de quem transmite (só valores simples: o servidor repassa assim)
  limit: s.limit || null, via: s.via || null, natWhy: s.natWhy || null, natWhyText: s.natWhyText ? String(s.natWhyText).slice(0, 100) : null,
  askedRes: s.asked?.res ?? null, askedFps: s.asked?.fps ?? null, govStep: s.gov?.step?.h ? `${s.gov.step.h}p${s.gov.step.f}` : null, govNote: s.gov?.note ? String(s.gov.note).slice(0, 100) : null,
  pli: s.pli ?? null, huge: s.huge ?? null, ...(() => { const e = encoderHistory(); return e.length > 1 ? { encPrev: e.at(-2).enc.slice(0, 60), encAt: e.at(-1).em } : {}; })() }; }

const TAG = { m: ['medido', 'Contador do navegador ou do programa, ou tempo cronometrado aqui'], e: ['estimado', 'Calculado a partir de números medidos'], a: ['anfitrião', 'Medido no PC de quem transmite e mandado a você pelo servidor (eco de comando ou pedido do painel)'] };
const CAPL = { wgc: 'WGC (programa nativo)', dxgi: 'DXGI (programa nativo)', chromium: 'Chromium' }, SURF = { monitor: 'Tela inteira', window: 'Janela', browser: 'Aba do navegador' };
const yn = (v) => v === true ? 'sim' : v === false ? 'não' : null;
// de onde sai a transmissão: as mesmas linhas no painel de quem transmite (tag m) e no de quem assiste (tag a)
const envRows = (o, tag) => [
  row('App ou navegador', o.client === 'app' ? 'App de computador' : o.client === 'navegador' ? 'Navegador' + (o.browser ? ` (${o.browser})` : '') : null, '', tag), row('Sistema', o.os, '', tag),
  row('Método de captura', o.capture ? (CAPL[o.capture] || o.capture) + (o.capMode && o.capMode !== 'auto' ? ` · escolhido: ${o.capMode}` : '') : null, '', tag),
  row('O que é capturado', SURF[o.surface] || o.surface, '', tag), row('Jogo em tela cheia', yn(o.fullscreen), '', tag, 'Visto pelo programa nativo'),
  row('Placa de vídeo', o.gpu ? o.gpu + (o.gpuFrom === 'navegador' ? ' (a que o navegador usa)' : '') : null, '', tag),
  row('Tela em HDR', yn(o.hdr), '', tag, 'Segundo o navegador; não mostra o Auto HDR do jogo'), row('Quadros repetidos', o.repeats, '', tag, 'Quadros reenviados pelo programa nativo com a tela parada')];
const LIM = { cpu: 'processador', bandwidth: 'banda' };
const natWhyTxt = (o) => (o.path === 'chromium' ? o.natWhyText || NATIVE_WHY_TXT[o.natWhy] || o.natWhy || null : null);
const encBefore = (e) => (e.prev ? `${e.prev} (trocou às ${hms(e.at)})` : null);
// por que sai assim (as mesmas linhas no painel de quem transmite e no de quem assiste): caminho, pedida, controle, codificador
const sendRows = (o, tag) => [
  natWhyTxt(o) ? row('Por que não foi pelo nativo', natWhyTxt(o), '', tag, 'Programa nativo: captura e placa de vídeo, 60+ FPS') : null,
  o.askedRes ? row('Qualidade pedida', `${o.askedRes === 'source' ? 'original' : o.askedRes + 'p'} a ${o.askedFps} FPS`, '', tag) : null,
  o.limit && o.limit !== 'none' ? row('Limitado por', LIM[o.limit] || o.limit, '', tag) : null,
  o.govNote ? row('Controle da transmissão', o.govNote, '', tag, 'Último ajuste automático de resolução/FPS no codificador') : null,
  o.encPrev ? row('Codificador antes', encBefore({ prev: o.encPrev, at: o.encAt }), '', tag, 'O Chromium trocou de codificador no meio da transmissão') : null,
  o.pli != null ? row('Pedidos de quadro-chave', o.pli, '', tag, 'Cada um vira um quadro grande, que chega em rajada') : null,
  o.huge != null ? row('Quadros grandes', o.huge, '', tag) : null];
const row = (label, v, unit, tag, hint) => h('div.pf-row', { title: hint || '' }, h('span.pf-l', label), h('b.pf-v', v == null || v === '' ? '—' : typeof v === 'number' ? (Number.isInteger(v) ? v : r1(v)) + (unit || '') : v), h('i.pf-t.' + tag, { title: TAG[tag][1] }, TAG[tag][0]));
const sec = (t, ...kids) => h('section.pf-sec', h('h5', t), ...kids);
function render(x) {
  if (!panel) return;
  const body = panel.querySelector('.pf-body');
  if (x.role === 'anfitrião') {
    body.replaceChildren(
      sec('Envio', row('Caminho', x.path === 'nativo' ? 'Programa nativo' : x.path === 'chromium' ? 'Chromium' : null, '', 'm'),
        row('FPS capturados', x.fpsCap, '', 'm'), row('FPS enviados', x.fpsOut, '', 'm'), row('Codificação', x.encMs, ' ms', 'm', 'Tempo médio para comprimir um quadro no último segundo'),
        row('Codificador', x.encoder ? x.encoder + (x.hwEncoder === true ? ' (placa)' : x.hwEncoder === false ? ' (processador)' : '') : null, '', 'm'),
        row('Resolução', x.w ? `${x.w}×${x.h}` : null, '', 'm'), row('Bitrate', x.kbps != null ? (x.kbps >= 1000 ? r1(x.kbps / 1000) + ' Mbps' : Math.round(x.kbps) + ' kbps') : null, '', 'm'),
        ...sendRows({ ...x, askedRes: x.asked?.res, askedFps: x.asked?.fps, govNote: x.gov?.note, ...(() => { const e = encoderHistory(); return e.length > 1 ? { encPrev: e.at(-2).enc, encAt: e.at(-1).em } : {}; })() }, 'm')),
      sec('Rede', row('RTT ao servidor', x.rtt, ' ms', 'm', 'Ida e volta da mídia até o servidor de voz (ICE)'), row('Transporte', x.via, '', 'm')),
      sec('Captura', ...envRows(x, 'm')),
      sec('Jogadores', ...(x.players.length ? x.players.flatMap(p => [row(`P${p.slot} ${p.name} · comando`, p.cmdRtt != null ? `${r1(p.cmdRtt)} ms · p95 ${r1(p.cmdRtt95)}` : null, '', 'm', 'Eco pelo mesmo caminho dos comandos: você → servidor → jogador → servidor → você'), row(`P${p.slot} · comandos/s`, p.cmdPerS, '', 'm')]) : [h('p.pf-empty', 'Ninguém jogando agora.')])));
  } else {
    const hI = x.hostInfo || {};
    body.replaceChildren(
      sec('Comandos', row('Ida e volta', x.cmdRtt != null ? `${r1(x.cmdRtt)} ms · p95 ${r1(x.cmdRtt95)}` : null, '', 'm', 'Eco pelo mesmo caminho dos comandos: você → servidor → quem transmite → servidor → você'),
        row('Ida (até quem transmite)', x.cmdRtt != null ? x.cmdRtt / 2 : null, ' ms', 'e', 'Metade da ida e volta')),
      sec('Vídeo recebido', row('FPS recebidos', x.fpsIn, '', 'm'), row('FPS decodificados', x.fpsDec, '', 'm'), row('FPS exibidos', x.fpsShown, '', 'm', 'Quadros que chegaram à tela (requestVideoFrameCallback)'),
        row('Decodificação', x.decMs, ' ms', 'm'), row('Buffer de jitter', x.jbMs, ' ms', 'm', 'Quanto cada quadro esperou para sair no tempo certo'),
        row('Decodificador', x.decoder ? x.decoder + (x.hwDecoder === true ? ' (placa)' : x.hwDecoder === false ? ' (processador)' : '') : null, '', 'm'),
        row('Codec · resolução', x.codec ? `${x.codec} · ${x.w}×${x.h}` : null, '', 'm'), row('Bitrate', x.kbps != null ? (x.kbps >= 1000 ? r1(x.kbps / 1000) + ' Mbps' : Math.round(x.kbps) + ' kbps') : null, '', 'm'),
        row('Captura → exibição (mínimo)', x.glassEst, ' ms', 'e', 'Piso: soma do que foi medido (codificação + metade do RTT de cada um ao servidor + buffer + decodificação). Não inclui a espera da captura nem a da tela; no teste de referência o real ficou 12 a 14 ms acima'),
        row('Travamentos', x.freezes, '', 'm', 'Desde que este recebimento começou (contador do navegador)'),
        (() => { const f = freezeTimes(target).slice(-4); return f.length ? row('Últimos travamentos', f.map(e => hms(e.em) + (e.n > 1 ? ` (${e.n})` : '')).join(' · '), '', 'm', 'Hora de cada um (lido a cada 5 s, mesmo com este painel fechado)') : null; })()),
      sec('Rede', row('RTT ao servidor', x.rtt, ' ms', 'm'), row('Jitter', x.jitter, ' ms', 'm'), row('Perda', x.loss, '%', 'm'), row('Transporte', x.via, '', 'm')),
      sec('Quem transmite', ...envRows(hI, 'a'), row('Caminho', hI.path === 'nativo' ? 'Programa nativo' : hI.path === 'chromium' ? 'Chromium' : null, '', 'a'), row('FPS capturados', hI.fpsCap, '', 'a'), row('FPS enviados', hI.fpsOut, '', 'a'),
        row('Codificação', hI.encMs, ' ms', 'a'), row('Codificador', hI.encoder ? hI.encoder + (hI.hwEncoder === true ? ' (placa)' : hI.hwEncoder === false ? ' (processador)' : '') : null, '', 'a'), row('RTT dele ao servidor', hI.rtt, ' ms', 'a'),
        hI.via ? row('Transporte dele', hI.via, '', 'a') : null, ...sendRows(hI, 'a'),
        !x.hostInfo ? h('p.pf-empty', 'Pedindo os números a quem transmite (a cada 2 s). Se não chegarem, quem transmite está com uma versão antiga do site ou do app.') : null));
  }
}
async function tick() {
  if (!panel?.isConnected) return stop();
  const now = performance.now();
  for (const s of sessionsForPing()) sendPing(s.id);
  if (target !== S.me.id && myPlay(target)?.state !== 'active' && askN++ % 2 === 0) askHost(target); // só assistindo: pede o resumo de quem transmite
  const x = target === S.me.id ? await hostSample(now) : await viewerSample(target, now);
  x.at = Date.now(); samples.push(x); if (samples.length > KEEP) samples.shift();
  render(x);
}
function stop() { clearInterval(timer); timer = 0; panel?.remove(); panel = null; target = null; samples = []; prev.clear(); rvfc = null; }
export const perfOpen = (uid) => !!panel && target === uid;
export function openPerf(uid) {
  if (panel && target === uid) return stop();
  stop(); target = uid;
  const title = uid === S.me.id ? 'Desempenho · sua transmissão' : `Desempenho · transmissão de ${nm(uid)}`;
  panel = h('div#perfpanel', { role: 'dialog', 'aria-label': title },
    h('div.pf-head', icon('gauge', 16), h('b', title), h('button.ibtn', { title: 'Fechar', 'aria-label': 'Fechar', onclick: stop }, icon('x', 16))),
    h('div.pf-body', h('p.pf-empty', 'Medindo…')),
    h('div.pf-foot', h('small', 'medido · estimado · anfitrião: passe o mouse para ver de onde vem cada número'),
      h('button.btn.sm.grey', { onclick: copyText }, 'Copiar'), h('button.btn.sm.grey', { onclick: exportJson }, 'Exportar')));
  document.body.append(panel);
  tick(); timer = setInterval(tick, 1000);
}
const summary = () => {
  const keys = ['cmdRtt', 'fpsIn', 'fpsDec', 'fpsShown', 'decMs', 'jbMs', 'rtt', 'jitter', 'loss', 'kbps', 'glassEst', 'fpsCap', 'fpsOut', 'encMs'];
  const o = {}; for (const k of keys) { const v = samples.map(s => s[k]).filter(x => x != null && Number.isFinite(x)); if (v.length) o[k] = { media: r1(v.reduce((a, b) => a + b, 0) / v.length), p50: r1(pct(v, .5)), p95: r1(pct(v, .95)), n: v.length }; }
  return o;
};
const LABELS = { cmdRtt: 'Comando, ida e volta (ms, medido)', fpsIn: 'FPS recebidos', fpsDec: 'FPS decodificados', fpsShown: 'FPS exibidos', decMs: 'Decodificação (ms)', jbMs: 'Buffer de jitter (ms)', rtt: 'RTT ao servidor (ms)', jitter: 'Jitter (ms)', loss: 'Perda (%)', kbps: 'Bitrate (kbps)', glassEst: 'Captura → exibição, mínimo (ms, estimado)', fpsCap: 'FPS capturados', fpsOut: 'FPS enviados', encMs: 'Codificação (ms)' };
function copyText() {
  const last = samples.at(-1) || {}, sm = summary();
  const lines = [`Resenha · ${panel?.querySelector('.pf-head b')?.textContent} · ${new Date().toLocaleString()}`, `${samples.length} s de amostras (média · p50 · p95)`,
    ...Object.entries(sm).map(([k, v]) => `${LABELS[k] || k}: ${v.media} · ${v.p50} · ${v.p95}`),
    `caminho/codec: ${last.path || last.hostInfo?.path || '—'} · ${last.codec || last.encoder || '—'} · ${last.w || '—'}×${last.h || '—'} · ${last.via || '—'}`,
    ...(() => { const e = last.role === 'anfitrião' ? last : last.hostInfo; return e ? [`quem transmite: ${e.client || '—'} · ${e.os || '—'} · captura ${e.capture || '—'} · ${SURF[e.surface] || '—'} · placa ${e.gpu || '—'} · HDR ${yn(e.hdr) || '—'}`] : []; })(),
    ...(() => { const f = target !== S.me.id ? freezeTimes(target) : []; return f.length ? [`travamentos: ${f.map(e => hms(e.em) + (e.n > 1 ? ` (${e.n})` : '')).join(', ')}`] : []; })()];
  navigator.clipboard?.writeText(lines.join('\n')).then(() => toast('Métricas copiadas'), () => toast('Não consegui copiar', true));
}
function exportJson() {
  const mine = target === S.me.id;
  const data = { app: 'Resenha', painel: panel?.querySelector('.pf-head b')?.textContent, quando: new Date().toISOString(), resumo: summary(), quemTransmite: samples.findLast(x => x.hostInfo)?.hostInfo || null,
    // linha do tempo (desde o começo, não só os 2 min das amostras): hora de cada travamento; na sua, trocas de codificador e do controle
    ...(mine ? { codificadores: encoderHistory(), controle: (voice.gov?.steps || []).map(s => ({ em: new Date(s.at).toISOString(), nota: s.note })) } : { travamentos: freezeTimes(target) }),
    amostras: samples, legenda: { medido: TAG.m[1], estimado: TAG.e[1], anfitriao: TAG.a[1] } };
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' })), download: `resenha-desempenho-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
export const perfSamples = () => samples.slice(); // testes
