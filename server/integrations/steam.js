// Adaptador Steam: OpenID 2.0 (vinculação, sem segredo) + Web API oficial (chave só no servidor, variável STEAM_API_KEY).
// Este é o ÚNICO arquivo que conhece a Steam. Sem scraping, sem endpoints privados, sem credenciais de usuário.
import { PollError } from './errors.js';

const OPENID = () => process.env.STEAM_OPENID_URL || 'https://steamcommunity.com/openid/login';
const API = () => process.env.STEAM_API_BASE || 'https://api.steampowered.com';
const NS = 'http://specs.openid.net/auth/2.0';
const ID_RE = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;
const STATES = ['offline', 'online', 'busy', 'away', 'away', 'online', 'online']; // personastate 0..6
const key = () => process.env.STEAM_API_KEY || '';

// "Entrar na partida": só quando a própria Steam diz que dá para entrar. Grupo de jogo (lobby, qualquer jogo que use os
// grupos da Steam) ou servidor dedicado, este só nos jogos que aceitam o "conectar" da Steam (Source/GoldSrc e Rust).
// Partida oficial de matchmaking (endereço de retransmissão da Steam ou rede interna) e atalho de jogo de fora (número
// gigante) não viram botão. Nada aqui inventa endereço: tudo vem do perfil público da pessoa.
const CONNECT_APPS = new Set(['10', '20', '30', '40', '50', '60', '70', '80', '240', '300', '320', '440', '500', '550', '730', '4000', '17500', '222880', '252490', '447820']);
const LOBBY_RE = /^\d{17,20}$/, SID_RE = /^\d{17}$/, APP_RE = /^\d{1,9}$/, SRV_RE = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/;
const publicIp = (ip) => {
  const p = ip.split('.').map(Number); if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n > 255)) return false;
  const [a, b] = p;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168));
};
const server = (app, v) => { const m = SRV_RE.exec(String(v ?? '')); return m && CONNECT_APPS.has(app) && publicIp(m[1]) && +m[2] > 0 && +m[2] < 65536 ? m[1] + ':' + m[2] : null; };
export function joinOf(s) {
  const app = String(s?.gameid ?? ''); if (!APP_RE.test(app) || app === '0') return null;
  const lobby = String(s.lobbysteamid ?? '');
  if (LOBBY_RE.test(lobby) && !/^0+$/.test(lobby) && SID_RE.test(String(s.steamid ?? ''))) return { app, lobby, sid: String(s.steamid) };
  const srv = server(app, s.gameserverip);
  return srv ? { app, server: srv } : null;
}
// endereço steam:// a partir dos pedaços (validados de novo: chegam pela página pública /api/steam/entrar)
export function joinUrl({ app, lobby, server: srv, sid } = {}) {
  app = String(app ?? ''); if (!APP_RE.test(app) || app === '0') return null;
  if (lobby != null && lobby !== '') return LOBBY_RE.test(String(lobby)) && SID_RE.test(String(sid ?? '')) ? `steam://joinlobby/${app}/${lobby}/${sid}` : null;
  const s = server(app, srv); return s ? `steam://connect/${s}` : null;
}

async function fetchT(url, opts = {}, ms = 10000) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ac.signal }); }
  catch (e) { throw new PollError(e.name === 'AbortError' ? 'tempo esgotado' : 'rede: ' + e.message, 0); }
  finally { clearTimeout(t); }
}

