// Seguir canal de anúncios (#143, como o "Seguir" do Discord): os posts de um canal de anúncios (tipo 5) chegam como cópia
// num canal de texto ou de anúncios escolhido de OUTRO servidor. A cópia sai sem @everyone/@here (não chama ninguém lá),
// com o nome do servidor e do canal de onde veio. Seguir e deixar de seguir: quem gerencia canais no servidor que recebe
// (e vê o canal de anúncios). Deixar de seguir não apaga as cópias que já chegaram.
// Publicar (#144): só o post publicado ("Publicar" na mensagem, por quem escreveu ou pela moderação) vai a quem segue.
// Editar a original muda as cópias; apagar deixa nelas "[mensagem original apagada]".
//   POST   /api/channels/:id/follow        { channel_id }  segue o canal de anúncios :id no canal channel_id
//   GET    /api/channels/:id/follows                       o que o canal :id segue (para os ajustes do canal)
//   DELETE /api/follows/:id                                deixa de seguir
//   POST   /api/channels/:id/messages/:mid/publish         publica o post (uma vez): { sent } cópias
// Evento: CHANNEL_FOLLOWS { channel_id } para o servidor que recebe (os ajustes abertos recarregam a lista).
const MAX_PER_TARGET = 10; // canais seguidos por um canal
const MAX_PER_SOURCE = 200; // servidores que recebem de um canal de anúncios
export const GONE = '[mensagem original apagada]';

