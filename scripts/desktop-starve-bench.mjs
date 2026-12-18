// Travadas do APP DE PC em chamada com um "jogo" ocupando a CPU (benchmark do CI no Windows, não é teste da suíte).
// O registro de travadas mostrou o app parado 1 a 5 s em chamada, quase sempre transmitindo um jogo, com código de
// milissegundos "levando" mais de 1 s. Jogo costuma rodar as threads acima do normal; aqui, um processo ocupado por
// núcleo, em "acima do normal", faz esse papel por 30 s. Mede a página do app (quadros longos e o atraso de um relógio
// de 50 ms) duas vezes: com a prioridade de chamada desligada (LC_NO_CALL_PRIORITY=1, como era) e ligada
// (desktop/main.js setCallPriority). Também mede o outro lado: quanto trabalho o "jogo" faz (voltas por segundo dos
// processos ocupados) sem o app, com o app em chamada na prioridade normal e na "acima do normal". Ocupa a CPU de
// propósito: só no CI (windows-testes.yml), nunca no PC de alguém.
// Uso: node scripts/desktop-starve-bench.mjs
import { rmRetry } from './rmretry.mjs';
import { watchSetups } from './tmpsetup.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';
import puppeteer from 'puppeteer-core';
if (process.platform !== 'win32' || !process.env.GITHUB_ACTIONS) { console.log('só no CI do Windows (ocupa a CPU inteira)'); process.exit(0); }
const require = createRequire(import.meta.url);
const electronPath = require('../desktop/node_modules/electron');
const PORT = 3403, BASE = `http://localhost:${PORT}`, DATA = './.testdata-fome', APPD = process.cwd() + '/.testdata-fome-app';
const sleep = (ms) => new Promise(r => setTimeout(r, ms)), HIGH = os.constants.priority.PRIORITY_ABOVE_NORMAL;
const FAKE = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
const kids = (root) => { try { return JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${root} } | Select-Object ProcessId | ConvertTo-Json -Compress`], { windowsHide: true, encoding: 'utf8' }) || '[]'); } catch { return []; } };
const prioOf = (pid) => { try { return execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).PriorityClass`], { windowsHide: true, encoding: 'utf8' }).trim(); } catch { return '?'; } };
rmRetry(DATA); rmRetry(APPD); const dropSetups = watchSetups();
os.setPriority(HIGH); // o medidor e o servidor de teste não podem passar fome junto: só o app é medido
const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT: String(PORT), HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41403', RTC_IPS: '127.0.0.1', EXIT_WITH_PARENT: '1', DISCOVER_OFF: '1' }, stdio: 'ignore' });
for (let i = 0; i < 300; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(100); } }
setTimeout(() => { for (const k of [srv.pid, ...[].concat(kids(srv.pid)).map(x => x.ProcessId)]) try { os.setPriority(k, HIGH); } catch { } }, 3000); // o SFU sobe depois
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const ra = await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' }), g = await api(ra.token, 'POST', '/guilds', { name: 'Fome' });
const rb = await api('', 'POST', '/register', { username: 'bruno', password: 'Teste.senha-123' }), inv = await api(ra.token, 'POST', `/guilds/${g.id}/invites`, {}); await api(rb.token, 'POST', `/invites/${inv.code}`);
const bob = await puppeteer.launch({ executablePath: process.env.BROWSER, headless: true, args: ['--no-sandbox', ...FAKE] });
const pb = await bob.newPage(); await pb.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, rb.token); await pb.goto(BASE); await pb.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
const vid = await pb.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2).id, g.id);
await pb.evaluate((gid, v) => { window.__lc.go(gid, v); return window.__lc.joinVoice(v); }, g.id, vid); await pb.waitForFunction(() => window.__lc.voice?.sfu?.ready, { timeout: 60000 });

