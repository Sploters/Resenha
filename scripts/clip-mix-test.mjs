// Editor com volume por faixa (public/clipmix.js): um clipe de 3 sons (um tom para cada), gravado aqui mesmo. Mudo e volume
// valem na prévia, em Assistir, no baixado e no enviado, que saem com uma faixa só; o vídeo guardado não muda. Cortar pode
// substituir o clipe ou virar cópia. Clipe antigo abre sem o painel. Sem como aplicar o volume, nada sai.
// Uso: node scripts/clip-mix-test.mjs   (SHOTS=1: telas em .testshots)
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 3332, BASE = `http://localhost:${PORT}`, DATA = './.testdata-mix';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const HZ = [500, 1250, 2750], RATE = 16000;
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lc-mix-'));
const run = (cmd, a) => execFileSync(cmd, a, { windowsHide: true, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
const tone = (x, hz, rate) => { const w = Math.round(rate / 50), hop = w >> 1, out = []; for (let p = 0; p + w <= x.length; p += hop) { let s = 0, c = 0; for (let i = 0; i < w; i++) { const a = 2 * Math.PI * hz * i / rate; s += x[p + i] * Math.sin(a); c += x[p + i] * Math.cos(a); } out.push(2 * Math.hypot(s, c) / w); } return out; };
const peak = (l) => [...l].sort((a, b) => b - a)[Math.floor(l.length * .02)] || 0;
const levels = (x, rate) => HZ.map(hz => +peak(tone(x, hz, rate)).toFixed(3));
const avg = (l) => l.reduce((a, b) => a + b, 0) / Math.max(1, l.length);
const lag = (a, b) => { let best = -Infinity, at = 0; const ma = avg(a), mb = avg(b); for (let d = -15; d <= 15; d++) { let s = 0, n = 0; for (let i = 0; i < a.length; i++) if (b[i + d] !== undefined) { s += (a[i] - ma) * (b[i + d] - mb); n++; } if (n && s / n > best) { best = s / n; at = d; } } return at * 10; };
const file = (name, b64) => { const f = path.join(TMP, name + '.webm'); fs.writeFileSync(f, Buffer.from(b64, 'base64')); return f; };
// uma faixa só, com os volumes esperados (em relação ao clipe como foi gravado), e o vídeo inteiro
function checkOut(b64, base, want, what) {
  const f = file(what.replace(/\W+/g, '-'), b64), st = JSON.parse(run('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', f]).toString()).streams, au = st.filter(s => s.codec_type === 'audio');
  let err = ''; try { run('ffmpeg', ['-v', 'error', '-xerror', '-i', f, '-map', '0', '-f', 'null', '-']); } catch (e) { err = String(e.stderr || e.message).slice(0, 200); }
  const b = run('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-']), x = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3)));
  const l = levels(x, RATE), r = l.map((v, i) => +(v / base[i]).toFixed(2));
  ok(au.length === 1 && st.some(s => s.codec_type === 'video') && !err && !fs.readFileSync(f).includes('Sua voz'), `${what}: vídeo e uma faixa de áudio só, sem as separadas`, err || undefined);
  ok(r.every((v, i) => Math.abs(v - want[i]) <= .12), `${what}: volumes aplicados`, { esperado: want, medido: r }); return x;
}

