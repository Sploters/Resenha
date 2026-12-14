// Entrar com Discord e Google na tela (public/oauth.js), com o provedor de mentira de scripts/oauth-mock.mjs:
//  - botões Discord e Google ("ou entre com") na tela de entrar e na de criar conta (só os que o servidor ligou);
//  - navegador: vai ao provedor na mesma aba, volta em /?oauth=<id>, mostra o cadastro com o nome sugerido e entra;
//  - Minha conta (sem senha): "Discord vinculado", "Criar senha"; gerar códigos confirma pelo Discord numa janelinha
//    (sem pedir senha); criar a senha também, e depois a conta entra com ela;
//  - app (Android/PC): abre fora o link de confirmação, mostra "Continue no navegador" e entra quando o login termina.
// Uso: node scripts/oauth-ui-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
import { oauthMock } from './oauth-mock.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const CREDS = { discord: { id: 'disc-id', secret: 'disc-secret' }, google: { id: 'goog-id', secret: 'goog-secret' } };
const PORT = 3568, MOCK = await oauthMock(3569, CREDS);
const BASE = await ownServer('oauthui', PORT, 41868, { DISCOVER_OFF: '1', OAUTH_TEST_BASE: MOCK.base, PUBLIC_URL: `http://localhost:${PORT}`,
  DISCORD_CLIENT_ID: CREDS.discord.id, DISCORD_CLIENT_SECRET: CREDS.discord.secret, GOOGLE_CLIENT_ID: CREDS.google.id, GOOGLE_CLIENT_SECRET: CREDS.google.secret });
