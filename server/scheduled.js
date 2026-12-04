// Mensagem agendada ("Enviar mais tarde"): escreve agora, sai no horário escolhido, como se a pessoa tivesse mandado
// (pelas mesmas regras do envio normal, conferidas NA HORA de sair: permissão, castigo, regras aceitas, bloqueio).
// Pedido antigo de quem usa o Discord (lá só com bot). No + do campo de mensagem → Enviar mais tarde…; a faixa acima do
// campo mostra as agendadas daquele canal (editar, mandar agora, cancelar).
//
// Regras: até MAX_PENDING agendadas por pessoa, de 1 min a 30 dias; só texto (anexos ficam para depois); se o envio
// falhar por limite de velocidade, tenta de novo nos próximos minutos; barrada pelo modo lento do canal, espera a vez
// dela (ver deliver); se falhar por regra (perdeu a permissão, saiu do servidor…), fica na lista com o motivo e a pessoa
// é avisada (SCHEDULED_FAILED). "Mandar agora" barrado pelo modo lento só responde 429: a agendada continua como estava.
//
// Rotas:
//   GET    /api/scheduled                         as minhas (com o canal)
//   POST   /api/channels/:id/scheduled  { content, send_at (ms), reply_to? }
//   PATCH  /api/scheduled/:id           { content?, send_at? }
//   POST   /api/scheduled/:id/send      manda agora
//   DELETE /api/scheduled/:id
// Eventos: SCHEDULED (a lista, para os aparelhos da pessoa), SCHEDULED_FAILED.
export const MAX_PENDING = 50, MAX_MS = 30 * 864e5, MAX_LEN = 4000, RETRY_MS = 10 * 60e3;

