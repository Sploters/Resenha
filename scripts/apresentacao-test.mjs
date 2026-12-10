// Apresentação para quem chega sem conta (public/auth.js landingPanel): em resenha.io, sem convite, a tela de entrar ganha
// ao lado (computador) ou embaixo (celular) o que é o Resenha e "Criar uma conta"; o formulário de entrar continua igual
// e à vista. Com convite (/invite/…) a apresentação não aparece. Capturas em .testshots/apresentacao-*.png.
// Uso: node scripts/apresentacao-test.mjs  (BROWSER=caminho do Chrome/Edge)
// tempo-ci: 15
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('apresentacao', 3602, 41902);
const browser = await puppeteer.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] });
const state = (p) => p.evaluate(() => { const l = document.querySelector('#auth .landing'), c = document.querySelector('#auth .auth-card'), r = (e) => e && e.getBoundingClientRect();
  return { landing: !!l && getComputedStyle(l).display !== 'none', l: r(l) && { x: Math.round(r(l).x), y: Math.round(r(l).y), w: Math.round(r(l).width) }, c: r(c) && { x: Math.round(r(c).x), y: Math.round(r(c).y), w: Math.round(r(c).width) },
    pw: !!document.querySelector('#auth input[type=password]'), h1: document.querySelector('#auth h1')?.textContent, vw: innerWidth }; });
try {
  for (const [w, hgt, name] of [[1440, 900, 'pc'], [390, 844, 'celular']]) {
    const p = await browser.newPage(); await p.setViewport({ width: w, height: hgt });
    await p.goto(BASE, { waitUntil: 'networkidle0' }); await p.waitForSelector('#auth .landing', { timeout: 8000 }).catch(() => { });
    const s = await state(p); await p.screenshot({ path: `${SH}/apresentacao-${name}.png` });
    ok(s.landing && s.pw && s.h1 === 'Entrar no Resenha', `${name}: apresentação e o formulário de entrar de sempre`, s);
    if (name === 'pc') ok(s.l && s.c && s.l.x + s.l.w <= s.c.x, 'pc: apresentação à esquerda do cartão', s);
    else ok(s.l && s.c && s.c.y < s.l.y && s.l.x >= 0 && s.l.x + s.l.w <= s.vw, 'celular: cartão primeiro, apresentação embaixo, na largura', s);
    if (name === 'pc') { await p.click('#auth .ld-cta'); await new Promise(r => setTimeout(r, 400)); const s2 = await state(p); ok(s2.h1 === 'Criar uma conta' && s2.landing, '"Criar uma conta" abre o cadastro e a apresentação fica', s2); }
    await p.close();
  }
  const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
  await p.goto(BASE + '/invite/abc123', { waitUntil: 'networkidle0' }); await new Promise(r => setTimeout(r, 600));
  ok(!(await state(p)).landing, 'com convite: sem apresentação');
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\napresentacao-test: tudo ok');
process.exit(fails ? 1 : 0);
