// Capas do catálogo de jogos fora da Steam (public/gamecatalog.js): ids das imagens do IGDB (capa em pé e arte deitada) e
// o id da Twitch de reserva. Sem rede: confere que LoL, Valorant, Fortnite, Diablo IV e Overwatch 2 são achados pelo nome e pelo
// executável, que cada id tem o formato do IGDB, que os endereços saem certos e que os jogos novos não roubam ids de outros.
// Uso: node scripts/capas-catalogo-unit-test.mjs
// tempo-ci: 1
import { KNOWN_GAMES, knownGame, igdbImg, twitchCover } from '../public/gamecatalog.js';

let fails = 0;
const ok = (c, msg, extra) => { console.log((c ? 'ok   ' : 'FALHA') + ' ' + msg + (c || extra === undefined ? '' : ' ' + JSON.stringify(extra))); if (!c) fails++; };

for (const [title, exe, key] of [['League of Legends', 'leagueclient', 'lol'], ['VALORANT', 'valorant-win64-shipping', 'valorant'],
  ['Fortnite', 'fortniteclient-win64-shipping', 'fortnite'], ['Diablo IV', 'diablo iv', 'diablo4'], ['Overwatch 2', 'overwatch', 'overwatch']]) {
  const byT = knownGame({ title }), byE = knownGame({ id: exe, title: 'janela qualquer' });
  ok(byT?.key === key && byE?.key === key, `${title}: achado pelo nome e pelo executável`, { byT: byT?.key, byE: byE?.key });
  ok(/^co[a-z0-9]+$/.test(byT?.igdb?.cover || ''), `${title}: tem capa do IGDB`, byT?.igdb);
}
const all = KNOWN_GAMES.filter(g => g.igdb);
ok(all.length >= 10, 'pelo menos 10 jogos do catálogo com capa do IGDB', all.length);
ok(all.every(g => /^co[a-z0-9]+$/.test(g.igdb.cover || '') && (!g.igdb.art || /^ar[a-z0-9]+$/.test(g.igdb.art))), 'ids do IGDB no formato co… (capa) e ar… (arte)');
ok(KNOWN_GAMES.filter(g => g.twitch).every(g => /^\d+$/.test(g.twitch)), 'ids da Twitch só com números');
ok(igdbImg('coc99o') === 'https://images.igdb.com/igdb/image/upload/t_cover_big_2x/coc99o.jpg' && igdbImg('ar6di', '1080p') === 'https://images.igdb.com/igdb/image/upload/t_1080p/ar6di.jpg' && igdbImg(null) === null,
  'endereço da imagem do IGDB (capa e arte)');
ok(twitchCover('21779') === 'https://static-cdn.jtvnw.net/ttv-boxart/21779-600x800.jpg' && twitchCover(undefined) === null, 'endereço da capa da Twitch');
// nenhum executável ou nome aparece em dois jogos (um jogo novo não pode tomar o lugar de outro)
const seen = new Map(), dup = [];
for (const g of KNOWN_GAMES) for (const k of [...g.ids.map(i => 'id:' + i), ...g.titles.map(t => 't:' + t)]) { if (seen.has(k) && seen.get(k) !== g.key) dup.push(k); seen.set(k, g.key); }
ok(!dup.length, 'nenhum executável ou nome repetido entre jogos', dup);
ok(new Set(KNOWN_GAMES.map(g => g.key)).size === KNOWN_GAMES.length, 'chaves do catálogo sem repetição');
// jogo da Steam continua com a arte da Steam (o catálogo não muda isso)
ok(knownGame({ title: 'Diablo IV' }).steam === '2344520', 'Diablo IV continua com o appid da Steam (capa da Steam primeiro)');

console.log(fails ? `${fails} falha(s)` : 'tudo ok');
process.exit(fails ? 1 : 0);
