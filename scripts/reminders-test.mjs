// "Me lembre disso" (server/reminders.js, public/reminders.js). Parte 1 pela API: validações, quem pode, trocar o
// horário da mesma mensagem, o aviso na hora (gateway), celular com o app fechado e mensagem apagada. Parte 2 no
// navegador: clique direito na mensagem → Me lembre disso (horários prontos), aviso na tela com "Ir para a mensagem"
// e a aba Lembretes da Caixa de entrada. Uso: node scripts/reminders-test.mjs  (capturas em .testshots/lembrete-*.png)
import http from 'node:http';
import fs from 'node:fs';
import WebSocket from 'ws';
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const got = [];
const ntfy = http.createServer((req, res) => { let b = ''; req.on('data', d => (b += d)); req.on('end', () => { try { got.push(JSON.parse(b)); } catch { got.push({ raw: b }); } res.end('{}'); }); });
await new Promise(r => ntfy.listen(0, r));
const BASE = await ownServer('reminders', 3434, 41736, { NTFY_URL: `http://127.0.0.1:${ntfy.address().port}`, DISCOVER_OFF: '1', REMINDERS_MIN_MS: '1000', REMINDERS_TICK_MS: '300' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ _status: r.status, data: await r.json().catch(() => ({})) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.data.token, 'PATCH', '/me', {}); return { tok: r.data.token, id: me.data.id }; };
const gw = (tok) => { const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + tok), q = []; ws.on('message', (raw) => q.push(JSON.parse(raw)));
  return { ws, q, wait: async (t, f, ms = 4000) => { for (let i = 0; i < ms / 50; i++) { const k = q.findIndex(m => m.t === t && (!f || f(m.d))); if (k >= 0) return q.splice(k, 1)[0].d; await sleep(50); } return null; } }; };
const ana = await reg('ana'), beto = await reg('beto'), eva = await reg('eva');
const g = (await call(ana.tok, 'POST', '/guilds', { name: 'Turma' })).data;
await call(beto.tok, 'POST', '/invites/' + (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).data.code);
const A = gw(ana.tok); const ready = await A.wait('READY');
const text = ready.guilds.find(x => x.id === g.id).channels.find(c => c.type === 0);
const msg = (await call(beto.tok, 'POST', `/channels/${text.id}/messages`, { content: 'amanhã a gente vê aquele vídeo do boss' })).data;
const soon = () => Date.now() + 1500;

ok((await call(ana.tok, 'POST', '/reminders', { message_id: msg.id, due_at: Date.now() - 60e3 }))._status === 400, 'horário no passado: recusado');
ok((await call(ana.tok, 'POST', '/reminders', { message_id: msg.id, due_at: Date.now() + 400 * 864e5 }))._status === 400, 'mais de 1 ano: recusado');
ok((await call(eva.tok, 'POST', '/reminders', { message_id: msg.id, due_at: soon() + 60e3 }))._status === 404, 'quem não vê a mensagem não cria lembrete');
const r1 = await call(ana.tok, 'POST', '/reminders', { message_id: msg.id, due_at: Date.now() + 3600e3, note: 'ver o vídeo' });
ok(r1._status === 200 && r1.data.message?.id === msg.id && r1.data.note === 'ver o vídeo', 'cria o lembrete com a mensagem e o recado', r1.data.note);
ok((await A.wait('REMINDERS', d => d.length === 1)) !== null, 'os aparelhos da ana recebem a lista');
const r2 = await call(ana.tok, 'POST', '/reminders', { message_id: msg.id, due_at: soon() });
ok(r2.data.id === r1.data.id && r2.data.note === 'ver o vídeo' && (await call(ana.tok, 'GET', '/reminders')).data.length === 1, 'a mesma mensagem de novo troca o horário (sem duplicar, mantém o recado)');
const fire = await A.wait('REMINDER_FIRE', null, 5000);
ok(fire?.id === r1.data.id && fire.fired_at && /boss/.test(fire.message?.content || ''), 'na hora: o aviso chega com a mensagem', fire?.message?.content);
const list = (await call(ana.tok, 'GET', '/reminders')).data;
ok(list.length === 1 && list[0].fired_at, 'depois de chegar, continua na lista (até marcar como feito)');
ok((await call(ana.tok, 'DELETE', '/reminders/' + list[0].id))._status === 200 && (await call(ana.tok, 'GET', '/reminders')).data.length === 0, 'Feito tira da lista');

