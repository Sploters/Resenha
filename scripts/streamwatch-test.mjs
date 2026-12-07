// Relatório automático de transmissão travando (public/streamwatch.js -> POST /api/rum/stream -> GET /api/perf).
// A Ana transmite e o Beto assiste. Tudo bem: ninguém manda nada. Depois o envio da Ana passa a sair a 5 FPS (teto no
// codificador; a captura é contada como 30, como num PC sem folga): em ~30 s o servidor tem um relatório "transmitindo" dela, com as leituras e o caminho.
// Uso: node scripts/streamwatch-test.mjs (BROWSER=<caminho do Chrome/Edge>)
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3398, BASE = `http://localhost:${PORT}`, DATA = './.testdata-streamwatch';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x).slice(0, 600) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA);
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41398', RTC_IPS: '127.0.0.1', EXIT_WITH_PARENT: '1' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
async function session(tok) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport({ width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => {
    localStorage.lc_token = t;
    navigator.mediaDevices.getDisplayMedia = async () => { const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const x = c.getContext('2d'); let n = 0; setInterval(() => { n++; x.fillStyle = `hsl(${n * 5 % 360} 60% 40%)`; x.fillRect(0, 0, 1280, 720); x.fillStyle = '#fff'; x.fillRect((n * 13) % 1200, 300, 80, 80); }, 33); return c.captureStream(30); };
  }, tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap');
  return p;
}
const reports = async (tok) => (await api(tok, 'GET', '/perf')).transmissoes || [];
try {
  const ra = await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' }), rb = await api('', 'POST', '/register', { username: 'beto', password: 'Teste.senha-123' });
  const g = await api(ra.token, 'POST', '/guilds', { name: 'Live' }); const inv = await api(ra.token, 'POST', `/guilds/${g.id}/invites`); await api(rb.token, 'POST', `/invites/${inv.code}`);
  const A = await session(ra.token), B = await session(rb.token);
  const aid = await A.evaluate(() => window.__lc.S.me.id);
  const vch = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2), g.id);
  for (const p of [A, B]) { await p.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, vch.id); await sleep(500); await p.evaluate(() => [...document.querySelectorAll('#stage .btn')].find(b => /Entrar/.test(b.textContent))?.click()); }
  await sleep(3000);
  await A.evaluate(() => window.__lc.voice.toggleScreen({ res: 720, fps: 30, audio: false, hint: 'motion' }));
  for (let i = 0; i < 60 && !(await B.evaluate((a) => !!window.__lc.voice.peers.get(a)?.streams.screen, aid)); i++) await sleep(150);
  if (await B.evaluate((a) => window.__lc.voice.closedStreams.has(a), aid)) await B.evaluate((a) => window.__lc.voice.openStream(a), aid);
  await B.evaluate((a) => { const v = window.__lc.voice; v.openStream(a); v.flowVideo?.(a, false); }, aid);

  // tudo bem por 35 s: nenhum relatório
  await sleep(35000);
  const fpsB = await B.evaluate(async (a) => (await window.__lc.voice.streamStats(a))?.fps || 0, aid);
  ok(fpsB > 15, 'o Beto assiste a Ana normalmente', fpsB);
  ok((await reports(ra.token)).length === 0, 'transmissão boa: nenhum relatório', await reports(ra.token));

  // o envio da Ana passa a sair a 5 FPS (a captura continua a 30)
  const capped = await A.evaluate(async () => {
    const { setSender } = await import('/voice.js'), s = window.__lc.voice.sfu.producers.screen.rtpSender;
    window.__capFps = () => setSender(s, (p) => { for (const e of p.encodings) e.maxFramerate = 5; });
    // com o teto no codificador o navegador também passa a contar a captura a 5; num PC sem folga (o caso real) ela segue a 30
    window.__streamWatch.sample = async (read) => { const x = await read(); x.fpsCap = 30; return x; };
    await window.__capFps(); window.__capT = setInterval(window.__capFps, 2000); // o controle da transmissão pode mexer de novo
    return s.getParameters().encodings.map(e => e.maxFramerate);
  });
  ok(capped.every(f => f === 5), 'envio limitado a 5 FPS', capped);
  let got = [];
  for (let i = 0; i < 30 && !got.some(x => x.role === 'transmitindo'); i++) { await sleep(2000); got = await reports(ra.token); }
  const r = got.find(x => x.role === 'transmitindo');
  ok(!!r, 'em ~30 s chega um relatório de quem transmite', got.map(x => x.role));
  if (!r) console.log(await A.evaluate(() => JSON.stringify({ hist: [...window.__streamWatch.hist], screen: !!window.__lc.voice.screen, active: window.__lc.voice.active })));
  if (r) {
    ok(r.user === aid && /menos quadros/.test(r.problema), 'é da Ana, com o problema certo', { user: r.user, problema: r.problema });
    const last = r.leituras.at(-1);
    ok(r.leituras.length >= 6 && last.fpsCap >= 20 && last.fpsOut <= 8, 'leituras: captura ~30, envio ~5', r.leituras.slice(-3));
    ok(r.detalhes?.path === 'chromium' && !!r.detalhes?.via && Array.isArray(r.detalhes?.layers), 'com caminho, conexão e camadas', { path: r.detalhes?.path, via: r.detalhes?.via, layers: r.detalhes?.layers?.length });
    ok(fs.readFileSync(DATA + '/stream.log', 'utf8').trim().split('\n').length === got.length, 'também gravado em stream.log');
  }
  // não repete logo em seguida
  await sleep(35000);
  ok((await reports(ra.token)).filter(x => x.role === 'transmitindo').length === 1, 'não manda de novo antes de 10 min');
  // privacidade: quem não é o administrador não lê
  ok((await api(rb.token, 'GET', '/perf')).transmissoes === undefined, 'só o administrador vê os relatórios');
} catch (e) { ok(false, 'erro: ' + e.message); }
finally { await browser.close(); srv.kill(); rmRetry(DATA); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
