// Atividade social: memória do grupo ("Desde a última vez", "Nos últimos dias") e a fase de uso do painel. Usado por public/activity.js
import { api, S, channelById, guild, savePrefs } from './state.js';
import { knownGame } from './gamecatalog.js';
import { h, icon, avatar } from './util.js';
import { chName } from './chnames.js';
import { openNight, nightDay } from './nights.js';
import { sameGameAs, sameGame, gameIcon, titleEl, openGame } from './activityjogo.js';
import { openPosts, lfgMini } from './lfg.js';
import { WDN, uOf, myRoomId, enterRoom, ctx, clipsMod, feed, activityOf, gameKey, profAv, nameEl } from './activity.js';

// ---------------------------------------------------------------- memória do grupo: "Desde a última vez" e "Nos últimos dias"
// "Desde a última vez" (GET /activity/since, server/sessions.js): quem volta depois de 2 h ou mais vê, no topo do painel, as
// sessões de voz que aconteceram sem ela, os eventos marcados e o clipe mais visto, cada um com a ação (Entrar na sala, Ver
// evento, Ver clipe). Dispensar marca "vi até agora" no servidor (POST /activity/seen), o que vale em todos os aparelhos.
// Servidor antigo (sem a rota): nada aparece. Quem decide o que cada um vê (sala, quem aparece pelo nome) é o servidor.
const AWAY_MIN = 2 * 3600e3, AWAY_TTL = 60e3, RECENT_MAX = 5;
export let away = null, awayAt = 0, awayReq = null; // última resposta de /activity/since (null: nada a mostrar ou rota ausente)
// o painel pode ser montado de novo enquanto o pedido ainda está a caminho (a Home se redesenha ao abrir): quem chega
// nesse meio-tempo espera o MESMO pedido, em vez de desenhar sem a resposta e perdê-la
export const clearAway = () => { away = null; awayAt = 0; awayReq = null; }; // sair da conta (public/activity.js clearActivities)
export function loadSince() {
  if (awayReq) return awayReq;
  if (Date.now() - awayAt < AWAY_TTL) return Promise.resolve(); // trocar de aba no início não repete o pedido a cada vez
  awayAt = Date.now();
  return (awayReq = api('GET', '/activity/since').then((r) => {
    for (const u of r?.users || []) if (!S.users.has(u.id)) S.users.set(u.id, u);
    away = r && Array.isArray(r.items) ? r : null;
  }, () => { away = null; }).finally(() => { awayReq = null; })); // 404 (servidor ainda sem a memória) ou fora do ar: sem faixa e sem aviso
}
function dismissSince() {
  away = null; awayAt = Date.now(); S.redrawFeed?.();
  api('POST', '/activity/seen').catch(() => { }); // se falhar, a faixa volta numa próxima abertura, sem incomodar agora
}
// dias de calendário entre t e hoje (positivo = passado): "hoje", "ontem", "sexta"…
const dayDiff = (t) => { const a = new Date(t), b = new Date(); a.setHours(0, 0, 0, 0); b.setHours(0, 0, 0, 0); return Math.round((b - a) / 864e5); };
const dayWord = (t) => { const d = dayDiff(t); return d === 0 ? 'hoje' : d === 1 ? 'ontem' : d === -1 ? 'amanhã' : Math.abs(d) < 7 ? WDN[new Date(t).getDay()] : new Date(t).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace('.', ''); };
const daysAgo = (t) => { const d = dayDiff(t); return d <= 0 ? 'hoje' : d === 1 ? 'ontem' : `há ${d} dias`; };
const hourWord = (t) => { const d = new Date(t), m = d.getMinutes(); return d.getHours() + 'h' + (m ? String(m).padStart(2, '0') : ''); };
const hm2 = (s) => { const m = Math.max(1, Math.round(s / 60)); if (m < 60) return m + ' min'; const hh = Math.floor(m / 60), mm = m % 60; return hh + 'h' + (mm ? String(mm).padStart(2, '0') : ''); };
const awayWord = (ms) => { const hh = Math.floor(ms / 3600e3); return hh < 24 ? `há ${hh} h` : `há ${Math.floor(hh / 24)} ${hh < 48 ? 'dia' : 'dias'}`; };
const shortTitle = (t) => knownGame({ title: t })?.title || t;
// "Ana, Beto e +1": até dois nomes; o resto (e quem o servidor não deixa você ver pelo nome) vira "+N"
function whoLine(ids, hidden) {
  const names = ids.map(id => (id === S.me.id ? 'Você' : uOf(id).display_name)), extra = Math.max(0, names.length - 2) + (hidden || 0);
  if (!names.length) return `${hidden || 2} pessoas`;
  if (names.length === 3 && !hidden) return `${names[0]}, ${names[1]} e ${names[2]}`;
  const two = names.slice(0, 2);
  return extra ? `${two.join(', ')} e +${extra}` : two.join(' e ');
}
const sinceRow = (kind, ic, main, sub, btn) => h('div.an-si.' + kind, { 'data-kind': kind },
  h('span.an-siic', ic), h('div.an-sit', h('span.an-simain', ...[main].flat(2).filter(Boolean)), sub && h('small.an-sisub', ...[sub].flat().filter(Boolean)), btn || null));
