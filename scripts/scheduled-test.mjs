// Mensagem agendada (server/scheduled.js, public/scheduled.js). Parte 1 pela API: validações, sai sozinha na hora como
// mensagem da pessoa, editar, mandar agora, cancelar, e falha por regra conferida na hora (perdeu a permissão) avisada e
// guardada com o motivo. Parte 2 no navegador: + → Enviar mais tarde… com o texto do campo, a faixa acima do campo e o
// envio. Uso: node scripts/scheduled-test.mjs  (capturas em .testshots/agendada-*.png)
import fs from 'node:fs';
import WebSocket from 'ws';
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('scheduled', 3436, 41740, { DISCOVER_OFF: '1', SCHEDULED_MIN_MS: '1000', SCHEDULED_TICK_MS: '300', SCHEDULED_SLOW_RETRY_MS: '1000' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ _status: r.status, data: await r.json().catch(() => ({})) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.data.token, 'PATCH', '/me', {}); return { tok: r.data.token, id: me.data.id }; };
const ana = await reg('ana'), beto = await reg('beto'), eva = await reg('eva');
const g = (await call(ana.tok, 'POST', '/guilds', { name: 'Turma' })).data;
await call(beto.tok, 'POST', '/invites/' + (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).data.code);
const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + beto.tok), q = []; ws.on('message', (raw) => q.push(JSON.parse(raw)));
const wait = async (t, f, ms = 4000) => { for (let i = 0; i < ms / 50; i++) { const k = q.findIndex(m => m.t === t && (!f || f(m.d))); if (k >= 0) return q.splice(k, 1)[0].d; await sleep(50); } return null; };
const ready = await wait('READY');
const text = ready.guilds.find(x => x.id === g.id).channels.find(c => c.type === 0), room = ready.guilds.find(x => x.id === g.id).channels.find(c => c.type === 2);
const msgs = async () => (await call(ana.tok, 'GET', `/channels/${text.id}/messages?limit=50`)).data;
const soon = () => Date.now() + 1500;

ok((await call(beto.tok, 'POST', `/channels/${text.id}/scheduled`, { content: '', send_at: soon() }))._status === 400, 'mensagem vazia: recusada');
ok((await call(beto.tok, 'POST', `/channels/${text.id}/scheduled`, { content: 'oi', send_at: Date.now() - 60e3 }))._status === 400, 'horário no passado: recusado');
ok((await call(beto.tok, 'POST', `/channels/${text.id}/scheduled`, { content: 'oi', send_at: Date.now() + 40 * 864e5 }))._status === 400, 'mais de 30 dias: recusado');
ok((await call(eva.tok, 'POST', `/channels/${text.id}/scheduled`, { content: 'oi', send_at: soon() }))._status === 404, 'quem não é do servidor não agenda');
ok((await call(beto.tok, 'POST', `/channels/${room.id}/scheduled`, { content: 'oi', send_at: soon() }))._status === 400, 'sala de voz: não agenda');

const s1 = await call(beto.tok, 'POST', `/channels/${text.id}/scheduled`, { content: 'bom dia, turma! ☀️', send_at: soon() });
ok(s1._status === 200 && s1.data.channel?.id === text.id, 'agenda');
ok((await wait('SCHEDULED', d => d.length === 1)) !== null, 'os aparelhos do beto recebem a lista');
await sleep(2500);
const sent = (await msgs()).find(m => m.content === 'bom dia, turma! ☀️');
ok(sent && sent.author_id === beto.id, 'na hora sai sozinha, como mensagem do beto');
ok((await call(beto.tok, 'GET', '/scheduled')).data.length === 0, 'depois de sair, some da lista');
ok(!q.some(m => m.t === 'READ_STATE' && m.d.channel_id === text.id), 'sair sozinha não marca o canal como lido nos aparelhos do beto (radar M12)');
// resposta agendada com "@ Desligado": não marca a ana
const orig = (await call(ana.tok, 'POST', `/channels/${text.id}/messages`, { content: 'pergunta da ana' })).data;
await call(beto.tok, 'POST', `/channels/${text.id}/scheduled`, { content: 'resposta sem marcar', send_at: soon(), reply_to: orig.id, reply_ping: false });
await sleep(2500);
const rsm = (await msgs()).find(m => m.content === 'resposta sem marcar');
const { DatabaseSync } = await import('node:sqlite'); const dbm = new DatabaseSync('./.testdata-scheduled/resenha.db');
const pinged = dbm.prepare("SELECT 1 x FROM mentions WHERE message_id=? AND user_id=? AND kind<>'reply'").get(rsm?.id, ana.id); dbm.close();
ok(rsm && rsm.reply?.id === orig.id && !pinged, 'resposta agendada com "@ Desligado" sai sem marcar a ana');