// celular: beto com o app fechado
await call(beto.tok, 'PUT', '/me/settings', { patch: { pushTopic: 'resenha-beto-123456' } });
got.length = 0;
await call(beto.tok, 'POST', '/reminders', { message_id: msg.id, due_at: soon() });
await sleep(2500);
ok(got.some(x => x.topic === 'resenha-beto-123456' && /Lembrete/.test(x.title)) && !got.some(x => /boss/.test(x.message + x.title)), 'app fechado: lembrete no celular, sem o texto da mensagem (só quem e onde)', got.map(x => x.title + ' / ' + x.message));
// mensagem apagada antes da hora: some sem avisar
const m2 = (await call(beto.tok, 'POST', `/channels/${text.id}/messages`, { content: 'vai sumir' })).data;
await call(ana.tok, 'POST', '/reminders', { message_id: m2.id, due_at: soon() });
await call(beto.tok, 'DELETE', `/channels/${text.id}/messages/${m2.id}`);
A.q.length = 0; await sleep(2200);
ok(!A.q.some(m => m.t === 'REMINDER_FIRE') && (await call(ana.tok, 'GET', '/reminders')).data.length === 0, 'mensagem apagada: o lembrete some sem avisar');
// salvar sem horário: não dispara, não duplica, some ao tirar
const sv = await call(ana.tok, 'POST', '/reminders', { message_id: msg.id, saved: true });
const sv2 = await call(ana.tok, 'POST', '/reminders', { message_id: msg.id, saved: true });
ok(sv._status === 200 && sv.data.saved && sv2.data.id === sv.data.id, 'Salvar mensagem: guarda uma vez só (salvar de novo não duplica)');
A.q.length = 0; await sleep(1200);
ok(!A.q.some(m => m.t === 'REMINDER_FIRE') && (await call(ana.tok, 'GET', '/reminders')).data.some(r => r.saved && !r.fired_at), 'salva nunca vira aviso e fica na lista');
// quem sai do servidor: a salva continua na lista, mas sem o conteúdo da mensagem nem o canal
await call(beto.tok, 'POST', '/reminders', { message_id: msg.id, saved: true });
await call(beto.tok, 'DELETE', `/guilds/${g.id}/members/me`);
const bl = (await call(beto.tok, 'GET', '/reminders')).data, bs = bl.find(r => r.saved);
ok(bs && bs.gone && !bs.message && !bs.channel, 'saiu do servidor: a salva fica sem a mensagem e sem o canal', bs && { gone: bs.gone, msg: !!bs.message });
A.ws.close();

// ---------- parte 2: interface ----------
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const ctx = await browser.createBrowserContext(), P = await ctx.newPage(); await P.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap');
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text.id);
  await P.waitForSelector(`[data-mid="${msg.id}"]`);
  const b = await P.evaluate((id) => { const r = document.querySelector(`[data-mid="${id}"]`).getBoundingClientRect(); return { x: r.x + 200, y: r.y + r.height / 2 }; }, msg.id);
  await P.mouse.click(b.x, b.y, { button: 'right' }); await P.waitForSelector('.menu .it');
  ok(await P.evaluate(() => { const it = [...document.querySelectorAll('.menu .it')].find(i => /Me lembre disso/.test(i.textContent)); it?.dispatchEvent(new MouseEvent('mouseenter')); return !!it; }), 'clique direito na mensagem: "Me lembre disso"');
  await sleep(250);
  const subs = await P.evaluate(() => [...document.querySelectorAll('.menu[data-depth="1"] .it')].map(i => i.textContent));
  ok(subs.includes('Em 20 minutos') && subs.includes('Em 1 hora') && subs.some(s => /(Amanhã|Hoje) de manhã/.test(s)) && subs.includes('Escolher data e hora…'), 'horários prontos e "Escolher data e hora…"', subs);
  await P.screenshot({ path: `${SH}/lembrete-menu.png` });
  await P.evaluate(() => [...document.querySelectorAll('.menu[data-depth="1"] .it')].find(i => i.textContent === 'Em 1 hora').click());
  await sleep(500);
  ok(await P.evaluate((id) => window.__lc.S.reminders.some(r => r.message_id === id && !r.fired_at), msg.id), 'escolher "Em 1 hora" cria o lembrete');
  // trocar para daqui a pouco (API) e ver o aviso chegar
  await call(ana.tok, 'POST', '/reminders', { message_id: msg.id, due_at: soon() });
  await P.waitForSelector('#remind-banner', { timeout: 6000 }).catch(() => { });
  const ban = await P.evaluate(() => document.querySelector('#remind-banner')?.textContent || '');
  ok(/Lembrete: mensagem de beto/.test(ban) && /Ir para a mensagem/.test(ban) && /Adiar 1 h/.test(ban), 'aviso na tela com Ir para a mensagem e Adiar 1 h', ban.slice(0, 120));
  await sleep(300); await P.screenshot({ path: `${SH}/lembrete-aviso.png` });
  ok(await P.evaluate(() => /\d/.test(document.querySelector('.inbox-btn .ibadge')?.textContent || '')), 'o número da Caixa de entrada conta o lembrete que chegou');
  await P.evaluate(() => document.querySelector('#remind-banner')?.remove());
  await P.click('.inbox-btn'); await P.waitForSelector('.inboxpop .ib-tabs');
  await P.evaluate(() => [...document.querySelectorAll('.inboxpop .ib-tabs button')].find(b => /Lembretes/.test(b.textContent)).click());
  await sleep(400);
  const tab = await P.evaluate(() => document.querySelector('.inboxpop .ib-body')?.textContent || '');
  ok(/Chegou/.test(tab) && /boss/.test(tab), 'Caixa de entrada → Lembretes mostra o que chegou', tab.slice(0, 100));
  await P.screenshot({ path: `${SH}/lembrete-caixa.png` });
  await P.evaluate(() => document.querySelector('.inboxpop .ib-rdone')?.click()); await sleep(500);
  ok(await P.evaluate(() => window.__lc.S.reminders.every(r => r.saved) && /Salva/.test(document.querySelector('.inboxpop .ib-body')?.textContent || '')), 'Feito tira o lembrete; a salva continua na aba');
  await P.screenshot({ path: `${SH}/lembrete-salvas.png` });
  await P.evaluate(() => document.querySelector('.inboxpop .ib-rdone')?.click()); await sleep(500);
  ok(await P.evaluate(() => window.__lc.S.reminders.length === 0 && /Nenhum lembrete/.test(document.querySelector('.inboxpop .ib-body')?.textContent || '')), 'tirar das salvas: a aba fica vazia');
} finally { await browser.close(); }
ntfy.close();
console.log(fails ? `\n${fails} FALHA(S)` : '\nLEMBRETES OK'); process.exit(fails ? 1 : 0);
