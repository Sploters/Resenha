// Visual novo do celular, parte 1 (public/mobile.css "visual novo do celular, parte 1: base (M1)"):
// 1) 390x844, tema Escuro: paleta nova (fundo #0e1015, cartão #161921) e barra de abas de 64 px, abas com 52 px de
//    toque, pílula na ativa, nome com 12 px; a tela do app termina onde a barra começa.
// 2) Segurar um canal: folha com cantos de 22 px e itens com 48 px ou mais.
// 3) Aviso rápido (toast) acima da barra de abas, sem cobrir.
// 4) 360 e 430 px: nada sai da tela e os nomes das abas cabem.
// 5) Tema Claro no celular: a paleta escura não entra; as camadas saem do próprio tema.
// 6) Computador 1440 e 1024 (mouse): paleta, botões, campos, aviso e barra de abas como antes (sem a barra).
// Uso: node scripts/mobile-base-test.mjs  (capturas em .testshots/mbase-*.png)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('mobbase', 3526, 41826, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const ana = (await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' })).token;
const g = await call(ana, 'POST', '/guilds', { name: 'Turma' });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
async function page(w, h, phone, hash = '') {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport(phone ? { width: w, height: h, deviceScaleFactor: 1, isMobile: true, hasTouch: true } : { width: w, height: h });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana);
  await p.goto(BASE + hash); await p.waitForSelector('#rail .rail-wrap'); await sleep(900);
  return { ctx, p };
}
const v = (p, n) => p.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim().toLowerCase(), n);
try {
  // ---------- 1) 390, tema Escuro ----------
  const A = await page(390, 844, true, `/#/${g.id}`), p = A.p;
  if (!(await p.evaluate(() => document.getElementById('app').classList.contains('nav-open')))) { await p.evaluate(() => history.back()); await sleep(900); }
  ok(await v(p, '--bg-pri') === '#0e1015' && await v(p, '--m-s1') === '#161921', '1) paleta nova no tema Escuro', [await v(p, '--bg-pri'), await v(p, '--m-s1')]);
  const nav = await p.evaluate(() => {
    const n = document.getElementById('mnav'), r = n.getBoundingClientRect(), app = document.getElementById('app').getBoundingClientRect();
    const tabs = [...n.querySelectorAll('.mn-tab')].map(t => { const b = t.getBoundingClientRect(); return { w: b.width, h: b.height, on: t.classList.contains('on'), bg: getComputedStyle(t.querySelector('.mn-ic')).backgroundColor, fs: getComputedStyle(t.querySelector('.mn-l')).fontSize }; });
    return { h: r.height, top: r.top, appBottom: app.bottom, tabs };
  });
  await p.screenshot({ path: `${SH}/mbase-1-lista.png` });
  ok(nav.h === 64, '1) barra de abas com 64 px', nav.h);
  ok(Math.abs(nav.appBottom - nav.top) <= 1, '1) a tela termina onde a barra começa', [nav.appBottom, nav.top]);
  ok(nav.tabs.length === 5 && nav.tabs.every(t => t.h >= 52 && t.w >= 44), '1) 5 abas com área de toque de 52 px ou mais', nav.tabs.map(t => [t.w, t.h]));
  ok(nav.tabs.every(t => t.fs === '12px'), '1) nome das abas com 12 px', nav.tabs.map(t => t.fs));
  const on = nav.tabs.find(t => t.on);
  ok(on && on.bg !== 'rgba(0, 0, 0, 0)' && nav.tabs.filter(t => !t.on).every(t => t.bg === 'rgba(0, 0, 0, 0)'), '1) pílula só na aba ativa', nav.tabs.map(t => t.bg));
  // 2) folha do canal
  const c = await p.evaluate(() => { const el = [...document.querySelectorAll('#side .ch:not(.dmrow):not(.onb-row)')].find(e => { const r = e.getBoundingClientRect(); return r.width && r.top > 0 && r.bottom < innerHeight; }); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  ok(!!c, '2) canal à vista na lista', c);
  if (c) {
    await p.touchscreen.touchStart(c.x, c.y); await sleep(700); await p.touchscreen.touchEnd(); await sleep(600);
    const sh = await p.evaluate(() => { const m = document.querySelector('.menu.as-sheet:not(.leaving)'); if (!m) return null; const its = [...m.querySelectorAll('.it')].filter(i => i.getBoundingClientRect().height); return { r: getComputedStyle(m).borderTopLeftRadius, min: Math.min(...its.map(i => i.getBoundingClientRect().height)), n: its.length }; });
    await p.screenshot({ path: `${SH}/mbase-2-folha.png` });
    ok(sh && sh.r === '22px', '2) folha com cantos de 22 px', sh);
    ok(sh && sh.n > 2 && sh.min >= 48, '2) itens da folha com 48 px ou mais', sh);
    if (sh) { await p.evaluate(() => history.back()); await sleep(600); }
  }
  // 3) aviso rápido acima das abas
  const t3 = await p.evaluate(async () => { (await window.__lc.import('state.js')).toast('Aviso de teste'); await new Promise(r => setTimeout(r, 450)); const t = document.getElementById('toast')?.getBoundingClientRect(), n = document.getElementById('mnav').getBoundingClientRect(); return t && { bottom: t.bottom, nav: n.top }; });
  ok(t3 && t3.bottom <= t3.nav, '3) aviso rápido acima da barra de abas', t3);
  await A.ctx.close();

  // ---------- 4) 360 e 430 ----------
  for (const w of [360, 430]) {
    const B = await page(w, 800, true);
    const r = await B.p.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, cut: [...document.querySelectorAll('#mnav .mn-l')].filter(l => l.scrollWidth > l.clientWidth + 1).map(l => l.textContent) }));
    ok(r.over <= 0 && !r.cut.length, `4) ${w} px: nada sai da tela e os nomes das abas cabem`, r);
    await B.ctx.close();
  }

  // ---------- 5) tema Claro no celular ----------
  const C = await page(390, 844, true);
  await C.p.evaluate(async () => { const m = await window.__lc.import('state.js'); window.__lc.S.prefs.theme = 'light'; m.applyTheme(); });
  await sleep(300);
  const l5 = { pri: await v(C.p, '--bg-pri'), s1: await v(C.p, '--m-s1'), theme: await C.p.evaluate(() => document.documentElement.dataset.theme) };
  ok(l5.theme === 'light' && l5.pri !== '#0e1015' && l5.s1 && l5.s1 !== '#161921', '5) tema Claro: sem a paleta escura, camadas do próprio tema', l5);
  await C.ctx.close();

  // ---------- 6) computador ----------
  for (const w of [1440, 1024]) {
    const D = await page(w, 900, false), q = D.p;
    const d = await q.evaluate(async () => {
      const cs = (el) => el && getComputedStyle(el), root = getComputedStyle(document.documentElement);
      (await window.__lc.import('state.js')).toast('Aviso de teste'); await new Promise(r => setTimeout(r, 300));
      const b = document.querySelector('.btn');
      return { pri: root.getPropertyValue('--bg-pri').trim().toLowerCase(), float: root.getPropertyValue('--bg-float').trim().toLowerCase(), nav: cs(document.getElementById('mnav'))?.display || 'sem', toast: cs(document.getElementById('toast'))?.bottom, btn: b ? cs(b).borderTopLeftRadius : '?', tap: root.webkitTapHighlightColor };
    });
    ok(d.pri === '#1b1c21' && d.float === '#0b0c0f', `6) ${w} px: paleta do computador como antes`, d);
    ok(d.nav === 'none' || d.nav === 'sem', `6) ${w} px: sem barra de abas`, d.nav);
    ok(d.toast === '88px', `6) ${w} px: aviso rápido no lugar de antes`, d.toast);
    ok(d.btn === '6px', `6) ${w} px: botões com os cantos de antes`, d.btn);
    await D.ctx.close();
  }
} catch (e) { console.log('ERRO', e); fails++; }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
