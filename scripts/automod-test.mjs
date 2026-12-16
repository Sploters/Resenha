// AutoMod de ponta a ponta num servidor de teste: mensagem barrada (envio e edição), dono e moderação livres, entrada
// por convite pausada pelo anti-invasão, advertência pelo app e a página Configurações do servidor → AutoMod (sem erro
// no console).
// Uso: BROWSER=... node scripts/automod-test.mjs
import puppeteer from 'puppeteer-core';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('automod', 3397, 41397, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ s: r.status, d: await r.json().catch(() => ({})) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.d.token, 'PATCH', '/me', {}); return { tok: r.d.token, id: me.d.id }; };
const dono = await reg('dono'), ana = await reg('ana'), bia = await reg('bia');
const gid = (await call(dono.tok, 'POST', '/guilds', { name: 'Turma' })).d.id;
const cid = (() => { const db = new DatabaseSync('./.testdata-automod/resenha.db'); const x = db.prepare('SELECT id FROM channels WHERE guild_id=? AND type=0 ORDER BY position LIMIT 1').get(gid).id; db.close(); return x; })();
const inv = (await call(dono.tok, 'POST', `/guilds/${gid}/invites`, {})).d.code;
ok((await call(ana.tok, 'POST', `/invites/${inv}`)).s === 200, 'ana entra pelo convite');

let r = await call(dono.tok, 'PATCH', `/guilds/${gid}/automod`, { words: { on: true, list: 'golpe*' }, links: { on: true, mode: 'invites' }, raid: { on: true, joins: 5, mins: 1, pause: 10 } });
ok(r.s === 200 && r.d.settings.words.on, 'dono liga o AutoMod');
r = await call(ana.tok, 'POST', `/channels/${cid}/messages`, { content: 'caí num GOLP3 hoje' });
ok(r.s === 403 && r.d.code === 'automod' && /palavra bloqueada/.test(r.d.error), 'palavra bloqueada: mensagem não entra', r);
ok((await call(ana.tok, 'POST', `/channels/${cid}/messages`, { content: 'entra aqui discord.gg/xyz' })).d.code === 'automod', 'convite do Discord barrado');
const m = (await call(ana.tok, 'POST', `/channels/${cid}/messages`, { content: 'tudo certo' })).d;
ok(m.id && (await call(ana.tok, 'PATCH', `/channels/${cid}/messages/${m.id}`, { content: 'golpeado' })).d.code === 'automod', 'mensagem normal entra; editar para a palavra é barrado');
ok((await call(dono.tok, 'POST', `/channels/${cid}/messages`, { content: 'golpe' })).s === 200, 'dono não é barrado');
const hist = (await call(dono.tok, 'GET', `/channels/${cid}/messages`)).d;
ok(Array.isArray(hist) && !hist.some(x => /golp|discord/i.test(x.content)) || hist.filter(x => /golp/i.test(x.content)).length === 1, 'nada barrado chegou ao chat');
const audit = (await call(dono.tok, 'GET', `/guilds/${gid}/audit`)).d;
ok(audit.entries?.some(e => e.action === 'automod_words' && e.target_id === ana.id && !e.actor_id), 'registro de auditoria: AutoMod barrou a palavra', audit.entries?.map(e => e.action));

// anti-invasão: 5 entradas em 1 min (depois de ligado) pausam a próxima
const outros = []; for (let i = 0; i < 5; i++) outros.push(await reg('raid' + i));
for (const u of outros) await call(u.tok, 'POST', `/invites/${inv}`);
r = await call(bia.tok, 'POST', `/invites/${inv}`);
ok(r.s === 403 && /pausou/.test(r.d.error), '5 entradas em 1 min: a próxima fica pausada', r);
ok((await call(dono.tok, 'POST', `/guilds/${gid}/automod/unpause`)).s === 200 && (await call(bia.tok, 'POST', `/invites/${inv}`)).s === 200, 'dono libera e a bia entra');
r = await call(dono.tok, 'POST', `/guilds/${gid}/members/${bia.id}/warnings`, { reason: 'teste' });
ok(r.d.count === 1, 'dono adverte a bia');

// página do AutoMod (componentes de sempre: row, seg, toggle)
const browser = await puppeteer.launch({ executablePath: process.env.BROWSER, headless: true, args: ['--no-sandbox'] });
const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 900 });
const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', c => c.type() === 'error' && !/favicon|404|net::/i.test(c.text()) && errs.push(c.text()));
await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, dono.tok);
await p.goto(BASE, { waitUntil: 'domcontentloaded' }); await p.waitForSelector('#rail .rail-wrap', { timeout: 20000 });
{
  const theme = 'tela';
  await p.evaluate(async (gid) => { const m = await window.__lc.import('settings.js'); m.openSettings('server', { gid }); }, gid);
  await p.waitForFunction(() => [...document.querySelectorAll('.ni, .nme')].some(n => n.dataset.k === 'automod'), { timeout: 8000 });
  await p.evaluate(() => [...document.querySelectorAll('.ni, .nme')].find(n => n.dataset.k === 'automod').click());
  await p.waitForFunction(() => document.querySelector('.automod-page textarea'), { timeout: 8000 });
  const txt = await p.evaluate(() => document.querySelector('.automod-page').innerText);
  ok(/palavras bloqueadas/i.test(txt) && /anti-invasão/i.test(txt) && /advertências/i.test(txt), `página AutoMod abre (${theme})`);
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/automod-${theme}.png` });
  await p.keyboard.press('Escape'); await new Promise(r => setTimeout(r, 300));
}
ok(!errs.length, 'sem erro no console', errs.slice(0, 3));
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\nautomod: tudo ok');
process.exit(fails ? 1 : 0);
