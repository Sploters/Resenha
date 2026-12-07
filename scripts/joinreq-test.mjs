// Pedir para entrar no servidor de um amigo (I14): quem não tem convite vê, em "Entrar com um convite", os servidores onde
// há amigos seus e pede para entrar; o pedido chega como cartão na DM de um amigo que pode convidar; aceitar põe a pessoa no
// servidor. Recusar não avisa quem pediu. Limites: 3 por dia, banido não pede, servidor pode desligar os pedidos, quem não é
// amigo não vê o servidor.
// Uso: node scripts/joinreq-test.mjs
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3303, BASE = `http://localhost:${PORT}`, DATA = './.testdata-joinreq';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA); fs.mkdirSync(DATA, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC: '0' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
const reg = async (u) => { const r = await call('', 'POST', '/register', { username: u, password: 'Teste.senha-123' }); await call(r.token, 'PATCH', '/me', {}); const tmp = await call(r.token, 'POST', '/guilds', { name: 'eu' }); const ms = await call(r.token, 'GET', `/guilds/${tmp.id}/members`); await call(r.token, 'DELETE', `/guilds/${tmp.id}`); return { tok: r.token, name: u, id: ms.users[0].id }; };
const befriend = async (a, b) => { await call(a.tok, 'POST', '/relationships', { username: b.name }); await call(b.tok, 'PUT', `/relationships/${a.id}`, {}); };
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const dono = await reg('dono'), amigo = await reg('amigo'), novo = await reg('novo'), estranho = await reg('estranho');
  ok(!!novo.id && !!amigo.id, 'contas criadas', [novo.id, amigo.id]);
  const g = await call(dono.tok, 'POST', '/guilds', { name: 'Turma do CS' });
  const g2 = await call(dono.tok, 'POST', '/guilds', { name: 'Fechado' });
  const inv = await call(dono.tok, 'POST', `/guilds/${g.id}/invites`, {}); await call(amigo.tok, 'POST', `/invites/${inv.code}`, {});
  const inv2 = await call(dono.tok, 'POST', `/guilds/${g2.id}/invites`, {}); await call(amigo.tok, 'POST', `/invites/${inv2.code}`, {});
  await call(dono.tok, 'PATCH', `/guilds/${g2.id}`, { join_requests: false });
  await befriend(novo, amigo);

  let s = await call(novo.tok, 'GET', '/join-requests/suggestions');
  ok(s.servers?.length === 1 && s.servers[0].guild.name === 'Turma do CS' && s.servers[0].friends[0].username === 'amigo' && s.servers[0].can_ask, 'novo vê o servidor do amigo (o que desligou os pedidos não aparece)', s.servers?.map(x => x.guild.name));
  ok((await call(estranho.tok, 'GET', '/join-requests/suggestions')).servers.length === 0, 'quem não é amigo de ninguém lá não vê nada');
  ok((await call(novo.tok, 'POST', `/guilds/${g2.id}/join-requests`, {})).status === 403, 'servidor com pedidos desligados recusa');
  ok((await call(estranho.tok, 'POST', `/guilds/${g.id}/join-requests`, {})).status === 403, 'sem amigo lá: não pede');

  // pedido pela tela
  const page = async (tok) => { const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 1280, height: 860 }); p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; }); await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok); await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); return p; };
  const pn = await page(novo.tok);
  await pn.click('#rail .rail-item.add'); await sleep(500);
  await pn.evaluate(() => [...document.querySelectorAll('.modal .addsrv-card')].find(e => e.textContent.includes('Entrar com um convite')).click()); await sleep(1000);
  const rows = await pn.$$eval('.jr-row', els => els.map(e => e.textContent));
  ok(rows.length === 1 && rows[0].includes('Turma do CS') && rows[0].includes('amigo está aqui'), 'tela mostra "Servidores dos seus amigos"', rows);
  if (process.env.SHOT) await pn.screenshot({ path: process.env.SHOT });
  await pn.click('.jr-row .btn'); await sleep(800);
  ok(await pn.$eval('.jr-row .btn', b => b.textContent) === 'Pedido enviado', 'botão vira "Pedido enviado"');

  // o amigo recebe o cartão na DM e aceita
  const pa = await page(amigo.tok);
  const dm = await call(amigo.tok, 'POST', '/dms', { user_id: novo.id });
  await pa.evaluate((id) => window.__lc.go('@me', id), dm.id); await pa.waitForSelector('.jrcard:not(.loading)', { timeout: 8000 }).catch(() => { });
  ok(await pa.$eval('.jrcard', e => e.textContent.includes('Turma do CS') && e.textContent.includes('novo quer entrar')).catch(() => false), 'amigo vê o cartão "novo quer entrar"', await pa.$eval('.jrcard', e => e.textContent).catch(() => null));
  await pa.evaluate(() => [...document.querySelectorAll('.jrcard button')].find(b => b.textContent === 'Aceitar').click()); await sleep(1200);
  ok(await pa.$eval('.jrcard', e => e.textContent.includes('Você aceitou')), 'cartão do amigo: "Você aceitou"');
  ok(await pn.evaluate((gid) => window.__lc.S.guilds.has(gid), g.id), 'novo entrou no servidor (aparece na lista dele)');

  // recusar não avisa; limite de 3 por dia
  const g3 = await call(amigo.tok, 'POST', '/guilds', { name: 'Do amigo' });
  const r3 = await call(novo.tok, 'POST', `/guilds/${g3.id}/join-requests`, {});
  ok(r3.status === 200 && r3.request.to.username === 'amigo', 'pedido para outro servidor do amigo', r3.status);
  await call(amigo.tok, 'POST', `/join-requests/${r3.request.id}/decline`);
  const seen = await call(novo.tok, 'GET', `/join-requests/${r3.request.id}`);
  ok(seen.request.state === 'pending', 'quem pediu não vê a recusa (continua "Pedido enviado")', seen.request.state);
  ok((await call(novo.tok, 'POST', `/guilds/${g3.id}/join-requests`, {})).repeated === true, 'pedir de novo devolve o mesmo pedido');
  const g4 = await call(amigo.tok, 'POST', '/guilds', { name: 'Outro' }), g5 = await call(amigo.tok, 'POST', '/guilds', { name: 'Mais um' });
  ok((await call(novo.tok, 'POST', `/guilds/${g4.id}/join-requests`, {})).status === 200, '3º pedido do dia');
  const lim = await call(novo.tok, 'POST', `/guilds/${g5.id}/join-requests`, {});
  ok(lim.status === 429, '4º pedido no mesmo dia é barrado', lim);
  // banido
  await befriend(estranho, amigo);
  await call(amigo.tok, 'PUT', `/guilds/${g5.id}/bans/${estranho.id}`, {});
  const ban = await call(estranho.tok, 'POST', `/guilds/${g5.id}/join-requests`, {});
  ok(ban.status === 403, 'banido não pede', ban.status);
} finally { await browser.close(); srv.kill(); rmRetry(DATA); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
