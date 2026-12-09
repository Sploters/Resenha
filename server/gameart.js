// Capas de jogos fora da Steam pela API do IGDB (api.igdb.com/v4), com cache no banco e troca manual pelo administrador.
//
// Chave: o app da Twitch (TWITCH_CLIENT_ID e TWITCH_CLIENT_SECRET, só nas variáveis do servidor: ~/resenha-igdb.env, ver
// deploy/servidor.sh). O servidor troca os dois por um token de app ("client credentials"), que vale para o IGDB e para a
// Twitch. Sem a chave, nada é buscado: a página usa o catálogo (public/gamecatalog.js) e o que já estiver no cache.
//
// Busca: pelo nome do jogo, só o jogo principal (game_type 0 = jogo, 4 = expansão independente, 8 = remake, 9 = remaster,
// 10 = jogo expandido, 11 = port; sem edições, pacotes, temporadas nem DLC). Nome exato primeiro; sem ele, quando a busca só
// acha pacotes e temporadas de um jogo (ex.: "Overwatch 2" → "Overwatch 2: Invasion Bundle"), vale o jogo pai.
// Imagens: capa em pé (t_cover_big_2x, 528×748) e arte deitada (t_1080p, 1920×1080), baixadas uma vez para uploads/ pelo
// mesmo caminho das capas de eventos (server/eventart.js): quem vê a página não fala com o IGDB (nem passa o IP para ele).
// Sem capa no IGDB, a da Twitch (box art 600×800) de reserva. Guardado em game_art: o id do IGDB, as duas imagens e de onde
// veio a capa; achado vale 30 dias, "não achei" 7 dias. O IGDB aceita 4 pedidos por segundo: uma fila espaça os pedidos.
//
// Troca manual (administrador da instalação): um link do jogo no IGDB (igdb.com/games/<slug>), o id do IGDB ou o link de uma
// imagem (ou de uma página com imagem de capa). A troca vale também para jogo da Steam e fica até voltar ao automático.
import { createArt } from './eventart.js';
import { normTitle } from '../public/gamecatalog.js';

const MAIN_TYPES = new Set([0, 4, 8, 9, 10, 11]);
const FIELDS = 'fields name,slug,game_type,version_parent,parent_game,cover.image_id,artworks.image_id,total_rating_count;';
export const igdbUrl = (id, size) => `https://images.igdb.com/igdb/image/upload/t_${size}/${id}.jpg`;
const FRESH = 30 * 864e5, MISS = 7 * 864e5, GAP = 260; // GAP: ~4 pedidos por segundo

// lista da busca do IGDB + nome procurado -> { game } (o jogo certo), { parent: id } (buscar o jogo pai) ou {} (nada)
export function pickGame(list, title) {
  const n = normTitle(title), main = (list || []).filter(g => MAIN_TYPES.has(g.game_type ?? 0) && !g.version_parent);
  const best = (xs) => [...xs].sort((a, b) => (b.total_rating_count || 0) - (a.total_rating_count || 0))[0];
  const exact = main.filter(g => normTitle(g.name) === n);
  if (exact.length) return { game: best(exact) };
  // só pacotes, temporadas e edições com o nome procurado: o jogo pai que aparece mais vezes
  const count = new Map();
  for (const g of list || []) { const p = g.parent_game || g.version_parent; if (p && normTitle(g.name).startsWith(n)) count.set(p, (count.get(p) || 0) + 1); }
  if (count.size) return { parent: [...count].sort((a, b) => b[1] - a[1])[0][0] };
  return {};
}

