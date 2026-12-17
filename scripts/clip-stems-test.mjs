// Faixas separadas do clipe (public/clipstems.js): 2 pessoas numa sala, cada fonte com um tom só seu. Nos três jeitos de
// gravar (quadros enviados, quadros recebidos, MediaRecorder): o arquivo tem a mistura primeiro e as 3 faixas depois, cada
// uma só com o seu som e no mesmo tempo da mistura; o navegador toca só a mistura; cortar mantém as 3; enviar ao canal,
// anexar e baixar saem sem elas; se a gravação das faixas falha, o clipe sai com a mistura.
// Uso: node scripts/clip-stems-test.mjs   (LONGO=1: também um clipe de 2 min depois de 5 min gravando, conferindo o atraso no começo e no fim)
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { trimWebm } from '../public/webm.js';
import { stemsIn, stripStems } from '../public/clipstems.js';

const PORT = 3331, BASE = `http://localhost:${PORT}`, DATA = './.testdata-stems';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const GAME = 500, ME = 1250, CALL = 2750, RATE = 16000;
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lc-stems-'));
const run = (cmd, a) => execFileSync(cmd, a, { windowsHide: true, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
const probe = (f) => JSON.parse(run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f]).toString());
const decodeErrors = (f) => { try { return run('ffmpeg', ['-v', 'error', '-xerror', '-i', f, '-map', '0', '-f', 'null', '-']).toString().trim(); } catch (e) { return String(e.stderr || e.message).trim().slice(0, 300) || 'falhou'; } };
// som de uma faixa de áudio com os tempos do arquivo respeitados (buracos viram silêncio)
const pcm = (f, n) => { const b = run('ffmpeg', ['-v', 'error', '-i', f, '-map', `0:a:${n}`, '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-']); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3))); };
// força de um tom em janelas de 10 ms
const tone = (x, hz) => { const w = RATE / 100 * 2, out = []; for (let p = 0; p + w <= x.length; p += RATE / 100) { let s = 0, c = 0; for (let i = 0; i < w; i++) { const a = 2 * Math.PI * hz * i / RATE; s += x[p + i] * Math.sin(a); c += x[p + i] * Math.cos(a); } out.push(2 * Math.hypot(s, c) / w); } return out; };
const avg = (l) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length);
const peak = (l) => [...l].sort((a, b) => b - a)[Math.floor(l.length * .02)] || 0;
// atraso (ms) de b em relação a a, pela posição em que as duas envoltórias mais combinam
const lag = (a, b) => { let best = -Infinity, at = 0; const ma = avg(a), mb = avg(b); for (let d = -40; d <= 40; d++) { let s = 0, n = 0; for (let i = 0; i < a.length; i++) if (b[i + d] !== undefined) { s += (a[i] - ma) * (b[i + d] - mb); n++; } if (n && s / n > best) { best = s / n; at = d; } } return at * 10; };

