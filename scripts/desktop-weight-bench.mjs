// Memória e CPU do APP DESKTOP (Electron) por processo (benchmark, não é teste da suíte; só Windows). Abre o app desta
// pasta (desktop/) contra um servidor de teste local, com uma conta logada num canal com 300 mensagens, e mede cada
// processo (principal, GPU, página, utilitários) depois de 25 s parado. Uso: node scripts/desktop-weight-bench.mjs [rótulo]
// CALL=1: mede em chamada (sala de voz com mais uma pessoa falando, por um navegador headless). Microfone e câmera de
// mentira nos dois lados: o teste nunca abre o microfone do PC. O app fica fora da tela (desktop/testhide.js).
// PROF=1: também diz onde a página gasta, nos mesmos 25 s: tempo da thread principal (script, estilo, layout) e as
// funções com mais tempo próprio (perfil de CPU). O que a página gasta fora da thread principal (áudio, rede) é a diferença.
import { rmRetry } from './rmretry.mjs';
import { watchSetups } from './tmpsetup.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const electronPath = require('../desktop/node_modules/electron');
const PORT = 3402, BASE = `http://localhost:${PORT}`, DATA = './.testdata-dpeso', APPD = process.cwd() + '/.testdata-dpeso-app', LABEL = process.argv[2] || 'atual';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA); rmRetry(APPD); const dropSetups = watchSetups();
const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT: String(PORT), HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41402', RTC_IPS: '127.0.0.1', EXIT_WITH_PARENT: '1' }, stdio: 'ignore' });
for (let i = 0; i < 300; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(100); } }
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const ra = await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' });
const g = await api(ra.token, 'POST', '/guilds', { name: 'Peso' });
// processos do app: o principal e todos os descendentes
function tree(root) {
  const rows = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine,WorkingSetSize,KernelModeTime,UserModeTime | ConvertTo-Json -Compress'], { windowsHide: true, maxBuffer: 64 << 20 }).toString());
  const kids = new Map(); for (const r of rows) { if (!kids.has(r.ParentProcessId)) kids.set(r.ParentProcessId, []); kids.get(r.ParentProcessId).push(r); }
  const out = [], walk = (pid) => { for (const k of kids.get(pid) || []) { out.push(k); walk(k.ProcessId); } };
  const me = rows.find(r => r.ProcessId === root); if (me) out.push(me); walk(root);
  return out.map(r => ({ pid: r.ProcessId, tipo: /--type=(\S+)/.exec(r.CommandLine || '')?.[1] || 'principal', util: /--utility-sub-type=(\S+)/.exec(r.CommandLine || '')?.[1]?.split('.')[0] || '', mb: Math.round(r.WorkingSetSize / 2 ** 20), cpu: (+r.KernelModeTime + +r.UserModeTime) / 1e7 }));
}
const CALL = process.env.CALL === '1', FAKE = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
const app = spawn(electronPath, ['desktop', '--mute-audio', '--disable-audio-output', ...FAKE, '--remote-debugging-port=9334', '--user-data-dir=' + APPD + '/ud'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, LC_TEST_APPDATA: APPD, LC_TEST_NO_UPDATE: "1", LC_TEST_SERVER: BASE } });
let res = null, bob = null;
try {
  let b = null; for (let i = 0; i < 60 && !b; i++) { await sleep(500); try { b = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9334', defaultViewport: null }); } catch { } }
  if (!b) throw new Error('o app não abriu a porta de depuração');
  let page = null; for (let i = 0; i < 60 && !page; i++) { page = (await b.pages()).find(p => p.url().startsWith(BASE)); if (!page) await sleep(500); }
  if (process.env.WHO) await page.evaluateOnNewDocument(() => { // quem abre áudio/câmera parado (diagnóstico)
    window.__who = []; const note = (k) => window.__who.push(k + ' ' + (new Error().stack || '').split(String.fromCharCode(10)).slice(2, 5).map(x => x.trim()).join(' < '));
    const md = navigator.mediaDevices; for (const k of ['enumerateDevices', 'getUserMedia']) { const f = md[k].bind(md); md[k] = (...a) => { note(k); return f(...a); }; }
    const ae = md.addEventListener.bind(md); md.addEventListener = (t, ...a) => { note('listener ' + t); return ae(t, ...a); }; for (const k of ['setSinkId']) { const f = HTMLMediaElement.prototype[k]; HTMLMediaElement.prototype[k] = function (...a) { note(k); return f.apply(this, a); }; } const AC = window.AudioContext; window.AudioContext = class extends AC { constructor(...a) { super(...a); note('AudioContext'); } };
  });
  // PREFS='{"fanFilter":false}': mede com essas preferências da voz (para achar o filtro que mais pesa)
  await page.evaluate((t, p) => { localStorage.lc_token = t; if (p) localStorage.lc_prefs = JSON.stringify({ ...JSON.parse(localStorage.lc_prefs || '{}'), ...JSON.parse(p) }); }, ra.token, process.env.PREFS || ''); await page.reload();
  await page.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
  const cid = await page.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0).id, g.id);
  for (let i = 0; i < 300; i++) await api(ra.token, 'POST', `/channels/${cid}/messages`, { content: `mensagem ${i} — ` + 'texto de exemplo '.repeat(1 + i % 6) });
  await page.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, cid);
  if (CALL) { // a ana (no app) e o bruno (navegador headless) na sala de voz, o bruno falando (áudio de mentira)
    const vid = await page.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2).id, g.id);
    const rb = await api('', 'POST', '/register', { username: 'bruno', password: 'Teste.senha-123' }), inv = await api(ra.token, 'POST', `/guilds/${g.id}/invites`, {}); await api(rb.token, 'POST', `/invites/${inv.code}`);
    bob = await puppeteer.launch({ executablePath: process.env.BROWSER, headless: true, args: ['--no-sandbox', ...FAKE] });
    const pb = await bob.newPage(); await pb.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, rb.token); await pb.goto(BASE); await pb.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
    for (const p of [page, pb]) { await p.evaluate((gid, vid) => { window.__lc.go(gid, vid); return window.__lc.joinVoice(vid); }, g.id, vid); await p.waitForFunction(() => window.__lc.voice?.sfu?.ready, { timeout: 60000 }); }
  }
  await sleep(+(process.env.SETTLE || 35) * 1000); // a abertura assenta (LC_TEST_NO_UPDATE: sem baixar o instalador para a pasta temporária)
  if (process.env.WHO) console.log((await page.evaluate(() => window.__who)).join(String.fromCharCode(10)));
  const cdp = process.env.PROF ? await page.createCDPSession() : null, metric = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  if (cdp) { await cdp.send('Performance.enable'); await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 1000 }); await cdp.send('Profiler.start'); }
  const m0 = cdp && await metric();
  const t0 = tree(app.pid); await sleep(25000); const t1 = tree(app.pid);
  if (cdp) {
    const m1 = await metric(), pct = (k) => +((m1[k] - m0[k]) / 25 * 100).toFixed(1), { profile: p } = await cdp.send('Profiler.stop');
    const dt = new Map(); p.samples.forEach((id, i) => dt.set(id, (dt.get(id) || 0) + (p.timeDeltas[i] || 0)));
    const by = new Map(); for (const n of p.nodes) { const c = n.callFrame, k = (c.functionName || '(anônima)') + ' ' + (c.url.split('/').pop() || c.url) + ':' + (c.lineNumber + 1); by.set(k, (by.get(k) || 0) + (dt.get(n.id) || 0)); }
    const top = [...by].filter(([k]) => !/^\((idle|program|garbage collector)\)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, us]) => `${(us / 250000).toFixed(2)}% ${k}`);
    console.log('thread principal: ' + JSON.stringify({ tarefas: pct('TaskDuration'), script: pct('ScriptDuration'), estilo: pct('RecalcStyleDuration'), layout: pct('LayoutDuration') }) + '\n' + top.join('\n'));
  }
  const cpu0 = new Map(t0.map(x => [x.pid, x.cpu]));
  const procs = t1.map(x => ({ ...x, cpu_pct: +(((x.cpu - (cpu0.get(x.pid) ?? x.cpu)) / 25) * 100).toFixed(1) }));
  res = { rotulo: LABEL, total_mb: procs.reduce((a, x) => a + x.mb, 0), cpu_pct: +procs.reduce((a, x) => a + x.cpu_pct, 0).toFixed(1), processos: procs.map(({ tipo, util, mb, cpu_pct }) => ({ tipo: tipo + (util ? ':' + util : ''), mb, cpu_pct })) };
  console.log(JSON.stringify(res, null, 1));
  b.disconnect(); await bob?.close();
} catch (e) { console.log('erro: ' + e.message); await bob?.close().catch(() => { }); }
finally { try { console.log(fs.readFileSync(APPD + '/Resenha/main.log', 'utf8').slice(-600)); } catch { } try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { } srv.kill(); await sleep(1500); rmRetry(DATA); try { rmRetry(APPD); } catch { } dropSetups(); }
if (res) { fs.mkdirSync('.testshots', { recursive: true }); fs.writeFileSync(`.testshots/peso-desktop-${LABEL}.json`, JSON.stringify(res, null, 1)); }
process.exit(0);
