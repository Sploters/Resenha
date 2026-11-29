// Rascunho que acompanha a pessoa entre aparelhos: o que ela começou a escrever no PC aparece no campo do celular (e
// vice-versa). O app continua guardando no aparelho (lc_drafts) e manda uma cópia para cá alguns segundos depois de parar
// de digitar. Conversas protegidas (E2EE) nunca mandam: o rascunho delas fica só no aparelho. Dá para desligar em
// Configurações → Privacidade e segurança → "Rascunhos em todos os aparelhos" (prefs.syncDrafts === false).
//
// Regras: só canais que a pessoa vê; até MAX_LEN caracteres; até MAX_PER_USER rascunhos (o mais antigo sai); somem
// depois de KEEP_MS sem mexer, e ao enviar a mensagem (o app manda o rascunho vazio).
//
// Rotas:  GET /api/drafts   → [{ channel_id, t, at }]
//         PUT /api/drafts/:cid  { t, at }   (t vazio apaga)
//         DELETE /api/drafts    apaga todos (ao desligar a opção)
// Evento: DRAFT { channel_id, t, at, tab } para os outros aparelhos da pessoa.
export const MAX_LEN = 4000, MAX_PER_USER = 50, KEEP_MS = 30 * 864e5;

export function mountDrafts(app, d) {
  const { auth, wrap, bad, db, all, get, run, dispatch, canAccessChannel, now = () => Date.now() } = d;
  db.exec(`CREATE TABLE IF NOT EXISTS drafts(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    t TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(user_id, channel_id));`);
  app.get('/api/drafts', auth, wrap((req, res) => {
    run('DELETE FROM drafts WHERE user_id=? AND at<?', req.uid, now() - KEEP_MS);
    res.json(all('SELECT channel_id, t, at FROM drafts WHERE user_id=? ORDER BY at DESC LIMIT ?', req.uid, MAX_PER_USER));
  }));
  app.put('/api/drafts/:cid', auth, wrap((req, res) => {
    const ch = get('SELECT * FROM channels WHERE id=?', String(req.params.cid));
    if (!ch || !canAccessChannel(req.uid, ch)) return bad(res, 'Canal não encontrado', 404);
    const t = typeof req.body?.t === 'string' ? req.body.t.slice(0, MAX_LEN) : '', at = Math.min(now(), Math.round(+req.body?.at) || now());
    const cur = get('SELECT at FROM drafts WHERE user_id=? AND channel_id=?', req.uid, ch.id);
    if (cur && cur.at > at) return res.json({ stale: true }); // chegou fora de ordem: vale o mais novo
    if (t.trim()) run('INSERT INTO drafts(user_id, channel_id, t, at) VALUES(?,?,?,?) ON CONFLICT(user_id, channel_id) DO UPDATE SET t=excluded.t, at=excluded.at', req.uid, ch.id, t, at);
    else run('DELETE FROM drafts WHERE user_id=? AND channel_id=?', req.uid, ch.id);
    const n = get('SELECT COUNT(*) n FROM drafts WHERE user_id=?', req.uid).n;
    if (n > MAX_PER_USER) run('DELETE FROM drafts WHERE user_id=? AND channel_id IN (SELECT channel_id FROM drafts WHERE user_id=? ORDER BY at LIMIT ?)', req.uid, req.uid, n - MAX_PER_USER);
    dispatch([req.uid], 'DRAFT', { channel_id: ch.id, t: t.trim() ? t : '', at, tab: req.get('x-lc-tab') || null });
    res.json({ ok: true });
  }));
  app.delete('/api/drafts', auth, wrap((req, res) => { run('DELETE FROM drafts WHERE user_id=?', req.uid); res.json({ ok: true }); }));
}
