// Fontes FALSAS do Descobrir para medições e prints (scripts/perf-vitals.mjs, scripts/discover-states.mjs), nos formatos das
// APIs públicas (como em scripts/discover-test.mjs), com o bastante para encher o Início: 30 notícias, 12 promoções da
// Steam + 2 grátis da Epic, 12 lançamentos, 10 torneios, 15 mais jogados e 15 mais vendidos. Imagens de ~30 KB (o tamanho de
// uma capa da Steam), vindas de outro endereço, como as de verdade.
// Uso: const mock = await startDiscoverMock(4591, { slow: ms }); fs.writeFileSync(<dados>/discover.json, mock.conf); mock.close()
import http from 'node:http';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const COLORS = ['#7b4cff', '#e8484f', '#2ea869', '#f0a020', '#5865f2', '#d946ef', '#0ea5e9', '#64748b'];
const col = (i) => encodeURIComponent(COLORS[i % COLORS.length]);
const pad = '<!--' + 'x'.repeat(30000) + '-->';
const svg = (c) => `<svg xmlns="http://www.w3.org/2000/svg" width="616" height="353"><rect width="616" height="353" fill="${c}"/><circle cx="470" cy="120" r="90" fill="#fff" fill-opacity=".25"/>${pad}</svg>`;

// slow: atraso (ms) das respostas das fontes (não das imagens); imgSlow: atraso das imagens
export function startDiscoverMock(port, { slow = 0, imgSlow = 0 } = {}) {
  const M = `http://127.0.0.1:${port}`, now = Date.now(), day = 864e5;
  const rss = `<?xml version="1.0"?><rss xmlns:media="http://search.yahoo.com/mrss/"><channel><title>Jogos Hoje</title>${Array.from({ length: 30 }, (_, i) =>
    `<item><title>Notícia de teste número ${i + 1} sobre Estrela Cadente e outros jogos</title><link>${M}/n/${i}</link><pubDate>${new Date(now - i * 3 * 3600e3).toUTCString()}</pubDate><description>Resumo curto de uma notícia fictícia, com duas linhas de texto para ocupar o cartão como no site.</description><media:content url="${M}/img/n${i}.svg?c=${col(i)}" medium="image"/></item>`).join('')}</channel></rss>`;
  const featured = { specials: { items: Array.from({ length: 12 }, (_, i) => ({ id: 100 + i, name: `Promoção de teste ${i + 1}`, discounted: true, discount_percent: 10 + i * 5, original_price: 9999, final_price: 9999 - (10 + i * 5) * 99, currency: 'BRL',
    large_capsule_image: `${M}/img/s${i}.svg?c=${col(i + 1)}`, discount_expiration: Math.floor((now + (i + 1) * day) / 1000) })) },
  coming_soon: { items: Array.from({ length: 12 }, (_, i) => ({ id: 200 + i })) } };
  const app = (id) => ({ name: `Lançamento de teste ${id - 199}`, header_image: `${M}/img/u${id}.svg?c=${col(id)}`, release_date: { coming_soon: true, date: `${(id % 28) + 1} dez., 2026` }, genres: [{ description: 'RPG' }, { description: 'Aventura' }] });
  const offer = (from, to) => ({ promotionalOffers: [{ startDate: new Date(from).toISOString(), endDate: new Date(to).toISOString(), discountSetting: { discountPercentage: 0 } }] });
  const epic = { data: { Catalog: { searchStore: { elements: [0, 1].map(i => ({ id: 'e' + i, title: `Grátis de teste ${i + 1}`, productSlug: 'g' + i, keyImages: [{ type: 'OfferImageWide', url: `${M}/img/e${i}.svg?c=${col(i + 3)}` }], price: { totalPrice: { originalPrice: 5999, currencyCode: 'BRL' } },
    promotions: i === 0 ? { promotionalOffers: [offer(now - day, now + 5 * day)], upcomingPromotionalOffers: [] } : { promotionalOffers: [], upcomingPromotionalOffers: [offer(now + 5 * day, now + 12 * day)] } })) } } } };
  const tours = Array.from({ length: 10 }, (_, i) => [`Copa de teste ${i + 1}`, ['VALORANT', 'CS2', 'Rocket League'][i % 3], '5 vs 5', 16 + i, i % 2 ? 'Prize R$ 500, ' : '', now + (i + 1) * 5 * 3600e3]);
  const atom = `<?xml version="1.0" encoding="utf-8" ?><feed xmlns="http://www.w3.org/2005/Atom"><title>Tournament Feed</title>${tours.map(([t, g, m, n, p, at], i) =>
    `<entry><id>cm:tournament:${i}</id><link href="${M}/t/${i}" /><title>${t} - Overview - Tournament</title><summary>${g}, ${m}, ${n} Slots, ${p}Free to enter, Single Elimination, Start time ${new Date(at).toUTCString()}. Hosted by Clube Fictício..</summary></entry>`).join('')}</feed>`;
  const sapi = { 'ISteamChartsService/GetGamesByConcurrentPlayers': { response: { ranks: Array.from({ length: 15 }, (_, i) => ({ rank: i + 1, appid: 1 + i, concurrent_in_game: 900000 - i * 40000, peak_in_game: 1000000 - i * 30000 })) } },
    'IStoreTopSellersService/GetWeeklyTopSellers': { response: { ranks: Array.from({ length: 15 }, (_, i) => ({ rank: i + 1, appid: 30 - i, last_week_rank: i + 2, consecutive_weeks: 2 })) } },
    'IStoreService/GetTagList': { response: { tags: [{ tagid: 10, name: 'Ação' }, { tagid: 11, name: 'RPG' }, { tagid: 12, name: 'Indie' }] } } };
  const sitem = (a) => ({ success: 1, appid: a, name: `Jogo da Steam ${a}`, is_free: a % 4 === 0, tagids: [10 + (a % 3), 12], assets: { asset_url_format: `img/st${a}/\${FILENAME}`, header: 'h.svg', small_capsule: 's.svg' },
    best_purchase_option: a % 4 === 0 ? null : { formatted_final_price: `R$ ${a}9,90`, discount_pct: a % 5 ? 0 : 40, formatted_original_price: 'R$ 99,90' }, reviews: { summary_filtered: { review_count: 1000, percent_positive: 70 + (a % 25), review_score_label: 'Muito positivas' } } });
  const srv = http.createServer(async (q, r) => {
    const u = new URL(q.url, M);
    if (u.pathname.startsWith('/img/')) { if (imgSlow) await sleep(imgSlow); r.setHeader('content-type', 'image/svg+xml'); r.setHeader('cache-control', 'public, max-age=86400'); return r.end(svg(u.searchParams.get('c') || COLORS[u.pathname.length % COLORS.length])); }
    if (slow) await sleep(slow);
    const json = (o) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(o)); };
    if (u.pathname.startsWith('/sapi/')) { const k = u.pathname.slice(6).replace(/\/v1\/?$/, '');
      if (k === 'IStoreBrowseService/GetItems') return json({ response: { store_items: JSON.parse(u.searchParams.get('input_json')).ids.map(x => sitem(x.appid)) } });
      return json(sapi[k] || {}); }
    if (u.pathname === '/feed.xml') { r.setHeader('content-type', 'application/rss+xml'); return r.end(rss); }
    if (u.pathname === '/tours.xml') { r.setHeader('content-type', 'application/atom+xml'); return r.end(atom); }
    if (u.pathname.startsWith('/t/')) { r.setHeader('content-type', 'text/html'); return r.end(`<html><head><meta property="og:image" content="${M}/img/t${u.pathname.slice(3)}.svg?c=${col(+u.pathname.slice(3) + 2)}" /></head><body></body></html>`); }
    if (u.pathname === '/steam/api/featuredcategories') return json(featured);
    if (u.pathname === '/steam/api/appdetails') { const id = u.searchParams.get('appids'); return json({ [id]: { success: true, data: app(+id) } }); }
    if (u.pathname === '/epic') return json(epic);
    r.statusCode = 404; r.end();
  }).listen(port, '127.0.0.1');
  const conf = JSON.stringify({ news: [{ name: 'Jogos Hoje', url: M + '/feed.xml', lang: 'pt' }], steamBase: M + '/steam', epicUrl: M + '/epic', cmFeed: M + '/tours.xml',
    steamApi: M + '/sapi', steamAssets: M + '/', hostRegions: { 'Clube Fictício': 'br' } });
  return { M, conf, close: () => srv.close() };
}

// conta pronta para abrir o Descobrir: um servidor (seção "Para a turma") e interesses (seção "Para você"); com warm, o
// servidor já busca e guarda as fontes (em produção o cache dele quase sempre está cheio)
export async function discoverAccount(base, { name = 'alice', warm = true, interests = ['Estrela Cadente', 'RPG', 'VALORANT'] } = {}) {
  const call = (tok, m, p, b) => fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
  const acc = await call('', 'POST', '/register', { username: name, password: 'Teste.senha-123' });
  await call(acc.token, 'POST', '/guilds', { name: 'Turma' });
  if (interests.length) await call(acc.token, 'PUT', '/me/settings', { settings: { discoverInterests: interests } });
  if (warm) { for (const k of ['news', 'deals', 'upcoming', 'tournaments', 'charts']) await call(acc.token, 'GET', '/discover/' + k); await sleep(1500); await call(acc.token, 'GET', '/discover/tournaments'); } // 2ª vez: com as imagens dos torneios
  return acc.token;
}
