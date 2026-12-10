// Início de conta nova sem amigos (public/home.js noFriends): além de "Adicionar pelo nome", "Chamar no WhatsApp" e
// "Copiar link de convite". Com um servidor: o link é o convite dele (/invite/<código>); sem servidor: o endereço do
// Resenha.
// Uso: node scripts/inicio-turma-test.mjs  (BROWSER=caminho do Chrome/Edge)
// tempo-ci: 15
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('inicio-turma', 3600, 41900);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const tok = (await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' })).token;
const browser = await puppeteer.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] });
try {
  await browser.defaultBrowserContext().overridePermissions(BASE, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 800 });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap');
  await p.waitForSelector('.nofriends .nf-wa', { timeout: 10000 }).catch(() => { });
  const r = await p.evaluate(() => [...document.querySelectorAll('.nofriends button')].map(b => ({ t: b.textContent.trim(), w: b.getBoundingClientRect().right <= innerWidth })));
  ok(['Chamar no WhatsApp', 'Copiar link de convite', 'Adicionar pelo nome'].every(t => r.some(b => b.t === t)), 'os três caminhos aparecem', r);
  ok(r.every(b => b.w), 'cabem na tela', r);
  await p.evaluate(() => document.querySelector('.nofriends .nf-link').click()); await new Promise(res => setTimeout(res, 600));
  let clip = await p.evaluate(() => navigator.clipboard.readText().catch(e => 'erro ' + e.message));
  ok(/^http:\/\/[^/]+\/?$/.test(clip), 'sem servidor: copia o endereço do Resenha', clip);
  const g = await call(tok, 'POST', '/guilds', { name: 'Turma' }); await new Promise(res => setTimeout(res, 600));
  await p.waitForSelector('.nofriends .nf-link'); await p.evaluate(() => document.querySelector('.nofriends .nf-link').click()); await new Promise(res => setTimeout(res, 800));
  clip = await p.evaluate(() => navigator.clipboard.readText().catch(e => 'erro ' + e.message));
  const inv = await call(tok, 'POST', `/guilds/${g.id}/invites`, {});
  ok(clip.endsWith('/invite/' + inv.code), 'com servidor: copia o convite dele (o mesmo que ainda vale)', { clip, code: inv.code });
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\ninicio-turma-test: tudo ok');
process.exit(fails ? 1 : 0);
