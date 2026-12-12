// "Mais leve" ao enviar um clipe (clips.js postClip + videolight.js + cliprecode.js shrinkClip). Um clipe WebM de verdade, de
// taxa alta (MediaRecorder de uma tela agitada):
//  1. padrão: sobe compactado, toca e mantém um quadro-chave por segundo; o do aparelho não muda;
//  2. "Original": sobe byte a byte igual;
//  3. 1440p: a imagem desce para 1080p;
//  4. Cancelar no meio não posta nada;
//  5. aparelho sem WebCodecs, ou clipe que já é leve: vai o original;
//  6. acima do limite do servidor: avisa, sem travar.
// Uso: node scripts/clip-shrink-test.mjs (BROWSER=<caminho do Chrome/Edge>)
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
const PORT = 3399, BASE = `http://localhost:${PORT}`, DATA = './.testdata-clipshrink';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA);
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41399', RTC_IPS: '127.0.0.1', EXIT_WITH_PARENT: '1', MAX_UPLOAD_MB: '60' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', protocolTimeout: 240000, args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox', ...(process.env.EXTRA_ARGS ? process.env.EXTRA_ARGS.split(' ') : [])] });
try {
  const ra = await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' });
  const g = await api(ra.token, 'POST', '/guilds', { name: 'Clipes' });
  const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ra.token);
  await p.goto(BASE); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
  const cid = await p.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0).id, g.id);
  // clipe de ~14 s a ~20 Mbps (cena agitada), com um quadro-chave por segundo, como os do app
  const made = await p.evaluate(async () => {
    // cena com muito movimento e detalhe (150 formas mexendo e texto rolando), que o codificador consegue apertar.
    // Sem texto aleatório novo a cada quadro: isso é ruído puro, que o codificador por software (máquina do GitHub, sem
    // placa) não aperta até a taxa pedida (só a placa de vídeo conseguia); um jogo de verdade não é assim
    const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const x = c.getContext('2d'); let n = 0;
    const tick = () => { n++; x.fillStyle = `hsl(${n % 360} 50% 30%)`; x.fillRect(0, 0, 1280, 720);
      for (let i = 0; i < 150; i++) { x.fillStyle = `hsl(${(i * 37 + n * 11) % 360} 70% ${30 + (i * 13) % 50}%)`; x.fillRect((i * 97 + n * (3 + i % 7)) % 1280, (i * 53 + n * (2 + i % 5)) % 720, 8 + i % 50, 8 + (i * 7) % 40); }
      x.fillStyle = '#fff'; x.font = '20px monospace'; for (let k = 0; k < 30; k++) x.fillText(`linha ${k} quadro ${n}`.repeat(3), 10 + (n * (k % 5 + 1)) % 200, 24 * k + 20); };
    tick(); const iv = setInterval(tick, 33);
    const ac = new AudioContext(), osc = ac.createOscillator(), dst = ac.createMediaStreamDestination(); osc.connect(dst); osc.start();
    const st = new MediaStream([...c.captureStream(30).getVideoTracks(), ...dst.stream.getAudioTracks()]);
    const mime = ['video/webm;codecs=h264,opus', 'video/webm;codecs=vp8,opus'].find(m => MediaRecorder.isTypeSupported(m));
    const rec = new MediaRecorder(st, { mimeType: mime, videoBitsPerSecond: 20e6, audioBitsPerSecond: 128e3, videoKeyFrameIntervalDuration: 1000 }), parts = [];
    rec.ondataavailable = (e) => parts.push(e.data); rec.start(1000);
    await new Promise(r => setTimeout(r, 14000)); rec.stop(); await new Promise(r => { rec.onstop = r; }); clearInterval(iv); osc.stop();
    window.__clip = new Blob(parts, { type: 'video/webm' }); return { size: window.__clip.size, mime };
  });
  ok(made.size > 10 * 1048576, 'clipe de teste grande (taxa alta)', made);
  const post = (label, opts = {}) => p.evaluate(async (cid, label, opts) => {
    const { postClip } = await window.__lc.import('clips.js'), t0 = performance.now();
    const okp = await postClip(window[opts.from || '__clip'], { channelId: cid, secs: opts.secs || 14, title: label, who: 'ana', quiet: true, ...(opts.quality ? { quality: opts.quality } : {}) });
    return { ok: okp, ms: Math.round(performance.now() - t0), toast: document.getElementById('toast')?.textContent || '', box: !!document.getElementById('sendbox') };
  }, cid, label, opts);
  const total = async () => (await api(ra.token, 'GET', `/guilds/${g.id}/clips`)).total, lastClip = async () => (await api(ra.token, 'GET', `/guilds/${g.id}/clips`)).clips[0];
  const plays = (url) => p.evaluate(async (url) => { const v = document.createElement('video'); v.muted = true; v.src = url; try { await v.play(); await new Promise(r => setTimeout(r, 800)); return { w: v.videoWidth, h: v.videoHeight, t: +v.currentTime.toFixed(1) }; } catch (e) { return { erro: e.message }; } finally { v.pause(); } }, url);
  const body = async (url) => Buffer.from(await (await fetch(BASE + url, { headers: { authorization: 'Bearer ' + ra.token } })).arrayBuffer());

  // 1. padrão: mais leve (720p: ~4 Mbps)
  const est = await p.evaluate(async () => (await window.__lc.import('videolight.js')).clipEstimate(window.__clip, 14, 60 * 1048576));
  const seen = p.evaluate(async () => { const s = new Set(); for (let i = 0; i < 1200; i++) { const t = document.querySelector('#sendbox small')?.textContent; if (t) s.add(t.replace(/[\d,]+/g, 'N')); else if (s.size) break; await new Promise(r => setTimeout(r, 25)); } return [...s]; });
  const r1 = await post('leve'), c1 = await lastClip(), b1 = await body(c1.url);
  ok(r1.ok && c1.title === 'leve' && b1.length < made.size * 0.6, 'padrão: sobe compactado', { mb: +(b1.length / 1048576).toFixed(1), orig_mb: +(made.size / 1048576).toFixed(1), ms: r1.ms });
  ok(est && b1.length < est * 1.35, 'o tamanho previsto fica perto do real', { est_mb: +(est / 1048576).toFixed(1) });
  const labels = await seen; ok(labels.some(x => /Deixando mais leve… N%/.test(x)) && labels.some(x => /Enviando N MB \(era N MB\)… N%/.test(x)) && !r1.box, 'mostra o andamento e some no fim', labels);
  const pl = await plays(c1.url); ok(pl.w === 1280 && pl.t > 0.3, 'o clipe compactado toca (mesma resolução)', pl);
  const keys = await api(ra.token, 'GET', `/clips/${c1.id}/keys`).catch(() => null);
  if (keys && Array.isArray(keys.keys)) ok(keys.keys.length >= 5, 'quadros-chave a cada ~1 s (o corte no servidor continua funcionando)', keys.keys.length);
  ok(await p.evaluate(() => window.__clip.size) === made.size, 'o clipe do aparelho não muda');

  // 2. original
  const mine = Buffer.from(await p.evaluate(async () => { const b = new Uint8Array(await crypto.subtle.digest('SHA-256', await window.__clip.arrayBuffer())); return [...b]; }));
  const r2 = await post('original', { quality: 'original' }), c2 = await lastClip(), b2 = await body(c2.url);
  ok(r2.ok && c2.title === 'original' && createHash('sha256').update(b2).digest().equals(mine), '"Original": sobe igual, byte a byte', b2.length);

  // 3. 1440p
  await p.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 2560; c.height = 1440; const x = c.getContext('2d'); let n = 0;
    const iv = setInterval(() => { n++; for (let i = 0; i < 400; i++) { x.fillStyle = `hsl(${(i * 37 + n * 11) % 360} 70% 50%)`; x.fillRect((i * 97 + n * 9) % 2560, (i * 53 + n * 5) % 1440, 60, 60); } }, 33);
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 40e6, videoKeyFrameIntervalDuration: 1000 }), parts = []; rec.ondataavailable = (e) => parts.push(e.data); rec.start(500);
    await new Promise(r => setTimeout(r, 3500)); rec.stop(); await new Promise(r => { rec.onstop = r; }); clearInterval(iv); window.__big = new Blob(parts, { type: 'video/webm' });
  });
  const r3 = await post('1440p', { from: '__big', secs: 3 }), c3 = await lastClip(), d3 = await plays(c3.url);
  ok(r3.ok && c3.title === '1440p' && d3.w === 1920 && d3.h === 1080, '1440p desce para 1080p', d3);

  // 4. cancelar no meio
  const n0 = await total(), cancel = post('cancelado');
  await p.waitForFunction(() => /Deixando mais leve… [1-9]/.test(document.querySelector('#sendbox small')?.textContent || ''), { timeout: 60000, polling: 20 }); await p.click('#sendbox .btn');
  const r4 = await cancel; ok(r4.ok === false && /cancelado/i.test(r4.toast) && !r4.box && await total() === n0, 'Cancelar para na hora e não posta nada', r4);

  // 5. sem WebCodecs e clipe que já é leve
  await p.evaluate(() => { window.__VE = window.VideoEncoder; delete window.VideoEncoder; });
  const r5 = await post('sem-webcodecs'), b5 = await body((await lastClip()).url); ok(r5.ok && b5.length === made.size, 'sem WebCodecs: vai o original', b5.length);
  await p.evaluate(() => { window.VideoEncoder = class { static isConfigSupported() { return Promise.resolve({ supported: true }); } constructor(o) { this.o = o; this.state = 'configured'; this.encodeQueueSize = 0; } configure() { } encode() { this.o.error(new Error('placa falhou')); } addEventListener() { } flush() { return Promise.resolve(); } close() { } }; });
  const r5b = await post('codificador-falha'), b5b = await body((await lastClip()).url); ok(r5b.ok && b5b.length === made.size, 'codificador falhou no meio: vai o original', b5b.length);
  await p.evaluate(() => { window.VideoEncoder = window.__VE; });
  await p.evaluate(async (u) => { window.__light = await (await fetch(u)).blob(); }, c1.url);
  const r5c = await post('ja-leve', { from: '__light' }), b5c = await body((await lastClip()).url); ok(r5c.ok && b5c.length === b1.length, 'clipe que já é leve: vai como está', b5c.length);

  // 6. acima do limite
  await p.evaluate(() => { window.__huge = new Blob([window.__clip, new Uint8Array(61 * 1048576)], { type: 'video/webm' }); });
  const n6 = await total(), r6 = await post('enorme', { from: '__huge', quality: 'original' }); ok(r6.ok === false && /limite do servidor \(60 MB\)/.test(r6.toast) && await total() === n6, 'original acima do limite: avisa e não posta', r6.toast);
  const left = fs.readdirSync(DATA + '/uploads/.parts');
  ok(left.length === 0, 'o envio interrompido não deixa pedaço para trás', left);
} catch (e) { ok(false, 'erro: ' + e.message); }
finally { await browser.close(); srv.kill(); rmRetry(DATA); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
