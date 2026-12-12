// Volume de cada faixa separada do clipe (clipstems.js): tocar com o volume escolhido e, para enviar ou baixar, gerar um
// arquivo com uma faixa só, já naquele volume. O arquivo guardado nunca é regravado: a escolha fica no registro do clipe
// (mix: { game, me, call } em %, 100 = como foi gravado; off: faixas mudas). Sem imports de UI.
import { splitWebm } from './webm.js';
import { tracksOf, framesOf, writeWebm, audioEntry } from './cliprecode.js';
import { STEMS, stemsIn, stripStems, plainClip, durationOf, decodeOpus, limiter, ebmlOf, order } from './clipstems.js';

const RATE = 48000;
export const MAX_VOL = 200;
export const flatMix = () => ({ game: 100, me: 100, call: 100, off: [] });
// a escolha em ganhos, na ordem das faixas, ou null quando é tudo como foi gravado
export function gainsOf(mix) {
  if (!mix) return null;
  const g = STEMS.map(s => (mix.off?.includes(s.g) ? 0 : Math.max(0, Math.min(MAX_VOL, +(mix[s.g] ?? 100) || 0)) / 100));
  return g.every(x => x === 1) ? null : g;
}

// faixas -> som: [{ g, name, buf (AudioBuffer), quiet (não tem som nenhum) }]. Lança se não der
export async function decodeStems(bytes) {
  const sp = splitWebm(bytes), ts = tracksOf(sp.header).filter(t => t.type === 2), all = framesOf(sp);
  const len = Math.max(1, Math.ceil((durationOf(sp.header) || all.at(-1).t + 20) / 1000 * RATE));
  return Promise.all(STEMS.map(async (s) => {
    const tr = ts.find(t => t.name === s.name); if (!tr) throw new Error('faltam faixas');
    const buf = new AudioBuffer({ length: len, numberOfChannels: s.ch, sampleRate: RATE }), chs = Array.from({ length: s.ch }, (_, c) => buf.getChannelData(c));
    const peak = await decodeOpus(all.filter(f => f.track === tr.num), chs);
    return { g: s.g, name: s.name, buf, quiet: peak < .002 };
  }));
}

// altura da onda em n colunas (0 a 1), para desenhar a faixa. Lê 1 amostra a cada 8: basta para o desenho e é rápido em 2 min
function peaksOf(buf, n = 240) {
  const d = buf.getChannelData(0), k = d.length / n, out = new Float32Array(n); let max = 0;
  for (let i = 0; i < n; i++) { let p = 0; for (let j = Math.floor(i * k), e = Math.min(d.length, (i + 1) * k); j < e; j += 8) { const v = Math.abs(d[j]); if (v > p) p = v; } out[i] = p; if (p > max) max = p; }
  return max ? out.map(p => Math.sqrt(p / max)) : out; // raiz: a fala baixa também aparece
}

// ---------- arquivo para sair do aparelho ----------
// uma faixa de áudio só, no volume escolhido. Sem mudança de volume, a mistura gravada vai como está. Não deu para
// aplicar: lança, porque mandar a mistura original levaria o som que a pessoa tirou
export async function finalClip(blob, mix) {
  const gains = gainsOf(mix); if (!gains) return plainClip(blob);
  const bytes = new Uint8Array(await blob.arrayBuffer()); if (!stemsIn(bytes).length) return plainClip(blob);
  let out; try { out = await render(bytes, gains); } catch (e) { console.warn('clipes: não aplicou os volumes', e); throw new Error('não deu para aplicar o volume das faixas'); }
  return blob.name ? new File([out], blob.name, { type: 'video/webm' }) : new Blob([out], { type: 'video/webm' });
}
async function render(bytes, gains) {
  const st = await decodeStems(bytes), len = st[0].buf.length, off = new OfflineAudioContext(2, len, RATE), lim = limiter(off); lim.connect(off.destination);
  st.forEach((s, i) => { if (!gains[i] || s.quiet) return; const n = off.createBufferSource(), g = off.createGain(); n.buffer = s.buf; g.gain.value = gains[i]; n.connect(g).connect(lim); n.start(); });
  const buf = await off.startRendering(), L = buf.getChannelData(0), R = buf.getChannelData(1), packs = []; let err = null;
  const enc = new AudioEncoder({ error: (e) => { err ||= e; }, output: (c) => { const data = new Uint8Array(c.byteLength); c.copyTo(data); packs.push({ t: Math.round(c.timestamp / 1000), data }); } });
  enc.configure({ codec: 'opus', sampleRate: RATE, numberOfChannels: 2, bitrate: 160_000 });
  for (let o = 0, n = RATE / 10; o < len; o += n) {
    const k = Math.min(n, len - o), x = new Float32Array(k * 2); x.set(L.subarray(o, o + k)); x.set(R.subarray(o, o + k), k);
    const d = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: k, numberOfChannels: 2, timestamp: Math.round(o / RATE * 1e6), data: x }); enc.encode(d); d.close();
  }
  await enc.flush(); enc.close(); if (err || !packs.length) throw err || new Error('sem áudio');
  const sp = splitWebm(bytes), v = tracksOf(sp.header).find(t => t.type === 1), vid = framesOf(sp).filter(f => f.track === v.num), num = v.num === 1 ? 2 : 1;
  return writeWebm(ebmlOf(sp.header), v, [audioEntry(num, '', 2)], Math.round(len / RATE * 1000), [...vid, ...packs.map(p => ({ track: num, key: true, ...p }))].sort(order(v.num)));
}

