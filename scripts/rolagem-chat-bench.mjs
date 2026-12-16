// Rolagem do chat com histórico longo (polimento, etapa 3, item 2; benchmark, não é teste da suíte). Canal com 5.000
// mensagens (scripts/load/seed.mjs com MSGS=5000); abre no fim e rola para cima sem parar por SECS segundos (o chat busca
// as páginas antigas no caminho), com a CPU normal e 4x mais lenta. Mede os quadros da página (requestAnimationFrame):
// quadros por segundo, o quadro p95, quantos passaram de 50 ms (travadinha visível), o tempo das tarefas longas, quantas
// mensagens ficam no chat e quantas a rolagem percorreu.
// Uso: BROWSER=... node scripts/rolagem-chat-bench.mjs   (SECS=12)
import puppeteer from 'puppeteer-core';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3336, BASE = `http://localhost:${PORT}`, DIR = './.testdata-rolagem', SECS = +(process.env.SECS || 12);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
if (!fs.existsSync(DIR + '/load.json')) execFileSync(process.execPath, ['scripts/load/seed.mjs', '40'], { windowsHide: true, env: { ...process.env, DATA_DIR: DIR, MSGS: '5000' }, stdio: 'ignore' });
const meta = JSON.parse(fs.readFileSync(DIR + '/load.json', 'utf8')), CID = meta.channels[3];
const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT: String(PORT), HTTPS: '0', DATA_DIR: DIR, RTC: '0', DISCOVER_OFF: '1' }, stdio: 'ignore' });
process.on('exit', () => { try { srv.kill(); } catch { } });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const browser = await puppeteer.launch({ executablePath: process.env.BROWSER, headless: 'new', args: ['--no-sandbox'] });
const out = {};
try {
  for (const cpu of [1, 4]) {
    const runs = [];
    for (let r = 0; r < 3; r++) {
      const ctx = await browser.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: 1440, height: 900 });
      await p.evaluateOnNewDocument(() => { localStorage.lc_token = 'load-0'; });
      if (process.env.CSS) await p.evaluateOnNewDocument((css) => { addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: css }))); }, process.env.CSS); // experimento
      await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap', { timeout: 120000 });
      await p.evaluate((gid, cid) => window.__lc.go(gid, cid), meta.guild, CID);
      await p.waitForFunction(() => document.querySelectorAll('#msgs .msg').length >= 50, { timeout: 60000 }); await sleep(1500);
      const cdp = await p.createCDPSession(); await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
      runs.push(await p.evaluate((secs) => new Promise((res) => {
        const box = document.querySelector('#msgs'), frames = [], seen = new Set(); let long = 0, last = performance.now(); const t0 = last;
        const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) long += e.duration; }); po.observe({ type: 'longtask', buffered: false });
        const step = (t) => {
          frames.push(t - last); last = t;
          box.scrollTop -= 40; // ~2.400 px/s a 60 quadros: uma rolagem rápida de roda do mouse
          for (const e of box.querySelectorAll(':scope > [data-mid]')) seen.add(e.dataset.mid);
          if (t - t0 < secs * 1000) requestAnimationFrame(step);
          else { po.disconnect(); const s = frames.slice(1).sort((a, b) => a - b);
            res({ fps: Math.round(frames.length / ((t - t0) / 1000)), p95: Math.round(s[Math.floor(s.length * 0.95)]), acima50: s.filter(x => x > 50).length, longasMs: Math.round(long), noChat: box.querySelectorAll(':scope > [data-mid]').length, percorridas: seen.size }); }
        };
        requestAnimationFrame(step);
      }), SECS));
      await ctx.close();
    }
    const med = (k) => runs.map(x => x[k]).sort((a, b) => a - b)[1];
    out['cpu' + cpu] = { fps: med('fps'), p95ms: med('p95'), quadrosAcima50: med('acima50'), tarefasLongasMs: med('longasMs'), noChat: med('noChat'), percorridas: med('percorridas'), runs };
  }
  console.log(JSON.stringify(out));
} catch (e) { console.log('ERRO', e.message); }
finally { await browser.close(); process.exit(0); }
