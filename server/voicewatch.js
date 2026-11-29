// Sino na sala de voz (radar I6): "me avise quando tiver gente". Cada pessoa pede um aviso para uma sala de voz de
// servidor ("quando tiver 2+ / 3+ / 4+ pessoas") ou para uma pessoa ("quando Fulano entrar numa call"). O pedido vale
// uma vez só e some ao avisar, ou vence no horário escolhido pelo app (no máximo 24 h; o padrão é 4 h da manhã).
//
// Regras:
// - sala: só salas de voz de servidor (type 2) em que a pessoa pode entrar; conta só gente de verdade (bot fora);
//   avisa quando o número chega ao pedido com alguém entrando, e não avisa quem já está nessa sala;
// - pessoa: só quem divide um servidor com você ou é seu amigo; só avisa se você pode ver a presença dela (privacidade,
//   invisível, bloqueio) e pode ver a sala onde ela entrou; DMs nunca contam;
// - no máximo MAX_PER_USER pedidos ativos por pessoa e PER_HOUR avisos por hora (quem entra e sai não vira spam);
// - Não perturbe: o aviso chega no app sem som e não vai para o celular (server/push.js).
//
// Rotas:
//   GET    /api/voice-watches                         meus pedidos ativos
//   PUT    /api/voice-watches   { kind: 'room'|'user', target, min? (2-10, só sala), until? (ms) }
//   DELETE /api/voice-watches/:kind/:target
// Eventos: VOICE_WATCHES (a lista, para os aparelhos da pessoa) e VOICE_WATCH_FIRE (o aviso).
export const MAX_PER_USER = 20, PER_HOUR = 6, MAX_MS = 24 * 3600e3, MIN_PEOPLE = 2, MAX_PEOPLE = 10;

