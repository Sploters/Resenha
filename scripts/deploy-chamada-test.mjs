// Deploy com a chamada cheia de coisa aberta (regra do usuário: nenhuma atualização derruba chamada nem transmissão).
// Na sala: a Alice fala e transmite a tela COM som, o Bruno está com a câmera ligada e o bot de música toca um tom de
// 440 Hz. Mede, do lado de quem recebe, o maior intervalo sem voz, sem som da transmissão, sem música e o maior tempo
// de imagem parada (quadros decodificados da tela e da câmera), em cada tipo de deploy:
//   1) só a interface (public/): o servidor avisa a versão nova (UI_VERSION) e a página NÃO recarrega no meio da chamada;
//   2) reinício só do app (server/, SIGUSR2 no server/voz.js, ~2 s): a chamada, a transmissão e a câmera continuam;
//      o bot de música continua a MESMA faixa do ponto em que estava (server/music.js saveAll/resumeAll), sem sair da sala.
// Falha se alguém sair da sala, se a transmissão ou a câmera cair, ou se a imagem ficar parada / o som sumir demais.
// Só Linux (sinais SIGUSR2/SIGHUP e pgrep). Uso: BROWSER=/caminho/do/chrome node scripts/deploy-chamada-test.mjs
import puppeteer from 'puppeteer-core';
import { tela as telaDe } from './palco-tela.mjs';
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
if (process.platform === 'win32') { console.log('só Linux (sinais do deploy): pulado'); process.exit(0); }
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await sleep(200); } return false; };

