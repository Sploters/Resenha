// "Me lembre disso": lembrete de uma mensagem para mais tarde (no Discord só com Nitro). Clique direito na mensagem →
// Me lembre disso → em 20 min, 1 h, 3 h, amanhã cedo ou num horário escolhido. Na hora, chega o aviso com "Ir para a
// mensagem" em todos os aparelhos abertos e, com o app fechado, no celular (ntfy). Os lembretes ficam na Caixa de
// entrada → Lembretes (os que vão chegar e os que já chegaram nos últimos 7 dias, até a pessoa marcar como feito).
//
// Regras: só mensagens que a pessoa pode ver; na hora de avisar confere de novo (saiu do servidor ou a mensagem foi
// apagada: o lembrete some sem avisar); no máximo MAX_PENDING lembretes esperando por pessoa; de 1 min a 1 ano.
//
// Rotas:
//   GET    /api/reminders                    os meus (esperando e os que chegaram nos últimos 7 dias)
//   POST   /api/reminders  { message_id, due_at (ms), note? }
//   DELETE /api/reminders/:id                cancelar (esperando) ou marcar como feito (já chegou)
// Eventos: REMINDERS (a lista, para os aparelhos da pessoa) e REMINDER_FIRE (o aviso, com a mensagem).
export const MAX_SAVED = 500, MAX_PENDING = 100, MAX_MS = 366 * 864e5, KEEP_MS = 7 * 864e5;
const MIN_MS = +process.env.REMINDERS_MIN_MS || 60e3, TICK_MS = +process.env.REMINDERS_TICK_MS || 15e3; // só os testes mudam (scripts/reminders-test.mjs)

