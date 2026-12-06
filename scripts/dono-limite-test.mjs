// O dono não fica travado pelos limites de login, e o cartão de convite volta sozinho depois do limite (#17):
// - aparelho conhecido: quem já entrou neste navegador guarda um código do aparelho (POST /api/login-device). Com ele, as
//   senhas erradas contam só para aquele aparelho (5 livres, depois espera crescente), e não valem o teto da conta inteira
//   (60 erradas/h somando todos os IPs), o limite do IP (pela VPN todo mundo chega com o mesmo IP, o do Docker) nem o de
//   10 por minuto. Código de outra conta ou inventado não vale nada;
// - o cartão de convite, depois do limite de códigos errados, mostra "Muitos convites…" (antes: "Convite inválido" até
//   recarregar) e volta sozinho quando o limite passa.
// IPs diferentes: CF-Connecting-IP vindo de um endereço confiável (TRUST_PROXY_FROM, server/clientip.js).
// Uso: node scripts/dono-limite-test.mjs
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const WIN = 12e3; // janela do limite de convites, curta só no teste (o padrão é 10 min)
const BASE = await ownServer('donolimite', 3503, 41803, { TRUST_PROXY_FROM: '127.0.0.1,::1', INVITE_MISS_WINDOW_MS: String(WIN), DISCOVER_OFF: '1' });
const call = async (m, p, body, ip, tok) => {
  const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(ip ? { 'cf-connecting-ip': ip } : {}), ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { s: r.status, j, retry: r.headers.get('retry-after') };
};
const PW = 'Teste.senha-123';
const login = (u, pw, ip, device) => call('POST', '/login', { username: u, password: pw, ...(device ? { device } : {}) }, ip);
const tok = (await call('POST', '/register', { username: 'dono', password: PW }, '198.51.100.1')).j.token;
const amigoTok = (await call('POST', '/register', { username: 'amigo', password: PW }, '198.51.100.5')).j.token;

console.log('código do aparelho');
const d1 = await call('POST', '/login-device', {}, '198.51.100.1', tok), dev = d1.j.device;
ok(d1.s === 200 && /^[0-9a-f]{64}$/.test(dev || ''), 'quem está logado recebe o código do aparelho', d1.s);
ok(!!dev && (await call('POST', '/login-device', { device: dev }, '198.51.100.1', tok)).j.device === dev, 'pedir de novo com o código: o mesmo (só renova)');
const devAmigo = (await call('POST', '/login-device', {}, '198.51.100.5', amigoTok)).j.device;
ok(!!devAmigo && devAmigo !== dev, 'cada conta tem o seu');
ok((await call('POST', '/login-device', { device: devAmigo }, '198.51.100.1', tok)).j.device !== devAmigo, 'código de outra conta não passa a valer para esta');
ok((await call('POST', '/login-device', {}, '198.51.100.1')).s === 401, 'sem login: nada de código');

// IP conhecido: o dono já entrou com a senha certa de casa (sem o código do aparelho, ex.: navegador novo)
const CASA = '198.51.100.30';
ok((await login('dono', PW, CASA)).s === 200, 'o dono entra de casa (o IP fica conhecido da conta)');
console.log('conta do dono travada (60 erradas de 12 IPs em 1 h)');
for (let k = 0; k < 12; k++) for (let i = 0; i < 5; i++) await login('dono', 'x' + i, `192.0.2.${10 + k}`);
const trav = await login('dono', PW, '198.51.100.2');
ok(trav.s === 429, 'sem o aparelho, de um IP novo: a conta espera (como antes)');
ok(/Tente de novo em/.test(trav.j.error || '') && /No computador, use "Entrar com QR Code"/.test(trav.j.error || ''), 'o aviso diz quanto falta e lembra o "Entrar com QR Code" no computador (no celular o botão não aparece)', trav.j.error);
ok((await login('dono', PW, CASA)).s === 200, 'de casa (IP onde o dono já entrou): entra sem o aparelho, mesmo com a conta travada');
const casaErr = []; for (let i = 0; i < 6; i++) casaErr.push((await login('dono', 'errada' + i, CASA)).s);
ok(casaErr.slice(0, 5).every((x) => x === 401) && casaErr[5] === 429, 'de casa também vale a espera crescente de conta + IP (5 erradas e espera)', casaErr);
const r1 = await login('dono', PW, '198.51.100.2', dev);
ok(r1.s === 200 && !!r1.j.token, 'com o aparelho conhecido: o dono entra', r1.s);
// (de outro IP: o .2 virou IP conhecido do dono com a entrada acima)
ok((await login('dono', PW, '198.51.100.12', devAmigo)).s === 429, 'com o código de outra conta: continua esperando');
ok((await login('dono', PW, '198.51.100.12', 'f'.repeat(64))).s === 429, 'com um código inventado: continua esperando');

