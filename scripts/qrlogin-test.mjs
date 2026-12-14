// Entrar com QR Code (server/qrlogin.js + public/auth.js): quem só conhece o código (visto na rede, num print, na URL
// /qr/<código>) não consegue consultar nem receber a chave da sessão; só o aparelho que criou o código, com o segredo
// `poll` no cabeçalho X-QR-Poll. Sem ele 401; errado ou código desconhecido 403; a chave sai uma vez só e o código morre;
// nada vai para cache. E o fluxo de verdade na tela de login continua funcionando (navegador).
// Uso: node scripts/qrlogin-test.mjs   (BROWSER=caminho do Chrome/Edge)
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('qrlogin', 3277, 41077);
const call = async (m, p, { tok, poll, body } = {}) => {
  const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}), ...(poll !== undefined ? { 'x-qr-poll': poll } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, cc: r.headers.get('cache-control') || '', j: await r.json().catch(() => ({})) };
};
const reg = await call('POST', '/register', { body: { username: 'ana', password: 'Teste.senha-123' } });
const A = reg.j.token;

console.log('API');
const q = await call('POST', '/qr-login');
ok(q.s === 200 && q.j.code && typeof q.j.poll === 'string' && q.j.poll.length >= 32 && q.j.poll !== q.j.code, 'criar: devolve o código e um segredo de consulta separado', Object.keys(q.j));
ok(/no-store/.test(q.cc), 'criar: Cache-Control no-store', q.cc);
const { code, poll } = q.j;
let g = await call('GET', `/qr-login/${code}`);
ok(g.s === 401 && !g.j.state, 'consultar sem o segredo: 401', g);
ok(/no-store/.test(g.cc), 'consulta: Cache-Control no-store', g.cc);
g = await call('GET', `/qr-login/${code}`, { poll: 'x'.repeat(32) });
ok(g.s === 403 && !g.j.state, 'consultar com segredo errado: 403', g);
g = await call('GET', `/qr-login/naoexiste123`, { poll });
ok(g.s === 403, 'código desconhecido: 403 (não diz se existe)', g.s);
g = await call('GET', `/qr-login/${code}`, { poll });
ok(g.s === 200 && g.j.state === 'pending', 'consultar com o segredo: pendente', g.j);
ok((await call('POST', `/qr-login/${code}/scan`, { tok: A })).s === 200, 'celular logado lê o QR');
ok((await call('POST', `/qr-login/${code}/approve`, { tok: A })).s === 200, 'celular aprova');
g = await call('GET', `/qr-login/${code}`);
ok(g.s === 401 && !g.j.token, 'aprovado, mas sem o segredo: 401 e nada de chave (quem viu o código não entra)', { s: g.s, token: !!g.j.token });
g = await call('GET', `/qr-login/${code}`, { poll: (poll || 'x').slice(0, -1) + ((poll || '').endsWith('A') ? 'B' : 'A') });
ok(g.s === 403 && !g.j.token, 'aprovado, segredo quase igual: 403 e nada de chave', { s: g.s, token: !!g.j.token });
g = await call('GET', `/qr-login/${code}`, { poll });
ok(g.s === 200 && g.j.state === 'approved' && g.j.token, 'aprovado, com o segredo: recebe a chave', { s: g.s, state: g.j.state });
const me = await call('GET', '/auth/check', { tok: g.j.token });
ok(me.s === 204, 'a chave recebida entra na conta', me.s);
g = await call('GET', `/qr-login/${code}`, { poll });
ok(g.s === 200 && g.j.state === 'expired' && !g.j.token, 'depois da 1ª entrega: o código morre (sem chave de novo)', g.j);
ok((await call('POST', `/qr-login/${code}/scan`, { tok: A })).s === 410, 'e não pode ser lido de novo');

console.log('quem pediu desiste (Resenha Next: Voltar ou fechar o app)');
const sess = async () => (await call('GET', '/sessions', { tok: A })).j.length, antes = await sess();
const q1 = (await call('POST', '/qr-login')).j;
ok((await call('DELETE', `/qr-login/${q1.code}`)).s === 403 && (await call('DELETE', `/qr-login/${q1.code}`, { poll: 'errado' })).s === 403, 'só quem tem o segredo cancela');
await call('POST', `/qr-login/${q1.code}/scan`, { tok: A });
ok((await call('DELETE', `/qr-login/${q1.code}`, { poll: q1.poll })).s === 200, 'cancelou com o celular já lendo');
ok((await call('POST', `/qr-login/${q1.code}/approve`, { tok: A })).s === 410 && await sess() === antes, 'aprovar depois: recusado, nenhuma sessão criada');
const q2 = (await call('POST', '/qr-login')).j;
await call('POST', `/qr-login/${q2.code}/scan`, { tok: A }); await call('POST', `/qr-login/${q2.code}/approve`, { tok: A });
const meio = await sess(); await call('DELETE', `/qr-login/${q2.code}`, { poll: q2.poll });
ok(meio === antes + 1 && await sess() === antes, 'cancelou logo depois da aprovação, sem buscar a chave: a sessão é encerrada', [antes, meio]);

console.log('tela de login de verdade (navegador)');
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const p = await (await browser.createBrowserContext()).newPage();
  p.on('pageerror', (e) => { console.log('  PAGEERR', e.message); fails++; });
  let made = null; const polls = [];
  p.on('response', async (r) => { if (r.request().method() === 'POST' && r.url().endsWith('/api/qr-login')) made = await r.json().catch(() => null); });
  p.on('request', (r) => { if (/\/api\/qr-login\/[^/]+$/.test(r.url()) && r.method() === 'GET') polls.push({ url: r.url(), poll: r.headers()['x-qr-poll'] || '' }); });
  await p.goto(BASE); await p.waitForSelector('.auth-qrbtn', { timeout: 60000 }); await p.evaluate(() => document.querySelector('.auth-qrbtn').click()); // "Entrar com o celular (QR Code)"
  await p.waitForSelector('.auth-qrbox svg', { timeout: 20000 });
  ok(!!made?.code, 'a tela de login gerou o QR');
  await new Promise((r) => setTimeout(r, 1800));
  ok(polls.length > 0 && polls.every((x) => x.poll === made.poll && !x.url.includes(made.poll)), 'a tela consulta com o segredo no cabeçalho (fora da URL)', polls.length);
  await call('POST', `/qr-login/${made.code}/scan`, { tok: A }); await call('POST', `/qr-login/${made.code}/approve`, { tok: A });
  await p.waitForFunction(() => !!localStorage.lc_token && !!document.querySelector('#rail'), { timeout: 15000 }).catch(() => { });
  ok(await p.evaluate(() => !!localStorage.lc_token && !!document.querySelector('#rail')), 'aprovado no celular: o computador entra sozinho');
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nqrlogin-test: tudo ok');
process.exit(fails ? 1 : 0);