// ---------- tocar ----------
// O que o elemento de vídeo toca: só a mistura. O navegador deixa salvar o vídeo da tela (botão direito, menu do player)
export function viewBlob(bytes) { let b = bytes; try { b = stripStems(bytes); } catch (e) { console.warn('clipes: não tirou as faixas para tocar', e); } return new Blob([b], { type: 'video/webm' }); }
// Liga as faixas a um <video> que toca a mistura. Volume igual ao gravado: ouve-se o próprio vídeo. Mudou algum: o som do
// vídeo cala e as faixas tocam no lugar, presas ao tempo dele. Volume, mudo e velocidade do player valem para os dois
export function createMixPlayer(video, bytes, mix) {
  const ctx = new AudioContext(), dry = ctx.createGain(), wet = ctx.createGain(), lim = limiter(ctx), knobs = STEMS.map(() => ctx.createGain()), ab = new AbortController();
  ctx.createMediaElementSource(video).connect(dry).connect(ctx.destination); for (const k of knobs) k.connect(lim); lim.connect(wet).connect(ctx.destination);
  let bufs = null, failed = false, src = [], m0 = 0, t0 = 0, timer = 0;
  const put = (p, v) => p.setTargetAtTime(v, ctx.currentTime, .01);
  const level = () => {
    const g = gainsOf(mix), use = !!(bufs && g);
    put(dry.gain, use || (g && !failed) ? 0 : 1); // ainda abrindo as faixas, com volume escolhido: silêncio, não o som que a pessoa tirou
    put(wet.gain, use ? (video.muted ? 0 : video.volume) : 0); knobs.forEach((k, i) => put(k.gain, g ? g[i] : 1));
  };
  const halt = () => { for (const s of src) { try { s.stop(); } catch { /* ainda não tinha começado */ } s.disconnect(); } src = []; };
  const go = () => {
    halt(); if (!bufs || video.paused || video.seeking || video.ended) return;
    m0 = video.currentTime; t0 = ctx.currentTime;
    src = bufs.map((b, i) => { const s = ctx.createBufferSource(); s.buffer = b.buf; s.playbackRate.value = video.playbackRate; s.connect(knobs[i]); s.start(0, m0); return s; });
  };
  const on = (names, f) => names.split(' ').forEach(n => video.addEventListener(n, f, { signal: ab.signal }));
  on('play', () => { if (ctx.state !== 'running') ctx.resume().catch(() => { }); }); on('playing seeked ratechange', go); on('pause seeking waiting ended', halt); on('volumechange', level);
  timer = setInterval(() => { if (src.length && Math.abs(video.currentTime - m0 - (ctx.currentTime - t0) * video.playbackRate) > .05) go(); }, 400);
  level();
  const ready = decodeStems(bytes).then((b) => { if (!ab.signal.aborted) { bufs = b; go(); level(); } return b.map(x => ({ g: x.g, quiet: x.quiet, peaks: x.quiet ? null : peaksOf(x.buf) })); })
    .catch((e) => { console.warn('clipes: não abriu as faixas separadas', e); failed = true; if (!ab.signal.aborted) level(); return null; });
  return { ctx, dry, wet, ready, set(m) { mix = m; level(); }, stop() { if (ab.signal.aborted) return; ab.abort(); clearInterval(timer); halt(); bufs = null; ctx.close().catch(() => { }); } };
}
