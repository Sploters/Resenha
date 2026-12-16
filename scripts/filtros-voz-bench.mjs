// Custo dos filtros do microfone que rodam em JS no áudio (public/fanfilter-core.js e a altura/faixas de
// public/vadgate-core.js), em ms de CPU por segundo de áudio a 48 kHz (10 ms/s = 1% de um núcleo). Sem janela, sem rede.
// Uso: node scripts/filtros-voz-bench.mjs [arquivo.json]  — com o arquivo, grava uma assinatura da saída, para conferir
// que uma otimização não mudou o som (compare a de antes com a de depois: têm de ser iguais).
import fs from 'node:fs';
import { createFanFilter, fanParams, HOP } from '../public/fanfilter-core.js';
import { createPitch, createBand, levelDb, FRAME } from '../public/vadgate-core.js';

const SR = 48000, SEC = 20, x = new Float32Array(SR * SEC);
let s = 1; const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296 - 0.5);
// chiado fraco o tempo todo + um tom de voz (180 Hz, com vibrato) que liga e desliga a cada meio segundo
for (let i = 0; i < x.length; i++) x[i] = 0.02 * rnd() + (Math.floor(i / SR * 2) % 2 ? 0.2 * Math.sin(2 * Math.PI * 180 * i / SR) * (1 + 0.5 * Math.sin(2 * Math.PI * 3 * i / SR)) : 0);
const time = (name, fn) => { fn(SR * 2); const t = process.hrtime.bigint(); fn(x.length); const ms = Number(process.hrtime.bigint() - t) / 1e6; console.log(name.padEnd(10), (ms / SEC).toFixed(2), 'ms por s de áudio'); };
let sink = 0;
const ff = createFanFilter(SR, fanParams(50)), out = new Float32Array(HOP);
time('ventoinha', (n) => { for (let i = 0; i + HOP <= n; i += HOP) { ff.process(x.subarray(i, i + HOP), out, true); sink += out[0]; } });
const pitch = createPitch(SR), lo = createBand('low', 300, SR), hi = createBand('high', 2500, SR);
time('altura', (n) => { for (let i = 0; i + FRAME <= n; i += FRAME) sink += pitch(x.subarray(i, i + FRAME)).harm; });
time('faixas', (n) => { for (let i = 0; i + FRAME <= n; i += FRAME) { const f = x.subarray(i, i + FRAME); sink += lo(f) + hi(f) + levelDb(f); } });
if (process.argv[2]) {
  const f2 = createFanFilter(SR, fanParams(50)), p2 = createPitch(SR), o = new Float32Array(HOP), h = []; let acc = 0;
  for (let i = 0; i + HOP <= x.length; i += HOP) { f2.process(x.subarray(i, i + HOP), o, true); for (const v of o) acc += v * (1 + (i % 7)); }
  for (let i = 0; i + FRAME <= x.length; i += FRAME) { const r = p2(x.subarray(i, i + FRAME)); h.push(r.st, r.harm); }
  fs.writeFileSync(process.argv[2], JSON.stringify({ acc, h }));
  console.log('assinatura gravada em', process.argv[2]);
}
if (Number.isNaN(sink)) console.log('');
