// server/gamekey.js: o mesmo jogo com nome ou id diferente vira um grupo só (casos reais do resumo diário de 16/12/2026),
// e jogos diferentes num id genérico (emulador, "game") continuam separados. Falha se a lista tiver jogo repetido.
// Uso: node scripts/gamekey-unit-test.mjs
import { gameKey, genericId, groupGames } from '../server/gamekey.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };

const same = [
  ['DARK SOULS II: Scholar of the First Sin', 'DARK SOULS™ II: Scholar of the First Sin'],
  ['Tom Clancy’s The Division 2', "Tom Clancy's The Division 2"],
  ['Cyberpunk 2077', 'Cyberpunk 2077 (C) 2020 by CD Projekt RED'],
  ['The Sims 4', 'The Sims™ 4'],
  ['Warframe', 'warframe.x64'], ['Maneater', 'maneater-win64-shipping'], ['Destiny 2', 'Destiny 2 Launcher'],
  ['Minecraft', 'Minecraft.exe'], ['Minecraft', '  MINECRAFT  '], ['Stardew Valley', 'Stardew Valley v1.6.15'], ['Pokémon Nova', 'Pokemon Nova'],
];
for (const [a, b] of same) ok(gameKey(a) === gameKey(b), `mesmo jogo: "${a}" = "${b}"`, [gameKey(a), gameKey(b)]);
const diff = [['Far Cry 2', 'Far Cry 3'], ['Pokémon Nova', 'Pokémon Essentials'], ['Hollow Knight', 'Hollow Knight: Silksong'], ['Destiny 2', 'Destiny']];
for (const [a, b] of diff) ok(gameKey(a) !== gameKey(b), `jogos diferentes: "${a}" ≠ "${b}"`);
ok(genericId('pcsx2-qt') && genericId('game') && genericId('updater') && genericId('Ryujinx.exe') && !genericId('leagueclientux') && !genericId('1422450'), 'ids genéricos (emulador, "game", atualizador)');

// lista no formato do resumo diário (como vem do banco), com as repetições vistas em produção
const rows = [
  { platform: 'pc', game_id: 'deadlock', title: 'Deadlock' }, { platform: 'steam', game_id: '1422450', title: 'Deadlock' },
  { platform: 'pc', game_id: 'league of legends', title: 'League of Legends' }, { platform: 'pc', game_id: 'leagueclientux', title: 'League of Legends' },
  { platform: 'pc', game_id: 'destiny2', title: 'Destiny 2' }, { platform: 'pc', game_id: 'destiny2launcher', title: 'Destiny 2' }, { platform: 'steam', game_id: '1085660', title: 'Destiny 2' },
  { platform: 'pc', game_id: 'darksoulsii', title: 'DARK SOULS II: Scholar of the First Sin' }, { platform: 'steam', game_id: '335300', title: 'DARK SOULS™ II: Scholar of the First Sin' },
  { platform: 'pc', game_id: 'isaac-ng', title: 'The Binding of Isaac: Rebirth' }, { platform: 'pc', game_id: 'isaac-ng', title: 'Binding of Isaac: Repentance+' },
  { platform: 'pc', game_id: 'pagodasteam-win64-shipping', title: 'Pagoda' }, { platform: 'pc', game_id: 'pagodasteam-win64-shipping', title: 'Dead as Disco' },
  { platform: 'pc', game_id: 'launcher.exerf592db06.tmp', title: 'Warframe' }, { platform: 'pc', game_id: 'warframe.x64', title: 'Warframe' }, { platform: 'steam', game_id: '230410', title: 'Warframe' },
  // id genérico: jogos diferentes não se juntam
  { platform: 'pc', game_id: 'pcsx2-qt', title: 'Phantasy Star Universe' }, { platform: 'pc', game_id: 'pcsx2-qt', title: 'Sega Ages 2500 Series Vol.01' },
  { platform: 'pc', game_id: 'game', title: 'Pokémon Nova' }, { platform: 'pc', game_id: 'game', title: 'ayuurei' }, { platform: 'pc', game_id: 'pokemonnova', title: 'Pokemon Nova' },
];
const groups = groupGames(rows).map(g => g.map(i => rows[i].title));
ok(groups.length === 11, '21 linhas viram 11 jogos', groups);
const keys = groups.map(g => gameKey(g[0]));
ok(new Set(keys).size === keys.length, 'a lista final não repete jogo', keys);
const of = (t) => groups.find(g => g.includes(t));
ok(of('Deadlock').length === 2 && of('Destiny 2').length === 3 && of('Warframe').length === 3 && of('League of Legends').length === 2, 'PC × Steam e launcher × jogo juntos');
ok(of('Pagoda').includes('Dead as Disco') && of('The Binding of Isaac: Rebirth').includes('Binding of Isaac: Repentance+'), 'mesmo id com nomes diferentes junta');
ok(of('Phantasy Star Universe').length === 1 && of('ayuurei').length === 1 && of('Pokémon Nova').length === 2, 'id genérico não mistura jogos diferentes');
console.log(fails ? `\n${fails} FALHA(S)` : '\nGAMEKEY OK'); process.exit(fails ? 1 : 0);