const PORT = 3367, DIR = path.resolve('.testdata-deploychamada'), MEDIA = path.join(DIR, 'media');
fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(MEDIA, { recursive: true });
// microfone falso com "fala" contínua (o bipe padrão é filtrado como ruído)
const WAV = path.join(DIR, 'fala.wav');
{
  const rate = 48000, n = rate * 4, pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) { const t = i / rate; pcm[i] = Math.round(0.4 * 32767 * Math.sin(2 * Math.PI * (220 + 30 * Math.sin(2 * Math.PI * 5 * t)) * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * t))); }
  const hd = Buffer.alloc(44); hd.write('RIFF', 0); hd.writeUInt32LE(36 + n * 2, 4); hd.write('WAVEfmt ', 8); hd.writeUInt32LE(16, 16); hd.writeUInt16LE(1, 20); hd.writeUInt16LE(1, 22);
  hd.writeUInt32LE(rate, 24); hd.writeUInt32LE(rate * 2, 28); hd.writeUInt16LE(2, 32); hd.writeUInt16LE(16, 34); hd.write('data', 36); hd.writeUInt32LE(n * 2, 40);
  fs.writeFileSync(WAV, Buffer.concat([hd, Buffer.from(pcm.buffer)]));
}
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=120', '-ac', '2', '-c:a', 'libopus', '-b:a', '64k', path.join(MEDIA, 'Tom.webm')], { windowsHide: true });
const media = http.createServer((req, res) => { const f = path.join(MEDIA, decodeURIComponent(req.url.slice(1))); if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': 'audio/webm', 'content-length': fs.statSync(f).size }); fs.createReadStream(f).pipe(res); });
await new Promise(r => media.listen(0, '127.0.0.1', r));
const TOM = `http://127.0.0.1:${media.address().port}/Tom.webm`;

const voz = spawn(process.execPath, ['server/voz.js'], { windowsHide: true, env: { ...process.env, PORT: String(PORT), HTTPS: '0', DATA_DIR: DIR, RTC_PORT: '41420', RTC_IPS: '127.0.0.1', MUSIC_ALLOW_ANY: '1', YTDLP_REMOTE_EJS: '0', MUSIC_LYRICS: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; voz.stdout.on('data', (c) => { log += c; }); voz.stderr.on('data', (c) => { log += c; });
process.on('exit', () => { try { voz.kill('SIGKILL'); } catch { } });
const BASE = `http://localhost:${PORT}`;
const up = () => fetch(BASE + '/api/server-info').then(r => r.ok, () => false);
const appPid = () => { try { return +execFileSync('pgrep', ['-P', String(voz.pid), '-f', 'server/index.js'], { windowsHide: true }).toString().trim().split('\n')[0] || 0; } catch { return 0; } };
if (!await until(up, 30000)) { console.log('servidor não subiu\n' + log); process.exit(1); }
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => { const r = await api('', 'POST', '/register', { username: name, password: 'Teste.senha-123' }); const me = await api(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };

const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + WAV, '--autoplay-policy=no-user-gesture-required', '--no-sandbox'];
const bA = await puppeteer.launch({ executablePath: EXE, headless: 'new', args }), bB = await puppeteer.launch({ executablePath: EXE, headless: 'new', args });
const medidas = [];
try {
  const a = await reg('alice'), b = await reg('bruno');
  const g = await api(a.tok, 'POST', '/guilds', { name: 'T' }); await api(b.tok, 'POST', '/invites/' + (await api(a.tok, 'POST', `/guilds/${g.id}/invites`)).code);
  const open = async (br, tok) => { const p = await br.newPage(); await p.setViewport({ width: 1280, height: 800 });
    p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; window.__marca = Math.random(); // some se a página recarregar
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
  const tPlay = Date.now(), r = await music(A, 'play', { query: TOM });
  ok(!r.error, 'o bot de música começa a tocar', r);
  await until(async () => { const s = await mstate(A); return s?.current && !s.loading && s.elapsed > 1000; }, 30000);
  const bot = (await mstate(A))?.bot_id;
  const sees = (P, uid) => P.evaluate((uid) => [...(window.__lc.voice.sfu?.consumers.values() || [])].filter(e => e.uid === uid).map(e => e.source).sort().join(','), uid);
  ok(await until(async () => /mic/.test(await sees(B, a.id)) && /screen,/.test(await sees(B, a.id) + ',') && /screenaudio/.test(await sees(B, a.id)) && /mic/.test(await sees(B, bot)), 30000), 'antes: o Bruno recebe a voz, a tela com som da Alice e a música', { alice: await sees(B, a.id), bot: await sees(B, bot) });
  ok(await until(async () => /cam/.test(await sees(A, b.id))), 'antes: a Alice vê a câmera do Bruno', await sees(A, b.id));
  await B.evaluate((aid) => window.__lc.voice.openStream(aid), a.id); // o Bruno clica para assistir a transmissão

  // contadores de cada mídia recebida (por consumidor): áudio = bytes, vídeo = quadros decodificados
  const counters = (P, want) => P.evaluate(async (want) => {
    const out = {};
    for (const e of window.__lc.voice.sfu?.consumers.values() || []) {
      const k = want.find(([uid, src]) => uid === e.uid && src === e.source); if (!k || e.c.closed) continue;
      let v = 0; (await e.c.getStats()).forEach(x => { if (x.type === 'inbound-rtp') v += (x.kind === 'video' ? x.framesDecoded : x.bytesReceived) || 0; });
      out[k.join(':')] = e.c.id + '/' + v;
    }
    return out;
  }, want);
  const WANT_B = [[a.id, 'mic'], [a.id, 'screen'], [a.id, 'screenaudio'], [bot, 'mic']], WANT_A = [[b.id, 'cam']];
  const quadros = async () => +String((await counters(B, [[a.id, 'screen']]))[a.id + ':screen'] || '/0').split('/')[1];
  { const q0 = await quadros(); ok(await until(async () => await quadros() > q0 + 10, 15000), 'antes: a imagem da transmissão chega ao Bruno', await quadros()); }
  // o que o Bruno VÊ no palco: a transmissão com imagem (nem preta, nem "conectando") e a imagem parada de verdade
  const tela = (op) => telaDe(B, a.id, op);
  await tela(); ok(await until(async () => { await tela('reset'); await sleep(600); const x = await tela(); return !x.miss && x.base > 0; }, 15000), 'antes: a transmissão aparece no palco do Bruno', await tela());
  const NAME = { [a.id + ':mic']: 'voz', [a.id + ':screen']: 'imagem da tela', [a.id + ':screenaudio']: 'som da tela', [bot + ':mic']: 'música', [b.id + ':cam']: 'imagem da câmera' };
  // durante a ação: amostra a cada 100 ms e devolve, por mídia, o maior intervalo sem nada novo chegar
  async function measure(label, action, settle) {
    const prog = {}; let stop = false; await tela('reset');
    const take = async (P, want) => { const c = await counters(P, want).catch(() => null); if (!c) return; const t = Date.now(); for (const [k, v] of Object.entries(c)) { const p = prog[k] ||= { last: v, at: t, gap: 0 }; if (v !== p.last) { p.gap = Math.max(p.gap, t - p.at); p.last = v; p.at = t; } } };
    const sampler = (async () => { while (!stop) { await Promise.all([take(B, WANT_B), take(A, WANT_A)]); await sleep(100); } })();
    await sleep(1000); await action(); await settle(); await sleep(3000);
    stop = true; await sampler;
    const t = Date.now(), res = {};
    for (const k of Object.keys(NAME)) { const p = prog[k]; res[NAME[k]] = p ? Math.max(p.gap, t - p.at) : null; }
    console.log(`  medida (${label}), maior intervalo sem chegar nada, ms:`, JSON.stringify(res)); medidas.push([label, res]);
    const vis = await tela();
    console.log(`  medida na tela (${label}): imagem parada máx. ${vis.gap} ms; amostras sem imagem/pretas: ${vis.miss}/${vis.dark}; <video> trocados: ${vis.els}`);
    Object.defineProperty(res, 'vis', { value: vis }); // fora do Object.values das contas acima
    return res;
  }
  const still = async (label) => {
    const st = await A.evaluate(() => ({ cid: window.__lc.voice.channelId, screen: !!window.__lc.voice.screen }));
    ok(st.cid === vch.id && st.screen, `${label}: a Alice continua na sala, transmitindo (sem clicar de novo)`, st);
    ok(await B.evaluate(() => !!window.__lc.voice.cam), `${label}: a câmera do Bruno continua ligada`);
    ok(/screen/.test(await sees(B, a.id)) && /screenaudio/.test(await sees(B, a.id)), `${label}: o Bruno continua vendo e ouvindo a transmissão`, await sees(B, a.id));
    const left = await B.evaluate(() => window.__left.length) + await A.evaluate(() => window.__left.length);
    ok(left === 0, `${label}: ninguém viu ninguém sair da sala (nem o bot)`, left);
  };

  // 1) só a interface: a versão nova chega e a página espera a chamada acabar para recarregar
  const marks = await Promise.all([A, B].map(P => P.evaluate(() => window.__marca)));
  const m1 = await measure('só interface', async () => { for (const P of [A, B]) await P.evaluate(() => window.__lc.onEvent('UI_VERSION', { v: 'versao-nova-teste' })); }, () => sleep(4000));
  ok((await Promise.all([A, B].map(P => P.evaluate(() => window.__marca)))).every((x, i) => x === marks[i]), 'só interface: nenhuma página recarregou no meio da chamada');
  ok(Object.values(m1).every(v => v !== null && v < 1500), 'só interface: nada parou (imagem e som)', m1);
  ok(!m1.vis.miss && !m1.vis.dark && m1.vis.gap < 1500, 'só interface: no palco, a transmissão nunca sumiu nem ficou preta', m1.vis);
  await still('só interface');

  // 2) reinício só do app pelo deploy (SIGUSR2)
  const before = await mstate(A), wsA = await A.evaluate(() => window.__ws), pid0 = appPid();
  const m2 = await measure('reinício do app', () => voz.kill('SIGUSR2'), async () => {
    ok(await until(async () => appPid() && appPid() !== pid0 && await up(), 30000), 'reinício do app: o app voltou');
    await until(() => A.evaluate((n) => window.__ws > n && (window.__lc.voice.capHist || []).some(e => /retomada/.test(e.msg || '')), wsA), 30000);
    await until(async () => { const s = await mstate(B); return s?.current && !s.loading && s.elapsed > 0; }, 20000);
  });
  ok(m2['voz'] < 1500 && m2['som da tela'] < 1500, 'reinício do app: a voz e o som da transmissão não pararam (< 1,5 s)', m2);
  ok(m2['imagem da tela'] < 1500 && m2['imagem da câmera'] < 1500, 'reinício do app: imagem da tela e da câmera parada < 1,5 s', m2);
  ok(!m2.vis.miss && !m2.vis.dark && m2.vis.gap < 1500, 'reinício do app: no palco, a transmissão nunca sumiu nem ficou preta (imagem parada < 1,5 s)', m2.vis);
  ok(m2['música'] !== null && m2['música'] < 10000, 'reinício do app: a música volta sozinha (< 10 s sem som)', m2['música']);
  const after = await mstate(B);
  ok(after?.bot_id === bot && after?.current?.title === before?.current?.title, 'reinício do app: o mesmo bot continua a mesma faixa', { antes: before?.current?.title, depois: after?.current?.title });
  ok(after.elapsed >= Math.max(before.elapsed, 3000) && after.elapsed <= Date.now() - tPlay + 1000, 'reinício do app: a faixa continua do ponto em que estava (não volta ao começo)', { antes: before.elapsed, depois: after.elapsed, desde_o_play: Date.now() - tPlay });
  await still('reinício do app');
  ok(/retomou|continuou/.test(log), 'log: o bot de música continuou depois do reinício');
} catch (e) { console.log('  EXCEÇÃO', e.message); fails++; }
finally { await bA.close(); await bB.close(); try { voz.kill('SIGKILL'); } catch { } media.close(); }
if (fails) console.log('\n--- log ---\n' + log.slice(-4000));
console.log(fails ? `\n${fails} FALHA(S)` : '\nDEPLOY SEM DERRUBAR NADA OK'); process.exit(fails ? 1 : 0);