export function mountReminders(app, d) {
  const { auth, wrap, bad, db, all, get, run, newId, dispatch, messageObj, canAccessChannel, push = null, now = () => Date.now(), log = console.log } = d;
  db.exec(`CREATE TABLE IF NOT EXISTS reminders(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL, channel_id TEXT NOT NULL, note TEXT, due_at INTEGER NOT NULL, fired_at INTEGER, created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS reminders_due ON reminders(fired_at, due_at);
  CREATE INDEX IF NOT EXISTS reminders_user ON reminders(user_id, due_at);`);
  // "Salvar mensagem" (sem horário): mesma tabela, saved=1 e due_at=0; nunca dispara aviso. Até MAX_SAVED por pessoa
  try { db.exec('ALTER TABLE reminders ADD COLUMN saved INTEGER NOT NULL DEFAULT 0'); } catch { /* já existe */ }

  const chOf = (cid) => get('SELECT c.id, c.name, c.type, c.guild_id, g.name guild_name FROM channels c LEFT JOIN guilds g ON g.id=c.guild_id WHERE c.id=?', cid);
  // a mensagem só vai junto se a pessoa ainda vê o canal (saiu do servidor, perdeu o acesso: o item fica, sem o conteúdo)
  function obj(r) {
    const ch = chOf(r.channel_id), full = ch && get('SELECT * FROM channels WHERE id=?', r.channel_id), see = !!full && canAccessChannel(r.user_id, full);
    const m = see ? get('SELECT * FROM messages WHERE id=?', r.message_id) : null;
    return { id: r.id, message_id: r.message_id, channel_id: r.channel_id, note: r.note || null, due_at: r.due_at, fired_at: r.fired_at || null, created_at: r.created_at,
      channel: ch && see ? { id: ch.id, name: ch.name, type: ch.type, guild_id: ch.guild_id, guild_name: ch.guild_name || null } : null,
      saved: !!r.saved, gone: !see, message: m ? messageObj(m) : null };
  }
  // no máximo LIST_MAX itens montados (cada um leva a mensagem inteira): os que vão chegar e os que chegaram primeiro, depois as salvas mais novas
  const LIST_MAX = 150;
  const listOf = (uid) => all(`SELECT * FROM reminders WHERE user_id=? AND (fired_at IS NULL OR fired_at>?)
    ORDER BY saved, COALESCE(fired_at, 0) DESC, CASE WHEN saved=1 THEN -created_at ELSE due_at END LIMIT ?`, uid, now() - KEEP_MS, LIST_MAX).map(obj);
  const pushList = (uid) => dispatch([uid], 'REMINDERS', listOf(uid));

  app.get('/api/reminders', auth, wrap((req, res) => res.json(listOf(req.uid))));
  app.post('/api/reminders', auth, wrap((req, res) => {
    const b = req.body || {}, m = b.message_id && get('SELECT id, channel_id FROM messages WHERE id=?', String(b.message_id));
    const ch = m && get('SELECT * FROM channels WHERE id=?', m.channel_id);
    if (!m || !ch || !canAccessChannel(req.uid, ch)) return bad(res, 'Mensagem não encontrada', 404);
    const t = now(), due = Math.round(+b.due_at);
    if (b.saved === true) { // salvar sem horário (a mesma mensagem duas vezes: uma só)
      const had = get('SELECT id FROM reminders WHERE user_id=? AND message_id=? AND saved=1', req.uid, m.id);
      if (!had && get('SELECT COUNT(*) n FROM reminders WHERE user_id=? AND saved=1', req.uid).n >= MAX_SAVED) return bad(res, `No máximo ${MAX_SAVED} mensagens salvas`);
      const sid = had?.id || newId();
      if (!had) run('INSERT INTO reminders(id, user_id, message_id, channel_id, note, due_at, created_at, saved) VALUES(?,?,?,?,?,?,?,1)', sid, req.uid, m.id, m.channel_id, null, 0, t);
      pushList(req.uid);
      return res.json(obj(get('SELECT * FROM reminders WHERE id=?', sid)));
    }
    if (!(due >= t + MIN_MS - 5e3 && due <= t + MAX_MS)) return bad(res, 'Escolha um horário entre 1 minuto e 1 ano a partir de agora');
    if (get('SELECT COUNT(*) n FROM reminders WHERE user_id=? AND fired_at IS NULL AND saved=0', req.uid).n >= MAX_PENDING) return bad(res, `No máximo ${MAX_PENDING} lembretes esperando`);
    // a mesma mensagem de novo: troca o horário em vez de duplicar
    const old = get('SELECT id FROM reminders WHERE user_id=? AND message_id=? AND fired_at IS NULL AND saved=0', req.uid, m.id);
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 200) || null : null;
    const id = old?.id || newId();
    if (old) run('UPDATE reminders SET due_at=?, note=COALESCE(?, note) WHERE id=?', due, note, id);
    else run('INSERT INTO reminders(id, user_id, message_id, channel_id, note, due_at, created_at) VALUES(?,?,?,?,?,?,?)', id, req.uid, m.id, m.channel_id, note, due, t);
    pushList(req.uid);
    res.json(obj(get('SELECT * FROM reminders WHERE id=?', id)));
  }));
  app.delete('/api/reminders/:id', auth, wrap((req, res) => {
    run('DELETE FROM reminders WHERE id=? AND user_id=?', String(req.params.id), req.uid);
    pushList(req.uid); res.json({ ok: true });
  }));

  function tick() {
    const t = now();
    for (const r of all('SELECT * FROM reminders WHERE fired_at IS NULL AND saved=0 AND due_at<=? ORDER BY due_at LIMIT 200', t)) {
      const ch = get('SELECT * FROM channels WHERE id=?', r.channel_id), m = get('SELECT id FROM messages WHERE id=?', r.message_id);
      if (!ch || !m || !canAccessChannel(r.user_id, ch)) { run('DELETE FROM reminders WHERE id=?', r.id); pushList(r.user_id); continue; }
      run('UPDATE reminders SET fired_at=? WHERE id=?', t, r.id);
      const o = obj({ ...r, fired_at: t });
      dispatch([r.user_id], 'REMINDER_FIRE', o);
      pushList(r.user_id);
      const who = o.message?.author?.display_name || 'alguém', where = ch.guild_id ? `#${ch.name}${o.channel?.guild_name ? ' · ' + o.channel.guild_name : ''}` : 'Mensagem direta';
      // pelo celular passa só quem e onde (o texto da mensagem e o recado não vão para o servidor do ntfy, como nos outros avisos)
      push?.send(r.user_id, 'reminder', { title: `Lembrete: mensagem de ${who}`, body: `${where} · toque para abrir`, tags: 'alarm_clock', path: ch.guild_id ? `/channels/${ch.guild_id}/${ch.id}` : `/channels/@me/${ch.id}` });
    }
    run('DELETE FROM reminders WHERE fired_at IS NOT NULL AND fired_at<=?', t - KEEP_MS);
  }
  const timer = setInterval(() => { try { tick(); } catch (e) { log(`[lembretes] ${e.message}`); } }, TICK_MS); timer.unref?.();
  return { tick, listOf };
}