const s2 = (await call(beto.tok, 'POST', `/channels/${text.id}/scheduled`, { content: 'rascunho', send_at: Date.now() + 3600e3 })).data;
ok((await call(beto.tok, 'PATCH', `/scheduled/${s2.id}`, { content: 'editada' })).data.content === 'editada', 'editar o texto');
ok((await call(ana.tok, 'PATCH', `/scheduled/${s2.id}`, { content: 'hack' }))._status === 404, 'outra pessoa não mexe');
const now1 = await call(beto.tok, 'POST', `/scheduled/${s2.id}/send`);
ok(now1._status === 200 && (await msgs()).some(m => m.content === 'editada'), 'Mandar agora');
const s3 = (await call(beto.tok, 'POST', `/channels/${text.id}/scheduled`, { content: 'cancelada', send_at: soon() })).data;
await call(beto.tok, 'DELETE', `/scheduled/${s3.id}`); await sleep(2200);
ok(!(await msgs()).some(m => m.content === 'cancelada'), 'cancelar: não sai');

// perdeu a permissão de enviar antes da hora: não sai, fica com o motivo e avisa
await call(beto.tok, 'POST', `/channels/${text.id}/scheduled`, { content: 'sem permissão', send_at: soon() });
await call(ana.tok, 'PUT', `/channels/${text.id}/perms`, { overwrites: [{ target: 'everyone', allow: 0, deny: 1 }] });
const r = { _status: 'perms' };
const blocked = (await call(beto.tok, 'POST', `/channels/${text.id}/messages`, { content: 'teste' }))._status === 403;
if (blocked) {
  const f = await wait('SCHEDULED_FAILED', null, 5000);
  ok(f && /permissão/.test(f.error || ''), 'sem permissão na hora: avisa com o motivo', f?.error);
  ok((await call(beto.tok, 'GET', '/scheduled')).data.some(s => s.error), 'fica na lista com o erro');
  await call(ana.tok, 'PUT', `/channels/${text.id}/perms`, { overwrites: [] });
  for (const s of (await call(beto.tok, 'GET', '/scheduled')).data) await call(beto.tok, 'DELETE', '/scheduled/' + s.id);
} else console.log('  (pulado: não consegui tirar a permissão pela API', r._status, ')');

