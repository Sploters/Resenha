// Aba "Descobrir": notícias de jogos, promoções e próximos lançamentos, buscados pelo servidor e guardados por um tempo
// (o app é rápido e os sites não recebem um pedido por pessoa). Das notícias só vão título, um resumo curto, imagem e
// o link para ler no site original.
// Fontes: as padrão abaixo, ou o arquivo <dados>/discover.json ({ "news": [{ "name", "url", "lang" }], "steam": true,
// "epic": true, "country": "BR" }). DISCOVER_OFF=1 desliga tudo. ("steamBase"/"epicUrl" trocam os endereços: testes)
//   GET /api/discover/news      -> { items: [{ id, title, summary, url, image, source, lang, date }], failed: [nomes] } (só a última semana)
//   GET /api/discover/deals     -> { items: [{ id, title, url, image, store, price, old, currency, discount, free, starts, ends }] }
//   GET /api/discover/upcoming  -> { items: [{ id, title, url, image, store, date, tags }] }
//   GET /api/discover/tournaments -> { items: [{ id, title, url, image, source, game, mode, slots, prize, free, format, starts, host, tags }], links: [...] }
// Torneios: o Challengermode publica um feed público (Atom) com os próximos torneios abertos; a imagem de cada um vem
// da página do torneio (og:image), buscada aos poucos e guardada por 1 dia. GamersClub e Battlefy não oferecem os dados
// abertos (a Battlefy recusa acesso direto e a GamersClub só tem a API interna do site), então aparecem como atalhos.
// No discover.json: "tournaments": false desliga; "cmFeed" troca o endereço do feed (testes).
// Região: o feed não diz o país, então cada torneio ganha uma região pelo nome, organizador e prêmio (Brasil, América
// Latina, outra) e o organizador "herda" a região dos torneios dele. "hostRegions": { "Organizador": "br" } corrige.
//   GET /api/steam-apps?ids=1,2 -> { appid: { title, url, image, price, old, discount, ends, reviews, tags, desc, dev, soon, when,
// released, early, platforms, deck } }: cartão de links da loja da Steam no chat (public/steamcard.js).
//   GET /api/discover/charts -> { playing, sellers }: pelas APIs públicas da própria Steam (as mesmas que o SteamDB
// usa): mais jogados agora e mais vendidos da semana no país.
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_NEWS = [
  { name: 'Adrenaline', url: 'https://adrenaline.com.br/feed/', lang: 'pt' },
  { name: 'MeuPlayStation', url: 'https://meups.com.br/feed/', lang: 'pt' },
  { name: 'GameBlast', url: 'https://www.gameblast.com.br/feeds/posts/default', lang: 'pt' },
  { name: 'PC Gamer', url: 'https://www.pcgamer.com/rss/', lang: 'en' },
  { name: 'GameSpot', url: 'https://www.gamespot.com/feeds/mashup/', lang: 'en' },
  { name: 'Polygon', url: 'https://www.polygon.com/rss/index.xml', lang: 'en' },
];
const NEWS_MAX_AGE = 7 * 864e5; // notícias de no máximo 1 semana
const UA = 'Mozilla/5.0 (compatible; Resenha-Discover/1.0; +https://github.com/Sploters)';

