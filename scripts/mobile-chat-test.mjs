// Chat no celular (public/composer.js, public/mobile.js, public/msgcards.js, public/sheet.js), em 390x844 com toque:
// 1) Botão de enviar com 44 px; Enter quebra a linha (não envia); o botão envia e o campo fica vazio.
// 2) Segurar a mensagem abre a folha de ações com as reações rápidas no topo; soltar o dedo não fecha a folha.
// 3) Deslizar a mensagem para a esquerda responde a ela (barra de resposta com o nome).
// 4) "+" com Tirar foto ou vídeo, Foto ou vídeo da galeria e Outro arquivo.
// 5) Emoji em folha presa embaixo, sem abrir o teclado sozinho.
// 6) Caixa de entrada e Jogos com abas e filtros de 44 px.
// 7) Computador (1440x900): Enter envia, sem botão de enviar, "+" sem câmera, emoji no lugar de sempre.
// 8) Segurar 3 s e soltar em cima de um item da folha não faz a ação; escolher emoji não deixa entrada sobrando no
//    histórico (o 1º voltar sai da conversa); "cancelar"/"salvar" da edição com 44 px.
// Uso: node scripts/mobile-chat-test.mjs  (capturas em .testshots/mchat-*.png)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('mobchat', 3494, 41794, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana'), beto = await reg('beto');
await call(ana.tok, 'POST', '/relationships', { username: 'beto' }); await call(beto.tok, 'PUT', `/relationships/${ana.id}`, {});
const dm = await call(ana.tok, 'POST', '/dms', { user_id: beto.id });
for (const t of ['opa, tudo certo?', 'bora jogar hoje à noite?', 'mensagem do beto para responder']) { await call(beto.tok, 'POST', `/channels/${dm.id}/messages`, { content: t }); await sleep(30); }