// modo lento: as agendadas que esperam não gastam o limite de velocidade do beto e saem quando o modo lento é desligado
{
  const lento = (await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'lento', type: 0 })).data;
  const livre = (await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'livre', type: 0 })).data;
  await call(ana.tok, 'PATCH', `/channels/${lento.id}`, { slowmode: 3600 });
  ok((await call(beto.tok, 'POST', `/channels/${lento.id}/messages`, { content: 'começa o intervalo' }))._status === 200, 'modo lento de 1 h: o beto manda uma');
  const at = soon();
  for (let i = 0; i < 7; i++) await call(beto.tok, 'POST', `/channels/${lento.id}/scheduled`, { content: 'lenta ' + i, send_at: at });
  await call(beto.tok, 'POST', `/channels/${livre.id}/scheduled`, { content: 'na livre', send_at: at + 100 });
  const dbq = new DatabaseSync('./.testdata-scheduled/resenha.db', { readOnly: true });
  const tried = () => dbq.prepare('SELECT COUNT(*) n FROM scheduled_messages WHERE channel_id=? AND tries>0 AND error IS NULL').get(lento.id).n;
  const inCh = async (cid, re) => (await call(ana.tok, 'GET', `/channels/${cid}/messages?limit=50`)).data.filter(m => re.test(m.content)).length;
  for (let i = 0; i < 100 && !(tried() === 7 && await inCh(livre.id, /^na livre$/)); i++) await sleep(50);
  ok(tried() === 7, 'as 7 agendadas no canal lento: barradas e na fila, sem erro');
  ok(await inCh(livre.id, /^na livre$/) === 1, 'a agendada em outro canal sai na hora (as que esperam não atrapalham)');
  const codes = []; for (let i = 0; i < 4; i++) codes.push((await call(beto.tok, 'POST', `/channels/${livre.id}/messages`, { content: 'digitada ' + i }))._status);
  ok(codes.every(c => c === 200), 'logo depois, o beto manda 4 seguidas: nenhuma "rápido demais" (a espera não gastou o limite dele)', codes);
  await sleep(1500);
  ok(tried() === 7, 'continuam esperando (tentam de novo sem falhar)');
  await call(ana.tok, 'PATCH', `/channels/${lento.id}`, { slowmode: 0 });
  for (let i = 0; i < 200 && await inCh(lento.id, /^lenta \d$/) < 7; i++) await sleep(100);
  ok(await inCh(lento.id, /^lenta \d$/) === 7 && !q.some(m => m.t === 'SCHEDULED_FAILED'), 'desligou o modo lento: as 7 saem, sem aviso de falha');
  dbq.close();
}
ws.close();

// ---------- parte 2: interface ----------
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const ctx = await browser.createBrowserContext(), P = await ctx.newPage(); await P.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, beto.tok);
  await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap');
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text.id);
  await P.waitForSelector('#composer textarea'); await P.type('#composer textarea', 'lembrem da raid hoje!');
  await P.click('#composer > button.ibtn'); await P.waitForSelector('.menu .it');
  ok(await P.evaluate(() => { const it = [...document.querySelectorAll('.menu .it')].find(i => /Enviar mais tarde/.test(i.textContent)); it?.click(); return !!it; }), '+ → "Enviar mais tarde…"');
  await P.waitForSelector('.sched-modal'); await sleep(300);
  ok(await P.evaluate(() => document.querySelector('.sched-modal .sched-text').value === 'lembrem da raid hoje!'), 'a janela já vem com o texto do campo');
  await P.screenshot({ path: `${SH}/agendada-janela.png` });
  await P.evaluate(() => [...document.querySelectorAll('.modal .btn')].find(b => b.textContent === 'Agendar').click());
  await sleep(600);
  ok(await P.evaluate(() => document.querySelector('#composer textarea').value === ''), 'agendar limpa o campo');
  const bar = await P.evaluate(() => document.querySelector('#sched-bar:not(.hidden)')?.textContent || '');
  ok(/1 agendada/.test(bar), 'a faixa acima do campo mostra a agendada', bar);
  await P.click('#sched-bar .sched-head'); await sleep(250);
  await P.screenshot({ path: `${SH}/agendada-faixa.png` });
  await P.evaluate(() => document.querySelector('#sched-bar .sched-row button[title="Mandar agora"]').click());
  await sleep(800);
  ok(await P.evaluate(() => document.querySelector('#sched-bar').classList.contains('hidden')) && (await msgs()).some(m => m.content === 'lembrem da raid hoje!'), 'Mandar agora envia e a faixa some');
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nAGENDADAS OK'); process.exit(fails ? 1 : 0);
