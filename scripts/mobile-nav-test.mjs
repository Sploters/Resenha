// Navegação do celular (public/mobile.js, public/sheet.js, public/nav.js), em 390x844 com toque:
// 1) viewport-fit=cover na meta viewport (sem ele as áreas seguras do iPhone valem 0).
// 2) Telas empilhadas: o app abre na conversa com ‹ no topo e sem as abas de baixo; ‹ mostra a lista de servidores e
//    canais na tela toda; tocar num servidor troca a lista sem fechar; tocar num canal abre a conversa; o voltar do
// 3) Amigos (aba de baixo) tem ☰; abrir uma conversa de lá e voltar leva a Amigos, não à lista.
// 4) Deslizar para a direita na conversa volta para a lista.
// 5) Membros em tela cheia com ‹; o voltar do celular fecha só os membros.
// 6) Menu vira folha inferior (largura toda, presa embaixo, com alça); voltar do celular fecha só a folha.
// 7) Janela (modal) presa embaixo com alça; arrastar a alça para baixo fecha; a que pede confirmação (sticky) não fecha.
// 8) Botões do topo com 44 px.
// 9) Computador (1440x900): nada disso — menu no lugar do clique, janela no meio, sem entradas extras no histórico.
// 10) Voltar sem entrada sobrando: lista → menu do servidor → Procurar jogadores abre Jogos e voltar mostra a lista;
//     canal → Membros → perfil → Mensagem abre a conversa e um voltar mostra a lista; Amigos/Jogos → voltar mostra a
//     lista; lista → Amigos → Servidores → canal → voltar mostra a lista. Linhas de canal com 44 px; Jogos com ☰.
// Uso: node scripts/mobile-nav-test.mjs  (capturas em .testshots/mnav-*.png)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('mobnav', 3493, 41793, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana'), beto = await reg('beto');
await call(ana.tok, 'POST', '/relationships', { username: 'beto' }); await call(beto.tok, 'PUT', `/relationships/${ana.id}`, {});
const dm = await call(ana.tok, 'POST', '/dms', { user_id: beto.id });
const g1 = await call(ana.tok, 'POST', '/guilds', { name: 'Turma' }), g2 = await call(ana.tok, 'POST', '/guilds', { name: 'Outra' });
const code = (await call(ana.tok, 'POST', `/guilds/${g1.id}/invites`)).code; await call(beto.tok, 'POST', '/invites/' + code);
for (const t of ['opa', 'bora jogar?', 'bora']) await call(beto.tok, 'POST', `/channels/${dm.id}/messages`, { content: t });

const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
const st = (p) => p.evaluate(() => ({ open: document.getElementById('app').classList.contains('nav-open'), kind: window.__lc.S.view.kind, cid: window.__lc.S.view.cid, gid: window.__lc.S.view.gid,
  over: history.state?.lcOver || 0, len: history.length, mi: document.querySelector('#topbar .menu-btn')?.dataset.mi || null,
  mnav: !!document.querySelector('#mnav:not([hidden])') && document.documentElement.classList.contains('has-mnav') }));