export function mountVoiceWatch(app, d) {
  const { auth, wrap, bad, db, all, get, run, dispatch, userPub, push = null, canConnect, canSeeChannel, presenceVisible, isInvisible, blocked,
    shareGuildOrFriend, roomPeople, currentVoice, now = () => Date.now() } = d;
  db.exec(`CREATE TABLE IF NOT EXISTS voice_watches(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL,
    target_id TEXT NOT NULL, min_people INTEGER, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(user_id, kind, target_id));
  CREATE INDEX IF NOT EXISTS voice_watches_target ON voice_watches(kind, target_id);`);
  const fired = new Map(); // uid -> instantes dos avisos da última hora
  const budgetOk = (uid) => { const t = now(), l = (fired.get(uid) || []).filter(x => t - x < 3600e3); fired.set(uid, l); return l.length < PER_HOUR; };
  const sweep = () => run('DELETE FROM voice_watches WHERE expires_at<=?', now());
  // a cada 10 min: tira os vencidos e esquece quem não recebe aviso há mais de 1 h (o mapa não cresce para sempre)
  setInterval(() => { try { sweep(); const t = now(); for (const [u, l] of fired) if (!l.some(x => t - x < 3600e3)) fired.delete(u); } catch (e) { console.error('[sino]', e.message); } }, 10 * 60e3).unref?.();

  function obj(w) {
    const base = { kind: w.kind, target: w.target_id, min: w.min_people || null, expires_at: w.expires_at, created_at: w.created_at };
    if (w.kind === 'room') { const ch = get('SELECT id, name, guild_id FROM channels WHERE id=?', w.target_id); return ch ? { ...base, channel: ch } : null; }
    const u = userPub(w.target_id); return u ? { ...base, user: u } : null;
  }
  const listOf = (uid) => { sweep(); return all('SELECT * FROM voice_watches WHERE user_id=? ORDER BY created_at', uid).map(obj).filter(Boolean); };
  const pushList = (uid) => dispatch([uid], 'VOICE_WATCHES', listOf(uid));

  app.get('/api/voice-watches', auth, wrap((req, res) => res.json(listOf(req.uid))));
  app.put('/api/voice-watches', auth, wrap((req, res) => {
    const b = req.body || {}, kind = b.kind === 'user' ? 'user' : b.kind === 'room' ? 'room' : null, target = String(b.target || '');
    if (!kind || !target) return bad(res, 'Pedido inválido');
    let min = null;
    if (kind === 'room') {
      const ch = get('SELECT * FROM channels WHERE id=?', target);
      if (!ch || ch.type !== 2 || !ch.guild_id || !canConnect(req.uid, ch)) return bad(res, 'Você não pode entrar nessa sala', 403);
      min = Math.round(+b.min || 2); if (!(min >= MIN_PEOPLE && min <= MAX_PEOPLE)) return bad(res, `Escolha de ${MIN_PEOPLE} a ${MAX_PEOPLE} pessoas`);
    } else {
      if (target === req.uid) return bad(res, 'Esse é você');
      if (!userPub(target) || blocked(req.uid, target) || !shareGuildOrFriend(req.uid, target)) return bad(res, 'Pessoa não encontrada', 404);
    }
    const t = now(), until = Math.min(t + MAX_MS, Math.max(t + 60e3, Math.round(+b.until || t + MAX_MS)));
    const has = get('SELECT 1 x FROM voice_watches WHERE user_id=? AND kind=? AND target_id=?', req.uid, kind, target);
    if (!has && get('SELECT COUNT(*) n FROM voice_watches WHERE user_id=? AND expires_at>?', req.uid, t).n >= MAX_PER_USER) return bad(res, `No máximo ${MAX_PER_USER} avisos ao mesmo tempo`);
    run('INSERT INTO voice_watches(user_id, kind, target_id, min_people, expires_at, created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id, kind, target_id) DO UPDATE SET min_people=excluded.min_people, expires_at=excluded.expires_at',
      req.uid, kind, target, min, until, t);
    pushList(req.uid);
    res.json(obj(get('SELECT * FROM voice_watches WHERE user_id=? AND kind=? AND target_id=?', req.uid, kind, target)));
  }));
  app.delete('/api/voice-watches/:kind/:target', auth, wrap((req, res) => {
    run('DELETE FROM voice_watches WHERE user_id=? AND kind=? AND target_id=?', req.uid, String(req.params.kind), String(req.params.target));
    pushList(req.uid); res.json({ ok: true });
  }));

  function fire(w, ch, people, reason, who) {
    if (!budgetOk(w.user_id)) return; // passou do limite da hora: o pedido continua de pé e avisa numa próxima entrada
    run('DELETE FROM voice_watches WHERE user_id=? AND kind=? AND target_id=?', w.user_id, w.kind, w.target_id); // vale uma vez só
    pushList(w.user_id);
    fired.get(w.user_id).push(now());
    const g = get('SELECT id, name FROM guilds WHERE id=?', ch.guild_id);
    const shown = people.filter(u => presenceVisible(w.user_id, u) && !isInvisible(u)), whoU = who && userPub(who);
    const data = { reason, channel: { id: ch.id, name: ch.name, guild_id: ch.guild_id }, guild: g ? { id: g.id, name: g.name } : null,
      count: people.length, people: shown.slice(0, 8).map(userPub).filter(Boolean), ...(reason === 'user' && whoU ? { user: whoU } : {}) };
    dispatch([w.user_id], 'VOICE_WATCH_FIRE', data);
    const title = reason === 'user' && whoU ? `${whoU.display_name} entrou numa call` : `Tem ${people.length} pessoas em ${ch.name}`;
    push?.send(w.user_id, 'watch', { title, body: `${ch.name}${g ? ' · ' + g.name : ''}`, tags: 'bell', path: `/channels/${ch.guild_id}/${ch.id}` });
  }

  // chamado depois que `uid` entrou na sala `cid` (já contado em roomPeople)
  function onJoin(cid, uid) {
    if (!cid || !uid) return;
    const ch = get('SELECT * FROM channels WHERE id=?', cid); if (!ch || !ch.guild_id || ch.type !== 2) return;
    const people = roomPeople(cid), t = now();
    if (!people.includes(uid)) return; // bot ou já saiu
    for (const w of all('SELECT * FROM voice_watches WHERE kind=? AND target_id=? AND expires_at>?', 'room', cid, t)) {
      if (w.user_id === uid || people.includes(w.user_id) || people.length < (w.min_people || 2)) continue;
      if (!canConnect(w.user_id, ch)) continue;
      fire(w, ch, people, 'room', uid);
    }
    for (const w of all('SELECT * FROM voice_watches WHERE kind=? AND target_id=? AND expires_at>?', 'user', uid, t)) {
      if (currentVoice(w.user_id) === cid || blocked(w.user_id, uid) || !presenceVisible(w.user_id, uid) || isInvisible(uid) || !canSeeChannel(w.user_id, ch)) continue;
      fire(w, ch, people, 'user', uid);
    }
  }
  return { onJoin, listOf };
}
