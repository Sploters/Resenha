// Clipe pelo MediaRecorder (public/clipbuf.js createBuffer): o cabeçalho do arquivo pode vir partido entre os primeiros
// pedaços. Com a placa de vídeo ocupada, o 1º quadro demora mais de 1 s e o 1º pedaço sai com 1 byte; o clipe tem que sair
// igual ao do caso normal. Sem navegador: MediaRecorder de mentira. Uso: node scripts/clip-cabecalho-unit-test.mjs
// tempo-ci: 1
import { writeWebm } from '../public/cliprecode.js';
import { findClusters } from '../public/webm.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
let last = null;
globalThis.window = globalThis; globalThis.MediaStream = class { constructor(t) { this.t = t; } getVideoTracks() { return this.t; } getAudioTracks() { return []; } };
globalThis.MediaRecorder = class { constructor() { last = this; this.state = 'recording'; } start() { } stop() { } static isTypeSupported() { return true; } };
const { createBuffer } = await import('../public/clipbuf.js');
const EBML = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 0x01]);
const frames = Array.from({ length: 240 }, (_, i) => ({ track: 1, t: i * 33, key: i % 30 === 0, data: new Uint8Array(400).fill(7) }));
const file = writeWebm(EBML, { num: 1, codec: 'V_VP8', w: 1280, h: 720 }, null, 8000, frames), cl = findClusters(file, 0);
// cortes: onde cada pedaço do gravador termina
async function clip(cuts) {
  const b = createBuffer(new MediaStream([{ id: 'v', kind: 'video', readyState: 'live' }]), null, { maxFps: 0 }); await b.ready;
  let a = 0; for (const z of [...cuts, file.length]) { last.ondataavailable({ data: new Blob([file.subarray(a, z)]) }); a = z; }
  const r = await b.cut(5); return r && new Uint8Array(await r.arrayBuffer());
}
const normal = await clip([cl[2]]); ok(normal?.length > 1000, 'cabeçalho no 1º pedaço: o clipe sai', normal?.length);
for (const [what, cuts] of [['1º pedaço com 1 byte', [1, cl[2]]], ['cabeçalho partido no meio', [1, cl[0] - 20, cl[2]]], ['1º pedaço só com o cabeçalho', [cl[0], cl[2]]]]) {
  const c = await clip(cuts); ok(c && normal && c.length === normal.length && c.every((x, i) => x === normal[i]), what + ': o clipe sai igual', c?.length ?? null);
}
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo'); process.exit(fails ? 1 : 0);
