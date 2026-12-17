// 1ª entrada na chamada no APP DESKTOP (Electron) logo depois de abrir (benchmark, não é teste da suíte; só Windows).
// A cada rodada abre o app desta pasta (desktop/) a frio, com perfil novo, contra um servidor de teste local com SFU,
// entra numa sala de voz e mede: tempo do clique em "Entrar" até a voz ficar pronta (transportes do SFU criados) e a
// conexão de mídia completa (conectou) e a maior trava da página nesse intervalo (maior intervalo entre dois quadros; com a página livre fica perto de 16 ms).
// Também mede a abertura: do processo novo até a tela de entrar carregada (abrir) e, já logado, de recarregar até os
// servidores na tela (pronto). Microfone de mentira: nunca abre o do PC. O app fica fora da tela (desktop/testhide.js).
// Uso: node scripts/desktop-firstjoin-bench.mjs [rótulo] [rodadas=3] [espera em s antes de entrar, separadas por vírgula=0,20]
import { rmRetry } from './rmretry.mjs';
import { watchSetups } from './tmpsetup.mjs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import puppeteer from 'puppeteer-core';
const require = createRequire(import.meta.url);
const electronPath = require('../desktop/node_modules/electron');
const PORT = 3403, BASE = `http://localhost:${PORT}`, DATA = './.testdata-1chamada', APPD = process.cwd() + '/.testdata-1chamada-app';
const LABEL = process.argv[2] || 'atual', RUNS = +(process.argv[3] || 3), WAITS = (process.argv[4] || '0,20').split(',').map(Number);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA); const dropSetups = watchSetups();
const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT: String(PORT), HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41403', RTC_IPS: '127.0.0.1', EXIT_WITH_PARENT: '1' }, stdio: 'ignore' });
for (let i = 0; i < 300; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(100); } }
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const ra = await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' });
const g = await api(ra.token, 'POST', '/guilds', { name: 'Chamada' });
const rows = [];
try {
  for (const wait of WAITS) for (let run = 1; run <= RUNS; run++) {
    rmRetry(APPD);
    const t0 = Date.now(), app = spawn(electronPath, ['desktop', '--mute-audio', '--disable-audio-output', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--remote-debugging-port=9335', '--user-data-dir=' + APPD + '/ud'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, LC_TEST_APPDATA: APPD, LC_TEST_NO_UPDATE: "1", LC_TEST_SERVER: BASE } });
    let b = null;
    try {
      for (let i = 0; i < 60 && !b; i++) { await sleep(500); try { b = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9335', defaultViewport: null }); } catch { } }
      if (!b) throw new Error('o app não abriu a porta de depuração');
      let page = null; for (let i = 0; i < 60 && !page; i++) { page = (await b.pages()).find(p => p.url().startsWith(BASE)); if (!page) await sleep(500); }
      await page.waitForFunction(() => document.readyState === 'complete', { timeout: 60000 }); const abrir = Date.now() - t0; // processo novo até a tela de entrar carregada
      await page.evaluate((t) => { localStorage.lc_token = t; }, ra.token); const t1 = Date.now(); await page.reload();
      await page.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 }); const pronto = Date.now() - t1; // já logado: recarregar até os servidores na tela
      const vch = (await page.evaluate((id) => window.__lc.S.guilds.get(id).channels, g.id)).find(c => c.type === 2);
      await page.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, vch.id);
      await sleep(600 + wait * 1000);
      const r = await page.evaluate(() => new Promise((done) => {
        let last = performance.now(), gap = 0, ready = 0; const t0 = last;
        const frame = () => { const n = performance.now(); gap = Math.max(gap, n - last); last = n; const s = window.__lc.voice?.sfu; if (s?.ready) ready ||= n - t0; if (s?.send?.connectionState === 'connected') return done({ join: ready, media: n - t0, gap }); if (n - t0 > 60000) return done({ join: -1, gap, err: window.__lc.voice?.error || '' }); requestAnimationFrame(frame); };
        requestAnimationFrame(frame);
        [...document.querySelectorAll('#stage .btn')].find(x => /Entrar/.test(x.textContent)).click();
      }));
      rows.push({ label: LABEL, wait, run, abrir, pronto, join: Math.round(r.join), conectou: Math.round(r.media || -1), trava: Math.round(r.gap), ...(r.err ? { err: r.err } : {}) });
      console.log(JSON.stringify(rows.at(-1)));
    } finally { try { await b?.disconnect(); } catch { } app.kill(); await sleep(1500); }
  }
} finally { srv.kill(); dropSetups(); }
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
for (const wait of WAITS) { const r = rows.filter(x => x.wait === wait); console.log(`${LABEL} | entrar ${wait}s depois de abrir | mediana: abrir ${med(r.map(x => x.abrir))} ms, pronto logado ${med(r.map(x => x.pronto))} ms, até entrar ${med(r.map(x => x.join))} ms, tela travada ${med(r.map(x => x.trava))} ms | rodadas ${r.length}`); }
process.exit(0);
