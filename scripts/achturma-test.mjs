// "Da turma" (I12): na aba Conquistas, as platinas e conquistas raras (menos de 5%) de amigos e de quem divide servidor nos
// últimos 30 dias, só do que foi desbloqueado DEPOIS de vincular a Steam; reações 🏆 🔥 👏; no perfil de outra pessoa,
// "Você N%" nos jogos em comum; canal das platinas: "Fulano platinou X" quando fecha um jogo. Steam FALSA local (a mesma
// do achievements-test.mjs).
// Uso: node scripts/achturma-test.mjs
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import http from 'node:http';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium';
const OUT = '.testshots/achturma', PORT = 3406, MOCK = 4595, BASE = `http://localhost:${PORT}`, M = `http://127.0.0.1:${MOCK}`, DATA = './.testdata-achturma';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const waitFor = async (fn, ms = 8000) => { for (let t = 0; t < ms; t += 200) { if (await fn()) return true; await sleep(200); } return false; };
const now = Date.now(), day = 864e5, s = (t) => Math.floor(t / 1000);
const SID = (n) => '7656119800000000' + n;
const NAMES = { 7001: 'Estrela Cadente', 7005: 'Blocos & Picaretas', 7006: 'Jogo Sem Conquistas' };
const LIB = { [SID(1)]: { 7001: 7200, 7005: 95, 7006: 30 }, [SID(2)]: { 7001: 60 } };
const SCHEMA = { 7001: [['FIRST', 'Primeiro passo', 'Termine o tutorial', 92.5], ['BOSS', 'Chefão', 'Derrote o chefão', 41], ['ALL', 'Colecionador', 'Ache todas as estrelas', 3.2]],
  7005: [['DIG', 'Cavador', 'Cave 100 blocos', 60], ['DIAMOND', 'Diamante', 'Ache um diamante', 12], ['END', 'Fim', 'Chegue ao fim', 1.1], ['PET', 'Amigo', 'Doma um lobo', 30]] };
