// Faixas separadas do clipe: além da mistura de sempre, o som do jogo (ou da transmissão assistida), a sua voz e as vozes da
// call (com música e soundboard) são gravados cada um na sua faixa, para o editor poder mudar o volume de cada um. Vão no
// MESMO arquivo, depois da mistura: todo tocador usa a primeira faixa de áudio, então o clipe toca igual em qualquer lugar.
// Nada que sai do aparelho leva as faixas extras (plainClip): quem silencia uma voz não a manda escondida no arquivo.
// Qualquer falha aqui deixa o clipe com a mistura, como antes. Sem imports de UI.
import { splitWebm, readSize } from './webm.js';
import { tracksOf, framesOf, writeWebm, audioEntry } from './cliprecode.js';

export const STEMS = [
  { g: 'game', name: 'Jogo', ch: 2, bps: 128_000 },
  { g: 'me', name: 'Sua voz', ch: 1, bps: 64_000 },
  { g: 'call', name: 'Vozes da call', ch: 2, bps: 96_000 },
];
const stemName = (t) => t.type === 2 && STEMS.find(s => s.name === t.name);

// ---------- gravar ----------
// Um worklet para as 3 (o mesmo relógio) e um codificador Opus do navegador para cada. Os pacotes ficam na memória pelo
// mesmo tempo do clipe. null: o navegador não tem como
export function createStems(ctx, keep) {
  if (!ctx?.audioWorklet || !window.AudioEncoder || !window.AudioData) return null;
  const st = { bytes: 0, packs: STEMS.map(() => []), error: null, ready: false }, gates = STEMS.map(() => ctx.createGain());
  const encs = [], offs = []; let node = null, sink = null, stopped = false;
  const fail = (e) => { if (st.error) return; st.error = String(e?.message || e); console.warn('clipes: sem as faixas separadas', e); halt(); };
  const halt = () => { try { node?.port.postMessage('stop'); } catch { } for (const n of [...gates, node, sink]) try { n?.disconnect(); } catch { } for (const e of encs) try { if (e.state !== 'closed') e.close(); } catch { } st.packs = STEMS.map(() => []); st.bytes = 0; offs.length = 0; };
  const start = async () => {
    const cfgs = STEMS.map(s => ({ codec: 'opus', sampleRate: ctx.sampleRate, numberOfChannels: s.ch, bitrate: s.bps }));
    for (const c of cfgs) if (!(await AudioEncoder.isConfigSupported(c)).supported) throw new Error('sem codificador Opus');
    await ctx.audioWorklet.addModule('/clipstems-worklet.js'); if (stopped) return;
    node = new AudioWorkletNode(ctx, 'clip-stems', { numberOfInputs: STEMS.length, numberOfOutputs: 1, processorOptions: { channels: STEMS.map(s => s.ch) } });
    sink = ctx.createGain(); sink.gain.value = 0; node.connect(sink).connect(ctx.destination); // precisa chegar ao destino para o navegador processar
    gates.forEach((g, i) => g.connect(node, 0, i));
    STEMS.forEach((s, i) => {
      const e = new AudioEncoder({ error: fail, output: (c) => { const data = new Uint8Array(c.byteLength); c.copyTo(data); st.packs[i].push({ t: c.timestamp / 1000, data }); st.bytes += data.length; } });
      e.configure(cfgs[i]); encs.push(e);
    });
    const size = Math.round(ctx.sampleRate * 0.02) * 5, quiet = STEMS.map(s => new Float32Array(size * s.ch)), secs = size / ctx.sampleRate;
    node.port.onmessage = ({ data: m }) => {
      if (stopped || st.error) return;
      const now = Date.now(), old = m.t * 1000 - keep - 2000;
      offs.push({ t: m.t * 1000, off: now - (m.t + secs) * 1000 }); while (offs[0].t < old) offs.shift();
      try { STEMS.forEach((s, i) => { const d = new AudioData({ format: 'f32-planar', sampleRate: ctx.sampleRate, numberOfFrames: size, numberOfChannels: s.ch, timestamp: Math.round(m.t * 1e6), data: m.b[i] || quiet[i] }); encs[i].encode(d); d.close(); }); } catch (e) { return fail(e); }
      for (const l of st.packs) { let n = 0; while (n < l.length && l[n].t < old) st.bytes -= l[n++].data.length; if (n > 50) l.splice(0, n); else if (n) l.splice(0, n); }
    };
    st.ready = true;
  };
  start().catch(fail);
  // hora do relógio de cada pacote: a folga entre o relógio do áudio e o do sistema muda aos poucos (e dá um salto se o
  // áudio do PC parar). Vale a menor folga vista nos 5 s seguintes: a mensagem que chegou com menos atraso
  const clock = () => {
    const W = 50, lo = offs.map((_, i) => { const a = Math.max(0, Math.min(i, offs.length - W)); let m = Infinity; for (let j = a; j < Math.min(offs.length, a + W); j++) if (offs[j].off < m) m = offs[j].off; return m; });
    let k = 0; return (t) => { while (k + 1 < offs.length && offs[k + 1].t <= t + 1) k++; return t + lo[k]; };
  };
  return {
    st,
    input: (g) => gates[STEMS.findIndex(s => s.g === g)],
    // as faixas entre duas horas do relógio: [{ name, ch, frames: [{ t (ms desde `from`), data }] }], ou null
    async cut(from, to) {
      if (!st.ready || st.error || !offs.length) return null;
      await Promise.race([Promise.all(encs.map(e => (e.state === 'configured' ? e.flush() : null))), new Promise(r => setTimeout(r, 500))]).catch(() => { });
      const out = STEMS.map((s, i) => { const at = clock(); return { ...s, frames: st.packs[i].map(p => ({ t: Math.round(at(p.t) - from), data: p.data })).filter(f => f.t >= 0 && f.t < to - from) }; });
      return out.some(s => s.frames.length) ? out : null;
    },
    stop() { stopped = true; halt(); },
  };
}

