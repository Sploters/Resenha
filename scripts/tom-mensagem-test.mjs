// Tom da mensagem (public/tone.js): 📢 Gritar, 💬 Normal, 🤫 Baixinho
// - servidor: o tom fica na mensagem, vem na citação (reply.tone) e passa para a encaminhada; tom inválido vira normal
// - PC: clique direito no botão de enviar abre as 3 opções; Gritar sai maior, em negrito e amarelo
// - celular: segurar o botão abre as opções (sem enviar duas vezes); Baixinho sai menor, em itálico e apagado
// Uso: node scripts/tom-mensagem-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('tom', 3773, 41973);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().catch(() => ({})));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const browser = await puppeteer.launch({ executablePath: process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: 'new', args: ['--no-sandbox'] });
try {
  const a = await reg('grita'), b = await reg('ouve');
  await call(a.tok, 'POST', '/relationships', { username: 'ouve' }); await call(b.tok, 'PUT', `/relationships/${a.id}`, {});
  const dm = await call(a.tok, 'POST', '/dms', { user_id: b.id });
  const g = await call(a.tok, 'POST', '/guilds', { name: 'Galera' }); const gl = await call(a.tok, 'GET', `/guilds/${g.id}/channels`), gch = (Array.isArray(gl) ? gl : gl.channels || []).find(c => c.type === 0);
  // ---------- servidor ----------
  const m1 = await call(a.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'OLHA ISSO', tone: 'shout' });
  ok(m1.tone === 'shout', 'servidor: mensagem com tom gritar', m1.tone);
  const m2 = await call(a.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'qualquer', tone: 'xyz' });
  ok(!m2.tone, 'servidor: tom inválido vira normal', m2.tone);
  const m3 = await call(b.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'o quê?', reply_to: m1.id });
  ok(m3.reply?.tone === 'shout', 'servidor: a citação traz o tom da original', m3.reply);
  const m4 = await call(a.tok, 'POST', `/channels/${gch.id}/messages`, { content: 'OLHA ISSO', forward: { channel_id: dm.id, message_id: m1.id } });
  ok(m4.tone === 'shout' && !!m4.forwarded, 'servidor: a encaminhada mantém o tom', { tone: m4.tone, fwd: !!m4.forwarded });
  const list = await call(b.tok, 'GET', `/channels/${dm.id}/messages?limit=10`);
  ok((Array.isArray(list) ? list : list.messages || []).find(x => x.id === m1.id)?.tone === 'shout', 'servidor: o tom volta na lista de mensagens');
  // ---------- PC: clique direito no botão de enviar ----------
  const open = async (vp, tok, cid) => {
    const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport(vp);
    p.on('pageerror', e => console.log('PAGEERROR', e.message));
    await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok);
    await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap, #mnav', { timeout: 20000 });
    await p.evaluate((c) => window.__lc.go('@me', c), cid); await p.waitForSelector('#composer textarea'); await sleep(400);
    return p;
  };
  const count = (p) => p.evaluate(() => document.querySelectorAll('#msgs .msg[data-mid]').length);
  let p = await open({ width: 1280, height: 800 }, a.tok, dm.id);
  ok(await p.$eval('#composer .send-btn', el => getComputedStyle(el).display !== 'none'), 'PC: botão de enviar visível');
  await p.type('#composer textarea', 'gol do time');
  const n0 = await count(p);
  await p.click('#composer .send-btn', { button: 'right' }); await sleep(250);
  const items = await p.$$eval('.menu .it', els => els.map(e => e.textContent));
  ok(items.length === 3 && /📢 Gritar/.test(items[0]) && /💬 Normal/.test(items[1]) && /🤫 Baixinho/.test(items[2]) && !items.join(' ').includes('Sussurrar'), 'PC: clique direito abre 📢 Gritar, 💬 Normal, 🤫 Baixinho', items);
  await p.evaluate(() => [...document.querySelectorAll('.menu .it')].find(e => /Gritar/.test(e.textContent)).click());
  await p.waitForFunction(() => [...document.querySelectorAll('#msgs .msg[data-mid] .body')].some(b => /gol do time/.test(b.textContent)), { timeout: 5000 }).catch(() => null);
  let st = await p.evaluate(() => { const b = [...document.querySelectorAll('#msgs .msg[data-mid] .body')].find(x => /gol do time/.test(x.textContent)); const c = b && getComputedStyle(b); return b && { cls: b.className, w: c.fontWeight, color: c.color, fs: parseFloat(c.fontSize) }; });
  ok(st && /tone-shout/.test(st.cls) && +st.w >= 700 && st.color === 'rgb(255, 228, 0)' && st.fs > 17, 'PC: Gritar sai maior, em negrito e amarelo #FFE400', st);
  ok(await count(p) === n0 + 1, 'PC: enviou uma vez só');
  // citação: a resposta do outro mostra a original gritada
  st = await p.evaluate(() => { const r = [...document.querySelectorAll('#msgs .reply-ref .rt')].find(x => /OLHA ISSO/.test(x.textContent)); return r && r.className; });
  ok(/tone-shout/.test(st || ''), 'PC: a citação mostra o tom da original', st);
  // Enter continua enviando normal
  await p.type('#composer textarea', 'normalzinho'); await p.keyboard.press('Enter');
  await p.waitForFunction(() => [...document.querySelectorAll('#msgs .msg[data-mid] .body')].some(b => /normalzinho/.test(b.textContent)), { timeout: 5000 }).catch(() => null);
  st = await p.evaluate(() => [...document.querySelectorAll('#msgs .msg[data-mid] .body')].find(x => /normalzinho/.test(x.textContent))?.className);
  ok(st && !/tone-/.test(st), 'PC: Enter envia no tom normal', st);
  await p.browserContext().close();
  // ---------- celular: segurar o botão ----------
  p = await open({ width: 390, height: 800, isMobile: true, hasTouch: true }, b.tok, dm.id);
  await p.type('#composer textarea', 'psiu baixinho');
  const n1 = await count(p);
  const cdp = await p.target().createCDPSession(), r = await p.$eval('#composer .send-btn', el => { const q = el.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: r[0], y: r[1] }] }); await sleep(700);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(300);
  const mi = await p.$$eval('.menu .it', els => els.map(e => e.textContent));
  ok(mi.length === 3, 'celular: segurar o botão abre as 3 opções', mi);
  ok(await count(p) === n1, 'celular: segurar não envia sozinho');
  await p.evaluate(() => [...document.querySelectorAll('.menu .it')].find(e => /Baixinho/.test(e.textContent))?.click());
  await p.waitForFunction(() => [...document.querySelectorAll('#msgs .msg[data-mid] .body')].some(b => /psiu baixinho/.test(b.textContent)), { timeout: 5000 }).catch(() => null);
  st = await p.evaluate(() => { const b = [...document.querySelectorAll('#msgs .msg[data-mid] .body')].find(x => /psiu baixinho/.test(x.textContent)); const c = b && getComputedStyle(b); return b && { cls: b.className, it: c.fontStyle, op: +c.opacity }; });
  ok(st && /tone-soft/.test(st.cls) && st.it === 'italic' && st.op < 0.8, 'celular: Baixinho sai menor, em itálico e apagado', st);
  ok(await count(p) === n1 + 1, 'celular: enviou uma vez só');
  await p.browserContext().close();
} catch (e) { console.log('ERRO', e); fails++; }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