const DISC = { id: '80351110224678912', username: 'zeca_gamer', global_name: 'Zé Carlos', avatar: null };
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--window-size=1280,800'] });
const clickText = (p, sel, txt) => p.evaluate((s, t) => { const b = [...document.querySelectorAll(s)].find(x => x.textContent.trim() === t); if (b) b.click(); return !!b; }, sel, txt);
const okWait = (pr, m) => pr.then(() => ok(true, m), (e) => ok(false, m, e.message));
try {
  // primeira conta (vira administradora) com senha, para o Discord ser uma conta comum
  await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ana', password: 'senha-boa-123' }) });
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport({ width: 1280, height: 800 });
  await p.goto(BASE); await p.waitForSelector('#auth .oa-btn', { timeout: 10000 }).catch(() => { });
  const btns = await p.$$eval('#auth .oa-btn', l => l.map(b => b.textContent.trim() + '/' + b.getAttribute('aria-label') + '/' + Math.round(b.getBoundingClientRect().top)));
  const alt = await p.$eval('#auth .auth-qrbtn', b => Math.round(b.getBoundingClientRect().top));
  ok(btns.join('|') === `Discord/Entrar com Discord/${alt}|Google/Entrar com Google/${alt}`, 'tela de entrar: Discord, Google e Celular na mesma linha', [btns, alt]);
  await p.evaluate(() => document.querySelector('#auth .auth-newbtn').click());
  await p.waitForFunction(() => document.querySelectorAll('#auth .oa-btn').length === 2, { timeout: 5000 }).then(() => ok(true, 'e na de criar conta'), () => ok(false, 'e na de criar conta'));
  await p.evaluate(() => document.querySelector('#auth .auth-switch a').click());
  await p.waitForSelector('#auth .oa-discord');

  // navegador: mesma aba, volta em /?oauth=, cadastro com o nome sugerido
  MOCK.next = DISC;
  await Promise.all([p.waitForNavigation({ timeout: 10000 }).catch(() => { }), p.click('#auth .oa-discord')]);
  const form = await p.waitForSelector('.oa-signup input[name=username]', { timeout: 10000 }).then(() => true, () => false);
  ok(form, 'volta do Discord: abre o cadastro');
  ok(!(await p.evaluate(() => location.search)), 'o ?oauth= sai do endereço');
  const sug = await p.evaluate(() => ({ u: document.querySelector('.oa-signup input[name=username]')?.value, d: document.querySelector('.oa-signup input[name=display_name]')?.value, t: document.querySelector('.modal h2')?.textContent }));
  ok(sug.u === 'zeca_gamer' && sug.d === 'Zé Carlos' && /Discord/.test(sug.t), 'nome de usuário e de exibição do Discord já preenchidos', sug);
  await clickText(p, '.modal .mf button', 'Criar conta');
  await okWait(p.waitForSelector('#rail .rail-wrap', { timeout: 10000 }), '"Criar conta" entra no app');

  // Minha conta sem senha
  await p.evaluate(() => window.__lc.openSettings('account'));
  await okWait(p.waitForFunction(() => /Vinculado/.test(document.querySelector('.oa-row')?.textContent || '') && document.querySelector('.oa-newpw'), { timeout: 8000 }), 'Minha conta: Discord vinculado e "Criar senha" (a conta não tem senha)');
  const rows = await p.$$eval('.oa-row', l => l.map(r => r.textContent));
  ok(rows.length === 2 && /Desvincular/.test(rows[0]) && /Google.*Vincular/.test(rows[1]), 'Discord com Desvincular, Google com Vincular', rows);
  // logos oficiais (public/icons/): carregam e o "G" do Google fica em 20x20, sem esticar
  await p.waitForFunction(() => [...document.querySelectorAll('.oa-row .oa-logo img')].every(i => i.complete && i.naturalWidth > 0), { timeout: 5000 }).catch(() => { });
  const logos = await p.$$eval('.oa-row .oa-logo img', l => l.map(i => ({ src: i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0, w: i.getBoundingClientRect().width, h: i.getBoundingClientRect().height })));
  ok(logos.length === 2 && logos[0].src.split('?')[0] === '/icons/discord-mark-white.svg' && logos[1].src.split('?')[0] === '/icons/google-g.svg' /* ?v=<versão>: cache longo (#219) */ && logos.every(x => x.ok) && logos[1].w === 20 && logos[1].h === 20, 'logos oficiais (SVG), G do Google em 20x20', logos);
  await p.evaluate(() => [...document.querySelectorAll('.rc-card button')].find(b => /Gerar/.test(b.textContent)).click());
  await p.waitForSelector('.modal .oa-note');
  ok(!(await p.$('.modal input[name=password]')), 'gerar códigos não pede senha: explica que confirma pelo Discord');
  const gen = await p.$$('.modal .mf button'); MOCK.next = DISC;
  const pop = new Promise(r => browser.once('targetcreated', r));
  await gen[gen.length - 1].click();
  await pop;
  await okWait(p.waitForFunction(() => document.querySelectorAll('.rc-grid li').length === 8, { timeout: 10000 }), 'confirma pelo Discord numa janelinha e mostra os 8 códigos novos');
  await sleep(800);
  { const open = (await browser.pages()).map(x => x.url()).filter(u => /oauth|authorize/.test(u)); ok(!open.length, 'a janelinha fechou sozinha', open); }
  await clickText(p, '.modal .mf button', 'Já guardei'); await sleep(300);

  // criar a senha (confirma pelo Discord de novo) e entrar com ela
  await p.type('.oa-newpw input[name=new-password]', 'Senha.nova-123'); await p.type('.oa-newpw input[name=new-password-2]', 'Senha.nova-123');
  MOCK.next = DISC;
  await p.click('.oa-newpw button');
  await okWait(p.waitForFunction(() => !document.querySelector('.oa-newpw') && /Alterar senha/.test(document.body.textContent), { timeout: 10000 }), '"Criar senha": confirma e troca para "Alterar senha"');
  const lg = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'zeca_gamer', password: 'Senha.nova-123' }) });
  ok(lg.status === 200, 'e a conta entra com a senha nova', lg.status);

  // app Android: abre o link de confirmação fora e espera
  const m = await (await browser.createBrowserContext()).newPage();
  await m.setUserAgent((await browser.userAgent()) + ' ResenhaApp/1.0'); await m.setViewport({ width: 360, height: 640, isMobile: true, hasTouch: true });
  await m.goto(BASE); await m.waitForSelector('#auth .oa-discord', { timeout: 10000 });
  const out = new Promise(r => browser.once('targetcreated', r));
  await m.click('#auth .oa-discord');
  const t = await out, ext = await t.page();
  await ext.waitForSelector('button[type=submit]', { timeout: 8000 }).catch(() => { });
  ok(/\/api\/oauth\/go\//.test(ext.url()) && /Entrar com o Discord/.test(await ext.content()), 'app: abre "Entrar com o Discord" no navegador', ext.url());
  ok(/Continue no navegador/.test(await m.evaluate(() => document.querySelector('.modal h2')?.textContent || '')), 'e o app mostra "Continue no navegador"');
  MOCK.next = DISC;
  await Promise.all([ext.waitForNavigation({ timeout: 10000 }).catch(() => { }), ext.click('button[type=submit]')]);
  ok(/volte para o app/.test(await ext.content()), 'navegador: "Feche esta aba e volte para o app"');
  await okWait(m.waitForSelector('#rail .rail-wrap', { timeout: 10000 }), 'o app entra sozinho');
} finally {
  await browser.close();
}
console.log(fails ? `\n${fails} FALHA(S)` : '\noauth-ui-test: tudo ok');
process.exit(fails ? 1 : 0);
