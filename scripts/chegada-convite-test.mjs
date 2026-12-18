// Chegada de quem foi convidado (public/chegada.js → server/chegada.js): abre /invite/<código> sem conta, erra a senha,
// cria a conta, entra no servidor e manda a 1ª mensagem; cada passo conta uma vez, recarregar não conta de novo, e o
// painel (GET /api/chegada, só o administrador) mostra só números: nada de nome, conta ou IP no banco.
// Uso: node scripts/chegada-convite-test.mjs  (BROWSER=caminho do Chrome/Edge)
// tempo-ci: 20
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('chegada', 3796, 41996, { DISCOVER_OFF: '1', GAMES_SYNC: '0', DEALS: '0' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().then(j => ({ status: r.status, ...j })));
const ana = (await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' })).token; // 1ª conta: administradora
const g = await call(ana, 'POST', '/guilds', { name: 'Turma da Ana' });
const inv = await call(ana, 'POST', `/guilds/${g.id}/invites`, {});
const counts = async () => { const r = await call(ana, 'GET', '/chegada'); const t = r.tipos?.find(x => x.tipo === 'convite'); return { r, n: Object.fromEntries((t?.passos || []).map(p => [p.passo, p.n])), motivos: t?.passos.find(p => p.passo === 'cadastro_erro')?.motivos }; };

ok((await call('', 'POST', '/chegada', { k: 'convite', s: 'qualquer' })).status === 400 && (await call('', 'POST', '/chegada', { k: 'convite', s: 'cadastro_erro', d: 'meu nome' })).status === 400, 'passo ou motivo desconhecido: recusado');
ok((await call('bia', 'GET', '/chegada')).status === 401 && (await call((await call('', 'POST', '/register', { username: 'caio', password: 'Teste.senha-123' })).token, 'GET', '/chegada')).status === 403, 'totais: só o administrador da instalação');

const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument(() => { window.__lcArrivalTest = true; });
  await p.goto(BASE + '/invite/' + inv.code, { waitUntil: 'networkidle0' });
  await p.waitForSelector('#auth form.auth-form input[autocomplete="username"]', { timeout: 20000 });
  await p.type('#auth input[autocomplete="username"]', 'bia');
  await p.type('#auth input[type="password"]', 'curta');
  await p.click('#auth .auth-go'); await sleep(400);
  await p.click('#auth .auth-go'); await sleep(400); // a mesma falha de novo: conta uma vez
  let c = await counts();
  ok(c.n.abriu === 1 && c.n.cadastro_visto === 1 && c.n.cadastro_enviado === 1 && c.motivos?.senha === 1 && !c.n.conta_criada, 'abriu, viu o cadastro, apertou e errou a senha (uma vez cada)', c);
  await p.click('#auth input[type="password"]', { clickCount: 3 }); await p.type('#auth input[type="password"]', 'Outra.senha-456');
  await p.click('#auth .auth-go');
  await p.waitForFunction((gid) => window.__lc?.S?.guilds?.has(gid) && document.querySelector('#composer textarea'), { timeout: 30000 }, g.id).catch(() => { });
  await sleep(800);
  await p.type('#composer textarea', 'oi turma'); await p.keyboard.press('Enter'); await sleep(1200);
  await p.type('#composer textarea', 'segunda'); await p.keyboard.press('Enter'); await sleep(800);
  c = await counts();
  ok(c.n.conta_criada === 1 && c.n.no_servidor === 1 && c.n.primeira_msg === 1, 'conta criada, entrou no servidor do convite e mandou a 1ª mensagem (a 2ª não conta)', c);
  await p.goto(BASE + '/invite/' + inv.code, { waitUntil: 'networkidle0' }); await sleep(1500);
  c = await counts();
  ok(c.n.abriu === 1 && c.n.no_servidor === 1, 'abriu o link de novo já com conta: não conta outra vez', c);
  const txt = JSON.stringify(c.r);
  ok(!/bia|ana|127\.0\.0\.1|::1/.test(txt.replace(/"(nome|tipo|passo|desde)":"[^"]*"/g, '')), 'os totais não trazem nome nem IP', c.r);
} finally { await browser.close(); }
const cols = await fetch(BASE + '/api/chegada', { headers: { authorization: 'Bearer ' + ana } }).then(r => r.json()).then(r => Object.keys(r));
ok(cols.join() === 'dias,desde,tipos', 'resposta só com dias, data inicial e tipos', cols);
console.log(fails ? `\n${fails} FALHA(S)` : '\nchegada-convite-test: tudo ok');
process.exit(fails ? 1 : 0);
