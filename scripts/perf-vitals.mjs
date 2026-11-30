// LCP e CLS da abertura (Core Web Vitals) de uma tela, como o painel de desempenho do navegador mede: conta com login,
// um servidor e interesses (seção "Para você"), fontes do Descobrir FALSAS e locais (servidor com o cache delas já cheio,
// como em produção), imagens de ~30 KB vindas de outro endereço (como as da Steam).
// Perfis (rede e CPU limitadas pelo próprio Chromium, como o DevTools faz):
//   desktop: 1350×940, CPU normal, 40 ms de latência, 10 Mbit/s (o "desktop" do Lighthouse)
//   celular: 412×823 (densidade 1,75, toque), CPU 4× mais lenta, 165 ms, 9 Mbit/s (o "4G rápido" do DevTools)
// CACHE=frio: navegador limpo a cada rodada (sem cache nem service worker). CACHE=quente: uma abertura antes, no mesmo
// perfil, e mede a seguinte (cache e service worker cheios, como quem já usa o app).
// LCP: o último 'largest-contentful-paint' antes de qualquer toque. CLS: a maior janela de mudanças (intervalo < 1 s,
// janela até 5 s), como o Chrome calcula. Mediana das rodadas; lista cada mudança e o elemento que mexeu.
// Uso: node scripts/perf-vitals.mjs   ROTA=@me/discover PERFIL=desktop|celular CACHE=frio|quente RUNS=5 [JSON=saida.json]
//      FONTES=atraso-ms (resposta lenta das fontes no servidor: o cache do servidor começa vazio) IMGS=atraso-ms (imagens
//      lentas: mostra se a chegada delas mexe no layout) SHOTS=pasta (prints)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
import { startDiscoverMock, discoverAccount } from './discover-mock.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
const ROTA = process.env.ROTA || '@me/discover', PERFIL = process.env.PERFIL || 'desktop', CACHE = process.env.CACHE || 'frio', RUNS = +(process.env.RUNS || 5);
const SLOW = +(process.env.FONTES || 0), SHOTS = process.env.SHOTS || '';
const PERFIS = {
  desktop: { vp: { width: 1350, height: 940, deviceScaleFactor: 1 }, cpu: 1, net: { latency: 40, downloadThroughput: 10e6 / 8, uploadThroughput: 10e6 / 8 } },
  celular: { vp: { width: 412, height: 823, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true }, cpu: 4, net: { latency: 165, downloadThroughput: 9e6 / 8, uploadThroughput: 1.5e6 / 8 },
    ua: 'Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36' },
};
const P = PERFIS[PERFIL]; if (!P) throw new Error('PERFIL: desktop ou celular');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const MOCK = 4591;

// fontes falsas (scripts/discover-mock.mjs) e a conta; FONTES=ms deixa o cache do servidor vazio e as fontes lentas
const mock = startDiscoverMock(MOCK, { slow: SLOW, imgSlow: +(process.env.IMGS || 0) });
const BASE = await ownServer('vitals', 3394, 41190);
fs.writeFileSync('./.testdata-vitals/discover.json', mock.conf);
const acc = { token: await discoverAccount(BASE, { warm: !SLOW }) };

