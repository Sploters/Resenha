// Configurações no celular (public/settings.js, public/mobile.css), em 390x844 com toque:
// 1) A aba Você abre a lista de seções na tela toda (sem a seção ao lado), itens com 48 px e X com 44 px.
// 2) Tocar numa seção abre a seção na tela toda, com ‹ e o nome no topo; voltar do celular mostra a lista; outro voltar fecha.
// 3) O ‹ do topo também volta para a lista; abrir direto numa seção (Notificações) e voltar mostra a lista.
// 4) Botões, escolhas, deslizantes e campos com 44 px; chave e (i) com área de toque de 44 px; nenhuma seção rola de lado.
// 5) Computador (1440x900): lista e seção lado a lado como antes, sem ‹.
// Uso: node scripts/mobile-settings-test.mjs  (capturas em .testshots/mset-*.png)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('mobset', 3499, 41799, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const r0 = await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' }); await call(r0.token, 'PATCH', '/me', {});
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
const st = (p) => p.evaluate(() => { const s = document.getElementById('settings'), nav = s?.querySelector('.nav'), ct = s?.querySelector('.content'); return s && { sub: s.classList.contains('sub'), nav: !!nav?.offsetHeight, content: !!ct?.offsetHeight, title: s.querySelector('.mset-head b')?.textContent || null, over: history.state?.lcOver || 0 }; });
try {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; localStorage.lc_pwa_later = String(Date.now()); }, r0.token);
  await p.goto(`${BASE}/#/@me`); await p.waitForSelector('#mnav [data-tab=me]'); await sleep(1000);
  const over0 = await p.evaluate(() => history.state?.lcOver || 0);
  await p.tap('#mnav [data-tab=me]'); await sleep(800);
  let s = await st(p);
  ok(s && s.nav && !s.content && !s.sub, '1) Você abre a lista de seções na tela toda', s);
  const sz = await p.evaluate(() => ({ ni: [...document.querySelectorAll('#settings .ni')].map(n => n.offsetHeight), x: document.querySelector('#settings .close').offsetHeight, w: Math.round(document.querySelector('#settings .nav').getBoundingClientRect().width) }));
  ok(sz.ni.length > 5 && sz.ni.every(hh => hh >= 48) && sz.x >= 44 && sz.w === 390, '1) itens com 48 px, X com 44 px, lista na largura toda', sz);
  await p.screenshot({ path: `${SH}/mset-1-lista.png` });
  await p.evaluate(() => [...document.querySelectorAll('#settings .ni')].find(n => /Voz e vídeo/.test(n.textContent)).setAttribute('data-t', '1')); await p.tap('#settings .ni[data-t="1"]'); await sleep(700);
  s = await st(p);
  ok(s.sub && !s.nav && s.content && s.title === 'Voz e vídeo', '2) a seção abre na tela toda com o nome no topo', s);
  ok(s.over === over0 + 2, '2) a seção tem entrada própria no histórico', { s, over0 });
  await p.screenshot({ path: `${SH}/mset-2-secao.png` });
  await p.evaluate(() => history.back()); await sleep(600);
  s = await st(p);
  ok(s && !s.sub && s.nav && s.over === over0 + 1, '2) voltar do celular mostra a lista (as configurações continuam abertas)', s);
  await p.evaluate(() => history.back()); await sleep(600);
  ok(!(await st(p)) && (await p.evaluate(() => history.state?.lcOver || 0)) === over0, '2) outro voltar fecha as configurações');
  // 3) ‹ do topo; abrir direto numa seção
  await p.evaluate(() => window.__lc.openSettings('notifications')); await sleep(800);
  s = await st(p);
  ok(s.sub && s.title === 'Notificações' && s.over === over0 + 2, '3) abrir direto em Notificações mostra a seção', s);
  await p.tap('#settings .mset-back'); await sleep(600);
  s = await st(p);
  ok(s && !s.sub && s.nav && s.over === over0 + 1, '3) ‹ volta para a lista', s);
  // 4) alvos e rolagem de lado, em todas as seções da conta
  const names = await p.evaluate(() => [...document.querySelectorAll('#settings .ni:not(.danger)')].map(n => n.textContent.trim()));
  const bad = [];
  for (const n of names) {
    await p.evaluate((n) => [...document.querySelectorAll('#settings .ni:not(.danger)')].find(x => x.textContent.trim() === n).click(), n); await sleep(500);
    const r = await p.evaluate(() => {
      const ct = document.querySelector('#settings .content'), out = [];
      if (ct.scrollWidth > ct.clientWidth + 1) out.push('rola de lado ' + ct.scrollWidth);
      for (const el of document.querySelectorAll('#settings .pane .btn, #settings .pane .seg button, #settings .pane input:not([type=checkbox]):not([type=radio]):not([type=color]), #settings .pane select')) {
        const b = el.getBoundingClientRect(); if (!b.width || getComputedStyle(el).visibility === 'hidden') continue;
        if (b.height < 44 || (el.matches('.seg button') && b.width < 44)) out.push(`${el.tagName.toLowerCase()}.${el.className} ${Math.round(b.width)}x${Math.round(b.height)}`);
      }
      // chave e (i): um toque 10 px acima da borda ainda cai nelas
      for (const el of document.querySelectorAll('#settings .pane .switch, #settings .pane .itip')) {
        const b = el.getBoundingClientRect(); if (!b.width || b.bottom < 60 || b.top > innerHeight - 60) continue;
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top - 9);
        if (hit !== el && !el.contains(hit)) out.push(`${el.className} sem área de toque`);
      }
      return out;
    });
    if (r.length) bad.push(`${n}: ${[...new Set(r)].slice(0, 4).join(', ')}`);
    await p.evaluate(() => history.back()); await sleep(400);
  }
  ok(!bad.length, `4) ${names.length} seções: alvos com 44 px e nada rolando de lado`, bad);
  await ctx.close();

  // ---------- computador ----------
  const c2 = await browser.createBrowserContext(), d = await c2.newPage();
  await d.setViewport({ width: 1440, height: 900 });
  d.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await d.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, r0.token);
  await d.goto(`${BASE}/#/@me`); await d.waitForSelector('#rail .rail-wrap'); await sleep(800);
  await d.evaluate(() => window.__lc.openSettings('voice')); await sleep(800);
  const dk = await d.evaluate(() => { const s = document.getElementById('settings'); return { mset: s.classList.contains('mset'), head: !!s.querySelector('.mset-head'), nav: Math.round(s.querySelector('.nav').getBoundingClientRect().width), content: !!s.querySelector('.content').offsetHeight, ni: s.querySelector('.ni').offsetHeight }; });
  ok(!dk.mset && !dk.head && dk.nav >= 300 && dk.content && dk.ni < 44, '5) computador: lista e seção lado a lado, sem ‹', dk);
  await c2.close();
} catch (e) { console.log('ERRO', e); fails++; }
finally { await browser.close(); console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); setTimeout(() => process.exit(fails ? 1 : 0), 200); }