export default {
  id: 'steam', name: 'Steam', capabilities: ['link', 'presence', 'playtime', 'library', 'wishlist', 'achievements'],
  configured: () => !!key(),

  startLink({ returnTo, realm }) {
    const q = new URLSearchParams({ 'openid.ns': NS, 'openid.mode': 'checkid_setup', 'openid.return_to': returnTo, 'openid.realm': realm,
      'openid.identity': NS + '/identifier_select', 'openid.claimed_id': NS + '/identifier_select' });
    return OPENID() + '?' + q;
  },

  // Valida a resposta do OpenID: retorno esperado idêntico, endpoint da Steam, SteamID de 17 dígitos e confirmação direta
  // na Steam (check_authentication), que também invalida o nonce (sem replay).
  async finishLink(query, { returnTo }) {
    const p = (k) => String(query['openid.' + k] ?? '');
    if (p('mode') !== 'id_res') throw new Error('Login na Steam cancelado');
    if (p('ns') !== NS) throw new Error('Resposta OpenID inválida');
    if (p('return_to') !== returnTo) throw new Error('Retorno inesperado');
    if (p('op_endpoint') !== OPENID()) throw new Error('Provedor inesperado');
    const m = ID_RE.exec(p('claimed_id')); if (!m || p('identity') !== p('claimed_id')) throw new Error('SteamID inválido');
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (k.startsWith('openid.')) body.set(k, String(v));
    body.set('openid.mode', 'check_authentication');
    const r = await fetchT(OPENID(), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body }).catch(e => { throw new Error('Não foi possível confirmar com a Steam: ' + e.message); });
    const txt = await r.text();
    if (!r.ok || !/^is_valid\s*:\s*true\s*$/m.test(txt)) throw new Error('A Steam não confirmou o login');
    return { external_id: m[1] };
  },

  // Biblioteca (jogos e horas). Perfil ou "Detalhes do jogo" privados: a Steam responde vazio -> { private: true }
  async library(steamid) {
    if (!key()) throw new PollError('STEAM_API_KEY ausente', 401);
    const r = await fetchT(`${API()}/IPlayerService/GetOwnedGames/v1/?key=${encodeURIComponent(key())}&steamid=${steamid}&include_appinfo=1&include_played_free_games=1`, {}, 20000);
    if (!r.ok) throw new PollError('Steam respondeu ' + r.status, r.status);
    const j = (await r.json().catch(() => null))?.response;
    if (!j || !('game_count' in j)) return { private: true };
    return { games: (j.games || []).filter(g => g.appid).map(g => ({ appid: String(g.appid), title: g.name || null, minutes: +g.playtime_forever || 0, last: g.rtime_last_played ? g.rtime_last_played * 1000 : null })) };
  },
  // Lista de desejos (pública como o perfil). Sem a chave também funciona
  async wishlist(steamid) {
    const r = await fetchT(`${API()}/IWishlistService/GetWishlist/v1/?steamid=${steamid}${key() ? '&key=' + encodeURIComponent(key()) : ''}`, {}, 20000);
    if (!r.ok) throw new PollError('Steam respondeu ' + r.status, r.status);
    const j = (await r.json().catch(() => null))?.response;
    if (!j) throw new PollError('resposta inválida', 502);
    return { items: (j.items || []).filter(x => x.appid).map(x => ({ appid: String(x.appid), added: x.date_added ? x.date_added * 1000 : null, priority: x.priority ?? null })) };
  },

  // Conquistas de um jogo (ISteamUserStats, oficial; nomes em português). { private: true } com perfil/detalhes privados,
  // { none: true } quando o jogo não tem conquistas; senão { total, unlocked: [{ api, at }] }
  async achievements(steamid, appid) {
    if (!key()) throw new PollError('STEAM_API_KEY ausente', 401);
    const r = await fetchT(`${API()}/ISteamUserStats/GetPlayerAchievements/v1/?key=${encodeURIComponent(key())}&steamid=${steamid}&appid=${encodeURIComponent(appid)}&l=brazilian`, {}, 15000);
    const j = (await r.json().catch(() => null))?.playerstats;
    if (r.status === 403 || /not public/i.test(j?.error || '')) return { private: true };
    if (r.status === 400 || (j && j.success === false)) return { none: true }; // "Requested app has no stats"
    if (!r.ok || !j) throw new PollError('Steam respondeu ' + r.status, r.status === 401 ? 401 : r.status);
    const list = j.achievements || [];
    if (!list.length) return { none: true };
    return { total: list.length, unlocked: list.filter(a => a.achieved === 1 || a.achieved === true).map(a => ({ api: String(a.apiname), at: a.unlocktime ? a.unlocktime * 1000 : null })) };
  },
  // nomes, descrições e ícones das conquistas (GetSchemaForGame) + quantos % dos jogadores têm cada uma (raridade)
  async achievementInfo(appid) {
    if (!key()) throw new PollError('STEAM_API_KEY ausente', 401);
    const [sr, pr] = await Promise.all([
      fetchT(`${API()}/ISteamUserStats/GetSchemaForGame/v2/?key=${encodeURIComponent(key())}&appid=${encodeURIComponent(appid)}&l=brazilian`, {}, 15000),
      fetchT(`${API()}/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/?gameid=${encodeURIComponent(appid)}`, {}, 15000).catch(() => null)]);
    if (!sr.ok) throw new PollError('Steam respondeu ' + sr.status, sr.status);
    const g = (await sr.json().catch(() => null))?.game, pct = pr?.ok ? (await pr.json().catch(() => null))?.achievementpercentages?.achievements || [] : [];
    const out = { title: g?.gameName || null, list: {} };
    for (const a of g?.availableGameStats?.achievements || []) out.list[a.name] = { name: a.displayName || a.name, desc: a.description || '', icon: a.icon || null, hidden: !!a.hidden };
    for (const a of pct) if (out.list[a.name]) out.list[a.name].pct = Math.round(+a.percent * 10) / 10;
    return out;
  },

  // Lote de até 100 SteamIDs por chamada (1 requisição atende todos os usuários vinculados)
  async poll(ids) {
    if (!key()) throw new PollError('STEAM_API_KEY ausente', 401);
    const out = new Map();
    for (let i = 0; i < ids.length; i += 100) {
      const url = `${API()}/ISteamUser/GetPlayerSummaries/v2/?key=${encodeURIComponent(key())}&steamids=${ids.slice(i, i + 100).join(',')}`;
      const r = await fetchT(url);
      if (!r.ok) throw new PollError('Steam respondeu ' + r.status, r.status);
      const j = await r.json().catch(() => { throw new PollError('resposta inválida', 502); });
      for (const s of j?.response?.players || []) {
        const pub = s.communityvisibilitystate === 3; // 3 = perfil público; senão a Steam omite o jogo
        out.set(String(s.steamid), { name: s.personaname || null, avatar: s.avatarfull || s.avatarmedium || null, profileUrl: s.profileurl || null,
          state: STATES[s.personastate] || 'unknown', visibility: pub ? 'public' : 'private',
          game: pub && s.gameid ? { id: String(s.gameid), title: s.gameextrainfo || 'Jogo ' + s.gameid } : null, join: pub ? joinOf(s) : null });
      }
    }
    return out;
  },
};
