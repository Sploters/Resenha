// App Android (mobile/, Capacitor abrindo o site): a página reconhece o app e manda links para fora (public/pwa.js).
// 1) Navegador comum: sem html.native-app; window.open é o do navegador.
// 2) "App" (user agent com ResenhaApp/Android e ponte do Capacitor de mentira): html.native-app; sem "Instalar" nem cartão.
// 3) No app, link de outro site, nova aba e download vão para o navegador do celular (Browser.open) sem trocar a página;
//    link interno comum e clique que a página já tratou continuam na página; blob: segue o caminho normal.
// Uso: node scripts/native-app-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('nativeapp', 3524, 41824, { DISCOVER_OFF: '1' });
const r = await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ana', password: 'Teste.senha-123' }) }).then(x => x.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
async function page(app) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  if (app) await p.setUserAgent((await browser.userAgent()) + ' ResenhaApp/Android');
  await p.evaluateOnNewDocument((t, app) => {
    localStorage.lc_token = t; window.__calls = [];
    if (app) window.Capacitor = { isNativePlatform: () => true, nativePromise: (pl, m, o) => { window.__calls.push([pl, m, o.url]); return Promise.resolve(); } };
  }, r.token, app);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); await sleep(600);
  return { ctx, p };
}
try {
  // 1) navegador comum
  const A = await page(false);
  const a1 = await A.p.evaluate(async () => { const m = await window.__lc.import('pwa.js'); return { cls: document.documentElement.classList.contains('native-app'), nat: m.nativeApp(), native: /\[native code\]/.test(String(window.open)) }; });
  ok(!a1.cls && !a1.nat && a1.native, '1) navegador comum não vira app', a1);
  await A.ctx.close();

  // 2) e 3) app
  const B = await page(true), p = B.p;
  const b2 = await p.evaluate(async () => {
    const m = await window.__lc.import('pwa.js'); m.showCard(true);
    return { cls: document.documentElement.classList.contains('native-app'), nat: m.nativeApp(), inst: m.canInstall(), card: !!document.querySelector('.pwacard') };
  });
  ok(b2.cls && b2.nat, '2) app: html.native-app', b2);
  ok(!b2.inst && !b2.card, '2) app: sem "Instalar" nem cartão de instalar', b2);
  const b3 = await p.evaluate(async () => {
    const m = await window.__lc.import('pwa.js'), href0 = location.href, out = {};
    const click = (attrs, prevent) => {
      const a = document.createElement('a'); Object.assign(a, attrs); a.textContent = 'x'; document.body.append(a);
      if (prevent) a.addEventListener('click', (e) => e.preventDefault());
      const n = window.__calls.length; const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }); a.dispatchEvent(ev); a.remove();
      return { sent: window.__calls.length > n ? window.__calls.at(-1) : null, stopped: ev.defaultPrevented };
    };
    out.win = window.open('https://example.com/a', '_blank', 'noopener'); out.winCall = window.__calls.at(-1);
    out.ext = click({ href: 'https://example.com/b', target: '_blank', rel: 'noopener' });
    out.dl = click({ href: '/files/abc.txt?download=1', download: 'abc.txt' });
    out.tab = click({ href: '/privacidade', target: '_blank' });
    out.same = location.href === href0;
    out.inner = click({ href: '#/@me' });
    out.handled = click({ href: 'https://example.com/c', target: '_blank' }, true);
    out.blob = m.openOutside('blob:' + location.origin + '/x');
    return out;
  });
  ok(b3.win === null && b3.winCall?.[0] === 'Browser' && b3.winCall?.[2] === 'https://example.com/a', '3) window.open vai para o navegador do celular', b3.winCall);
  ok(b3.ext.sent?.[2] === 'https://example.com/b' && b3.ext.stopped, '3) link de outro site abre fora', b3.ext);
  ok(b3.dl.sent?.[2]?.endsWith('/files/abc.txt?download=1') && b3.dl.stopped, '3) download abre fora (o navegador baixa)', b3.dl);
  ok(b3.tab.sent?.[2]?.endsWith('/privacidade') && b3.tab.stopped, '3) nova aba do próprio site abre fora', b3.tab);
  ok(!b3.inner.sent, '3) link interno comum continua no app (o roteador da página cuida)', b3.inner);
  ok(!b3.handled.sent, '3) clique que a página já tratou não abre de novo', b3.handled);
  ok(b3.blob === false, '3) blob: segue o caminho normal', b3.blob);
  ok(b3.same, '3) os links de fora não tiraram a página do lugar');
  await B.ctx.close();
} catch (e) { console.log('ERRO', e); fails++; }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
