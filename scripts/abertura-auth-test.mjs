// Abertura rápida da tela de entrar (auditoria, item 9): o index.html já traz a tela de entrar (#auth com data-pre), que
// aparece antes do JavaScript e dos estilos; o auth.js monta a de verdade no lugar, sem tirar o título da página.
//  - sem JavaScript nem CSS: título, subtítulo e cartão no mesmo lugar da tela de verdade (celular e computador; entrar,
//    /invite/ e /convite/);
//  - a tela de verdade aproveita o título (nunca sai da página) e tira os estilos da casca (html.preauth);
//  - quem está logado não vê a tela de entrar (só o esqueleto do app);
//  - trocar entre "Criar uma conta" e "Entrar" continua funcionando;
//  - no 4G simulado, o maior conteúdo (o título) aparece em menos de 2 s, sem a tela pular.
// Uso: node scripts/abertura-auth-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('aberturaauth', 3552, 41852, { DISCOVER_OFF: '1', RTC: '0' });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
// contexto novo a cada vez: o service worker de uma abertura não serve o JavaScript da seguinte
const page = async (w, hgt, mob) => { const ctx = await browser.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: w, height: hgt, isMobile: mob, hasTouch: mob }); return { p, ctx }; };
const read = (p) => p.evaluate(() => {
  const r = (s) => { const e = document.querySelector(s); if (!e) return null; const x = e.getBoundingClientRect(); return { x: Math.round(x.x), y: Math.round(x.y), w: Math.round(x.width), h: Math.round(x.height), vis: getComputedStyle(e).display !== 'none' }; };
  return { h1: r('#auth h1'), txt: document.querySelector('#auth h1')?.textContent, card: r('#auth .pa-card, #auth .auth-card'), sub: r('#auth .pa-form > p, #auth p.sub') };
});
try {
  const telas = [['/', 'Entrar no Resenha'], ['/invite/abcdef', 'Criar uma conta'], ['/convite/ABCD2345', 'Criar uma conta']];
  for (const [w, hgt, mob, nome] of [[412, 823, true, 'celular'], [1350, 940, false, 'computador']]) {
    for (const [path, titulo] of telas) {
      // casca: sem JavaScript nem CSS de fora (só o que vem no index.html)
      const a = await page(w, hgt, mob); await a.p.setRequestInterception(true);
      a.p.on('request', r => /\.(js|css)(\?|$)/.test(r.url()) ? r.abort() : r.continue());
      await a.p.goto(BASE + path, { waitUntil: 'domcontentloaded' }); const casca = await read(a.p); await a.ctx.close();
      // de verdade: o título nunca sai da página (o mesmo elemento da casca)
      const b = await page(w, hgt, mob);
      await b.p.evaluateOnNewDocument(() => { window.__h1Saiu = 0; new MutationObserver((ms) => { for (const m of ms) for (const n of m.removedNodes) if (n.nodeName === 'H1' || n.querySelector?.('h1')) window.__h1Saiu++; }).observe(document, { childList: true, subtree: true }); });
      await b.p.goto(BASE + path); await b.p.waitForSelector('#auth form.auth-form input', { timeout: 20000 });
      const real = await read(b.p), estado = await b.p.evaluate(() => ({ saiu: window.__h1Saiu, pre: document.getElementById('auth').hasAttribute('data-pre'), cls: [...document.documentElement.classList].filter(c => c.startsWith('preauth')), sk: document.querySelectorAll('#auth .pa-form, #auth .pa-card, #auth .pa-brand').length }));
      const tag = `${nome} ${path}`;
      ok(casca.h1?.vis && casca.txt === titulo && real.txt === titulo, `${tag}: a casca já mostra "${titulo}"`, { casca: casca.txt, real: real.txt });
      ok(Math.abs(casca.h1.y - real.h1.y) <= 3 && Math.abs(casca.h1.x - real.h1.x) <= 3 && Math.abs(casca.card.y - real.card.y) <= 3, `${tag}: título e cartão no mesmo lugar (a tela não pula ao montar)`, { casca: [casca.h1, casca.card], real: [real.h1, real.card] });
      ok(estado.saiu === 0 && !estado.pre && !estado.cls.length && !estado.sk, `${tag}: a tela de verdade aproveita o título e tira a casca`, estado);
      await b.ctx.close();
    }
  }

  // logado: sem a tela de entrar, só o esqueleto do app
  const reg = await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ana', password: 'Teste.senha-123' }) }).then(r => r.json());
  const c = await page(1350, 940, false); await c.p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, reg.token);
  await c.p.setRequestInterception(true); c.p.on('request', r => /\.(js|css)(\?|$)/.test(r.url()) ? r.abort() : r.continue());
  await c.p.goto(BASE, { waitUntil: 'domcontentloaded' });
  const lg = await c.p.evaluate(() => ({ auth: getComputedStyle(document.getElementById('auth')).display, boot: getComputedStyle(document.getElementById('boot')).display }));
  ok(lg.auth === 'none' && lg.boot !== 'none', 'logado: só o esqueleto do app, sem a tela de entrar', lg); await c.ctx.close();

  // trocar de tela continua funcionando depois de aproveitar a casca
  const d = await page(1350, 940, false); await d.p.goto(BASE); await d.p.waitForSelector('#auth .auth-newbtn');
  await d.p.click('#auth .auth-newbtn'); await d.p.waitForFunction(() => document.querySelector('#auth h1')?.textContent === 'Criar uma conta' && document.querySelectorAll('#auth input').length >= 3);
  await d.p.evaluate(() => [...document.querySelectorAll('#auth .auth-link')].find(a => a.textContent === 'Entrar').click());
  ok(await d.p.waitForFunction(() => document.querySelector('#auth h1')?.textContent === 'Entrar no Resenha' && document.querySelectorAll('#auth h1').length === 1 && !!document.querySelector('#auth .auth-go')).then(() => true, () => false), '"Criar uma conta" e "Entrar" trocam a tela normalmente');
  await d.ctx.close();

  // 4G simulado (1,6 Mb/s, 150 ms) e processador 4x mais lento: o maior conteúdo é o título da casca, em menos de 2 s
  for (const [w, hgt, mob, nome] of [[412, 823, true, 'celular'], [1350, 940, false, 'computador']]) {
    const e = await page(w, hgt, mob), cdp = await e.p.createCDPSession();
    await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await e.p.evaluateOnNewDocument(() => { window.__lcp = []; window.__cls = 0; new PerformanceObserver((l) => { for (const x of l.getEntries()) window.__lcp.push({ t: Math.round(x.startTime), el: x.element?.tagName }); }).observe({ type: 'largest-contentful-paint', buffered: true }); new PerformanceObserver((l) => { for (const x of l.getEntries()) if (!x.hadRecentInput) window.__cls += x.value; }).observe({ type: 'layout-shift', buffered: true }); });
    await e.p.goto(BASE); await e.p.waitForSelector('#auth form.auth-form input', { timeout: 60000 }); await new Promise(r => setTimeout(r, 1000));
    const m = await e.p.evaluate(() => ({ lcp: window.__lcp, cls: +window.__cls.toFixed(3), montou: Math.round(performance.now()) }));
    const last = m.lcp.at(-1);
    console.log(`   (${nome}: maior conteúdo ${JSON.stringify(m.lcp)}, tela de verdade montada antes de ${m.montou} ms, CLS ${m.cls})`);
    ok(last && ['H1', 'H2'].includes(last.el) && last.t < 2000, `${nome}, 4G: o maior conteúdo (o título ou, no computador, o da apresentação, os dois da casca) aparece em menos de 2 s`, m.lcp);
    ok(m.cls < 0.02, `${nome}, 4G: a tela não pula ao montar (CLS < 0,02)`, m.cls);
    await e.ctx.close();
  }
} catch (e) { console.log('  FAIL exceção', e.stack || e.message); fails++; }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\nabertura-auth-test: tudo ok');
process.exit(fails ? 1 : 0);
