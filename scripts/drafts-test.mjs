// Rascunho entre aparelhos (server/drafts.js, public/composer.js): dois aparelhos da mesma conta no mesmo canal; o que
// se escreve num aparece no campo do outro; enviar limpa nos dois; um aparelho que abre depois recebe o rascunho; desligar
// a opção apaga do servidor. E o lido: aberto no PC, o celular tira a marca de não lida. Uso: node scripts/drafts-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('drafts', 3445, 41758, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const r = await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' });
const login = await call('', 'POST', '/login', { username: 'ana', password: 'Teste.senha-123' }); // segundo aparelho: outro login
const g = await call(r.token, 'POST', '/guilds', { name: 'Turma' });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
const page = async (tok) => { const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport({ width: 1100, height: 760 }); p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; }); await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok); await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); return p; };
try {
  const PC = await page(r.token), CEL = await page(login.token || r.token);
  const text = await PC.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0), g.id);
  for (const P of [PC, CEL]) { await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text.id); await P.waitForSelector('#composer textarea'); }
  await CEL.evaluate(() => document.activeElement?.blur());
  await PC.type('#composer textarea', 'começando a escrever no PC'); await sleep(3800);
  ok(await CEL.evaluate(() => document.querySelector('#composer textarea').value) === 'começando a escrever no PC', 'o rascunho aparece no campo do outro aparelho');
  const srv = await call(r.token, 'GET', '/drafts');
  ok(srv.length === 1 && srv[0].t === 'começando a escrever no PC', 'o servidor guarda o rascunho', srv);
  // terceiro aparelho que abre agora recebe
  const NOVO = await page(r.token);
  await sleep(800);
  ok(await NOVO.evaluate((cid) => JSON.parse(localStorage.lc_drafts || '{}')[cid]?.t, text.id) === 'começando a escrever no PC', 'aparelho que abre depois recebe o rascunho');
  // enviar limpa nos dois
  await PC.focus('#composer textarea'); await PC.keyboard.press('Enter'); await sleep(1200);
  ok(await CEL.evaluate(() => document.querySelector('#composer textarea').value) === '', 'enviar limpa o campo do outro aparelho');
  ok((await call(r.token, 'GET', '/drafts')).length === 0, 'e apaga do servidor');
  // radar M7: o PC com o cursor no campo (sem digitar) e o celular envia: o PC limpa e, ao sair do campo, nada volta
  await CEL.focus('#composer textarea'); await CEL.type('#composer textarea', 'escrito no celular'); await sleep(3800);
  ok(await PC.evaluate(() => document.querySelector('#composer textarea').value) === 'escrito no celular', 'o PC recebe o rascunho do celular');
  await PC.focus('#composer textarea'); await sleep(200);
  await CEL.keyboard.press('Enter'); await sleep(1500);
  ok(await PC.evaluate(() => document.querySelector('#composer textarea').value) === '', 'enviado no celular: o PC limpa mesmo com o cursor no campo');
  await PC.evaluate(() => document.activeElement?.blur()); await sleep(3500);
  ok((await call(r.token, 'GET', '/drafts')).length === 0, 'ao sair do campo, o texto velho não volta para o servidor');
  ok(await CEL.evaluate(() => document.querySelector('#composer textarea').value) === '', 'nem para o celular');
  // digitando no PC: um rascunho que chega de outro aparelho não atropela o que está sendo escrito
  await PC.focus('#composer textarea'); await PC.type('#composer textarea', 'meu texto'); 
  await call(r.token, 'PUT', `/drafts/${text.id}`, { t: 'de outro lugar' }); await sleep(600);
  ok(await PC.evaluate(() => document.querySelector('#composer textarea').value) === 'meu texto', 'quem está digitando não é atropelado');
  await PC.evaluate(() => { const t = document.querySelector('#composer textarea'); t.value = ''; t.dispatchEvent(new Event('input')); }); await sleep(800);
  // lido num aparelho, lido no outro (READ_STATE): a bia escreve em outro canal; o PC abre e o celular perde a marca
  { const bia = await call('', 'POST', '/register', { username: 'bia', password: 'Teste.senha-123' });
    await call(bia.token, 'POST', '/invites/' + (await call(r.token, 'POST', `/guilds/${g.id}/invites`)).code);
    const outro = await call(r.token, 'POST', `/guilds/${g.id}/channels`, { name: 'outro', type: 0 }); await sleep(600);
    await call(bia.token, 'POST', `/channels/${outro.id}/messages`, { content: 'oi, ana' }); await sleep(900);
    ok(await CEL.evaluate((c) => !!window.__lc.S.unread[c], outro.id), 'mensagem nova: o celular marca o canal como não lido');
    const t0 = Date.now(); await PC.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, outro.id);
    let ms = null; for (let i = 0; i < 60 && ms == null; i++) { if (await CEL.evaluate((c) => !window.__lc.S.unread[c], outro.id)) ms = Date.now() - t0; else await sleep(100); }
    ok(ms != null && ms < 3000, 'lido no PC: o celular tira a marca sozinho', ms + ' ms');
    await PC.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text.id); await PC.waitForSelector('#composer textarea'); }
  // desligar a opção apaga o que está guardado e para de mandar
  await PC.type('#composer textarea', 'outro rascunho'); await sleep(3800);
  ok((await call(r.token, 'GET', '/drafts')).length === 1, 'novo rascunho guardado');
  await PC.evaluate(() => window.__lc.openSettings('privacy')); await sleep(700);
  await PC.evaluate(() => { const row = [...document.querySelectorAll('#settings .perm')].find(x => /Rascunhos em todos os aparelhos/.test(x.textContent) && x.querySelector('.switch')); row.querySelector('.switch').click(); });
  await sleep(800);
  ok((await call(r.token, 'GET', '/drafts')).length === 0 && await PC.evaluate(() => window.__lc.S.prefs.syncDrafts === false), 'desligar "Rascunhos em todos os aparelhos" apaga do servidor');
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nRASCUNHOS OK'); process.exit(fails ? 1 : 0);