console.log('VPN: todo mundo chega com o mesmo IP');
const V = '198.51.100.77'; // o IP que todos da VPN dividem
for (let i = 0; i < 12; i++) await login('dono', 'errada' + i, V); // passa do limite de 10 por minuto (IP + conta)
for (let i = 0; i < 30; i++) await login('outro' + i, 'errada', V); // 30 erradas: o IP espera 15 min
ok((await login('amigo', PW, V)).s === 429, 'sem o aparelho: quem chega pela VPN espera');
ok((await login('dono', PW, V, dev)).s === 200, 'com o aparelho: o dono entra pela VPN');

console.log('o aparelho tem a espera dele');
const errs = []; for (let i = 0; i < 5; i++) errs.push((await login('dono', 'errada' + i, '198.51.100.9', dev)).s);
ok(errs.every((s) => s === 401), '5 erradas com o aparelho: 401', errs);
const w = await login('dono', PW, '198.51.100.9', dev);
ok(w.s === 429 && /Tente de novo em/.test(w.j.error || ''), 'depois: o aparelho espera, mesmo com a senha certa', w.j.error);
const dev2 = r1.j.token && (await call('POST', '/login-device', {}, '198.51.100.2', r1.j.token)).j.device;
ok(!!dev2 && dev2 !== dev && (await login('dono', PW, '198.51.100.2', dev2)).s === 200, 'outro aparelho do dono não espera');

console.log('checagem do código de cadastro no limite');
{
  let r; for (let i = 0; i < 31; i++) r = await call('GET', '/signup/NAOEXISTE' + i, null, '198.51.100.40');
  ok(r.s === 429 && r.j.retry_after > 0 && +r.retry === r.j.retry_after && /Tente de novo em/.test(r.j.error || ''), 'o 429 da checagem diz quanto falta (retry_after e Retry-After)', { s: r.s, j: r.j, h: r.retry });
}

console.log('no navegador');
const g = (await call('POST', '/guilds', { name: 'Turma do Convite' }, null, tok)).j;
const code = (await call('POST', `/guilds/${g.id}/invites`, {}, null, tok)).j.code;
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const ctx = await browser.createBrowserContext(), P = await ctx.newPage(); await P.setViewport({ width: 1280, height: 800 });
  P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await P.goto(BASE); await P.evaluate((t) => { localStorage.lc_token = t; }, tok); await P.reload();
  await P.waitForSelector('#rail .rail-wrap');
  const saved = await P.waitForFunction(() => /"dono"/.test(localStorage.lc_dev || ''), { timeout: 8000 }).then(() => true, () => false);
  ok(saved, 'logado: o navegador guarda o código do aparelho');
  // sair e entrar pela tela de login com a conta travada (o teto de 60 erradas/h continua valendo)
  await P.evaluate(() => localStorage.removeItem('lc_token')); await P.reload();
  await P.waitForSelector('.auth-form input[autocomplete=username]');
  await P.type('.auth-form input[autocomplete=username]', 'dono'); await P.type('.auth-form input[type=password]', PW);
  await P.click('.auth-form .auth-go');
  const inside = await P.waitForSelector('#rail .rail-wrap', { timeout: 10000 }).then(() => true, () => false);
  ok(inside, 'conta travada: o dono entra pela tela de login neste navegador', inside || await P.evaluate(() => document.querySelector('.auth-form .err')?.textContent));
  if (!inside) { await P.evaluate((t) => { localStorage.lc_token = t; }, tok); await P.reload(); } // segue para a parte do convite
  if (await P.waitForSelector('#rail .rail-wrap', { timeout: 10000 }).then(() => true, () => false)) {
    // cartão de convite depois do limite de códigos errados (100 por pessoa em 10 min; no teste, 12 s)
    const text = await P.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0).id, g.id);
    await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text); await sleep(800);
    await P.evaluate(() => { window.__semRecarregar = 1; });
    for (let i = 0; i < 100; i++) await call('POST', `/invites/ZZ${1000 + i}`, null, null, tok);
    const lim = await call('GET', `/invites/${code}?peek=1`, null, null, tok);
    ok(lim.s === 429 && lim.j.retry_after > 0 && lim.j.retry_after <= WIN / 1e3 && +lim.retry === lim.j.retry_after, '429 diz quanto falta (retry_after e Retry-After)', { s: lim.s, j: lim.j, h: lim.retry });
    await call('POST', `/channels/${text}/messages`, { content: `entra aí /invite/${code}` }, null, tok);
    await P.waitForFunction(() => { const c = document.querySelector('#msgs .invcard:not(.loading)'); return c && !c.classList.contains('loading'); }, { timeout: 6000 }).catch(() => { });
    const first = await P.evaluate(() => document.querySelector('#msgs .invcard')?.textContent || '');
    ok(/Muitos convites/.test(first) && !/Convite inválido/.test(first), 'no limite: o cartão diz que são muitos convites, não "Convite inválido"', first);
    ok(await P.evaluate(() => !!document.querySelector('#msgs .invcard button')), 'e tem o botão para tentar de novo');
    const back = await P.waitForFunction(() => /Turma do Convite/.test(document.querySelector('#msgs .invcard')?.textContent || ''), { timeout: WIN + 10e3 }).then(() => true, () => false);
    ok(back, 'quando o limite passa, o cartão volta sozinho com o servidor do convite', back || await P.evaluate(() => document.querySelector('#msgs .invcard')?.textContent));
    ok(await P.evaluate(() => window.__semRecarregar === 1), 'sem recarregar a página');
    // link /invite/… aberto no limite de convites: diz quanto falta e entra sozinho quando passa (antes o convite do link se perdia)
    const A = await (await browser.createBrowserContext()).newPage(); await A.setViewport({ width: 1280, height: 800 });
    A.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await A.evaluateOnNewDocument(() => { window.__toasts = []; new MutationObserver(() => { const t = document.getElementById('toast'); if (t && window.__toasts.at(-1) !== t.textContent) window.__toasts.push(t.textContent); }).observe(document, { childList: true, subtree: true }); });
    await A.goto(BASE); await A.evaluate((t) => { localStorage.lc_token = t; }, amigoTok);
    for (let i = 0; i < 100; i++) await call('POST', `/invites/YY${1000 + i}`, null, null, amigoTok);
    await A.goto(BASE + '/invite/' + code);
    const t1 = await A.waitForFunction(() => window.__toasts.find(x => /Muitas tentativas de convite/.test(x)), { timeout: 10000 }).then(x => x.jsonValue(), () => null);
    ok(/Tentamos de novo sozinhos em \d+ s/.test(t1 || ''), 'link de convite no limite: diz quanto falta e que tenta de novo sozinho', t1 || await A.evaluate(() => window.__toasts));
    const joined = await A.waitForFunction((gid) => window.__lc?.S?.guilds?.has(gid), { timeout: WIN + 15e3 }, g.id).then(() => true, () => false);
    ok(joined, 'quando o limite passa, o link entra sozinho no servidor, sem recarregar', joined);
  }
} finally { await browser.close(); }

