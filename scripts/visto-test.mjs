// "Quem já viu" (public/seen.js, GET /channels/:id/seen e o evento SEEN)
// - DM: o avatar de quem leu aparece (14 px, à direita) abaixo da última mensagem lida e anda quando a pessoa lê mais
// - canal pequeno de servidor (até 10 pessoas) mostra; com mais de 10, não
// - Privacidade: quem desliga não aparece para os outros e não vê o dos outros
// Uso: node scripts/visto-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('visto', 3777, 41977);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().catch(() => ({})));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const browser = await puppeteer.launch({ executablePath: process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: 'new', args: ['--no-sandbox'] });
try {
  const a = await reg('quemle'), b = await reg('leitora');
  await call(a.tok, 'POST', '/relationships', { username: 'leitora' }); await call(b.tok, 'PUT', `/relationships/${a.id}`, {});
  const dm = await call(a.tok, 'POST', '/dms', { user_id: b.id });
  const m1 = await call(a.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'oi' });
  const m2 = await call(a.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'tudo bem?' });
  await call(b.tok, 'POST', `/channels/${dm.id}/ack`, { message_id: m1.id });
  let r = await call(a.tok, 'GET', `/channels/${dm.id}/seen`);
  ok(r.seen?.length === 1 && r.seen[0].user_id === b.id && r.seen[0].last_id === m1.id, 'servidor: a DM traz até onde a outra pessoa leu', r);
  // PC e celular: o avatar fica abaixo da mensagem lida
  const pages = [];
  for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 800, isMobile: true, hasTouch: true }]) {
    const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport(vp);
    p.on('pageerror', e => console.log('PAGEERROR', e.message));
    await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, a.tok);
    await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap, #mnav', { timeout: 20000 });
    await p.evaluate((c) => window.__lc.go('@me', c), dm.id); await p.waitForSelector(`#msgs .msg[data-mid="${m2.id}"]`); pages.push(p);
  }
  const where = (p) => p.evaluate(() => { const row = document.querySelector('#msgs > .seen-row'); if (!row) return null; const prev = row.previousElementSibling, im = row.firstElementChild?.getBoundingClientRect(), rr = row.getBoundingClientRect(); return { after: prev?.dataset.mid, n: row.children.length, w: Math.round(im?.width || 0), right: Math.round(rr.right - (row.lastElementChild?.getBoundingClientRect().right || 0)), title: row.title }; });
  await sleep(600);
  for (const [i, p] of pages.entries()) {
    const s = await where(p);
    ok(s && s.after === m1.id && s.n === 1 && s.w === 14 && s.right <= 20 && /leitora/i.test(s.title), `${i ? 'celular' : 'PC'}: avatar de 14 px à direita, abaixo da mensagem lida`, s);
  }
  // leu mais: anda na hora (evento SEEN)
  await call(b.tok, 'POST', `/channels/${dm.id}/ack`, { message_id: m2.id }); await sleep(700);
  for (const [i, p] of pages.entries()) { const s = await where(p); ok(s && s.after === m2.id, `${i ? 'celular' : 'PC'}: o avatar anda quando ela lê mais`, s); }
  // ela respondeu: leu tudo, e o "visto" dela não fica embaixo da própria mensagem
  await call(b.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'tudo!' }); await sleep(700);
  ok(!(await where(pages[0])), 'PC: depois que ela responde, sem "visto" embaixo da mensagem dela', await where(pages[0]));
  // ---------- servidor: canal pequeno mostra, grande não ----------
  const g = await call(a.tok, 'POST', '/guilds', { name: 'Pequeno' }); const code = (await call(a.tok, 'POST', `/guilds/${g.id}/invites`)).code;
  await call(b.tok, 'POST', '/invites/' + code);
  const gl = await call(a.tok, 'GET', `/guilds/${g.id}/channels`), gch = (Array.isArray(gl) ? gl : gl.channels || []).find(c => c.type === 0);
  const gm = await call(a.tok, 'POST', `/channels/${gch.id}/messages`, { content: 'bom dia' });
  await call(b.tok, 'POST', `/channels/${gch.id}/ack`, { message_id: gm.id });
  r = await call(a.tok, 'GET', `/channels/${gch.id}/seen`);
  ok(r.seen?.some(x => x.user_id === b.id && x.last_id === gm.id), 'servidor: canal com 2 pessoas mostra o visto', r);
  const big = await call(a.tok, 'POST', '/guilds', { name: 'Grande' }); const code2 = (await call(a.tok, 'POST', `/guilds/${big.id}/invites`)).code;
  for (let i = 0; i < 10; i++) { const u = await reg('gente' + i); await call(u.tok, 'POST', '/invites/' + code2); }
  const bl = await call(a.tok, 'GET', `/guilds/${big.id}/channels`), bch = (Array.isArray(bl) ? bl : bl.channels || []).find(c => c.type === 0);
  r = await call(a.tok, 'GET', `/channels/${bch.id}/seen`);
  ok(r.big === true && r.seen.length === 0 && r.max === 10, 'servidor: canal com 11 pessoas não mostra (limite 10)', r);
  // ---------- privacidade ----------
  await call(b.tok, 'PUT', '/me/settings', { privacy: { reads: { seen: false } } });
  r = await call(a.tok, 'GET', `/channels/${dm.id}/seen`);
  ok(!r.seen?.some(x => x.user_id === b.id), 'privacidade: quem desliga não aparece para os outros', r);
  r = await call(b.tok, 'GET', `/channels/${dm.id}/seen`);
  ok(r.off === true && r.seen.length === 0, 'privacidade: quem desliga não vê o dos outros', r);
  const m3 = await call(a.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'sumiu?' });
  await call(b.tok, 'POST', `/channels/${dm.id}/ack`, { message_id: m3.id }); await sleep(700);
  ok(!(await where(pages[0])), 'privacidade: a leitura de quem desligou não manda o evento', await where(pages[0]));
  // a opção aparece em Configurações → Privacidade
  await pages[0].evaluate(() => window.__lc.openSettings('privacy'));
  await sleep(800);
  const sw = await pages[0].evaluate(() => { const r = [...document.querySelectorAll('#settings .perm')].find(x => /Mostrar quem já viu/.test(x.textContent)); return r && { on: r.querySelector('.switch')?.classList.contains('on') }; });
  ok(sw?.on === true, 'Configurações → Privacidade: opção "Mostrar quem já viu", ligada por padrão', sw);
  await pages[0].evaluate(() => [...document.querySelectorAll('#settings .perm')].find(x => /Mostrar quem já viu/.test(x.textContent)).querySelector('.switch').click()); await sleep(700);
  ok((await call(a.tok, 'GET', '/me/settings')).privacy?.reads?.seen === false, 'Privacidade: desligar pela tela salva na conta');
  await call(a.tok, 'PUT', '/me/settings', { privacy: { reads: { seen: true } } });
  await call(b.tok, 'PUT', '/me/settings', { privacy: { reads: { seen: true } } });
  r = await call(a.tok, 'GET', `/channels/${dm.id}/seen`);
  ok(r.seen?.some(x => x.user_id === b.id && x.last_id === m3.id), 'privacidade: religou, volta a aparecer', r);
  for (const p of pages) await p.browserContext().close();
} catch (e) { console.log('ERRO', e); fails++; }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