function sessionItem(it) {
  const games = (it.games || []).filter(g => g?.title).slice(0, 2).map(g => shortTitle(g.title)), mem = it.members || [];
  const ch = it.channel_exists ? channelById(it.channel_id) : null, g = ch && guild(ch.guild_id);
  const join = ch && g && myRoomId() !== ch.id && h('button.btn.green.join.sm', { title: `Entrar em ${chName(ch)} (${g.name})`, onclick: (e) => { e.stopPropagation(); enterRoom({ ch, g }); } }, icon('voice', 14), 'Entrar na sala');
  return sinceRow('sess', icon('voice', 16),
    [h('b', whoLine(mem, it.hidden)), ` ficaram ${hm2(it.secs || 0)} na ${it.channel_name || 'sala'}`, games.length > 0 && [' jogando ', h('b', games.join(' e '))], it.clips > 0 && ` · ${it.clips} ${it.clips === 1 ? 'clipe' : 'clipes'}`],
    [mem.length > 0 && h('span.an-faces', ...mem.slice(0, 4).map(id => avatar(uOf(id), 16, { status: false }))), h('span', [`${dayWord(it.ended_at)} ${hourWord(it.ended_at)}`, it.guild_name].filter(Boolean).join(' · '))],
    h('span.an-sibtns', join || null, h('button.btn.grey.sm', { onclick: (e) => { e.stopPropagation(); openNight(it.id); } }, 'Ver a noite')));
}
function eventItem(it) {
  const g = guild(it.guild_id);
  return sinceRow('ev', icon('calendar', 16),
    [`Evento ${dayWord(it.starts_at)} ${hourWord(it.starts_at)}: `, h('b', it.title || 'Evento')],
    h('span', [it.game && shortTitle(it.game), it.guild_name].filter(Boolean).join(' · ')),
    g && h('button.btn.grey.sm', { onclick: (e) => { e.stopPropagation(); ctx.go(g.id, 'events'); } }, icon('calendar', 14), 'Ver evento'));
}
function clipItem(it, first) {
  const u = uOf(it.author_id);
  return sinceRow('clip', icon('clip', 16),
    [first ? 'Clipe mais visto: ' : 'Também bombou: ', h('b', it.title || 'Clipe')],
    h('span', [`de ${it.author_id === S.me.id ? 'você' : u.display_name}`, it.views > 0 && `${it.views} ${it.views === 1 ? 'visualização' : 'visualizações'}`].filter(Boolean).join(' · ')),
    h('button.btn.grey.sm', { onclick: (e) => { e.stopPropagation(); clipsMod.call('openClip', it.id); } }, icon('play', 14), 'Ver clipe'));
}
function nightItem(it) {
  const games = (it.games || []).filter(g => g?.title).slice(0, 2).map(g => shortTitle(g.title)), others = (it.members || []).filter(id => id !== S.me.id);
  return sinceRow('night', icon('moon', 16),
    [h('b', `A Noite ${nightDay(it.ended_at)}`), ' está pronta: ', it.title || ''],
    [others.length > 0 && h('span.an-faces', ...others.slice(0, 4).map(id => avatar(uOf(id), 16, { status: false }))), h('span', [others.length ? `com ${whoLine(others, it.hidden)}` : '', games.length ? games.join(' e ') : '', it.clips ? `${it.clips} ${it.clips === 1 ? 'clipe' : 'clipes'}` : '', it.gg ? `${it.gg} GG` : ''].filter(Boolean).join(' · '))],
    h('button.btn.green.sm', { onclick: (e) => { e.stopPropagation(); openNight(it.id); } }, icon('moon', 14), 'Ver a noite'));
}
export function sinceStrip() {
  const d = away; if (!d?.items?.length || !(d.away_ms >= AWAY_MIN)) return null;
  let clips = 0;
  const rows = d.items.slice(0, 6).map(it => (it.type === 'night' ? nightItem(it) : it.type === 'session' ? sessionItem(it) : it.type === 'event' ? eventItem(it) : it.type === 'clip' ? clipItem(it, clips++ === 0) : null)).filter(Boolean);
  if (!rows.length) return null;
  return h('section.an-since', { 'aria-label': 'Desde a última vez' },
    h('div.an-sinceh', h('b', 'Desde a última vez'), h('small', `você saiu ${awayWord(d.away_ms)}`),
      h('button.ibtn.an-sincex', { title: 'Dispensar (marca como visto em todos os aparelhos)', 'aria-label': 'Dispensar', onclick: dismissSince }, icon('x', 16))),
    ...rows);
}
// "Nos últimos dias": o feed.events (jogos que os amigos fecharam nos últimos 7 dias), uma linha por pessoa com os jogos dela
// (somando o tempo de cada jogo). Quem está jogando o mesmo jogo agora já aparece em "Jogando" e aquele jogo não se repete aqui.
export function recentGames() {
  const people = new Map();
  for (const ev of feed?.events || []) {
    if (ev.kind !== 'game_stop' || ev.user_id === S.me.id || !ev.game?.title) continue;
    const a = { platform: ev.platform, game: ev.game }, cur = activityOf(ev.user_id);
    if (cur && sameGameAs(cur, a)) continue;
    let p = people.get(ev.user_id); if (!p) people.set(ev.user_id, p = { uid: ev.user_id, games: new Map(), secs: 0, at: 0 });
    const k = gameKey(a);
    let x = p.games.get(k); if (!x) p.games.set(k, x = { a, secs: 0, at: 0 });
    x.secs += ev.seconds || 0; x.at = Math.max(x.at, ev.at || 0);
    p.secs += ev.seconds || 0; p.at = Math.max(p.at, ev.at || 0);
  }
  const list = [...people.values()].sort((p, q) => q.at - p.at).slice(0, RECENT_MAX);
  for (const p of list) {
    // o jogo em que a pessoa ficou mais tempo primeiro; empate: o mais recente
    p.games = [...p.games.values()].sort((x, y) => y.secs - x.secs || y.at - x.at);
    // ícone do jogo: a retrospectiva da semana guarda o do programa e o número na Steam (o evento só traz id e nome)
    for (const x of p.games) {
      const w = (feed.week?.played || []).find(q => q.user_id === p.uid && sameGame({ ...q.game, platform: q.platform }, x.a));
      if (w) x.a = { platform: x.a.platform, game: { ...x.a.game, icon: w.game.icon, steam: w.game.steam } };
    }
  }
  return list;
}
const RECENT_CHIPS = 3;
export const recentRow = (p) => {
  const u = uOf(p.uid), top = p.games[0].a, more = p.games.length > 1;
  const sub = more ? h('small.an-sub', h('span', `Jogou ${p.games.length} jogos`, p.secs >= 60 ? ' · ' + hm2(p.secs) + ' no total' : ''))
    : h('small.an-sub', gameIcon(top, 14), h('span', 'Jogou ', titleEl(top), [p.secs >= 60 && hm2(p.secs), daysAgo(p.at)].filter(Boolean).map(t => ' · ' + t).join('')));
  const chip = (x) => h('button.an-pgame', { type: 'button', title: `Sobre ${x.a.game.title}` + (x.secs >= 60 ? ` · ${hm2(x.secs)}` : '') + ` · ${daysAgo(x.at)}`, onclick: openGame(x.a) },
    gameIcon(x.a, 16), h('span.an-pgt', x.a.game.title), x.secs >= 60 && h('span.an-pgs', hm2(x.secs)));
  return h('div.an-row.an-past' + (more ? '.multi' : ''), { 'data-uid': p.uid, 'data-secs': String(p.secs), title: more ? null : `Sobre ${top.game.title}`, onclick: openGame(top), oncontextmenu: (e) => ctx.userMenu(e, p.uid) },
    profAv(u, 32),
    h('div.an-who', h('div.an-pname', nameEl(u), more && h('small.an-when', daysAgo(p.at))), sub,
      more && h('div.an-pgames', p.games.slice(0, RECENT_CHIPS).map(chip), p.games.length > RECENT_CHIPS && h('span.an-pmore', { title: p.games.slice(RECENT_CHIPS).map(x => x.a.game.title).join(', ') }, '+' + (p.games.length - RECENT_CHIPS)))));
};