try {
  // ---------- celular ----------
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await p.goto(`${BASE}/#/${g1.id}`); await p.waitForSelector('#rail .rail-wrap'); await sleep(1200);
  const tapCh = async () => { await p.evaluate(() => { const c = [...document.querySelectorAll('#side .ch')].find(x => x.querySelector('.name')?.textContent === 'geral'); c?.setAttribute('data-t', '1'); }); await p.tap('#side .ch[data-t="1"]'); };
  const vpc = await p.evaluate(() => document.querySelector('meta[name=viewport]').content);
  ok(/viewport-fit=cover/.test(vpc) && /maximum-scale=1/.test(vpc) && /user-scalable=no/.test(vpc), '1) meta viewport com viewport-fit=cover e sem zoom (maximum-scale=1, user-scalable=no)', vpc);
  ok(await p.evaluate(() => getComputedStyle(document.querySelector('#side')).touchAction === 'manipulation'), '1) sem zoom de toque duplo (touch-action: manipulation)');
  let s = await st(p);
  ok(s.kind === 'guild' && !s.open && s.mi === 'chevl' && !s.mnav, '2) abre na conversa: ‹ no topo, sem abas embaixo', s);
  ok(s.over === 1, '2) a conversa tem a própria entrada no histórico', s);
  const tb = await p.evaluate(() => [...document.querySelectorAll('#topbar .ibtn')].filter(b => b.offsetWidth).map(b => [b.title || b.getAttribute('aria-label'), b.offsetWidth, b.offsetHeight]));
  ok(tb.length && tb.every(([, w, hh]) => w >= 44 && hh >= 44), '8) botões do topo com 44 px ou mais', tb);
  await p.screenshot({ path: `${SH}/mnav-1-conversa.png` });
  const len0 = s.len;
  await p.tap('#topbar .menu-btn'); await sleep(500);
  s = await st(p);
  const sideW = await p.evaluate(() => Math.round(document.getElementById('side').getBoundingClientRect().right));
  ok(s.open && s.mnav && s.over === 0, '2) ‹ mostra a lista (abas embaixo, entrada da conversa tirada do histórico)', s);
  ok(sideW >= 388, '2) a lista ocupa a tela toda', sideW);
  await p.screenshot({ path: `${SH}/mnav-2-lista.png` });
  // outro servidor pela barra da esquerda: a lista continua aberta, agora com os canais dele
  await p.tap(`#rail [data-gid="${g2.id}"]`); await sleep(600);
  s = await st(p);
  ok(s.open && s.gid === g2.id, '2) tocar noutro servidor troca a lista sem fechar', s);
  await p.tap(`#rail [data-gid="${g1.id}"]`); await sleep(600);
  // canal: abre a conversa; voltar do celular: lista de novo
  const chSel = await p.evaluate(() => { const c = [...document.querySelectorAll('#side .ch')].find(x => x.querySelector('.name')?.textContent === 'geral'); c?.setAttribute('data-t', '1'); return !!c; });
  ok(chSel, '2) canal de texto na lista');
  await tapCh(); await sleep(700);
  s = await st(p);
  ok(!s.open && s.kind === 'guild' && s.over === 1 && !s.mnav, '2) tocar no canal abre a conversa em tela cheia', s);
  await p.evaluate(() => history.back()); await sleep(600);
  s = await st(p);
  ok(s.open && s.kind === 'guild' && s.over === 0, '2) voltar do celular na conversa mostra a lista (não sai do app)', s);
  await tapCh(); await sleep(600); await p.evaluate(() => history.back()); await sleep(500);
  await tapCh(); await sleep(600);
  s = await st(p);
  ok(s.len <= len0 + 1, '2) ir e voltar várias vezes não acumula entradas no histórico', { antes: len0, agora: s.len });
  // 4) deslizar para a direita na conversa
  await p.touchscreen.touchStart(80, 420); for (let x = 100; x <= 300; x += 40) await p.touchscreen.touchMove(x, 425); await p.touchscreen.touchEnd(); await sleep(600);
  s = await st(p);
  ok(s.open, '4) deslizar para a direita na conversa volta para a lista', s);
  // 3) Amigos: ☰; conversa aberta de lá volta para Amigos
  await p.tap('#mnav [data-tab=home]'); await sleep(700);
  s = await st(p);
  ok(s.kind === 'home' && !s.open && s.mi === 'menu' && s.mnav, '3) Amigos com ☰ e abas embaixo', s);
  await p.evaluate((id) => window.__lc.go('@me', id), dm.id); await sleep(800);
  s = await st(p);
  ok(s.kind === 'dm' && s.over === 2 && s.mi === 'chevl', '3) conversa direta aberta de Amigos (empilhada sobre Amigos), com ‹', s);
  await p.tap('#topbar .menu-btn'); await sleep(700);
  s = await st(p);
  ok(s.kind === 'home' && !s.open, '3) ‹ na conversa aberta de Amigos volta para Amigos', s);
  await p.tap('#topbar .menu-btn'); await sleep(500);
  s = await st(p);
  ok(s.open && s.over === 0, '3) ☰ em Amigos abre a lista', s);
  // 10) regressões do QA no PR #32 (b7cb659)
  const back = async () => { await p.evaluate(() => history.back()); await sleep(700); return st(p); };
  const rows = await p.evaluate(() => [...document.querySelectorAll('#side .ch')].filter(c => c.offsetHeight).map(c => c.offsetHeight));
  ok(rows.length && rows.every(hh => hh >= 44), '10) linhas de canal com 44 px', rows);
  await p.tap(`#rail [data-gid="${g1.id}"]`); await sleep(500);
  await p.tap('#side .srv-cbtn[title="Ações do servidor"]'); await sleep(500);
  await p.evaluate(() => [...document.querySelectorAll('.menu:not(.leaving) .it')].find(i => /Procurar jogadores/.test(i.textContent))?.click()); await sleep(900);
  s = await st(p);
  ok(s.kind === 'lfg' && !s.open && s.over === 1 && s.mi === 'menu', '10) lista → Ações do servidor → Procurar jogadores abre Jogos, com ☰', s);
  s = await back();
  ok(s.open && s.over === 0, '10) voltar em Jogos mostra a lista', s);
  await tapCh(); await sleep(700);
  await p.evaluate(() => document.querySelector('#topbar .members-btn')?.click()); await sleep(600);
  await p.evaluate((id) => { const r = document.querySelector(`#members [data-uid="${id}"]`) || [...document.querySelectorAll('#members .member, #members [data-uid]')].find(x => /beto/.test(x.textContent)); r?.click(); }, beto.id); await sleep(1200);
  const msgBtn = await p.evaluate(() => { const b = [...document.querySelectorAll('.popout:not(.leaving) .btn')].find(x => /Mensagem/.test(x.textContent)); if (!b) return null; const hh = b.offsetHeight; b.click(); return hh; }); await sleep(1200);
  s = await st(p);
  ok(msgBtn >= 44, '10) botão Mensagem do perfil com 44 px', msgBtn);
  ok(s.kind === 'dm' && s.cid === dm.id && s.over === 1, '10) canal → Membros → perfil → Mensagem abre a conversa sem entradas sobrando', s);
  s = await back();
  ok(s.open && s.over === 0, '10) um voltar na conversa mostra a lista', s);
  await p.tap('#mnav [data-tab=home]'); await sleep(700);
  s = await back();
  ok(s.open && s.over === 0, '10) lista → Amigos → voltar mostra a lista', s);
  await p.tap('#mnav [data-tab=games]'); await sleep(800);
  s = await st(p);
  ok(s.kind === 'lfg' && s.mi === 'menu', '10) Jogos (aba de baixo) tem ☰', s);
  await p.tap('#mnav [data-tab=home]'); await sleep(700);
  s = await st(p);
  ok(s.kind === 'home' && s.over === 1, '10) Jogos → Amigos troca a tela de cima', s);
  s = await back();
  ok(s.open && s.over === 0, '10) Jogos → Amigos → voltar mostra a lista', s);
  await p.tap('#mnav [data-tab=home]'); await sleep(700);
  await p.tap('#mnav [data-tab=servers]'); await sleep(700);
  s = await st(p);
  ok(s.open && s.over === 0, '10) Amigos → Servidores mostra a lista', s);
  await p.tap(`#rail [data-gid="${g1.id}"]`); await sleep(500);
  await tapCh(); await sleep(700);
  s = await back();
  ok(s.open && s.over === 0, '10) lista → Amigos → Servidores → canal → voltar mostra a lista', s);
  const lenNow = s.len;
  for (let i = 0; i < 3; i++) { await tapCh(); await sleep(500); await p.tap('#topbar .menu-btn'); await sleep(500); }
  s = await st(p);
  ok(s.open && s.len === lenNow, '10) abrir e fechar a conversa pelo ‹ não acumula entradas', { antes: lenNow, s });
  // 5) membros em tela cheia
  await p.tap(`#rail [data-gid="${g1.id}"]`); await sleep(500);
  await tapCh(); await sleep(700);
  const hasMemBtn = await p.evaluate(() => { const b = document.querySelector('#topbar .members-btn'); if (!b) return false; b.click(); return true; }); await sleep(500);
  const mem = await p.evaluate(() => { const m = document.getElementById('members'), r = m?.getBoundingClientRect(); return { cls: document.documentElement.classList.contains('mob-mem'), w: r ? Math.round(r.width) : 0, rows: m?.querySelectorAll('.member, [data-uid]').length || 0, head: !!document.getElementById('mmem-head') }; });
  ok(hasMemBtn && mem.cls && mem.w >= 388 && mem.head, '5) membros em tela cheia com ‹', mem);
  await p.screenshot({ path: `${SH}/mnav-3-membros.png` });
  await p.evaluate(() => history.back()); await sleep(500);
  s = await st(p);
  const memGone = await p.evaluate(() => !document.documentElement.classList.contains('mob-mem') && !document.getElementById('mmem-head'));
  ok(memGone && !s.open && s.kind === 'guild' && s.over === 1, '5) voltar do celular fecha só os membros', { memGone, s });
  // 6) menu como folha: clique direito (segurar) no nome do canal da lista não; usa o menu de notificações do topo
  await p.evaluate(() => { const m = document.querySelector('#msgs') || document.body; window.__lc.import('state.js').then(st => st.menu(new MouseEvent('contextmenu', { clientX: 200, clientY: 300 }), [{ label: 'Um', fn() { } }, { label: 'Dois', fn() { } }, '-', { label: 'Três', danger: true, fn() { } }])); void m; }); await sleep(500);
  const sh = await p.evaluate(() => { const m = document.querySelector('.menu:not(.leaving)'), r = m?.getBoundingClientRect(); return m && { sheet: m.classList.contains('as-sheet'), l: Math.round(r.left), w: Math.round(r.width), b: Math.round(r.bottom), grip: !!m.querySelector('.sh-grip'), scrim: !!document.querySelector('.sheet-scrim'), over: history.state?.lcOver, it: Math.round(m.querySelector('.it').getBoundingClientRect().height) }; });
  ok(sh && sh.sheet && sh.l === 0 && sh.w === 390 && sh.b === 844 && sh.grip && sh.scrim, '6) menu vira folha inferior com alça e fundo escurecido', sh);
  ok(sh && sh.it >= 44, '6) itens da folha com 44 px ou mais', sh);
  ok(sh && sh.over === 2, '6) a folha tem entrada própria no histórico', sh);
  await p.screenshot({ path: `${SH}/mnav-4-folha.png` });
  await p.evaluate(() => history.back()); await sleep(500);
  s = await st(p);
  const menuGone = await p.evaluate(() => !document.querySelector('.menu:not(.leaving)') && !document.querySelector('.sheet-scrim:not(.leaving)'));
  ok(menuGone && !s.open && s.kind === 'guild' && s.over === 1, '6) voltar do celular fecha só a folha', { menuGone, s });
  // 6) seletor de GIF, favoritos e emoji do campo: abre ao toque como folha (o toque não pode abrir e fechar na hora); tocar fora
  // fecha; tirado da tela por outro caminho, o fundo escurecido sai junto
  await p.tap('#composer .extras-btn'); await sleep(500);
  const cx = await p.evaluate(() => { const e = document.querySelector('.expr-picker:not(.leaving)'); return e && { sheet: e.classList.contains('as-sheet'), scrims: document.querySelectorAll('.sheet-scrim:not(.leaving)').length }; });
  ok(cx?.sheet && cx.scrims === 1, '6) painel de GIF e emoji abre ao toque como folha', cx);
  await p.touchscreen.tap(Math.round(p.viewport().width / 2), 40); await sleep(500); // no fundo escurecido, acima da folha (o painel grande cobre o meio da tela)
  const cx2 = await p.evaluate(() => ({ pop: !!document.querySelector('.expr-picker:not(.leaving)'), scrims: document.querySelectorAll('.sheet-scrim').length, over: history.state?.lcOver }));
  ok(!cx2.pop && cx2.scrims === 0 && cx2.over === 1, '6) tocar fora fecha o painel e o fundo', cx2);
  await p.tap('#composer .extras-btn'); await sleep(500);
  await p.evaluate(() => document.querySelector('.expr-picker')?.remove()); await sleep(600);
  const cx3 = await p.evaluate(() => ({ scrims: document.querySelectorAll('.sheet-scrim').length, over: history.state?.lcOver }));
  ok(cx3.scrims === 0 && cx3.over === 1, '6) painel tirado da tela por outro caminho: fundo e histórico saem juntos', cx3);
  // 7) janela presa embaixo; arrastar a alça fecha
  await p.evaluate(async () => { const st = await window.__lc.import('state.js'); const u = await window.__lc.import('util.js'); window.__m = st.modal('Criar servidor', 'Teste', u.h('label.f', 'Nome', u.h('input', { value: 'x' })), [{ label: 'Cancelar', cls: 'grey' }, { label: 'Criar' }]); }); await sleep(500);
  const md = await p.evaluate(() => { const m = document.querySelector('.backdrop:not(.leaving) > .modal'), r = m?.getBoundingClientRect(), g = m?.querySelector('.sh-grip')?.getBoundingClientRect(); return m && { b: Math.round(r.bottom), w: Math.round(r.width), grip: g && { x: g.left + g.width / 2, y: g.top + g.height / 2 } }; });
  ok(md && md.b === 844 && md.w === 390 && md.grip, '7) janela presa embaixo, largura toda, com alça', md);
  await p.screenshot({ path: `${SH}/mnav-5-janela.png` });
  if (md?.grip) {
    await p.touchscreen.touchStart(md.grip.x, md.grip.y); for (let y = md.grip.y + 30; y <= md.grip.y + 210; y += 30) await p.touchscreen.touchMove(md.grip.x, y); await p.touchscreen.touchEnd(); await sleep(600);
    const gone = await p.evaluate(() => !document.querySelector('.backdrop:not(.leaving)'));
    s = await st(p);
    ok(gone && s.over === 1 && !s.open, '7) arrastar a alça para baixo fecha a janela (e só ela)', { gone, s });
  }
  // sticky: arrastar não fecha
  await p.evaluate(async () => { const st = await window.__lc.import('state.js'); const u = await window.__lc.import('util.js'); window.__m = st.modal('Confirmar', 'Teste', u.h('div'), [{ label: 'OK' }], { sticky: true }); }); await sleep(500);
  const g2r = await p.evaluate(() => { const g = document.querySelector('.backdrop:not(.leaving) > .modal .sh-grip')?.getBoundingClientRect(); return g && { x: g.left + g.width / 2, y: g.top + g.height / 2 }; });
  if (g2r) { await p.touchscreen.touchStart(g2r.x, g2r.y); for (let y = g2r.y + 30; y <= g2r.y + 210; y += 30) await p.touchscreen.touchMove(g2r.x, y); await p.touchscreen.touchEnd(); await sleep(500); }
  const stays = await p.evaluate(() => { const m = document.querySelector('.backdrop:not(.leaving) > .modal'); return !!m && !m.style.transform && !m.classList.contains('sh-dragged'); });
  ok(g2r && stays, '7) janela que pede confirmação não fecha ao arrastar e volta ao lugar', stays);
  await p.evaluate(() => window.__m.close()); await sleep(400);
  await ctx.close();

  // ---------- computador ----------
  const c2 = await browser.createBrowserContext(), d = await c2.newPage();
  await d.setViewport({ width: 1440, height: 900 });
  d.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await d.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await d.goto(`${BASE}/#/${g1.id}`); await d.waitForSelector('#rail .rail-wrap'); await sleep(1000);
  await d.evaluate((id) => window.__lc.go('@me', id), dm.id); await sleep(600);
  const dk = await d.evaluate(() => ({ over: history.state?.lcOver || 0, mnav: !!document.querySelector('#mnav:not([hidden])'), mi: document.querySelector('#topbar .menu-btn')?.dataset.mi || null }));
  ok(dk.over === 0 && !dk.mnav && !dk.mi, '9) computador: conversa sem entrada extra no histórico, sem abas, botão do topo igual', dk);
  await d.evaluate(() => window.__lc.import('state.js').then(st => st.menu(new MouseEvent('contextmenu', { clientX: 300, clientY: 300 }), [{ label: 'Um', fn() { } }, { label: 'Dois', fn() { } }]))); await sleep(400);
  const dm2 = await d.evaluate(() => { const m = document.querySelector('.menu:not(.leaving)'), r = m?.getBoundingClientRect(); return m && { sheet: m.classList.contains('as-sheet'), l: Math.round(r.left), t: Math.round(r.top), grip: !!m.querySelector('.sh-grip'), scrim: !!document.querySelector('.sheet-scrim'), over: history.state?.lcOver || 0 }; });
  ok(dm2 && !dm2.sheet && dm2.l === 300 && dm2.t === 300 && !dm2.grip && !dm2.scrim && dm2.over === 0, '9) computador: menu no lugar do clique, sem folha', dm2);
  await d.keyboard.press('Escape'); await sleep(300);
  await d.evaluate(async () => { const st = await window.__lc.import('state.js'); const u = await window.__lc.import('util.js'); window.__m = st.modal('Criar servidor', 'Teste', u.h('div'), [{ label: 'OK' }]); }); await sleep(500);
  const dmd = await d.evaluate(() => { const m = document.querySelector('.backdrop:not(.leaving) > .modal'), r = m?.getBoundingClientRect(); return m && { mid: Math.round(r.top + r.height / 2), grip: !!m.querySelector('.sh-grip'), w: Math.round(r.width) }; });
  ok(dmd && Math.abs(dmd.mid - 450) < 4 && !dmd.grip && dmd.w === 440, '9) computador: janela no meio, sem alça', dmd);
  await c2.close();
} catch (e) { console.log('ERRO', e); fails++; }
finally { await browser.close(); console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); setTimeout(() => process.exit(fails ? 1 : 0), 200); }
