// Envio idempotente de mensagem (server/routes/messages.js + public/state.js):
// - o mesmo nonce de novo devolve a MESMA mensagem, sem duplicar (resposta perdida, app tentando outra vez);
// - nonce é por pessoa; nonce reaproveitado em outra conversa é recusado; sem nonce (ou inválido) cada envio é novo;
// - no app: o túnel respondeu 502 na 1ª tentativa; o app tenta de novo sozinho com o mesmo nonce e a mensagem entra 1 vez.
// Uso: node scripts/envio-nonce-test.mjs
// tempo-ci: 20
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('envio-nonce', 3633, 41933, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ s: r.status, d: await r.json().catch(() => ({})) }));
const reg = async (n) => (await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' })).d.token;
const ana = await reg('ana'), beto = await reg('beto');
const g = (await call(ana, 'POST', '/guilds', { name: 'Turma' })).d;
const code = (await call(ana, 'POST', `/guilds/${g.id}/invites`)).d.code; await call(beto, 'POST', '/invites/' + code);
const chans = (await call(ana, 'GET', `/guilds/${g.id}/channels`)).d;
const text = (Array.isArray(chans) ? chans : []).find(c => c.type === 0) || (await call(ana, 'POST', `/guilds/${g.id}/channels`, { name: 'geral', type: 0 })).d;
const other = (await call(ana, 'POST', `/guilds/${g.id}/channels`, { name: 'outro', type: 0 })).d;
const count = async (cid, t) => (await call(ana, 'GET', `/channels/${cid}/messages?limit=100`)).d.filter(m => m.content === t).length;

const a1 = await call(ana, 'POST', `/channels/${text.id}/messages`, { content: 'oi turma', nonce: 'nonce-teste-0001' });
const a2 = await call(ana, 'POST', `/channels/${text.id}/messages`, { content: 'oi turma', nonce: 'nonce-teste-0001' });
ok(a1.s === 200 && a2.s === 200 && a1.d.id && a1.d.id === a2.d.id && a2.d.repeated === true, 'mesmo nonce: mesma mensagem de volta', { a1: a1.d.id, a2: a2.d.id });
ok(await count(text.id, 'oi turma') === 1, 'mesmo nonce: entra uma vez só');
const b1 = await call(beto, 'POST', `/channels/${text.id}/messages`, { content: 'oi turma', nonce: 'nonce-teste-0001' });
ok(b1.s === 200 && b1.d.id !== a1.d.id && await count(text.id, 'oi turma') === 2, 'o nonce é por pessoa: outra pessoa com o mesmo nonce manda a dela');
const o1 = await call(ana, 'POST', `/channels/${other.id}/messages`, { content: 'oi turma', nonce: 'nonce-teste-0001' });
ok(o1.s === 409 && await count(other.id, 'oi turma') === 0, 'nonce reaproveitado em outra conversa: recusado', o1);
for (const n of [undefined, 'curto', 'x'.repeat(65), 'com espaço aqui']) await call(ana, 'POST', `/channels/${text.id}/messages`, { content: 'sem nonce', ...(n ? { nonce: n } : {}) });
ok(await count(text.id, 'sem nonce') === 4, 'sem nonce ou nonce inválido: cada envio é novo');
await call(ana, 'DELETE', `/channels/${text.id}/messages/${a1.d.id}`);
const a3 = await call(ana, 'POST', `/channels/${text.id}/messages`, { content: 'oi turma', nonce: 'nonce-teste-0001' });
ok(a3.s === 200 && a3.d.deleted === true && await count(text.id, 'oi turma') === 1, 'apagada depois: a repetição não traz de volta', a3.d);

// no app: 1ª tentativa recebe 502 (túnel), a 2ª passa; o app repete sozinho com o mesmo nonce
const browser = await puppeteer.launch({ executablePath: process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', headless: 'new', args: ['--no-sandbox'] });
try {
  const p = await browser.newPage(); const seen = [];
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana);
  await p.setRequestInterception(true);
  p.on('request', (q) => {
    if (q.method() === 'POST' && /\/api\/channels\/\d+\/messages$/.test(new URL(q.url()).pathname)) {
      seen.push(JSON.parse(q.postData() || '{}').nonce);
      if (seen.length === 1) return q.respond({ status: 502, contentType: 'text/html', body: 'Bad gateway' });
    }
    q.continue();
  });
  await p.goto(`${BASE}/#/${g.id}/${text.id}`); await p.waitForSelector('#rail .rail-wrap'); await p.waitForSelector('#composer textarea, .composer textarea', { timeout: 15000 });
  await p.type('#composer textarea, .composer textarea', 'tentei duas vezes'); await p.keyboard.press('Enter');
  await sleep(3000);
  ok(seen.length === 2 && seen[0] && seen[0] === seen[1], 'o app tentou de novo sozinho com o mesmo nonce', seen);
  ok(await count(text.id, 'tentei duas vezes') === 1, 'a mensagem entrou uma vez');
  ok(await p.evaluate(() => [...document.querySelectorAll('#msgs .msg')].filter(m => m.textContent.includes('tentei duas vezes')).length) === 1, 'aparece uma vez na conversa');
} catch (e) { ok(false, 'erro: ' + e.message); }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\nenvio-nonce: tudo ok');
process.exit(fails ? 1 : 0);
