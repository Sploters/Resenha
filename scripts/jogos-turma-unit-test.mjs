// "Jogos da turma" / "Jogam aqui", critério v1 (server/activity.js, guildScores e guildGames), sem servidor: banco de
// verdade (server/db.js) numa pasta temporária e relógio falso. Confere a conta da nota
//   contrib = r × [2 + min(√h, 2) + 0,5 × min(dj, 6)]
// com o limite de 4 h por dia, o mínimo de 20 min com o jogo aberto, só o que foi jogado depois de entrar no servidor
// (inclusive no dia da entrada), r = 0,5 para os dias 8 a 30, o mínimo de 2 pessoas, o desempate e a privacidade
// (partida invisível, jogo escondido, conta da Steam que não compartilha, quem não é membro).
// Uso: node scripts/jogos-turma-unit-test.mjs
// tempo-ci: 10
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'resenha-jturma-'));
process.env.DATA_DIR = DIR; process.env.DB_CHECK = 'off';
const { all, get, run, closeDb } = await import('../server/db.js');
const { createActivityService } = await import('../server/activity.js');

let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const T = Date.UTC(2026, 10, 20, 15, 0, 0), DAY = 864e5, H = 3600; // 12:00 em São Paulo
let nid = 0; const newId = () => String(1e6 + nid++);
const A = createActivityService({ all, get, run, newId, now: () => T, dispatch: () => { }, isOnline: () => false, getAdapter: () => null, listAdapters: () => [] });
const U = ['ana', 'beto', 'caio', 'dani', 'eva', 'fabi', 'gui', 'hugo', 'ivo'];
for (const u of U) run("INSERT INTO users(id,username,pass_hash,salt,created_at) VALUES(?,?,'x','x',0)", u, u);
run("INSERT INTO guilds(id,name,owner_id) VALUES('g1','Turma','ana')");
for (const u of U.filter(u => u !== 'hugo' && u !== 'ivo')) run("INSERT INTO members(guild_id,user_id,joined_at) VALUES('g1',?,?)", u, T - 60 * DAY);
const JOIN_IVO = T - 3 * DAY; run("INSERT INTO members(guild_id,user_id,joined_at) VALUES('g1','ivo',?)", JOIN_IVO); // entrou há 3 dias, ao meio-dia

// uma partida que terminou em `end`: secs em call, open com o jogo aberto; o resumo diário recebe o tempo em call no dia
// em que terminou (como o addDaily), menos a partida invisível
const match = (uid, end, gameId, title, secs, { open = secs, platform = 'pc', priv = false, steam = null } = {}) => {
  run('INSERT INTO activities(id,user_id,platform,kind,game_id,title,data,created_at) VALUES(?,?,?,?,?,?,?,?)', newId(), uid, platform, 'game_start', gameId, title, priv ? '{"priv":1}' : null, end - open * 1000);
  run('INSERT INTO activities(id,user_id,platform,kind,game_id,title,data,created_at) VALUES(?,?,?,?,?,?,?,?)', newId(), uid, platform, 'game_stop', gameId, title, JSON.stringify({ seconds: secs, open, ...(priv ? { priv: 1 } : {}), ...(steam ? { steam } : {}) }), end);
  if (!priv) run(`INSERT INTO activity_daily(day,user_id,platform,game_id,title,secs_call,sessions) VALUES(?,?,?,?,?,?,1)
    ON CONFLICT(day,user_id,platform,game_id) DO UPDATE SET secs_call=secs_call+excluded.secs_call, sessions=sessions+1`, A.dayKey(end), uid, platform, gameId, title, secs);
};
const ago = (d, hours = 0) => T - d * DAY + hours * H * 1000;