// ---------- texto ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
const decode = (s) => String(s || '').replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e.toLowerCase()] ?? m));
const cdata = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
const strip = (html) => decode(cdata(html).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length <= n ? s : s.slice(0, s.lastIndexOf(' ', n) > n * 0.6 ? s.lastIndexOf(' ', n) : n).replace(/[\s,.;:–-]+$/, '') + '…');
const httpUrl = (u) => { try { const x = new URL(decode(cdata(u)).trim()); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };

// ---------- RSS / Atom (só o necessário: título, link, data, resumo, imagem) ----------
// Blogger (ex.: GameBlast): o feed traz miniaturas de 72 px (".../s72-w640-h360-c/foto.png" ou "...=s72-c"); o mesmo
// endereço com outro tamanho entrega a imagem grande
const bigImage = (u) => (!u || !/(^|\.)(blogger\.googleusercontent\.com|bp\.blogspot\.com)$/i.test(new URL(u).hostname) ? u
  : u.replace(/\/s\d+(-[a-z0-9-]*)?\/(?=[^/]+$)/i, '/w640-rw/').replace(/=s\d+(-[a-z0-9-]*)?$/i, '=w640-rw'));
const tag = (xml, names) => { for (const n of names) { const m = xml.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i')); if (m) return m[1]; } return ''; };
const attr = (xml, el, a, cond) => { const re = new RegExp(`<${el}\\b([^>]*)>`, 'gi'); let m; while ((m = re.exec(xml))) { const at = m[1]; if (cond && !cond.test(at)) continue; const v = at.match(new RegExp(`\\b${a}\\s*=\\s*["']([^"']+)["']`, 'i')); if (v) return v[1]; } return ''; };
export function parseFeed(xml, source) {
  const out = [], items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || xml.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
  for (const it of items.slice(0, 40)) {
    const title = strip(tag(it, ['title'])); if (!title) continue;
    const url = httpUrl(tag(it, ['link']).trim()) || httpUrl(attr(it, 'link', 'href', /rel\s*=\s*["']alternate|^(?![\s\S]*rel=)/i)) || httpUrl(attr(it, 'link', 'href')) || httpUrl(tag(it, ['guid', 'id']));
    if (!url) continue;
    const body = tag(it, ['content:encoded', 'description', 'summary', 'content']);
    const image = httpUrl(attr(it, 'media:content', 'url', /medium\s*=\s*["']image|type\s*=\s*["']image|^(?![\s\S]*(medium|type)=)/i)) || httpUrl(attr(it, 'media:thumbnail', 'url'))
      || httpUrl(attr(it, 'enclosure', 'url', /type\s*=\s*["']image/i)) || httpUrl((cdata(decode(body)).match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1] || '');
    const d = Date.parse(strip(tag(it, ['pubDate', 'published', 'updated', 'dc:date'])));
    out.push({ id: `${source.name}:${url}`, title: cut(title, 160), summary: cut(((t) => (/<[a-z!/]/i.test(t) ? strip(t) : t))(strip(body)), 220), url, image: bigImage(image), source: source.name, lang: source.lang || '', date: isFinite(d) ? d : null });
  }
  return out;
}

// ---------- torneios (Challengermode) ----------
// resumo do feed: "VALORANT, 5 vs 5, 16 Slots, Prize $500, Free to enter, Single Elimination, Start time Fri, 18 Dec 2026 22:00:00 GMT. Hosted by X.."
// nomes como aparecem no feed -> nome mais conhecido + outros nomes (para o "Para você" achar pelo que a pessoa digita)
const GAMES = { 'VALORANT': ['Valorant'], 'R6S': ['Rainbow Six Siege', 'Rainbow Six', 'R6'], 'CS2': ['CS2', 'Counter-Strike 2', 'Counter-Strike', 'CS'], 'CS:GO': ['CS:GO', 'Counter-Strike'],
  'TFT': ['Teamfight Tactics', 'TFT'], 'LoL': ['League of Legends', 'LoL'], 'League of Legends': ['League of Legends', 'LoL'], 'Wild Rift': ['Wild Rift', 'League of Legends'],
  'PUBG': ['PUBG'], 'PUBG MOBILE': ['PUBG Mobile', 'PUBG'], 'Free Fire': ['Free Fire'], 'Dota 2': ['Dota 2', 'Dota'], 'EA SPORTS FC 25': ['EA FC', 'FIFA'] };
const gameNames = (g) => GAMES[g] || GAMES[Object.keys(GAMES).find(k => k.toLowerCase() === g.toLowerCase())] || [g];
export function parseTournament(title, summary) {
  const s = decode(summary).replace(/\.+$/, '').trim();
  const m = s.match(/^(.*?), (\d+) vs (\d+), (\d+) Slots?, (.*?)(?:, )?Start time ([^.]*?GMT)\.? ?(?:(?:Hosted|Powered) by (.*))?$/i);
  const out = { tags: [], title: cut(decode(title).replace(/\s*-\s*Overview\s*-\s*Tournament\s*$/i, '').trim(), 140), game: '', mode: '', slots: 0, prize: '', free: null, format: '', starts: null, host: '' };
  if (!m) return out;
  out.game = gameNames(m[1].trim())[0]; out.tags = gameNames(m[1].trim()); out.mode = m[2] === m[3] ? `${m[2]}v${m[3]}` : `${m[2]} vs ${m[3]}`; out.slots = +m[4];
  const d = Date.parse(m[6]); out.starts = isFinite(d) ? d : null; out.host = (m[7] || '').replace(/\.+$/, '').trim();
  // o meio: [prêmio], entrada (grátis/paga), formato
  const mid = m[5].replace(/,\s*$/, ''), fe = mid.match(/(?:^|, )(Free to enter|Entry fee[^,]*|Paid entry[^,]*)(?:, |$)/i);
  if (fe) { out.free = /^free/i.test(fe[1]); out.prize = mid.slice(0, fe.index).replace(/^Prize\s*/i, '').trim(); out.format = mid.slice(fe.index + fe[0].length).trim(); }
  else { const parts = mid.split(', '); out.format = parts.pop() || ''; out.prize = parts.join(', ').replace(/^Prize\s*/i, '').trim(); }
  out.format = out.format.replace(/(Single Elimination)( \+ Single Elimination)+/g, '$1').trim();
  if (/prize pool$/i.test(out.prize)) out.prize = out.prize.replace(/\s*prize pool$/i, '');
  return out;
}

// ---------- região do torneio (Brasil / América Latina / outra) ----------
const BR_HOSTS = ['Wolfoxy', 'Rainbow6Brasil', 'AcadArena Brasil', 'Estação Brawlhalla', 'KFBR', 'Gamers Club', 'GamersClub'];
const has = (re, s) => re.test(s);
export function regionOf(t) {
  const txt = ` ${t.title} | ${t.host} | ${t.prize} `, low = norm(txt);
  if (has(/R\$|\b(brasil|brazil|brasileir[ao]s?|bra|br)\b/i, txt) || has(/[ãõ]/i, txt)
    || has(/\b(classificatoria|campeonato|ferias|alianca|modo padrao|hora do|premiacao|inscricoes|rodada)\b/, low)) return 'br';
  if (has(/[ñ¿¡]/, txt) || has(/\b(latam|sudamerica|south america|clasificatoria|torneo|dolares|pesos|mexico|argentina|chile|colombia|peru|s\.a\.s)\b/, low)) return 'latam';
  if (has(/[\u0400-\u04ff\u0600-\u06ff\u0590-\u05ff\u0e00-\u0e7f\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/, txt)
    || has(/\b(na|eu|euw|eune|uk|mena|cis|oce|sea|apac|asia|india|ind|uae|ksa|nz|usa?|north america|europe|rub|kc)\b|[£€₽]/i, low + txt)) return 'intl';
  return '';
}
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// o organizador herda a região dos torneios dele em que ela ficou clara
export function assignRegions(items, hostRegions = {}) {
  const fixed = {}; for (const h of BR_HOSTS) fixed[norm(h)] = 'br'; for (const [h, r] of Object.entries(hostRegions || {})) fixed[norm(h)] = r;
  const byHost = {};
  for (const t of items) { t.region = fixed[norm(t.host)] || regionOf(t); if (t.host && t.region && !/^challengermode$/i.test(t.host)) (byHost[norm(t.host)] ||= {})[t.region] = ((byHost[norm(t.host)] || {})[t.region] || 0) + 1; }
  for (const t of items) if (!t.region && t.host && !/^challengermode$/i.test(t.host) && byHost[norm(t.host)]) { const c = byHost[norm(t.host)]; t.region = Object.keys(c).sort((a, b) => c[b] - c[a])[0]; }
  return items;
}

export function mountDiscover(app, { auth, dataDir }) {
  const conf = () => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, 'discover.json'), 'utf8')); } catch { return {}; } };
  const off = () => process.env.DISCOVER_OFF === '1';
  const get = async (url, type = 'text', ms = 10000) => {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: type === 'json' ? 'application/json' : 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' }, signal: AbortSignal.timeout(ms), redirect: 'follow' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const len = +r.headers.get('content-length') || 0; if (len > 4e6) throw new Error('grande demais');
    return type === 'json' ? r.json() : r.text();
  };
  // cache por chave: guarda o último resultado bom; se a fonte falhar, continua servindo o antigo
  const cache = new Map(), busy = new Map(), warned = new Set();
  const cached = (key, ttl, load) => {
    const c = cache.get(key);
    if (c && Date.now() - c.at < ttl) return Promise.resolve(c.v);
    if (!busy.has(key)) busy.set(key, load().then(v => { cache.set(key, { at: Date.now(), v }); warned.delete(key); return v; })
      .catch(e => { if (!warned.has(key)) { warned.add(key); console.log(`  Descobrir: ${key} falhou (${e.message})`); } if (c) { c.at = Date.now() - ttl + 5 * 60e3; return c.v; } throw e; }) // tenta de novo em 5 min
      .finally(() => busy.delete(key)));
    return busy.get(key);
  };

  // ---------- notícias ----------
  async function news() {
    const sources = (Array.isArray(conf().news) ? conf().news : DEFAULT_NEWS).filter(s => s?.name && httpUrl(s.url));
    const res = await Promise.all(sources.map(s => cached('news:' + s.url, 20 * 60e3, async () => parseFeed(await get(s.url), s)).then(v => ({ s, v }), () => ({ s, v: null }))));
    // só a última semana, contada a cada pedido (a lista anda sozinha quando a pessoa atualiza); sem data não entra
    const seen = new Set(), items = [], since = Date.now() - NEWS_MAX_AGE;
    for (const { v } of res) for (const it of v || []) { const k = it.title.toLowerCase(); if (it.date >= since && !seen.has(k)) { seen.add(k); items.push(it); } }
    items.sort((a, b) => (b.date || 0) - (a.date || 0));
    return { items: items.slice(0, 150), failed: res.filter(r => !r.v).map(r => r.s.name) };
  }

  // ---------- Steam (promoções e lançamentos da loja, em reais com country BR) ----------
  const country = () => String(conf().country || 'BR').slice(0, 2).toUpperCase();
  const steamFeatured = () => cached('steam:featured', 30 * 60e3, () => get(`${steamBase()}/api/featuredcategories?cc=${country()}&l=portuguese`, 'json'));
  const steamBase = () => String(conf().steamBase || 'https://store.steampowered.com').replace(/\/+$/, '');
  const steamUrl = (id) => `https://store.steampowered.com/app/${id}/`;
  async function steamDeals() {
    if (conf().steam === false) return [];
    const f = await steamFeatured();
    return (f?.specials?.items || []).filter(x => x.discounted && x.discount_percent > 0).map(x => ({
      id: 'steam:' + x.id, title: x.name, url: steamUrl(x.id), image: x.large_capsule_image || x.header_image || '', store: 'Steam',
      price: x.final_price / 100, old: x.original_price / 100, currency: x.currency || 'BRL', discount: x.discount_percent, free: x.final_price === 0,
      ends: x.discount_expiration ? x.discount_expiration * 1000 : null,
    }));
  }
  async function steamUpcoming() {
    if (conf().steam === false) return [];
    const f = await steamFeatured();
    const ids = [...new Set((f?.coming_soon?.items || []).map(x => x.id))].slice(0, 16);
    const out = [];
    for (const id of ids) { // detalhes de cada jogo (data e gêneros), guardados por 12 h
      const d = await cached('steam:app:' + id, 12 * 3600e3, () => get(`${steamBase()}/api/appdetails?appids=${id}&cc=${country()}&l=portuguese`, 'json')).catch(() => null);
      const a = d?.[id]?.data; if (!a) continue;
      out.push({ id: 'steam:' + id, title: a.name, url: steamUrl(id), image: a.header_image || '', store: 'Steam', date: a.release_date?.date || '', soon: !!a.release_date?.coming_soon, tags: (a.genres || []).map(g => g.description).slice(0, 4) });
    }
    return out;
  }

  // ---------- Epic Games: jogos grátis da semana e os próximos ----------
  async function epicFree() {
    if (conf().epic === false) return [];
    const j = await cached('epic:free', 60 * 60e3, () => get(conf().epicUrl || `https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=pt-BR&country=${country()}&allowCountries=${country()}`, 'json'));
    const out = [];
    for (const e of j?.data?.Catalog?.searchStore?.elements || []) {
      const now = e.promotions?.promotionalOffers?.[0]?.promotionalOffers?.find(o => o.discountSetting?.discountPercentage === 0);
      const next = e.promotions?.upcomingPromotionalOffers?.[0]?.promotionalOffers?.find(o => o.discountSetting?.discountPercentage === 0);
      const offer = now || next; if (!offer) continue;
      const slug = e.productSlug || e.catalogNs?.mappings?.[0]?.pageSlug || e.offerMappings?.[0]?.pageSlug;
      const img = (e.keyImages || []).find(k => /OfferImageWide|DieselStoreFrontWide/.test(k.type)) || (e.keyImages || [])[0];
      out.push({
        id: 'epic:' + e.id, title: e.title, url: slug ? `https://store.epicgames.com/pt-BR/p/${slug}` : 'https://store.epicgames.com/pt-BR/free-games',
        image: img?.url || '', store: 'Epic Games', price: 0, old: (e.price?.totalPrice?.originalPrice || 0) / 100, currency: e.price?.totalPrice?.currencyCode || 'BRL',
        discount: 100, free: true, upcoming: !now, starts: Date.parse(offer.startDate) || null, ends: Date.parse(offer.endDate) || null,
      });
    }
    return out;
  }

  // ---------- torneios ----------
  const TLINKS = [
    { name: 'GamersClub', url: 'https://gamersclub.gg/tournaments', desc: 'Campeonatos brasileiros de CS2 e Valorant.', games: [['CS2', 'https://gamersclub.gg/cs2/tournaments'], ['Valorant', 'https://gamersclub.gg/valorant/tournaments']] },
    { name: 'Battlefy', url: 'https://battlefy.com/browse', desc: 'Torneios de vários jogos, de comunidades e de marcas.', games: [] },
    { name: 'Challengermode', url: 'https://www.challengermode.com/', desc: 'Torneios abertos, ligas e desafios em mais de 200 jogos.', games: [] },
  ];
  const imgQueue = [], imgBusy = { n: 0 };
  const ogImage = async (url) => { // só o começo da página (as tags og ficam no <head>)
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(10000), redirect: 'follow' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const rd = r.body.getReader(), dec = new TextDecoder(); let html = '';
    while (html.length < 150000) { const { done, value } = await rd.read(); if (done) break; html += dec.decode(value, { stream: true }); if (/<\/head>/i.test(html)) break; }
    rd.cancel().catch(() => { });
    return httpUrl(attr(html, 'meta', 'content', /property\s*=\s*["']og:image["']/i)) || '';
  };
  const pumpImages = () => {
    while (imgBusy.n < 3 && imgQueue.length) {
      const url = imgQueue.shift(); imgBusy.n++;
      cached('timg:' + url, 24 * 3600e3, () => ogImage(url)).catch(() => '').finally(() => { imgBusy.n--; pumpImages(); });
    }
  };
  async function tournaments() {
    const c = conf(); if (c.tournaments === false) return { items: [], links: TLINKS };
    const xml = await cached('tour:cm', 15 * 60e3, () => get(c.cmFeed || 'https://www.challengermode.com/xml/feed/tournaments'));
    const now = Date.now(), items = [];
    for (const it of (xml.match(/<entry\b[\s\S]*?<\/entry>/gi) || []).slice(0, 200)) {
      const url = httpUrl(attr(it, 'link', 'href')); if (!url) continue;
      const t = parseTournament(strip(tag(it, ['title'])), tag(it, ['summary']));
      if (!t.title || (t.starts && t.starts < now - 3 * 3600e3) || /\btest\d*\b/i.test(t.title)) continue; // já passou ou é teste
      items.push({ id: 'cm:' + url, url, source: 'Challengermode', image: cache.get('timg:' + url)?.v || '', ...t, host: /^challengermode$/i.test(t.host) ? '' : t.host });
    }
    assignRegions(items, c.hostRegions);
    items.sort((a, b) => (a.starts || Infinity) - (b.starts || Infinity));
    // imagens: dos que começam antes primeiro (só o <head> de cada página, 3 por vez, guardadas por 1 dia)
    if (c.cmImages !== false) { for (const t of items.slice(0, 100)) { const k = 'timg:' + t.url; if (!cache.has(k) && !busy.has(k) && !imgQueue.includes(t.url)) imgQueue.push(t.url); } pumpImages(); }
    return { items, links: TLINKS };
  }

  // ---------- números da Steam (mais jogados, mais vendidos, em alta) ----------
  const steamApi = () => String(conf().steamApi || 'https://api.steampowered.com').replace(/\/+$/, '');
  const sapi = (svc, input) => get(`${steamApi()}/${svc}/v1/${input ? '?input_json=' + encodeURIComponent(JSON.stringify(input)) : ''}`, 'json', 15000);
  const ctx = () => ({ language: 'brazilian', country_code: country() });
  const ASSETS = 'https://shared.akamai.steamstatic.com/store_item_assets/';
  const tagNames = () => cached('steam:tags', 7 * 864e5, async () => Object.fromEntries((await get(`${steamApi()}/IStoreService/GetTagList/v1/?language=brazilian`, 'json'))?.response?.tags?.map(t => [t.tagid, t.name]) || []));
  // detalhes de cada jogo (nome, imagens, preço, avaliações, tags), guardados por 6 h; busca em lotes de 50
  async function storeItems(ids, maxAge = 6 * 3600e3) {
    const miss = ids.filter(id => { const c = cache.get('sitem:' + id); return !c || Date.now() - c.at > maxAge; });
    for (let i = 0; i < miss.length; i += 50) {
      const r = await sapi('IStoreBrowseService/GetItems', { ids: miss.slice(i, i + 50).map(appid => ({ appid })), context: ctx(),
        data_request: { include_assets: true, include_reviews: true, include_all_purchase_options: true, include_tag_count: 3, include_basic_info: true, include_release: true, include_platforms: true } }).catch(() => null);
      for (const it of r?.response?.store_items || []) if (it.success === 1 && it.appid) cache.set('sitem:' + it.appid, { at: Date.now(), v: it });
    }
    // as tags são enfeite: não seguram a resposta (a atividade do PC espera por isto para mostrar o nome certo)
    const tags = await Promise.race([tagNames().catch(() => ({})), new Promise(r => setTimeout(r, 1500, {}))]);
    const out = {};
    for (const id of ids) {
      const it = cache.get('sitem:' + id)?.v; if (!it) continue;
      const a = it.assets || {}, img = (f) => (f && a.asset_url_format ? (conf().steamAssets || ASSETS) + a.asset_url_format.replace('${FILENAME}', f) : '');
      const bp = it.best_purchase_option, rv = it.reviews?.summary_filtered;
      out[id] = { appid: id, title: it.name, url: `https://store.steampowered.com/app/${id}/`, image: img(a.header), thumb: img(a.small_capsule) || img(a.header), cover: img(a.library_capsule_2x || a.library_capsule),
        // ícone do jogo (o da biblioteca da Steam, 32 px): o que aparece ao lado do nome, no lugar do ícone do executável
        icon: /^[a-f0-9]{40}$/.test(a.community_icon || '') ? `https://shared.fastly.steamstatic.com/community_assets/images/apps/${id}/${a.community_icon}.jpg` : '',
        free: !!it.is_free, price: it.is_free ? 'Gratuito' : bp?.formatted_final_price || '', old: bp?.discount_pct ? bp.formatted_original_price || '' : '', discount: bp?.discount_pct || 0,
        ends: bp?.discount_pct ? (Math.max(0, ...(bp.active_discounts || []).map(d => +d.discount_end_date || 0)) * 1000 || null) : null,
        reviews: rv?.review_count ? { pct: rv.percent_positive, label: rv.review_score_label, count: rv.review_count } : null,
        tags: (it.tagids || []).slice(0, 3).map(t => tags[t]).filter(Boolean) };
    }
    return out;
  }
  // dados extras do cartão de link (descrição, lançamento, plataformas, fim da promoção), do mesmo item guardado
  function cardInfo(id, base) {
    const it = cache.get('sitem:' + id)?.v || {}, bi = it.basic_info || {}, rl = it.release || {}, pf = it.platforms || {}, bp = it.best_purchase_option || {};
    const soon = !!rl.is_coming_soon, ts = (rl.steam_release_date || rl.original_release_date || 0) * 1000;
    const end = Math.max(0, ...(bp.active_discounts || []).map(d => +d.discount_end_date || 0)) * 1000;
    return { ...base, desc: cut(decode(String(bi.short_description || '')).replace(/\s+/g, ' ').trim(), 300),
      dev: (bi.developers || []).map(d => d.name).filter(Boolean).slice(0, 2).join(', '),
      soon, released: !soon && ts ? ts : null, when: soon ? (rl.custom_release_date_message || (ts && rl.coming_soon_display === 'date_full' ? ts : null) || 'Em breve') : null,
      early: !!(rl.is_early_access || it.is_early_access), ends: base.discount && end ? end : null,
      platforms: [pf.windows && 'windows', pf.mac && 'mac', pf.steamos_linux && 'linux'].filter(Boolean),
      deck: ({ 3: 'verified', 2: 'playable', 1: 'unsupported' })[pf.steam_deck_compat_category] || null };
  }
  async function charts() {
    if (conf().steam === false) return { off: true, items: [] };
    const [conc, sold] = await Promise.all([
      cached('steam:concurrent', 15 * 60e3, () => sapi('ISteamChartsService/GetGamesByConcurrentPlayers')).catch(() => null),
      cached('steam:sellers:' + country(), 60 * 60e3, () => sapi('IStoreTopSellersService/GetWeeklyTopSellers', { country_code: country(), context: ctx(), page_start: 0, page_count: 25 })).catch(() => null),
    ]);
    if (!conc && !sold) throw new Error('Steam fora do ar');
    const playing = (conc?.response?.ranks || []).slice(0, 25).map(r => ({ rank: r.rank, appid: r.appid, now: r.concurrent_in_game, peak: r.peak_in_game }));
    const sellers = (sold?.response?.ranks || []).slice(0, 25).map(r => ({ rank: r.rank, appid: r.appid, last: r.last_week_rank, weeks: r.consecutive_weeks }));
    const items = await storeItems([...new Set([...playing, ...sellers].map(x => x.appid))]);
    const fill = (list) => list.filter(x => items[x.appid]).map(x => ({ ...items[x.appid], ...x, id: 'steam:' + x.appid }));
    return { playing: fill(playing), sellers: fill(sellers), country: country(), at: Date.now(), items: [1] };
  }

  const send = (fn) => async (req, res) => {
    if (off()) return res.json({ items: [], off: true });
    try { res.set('Cache-Control', 'private, no-cache'); res.json(await fn()); }
    catch (e) { res.status(502).json({ items: [], error: 'Não consegui buscar agora. Tente de novo em instantes.' }); }
  };
  app.get('/api/discover/news', auth, send(news));
  app.get('/api/discover/deals', auth, send(async () => {
    const [epic, steam] = await Promise.all([epicFree().catch(() => []), steamDeals().catch(() => [])]);
    const items = [...epic.sort((a, b) => (a.upcoming ? 1 : 0) - (b.upcoming ? 1 : 0)), ...steam.sort((a, b) => b.discount - a.discount)];
    if (!items.length && !(await Promise.allSettled([epicFree(), steamDeals()])).some(r => r.status === 'fulfilled')) throw new Error('sem fontes');
    return { items };
  }));
  app.get('/api/discover/upcoming', auth, send(async () => ({ items: await steamUpcoming() })));
  app.get('/api/discover/tournaments', auth, send(tournaments));
  app.get('/api/discover/charts', auth, send(charts));
  // cartão de link da loja (store.steampowered.com/app/<id>) no chat e wishlist: até 50 jogos por pedido, guardados por 6 h
  app.get('/api/steam-apps', auth, async (req, res) => {
    const ids = [...new Set(String(req.query.ids || '').split(',').filter(x => /^\d{1,10}$/.test(x)))].slice(0, 50);
    if (!ids.length || off() || conf().steam === false) return res.json({});
    try {
      const it = await storeItems(ids.map(Number));
      res.set('Cache-Control', 'private, max-age=1800');
      res.json(Object.fromEntries(Object.values(it).map(x => [x.appid, cardInfo(x.appid, x)])));
    } catch { res.json({}); }
  });
  // arte oficial de jogos da Steam para a atividade "Jogando X" (endereço certo vem da loja: jogos novos não têm o caminho antigo)
  // ?titles=Nome|Outro (até 10): jogo sem o número da Steam (ex.: o histórico de uma partida guardada sem ele) é procurado
  // pelo nome exato na loja; a resposta vem com a chave "t:<nome>"
  app.get('/api/steam-art', auth, async (req, res) => {
    const ids = [...new Set(String(req.query.ids || '').split(',').filter(x => /^\d{1,10}$/.test(x)))].slice(0, 20);
    const titles = [...new Set(String(req.query.titles || '').split('|').map(t => t.trim()).filter(t => t.length >= 2 && t.length <= 80))].slice(0, 10);
    if ((!ids.length && !titles.length) || off() || conf().steam === false) return res.json({});
    try {
      const found = titles.length ? await Promise.all(titles.map(t => findApp(t).catch(() => null))) : [];
      const byTitle = new Map(titles.map((t, i) => [t, found[i]?.appid]).filter(([, a]) => a));
      for (const a of byTitle.values()) if (!ids.includes(a)) ids.push(a);
      const it = await storeItems(ids.map(Number));
      for (const [t, a] of byTitle) if (it[a]) it['t:' + t] = it[a];
      res.set('Cache-Control', 'private, max-age=3600');
      res.json(Object.fromEntries(Object.entries(it).map(([k, x]) => [k, { appid: x.appid, image: x.image, thumb: x.thumb, cover: x.cover, icon: x.icon, title: x.title, url: x.url, tags: x.tags, reviews: x.reviews, price: x.price, free: x.free }])));
    } catch { res.json({}); }
  });
  // jogo aberto no PC sem o número da Steam (EA app, Battle.net, Epic, Xbox…): procura pelo nome na loja da Steam
  // para mostrar a arte oficial. Só aceita o nome igual (sem ™/®, maiúsculas e pontuação): "The Sims 4" -> 1222670.
  const nameKey = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[™®©]/g, '').replace(/[^a-z0-9]+/g, '');
  async function findApp(name) {
    const k = nameKey(name); if (k.length < 2) return null;
    return cached('sfind:' + k, 7 * 864e5, async () => {
      const r = await get(`${steamBase()}/api/storesearch/?term=${encodeURIComponent(String(name).slice(0, 80))}&l=english&cc=${country()}`, 'json', 6000);
      const hit = (r?.items || []).find(x => x.type === 'app' && nameKey(x.name) === k);
      return hit ? { appid: String(hit.id), title: String(hit.name).replace(/[™®]/g, '').replace(/\s+/g, ' ').trim() } : null;
    }).catch(() => null);
  }
  // ---------- sugestões para a turma (GET /api/guilds/:id/suggestions, server/routes/sessions.js) ----------
  // A partir dos jogos que a galera mais joga (sementes, com peso), procura na loja da Steam jogos com as mesmas tags
  // marcantes (as duas mais fortes de cada semente, sem as genéricas como "Ação" ou "Indie"), em duas listas: os mais
  // vendidos/jogados (sort 10) e os que estão em alta agora (sort 13). Pontua pela semelhança de tags com as sementes,
  // pela posição na lista e, se a turma joga multiplayer, pelo jogo ser multiplayer também. Tira o que a turma já joga
  // (exclude) e conteúdo adulto. Guardado por 1 h para o mesmo conjunto de sementes.
  const GENERIC_TAGS = new Set([19, 21, 113, 492, 493, 597, 1756, 4166, 4182, 3871, 4191, 4305, 4252, 5411, 4711, 7481, 1693, 4136, 4726, 1742, 3839, 1697, 4175, 1654, 4234, 3859, 1775, 4026, 1684, 1774, 1719, 4667, 4345, 3964, 3834, 1669]);
  const ADULT_TAGS = new Set([6650, 9130, 12095]);
  const GROUP_TAGS = new Set([1685, 3843, 3841, 3859, 1775, 128, 5711, 7178, 7108, 10816, 745697, 3878, 176981]);
  const GROUP_CATS = new Set([1, 9, 36, 38, 49]); // multijogador, cooperativo, online PvP/coop
  async function itemTags(ids) {
    const miss = ids.filter(id => !cache.get('stag:' + id) || Date.now() - cache.get('stag:' + id).at > 7 * 864e5);
    for (let i = 0; i < miss.length; i += 50) {
      const r = await sapi('IStoreBrowseService/GetItems', { ids: miss.slice(i, i + 50).map(appid => ({ appid: +appid })), context: ctx(), data_request: { include_tag_count: 15 } }).catch(() => null);
      for (const it of r?.response?.store_items || []) if (it.appid) cache.set('stag:' + it.appid, { at: Date.now(), v: { name: it.name, tags: (it.tags || []).sort((a, b) => b.weight - a.weight).map(t => t.tagid), cats: it.categories?.supported_player_categoryids || [] } });
    }
    return Object.fromEntries(ids.map(id => [id, cache.get('stag:' + id)?.v]).filter(([, v]) => v));
  }
  const tagQuery = (tagids, sort) => cached('sq:' + sort + ':' + tagids.join(','), 6 * 3600e3, async () => {
    const r = await sapi('IStoreQueryService/Query', { query: { count: 24, sort, filters: { released_only: true, type_filters: { include_games: true }, tagids_must_match: tagids.map(t => ({ tagids: [t] })) } },
      context: ctx(), data_request: { include_tag_count: 12 } });
    return (r?.response?.store_items || []).filter(x => x.appid && x.success !== 2).map(x => ({ appid: String(x.appid), name: x.name, tags: x.tagids || [], cats: x.categories?.supported_player_categoryids || [] }));
  });
  // Última lista de cada turma (slot = id do servidor), guardada em disco: a conta completa faz 3 idas seguidas à Steam
  // (~1,8 s em produção) e o cache da memória some a cada atualização do servidor. Com a lista anterior, a resposta sai
  // na hora (sem o que a turma passou a jogar) e a nova é feita por trás, para a próxima visita. Só jogos, nada de pessoa.
  const SUG_TTL = 3600e3, SUG_KEEP = 300, lastFile = path.join(dataDir, 'sugestoes.json');
  let lastSug = new Map(), lastSave = null;
  try { lastSug = new Map(Object.entries(JSON.parse(fs.readFileSync(lastFile, 'utf8')) || {})); } catch { /* primeira vez */ }
  const keepLast = (slot, items) => {
    if (!items?.length || lastSug.get(slot)?.items === items) return; // lista vazia (Steam fora do ar) não apaga a boa
    lastSug.delete(slot); lastSug.set(slot, { at: Date.now(), items });
    while (lastSug.size > SUG_KEEP) lastSug.delete(lastSug.keys().next().value);
    clearTimeout(lastSave); lastSave = setTimeout(() => fs.writeFile(lastFile, JSON.stringify(Object.fromEntries(lastSug)), () => { }), 2000); lastSave.unref?.();
  };
  async function suggest(seeds, exclude = new Set(), { limit = 8, slot = null } = {}) {
    seeds = seeds.filter(x => /^\d+$/.test(String(x.appid))).map(x => ({ ...x, appid: String(x.appid) })).sort((a, b) => b.weight - a.weight).slice(0, 5);
    if (!seeds.length) return [];
    let hx = 0; for (const ch of [...exclude].sort().join(',')) hx = (hx * 31 + ch.charCodeAt(0)) >>> 0; // o que excluir muda a resposta
    const key = 'sug:' + seeds.map(x => x.appid).join(',') + ':' + hx.toString(36), c = cache.get(key);
    const fresh = c && Date.now() - c.at < SUG_TTL, p = suggestFor(key, seeds, exclude, limit);
    if (!slot) return p;
    const done = p.then(v => { keepLast(slot, v); return v; }), old = !fresh && lastSug.get(slot);
    if (!old) return done;
    done.catch(() => { }); // a nova fica pronta por trás
    return old.items.filter(x => !exclude.has(String(x.appid)));
  }
  function suggestFor(key, seeds, exclude, limit) {
    return cached(key, SUG_TTL, async () => {
      const info = await itemTags(seeds.map(x => x.appid)), tagN = await Promise.race([tagNames().catch(() => ({})), new Promise(r => setTimeout(r, 2000, {}))]);
      const maxW = Math.max(...seeds.map(x => x.weight || 1)) || 1, cand = new Map();
      const groupy = seeds.some(x => (info[x.appid]?.tags || []).some(t => GROUP_TAGS.has(t)));
      await Promise.all(seeds.map(async (sd) => {
        const t = info[sd.appid]; if (!t) return;
        const specific = t.tags.filter(x => !GENERIC_TAGS.has(x) && !ADULT_TAGS.has(x)), core = specific.slice(0, 8);
        if (specific.length < 2) return;
        const w = (sd.weight || 1) / maxW;
        for (const sort of [10, 13]) {
          const list = await tagQuery(specific.slice(0, 2), sort).catch(() => []);
          list.forEach((x, rank) => {
            if (x.appid === sd.appid || exclude.has(x.appid) || x.tags.some(t2 => ADULT_TAGS.has(t2))) return;
            const shared = core.filter(c => x.tags.includes(c));
            const c = cand.get(x.appid) || { appid: x.appid, score: 0, like: new Map(), hot: 99, top: 99, shared: new Set(), group: x.cats.some(k => GROUP_CATS.has(k)) || x.tags.some(t2 => GROUP_TAGS.has(t2)) };
            c.score += w * (shared.length / core.length) * (1 + (24 - rank) / 24);
            c.like.set(sd.title || t.name, (c.like.get(sd.title || t.name) || 0) + w * shared.length);
            if (sort === 13) c.hot = Math.min(c.hot, rank); else c.top = Math.min(c.top, rank);
            for (const s2 of shared.slice(0, 3)) c.shared.add(s2);
            cand.set(x.appid, c);
          });
        }
      }));
      // "em alta": subindo agora (bem colocado na lista de em alta e mais para trás, ou fora, na dos mais vendidos)
      for (const c of cand.values()) { c.trend = c.hot < 10 && c.top > c.hot + 4; if (groupy && !c.group) c.score *= 0.4; if (c.trend) c.score *= 1.15; }
      const pool = [...cand.values()].sort((a, b) => b.score - a.score).slice(0, limit * 4);
      const items = await storeItems(pool.map(x => +x.appid));
      // qualidade: só jogos com avaliações suficientes e boas (tira o jogo obscuro que aparece por ter as mesmas tags)
      const good = pool.filter(x => { const rv = items[x.appid]?.reviews; return rv && rv.count >= 300 && rv.pct >= 70; });
      // variedade: um jogo da turma não toma a lista toda (no máximo metade + 1 para cada semente)
      const per = new Map(), cap = Math.ceil(limit / Math.min(seeds.length, 3)) + 1, top = [];
      for (const x of good) { const by = [...x.like].sort((a, b) => b[1] - a[1])[0]?.[0]; if ((per.get(by) || 0) >= cap) continue; per.set(by, (per.get(by) || 0) + 1); top.push(x); if (top.length >= limit) break; }
      for (const x of good) { if (top.length >= limit) break; if (!top.includes(x)) top.push(x); }
      return top.map(x => ({ ...items[x.appid], appid: x.appid, like: [...x.like].sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, 2),
        trending: x.trend, group: x.group, why_tags: [...x.shared].map(t => tagN[t]).filter(Boolean).slice(0, 3), score: Math.round(x.score * 100) / 100 }));
    });
  }
  // preços para o alerta de promoção da wishlist (server/games.js): { appid: item } ou null se a Steam estiver desligada
  return { suggest: (seeds, exclude, o) => (off() || conf().steam === false ? Promise.resolve([]) : suggest(seeds, exclude, o)), storeItems: (ids, maxAge) => (off() || conf().steam === false ? Promise.resolve(null) : storeItems(ids.map(Number), maxAge)),
    findApp: (name) => (off() || conf().steam === false ? Promise.resolve(null) : findApp(name)) };
}