const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
const lastMsg = (p, txt) => p.evaluate((t) => { const el = [...document.querySelectorAll('#msgs .msg[data-mid]')].reverse().find(m => m.textContent.includes(t)); if (!el) return null; const r = el.getBoundingClientRect(); return { id: el.dataset.mid, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(r.height / 2, 30)) }; }, txt);
try {
  // ---------- celular ----------
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await p.goto(`${BASE}/#/@me/${dm.id}`); await p.waitForSelector('#composer textarea'); await sleep(1200);
  const coarse = await p.evaluate(() => matchMedia('(pointer: coarse)').matches);
  ok(coarse, 'emulação de toque (pointer: coarse)');
  const sb = await p.evaluate(() => { const b = document.querySelector('#composer .send-btn'), r = b?.getBoundingClientRect(); return b && { w: Math.round(r.width), h: Math.round(r.height), vis: getComputedStyle(b).display !== 'none' }; });
  ok(sb?.vis && sb.w >= 44 && sb.h >= 44, '1) botão de enviar visível com 44 px', sb);
  const foc = await p.evaluate(() => document.activeElement?.tagName);
  ok(foc !== 'TEXTAREA', '1) abrir a conversa não abre o teclado sozinho', foc);
  await p.tap('#composer textarea'); await p.keyboard.type('linha um'); await p.keyboard.press('Enter'); await p.keyboard.type('linha dois'); await sleep(300);
  const v = await p.evaluate(() => document.querySelector('#composer textarea').value);
  ok(v === 'linha um\nlinha dois', '1) Enter quebra a linha no toque (não envia)', v);
  await p.tap('#composer .send-btn'); await sleep(1200);
  const sent = await p.evaluate(() => ({ ta: document.querySelector('#composer textarea').value, msg: [...document.querySelectorAll('#msgs .msg')].some(m => m.textContent.includes('linha dois')), focus: document.activeElement?.tagName }));
  ok(sent.ta === '' && sent.msg, '1) o botão envia e limpa o campo', sent);
  ok(sent.focus === 'TEXTAREA', '1) depois de enviar o campo continua com o foco (teclado aberto)', sent);
  await p.screenshot({ path: `${SH}/mchat-1-enviado.png` });
  await p.evaluate(() => document.activeElement?.blur()); await sleep(300);
  // 2) segurar a mensagem
  let m = await lastMsg(p, 'bora jogar');
  await p.touchscreen.touchStart(m.x, m.y); await sleep(700); await p.touchscreen.touchEnd(); await sleep(500);
  const sh = await p.evaluate(() => { const s = document.querySelector('.menu.as-sheet:not(.leaving)'); if (!s) return null; const r = s.getBoundingClientRect(), first = s.querySelector('.sh-grip + *'); return { b: Math.round(r.bottom), w: Math.round(r.width), quickTop: !!first?.querySelector?.('.mq'), items: [...s.querySelectorAll('.it')].map(i => i.textContent.trim()).slice(0, 4) }; });
  ok(sh && sh.b === 844 && sh.w === 390, '2) segurar a mensagem abre a folha de ações embaixo', sh);
  ok(sh?.quickTop, '2) reações rápidas no topo da folha', sh);
  ok(sh?.items?.some(t => /Responder/.test(t)), '2) folha com Responder', sh);
  await p.screenshot({ path: `${SH}/mchat-2-acoes.png` });
  // Responder pela folha
  await p.evaluate(() => [...document.querySelectorAll('.menu.as-sheet .it')].find(i => /Responder/.test(i.textContent))?.click()); await sleep(500);
  let rb = await p.evaluate(() => ({ vis: !document.getElementById('reply-bar')?.classList.contains('hidden'), id: window.__lc.S.replyTo?.id }));
  ok(rb.vis && rb.id === m.id, '2) Responder da folha liga a resposta', { rb, m });
  await p.evaluate(() => { window.__lc.S.replyTo = null; }); await p.evaluate(() => document.activeElement?.blur());
  // 8) segurar bem mais (3 s) e soltar em cima do item que fica embaixo do dedo: a folha continua aberta e nada acontece
  m = await lastMsg(p, 'para responder');
  await p.touchscreen.touchStart(m.x, m.y); await sleep(600);
  const under = await p.evaluate((x, y) => { const e = document.elementFromPoint(x, y); return e?.closest('.menu.as-sheet .it, .menu.as-sheet .mq') ? (e.closest('.it, .mq').textContent.trim() || 'reação') : (e?.closest('.sheet-scrim') ? 'fundo' : e?.className); }, m.x, m.y);
  await sleep(2400); await p.touchscreen.touchEnd(); await sleep(600);
  const held = await p.evaluate(() => ({ sheet: !!document.querySelector('.menu.as-sheet:not(.leaving)'), over: history.state?.lcOver, spoiler: !!document.querySelector('#msgs .msg .spoiler'), reply: !!window.__lc.S.replyTo, editing: !!window.__lc.S.editing }));
  ok(typeof under === 'string' && under !== 'fundo', '8) o dedo que segura fica em cima de um item da folha', under);
  ok(held.sheet && !held.spoiler && !held.reply && !held.editing, '8) segurar 3 s e soltar em cima de um item não faz a ação (folha continua aberta)', { under, held });
  await p.evaluate(() => history.back()); await sleep(500);
  await p.evaluate(() => import('/composer.js').then(c => c.renderReplyBar?.()).catch(() => { })); await sleep(300);
  // 3) deslizar para a esquerda responde
  m = await lastMsg(p, 'para responder');
  await p.touchscreen.touchStart(m.x + 60, m.y); for (let x = m.x + 40; x >= m.x - 80; x -= 20) await p.touchscreen.touchMove(x, m.y + 2); await p.touchscreen.touchEnd(); await sleep(500);
  rb = await p.evaluate(() => ({ vis: !document.getElementById('reply-bar')?.classList.contains('hidden'), id: window.__lc.S.replyTo?.id, open: document.getElementById('app').classList.contains('nav-open'), tr: document.querySelector('#msgs .msg.sw-reply') ? 'preso' : '' }));
  ok(rb.id === m.id && rb.vis && !rb.open, '3) deslizar a mensagem para a esquerda responde a ela', { rb, m });
  await p.screenshot({ path: `${SH}/mchat-3-resposta.png` });
  // 4) "+"
  await p.evaluate(() => document.activeElement?.blur());
  await p.tap('#composer > .ibtn:first-child'); await sleep(500);
  const plus = await p.evaluate(() => [...document.querySelectorAll('.menu.as-sheet:not(.leaving) .it')].map(i => i.textContent.trim()));
  ok(plus.includes('Tirar foto ou vídeo') && plus.includes('Foto ou vídeo da galeria') && plus.includes('Outro arquivo'), '4) "+" com câmera, galeria e arquivo', plus);
  await p.screenshot({ path: `${SH}/mchat-4-mais.png` });
  await p.evaluate(() => history.back()); await sleep(500);
  // 5) emoji em folha
  await p.tap('#composer .extras-btn'); await sleep(500);
  await p.evaluate(() => document.querySelector('.expr-picker [data-tab="emoji"]')?.click()); await sleep(700);
  const em = await p.evaluate(() => { const e = document.querySelector('.emoji-picker:not(.leaving)'), r = e?.getBoundingClientRect(), c = e?.querySelector('.emoji-chunk > span')?.getBoundingClientRect(); return e && { sheet: e.classList.contains('as-sheet'), b: Math.round(r.bottom), w: Math.round(r.width), cell: c && Math.round(c.height), focus: e.contains(document.activeElement) }; });
  ok(em?.sheet && em.b === 844 && em.w === 390, '5) emoji em folha presa embaixo', em);
  ok(em && !em.focus, '5) a busca de emoji não abre o teclado sozinha', em);
  ok(em?.cell >= 44, '5) emojis com 44 px', em);
  await p.screenshot({ path: `${SH}/mchat-5-emoji.png` });
  // 8) escolher um emoji: a folha fecha e não sobra entrada (antes o 1º voltar não fazia nada)
  const cell = await p.evaluate(() => { const r = document.querySelector('.emoji-picker:not(.leaving) .emoji-chunk > span')?.getBoundingClientRect(); return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await p.touchscreen.tap(cell.x, cell.y); await sleep(800);
  const afterEm = await p.evaluate(() => ({ over: history.state?.lcOver, picker: !!document.querySelector('.emoji-picker:not(.leaving)'), ta: document.querySelector('#composer textarea').value }));
  ok(!afterEm.picker && afterEm.over === 1 && afterEm.ta.length > 0, '8) escolher emoji fecha a folha sem deixar entrada no histórico', afterEm);
  await p.evaluate(() => { const t = document.querySelector('#composer textarea'); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); document.activeElement?.blur(); });
  await p.evaluate(() => history.back()); await sleep(700);
  const afterBack = await p.evaluate(() => ({ open: document.getElementById('app').classList.contains('nav-open'), over: history.state?.lcOver || 0 }));
  ok(afterBack.open && afterBack.over === 0, '8) e o 1º voltar já sai da conversa', afterBack);
  await p.evaluate((id) => window.__lc.go('@me', id), dm.id); await sleep(900);
  // 8) editar a própria mensagem: "cancelar" e "salvar" com 44 px
  await p.evaluate(() => { const S = window.__lc.S, mine = (S.messages.get(S.view.cid) || []).filter(x => x.author?.id === S.me.id).pop(); if (mine) { S.editing = mine.id; window.__lc.renderMessages(true); } }); await sleep(500);
  const eh = await p.evaluate(() => [...document.querySelectorAll('#msgs .edit-hint a')].map(a => Math.round(a.getBoundingClientRect().height)));
  ok(eh.length === 2 && eh.every(x => x >= 44), '8) "cancelar" e "salvar" da edição com 44 px', eh);
  await p.evaluate(() => { window.__lc.S.editing = null; window.__lc.renderMessages(true); }); await sleep(300);
  // 6) Caixa e Jogos
  await p.evaluate(() => window.__lc.go('@me')); await sleep(800);
  await p.tap('#mnav [data-tab=inbox]'); await sleep(800);
  const ib = await p.evaluate(() => [...document.querySelectorAll('.ib-tabs button')].map(b => Math.round(b.getBoundingClientRect().height)));
  ok(ib.length && ib.every(x => x >= 44), '6) abas da Caixa com 44 px', ib);
  await p.screenshot({ path: `${SH}/mchat-6-caixa.png` });
  await p.evaluate(() => history.back()); await sleep(400);
  await p.tap('#mnav [data-tab=games]'); await sleep(1200);
  const gm = await p.evaluate(() => [...document.querySelectorAll('.lfgchips .lchip, .gtabs .dtab, .mtabs .mtab')].filter(b => b.offsetWidth).map(b => [b.textContent.trim().slice(0, 14), Math.round(b.getBoundingClientRect().height)]));
  ok(gm.length && gm.every(([, hh]) => hh >= 44), '6) abas e filtros de Jogos com 44 px', gm);
  await p.screenshot({ path: `${SH}/mchat-7-jogos.png` });
  await ctx.close();

  // ---------- computador ----------
  const c2 = await browser.createBrowserContext(), d = await c2.newPage();
  await d.setViewport({ width: 1440, height: 900 });
  d.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await d.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await d.goto(`${BASE}/#/@me/${dm.id}`); await d.waitForSelector('#composer textarea'); await sleep(1000);
  const dsb = await d.evaluate(() => getComputedStyle(document.querySelector('#composer .send-btn')).display);
  ok(dsb !== 'none', '7) computador: botão de enviar discreto (dá acesso ao tom da mensagem, #224)', dsb);
  await d.click('#composer textarea'); await d.keyboard.type('do computador'); await d.keyboard.press('Enter'); await sleep(1000);
  const dsent = await d.evaluate(() => ({ ta: document.querySelector('#composer textarea').value, msg: [...document.querySelectorAll('#msgs .msg')].some(m => m.textContent.includes('do computador')) }));
  ok(dsent.ta === '' && dsent.msg, '7) computador: Enter envia', dsent);
  await d.click('#composer > .ibtn:first-child'); await sleep(400);
  const dplus = await d.evaluate(() => ({ items: [...document.querySelectorAll('.menu:not(.leaving) .it')].map(i => i.textContent.trim()), sheet: !!document.querySelector('.menu.as-sheet') }));
  ok(!dplus.sheet && dplus.items[0] === 'Enviar arquivo' && !dplus.items.some(t => /câmera|Tirar foto/.test(t)), '7) computador: "+" igual (sem câmera, sem folha)', dplus);
  await d.keyboard.press('Escape'); await sleep(300);
  await d.evaluate(() => window.__lc.import('state.js').then(st => st.emojiPicker(document.querySelector('#composer .extras-btn'), () => { }))); await sleep(500);
  const dem = await d.evaluate(() => { const e = document.querySelector('.emoji-picker:not(.leaving)'), r = e?.getBoundingClientRect(); return e && { sheet: e.classList.contains('as-sheet'), w: Math.round(r.width) }; });
  ok(dem && !dem.sheet && dem.w === 352, '7) computador: emoji no lugar de sempre', dem);
  await c2.close();
} catch (e) { console.log('ERRO', e); fails++; }
finally { await browser.close(); console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); setTimeout(() => process.exit(fails ? 1 : 0), 200); }
