// Spike B: 1 minuto de captura do monitor principal pelo Windows Graphics Capture (spikes/wgc-capture, Rust) contra o
// caminho do Chromium (o VideoCaptureService que o app usa hoje), na mesma cena: o jogo aberto em tela cheia.
// Fases de SECS segundos (padrão 60): (1) Electron sem capturar (linha de base), (2) Electron capturando pelo Chromium,
// (3) capturador nativo WGC. As duas capturas em 1920x1080 a até 60 quadros/s, lendo cada quadro sem codificar.
// Mede CPU (% do PC todo), memória privada e GPU de cada processo (amostra.ps1). Uso:
//   node spikes/wgc-capture/compare/medir.mjs [saida.json]     (ESPERA=segundos antes de começar, padrão 0)
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), require = createRequire(import.meta.url);
const SECS = +(process.env.SECS || 60), OUT = process.argv[2] || path.join(here, 'resultado.json');
const electron = require(path.join(here, '../../../desktop/node_modules/electron'));
const EXE = process.env.WGC_EXE || path.resolve(here, '../../../../cargo-target/release/wgc-capture-spike.exe');
const MARGEM = 30; // cada captura dura SECS+30 s, para o processo seguir vivo até a amostra de SECS s acabar
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const sample = (pid) => JSON.parse(execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'amostra.ps1'), '-Root', String(pid), '-Secs', String(SECS)], { windowsHide: true, encoding: 'utf8', maxBuffer: 16 << 20 }) || '[]');
const list = (x) => (Array.isArray(x) ? x : [x]).filter(Boolean);
const total = (rows) => ({ cpu: +rows.reduce((a, r) => a + r.cpu, 0).toFixed(3), mb: rows.reduce((a, r) => a + r.mb, 0), gpu: +rows.reduce((a, r) => a + r.gpu, 0).toFixed(2) });

function run(cmd, args, env) {
  const p = spawn(cmd, args, { windowsHide: true, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'ignore'] });
  let buf = ''; const started = new Promise(r => p.stdout.on('data', (d) => { buf += d; if (/inicio/.test(buf)) r(); }));
  const ended = new Promise(r => p.on('close', () => r(buf))); // close: espera o fim da saída, não só do processo
  return { p, started, ended };
}
async function electronPhase(cap) {
  const r = run(electron, [path.join(here, 'main.cjs')], { CAP: cap ? '1' : '0', SECS: String(SECS + MARGEM) });
  await Promise.race([r.started, sleep(20000)]);
  const rows = list(sample(r.p.pid));
  const out = (await r.ended).split('\n').map(l => l.trim()).filter(l => l.startsWith('{')).map(l => JSON.parse(l)).pop() || {};
  return { ...total(rows), captura: out, processos: rows };
}
async function wgcPhase() {
  const p = spawn(EXE, ['--secs', String(SECS + MARGEM), '--min-interval-ms', '16', '--border', '0'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let buf = ''; p.stdout.on('data', (d) => { buf += d; });
  const ended = new Promise(r => p.on('exit', r));
  await sleep(3000);
  const rows = list(sample(p.pid)); await ended;
  const info = Object.assign({}, ...buf.split('\n').map(l => l.trim()).filter(l => l.startsWith('{')).map(l => JSON.parse(l)));
  return { ...total(rows), captura: { fps: info.meanFps, quadros: info.frames, tamanho: info.size, borda: info.border }, processos: rows };
}

const wait = +(process.env.ESPERA || 0);
if (wait) { console.log(`Começa em ${wait} s: deixe o jogo em tela cheia, na frente, e não mexa no PC por uns 5 minutos.`); await sleep(wait * 1000); }
const res = { quando: new Date().toISOString(), segundos: SECS, cena: process.env.CENA || 'jogo em tela cheia' };
console.log('1/3 linha de base (Electron sem capturar)…'); res.base = await electronPhase(false);
console.log('2/3 Chromium (VideoCaptureService)…'); res.chromium = await electronPhase(true);
console.log('3/3 Windows Graphics Capture (nativo)…'); res.wgc = await wgcPhase();
res.chromium_menos_base = { cpu: +(res.chromium.cpu - res.base.cpu).toFixed(3), mb: res.chromium.mb - res.base.mb, gpu: +(res.chromium.gpu - res.base.gpu).toFixed(2) };
fs.writeFileSync(OUT, JSON.stringify(res, null, 1));
const f = (x) => `CPU ${x.cpu}% | memória ${x.mb} MB | GPU ${x.gpu}%`;
console.log(`\nChromium (só a captura): ${f(res.chromium_menos_base)} | ${res.chromium.captura.fps} quadros/s ${res.chromium.captura.tamanho || ''}`);
console.log(`WGC nativo:              ${f(res.wgc)} | ${res.wgc.captura.fps} quadros/s ${res.wgc.captura.tamanho || ''}`);
console.log(`\nResultado em ${OUT}`);
