// Capas pelo IGDB (server/gameart.js), sem rede: a API do IGDB, a da Twitch e o download das imagens são falsos.
// Confere a escolha do jogo principal (Overwatch 2 → jogo pai, sem pacotes nem temporadas; LoL, Valorant, Fortnite e
// Diablo IV pelo nome exato), o cache no banco (achado e "não achei"), a fila sem chave, a reserva da Twitch, a troca
// manual (link do IGDB e imagem), a volta ao automático, que jogo da Steam só recebe a troca manual, que só o
// administrador troca e que a chave não vai para o banco nem para o registro.
// Uso: node scripts/igdb-capas-unit-test.mjs
// tempo-ci: 2
import { DatabaseSync } from 'node:sqlite';
import { pickGame, igdbRef, createGameArt, mountGameArt } from '../server/gameart.js';

let fails = 0;
const ok = (c, msg, extra) => { console.log((c ? 'ok   ' : 'FALHA') + ' ' + msg + (c || extra === undefined ? '' : ' ' + JSON.stringify(extra))); if (!c) fails++; };

// respostas reais da busca do IGDB (sonda de 09/12), resumidas
const OW2 = [
  { id: 1, name: 'Overwatch 2: Invasion Bundle', game_type: 13, parent_game: 125174, cover: { image_id: 'co84ii' } },
  { id: 2, name: 'Overwatch 2: Hero Collection', game_type: 13, parent_game: 125174, cover: { image_id: 'co6y2d' } },
  { id: 3, name: 'Overwatch 2: Season 15 - Honor & Glory', game_type: 7, parent_game: 125174, cover: { image_id: 'co9f5l' } }];
const OW = { id: 125174, name: 'Overwatch', game_type: 0, cover: { image_id: 'cod5so' }, artworks: [{ image_id: 'ar6a9' }] };
const SEARCH = {
  'Overwatch 2': OW2,
  'League of Legends': [{ id: 115, name: 'League of Legends', game_type: 0, cover: { image_id: 'coc99o' }, artworks: [{ image_id: 'ar6di' }], total_rating_count: 1036 },
    { id: 9, name: 'League of Legends: Wild Rift', game_type: 11, parent_game: 115, cover: { image_id: 'co1s08' } }],
  VALORANT: [{ id: 7, name: 'Grit & Valor: 1949', game_type: 0, cover: { image_id: 'co8b9y' } }, { id: 126459, name: 'Valorant', game_type: 0, cover: { image_id: 'cod8u8' }, artworks: [{ image_id: 'ar5iqp' }], total_rating_count: 526 }],
  Fortnite: [{ id: 5, name: 'Fortnite: May 2024 Fortnite Crew Pack', game_type: 13, parent_game: 1905 }, { id: 6, name: 'Fortnite', game_type: 11, parent_game: 1905, cover: { image_id: 'co5ztm' }, total_rating_count: 33 },
    { id: 1905, name: 'Fortnite', game_type: 0, cover: { image_id: 'codvcy' }, artworks: [{ image_id: 'ar6aet' }], total_rating_count: 1038 }],
  'Diablo IV': [{ id: 125165, name: 'Diablo IV', game_type: 0, cover: { image_id: 'co69sm' }, total_rating_count: 392 }, { id: 8, name: 'Diablo IV: Expansion Bundle', game_type: 3, version_parent: 125165 }],
  'Jogo Sem Capa': [{ id: 777, name: 'Jogo Sem Capa', game_type: 0 }],
};
const pick = (t) => { const r = pickGame(SEARCH[t], t); return r.game ? r.game.cover?.image_id : r.parent ? 'pai:' + r.parent : null; };
ok(pick('Overwatch 2') === 'pai:125174', 'Overwatch 2: só pacotes e temporadas → busca o jogo pai', pick('Overwatch 2'));
ok(pick('League of Legends') === 'coc99o', 'LoL: o jogo, não o Wild Rift');
ok(pick('VALORANT') === 'cod8u8', 'VALORANT: nome exato, não "Grit & Valor"');
ok(pick('Fortnite') === 'codvcy', 'Fortnite: o jogo principal, não o pacote nem o port');
ok(pick('Diablo IV') === 'co69sm', 'Diablo IV: sem o pacote da expansão');
ok(!pickGame([{ id: 1, name: 'Outro Jogo', game_type: 0 }], 'Meu Jogo').game, 'nome que não bate: nada (não chuta um jogo qualquer)');
ok(igdbRef('https://www.igdb.com/games/overwatch--1') === 'where slug = "overwatch--1";' && igdbRef('125174') === 'where id = 125174;' && igdbRef('igdb.com/games/x"; fields *') === null && igdbRef('https://outro.com/games/a') === null,
  'link do IGDB, id e lixo');

