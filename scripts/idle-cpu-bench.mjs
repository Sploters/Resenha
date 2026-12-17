// CPU do APP DESKTOP (Electron) PARADO, fora de chamada (benchmark, não é teste da suíte; só Windows). Abre o app desta
// pasta (desktop/) contra um servidor de teste local, com uma conta num canal com mensagens, e mede por SECS segundos:
// (1) janela na frente, sem mexer; (2) janela minimizada (minimizar de verdade, pelo Windows). Em cada fase: CPU de cada
// processo (% do PC todo, como o Gerenciador de Tarefas), tempo de trabalho da página, timers que dispararam, quadros
// pedidos e animações rodando. Uso: node scripts/idle-cpu-bench.mjs [rótulo]  (SECS=60 por padrão)
import { rmRetry } from './rmretry.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const electronPath = require('../desktop/node_modules/electron');
const PORT = 3403, BASE = `http://localhost:${PORT}`, DATA = './.testdata-parado', APPD = process.cwd() + '/.testdata-parado-app', LABEL = process.argv[2] || 'atual', SECS = +(process.env.SECS || 60), CORES = os.cpus().length;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA); rmRetry(APPD);
const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT: String(PORT), HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41403', RTC_IPS: '127.0.0.1', EXIT_WITH_PARENT: '1' }, stdio: 'ignore' });
for (let i = 0; i < 300; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(100); } }
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const ra = await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' });
const g = await api(ra.token, 'POST', '/guilds', { name: 'Parado' });
const ps = (cmd) => execFileSync('powershell', ['-NoProfile', '-Command', cmd], { windowsHide: true, maxBuffer: 64 << 20 }).toString();
function tree(root) {
  const rows = JSON.parse(ps('Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine,KernelModeTime,UserModeTime | ConvertTo-Json -Compress'));
  const kids = new Map(); for (const r of rows) { if (!kids.has(r.ParentProcessId)) kids.set(r.ParentProcessId, []); kids.get(r.ParentProcessId).push(r); }
  const out = [], walk = (pid) => { for (const k of kids.get(pid) || []) { out.push(k); walk(k.ProcessId); } };
  const me = rows.find(r => r.ProcessId === root); if (me) out.push(me); walk(root);
  return out.map(r => ({ pid: r.ProcessId, tipo: (/--type=(\S+)/.exec(r.CommandLine || '')?.[1] || 'principal') + (/--utility-sub-type=(\S+)/.exec(r.CommandLine || '')?.[1]?.split('.').pop()?.replace(/^/, ':') || ''), cpu: (+r.KernelModeTime + +r.UserModeTime) / 1e7 }));
}
// janela da frente: a do app (na_frente) ou a barra de tarefas (fora_de_foco); o Alt solto libera a troca de foco no Windows
const front = (pid) => ps(`Add-Type -Name F -Namespace U -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h); [DllImport("user32.dll")] public static extern System.IntPtr FindWindow(string c, string n); [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, int f, int e);'; [U.F]::keybd_event(18,0,0,0); [U.F]::keybd_event(18,0,2,0); $h=${pid ? `(Get-Process -Id ${pid}).MainWindowHandle` : `[U.F]::FindWindow('Shell_TrayWnd', $null)`}; [U.F]::SetForegroundWindow($h) | Out-Null`);
// minimizar/restaurar pelo Windows (dispara o 'minimize' do Electron, como o botão da janela)
const showWin = (pid, cmd) => ps(`Add-Type -Name W -Namespace U -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c);'; $h=(Get-Process -Id ${pid}).MainWindowHandle; [U.W]::ShowWindow($h, ${cmd}) | Out-Null; "$h"`);
const app = spawn(electronPath, ['desktop', '--mute-audio', '--disable-audio-output', '--remote-debugging-port=9335', '--user-data-dir=' + APPD + '/ud'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, LC_TEST_APPDATA: APPD, LC_TEST_SERVER: BASE, LC_TEST_NO_UPDATE: '1' } });
const out = { rotulo: LABEL, segundos: SECS, fases: {} };
try {
  let b = null; for (let i = 0; i < 60 && !b; i++) { await sleep(500); try { b = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null }); } catch { } }
  if (!b) throw new Error('o app não abriu a porta de depuração');
  let page = null; for (let i = 0; i < 60 && !page; i++) { page = (await b.pages()).find(p => p.url().startsWith(BASE)); if (!page) await sleep(500); }
  await page.evaluateOnNewDocument(() => { // quem acorda a página: timers e quadros por origem
    const P = window.__probe = { n: new Map() }, NL = String.fromCharCode(10);
    const where = () => ((new Error().stack || '').split(NL)[3] || '').trim().replace(/^at /, '').replace(location.origin + '/', '').replace(/\?[^:)]*/, '');
    const count = (k) => P.n.set(k, (P.n.get(k) || 0) + 1);
    for (const name of ['setInterval', 'setTimeout']) { const f = window[name]; window[name] = function (cb, ...a) { if (typeof cb !== 'function') return f.call(this, cb, ...a); const k = name.slice(3, 4) + ' ' + where(); return f.call(this, function (...x) { count(k); return cb.apply(this, x); }, ...a); }; }
    for (const ev of ['animationstart', 'animationiteration', 'visibilitychange', 'focus', 'blur']) addEventListener(ev, (e) => count('evento ' + ev + ' ' + (e.animationName || '') + ' ' + String(e.target?.className || '').split(' ')[0]), true);
    const r = window.requestAnimationFrame; window.requestAnimationFrame = function (cb) { const k = 'quadro ' + where(); return r.call(this, (t) => { count(k); cb(t); }); };
  });
  await page.evaluate((t) => { localStorage.lc_token = t; }, ra.token); await page.reload();
  await page.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
  const cid = await page.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0).id, g.id);
  for (let i = 0; i < 120; i++) await api(ra.token, 'POST', `/channels/${cid}/messages`, { content: `mensagem ${i} — ` + 'texto de exemplo '.repeat(1 + i % 6) });
  await page.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, cid);
  // ANIM=1: um aviso "ao vivo" piscando na lista, como a conta real costuma ter algo animado (a conta vazia não anima nada)
  await sleep(3000);
  if (process.env.ANIM) await page.evaluate(() => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;left:90px;bottom:90px;z-index:50'; d.innerHTML = '<span class="live">AO VIVO</span>'; document.body.append(d); });
  await sleep(+(process.env.SETTLE || 20) * 1000);
  const cdp = await page.createCDPSession(); await cdp.send('Performance.enable');
  const metric = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  for (const fase of ['na_frente', 'fora_de_foco', 'minimizada']) {
    if (fase === 'na_frente') { front(app.pid); await sleep(2000); }
    if (fase === 'fora_de_foco') { front(0); await sleep(2000); }
    if (fase === 'minimizada') { showWin(app.pid, 6); await sleep(3000); }
    await page.evaluate(() => window.__probe.n.clear()); const m0 = await metric(), t0 = tree(app.pid);
    await sleep(SECS * 1000);
    const t1 = tree(app.pid), m1 = await metric();
    const pg = await page.evaluate(() => ({ tela: location.hash, hidden: document.hidden, foco: document.hasFocus(), acordou: [...window.__probe.n].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => v + 'x ' + k), animacoes: document.getAnimations().filter(a => a.playState === 'running').map(a => (a.animationName || a.constructor.name) + ' em ' + (a.effect?.target?.id ? '#' + a.effect.target.id : '.' + String(a.effect?.target?.className || '?').split(' ')[0])).slice(0, 15) }));
    const c0 = new Map(t0.map(x => [x.pid, x.cpu]));
    const procs = t1.map(x => ({ tipo: x.tipo, cpu: +((x.cpu - (c0.get(x.pid) ?? x.cpu)) / SECS / CORES * 100).toFixed(3) })).filter(x => x.cpu > 0).sort((a, b) => b.cpu - a.cpu);
    out.fases[fase] = { presentes: [...new Set(t1.map(x => x.tipo))].join(' '), cpu_total_pct: +procs.reduce((a, x) => a + x.cpu, 0).toFixed(3), processos: procs, pagina_ms_por_s: +(((m1.TaskDuration - m0.TaskDuration) * 1000) / SECS).toFixed(2), estilos_por_s: +((m1.RecalcStyleCount - m0.RecalcStyleCount) / SECS).toFixed(2), layouts_por_s: +((m1.LayoutCount - m0.LayoutCount) / SECS).toFixed(2), ...pg };
  }
  showWin(app.pid, 9);
  out.nucleos = CORES; console.log(JSON.stringify(out, null, 1));
  b.disconnect();
} catch (e) { console.log('erro: ' + e.message); }
finally { try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { } srv.kill(); await sleep(1500); rmRetry(DATA); try { rmRetry(APPD); } catch { } }
if (out.fases.minimizada) { fs.mkdirSync('.testshots', { recursive: true }); fs.writeFileSync(`.testshots/parado-${LABEL}.json`, JSON.stringify(out, null, 1)); }
process.exit(0);
