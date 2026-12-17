// Vigia do codificador da transmissão pelo Chromium (public/voice.js encWatchStart / codecSwitch), a transmissão toda:
// 1) o Chromium troca a placa pelo OpenH264 no meio: vai ao VP8, e quem assiste continua recebendo;
// 2) placa lenta (envia bem menos do que captura) e o VP8 também não rende: testa, volta à placa e não testa de novo;
// 3) placa lenta e o VP8 rende: fica no VP8, com a nota no controle da transmissão;
// 4) PC com poucos núcleos: não testa o VP8 (ele seria no processador).
// Os números do codificador são trocados no getStats do envio (window.__fakeEnc por codec); a captura é uma tela falsa a 30 FPS.
// Uso: node scripts/encoder-watch-test.mjs (BROWSER=<caminho do Chrome>)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x).slice(0, 700) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('encwatch', 3532, 41832, { DISCOVER_OFF: '1' });
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
async function session(tok, cores) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport({ width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t, n) => {
    localStorage.lc_token = t;
    Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => n });
    navigator.mediaDevices.getDisplayMedia = async () => { const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const x = c.getContext('2d'); let k = 0; setInterval(() => { k++; x.fillStyle = `hsl(${k * 5 % 360} 60% 40%)`; x.fillRect(0, 0, 1280, 720); x.fillStyle = '#fff'; x.fillRect((k * 13) % 1200, 300, 80, 80); }, 33); return c.captureStream(30); };
    // números do codificador por codec (H264 / VP8): o que o teste quiser que o Chromium diga
    const og = RTCRtpSender.prototype.getStats;
    RTCRtpSender.prototype.getStats = async function () {
      const st = await og.call(this), f = window.__fakeEnc; if (!f || this.track?.kind !== 'video') return st;
      const codecs = new Map([...st.values()].filter(r => r.type === 'codec').map(r => [r.id, String(r.mimeType).split('/')[1].toUpperCase()]));
      return new Map([...st].map(([k, r]) => [k, r.type === 'outbound-rtp' && r.kind === 'video' && f[codecs.get(r.codecId)] ? { ...r, ...f[codecs.get(r.codecId)] } : r]));
    };
  }, tok, cores);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap');
  return p;
}
const codec = (P) => P.evaluate(() => window.__lc.voice.sfu?.producers.screen?.rtpParameters?.codecs?.[0]?.mimeType || null);
const waitCodec = async (P, re, s = 20) => { for (let i = 0; i < s * 4; i++) { const c = await codec(P); if (re.test(c || '')) return c; await sleep(250); } return codec(P); };
const notes = (P) => P.evaluate(() => (window.__lc.voice.gov?.steps || []).map(s => s.note));
// o controle é refeito logo depois da troca (por um instante não existe): espera a nota aparecer
const hasNote = async (P, re) => { for (let i = 0; i < 20; i++) { if ((await notes(P)).some(x => re.test(x))) return true; await sleep(250); } return false; };
let n = 0; const SKIP = new Error('sem H.264 high');
async function call(cores, fake) { // Ana transmite (H.264 "da placa"), Beto assiste
  n++;
  const ra = await api('', 'POST', '/register', { username: 'ana' + n, password: 'Teste.senha-123' }), rb = await api('', 'POST', '/register', { username: 'beto' + n, password: 'Teste.senha-123' });
  const g = await api(ra.token, 'POST', '/guilds', { name: 'Live' + n }); const inv = await api(ra.token, 'POST', `/guilds/${g.id}/invites`); await api(rb.token, 'POST', `/invites/${inv.code}`);
  const A = await session(ra.token, cores), B = await session(rb.token, 16);
  const aid = await A.evaluate(() => window.__lc.S.me.id);
  const vch = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2), g.id);
  for (const p of [A, B]) { await p.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, vch.id); await sleep(500); await p.evaluate(() => [...document.querySelectorAll('#stage .btn')].find(b => /Entrar/.test(b.textContent))?.click()); }
  await sleep(2500);
  // o caminho da placa usa o H.264 high (profile 64): Chromium sem ele (o do CI, Linux sem placa) fica sempre no VP8
  if (!(await A.evaluate(() => !!window.__lc.voice.sfu?.device?.rtpCapabilities?.codecs?.some(x => x.mimeType.toLowerCase() === 'video/h264' && /^64/.test(String(x.parameters?.['profile-level-id']).toLowerCase()))))) { await A.browserContext().close(); await B.browserContext().close(); throw SKIP; }
  await A.evaluate(async (f) => {
    const m = await window.__lc.import('voice.js'); Object.assign(m.ENC, { tick: 300, slow: 5, trial: 5 });
    window.__fakeEnc = f; window.__lc.voice._hw = true; // o navegador disse que a placa codifica H.264
    await window.__lc.voice.toggleScreen({ res: 720, fps: 30, audio: false, hint: 'motion' });
  }, fake);
  for (let i = 0; i < 60 && !(await B.evaluate((a) => !!window.__lc.voice.peers.get(a)?.streams.screen, aid)); i++) await sleep(150);
  await B.evaluate((a) => { const v = window.__lc.voice; v.openStream(a); v.flowVideo?.(a, false); }, aid);
  return { A, B, aid, close: async () => { await A.browserContext().close(); await B.browserContext().close(); } };
}
try {
  // ---------- 1) placa -> OpenH264 no meio ----------
  {
    const c = await call(16, { H264: { encoderImplementation: 'FakeHW (placa)', powerEfficientEncoder: true } });
    ok(/h264/i.test(await waitCodec(c.A, /h264/i, 10)), '1) começa no H.264 da placa', await codec(c.A));
    await sleep(2500);
    ok(/h264/i.test(await codec(c.A)), '1) placa enviando bem: continua no H.264');
    // só a camada pequena no processador (janela transmitida pequena): a imagem cheia continua na placa, sem refazer o envio
    await c.A.evaluate(() => { window.__fakeEnc = { H264: { encoderImplementation: 'SimulcastEncoderAdapter (OpenH264, MediaFoundationVideoEncodeAccelerator (AMDh264Encoder))', powerEfficientEncoder: true } }; });
    await sleep(2500);
    ok(/h264/i.test(await codec(c.A)), '1) placa e OpenH264 juntos (camada pequena): continua no H.264');
    await c.A.evaluate(() => { window.__fakeEnc = { H264: { encoderImplementation: 'OpenH264', powerEfficientEncoder: false } }; });
    const k = await waitCodec(c.A, /vp8/i, 10);
    ok(/vp8/i.test(k), '1) virou OpenH264: muda para VP8', k);
    ok(await hasNote(c.A, /OpenH264/),'1) anotado no controle da transmissão', await notes(c.A));
    await sleep(3000);
    const fpsB = await c.B.evaluate(async (a) => (await window.__lc.voice.streamStats(a))?.fps || 0, c.aid);
    ok(fpsB > 10, '1) quem assiste continua recebendo depois da troca', fpsB);
    await c.close();
  }
  // ---------- 2) placa lenta, VP8 também lento: volta à placa e não testa de novo ----------
  {
    const c = await call(16, { H264: { encoderImplementation: 'FakeHW (placa)', powerEfficientEncoder: true, framesPerSecond: 6 }, VP8: { framesPerSecond: 6 } });
    const k = await waitCodec(c.A, /vp8/i, 15);
    ok(/vp8/i.test(k) && await hasNote(c.A, /Placa de vídeo lenta \(6 de 30 FPS\)/),'2) placa lenta: testa o VP8', { k, n: await notes(c.A) });
    const back = await waitCodec(c.A, /h264/i, 15);
    ok(/h264/i.test(back) && await hasNote(c.A, /VP8 não ajudou \(6 → 6 FPS\)/),'2) VP8 não ajudou: de volta à placa', { back, n: await notes(c.A) });
    await sleep(4000);
    ok(/h264/i.test(await codec(c.A)) && (await c.A.evaluate(() => window.__lc.voice._hwTrial?.done)) === true, '2) não testa de novo nesta sessão', await codec(c.A));
    await c.close();
  }
  // ---------- 3) placa lenta, VP8 rende: fica ----------
  {
    const c = await call(16, { H264: { encoderImplementation: 'FakeHW (placa)', powerEfficientEncoder: true, framesPerSecond: 6 } });
    ok(/vp8/i.test(await waitCodec(c.A, /vp8/i, 15)), '3) placa lenta: testa o VP8');
    for (let i = 0; i < 40 && !(await c.A.evaluate(() => window.__lc.voice._hwTrial?.done)); i++) await sleep(250);
    const t = await c.A.evaluate(() => window.__lc.voice._hwTrial);
    ok(t?.done && t.after >= 8 && /vp8/i.test(await codec(c.A)), '3) VP8 enviou mais: fica no VP8', { t, c: await codec(c.A) });
    ok(await hasNote(c.A, /fica no VP8/),'3) anotado no controle da transmissão', await notes(c.A));
    await c.close();
  }
  // ---------- 4) poucos núcleos: não testa ----------
  {
    const c = await call(4, { H264: { encoderImplementation: 'FakeHW (placa)', powerEfficientEncoder: true, framesPerSecond: 6 } });
    await waitCodec(c.A, /h264/i, 10); await sleep(5000);
    ok(/h264/i.test(await codec(c.A)) && !(await c.A.evaluate(() => window.__lc.voice._hwTrial)), '4) 4 núcleos: continua na placa, sem testar o VP8', await codec(c.A));
    await c.close();
  }
  // ---------- 5) lenta por falta de processador: não testa (o VP8 seria no processador) ----------
  {
    const c = await call(16, { H264: { encoderImplementation: 'FakeHW (placa)', powerEfficientEncoder: true, framesPerSecond: 6, qualityLimitationReason: 'cpu' } });
    await waitCodec(c.A, /h264/i, 10); await sleep(5000);
    ok(/h264/i.test(await codec(c.A)) && !(await c.A.evaluate(() => window.__lc.voice._hwTrial)), '5) limite de CPU: continua na placa, sem testar o VP8', await codec(c.A));
    await c.close();
  }
  // ---------- 6) parar logo depois da troca (QA, #65): o envio novo não fica aberto ----------
  {
    const c = await call(16, { H264: { encoderImplementation: 'OpenH264', powerEfficientEncoder: false } });
    await c.A.evaluate(() => { const v = window.__lc.voice, o = v.codecSwitch.bind(v); v.codecSwitch = (hw, note) => { const p = o(hw, note); setTimeout(() => v.toggleScreen(), 5); return p; }; });
    for (let i = 0; i < 40 && !(await c.A.evaluate(() => !window.__lc.voice.screen)); i++) await sleep(250);
    await sleep(1500);
    const st = await c.A.evaluate(() => { const p = window.__lc.voice.sfu?.producers.screen; return { screen: !!window.__lc.voice.screen, open: !!p && !p.closed }; });
    const seen = await c.B.evaluate((a) => [...window.__lc.voice.sfu.consumers.values()].some(x => x.uid === a && x.source === 'screen' && !x.c.closed), c.aid);
    ok(!st.screen && !st.open && !seen, '6) parou durante a troca: nenhum envio aberto e quem assiste não recebe mais', { ...st, seen });
    await c.close();
  }
  // ---------- 7) parar no meio do teste do VP8: a próxima transmissão começa na placa ----------
  {
    const c = await call(16, { H264: { encoderImplementation: 'FakeHW (placa)', powerEfficientEncoder: true, framesPerSecond: 6 } });
    await waitCodec(c.A, /vp8/i, 15);
    const mid = await c.A.evaluate(() => ({ t: !!window.__lc.voice._hwTrial && !window.__lc.voice._hwTrial.done }));
    await c.A.evaluate(() => window.__lc.voice.toggleScreen()); await sleep(800);
    const after = await c.A.evaluate(() => ({ t: window.__lc.voice._hwTrial, hw: window.__lc.voice._hw }));
    await c.A.evaluate(() => { window.__fakeEnc = null; return window.__lc.voice.toggleScreen({ res: 720, fps: 30, audio: false, hint: 'motion' }); });
    const k = await waitCodec(c.A, /h264|vp8/i, 10);
    ok(mid.t && after.t === null && after.hw === true && /h264/i.test(k), '7) teste do VP8 interrompido: a próxima começa no H.264 da placa', { mid, after, k });
    await c.close();
  }
} catch (e) { if (e === SKIP) console.log('  (pulado: este Chromium não envia H.264 high, o caminho da placa; rodar num PC com placa de vídeo)'); else ok(false, 'erro: ' + (e.stack || e.message)); }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
