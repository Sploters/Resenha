// Entrar, criar conta, convites e "Instale a Resenha" no celular (public/auth.js, public/rail.js, public/pwa.js,
// public/mobile.css), em 390x844 com toque:
// 1) Entrar: o teclado não abre sozinho; usuário sem maiúscula/correção; campos com 48 px e links com 44 px.
// 2) Enter no usuário vai para a senha (sem erro); Enter na senha entra.
// 3) Criar conta: "Seguinte" nos campos do meio e "Ir" no último; com código de convite (/convite/…), o código é o último.
// 4) Convidar: "Compartilhar convite" abre a folha do sistema com o link; o teclado não abre; linhas com 44 px.
// 5) Cartão "Instale a Resenha" na largura toda, acima da barra de abas, botões com 44 px.
// 6) Computador (1440x900): foco no usuário, Enter sem senha avisa como antes, convite sem "Compartilhar".
// Uso: node scripts/mobile-auth-test.mjs  (capturas em .testshots/mauth-*.png)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('mobauth', 3495, 41795, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const PASS = 'Teste.senha-123';
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: PASS }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana'), beto = await reg('beto');
await call(ana.tok, 'POST', '/relationships', { username: 'beto' }); await call(beto.tok, 'PUT', `/relationships/${ana.id}`, {});
const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma do teste' });