// no navegador: guarda as entradas de LCP e de mudança de layout, com o elemento de cada uma
const probe = () => {
  const sel = (n) => { if (!n || n.nodeType !== 1) return n ? '#text' : null; const out = []; for (let e = n; e && e.nodeType === 1 && out.length < 4; e = e.parentElement) { let s = e.tagName.toLowerCase(); if (e.id) s += '#' + e.id; const c = [...e.classList].slice(0, 2); if (c.length) s += '.' + c.join('.'); if (e.dataset?.sec) s += `[data-sec=${e.dataset.sec}]`; out.unshift(s); if (e.id || e.dataset?.sec) break; } return out.join(' > '); };
  const rc = (r) => r && [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
  const v = window.__vitals = { lcp: [], ls: [] };
  new PerformanceObserver(l => { for (const e of l.getEntries()) v.lcp.push({ t: Math.round(e.startTime), size: e.size, url: e.url ? e.url.replace(/^https?:\/\/[^/]+/, '').slice(0, 40) : '', el: sel(e.element), lazy: e.element?.loading === 'lazy', load: Math.round(e.loadTime), render: Math.round(e.renderTime) }); }).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver(l => { for (const e of l.getEntries()) v.ls.push({ t: Math.round(e.startTime), v: e.value, input: e.hadRecentInput, src: e.sources.map(s => ({ el: sel(s.node), de: rc(s.previousRect), para: rc(s.currentRect) })) }); }).observe({ type: 'layout-shift', buffered: true });
};
const cls = (ls) => { let best = 0, cur = 0, first = 0, last = 0; for (const e of ls.filter(x => !x.input)) { if (cur && (e.t - last > 1000 || e.t - first > 5000)) cur = 0; if (!cur) first = e.t; cur += e.v; last = e.t; best = Math.max(best, cur); } return best; };
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--no-first-run'] });
const runs = [];
try {
  for (let run = 0; run < RUNS; run++) {
    const ctx = await browser.createBrowserContext();
    const open = async (measure) => {
      const p = await ctx.newPage(); await p.setViewport(P.vp); if (P.ua) await p.setUserAgent(P.ua);
      p.on('pageerror', (e) => console.log('  ERRO NA PÁGINA', e.message));
      const cdp = await p.createCDPSession(); await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', { offline: false, ...P.net });
      if (P.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: P.cpu });
      await p.evaluateOnNewDocument((t) => { try { localStorage.lc_token = t; } catch { } }, acc.token);
      if (measure) await p.evaluateOnNewDocument(probe);
      const t0 = Date.now();
      await p.goto(`${BASE}/#/${ROTA}`, { waitUntil: 'load', timeout: 120000 });
      // espera a tela assentar: sem esqueleto, sem "Procurando…", rede parada e nenhuma mudança nova por 2 s
      await p.waitForFunction(() => document.querySelector('#discoverview .dbodywrap, #home, .dmp-wrap, #msgs') && !document.querySelector('.dcard.skel, html.boot'), { timeout: 90000, polling: 100 }).catch(() => { });
      await p.waitForNetworkIdle({ idleTime: 1500, timeout: 60000 }).catch(() => { });
      for (let i = 0, n = -1; i < 40; i++) { const k = await p.evaluate(() => (window.__vitals ? window.__vitals.ls.length + window.__vitals.lcp.length : 0)); if (k === n) break; n = k; await sleep(2000); }
      if (!measure) { await p.close(); return null; }
      const v = await p.evaluate(() => ({ ...window.__vitals, imgs: [...document.images].filter(i => i.loading === 'lazy' && !i.getAttribute('width') && !i.getAttribute('height')).map(i => [...i.parentElement.classList][0] || i.parentElement.tagName).reduce((o, k) => (o[k] = (o[k] || 0) + 1, o), {}),
        api: Object.fromEntries(performance.getEntriesByType('resource').filter(r => r.name.includes('/api/discover/')).map(r => [r.name.split('/').pop(), Math.round(r.responseEnd)])),
        // linha do tempo do caminho até o LCP: o módulo do Descobrir, os pedidos das fontes e as primeiras imagens
        linha: performance.getEntriesByType('resource').filter(r => /discover|\/img\/|suggestions|lfg\/meta/.test(r.name)).slice(0, 14).map(r => `${r.name.replace(/^https?:\/\/[^/]+/, '').slice(0, 34)} ${Math.round(r.startTime)}→${Math.round(r.responseEnd)}`),
        nav: (() => { const n = performance.getEntriesByType('navigation')[0]; return { ttfb: Math.round(n.responseStart), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd) }; })() }));
      if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: `${SHOTS}/${PERFIL}-${CACHE}-${run + 1}.png` }); }
      await p.close(); return { ...v, ms: Date.now() - t0 };
    };
    if (CACHE === 'quente') await open(false);
    const v = await open(true);
    const last = v.lcp.at(-1) || {};
    runs.push({ lcp: last.t, lcpEl: last.el, lcpUrl: last.url, lcpLazy: last.lazy, lcpLoad: last.load, cls: +cls(v.ls).toFixed(4), shifts: v.ls, lcpAll: v.lcp, imgs: v.imgs, nav: v.nav, api: v.api, linha: v.linha });
    console.log(`  rodada ${run + 1}: LCP ${last.t} ms (${last.el}${last.url ? ' ' + last.url : ''}${last.lazy ? ', lazy' : ''})  CLS ${cls(v.ls).toFixed(4)}  mudanças ${v.ls.length}  api ${JSON.stringify(v.api)}`);
    await ctx.close();
  }
  const out = { rota: ROTA, perfil: PERFIL, cache: CACHE, fontesMs: SLOW, rodadas: RUNS, lcpMs: med(runs.map(r => r.lcp)), cls: +med(runs.map(r => r.cls)).toFixed(4), lcpsMs: runs.map(r => r.lcp), clss: runs.map(r => r.cls) };
  console.log(JSON.stringify(out));
  // mudanças de layout da última rodada, agrupadas pelo elemento que mexeu
  const by = {}; for (const s of runs.at(-1).shifts) for (const x of s.src) { const k = x.el; by[k] = by[k] || { n: 0, soma: 0 }; by[k].n++; by[k].soma += s.v / s.src.length; }
  console.log('  mudanças (última rodada, por elemento):'); for (const [k, x] of Object.entries(by).sort((a, b) => b[1].soma - a[1].soma).slice(0, 15)) console.log(`    ${x.soma.toFixed(4)}  ×${x.n}  ${k}`);
  console.log('  imagens lazy sem dimensões (última rodada, por classe do pai):', JSON.stringify(runs.at(-1).imgs));
  if (process.env.JSON) fs.writeFileSync(process.env.JSON, JSON.stringify({ ...out, runs }, null, 1));
} catch (e) { console.log('ERRO', e.stack); }
finally { await browser.close(); mock.close(); process.exit(0); }