// trocar a senha apaga os códigos de aparelho conhecido (quem guardou um com a senha vazada não ganha tentativas a mais
// contra a senha nova): na troca pela conta, no reset do administrador e no scripts/reset-password.mjs
console.log('trocar a senha apaga os códigos de aparelho');
{
  const PW2 = 'Outra.senha-456', other = (await login('dono', PW, '198.51.100.3', dev2)).j.token; // outra sessão (quem tem a senha vazada)
  const devX = other && (await call('POST', '/login-device', {}, '198.51.100.3', other)).j.device;
  ok(!!devX && (await login('dono', PW, '198.51.100.3', devX)).s === 200, 'antes da troca: o código guardado pelo outro aparelho vale', !!devX);
  const chg = await call('POST', '/me/password', { old: PW, new: PW2 }, '198.51.100.1', tok);
  ok(chg.s === 200, 'o dono troca a senha', chg.j);
  for (const [d, who] of [[devX, 'do outro aparelho'], [dev2, 'de outro aparelho do dono'], [dev, 'deste aparelho']]) {
    const r = await login('dono', PW2, '198.51.100.4', d);
    ok(r.s === 429, `depois da troca, o código ${who} não vale mais: a conta (travada pelas 60 erradas) espera, como sem código`, r.s);
  }
  ok((await call('POST', '/login-device', {}, '198.51.100.1', tok)).s === 200, 'a sessão que trocou a senha pede um código novo');
  const adm = fs.readFileSync('server/admin.js', 'utf8'), cli = fs.readFileSync('scripts/reset-password.mjs', 'utf8');
  ok(/hashPw\(pw, salt\), salt, u\.id\);\r?\n\s*run\('DELETE FROM login_devices WHERE user_id=\?', u\.id\)/.test(adm), 'reset da senha pelo administrador também apaga os códigos');
  ok(/DELETE FROM login_devices WHERE user_id=\?'\)\.run\(u\.id\)/.test(cli), 'scripts/reset-password.mjs também apaga os códigos');
}
console.log(fails ? `\n${fails} FALHA(S)` : '\ndono-limite-test: tudo ok');
process.exit(fails ? 1 : 0);
