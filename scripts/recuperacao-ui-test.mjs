// Códigos de recuperação na tela (public/recovery.js):
//  - criar a conta mostra os 8 códigos uma vez, com Baixar, Copiar e "Já guardei", e só então entra;
//  - "Esqueceu sua senha?" → "Usar um código": usuário já preenchido, código + senha nova → entra;
//  - Configurações › Minha conta mostra quantos sobram e gera novos com a senha (os novos aparecem uma vez);
//  - no app Android não há "Baixar" (o WebView não salva o arquivo) e, no celular, o "Usar um código" tem o texto no meio.
// Uso: node scripts/recuperacao-ui-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('recuperacaoui', 3544, 41844, { DISCOVER_OFF: '1' });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--window-size=1280,800'] });
const PW = 'Teste.senha-123', PW2 = 'Outra.senha-456', PW3 = 'Mais.uma-789';
const clickText = (p, sel, txt) => p.evaluate((s, t) => { const b = [...document.querySelectorAll(s)].find(x => x.textContent.trim() === t); if (b) b.click(); return !!b; }, sel, txt);
try {
  const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 1280, height: 800 });
  await p.evaluateOnNewDocument(() => { window.__forceRecovery = true; });
  await p.goto(BASE); await p.waitForSelector('#auth .auth-newbtn'); await p.evaluate(() => document.querySelector('#auth .auth-newbtn').click()); await sleep(200);
  const ins = await p.$$('#auth form input'); await ins[0].type('rafa'); await ins[2].type(PW);
  await p.click('#auth .auth-go');
  const shown = await p.waitForFunction(() => document.querySelectorAll('.rc-grid li').length === 8, { timeout: 8000 }).then(() => true, () => false);
  ok(shown, 'criar a conta mostra os 8 códigos');
  const codes = await p.$$eval('.rc-grid code', l => l.map(c => c.textContent));
  const btns = await p.$$eval('.modal .mf button', l => l.map(b => b.textContent.trim()));
  ok(btns.join('|') === 'Baixar|Copiar|Já guardei', 'com Baixar, Copiar e "Já guardei"', btns);
  ok(!(await p.$('#app:not(.hidden) #rail .rail-wrap')), 'ainda não entrou (os códigos vêm antes)');
  await clickText(p, '.modal .mf button', 'Baixar'); await sleep(200);
  ok(await p.$('.rc-grid') && /baixado/i.test(await p.$eval('.rc-info', e => e.textContent)), 'Baixar não fecha a janela e avisa');
  await clickText(p, '.modal .mf button', 'Já guardei');
  ok(await p.waitForSelector('#rail .rail-wrap', { timeout: 10000 }).then(() => true, () => false), '"Já guardei" entra no app');

  // esqueceu a senha: entra com um código
  await p.evaluate(() => localStorage.removeItem('lc_token')); await p.reload();
  await p.waitForSelector('.auth-form input[autocomplete=username]'); await p.type('.auth-form input[autocomplete=username]', 'rafa');
  await p.evaluate(() => document.querySelector('.auth-forgot-l').click());
  await p.waitForSelector('.auth-forgot .rc-use'); await p.evaluate(() => document.querySelector('.auth-forgot .rc-use').click());
  await p.waitForSelector('.rc-code');
  ok(await p.$eval('.modal input[name=username]', i => i.value) === 'rafa', 'o usuário já vem preenchido');
  await p.type('.rc-code', codes[2].toLowerCase()); await p.type('.modal input[name=new-password]', PW2);
  await clickText(p, '.modal .mf button', 'Trocar a senha e entrar');
  ok(await p.waitForSelector('#rail .rail-wrap', { timeout: 10000 }).then(() => true, () => false), 'código + senha nova: entra');

  // Minha conta: status e gerar novos
  await p.evaluate(() => window.__lc.openSettings('account'));
  await p.waitForFunction(() => /7 de 8/.test(document.querySelector('.rc-status')?.textContent || ''), { timeout: 8000 }).then(() => ok(true, 'Minha conta: 7 de 8 sem usar'), async () => ok(false, 'Minha conta: 7 de 8 sem usar', await p.evaluate(() => document.querySelector('.rc-status')?.textContent)));
  await p.evaluate(() => [...document.querySelectorAll('.rc-card button')].find(b => /Gerar/.test(b.textContent)).click());
  await p.waitForSelector('.modal input[name=password]'); await p.type('.modal input[name=password]', PW2);
  await clickText(p, '.modal .mf button', 'Gerar');
  const novos = await p.waitForFunction(() => document.querySelectorAll('.rc-grid li').length === 8, { timeout: 8000 }).then(() => p.$$eval('.rc-grid code', l => l.map(c => c.textContent)), () => []);
  ok(novos.length === 8 && !novos.some(c => codes.includes(c)), 'gerar novos com a senha mostra 8 códigos novos', novos);
  await clickText(p, '.modal .mf button', 'Já guardei');
  await p.waitForFunction(() => /8 de 8/.test(document.querySelector('.rc-status')?.textContent || ''), { timeout: 8000 }).then(() => ok(true, 'e a conta volta a ter 8 de 8'), () => ok(false, 'e a conta volta a ter 8 de 8'));
  const r = await fetch(BASE + '/api/recover', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'rafa', code: codes[3], password: PW3 }) });
  ok(r.status === 401, 'um código antigo não vale mais', r.status);

  // app Android (mobile/, o user agent termina em ResenhaApp/): o WebView não salva arquivo, então não há "Baixar";
  // e no celular o texto do "Usar um código" fica no meio do botão
  const m = await (await browser.createBrowserContext()).newPage();
  await m.setUserAgent((await browser.userAgent()) + ' ResenhaApp/1.0'); await m.setViewport({ width: 360, height: 640, isMobile: true, hasTouch: true });
  await m.evaluateOnNewDocument(() => { window.__forceRecovery = true; });
  await m.goto(BASE); await m.waitForSelector('#auth .auth-newbtn'); await m.evaluate(() => document.querySelector('#auth .auth-newbtn').click()); await sleep(200);
  await m.waitForSelector('#auth form input[type=password]'); await m.type('#auth form input[autocomplete=username]', 'bia'); await m.type('#auth form input[type=password]', PW);
  await m.evaluate(() => document.querySelector('#auth .auth-go').click());
  await m.waitForFunction(() => document.querySelectorAll('.rc-grid li').length === 8, { timeout: 8000 }).catch(() => {});
  const mb = await m.$$eval('.modal .mf button', l => l.map(b => b.textContent.trim()));
  ok(mb.join('|') === 'Copiar|Já guardei', 'app Android: sem "Baixar", só Copiar e "Já guardei"', mb);
  await clickText(m, '.modal .mf button', 'Já guardei'); await m.waitForSelector('#rail .rail-wrap', { timeout: 10000 }).catch(() => {});
  await m.evaluate(() => localStorage.removeItem('lc_token')); await m.reload();
  await m.waitForSelector('.auth-forgot-l'); await m.evaluate(() => document.querySelector('.auth-forgot-l').click());
  await m.waitForSelector('.auth-forgot .rc-use');
  const al = await m.$eval('.auth-forgot .rc-use', b => { const r = b.getBoundingClientRect(), g = document.createRange(); g.selectNodeContents(b); const t = g.getBoundingClientRect();
    return { off: Math.round(Math.abs((t.top + t.bottom) / 2 - (r.top + r.bottom) / 2)), h: Math.round(r.height) }; });
  ok(al.off <= 2, 'celular: o texto do "Usar um código" fica no meio do botão', al);
} finally {
  await browser.close();
}
console.log(fails ? `\n${fails} FALHA(S)` : '\nrecuperacao-ui-test: tudo ok');
process.exit(fails ? 1 : 0);
