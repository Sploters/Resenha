// Abertura do site em produção, como numa 1ª visita (benchmark, não é teste da suíte): carrega a tela de entrar de
// https://resenha.io (ou URL=...) 5 vezes num navegador headless, cada vez com perfil e cache vazios, e dá a mediana de:
// primeira resposta do servidor (TTFB), primeira pintura (FCP), página pronta (DOMContentLoaded e load) e o tamanho
// baixado (bytes pela rede, já comprimidos) e o número de arquivos. Uma 6ª abertura à parte (a cobertura pesa no tempo)
// mede quanto do JS e do CSS baixado a tela de entrar usa (cobertura do Chromium). Só lê: não cria conta nem dado nenhum.
// Uso: BROWSER=... node scripts/medir-abertura-producao.mjs
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: process.env.BROWSER, headless: true });
const res = [];
for (let i = 0; i < 5; i++) {
  const ctx = await b.createBrowserContext(); const p = await ctx.newPage(); const c = await p.createCDPSession(); await c.send('Network.enable'); await c.send('Network.setCacheDisabled', { cacheDisabled: true });
  let bytes = 0, n = 0; c.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; n++; });
  await p.goto(process.env.URL || 'https://resenha.io/', { waitUntil: 'networkidle0', timeout: 60000 });
  const t = await p.evaluate(() => { const nv = performance.getEntriesByType('navigation')[0]; const fcp = performance.getEntriesByName('first-contentful-paint')[0]; return { ttfb: Math.round(nv.responseStart), dcl: Math.round(nv.domContentLoadedEventEnd), load: Math.round(nv.loadEventEnd), fcp: Math.round(fcp?.startTime || -1) }; });
  res.push({ ...t, kb: Math.round(bytes / 1024), n }); await ctx.close();
}
// cobertura: KB descomprimidos de JS e CSS do próprio site e a parte usada até a tela parar
let cob = null;
{ const ctx = await b.createBrowserContext(); const p = await ctx.newPage(); const c = await p.createCDPSession(); await c.send('Network.setCacheDisabled', { cacheDisabled: true });
  const url = process.env.URL || 'https://resenha.io/', host = new URL(url).origin;
  await Promise.all([p.coverage.startJSCoverage({ resetOnNavigation: false }), p.coverage.startCSSCoverage({ resetOnNavigation: false })]);
  await p.goto(url, { waitUntil: 'networkidle0', timeout: 60000 }); await new Promise(r => setTimeout(r, 1500));
  const [js, css] = await Promise.all([p.coverage.stopJSCoverage(), p.coverage.stopCSSCoverage()]);
  const used = (l) => { let t = 0, u = 0; for (const e of l) { if (!e.url.startsWith(host)) continue; t += e.text.length; for (const r of e.ranges) u += r.end - r.start; } return { kb: Math.round(t / 1024), usado: Math.round(u / t * 100) + '%' }; };
  cob = { js: used(js), css: used(css) }; await ctx.close(); }
const med = (k) => res.map(r => r[k]).sort((a, b) => a - b)[2];
console.log(JSON.stringify({ ttfb: med('ttfb'), fcp: med('fcp'), dcl: med('dcl'), load: med('load'), kb: med('kb'), arquivos: med('n'), cobertura: cob, runs: res }));
await b.close();
