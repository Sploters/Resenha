// App parado não faz som e não escuta ninguém: acusa saída de áudio aberta, som tocando ou microfone ligado sem a pessoa
// ter clicado para entrar na voz. Confere, num navegador (ou no app de PC, APP=caminho):
//   1) aberto e parado, com tudo que se prepara sozinho (quem usou a voz há pouco, filtro de ruído, porta, ganho automático);
//   2) mouse em cima da sala de voz (Voice.prewarm): só downloads, nem saída de áudio nem microfone;
//   3) na chamada, com todo mundo calado: a saída fica em silêncio (sem chiado, sem ouvir a si mesmo);
//   4) depois de sair: microfone solto, nada tocando e o áudio dormindo.
// A saída é medida na página (pico do que vai para o alto-falante), e o navegador roda mudo: o teste não faz barulho.
// Uso: node scripts/audio-parado-smoke-test.mjs   env: BROWSER; APP=resources/app.asar (app publicado, com o Electron do repositório); V=1
// tempo-ci: 60
import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { createRequire } from 'node:module';
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const require = createRequire(import.meta.url), PORT = +(process.env.PORTA || 3478), DBG = PORT + 5000;
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && (!c || process.env.V) ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('audioparado' + PORT, PORT, 38000 + PORT);
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
// microfone falso calado: qualquer som na saída é do app, não de quem fala
const WAV = path.resolve(`.testdata-audioparado${PORT}.wav`), N = 48000 * 2, hd = Buffer.alloc(44);
hd.write('RIFF', 0); hd.writeUInt32LE(36 + N * 2, 4); hd.write('WAVEfmt ', 8); hd.writeUInt32LE(16, 16); hd.writeUInt16LE(1, 20); hd.writeUInt16LE(1, 22); hd.writeUInt32LE(48000, 24); hd.writeUInt32LE(96000, 28); hd.writeUInt16LE(2, 32); hd.writeUInt16LE(16, 34); hd.write('data', 36); hd.writeUInt32LE(N * 2, 40);
fs.writeFileSync(WAV, Buffer.concat([hd, Buffer.alloc(N * 2)]));
const MIC = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + WAV, '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--disable-audio-output'];

