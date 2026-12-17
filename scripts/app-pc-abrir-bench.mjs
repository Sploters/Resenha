// Abertura do APP DE PC (Electron) como no dia a dia (benchmark, não é teste da suíte; só Windows): a conta já logada, o
// mesmo perfil de uma abertura para a outra (cache em disco quente) e o último canal aberto. Mede do processo novo até:
// Electron pronto, página montada e carregada (main.log), app na tela (servidores) e as mensagens do último canal.
// A 1ª rodada é a 1ª abertura do PC (perfil novo, até a tela de entrar). Servidor de teste local, canal com 120 mensagens.
// O app fica fora da tela (desktop/testhide.js). Uso: node scripts/app-pc-abrir-bench.mjs [rótulo] [rodadas=5]
import { rmRetry } from './rmretry.mjs';
import { watchSetups } from './tmpsetup.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const electronPath = require('../desktop/node_modules/electron');
const PORT = 3404, BASE = `http://localhost:${PORT}`, DATA = './.testdata-abrirpc', APPD = process.cwd() + '/.testdata-abrirpc-app';
const LABEL = process.argv[2] || 'atual', RUNS = +(process.argv[3] || 5), LOG = APPD + '/Resenha/main.log';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA); rmRetry(APPD); const dropSetups = watchSetups();
const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT: String(PORT), HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41404', RTC_IPS: '127.0.0.1', EXIT_WITH_PARENT: '1' }, stdio: 'ignore' });
for (let i = 0; i < 300; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(100); } }
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const ra = await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' });
const g = await api(ra.token, 'POST', '/guilds', { name: 'Abrir' });
const chans = await api(ra.token, 'GET', `/guilds/${g.id}/channels`), cid = (Array.isArray(chans) ? chans : chans.channels || []).find(c => c.type === 0)?.id;
for (let i = 0; i < 120; i++) for (let k = 0; k < 30; k++) { if ((await api(ra.token, 'POST', `/channels/${cid}/messages`, { content: `mensagem ${i} — ` + 'texto de exemplo '.repeat(1 + i % 6) })).id) break; await sleep(500); } // limite de mensagens por pessoa: espera e tenta de novo

// abre o app e devolve o navegador (CDP), a página do servidor e a hora em que o processo nasceu
async function open() {
  const t0 = Date.now(), app = spawn(electronPath, ['desktop', '--mute-audio', '--disable-audio-output', '--remote-debugging-port=9336', '--user-data-dir=' + APPD + '/ud'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, LC_TEST_APPDATA: APPD, LC_TEST_NO_UPDATE: '1', LC_TEST_SERVER: BASE } });
  let b = null; for (let i = 0; i < 400 && !b; i++) { await sleep(25); try { b = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9336', defaultViewport: null }); } catch { } }
  if (!b) throw new Error('o app não abriu a porta de depuração');
  let page = null; for (let i = 0; i < 400 && !page; i++) { page = (await b.pages()).find(p => p.url().startsWith(BASE)); if (!page) await sleep(25); }
  if (!page) throw new Error('a página do servidor não abriu');
  return { t0, app, b, page };
}
async function close({ app, b }) {
  const gone = new Promise(r => app.once('exit', r));
  try { await b.close(); } catch { } // fecha como quem sai do app: o perfil (login, último canal) fica gravado
  if (await Promise.race([gone.then(() => true), sleep(8000).then(() => false)]) === false) try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { }
  await sleep(1000);
}
// marcos do main.log desta abertura (ms desde que o processo abriu)
function marks(from) {
  const txt = fs.readFileSync(LOG, 'utf8').slice(from), at = (re) => +(re.exec(txt)?.[1] ?? NaN);
  return { electron: at(/abertura (\d+) ms: Electron pronto/), pedida: at(/abertura (\d+) ms: carregando/), montada: at(/abertura (\d+) ms: página montada/), carregada: at(/abertura (\d+) ms: página carregada/) };
}
const rows = [];
let first = null;
try {
  // 1ª abertura do PC: perfil novo, até a tela de entrar; depois entra e abre o canal (fica guardado como o último)
  { const o = await open(); first = o;
    await o.page.waitForFunction(() => document.readyState === 'complete' && document.querySelector('#auth'), { timeout: 60000, polling: 'raf' });
    const nav = await o.page.evaluate(() => performance.timeOrigin + performance.now());
    rows.push({ rodada: 0, tela: 'entrar (perfil novo)', total: Math.round(nav - o.t0), ...marks(0) });
    console.log(JSON.stringify(rows.at(-1)));
    await o.page.evaluate((t) => { localStorage.lc_token = t; }, ra.token); await o.page.reload();
    await o.page.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 }).catch(async (e) => { console.log(await o.page.evaluate(() => location.href + ' ' + !!window.__lc + ' ' + document.body.className)); throw e; });
    await o.page.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, cid);
    await o.page.waitForFunction(() => document.querySelectorAll('#msgs .msg').length > 20, { timeout: 60000 });
    await sleep(3000); await close(o); first = null; }
  for (let run = 1; run <= RUNS; run++) {
    const from = fs.statSync(LOG).size, o = await open();
    try {
      const r = await o.page.evaluate(() => new Promise((done) => {
        const ok = { app: () => window.__lc?.S?.synced && document.querySelector('#app:not(.hidden)'), canal: () => document.querySelectorAll('#msgs .msg').length > 20 };
        const out = { origin: performance.timeOrigin, tarde: !!ok.canal() }, t = performance.now();
        const f = () => { const n = performance.now(); if (out.app == null && ok.app()) out.app = n; if (ok.canal()) { out.canal = n; const e = performance.getEntriesByType('resource').find(x => /\/messages\?limit=50$/.test(x.name)); if (e) out.msgs = [e.startTime, e.responseEnd]; return done(out); } if (n - t > 60000) return done(out); requestAnimationFrame(f); };
        f();
      }));
      const m = marks(from), row = { rodada: run, tela: 'último canal (logado)', electron: m.electron, pedida: m.pedida, montada: m.montada, carregada: m.carregada, app: Math.round(r.origin + r.app - o.t0), canal: Math.round(r.origin + r.canal - o.t0), mensagens: r.msgs?.map(x => Math.round(r.origin + x - o.t0)).join('-'), ...(r.tarde ? { tarde: true } : {}) };
      rows.push(row); console.log(JSON.stringify(row));
    } finally { await close(o); }
  }
} catch (e) { console.log('erro: ' + e.message); }
finally {
  if (first) await close(first).catch(() => { });
  srv.kill(); await sleep(1500); rmRetry(DATA); try { rmRetry(APPD); } catch { } dropSetups();
}
const med = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s[s.length >> 1]; }, logged = rows.filter(r => r.rodada > 0);
const res = { rotulo: LABEL, primeira_abertura: rows[0], mediana_logado: Object.fromEntries(['electron', 'pedida', 'montada', 'carregada', 'app', 'canal'].map(k => [k, med(logged.map(r => r[k]))])), rodadas: logged.length };
console.log(JSON.stringify(res));
fs.mkdirSync('.testshots', { recursive: true }); fs.writeFileSync(`.testshots/abrir-pc-${LABEL}.json`, JSON.stringify({ ...res, linhas: rows }, null, 1));
process.exit(0);
