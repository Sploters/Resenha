// Cadastro por convite (public/auth.js inviteCard): quem abre /invite/<código> sem conta vê para onde vai antes de criar a
// conta: capa, ícone, nome do servidor e quantos estão online. Convite inválido: fica o aviso simples de antes. Os campos
// do cadastro continuam lá. Em 390 px o cartão cabe na largura.
// Uso: node scripts/convite-cadastro-previa-test.mjs  (BROWSER=caminho do Chrome/Edge)
// tempo-ci: 15
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('convite-cadastro', 3599, 41899);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const ana = (await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' })).token;
const g = await call(ana, 'POST', '/guilds', { name: 'Turma da Ana' });
const inv = await call(ana, 'POST', `/guilds/${g.id}/invites`, {});
const browser = await puppeteer.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] });
try {
  const p = await browser.newPage(); await p.setViewport({ width: 390, height: 844 });
  await p.goto(BASE + '/invite/' + inv.code, { waitUntil: 'networkidle0' });
  await p.waitForSelector('#auth .auth-inv.on', { timeout: 8000 }).catch(() => { });
  const r = await p.evaluate(() => { const b = document.querySelector('#auth .auth-inv.on'); return b && { t: b.innerText, w: b.getBoundingClientRect().width, vw: innerWidth, cover: !!b.querySelector('.auth-inv-cover'), ic: !!b.querySelector('.auth-inv-ic'), pw: !!document.querySelector('#auth input[type=password]') }; });
  ok(r && /Turma da Ana/.test(r.t) && /\d+ online/.test(r.t) && /1 membro/.test(r.t), 'cartão com o nome do servidor, online e membros', r);
  ok(r?.cover && r.ic && r.pw, 'capa, ícone e o formulário do cadastro', r);
  ok(r && r.w <= r.vw, 'cabe em 390 px', r);
  await p.goto(BASE + '/invite/naoexiste99', { waitUntil: 'networkidle0' }); await new Promise(res => setTimeout(res, 800));
  const bad = await p.evaluate(() => ({ card: !!document.querySelector('#auth .auth-inv.on'), note: !!document.querySelector('#auth p.sub.invited') }));
  ok(!bad.card && bad.note, 'convite inválido: só o aviso de antes', bad);
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nconvite-cadastro-previa-test: tudo ok');
process.exit(fails ? 1 : 0);