// painel inteiro. Topo, em destaque: o que os amigos estão fazendo AGORA (jogando, em chamada, online). Embaixo: os destaques.
// "Procurando grupo": anúncios abertos de amigos e de quem divide servidor com você (Procurar jogadores), amigos primeiro,
// com Entrar direto; "Ver todos" abre o mural
export function lfgSection() {
  const fr = (p) => S.rels.get(p.author.id)?.type === 1;
  const ads = openPosts().sort((a, b) => fr(b) - fr(a));
  if (!ads.length) return '';
  return h('section.an-lfg', h('div.an-cap', `Procurando grupo — ${ads.length}`, ads.length > 3 && h('button.an-capbtn', { type: 'button', onclick: () => ctx.go('@me', 'lfg') }, 'Ver todos')), ...ads.slice(0, 3).map(lfgMini));
}
// ---------------------------------------------------------------- fase de uso: o painel se adapta a quem está chegando
// Quem acabou de criar a conta (ou quase não tem amigos/servidores) vê os "Primeiros passos", uma explicação curta em cada
// seção e o que ajuda a se enturmar primeiro (destaques da semana, gente dos servidores). Quem já usa há tempo vê o painel
// enxuto: o que pede resposta, o que perdeu e quem está jogando agora; nada de explicação. Conta: idade da conta, amigos,
// servidores e o quanto a pessoa fala e entra em chamada nos servidores (últimos 14 dias, GET /activity/feed → me).
// A pessoa pode fixar a fase no ⋯ do painel (S.prefs.anStage); a ordem que ela arrastou continua valendo em qualquer fase.
export const STAGES = { novo: 'Começando agora', chegando: 'Pegando o jeito', veterano: 'Já conheço tudo' };
export const STAGE_HINT = { novo: 'Primeiros passos e explicações em cada parte', chegando: 'Atalhos para jogar e conhecer a turma', veterano: 'Só o que está rolando e o que você perdeu' };
export const AN_STAGE_ORDER = {
  // "Desde a última vez" só aparece depois de 2 h fora e some ao dispensar: fica no alto em qualquer fase
  novo: ['forme', 'since', 'start', 'now', 'play', 'servers', 'week', 'lfg', 'recent'],
  chegando: ['forme', 'since', 'start', 'now', 'play', 'lfg', 'servers', 'week', 'recent'],
  veterano: ['forme', 'since', 'now', 'play', 'lfg', 'recent', 'servers', 'week', 'start'],
};
export function usageStats() {
  const m = feed?.me, friends = [...S.rels.values()].filter(r => r.type === 1).length;
  return { friends, guilds: S.guilds.size, age: S.me?.created_at ? (Date.now() - S.me.created_at) / 864e5 : 365,
    msgs14: m?.msgs14 || 0, calls14: m?.calls14 || 0, msgsAny: !!m?.msgs_any, callsAny: !!m?.calls_any, known: !!m };
}
// pontos de uso: amigos (3+, 10+), servidor, conversa (30+ mensagens em 14 dias), chamadas (3+ em 14 dias), conta de 30+ dias
function autoStage(x) {
  const pts = (x.friends >= 3) + (x.friends >= 10) + (x.guilds >= 1) + (x.msgs14 >= 30) + (x.calls14 >= 3) + (x.age >= 30);
  if (x.age < 3 && pts < 4) return 'novo'; // conta de poucos dias: ainda está conhecendo, mesmo que já tenha amigos
  return pts <= 1 ? 'novo' : pts <= 3 ? 'chegando' : 'veterano';
}
// antes do feed chegar faltam mensagens e chamadas: usa a última fase calculada (não pula de "novo" para "veterano" na tela)
let stageMemo = null;
export function anStageAuto() {
  const x = usageStats();
  if (!x.known) { if (!stageMemo) try { stageMemo = localStorage.getItem('lc_anstage'); } catch { /* sem armazenamento */ } return STAGES[stageMemo] ? stageMemo : autoStage(x); }
  const s = autoStage(x);
  if (s !== stageMemo) { stageMemo = s; try { localStorage.setItem('lc_anstage', s); } catch { /* sem armazenamento */ } }
  return s;
}
export const anStage = () => (STAGES[S.prefs.anStage] ? S.prefs.anStage : anStageAuto());
// explicação curta embaixo do título de cada seção (só para quem está começando)
export const AN_HINT = {
  forme: 'Pedidos de amizade e convites para entrar numa chamada.', now: 'Seus amigos jogando, em chamada ou online. Clique em alguém para conversar.',
  play: 'Chame a turma para jogar agora ou mais tarde. Quem topar entra no grupo.', lfg: 'Gente procurando grupo para jogar. Dá para entrar direto.',
  servers: 'Quem está jogando ou em chamada nos seus servidores. Bom jeito de achar amigos novos.', since: 'O que rolou enquanto você estava fora.',
  recent: 'O que seus amigos jogaram nos últimos dias.', week: 'Os jogos e clipes que a galera mais curtiu nos últimos 7 dias.',
};