// ref do administrador -> consulta do IGDB (id ou slug) ou null
export function igdbRef(ref) {
  const s = String(ref || '').trim();
  if (/^\d{1,9}$/.test(s)) return `where id = ${+s};`;
  const m = /^(?:https?:\/\/)?(?:www\.)?igdb\.com\/games\/([a-z0-9-]{1,120})\/?(?:[?#].*)?$/i.exec(s);
  return m ? `where slug = "${m[1].toLowerCase()}";` : null;
}

function createIgdb({ id, secret, fetchImpl, now }) {
  let tok = null, exp = 0, last = 0, queue = Promise.resolve();
  async function token() {
    if (tok && now() < exp - 60e3) return tok;
    const r = await fetchImpl(`https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(id)}&client_secret=${encodeURIComponent(secret)}&grant_type=client_credentials`, { method: 'POST' });
    if (!r.ok) throw new Error('token da Twitch: HTTP ' + r.status);
    const j = await r.json(); tok = j.access_token; exp = now() + (+j.expires_in || 3600) * 1000;
    return tok;
  }
  const slot = () => (queue = queue.then(() => new Promise(r => { const w = Math.max(0, last + GAP - Date.now()); setTimeout(() => { last = Date.now(); r(); }, w); })));
  async function req(url, init = {}, again = true) {
    await slot();
    const r = await fetchImpl(url, { ...init, headers: { ...(init.headers || {}), 'Client-ID': id, Authorization: 'Bearer ' + await token() } });
    if (r.status === 401 && again) { tok = null; return req(url, init, false); } // token vencido antes da hora
    if (!r.ok) throw new Error(new URL(url).host + ': HTTP ' + r.status);
    return r.json();
  }
  return {
    games: (q) => req('https://api.igdb.com/v4/games', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: q }),
    twitchBox: async (igdbId) => (await req(`https://api.twitch.tv/helix/games?igdb_id=${+igdbId}`)).data?.[0]?.box_art_url?.replace('{width}x{height}', '600x800') || null,
  };
}

export function createGameArt({ db, get, run, uploadDir, env = process.env, fetchImpl = (...a) => fetch(...a), download, log = console.log, now = Date.now }) {
  db.exec(`CREATE TABLE IF NOT EXISTS game_art(key TEXT PRIMARY KEY, title TEXT NOT NULL, igdb_id INTEGER, igdb_name TEXT, cover TEXT, cover_src TEXT,
    art TEXT, manual INTEGER NOT NULL DEFAULT 0, set_by TEXT, miss INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)`);
  const on = () => !!(env.TWITCH_CLIENT_ID && env.TWITCH_CLIENT_SECRET);
  let api = null;
  const igdb = () => api || (api = createIgdb({ id: env.TWITCH_CLIENT_ID, secret: env.TWITCH_CLIENT_SECRET, fetchImpl, now }));
  const dl = download || createArt({ uploadDir, log });
  const keep = async (link) => link ? (await dl(link).catch(e => { log('[capas] ' + link + ': ' + e.message); return null; }))?.url || null : null;
  const row = (key) => get('SELECT * FROM game_art WHERE key=?', key);
  const pub = (r) => r && !r.miss && (r.cover || r.art) ? { cover: r.cover || null, art: r.art || null, igdb: r.cover_src === 'igdb' || (!r.cover && !!r.art && !!r.igdb_id), igdb_id: r.igdb_id || null, name: r.igdb_name || null, manual: !!r.manual } : null;
  const save = (key, title, v) => run(`INSERT INTO game_art(key,title,igdb_id,igdb_name,cover,cover_src,art,manual,set_by,miss,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(key) DO UPDATE SET title=excluded.title, igdb_id=excluded.igdb_id, igdb_name=excluded.igdb_name, cover=excluded.cover, cover_src=excluded.cover_src,
    art=excluded.art, manual=excluded.manual, set_by=excluded.set_by, miss=excluded.miss, updated_at=excluded.updated_at`,
  key, String(title).slice(0, 120), v.igdb_id ?? null, v.name ?? null, v.cover ?? null, v.cover_src ?? null, v.art ?? null, v.manual ? 1 : 0, v.by ?? null, v.miss ? 1 : 0, now());

  // jogo do IGDB -> imagens guardadas em uploads/ (capa do IGDB; sem ela, a da Twitch) e o id
  async function images(g) {
    let cover = g.cover?.image_id ? await keep(igdbUrl(g.cover.image_id, 'cover_big_2x')) : null, src = cover ? 'igdb' : null;
    if (!cover) { const tb = await igdb().twitchBox(g.id).catch(() => null); cover = await keep(tb); src = cover ? 'twitch' : null; }
    const art = g.artworks?.[0]?.image_id ? await keep(igdbUrl(g.artworks[0].image_id, '1080p')) : null;
    return { igdb_id: g.id, name: g.name, cover, cover_src: src, art };
  }
  async function lookup(key, title) {
    const q = String(title).replace(/["\\]/g, ' ').trim().slice(0, 80);
    const { game, parent } = pickGame(await igdb().games(`search "${q}"; ${FIELDS} limit 15;`), title);
    const g = game || (parent ? (await igdb().games(`${FIELDS} where id = ${+parent};`))[0] : null);
    const v = g ? await images(g) : null;
    if (!v || (!v.cover && !v.art)) { save(key, title, { igdb_id: g?.id, name: g?.name, miss: true }); return null; }
    save(key, title, v); return pub(row(key));
  }
  const busy = new Map(); // key -> Promise (o mesmo jogo pedido por várias pessoas ao mesmo tempo = uma busca)
  // nome -> Promise<capa | null>. search=false (jogo da Steam): só a troca manual, sem buscar no IGDB. budget(): chamado só
  // quando uma busca nova começaria; false = sem busca agora (limite por conta, mountGameArt)
  function forTitle(title, { search = true, budget } = {}) {
    const key = normTitle(title); if (!key || key.length > 80) return Promise.resolve(null);
    const r = row(key);
    if (r?.manual || !search) return Promise.resolve(r?.manual ? pub(r) : null);
    if (r && now() - r.updated_at < (r.miss ? MISS : FRESH)) return Promise.resolve(pub(r));
    if (!on()) return Promise.resolve(pub(r));
    if (!busy.has(key) && budget && !budget()) return Promise.resolve(pub(r));
    if (!busy.has(key)) busy.set(key, lookup(key, title).catch(e => { log('[capas] ' + title + ': ' + e.message); return pub(r); }).finally(() => busy.delete(key)));
    return busy.get(key);
  }
  // troca manual: { igdb } (link, slug no link ou id do IGDB) ou { image } (link de imagem ou de página com capa)
  async function setManual(title, { igdb: ref, image } = {}, by = null) {
    const key = normTitle(title); if (!key) throw new Error('Jogo sem nome');
    let v;
    if (ref) {
      const where = igdbRef(ref); if (!where) throw new Error('Use o link do jogo no IGDB (igdb.com/games/…) ou o número do jogo');
      if (!on()) throw new Error('A busca no IGDB não está configurada neste servidor');
      const g = (await igdb().games(`${FIELDS} ${where}`))[0]; if (!g) throw new Error('Esse jogo não existe no IGDB');
      v = await images(g); if (!v.cover) throw new Error('Esse jogo não tem capa no IGDB nem na Twitch. Envie o link de uma imagem.');
    } else if (image) {
      if (!/^https:\/\/\S{4,2000}$/.test(String(image))) throw new Error('Use um link https de imagem');
      const u = await dl(String(image)).catch(e => { throw new Error(e.message || 'Não deu para baixar a imagem'); });
      const old = row(key); v = { cover: u.url, cover_src: 'image', art: old?.art || null, igdb_id: old?.igdb_id, name: old?.igdb_name };
    } else throw new Error('Informe o link do IGDB ou de uma imagem');
    save(key, title, { ...v, manual: true, by });
    return pub(row(key));
  }
  // volta ao automático: apaga a troca e o cache desse jogo (a próxima visita busca de novo)
  function reset(title) { const key = normTitle(title); if (key) run('DELETE FROM game_art WHERE key=?', key); }
  return { on, forTitle, setManual, reset };
}

// GET /api/game-art?titles=A|B (busca no IGDB) &steam=C|D (jogos da Steam: só a troca manual) -> { nome: capa | null }
// PUT /api/game-art { title, igdb | image } e DELETE /api/game-art?title=…: só o administrador da instalação
export function mountGameArt(app, { auth, wrap, bad, isAdmin, svc, waitMs = 6000, perHour = 30, now = Date.now }) {
  // limite por conta: até perHour buscas novas no IGDB por hora (o que já está no cache não conta)
  const spent = new Map(); // uid -> { n, until }
  const budget = (uid) => () => { const t = now(), b = spent.get(uid); if (!b || t > b.until) { spent.set(uid, { n: 1, until: t + 3600e3 }); if (spent.size > 5000) spent.delete(spent.keys().next().value); return true; } return ++b.n <= perHour; };
  const list = (s) => [...new Set(String(s || '').split('|').map(t => t.trim()).filter(t => t.length >= 2 && t.length <= 80))].slice(0, 10);
  app.get('/api/game-art', auth, wrap(async (req, res) => {
    const titles = list(req.query.titles), steam = list(req.query.steam).filter(t => !titles.includes(t));
    // a busca segue sozinha depois do prazo: quem pedir de novo já recebe do cache
    const wait = (p) => Promise.race([p, new Promise(r => setTimeout(() => r(null), waitMs).unref?.())]);
    const out = {};
    await Promise.all([...titles.map(t => [t, true]), ...steam.map(t => [t, false])].map(async ([t, search]) => { out[t] = await wait(svc.forTitle(t, { search, budget: budget(req.uid) })).catch(() => null); }));
    // sem guardar no navegador: a troca manual e o "voltar ao automático" valem na hora (a página já guarda a resposta)
    res.set('Cache-Control', 'private, no-cache');
    res.json(out);
  }));
  app.put('/api/game-art', auth, wrap(async (req, res) => {
    if (!isAdmin(req.uid)) return bad(res, 'Só o administrador troca a capa de um jogo', 403);
    const title = String(req.body?.title || '').trim(); if (title.length < 2 || title.length > 80) return bad(res, 'Jogo sem nome');
    try { res.json(await svc.setManual(title, { igdb: req.body?.igdb, image: req.body?.image }, req.uid)); } catch (e) { bad(res, e.message || 'Não deu para trocar a capa'); }
  }));
  app.delete('/api/game-art', auth, wrap((req, res) => {
    if (!isAdmin(req.uid)) return bad(res, 'Só o administrador troca a capa de um jogo', 403);
    svc.reset(String(req.query.title || '')); res.json({ ok: true });
  }));
}