// Alfa: 2 pessoas, 1 h cada, juntas ontem → 1 × (2 + √1 + 0,5 × 1) = 3,5 cada → 7
match('ana', ago(1), 'alfa.exe', 'Alfa', H); match('beto', ago(1), 'alfa.exe', 'Alfa', H);
// Beta: caio 10 h num dia (conta 4 h) e dani 25 min no mesmo dia → 4,5 + (2 + √(25/60) + 0,5) = 7,65; horas 4,4
match('caio', ago(2), 'beta.exe', 'Beta', 10 * H); match('dani', ago(2), 'beta.exe', 'Beta', 25 * 60);
// Gama: eva e fabi há 20 e 15 dias (r = 0,5), dias diferentes (dj = 0) → 2 × 0,5 × (2 + √2) = 3,41; gui abriu 10 min ontem: não conta
match('eva', ago(20), 'gama.exe', 'Gama', 2 * H); match('fabi', ago(15), 'gama.exe', 'Gama', 2 * H); match('gui', ago(1), 'gama.exe', 'Gama', 600);
// Delta: ivo jogou há 10 dias, antes de entrar no servidor; só a ana conta → não aparece
match('ivo', ago(10), 'delta.exe', 'Delta', 3 * H); match('ana', ago(10), 'delta.exe', 'Delta', 3 * H);
// Épsilon: no dia em que entrou, ivo jogou 3 h antes de entrar e 1 h depois; beto 1 h no mesmo dia → 3,5 + 3,5 = 7
match('ivo', JOIN_IVO - 2 * H * 1000, 'eps.exe', 'Epsilon', 3 * H); match('ivo', JOIN_IVO + 2 * H * 1000, 'eps.exe', 'Epsilon', H); match('beto', JOIN_IVO + 3 * H * 1000, 'eps.exe', 'Epsilon', H);
// Mu: ana e beto juntos 8 dias seguidos, 1 h por dia → cada um no máximo 7 (2 + 2 + 0,5 × 6) → 14
for (let d = 1; d <= 8; d++) { match('ana', ago(d, -3), 'mu.exe', 'Mu', H); match('beto', ago(d, -3), 'mu.exe', 'Mu', H); }
// Abrir sem call: 30 min abertos e 0 em call contam como pessoa (passa dos 20 min), com 2 pontos (r = 1)
match('caio', ago(1), 'xi.exe', 'Xi', 0, { open: 30 * 60 }); match('dani', ago(1), 'xi.exe', 'Xi', 0, { open: 30 * 60 });
// Desempate: Pi e Rho com nota 6; Pi com 2 pessoas na semana, Rho com 4 pessoas só há 10+ dias
match('eva', ago(2), 'pi.exe', 'Pi', H); match('fabi', ago(3), 'pi.exe', 'Pi', H);
for (const [u, d] of [['ana', 10], ['beto', 11], ['caio', 12], ['dani', 13]]) match(u, ago(d), 'rho.exe', 'Rho', H);
// Privacidade: Zeta (beto jogou invisível), Eta (caio escondeu o jogo), Nu (Steam da fabi sem compartilhar), Omicron (hugo não é membro)
match('ana', ago(2), 'zeta.exe', 'Zeta', H); match('beto', ago(2), 'zeta.exe', 'Zeta', H, { priv: true });
match('caio', ago(2), 'eta.exe', 'Eta', H); match('dani', ago(2), 'eta.exe', 'Eta', H);
run("INSERT INTO game_prefs(user_id,platform,game_id,hidden) VALUES('caio','pc','eta.exe',1)");
for (const [u, v] of [['eva', 'friends'], ['fabi', 'off']]) run("INSERT INTO linked_accounts(user_id,platform,external_id,visibility) VALUES(?,'steam',?,?)", u, 'st-' + u, v);
match('eva', ago(2), '1091500', 'Nu', H, { platform: 'steam' }); match('fabi', ago(2), '1091500', 'Nu', H, { platform: 'steam' });
match('ana', ago(2), 'omi.exe', 'Omicron', H); match('hugo', ago(2), 'omi.exe', 'Omicron', H);
// Antigo: há 40 dias, fora da janela
match('ana', ago(40), 'velho.exe', 'Velho', H); match('beto', ago(40), 'velho.exe', 'Velho', H);
// Mesma partida vista pelo app do PC e pela Steam (eva compartilha a Steam): conta uma vez só, o maior por dia
// Ômega: eva 1 h no PC e a mesma 1 h na Steam, dani 1 h no PC → 3,5 + 3,5 = 7 (somando, eva teria h = 2)
match('eva', ago(1), 'omega.exe', 'Omega', H, { steam: '777' }); match('eva', ago(1), '777', 'Omega', H, { platform: 'steam' }); match('dani', ago(1), 'omega.exe', 'Omega', H, { steam: '777' });
// Kapa: gui 10 min no PC e os mesmos 10 min na Steam (vinculada e compartilhando) → não chega aos 20 min
run("INSERT INTO linked_accounts(user_id,platform,external_id,visibility) VALUES('gui','steam','st-gui','friends')");
match('gui', ago(1), 'kapa.exe', 'Kapa', 600, { steam: '888' }); match('gui', ago(1), '888', 'Kapa', 600, { platform: 'steam' }); match('ana', ago(1), 'kapa.exe', 'Kapa', H, { steam: '888' });
// Sigma: o mesmo appid com nomes diferentes (Steam "Sigma: Edition", PC "Sigma"): um jogo só, sem perder as horas → 7
match('eva', ago(2), '555', 'Sigma: Edition', H, { platform: 'steam' }); match('gui', ago(2), 'sigma.exe', 'Sigma', H, { steam: '555' });

