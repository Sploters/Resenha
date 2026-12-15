// Voz e app em containers separados (deploy/servidor.sh): a voz (server/voz.js com VOZ_SOCK) e o app (server/index.js
// com LC_VOZ_SOCK) são processos independentes ligados por um socket (server/vozcanal.js), como os containers resenha-voz
// e resenha. Na sala: a Alice fala e transmite a tela com som, o Bruno está com a câmera ligada e assiste; com ffmpeg
// instalado, o bot de música toca. Mede, do lado de quem recebe, o maior intervalo sem som e de imagem parada em:
//   1) troca do container do app (o app encerra e um app novo sobe): a chamada, a transmissão, a câmera e a música
//      continuam sem ninguém sair da sala;
//   2) troca azul-verde da voz (deploy/servidor.sh trocar_voz): a voz nova sobe ao lado, com outras portas e outro socket,
//      e vira a atual (arquivo 'atual'); o app passa a sala para ela e cada app liga a mídia na nova antes de soltar a
//      velha. Com a Carla assistindo também: ninguém sai, a transmissão nunca some (nem tela preta) e o som corta < 1 s;
//      a velha esvazia (estado.json) e sai sem mexer em nada;
//   3) queda da voz (a voz encerra e volta no mesmo socket): o app fica de pé, reconecta à voz nova e cada pessoa refaz
//      só a mídia (SFU_RESET -> SFU_REJOIN), sem sair da sala; a transmissão e a câmera voltam sozinhas.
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
const CTRL = path.join(DIR, 'voz'); // 'atual' e estado.json (no Windows os sockets são named pipes, fora desta pasta)
const sockOf = (c) => WIN ? '\\\\.\\pipe\\rvt-' + process.pid + '-' + c + '.sock' : path.join(CTRL, c === 'a' ? 'voz.sock' : 'voz-' + c + '.sock');
const SOCK = sockOf('a');
fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(MEDIA, { recursive: true }); fs.mkdirSync(CTRL, { recursive: true });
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
// cada cor com as próprias portas (como resenha-voz e resenha-voz-b no servidor)
const startVoz = (c = 'a') => { const o = c === 'a' ? 0 : 20; return run('server/voz.js', { VOZ_SOCK: sockOf(c), RTC_PORT: String(41430 + o), RTC_IPS: '127.0.0.1', RTC_NATIVE_PORTS: `${41431 + o}-${41433 + o}`, RTC_EXTRA_PORT: String(41434 + o), RTC_IP6_PORT: String(41435 + o), RTC_LAN_PORT: String(41436 + o) }, 'voz-' + c); };
const startApp = () => run('server/index.js', { LC_VOZ_SOCK: SOCK, LC_VOZ_DIR: CTRL, PORT: String(PORT), HTTPS: '0', MUSIC_ALLOW_ANY: '1', YTDLP_REMOTE_EJS: '0', MUSIC_LYRICS: '0' }, 'app');
const BASE = `http://localhost:${PORT}`;
const up = () => fetch(BASE + '/api/server-info').then(r => r.ok, () => false);
let voz = startVoz(); await sleep(1500); let app = startApp();
if (!await until(up, 40000)) { console.log('servidor não subiu\n' + log); process.exit(1); }
ok(await until(() => /app conectado pelo socket/.test(log), 10000), 'o app conecta à voz pelo socket');
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => { const r = await api('', 'POST', '/register', { username: name, password: 'Teste.senha-123' }); const me = await api(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };

const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + WAV, '--autoplay-policy=no-user-gesture-required', '--no-sandbox'];
const bA = await puppeteer.launch({ executablePath: EXE, headless: 'new', args }), bB = await puppeteer.launch({ executablePath: EXE, headless: 'new', args }), bC = await puppeteer.launch({ executablePath: EXE, headless: 'new', args });
let vozB = null;
try {
  const a = await reg('alice'), b = await reg('bruno'), c = await reg('carla');
  const g = await api(a.tok, 'POST', '/guilds', { name: 'T' });
  for (const u of [b, c]) await api(u.tok, 'POST', '/invites/' + (await api(a.tok, 'POST', `/guilds/${g.id}/invites`)).code);
  const open = async (br, tok) => { const p = await br.newPage(); await p.setViewport({ width: 1280, height: 800 });
    p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t;
      navigator.mediaDevices.getDisplayMedia = () => navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720, frameRate: 30 }, audio: true });
      const W = window.WebSocket; window.__left = []; window.__ws = 0;
      window.WebSocket = function (...x) { const s = new W(...x); window.__ws++; s.addEventListener('message', (e) => { try { const m = JSON.parse(e.data); if (m.t === 'VOICE_STATE' && m.d && !m.d.channel_id) window.__left.push(m.d); } catch { } }); return s; };
      window.WebSocket.prototype = W.prototype; Object.assign(window.WebSocket, { OPEN: 1, CLOSED: 3, CONNECTING: 0, CLOSING: 2 });
    }, tok);
    await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap', { timeout: 60000 }); return p; };
  const A = await open(bA, a.tok), B = await open(bB, b.tok), C = await open(bC, c.tok);
  const vch = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(x => x.type === 2), g.id);
  for (const P of [A, B, C]) { await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, vch.id); await sleep(300);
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
  // o que chega a cada um: os consumers que estão na tela/no som (na troca de voz, os da nova já no lugar dos da velha)
  const sees = (P, uid) => P.evaluate((uid) => [...new Set([window.__lc.voice.sfu, window.__lc.voice._mig?.sfu].filter(Boolean).flatMap(s => [...s.consumers.values()]).filter(e => e.shown && !e.c.closed).filter(e => e.uid === uid).map(e => e.source))].sort().join(','), uid);
  ok(await until(async () => /mic/.test(await sees(B, a.id)) && /screenaudio/.test(await sees(B, a.id)) && (!bot || /mic/.test(await sees(B, bot))), 30000), 'antes: o Bruno recebe a voz, a tela com som (e a música)', { alice: await sees(B, a.id) });
  ok(await until(async () => /cam/.test(await sees(A, b.id))), 'antes: a Alice vê a câmera do Bruno', await sees(A, b.id));
  for (const P of [B, C]) await P.evaluate((aid) => window.__lc.voice.openStream(aid), a.id);

  const counters = (P, want) => P.evaluate(async (want) => {
    const out = {};
    for (const e of [window.__lc.voice.sfu, window.__lc.voice._mig?.sfu].filter(Boolean).flatMap(s => [...s.consumers.values()]).filter(e => e.shown && !e.c.closed)) {
      const k = want.find(([uid, src]) => uid === e.uid && src === e.source); if (!k) continue;
      let v = 0; (await e.c.getStats()).forEach(x => { if (x.type === 'inbound-rtp') v += (x.kind === 'video' ? x.framesDecoded : x.bytesReceived) || 0; });
      out[k.join(':')] = (out[k.join(':')] || '') + e.c.id + '/' + v + ' ';
    }
    return out;
  }, want);
  // a transmissão some da tela de quem assiste? (sem vídeo vivo = tela preta / "transmissão encerrada")
  const hasScreen = (P) => P.evaluate((aid) => { const t = window.__lc.voice.peers.get(aid)?.streams?.screen?.getVideoTracks()[0]; return !!t && t.readyState === 'live'; }, a.id);
  // o que quem assiste VÊ no palco: o <video> da transmissão com imagem (nem preto, nem "conectando") e o maior intervalo
  // entre quadros desenhados na tela (requestVideoFrameCallback) = imagem parada de verdade
  const tela = (P, op) => P.evaluate(([aid, op]) => {
    let W = window.__vw;
    if (!W) {
      W = window.__vw = { el: null, last: 0 }; const cv = document.createElement('canvas'); cv.width = 32; cv.height = 18; const g = cv.getContext('2d', { willReadFrequently: true });
      const lum = (el) => { g.drawImage(el, 0, 0, 32, 18); const d = g.getImageData(0, 0, 32, 18).data; let x = 0; for (let i = 0; i < d.length; i += 4) x += d[i] + d[i + 1] + d[i + 2]; return x / (d.length / 4) / 3; };
      const frames = (el) => { const f = () => { if (W.el !== el) return; const t = performance.now(); if (W.last) W.gap = Math.max(W.gap, t - W.last); W.last = t; el.requestVideoFrameCallback(f); }; el.requestVideoFrameCallback(f); };
      W.reset = () => Object.assign(W, { gap: 0, last: performance.now(), miss: 0, dark: 0, els: 0, n: 0 }); W.reset();
      setInterval(() => {
        const el = document.querySelector('#stage .tile[data-key="s:' + aid + '"] video'); W.n++;
        if (el !== W.el) { W.el = el; if (el) { W.els++; frames(el); } }
        if (!el || !el.isConnected || el.classList.contains('nofr') || el.readyState < 2 || !el.videoWidth) { W.miss++; return; }
        const l = lum(el); if (!W.base) W.base = l; else if (W.base > 8 && l < W.base * 0.35) W.dark++;
      }, 50);
    }
    if (op === 'reset') W.reset();
    return { gap: Math.round(W.gap), miss: W.miss, dark: W.dark, els: W.els, n: W.n, base: Math.round(W.base || 0) };
  }, [a.id, op]);
  for (const P of [B, C]) await tela(P);
  ok(await until(async () => { const r = await Promise.all([B, C].map(P => tela(P, 'reset'))); await sleep(600); return (await Promise.all([B, C].map(P => tela(P)))).every(x => !x.miss && x.base > 0); }, 15000), 'antes: a transmissão aparece no palco do Bruno e da Carla', await Promise.all([B, C].map(P => tela(P))));
  const VIEWS = [{ P: B, tag: 'B', want: [[a.id, 'mic'], [a.id, 'screen'], [a.id, 'screenaudio'], ...(bot ? [[bot, 'mic']] : [])] }, { P: A, tag: 'A', want: [[b.id, 'cam']] }, { P: C, tag: 'C', want: [[a.id, 'screen'], [a.id, 'screenaudio']] }];
  const NAME = { [`B|${a.id}:mic`]: 'voz', [`B|${a.id}:screen`]: 'imagem da tela', [`B|${a.id}:screenaudio`]: 'som da tela', [`A|${b.id}:cam`]: 'imagem da câmera', [`C|${a.id}:screen`]: 'imagem da tela (2º espectador)', [`C|${a.id}:screenaudio`]: 'som da tela (2º espectador)', ...(bot ? { [`B|${bot}:mic`]: 'música' } : {}) };
  const quadros = async (P = B) => +String((await counters(P, [[a.id, 'screen']]))[a.id + ':screen'] || '/0').trim().split(' ').pop().split('/')[1];
  { const q0 = await quadros(); ok(await until(async () => await quadros() > q0 + 10, 15000), 'antes: a imagem da transmissão chega ao Bruno', await quadros()); }
  async function measure(label, action, settle) {
    const prog = {}, gone = { B: 0, C: 0 }; let stopS = false;
    await Promise.all([B, C].map(P => tela(P, 'reset')));
    const take = async ({ P, tag, want }) => { const c = await counters(P, want).catch(() => null); if (!c) return; const t = Date.now(); for (const [k0, v] of Object.entries(c)) { const k = tag + '|' + k0, p = prog[k] ||= { last: v, at: t, gap: 0 }; if (v !== p.last) { p.gap = Math.max(p.gap, t - p.at); p.last = v; p.at = t; } } };
    const sampler = (async () => { while (!stopS) { await Promise.all([...VIEWS.map(take), ...[['B', B], ['C', C]].map(async ([k, P]) => { if (!await hasScreen(P).catch(() => true)) gone[k]++; })]); await sleep(100); } })();
    await sleep(1000); await action(); await settle(); await sleep(3000);
    stopS = true; await sampler;
    const vis = Object.fromEntries(await Promise.all([['B', B], ['C', C]].map(async ([k, P]) => [k, await tela(P)])));
    const t = Date.now(), res = {};
    for (const k of Object.keys(NAME)) { const p = prog[k]; res[NAME[k]] = p ? Math.max(p.gap, t - p.at) : null; }
    console.log(`  medida (${label}), maior intervalo sem chegar nada, ms:`, JSON.stringify(res), 'amostras sem a transmissão:', JSON.stringify(gone));
    console.log(`  na tela (${label}): imagem parada máx. Bruno ${vis.B.gap} ms, Carla ${vis.C.gap} ms; amostras sem imagem/pretas: Bruno ${vis.B.miss}/${vis.B.dark}, Carla ${vis.C.miss}/${vis.C.dark}; <video> trocados: ${vis.B.els}/${vis.C.els}`);
    console.log(`::notice title=Medidas voz-container (${label})::voz ${res.voz} ms, som da tela ${res['som da tela']} ms, câmera ${res['imagem da câmera']} ms, imagem parada na tela ${Math.max(vis.B.gap, vis.C.gap)} ms, tela preta/sumida ${vis.B.miss + vis.B.dark + vis.C.miss + vis.C.dark} amostras`);
    return { ...res, gone, vis };
  }
  const still = async (label) => {
    const st = await A.evaluate(() => ({ cid: window.__lc.voice.channelId, screen: !!window.__lc.voice.screen }));
    ok(st.cid === vch.id && st.screen, `${label}: a Alice continua na sala, transmitindo (sem clicar de novo)`, st);
    ok(await B.evaluate(() => !!window.__lc.voice.cam), `${label}: a câmera do Bruno continua ligada`);
    for (const [n, P] of [['o Bruno', B], ['a Carla', C]]) ok(await until(async () => /screen/.test(await sees(P, a.id)) && /screenaudio/.test(await sees(P, a.id)), 15000), `${label}: ${n} continua vendo e ouvindo a transmissão`, await sees(P, a.id));
    const left = (await Promise.all([A, B, C].map(P => P.evaluate(() => window.__left.length)))).reduce((x, y) => x + y, 0);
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
  ok(m1.gone.B === 0 && m1.gone.C === 0, 'troca do app: a transmissão não sumiu da tela de quem assiste', m1.gone);
  ok(['B', 'C'].every(k => !m1.vis[k].miss && !m1.vis[k].dark && m1.vis[k].gap < 1500), 'troca do app: no palco, imagem parada < 1,5 s e nunca preta', m1.vis);
  if (bot) ok(m1['música'] < 12000, 'troca do app: a música volta sozinha', m1['música']);
  await still('troca do app');

  // 2) troca azul-verde: a voz nova (b) sobe ao lado e vira a atual; a sala passa para ela sem cair
  const nomeA = path.basename(sockOf('a')), nomeB = path.basename(sockOf('b'));
  vozB = startVoz('b');
  ok(await until(() => /\[voz-b\][^\n]*esperando o app/.test(log), 20000), 'azul-verde: a voz nova subiu ao lado da atual');
  const vOf = (P) => P.evaluate(() => window.__lc.voice.sfu?.v ?? null);
  const m2 = await measure('troca azul-verde da voz', async () => { fs.writeFileSync(path.join(CTRL, 'atual'), nomeB + '\n'); }, async () => {
    ok(await until(() => /passou para/.test(log), 40000), 'azul-verde: o app passou a sala para a voz nova', log.match(/Voz: sala.*/)?.[0]);
    ok(await until(async () => (await Promise.all([A, B, C].map(vOf))).every(v => v === nomeB), 20000), 'azul-verde: os três apps estão na voz nova', await Promise.all([A, B, C].map(vOf)));
    if (bot) await until(async () => /mic/.test(await sees(B, bot)), 20000);
  });
  console.log('  ' + (log.match(/Voz: sala .*passou para.*/)?.[0] || ''));
  ok(/passou para \S+ em [\d.]+ s \(3 sem cair\)/.test(log), 'azul-verde: os três mudaram sem refazer a mídia', log.match(/Voz: sala .*passou para.*/)?.[0]);
  ok(m2['voz'] < 1000 && m2['som da tela'] < 1000 && m2['som da tela (2º espectador)'] < 1000, 'azul-verde: corte de som < 1 s (voz e som da transmissão)', m2);
  ok(m2['imagem da tela'] < 1000 && m2['imagem da tela (2º espectador)'] < 1000 && m2['imagem da câmera'] < 1000, 'azul-verde: imagem parada < 1 s (tela, para os dois espectadores, e câmera)', m2);
  ok(m2.gone.B === 0 && m2.gone.C === 0, 'azul-verde: a transmissão nunca sumiu da tela de quem assiste (sem tela preta nem "encerrada")', m2.gone);
  ok(['B', 'C'].every(k => !m2.vis[k].miss && !m2.vis[k].dark && m2.vis[k].gap < 1000), 'azul-verde: no palco, imagem parada < 1 s e nunca preta (Bruno e Carla)', m2.vis);
  if (bot) ok(m2['música'] < 1500, 'azul-verde: a música não parou', m2['música']);
  await still('azul-verde');
  ok(await until(() => { try { const e = JSON.parse(fs.readFileSync(path.join(CTRL, 'estado.json'), 'utf8')); return e.atual === nomeB && !(e.vozes[nomeA]?.salas > 0); } catch { return false; } }, 30000), 'azul-verde: a voz velha esvaziou (estado.json para o deploy)', fs.existsSync(path.join(CTRL, 'estado.json')) && fs.readFileSync(path.join(CTRL, 'estado.json'), 'utf8'));
  const m2b = await measure('saída da voz velha', async () => { await stop(voz); }, async () => { });
  ok(Object.values(m2b).every(v => typeof v === 'object' || v === null || v < 1000), 'azul-verde: a voz velha sai sem mexer em nada', m2b);
  ok(m2b.gone.B === 0 && m2b.gone.C === 0 && ['B', 'C'].every(k => !m2b.vis[k].miss && !m2b.vis[k].dark && m2b.vis[k].gap < 1000), 'azul-verde: a transmissão continua na tela depois de a velha sair', m2b);

  // 3) queda da voz (a atual encerra e volta no mesmo socket): o app reconecta e cada um refaz só a mídia
  const m3 = await measure('queda da voz', async () => { await stop(vozB); vozB = startVoz('b'); }, async () => {
    ok(await until(() => /conectado a um processo da voz novo/.test(log), 30000), 'queda da voz: o app reconectou à voz nova');
    await until(async () => /screen/.test(await sees(B, a.id)) && /cam/.test(await sees(A, b.id)), 30000);
    if (bot) await until(async () => /mic/.test(await sees(B, bot)), 20000);
  });
  ok(Object.entries(m3).every(([k, v]) => k === 'gone' || k === 'vis' || (v !== null && v < 15000)), 'queda da voz: tudo volta sozinho (< 15 s)', m3);
  await still('queda da voz');
  ok(await until(async () => await quadros() > 0, 10000), 'queda da voz: a imagem da transmissão chega de novo');
} catch (e) { console.log('  EXCEÇÃO', e.message); fails++; }
finally { await bA.close(); await bB.close(); await bC.close(); for (const p of [...procs]) await stop(p); media.close(); }
if (fails) console.log('\n--- log ---\n' + log.slice(-6000));
console.log(fails ? `\n${fails} FALHA(S)` : '\nVOZ E APP EM CONTAINERS SEPARADOS OK'); process.exit(fails ? 1 : 0);
