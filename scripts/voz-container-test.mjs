// Voz e app em containers separados (deploy/servidor.sh): a voz (server/voz.js com VOZ_SOCK) e o app (server/index.js
// com LC_VOZ_SOCK) são processos independentes ligados por um socket (server/vozcanal.js), como os containers resenha-voz
// e resenha. Na sala: a Alice fala e transmite a tela com som, o Bruno está com a câmera ligada e assiste; com ffmpeg
// instalado, o bot de música toca. Mede, do lado de quem recebe, o maior intervalo sem som e de imagem parada em:
//   1) troca do container do app (o app encerra e um app novo sobe): a chamada, a transmissão, a câmera e a música
//      continuam sem ninguém sair da sala;
//   2) troca do container da voz (a voz encerra e uma voz nova sobe): o app fica de pé, reconecta à voz nova e cada
//      pessoa refaz só a mídia (SFU_RESET -> SFU_REJOIN), sem sair da sala; a transmissão e a câmera voltam sozinhas.
// Uso: BROWSER=/caminho/do/chrome node scripts/voz-container-test.mjs
import puppeteer from 'puppeteer-core';
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const WIN = process.platform === 'win32';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await sleep(200); } return false; };

const PORT = 3368, DIR = path.resolve('.testdata-vozcontainer'), MEDIA = path.join(DIR, 'media');
const SOCK = WIN ? '\\\\.\\pipe\\resenha-voz-teste-' + process.pid : path.join(DIR, 'voz', 'voz.sock');
fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(MEDIA, { recursive: true });
const WAV = path.join(DIR, 'fala.wav');
{
  const rate = 48000, n = rate * 4, pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) { const t = i / rate; pcm[i] = Math.round(0.4 * 32767 * Math.sin(2 * Math.PI * (220 + 30 * Math.sin(2 * Math.PI * 5 * t)) * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * t))); }
  const hd = Buffer.alloc(44); hd.write('RIFF', 0); hd.writeUInt32LE(36 + n * 2, 4); hd.write('WAVEfmt ', 8); hd.writeUInt32LE(16, 16); hd.writeUInt16LE(1, 20); hd.writeUInt16LE(1, 22);
  hd.writeUInt32LE(rate, 24); hd.writeUInt32LE(rate * 2, 28); hd.writeUInt16LE(2, 32); hd.writeUInt16LE(16, 34); hd.write('data', 36); hd.writeUInt32LE(n * 2, 40);
  fs.writeFileSync(WAV, Buffer.concat([hd, Buffer.from(pcm.buffer)]));
}
let MUSIC = false;
try { execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=120', '-ac', '2', '-c:a', 'libopus', '-b:a', '64k', path.join(MEDIA, 'Tom.webm')], { windowsHide: true, stdio: 'ignore' }); MUSIC = true; } catch { console.log('  (sem ffmpeg: sem o bot de música)'); }
const media = http.createServer((req, res) => { const f = path.join(MEDIA, decodeURIComponent(req.url.slice(1))); if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': 'audio/webm', 'content-length': fs.statSync(f).size }); fs.createReadStream(f).pipe(res); });
await new Promise(r => media.listen(0, '127.0.0.1', r));
const TOM = `http://127.0.0.1:${media.address().port}/Tom.webm`;

let log = '';
const procs = new Set();
const run = (file, env, tag) => { const p = spawn(process.execPath, [file], { windowsHide: true, env: { ...process.env, DATA_DIR: DIR, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); procs.add(p);
  p.stdout.on('data', (c) => { log += `[${tag}] ` + c; }); p.stderr.on('data', (c) => { log += `[${tag}] ` + c; }); p.on('exit', () => procs.delete(p)); return p; };
const stop = async (p) => { if (WIN) { try { execFileSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { } } else p.kill('SIGTERM'); await until(() => p.exitCode !== null || p.signalCode !== null, 15000); };
process.on('exit', () => { for (const p of procs) try { if (WIN) execFileSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); else p.kill('SIGKILL'); } catch { } });
const startVoz = () => run('server/voz.js', { VOZ_SOCK: SOCK, RTC_PORT: '41430', RTC_IPS: '127.0.0.1', RTC_NATIVE_PORTS: '41431-41433' }, 'voz');
const startApp = () => run('server/index.js', { LC_VOZ_SOCK: SOCK, PORT: String(PORT), HTTPS: '0', MUSIC_ALLOW_ANY: '1', YTDLP_REMOTE_EJS: '0', MUSIC_LYRICS: '0' }, 'app');
const BASE = `http://localhost:${PORT}`;
const up = () => fetch(BASE + '/api/server-info').then(r => r.ok, () => false);
let voz = startVoz(); await sleep(1500); let app = startApp();
if (!await until(up, 40000)) { console.log('servidor não subiu\n' + log); process.exit(1); }
ok(await until(() => /app conectado pelo socket/.test(log), 10000), 'o app conecta à voz pelo socket');
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => { const r = await api('', 'POST', '/register', { username: name, password: 'Teste.senha-123' }); const me = await api(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };

const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + WAV, '--autoplay-policy=no-user-gesture-required', '--no-sandbox'];
const bA = await puppeteer.launch({ executablePath: EXE, headless: 'new', args }), bB = await puppeteer.launch({ executablePath: EXE, headless: 'new', args });
try {
  const a = await reg('alice'), b = await reg('bruno');
  const g = await api(a.tok, 'POST', '/guilds', { name: 'T' }); await api(b.tok, 'POST', '/invites/' + (await api(a.tok, 'POST', `/guilds/${g.id}/invites`)).code);
  const open = async (br, tok) => { const p = await br.newPage(); await p.setViewport({ width: 1280, height: 800 });
    p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t;
      navigator.mediaDevices.getDisplayMedia = () => navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720, frameRate: 30 }, audio: true });
      const W = window.WebSocket; window.__left = []; window.__ws = 0;
      window.WebSocket = function (...x) { const s = new W(...x); window.__ws++; s.addEventListener('message', (e) => { try { const m = JSON.parse(e.data); if (m.t === 'VOICE_STATE' && m.d && !m.d.channel_id) window.__left.push(m.d); } catch { } }); return s; };
      window.WebSocket.prototype = W.prototype; Object.assign(window.WebSocket, { OPEN: 1, CLOSED: 3, CONNECTING: 0, CLOSING: 2 });
    }, tok);
    await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap', { timeout: 60000 }); return p; };
  const A = await open(bA, a.tok), B = await open(bB, b.tok);
  const vch = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(x => x.type === 2), g.id);
  for (const P of [A, B]) { await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, vch.id); await sleep(300);
    await P.evaluate(() => [...document.querySelectorAll('#stage .btn')].find(x => /Entrar/.test(x.textContent))?.click());
    await P.waitForFunction(() => window.__lc.voice?.sfu?.ready, { timeout: 20000 }); }
  await A.evaluate(() => window.__lc.voice.toggleScreen({ res: 720, fps: 30, audio: true, hint: 'motion' }));
  await B.evaluate(() => window.__lc.voice.toggleCam());
  const music = (P, op, extra) => P.evaluate(async (op, extra) => { try { return await (await window.__lc.import('music.js')).musicCmd(op, extra); } catch (e) { return { error: e.message }; } }, op, extra);
  const mstate = (P) => P.evaluate(async () => { const s = (await window.__lc.import('music.js')).musicState(); return s && JSON.parse(JSON.stringify(s)); });
  let bot = null;
  if (MUSIC) {
    const r = await music(A, 'play', { query: TOM }); ok(!r.error, 'o bot de música começa a tocar', r);
    await until(async () => { const s = await mstate(A); return s?.current && !s.loading && s.elapsed > 1000; }, 30000);
    bot = (await mstate(A))?.bot_id;
  }
  const sees = (P, uid) => P.evaluate((uid) => [...(window.__lc.voice.sfu?.consumers.values() || [])].filter(e => e.uid === uid).map(e => e.source).sort().join(','), uid);
  ok(await until(async () => /mic/.test(await sees(B, a.id)) && /screenaudio/.test(await sees(B, a.id)) && (!bot || /mic/.test(await sees(B, bot))), 30000), 'antes: o Bruno recebe a voz, a tela com som (e a música)', { alice: await sees(B, a.id) });
  ok(await until(async () => /cam/.test(await sees(A, b.id))), 'antes: a Alice vê a câmera do Bruno', await sees(A, b.id));
  await B.evaluate((aid) => window.__lc.voice.openStream(aid), a.id);

  const counters = (P, want) => P.evaluate(async (want) => {
    const out = {};
    for (const e of window.__lc.voice.sfu?.consumers.values() || []) {
      const k = want.find(([uid, src]) => uid === e.uid && src === e.source); if (!k || e.c.closed) continue;
      let v = 0; (await e.c.getStats()).forEach(x => { if (x.type === 'inbound-rtp') v += (x.kind === 'video' ? x.framesDecoded : x.bytesReceived) || 0; });
      out[k.join(':')] = e.c.id + '/' + v;
    }
    return out;
  }, want);
  const WANT_B = [[a.id, 'mic'], [a.id, 'screen'], [a.id, 'screenaudio'], ...(bot ? [[bot, 'mic']] : [])], WANT_A = [[b.id, 'cam']];
  const NAME = { [a.id + ':mic']: 'voz', [a.id + ':screen']: 'imagem da tela', [a.id + ':screenaudio']: 'som da tela', [b.id + ':cam']: 'imagem da câmera', ...(bot ? { [bot + ':mic']: 'música' } : {}) };
  const quadros = async () => +String((await counters(B, [[a.id, 'screen']]))[a.id + ':screen'] || '/0').split('/')[1];
  { const q0 = await quadros(); ok(await until(async () => await quadros() > q0 + 10, 15000), 'antes: a imagem da transmissão chega ao Bruno', await quadros()); }
  async function measure(label, action, settle) {
    const prog = {}; let stopS = false;
    const take = async (P, want) => { const c = await counters(P, want).catch(() => null); if (!c) return; const t = Date.now(); for (const [k, v] of Object.entries(c)) { const p = prog[k] ||= { last: v, at: t, gap: 0 }; if (v !== p.last) { p.gap = Math.max(p.gap, t - p.at); p.last = v; p.at = t; } } };
    const sampler = (async () => { while (!stopS) { await Promise.all([take(B, WANT_B), take(A, WANT_A)]); await sleep(100); } })();
    await sleep(1000); await action(); await settle(); await sleep(3000);
    stopS = true; await sampler;
    const t = Date.now(), res = {};
    for (const k of Object.keys(NAME)) { const p = prog[k]; res[NAME[k]] = p ? Math.max(p.gap, t - p.at) : null; }
    console.log(`  medida (${label}), maior intervalo sem chegar nada, ms:`, JSON.stringify(res));
    return res;
  }
  const still = async (label) => {
    const st = await A.evaluate(() => ({ cid: window.__lc.voice.channelId, screen: !!window.__lc.voice.screen }));
    ok(st.cid === vch.id && st.screen, `${label}: a Alice continua na sala, transmitindo (sem clicar de novo)`, st);
    ok(await B.evaluate(() => !!window.__lc.voice.cam), `${label}: a câmera do Bruno continua ligada`);
    ok(await until(async () => /screen/.test(await sees(B, a.id)) && /screenaudio/.test(await sees(B, a.id)), 15000), `${label}: o Bruno continua vendo e ouvindo a transmissão`, await sees(B, a.id));
    const left = await B.evaluate(() => window.__left.length) + await A.evaluate(() => window.__left.length);
    ok(left === 0, `${label}: ninguém viu ninguém sair da sala (nem o bot)`, left);
  };

  // 1) troca do container do app
  const wsA = await A.evaluate(() => window.__ws);
  const m1 = await measure('troca do app', async () => { await stop(app); app = startApp(); }, async () => {
    ok(await until(up, 40000), 'troca do app: o app novo subiu');
    await until(() => A.evaluate((n) => window.__ws > n && (window.__lc.voice.capHist || []).some(e => /retomada/.test(e.msg || '')), wsA), 30000);
    if (bot) await until(async () => { const s = await mstate(B); return s?.current && !s.loading; }, 20000);
  });
  ok(m1['voz'] < 1500 && m1['som da tela'] < 1500, 'troca do app: a voz e o som da transmissão não pararam (< 1,5 s)', m1);
  ok(m1['imagem da tela'] < 1500 && m1['imagem da câmera'] < 1500, 'troca do app: imagem da tela e da câmera parada < 1,5 s', m1);
  if (bot) ok(m1['música'] < 12000, 'troca do app: a música volta sozinha', m1['música']);
  await still('troca do app');

  // 2) troca do container da voz: o app reconecta à voz nova e cada um refaz só a mídia
  const m2 = await measure('troca da voz', async () => { await stop(voz); voz = startVoz(); }, async () => {
    ok(await until(() => /conectado a um processo da voz novo/.test(log), 30000), 'troca da voz: o app reconectou à voz nova');
    await until(async () => /screen/.test(await sees(B, a.id)) && /cam/.test(await sees(A, b.id)), 30000);
    if (bot) await until(async () => /mic/.test(await sees(B, bot)), 20000);
  });
  ok(Object.values(m2).every(v => v !== null && v < 15000), 'troca da voz: tudo volta sozinho (< 15 s)', m2);
  await still('troca da voz');
  ok(await until(async () => await quadros() > 0, 10000), 'troca da voz: a imagem da transmissão chega de novo');
} catch (e) { console.log('  EXCEÇÃO', e.message); fails++; }
finally { await bA.close(); await bB.close(); for (const p of [...procs]) await stop(p); media.close(); }
if (fails) console.log('\n--- log ---\n' + log.slice(-5000));
console.log(fails ? `\n${fails} FALHA(S)` : '\nVOZ E APP EM CONTAINERS SEPARADOS OK'); process.exit(fails ? 1 : 0);
