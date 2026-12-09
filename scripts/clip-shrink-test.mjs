// Clipe comprimido para quem tem internet de envio lenta (clips.js postClip + cliprecode.js shrinkClip + upload.js upSpeed).
// Um clipe WebM de verdade, de taxa alta (MediaRecorder de uma tela agitada), é postado três vezes:
//  1. internet rápida (velocidade medida alta): vai o original, sem recomprimir;
//  2. envio limitado a 1 MB/s e a velocidade já conhecida: comprime antes, sobe bem menor e o vídeo toca;
//  3. envio limitado e nenhuma medida ainda: o começo do envio mede, para, comprime e manda o menor.
// Uso: node scripts/clip-shrink-test.mjs (BROWSER=<caminho do Chrome/Edge>)
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3399, BASE = `http://localhost:${PORT}`, DATA = './.testdata-clipshrink';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA);
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41399', RTC_IPS: '127.0.0.1', EXIT_WITH_PARENT: '1' }, stdio: 'ignore' });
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
  const post = (label) => p.evaluate(async (cid, label) => {
    const { postClip } = await window.__lc.import('clips.js'), t0 = performance.now();
    const okp = await postClip(window.__clip, { channelId: cid, secs: 14, title: label, who: 'ana', quiet: true });
    return { ok: okp, ms: Math.round(performance.now() - t0), speed: +localStorage.lc_upBps || null };
  }, cid, label);
  const lastClip = async () => (await api(ra.token, 'GET', `/guilds/${g.id}/clips`)).clips[0];
  const plays = (url) => p.evaluate(async (url) => { const v = document.createElement('video'); v.muted = true; v.src = url; try { await v.play(); await new Promise(r => setTimeout(r, 800)); return { w: v.videoWidth, t: +v.currentTime.toFixed(1) }; } catch (e) { return { erro: e.message }; } finally { v.pause(); } }, url);
  const sizeOf = async (url) => +(await fetch(BASE + url, { method: 'HEAD', headers: { authorization: 'Bearer ' + ra.token } })).headers.get('content-length');

  // 1. internet rápida
  await p.evaluate(() => { localStorage.lc_upBps = String(100 * 1048576); });
  const r1 = await post('rapida'), c1 = await lastClip(), s1 = await sizeOf(c1.url);
  ok(r1.ok && c1.title === 'rapida' && Math.abs(s1 - made.size) < 1024, 'internet rápida: vai o original', { s1, orig: made.size, ms: r1.ms });

  // diagnóstico: quanto tempo a compressão leva nesta máquina, e com que codificador
  const diag = await p.evaluate(async () => {
    const { shrinkClip } = await window.__lc.import('cliprecode.js'), t0 = performance.now();
    const hw = {}; for (const c of ['avc1.640033', 'vp8']) for (const h of ['prefer-hardware', 'no-preference']) hw[c + ':' + h] = (await VideoEncoder.isConfigSupported({ codec: c, width: 1280, height: 720, bitrate: 3e6, framerate: 30, hardwareAcceleration: h, ...(c.startsWith('avc') ? { avc: { format: 'avc' } } : {}) }).catch(() => ({}))).supported || false;
    try { const r = await shrinkClip(new Uint8Array(await window.__clip.arrayBuffer()), 3e6); return { ms: Math.round(performance.now() - t0), size: r.bytes.length, hw }; }
    catch (e) { return { erro: e.message, ms: Math.round(performance.now() - t0), hw }; }
  });
  console.log('  info compressão nesta máquina', JSON.stringify(diag));

  // 2. envio de 1 MB/s, velocidade conhecida
  const cdp = await p.createCDPSession(); await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: -1, uploadThroughput: 1048576 });
  await p.evaluate(() => { localStorage.lc_upBps = String(1048576); });
  const r2 = await post('lenta'), c2 = await lastClip(), s2 = await sizeOf(c2.url);
  const orig = made.size / 1048576; // segundos que o original levaria a 1 MB/s
  ok(r2.ok && c2.title === 'lenta' && s2 < made.size * 0.6, 'envio lento: sobe comprimido', { s2, orig: made.size });
  ok(r2.ms < orig * 1000 * 0.75, 'e chega bem antes do que o original levaria', { ms: r2.ms, original_ms: Math.round(orig * 1000) });
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const pl = await plays(c2.url);
  ok(pl.w === 1280 && pl.t > 0.3, 'o clipe comprimido toca (mesma resolução)', pl);
  const keys = await api(ra.token, 'GET', `/clips/${c2.id}/keys`).catch(() => null);
  if (keys && Array.isArray(keys.keys)) ok(keys.keys.length >= 5, 'quadros-chave a cada ~1 s (o corte no servidor continua funcionando)', keys.keys.length);

  // 3. sem medida: o começo do envio mede e troca pelo comprimido
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: -1, uploadThroughput: 1048576 });
  await p.evaluate(() => { delete localStorage.lc_upBps; });
  const r3 = await post('sem-medida'), c3 = await lastClip(), s3 = await sizeOf(c3.url);
  ok(r3.ok && c3.title === 'sem-medida' && s3 < made.size * 0.6, 'sem medida: mede no começo e manda comprimido', { s3, ms: r3.ms, speed: r3.speed });
  ok(r3.speed > 0.5 * 1048576 && r3.speed < 1.6 * 1048576, 'velocidade medida perto de 1 MB/s', r3.speed);
  const left = fs.readdirSync(DATA + '/uploads/.parts');
  ok(left.length === 0, 'o envio interrompido não deixa pedaço para trás', left);
} catch (e) { ok(false, 'erro: ' + e.message); }
finally { await browser.close(); srv.kill(); rmRetry(DATA); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
