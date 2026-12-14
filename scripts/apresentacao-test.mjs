// Apresentação para quem chega sem conta (public/auth.js landingPanel): em resenha.io, sem convite, a tela de entrar ganha
// o painel azul da marca: metade da tela no computador, uma faixa no alto no celular, com o formulário inteiro à vista.
// Com convite (/invite/…) a apresentação não aparece. Confere também a cor (azul da Pop, sem o roxo antigo), os três
// "entre com" numa linha e o "Esqueceu?" ao lado do rótulo. Capturas em .testshots/apresentacao-*.png.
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
    pw: !!document.querySelector('#auth input[type=password]'), h1: document.querySelector('#auth h1')?.textContent, vw: innerWidth, vh: innerHeight, over: document.querySelector('#auth').scrollWidth > innerWidth,
    azul: l && getComputedStyle(document.querySelector('#auth')).backgroundColor, go: getComputedStyle(document.querySelector('#auth .auth-go')).backgroundColor, goY: Math.round(r(document.querySelector('#auth .auth-go')).bottom),
    nova: Math.round(r(document.querySelector('#auth .auth-newbtn') || document.querySelector('#auth .auth-switch')).bottom), imgs: [...document.querySelectorAll('#auth .ld-gente img')].map(i => i.complete && i.naturalWidth > 0),
    roxo: [...document.querySelectorAll('#auth *')].filter(e => /rgb\(88, 101, 242\)/.test(getComputedStyle(e).backgroundColor + getComputedStyle(e).color)).length,
    qr: !!document.querySelector('#auth .auth-qrbtn')?.offsetParent, esq: (() => { const a = r(document.querySelector('#auth .auth-forgot-l')), b = r(document.querySelector('#auth .auth-pw')); return a && b && a.top < b.top && Math.abs(a.right - b.right) <= 2; })() }; });
try {
  for (const [w, hgt, name] of [[1440, 900, 'pc'], [390, 844, 'celular']]) {
    const p = await browser.newPage(); await p.setViewport({ width: w, height: hgt });
    await p.goto(BASE, { waitUntil: 'networkidle0' }); await p.waitForSelector('#auth .landing', { timeout: 8000 }).catch(() => { });
    const s = await state(p); await p.screenshot({ path: `${SH}/apresentacao-${name}.png` });
    ok(s.landing && s.pw && s.h1 === 'Entrar' && s.imgs.length === 4 && s.imgs.every(Boolean), `${name}: apresentação (com os avatares do Resenha) e o formulário de entrar`, s);
    ok(s.azul === 'rgb(61, 91, 255)' && s.go === 'rgb(61, 91, 255)' && s.roxo === 0, `${name}: azul da Pop no painel e no Entrar, sem o roxo antigo`, s);
    ok(s.esq && s.nova <= s.vh && !s.over, `${name}: "Esqueceu?" na linha da senha e o formulário inteiro à vista, sem rolar para o lado`, s);
    if (name === 'pc') ok(s.l && s.c && s.l.x + s.l.w <= s.c.x, 'pc: apresentação à esquerda do cartão', s);
    else ok(s.l && s.c && s.l.y === 0 && s.c.y > 0 && s.c.y < 260 && s.c.w === s.vw && !s.qr, 'celular: faixa no alto, formulário logo abaixo na largura toda, sem o QR (é o celular que lê)', s);
    if (name === 'pc') { ok(s.qr, 'pc: "Celular" (QR Code) na linha do "ou entre com"', s); await p.click('#auth .auth-newbtn'); await new Promise(r => setTimeout(r, 400)); const s2 = await state(p); ok(s2.h1 === 'Criar uma conta' && s2.landing && s2.go === 'rgb(61, 91, 255)' && s2.roxo === 0, '"Criar uma conta" abre o cadastro no mesmo azul e a apresentação fica', s2); await p.screenshot({ path: `${SH}/apresentacao-criar.png` }); }
    await p.close();
  }
  const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 });
  await p.goto(BASE + '/invite/abc123', { waitUntil: 'networkidle0' }); await new Promise(r => setTimeout(r, 600));
  const inv = await state(p); await p.screenshot({ path: `${SH}/apresentacao-convite.png` });
  ok(!inv.landing && inv.c.x > 300 && inv.go === 'rgb(61, 91, 255)', 'com convite: sem apresentação, o cartão no meio', inv);
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\napresentacao-test: tudo ok');
process.exit(fails ? 1 : 0);
