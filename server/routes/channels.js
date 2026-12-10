// Canais e categorias: criar, editar, excluir, duplicar e permissões por canal/categoria (com sincronia da categoria).
// forum e intents chegam por getter (d.forum, d.intents): são criados mais abaixo no index.js, então só são lidos na hora da requisição
import { slowValue, slowLabel } from '../slowmode.js';

export function mountChannels(app, d) {
  const { auth, wrap, bad, clean, db, all, get, run, newId, lim, P, chp, can, rankOf, ROLE_ABOVE, dispatch, guildMemberIds, audit, voice, leaveVoice, refreshVoicePerms } = d;
  // Channels
  // tipos: 0 texto, 2 voz, 4 categoria, 5 anúncios (só a moderação escreve, por padrão), 15 fórum, 16 galeria (cada post é
  // uma foto ou vídeo; o canal abre em grade), 17 documento (uma página em markdown: server/docchannel.js)
  const CH_TYPES = [0, 2, 4, 5, 15, 16, 17], SLUG_TYPES = [0, 5, 15, 16, 17];
  // categoria como pasta: cor (#rrggbb, '' = sem cor) e ícone (um emoji curto, '' = só a setinha)
  for (const c of ['color TEXT', 'emoji TEXT']) { try { db.exec('ALTER TABLE channels ADD COLUMN ' + c); } catch { /* já existe */ } }
  const catColor = (v) => /^#[0-9a-f]{6}$/i.test(String(v ?? '')) ? String(v).toLowerCase() : '';
  const catEmoji = (v) => [...String(v ?? '').replace(/[\s<>]/g, '')].slice(0, 8).join('').slice(0, 32);
  app.post('/api/guilds/:id/channels', auth, wrap((req, res) => {
    const gid = req.params.id;
    if (!can(gid, req.uid, P.MANAGE_CHANNELS)) return bad(res, 'Sem permissão', 403);
    const type = CH_TYPES.includes(+req.body.type) ? +req.body.type : 0;
    let name = clean(req.body.name, 100);
    if (SLUG_TYPES.includes(type)) name = name.toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, '-');
    name = name || 'novo-canal';
    const id = newId(), pos = (get('SELECT MAX(position) m FROM channels WHERE guild_id=?', gid).m ?? 0) + 1;
    const parent = get('SELECT id FROM channels WHERE id=? AND guild_id=? AND type=4', String(req.body.parent_id ?? ''), gid) ? String(req.body.parent_id) : null;
    { const why = lim.channel(gid, type, type === 4 ? null : parent); if (why) return bad(res, why, 409); }
    run('INSERT INTO channels(id,guild_id,type,name,position,parent_id,created_at) VALUES(?,?,?,?,?,?,?)', id, gid, type, name, pos, parent, Date.now());
    if (type === 4 && (req.body.color || req.body.emoji)) run('UPDATE channels SET color=?,emoji=? WHERE id=?', catColor(req.body.color), catEmoji(req.body.emoji), id);
    if (type === 15) run('UPDATE channels SET forum=? WHERE id=?', JSON.stringify({ tags: [['Discussão', '💬'], ['Dúvida', '❓'], ['Mídia', '🎬'], ['Jogatina', '🎮']].map(([n, e], i) => ({ id: 't' + (i + 1), name: n, emoji: e, color: d.forum.TAG_COLORS[i] })), guidelines: '' }), id); // fórum novo já vem com tags
    dispatch(guildMemberIds(gid), 'CHANNEL_CREATE', get('SELECT * FROM channels WHERE id=?', id));
    audit(gid, req.uid, 'channel_create', id, name);
    res.json({ id });
  }));
  app.patch('/api/channels/:id', auth, wrap((req, res) => {
    const ch = get('SELECT * FROM channels WHERE id=?', req.params.id);
    if (!ch || !ch.guild_id || !can(ch.guild_id, req.uid, P.MANAGE_CHANNELS)) return bad(res, 'Sem permissão', 403);
    const np = req.body.parent_id !== undefined && ch.type !== 4 && ch.type !== 11
      ? (req.body.parent_id && get('SELECT id FROM channels WHERE id=? AND guild_id=? AND type=4', String(req.body.parent_id), ch.guild_id)?.id || null) : undefined;
    if (np && np !== ch.parent_id) { const why = lim.inCategory(np); if (why) return bad(res, why, 409); }
    // sala de voz: limite de pessoas e senha (server/voicerooms.js; o hash da senha nunca vai no canal)
    // modo lento (server/slowmode.js): 0 (desligado) ou de 5 s a 6 h; qualquer outro valor é recusado sem mudar nada
    let slowSet;
    if (req.body.slowmode !== undefined) {
      if (ch.type === 4) return bad(res, 'Categoria não tem modo lento');
      slowSet = slowValue(req.body.slowmode);
      if (slowSet === null) return bad(res, 'Modo lento inválido: use 0 (desligado) ou de 5 segundos a 6 horas');
    }
    // texto (0) <-> anúncios (5): as mensagens ficam; muda só quem escreve por padrão (anúncios: a moderação)
    const toType = req.body.type !== undefined ? +req.body.type : ch.type;
    if (toType !== ch.type && !([0, 5].includes(ch.type) && [0, 5].includes(toType))) return bad(res, 'Só dá para trocar entre canal de texto e canal de anúncios');
    const roomCfg = req.body.user_limit !== undefined || typeof req.body.password === 'string';
    if (roomCfg) { const why = d.vrooms.configure(ch, { user_limit: req.body.user_limit, password: req.body.password }); if (why) return bad(res, why); }
    run('UPDATE channels SET name=?,topic=?,position=? WHERE id=?', clean(req.body.name, 100) || ch.name, req.body.topic !== undefined ? clean(req.body.topic, 1024) : ch.topic, Number.isFinite(+req.body.position) && req.body.position !== undefined ? +req.body.position : ch.position, ch.id);
    // mudar de categoria (null: sem categoria). Sincronizado continua sincronizado: passa a seguir a categoria nova
    const moved = np !== undefined && np !== (ch.parent_id || null);
    if (moved) run('UPDATE channels SET parent_id=? WHERE id=?', np, ch.id);
    const slowChanged = slowSet !== undefined && slowSet !== (ch.slowmode || 0);
    if (slowChanged) run('UPDATE channels SET slowmode=? WHERE id=?', slowSet, ch.id);
    if (toType !== ch.type) run('UPDATE channels SET type=? WHERE id=?', toType, ch.id);
    if (ch.type === 4 && req.body.color !== undefined) run('UPDATE channels SET color=? WHERE id=?', catColor(req.body.color), ch.id);
    if (ch.type === 4 && req.body.emoji !== undefined) run('UPDATE channels SET emoji=? WHERE id=?', catEmoji(req.body.emoji), ch.id);
    dispatch(guildMemberIds(ch.guild_id), 'CHANNEL_UPDATE', get('SELECT * FROM channels WHERE id=?', ch.id));
    if (moved && ch.type === 2) refreshVoicePerms(ch.guild_id); // sala sincronizada passa a seguir a categoria nova: quem está nela é reconferido
    if (roomCfg) audit(ch.guild_id, req.uid, 'channel_update', ch.id, `${ch.name} · ${typeof req.body.password === 'string' ? (req.body.password.trim() ? 'senha da sala trocada' : 'senha da sala tirada') : 'limite da sala: ' + ((+req.body.user_limit | 0) || 'sem limite')}`);
    if (slowChanged) audit(ch.guild_id, req.uid, 'channel_update', ch.id, `${ch.name} · modo lento: ${slowSet ? slowLabel(slowSet) : 'desligado'}`);
    if (toType !== ch.type) audit(ch.guild_id, req.uid, 'channel_update', ch.id, `${ch.name} · virou ${toType === 5 ? 'canal de anúncios' : 'canal de texto'}`);
    if (req.body.name !== undefined || req.body.topic !== undefined) audit(ch.guild_id, req.uid, 'channel_update', ch.id, get('SELECT name FROM channels WHERE id=?', ch.id).name);
    res.json({});
  }));
  // arrastar canais na barra lateral: { order: [{ id, parent_id }] } com todos os canais e categorias do servidor na ordem
  // nova (posts de fórum ficam de fora). As posições viram 0..n; categoria nunca fica dentro de outra. Lista desatualizada
  // (alguém criou/excluiu um canal no meio) volta 409 e o cliente redesenha com a ordem de verdade.
  app.put('/api/guilds/:id/channels/order', auth, wrap((req, res) => {
    const gid = req.params.id;
    if (!can(gid, req.uid, P.MANAGE_CHANNELS)) return bad(res, 'Sem permissão', 403);
    const cur = new Map(all('SELECT id,type,name,position,parent_id FROM channels WHERE guild_id=? AND type<>11', gid).map(c => [c.id, c]));
    const order = Array.isArray(req.body?.order) ? req.body.order : [];
    const ids = order.map(o => String(o?.id ?? ''));
    if (ids.length !== cur.size || new Set(ids).size !== ids.length || ids.some(id => !cur.has(id))) return bad(res, 'A lista de canais mudou; tente de novo', 409);
    const next = order.map((o, i) => {
      const c = cur.get(String(o.id)), p = o.parent_id == null || o.parent_id === '' ? null : String(o.parent_id);
      return { c, position: i, parent_id: c.type === 4 || !p || cur.get(p)?.type !== 4 ? null : p };
    });
    const changed = next.filter(n => n.position !== n.c.position || n.parent_id !== (n.c.parent_id || null));
    if (!changed.length) return res.json({});
    for (const n of changed) if (n.parent_id && n.parent_id !== (n.c.parent_id || null)) { const why = lim.inCategory(n.parent_id); if (why) return bad(res, why, 409); }
    db.exec('BEGIN');
    try { for (const n of changed) run('UPDATE channels SET position=?,parent_id=? WHERE id=?', n.position, n.parent_id, n.c.id); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    dispatch(guildMemberIds(gid), 'CHANNELS_ORDER', { guild_id: gid, order: next.map(n => ({ id: n.c.id, position: n.position, parent_id: n.parent_id })) });
    // trocou de categoria: as salas de voz sincronizadas passam a seguir as permissões da categoria nova
    const moved = changed.filter(n => n.parent_id !== (n.c.parent_id || null));
    if (moved.length) refreshVoicePerms(gid);
    if (moved.length === 1) audit(gid, req.uid, 'channel_update', moved[0].c.id, `${moved[0].c.name} · movido para ${moved[0].parent_id ? cur.get(moved[0].parent_id).name : 'fora das categorias'}`);
    else audit(gid, req.uid, 'channel_update', null, 'ordem dos canais');
    res.json({});
  }));
  app.delete('/api/channels/:id', auth, wrap((req, res) => {
    const ch = get('SELECT * FROM channels WHERE id=?', req.params.id);
    if (!ch || !ch.guild_id || !can(ch.guild_id, req.uid, P.MANAGE_CHANNELS)) return bad(res, 'Sem permissão', 403);
    if (voice.has(ch.id)) for (const u of [...voice.get(ch.id).keys()]) leaveVoice(u, ch.id);
    if (ch.type === 15) d.forum.dropForum(ch.id); // os posts vão junto
    run('UPDATE channels SET parent_id=NULL WHERE parent_id=?', ch.id);
    run('DELETE FROM channels WHERE id=?', ch.id);
    audit(ch.guild_id, req.uid, 'channel_delete', ch.id, ch.name);
    d.intents.onChannelDeleted(ch.id);
    dispatch(guildMemberIds(ch.guild_id), 'CHANNEL_DELETE', { id: ch.id, guild_id: ch.guild_id });
    res.json({});
  }));
  // permissões do canal ou da categoria: { overwrites: [{ target: cargo|'everyone', allow, deny }] } ou { sync: true }
  // (volta a seguir a categoria). Ajustar um canal sincronizado tira a sincronia; na categoria, vale para os sincronizados.
  const chPermsEvent = (ch) => { refreshVoicePerms(ch.guild_id); dispatch(guildMemberIds(ch.guild_id), 'CHANNEL_PERMS', { guild_id: ch.guild_id, channel_id: ch.id, overwrites: chp.overwrites(ch.id), perm_sync: ch.perm_sync ?? 1 }); };
  app.put('/api/channels/:id/perms', auth, wrap((req, res) => {
    const ch = get('SELECT * FROM channels WHERE id=?', req.params.id);
    if (!ch || !ch.guild_id || ch.type === 11 || !can(ch.guild_id, req.uid, P.MANAGE_CHANNELS) || !can(ch.guild_id, req.uid, P.MANAGE_ROLES)) return bad(res, 'Sem permissão', 403);
    // hierarquia: o ajuste de um cargo do seu nível para cima não muda (nem some ao sincronizar)
    const mine = rankOf(ch.guild_id, req.uid), high = new Set(all('SELECT id FROM roles WHERE guild_id=? AND position>=?', ch.guild_id, mine).map(r => r.id));
    if (high.size) {
      const key = (o) => o ? `${(+o.allow | 0) & 15}/${(+o.deny | 0) & 15 & ~((+o.allow | 0) & 15)}` : '0/0';
      const cur = new Map(chp.overwrites(ch.id).map(o => [o.target, o]));
      const next = req.body?.sync === true ? new Map() : new Map((Array.isArray(req.body?.overwrites) ? req.body.overwrites : []).map(o => [String(o?.target || ''), o]));
      if ([...high].some(t => key(cur.get(t)) !== key(next.get(t)))) return bad(res, ROLE_ABOVE, 403);
    }
    if (req.body?.sync === true) {
      if (ch.type === 4 || !ch.parent_id) return bad(res, 'O canal não está numa categoria');
      run('DELETE FROM channel_perms WHERE channel_id=?', ch.id); run('UPDATE channels SET perm_sync=1 WHERE id=?', ch.id);
      audit(ch.guild_id, req.uid, 'channel_perms', ch.id, ch.name + ' · sincronizado com a categoria');
    } else {
      chp.setOverwrites(ch, req.body?.overwrites);
      if (ch.type !== 4) run('UPDATE channels SET perm_sync=0 WHERE id=?', ch.id);
      audit(ch.guild_id, req.uid, 'channel_perms', ch.id, ch.name);
    }
    chPermsEvent(get('SELECT * FROM channels WHERE id=?', ch.id));
    res.json({});
  }));
  // categoria: todos os canais dela voltam a seguir a categoria
  app.post('/api/channels/:id/sync-children', auth, wrap((req, res) => {
    const cat = get('SELECT * FROM channels WHERE id=? AND type=4', req.params.id);
    if (!cat || !can(cat.guild_id, req.uid, P.MANAGE_CHANNELS) || !can(cat.guild_id, req.uid, P.MANAGE_ROLES)) return bad(res, 'Sem permissão', 403);
    const kids = all('SELECT * FROM channels WHERE parent_id=? AND guild_id=? AND type<>11 AND perm_sync=0', cat.id, cat.guild_id);
    for (const k of kids) { run('DELETE FROM channel_perms WHERE channel_id=?', k.id); run('UPDATE channels SET perm_sync=1 WHERE id=?', k.id); chPermsEvent({ ...k, perm_sync: 1 }); }
    if (kids.length) audit(cat.guild_id, req.uid, 'channel_perms', cat.id, `${cat.name} · ${kids.length} canais sincronizados`);
    res.json({ synced: kids.length });
  }));
  // duplicar canal (ou categoria, sem os canais): mesmo tipo, categoria, tópico, permissões e config de fórum; logo abaixo do original
  app.post('/api/channels/:id/duplicate', auth, wrap((req, res) => {
    const ch = get('SELECT * FROM channels WHERE id=?', req.params.id);
    if (!ch || !ch.guild_id || !CH_TYPES.includes(ch.type) || !can(ch.guild_id, req.uid, P.MANAGE_CHANNELS)) return bad(res, 'Sem permissão', 403);
    let name = clean(req.body?.name, 100) || ch.name;
    if (SLUG_TYPES.includes(ch.type)) name = name.toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, '-') || ch.name;
    { const why = lim.channel(ch.guild_id, ch.type, ch.type === 4 ? null : ch.parent_id); if (why) return bad(res, why, 409); }
    const id = newId();
    db.exec('BEGIN');
    try {
      run('UPDATE channels SET position=position+1 WHERE guild_id=? AND position>?', ch.guild_id, ch.position ?? 0);
      run('INSERT INTO channels(id,guild_id,type,name,topic,position,parent_id,created_at,perm_sync) VALUES(?,?,?,?,?,?,?,?,?)', id, ch.guild_id, ch.type, name, ch.topic || '', (ch.position ?? 0) + 1, ch.parent_id, Date.now(), ch.perm_sync ?? 1);
      if (ch.type === 15 && ch.forum) run('UPDATE channels SET forum=? WHERE id=?', ch.forum, id);
      chp.copyOverwrites(ch.id, id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    const ids = guildMemberIds(ch.guild_id);
    for (const c of all('SELECT * FROM channels WHERE guild_id=? AND position>? AND id<>? AND type<>11', ch.guild_id, ch.position ?? 0, id)) dispatch(ids, 'CHANNEL_UPDATE', c);
    dispatch(ids, 'CHANNEL_CREATE', get('SELECT * FROM channels WHERE id=?', id));
    if (chp.overwrites(id).length) chPermsEvent(get('SELECT * FROM channels WHERE id=?', id));
    audit(ch.guild_id, req.uid, 'channel_create', id, name + ' (cópia de ' + ch.name + ')');
    res.json({ id });
  }));
}