// espião, antes de qualquer código da página: contextos de áudio, microfone, elementos que tocam e o pico da saída
const SPY = () => {
  const A = window.__audio = { ctx: [], mic: [], els: new Set(), peak: 0, opens: 0 }, where = () => (new Error().stack || '').split('\n').slice(2, 6).map(l => l.trim().replace(/https?:\/\/[^/]+/, '')).join(' < ');
  const buf = new Float32Array(8192), taps = [];
  const Real = window.AudioContext, conn = AudioNode.prototype.connect, disc = AudioNode.prototype.disconnect;
  const Spied = class extends Real { constructor(...a) { super(...a); const r = { c: this, by: where() }; A.ctx.push(r); A.opens++; const an = super.createAnalyser(); an.fftSize = 8192; r.tap = an; taps.push(an); } };
  window.AudioContext = Spied; if (window.webkitAudioContext) window.webkitAudioContext = Spied;
  const tapOf = (n) => n instanceof AudioDestinationNode && A.ctx.find(r => r.c === n.context)?.tap;
  AudioNode.prototype.connect = function (to, ...a) { const t = tapOf(to); if (t) conn.call(this, t); return conn.call(this, to, ...a); };
  AudioNode.prototype.disconnect = function (to, ...a) { const t = to && tapOf(to); if (t) try { disc.call(this, t); } catch { } return to === undefined ? disc.call(this) : disc.call(this, to, ...a); };
  const gum = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
  if (gum) navigator.mediaDevices.getUserMedia = async (c) => { const by = where(), s = await gum(c); A.mic.push(...s.getTracks().map(t => ({ t, by }))); return s; };
  for (const k of ['src', 'srcObject']) { const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, k); Object.defineProperty(HTMLMediaElement.prototype, k, { ...d, set(v) { if (v) A.els.add(this); d.set.call(this, v); } }); }
  const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { A.els.add(this); return play.call(this); };
  // elementos <audio>/<video> com trilha ao vivo (as vozes da sala): o nível vem por um contexto à parte, calado e fora da conta
  let own = null; const heard = new WeakMap();
  A.listen = () => { own ||= new Real(); for (const e of A.els) { const s = e.srcObject; if (!s?.getAudioTracks?.().length || heard.has(s) || e.muted) continue; const an = own.createAnalyser(); an.fftSize = 8192; conn.call(own.createMediaStreamSource(s), an); heard.set(s, an); taps.push(an); } };
  A.stopListen = () => { own?.close(); own = null; };
  setInterval(() => { for (const t of taps) { if (t.context.state !== 'running') continue; t.getFloatTimeDomainData(buf); for (const v of buf) { const x = Math.abs(v); if (x > A.peak) A.peak = x; } } }, 100);
  A.now = () => ({
    saidas: A.ctx.filter(r => r.c.state === 'running').map(r => r.by),
    criados: A.opens,
    mic: A.mic.filter(m => m.t.readyState === 'live').map(m => m.t.kind + ' ' + m.by),
    tocando: [...A.els].filter(e => !e.paused && !e.ended && !e.muted && e.volume > 0 && (!e.srcObject || e.srcObject.getAudioTracks().some(t => t.readyState === 'live'))).map(e => e.tagName + ' ' + String(e.currentSrc || 'ao vivo').slice(0, 80)),
    picoDb: A.peak ? +(20 * Math.log10(A.peak)).toFixed(1) : -999,
  });
};
const PREFS = { noiseMode: 'rnnoise', agc: true, gate: true };
const ENTRAR = `[...document.querySelectorAll('#stage .btn')].find(x => /Entrar/.test(x.textContent))`;
let br, app, B, c; const APPD = path.resolve(`.testdata-audioparado${PORT}-app`);
try {
  const reg = (n) => api('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }).then(r => r.token);
  const a = await reg('ana'), b = await reg('bia'), g = await api(a, 'POST', '/guilds', { name: 'T' });
  await api(b, 'POST', '/invites/' + (await api(a, 'POST', `/guilds/${g.id}/invites`)).code);
  const chs = (await api(a, 'GET', `/guilds/${g.id}/channels`)).channels, voz = chs.find(x => x.type === 2), txt = chs.find(x => x.type === 0);
  br = await puppeteer.launch({ executablePath: process.env.BROWSER, headless: 'new', args: [...MIC, '--no-sandbox'] });
  const start = async (p, tok, hash) => {
    await p.evaluateOnNewDocument(SPY);
    await p.evaluateOnNewDocument((t, pr) => { localStorage.lc_token = t; localStorage.lc_voz_usada = String(Date.now()); if (!localStorage.lc_prefs) localStorage.lc_prefs = JSON.stringify(pr); }, tok, PREFS);
    await p.goto(BASE + hash); await p.reload(); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
  };
  let P;
  if (process.env.APP) { // app de PC publicado: perfil próprio, janela escondida (desktop/testhide.js) e sem som
    fs.rmSync(APPD, { recursive: true, force: true });
    app = spawn(require('../desktop/node_modules/electron'), [path.resolve(process.env.APP), ...MIC, '--remote-debugging-port=' + DBG, '--user-data-dir=' + APPD + '/ud'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, LC_TEST_APPDATA: APPD, LC_TEST_NO_UPDATE: '1', LC_TEST_SERVER: BASE } });
    for (let i = 0; i < 120 && !c; i++) { await sleep(250); c = await puppeteer.connect({ browserURL: 'http://127.0.0.1:' + DBG, defaultViewport: null }).catch(() => null); }
    for (let i = 0; i < 120 && !P; i++) { P = (await c.pages()).find(x => x.url().startsWith(BASE)); if (!P) await sleep(250); }
  } else { P = await (await br.createBrowserContext()).newPage(); await P.setViewport({ width: 1280, height: 820 }); }
  const now = () => P.evaluate(() => window.__audio.now()), quiet = (r) => !r.saidas.length && !r.mic.length && !r.tocando.length && r.picoDb === -999;

  console.log('1) aberto e parado');
  await start(P, a, `/#/${g.id}/${txt.id}`); let bad = null;
  for (let i = 0; i < 28; i++) { await sleep(500); const r = await now(); if (!quiet(r)) bad ||= { s: i / 2, ...r }; } // 14 s: passa do preparo da abertura (4 s + até 8 s)
  let r = await now();
  ok(!bad, 'nenhuma saída de áudio, nenhum som e nenhum microfone em 14 s', bad || r);
  ok(r.criados === 0, 'nem chegou a abrir a saída de áudio', r);
  // saída lenta para abrir (fone Bluetooth): na hora de dormir o contexto ainda não está "running" e mesmo assim dorme
  const nap = await P.evaluate(async () => { const { napAudio } = await window.__lc.import('sounds.js'); let n = 0; napAudio({ state: 'suspended', suspend: async () => { n++; } }, 10); await new Promise(r => setTimeout(r, 100)); return n; });
  ok(nap === 1, 'o áudio que ainda estava abrindo também dorme', nap);

  console.log('2) mouse em cima da sala de voz');
  const box = await P.evaluate((n) => { const e = [...document.querySelectorAll('#side .ch, .ch')].find(x => x.textContent.includes(n)), q = e.getBoundingClientRect(); return [q.x + q.width / 2, q.y + q.height / 2]; }, voz.name);
  await P.mouse.move(box[0], box[1] + 60); await P.mouse.move(box[0], box[1], { steps: 4 });
  bad = null; for (let i = 0; i < 12; i++) { await sleep(250); const x = await now(); if (!quiet(x)) bad ||= { s: i / 4, ...x }; }
  ok(await P.evaluate(() => !!window.__lc.voice?._warmed), 'a preparação da voz aconteceu (o teste está olhando a coisa certa)');
  ok(!bad, 'só prepara: não abre a saída de áudio nem o microfone', bad);

  console.log('3) na chamada, todo mundo calado');
  B = await (await br.createBrowserContext()).newPage();
  // o microfone da Bia: um tom com volume zero, que só abre na conferência do próprio espião
  await B.evaluateOnNewDocument(() => { const C = window.AudioContext; navigator.mediaDevices.getUserMedia = async () => { const c = new C(), o = c.createOscillator(), g = window.__vol = c.createGain(), d = c.createMediaStreamDestination(); g.gain.value = 0; o.connect(g); g.connect(d); o.start(); return d.stream; }; });
  await start(B, b, `/#/${g.id}/${voz.id}`);
  await B.waitForFunction(ENTRAR, { timeout: 20000 }); await B.evaluate(`${ENTRAR}.click()`); await B.waitForFunction(() => window.__lc.voice?.sfu?.producers?.mic, { timeout: 30000 });
  await P.mouse.move(box[0] + 500, box[1] + 200); await P.evaluate((h) => { location.hash = h; }, `#/${g.id}/${voz.id}`);
  await P.waitForFunction(ENTRAR, { timeout: 20000 }); await P.evaluate(`${ENTRAR}.click()`);
  await P.waitForFunction(() => window.__lc.voice?.sfu?.producers?.mic && window.__lc.voice.sfu.consumers.size > 0, { timeout: 40000 });
  r = await now(); ok(r.mic.length === 1 && r.saidas.length >= 1, 'o espião vê o microfone e a saída da chamada', r);
  await sleep(3500); // passa o som de entrada
  await P.evaluate(() => { window.__audio.listen(); }); await sleep(500); await P.evaluate(() => { window.__audio.peak = 0; }); await sleep(5000);
  r = await now(); ok(r.picoDb < -80, 'silêncio na saída em 5 s: sem chiado e sem ouvir a si mesmo', r);
  ok(r.tocando.length === 1, 'só a voz da outra pessoa ligada na saída', r.tocando);

  await B.evaluate(() => { window.__vol.gain.value = .5; }); await sleep(2500); await B.evaluate(() => { window.__vol.gain.value = 0; });
  r = await now(); ok(r.picoDb > -40, 'o espião ouve quando alguém fala (a medida de silêncio vale)', r);

  console.log('4) depois de sair da chamada');
  await P.evaluate(() => { window.__audio.stopListen(); window.__lc.voice.leave(); }); await sleep(800);
  r = await now(); ok(!r.mic.length, 'microfone solto na hora', r.mic); ok(!r.tocando.length, 'nenhuma voz ligada', r.tocando);
  await sleep(5500); r = await now(); ok(!r.saidas.length, 'saída de áudio dormindo', r.saidas);
  // a outra pessoa continua na sala: nada volta a tocar aqui
  await P.evaluate(() => { window.__audio.peak = 0; }); await sleep(2500); r = await now(); ok(quiet(r), 'continua em silêncio com a sala ocupada', r);
} catch (e) { console.log('erro', e.stack || e.message); fails++; }
try { await c?.disconnect(); } catch { } app?.kill(); await br?.close().catch(() => { }); await sleep(app ? 1500 : 200);
for (const f of [WAV, APPD]) try { fs.rmSync(f, { recursive: true, force: true }); } catch { }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo'); process.exit(fails ? 1 : 0);
