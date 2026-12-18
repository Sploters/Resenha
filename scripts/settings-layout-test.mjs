// Configurações: "Editar perfil" com o mesmo layout das outras abas (menu lateral, conteúdo e rolagem no mesmo lugar e na
// mesma largura: nada pula ao trocar de aba), na web e no app de PC, nos temas claro e escuro. E o Esc: fecha as
// Configurações em "Editar perfil" como nas outras abas; um menu aberto dentro da aba fecha antes; com alteração não
// salva, o Esc não fecha e o aviso "alterações não salvas" continua.
// Uso: node scripts/settings-layout-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('setlayout', 3464, 41764, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const r = await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' }); await call(r.token, 'PATCH', '/me', {});
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--mute-audio'] });
const TABS = ['account', 'profile', 'appearance', 'privacy', 'notifications'];
// posição e largura do menu lateral, do conteúdo, da área da aba e do título; barra de rolagem (largura) do conteúdo
const measure = (P) => P.evaluate(() => {
  const q = (s) => document.querySelector('#settings ' + s), R = (el) => { const b = el?.getBoundingClientRect(); return b ? [Math.round(b.left), Math.round(b.top), Math.round(b.width)] : null; };
  const sc = [q('.content'), q('.pane')].find(e => e && e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)) || q('.content');
  return { nav: R(q('.nav .ninner') || q('.nav')), close: R(document.querySelector('#settings > .close')), content: R(q('.content')), pane: R(q('.pane')), title: R(q('.pane h2')), bar: sc ? sc.offsetWidth - sc.clientWidth : 0 };
});
const openTab = async (P, k) => { await P.evaluate((k) => document.querySelector(`#settings .nav [data-k="${k}"]`).click(), k); await sleep(350); };
const isOpen = (P) => P.evaluate(() => !!document.getElementById('settings'));
const openSettings = async (P, k) => { await P.evaluate(async (k) => (await window.__lc.import('nav.js')).openSettings(k), k); await P.waitForSelector('#settings .pane h2'); await sleep(400); };
try {
  // tela comum (1280) e tela larga (1500: o conjunto menu + conteúdo vai para o centro, extra2.css)
  for (const [kind, ua, theme, W] of [['web', '', 'dark', 1280], ['web', '', 'light', 1280], ['app de PC', ' Electron/39.0.0', 'dark', 1280], ['app de PC', ' Electron/39.0.0', 'light', 1280], ['web', '', 'dark', 1500]]) {
    const ctx = await browser.createBrowserContext(), P = await ctx.newPage(); await P.setViewport({ width: W, height: 800 });
    if (ua) await P.setUserAgent((await browser.userAgent()) + ua);
    P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, r.token);
    await P.goto(BASE); await P.waitForFunction(() => window.__lc?.S?.synced, { timeout: 30000 });
    await P.evaluate((t) => { window.__lc.S.prefs.theme = t; window.__lc.import('state.js').then(m => m.applyTheme()); }, theme); await sleep(300);
    const tag = `${kind}, tema ${theme === 'dark' ? 'escuro' : 'claro'}, ${W} px`;
    await openSettings(P, 'account');
    const m = {};
    for (const k of TABS) { await openTab(P, k); m[k] = await measure(P); }
    await openTab(P, 'profile'); m.profile2 = await measure(P); // voltar a ela não muda nada
    const ref = m.account, diff = (a) => ['nav', 'close', 'content', 'pane', 'title'].filter(x => JSON.stringify(a[x]) !== JSON.stringify(ref[x])).concat(a.bar !== ref.bar ? ['rolagem'] : []);
    for (const k of TABS.slice(1)) ok(!diff(m[k]).length, `${tag}: ${k} no mesmo lugar e largura de "Minha conta"`, diff(m[k]).length ? { [k]: m[k], account: ref } : undefined);
    ok(!diff(m.profile2).length, `${tag}: voltar a "Editar perfil" não mexe em nada`, diff(m.profile2).length ? m.profile2 : undefined);
    if (kind === 'web' && theme === 'dark' && W === 1280) {
      // Esc numa outra aba e em "Editar perfil": fecha as Configurações
      await P.keyboard.press('Escape'); await sleep(300); ok(!(await isOpen(P)), 'Esc em "Editar perfil" fecha as Configurações');
      await openSettings(P, 'appearance'); await P.keyboard.press('Escape'); await sleep(300); ok(!(await isOpen(P)), 'Esc em "Aparência" fecha as Configurações');
      // menu aberto dentro da aba (avatar da prévia): o 1º Esc fecha só ele
      await openSettings(P, 'profile');
      await P.evaluate(() => document.querySelector('#settings .preview .editable').click()); await sleep(300);
      ok(await P.evaluate(() => !!document.querySelector('.menu')), 'menu do avatar/banner aberto dentro de "Editar perfil"');
      await P.keyboard.press('Escape'); await sleep(300);
      ok(await P.evaluate(() => !document.querySelector('.menu')) && await isOpen(P), '1º Esc fecha só o menu; as Configurações ficam');
      // alteração não salva: o Esc não fecha e o aviso continua
      await P.evaluate(() => { const i = [...document.querySelectorAll('#settings label.f')].find(l => l.textContent.startsWith('Nome de exibição')).querySelector('input'); i.value = 'Ana Nova'; i.dispatchEvent(new Event('input')); i.blur(); }); await sleep(200);
      await P.keyboard.press('Escape'); await sleep(300);
      ok(await isOpen(P) && await P.evaluate(() => { const b = document.querySelector('#settings .savebar'); return !!b && !b.classList.contains('hidden') && /não salvas/.test(b.textContent); }), 'com alteração não salva o Esc não fecha e o aviso continua');
      await P.evaluate(() => [...document.querySelectorAll('#settings .savebar button')].find(b => b.textContent === 'Redefinir').click()); await sleep(300);
      await P.keyboard.press('Escape'); await sleep(300); ok(!(await isOpen(P)), 'depois de Redefinir, o Esc fecha');
    }
    await ctx.close();
  }
} finally { await browser.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