// ---- serviço com banco em memória e APIs falsas ----
const db = new DatabaseSync(':memory:'), get = (sql, ...a) => db.prepare(sql).get(...a), run = (sql, ...a) => db.prepare(sql).run(...a);
const env = { TWITCH_CLIENT_ID: 'idfalso123', TWITCH_CLIENT_SECRET: 'segredofalso456' };
const calls = [], logs = [];
const json = (v, status = 200) => ({ ok: status < 300, status, json: async () => v });
const fetchImpl = async (url, init = {}) => {
  calls.push(url);
  if (url.startsWith('https://id.twitch.tv/oauth2/token')) return json({ access_token: 'tok', expires_in: 3600 });
  if (init.headers?.Authorization !== 'Bearer tok' || init.headers?.['Client-ID'] !== 'idfalso123') return json({}, 401);
  if (url === 'https://api.igdb.com/v4/games') {
    const s = /search "([^"]+)"/.exec(init.body)?.[1], id = /where id = (\d+)/.exec(init.body)?.[1], slug = /where slug = "([^"]+)"/.exec(init.body)?.[1];
    if (s) return json(SEARCH[s] || []);
    if (id) return json(+id === 125174 ? [OW] : +id === 777 ? [SEARCH['Jogo Sem Capa'][0]] : []);
    if (slug) return json(slug === 'overwatch--1' ? [OW] : []);
  }
  if (url.startsWith('https://api.twitch.tv/helix/games?igdb_id=')) return json({ data: url.endsWith('=777') ? [{ box_art_url: 'https://static-cdn.jtvnw.net/ttv-boxart/9-{width}x{height}.jpg' }] : [] });
  return json({}, 404);
};
const downloads = [];
const download = async (link) => { downloads.push(link); if (link.includes('quebrada')) throw new Error('O link não é uma imagem'); return { url: '/files/' + Buffer.from(link).toString('hex').slice(-24) + '/capa.jpg' }; };
let clock = 1e12;
const svc = createGameArt({ db, get, run, env, fetchImpl, download, log: (m) => logs.push(m), now: () => clock });

const ow = await svc.forTitle('Overwatch 2');
ok(ow?.igdb_id === 125174 && ow.name === 'Overwatch' && ow.igdb && ow.cover && ow.art && downloads.some(d => d.endsWith('/t_cover_big_2x/cod5so.jpg')) && downloads.some(d => d.endsWith('/t_1080p/ar6a9.jpg')),
  'Overwatch 2: capa e arte do jogo pai, baixadas para uploads', ow);
const n0 = calls.length; const ow2 = await svc.forTitle('OVERWATCH™ 2');
ok(calls.length === n0 && ow2?.cover === ow.cover, 'mesmo jogo de novo (nome escrito diferente): vem do cache, sem pedir ao IGDB');
const lol = await svc.forTitle('League of Legends');
ok(lol?.igdb_id === 115 && downloads.some(d => d.endsWith('/coc99o.jpg')), 'LoL pela busca', lol);
ok((await svc.forTitle('Jogo Que Nao Existe')) === null, 'jogo que o IGDB não tem: nada');
const n1 = calls.length; await svc.forTitle('Jogo Que Nao Existe');
ok(calls.length === n1, '"não achei" fica guardado (não pergunta de novo na hora)');
clock += 8 * 864e5; await svc.forTitle('Jogo Que Nao Existe');
ok(calls.length > n1, 'depois de 7 dias, procura de novo');
const sem = await svc.forTitle('Jogo Sem Capa');
ok(sem?.cover && !sem.igdb && downloads.some(d => d.includes('ttv-boxart/9-600x800')), 'sem capa no IGDB: a da Twitch de reserva, sem marcar como IGDB', sem);
const n2 = calls.length;
ok((await svc.forTitle('Fortnite', { search: false })) === null && calls.length === n2, 'jogo da Steam (search=false): não busca');

// troca manual
await svc.setManual('Fortnite', { igdb: 'https://www.igdb.com/games/overwatch--1' }, 'admin1').then(() => null, e => e);
const man = await svc.forTitle('Fortnite', { search: false });
ok(man?.manual && man.igdb_id === 125174, 'troca manual por link do IGDB vale também para jogo da Steam', man);
const img = await svc.setManual('League of Legends', { image: 'https://exemplo.com/capa.png' }, 'admin1');
ok(img?.manual && !img.igdb && img.art === lol.art, 'troca manual por imagem: a capa nova, a arte do IGDB continua', img);
const bad1 = await svc.setManual('League of Legends', { image: 'https://exemplo.com/quebrada.html' }).then(() => null, e => e.message);
ok(/não é uma imagem/.test(bad1 || ''), 'imagem que não abre: erro claro', bad1);
const bad2 = await svc.setManual('League of Legends', { igdb: 'https://www.igdb.com/games/nao-existe' }).then(() => null, e => e.message);
ok(/não existe no IGDB/.test(bad2 || ''), 'jogo que não existe no IGDB: erro claro', bad2);
svc.reset('League of Legends');
const back = await svc.forTitle('League of Legends');
ok(back && !back.manual && back.igdb_id === 115, 'voltar ao automático: busca de novo', back);