// ---------- no arquivo ----------
const ebmlOf = (h) => { for (let i = 0; i < Math.min(h.length - 4, 128); i++) if (h[i] === 0x18 && h[i + 1] === 0x53 && h[i + 2] === 0x80 && h[i + 3] === 0x67) return h.subarray(0, i); throw new Error('cabeçalho sem Segment'); };
const order = (vt) => (a, b) => a.t - b.t || (a.track === vt ? -1 : b.track === vt ? 1 : a.track - b.track);
// as faixas numeradas a partir de `num`, prontas para o writeWebm: { raws, frames }
export function stemTracks(stems, num) {
  const raws = [], frames = [];
  (stems || []).forEach((s, i) => { raws.push(audioEntry(num + i, s.name, s.ch)); for (const f of s.frames) frames.push({ track: num + i, t: f.t, key: true, data: f.data }); });
  return { raws, frames };
}
// WebM pronto (vídeo + mistura) -> o mesmo com as faixas. Sem a mistura, fica como está: a 1ª faixa de áudio é a que toca
export function addStems(bytes, stems, ms) {
  const sp = splitWebm(bytes), ts = tracksOf(sp.header), v = ts.find(t => t.type === 1), a = ts.find(t => t.type === 2); if (!v || !a || !stems) return bytes;
  const x = stemTracks(stems, Math.max(...ts.map(t => t.num)) + 1), all = [...framesOf(sp), ...x.frames].sort(order(v.num));
  return writeWebm(ebmlOf(sp.header), v, [a.raw, ...x.raws], ms, all);
}
// as faixas separadas que o clipe tem: [{ num, name… }], vazio num clipe antigo
export const stemsIn = (bytes) => { try { return tracksOf(bytes.length > 65536 ? bytes.subarray(0, 65536) : bytes).filter(stemName); } catch { return []; } };
// duração gravada no cabeçalho (ms), ou 0
export function durationOf(h) { for (let i = 0; i < h.length - 10; i++) if (h[i] === 0x44 && h[i + 1] === 0x89) { const s = readSize(h, i + 2), dv = new DataView(h.buffer, h.byteOffset + i + 2 + s.len, s.value); return s.value === 8 ? dv.getFloat64(0) : s.value === 4 ? dv.getFloat32(0) : 0; } return 0; }
export function stripStems(bytes) {
  const sp = splitWebm(bytes), ts = tracksOf(sp.header), off = new Set(ts.filter(stemName).map(t => t.num)), v = ts.find(t => t.type === 1), a = ts.find(t => t.type === 2 && !off.has(t.num)); if (!off.size) return bytes;
  const fr = framesOf(sp).filter(f => !off.has(f.track));
  return writeWebm(ebmlOf(sp.header), v, a ? [a.raw] : [], durationOf(sp.header) || fr.at(-1).t + 16, fr);
}
// o que pode sair do aparelho: o clipe só com a mistura. Arquivo sem faixas extras volta como veio. Não conseguiu tirar:
// lança, porque mandar do jeito que está levaria as vozes escondidas
export async function plainClip(blob) {
  if (!(blob?.size > 0) || !(/webm/i.test(blob.type || '') || /\.(webm|mkv)$/i.test(blob.name || ''))) return blob;
  if (!stemsIn(new Uint8Array(await blob.slice(0, 65536).arrayBuffer())).length) return blob;
  let out; try { out = stripStems(new Uint8Array(await blob.arrayBuffer())); } catch (e) { console.warn('clipes: não tirou as faixas separadas', e); throw new Error('não deu para preparar o clipe para envio'); }
  return blob.name ? new File([out], blob.name, { type: blob.type || 'video/webm', lastModified: blob.lastModified }) : new Blob([out], { type: 'video/webm' });
}