const MINE = { [SID(1)]: { 7001: { FIRST: now - 9 * day, BOSS: now - 5 * day, ALL: now - 2 * day }, 7005: { DIAMOND: now - 1 * day } } };
const calls = { ach: 0, info: 0 };
const mock = http.createServer((q, r) => {
  const u = new URL(q.url, M), sp = u.searchParams; r.setHeader('content-type', 'application/json');
  if (u.pathname === '/openid/login' && q.method === 'POST') { r.setHeader('content-type', 'text/plain'); return r.end('ns:http://specs.openid.net/auth/2.0\nis_valid:true\n'); }
  if (u.pathname.startsWith('/ISteamUser/GetPlayerSummaries')) return r.end(JSON.stringify({ response: { players: sp.get('steamids').split(',').map(id => ({ steamid: id, personaname: 'S' + id.slice(-1), communityvisibilitystate: 3, personastate: 1 })) } }));
  if (u.pathname.startsWith('/IPlayerService/GetOwnedGames')) { const l = LIB[sp.get('steamid')] || {}; return r.end(JSON.stringify({ response: { game_count: Object.keys(l).length, games: Object.entries(l).map(([appid, m]) => ({ appid: +appid, name: NAMES[appid], playtime_forever: m, rtime_last_played: s(now - day) })) } })); }
  if (u.pathname.startsWith('/IWishlistService/GetWishlist')) return r.end(JSON.stringify({ response: { items: [] } }));
  if (u.pathname.startsWith('/ISteamUserStats/GetPlayerAchievements')) {
    calls.ach++; const sid = sp.get('steamid'), appid = sp.get('appid');
    if (sid === SID(2)) { r.statusCode = 403; return r.end(JSON.stringify({ playerstats: { error: 'Profile is not public', success: false } })); }
    if (!SCHEMA[appid]) { r.statusCode = 400; return r.end(JSON.stringify({ playerstats: { error: 'Requested app has no stats', success: false } })); }
    const mine = MINE[sid]?.[appid] || {};
    return r.end(JSON.stringify({ playerstats: { steamID: sid, gameName: NAMES[appid], success: true, achievements: SCHEMA[appid].map(([api]) => ({ apiname: api, achieved: mine[api] ? 1 : 0, unlocktime: mine[api] ? s(mine[api]) : 0 })) } }));
  }
  if (u.pathname.startsWith('/ISteamUserStats/GetSchemaForGame')) { calls.info++; const a = SCHEMA[sp.get('appid')] || []; return r.end(JSON.stringify({ game: { gameName: NAMES[sp.get('appid')], availableGameStats: { achievements: a.map(([api, n, d]) => ({ name: api, displayName: n, description: d, icon: `${M}/img/${api}.svg`, icongray: '', hidden: 0 })) } } })); }
  if (u.pathname.startsWith('/ISteamUserStats/GetGlobalAchievementPercentagesForApp')) { const a = SCHEMA[sp.get('gameid')] || []; return r.end(JSON.stringify({ achievementpercentages: { achievements: a.map(([api, , , p]) => ({ name: api, percent: String(p) })) } })); }
  // loja da Steam (busca pelo nome) e loja + conquistas públicas da Epic
  if (u.pathname === '/store/api/storesearch/') { const t = sp.get('term'); return r.end(JSON.stringify({ items: t === 'God of War Ragnarök' ? [{ type: 'app', id: 7001, name: 'God of War Ragnarök' }] : [] })); }
  if (u.pathname === '/epic/content/alan-wake-2') return r.end(JSON.stringify({ productName: 'Alan Wake 2', namespace: 'abc123abc123abc123', pages: [{ type: 'productHome', _images_: [`${M}/img/AW2.svg`], data: {} }] }));
  if (u.pathname.startsWith('/epic/content/')) { r.statusCode = 404; return r.end('{}'); }
  if (u.pathname === '/epic/ach/abc123abc123abc123/locale/pt-BR') return r.end(JSON.stringify({ totalAchievements: 3, platinumRarity: { percent: 2 }, achievements: [
    { achievement: { unlockedDisplayName: 'Escape da gravidade', unlockedDescription: 'Use um sinalizador', unlockedIconLink: `${M}/img/E1.svg`, rarity: { percent: 22 } } },
    { achievement: { unlockedDisplayName: 'Fim do pesadelo', unlockedDescription: 'Termine o jogo', unlockedIconLink: `${M}/img/E2.svg`, rarity: { percent: 4 } } },
    { achievement: { unlockedDisplayName: 'Sem ícone', unlockedDescription: '', rarity: { percent: 1 } } }] }));
  if (u.pathname.startsWith('/img/')) { r.setHeader('content-type', 'image/svg+xml'); return r.end('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="8" fill="#b8860b"/><path d="M20 18h24v8a12 12 0 0 1-24 0Z" fill="#fff"/></svg>'); }
  r.statusCode = 404; r.end('{}');
}).listen(MOCK);
rmRetry(DATA); fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(DATA + '/discover.json', JSON.stringify({ steamApi: M + '/sapi', steamAssets: M + '/', steamBase: M + '/store', news: [], epic: false, tournaments: false }));
const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC: '0', STEAM_OPENID_URL: M + '/openid/login', STEAM_API_BASE: M, STEAM_API_KEY: 'CHAVE-DE-TESTE', GAMES_SYNC: '0', ACH_SYNC: '0', ACH_GAP_MS: '0', EPIC_CONTENT_BASE: M + '/epic/content', EPIC_ACH_BASE: M + '/epic/ach' }, stdio: 'ignore' });
process.on('exit', () => { try { srv.kill(); } catch { } });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); return { tok: r.token, id: (await call(r.token, 'PATCH', '/me', {})).id, name: n }; };
async function link(U, n) {
  const { url } = await call(U.tok, 'POST', '/integrations/steam/link');
  const rt = new URL(url).searchParams.get('openid.return_to'), u = new URL(rt);
  for (const [k, v] of Object.entries({ 'openid.ns': 'http://specs.openid.net/auth/2.0', 'openid.mode': 'id_res', 'openid.op_endpoint': M + '/openid/login', 'openid.claimed_id': `https://steamcommunity.com/openid/id/${SID(n)}`, 'openid.identity': `https://steamcommunity.com/openid/id/${SID(n)}`, 'openid.return_to': rt, 'openid.response_nonce': 'n' + n, 'openid.assoc_handle': '1', 'openid.signed': 's', 'openid.sig': 'OK' })) u.searchParams.set(k, v);
  await fetch(u);
  return waitFor(async () => (await call(U.tok, 'GET', '/games/me')).steam?.synced_at);
}
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const ana = await reg('ana'), beto = await reg('beto'), estranho = await reg('estranho');
  const g = await call(ana.tok, 'POST', '/guilds', { name: 'Resenha' }); const inv = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).code;
  await call(beto.tok, 'POST', '/invites/' + inv);
  const ch = await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'platinas', type: 0 });
  ok((await call(beto.tok, 'PUT', `/guilds/${g.id}/ach-channel`, { channel_id: ch.id })).status === 403, 'só quem gerencia escolhe o canal das platinas');
  ok((await call(ana.tok, 'PUT', `/guilds/${g.id}/ach-channel`, { channel_id: ch.id })).status === 200, 'dono escolhe o canal das platinas');
  ok(await link(beto, 1), 'beto vincula a Steam');
  await call(beto.tok, 'GET', '/users/@me/achievements');
  ok(await waitFor(async () => (await call(beto.tok, 'GET', '/users/@me/achievements')).steam.state === 'ok'), 'primeira sincronização');
  let f = await call(ana.tok, 'GET', '/achievements/feed');
  ok(f.items.length === 0, 'o que já estava desbloqueado antes do vínculo não aparece (Estrela Cadente 100% antigo)', f.items.map(x => x.title));
  // beto fecha "Blocos & Picaretas" agora (inclui "Fim", 1,1% dos jogadores)
  Object.assign(MINE[SID(1)][7005], { DIG: Date.now(), END: Date.now(), PET: Date.now(), DIAMOND: Date.now() });
  ok((await call(beto.tok, 'POST', '/achievements/sync')).status === 200, 'beto sincroniza');
  f = await call(ana.tok, 'GET', '/achievements/feed');
  const plat = f.items.find(x => x.kind === 'perfect'), rare = f.items.find(x => x.kind === 'rare');
  ok(plat?.title === 'Blocos & Picaretas' && plat.user_id === beto.id, 'ana vê a platina do beto em "Da turma"', f.items.map(x => [x.kind, x.title]));
  ok(rare?.ach?.name && rare.ach.pct < 5, 'e a conquista rara (menos de 5%)', rare?.ach);
  ok(!f.items.some(x => x.ach?.pct >= 5), 'conquistas comuns ficam de fora');
  ok((await call(estranho.tok, 'GET', '/achievements/feed')).items.length === 0, 'quem não é amigo nem divide servidor não vê');
  const msgs = await fetch(BASE + `/api/channels/${ch.id}/messages`, { headers: { authorization: 'Bearer ' + ana.tok } }).then(r => r.json());
  ok(Array.isArray(msgs) && msgs.some(m => m.type === 1 && m.author_id === beto.id && /platinou Blocos & Picaretas/.test(m.content)), 'canal das platinas recebe "beto platinou Blocos & Picaretas"', Array.isArray(msgs) ? msgs.map(m => m.content) : msgs);
  // reações
  let r = await call(ana.tok, 'POST', '/achievements/react', { key: plat.key, emoji: '🔥' });
  ok(r.reactions?.find(x => x.emoji === '🔥')?.count === 1 && r.reactions.find(x => x.emoji === '🔥').me, 'ana reage 🔥', r.reactions);
  r = await call(ana.tok, 'POST', '/achievements/react', { key: plat.key, emoji: '🔥' });
  ok(r.reactions?.find(x => x.emoji === '🔥')?.count === 0, 'reagir de novo tira', r.reactions);
  ok((await call(ana.tok, 'POST', '/achievements/react', { key: plat.key, emoji: '💩' })).status === 400, 'só 🏆 🔥 👏');
  ok((await call(estranho.tok, 'POST', '/achievements/react', { key: plat.key, emoji: '🏆' })).status === 403, 'quem não vê não reage');
  await call(ana.tok, 'POST', '/achievements/react', { key: plat.key, emoji: '🏆' });
  // comparação no perfil: ana também vincula (só tem a Estrela Cadente com 1 minuto, sem conquistas)
  const prof = await call(beto.tok, 'GET', `/users/${ana.id}/achievements`);
  ok(prof.compare && typeof prof.compare === 'object', 'perfil de outra pessoa traz a comparação', prof.compare);
  // tela
  const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 1280, height: 900 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap');
  await p.evaluate(() => window.__lc.go('@me', 'trophies')); await p.waitForSelector('.ach-fcard', { timeout: 8000 }).catch(() => { });
  const cards = await p.$$eval('.ach-fcard', els => els.map(e => e.textContent));
  ok(cards.some(t => t.includes('beto') && t.includes('platinou') && t.includes('Blocos & Picaretas')), 'aba Conquistas mostra "Da turma"', cards);
  ok(await p.$$eval('.ach-fcard.plat .ach-react.on', els => els.some(e => e.textContent.includes('🏆'))), 'a reação 🏆 da ana aparece marcada');
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
} finally { await browser.close(); srv.kill(); mock.close(); rmRetry(DATA); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
