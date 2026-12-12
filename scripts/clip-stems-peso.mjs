// Peso das faixas separadas do clipe (public/clipstems.js), sem vídeo para não confundir: a mistura sozinha contra a mistura
// com as 3 faixas, com som nas 3 fontes. CPU: tempo somado dos processos do navegador, em % de um núcleo. Memória: a da
// página com 125 s guardados. Não é teste de regressão (o número depende do PC).
// Uso: node scripts/clip-stems-peso.mjs [segundos por medida]
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { rmRetry } from './rmretry.mjs';
const SECS = +process.argv[2] || 60, PORT = 3333, BASE = `http://localhost:${PORT}`, DATA = './.testdata-peso', sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA); const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41233', GAMES_SYNC: '0', DEALS: '0' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const browser = await puppeteer.launch({ executablePath: process.env.BROWSER, headless: 'new', args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
const root = await browser.target().createCDPSession(), cpu = async () => (await root.send('SystemInfo.getProcessInfo')).processInfo.reduce((n, p) => n + p.cpuTime, 0);
const P = await browser.newPage(), C = await P.createCDPSession(); await P.goto(BASE); await sleep(4000);
await P.evaluate(async () => {
  const { createMixer } = await import('/clipbuf.js'), ctx = new AudioContext({ sampleRate: 48000 }); window.__ctx = ctx;
  // na chamada a linha de áudio já roda outros worklets (redução de ruído): sem um aqui, o custo de ligar o primeiro entraria na conta
  await ctx.audioWorklet.addModule('/autoclip-worklet.js'); { const w = new AudioWorkletNode(ctx, 'autoclip-meter'), z = ctx.createGain(); z.gain.value = 0; w.connect(z).connect(ctx.destination); }
  // ruído com volume variando, estéreo: mais trabalhoso para o codificador do que um tom
  const src = () => { const n = 48000 * 4, b = ctx.createBuffer(2, n, 48000); for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * .2 * Math.abs(Math.sin(i / 9000)); } const s = ctx.createBufferSource(); s.buffer = b; s.loop = true; const d = ctx.createMediaStreamDestination(); s.connect(d); s.start(); return d.stream; };
  const list = ['game', 'me', 'call'].map(g => ({ g, stream: src() }));
  window.__on = (stems) => { window.__m?.stop(); window.__r?.stop(); window.__m = createMixer(ctx, { stems: stems ? 125000 : 0 }); window.__m.set(list); window.__r = new MediaRecorder(window.__m.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 160000 }); window.__r.ondataavailable = () => { }; window.__r.start(1000); };
});
const heap = async () => { await C.send('HeapProfiler.collectGarbage'); const { usedSize, backingStorageSize = 0 } = await C.send('Runtime.getHeapUsage'); return usedSize + backingStorageSize; };
const VAR = process.env.VAR ? JSON.parse(process.env.VAR) : [null], res = new Map(); // VAR: ajustes do Opus a comparar, ex. [{"complexity":3}]
await P.evaluate(() => { const c = AudioEncoder.prototype.configure; AudioEncoder.prototype.configure = function (o) { return c.call(this, window.__opus ? { ...o, opus: { ...o.opus, ...window.__opus } } : o); }; });
for (let k = 0; k < 3; k++) for (const v of ['sem', ...VAR]) { await P.evaluate((on, o) => { window.__opus = o; window.__on(on); }, v !== 'sem', v === 'sem' ? null : v); await sleep(4000); const a = await cpu(), t = performance.now(); await sleep(SECS * 1000); const n = JSON.stringify(v), x = (await cpu() - a) / ((performance.now() - t) / 1000) * 100; res.set(n, [...(res.get(n) || []), +x.toFixed(2)]); }
for (const [k, l] of res) console.log(k, l.join('  '), '% de um núcleo');
await sleep(Math.max(0, 128 - SECS - 5) * 1000);
const full = await heap(), st = await P.evaluate(() => ({ bytes: window.__m.stems.st.bytes, packs: window.__m.stems.st.packs.map(l => l.length) })); await P.evaluate(() => { window.__m.stop(); }); await sleep(1000); const empty = await heap();
const avg = (l) => [...l].sort((a, b) => a - b)[l.length >> 1]; // mediana: outro programa do PC acordando no meio não entra
console.log(JSON.stringify({ pc: os.cpus()[0].model.trim(), nucleos: os.cpus().length, cpuAMais: Object.fromEntries([...res].filter(([k]) => k !== '"sem"').map(([k, l]) => [k, +(avg(l) - avg(res.get('"sem"'))).toFixed(2)])), memoriaMB: +((full - empty) / 1048576).toFixed(1), audioMB: +(st.bytes / 1048576).toFixed(2), pacotes: st.packs }));
await browser.close(); srv.kill(); rmRetry(DATA); process.exit(0);
