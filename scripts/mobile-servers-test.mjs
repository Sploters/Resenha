// Visual novo do celular, parte 2 (public/mobile.css "servidores e canais (M2)"):
// 1) 390x844: servidores numa fileira de 80 px no topo (52 px cada, sem Mensagens e Caixa), lista na largura toda.
// 2) Topo do servidor: nome com 20 px, convidar e "mais" com 44 px; sem o "Convidar amigos" grande.
// 3) Canais em cartões: linhas de 56 px, ícone de 36 px, cartão na cor de cartão com cantos de 16 px.
// 4) Não lidas e menção: contadores redondos de 24 px.
// 5) Gente na sala: sem botão grande da call no topo; a pessoa aparece embaixo da sala; a faixa de atalhos fica fixa.
// 6) Painel do usuário inteiro na tela; 360 e 430 px sem nada saindo da tela.
// 7) Visual clássico no celular: a lista continua usável (linhas à vista, sem sair da tela).
// 8) Computador 1440 e 1024: barra de servidores vertical, lista e linhas como antes.
// Uso: node scripts/mobile-servers-test.mjs  (capturas em .testshots/mserv-*.png)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('mobserv', 3528, 41828, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana'), bia = await reg('bia');
const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma do Fundão' });
await call(ana.tok, 'POST', '/guilds', { name: 'RPG' });
const code = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).code; await call(bia.tok, 'POST', '/invites/' + code);
const jogos = await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'jogos', type: 0 });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
async function page(w, h, phone, hash = '') {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport(phone ? { width: w, height: h, deviceScaleFactor: 1, isMobile: true, hasTouch: true } : { width: w, height: h });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await p.goto(BASE + hash); await p.waitForSelector('#rail .rail-wrap'); await sleep(900);
  if (phone && !(await p.evaluate(() => document.getElementById('app').classList.contains('nav-open')))) { await p.evaluate(() => history.back()); await sleep(900); }
  return { ctx, p };
}
const box = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom, disp: cs.display, bg: cs.backgroundColor, rad: cs.borderTopLeftRadius, fs: cs.fontSize }; }, sel);
try {
  const A = await page(390, 844, true, `/#/${g.id}`), p = A.p;
  // 1) fileira de servidores
  const rail = await box(p, '#rail');
  const items = await p.evaluate(() => [...document.querySelectorAll('#rail .rail-wrap')].filter(w => getComputedStyle(w).display !== 'none').map(w => { const r = w.querySelector('.rail-item').getBoundingClientRect(); return { w: r.width, h: r.height, y: r.top, cls: w.className }; }));
  ok(rail && rail.y === 0 && rail.h === 80 && rail.w === 390, '1) servidores numa fileira de 80 px no topo', rail);
  ok(items.length >= 3 && items.every(i => i.w === 52 && i.h === 52) && new Set(items.map(i => Math.round(i.y))).size === 1, '1) itens de 52 px na mesma linha', items);
  ok(!items.some(i => /rail-msgs|rail-inbox/.test(i.cls)), '1) Mensagens e Caixa fora da fileira (já são abas)', items.map(i => i.cls));
  const side = await box(p, '#side');
  ok(side && side.x === 0 && side.w === 390, '1) lista na largura toda', side);
  // 2) topo do servidor
  const nm = await box(p, '#side-head .gd'), cb = await p.evaluate(() => [...document.querySelectorAll('#side-head .srv-cbtn')].map(b => { const r = b.getBoundingClientRect(); return [r.width, r.height]; }));
  ok(nm && nm.fs === '20px' && nm.y >= 80, '2) nome do servidor com 20 px, embaixo da fileira', nm);
  ok(cb.length === 2 && cb.every(([w, h]) => w >= 44 && h >= 44), '2) convidar e "mais" com 44 px', cb);
  ok((await box(p, '#side-head .srv-cta.inv'))?.disp === 'none' || !(await box(p, '#side-head .srv-cta.inv')), '2) sem o "Convidar amigos" grande');
  // 3) cartões
  const rows = await p.evaluate(() => [...document.querySelectorAll('#side-list.srv-list .ch')].map(c => { const r = c.getBoundingClientRect(), ic = c.querySelector('.chic').getBoundingClientRect(); return { h: r.height, ic: ic.width }; }));
  ok(rows.length >= 3 && rows.every(r => r.h >= 56 && r.ic === 36), '3) linhas de 56 px com ícone de 36 px', rows);
  const card = await p.evaluate(() => { const d = document.querySelector('#side-list.srv-list .catblk > .cat + div'); const cs = getComputedStyle(d); return { bg: cs.backgroundColor, rad: cs.borderTopLeftRadius }; });
  ok(card.bg === 'rgb(22, 25, 33)' && card.rad === '16px', '3) cartão na cor de cartão, cantos de 16 px', card);
  const loose = await p.evaluate(() => { const d = document.querySelector('#side-list.srv-list > div:not([class])'); if (!d) return null; const cs = getComputedStyle(d); return { bg: cs.backgroundColor, rad: cs.borderTopLeftRadius, n: d.querySelectorAll('.ch').length }; });
  ok(loose && loose.n >= 1 && loose.bg === 'rgb(22, 25, 33)' && loose.rad === '16px', '3) canais sem categoria também num cartão', loose);
  await p.screenshot({ path: `${SH}/mserv-1-lista.png` });
  // 4) não lidas e menção
  for (const t of ['oi', 'tudo bem?', `<@${ana.id}> bora jogar?`]) { await call(bia.tok, 'POST', `/channels/${jogos.id}/messages`, { content: t }); await sleep(60); }
  await sleep(900);
  const b4 = await p.evaluate((cid) => { const r = [...document.querySelectorAll('#side-list .ch')].find(c => /jogos/.test(c.textContent)); const b = r?.querySelector('.pill, .ubadge'); const x = b?.getBoundingClientRect(); return b && { h: x.height, w: x.width, rad: getComputedStyle(b).borderTopLeftRadius, unread: r.classList.contains('unread'), fw: getComputedStyle(r.querySelector('.name')).fontWeight }; }, jogos.id);
  ok(b4 && b4.h === 24 && b4.w >= 24 && b4.rad === '12px', '4) contador redondo de 24 px', b4);
  ok(b4 && b4.unread && +b4.fw >= 700, '4) canal com não lidas em negrito', b4);
  // 5) gente na sala
  const vc = await p.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2)?.id, g.id);
  await p.evaluate(([uid, cid, gid]) => { window.__lc.onEvent('VOICE_STATE', { user_id: uid, channel_id: cid, guild_id: gid, mute: false, deaf: false }); }, [bia.id, vc, g.id]); await sleep(700);
  ok(!(await p.$('#side-head .srv-cta, #side-head .srv-ctas')), '5) sem o botão grande da call no topo (saiu: entra-se pela sala)');
  // a faixa de atalhos fica no topo fixo: rolar a lista não a move, e o 1º item da lista começa abaixo dela
  const fix = await p.evaluate(async () => {
    const st = document.querySelector('#side-head > .st-strip'), l = document.getElementById('side-list'); if (!st || !l) return null;
    const t0 = st.getBoundingClientRect().top, b0 = st.getBoundingClientRect().bottom, first = l.firstElementChild?.getBoundingClientRect().top;
    l.scrollTop = 400; await new Promise(r => requestAnimationFrame(r)); const t1 = st.getBoundingClientRect().top; l.scrollTop = 0;
    return { t0, t1, b0, first };
  });
  ok(fix && fix.t0 === fix.t1 && fix.first >= fix.b0 - 0.5, '5) faixa de atalhos fixa com o topo, sem cobrir o 1º item', fix);
  const vu = await p.evaluate(() => { const v = document.querySelector('#side-list .vuser[data-uid]'); if (!v) return null; const r = v.getBoundingClientRect(); return { h: r.height, x: r.left, inCard: getComputedStyle(v.closest('.catblk > div')).backgroundColor }; });
  ok(vu && vu.h >= 40 && vu.inCard === 'rgb(22, 25, 33)', '5) quem está na sala aparece dentro do cartão', vu);
  await p.screenshot({ path: `${SH}/mserv-2-aovivo.png` });
  // 6) painel do usuário
  const ua = await p.evaluate(() => { const a = document.querySelector('#user-area .pb-av')?.getBoundingClientRect(), u = document.getElementById('user-area').getBoundingClientRect(); return { ax: a?.left, uaL: u.left, uaR: u.right }; });
  ok(ua.ax >= 0 && ua.uaL >= 0 && ua.uaR <= 390, '6) painel do usuário inteiro na tela (com o avatar)', ua);
  // 7) visual clássico
  await p.evaluate(async () => { const m = await window.__lc.import('state.js'); window.__lc.S.prefs.classicLayout = true; m.applyTheme(); (await window.__lc.import('side.js')).renderSide(); });
  await sleep(500);
  const c7 = await p.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, rows: [...document.querySelectorAll('#side-list .ch')].filter(c => { const r = c.getBoundingClientRect(); return r.width > 200 && r.left >= 0 && r.right <= innerWidth; }).length }));
  ok(c7.over <= 0 && c7.rows >= 3, '7) visual clássico: lista usável, nada sai da tela', c7);
  await p.screenshot({ path: `${SH}/mserv-3-classico.png` });
  await A.ctx.close();
  for (const w of [360, 430]) {
    const B = await page(w, 800, true, `/#/${g.id}`);
    const r = await B.p.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, side: document.getElementById('side').getBoundingClientRect().width }));
    ok(r.over <= 0 && r.side === w, `6) ${w} px: nada sai da tela e a lista ocupa a largura`, r);
    await B.ctx.close();
  }
  // 8) computador
  for (const w of [1440, 1024]) {
    const D = await page(w, 900, false, `/#/${g.id}`), q = D.p;
    const d = await q.evaluate(() => {
      const r = document.getElementById('rail').getBoundingClientRect(), s = document.getElementById('side').getBoundingClientRect(), ch = document.querySelector('#side-list .ch'), cover = document.querySelector('#side-head .srv-cover');
      const blk = document.querySelector('#side-list.srv-list .catblk > .cat + div');
      return { railW: r.width, railH: Math.round(r.height), sideL: s.left, chH: ch.getBoundingClientRect().height, cover: cover?.getBoundingClientRect().height, blkBg: blk && getComputedStyle(blk).backgroundColor, strip: !!document.querySelector('#side-head > .st-strip') };
    });
    ok(d.railW === 72 && d.railH > 600 && d.sideL === 72, `8) ${w} px: barra de servidores vertical e lista ao lado`, d);
    ok(d.chH === 38 && d.cover === 96 && d.blkBg === 'rgba(0, 0, 0, 0)' && d.strip, `8) ${w} px: linhas, capa e a faixa de atalhos no topo fixo`, d);
    await D.ctx.close();
  }
} catch (e) { console.log('ERRO', e); fails++; }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