rmRetry(DATA);
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41231', RTC_IPS: '127.0.0.1', GAMES_SYNC: '0', DEALS: '0' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => { const r = await call('', 'POST', '/register', { username: name, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
async function page(tok, mic) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport({ width: 1440, height: 900 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((tok, mic, GAME) => {
    localStorage.lc_token = tok; localStorage.lc_prefs ||= JSON.stringify({ noiseMode: 'off', vadGate: false, gate: false, fanFilter: false, agc: false, echo: false });
    window.__b64 = async (blob) => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
    // um tom que pulsa num ritmo irregular: dá para medir o atraso entre as faixas
    const pulses = (hz, beat) => { const ac = new AudioContext(), o = ac.createOscillator(), g = ac.createGain(), d = ac.createMediaStreamDestination(); o.frequency.value = hz; g.gain.value = 0; o.connect(g).connect(d); o.start(); let t = ac.currentTime + .2, i = 0; setInterval(() => { while (t < ac.currentTime + 1) { const on = .12 + (i * 37 % 11) * .02; g.gain.setValueAtTime(.25, t); g.gain.setValueAtTime(0, t + on); t += on + beat + (i * 53 % 7) * .03; i++; } }, 200); return d.stream; };
    window.__mic = mic; navigator.mediaDevices.getUserMedia = async (c) => (c?.audio ? pulses(mic, .25) : new MediaStream());
    navigator.mediaDevices.getDisplayMedia = async () => {
      const cv = document.createElement('canvas'); cv.width = 1280; cv.height = 720; const x = cv.getContext('2d'); let n = 0;
      setInterval(() => { x.fillStyle = `hsl(${n % 360},60%,35%)`; x.fillRect(0, 0, 1280, 720); x.fillStyle = '#fff'; x.fillRect((n * 17) % 1200, 500, 80, 80); n++; }, 33);
      const s = cv.captureStream(30); s.addTrack(pulses(GAME, .2).getAudioTracks()[0]); return s;
    };
  }, tok, mic, GAME);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); return p;
}
const info = (P, key) => P.evaluate(async (key) => (await window.__lc.import('clips.js')).clipInfo(key), key);
const save = async (P, key, name, secs = 6) => {
  const r = await P.evaluate(async (key, secs) => { const m = await window.__lc.import('clips.js'), L = await window.__lc.import('cliplocal.js'); let cap = null; await m.saveClip(key, secs, { channelId: null, who: 'alice', onCaptured: (x) => { cap = x; } }); const c = (await L.listLocalClips())[0]; return { cap, id: c?.id, b64: c && await window.__b64(c.blob) }; }, key, secs);
  const f = path.join(TMP, name + '.webm'); if (r.b64) fs.writeFileSync(f, Buffer.from(r.b64, 'base64')); return { ...r, f };
};
// confere um arquivo com as faixas
function check(f, what, ms = 30) {
  const st = probe(f).streams, au = st.filter(s => s.codec_type === 'audio'), err = decodeErrors(f);
  ok(st.filter(s => s.codec_type === 'video').length === 1 && au.length === 4 && au.slice(1).map(s => s.tags?.title).join() === 'Jogo,Sua voz,Vozes da call' && !au[0].tags?.title, `${what}: vídeo, mistura e as 3 faixas com nome`, au.map(s => s.tags?.title || 'mistura'));
  ok(!err, `${what}: o ffmpeg decodifica tudo sem erro`, err || undefined); if (au.length !== 4) return;
  const t = [0, 1, 2, 3].map(n => { const x = pcm(f, n); return { g: tone(x, GAME), m: tone(x, ME), c: tone(x, CALL) }; }), lv = t.map(x => [peak(x.g), peak(x.m), peak(x.c)].map(v => +v.toFixed(3)));
  ok(lv[0].every(v => v > .03), `${what}: a mistura tem os 3 sons`, lv[0]);
  ok(lv[1][0] > .05 && lv[1][1] < .01 && lv[1][2] < .01 && lv[2][1] > .05 && lv[2][0] < .01 && lv[2][2] < .01 && lv[3][2] > .02 && lv[3][0] < .01 && lv[3][1] < .01, `${what}: cada faixa só com o seu som`, lv.slice(1));
  const d = [lag(t[0].g, t[1].g), lag(t[0].m, t[2].m), lag(t[0].c, t[3].c)];
  ok(d.every(x => Math.abs(x) <= ms), `${what}: faixas no tempo da mistura (atraso em ms)`, d);
}
try {
  const a = await reg('alice'), b = await reg('bruno'), g = await call(a.tok, 'POST', '/guilds', { name: 'Jogo' }), inv = (await call(a.tok, 'POST', `/guilds/${g.id}/invites`)).code; await call(b.tok, 'POST', '/invites/' + inv);
  const A = await page(a.tok, ME), B = await page(b.tok, CALL), chs = await A.evaluate((gid) => { const c = window.__lc.S.guilds.get(gid).channels; return { v: c.find(x => x.type === 2).id, t: c.find(x => x.type === 0).id }; }, g.id), key = 's:' + a.id;
  for (const P of [A, B]) { await P.evaluate((gid, cid) => { window.__lc.go(gid, cid); window.__lc.joinVoice(cid); }, g.id, chs.v); await P.waitForFunction(() => window.__lc.voice?.sfu?.ready, { timeout: 15000 }); }
  await A.evaluate(() => { window.__lc.S.prefs.clipsOn = true; }); await A.evaluate(() => window.__lc.voice.toggleScreen({ res: 720, fps: 30, audio: true }));
  await B.waitForFunction((uid) => !!document.querySelector(`.tile.cstream[data-key="s:${uid}"] .btn`) || !!document.querySelector(`.tile.screen[data-sid="${uid}"]`), { timeout: 15000 }, a.id);
  await B.evaluate((uid) => document.querySelector(`.tile.cstream[data-key="s:${uid}"] .btn`)?.click(), a.id);
  await sleep(12000);
  const ia = await info(A, key), ib = await info(B, key);
  ok(ia?.mode === 'tap' && ia.stems?.ready && !ia.stems.error, 'quem transmite: grava pelos quadros enviados, com as faixas', { mode: ia?.mode, stems: ia?.stems });
  const ca = await save(A, key, 'transmite'); ok(ca.cap, 'clipe de quem transmite salvo', ca.cap ? undefined : await info(A, key)); check(ca.f, 'quem transmite');
  ok(ib?.mode === 'tap' && ib.stems?.ready, 'quem assiste: pelos quadros recebidos, com as faixas', { mode: ib?.mode, stems: ib?.stems });
  const cb = await save(B, key, 'assiste'); { const st = probe(cb.f).streams.filter(s => s.codec_type === 'audio'); const t = [0, 1, 2, 3].map(n => { const x = pcm(cb.f, n); return [GAME, CALL, ME].map(h => +peak(tone(x, h)).toFixed(3)); }); ok(st.length === 4 && t[1][0] > .03 && t[1][1] < .01 && t[2][1] > .05 && t[2][0] < .01 && t[3][2] > .02 && t[3][0] < .01, 'quem assiste: transmissão, a voz de quem assiste e a da call, cada uma na sua', t); }
  // o navegador toca só a 1ª faixa
  const heard = await A.evaluate(async (id, hz) => { const L = await window.__lc.import('cliplocal.js'), c = await L.getLocalClip(id), v = document.createElement('video'), ac = new AudioContext(); v.src = URL.createObjectURL(c.blob); document.body.append(v); await new Promise(r => { v.oncanplay = r; }); const an = ac.createAnalyser(); an.fftSize = 8192; ac.createMediaElementSource(v).connect(an); an.connect(ac.destination); const t = v.audioTracks?.length; await v.play(); const mx = hz.map(() => -200), d = new Float32Array(an.frequencyBinCount); for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 80)); an.getFloatFrequencyData(d); hz.forEach((h, k) => { mx[k] = Math.max(mx[k], d[Math.round(h / (ac.sampleRate / 2) * d.length)]); }); } v.remove(); return { mx: mx.map(Math.round), t, dur: v.duration }; }, ca.id, [GAME, ME, CALL]);
  ok(heard.mx.every(x => x > -60) && heard.dur > 5, 'o navegador abre e toca a mistura (dB de cada tom)', heard);
  // cortar mantém as faixas
  const src = new Uint8Array(fs.readFileSync(ca.f)), cut = trimWebm(src, 2000, 5000), cf = path.join(TMP, 'corte.webm'); fs.writeFileSync(cf, cut.bytes); check(cf, 'corte rápido');
  const ex = await A.evaluate(async (id) => { const L = await window.__lc.import('cliplocal.js'), R = await window.__lc.import('cliprecode.js'), c = await L.getLocalClip(id), r = await R.exactTrim(new Uint8Array(await c.blob.arrayBuffer()), 1300, 5100); return window.__b64(new Blob([r.bytes])); }, ca.id);
  const xf = path.join(TMP, 'exato.webm'); fs.writeFileSync(xf, Buffer.from(ex, 'base64')); check(xf, 'corte exato');
  // o que sai do aparelho não leva as faixas
  const only = (f, what) => { const s = probe(f).streams; ok(s.filter(x => x.codec_type === 'audio').length === 1 && s.some(x => x.codec_type === 'video') && !decodeErrors(f) && !fs.readFileSync(f).includes('Sua voz'), `${what}: só a mistura`, s.map(x => x.tags?.title || x.codec_type)); };
  const out = await A.evaluate(async (id, cid) => {
    const L = await window.__lc.import('cliplocal.js'), C = await window.__lc.import('clips.js'), M = await window.__lc.import('myclips.js'), U = await window.__lc.import('upload.js'), c = await L.getLocalClip(id), big = window.__b64, r = {};
    const last = async () => { const l = await fetch(`/api/channels/${cid}/messages?limit=1`, { headers: { authorization: 'Bearer ' + localStorage.lc_token } }).then(x => x.json()); return l; };
    for (const q of ['original', 'light']) { await C.postClip(c.blob, { channelId: cid, secs: 6, streamerId: window.__lc.S.me.id, title: q, who: 'alice', quality: q, quiet: true }); r[q] = JSON.stringify(await last()).match(/\/(?:uploads|media|files)\/[^"\\]+?\.webm/)?.[0]; }
    const up = await U.uploadFile(new File([c.blob], 'anexo.webm', { type: 'video/webm' })); r.anexo = up.url;
    const was = URL.createObjectURL; let got = null; URL.createObjectURL = (b) => { got = b; return was.call(URL, b); }; await M.download(c); URL.createObjectURL = was; r.baixado = await big(got);
    for (const k of ['original', 'light', 'anexo']) if (r[k]) r[k] = await big(await (await fetch(r[k], { headers: { authorization: 'Bearer ' + localStorage.lc_token } })).blob());
    r.same = (await L.getLocalClip(id)).blob.size === c.blob.size; return r;
  }, ca.id, chs.t);
  for (const [k, what] of [['original', 'enviado ao canal, original'], ['light', 'enviado ao canal, mais leve'], ['anexo', 'anexado à mão'], ['baixado', 'baixado']]) { const f = path.join(TMP, k + '.webm'); if (!out[k]) { ok(false, what + ': não achei o arquivo'); continue; } fs.writeFileSync(f, Buffer.from(out[k], 'base64')); only(f, what); }
  ok(out.same && stemsIn(new Uint8Array(fs.readFileSync(ca.f))).length === 3, 'o clipe guardado continua com as 3 faixas');
  // na tela toca só a mistura (o navegador deixa salvar o vídeo pelo menu do player); cortar pelo editor guarda as 3 faixas
  const ed = await A.evaluate(async (id) => {
    const M = await window.__lc.import('myclips.js'), L = await window.__lc.import('cliplocal.js'), T = await window.__lc.import('clipstems.js'), wait = async (f) => { for (let i = 0; i < 100; i++) { const x = f(); if (x) return x; await new Promise(r => setTimeout(r, 100)); } throw new Error('não apareceu: ' + f); };
    const nOf = async (b) => T.stemsIn(new Uint8Array(await b.arrayBuffer())).length, btn = (t) => [...document.querySelectorAll('.modal button, dialog button, button')].find(x => x.textContent.trim() === t), r = {};
    M.openMyClips(); (await wait(() => document.querySelector('#clipspage [data-id="' + id + '"] .mc-open'))).click(); const v = await wait(() => document.querySelector('video.mc-video')); r.assistir = await nOf(await (await fetch(v.src)).blob()); btn('Fechar').click();
    M.editClip(id); const e = await wait(() => document.querySelector('video.trvid')); await wait(() => e.readyState > 1); r.editor = await nOf(await (await fetch(e.src)).blob()); e.currentTime = 1.3; await new Promise(x => { e.onseeked = x; }); document.activeElement?.blur(); dispatchEvent(new KeyboardEvent('keydown', { key: 'i' }));
    const was = (await L.getLocalClip(id)).blob.size; btn('Salvar').click(); for (let i = 0; i < 150 && (await L.getLocalClip(id)).blob.size === was; i++) await new Promise(x => setTimeout(x, 200)); const b = (await L.getLocalClip(id)).blob; r.novo = b.size !== was; r.cortado = await nOf(b); r.b64 = await window.__b64(b); return r;
  }, ca.id);
  ok(ed.assistir === 0 && ed.editor === 0, 'assistir e editor: o vídeo que toca na tela não leva as faixas', { assistir: ed.assistir, editor: ed.editor }); ok(ed.novo && ed.cortado === 3, 'cortado pelo editor: o clipe guardado segue com as 3 faixas', { novo: ed.novo, faixas: ed.cortado });
  { const f = path.join(TMP, 'editado.webm'); fs.writeFileSync(f, Buffer.from(ed.b64, 'base64')); check(f, 'cortado pelo editor'); }
  { const p = stripStems(src); ok(stripStems(p) === p, 'arquivo sem faixas extras volta como veio'); }
  // MediaRecorder: clipes ligados com a transmissão já no ar
  await A.evaluate(() => window.__lc.voice.toggleScreen()); await sleep(1500); await A.evaluate(() => { window.__lc.S.prefs.clipsOn = false; }); await A.evaluate(() => window.__lc.voice.toggleScreen({ res: 720, fps: 30, audio: true })); await sleep(1500);
  await A.evaluate(async () => (await window.__lc.import('stage.js')).enableClips()); await sleep(11000);
  const ic = await info(A, key); ok(ic?.mode === 'rec' && ic.stems?.ready, 'clipes ligados no meio: MediaRecorder, com as faixas', { mode: ic?.mode }); const cc = await save(A, key, 'recorder'); check(cc.f, 'MediaRecorder');
  // conexão de mídia refeita no meio (queda de rede): o clipe continua com o que já estava gravado, sem trocar de gravador
  const antes = await A.evaluate(() => window.__lc.voice.sfu.producers.screen.id); await A.evaluate(() => { window.__lc.voice.mediaReconnect('audio', true); });
  await A.waitForFunction((x) => { const p = window.__lc.voice.sfu?.producers.screen; return p && !p.closed && p.id !== x; }, { timeout: 15000 }, antes); await sleep(2000);
  const iq = await info(A, key), cq = await save(A, key, 'queda'), dq = +probe(cq.f).format.duration; ok(iq?.mode === 'rec' && cq.cap && dq > 5.5, 'conexão refeita no meio: segue no mesmo gravador, com os 6 s inteiros', { mode: iq?.mode, seg: dq }); check(cq.f, 'conexão refeita', 60); // 60 ms, como no clipe longo: refazer a conexão ocupa a máquina e o som do gravador escorrega até 50 ms no CI
  if (process.env.LONGO) {
    await A.evaluate(() => { window.__lc.S.prefs.clipSecs = 120; }); await A.evaluate(async () => (await window.__lc.import('stage.js')).renderVoiceUI()); await sleep(300000);
    const t0 = Date.now(), l = await save(A, key, 'longo', 120), m = pcm(l.f, 0), n = m.length / RATE, sizes = [0, 1, 2, 3].map(i => run('ffmpeg', ['-v', 'error', '-i', l.f, '-map', `0:a:${i}`, '-c', 'copy', '-f', 'data', '-']).length);
    const at = (x, p) => x.slice(p * RATE, (p + 10) * RATE), d = [[1, GAME], [2, ME], [3, CALL]].map(([i, hz]) => { const x = pcm(l.f, i); return [5, n / 2, n - 12].map(p => lag(tone(at(m, Math.floor(p)), hz), tone(at(x, Math.floor(p)), hz))); });
    ok(n > 115 && d.flat().every(x => Math.abs(x) <= 60), 'clipe de 2 min depois de 5 min: atraso (ms) no começo, no meio e no fim de cada faixa', { seg: Math.round(n), d, faixasMB: +((sizes[1] + sizes[2] + sizes[3]) / 1048576).toFixed(2), arquivoMB: +(fs.statSync(l.f).size / 1048576).toFixed(1), msParaSalvar: Date.now() - t0 });
  }
  // a gravação das faixas quebra no meio: o clipe sai com a mistura
  await A.evaluate(async () => { const s = await window.__lc.import('clips.js'); s.stopAllBuffers(); window.__enc = AudioEncoder.prototype.encode; let n = 0; AudioEncoder.prototype.encode = function (d) { if (++n > 60) throw new Error('teste: codificador caiu'); return window.__enc.call(this, d); }; (await window.__lc.import('stage.js')).renderVoiceUI(); }); await sleep(9000);
  const ie = await info(A, key), ce = await save(A, key, 'falha'); ok(ie?.stems?.error && ce.cap, 'gravação das faixas falhou: o clipe sai mesmo assim', ie?.stems?.error); only(ce.f, 'com a falha');
} catch (e) { console.log('ERRO', e); fails++; }
await browser.close(); srv.kill(); rmRetry(DATA); if (!process.env.KEEP) fs.rmSync(TMP, { recursive: true, force: true }); else console.log(TMP);
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
