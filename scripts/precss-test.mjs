// CSS só da tela de entrar (server/csssubset.js, meta lc-precss): a abertura sem conta logada baixa ~1/8 do CSS do app,
// e a tela tem que sair IGUAL à com o CSS inteiro. Para cada estado da tela (entrar e criar conta, no computador e no
// celular, senha errada, recuperar senha, entrar com o celular por QR, campo em foco, tema claro do sistema), compara o
// estilo calculado (getComputedStyle, com ::before e ::after) de cada elemento visível com o CSS novo e com o inteiro
// (o pedido do CSS novo respondido com o inteiro). Depois: entrar troca pelo CSS inteiro antes de montar o app.
// Uso: node scripts/precss-test.mjs
// tempo-ci: 60
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('precss', 3556, 41856, { DISCOVER_OFF: '1', RTC: '0', STATIC_BUNDLE: '' });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
const html = await (await fetch(BASE + '/')).text();
const meta = (n) => new RegExp(`<meta name="${n}" content="([^"]*)">`).exec(html)?.[1];
const FULL = meta('lc-css'), PRE = meta('lc-precss');
const fullCss = await (await fetch(BASE + FULL)).text(), preCss = await (await fetch(BASE + PRE)).text();
// estilo de cada elemento visível (e dos ::before/::after), sem as propriedades que mudam sozinhas (animação, cursor do campo)
const snap = () => document.fonts.ready.then(() => {
  const skip = /^(transition|animation|d$)/, out = {}; // d: o desenho do QR (código novo a cada vez)
  const all = [...document.querySelectorAll('body *')].filter(e => e.getClientRects().length && !e.closest('#boot'));
  all.forEach((e, i) => {
    const key = i + ':' + e.tagName + (e.id ? '#' + e.id : '') + '.' + [...e.classList].join('.');
    for (const ps of [null, '::before', '::after']) {
      const cs = getComputedStyle(e, ps); if (ps && (cs.content === 'none' || cs.content === 'normal')) continue;
      const o = {}; for (let k = 0; k < cs.length; k++) { const p = cs[k]; if (!skip.test(p)) o[p] = cs.getPropertyValue(p); }
      out[key + (ps || '')] = o;
    }
  });
  return out;
});
const diff = (a, b) => { const d = []; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { if (!a[k] || !b[k]) { d.push(k + ' só num'); continue; } for (const p in b[k]) if (a[k][p] !== b[k][p]) d.push(`${k} ${p}: ${a[k][p]} ≠ ${b[k][p]}`); } return d; };
// passos de cada estado (na página já com a tela de entrar montada)
const click = (sel) => (p) => p.evaluate((s) => { const e = document.querySelector(s); e?.click(); return !!e; }, sel);
let erradas = 0;
const estados = [
  ['entrar', async () => true],
  ['campo em foco', (p) => p.evaluate(() => { const i = document.querySelector('#auth input'); i?.focus(); return !!i; })],
  ['criar conta', click('#auth .auth-newbtn')],
  ['senha errada', async (p) => { await p.type('#auth input[autocomplete=username]', 'ninguem' + (++erradas)); // nome novo a cada vez: 5 erros seguidos no mesmo nome travam (outra mensagem)
    await p.type('#auth input[type=password]', 'Errada.senha-123'); await p.click('#auth .auth-go'); await sleep(1200); return true; }],
  ['recuperar senha', click('#auth .auth-forgot-l')],
  ['entrar com o celular (QR)', click('#auth .auth-qrbtn')],
];
const abrir = async (w, hgt, mob, scheme, inteiro) => {
  const ctx = await browser.createBrowserContext(); const p = await ctx.newPage();
  await p.setViewport({ width: w, height: hgt, isMobile: mob, hasTouch: mob });
  await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
  await p.setRequestInterception(true);
  const css = [];
  p.on('request', r => { const u = new URL(r.url()).pathname; if (u.endsWith('.css')) css.push(u); if (inteiro && u === PRE) r.respond({ status: 200, contentType: 'text/css; charset=utf-8', body: fullCss }); else r.continue(); });
  await p.goto(BASE + '/'); await p.waitForSelector('#auth input[autocomplete=username]', { timeout: 30000 }); await sleep(400);
  return { p, ctx, css };
};
try {
  ok(!!FULL && !!PRE && preCss.length > 1000 && preCss.length < fullCss.length / 4, 'página com os dois CSS (lc-css e lc-precss), o da tela de entrar bem menor', { full: fullCss.length, pre: preCss.length });
  const telas = [[1440, 900, false, 'dark', 'computador'], [412, 823, true, 'dark', 'celular'], [1440, 900, false, 'light', 'computador, tema claro']];
  for (const [w, hgt, mob, scheme, nome] of telas) {
    for (const [estado, passo] of estados) {
      const r = [];
      for (const inteiro of [false, true]) {
        const x = await abrir(w, hgt, mob, scheme, inteiro);
        try {
          if (!await passo(x.p)) { r.push(null); continue; }
          await sleep(500);
          r.push({ s: await x.p.evaluate(snap), css: x.css });
        } finally { await x.ctx.close(); }
      }
      if (!r[0] || !r[1]) { ok(false, `${nome}, ${estado}: não deu para chegar no estado`); continue; }
      const d = diff(r[0].s, r[1].s);
      ok(!d.length && Object.keys(r[0].s).length > 5, `${nome}, ${estado}: igual ao CSS inteiro (${Object.keys(r[0].s).length} elementos)`, d.slice(0, 6));
      if (estado === 'entrar' && nome === 'computador') ok(r[0].css.length === 1 && r[0].css[0] === PRE, 'sem conta logada: só o CSS da tela de entrar', r[0].css);
    }
  }
  // entrar: o CSS inteiro no lugar e o app monta com ele (o da tela de entrar sai)
  const reg = await (await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'precss', password: 'Teste.senha-123' }) })).json();
  ok(!!reg.token, 'conta de teste criada');
  const x = await abrir(1440, 900, false, 'dark', false);
  try {
    const errs = []; x.p.on('pageerror', e => errs.push(e.message));
    await x.p.type('#auth input[autocomplete=username]', 'precss'); await x.p.type('#auth input[type=password]', 'Teste.senha-123'); await x.p.click('#auth .auth-go');
    await x.p.waitForSelector('#rail .rail-wrap', { timeout: 30000 });
    const st = await x.p.evaluate((pre, full) => ({ links: [...document.querySelectorAll('link[rel=stylesheet]')].map(l => l.getAttribute('href')), loaded: [...document.styleSheets].some(s => s.href?.endsWith(full)), pre }), PRE, FULL);
    ok(st.links.length === 1 && st.links[0] === FULL && st.loaded, 'depois de entrar: só o CSS inteiro, já carregado', st.links);
    ok(!errs.length, 'sem erro na página ao entrar', errs.slice(0, 3));
  } finally { await x.ctx.close(); }
  // logado: abre direto com o CSS inteiro, sem baixar o da tela de entrar
  const y = await browser.createBrowserContext(); const q = await y.newPage(); const css = [];
  q.on('request', r => { const u = new URL(r.url()).pathname; if (u.endsWith('.css')) css.push(u); });
  await q.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, reg.token);
  await q.goto(BASE + '/'); await q.waitForSelector('#rail .rail-wrap', { timeout: 30000 });
  ok(css.length === 1 && css[0] === FULL, 'logado: só o CSS inteiro', css);
  await y.close();
} catch (e) { ok(false, 'erro: ' + e.message); }
finally { await browser.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo');
process.exit(fails ? 1 : 0);
