// "Ouvir os últimos 15 segundos" (public/ouvir15.js): guarda, só na memória deste worker, os últimos 15 s da voz de cada
// pessoa da call. Lê uma cópia do som que já chegou (MediaStreamTrackProcessor): a voz ao vivo não passa por aqui, então uma
// falha neste arquivo não mexe na chamada. Mono, 24 kHz, 16 bits (~48 kB por segundo DE FALA); silêncio não é guardado.
// Nada sai daqui a não ser para tocar na própria página; sair da call encerra o worker e tudo some.
const KEEP = 15000, SLACK = 500, BLOCK = .1, QUIET = .002; // QUIET: abaixo disto é silêncio (nem o ruído de fundo passa)
const who = new Map(); // uid -> { rd, rate, blocks: [{ t (ms, performance.now), n, d: Int16Array }], cur, off }
let buf = new Float32Array(4096);

const prune = (p, now) => { let k = 0; while (k < p.blocks.length && p.blocks[k].t + p.blocks[k].n / p.rate * 1000 < now - KEEP - SLACK) k++; if (k) p.blocks.splice(0, k); };
setInterval(() => { const now = performance.now(); for (const [uid, p] of who) { prune(p, now); if (!p.rd && !p.blocks.length) who.delete(uid); } }, 1000);

const close = (p) => { const c = p.cur; p.cur = null; if (c && c.n < c.d.length) c.d = c.d.slice(0, c.n); };
function frame(p, a) {
  const n = a.numberOfFrames, k = Math.max(1, Math.round(a.sampleRate / 24000)), now = performance.now();
  if (buf.length < n) buf = new Float32Array(n);
  a.copyTo(buf, { planeIndex: 0, format: 'f32-planar' });
  let peak = 0; for (let i = 0; i < n; i += 2) { const v = buf[i] < 0 ? -buf[i] : buf[i]; if (v > peak) peak = v; }
  // hora do quadro: o carimbo dele mais a menor folga vista (o quadro que chegou com menos atraso); a folga sobe devagar
  // para acompanhar a diferença entre os dois relógios, e um salto do carimbo (som religado) recomeça a conta
  const ts = a.timestamp / 1000, lag = now - n / a.sampleRate * 1000 - ts;
  p.off = p.off == null || Math.abs(lag - p.off) > 2000 ? lag : Math.min(p.off + .002, lag);
  if (peak < QUIET) return close(p);
  const rate = a.sampleRate / k, t = ts + p.off;
  if (rate !== p.rate) { close(p); p.blocks = []; p.rate = rate; }
  for (let i = 0; i + k <= n;) {
    let c = p.cur;
    if (!c) {
      const last = p.blocks[p.blocks.length - 1], end = last ? last.t + last.n / rate * 1000 : -1e9, at = t + i / a.sampleRate * 1000;
      c = p.cur = { t: Math.abs(at - end) < 40 ? end : at, n: 0, d: new Int16Array(Math.round(rate * BLOCK)) }; p.blocks.push(c); // emenda no anterior: sem estalo
    }
    for (; i + k <= n && c.n < c.d.length; i += k) { let s = 0; for (let j = 0; j < k; j++) s += buf[i + j]; s = s / k * 32767; c.d[c.n++] = s > 32767 ? 32767 : s < -32768 ? -32768 : s; }
    if (c.n >= c.d.length) p.cur = null;
  }
}
async function read(uid, p, rd) {
  for (;;) {
    let r; try { r = await rd.read(); } catch { break; }
    if (r.done) break;
    try { if (p.rd === rd) frame(p, r.value); } catch { } finally { r.value.close(); }
  }
  if (p.rd === rd) { p.rd = null; close(p); }
}
const off = (p) => { const rd = p.rd; p.rd = null; close(p); rd?.cancel().catch(() => { }); };

// trechos com fala de uma pessoa: janelas de 50 ms acima do limiar, juntando pausas curtas. [[de, até] em segundos]
function speech(pcm, rate) {
  const w = Math.round(rate * .05), out = []; let a = -1, b = -1;
  for (let i = 0; i + w <= pcm.length; i += w) {
    let s = 0; for (let j = i; j < i + w; j++) s += pcm[j] * pcm[j];
    if (Math.sqrt(s / w) < .01) continue;
    const t = i / rate; if (a >= 0 && t - b > .4) { out.push([a, b]); a = -1; }
    if (a < 0) a = t; b = t + .05;
  }
  if (a >= 0) out.push([a, b]);
  return out.filter(([x, y]) => y - x >= .1);
}
onmessage = ({ data: m }) => {
  let p = who.get(m.uid);
  if (m.op === 'add') {
    if (!p) who.set(m.uid, p = { rd: null, rate: 0, blocks: [], cur: null, off: null });
    off(p); p.off = null; const rd = p.rd = m.readable.getReader(); read(m.uid, p, rd);
  } else if (m.op === 'off') { if (p) off(p); // mutou ou saiu: o que já falou vale até passar dos 15 s
  } else if (m.op === 'drop') { if (p) { off(p); p.blocks = []; who.delete(m.uid); } // não quer ser guardada: apaga já
  } else if (m.op === 'snap') {
    const now = performance.now(), from = now - KEEP, list = [], move = [];
    for (const [uid, x] of who) {
      prune(x, now); if (!x.blocks.length || m.not.includes(uid)) continue;
      const pcm = new Float32Array(Math.round(KEEP / 1000 * x.rate));
      for (const c of x.blocks) { let at = Math.round((c.t - from) / 1000 * x.rate), i = 0; if (at < 0) { i = -at; at = 0; } for (; i < c.n && at < pcm.length; i++, at++) pcm[at] = c.d[i] / 32768; }
      const segs = speech(pcm, x.rate); if (!segs.length) continue;
      list.push({ uid, rate: x.rate, pcm, segs }); move.push(pcm.buffer);
    }
    postMessage({ op: 'snap', id: m.id, list }, move);
  } else if (m.op === 'stats') postMessage({ op: 'stats', id: m.id, list: [...who].map(([uid, x]) => ({ uid, on: !!x.rd, secs: +(x.blocks.reduce((s, c) => s + c.n, 0) / (x.rate || 1)).toFixed(2), bytes: x.blocks.reduce((s, c) => s + c.d.byteLength, 0) })) });
};
