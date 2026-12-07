// Programa nativo pelo furo no CGNAT (server/punch.js openNative + operação native_punch + public/voice.js startNative +
// native/lc-stream/src/furo.rs), de ponta a ponta com o programa de verdade (versão Linux: ffmpeg no lugar da captura).
// O servidor tem o furo ligado com um STUN de mentira local, então o furo e o SFU têm o mesmo IP (127.0.0.1) e o app trata a
// ligação como "pelo furo" (o caso de quem transmite de fora, atrás do CGNAT do servidor).
// 1) app novo (nativeFuro): o programa recebe o endereço do furo e os STUN, descobre o próprio endereço, o app avisa o
//    servidor e o vídeo chega pelo furo a quem assiste;
// 2) o furo não abre (o aviso ao servidor se perde): o programa desiste com "furo:", a transmissão segue pelo Chromium, o
//    motivo fica "punch" e a próxima não tenta de novo;
// 3) app antigo (sem nativeFuro): nem tenta, como antes (motivo "udp").
// Uso: node scripts/native-furo-test.mjs   (só Linux/macOS: no Windows o programa capturaria a tela de verdade)
import puppeteer from 'puppeteer-core';
import dgram from 'node:dgram';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
if (process.platform === 'win32') { console.log('  (pulado no Windows: roda no CI, com o programa compilado para Linux)'); process.exit(0); }
const PORT = 3247, BASE = `http://localhost:${PORT}`;
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x).slice(0, 600) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
execFileSync('cargo', ['build', '--release', '--quiet'], { windowsHide: true, cwd: 'native/lc-stream', stdio: 'inherit' });
const BIN = 'native/lc-stream/target/release/lc-stream';
// STUN de mentira: responde com o endereço de quem perguntou (para o furo do servidor e para o programa)
const MAGIC = 0x2112a442, stun = dgram.createSocket('udp4');
await new Promise(r => stun.bind(0, '127.0.0.1', r));
stun.on('message', (q, from) => {
  if (q.length < 20 || q.readUInt16BE(0) !== 1) return;
  const r = Buffer.alloc(32); r.writeUInt16BE(0x0101, 0); r.writeUInt16BE(12, 2); q.copy(r, 4, 4, 20);
  r.writeUInt16BE(0x0020, 20); r.writeUInt16BE(8, 22); r.writeUInt8(1, 25); r.writeUInt16BE(from.port ^ (MAGIC >>> 16), 26);
  r.writeUInt32BE((from.address.split('.').reduce((a, x) => (a << 8) + +x, 0) ^ MAGIC) >>> 0, 28); stun.send(r, from.port, from.address);
});
fs.rmSync('.testdata-natfuro', { recursive: true, force: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: './.testdata-natfuro', RTC_PORT: '41040', RTC_IPS: '127.0.0.1', RTC_NATIVE_PORTS: '41041-41045',
  RTC_PUNCH: '1', RTC_PUNCH_PRIVATE: '1', RTC_PUNCH_STUN: '127.0.0.1:' + stun.address().port }, stdio: process.env.DEBUG_NATIVE ? ['ignore', 'inherit', 'inherit'] : 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => { const r = await call('', 'POST', '/register', { username: name, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
const helpers = [];
async function page(tok, desk, furo) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport({ width: 1440, height: 900 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  if (desk) {
    await p.exposeFunction('__natStart', (o) => new Promise((resolve) => {
      const h = { cfg: o, proc: spawn(BIN, ['--stdin'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }), events: [] }; helpers.push(h); h.proc.stdin.on('error', () => { });
      let buf = '', done = false;
      h.proc.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let ev; try { ev = JSON.parse(l); } catch { continue; } h.events.push(ev);
        if (!done && (ev.t === 'started' || ev.t === 'error')) { done = true; resolve(ev.t === 'started' ? { ok: true, ...ev } : { ok: false, error: ev.error }); }
        p.evaluate((ev) => window.__natCb?.(ev), ev).catch(() => { }); } });
      h.proc.on('exit', (code) => { if (!done) { done = true; resolve({ ok: false, error: 'saiu ' + code }); } if (!h.stopped) p.evaluate((code) => window.__natCb?.({ t: 'exit', code }), code).catch(() => { }); });
      h.proc.stdin.write(JSON.stringify({ ...o, sourceId: undefined, window: 1234 }) + '\n');
    }));
    await p.exposeFunction('__natStop', () => { for (const h of helpers) if (!h.stopped) { h.stopped = true; try { h.proc.stdin.write('stop\n'); h.proc.stdin.end(); } catch { } } });
  }
  await p.evaluateOnNewDocument((tok, desk, furo) => {
    localStorage.lc_token = tok;
    navigator.mediaDevices.getDisplayMedia = async () => { const cv = document.createElement('canvas'); cv.width = 1280; cv.height = 720; const x = cv.getContext('2d'); let n = 0; setInterval(() => { x.fillStyle = `hsl(${n++ % 360},60%,40%)`; x.fillRect(0, 0, 1280, 720); }, 33); return cv.captureStream(30); };
    if (desk) {
      const fns = { isDesktop: true, getSettings: async () => ({}), getUpdate: async () => null, setThrottle: () => { },
        getSources: async () => [{ id: 'window:1234:0', name: 'Jogo', type: 'window', thumbnail: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' }],
        selectSource: async (id) => { window.__picked = id; return true; },
        nativeCapable: async () => ({ ok: true, encoders: ['teste'] }), nativeFuro: furo || undefined,
        nativeStart: (o) => window.__natStart(o), nativeStop: () => window.__natStop(), onNativeEvent: (cb) => { window.__natCb = cb; } };
      window.lcDesktop = new Proxy(fns, { get: (t, k) => (k in t ? t[k] : () => Promise.resolve(true)) });
    }
  }, tok, desk, furo);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap');
  return p;
}
const viewerFps = (B, uid) => B.evaluate(async (uid) => {
  const v = window.__lc.voice, find = () => [...v.sfu.consumers.values()].filter(x => x.uid === uid && x.source === 'screen' && !x.c.closed).at(-1);
  const rd = async (e) => { let s; (await e.c.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'video') s = r; }); return s; };
  // assistir (a transmissão não abre sozinha para quem está na sala)
  const btn = () => document.querySelector(`.tile.cstream[data-key="s:${uid}"] .btn`);
  for (let i = 0; i < 40 && !btn() && !v.peers.get(uid)?.streams.screen; i++) await new Promise(r => setTimeout(r, 250));
  btn()?.click(); v.openStream(uid);
  let e, a; for (let i = 0; i < 40 && !(e = find(), a = e && await rd(e)); i++) await new Promise(r => setTimeout(r, 250));
  if (!a) return -1;
  await new Promise(r => setTimeout(r, 4000)); const b = await rd(e);
  return Math.round((b.framesDecoded - a.framesDecoded) / 4);
}, uid);
async function share(A) { // seletor: janela + 720p + 120 fps
  await A.evaluate(() => [...document.querySelectorAll('.roundbtn')].find(x => x.title.includes('Transmitir')).click()); await sleep(800);
  await A.evaluate(() => [...document.querySelectorAll('.modal .seg button')].find(x => x.textContent.trim() === 'Janelas / aplicativos')?.click());
  await sleep(300); await A.evaluate(() => document.querySelector('.modal .source')?.click());
  await A.evaluate(() => { const cols = document.querySelectorAll('.modal .ssq-cols .seg'); [...cols[0].querySelectorAll('button')].find(x => x.textContent.trim() === '720')?.click(); [...cols[1].querySelectorAll('button')].find(x => x.textContent.trim() === '120')?.click(); });
  await sleep(200);
  await A.evaluate(() => [...document.querySelectorAll('.modal .btn')].find(x => /^Transmitir$/.test(x.textContent.trim())).click());
}
async function room(desk, furo) {
  const n = room.n = (room.n || 0) + 1, a = await reg('alice' + n), b = await reg('bruno' + n);
  const g = await call(a.tok, 'POST', '/guilds', { name: 'Jogo' + n }); const inv = (await call(a.tok, 'POST', `/guilds/${g.id}/invites`)).code;
  await call(b.tok, 'POST', '/invites/' + inv);
  const A = await page(a.tok, desk, furo), B = await page(b.tok, false);
  const vch = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(x => x.type === 2), g.id);
  for (const P of [A, B]) {
    await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, vch.id); await sleep(300);
    await P.evaluate(() => [...document.querySelectorAll('#stage .btn')].find(x => /Entrar/.test(x.textContent))?.click());
    await P.waitForFunction(() => window.__lc.voice?.sfu?.ready, { timeout: 15000 });
  }
  await A.waitForFunction(() => !!window.__lc.voice._punchAddr, { timeout: 8000 }).catch(() => { });
  return { A, B, a, b, close: async () => { await A.browserContext().close(); await B.browserContext().close(); } };
}
try {
  // ---------- 1) app novo: vídeo pelo furo ----------
  {
    const r = await room(true, true);
    ok(await r.A.evaluate(async () => window.__lc.voice._punchAddr === await window.__lc.voice.mediaHost()), '1) a mídia do app vai pelo furo (mesmo endereço)');
    const h0 = helpers.length; await share(r.A);
    await r.A.waitForFunction(() => window.__lc.voice.native?.live, { timeout: 30000 }).catch(() => { });
    const cfg = helpers[h0]?.cfg || {}, evs = helpers[h0]?.events || [];
    ok(cfg.furo === true && cfg.host === '127.0.0.1' && Array.isArray(cfg.stun) && cfg.stun.length === 1 && (cfg.port < 41041 || cfg.port > 41045),'1) o programa recebe o furo (não a porta nativa) e os STUN', { furo: cfg.furo, host: cfg.host, port: cfg.port, stun: cfg.stun });
    ok(evs.some(e => e.t === 'srflx' && e.ip === '127.0.0.1' && e.port > 0) && evs.some(e => e.t === 'started'), '1) o programa descobre o próprio endereço e começa', evs.map(e => e.t).slice(0, 6));
    const st = await r.A.evaluate(() => ({ live: !!window.__lc.voice.native?.live, prod: Object.keys(window.__lc.voice.sfu.producers) }));
    ok(st.live && !st.prod.includes('screen'), '1) o servidor recebe o vídeo do programa (pelo furo), nada pelo Chromium', st);
    const fps = await viewerFps(r.B, r.a.id);
    ok(fps >= 20, '1) quem assiste recebe o vídeo do programa', fps);
    await r.A.evaluate(() => window.__lc.voice.toggleScreen()); await sleep(800);
    await r.close();
  }
  // ---------- 2) o furo não abre: volta ao Chromium com o motivo, e não insiste ----------
  {
    const r = await room(true, true);
    await r.A.evaluate(() => { const v = window.__lc.voice, req = v.sfuReq.bind(v); v.sfuReq = (op, d) => (op === 'native_punch' ? Promise.resolve({ n: 0 }) : req(op, d)); }); // o aviso se perde
    const h0 = helpers.length; await share(r.A);
    await r.A.waitForFunction(() => window.__lc.voice.screen && !window.__lc.voice.native && window.__lc.voice.sfu.producers.screen, { timeout: 40000 }).catch(() => { });
    const st = await r.A.evaluate(() => ({ native: !!window.__lc.voice.native, chromium: !!window.__lc.voice.sfu.producers.screen, why: window.__lc.voice._natWhy, text: window.__lc.voice._natWhyText }));
    ok(!st.native && st.chromium && st.why === 'punch' && /^furo:/.test(st.text || ''), '2) o furo não abriu: segue pelo Chromium, motivo "punch"', st);
    ok(helpers.length - h0 === 1, '2) sem reiniciar o programa à toa (o furo que não abre não se resolve tentando de novo)', helpers.length - h0);
    const fps = await viewerFps(r.B, r.a.id);
    ok(fps >= 10, '2) quem assiste continua vendo (pelo Chromium)', fps);
    await r.A.evaluate(() => window.__lc.voice.toggleScreen()); await sleep(800);
    const h1 = helpers.length; await share(r.A); await sleep(4000);
    const again = await r.A.evaluate(() => ({ native: !!window.__lc.voice.native, why: window.__lc.voice._natWhy }));
    ok(helpers.length === h1 && !again.native && again.why === 'punch', '2) a próxima transmissão não tenta o furo de novo (10 min)', again);
    await r.A.evaluate(() => window.__lc.voice.toggleScreen()); await sleep(800);
    await r.close();
  }
  // ---------- 3) app antigo: como antes ----------
  {
    const r = await room(true, false);
    const h0 = helpers.length; await share(r.A); await sleep(4000);
    const st = await r.A.evaluate(() => ({ native: !!window.__lc.voice.native, why: window.__lc.voice._natWhy, chromium: !!window.__lc.voice.sfu.producers.screen }));
    ok(helpers.length === h0 && !st.native && st.chromium && st.why === 'udp', '3) app antigo: nem tenta o programa, segue pelo Chromium (motivo "udp")', st);
    await r.close();
  }
} catch (e) { console.log('ERRO', e); fails++; }
finally { for (const h of helpers) try { h.proc.kill(); } catch { } await browser.close(); srv.kill(); stun.close(); console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); setTimeout(() => process.exit(fails ? 1 : 0), 300); }