// sem chave: nada é buscado, mas o que já está guardado continua valendo
const svc2 = createGameArt({ db, get, run, env: {}, fetchImpl: async (u) => { calls.push('SEM-CHAVE ' + u); return json({}, 500); }, download, log: () => {}, now: () => clock });
ok((await svc2.forTitle('Diablo IV')) === null && !calls.some(u => u.startsWith('SEM-CHAVE')), 'sem chave: não busca');
ok((await svc2.forTitle('Overwatch 2'))?.igdb_id === 125174, 'sem chave: o cache continua');

// a chave não vai para o banco nem para o registro
const dump = JSON.stringify(db.prepare('SELECT * FROM game_art').all()) + logs.join('\n');
ok(!dump.includes('segredofalso456') && !dump.includes('idfalso123'), 'chave fora do banco e do registro');

// rotas: só o administrador troca; a lista devolve um objeto por nome
const routes = {}, app = { get: (p, a, f) => (routes['GET ' + p] = f), put: (p, a, f) => (routes['PUT ' + p] = f), delete: (p, a, f) => (routes['DELETE ' + p] = f) };
mountGameArt(app, { auth: null, wrap: (f) => f, bad: (res, msg, code = 400) => res.status(code).json({ error: msg }), isAdmin: (u) => u === 'admin1', svc, waitMs: 2000 });
const call = async (k, req) => { const res = { code: 200, body: null, headers: {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set(k, v) { this.headers[k] = v; return this; } }; await routes[k]({ query: {}, body: {}, ...req }, res); return res; };
const g = await call('GET /api/game-art', { uid: 'u2', query: { titles: 'Overwatch 2|Jogo Que Nao Existe', steam: 'Fortnite' } });
ok(g.body['Overwatch 2']?.igdb_id === 125174 && g.body['Jogo Que Nao Existe'] === null && g.body.Fortnite?.manual, 'GET: capa por nome; jogo da Steam só com a troca manual', g.body);
ok((await call('PUT /api/game-art', { uid: 'u2', body: { title: 'Fortnite', image: 'https://exemplo.com/a.png' } })).code === 403, 'PUT: quem não é administrador recebe 403');
ok((await call('DELETE /api/game-art', { uid: 'u2', query: { title: 'Fortnite' } })).code === 403, 'DELETE: quem não é administrador recebe 403');
ok((await call('PUT /api/game-art', { uid: 'admin1', body: { title: 'Fortnite', image: 'https://exemplo.com/b.png' } })).body?.manual === true, 'PUT do administrador troca a capa');
ok(g.headers['Cache-Control'] === 'private, no-cache', 'GET sem cache no navegador (troca e volta ao automático valem na hora)', g.headers);
// limite por conta: só buscas novas contam; passou do limite, nada é buscado até a próxima hora
const routes2 = {}, app2 = { get: (p, a, f) => (routes2['GET ' + p] = f), put() {}, delete() {} };
mountGameArt(app2, { auth: null, wrap: (f) => f, bad: () => {}, isAdmin: () => false, svc, waitMs: 2000, perHour: 2, now: () => clock });
const get2 = async (uid, titles) => { const res = { body: null, set() { return this; }, json(b) { this.body = b; return this; } }; await routes2['GET /api/game-art']({ uid, query: { titles } }, res); return res.body; };
const n3 = calls.length; await get2('u9', 'Jogo A|Jogo B|Jogo C');
const searched = calls.slice(n3).filter(u => u === 'https://api.igdb.com/v4/games').length;
ok(searched === 2, 'limite por conta: 3 jogos novos, só 2 buscas', searched);
const n4 = calls.length; const again = await get2('u9', 'Overwatch 2');
ok(calls.length === n4 && again['Overwatch 2']?.igdb_id === 125174, 'o que já está no cache não conta no limite');
const n5 = calls.length; await get2('u10', 'Jogo C');
ok(calls.slice(n5).includes('https://api.igdb.com/v4/games'), 'outra conta tem o próprio limite');

console.log(fails ? `${fails} falha(s)` : 'tudo ok');
process.exit(fails ? 1 : 0);
