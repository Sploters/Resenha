// Celular deitado e telas bem estreitas (public/phone.js e os @media do celular):
// 1) 844x390 com toque (celular deitado): interface do celular — lista na tela toda com as abas de baixo, conversa com ‹
//    e sem a lista ao lado, menus em folha; nada clicável visível abaixo de 44 px nessas telas.
// 2) 320x640 com toque: botões da chamada com 44 px cabendo na largura (antes encolhiam para 42).
// 3) Computador numa janela baixa (1024x420, mouse): interface do computador como antes (lista ao lado, sem abas embaixo).
// Uso: node scripts/mobile-landscape-test.mjs  (capturas em .testshots/mland-*.png)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('mobland', 3513, 41813, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana'), beto = await reg('beto');
await call(ana.tok, 'POST', '/relationships', { username: 'beto' }); await call(beto.tok, 'PUT', `/relationships/${ana.id}`, {});
const dm = await call(ana.tok, 'POST', '/dms', { user_id: beto.id });
await call(beto.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'opa, bora jogar hoje?' });
const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma' });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
// clicáveis visíveis menores que 44 px
const small = () => { const out = []; for (const b of document.querySelectorAll('button, [role=button], a, input, .ch')) { const r = b.getBoundingClientRect(); if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue; const cs = getComputedStyle(b); if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none') continue; if (r.width < 44 || r.height < 44) out.push(`${(b.title || b.getAttribute('aria-label') || b.textContent || b.className).toString().trim().slice(0, 24)} ${Math.round(r.width)}x${Math.round(r.height)}`); } return out; };
async function page(vp) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport(vp);
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); await sleep(900);
  return { ctx, p };
}
const layout = (p) => p.evaluate(() => { const side = document.getElementById('side')?.getBoundingClientRect(), nav = document.getElementById('mnav');
  return { mnav: !!nav && !nav.hidden && getComputedStyle(nav).display !== 'none', navOpen: document.getElementById('app').classList.contains('nav-open'), sideW: Math.round(side?.width || 0), back: !!document.querySelector('#topbar .mback, #topbar [aria-label=Voltar], #topbar .back-btn') }; });
try {
  // 1) celular deitado
  const A = await page({ width: 844, height: 390, deviceScaleFactor: 1, isMobile: true, hasTouch: true }), p = A.p;
  await p.evaluate(() => document.querySelector('#mnav [data-tab=servers]')?.click()); await sleep(600);
  await p.screenshot({ path: `${SH}/mland-1-lista.png` });
  const l1 = await layout(p);
  ok(l1.mnav, '1) deitado: abas de baixo na lista', l1);
  ok((await p.evaluate(small)).length === 0, '1) deitado: lista sem toque abaixo de 44 px', await p.evaluate(small));
  await p.evaluate(([gid, c]) => window.__lc.go(gid, c), ['@me', dm.id]); await sleep(900);
  await p.screenshot({ path: `${SH}/mland-2-conversa.png` });
  const l2 = await p.evaluate(() => { const side = document.getElementById('side'), r = side?.getBoundingClientRect(), main = document.getElementById('main')?.getBoundingClientRect(); return { sideVisible: !!r && r.width > 0 && r.right > 0 && r.left < innerWidth && getComputedStyle(side).visibility !== 'hidden' && !document.getElementById('app').classList.contains('hide-side') ? r.left + r.width > 80 && document.getElementById('app').classList.contains('nav-open') : false, mainW: Math.round(main?.width || 0), mnav: !!document.getElementById('mnav') && !document.getElementById('mnav').hidden }; });
  ok(!l2.sideVisible && l2.mainW >= 800 && !l2.mnav, '2) deitado: conversa na tela toda, sem lista ao lado nem abas', l2);
  ok((await p.evaluate(small)).length === 0, '1) deitado: conversa sem toque abaixo de 44 px', await p.evaluate(small));
  await p.evaluate(() => { const m = document.querySelector('#msgs .msg'); m?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 150 })); }); await sleep(600);
  const l3 = await p.evaluate(() => { const m = document.querySelector('.menu.as-sheet, .as-sheet'); const r = m?.getBoundingClientRect(); return m && { left: Math.round(r.left), w: Math.round(r.width), bottom: Math.round(innerHeight - r.bottom) }; });
  ok(l3 && l3.bottom <= 1, '1) deitado: menu da mensagem vira folha presa embaixo', l3);
  await p.keyboard.press('Escape'); await sleep(300);
  await A.ctx.close();

  // 2) 320 px: botões da chamada
  const B = await page({ width: 320, height: 640, deviceScaleFactor: 1, isMobile: true, hasTouch: true }), q = B.p;
  const v = await q.evaluate((gid) => window.__lc.S.guilds.get(gid)?.channels.find(c => c.type === 2)?.id, g.id);
  await q.evaluate(([gid, c]) => window.__lc.go(gid, c), [g.id, v]); await sleep(600);
  await q.evaluate((c) => window.__lc.joinVoice(c), v);
  await q.waitForFunction(() => window.__lc.voice?.active && document.querySelector('#stage > .bar .roundbtn'), { timeout: 15000 }); await sleep(800);
  await q.screenshot({ path: `${SH}/mland-3-chamada-320.png` });
  const b2 = await q.evaluate(() => [...document.querySelectorAll('#stage > .bar > .roundbtn')].filter(b => getComputedStyle(b).display !== 'none').map(b => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), Math.round(r.left), Math.round(r.right)]; }));
  ok(b2.length >= 5 && b2.every(([w, hh, l, r]) => w >= 44 && hh >= 44 && l >= 0 && r <= 320), '2) 320 px: botões da chamada com 44 px dentro da tela', b2);
  await q.evaluate(() => window.__lc.voice.leave()); await sleep(300);
  await B.ctx.close();

  // 3) computador numa janela baixa
  const D = await page({ width: 1024, height: 420 }), d = D.p;
  await d.evaluate(([gid, c]) => window.__lc.go(gid, c), ['@me', dm.id]); await sleep(800);
  await d.screenshot({ path: `${SH}/mland-4-computador-baixo.png` });
  const l4 = await d.evaluate(() => { const side = document.getElementById('side')?.getBoundingClientRect(), nav = document.getElementById('mnav'); return { sideW: Math.round(side?.width || 0), sideL: Math.round(side?.left || 0), mnav: !!nav && !nav.hidden && getComputedStyle(nav).display !== 'none', phoneMq: matchMedia('(max-width: 640px), (max-height: 500px) and (pointer: coarse)').matches }; });
  ok(l4.sideW >= 180 && l4.sideL >= 60 && !l4.mnav && !l4.phoneMq, '3) computador numa janela baixa: lista ao lado, sem abas embaixo', l4);
  await D.ctx.close();
} catch (e) { console.log('ERRO', e); fails++; }
finally { await browser.close(); console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); setTimeout(() => process.exit(fails ? 1 : 0), 200); }
