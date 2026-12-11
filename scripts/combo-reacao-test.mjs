// Combo de reação: a mesma reação somada muitas vezes em 1 min esquenta (5+: nível 1, amarelo escuro com borda amarela;
// 10+: nível 2, amarelo #FFE400, texto preto, negrito e "COMBO"). Anima ao subir de nível e fica no último nível.
// Uso: node scripts/combo-reacao-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('combo', 3776, 41976);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().catch(() => ({})));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const browser = await puppeteer.launch({ executablePath: process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: 'new', args: ['--no-sandbox'] });
try {
  const a = await reg('reage'), b = await reg('esquenta');
  await call(a.tok, 'POST', '/relationships', { username: 'esquenta' }); await call(b.tok, 'PUT', `/relationships/${a.id}`, {});
  const dm = await call(a.tok, 'POST', '/dms', { user_id: b.id });
  const m = await call(a.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'golaço' });
  const E = encodeURIComponent('🔥'), R = `/channels/${dm.id}/messages/${m.id}/reactions/${E}`;
  const combo = async () => (await call(a.tok, 'GET', `/channels/${dm.id}/messages?limit=5`)).find?.(x => x.id === m.id)?.reactions?.find(r => r.emoji === '🔥')?.combo || 0;
  // abre o chat (PC e celular) antes de esquentar, para ver a mudança ao vivo
  const pages = [];
  for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 800, isMobile: true, hasTouch: true }]) {
    const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport(vp);
    p.on('pageerror', e => console.log('PAGEERROR', e.message));
    await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, a.tok);
    await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap, #mnav', { timeout: 20000 });
    await p.evaluate((c) => window.__lc.go('@me', c), dm.id); await p.waitForSelector(`#msgs .msg[data-mid="${m.id}"]`); pages.push(p);
  }
  const look = (p) => p.evaluate((mid) => { const r = document.querySelector(`#msgs .msg[data-mid="${mid}"] .react`); if (!r) return null; const c = getComputedStyle(r); return { cls: r.className, bg: c.backgroundColor, bd: c.borderTopColor, color: c.color, w: c.fontWeight, txt: r.textContent }; }, m.id);
  // 4 cliques: ainda frio
  for (let i = 0; i < 2; i++) { await call(b.tok, 'PUT', R); await call(b.tok, 'DELETE', R); await call(a.tok, 'PUT', R); await call(a.tok, 'DELETE', R); }
  ok(await combo() === 0, 'servidor: 4 reações em 1 min: sem combo');
  await call(b.tok, 'PUT', R); await sleep(500);
  ok(await combo() === 1, 'servidor: 5 reações em 1 min: nível 1');
  for (const [i, p] of pages.entries()) {
    const s = await look(p);
    ok(s && /combo1/.test(s.cls) && /combo-up/.test(s.cls) && s.bd === 'rgb(255, 228, 0)' && s.bg !== 'rgb(255, 228, 0)', `${i ? 'celular' : 'PC'}: nível 1 com fundo amarelo escuro e borda amarela, animando ao subir`, s);
  }
  for (let i = 0; i < 3; i++) { await call(a.tok, 'PUT', R); await call(a.tok, 'DELETE', R); }
  await call(a.tok, 'PUT', R); await call(b.tok, 'DELETE', R); await call(b.tok, 'PUT', R); await sleep(500);
  ok(await combo() === 2, 'servidor: 10 reações em 1 min: nível 2 (COMBO)');
  for (const [i, p] of pages.entries()) {
    const s = await look(p);
    ok(s && /combo2/.test(s.cls) && /combo-up/.test(s.cls) && s.bg === 'rgb(255, 228, 0)' && s.color === 'rgb(0, 0, 0)' && +s.w >= 700 && /COMBO/.test(s.txt), `${i ? 'celular' : 'PC'}: nível 2 amarelo #FFE400, texto preto, negrito e COMBO`, s);
  }
  // esfriou: tirar e pôr não baixa o nível; ao abrir de novo, mostra o nível sem animar
  await call(b.tok, 'DELETE', R); await call(b.tok, 'PUT', R);
  ok(await combo() === 2, 'servidor: depois do combo, o nível fica (não esfria para trás)');
  await pages[0].reload(); await pages[0].waitForSelector('#rail .rail-wrap'); await pages[0].evaluate((c) => window.__lc.go('@me', c), dm.id);
  await pages[0].waitForSelector(`#msgs .msg[data-mid="${m.id}"] .react`); const s = await look(pages[0]);
  ok(/combo2/.test(s.cls) && !/combo-up/.test(s.cls), 'PC: ao abrir de novo, mostra COMBO sem animar', s);
  // outra reação na mesma mensagem não herda o combo
  await call(b.tok, 'PUT', `/channels/${dm.id}/messages/${m.id}/reactions/${encodeURIComponent('😂')}`);
  const other = (await call(a.tok, 'GET', `/channels/${dm.id}/messages?limit=5`)).find?.(x => x.id === m.id)?.reactions?.find(r => r.emoji === '😂');
  ok(other && !other.combo, 'servidor: outra reação na mesma mensagem começa fria', other);
  for (const p of pages) await p.browserContext().close();
} catch (e) { console.log('ERRO', e); fails++; }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
