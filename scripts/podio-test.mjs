// Pódio da turma (server/activity.js guildRanking, GET /api/guilds/:id/podium, public/podium.js): top 3 pela soma das
// contribuições nos jogos da lista (jogo de uma pessoa só não conta); só com 3 pessoas ou mais; só quem deixa todo mundo do
// servidor ver a atividade (quem limita sai na hora e o 4º sobe); insígnia ouro/prata/bronze ao lado do nome só naquele
// servidor (pódio, lista de membros, cartão e perfil completo), sem mudar a cor do nome; linha "Como pontua"; ao lado do
// cartão compacto das regras no PC e embaixo dele no celular, sem rolar para o lado.
// Uso: node scripts/podio-test.mjs   (capturas em .testshots/podio; BROWSER=caminho do Chrome/Edge)
// tempo-ci: 40
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium';
const SH = '.testshots/podio';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('podio', 3577, 41577);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { n, tok: r.token, id: me.id }; };
let browser;
try {
  fs.mkdirSync(SH, { recursive: true });
  const U = {}; for (const n of ['ana', 'beto', 'caio', 'duda', 'enzo', 'fora']) U[n] = await reg(n);
  const g = await call(U.ana.tok, 'POST', '/guilds', { name: 'Turma' }), code = (await call(U.ana.tok, 'POST', `/guilds/${g.id}/invites`, {})).code;
  for (const n of ['beto', 'caio', 'duda', 'enzo']) await call(U[n].tok, 'POST', '/invites/' + code);
  const g2 = await call(U.ana.tok, 'POST', '/guilds', { name: 'Outro' }), code2 = (await call(U.ana.tok, 'POST', `/guilds/${g2.id}/invites`, {})).code;
  await call(U.enzo.tok, 'POST', '/invites/' + code2);
  const db = new DatabaseSync('./.testdata-podio/resenha.db'), DAY = 864e5; let k = 0;
  db.prepare('UPDATE members SET joined_at=? WHERE guild_id=?').run(Date.now() - 60 * DAY, g.id);
  const ins = db.prepare('INSERT INTO activities(id,user_id,platform,kind,game_id,title,data,created_at) VALUES(?,?,?,?,?,?,?,?)');
  const daily = db.prepare(`INSERT INTO activity_daily(day,user_id,platform,game_id,title,secs_call,sessions) VALUES(?,?,'pc',?,?,?,1)
    ON CONFLICT(day,user_id,platform,game_id) DO UPDATE SET secs_call=secs_call+excluded.secs_call`);
  const dayOf = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const played = (n, gameId, title, daysAgo, secs) => { const end = Date.now() - daysAgo * DAY; ins.run('p' + (++k), U[n].id, 'pc', 'game_start', gameId, title, null, end - secs * 1000); ins.run('p' + (++k), U[n].id, 'pc', 'game_stop', gameId, title, JSON.stringify({ seconds: secs, open: secs }), end); daily.run(dayOf(end), U[n].id, gameId, title, secs); };
  // Alfa: ana, beto, caio e duda juntos 3 dias, 2 h por dia → 5,5 cada. Beta: ana e beto juntos 1 h → 3,5 cada.
  // Gama: ana e caio em dias diferentes, 1 h → 3 cada. Solo: duda 10 h sozinha (fora da lista: não conta)
  for (const d of [1, 2, 3]) for (const n of ['ana', 'beto', 'caio', 'duda']) played(n, 'alfa.exe', 'Alfa', d, 7200);
  for (const n of ['ana', 'beto']) played(n, 'beta.exe', 'Beta', 1, 3600);
  played('ana', 'gama.exe', 'Gama', 2, 3600); played('caio', 'gama.exe', 'Gama', 4, 3600);
  for (const d of [1, 2, 3]) played('duda', 'solo.exe', 'Solo', d, 4 * 3600);
  // → ana 12, beto 9, caio 8,5, duda 5,5 (+ 0 do Solo)

  const pod = async (tok, gid = g.id) => (await call(tok, 'GET', `/guilds/${gid}/podium`));
  const p1 = await pod(U.enzo.tok);
  ok(JSON.stringify(p1.podium?.map(x => [x.user_id, x.place, x.pts])) === JSON.stringify([[U.ana.id, 1, 12], [U.beto.id, 2, 9], [U.caio.id, 3, 8.5]]), 'top 3 pela soma nos jogos da lista (o jogo só da duda não conta)', p1);
  ok((await pod(U.fora.tok)).status === 403, 'quem não é membro não vê o pódio');
  ok((await pod(U.enzo.tok, g2.id)).podium?.length === 0, 'outro servidor (sem jogos): pódio vazio');

  browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
  const open = async (u, vp) => {
    const P = await (await browser.createBrowserContext()).newPage(); await P.setViewport(vp);
    P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, u.tok);
    await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap'); return P;
  };
  const P = await open(U.enzo, { width: 1280, height: 860, deviceScaleFactor: 1 });
  await P.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await P.waitForSelector('.onb-hub', { timeout: 6000 });
  await P.waitForSelector('.onb-podium .pod-pl', { timeout: 6000 }).catch(() => null);
  const card = await P.evaluate(() => {
    const pl = [...document.querySelectorAll('.onb-podium .pod-pl')], x = (q) => document.querySelector(q)?.getBoundingClientRect();
    return { n: pl.length, medals: pl.map(li => li.querySelector('.pmedal')?.className), names: pl.map(li => li.querySelector('.pod-nm')?.textContent),
      mid: x('.pod-pl.p2').left < x('.pod-pl.p1').left && x('.pod-pl.p1').left < x('.pod-pl.p3').left, taller: x('.pod-pl.p1 .pod-step').height > x('.pod-pl.p2 .pod-step').height,
      how: document.querySelector('.onb-podium .pod-how')?.textContent || '', inTop: !!document.querySelector('.onb-main > .onb-toprow .onb-podium-slot .onb-podium'),
      ariaFirst: document.querySelector('.onb-podium .pod-list > li')?.className };
  });
  ok(card.n === 3 && card.names.join() === 'ana,beto,caio' && card.medals.join() === 'pmedal p1,pmedal p2,pmedal p3', 'Boas-vindas: pódio com ana (ouro), beto (prata) e caio (bronze)', card);
  ok(card.mid && card.taller && /p1/.test(card.ariaFirst), '1º no meio e mais alto; a lista segue 1, 2, 3 para o leitor de tela', card);
  ok(/^Como pontua: /.test(card.how) && /até 7 pontos/.test(card.how) && /1 vez por dia/.test(card.how), 'linha "Como pontua"', card.how);
  ok(card.inTop, 'o pódio fica no topo da página (no espaço ao lado das regras)');
  // lista de membros: insígnia ao lado do nome, sem mudar a cor do nome
  await P.evaluate((gid) => window.__lc.go(gid), g.id); await sleep(900); // a lista de membros fica ao lado dos canais
  await P.waitForSelector(`#members .mem[data-uid="${U.ana.id}"] .pmedal`, { timeout: 6000 }).catch(() => null);
  const ml = await P.evaluate((ids) => {
    const row = (id) => document.querySelector(`#members .mem[data-uid="${id}"]`), col = (id) => getComputedStyle(row(id).querySelector('.mnn')).color;
    return { ana: row(ids.ana)?.querySelector('.pmedal')?.className, beto: row(ids.beto)?.querySelector('.pmedal')?.className, caio: row(ids.caio)?.querySelector('.pmedal')?.className,
      duda: !!row(ids.duda)?.querySelector('.pmedal'), sameColor: col(ids.ana) === col(ids.duda) && col(ids.beto) === col(ids.duda) };
  }, { ana: U.ana.id, beto: U.beto.id, caio: U.caio.id, duda: U.duda.id, enzo: U.enzo.id });
  ok(ml.ana === 'pmedal p1' && ml.beto === 'pmedal p2' && ml.caio === 'pmedal p3' && !ml.duda, 'lista de membros: insígnia ao lado do nome dos 3', ml);
  ok(ml.sameColor, 'a cor do nome não muda (igual à de quem não está no pódio)', ml);
  // cartão de perfil (clicar na pessoa da lista) e perfil completo
  await P.evaluate((id) => document.querySelector(`#members .mem[data-uid="${id}"]`).click(), U.ana.id); await sleep(800);
  ok(await P.evaluate(() => document.querySelector('.popout h3 .pmedal.p1') !== null), 'cartão de perfil: insígnia de ouro ao lado do nome');
  await P.screenshot({ path: `${SH}/01-pc.png` });
  await P.keyboard.press('Escape'); await sleep(300);
  await P.evaluate(async (id, gid) => { const m = await window.__lc.import('usermenu.js'); await m.openUserProfile(id, gid); }, U.beto.id, g.id); await sleep(800);
  ok(await P.evaluate(() => document.querySelector('.upbd h2 .pmedal.p2') !== null), 'perfil completo: insígnia de prata ao lado do nome');
  await P.evaluate(() => document.querySelector('.upbd')?.remove());
  // outro servidor: a mesma pessoa sem insígnia
  await P.evaluate((gid) => window.__lc.go(gid), g2.id); await sleep(900);
  ok(await P.evaluate((id) => !!document.querySelector(`#members .mem[data-uid="${id}"]`) && !document.querySelector(`#members .mem[data-uid="${id}"] .pmedal`), U.ana.id), 'em outro servidor: sem insígnia');
  await P.evaluate((id) => document.querySelector(`#members .mem[data-uid="${id}"]`).click(), U.ana.id); await sleep(800);
  ok(await P.evaluate(() => !!document.querySelector('.popout h3') && !document.querySelector('.popout h3 .pmedal')), 'cartão de perfil aberto em outro servidor: sem insígnia');
  await P.keyboard.press('Escape'); await sleep(200);

  // privacidade: caio passa a mostrar a atividade só para amigos → sai na hora e a duda sobe
  await call(U.caio.tok, 'PUT', '/me/settings', { privacy: { presence: { mode: 'friends' } } });
  const p2 = await pod(U.enzo.tok);
  ok(JSON.stringify(p2.podium?.map(x => x.user_id)) === JSON.stringify([U.ana.id, U.beto.id, U.duda.id]), 'quem limita a atividade sai na hora (a duda sobe para o 3º)', p2);
  await call(U.beto.tok, 'PUT', '/me/settings', { privacy: { presence: { mode: 'everyone', deny: [U.enzo.id] } } });
  ok((await pod(U.ana.tok)).podium?.length === 0, 'escondeu de alguém do servidor: fica fora; com menos de 3 pessoas, sem pódio');
  await P.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await P.waitForSelector('.onb-hub', { timeout: 6000 }); await sleep(1200);
  ok(await P.evaluate(() => !document.querySelector('.onb-podium') && !document.querySelector('.onb-toprow')), 'sem pódio: o bloco some (sem espaço vazio)');
  await call(U.beto.tok, 'PUT', '/me/settings', { privacy: { presence: { mode: 'everyone', deny: [] } } });
  await call(U.caio.tok, 'PUT', '/me/settings', { privacy: { presence: { mode: 'everyone' } } });
  // esconder todos os jogos também tira a pessoa na hora (o pódio do dia é refeito); mostrar de novo, ela volta
  for (const gm of ['alfa.exe', 'gama.exe']) await call(U.caio.tok, 'PUT', '/activity/games/pc/' + gm, { hidden: true });
  const p3 = await pod(U.enzo.tok);
  ok(JSON.stringify(p3.podium?.map(x => x.user_id)) === JSON.stringify([U.ana.id, U.beto.id, U.duda.id]), 'escondeu todos os jogos: sai na hora', p3);
  for (const gm of ['alfa.exe', 'gama.exe']) await call(U.caio.tok, 'PUT', '/activity/games/pc/' + gm, { hidden: false });
  ok((await pod(U.enzo.tok)).podium?.[2]?.user_id === U.caio.id, 'mostrou os jogos de novo: volta ao pódio');

  // com as regras aceitas: o cartão compacto e o pódio lado a lado no PC; no celular, um embaixo do outro
  await call(U.ana.tok, 'PUT', `/guilds/${g.id}/onboarding`, { enabled: true, rules: ['Respeite todo mundo'], require_rules: true });
  await call(U.enzo.tok, 'POST', `/guilds/${g.id}/onboarding/complete`, { rules: true, answers: {} });
  const P2 = await open(U.enzo, { width: 1280, height: 860, deviceScaleFactor: 1 });
  await P2.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await P2.waitForSelector('.onb-podium .pod-pl', { timeout: 6000 }).catch(() => null);
  const side = await P2.evaluate(() => { const a = document.querySelector('.onb-rules-mini')?.getBoundingClientRect(), b = document.querySelector('.onb-podium')?.getBoundingClientRect(); return a && b && { sameRow: Math.abs(a.top - b.top) < 4 && b.left > a.right }; });
  ok(side?.sameRow, 'PC: regras (compacto) e pódio lado a lado', side);
  await P2.screenshot({ path: `${SH}/02-pc-regras.png` });
  const M = await open(U.enzo, { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await M.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await M.waitForSelector('.onb-podium .pod-pl', { timeout: 6000 }).catch(() => null);
  const mob = await M.evaluate(() => {
    const a = document.querySelector('.onb-rules-mini')?.getBoundingClientRect(), b = document.querySelector('.onb-podium')?.getBoundingClientRect(), body = document.querySelector('.cbody');
    const names = [...document.querySelectorAll('.onb-podium .pod-who')].every(e => e.getBoundingClientRect().right <= innerWidth + 1 && e.getBoundingClientRect().left >= -1);
    return a && b && { below: b.top >= a.bottom, wide: body.scrollWidth <= body.clientWidth + 1, inside: b.right <= innerWidth + 1, names, how: !!document.querySelector('.onb-podium .pod-how') };
  });
  ok(mob?.below && mob.wide && mob.inside && mob.names && mob.how, 'celular: pódio embaixo das regras, inteiro na tela, sem rolar para o lado', mob);
  await M.screenshot({ path: `${SH}/03-celular.png` });
} finally { await browser?.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