export function mountFollows(app, d) {
  const { auth, wrap, bad, db, all, get, run, newId, P, CH, chp, can, dispatch, channelAudience, channelFor, canAccessChannel, guildMemberIds, messageObj } = d;
  db.exec(`CREATE TABLE IF NOT EXISTS channel_follows(id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE, target_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    by_id TEXT, created_at INTEGER NOT NULL, UNIQUE(source_id, target_id));
  CREATE INDEX IF NOT EXISTS channel_follows_target ON channel_follows(target_id);
  CREATE INDEX IF NOT EXISTS idx_msg_xsrc ON messages(xsrc) WHERE xsrc IS NOT NULL;`);

  const chan = (id) => get('SELECT c.*, g.name guild_name, g.icon guild_icon FROM channels c LEFT JOIN guilds g ON g.id=c.guild_id WHERE c.id=?', String(id || ''));
  const obj = (f) => {
    const s = chan(f.source_id);
    return { id: f.id, source: s ? { channel_id: s.id, channel_name: s.name, guild_id: s.guild_id, guild_name: s.guild_name || '', guild_icon: s.guild_icon || null } : null,
      target_id: f.target_id, created_at: f.created_at };
  };
  const changed = (target) => dispatch(guildMemberIds(target.guild_id), 'CHANNEL_FOLLOWS', { channel_id: target.id, guild_id: target.guild_id });
  // sem @everyone/@here: no servidor que recebe, a cópia não chama todo mundo
  const strip = (s) => String(s || '').replace(/@(everyone|here)\b/g, '').replace(/[ \t]{2,}/g, ' ').replace(/^[ \t]+|[ \t]+$/gm, '').trim();

  app.post('/api/channels/:id/follow', auth, wrap((req, res) => {
    const src = chan(req.params.id), dst = chan(req.body?.channel_id);
    if (!src || src.type !== 5 || !src.guild_id || !canAccessChannel(req.uid, src)) return bad(res, 'Canal de anúncios não encontrado', 404);
    if (!dst || ![0, 5].includes(dst.type) || !dst.guild_id || !canAccessChannel(req.uid, dst)) return bad(res, 'Escolha um canal de texto de um servidor seu');
    if (dst.guild_id === src.guild_id) return bad(res, 'Escolha um canal de outro servidor');
    if (!can(dst.guild_id, req.uid, P.MANAGE_CHANNELS)) return bad(res, `Para seguir aqui, você precisa poder gerenciar canais em ${dst.guild_name}`, 403);
    if (get('SELECT 1 x FROM channel_follows WHERE source_id=? AND target_id=?', src.id, dst.id)) return bad(res, `#${dst.name} já segue este canal`, 409);
    if (get('SELECT count(*) n FROM channel_follows WHERE target_id=?', dst.id).n >= MAX_PER_TARGET) return bad(res, `#${dst.name} já segue ${MAX_PER_TARGET} canais`);
    if (get('SELECT count(*) n FROM channel_follows WHERE source_id=?', src.id).n >= MAX_PER_SOURCE) return bad(res, 'Este canal já chegou ao limite de servidores que seguem');
    const f = { id: newId(), source_id: src.id, target_id: dst.id, by_id: req.uid, created_at: Date.now() };
    run('INSERT INTO channel_follows(id,source_id,target_id,by_id,created_at) VALUES(?,?,?,?,?)', f.id, f.source_id, f.target_id, f.by_id, f.created_at);
    d.audit?.(dst.guild_id, req.uid, 'channel_follow', null, `#${dst.name} segue #${src.name} (${src.guild_name})`);
    changed(dst);
    res.json(obj(f));
  }));

  app.get('/api/channels/:id/follows', auth, wrap((req, res) => {
    const ch = chan(req.params.id);
    if (!ch || !canAccessChannel(req.uid, ch)) return bad(res, 'Canal não encontrado', 404);
    res.json(all('SELECT * FROM channel_follows WHERE target_id=? ORDER BY created_at', ch.id).map(obj));
  }));

  app.delete('/api/follows/:id', auth, wrap((req, res) => {
    const f = get('SELECT * FROM channel_follows WHERE id=?', String(req.params.id)), dst = f && chan(f.target_id);
    if (!f || !dst) return bad(res, 'Não encontrado', 404);
    if (!can(dst.guild_id, req.uid, P.MANAGE_CHANNELS)) return bad(res, 'Só quem gerencia canais deste servidor deixa de seguir', 403);
    run('DELETE FROM channel_follows WHERE id=?', f.id);
    const src = chan(f.source_id);
    d.audit?.(dst.guild_id, req.uid, 'channel_unfollow', null, `#${dst.name} deixou de seguir #${src?.name || '?'}${src ? ` (${src.guild_name})` : ''}`);
    changed(dst);
    res.json({});
  }));

  // Entrega o post `m` do canal de anúncios `ch` a quem segue. Devolve quantas cópias saíram.
  function deliver(m, ch) {
    if (ch.type !== 5 || (m.type || 0) !== 0) return 0;
    const content = strip(m.content), atts = m.attachments || '[]';
    if (!content && atts === '[]') return 0;
    const src = chan(ch.id), from = JSON.stringify({ message_id: m.id, channel_id: ch.id, guild_id: ch.guild_id, channel_name: ch.name, guild_name: src?.guild_name || '', guild_icon: src?.guild_icon || null });
    let n = 0;
    for (const f of all('SELECT * FROM channel_follows WHERE source_id=?', ch.id)) {
      const dst = chan(f.target_id); if (!dst || ![0, 5].includes(dst.type)) continue;
      const id = newId();
      run('INSERT INTO messages(id,channel_id,author_id,content,created_at,attachments,xpost,xsrc,tone) VALUES(?,?,?,?,?,?,?,?,?)', id, dst.id, m.author_id, content, Date.now(), atts, from, m.id, m.tone || null);
      dispatch(channelAudience(dst), 'MESSAGE_CREATE', { ...messageObj(get('SELECT * FROM messages WHERE id=?', id)), guild_id: dst.guild_id, mentions: [] });
      n++;
    }
    return n;
  }
  const update = (id) => {
    const row = get('SELECT * FROM messages WHERE id=?', id), ch = row && get('SELECT * FROM channels WHERE id=?', row.channel_id);
    if (ch) dispatch(channelAudience(ch), 'MESSAGE_UPDATE', { ...messageObj(row), guild_id: ch.guild_id });
  };
  app.post('/api/channels/:id/messages/:mid/publish', auth, wrap((req, res) => {
    const ch = channelFor(req, res); if (!ch) return;
    const m = get('SELECT * FROM messages WHERE id=? AND channel_id=?', String(req.params.mid), ch.id);
    if (!m) return bad(res, 'Mensagem não encontrada', 404);
    if (ch.type !== 5) return bad(res, 'Só posts de canal de anúncios são publicados');
    if (!(m.author_id === req.uid && chp.chCan(ch, req.uid, CH.SEND)) && !can(ch.guild_id, req.uid, P.MANAGE_MESSAGES)) return bad(res, 'Só quem escreveu ou a moderação publica', 403);
    if (m.pub) return bad(res, 'Este post já foi publicado', 409);
    if ((m.type || 0) !== 0 || m.xpost || /^(📊|📅)/u.test(m.content || '')) return bad(res, 'Esta mensagem não pode ser publicada');
    run('UPDATE messages SET pub=? WHERE id=?', Date.now(), m.id);
    const sent = deliver(m, ch);
    update(m.id);
    res.json({ sent });
  }));
  // a original mudou: as cópias acompanham (também sem @everyone/@here)
  function sourceEdited(m, content) {
    const t = strip(content);
    for (const c of all('SELECT id FROM messages WHERE xsrc=?', m.id)) { run('UPDATE messages SET content=?, edited_at=? WHERE id=?', t, Date.now(), c.id); update(c.id); }
  }
  // a original foi apagada: as cópias ficam com o aviso, sem texto nem anexos
  function sourceGone(mid) {
    for (const c of all('SELECT id FROM messages WHERE xsrc=? AND content<>?', mid, GONE)) { run("UPDATE messages SET content=?, attachments='[]', edited_at=? WHERE id=?", GONE, Date.now(), c.id); update(c.id); }
  }
  return { deliver, strip, sourceEdited, sourceGone };
}
