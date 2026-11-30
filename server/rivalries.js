// Rivalidades do grupo (I9): a partir das partidas marcadas no "Times e fila" (tabela lobby_matches, server/lobby.js).
// Por jogo: quem mais ganhou de você, sua melhor dupla (mais vitórias juntos), a maior sequência de vitórias do grupo e as
// últimas 10 partidas. E o "você x Fulano" do perfil. Sem ranking geral do servidor: só comparações entre quem jogou junto.
// O servidor pode desligar (guilds.rivalries = 0): some de tudo, inclusive das "Partidas da noite".
//   GET /api/rivalries?guild=<id>[&user=<id>][&game=<chave>]  -> { enabled, games: [{ game, name, played, wins, nemesis, duo, streak, recent }] }
//   GET /api/rivalries/vs/:uid                                -> { games: [{ game, name, mine, theirs, together, together_wins }] }
const parse = (s) => { try { const v = JSON.parse(s); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };
export const matchObj = (m) => ({ id: m.id, game: m.game, name: m.game_name || m.game, a: parse(m.a), b: parse(m.b), win: m.win, at: m.at });

export function mountRivalries(app, { auth, wrap, bad, get, all, run, userPub }) {
  try { run('ALTER TABLE guilds ADD COLUMN rivalries INTEGER DEFAULT 1'); } catch { /* já existe */ }
  const isMember = (gid, uid) => !!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, uid);
  const enabled = (gid) => get('SELECT rivalries r FROM guilds WHERE id=?', gid)?.r !== 0;

  // estatísticas de uid em uma lista de partidas (todas do mesmo jogo, em ordem de data)
  function statsFor(uid, list) {
    const vs = new Map(), duo = new Map(); let played = 0, wins = 0;
    for (const m of list) {
      const side = m.a.includes(uid) ? 'a' : m.b.includes(uid) ? 'b' : null; if (!side) continue;
      played++; const won = m.win === side; if (won) wins++;
      const mates = (side === 'a' ? m.a : m.b).filter(x => x !== uid), opps = side === 'a' ? m.b : m.a;
      for (const o of opps) { const r = vs.get(o) || { user_id: o, wins: 0, losses: 0 }; won ? r.wins++ : r.losses++; vs.set(o, r); }
      for (const t of mates) { const r = duo.get(t) || { user_id: t, games: 0, wins: 0 }; r.games++; if (won) r.wins++; duo.set(t, r); }
    }
    const nemesis = [...vs.values()].filter(r => r.losses > 0).sort((x, y) => y.losses - x.losses || x.wins - y.wins)[0] || null;
    const best = [...duo.values()].filter(r => r.wins > 0).sort((x, y) => y.wins - x.wins || y.games - x.games)[0] || null;
    return { played, wins, nemesis, duo: best };
  }
  // maior sequência de vitórias seguidas de alguém do grupo naquele jogo
  function bestStreak(list) {
    const cur = new Map(), top = new Map();
    for (const m of list) for (const side of ['a', 'b']) for (const u of m[side]) {
      const n = m.win === side ? (cur.get(u) || 0) + 1 : 0; cur.set(u, n); if (n > (top.get(u) || 0)) top.set(u, n);
    }
    const [user_id, n] = [...top.entries()].sort((x, y) => y[1] - x[1])[0] || [];
    return n >= 2 ? { user_id, n } : null;
  }

  app.get('/api/rivalries', auth, wrap((req, res) => {
    const gid = String(req.query.guild || ''), uid = String(req.query.user || req.uid);
    if (!gid || !isMember(gid, req.uid) || !isMember(gid, uid)) return bad(res, 'Servidor não encontrado', 404);
    if (!enabled(gid)) return res.json({ enabled: false, games: [] });
    const rows = all('SELECT * FROM lobby_matches WHERE scope=? ' + (req.query.game ? 'AND game=? ' : '') + 'ORDER BY at', ...[gid, ...(req.query.game ? [String(req.query.game)] : [])]).map(matchObj);
    const byGame = new Map(); for (const m of rows) { if (!byGame.has(m.game)) byGame.set(m.game, []); byGame.get(m.game).push(m); }
    const games = [];
    for (const [game, list] of byGame) {
      const st = statsFor(uid, list); if (!st.played) continue;
      const mine = list.filter(m => m.a.includes(uid) || m.b.includes(uid));
      games.push({ game, name: list.at(-1).name, ...st, streak: bestStreak(list), recent: mine.slice(-10).reverse() });
    }
    games.sort((x, y) => y.played - x.played);
    const ids = new Set(); for (const g of games) { [g.nemesis?.user_id, g.duo?.user_id, g.streak?.user_id].forEach(x => x && ids.add(x)); for (const m of g.recent) [...m.a, ...m.b].forEach(x => ids.add(x)); }
    res.json({ enabled: true, games, users: [...ids].map(userPub).filter(Boolean) });
  }));
  app.get('/api/rivalries/vs/:uid', auth, wrap((req, res) => {
    const other = String(req.params.uid); if (other === req.uid) return res.json({ games: [] });
    const gids = all('SELECT m1.guild_id g FROM members m1 JOIN members m2 ON m2.guild_id=m1.guild_id JOIN guilds gu ON gu.id=m1.guild_id WHERE m1.user_id=? AND m2.user_id=? AND COALESCE(gu.rivalries,1)<>0', req.uid, other).map(r => r.g);
    const per = new Map();
    for (const gid of gids) for (const m of all('SELECT * FROM lobby_matches WHERE scope=?', gid).map(matchObj)) {
      const me = m.a.includes(req.uid) ? 'a' : m.b.includes(req.uid) ? 'b' : null, ot = m.a.includes(other) ? 'a' : m.b.includes(other) ? 'b' : null;
      if (!me || !ot) continue;
      const r = per.get(m.game) || { game: m.game, name: m.name, mine: 0, theirs: 0, together: 0, together_wins: 0 };
      if (me === ot) { r.together++; if (m.win === me) r.together_wins++; } else if (m.win === me) r.mine++; else r.theirs++;
      r.name = m.name; per.set(m.game, r);
    }
    res.json({ games: [...per.values()].sort((x, y) => (y.mine + y.theirs + y.together) - (x.mine + x.theirs + x.together)) });
  }));
  return { enabled, statsFor, bestStreak };
}
