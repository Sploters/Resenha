// Só toque x computador (public/mobile.css "só toque", public/mobile.js 10, public/phone.js touchOnly):
// 1) 390x844 com toque: Configurações sem o "ESC" do fechar e sem a seção Atalhos.
// 2) Horário à vista em toda mensagem (antes só com o mouse em cima).
// 3) Segurar um canal abre a folha do canal (com "Editar canal"); segurar a categoria abre o menu dela; o toque que
//    abriu não entra no canal.
// 4) Computador 1440x900 (mouse): "ESC" e Atalhos continuam; horário das mensagens agrupadas só com o mouse em cima.
// 5) Aviso do sistema onde new Notification dá erro (Chrome do Android): sai pelo service worker e o toque nele faz o
//    que o aviso pede (public/state.js notify, public/sw.js notificationclick).
// Uso: node scripts/mobile-touch-test.mjs  (capturas em .testshots/mtouch-*.png)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('mobtouch', 3523, 41823, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana');
const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma' });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
async function page(phone, hash = '') {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport(phone ? { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true } : { width: 1440, height: 900 });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await p.goto(BASE + hash); await p.waitForSelector('#rail .rail-wrap'); await sleep(800);
  return { ctx, p };
}
const chans = (p) => p.evaluate((gid) => { const l = window.__lc.S.guilds.get(gid)?.channels || []; return { t: l.find(c => c.type === 0)?.id }; }, g.id);
const center = (p, sel) => p.evaluate((s) => { const el = [...document.querySelectorAll(s)].find(e => { const r = e.getBoundingClientRect(); return r.width && r.height && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; }); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
const menuText = (p) => p.evaluate(() => [...document.querySelectorAll('.menu:not(.leaving)')].map(m => m.textContent).join(' | '));
try {
  // ---------- celular ----------
  const A = await page(true, `/#/${g.id}`), p = A.p;
  const touch = await p.evaluate(() => matchMedia('(hover: none) and (pointer: coarse)').matches);
  ok(touch, 'celular emulado conta como "só toque"', { touch });
  const ch = await chans(p);
  for (const t of ['primeira', 'segunda (agrupada)']) { await call(ana.tok, 'POST', `/channels/${ch.t}/messages`, { content: t }); await sleep(40); }
  // 3) segurar canal e categoria (na lista; o servidor abre com a conversa por cima: o voltar mostra a lista)
  if (!(await p.evaluate(() => document.getElementById('app').classList.contains('nav-open')))) { await p.evaluate(() => history.back()); await sleep(900); }
  const c3 = await center(p, '#side .ch:not(.dmrow):not(.onb-row)');
  ok(!!c3, '3) lista de canais à vista', c3);
  if (c3) {
    const before = await p.evaluate(() => location.hash);
    await p.touchscreen.touchStart(c3.x, c3.y); await sleep(700); await p.touchscreen.touchEnd(); await sleep(500);
    await p.screenshot({ path: `${SH}/mtouch-1-canal.png` });
    const m3 = await menuText(p);
    ok(/Editar canal/.test(m3), '3) segurar o canal abre a folha do canal', m3.slice(0, 160));
    ok(await p.evaluate(() => location.hash) === before, '3) o toque que abriu não entrou no canal');
    if (m3) { await p.evaluate(() => history.back()); await sleep(600); }
  }
  const c3b = await center(p, '#side .cat');
  if (c3b) {
    await p.touchscreen.touchStart(c3b.x, c3b.y); await sleep(700); await p.touchscreen.touchEnd(); await sleep(500);
    const m3b = await menuText(p);
    ok(/categoria/i.test(m3b), '3) segurar a categoria abre o menu dela', m3b.slice(0, 160));
    if (m3b) { await p.evaluate(() => history.back()); await sleep(600); }
  } else ok(false, '3) categoria à vista na lista');
  await p.evaluate(([gid, c]) => window.__lc.go(gid, c), [g.id, ch.t]); await sleep(1200);
  // 2) horário
  const ts = await p.evaluate(() => [...document.querySelectorAll('#msgs .msg .time-s')].map(e => getComputedStyle(e).visibility));
  ok(ts.length >= 1 && ts.every(v => v === 'visible'), '2) horário à vista nas mensagens agrupadas', ts);
  // 1) Configurações
  await p.evaluate(() => window.__lc.openSettings('home')); await sleep(900);
  await p.screenshot({ path: `${SH}/mtouch-2-config.png` });
  const s1 = await p.evaluate(() => { const sm = document.querySelector('#settings .close small'); return { open: !!document.getElementById('settings'), esc: sm ? getComputedStyle(sm).display : 'sem', nav: document.querySelector('#settings .nav')?.textContent || '' }; });
  ok(s1.open && s1.esc === 'none', '1) sem o "ESC" no fechar das Configurações', { esc: s1.esc });
  ok(s1.open && !/Atalhos/.test(s1.nav) && /Notificações/.test(s1.nav), '1) sem a seção Atalhos', s1.nav.slice(0, 200));
  await A.ctx.close();

  // ---------- computador ----------
  const B = await page(false), q = B.p;
  ok(!(await q.evaluate(() => matchMedia('(hover: none) and (pointer: coarse)').matches)), '4) computador não conta como "só toque"');
  await q.evaluate(([gid, c]) => window.__lc.go(gid, c), [g.id, ch.t]); await sleep(1200);
  const ts4 = await q.evaluate(() => [...document.querySelectorAll('#msgs .msg .time-s')].map(e => getComputedStyle(e).visibility));
  ok(ts4.length >= 1 && ts4.every(v => v === 'hidden'), '4) computador: horário das agrupadas só com o mouse', ts4);
  await q.evaluate(() => window.__lc.openSettings('account')); await sleep(900);
  const s4 = await q.evaluate(() => { const sm = document.querySelector('#settings .close small'); return { esc: sm ? getComputedStyle(sm).display : 'sem', txt: sm?.textContent, nav: document.querySelector('#settings .nav')?.textContent || '' }; });
  ok(s4.esc !== 'none' && s4.txt === 'ESC', '4) computador: "ESC" continua', s4.esc);
  ok(/Atalhos/.test(s4.nav), '4) computador: seção Atalhos continua');
  await B.ctx.close();

  // ---------- 5) aviso do sistema como no Chrome do Android (new Notification dá erro): vai pelo service worker ----------
  const C = await browser.createBrowserContext(), r = await C.newPage();
  await r.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await r.evaluateOnNewDocument((t) => {
    localStorage.lc_token = t; window.__shown = [];
    window.Notification = class { constructor() { throw new TypeError('Illegal constructor'); } static permission = 'granted'; static requestPermission() { return Promise.resolve('granted'); } };
    if (navigator.serviceWorker) Object.defineProperty(navigator.serviceWorker, 'ready', { value: Promise.resolve({ showNotification: (title, o) => { window.__shown.push({ title, o }); return Promise.resolve(); } }) });
  }, ana.tok);
  await r.goto(BASE); await r.waitForSelector('#rail .rail-wrap'); await sleep(800);
  const s5 = await r.evaluate(async () => {
    const m = await window.__lc.import('state.js'); window.__lc.S.prefs.desktopNotif = true; window.__lc.S.prefs.quietElsewhere = false;
    let clicked = 0; m.notify('Oi', 'corpo do aviso', () => { clicked++; }, 'c1'); await new Promise(res => setTimeout(res, 300));
    const sh = window.__shown[0];
    navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'lc-notif-click', id: sh?.o?.data?.lcId } }));
    return { n: window.__shown.length, title: sh?.title, tag: sh?.o?.tag, id: sh?.o?.data?.lcId, clicked };
  });
  ok(s5.n === 1 && s5.title === 'Oi' && s5.tag === 'lc-c1' && s5.id > 0, '5) sem new Notification: o aviso sai pelo service worker', s5);
  ok(s5.clicked === 1, '5) tocar no aviso (mensagem do service worker) faz o que o aviso pede', s5);
  await C.close();
} catch (e) { console.log('ERRO', e); fails++; }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
