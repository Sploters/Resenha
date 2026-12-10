// Servidores: criar, editar, excluir; membros (expulsar, banir, castigo, apelido, cargos), moderação de voz, registro de
// auditoria, jogos do servidor e cargos (com a hierarquia: só se mexe em quem/no que está abaixo).
// activity chega por getter (d.activity): é criado mais abaixo no index.js, então só é lido na hora da requisição
import { sfuModerate } from '../sfuapi.js';
import { fileImageType } from '../eventart.js';

export function mountGuilds(app, d) {
  const ACCESS_MODES = ['invite', 'apply', 'public']; // Config. do servidor › Acesso: "Só por convite" (o padrão) e "Pedir para entrar"
  const { auth, wrap, bad, clean, db, all, get, run, newId, tx, lim, P, CH, chp, can, memberPerms, rankOf, outranks, ABOVE, ROLE_ABOVE, renumberRoles, dispatch, send, guildMemberIds, channelAudience, guildFull, memberObj, vsObj, getUser, userPub, audit, auditSince, AUDIT_DAYS, isFileUrl, cssColor, voice, leaveVoice, currentVoice, refreshVoicePerms, dropViewers, removeMember, allowMove, modStopStream } = d;
  const CH_ALL = chp.CH_ALL; // tudo nos canais (server/chperms.js)
  const CH_VIEW = d.CH_VIEW || 64, ROLE_CH = CH_ALL | CH_VIEW; // "Ver os canais" do cargo (servidor privado, server/index.js canView)
  // /files/<arquivo>/<nome> -> os primeiros bytes do arquivo são de uma imagem (PNG, JPG, WebP, GIF ou AVIF)
  const isImageFile = (url) => !!fileImageType(d.UPLOAD_DIR, url);
  function createGuild(owner, name) {
    const gid = newId(), now = Date.now();
    run('INSERT INTO guilds(id,name,owner_id,created_at) VALUES(?,?,?,?)', gid, name, owner, now);
    run('INSERT INTO members(guild_id,user_id,joined_at) VALUES(?,?,?)', gid, owner, now);
    const cat1 = newId(), cat2 = newId();
    run('INSERT INTO channels(id,guild_id,type,name,position,created_at) VALUES(?,?,4,?,0,?)', cat1, gid, 'Canais de texto', now);
    run('INSERT INTO channels(id,guild_id,type,name,position,created_at) VALUES(?,?,4,?,10,?)', cat2, gid, 'Canais de voz', now);
    run('INSERT INTO channels(id,guild_id,type,name,position,parent_id,created_at) VALUES(?,?,0,?,1,?,?)', newId(), gid, 'geral', cat1, now);
    run('INSERT INTO channels(id,guild_id,type,name,position,parent_id,created_at) VALUES(?,?,2,?,11,?,?)', newId(), gid, 'Geral', cat2, now);
    return gid;
  }

  // Guilds
  app.post('/api/guilds', auth, wrap((req, res) => {
    const name = clean(req.body.name, 100); if (!name) return bad(res, 'Nome obrigatório');
    { const why = lim.guildJoin(req.uid); if (why) return bad(res, why, 409); }
    const gid = createGuild(req.uid, name);
    dispatch([req.uid], 'GUILD_CREATE', guildFull(gid));
    res.json({ id: gid });
  }));
  app.patch('/api/guilds/:id', auth, wrap((req, res) => {
    const g = get('SELECT * FROM guilds WHERE id=?', req.params.id);
    if (!g || !can(g.id, req.uid, P.MANAGE_GUILD)) return bad(res, 'Sem permissão', 403);
    if (req.body.owner_id !== undefined) { // transferir propriedade (só o dono atual)
      if (g.owner_id !== req.uid) return bad(res, 'Apenas o dono pode transferir o servidor', 403);
      if (!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', g.id, String(req.body.owner_id))) return bad(res, 'Membro inválido');
      run('UPDATE guilds SET owner_id=? WHERE id=?', String(req.body.owner_id), g.id);
    }
    const b = req.body, file = (v, old) => v === undefined ? old : (isFileUrl(v) ? v : null);
    // como as pessoas entram (Config. do servidor › Acesso): 'invite' (o padrão) ou 'apply', com até 5 perguntas
    if (b.access_mode !== undefined && !ACCESS_MODES.includes(b.access_mode)) return bad(res, 'Modo de acesso inválido');
    let qs;
    if (b.apply_questions !== undefined) {
      if (!Array.isArray(b.apply_questions) || b.apply_questions.length > 5) return bad(res, 'Até 5 perguntas');
      qs = b.apply_questions.map(q => String(q ?? '').trim()).filter(Boolean);
      if (qs.some(q => q.length > 200)) return bad(res, 'Cada pergunta pode ter até 200 caracteres');
    }
    // ícone e banner novos: só imagem de verdade (pelos primeiros bytes do arquivo enviado). Um .txt (ou texto com nome .png)
    // virava capa quebrada na lateral e na Boas-vindas
    for (const k of ['icon', 'banner']) if (b[k] && isFileUrl(b[k]) && b[k] !== g[k] && !isImageFile(b[k])) return bad(res, 'O ícone e o banner precisam ser uma imagem (PNG, JPG, WebP, GIF ou AVIF)');
    run('UPDATE guilds SET name=?,icon=?,banner=?,description=?,accent=? WHERE id=?', clean(b.name, 100) || g.name, file(b.icon, g.icon), file(b.banner, g.banner),
      b.description !== undefined ? clean(b.description, 300) : g.description, b.accent !== undefined ? cssColor(b.accent) ?? g.accent : g.accent, g.id);
    if (b.invite_all !== undefined) run('UPDATE guilds SET invite_all=? WHERE id=?', b.invite_all ? 1 : 0, g.id); // membros sem cargo podem convidar
    if (b.rivalries !== undefined) run('UPDATE guilds SET rivalries=? WHERE id=?', b.rivalries ? 1 : 0, g.id); // Rivalidades do grupo (I9)
    if (b.access_mode !== undefined && b.access_mode !== g.access_mode) { run('UPDATE guilds SET access_mode=? WHERE id=?', b.access_mode, g.id); audit(g.id, req.uid, 'access_mode', null, b.access_mode); }
    if (qs) run('UPDATE guilds SET apply_questions=? WHERE id=?', JSON.stringify(qs), g.id);
    const n = get('SELECT * FROM guilds WHERE id=?', g.id);
    audit(g.id, req.uid, req.body.owner_id !== undefined ? 'guild_transfer' : 'guild_update', req.body.owner_id !== undefined ? String(req.body.owner_id) : null, n.name);
    dispatch(guildMemberIds(g.id), 'GUILD_UPDATE', { id: n.id, name: n.name, icon: n.icon, banner: n.banner, description: n.description, accent: n.accent, owner_id: n.owner_id, invite_all: n.invite_all, apply_questions: n.apply_questions, rivalries: n.rivalries, access_mode: n.access_mode, everyone_perms: n.everyone_perms, everyone_view: n.everyone_view });
    res.json({});
  }));
  app.delete('/api/guilds/:id', auth, wrap((req, res) => {
    const g = get('SELECT * FROM guilds WHERE id=?', req.params.id);
    if (!g || g.owner_id !== req.uid) return bad(res, 'Apenas o dono pode excluir', 403);
    const ids = guildMemberIds(g.id);
    for (const [cid, m] of voice) for (const u of [...m.keys()]) if (get('SELECT 1 x FROM channels WHERE id=? AND guild_id=?', cid, g.id)) leaveVoice(u, cid);
    run('DELETE FROM guilds WHERE id=?', g.id);
    dispatch(ids, 'GUILD_DELETE', { id: g.id }); dropViewers(g.id);
    res.json({});
  }));
  app.delete('/api/guilds/:id/members/:uid', auth, wrap((req, res) => {
    const gid = req.params.id, target = req.params.uid === 'me' ? req.uid : req.params.uid;
    const g = get('SELECT * FROM guilds WHERE id=?', gid);
    if (!g) return bad(res, 'Servidor não encontrado', 404);
    if (target === g.owner_id) return bad(res, 'O dono não pode sair/ser expulso; exclua o servidor', 400);
    if (target !== req.uid && !can(gid, req.uid, P.KICK)) return bad(res, 'Sem permissão', 403);
    if (target !== req.uid && !outranks(gid, req.uid, target)) return bad(res, ABOVE, 403);
    removeMember(gid, target, target !== req.uid);
    if (target !== req.uid) audit(gid, req.uid, 'member_kick', target, clean(req.query.reason, 300));
    res.json({});
  }));
  // Banimentos
  app.get('/api/guilds/:id/bans', auth, wrap((req, res) => {
    if (!can(req.params.id, req.uid, P.BAN)) return bad(res, 'Sem permissão', 403);
    res.json(all('SELECT user_id,reason,by_id,created_at FROM bans WHERE guild_id=? ORDER BY created_at DESC', req.params.id).map(b => ({ ...b, user: userPub(b.user_id) })));
  }));
  app.put('/api/guilds/:id/bans/:uid', auth, wrap((req, res) => {
    const gid = req.params.id, target = req.params.uid, g = get('SELECT * FROM guilds WHERE id=?', gid);
    if (!g || !can(gid, req.uid, P.BAN)) return bad(res, 'Sem permissão', 403);
    if (target === g.owner_id || target === req.uid || !getUser(target)) return bad(res, 'Não é possível banir este usuário');
    if (!outranks(gid, req.uid, target)) return bad(res, ABOVE, 403);
    const reason = clean(req.body.reason, 300);
    run('INSERT INTO bans(guild_id,user_id,reason,by_id,created_at) VALUES(?,?,?,?,?) ON CONFLICT(guild_id,user_id) DO UPDATE SET reason=excluded.reason', gid, target, reason, req.uid, Date.now());
    if (get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, target)) removeMember(gid, target, true);
    if (req.body.delete_messages) { // apaga as mensagens das últimas 24 h
      for (const m of all('SELECT m.*, c.name ch_name FROM messages m JOIN channels c ON c.id=m.channel_id WHERE c.guild_id=? AND m.author_id=? AND m.created_at>?', gid, target, Date.now() - 86400000)) {
        run('DELETE FROM messages WHERE id=?', m.id);
        d.msglog.record('delete', { id: m.channel_id, guild_id: gid, name: m.ch_name }, m, req.uid);
        dispatch(guildMemberIds(gid), 'MESSAGE_DELETE', { id: m.id, channel_id: m.channel_id, guild_id: gid });
      }
    }
    audit(gid, req.uid, 'member_ban', target, reason);
    res.json({});
  }));
  app.delete('/api/guilds/:id/bans/:uid', auth, wrap((req, res) => {
    if (!can(req.params.id, req.uid, P.BAN)) return bad(res, 'Sem permissão', 403);
    run('DELETE FROM bans WHERE guild_id=? AND user_id=?', req.params.id, req.params.uid);
    audit(req.params.id, req.uid, 'member_unban', req.params.uid);
    res.json({});
  }));
  // jogos que a galera do servidor mais joga (cabeçalho do servidor e cartão de convite; server/activity.js → guildGames)
  app.get('/api/guilds/:id/games', auth, wrap((req, res) => {
    if (!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', req.params.id, req.uid)) return bad(res, 'Sem permissão', 403);
    // ?limit: a página "Boas-vindas" pede mais (mostra 8 e "+N"); playing: quantos jogam agora, somando os jogos da lista
    const games = d.activity.guildGames(req.params.id, { limit: Math.max(1, Math.min(30, Math.round(+req.query.limit) || 8)) });
    res.json({ games, playing: games.reduce((n, x) => n + (x.playing || 0), 0) });
  }));
  // "Jogos populares" da página Boas-vindas (server/activity.js → popularGames): só quem ainda é membro conta e aparece
  // (decidido a cada pedido: quem sai some na hora); me: se quem pede aparece na lista
  app.get('/api/guilds/:id/popular-games', auth, wrap((req, res) => {
    const gid = String(req.params.id), ids = all('SELECT user_id FROM members WHERE guild_id=?', gid).map(r => r.user_id);
    if (!ids.includes(req.uid)) return bad(res, 'Sem permissão', 403);
    const mem = new Set(ids);
    res.json(d.activity.popularGames(gid, { open: (u) => mem.has(u), me: req.uid, limit: 6 })); // até 6: 2 linhas de 3 na Boas-vindas
  }));
  // pódio da turma (server/activity.js → guildRanking, 1 vez por dia): lista dos 5 primeiros que ainda são membros (quem
  // sai some na hora; o de baixo sobe), com o tempo de jogo, o último jogo e os jogos do mais jogado para o menos; me: a
  // linha de quem pede, quando está no ranking fora dos 5. A atividade é sempre visível: a privacidade da presença vale só
  // para o status online. Com menos de 3 pessoas, vazio: o bloco some
  app.get('/api/guilds/:id/podium', auth, wrap((req, res) => {
    const gid = String(req.params.id), ids = all('SELECT user_id FROM members WHERE guild_id=?', gid).map(r => r.user_id);
    if (!ids.includes(req.uid)) return bad(res, 'Sem permissão', 403);
    const mem = new Set(ids);
    const list = d.activity.guildRanking(gid).filter(p => mem.has(p.uid));
    if (list.length < 3) return res.json({ podium: [], me: null, min: 3 });
    const row = (p, i) => ({ user_id: p.uid, place: i + 1, pts: p.pts, play: p.play || 0, last: p.lastGame ? { platform: p.lastGame.platform, game: p.lastGame.game } : null,
      games: (p.games || []).map(x => ({ platform: x.platform, game: x.game, play: x.play })) });
    const mi = list.findIndex(p => p.uid === req.uid);
    res.json({ podium: list.slice(0, 5).map(row), me: mi >= 5 ? row(list[mi], mi) : null, min: 3 });
  }));
  app.get('/api/guilds/:id/audit', auth, wrap((req, res) => {
    if (!can(req.params.id, req.uid, P.MANAGE_GUILD)) return bad(res, 'Sem permissão', 403);
    const rows = req.query.before ? all('SELECT * FROM audit_log WHERE guild_id=? AND id<? AND created_at>=? ORDER BY id DESC LIMIT 100', req.params.id, String(req.query.before), auditSince())
      : all('SELECT * FROM audit_log WHERE guild_id=? AND created_at>=? ORDER BY id DESC LIMIT 100', req.params.id, auditSince());
    const ids = new Set(rows.flatMap(r => [r.actor_id, r.target_id]).filter(Boolean));
    res.json({ entries: rows, users: [...ids].map(userPub).filter(Boolean), keep_days: AUDIT_DAYS });
  }));
  app.patch('/api/guilds/:id/members/:uid', auth, wrap((req, res) => {
    const gid = req.params.id, target = req.params.uid === 'me' ? req.uid : req.params.uid;
    const own = target === req.uid;
    if (!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, req.uid)) return bad(res, 'Sem permissão', 403);
    if (!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, target)) return bad(res, 'Membro não encontrado', 404);
    if (req.body.nickname !== undefined) {
      if (!own && !can(gid, req.uid, P.MANAGE_ROLES)) return bad(res, 'Sem permissão', 403);
      if (!own && !outranks(gid, req.uid, target)) return bad(res, ABOVE, 403);
      run('UPDATE members SET nickname=? WHERE guild_id=? AND user_id=?', clean(req.body.nickname, 32) || null, gid, target);
    }
    if (req.body.timeout_until !== undefined) { // castigo (null = remover)
      const g = get('SELECT owner_id FROM guilds WHERE id=?', gid);
      if (!can(gid, req.uid, P.MODERATE) || own || target === g.owner_id) return bad(res, 'Sem permissão', 403);
      if (!outranks(gid, req.uid, target)) return bad(res, ABOVE, 403);
      const until = req.body.timeout_until ? Math.min(+req.body.timeout_until, Date.now() + 28 * 86400000) : null;
      if (until !== null && !(until > Date.now())) return bad(res, 'Duração inválida');
      run('UPDATE members SET timeout_until=? WHERE guild_id=? AND user_id=?', until, gid, target);
      if (until) { const c = currentVoice(target); if (c && get('SELECT 1 x FROM channels WHERE id=? AND guild_id=?', c, gid)) leaveVoice(target, c); }
      audit(gid, req.uid, until ? 'member_timeout' : 'member_timeout_remove', target, until ? new Date(until).toISOString() + (req.body.reason ? ' — ' + clean(req.body.reason, 300) : '') : '');
    }
    if (Array.isArray(req.body.roles)) {
      if (!can(gid, req.uid, P.MANAGE_ROLES)) return bad(res, 'Sem permissão', 403);
      if (!own && !outranks(gid, req.uid, target)) return bad(res, ABOVE, 403);
      // só entram e saem cargos abaixo do seu; os que estão acima ficam como estavam
      const mine = rankOf(gid, req.uid), want = new Set(req.body.roles.map(String));
      const cur = new Set(all('SELECT role_id FROM member_roles WHERE guild_id=? AND user_id=?', gid, target).map(r => r.role_id));
      const roles = all('SELECT id,name,position FROM roles WHERE guild_id=?', gid);
      if (roles.some(r => want.has(r.id) !== cur.has(r.id) && r.position >= mine)) return bad(res, ROLE_ABOVE, 403);
      audit(gid, req.uid, 'member_roles', target, roles.filter(r => want.has(r.id)).sort((a, b) => b.position - a.position).map(r => r.name).join(', ') || '(nenhum)');
      run('DELETE FROM member_roles WHERE guild_id=? AND user_id=?', gid, target);
      for (const r of roles) if (want.has(r.id)) run('INSERT OR IGNORE INTO member_roles VALUES(?,?,?)', gid, target, r.id);
    }
    dispatch(guildMemberIds(gid), 'MEMBER_UPDATE', { guild_id: gid, ...memberObj(gid, target) });
    if (Array.isArray(req.body.roles)) refreshVoicePerms(gid);
    res.json({});
  }));
  // Moderação de voz (Moderar voz + hierarquia): mutar/ensurdecer para o servidor (vale em todas as salas e continua ao
  // sair e voltar, até alguém tirar), mover para outra sala, desconectar da chamada e fechar a transmissão de tela
  try { db.exec('ALTER TABLE members ADD COLUMN voice_mute INTEGER DEFAULT 0'); } catch { }
  try { db.exec('ALTER TABLE members ADD COLUMN voice_deaf INTEGER DEFAULT 0'); } catch { }
  app.patch('/api/guilds/:id/voice/:uid', auth, wrap((req, res) => {
    const gid = req.params.id, target = req.params.uid, b = req.body || {};
    if (!can(gid, req.uid, P.VOICE_MOD)) return bad(res, 'Sem permissão', 403);
    if (!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, target)) return bad(res, 'Membro não encontrado', 404);
    if (!outranks(gid, req.uid, target)) return bad(res, target === req.uid ? 'Use os seus próprios botões de microfone e fone' : ABOVE, 403);
    const c = currentVoice(target), ch = c && get('SELECT * FROM channels WHERE id=?', c), here = ch?.guild_id === gid ? ch : null;
    const st = here && voice.get(c).get(target);
    if (typeof b.mute === 'boolean' || typeof b.deaf === 'boolean') {
      const cur = get('SELECT voice_mute m, voice_deaf d FROM members WHERE guild_id=? AND user_id=?', gid, target);
      const mute = typeof b.mute === 'boolean' ? b.mute : !!cur.m, deaf = typeof b.deaf === 'boolean' ? b.deaf : !!cur.d;
      run('UPDATE members SET voice_mute=?, voice_deaf=? WHERE guild_id=? AND user_id=?', mute ? 1 : 0, deaf ? 1 : 0, gid, target);
      if (mute !== !!cur.m) audit(gid, req.uid, mute ? 'voice_mute' : 'voice_unmute', target);
      if (deaf !== !!cur.d) audit(gid, req.uid, deaf ? 'voice_deaf' : 'voice_undeaf', target);
      if (st) {
        st.modMute = mute; st.modDeaf = deaf; sfuModerate(c, target, { mute: mute || !!st.noSpeak, deaf });
        dispatch(channelAudience(here), 'VOICE_STATE', { ...vsObj(c, target, st), guild_id: gid });
      }
    }
    if (b.stop_stream === true) {
      if (!st) return bad(res, 'A pessoa não está numa sala de voz deste servidor', 409);
      if (!st.screen) return bad(res, 'A pessoa não está transmitindo', 409);
      send(st.ws, 'VOICE_MODERATED', { action: 'stop_stream', channel_id: c, by: req.uid });
      modStopStream(c, target);
      audit(gid, req.uid, 'voice_stop_stream', target, here.name);
    }
    if (b.channel_id !== undefined || b.disconnect === true) {
      if (!st) return bad(res, 'A pessoa não está numa sala de voz deste servidor', 409);
      if (b.disconnect === true) {
        send(st.ws, 'VOICE_MODERATED', { action: 'disconnect', channel_id: c, by: req.uid });
        leaveVoice(target, c, 'kicked');
        audit(gid, req.uid, 'voice_disconnect', target, here.name);
      } else {
        const to = get('SELECT * FROM channels WHERE id=? AND guild_id=? AND type=2', String(b.channel_id), gid);
        if (!to) return bad(res, 'Sala de voz não encontrada');
        if (to.id !== c) {
          // o app da pessoa entra na sala nova sozinho (a mídia é refeita lá); sala trancada para ela também vale para quem move
          if (!chp.chCan(to, req.uid, CH.CONNECT)) return bad(res, 'Você não pode entrar nessa sala, então não pode mover ninguém para ela', 403);
          allowMove(target, to.id); // pode ser uma sala trancada para a pessoa: entra mesmo assim, só desta vez
          send(st.ws, 'VOICE_MODERATED', { action: 'move', channel_id: to.id, from: c, by: req.uid });
          audit(gid, req.uid, 'voice_move', target, `${here.name} → ${to.name}`);
        }
      }
    }
    res.json({});
  }));
  // Roles
  app.post('/api/guilds/:id/roles', auth, wrap((req, res) => {
    if (!can(req.params.id, req.uid, P.MANAGE_ROLES)) return bad(res, 'Sem permissão', 403);
    const gid = req.params.id, id = newId(), perms = Number(req.body.perms) | 0;
    if (perms & ~memberPerms(gid, req.uid)) return bad(res, 'Você não pode dar uma permissão que não tem', 403);
    { const why = lim.role(gid); if (why) return bad(res, why, 409); }
    // cargo novo entra no fim da lista (posição 1), abaixo de quem criou; os outros sobem uma posição
    const ids = guildMemberIds(gid);
    tx(() => {
      run('UPDATE roles SET position=position+1 WHERE guild_id=?', gid);
      run('INSERT INTO roles(id,guild_id,name,color,perms,position) VALUES(?,?,?,?,?,?)', id, gid, clean(req.body.name, 50) || 'novo cargo', clean(req.body.color, 9) || '#99aab5', perms, 1);
    });
    for (const r of all('SELECT * FROM roles WHERE guild_id=?', gid)) dispatch(ids, 'ROLE_UPDATE', { guild_id: gid, role: r });
    audit(req.params.id, req.uid, 'role_create', id, clean(req.body.name, 50) || 'novo cargo');
    res.json({ id });
  }));
  app.patch('/api/roles/:id', auth, wrap((req, res) => {
    const r = get('SELECT * FROM roles WHERE id=?', req.params.id);
    if (!r || !can(r.guild_id, req.uid, P.MANAGE_ROLES)) return bad(res, 'Sem permissão', 403);
    if (r.position >= rankOf(r.guild_id, req.uid)) return bad(res, ROLE_ABOVE, 403);
    if (req.body.perms !== undefined && ((Number(req.body.perms) | 0) ^ r.perms) & ~memberPerms(r.guild_id, req.uid)) return bad(res, 'Você não pode dar ou tirar uma permissão que não tem', 403);
    // ch_allow: o que o cargo devolve nos canais quando o @everyone não tem (servidor privado). Nunca passa do que todo
    // membro teria num servidor aberto, então basta poder gerenciar este cargo
    if (req.body.ch_allow !== undefined && !Number.isInteger(req.body.ch_allow)) return bad(res, 'Permissões nos canais inválidas');
    const chAllow = req.body.ch_allow !== undefined ? req.body.ch_allow & ROLE_CH : (r.ch_allow | 0);
    run('UPDATE roles SET name=?,color=?,perms=?,ch_allow=? WHERE id=?', clean(req.body.name, 50) || r.name, clean(req.body.color, 9) || r.color, req.body.perms !== undefined ? Number(req.body.perms) | 0 : r.perms, chAllow, r.id);
    dispatch(guildMemberIds(r.guild_id), 'ROLE_UPDATE', { guild_id: r.guild_id, role: get('SELECT * FROM roles WHERE id=?', r.id) });
    audit(r.guild_id, req.uid, 'role_update', r.id, get('SELECT name FROM roles WHERE id=?', r.id).name);
    refreshVoicePerms(r.guild_id); // virar administrador / gerenciar canais libera Falar e Vídeo
    res.json({});
  }));
  // ---------- @everyone e servidor privado ----------
  // @everyone: o que todo membro faz nos canais (everyone_perms, bits CH) e se convida sem cargo (invite_all). Nos canais
  // precisa de Gerenciar cargos; o convite, de Gerenciar servidor (como na Visão geral). perms 0 + invite false = "Limpar
  // permissões do cargo"
  const everyoneEvent = (gid) => { const g = get('SELECT id,everyone_perms,everyone_view,invite_all FROM guilds WHERE id=?', gid); dispatch(guildMemberIds(gid), 'GUILD_UPDATE', g); refreshVoicePerms(gid); };
  app.patch('/api/guilds/:id/everyone', auth, wrap((req, res) => {
    const gid = req.params.id, g = get('SELECT * FROM guilds WHERE id=?', gid), b = req.body || {};
    if (!g || !can(gid, req.uid, P.MANAGE_ROLES)) return bad(res, 'Sem permissão', 403);
    if (b.invite !== undefined && !can(gid, req.uid, P.MANAGE_GUILD)) return bad(res, 'Só quem gerencia o servidor muda quem pode convidar', 403);
    if (b.perms !== undefined && !Number.isInteger(b.perms)) return bad(res, 'Permissões inválidas'); // texto não vira 0 (limparia tudo)
    const perms = b.perms !== undefined ? (Number(b.perms) | 0) & CH_ALL : g.everyone_perms ?? CH_ALL;
    const inv = b.invite !== undefined ? (b.invite ? 1 : 0) : g.invite_all;
    const view = b.view !== undefined ? (b.view ? 1 : 0) : (g.everyone_view ?? 1); // "Ver os canais": 0 = sem cargo não vê nada
    run('UPDATE guilds SET everyone_perms=?, invite_all=?, everyone_view=? WHERE id=?', perms, inv, view, gid);
    audit(gid, req.uid, 'role_update', 'everyone', '@everyone' + (perms === 0 && !inv ? ' · permissões limpas' : ''));
    everyoneEvent(gid);
    res.json({ everyone_perms: perms, invite_all: inv, everyone_view: view });
  }));
  // "Deixar servidor privado": tira tudo do @everyone (canais e convite), passa para o cargo Membro (cria; ou usa um "Membro"
  // abaixo de quem pede) e dá Membro a todos que já estão. Os "permitir" do @everyone nos canais vão para o Membro. Quem
  // entrar depois só lê os canais de texto até ganhar um cargo. Desfaz em Cargos › @everyone (ligar de novo).
  app.post('/api/guilds/:id/private', auth, wrap((req, res) => {
    const gid = req.params.id, g = get('SELECT * FROM guilds WHERE id=?', gid);
    if (!g || !can(gid, req.uid, P.MANAGE_ROLES) || !can(gid, req.uid, P.MANAGE_GUILD)) return bad(res, 'Precisa de Gerenciar servidor e Gerenciar cargos', 403);
    const mine = rankOf(gid, req.uid), old = (g.everyone_perms ?? CH_ALL) & CH_ALL;
    let role = get("SELECT * FROM roles WHERE guild_id=? AND lower(name)='membro' AND position<? ORDER BY position DESC LIMIT 1", gid, mine);
    if (!role) { const why = lim.role(gid); if (why) return bad(res, why, 409); }
    // @everyone já zerado e sem ver os canais (rodou antes): o Membro que existe fica como a moderação deixou (QA, #135:
    // voltava para tudo); Membro novo nesse caso ganha tudo nos canais (senão ele não devolveria nada). Membro sempre vê
    const already = old === 0 && g.everyone_view === 0;
    const give = (old || CH_ALL) | CH_VIEW, invPerm = g.invite_all !== 0 ? P.CREATE_INVITE : 0;
    let moved = 0, added = 0;
    tx(() => {
      if (role) { if (!already) run('UPDATE roles SET ch_allow=ch_allow|?, perms=perms|? WHERE id=?', give, invPerm, role.id); }
      else {
        const id = newId();
        run('UPDATE roles SET position=position+1 WHERE guild_id=?', gid);
        run('INSERT INTO roles(id,guild_id,name,color,perms,position,ch_allow) VALUES(?,?,?,?,?,?,?)', id, gid, 'Membro', '#99aab5', invPerm, 1, give);
        role = { id };
      }
      for (const o of all("SELECT cp.channel_id, cp.allow, cp.deny FROM channel_perms cp JOIN channels c ON c.id=cp.channel_id WHERE c.guild_id=? AND cp.target='everyone' AND cp.allow<>0", gid)) {
        const m = get('SELECT allow, deny FROM channel_perms WHERE channel_id=? AND target=?', o.channel_id, role.id) || { allow: 0, deny: 0 };
        run('INSERT OR REPLACE INTO channel_perms VALUES(?,?,?,?)', o.channel_id, role.id, m.allow | o.allow, m.deny & ~o.allow);
        if (o.deny) run("UPDATE channel_perms SET allow=0 WHERE channel_id=? AND target='everyone'", o.channel_id);
        else run("DELETE FROM channel_perms WHERE channel_id=? AND target='everyone'", o.channel_id);
        moved++;
      }
      run('UPDATE guilds SET everyone_perms=0, invite_all=0, everyone_view=0 WHERE id=?', gid); // nem ver os canais (pedido do CMO, #135)
      added = run('INSERT OR IGNORE INTO member_roles(guild_id,user_id,role_id) SELECT guild_id, user_id, ? FROM members WHERE guild_id=?', role.id, gid).changes;
    });
    const ids = guildMemberIds(gid);
    for (const r of all('SELECT * FROM roles WHERE guild_id=?', gid)) dispatch(ids, 'ROLE_UPDATE', { guild_id: gid, role: r });
    dispatch(ids, 'ROLE_MEMBERS_ADD', { guild_id: gid, role_id: role.id, user_ids: all('SELECT user_id FROM member_roles WHERE guild_id=? AND role_id=?', gid, role.id).map(r => r.user_id) });
    for (const r of all("SELECT DISTINCT channel_id FROM channel_perms cp JOIN channels c ON c.id=cp.channel_id WHERE c.guild_id=? AND (cp.target=? OR cp.target='everyone')", gid, role.id))
      dispatch(ids, 'CHANNEL_PERMS', { guild_id: gid, channel_id: r.channel_id, overwrites: chp.overwrites(r.channel_id), perm_sync: get('SELECT perm_sync FROM channels WHERE id=?', r.channel_id)?.perm_sync ?? 1 });
    audit(gid, req.uid, 'guild_private', role.id, `servidor privado · Membro para ${added} ${added === 1 ? 'pessoa' : 'pessoas'}`);
    everyoneEvent(gid);
    res.json({ role_id: role.id, members: added, channels: moved });
  }));
  // reordenar: ids do mais alto para o mais baixo (todos os cargos do servidor). Os cargos do seu nível para cima não mudam de lugar.
  app.put('/api/guilds/:id/roles/order', auth, wrap((req, res) => {
    const gid = req.params.id;
    if (!can(gid, req.uid, P.MANAGE_ROLES)) return bad(res, 'Sem permissão', 403);
    const roles = all('SELECT id,position FROM roles WHERE guild_id=?', gid), ids = Array.isArray(req.body.ids) ? req.body.ids.map(String) : [];
    if (ids.length !== roles.length || new Set(ids).size !== ids.length || !roles.every(r => ids.includes(r.id))) return bad(res, 'Lista de cargos inválida');
    const mine = rankOf(gid, req.uid), next = new Map(ids.map((id, i) => [id, ids.length - i]));
    if (roles.some(r => (r.position >= mine || next.get(r.id) >= mine) && r.position !== next.get(r.id))) return bad(res, ROLE_ABOVE, 403);
    const changed = roles.filter(r => r.position !== next.get(r.id));
    if (changed.length) {
      tx(() => { for (const r of changed) run('UPDATE roles SET position=? WHERE id=?', next.get(r.id), r.id); });
      const mids = guildMemberIds(gid);
      for (const r of changed) dispatch(mids, 'ROLE_UPDATE', { guild_id: gid, role: get('SELECT * FROM roles WHERE id=?', r.id) });
      audit(gid, req.uid, 'role_update', null, 'ordem dos cargos');
    }
    res.json({});
  }));
  app.delete('/api/roles/:id', auth, wrap((req, res) => {
    const r = get('SELECT * FROM roles WHERE id=?', req.params.id);
    if (!r || !can(r.guild_id, req.uid, P.MANAGE_ROLES)) return bad(res, 'Sem permissão', 403);
    if (r.position >= rankOf(r.guild_id, req.uid)) return bad(res, ROLE_ABOVE, 403);
    run('DELETE FROM roles WHERE id=?', r.id);
    run('DELETE FROM channel_perms WHERE target=?', r.id); // ajustes de canal do cargo apagado
    audit(r.guild_id, req.uid, 'role_delete', r.id, r.name);
    const mids = guildMemberIds(r.guild_id);
    dispatch(mids, 'ROLE_DELETE', { guild_id: r.guild_id, id: r.id });
    renumberRoles(r.guild_id); // fecha o buraco na ordem
    for (const x of all('SELECT * FROM roles WHERE guild_id=? AND position>=?', r.guild_id, r.position)) dispatch(mids, 'ROLE_UPDATE', { guild_id: r.guild_id, role: x });
    refreshVoicePerms(r.guild_id);
    res.json({});
  }));
}
