// Faixas separadas do clipe (public/clipstems.js): junta o som das 3 entradas (jogo, minha voz, call) em blocos de 100 ms e
// manda para a página comprimir. Tudo sai do mesmo relógio, então as faixas nunca se desencontram entre si. Bloco sem som
// nenhum vai como null (nada a copiar). channels: canais de cada entrada.
class ClipStems extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.ch = o.processorOptions.channels; this.size = Math.round(sampleRate * 0.02) * 5; this.n = 0; this.t = 0; this.on = true; this.fresh();
    this.port.onmessage = (e) => { if (e.data === 'stop') this.on = false; };
  }
  fresh() { this.buf = this.ch.map(c => new Float32Array(this.size * c)); this.any = this.ch.map(() => false); this.n = 0; }
  process(inputs) {
    if (!this.on) return false;
    const len = 128;
    for (let i = 0; i < len;) {
      if (!this.n) this.t = currentTime + i / sampleRate;
      const k = Math.min(len - i, this.size - this.n);
      for (let g = 0; g < this.ch.length; g++) {
        const inp = inputs[g]; if (!inp?.length) continue;
        const L = inp[0], R = inp[1] || L, out = this.buf[g], at = this.n, two = this.ch[g] === 2, s = this.size; let any = this.any[g];
        for (let j = 0; j < k; j++) {
          const l = L[i + j], r = R[i + j];
          if (two) { out[at + j] = l; out[s + at + j] = r; } else out[at + j] = (l + r) / 2;
          if (!any && (l || r)) any = true;
        }
        this.any[g] = any;
      }
      this.n += k; i += k;
      if (this.n >= this.size) {
        const b = this.buf.map((x, g) => (this.any[g] ? x : null));
        this.port.postMessage({ t: this.t, b }, b.filter(Boolean).map(x => x.buffer)); this.fresh();
      }
    }
    return true;
  }
}
registerProcessor('clip-stems', ClipStems);
