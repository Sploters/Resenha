// Teste do spike de voz em Rust (next/spikes/voz) contra um servidor LOCAL do Resenha com o SFU de verdade:
// uma pessoa no navegador (microfone falso do Chromium) e o cliente Rust na mesma sala. Confere as duas direções:
// o Rust recebe e decodifica a voz do navegador, e o navegador recebe e toca o tom de 440 Hz do Rust.
// Uso (da raiz do repositório): cargo build --release --manifest-path next/spikes/voz/Cargo.toml && node next/spikes/voz/teste.mjs
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { rmRetry } from '../../../scripts/rmretry.mjs';
const PORT = 3795, BASE = `http://127.0.0.1:${PORT}`, DATA = './.testdata-vozrs', SECS = +(process.env.SECS || 14);
const EXE = process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BIN = path.resolve('next/spikes/voz/target/release/voz-spike' + (process.platform === 'win32' ? '.exe' : ''));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

rmRetry(DATA);
const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, PORT: String(PORT), HTTPS: '0', DATA_DIR: DATA, WS_URL_TOKEN: '1', RTC_PORT: '41395', RTC_IPS: '127.0.0.1' } });
process.on('exit', () => { try { srv.kill('SIGKILL'); } catch { } });
for (let i = 0; i < 300; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(50); } }
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', protocolTimeout: 60000, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
// o que chega ao navegador vindo do Rust: bytes e energia do áudio decodificado (totalAudioEnergy) em `ms`
const heard = (p, ms) => p.evaluate(async (ms) => {
  const s = window.__lc.voice.sfu; if (!s) return null;
  const recv = [...s.consumers.values()].filter(e => e.source === 'mic').map(e => e.c.rtpReceiver);
  const snap = async () => { const o = { b: 0, e: 0 }; for (const r of recv) (await r.getStats()).forEach(x => { if (x.type === 'inbound-rtp' && x.kind === 'audio') { o.b += x.bytesReceived || 0; o.e += x.totalAudioEnergy || 0; } }); return o; };
  const a = await snap(); await new Promise(r => setTimeout(r, ms)); const b = await snap();
  return { consumers: recv.length, bytes: b.b - a.b, energy: +(b.e - a.e).toFixed(4) };
}, ms);
try {
  const [ra, rr] = await Promise.all(['alice', 'rusty'].map(n => api('', 'POST', '/register', { username: n, password: 'Teste.senha-123' })));
  const g = await api(ra.token, 'POST', '/guilds', { name: 'Turma' }), inv = (await api(ra.token, 'POST', `/guilds/${g.id}/invites`)).code;
  await api(rr.token, 'POST', '/invites/' + inv);
  const ctx = await browser.createBrowserContext(), A = await ctx.newPage();
  A.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await A.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ra.token);
  await A.goto(BASE); await A.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
  const vc = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(x => x.type === 2).id, g.id);
  await A.evaluate(async (vc) => { await window.__lc.voice.join(vc); for (let i = 0; i < 100 && !window.__lc.voice.sfu?.ready; i++) await new Promise(r => setTimeout(r, 100)); }, vc);
  ok(await A.evaluate(() => !!window.__lc.voice.sfu?.ready), 'navegador na sala de voz (SFU pronto)');

  let out = '', err = '';
  const t0 = Date.now();
  const rs = spawn(BIN, [BASE, rr.token, vc, String(SECS)], { windowsHide: true });
  rs.stdout.on('data', d => out += d); rs.stderr.on('data', d => err += d);
  const done = new Promise(r => rs.on('exit', r));
  await sleep(Math.min(6000, SECS * 500));
  const h = await heard(A, 4000);
  const code = await done;
  const r = JSON.parse(out.trim().split('\n').pop() || '{}');
  console.log('  Rust:', JSON.stringify(r)); if (err.trim()) console.log('  Rust (erros):', err.trim().slice(0, 400));
  console.log('  navegador ouvindo o Rust:', JSON.stringify(h));
  ok(code === 0 && r.ok, 'o cliente Rust terminou sem erro', { code, erro: r.erro });
  ok(r.envio_conectado_ms != null && r.recepcao_conectada_ms != null, 'ICE + DTLS conectados nos dois transportes (str0m <-> mediasoup)', { envio: r.envio_conectado_ms, recepcao: r.recepcao_conectada_ms });
  ok(r.enviados >= (SECS - 3) * 40, 'o Rust mandou o tom em Opus a cada 20 ms', r.enviados);
  ok(r.consumidores >= 1 && r.recebidos >= (SECS - 4) * 40 && r.erros_decodificar === 0, 'o Rust recebeu e decodificou a voz do navegador', { consumidores: r.consumidores, recebidos: r.recebidos, erros: r.erros_decodificar });
  ok(r.rms > 0.001, 'a voz recebida pelo Rust não é silêncio', r.rms);
  ok(h && h.consumers >= 1 && h.bytes > 4000 && h.energy > 0.01, 'o navegador recebeu e tocou o tom do Rust (energia de áudio > 0)', h);
  console.log(`  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
} catch (e) { console.log('  FAIL exceção', e.stack || e.message); fails++; }
await browser.close(); srv.kill('SIGKILL'); await sleep(300); rmRetry(DATA);
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo'); process.exit(fails ? 1 : 0);