// o "jogo": um processo ocupado por núcleo, em "acima do normal", por 30 s; devolve as voltas por segundo somadas
const game = () => Promise.all(Array.from({ length: os.cpus().length }, () => new Promise((res) => {
  const h = spawn(process.execPath, ['-e', 'const e=Date.now()+30000;let x=0;while(Date.now()<e)x++;process.stdout.write(String(x))'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  try { os.setPriority(h.pid, HIGH); } catch { }
  let out = ''; h.stdout.on('data', (c) => { out += c; }); h.on('exit', () => res(Number(out) || 0));
  setTimeout(() => h.kill(), 40000).unref();
}))).then((l) => Math.round(l.reduce((a, b) => a + b, 0) / 30));
async function round(label, env) {
  const app = spawn(electronPath, ['desktop', '--mute-audio', '--disable-audio-output', ...FAKE, '--remote-debugging-port=9335', '--user-data-dir=' + APPD + '/ud'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, ...env, LC_TEST_APPDATA: APPD, LC_TEST_NO_UPDATE: '1', LC_TEST_SERVER: BASE } });
  let b = null;
  try {
    for (let i = 0; i < 60 && !b; i++) { await sleep(500); try { b = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null }); } catch { } }
    let page = null; for (let i = 0; i < 60 && !page; i++) { page = (await b.pages()).find(p => p.url().startsWith(BASE)); if (!page) await sleep(500); }
    await page.evaluate((t) => { localStorage.lc_token = t; }, ra.token); await page.reload(); await page.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
    await page.evaluate((gid, v) => { window.__lc.go(gid, v); return window.__lc.joinVoice(v); }, g.id, vid); await page.waitForFunction(() => window.__lc.voice?.sfu?.ready, { timeout: 60000 });
    await sleep(12000); // a prioridade é reaplicada a cada 10 s (processos que nascem na chamada)
    const prio = prioOf(app.pid);
    await page.evaluate(() => { // quadros longos e o atraso de um relógio de 50 ms, só durante a carga
      const m = window.__fome = { frames: [], late: 0 };
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.duration >= 200) m.frames.push(Math.round(e.duration)); }).observe({ type: 'long-animation-frame' });
      let last = performance.now(); setInterval(() => { const t = performance.now(); m.late = Math.max(m.late, t - last - 50); last = t; }, 50);
    });
    const jogo = await game();
    const m = await page.evaluate(() => window.__fome);
    const r = { rodada: label, prioridade_do_app: prio, quadros_200ms: m.frames.length, quadros_1s: m.frames.filter(x => x >= 1000).length, maior_quadro_ms: Math.max(0, ...m.frames), maior_atraso_relogio_ms: Math.round(m.late), jogo_voltas_por_s: jogo };
    console.log(JSON.stringify(r));
    return r;
  } catch (e) { console.log(label + ': erro ' + e.message); return null; } finally {
    b?.disconnect();
    try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { }
    await sleep(2000); try { rmRetry(APPD); } catch { }
  }
}
try {
  console.log(`${os.cpus().length} núcleos, um processo ocupado em "acima do normal" por núcleo, 30 s por rodada`);
  const base = await game(); console.log(JSON.stringify({ rodada: 'só o jogo (sem o app)', jogo_voltas_por_s: base }));
  // duas vezes cada, alternadas: a máquina do CI varia de uma rodada para outra
  const R = { antes: [], depois: [] };
  for (let i = 0; i < 2; i++) {
    R.antes.push(await round('antes (prioridade normal)', { LC_NO_CALL_PRIORITY: '1' }));
    R.depois.push(await round('depois (acima do normal em chamada)', {}));
  }
  const avg = (l) => { const v = l.filter(Boolean).map(r => r.jogo_voltas_por_s); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN; };
  const pct = (a, b) => (100 * (a - b) / a).toFixed(1) + '%';
  const A = avg(R.antes), D = avg(R.depois);
  console.log(`jogo: sem o app ${base}/s; app em chamada normal ${Math.round(A)}/s (perde ${pct(base, A)}); acima do normal ${Math.round(D)}/s (perde ${pct(base, D)}); a prioridade custa ao jogo ${pct(A, D)}`);
} finally { await bob.close().catch(() => { }); srv.kill(); await sleep(1500); rmRetry(DATA); dropSetups(); }
process.exit(0);
