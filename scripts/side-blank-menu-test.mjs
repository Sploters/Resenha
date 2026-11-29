// Clique direito num espaço vazio da lista de canais: Criar canal, Criar categoria e Convidar pessoas (só o que a pessoa
// pode). Num canal continua o menu do próprio canal. Uso: node scripts/side-blank-menu-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const BASE = await ownServer('sideblank', 3418, 41690);
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().catch(() => ({})));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); return { n, tok: r.token }; };
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const [ana, beto] = await Promise.all(['ana', 'beto'].map(reg));
  const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma' }), code = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`, {})).code;
  await call(beto.tok, 'POST', '/invites/' + code);
  const open = async (u) => {
    const p = await (await browser.createBrowserContext()).newPage();
    p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await p.setViewport({ width: 1280, height: 800 });
    await p.goto(BASE); await p.evaluate((t) => localStorage.lc_token = t, u.tok); await p.reload(); await p.waitForSelector('#rail .rail-wrap');
    await p.evaluate((gid) => window.__lc.go(gid), g.id); await p.waitForSelector('#side-list .catblk'); await sleep(400);
    return p;
  };
  // clique direito no fim da lista (abaixo do último canal) ou num seletor; devolve os itens do menu aberto
  const rclick = async (p, sel) => {
    await p.keyboard.press('Escape'); await sleep(150);
    await p.evaluate((sel) => {
      const el = sel ? document.querySelector(sel) : document.getElementById('side-list');
      const r = el.getBoundingClientRect(), y = sel ? r.top + r.height / 2 : [...el.querySelectorAll('.catblk')].at(-1).getBoundingClientRect().bottom + 24; // logo abaixo do último canal
      (sel ? el : document.elementFromPoint(r.left + 40, y)).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: y }));
    }, sel); await sleep(250);
    return p.evaluate(() => [...document.querySelectorAll('.menu .it')].map(i => i.textContent.trim()));
  };
  const A = await open(ana);
  const a1 = await rclick(A);
  ok(a1.length === 3 && /Criar canal/.test(a1[0]) && /Criar categoria/.test(a1[1]) && /Convidar pessoas/.test(a1[2]), 'dono: espaço vazio mostra Criar canal, Criar categoria e Convidar pessoas', a1);
  await A.evaluate(() => [...document.querySelectorAll('.menu .it')].find(i => /Criar categoria/.test(i.textContent)).click()); await sleep(300);
  ok(await A.evaluate(() => !!document.querySelector('.modal .cf-sw')), 'Criar categoria abre a janela da pasta');
  await A.keyboard.press('Escape'); await sleep(200);
  const a2 = await rclick(A, '#side-list .catblk .ch');
  ok(a2.some(t => /Editar canal/.test(t)) && !a2.some(t => /Criar categoria/.test(t)), 'num canal continua o menu do canal', a2);
  const B = await open(beto);
  const b1 = await rclick(B);
  ok(!b1.some(t => /Criar/.test(t)), 'membro sem gerenciar canais não vê Criar canal/categoria', b1);
} catch (e) { console.log('  ERRO', e); fails++; } finally { await browser.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo'); process.exit(fails ? 1 : 0);