rmRetry(DATA);
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41232', RTC_IPS: '127.0.0.1', GAMES_SYNC: '0', DEALS: '0' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
try {
  const tok = (await call('', 'POST', '/register', { username: 'alice', password: 'Teste.senha-123' })).token, g = await call(tok, 'POST', '/guilds', { name: 'Jogo' });
  const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 1000 }); p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((tok) => {
    localStorage.lc_token = tok;
    window.__b64 = async (blob) => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
    // ouve o que o player do clipe manda para a caixa de som: o som do vídeo, o das faixas e a soma dos dois
    const mk = AudioContext.prototype.createMediaElementSource, con = AudioNode.prototype.connect;
    AudioContext.prototype.createMediaElementSource = function (el) {
      const n = mk.call(this, el), sp = this.createScriptProcessor(4096, 3, 1), mg = this.createChannelMerger(3), mono = (i) => { const m = this.createGain(); m.channelCount = 1; m.channelCountMode = 'explicit'; con.call(m, mg, 0, i); return m; };
      const raw = mono(0), all = mono(1), wet = mono(2), z = this.createGain(); z.gain.value = 0; con.call(n, raw); con.call(mg, sp); con.call(sp, z); con.call(z, this.destination);
      const T = window.__tap = { rate: this.sampleRate, on: false, ch: [[], [], []] }; let k = 0;
      sp.onaudioprocess = (e) => { if (T.on) for (let c = 0; c < 3; c++) T.ch[c].push(e.inputBuffer.getChannelData(c).slice()); };
      const dst = this.destination, orig = this; AudioNode.prototype.connect = function (d, ...a) { if (d === dst && this.context === orig && this !== z) { con.call(this, all); if (k++) con.call(this, wet); } return con.call(this, d, ...a); };
      return n;
    };
    window.__listen = async (ms) => { const T = window.__tap; T.ch = [[], [], []]; T.on = true; await new Promise(r => setTimeout(r, ms)); T.on = false; return T.ch.map(l => { const o = new Float32Array(l.length * 4096); l.forEach((b, i) => o.set(b, i * 4096)); return Array.from(o, v => Math.round(v * 1e4)); }).concat(T.rate); };
    window.__wait = async (f, t = 12000) => { const t0 = Date.now(); while (Date.now() - t0 < t) { const x = await f(); if (x) return x; await new Promise(r => setTimeout(r, 60)); } throw new Error('não apareceu: ' + f); };
    window.__btn = (t) => [...document.querySelectorAll('button')].filter(x => x.offsetParent && x.textContent.trim() === t).pop();
  }, tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap');
  const cid = await p.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0).id, g.id);
  // grava 9 s com o mesmo código dos clipes: tela de teste e 3 tons pulsando
  const id = await p.evaluate(async (HZ) => {
    const B = await window.__lc.import('clipbuf.js'), L = await window.__lc.import('cliplocal.js'), ac = new AudioContext(), cv = document.createElement('canvas'); cv.width = 1280; cv.height = 720; const x = cv.getContext('2d'); let n = 0;
    const iv = setInterval(() => { x.fillStyle = `hsl(${n % 360},60%,35%)`; x.fillRect(0, 0, 1280, 720); x.fillStyle = '#fff'; x.fillRect((n * 17) % 1200, 500, 80, 80); n++; }, 33);
    const src = HZ.map((hz, k) => { const o = ac.createOscillator(), v = ac.createGain(), d = ac.createMediaStreamDestination(); o.frequency.value = hz; v.gain.value = 0; o.connect(v).connect(d); o.start(); for (let i = 0, t = ac.currentTime + .2; i < 60; i++) { const on = .12 + ((i + k * 5) * 37 % 11) * .02; v.gain.setValueAtTime(.2, t); v.gain.setValueAtTime(0, t + on); t += on + .1 + ((i + k * 3) * 23 % 7) * .03; } return { g: ['game', 'me', 'call'][k], stream: d.stream }; });
    const mx = B.createMixer(ac, { stems: 65000 }); mx.set(src); await window.__wait(() => mx.stems.st.ready); const b = B.createBuffer(new MediaStream(cv.captureStream(30).getVideoTracks()), mx.stream, { keep: 65000, stems: mx.stems });
    await new Promise(r => setTimeout(r, 9500)); const blob = await b.cut(8); b.stop(); mx.stop(); clearInterval(iv); ac.close();
    return L.addLocalClip({ blob, title: 'Três sons', secs: 8, streamerId: window.__lc.S.me.id, who: 'alice', game: '', hasAudio: true, guildId: null, channelId: null });
  }, HZ);
  const get = (id) => p.evaluate(async (id) => { const L = await window.__lc.import('cliplocal.js'), c = await L.getLocalClip(id); const T = await window.__lc.import('clipstems.js'); return { mix: c.mix, stems: c.stems, title: c.title, secs: c.secs, b64: await window.__b64(c.blob), n: T.stemsIn(new Uint8Array(await c.blob.arrayBuffer())).length, all: (await L.listLocalClips()).length }; }, id);
  const c0 = await get(id); ok(c0.n === 3 && c0.stems === true, 'clipe de teste gravado com as 3 faixas');
  const out = async (id, mix) => p.evaluate(async (id, mix, cid) => {
    const L = await window.__lc.import('cliplocal.js'), M = await window.__lc.import('myclips.js'), C = await window.__lc.import('clips.js'), c = await L.getLocalClip(id), was = URL.createObjectURL, r = {}; let got = null;
    URL.createObjectURL = (b) => { got = b; return was.call(URL, b); }; await M.download(c); URL.createObjectURL = was; r.baixado = got && await window.__b64(got); if (mix === 'down') return r;
    for (const q of ['original', 'light']) { await C.postClip(c.blob, { channelId: cid, secs: 6, streamerId: window.__lc.S.me.id, title: q, who: 'alice', quality: q, quiet: true, mix: c.mix }); const l = await fetch(`/api/channels/${cid}/messages?limit=1`, { headers: { authorization: 'Bearer ' + localStorage.lc_token } }).then(x => x.json()); const u = JSON.stringify(l).match(/\/(?:uploads|media|files)\/[^"\\]+?\.webm/)?.[0]; r[q] = u && await window.__b64(await (await fetch(u, { headers: { authorization: 'Bearer ' + localStorage.lc_token } })).blob()); }
    return r;
  }, id, mix, cid);
  const pcm = (n) => { const f = file('base', c0.b64), b = run('ffmpeg', ['-v', 'error', '-i', f, '-map', `0:a:${n}`, '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-']); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3))); }, mixPcm = pcm(0), base = levels(mixPcm, RATE), own = pcm(3), bias = lag(tone(mixPcm, HZ[2], RATE), tone(own, HZ[2], RATE)); // bias: o que as faixas já têm de diferença da mistura neste clipe (MediaRecorder, clipbuf.js)
  checkOut((await out(id, 'down')).baixado, base, [1, 1, 1], 'sem mexer, baixado');

  // editor: mudo e volume, ouvindo na hora
  const open = (id) => p.evaluate(async (id) => { (await window.__lc.import('myclips.js')).editClip(id); const v = await window.__wait(() => document.querySelector('video.trvid')); await window.__wait(() => v.readyState > 2 && /Fim/.test(document.querySelector('.trlab').textContent)); return [...document.querySelectorAll('.trstems .trst')].map(r => r.textContent); }, id);
  const heard = (ms) => p.evaluate((ms) => window.__listen(ms), ms).then(r => ({ ch: r.slice(0, 3).map(l => Float32Array.from(l, v => v / 1e4)), rate: r[3] }));
  const rows = await open(id); ok(rows.length === 3 && /^Jogo/.test(rows[0]) && /^Sua voz/.test(rows[1]) && /^Vozes da call/.test(rows[2]) && rows.every(r => /100%$/.test(r)), 'o editor mostra as 3 faixas em 100%', rows);
  // cada som com a sua cor na forma de onda (lida do próprio desenho)
  const cor = await p.evaluate(async () => { const rd = (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, m = {}; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 255) { const k = d.slice(i, i + 3).join(); m[k] = (m[k] || 0) + 1; n++; } return [Object.entries(m).sort((a, b) => b[1] - a[1])[0]?.[0], n]; };
    const cs = [...document.querySelectorAll('.trst-w')]; await window.__wait(() => rd(cs[0])[1] > 0); return cs.map(rd); });
  ok(cor.map(c => c[0]).join(' ') === '61,91,255 255,46,136 255,228,0' && cor.every(c => c[1] > 2000), 'formas de onda: Jogo azul, Sua voz rosa, call amarelo', cor);
  await p.evaluate(() => window.__btn('Assistir trecho').click()); await sleep(900); const flat = await heard(3500), fl = levels(flat.ch[1], flat.rate), ew = levels(flat.ch[2], flat.rate); ok(fl.every(v => v > .05) && ew.every(v => v < .005), 'sem mexer: ouve-se o próprio vídeo', { tudo: fl, faixas: ew });
  await p.evaluate(() => { const [jogo, voz] = document.querySelectorAll('.trstems .trst'), r = jogo.querySelector('input'); r.value = '50'; r.dispatchEvent(new Event('input', { bubbles: true })); voz.querySelector('button').click(); }); await sleep(500);
  const ed = await heard(3500), el = levels(ed.ch[1], ed.rate).map((v, i) => +(v / fl[i]).toFixed(2)); ok(Math.abs(el[0] - .5) < .12 && el[1] < .04 && Math.abs(el[2] - 1) < .15, 'mudo e volume valem na hora, com o vídeo tocando', el);
  const ld = lag(tone(ed.ch[0], HZ[2], ed.rate), tone(ed.ch[2], HZ[2], ed.rate)); ok(Math.abs(ld - bias) <= 35, 'prévia: faixas no tempo do vídeo (ms)', { atraso: ld, gravado: bias });
  if (process.env.SHOTS) { await p.evaluate(() => { const v = document.querySelector('video.trvid'); v.pause(); v.currentTime = 1.5; document.activeElement?.blur(); setTimeout(() => dispatchEvent(new KeyboardEvent('keydown', { key: 'i' })), 600); }); await sleep(900); for (const th of ['dark', 'light']) { await p.evaluate((th) => { document.documentElement.dataset.theme = th; document.body.dataset.theme = th; }, th); await p.screenshot({ path: `.testshots/mix-${th}.png` }); await p.evaluate(() => document.querySelector('.trkeep').scrollIntoView({ block: 'end' })); await p.screenshot({ path: `.testshots/mix-${th}-fim.png` }); await p.evaluate(() => document.querySelector('.trvid').scrollIntoView()); } await p.evaluate(async () => { const v = document.querySelector('video.trvid'); v.currentTime = 0; await window.__wait(() => { dispatchEvent(new KeyboardEvent('keydown', { key: 'i' })); return /Início 0:00\.0/.test(document.querySelector('.trlab').textContent); }); }); }
  const lab = await p.evaluate(() => document.querySelector('.trlab').textContent); await p.evaluate(() => window.__btn('Salvar').click()); await p.waitForFunction(() => !document.querySelector('.trimmer')); await sleep(300);
  const c1 = await get(id); ok(c1.mix?.game === 50 && c1.mix.off.join() === 'me' && c1.b64 === c0.b64 && c1.all === 1, 'salvar guarda a escolha ao lado do clipe e não mexe no vídeo', { ...c1.mix, igual: c1.b64 === c0.b64, secs: [c0.secs, c1.secs], lab });

  // sai do aparelho já no volume escolhido
  const o1 = await out(id); for (const [k, w] of [['baixado', 'baixado'], ['original', 'enviado, original'], ['light', 'enviado, mais leve']]) if (o1[k]) { const x = checkOut(o1[k], base, [.5, 0, 1], w); const d = lag(tone(own, HZ[2], RATE), tone(x, HZ[2], RATE)); ok(Math.abs(d) <= 25, `${w}: no mesmo tempo das faixas gravadas (ms)`, d); } else ok(false, w + ': não achei o arquivo');

  // assistir com o volume escolhido; o mudo não escapa nem no primeiro instante
  await p.evaluate(async (id) => { (await window.__lc.import('myclips.js')).openMyClips(); (await window.__wait(() => document.querySelector(`#clipspage [data-id="${id}"] .mc-open`))).click(); await window.__wait(() => window.__tap && document.querySelector('video.mc-video')); }, id);
  const w1 = await heard(4000), wl = levels(w1.ch[1], w1.rate).map((v, i) => +(v / fl[i]).toFixed(2)); ok(Math.abs(wl[0] - .5) < .12 && wl[1] < .04 && Math.abs(wl[2] - 1) < .15, 'Assistir toca no volume escolhido, desde o começo', wl);
  ok(await p.evaluate(async () => { const v = document.querySelector('video.mc-video'); return (await window.__lc.import('clipstems.js')).stemsIn(new Uint8Array(await (await fetch(v.src)).arrayBuffer())).length; }) === 0, 'o vídeo da tela não leva as faixas');
  await p.evaluate(() => { const v = document.querySelector('video.mc-video'); v.currentTime = 2; v.volume = .5; }); await sleep(500); const w2 = await heard(2500), wl2 = levels(w2.ch[1], w2.rate).map((v, i) => +(v / fl[i]).toFixed(2)), l2 = lag(tone(w2.ch[0], HZ[2], w2.rate), tone(w2.ch[2], HZ[2], w2.rate)); ok(Math.abs(wl2[0] - .25) < .08 && wl2[1] < .04 && Math.abs(wl2[2] - .5) < .1 && Math.abs(l2 - bias) <= 35, 'volume do player vale e, depois de pular, segue no tempo', { wl2, atraso: l2, gravado: bias });
  await p.evaluate(() => { window.__btn('Fechar').click(); document.querySelector('#clipspage')._close(); });

  // cortar: cópia ou no lugar
  const cut = (id, label) => p.evaluate(async (id, label) => { const L = await window.__lc.import('cliplocal.js'), keep = () => document.querySelector('.trkeep'), r = { antes: keep().hidden }, v = document.querySelector('video.trvid'); v.pause(); v.currentTime = 2.3; await new Promise(x => { v.onseeked = x; }); document.activeElement?.blur(); dispatchEvent(new KeyboardEvent('keydown', { key: 'i' })); r.depois = keep().hidden; [...keep().querySelectorAll('label')].find(l => l.textContent.startsWith(label)).click(); window.__btn('Salvar').click(); await window.__wait(() => !document.querySelector('.trimmer'), 60000); await new Promise(x => setTimeout(x, 400)); r.ids = (await L.listLocalClips()).map(c => c.id); return r; }, id, label);
  await open(id); const k1 = await cut(id, 'Salvar como cópia'), nid = k1.ids.find(x => x !== id), c2 = await get(id), cp = nid && await get(nid);
  ok(k1.antes && !k1.depois, 'a escolha só aparece quando há corte'); ok(c2.b64 === c0.b64 && c2.all === 2, 'cópia: o original continua igual'); ok(cp?.n === 3 && cp.mix?.game === 50 && cp.title === 'Três sons (corte)' && cp.secs < c0.secs, 'cópia: clipe novo, com as 3 faixas e os volumes', cp && { n: cp.n, mix: cp.mix, title: cp.title, secs: cp.secs });
  if (cp) checkOut((await out(nid, 'down')).baixado, base, [.5, 0, 1], 'cópia baixada');
  await open(id); await cut(id, 'Substituir'); const c3 = await get(id); ok(c3.all === 2 && c3.n === 3 && c3.b64 !== c0.b64 && c3.mix?.off?.[0] === 'me', 'substituir: o mesmo clipe, cortado, com as 3 faixas');

  // não deu para aplicar o volume: não sai nada com o som que a pessoa tirou
  const nope = await p.evaluate(async (id) => { const D = window.AudioDecoder; window.AudioDecoder = undefined; const L = await window.__lc.import('cliplocal.js'), M = await window.__lc.import('myclips.js'), c = await L.getLocalClip(id), was = URL.createObjectURL; let n = 0; URL.createObjectURL = (b) => { n++; return was.call(URL, b); }; await M.download(c); URL.createObjectURL = was; window.AudioDecoder = D; return { n, aviso: document.getElementById('toast')?.textContent }; }, id); ok(nope.n === 0 && /volume/.test(nope.aviso || ''), 'sem como aplicar o volume: avisa e não baixa', nope);
  // clipe antigo, de uma faixa só
  const old = await p.evaluate(async (id) => { const L = await window.__lc.import('cliplocal.js'), T = await window.__lc.import('clipstems.js'), c = await L.getLocalClip(id); return L.addLocalClip({ blob: await T.plainClip(c.blob), title: 'Antigo', secs: 5, streamerId: c.streamerId, who: 'alice', hasAudio: true }); }, id);
  ok((await open(old)).length === 0 && await p.evaluate(() => !document.querySelector('.trstems') && !!window.__btn('Assistir trecho')), 'clipe antigo: o editor abre como antes, sem o painel');
} catch (e) { console.log('ERRO', e); fails++; }
await browser.close(); srv.kill(); rmRetry(DATA); if (!process.env.KEEP) fs.rmSync(TMP, { recursive: true, force: true }); else console.log(TMP);
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