const list = A.guildGames('g1', { limit: 30 }), by = (t) => list.find(x => x.game.title === t);
const sc = A.guildScores('g1'), pts = (t, u) => sc.find(x => x.game.title === t)?.people.find(p => p.uid === u);
const near = (a, b) => Math.abs(a - b) < 0.006;
ok(by('Alfa')?.score === 7 && by('Alfa').players === 2 && by('Alfa').week === 2, 'Alfa: 2 pessoas, 1 h juntas ontem → 3,5 cada, nota 7', by('Alfa'));
ok(near(by('Beta')?.score, 4.5 + 2 + Math.sqrt(25 / 60) + 0.5) && by('Beta').hours === 4.4, 'Beta: 10 h num dia contam 4 h (limite por dia); 25 min contam a raiz', by('Beta'));
ok(near(pts('Beta', 'caio')?.h, 4) && pts('Beta', 'caio').dj === 1 && pts('Beta', 'dani').dj === 1, 'dias juntos: os dois com 10 min ou mais no mesmo dia', [pts('Beta', 'caio'), pts('Beta', 'dani')]);
ok(near(by('Gama')?.score, 2 + Math.SQRT2) && by('Gama').players === 2 && by('Gama').week === 0, 'Gama: jogado só nos dias 8 a 30 vale a metade (r = 0,5); dias diferentes, dj = 0', by('Gama'));
ok(!pts('Gama', 'gui'), 'menos de 20 min com o jogo aberto: a pessoa não conta');
ok(!by('Delta') && !pts('Delta', 'ivo'), 'o que foi jogado antes de entrar no servidor não conta (Delta fica com 1 pessoa e some)');
ok(by('Epsilon')?.score === 7 && near(pts('Epsilon', 'ivo')?.h, 1), 'no dia da entrada, só conta o que veio depois de entrar (1 h, não 4 h)', pts('Epsilon', 'ivo'));
ok(by('Mu')?.score === 14 && pts('Mu', 'ana')?.pts === 7 && pts('Mu', 'ana').dj === 8, 'no máximo 7 pontos por pessoa (dias juntos contam até 6, horas até 2)', pts('Mu', 'ana'));
ok(by('Xi')?.score === 4 && by('Xi').hours === 0, 'jogo aberto sem call: conta a pessoa (20 min ou mais), sem horas', by('Xi'));
ok(by('Pi')?.score === 6 && by('Rho')?.score === 6 && list.indexOf(by('Pi')) < list.indexOf(by('Rho')), 'nota igual: mais pessoas nos últimos 7 dias vem antes', [by('Pi'), by('Rho')]);
ok(!by('Zeta'), 'partida jogada invisível não conta (Zeta fica com 1 pessoa)');
ok(!by('Eta'), 'jogo escondido por quem jogou não conta (Eta fica com 1 pessoa)');
ok(!by('Nu'), 'conta da Steam que não compartilha a atividade não conta (Nu fica com 1 pessoa)');
ok(!by('Omicron'), 'quem não é membro não conta (Omicron fica com 1 pessoa)');
ok(!by('Velho'), 'mais de 30 dias: fora');
ok(by('Omega')?.score === 7 && near(pts('Omega', 'eva')?.h, 1) && pts('Omega', 'eva').dj === 1, 'PC e Steam vendo a mesma partida: conta o maior do dia, não a soma', pts('Omega', 'eva'));
ok(!pts('Kapa', 'gui') && !by('Kapa'), '10 min no PC e os mesmos 10 min na Steam: não chega aos 20 min', pts('Kapa', 'gui'));
ok(list.filter(x => /sigma/i.test(x.game.title)).length === 1 && list.find(x => /sigma/i.test(x.game.title))?.score === 7 && near(pts(list.find(x => /sigma/i.test(x.game.title)).game.title, 'eva')?.h, 1), 'mesmo appid com nomes diferentes (Steam e PC): um jogo só, com as horas de todos', list.filter(x => /sigma/i.test(x.game.title)));
const order = list.map(x => x.game.title).filter(t => !/Omega|Sigma/.test(t));
ok(JSON.stringify(order) === JSON.stringify(['Mu', 'Beta', 'Alfa', 'Epsilon', 'Pi', 'Rho', 'Xi', 'Gama']), 'ordem pela nota (e desempates)', order);
ok(by('Mu').hot === false && by('Alfa').hot === false, 'chama só com 3 pessoas na semana (ou jogando agora)');
ok(A.guildGames('g1').length === 8 && A.guildGames('g1', { limit: 3 }).length === 3, 'limite da lista (8 por padrão)');
// a Steam da fabi passa a compartilhar: Nu aparece (depois de o guardado de 10 min vencer)
run("UPDATE linked_accounts SET visibility='friends' WHERE user_id='fabi'"); A._ggClear();
ok(A.guildGames('g1', { limit: 30 }).find(x => x.game.title === 'Nu')?.players === 2, 'a conta voltou a compartilhar: o jogo aparece');
// sugestões de jogos (minOpen 0, sinceJoin false): qualquer partida conta, como antes
const sug = A.guildGames('g1', { limit: 60, minPlayers: 1, minOpen: 0, sinceJoin: false }), sg = (t) => sug.find(x => x.game.title === t);
ok(sg('Gama')?.players === 3 && sg('Delta')?.players === 2, 'sugestões: sem o mínimo de 20 min e com o que foi jogado antes de entrar', [sg('Gama'), sg('Delta')]);
// "Jogos populares" (popularGames): só quem deixa todo mundo do servidor ver a atividade conta e aparece
const gl = A.guildGames('g1', { limit: 30 }), tit = (r) => r.games.map(x => x.game.title);
const pAll = A.popularGames('g1', { limit: 30, me: 'ana' });
ok(JSON.stringify(tit(pAll)) === JSON.stringify(gl.map(x => x.game.title)) && pAll.games.every((x, i) => x.members === gl[i].players), 'todos deixando ver: mesma lista, mesma ordem e mesmas contagens da lista do servidor', tit(pAll));
const sc2 = A.guildScores('g1'), rec = new Set(sc2.flatMap(x => x.people.filter(p => p.recent).map(p => p.uid)));
ok(pAll.week.members === rec.size && pAll.week.games === sc2.filter(x => x.people.some(p => p.recent)).length && pAll.week.users.length === 3, 'resumo dos 7 dias: pessoas e jogos com partida na semana, até 3 rostos', pAll.week);
ok(pAll.me?.shares === true && !pAll.me.why, 'quem tem partida do PC aparece na lista: sem o convite', pAll.me);
const pNo = A.popularGames('g1', { limit: 30, open: (u) => u !== 'beto', me: 'beto' }), pg = (t) => pNo.games.find(x => x.game.title === t);
ok(!pg('Alfa') && !pg('Mu') && !pg('Epsilon'), 'beto não deixa ver: os jogos que ele jogava com só mais 1 (Alfa, Mu, Epsilon) saem', tit(pNo));
ok(pg('Rho')?.members === 3 && pg('Beta')?.members === 2, 'beto não conta nas pessoas de cada jogo (Rho: 3, não 4)', pg('Rho'));
ok(!pNo.week.users.includes('beto') && pNo.week.members === rec.size - 1, 'beto não conta no resumo dos 7 dias e o rosto dele não aparece', pNo.week);
ok(!JSON.stringify({ g: pNo.games, w: pNo.week }).includes('beto'), 'beto não aparece em lugar nenhum da lista nem do resumo');
ok(pNo.me?.shares === false && pNo.me.why === 'privacy', 'beto recebe o convite, com o motivo: privacidade', pNo.me);
run("INSERT INTO users(id,username,pass_hash,salt,created_at) VALUES('zeca','zeca','x','x',0)"); run("INSERT INTO members(guild_id,user_id,joined_at) VALUES('g1','zeca',0)");
ok(JSON.stringify(A.popularGames('g1', { me: 'zeca' }).me) === JSON.stringify({ shares: false, why: 'none' }), 'sem conta vinculada nem partida do PC: convite para compartilhar');
ok(A.popularGames('g1', { me: 'gui' }).me?.shares === true, 'Steam vinculada compartilhando conta como compartilhar');
// servidor sem nenhum jogo com 2 pessoas: lista vazia (a página mostra o aviso)
run("INSERT INTO guilds(id,name,owner_id) VALUES('g2','Vazio','ana')"); run("INSERT INTO members(guild_id,user_id,joined_at) VALUES('g2','ana',0),('g2','gui',0)");
ok(A.guildGames('g2').length === 0, 'nenhum jogo chega ao mínimo: lista vazia');

closeDb?.(); try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
