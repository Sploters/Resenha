// Clique direito num som da soundboard: o menu abre junto ao ponto do clique e POR CIMA do painel (antes ficava atrás dele,
// camada 95 contra 96, e só aparecia o pedaço que sobrava para fora, embaixo); perto da borda abre para cima/esquerda; nunca
// sai da tela; com a lista rolada e em janela pequena; as opções funcionam; Esc e clique no painel fecham só o menu; clique
// fora fecha tudo. Os outros menus (clique direito num canal) não mudam.
// Uso: node scripts/soundboard-menu-test.mjs   (capturas em .testshots/soundboard-menu; BROWSER=caminho do Chrome/Edge)
// tempo-ci: 30
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3293, BASE = `http://localhost:${PORT}`, OUT = '.testshots/soundboard-menu', DIR = './.testdata-sbmenu';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DIR, RTC_PORT: '41193', RTC_IPS: '127.0.0.1' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
// o menu aberto: onde está, se está por cima (o que aparece no centro dele é o próprio menu) e se cabe na tela
const menuAt = (pa) => pa.evaluate(() => {
  const e = [...document.querySelectorAll('.menu:not(.leaving):not(.sbvolmenu)')].pop(); if (!e) return null;
  const b = e.getBoundingClientRect(), pts = [[b.left + 8, b.top + 8], [b.left + b.width / 2, b.top + b.height / 2], [b.right - 8, b.bottom - 8]];
  return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom), onTop: pts.every(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.menu')),
    inside: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight, z: getComputedStyle(e).zIndex, items: [...e.querySelectorAll('.it')].map(i => i.textContent.trim()) };
});
const panelOpen = (pa) => pa.evaluate(() => !!document.querySelector('.popout.sb-pop:not(.leaving)'));
try {
  const r = await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' });
  const g = await call(r.token, 'POST', '/guilds', { name: 'Turma' });
  for (const [nome, vp] of [['PC', { width: 1280, height: 860 }], ['janela-pequena', { width: 760, height: 520 }]]) {
    const pa = await (await browser.createBrowserContext()).newPage(); await pa.setViewport(vp);
    pa.on('pageerror', e => { console.log('PAGEERR', e.message); fails++; });
    await pa.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, r.token);
    await pa.goto(BASE); await pa.waitForFunction(() => window.__lc?.S?.me, { timeout: 120000 }); await sleep(600);
    await pa.evaluate((gid) => window.__lc.go(gid), g.id); await sleep(700);
    // 30 sons próprios (sem enviar arquivos) e a soundboard aberta no botão do painel de voz, como pelo app
    const openSb = () => pa.evaluate(() => window.__lc.import('soundboard.js').then(m => {
      window.__lc.S.prefs.mySounds = Array.from({ length: 30 }, (_, i) => ({ id: 's' + i, name: 'som ' + i, emoji: '🔔', url: '/x.mp3' })); window.__lc.S.prefs.sbClosed = {};
      if (!document.querySelector('.popout.sb-pop:not(.leaving)')) m.openSoundboard(document.querySelector('.userbar, #userbar') || document.querySelector('#rail'), window.__lc.voice);
    }));
    await openSb(); await sleep(600);
    // o som a clicar: o primeiro, ou o último com a lista rolada até ele (medido depois da rolagem assentar)
    const tile = async (sel) => {
      await openSb(); await sleep(400);
      if (sel !== 'primeiro') { await pa.evaluate(() => { const list = document.querySelector('.sb-pop .sblist'), els = document.querySelectorAll('.sb-pop .sbsnd:not(.sbadd)'), el = els[els.length - 1]; list.style.scrollBehavior = 'auto'; list.scrollTop += el.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom + 4; }); await sleep(300); }
      return pa.evaluate((sel) => {
        const list = document.querySelector('.sb-pop .sblist'), els = [...document.querySelectorAll('.sb-pop .sbsnd:not(.sbadd)')], el = sel === 'primeiro' ? els[0] : els[els.length - 1];
        const b = el.getBoundingClientRect(), lb = list.getBoundingClientRect();
        return { x: Math.round(b.left + 20), y: Math.round(Math.max(b.top, lb.top) + Math.min(b.height, lb.bottom - Math.max(b.top, lb.top)) / 2), rolado: list.scrollTop, lista: [Math.round(lb.top), Math.round(lb.bottom)] };
      }, sel);
    };
    for (const qual of ['primeiro', 'último']) {
      const t = await tile(qual);
      await pa.mouse.click(t.x, t.y, { button: 'right' }); await sleep(350);
      const m = await menuAt(pa);
      const junto = !!m && (Math.abs(m.l - t.x) <= 2 || Math.abs(m.r - t.x) <= 2) && (Math.abs(m.t - t.y) <= 2 || Math.abs(m.b - t.y) <= 2);
      ok(!!m && m.onTop, `${nome}, ${qual} som${t.rolado ? ' (lista rolada)' : ''}: o menu fica por cima do painel`, m);
      ok(junto && m.inside, `${nome}, ${qual} som: o menu abre junto ao ponto do clique e cabe na tela${m && m.t < t.y - 2 ? ' (abriu para cima)' : ''}`, { clique: t, m });
      if (qual === 'primeiro') {
        // Esc fecha só o menu; o painel continua
        await pa.keyboard.press('Escape'); await sleep(250);
        ok(!(await menuAt(pa)) && await panelOpen(pa), `${nome}: Esc fecha só o menu (a soundboard continua aberta)`);
        // a opção funciona: Favoritar
        await pa.mouse.click(t.x, t.y, { button: 'right' }); await sleep(300);
        await pa.evaluate(() => [...document.querySelectorAll('.menu:not(.leaving) .it')].find(i => /Favoritar/.test(i.textContent)).click()); await sleep(300);
        await pa.mouse.click(t.x, t.y, { button: 'right' }); await sleep(300);
        const m2 = await menuAt(pa);
        ok(await panelOpen(pa) && m2?.items.some(x => /Remover dos favoritos/.test(x)), `${nome}: "Favoritar" funciona (o menu seguinte oferece remover)`, m2?.items);
        await pa.evaluate(() => [...document.querySelectorAll('.menu:not(.leaving) .it')].find(i => /Remover dos favoritos/.test(i.textContent)).click()); await sleep(300);
        // clique no painel, fora do menu: fecha só o menu
        await pa.mouse.click(t.x, t.y, { button: 'right' }); await sleep(300);
        await pa.click('.sb-pop .sbsearch input'); await sleep(250);
        ok(!(await menuAt(pa)) && await panelOpen(pa), `${nome}: clique no painel fora do menu fecha só o menu`);
      }
      await pa.screenshot({ path: `${OUT}/${nome}-${qual}.png` });
      await pa.keyboard.press('Escape'); await sleep(250);
    }
    // clique fora de tudo: fecha o menu e o painel (como antes)
    const t = await tile('primeiro'); await pa.mouse.click(t.x, t.y, { button: 'right' }); await sleep(300);
    await pa.mouse.click(vp.width - 30, 70); await sleep(350);
    ok(!(await menuAt(pa)) && !(await panelOpen(pa)), `${nome}: clique fora fecha o menu e a soundboard`);
    // outro menu (clique direito num canal, sem painel aberto): mesma camada e mesmo lugar de antes
    const ch = await pa.evaluate(() => { const el = [...document.querySelectorAll('#side-list .ch')].find(x => /geral/.test(x.textContent) && !x.classList.contains('onb-row')); const b = el.getBoundingClientRect(); return { x: Math.round(b.left + 30), y: Math.round(b.top + b.height / 2) }; });
    await pa.mouse.click(ch.x, ch.y, { button: 'right' }); await sleep(350);
    const mc = await menuAt(pa);
    ok(!!mc && mc.z === '95' && Math.abs(mc.l - ch.x) <= 2 && (Math.abs(mc.t - ch.y) <= 2 || mc.b === vp.height - 12) && mc.inside, `${nome}: o menu de um canal continua igual (camada 95, no ponto do clique)`, { ch, mc });
    await pa.keyboard.press('Escape'); await sleep(200);
    await pa.close();
  }
} catch (e) { console.log('ERRO', e); fails++; }
finally { await browser.close(); srv.kill(); console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); setTimeout(() => process.exit(fails ? 1 : 0), 300); }