// "Primeiros passos": lista do que faz o Resenha valer a pena, marcada pelo que a pessoa já fez de verdade (não por clique)
function startSteps(x) {
  const out = (S.rels && [...S.rels.values()].some(r => r.type === 4));
  const firstGuild = [...S.guilds.values()][0];
  const playOn = !!S.integrations?.some(i => i.account) || !!window.lcDesktop?.detectGame;
  const me = S.me || {};
  return [
    { k: 'friend', t: 'Adicione um amigo', d: 'Pelo nome de usuário. Quando ele aceitar, aparece aqui o que ele está fazendo.', done: x.friends > 0, wait: !x.friends && out && 'Pedido enviado, esperando a resposta',
      btn: 'Adicionar amigo', ic: 'plus', fn: () => { S.view.tab = 'add'; ctx.go('@me'); } },
    { k: 'guild', t: 'Entre num servidor', d: 'Crie o da sua turma ou entre com um convite.', done: x.guilds > 0, btn: 'Adicionar servidor', ic: 'grid', fn: () => import('./rail.js').then(m => m.addServerModal()) },
    { k: 'talk', t: 'Mande a primeira mensagem', d: 'Diga um oi num canal do servidor ou para um amigo.', done: x.msgsAny, btn: firstGuild ? 'Ir para o servidor' : null, ic: 'dm', fn: () => firstGuild && ctx.go(firstGuild.id) },
    { k: 'call', t: 'Entre numa chamada de voz', d: 'As salas de voz ficam na lista de canais do servidor. É só clicar para entrar.', done: x.callsAny, btn: firstGuild ? 'Ver as salas' : null, ic: 'voice', fn: () => firstGuild && ctx.go(firstGuild.id) },
    { k: 'game', t: 'Mostre o que você joga', d: 'Vincule a Steam ou use o app para PC: a turma vê seu jogo e chama você.', done: playOn, btn: 'Mostrar meu jogo', ic: 'gamepad', fn: () => ctx.openSettings('connections') },
    { k: 'profile', t: 'Deixe o perfil com a sua cara', d: 'Uma bio, um banner ou pronomes ajudam a turma a te reconhecer.', done: !!(me.bio || me.banner || me.pronouns || me.custom_status), btn: 'Editar perfil', ic: 'sparkle', fn: () => ctx.openSettings('profile') },
  ];
}
export function startSection(stage, redraw) {
  if (S.prefs.anStartOff || stage === 'veterano') return null;
  const x = usageStats(), steps = startSteps(x), done = steps.filter(s => s.done).length;
  if (done === steps.length) return null;
  const next = steps.find(s => !s.done && !s.wait) || steps.find(s => !s.done);
  const row = (s) => h('div.an-step' + (s.done ? '.done' : '') + (s === next ? '.next' : ''), { 'data-step': s.k },
    h('span.an-stepck', { 'aria-hidden': 'true' }, s.done ? icon('check', 14) : null),
    h('div.an-steptx', h('b', s.t), s === next && h('small', s.wait || s.d), s !== next && !s.done && s.wait && h('small', s.wait)),
    s === next && !s.done && s.btn && h('button.btn.sm', { type: 'button', onclick: (e) => { e.stopPropagation(); s.fn(); } }, icon(s.ic, 14), s.btn));
  return h('section.an-start', { 'aria-label': 'Primeiros passos' },
    h('div.an-starth', h('div', h('b', done ? `${done} de ${steps.length} feitos` : 'Comece por aqui'), h('small', done ? 'Continue de onde parou.' : 'O básico para aproveitar o Resenha com a sua turma.')),
      h('button.btn.link.sm', { type: 'button', title: 'Esconder os primeiros passos (volta pelo ⋯ do painel)', onclick: () => { S.prefs.anStartOff = true; savePrefs(); redraw(); } }, 'Já sei usar')),
    h('div.an-startbar', { role: 'progressbar', 'aria-label': 'Primeiros passos', 'aria-valuemin': 0, 'aria-valuemax': steps.length, 'aria-valuenow': done }, h('i', { style: { width: Math.round(done / steps.length * 100) + '%' } })),
    // o próximo passo vem primeiro; os feitos vão para o fim (riscados)
    ...[next, ...steps.filter(s => s !== next && !s.done), ...steps.filter(s => s.done)].map(row));
}
// painel sem nada para mostrar: em vez de "tudo quieto", o caminho certo para cada um
export function emptyNow(stage, x) {
  // com os Primeiros passos na tela, o "Adicione um amigo" já está lá em cima, e o subtítulo da seção já diz o que aparece aqui
  if (!x.friends && !S.prefs.anStartOff && stage !== 'veterano') return null;
  if (!x.friends) return h('div.an-guide', icon('users', 28), h('b', 'Aqui aparece a sua turma'),
    h('p', 'Quando você tiver amigos no Resenha, aparece aqui quem está jogando, em chamada ou online, com atalho para entrar junto.'),
    h('div.act-btns', h('button.btn.sm', { type: 'button', onclick: () => { S.view.tab = 'add'; ctx.go('@me'); } }, icon('plus', 14), 'Adicionar amigo'),
      !x.guilds && h('button.btn.grey.sm', { type: 'button', onclick: () => import('./rail.js').then(m => m.addServerModal()) }, icon('grid', 14), 'Entrar num servidor')));
  return h('div.an-empty', h('b', 'Tudo quieto por aqui…'), h('p', stage === 'veterano' ? 'Ninguém jogando nem em chamada agora.' : 'Quando seus amigos jogarem, entrarem numa chamada ou ficarem online, eles aparecem aqui.'),
    !S.integrations?.some(i => i.account) && !window.lcDesktop?.detectGame && h('button.btn.sm', { onclick: () => ctx.openSettings('connections') }, 'Mostrar o que eu jogo'));
}