const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
const box = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), t: Math.round(r.top), b: Math.round(r.bottom), l: Math.round(r.left), r: Math.round(r.right) }; }, sel);
const attrs = (p) => p.evaluate(() => [...document.querySelectorAll('#auth form input')].filter(i => i.offsetParent).map(i => ({ ac: i.autocomplete, cap: i.getAttribute('autocapitalize'), cor: i.getAttribute('autocorrect'), sp: i.spellcheck, ek: i.getAttribute('enterkeyhint') })));
const phone = async () => {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  // a Web Share API não existe no Chrome do Linux: um dublê que guarda o que foi compartilhado
  await p.evaluateOnNewDocument(() => { Object.defineProperty(Navigator.prototype, 'share', { configurable: true, value: async (d) => { window.__shared = d; } }); });
  return { ctx, p };
};
try {
  // ---------- 1) e 2) entrar ----------
  let { ctx, p } = await phone();
  await p.goto(BASE + '/'); await p.waitForSelector('#auth form input'); await sleep(600);
  ok(await p.evaluate(() => matchMedia('(pointer: coarse)').matches), 'emulação de toque (pointer: coarse)');
  ok(await p.evaluate(() => document.activeElement?.tagName !== 'INPUT'), '1) o teclado não abre sozinho na tela de entrar');
  const la = await attrs(p);
  ok(la[0]?.cap === 'none' && la[0]?.cor === 'off' && la[0]?.sp === false, '1) usuário sem maiúscula, correção nem sublinhado', la[0]);
  ok(la[0]?.ek === 'next' && la[1]?.ek === 'go', '1) Enter: "Seguinte" no usuário e "Ir" na senha', la);
  const hs = await p.evaluate(() => ({ inp: [...document.querySelectorAll('#auth .auth-f input')].map(i => Math.round(i.getBoundingClientRect().height)), go: Math.round(document.querySelector('#auth .auth-go').getBoundingClientRect().height), nw: Math.round(document.querySelector('#auth .auth-newbtn').getBoundingClientRect().height), fg: Math.round(document.querySelector('#auth .auth-forgot-l').getBoundingClientRect().height), fs: getComputedStyle(document.querySelector('#auth .auth-f input')).fontSize }));
  ok(hs.inp.every(x => x >= 48) && hs.go >= 48 && hs.nw >= 48, '1) campos e botões com 48 px', hs);
  ok(hs.fg >= 44, '1) "Esqueceu sua senha?" com 44 px de toque', hs);
  ok(hs.fs === '16px', '1) campos com 16 px (o iPhone não dá zoom)', hs);
  await p.screenshot({ path: `${SH}/mauth-1-entrar.png` });
  await p.tap('#auth form input[autocomplete=username]'); await p.keyboard.type('ana'); await p.keyboard.press('Enter'); await sleep(250);
  const st = await p.evaluate(() => ({ f: document.activeElement?.type, err: document.querySelector('#auth .err')?.textContent }));
  ok(st.f === 'password' && !st.err, '2) Enter no usuário vai para a senha, sem aviso de erro', st);
  await p.keyboard.type(PASS); await p.keyboard.press('Enter');
  const inn = await p.waitForFunction(() => !!window.__lc?.S?.me?.id, { timeout: 10000 }).then(() => true, () => false);
  ok(inn, '2) Enter na senha entra');
  await ctx.close();

  // ---------- 3) criar conta (com código de convite pelo link /convite/…) ----------
  ({ ctx, p } = await phone());
  await p.goto(BASE + '/'); await p.waitForSelector('#auth .auth-newbtn'); await p.tap('#auth .auth-newbtn'); await sleep(500);
  const ra = await attrs(p);
  ok(ra.length === 3 && ra.slice(0, 2).every(a => a.ek === 'next') && ra[2].ek === 'go', '3) criar conta: 3 campos (sem "Confirmar senha"), "Seguinte" até a senha, que tem "Ir"', ra);
  const eyeHit = await box(p, '#auth .auth-eye');
  ok(eyeHit?.h >= 40, '3) olho de mostrar a senha com 40 px de toque', eyeHit);
  await p.tap('#auth form input[autocomplete=username]'); await p.keyboard.type('caio'); await p.keyboard.press('Enter'); await sleep(200);
  ok(await p.evaluate(() => document.activeElement?.autocomplete === 'nickname'), '3) Enter no usuário vai para o nome de exibição');
  const sw = await box(p, '#auth .auth-switch .auth-link');
  ok(sw?.h >= 44, '3) link "Entrar" com 44 px de toque', sw);
  await p.screenshot({ path: `${SH}/mauth-3-criar.png` });
  await p.goto(BASE + '/convite/ABCD2345XY'); await p.waitForSelector('#auth .auth-code'); await sleep(800);
  const ca = await attrs(p);
  ok(ca.length === 4 && ca[2].ek === 'next' && ca[3].ek === 'go' && ca[3].sp === false, '3) com convite: o código é o último campo ("Ir") e não é corrigido', ca);
  await ctx.close();

  // ---------- 4) convidar e 5) cartão de instalar ----------
  ({ ctx, p } = await phone());
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await p.goto(`${BASE}/#/@me`); await p.waitForFunction(() => !!window.__lc?.S?.me?.id); await sleep(1200);
  await p.evaluate((gid) => window.__lc.import('rail.js').then(m => m.inviteModal(window.__lc.S.guilds.get(gid))), g.id); await sleep(900);
  const inv = await p.evaluate(() => { const m = document.querySelector('.modal.invmodal'), r = m?.getBoundingClientRect(), s = m?.querySelector('.inv-share'); return m && { b: Math.round(r.bottom), w: Math.round(r.width), share: s && Math.round(s.getBoundingClientRect().height), focus: document.activeElement?.tagName, btn: [...m.querySelectorAll('.inv-btn')].map(b => Math.round(b.getBoundingClientRect().height)), x: Math.round(m.querySelector('.inv-x').getBoundingClientRect().height) }; });
  ok(inv && inv.b === 844 && inv.w === 390, '4) convidar abre como folha embaixo', inv);
  ok(inv?.share >= 48, '4) botão "Compartilhar convite" com 48 px', inv);
  ok(inv && inv.focus !== 'INPUT', '4) o teclado não abre sozinho no convite', inv);
  ok(inv?.btn.length && inv.btn.every(x => x >= 44) && inv.x >= 44, '4) Convidar e fechar com 44 px', inv);
  await p.screenshot({ path: `${SH}/mauth-4-convite.png` });
  await p.tap('.inv-share'); await sleep(300);
  const shd = await p.evaluate(() => window.__shared);
  ok(/\/invite\/[\w-]+$/.test(shd?.url || '') && /Turma do teste/.test(shd?.title || ''), '4) Compartilhar manda o link do convite para a folha do sistema', shd);
  await p.keyboard.press('Escape'); await p.evaluate(() => document.querySelector('.modal.invmodal .inv-x')?.click()); await sleep(500);
  await p.evaluate(() => window.__lc.import('pwa.js').then(m => m.showCard(true))); await sleep(500);
  const pc = await p.evaluate(() => { const c = document.querySelector('.pwacard'), r = c?.getBoundingClientRect(), nav = document.querySelector('#mnav:not([hidden])')?.getBoundingClientRect(); return c && { l: Math.round(r.left), r: Math.round(r.right), b: Math.round(r.bottom), nav: nav && Math.round(nav.top), btn: [...c.querySelectorAll('.btn')].map(b => Math.round(b.getBoundingClientRect().height)) }; });
  ok(pc && pc.l === 12 && pc.r === 378, '5) cartão de instalar na largura toda', pc);
  ok(pc && (!pc.nav || pc.b <= pc.nav), '5) cartão acima da barra de abas', pc);
  ok(pc?.btn.length && pc.btn.every(x => x >= 44), '5) botões do cartão com 44 px', pc);
  await p.screenshot({ path: `${SH}/mauth-5-instalar.png` });
  await ctx.close();

  // ---------- 6) computador ----------
  const c2 = await browser.createBrowserContext(), d = await c2.newPage();
  await d.setViewport({ width: 1440, height: 900 });
  d.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await d.goto(BASE + '/'); await d.waitForSelector('#auth form input'); await sleep(600);
  const df = await d.evaluate(() => ({ f: document.activeElement?.autocomplete, h: Math.round(document.querySelector('#auth .auth-f input').getBoundingClientRect().height) }));
  ok(df.f === 'username' && df.h === 40, '6) computador: foco no usuário e campo de 40 px, como antes', df);
  await d.keyboard.type('ana'); await d.keyboard.press('Enter'); await sleep(250);
  const de = await d.evaluate(() => ({ f: document.activeElement?.type, err: document.querySelector('#auth .err')?.textContent }));
  ok(de.f === 'password' && /senha/i.test(de.err || ''), '6) computador: Enter sem senha avisa como antes', de);
  await c2.close();
  const c3 = await browser.createBrowserContext(), d2 = await c3.newPage();
  await d2.setViewport({ width: 1440, height: 900 });
  await d2.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await d2.goto(`${BASE}/#/@me`); await d2.waitForFunction(() => !!window.__lc?.S?.me?.id); await sleep(1000);
  await d2.evaluate((gid) => window.__lc.import('rail.js').then(m => m.inviteModal(window.__lc.S.guilds.get(gid))), g.id); await sleep(800);
  const dinv = await d2.evaluate(() => ({ share: !!document.querySelector('.inv-share'), focus: document.activeElement?.placeholder, w: Math.round(document.querySelector('.modal.invmodal')?.getBoundingClientRect().width) }));
  ok(!dinv.share && dinv.focus === 'Buscar amigos' && dinv.w === 460, '6) computador: convite igual (sem Compartilhar, busca com foco)', dinv);
  await c3.close();
} catch (e) { console.log('ERRO', e); fails++; }
finally { await browser.close(); console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); setTimeout(() => process.exit(fails ? 1 : 0), 200); }
