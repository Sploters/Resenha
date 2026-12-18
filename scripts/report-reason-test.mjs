// Denúncia com motivo (public/mod.js reportMessage, server/reputation.js): clique direito → Reportar Mensagem → escolhe o motivo
// e escreve detalhes; a mensagem some para quem denunciou e o motivo fica guardado para a moderação; spam continua sem
// janela. Uso: node scripts/report-reason-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('reportwhy', 3451, 41770, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ _status: r.status, data: await r.json().catch(() => ({})) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.data.token, 'PATCH', '/me', {}); return { tok: r.data.token, id: me.data.id }; };
const ana = await reg('ana'), beto = await reg('beto'), caio = await reg('caio');
const g = (await call(ana.tok, 'POST', '/guilds', { name: 'Turma' })).data; const code = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).data.code;
for (const u of [beto, caio]) await call(u.tok, 'POST', '/invites/' + code);
const reasonOf = async (mid, uid) => { const { DatabaseSync } = await import('node:sqlite'); const db = new DatabaseSync('./.testdata-reportwhy/resenha.db'); const r = db.prepare('SELECT kind, reason FROM rep_flags WHERE message_id=? AND user_id=?').get(mid, uid); db.close(); return r; };
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const P = await browser.newPage(); await P.setViewport({ width: 1280, height: 800 });
  P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, caio.tok);
  await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap');
  const text = await P.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0), g.id);
  const m = (await call(beto.tok, 'POST', `/channels/${text.id}/messages`, { content: 'mensagem horrível' })).data;
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text.id); await P.waitForSelector(`[data-mid="${m.id}"]`);
  const b = await P.evaluate((id) => { const r = document.querySelector(`[data-mid="${id}"]`).getBoundingClientRect(); return { x: r.x + 200, y: r.y + r.height / 2 }; }, m.id);
  await P.mouse.click(b.x, b.y, { button: 'right' }); await P.waitForSelector('.menu .it');
  ok(await P.evaluate(() => { const it = [...document.querySelectorAll('.menu .it')].find(i => i.textContent.trim() === 'Reportar Mensagem'); it?.click(); return !!it; }), 'clique direito: "Reportar Mensagem"');
  await P.waitForSelector('.rpt-opts'); await sleep(200);
  ok(await P.evaluate(() => document.querySelectorAll('.rpt-opt').length === 5), 'cinco motivos para escolher');
  ok(await P.evaluate(() => !document.querySelector('.rpt-opt.on')), 'nenhum motivo marcado de início (radar V15)');
  await P.evaluate(() => [...document.querySelectorAll('.rpt-opt')].find(o => /Assédio/.test(o.textContent)).click());
  await P.type('.rpt input', 'fica mandando isso para todo mundo');
  await P.evaluate(() => [...document.querySelectorAll('.modal .btn')].find(x => x.textContent === 'Denunciar').click()); await sleep(700);
  const r = await reasonOf(m.id, caio.id);
  ok(r?.kind === 'toxic' && r.reason === 'Assédio ou perseguição: fica mandando isso para todo mundo', 'o motivo e os detalhes ficam guardados para a moderação', r);
  ok(await P.evaluate((id) => !!document.querySelector(`[data-mid="${id}"].flagged`), m.id), 'a mensagem fica escondida para quem denunciou');
  // spam continua direto, sem janela
  const m2 = (await call(beto.tok, 'POST', `/channels/${text.id}/messages`, { content: 'compre já' })).data; await sleep(500);
  const r2 = await call(ana.tok, 'POST', `/channels/${text.id}/messages/${m2.id}/flag`, { kind: 'spam' });
  ok(r2._status === 200 && (await reasonOf(m2.id, ana.id))?.reason === null, 'spam pela API: sem motivo (sem janela)');
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nDENÚNCIA OK'); process.exit(fails ? 1 : 0);
