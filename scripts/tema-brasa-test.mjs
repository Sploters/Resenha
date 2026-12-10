// Tema "Brasa" (opcional; public/v2.css, themes.js, state.js applyTheme): quem escolhe tem fundos quentes, destaque laranja
// (sem cor própria escolhida) e botão principal com texto escuro; quem não escolhe continua no Escuro de sempre (o padrão
// não muda). A claridade do fundo fica perto da do Escuro (só muda o tom). Capturas em .testshots/tema-brasa-*.png.
// Uso: node scripts/tema-brasa-test.mjs  (BROWSER=caminho do Chrome/Edge)
// tempo-ci: 20
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('tema-brasa', 3601, 41901);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => (await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' })).token;
const ana = await reg('ana'), beto = await reg('beto');
await call(ana, 'POST', '/guilds', { name: 'Turma' });
await call(ana, 'PUT', '/me/settings', { patch: { theme: 'brasa' } });
const lum = (hex) => { const [r, g, b] = hex.slice(1).match(/../g).map(x => parseInt(x, 16)).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
const browser = await puppeteer.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] });
async function look(tok, name) {
  // contexto próprio: as preferências guardadas não passam de uma pessoa para a outra
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport({ width: 1280, height: 800 });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); await new Promise(r => setTimeout(r, 1200));
  const r = await p.evaluate(() => { const cs = getComputedStyle(document.documentElement), b = document.querySelector('.btn:not(.grey):not(.red):not(.green):not(.link)');
    return { theme: document.documentElement.dataset.theme, brand: cs.getPropertyValue('--brand').trim(), bgPri: cs.getPropertyValue('--bg-pri').trim(), cBlurple: cs.getPropertyValue('--c-blurple').trim(),
      mainBg: getComputedStyle(document.querySelector('#main, main') || document.body).backgroundColor, btn: b && getComputedStyle(b).color, font: getComputedStyle(document.body).fontFamily }; });
  await p.screenshot({ path: `${SH}/tema-brasa-${name}.png` }); await ctx.close(); return r;
}
try {
  const b = await look(ana, 'brasa'), d = await look(beto, 'padrao');
  ok(b.theme === 'brasa' && b.brand === '#ff7a1a' && b.bgPri === '#221e1a' && b.cBlurple === '#ff7a1a', 'quem escolheu: tema Brasa, destaque laranja e fundos quentes', b);
  ok(!b.btn || b.btn === 'rgb(23, 18, 14)', 'botão principal com texto escuro', b.btn);
  ok(d.theme === 'dark' && d.brand !== '#ff7a1a' && d.cBlurple === '#5865f2', 'quem não escolheu: continua no Escuro, sem laranja', d);
  ok(/Geist/.test(b.font) && /Geist/.test(d.font), 'texto em Geist nos dois', { b: b.font, d: d.font });
  const lb = lum(b.bgPri), ld = lum(d.bgPri);
  ok(Math.abs(lb - ld) < 0.01, 'fundo da conversa (--bg-pri) com claridade parecida com a do Escuro', { brasa: b.bgPri, escuro: d.bgPri, lb, ld });
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\ntema-brasa-test: tudo ok');
process.exit(fails ? 1 : 0);