export function mountScheduled(app, d) {
  const { auth, wrap, bad, db, all, get, run, newId, dispatch, canAccessChannel, sendAs, now = () => Date.now(), log = console.log } = d;
  const MIN_MS = +process.env.SCHEDULED_MIN_MS || 60e3, TICK_MS = +process.env.SCHEDULED_TICK_MS || 15e3; // só os testes mudam (scripts/scheduled-test.mjs)
  const SLOW_RETRY_MS = +process.env.SCHEDULED_SLOW_RETRY_MS || 60e3; // barrada pelo modo lento: tenta de novo no máximo depois disto
  db.exec(`CREATE TABLE IF NOT EXISTS scheduled_messages(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE, content TEXT NOT NULL, reply_to TEXT, send_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL, error TEXT, tries INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS scheduled_due ON scheduled_messages(error, send_at);
  CREATE INDEX IF NOT EXISTS scheduled_user ON scheduled_messages(user_id, send_at);`);
  try { db.exec('ALTER TABLE scheduled_messages ADD COLUMN reply_ping INTEGER NOT NULL DEFAULT 1'); } catch { /* já existe */ } // "@ Ligado/Desligado" da resposta
  try { db.exec('ALTER TABLE scheduled_messages ADD COLUMN retry_at INTEGER'); } catch { /* já existe */ } // modo lento: não tenta antes disto

  function obj(s) {
    const ch = get('SELECT c.id, c.name, c.type, c.guild_id, g.name guild_name FROM channels c LEFT JOIN guilds g ON g.id=c.guild_id WHERE c.id=?', s.channel_id);
    return { id: s.id, channel_id: s.channel_id, content: s.content, reply_to: s.reply_to || null, send_at: s.send_at, created_at: s.created_at, error: s.error || null,
      channel: ch ? { id: ch.id, name: ch.name, type: ch.type, guild_id: ch.guild_id, guild_name: ch.guild_name || null } : null };
  }
  const listOf = (uid) => all('SELECT * FROM scheduled_messages WHERE user_id=? ORDER BY send_at', uid).map(obj);
  const pushList = (uid) => dispatch([uid], 'SCHEDULED', listOf(uid));
  const mine = (req) => get('SELECT * FROM scheduled_messages WHERE id=? AND user_id=?', String(req.params.id), req.uid);
  const okWhen = (t) => t >= now() + MIN_MS - 5e3 && t <= now() + MAX_MS;
  const cleanText = (s) => (typeof s === 'string' ? s.replace(/\r\n/g, '\n').trim() : '');

  app.get('/api/scheduled', auth, wrap((req, res) => res.json(listOf(req.uid))));
  app.post('/api/channels/:id/scheduled', auth, wrap((req, res) => {
    const ch = get('SELECT * FROM channels WHERE id=?', String(req.params.id));
    if (!ch || !canAccessChannel(req.uid, ch)) return bad(res, 'Canal não encontrado', 404);
    if (ch.type === 2 || ch.type === 4 || ch.type === 15 || ch.type === 17) return bad(res, 'Este canal não aceita mensagens agendadas');
    const content = cleanText(req.body?.content), t = Math.round(+req.body?.send_at);
    if (!content) return bad(res, 'Escreva a mensagem');
    if (content.length > MAX_LEN) return bad(res, `No máximo ${MAX_LEN} caracteres`);
    if (!okWhen(t)) return bad(res, 'Escolha um horário entre 1 minuto e 30 dias a partir de agora');
    if (get('SELECT COUNT(*) n FROM scheduled_messages WHERE user_id=?', req.uid).n >= MAX_PENDING) return bad(res, `No máximo ${MAX_PENDING} mensagens agendadas`);
    const reply = req.body?.reply_to && /^\d{1,24}$/.test(String(req.body.reply_to)) ? String(req.body.reply_to) : null;
    const id = newId();
    run('INSERT INTO scheduled_messages(id, user_id, channel_id, content, reply_to, send_at, created_at, reply_ping) VALUES(?,?,?,?,?,?,?,?)', id, req.uid, ch.id, content, reply, t, now(), req.body?.reply_ping === false ? 0 : 1);
    pushList(req.uid);
    res.json(obj(get('SELECT * FROM scheduled_messages WHERE id=?', id)));
  }));
  app.patch('/api/scheduled/:id', auth, wrap((req, res) => {
    const s = mine(req); if (!s) return bad(res, 'Mensagem agendada não encontrada', 404);
    const content = req.body?.content !== undefined ? cleanText(req.body.content) : s.content, t = req.body?.send_at !== undefined ? Math.round(+req.body.send_at) : s.send_at;
    if (!content) return bad(res, 'Escreva a mensagem');
    if (content.length > MAX_LEN) return bad(res, `No máximo ${MAX_LEN} caracteres`);
    if (t !== s.send_at && !okWhen(t)) return bad(res, 'Escolha um horário entre 1 minuto e 30 dias a partir de agora');
    run('UPDATE scheduled_messages SET content=?, send_at=?, error=NULL, tries=0, retry_at=NULL WHERE id=?', content, t, s.id);
    pushList(req.uid);
    res.json(obj(get('SELECT * FROM scheduled_messages WHERE id=?', s.id)));
  }));
  app.delete('/api/scheduled/:id', auth, wrap((req, res) => {
    run('DELETE FROM scheduled_messages WHERE id=? AND user_id=?', String(req.params.id), req.uid);
    pushList(req.uid); res.json({ ok: true });
  }));
  app.post('/api/scheduled/:id/send', auth, wrap((req, res) => {
    const s = mine(req); if (!s) return bad(res, 'Mensagem agendada não encontrada', 404);
    const r = deliver(s, true);
    if (r.status !== 200) return res.status(r.status).json(r.data || { error: 'Não deu para enviar' });
    res.json(r.data);
  }));

  // manda uma: sucesso apaga; limite de velocidade tenta de novo; regra quebrada guarda o motivo e avisa
  function deliver(s, manual = false) {
    const r = sendAs(s.user_id, s.channel_id, { content: s.content, ...(s.reply_to ? { reply_to: s.reply_to, reply_ping: s.reply_ping !== 0 } : {}) });
    if (r.status === 200) { run('DELETE FROM scheduled_messages WHERE id=?', s.id); pushList(s.user_id); return r; }
    const why = r.data?.error || 'Não deu para enviar', slow = r.status === 429 && r.data?.slowmode === true;
    if (manual && slow) return r; // "mandar agora" cedo demais: avisa e mantém a agendada como estava
    // modo lento: espera a vez dela, sem prazo de 10 min. Cada recusa quer dizer que a pessoa mandou algo no último
    // intervalo, então a fila anda (várias no mesmo canal saem uma por intervalo, pela ordem do horário). Tenta de novo
    // quando libera, no máximo a cada SLOW_RETRY_MS (desligou ou encurtou no meio: sai em até 1 min); desiste só MAX_MS
    // (30 dias) depois do horário. A recusa não gasta o limite de velocidade da pessoa (server/routes/messages.js)
    if (slow && now() - s.send_at < MAX_MS) {
      run('UPDATE scheduled_messages SET tries=tries+1, retry_at=? WHERE id=?', now() + Math.min(SLOW_RETRY_MS, Math.max(1, +r.data.retry_after || 1) * 1000), s.id);
      return r;
    }
    // outro 429 ("rápido demais"…): 10 min contados do horário ou, se ela esperou o modo lento, de quando ele liberou
    // (desligar o modo lento com várias na fila solta todas de uma vez; as que passam do limite tentam de novo)
    if (!manual && !slow && r.status === 429 && now() - (s.retry_at || s.send_at) < RETRY_MS) { run('UPDATE scheduled_messages SET tries=tries+1 WHERE id=?', s.id); return r; }
    run('UPDATE scheduled_messages SET error=? WHERE id=?', why, s.id);
    pushList(s.user_id);
    if (!manual) dispatch([s.user_id], 'SCHEDULED_FAILED', { ...obj(get('SELECT * FROM scheduled_messages WHERE id=?', s.id)) });
    return r;
  }
  function tick() {
    // as que esperam o modo lento ficam fora até retry_at: não ocupam as 100 da rodada nem atrasam as outras
    for (const s of all('SELECT * FROM scheduled_messages WHERE error IS NULL AND send_at<=? AND (retry_at IS NULL OR retry_at<=?) ORDER BY send_at LIMIT 100', now(), now())) {
      try { deliver(s); } catch (e) { log(`[agendadas] ${e.message}`); }
    }
  }
  const timer = setInterval(() => { try { tick(); } catch (e) { log(`[agendadas] ${e.message}`); } }, TICK_MS); timer.unref?.(); // erro no banco não derruba o servidor
  return { tick, listOf };
}
