// Pódio da turma (server/activity.js guildRanking, GET /api/guilds/:id/podium, public/podium.js): lista dos 5 primeiros pela
// soma das contribuições nos jogos da lista (jogo de uma pessoa só não conta); só com 3 pessoas ou mais; cada linha com a
// posição, a pessoa, "Último jogo", o tempo de jogo e os 3 jogos mais jogados ("+N" abre o resto); quem está fora dos 5 vê
// a própria linha destacada no fim; rodapé "Atualiza todo dia"; sem medalha em nenhuma tela (pódio, lista de membros,
// cartão e perfil completo); no topo fixo da Boas-vindas (à esquerda dos Jogos populares), acima das regras, sem rolar
// para o lado.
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
  const U = {}; for (const n of ['ana', 'beto', 'caio', 'duda', 'enzo', 'fabi', 'gabi', 'fora']) U[n] = await reg(n);
  const g = await call(U.ana.tok, 'POST', '/guilds', { name: 'Turma' }), code = (await call(U.ana.tok, 'POST', `/guilds/${g.id}/invites`, {})).code;
  for (const n of ['beto', 'caio', 'duda', 'enzo', 'fabi', 'gabi']) await call(U[n].tok, 'POST', '/invites/' + code);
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
  // Delta e Eps: ana e beto juntos 1 h (3,5 cada, em cada um). fabi 2 h e gabi 1 h de Alfa num dia com a turma
  for (const [id, t] of [['delta.exe', 'Delta'], ['eps.exe', 'Eps']]) for (const n of ['ana', 'beto']) played(n, id, t, 5, 3600);
  played('fabi', 'alfa.exe', 'Alfa', 1, 7200); played('gabi', 'alfa.exe', 'Alfa', 1, 3600);
  // → ana 19 (10 h em 5 jogos), beto 16, caio 8,5, duda 5,5 (+ 0 do Solo), fabi 3,91, gabi 3,5 (6º)

  const pod = async (tok, gid = g.id) => (await call(tok, 'GET', `/guilds/${gid}/podium`));
  const p1 = await pod(U.enzo.tok);
  ok(JSON.stringify(p1.podium?.map(x => [x.user_id, x.place, x.pts])) === JSON.stringify([[U.ana.id, 1, 19], [U.beto.id, 2, 16], [U.caio.id, 3, 8.5], [U.duda.id, 4, 5.5], [U.fabi.id, 5, 3.91]]) && p1.me === null,
    'lista dos 5 primeiros pela soma nos jogos da lista (o jogo só da duda não conta); quem não joga não ganha linha', p1);
  const ana = p1.podium?.[0] || {}, caio = p1.podium?.[2] || {};
  ok(ana.play === 36000 && ana.games?.map(x => x.game.title).sort().join() === 'Alfa,Beta,Delta,Eps,Gama' && ana.games?.[0].game.title === 'Alfa' && ana.games?.[0].play === 21600 && caio.last?.game?.title === 'Alfa',
    'tempo de jogo somado (ana 10 h), jogos do mais jogado para o menos e o último jogo (caio: Alfa)', { ana, caio });
  const pg = await pod(U.gabi.tok);
  ok(pg.me?.user_id === U.gabi.id && pg.me.place === 6 && pg.me.play === 3600 && pg.podium.length === 5, 'gabi (6º) recebe a própria linha à parte', pg.me);
  ok((await pod(U.fora.tok)).status === 403, 'quem não é membro não vê o pódio');
  ok((await pod(U.enzo.tok, g2.id)).podium?.length === 0, 'outro servidor (sem jogos): pódio vazio');

  browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
  const open = async (u, vp) => {
    const P = await (await browser.createBrowserContext()).newPage(); await P.setViewport(vp);
    P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, u.tok);
    await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap'); return P;
  };
  const rows = (X) => X.evaluate(() => {
    const r = (e) => e?.getBoundingClientRect(), sec = document.querySelector('.onb-podium'), gm = document.querySelector('.onb-top2 .pg'), body = document.querySelector('#onbview .cbody');
    return { rows: [...document.querySelectorAll('.onb-podium .pod-row')].map(li => ({ pos: li.querySelector('.pod-pos')?.textContent, nm: li.querySelector('.pod-nm')?.textContent, last: li.querySelector('.pod-last')?.textContent,
      time: li.querySelector('.pod-time')?.textContent, clock: !!li.querySelector('.pod-time svg'), icons: li.querySelectorAll('.pod-gi').length, more: li.querySelector('.pod-more')?.textContent || '', mine: li.classList.contains('mine'),
      inside: [...li.children].every(c => r(c).right <= r(li).right + 1 && r(c).left >= r(li).left - 1) })),
      medals: document.querySelectorAll('.onb-podium .pmedal').length, foot: document.querySelector('.onb-podium .pod-foot')?.textContent || '', title: document.querySelector('#onb-podium-h')?.textContent,
      left: sec && gm && r(sec).left < r(gm).left && r(sec).width > r(gm).width && Math.abs(r(sec).top - r(gm).top) <= 1, stacked: sec && gm && r(gm).top >= r(sec).bottom && Math.abs(r(sec).width - r(gm).width) <= 1,
      wide: body ? body.scrollWidth <= body.clientWidth + 1 : false, inBlocks: !!sec?.closest('.wb-block') };
  });
  const P = await open(U.enzo, { width: 1280, height: 860, deviceScaleFactor: 1 });
  await P.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await P.waitForSelector('.onb-hub', { timeout: 6000 });
  await P.waitForSelector('.onb-podium .pod-row .pod-gi', { timeout: 6000 }).catch(() => null); await P.waitForSelector('.onb-top2 .pg', { timeout: 6000 }).catch(() => null);
  let c = await rows(P);
  ok(c.rows.length === 5 && c.rows.map(x => x.pos).join() === '1,2,3,4,5' && c.rows.map(x => x.nm).join() === 'ana,beto,caio,duda,fabi' && c.medals === 0 && c.title === 'Pódio', 'Boas-vindas: Pódio em lista (5 linhas com a posição em número), sem medalhas', c);
  ok(c.rows[0].time === '10h 00m' && c.rows[0].clock && c.rows[2].last === 'Último jogo: Alfa' && c.rows[0].icons === 3 && c.rows[0].more === '+2' && c.rows[4].icons === 1 && !c.rows[4].more, 'linha: tempo com relógio, "Último jogo", 3 jogos e "+2" (ana tem 5)', c.rows);
  ok(/Atualiza todo dia/.test(c.foot) && !c.rows.some(x => x.mine), 'rodapé "Atualiza todo dia"; enzo (sem jogos) não ganha linha', c);
  ok(c.left && !c.inBlocks && c.wide && c.rows.every(x => x.inside), '1280: Pódio largo à esquerda dos Jogos populares, fora dos blocos, sem estourar', c);
  await P.click('.onb-podium .pod-more'); await sleep(300); c = await rows(P);
  ok(c.rows[0].icons === 5 && c.rows[0].more === '−', '"+2" abre os 5 jogos (e fecha de novo)', c.rows[0]);
  await P.click('.onb-podium .pod-more'); await sleep(200);
  await P.screenshot({ path: `${SH}/00-lista-1280.png` });
  const G = await open(U.gabi, { width: 1280, height: 860, deviceScaleFactor: 1 });
  await G.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await G.waitForSelector('.onb-podium .pod-row.mine', { timeout: 6000 }).catch(() => null);
  c = await rows(G); const mine = c.rows[c.rows.length - 1];
  ok(c.rows.length === 6 && mine?.mine && mine.pos === '6' && /gabi \(você\)/.test(mine.nm) && mine.time === '1h 00m', 'gabi (6º): a própria linha destacada no fim, com a posição', mine);
  await G.screenshot({ path: `${SH}/00-voce-1280.png` }); await G.close();
  // sem medalha em nenhuma tela (pedido do usuário): lista de membros, cartão de perfil e perfil completo
  await P.evaluate((gid) => window.__lc.go(gid), g.id); await sleep(900); // a lista de membros fica ao lado dos canais
  await P.waitForSelector(`#members .mem[data-uid="${U.ana.id}"]`, { timeout: 6000 }).catch(() => null);
  const ml = await P.evaluate((ids) => ({ rows: ids.every(id => !!document.querySelector(`#members .mem[data-uid="${id}"]`)), medals: document.querySelectorAll('#members .pmedal').length }), [U.ana.id, U.beto.id, U.caio.id]);
  ok(ml.rows && ml.medals === 0, 'lista de membros: ana, beto e caio sem medalha ao lado do nome', ml);
  await P.evaluate((id) => document.querySelector(`#members .mem[data-uid="${id}"]`).click(), U.ana.id); await sleep(800);
  ok(await P.evaluate(() => !!document.querySelector('.popout h3') && !document.querySelector('.popout .pmedal')), 'cartão de perfil (1º lugar): sem medalha');
  await P.screenshot({ path: `${SH}/01-pc.png` });
  await P.keyboard.press('Escape'); await sleep(300);
  await P.evaluate(async (id, gid) => { const m = await window.__lc.import('usermenu.js'); await m.openUserProfile(id, gid); }, U.beto.id, g.id); await sleep(800);
  ok(await P.evaluate(() => !!document.querySelector('.upbd h2') && !document.querySelector('.upbd .pmedal')), 'perfil completo (2º lugar): sem medalha');
  await P.evaluate(() => document.querySelector('.upbd')?.remove());

  // atividade sempre ligada: a privacidade da presença vale só para o status online. caio mostra o status só para amigos
  // e beto esconde o status do enzo → os dois continuam no pódio
  await call(U.caio.tok, 'PUT', '/me/settings', { privacy: { presence: { mode: 'friends' } } });
  await call(U.beto.tok, 'PUT', '/me/settings', { privacy: { presence: { mode: 'everyone', deny: [U.enzo.id] } } });
  const p2 = await pod(U.enzo.tok);
  ok(JSON.stringify(p2.podium?.slice(0, 3).map(x => x.user_id)) === JSON.stringify([U.ana.id, U.beto.id, U.caio.id]), 'a privacidade do status não tira ninguém do pódio', p2);
  await call(U.beto.tok, 'PUT', '/me/settings', { privacy: { presence: { mode: 'everyone', deny: [] } } });
  await call(U.caio.tok, 'PUT', '/me/settings', { privacy: { presence: { mode: 'everyone' } } });
  // esconder jogos saiu: o pedido é recusado e a pessoa segue no pódio
  const hd = await call(U.caio.tok, 'PUT', '/activity/games/pc/alfa.exe', { hidden: true });
  ok(hd.status === 410 && (await pod(U.enzo.tok)).podium?.[2]?.user_id === U.caio.id, 'esconder um jogo não existe mais (410): o caio segue no pódio', hd.status);
  // servidor sem pódio (menos de 3 pessoas): o bloco some (sem espaço vazio)
  await P.evaluate((gid) => window.__lc.go(gid, 'welcome'), g2.id); await P.waitForSelector('.onb-hub', { timeout: 6000 }); await sleep(1200);
  ok(await P.evaluate(() => { const t = document.querySelector('.onb-top2'), gm = t?.querySelector(':scope > .onb-col'); return !document.querySelector('.onb-podium') && t?.children.length === 1 && !!gm?.querySelector('.pg') && Math.abs(gm.getBoundingClientRect().width - t.getBoundingClientRect().width) <= 1; }), 'sem pódio: o bloco some e os Jogos populares ocupam a linha (sem espaço vazio)');

  // com as regras aceitas: o pódio no topo e o cartão compacto das regras abaixo da apresentação (PC e celular)
  await call(U.ana.tok, 'PUT', `/guilds/${g.id}/onboarding`, { enabled: true, rules: ['Respeite todo mundo'], require_rules: true });
  await call(U.enzo.tok, 'POST', `/guilds/${g.id}/onboarding/complete`, { rules: true, answers: {} });
  const P2 = await open(U.enzo, { width: 1280, height: 860, deviceScaleFactor: 1 });
  await P2.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await P2.waitForSelector('.onb-podium .pod-row', { timeout: 6000 }).catch(() => null);
  const side = await P2.evaluate(() => { const a = document.querySelector('.onb-rules-mini')?.getBoundingClientRect(), b = document.querySelector('.onb-podium')?.getBoundingClientRect(); return a && b && { podTop: b.bottom <= a.top }; });
  ok(side?.podTop, 'PC: pódio no topo e as regras (compacto) abaixo', side);
  await P2.screenshot({ path: `${SH}/02-pc-regras.png` });
  const M = await open(U.enzo, { width: 360, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await M.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await M.waitForSelector('.onb-podium .pod-row', { timeout: 6000 }).catch(() => null);
  const mob = await M.evaluate(() => {
    const a = document.querySelector('.onb-rules-mini')?.getBoundingClientRect(), b = document.querySelector('.onb-podium')?.getBoundingClientRect(), body = document.querySelector('.cbody');
    const names = [...document.querySelectorAll('.onb-podium .pod-who')].every(e => e.getBoundingClientRect().right <= innerWidth + 1 && e.getBoundingClientRect().left >= -1);
    return a && b && { below: a.top >= b.bottom, wide: body.scrollWidth <= body.clientWidth + 1, inside: b.right <= innerWidth + 1, names, how: !!document.querySelector('.onb-podium .pod-how') };
  });
  ok(mob?.below && mob.wide && mob.inside && mob.names && !mob.how, 'celular: regras embaixo do pódio, sem "Como pontua", inteiro na tela, sem rolar para o lado', mob);
  await M.waitForSelector('.onb-podium .pod-gi', { timeout: 6000 }).catch(() => null); c = await rows(M);
  ok(c.stacked && c.wide && c.rows.length === 5 && c.rows.every(x => x.inside) && c.rows[0].icons === 3 && c.rows[0].more === '+2', '360 px: Pódio e Jogos um embaixo do outro; linhas inteiras na tela (tempo e jogos embaixo do nome)', c);
  await M.evaluate(() => document.querySelector('.onb-podium').scrollIntoView());
  await M.screenshot({ path: `${SH}/03-celular.png` });
} finally { await browser?.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
