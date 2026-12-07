// Quanto o app pesa em quem usa (benchmark, não é teste da suíte: depende da máquina). Mede na página de quem ASSISTE, em
// fases de SECS segundos: parado num canal de texto, em chamada de voz, assistindo uma tela 1080p60 pela mídia direta e
// a mesma tela pelo túnel (conexão do site, como quem está atrás de CGNAT sem furo). Por fase: % da thread principal
// ocupada (TaskDuration), % em JavaScript (ScriptDuration), estilo+layout, memória JS e nós do DOM (CDP Performance).
// Uso: node scripts/weight-bench.mjs   (SECS=20, BROWSER=...)   -> imprime a tabela e salva .testshots/peso.json
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3401, BASE = `http://localhost:${PORT}`, DATA = './.testdata-peso', SECS = +(process.env.SECS || 20);
const EXE = process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA);
const srv = spawn(process.execPath, ['server/voz.js'], { windowsHide: true, env: { ...process.env, PORT: String(PORT), HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41401', RTC_IPS: '127.0.0.1', EXIT_WITH_PARENT: '1' }, stdio: 'ignore' });
for (let i = 0; i < 300; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(100); } }
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'];
const browsers = [];
async function person(tok, block) {
  const b = await puppeteer.launch({ executablePath: EXE, headless: 'new', protocolTimeout: 120000, args }); browsers.push(b);
  const p = await b.newPage(); await p.setViewport({ width: 1600, height: 900 });
  await p.evaluateOnNewDocument((t, block) => {
    localStorage.lc_token = t;
    navigator.mediaDevices.getDisplayMedia = async () => { const c = document.createElement('canvas'); c.width = 1920; c.height = 1080; const x = c.getContext('2d'); let n = 0;
      setInterval(() => { n++; x.fillStyle = `hsl(${n % 360} 50% 30%)`; x.fillRect(0, 0, 1920, 1080); for (let i = 0; i < 300; i++) { x.fillStyle = `hsl(${(i * 37 + n * 11) % 360} 70% 50%)`; x.fillRect((i * 97 + n * (3 + i % 7)) % 1920, (i * 53 + n * (2 + i % 5)) % 1080, 20 + i % 60, 20 + (i * 7) % 50); } }, 16);
      return c.captureStream(60); };
    if (block) { const srd = RTCPeerConnection.prototype.setRemoteDescription; RTCPeerConnection.prototype.setRemoteDescription = function (d, ...a) { return srd.call(this, d?.sdp ? { type: d.type, sdp: d.sdp.replace(/(a=candidate:\S+ \d+ \S+ \d+ )\S+ (\d+)/g, '$1192.0.2.1 $2') } : d, ...a); }; }
  }, tok, block);
  await p.goto(BASE); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
  const cdp = await p.createCDPSession(); await cdp.send('Performance.enable', { timeDomain: 'timeTicks' });
  return { p, cdp };
}
const metrics = async (cdp) => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
async function phase(who, label) {
  await sleep(3000); // acomoda
  await who.p.evaluate(() => window.gc?.());
  const a = await metrics(who.cdp), t0 = Date.now(); await sleep(SECS * 1000); const b = await metrics(who.cdp), dt = (Date.now() - t0) / 1000;
  const pc = (k) => +(((b[k] - a[k]) / dt) * 100).toFixed(1);
  const row = { fase: label, thread_pct: pc('TaskDuration'), js_pct: pc('ScriptDuration'), layout_pct: +(pc('LayoutDuration') + pc('RecalcStyleDuration')).toFixed(1), heap_mb: +(b.JSHeapUsedSize / 2 ** 20).toFixed(1), nos: b.Nodes, ouvintes: b.JSEventListeners };
  console.log('  ' + JSON.stringify(row)); return row;
}
const rows = [];
try {
  const ra = await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' }), rb = await api('', 'POST', '/register', { username: 'beto', password: 'Teste.senha-123' }), rc = await api('', 'POST', '/register', { username: 'caio', password: 'Teste.senha-123' });
  const g = await api(ra.token, 'POST', '/guilds', { name: 'Peso' });
  for (const r of [rb, rc]) await api(r.token, 'POST', '/invites/' + (await api(ra.token, 'POST', `/guilds/${g.id}/invites`)).code);
  const A = await person(ra.token, false), B = await person(rb.token, false), C = await person(rc.token, true);
  const aid = await A.p.evaluate(() => window.__lc.S.me.id);
  const [tc, vc] = await A.p.evaluate((gid) => { const ch = window.__lc.S.guilds.get(gid).channels; return [ch.find(c => c.type === 0).id, ch.find(c => c.type === 2).id]; }, g.id);
  for (const x of [A, B, C]) await x.p.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, tc);
  rows.push(await phase(B, 'parado no canal de texto'));
  for (const x of [A, B, C]) await x.p.evaluate((vc) => window.__lc.voice.join(vc), vc);
  await sleep(8000);
  rows.push(await phase(B, 'em chamada (voz)'));
  await A.p.evaluate(() => window.__lc.voice.toggleScreen({ res: 1080, fps: 60, audio: false, hint: 'motion' }));
  for (const x of [B, C]) for (let i = 0; i < 60 && !(await x.p.evaluate((a) => !!window.__lc.voice.peers.get(a)?.streams.screen, aid)); i++) await sleep(250);
  for (const x of [B, C]) await x.p.evaluate((a) => { const v = window.__lc.voice; v.openStream(a); v.flowVideo?.(a, false); }, aid);
  await sleep(6000);
  const st = async (x) => x.p.evaluate(async (a) => { const s = await window.__lc.voice.streamStats(a); return s && { fps: s.fps, w: s.w, h: s.h, tunnel: !!s.tunnel }; }, aid);
  const rB = await phase(B, 'assistindo 1080p60 direto'); rB.recebe = await st(B); rows.push(rB);
  if (process.env.PROFILE) { // onde vai o tempo de quem assiste pelo túnel: funções com mais tempo próprio
    await C.cdp.send('Profiler.enable'); await C.cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await C.cdp.send('Profiler.start'); await sleep(10000);
    const { profile } = await C.cdp.send('Profiler.stop'), dt = {}, by = new Map(profile.nodes.map(n => [n.id, n]));
    for (let i = 0; i < profile.samples.length; i++) { const n = by.get(profile.samples[i]), cf = n.callFrame, k = `${cf.functionName || '(anon)'} ${cf.url.split('/').pop()}:${cf.lineNumber}`; dt[k] = (dt[k] || 0) + (profile.timeDeltas[i] || 0); }
    const tot = Object.values(dt).reduce((a, b) => a + b, 0);
    console.log(Object.entries(dt).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `  ${(v / tot * 100).toFixed(1).padStart(5)}%  ${(v / 1e4).toFixed(2)}%cpu  ${k}`).join(String.fromCharCode(10)));
    console.log('  msgs/s', await C.p.evaluate(async () => { const ws = window.__lc.voice.tunnel.ws; let n = 0, b6 = 0; const f = (e) => { n++; if (typeof e.data !== 'string' && new Uint8Array(e.data)[0] === 6) b6++; }; ws.addEventListener('message', f); await new Promise(r => setTimeout(r, 3000)); ws.removeEventListener('message', f); return { total: n / 3, agrupadas: b6 / 3 }; }));
  }
  const rC = await phase(C, 'assistindo 1080p60 pelo túnel'); rC.recebe = await st(C); rC.tunel = await C.p.evaluate(() => !!window.__lc.voice.tunnel); rows.push(rC);
  const rA = await phase(A, 'transmitindo 1080p60'); rows.push(rA);
  fs.mkdirSync('.testshots', { recursive: true }); fs.writeFileSync('.testshots/peso.json', JSON.stringify(rows, null, 1));
  console.table(rows.map(r => ({ fase: r.fase, 'thread %': r.thread_pct, 'JS %': r.js_pct, 'layout %': r.layout_pct, 'heap MB': r.heap_mb, 'nós': r.nos, recebe: r.recebe ? `${r.recebe.w}x${r.recebe.h}@${r.recebe.fps}` : '' })));
} catch (e) { console.log('erro: ' + e.message); }
finally { for (const b of browsers) await b.close().catch(() => { }); srv.kill(); rmRetry(DATA); }
process.exit(0);
