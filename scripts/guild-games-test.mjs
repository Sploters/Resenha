// Jogos que a galera do servidor mais joga (como o cartão do servidor no Discord): ranking pela nota de 30 dias (conta da
// nota em scripts/jogos-turma-unit-test.mjs), abrir e fechar não conta (gui, 5 min), quem joga agora conta, chama na semana movimentada, privacidade (PC desligado, jogo escondido),
// mínimo de 2 pessoas, só para membros; aparece no convite e no cabeçalho do servidor. Uso: node scripts/guild-games-test.mjs
import puppeteer from 'puppeteer-core';
import WebSocket from 'ws';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
const BASE = await ownServer('guildgames', 3404, 41580);
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { n, tok: r.token, id: me.id }; };
const NAMES = ['ana', 'beto', 'caio', 'duda', 'enzo', 'fabi', 'gui', 'hugo'];
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const U = Object.fromEntries(await Promise.all(NAMES.map(async n => [n, await reg(n)])));
  const g = await call(U.ana.tok, 'POST', '/guilds', { name: 'Teamwork' }), code = (await call(U.ana.tok, 'POST', `/guilds/${g.id}/invites`, {})).code;
  for (const n of NAMES.slice(1, 7)) await call(U[n].tok, 'POST', '/invites/' + code); // hugo fica de fora
  const db = new DatabaseSync('./.testdata-guildgames/resenha.db'), day = 864e5; let k = 0;
  db.prepare('UPDATE members SET joined_at=? WHERE guild_id=?').run(Date.now() - 60 * day, g.id); // entraram há 60 dias: o que jogaram conta
  const ins = db.prepare('INSERT INTO activities(id,user_id,platform,kind,game_id,title,data,created_at) VALUES(?,?,?,?,?,?,?,?)');
  const daily = db.prepare(`INSERT INTO activity_daily(day,user_id,platform,game_id,title,secs_call,sessions) VALUES(?,?,'pc',?,?,?,1)
    ON CONFLICT(day,user_id,platform,game_id) DO UPDATE SET secs_call=secs_call+excluded.secs_call`);
  const dayOf = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const played = (n, gameId, title, daysAgo, secs = 3600, extra = {}) => { const t = Date.now() - daysAgo * day; ins.run('t' + (++k), U[n].id, 'pc', 'game_start', gameId, title, JSON.stringify(extra), t); ins.run('t' + (++k), U[n].id, 'pc', 'game_stop', gameId, title, JSON.stringify({ seconds: secs, open: secs, ...extra }), t + secs * 1000); daily.run(dayOf(t + secs * 1000), U[n].id, gameId, title, secs); };
  // Marvel Rivals: 4 pessoas nesta semana (chama); ARC Raiders: 3 pessoas, mas há 20 dias; UNO: 2; Palworld: só 1 (não aparece)
  for (const n of ['ana', 'beto', 'caio', 'duda']) played(n, 'marvelrivals.exe', 'Marvel Rivals', 2);
  for (const n of ['beto', 'caio', 'enzo']) played(n, 'arc-raiders.exe', 'ARC Raiders', 20, 7200);
  played('ana', 'uno.exe', 'UNO', 5); played('fabi', 'uno.exe', 'UNO', 6, 1500, { steam: '470220' }); // mesmo jogo, um com appid: junta
  played('gui', 'palworld.exe', 'Palworld', 1); played('enzo', 'palworld.exe', 'Palworld', 3);
  played('gui', 'uno.exe', 'UNO', 1, 300); // gui abriu UNO por 5 min: não conta (mínimo de 20 min)
  played('hugo', 'palworld.exe', 'Palworld', 1); // hugo não é membro: não conta
  played('ana', 'velho.exe', 'Jogo Antigo', 40); played('beto', 'velho.exe', 'Jogo Antigo', 40); // fora dos 30 dias
  // enzo escondeu ARC Raiders antes da atividade sempre ligada: continua fora → ARC fica com 2 (beto, caio)
  db.prepare("INSERT INTO game_prefs(user_id,platform,game_id,hidden) VALUES(?,'pc','arc-raiders.exe',1)").run(U.enzo.id);
  // enzo está jogando Palworld AGORA (app desktop): aparece em "jogando agora" e conta uma vez só
  const live = [];
  for (const n of ['enzo']) { const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + U[n].tok); live.push(ws); await new Promise(r => ws.on('message', (raw) => { if (JSON.parse(raw).t === 'READY') r(); })); ws.send(JSON.stringify({ t: 'ACTIVITY_LOCAL', d: { game: { id: 'palworld.exe', title: 'Palworld' } } })); }
  await sleep(2000); // o aviso do jogo aberto chega pelo gateway; a lista fica guardada no servidor, então não dá para consultar antes

  const r = await call(U.beto.tok, 'GET', `/guilds/${g.id}/games`), list = r.games || [], by = (t) => list.find(x => x.game.title === t);
  ok(list[0]?.game.title === 'Marvel Rivals' && by('Marvel Rivals').players === 4, 'mais jogado primeiro (Marvel Rivals, 4 pessoas)', list.map(x => [x.game.title, x.players]));
  ok(by('Marvel Rivals').hot === true, 'muita gente na semana: chama acesa');
  ok(by('ARC Raiders')?.players === 2 && !by('ARC Raiders').hot, 'jogo escondido antes da atividade sempre ligada continua fora; jogado há 20 dias: sem chama', by('ARC Raiders'));
  ok(by('UNO')?.players === 2, 'o mesmo jogo com e sem número da Steam vira um só; 5 min abertos não contam', by('UNO'));
  ok(by('Palworld')?.players === 2 && by('Palworld').playing === 1, 'quem está jogando agora aparece em "jogando agora" e conta uma vez (e quem não é membro, não)', by('Palworld'));
  ok(!by('Jogo Antigo'), 'mais de 30 dias: fora');
  ok((await call(U.hugo.tok, 'GET', `/guilds/${g.id}/games`)).status === 403, 'quem não é membro não consulta');
  const inv = await call('', 'GET', '/invites/' + code);
  ok(inv.games?.[0]?.game.title === 'Marvel Rivals', 'o convite mostra os jogos do servidor');

  // ---- tela: cabeçalho do servidor e cartão de convite ----
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  await p.goto(BASE); await p.evaluate((t) => localStorage.lc_token = t, U.beto.tok); await p.reload(); await p.waitForSelector('#rail .rail-wrap');
  await p.evaluate((gid) => window.__lc.go(gid), g.id);
  // normal: faixa só com os ícones (setas quando não cabem); clicar no meio abre a lista; o título volta para a faixa
  ok(await p.waitForSelector('#members .ggp .ggp-ic', { timeout: 6000 }).then(() => true, () => false), 'a lista de membros mostra "Jogam aqui" (faixa de ícones)');
  const titles = await p.$$eval('#members .ggp-ic', els => els.map(e => e.getAttribute('title')));
  ok(titles[0]?.startsWith('Marvel Rivals — 4 pessoas jogaram 20 min ou mais'), 'passar o mouse diz o nome e quantos jogaram', titles[0]);
  ok(await p.$('#members .ggp-ic .gg-hot') !== null, 'chama no jogo movimentado');
  await p.waitForSelector('#members .ggp-bar.fits', { timeout: 5000 }).catch(() => null); // a tela mede depois de desenhar
  ok((await p.$$('#members .ggp-ic')).length === 4 && !!(await p.$('#members .ggp-bar.fits')), 'com 4 jogos, todos à vista (sem setas)');
  await p.evaluate(() => document.querySelector('#members .ggp-bar').click()); await new Promise(r => setTimeout(r, 300));
  ok((await p.$$('#members .ggp-row')).length === 4, 'clicar no meio da faixa abre a lista com os 4 jogos');
  await p.evaluate(() => document.querySelector('#members .ggp-head').click()); await new Promise(r => setTimeout(r, 300));
  ok(!(await p.$('#members .ggp-row')) && !!(await p.$('#members .ggp-head.col')) && !!(await p.$('#members .ggp-ic')), 'o título volta para a faixa de ícones');
  fs.mkdirSync('.testshots', { recursive: true }); await p.screenshot({ path: '.testshots/guild-games-members.png' });

  // ---- "Jogos populares" da Boas-vindas: a duda mostra o status online só para amigos → a atividade dela conta igual ----
  ok((await call(U.duda.tok, 'PUT', '/me/settings', { privacy: { presence: { mode: 'friends' } } })).status !== 400, 'duda: status online só para amigos');
  const pop = await call(U.beto.tok, 'GET', `/guilds/${g.id}/popular-games`), pby = (t) => pop.games?.find(x => x.game.title === t);
  ok(pop.games?.[0]?.game.title === 'Marvel Rivals' && pby('Marvel Rivals').members === 4, 'jogos populares: Marvel Rivals com 4 pessoas (a privacidade do status não tira a duda)', pop.games?.map(x => [x.game.title, x.members]));
  ok(pop.week?.members === 7 && pop.week.games === 3 && pop.week.users.length === 3, 'resumo: 7 membros jogaram 3 jogos nos últimos 7 dias, 3 rostos', pop.week);
  ok(pop.me?.shares === true, 'o beto (com partidas) entra na lista', pop.me);
  const popD = await call(U.duda.tok, 'GET', `/guilds/${g.id}/popular-games`);
  ok(popD.me?.shares === true && !popD.me.why, 'a duda também (sem motivo para convite)', popD.me);
  ok((await call(U.hugo.tok, 'GET', `/guilds/${g.id}/popular-games`)).status === 403, 'quem não é membro não consulta os jogos populares');
  const pgState = (X) => X.evaluate(() => {
    const grid = document.querySelector('.pg .pg-grid'), body = document.querySelector('#onbview .cbody');
    return { cards: document.querySelectorAll('.pg .pg-card').length, cols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0, coverW: Math.round(document.querySelector('.pg .pg-cover')?.getBoundingClientRect().width || 0),
      first: document.querySelector('.pg .pg-card .pg-name')?.textContent || '', n: document.querySelector('.pg .pg-card .pg-n')?.textContent || '',
      head: document.querySelector('.pg .pg-head')?.textContent || '', icon: !!document.querySelector('.pg .pg-head .pg-ic svg'), amb: !!document.querySelector('.pg .pg-amb'),
      sum: document.querySelector('.pg .pg-sum')?.textContent || '', sumOne: (() => { const e = document.querySelector('.pg .pg-sum'); if (!e) return null; const f = parseFloat(getComputedStyle(e).fontSize); return { h: Math.round(e.getBoundingClientRect().height), f, ok: e.getBoundingClientRect().height < f * 2 && f >= 11 && !!e.title }; })(), faces: document.querySelectorAll('.pg .pg-face').length, more: document.querySelector('.pg .pg-more')?.textContent || '',
      up: !!document.querySelector('.pg .pg-upsell, .pg [data-k="share"]'), wide: body ? body.scrollWidth <= body.clientWidth + 1 : false };
  });
  await p.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await p.waitForSelector('.pg .pg-grid', { timeout: 6000 }).catch(() => null); await sleep(300);
  let ps = await pgState(p);
  ok(ps.cards === 4 && ps.cols === 3 && ps.coverW >= 60 && ps.coverW <= 110 && /Marvel Rivals/.test(ps.first) && ps.n === '4', 'Boas-vindas: 3 capas por linha na coluna da direita (capas um pouco menores); capa, nome e 4 pessoas no 1º jogo', ps);
  ok(/Jogos populares/.test(ps.head) && ps.icon && ps.amb, 'cabeçalho com o controle e o título; arte de fundo', ps);
  ok(/^7 membros jogaram 3 jogos nos últimos 7 dias$/.test(ps.sum) && ps.faces === 3 && ps.more === '+4', 'resumo com 3 rostos e "+4"', ps);
  ok(ps.sumOne?.ok, 'resumo numa linha só (fonte de 11 px ou mais; o texto inteiro no title)', ps.sumOne);
  ok(!ps.up, 'sem o convite "Compartilhar atividade" (saiu com a atividade sempre ligada)');
  await p.screenshot({ path: '.testshots/guild-games-boas-vindas.png' });
  const pw = await ctx.newPage(); await pw.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  await pw.goto(BASE); await pw.evaluate((t) => localStorage.lc_token = t, U.duda.tok); await pw.reload(); await pw.waitForSelector('#rail .rail-wrap, #app', { timeout: 8000 }).catch(() => null);
  await pw.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await pw.waitForSelector('.pg .pg-grid', { timeout: 6000 }).catch(() => null); await sleep(300);
  ps = await pgState(pw);
  ok(!ps.up && ps.cards === 4, 'PC (duda, status só para amigos): os 4 jogos e nenhum convite', ps);
  await pw.close(); await p.bringToFront();
  const pd = await ctx.newPage(); await pd.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await pd.goto(BASE); await pd.evaluate((t) => localStorage.lc_token = t, U.duda.tok); await pd.reload(); await pd.waitForSelector('#rail .rail-wrap, #app', { timeout: 8000 }).catch(() => null);
  await pd.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await pd.waitForSelector('.pg .pg-grid', { timeout: 6000 }).catch(() => null); await sleep(300);
  ps = await pgState(pd);
  ok(!ps.up && ps.cols === 3 && ps.coverW >= 80 && ps.wide, 'celular (duda, status só para amigos): sem convite, 3 capas por linha, sem rolar para o lado', ps);
  await pd.evaluate(() => document.querySelector('.pg')?.scrollIntoView()); await pd.screenshot({ path: '.testshots/guild-games-boas-vindas-celular.png' }); await pd.close(); await p.bringToFront(); // a aba de trás não tira print
  const dm = await call(U.beto.tok, 'POST', '/dms', { user_id: U.hugo.id });
  await call(U.beto.tok, 'POST', `/channels/${dm.id}/messages`, { content: `${BASE}/invite/${code}` });
  await p.evaluate((cid) => window.__lc.go('@me', cid), dm.id);
  ok(await p.waitForSelector('.invcard .ivgames .gg-game', { timeout: 6000 }).then(() => true, () => false), 'o cartão de convite no chat mostra os jogos');
  const card = await p.$('.invcard'); await card?.screenshot({ path: '.testshots/guild-games-invite.png' });
  for (const ws of live) ws.close();
} finally { await browser.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
