// Convites para o servidor (criar, ver o cartão, entrar, listar, apagar) e convites para a chamada (server/callinvites.js).
// Devolve o callInv, usado também por Procurar jogadores e A fim de jogar.
// activity chega por getter (d.activity): é criado mais abaixo no index.js, então só é lido na hora da requisição
import crypto from 'node:crypto';
import { createCallInvites } from '../callinvites.js';
import { pruneHits } from '../limits.js';
import { clientIp } from '../clientip.js';

export function mountInvites(app, d) {
  const { auth, wrap, bad, all, get, run, lim, P, can, audit, dispatch, userPub, pubUser, statusFor, platformsFor, conns, voice, sessions, privacy, social, joinGuild, postDm } = d;
  // Quem convida: o cargo com "Criar convite" (dono e administradores sempre) ou, com a opção do servidor "membros sem cargo
  // podem convidar" ligada (o padrão, guilds.invite_all), qualquer membro. Vale para o link e para chamar um não membro
  // para uma sala de voz do servidor (o convite para a chamada também o põe no servidor).
  const canInvite = (gid, uid) => !!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, uid)
    && (can(gid, uid, P.CREATE_INVITE) || get('SELECT invite_all FROM guilds WHERE id=?', gid)?.invite_all !== 0);
  // Validade e limite de usos, escolhidos ao criar (max_age em segundos, 0 = não expira; max_uses 0 = sem limite). O padrão é
  // 7 dias sem limite; convites criados antes ficam sem validade e sem limite. Vencido ou esgotado, ninguém novo entra por ele
  const AGES = [1800, 3600, 21600, 43200, 86400, 604800, 0], USES = [0, 1, 5, 10, 25, 50, 100], DEF_AGE = 604800;
  const goneWhy = (i, now = Date.now()) => (i.expires_at && i.expires_at <= now ? 'expired' : i.max_uses > 0 && i.uses >= i.max_uses ? 'used' : null);
  const GONE = { expired: 'Este convite expirou. Peça um novo a quem convidou você.', used: 'Este convite já foi usado o número máximo de vezes. Peça um novo a quem convidou você.' };
  const invOut = (i) => ({ code: i.code, uses: i.uses || 0, max_uses: i.max_uses || 0, expires_at: i.expires_at || null });
  // Invites
  app.post('/api/guilds/:id/invites', auth, wrap((req, res) => {
    if (!canInvite(req.params.id, req.uid)) return bad(res, 'Sem permissão para criar convites neste servidor', 403);
    // "Convidar pessoas" reaproveita o último convite sem limite de usos que a pessoa criou neste servidor e que ainda vale
    // (como no Discord): abrir o convite várias vezes não enche o servidor de códigos. Código novo só pedindo ({ new: true }:
    // "Gerar novo link" no convite e "Criar convite" em Configurações › Convites)
    if (req.body?.new !== true) {
      const old = all('SELECT * FROM invites WHERE guild_id=? AND creator_id=? AND COALESCE(max_uses,0)=0 ORDER BY created_at DESC LIMIT 10', req.params.id, req.uid).find(i => !goneWhy(i));
      if (old) return res.json(invOut(old));
    }
    { const why = lim.invite(req.params.id); if (why) return bad(res, why, 409); }
    const age = req.body?.max_age === undefined ? DEF_AGE : +req.body.max_age, uses = req.body?.max_uses === undefined ? 0 : +req.body.max_uses;
    if (!AGES.includes(age)) return bad(res, 'Validade inválida');
    if (!USES.includes(uses)) return bad(res, 'Limite de usos inválido');
    const code = crypto.randomBytes(5).toString('base64url'), now = Date.now();
    run('INSERT INTO invites(code,guild_id,creator_id,created_at,max_uses,expires_at) VALUES(?,?,?,?,?,?)', code, req.params.id, req.uid, now, uses, age ? now + age * 1000 : null);
    res.json(invOut(get('SELECT * FROM invites WHERE code=?', code)));
  }));
  // limite de códigos que não existem, para ver (GET) e para entrar (POST) juntos: quem testa códigos ao acaso erra quase
  // todos; quem abre os convites do chat acerta. Sem login: 30 erros em 10 min por IP. Com login: 100 por pessoa e 100 por
  // IP (contados à parte dos sem login: quem usa o chat não espera por causa de outra pessoa no mesmo IP; várias contas
  // no mesmo IP dividem os 100). Passou do limite: 429 em qualquer código, existente ou não, até a janela andar (pentest
  // ARTEX, achado 10: antes não havia limite; o POST de entrar ficou sem limite no 1º ajuste, QA)
  const peekMiss = new Map(); // chave -> [tempos dos erros]
  const PEEK_WIN = Math.max(1e3, +process.env.INVITE_MISS_WINDOW_MS || 600e3); // 10 min (os testes encurtam)
  setInterval(() => { const now = Date.now(); for (const [k, a] of peekMiss) if (!a.some(t => now - t < PEEK_WIN)) peekMiss.delete(k); }, PEEK_WIN).unref();
  const missKeys = (req, me) => me ? [['u:' + me, 100], ['ipu:' + clientIp(req), 100]] : [['ip:' + clientIp(req), 30]];
  const recent = (k, now) => (peekMiss.get(k) || []).filter(t => now - t < PEEK_WIN);
  // passou do limite: quantos segundos faltam para liberar (o erro mais antigo que ainda conta sair da janela), senão 0
  const tooMany = (keys, now) => Math.max(0, ...keys.map(([k, n]) => { const r = recent(k, now); return r.length >= n ? Math.ceil((r[r.length - n] + PEEK_WIN - now) / 1e3) : 0; }));
  const miss = (keys, now) => { for (const [k] of keys) peekMiss.set(k, [...recent(k, now), now]); };
  const TOO_MANY = 'Muitos convites inválidos em pouco tempo. Espere alguns minutos.';
  // 429 com o tempo de espera (o cartão do convite no chat tenta de novo sozinho depois dele, public/msgcards.js)
  const limited = (res, wait) => { res.set('Retry-After', String(wait)); return res.status(429).json({ error: TOO_MANY, retry_after: wait }); };
  app.get('/api/invites/:code', wrap((req, res) => {
    const me = sessions.lookup((req.headers.authorization || '').replace(/^Bearer /, ''))?.user_id;
    const keys = missKeys(req, me), now = Date.now();
    { const wait = tooMany(keys, now); if (wait) return limited(res, wait); }
    const i = get('SELECT i.*,g.name,g.icon,g.banner,g.accent FROM invites i JOIN guilds g ON g.id=i.guild_id WHERE code=?', req.params.code);
    if (!i) { miss(keys, now); return req.query.peek ? res.json({ gone: true }) : bad(res, 'Convite inválido ou expirado', 404); } // peek: cartão no chat (sem 404 no console)
    // vencido ou esgotado: diz qual (quem já é membro continua vendo o cartão, com "Ir para o servidor")
    { const why = goneWhy(i, now); if (why && !(me && isMember(i.guild_id, me))) return req.query.peek ? res.json({ gone: true, reason: why }) : bad(res, GONE[why], 410); }
    // online: conectados que não estão invisíveis (o cartão de convite mostra os dois números)
    const ms = all('SELECT u.id,u.status FROM members m JOIN users u ON u.id=m.user_id WHERE m.guild_id=?', i.guild_id);
    const online = ms.filter(u => conns.has(u.id) && u.status !== 'invisible').length;
    // com login: quais amigos seus já estão lá (antes de entrar). Só amigos aceitos dos dois lados; quem esconde a presença de
    // você continua aparecendo como membro (amizade não é presença), mas offline
    const friends = me ? all(`SELECT u.* FROM members m JOIN users u ON u.id=m.user_id JOIN relationships r1 ON r1.user_id=? AND r1.other_id=m.user_id AND r1.type=1
    JOIN relationships r2 ON r2.user_id=m.user_id AND r2.other_id=? AND r2.type=1 WHERE m.guild_id=? LIMIT 50`, me, me, i.guild_id).map(u => ({ ...pubUser(u), status: statusFor(me, u), platforms: platformsFor(me, u) })) : [];
    res.json({ code: i.code, guild: { id: i.guild_id, name: i.name, icon: i.icon, banner: i.banner, accent: i.accent }, members: ms.length, online, friends, games: d.activity.guildGames(i.guild_id) });
  }));
  app.post('/api/invites/:code', auth, wrap((req, res) => {
    const keys = missKeys(req, req.uid), now = Date.now();
    { const wait = tooMany(keys, now); if (wait) return limited(res, wait); }
    const i = get('SELECT * FROM invites WHERE code=?', req.params.code);
    if (!i) { miss(keys, now); return bad(res, 'Convite inválido ou expirado', 404); }
    if (get('SELECT 1 x FROM bans WHERE guild_id=? AND user_id=?', i.guild_id, req.uid)) return bad(res, 'Você foi banido deste servidor', 403);
    if (!isMember(i.guild_id, req.uid)) {
      { const why = goneWhy(i, now); if (why) return bad(res, GONE[why], 410); }
      { const why = lim.guildJoin(req.uid); if (why) return bad(res, why, 409); }
      // o uso é contado antes de entrar, numa instrução só que confere validade e limite: com várias pessoas entrando ao
      // mesmo tempo, o último uso vai para uma só (as outras recebem "já foi usado")
      const took = run('UPDATE invites SET uses=uses+1 WHERE code=? AND (expires_at IS NULL OR expires_at>?) AND (COALESCE(max_uses,0)=0 OR uses<max_uses)', i.code, Date.now()).changes;
      if (!took) return bad(res, GONE[goneWhy(get('SELECT * FROM invites WHERE code=?', i.code) || i) || 'used'], 410);
      try { joinGuild(i.guild_id, req.uid); } catch (e) { run('UPDATE invites SET uses=uses-1 WHERE code=? AND uses>0', i.code); throw e; }
    }
    res.json({ id: i.guild_id });
  }));

  app.get('/api/guilds/:id/invites', auth, wrap((req, res) => {
    if (!can(req.params.id, req.uid, P.MANAGE_GUILD)) return bad(res, 'Sem permissão', 403);
    res.json(all('SELECT code,creator_id,uses,max_uses,expires_at,created_at FROM invites WHERE guild_id=? ORDER BY created_at DESC', req.params.id));
  }));
  app.delete('/api/invites/:code', auth, wrap((req, res) => {
    const i = get('SELECT * FROM invites WHERE code=?', req.params.code);
    if (!i || !(i.creator_id === req.uid || can(i.guild_id, req.uid, P.MANAGE_GUILD))) return bad(res, 'Sem permissão', 403);
    run('DELETE FROM invites WHERE code=?', i.code);
    audit(i.guild_id, req.uid, 'invite_delete', null, i.code);
    res.json({});
  }));
  // Convites para a chamada (server/callinvites.js)
  const callInv = createCallInvites({
    get,
    voiceChannelOf: (uid) => { for (const [cid, m] of voice) if (m.has(uid)) return cid; return null; },
    roomSize: (cid) => voice.get(cid)?.size || 0,
    isFriend: (a, b) => !!get('SELECT 1 x FROM relationships WHERE user_id=? AND other_id=? AND type=1', a, b),
    isMember: (gid, uid) => !!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, uid),
    canInvite,
    isBanned: (gid, uid) => !!get('SELECT 1 x FROM bans WHERE guild_id=? AND user_id=?', gid, uid),
    isBlocked: (a, b) => !!get('SELECT 1 x FROM relationships WHERE ((user_id=? AND other_id=?) OR (user_id=? AND other_id=?)) AND type=2', a, b, b, a),
    joinGuild: (gid, uid) => joinGuild(gid, uid), userPub, dispatch, postDm: (a, b, c) => postDm(a, b, c),
    guildFull: (uid, other) => other ? lim.guildJoinOther(uid) : lim.guildJoin(uid), // limite de servidores por conta (server/limits.js)
    canCall: (a, b) => privacy.canCall(a, b),
    onState: (i, st) => social.count('callinv', `${i.source || 'manual'}:${st}`, 1, i.to), // métricas: aceito, recusado, expirado, cancelado
  });
  const callInvRate = new Map(); pruneHits(callInvRate, 60e3); // uid -> instantes dos últimos convites (no máx. 10 por minuto)
  const callOut = (res, r) => (r.error ? bad(res, r.error, r.status) : res.json(r));
  app.post('/api/call-invites', auth, wrap((req, res) => {
    const t = Date.now(), recent = (callInvRate.get(req.uid) || []).filter(x => t - x < 60e3);
    if (recent.length >= 10) return bad(res, 'Muitos convites em pouco tempo; espere um pouco', 429);
    const r = callInv.create(req.uid, String(req.body.user_id || ''), req.body.activity === 'watch' ? { activity: 'watch', source: 'watch' }
      : req.body.activity === 'play' ? { activity: 'play', source: 'play', game: String(req.body.game ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80) || null } : {});
    if (r.invite && !r.repeated && !conns.has(r.invite.to)) social.pull(r.invite.to, 'call_invite');
    // app fechado: o convite chega no celular (quem configurou o ntfy em Configurações → Notificações)
    if (r.invite && !r.repeated) d.push?.send(r.invite.to, 'invite', { title: `${r.invite.from?.display_name || 'Alguém'} chamou você ${r.invite.activity === 'play' ? 'para jogar' + (r.invite.game ? ' ' + r.invite.game : '') : 'para a call'}`,
      body: `${r.invite.channel?.name || 'Sala'} · ${r.invite.guild?.name || ''} (vale por 5 min)`, tags: 'telephone_receiver', priority: 4, path: '/' });
    if (!r.error && !r.repeated) callInvRate.set(req.uid, [...recent, t]);
    callOut(res, r);
  }));
  app.get('/api/call-invites', auth, wrap((req, res) => res.json(callInv.pendingFor(req.uid))));
  app.get('/api/call-invites/:id', auth, wrap((req, res) => { const r = callInv.read(req.params.id, req.uid); if (r.error && req.query.peek) return res.json({ gone: true }); callOut(res, r); })); // peek: cartão na DM (convites ficam na memória e somem ao reiniciar)
  app.post('/api/call-invites/:id/:action(accept|decline|cancel)', auth, wrap((req, res) => { const r = callInv.respond(req.params.id, req.uid, req.params.action); if (!r.error && req.params.action === 'accept') social.acted(req.uid); callOut(res, r); }));
  // ---------- pedir para entrar no servidor de um amigo (I14) ----------
  // Quem não tem convite vê os servidores onde há amigos seus (amizade aceita dos dois lados) e pede para entrar; o pedido
  // chega como cartão na DM de um amigo que pode convidar, com Aceitar/Recusar. Recusar não avisa quem pediu (o cartão dele
  // fica "Pedido enviado" até expirar, em 7 dias). Até 3 pedidos por dia; servidor com "aceitar pedidos" desligado some.
  const JR_TTL = 7 * 864e5, JR_DAY = 3;
  const friendsIn = (uid, gid) => all(`SELECT m.user_id id FROM members m JOIN relationships r1 ON r1.user_id=? AND r1.other_id=m.user_id AND r1.type=1
    JOIN relationships r2 ON r2.user_id=m.user_id AND r2.other_id=? AND r2.type=1 WHERE m.guild_id=?`, uid, uid, gid).map(r => r.id);
  const isMember = (gid, uid) => !!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, uid);
  const isBanned = (gid, uid) => !!get('SELECT 1 x FROM bans WHERE guild_id=? AND user_id=?', gid, uid);
  const jrState = (r) => (r.state === 'pending' && Date.now() - r.created_at > JR_TTL ? 'expired' : r.state);
  const jrPub = (r, uid) => {
    const g = get('SELECT id,name,icon FROM guilds WHERE id=?', r.guild_id), st = jrState(r);
    // quem pediu não fica sabendo da recusa: vê "pendente" até expirar
    return { id: r.id, guild: g || { id: r.guild_id, name: '?' }, from: userPub(r.from_id), to: userPub(r.to_id), state: uid === r.from_id && st === 'declined' ? (Date.now() - r.created_at > JR_TTL ? 'expired' : 'pending') : st,
      created_at: r.created_at, members: get('SELECT COUNT(*) n FROM members WHERE guild_id=?', r.guild_id).n, member: isMember(r.guild_id, r.from_id) };
  };
  app.get('/api/join-requests/suggestions', auth, wrap((req, res) => {
    const rows = all(`SELECT m.guild_id gid, COUNT(*) n FROM members m JOIN relationships r1 ON r1.user_id=? AND r1.other_id=m.user_id AND r1.type=1
      JOIN relationships r2 ON r2.user_id=m.user_id AND r2.other_id=? AND r2.type=1 JOIN guilds g ON g.id=m.guild_id
      WHERE g.join_requests<>0 AND m.guild_id NOT IN (SELECT guild_id FROM members WHERE user_id=?) AND m.guild_id NOT IN (SELECT guild_id FROM bans WHERE user_id=?)
      GROUP BY m.guild_id ORDER BY n DESC LIMIT 12`, req.uid, req.uid, req.uid, req.uid);
    const out = rows.map(r => {
      const g = get('SELECT id,name,icon FROM guilds WHERE id=?', r.gid), fr = friendsIn(req.uid, r.gid);
      const pend = all("SELECT * FROM join_requests WHERE guild_id=? AND from_id=? AND state IN ('pending','declined') ORDER BY created_at DESC LIMIT 1", r.gid, req.uid).find(x => Date.now() - x.created_at < JR_TTL);
      return { guild: g, friends: fr.slice(0, 3).map(userPub), friend_count: fr.length, members: get('SELECT COUNT(*) n FROM members WHERE guild_id=?', r.gid).n,
        can_ask: fr.some(f => canInvite(r.gid, f)), pending: pend ? pend.id : null };
    });
    res.json({ servers: out, left: Math.max(0, JR_DAY - get('SELECT COUNT(*) n FROM join_requests WHERE from_id=? AND created_at>?', req.uid, Date.now() - 864e5).n) });
  }));
  app.post('/api/guilds/:id/join-requests', auth, wrap((req, res) => {
    const gid = String(req.params.id), g = get('SELECT * FROM guilds WHERE id=?', gid);
    if (!g || g.join_requests === 0) return bad(res, 'Este servidor não aceita pedidos de entrada', 403);
    if (isMember(gid, req.uid)) return bad(res, 'Você já está neste servidor', 400);
    if (isBanned(gid, req.uid)) return bad(res, 'Você não pode pedir para entrar neste servidor', 403);
    const fr = friendsIn(req.uid, gid).filter(f => canInvite(gid, f) && !get('SELECT 1 x FROM relationships WHERE ((user_id=? AND other_id=?) OR (user_id=? AND other_id=?)) AND type=2', f, req.uid, req.uid, f));
    if (!fr.length) return bad(res, 'Nenhum amigo seu pode convidar para este servidor', 403);
    const old = all("SELECT * FROM join_requests WHERE guild_id=? AND from_id=? AND state IN ('pending','declined') ORDER BY created_at DESC LIMIT 1", gid, req.uid).find(x => Date.now() - x.created_at < JR_TTL);
    if (old) return res.json({ request: jrPub(old, req.uid), repeated: true });
    if (get('SELECT COUNT(*) n FROM join_requests WHERE from_id=? AND created_at>?', req.uid, Date.now() - 864e5).n >= JR_DAY) return bad(res, `Você já fez ${JR_DAY} pedidos hoje. Tente de novo amanhã.`, 429);
    { const why = lim.guildJoin(req.uid); if (why) return bad(res, why, 409); }
    // para quem vai: o amigo escolhido (se pode convidar) ou o que falou com você mais recentemente
    const want = String(req.body?.to || ''), to = fr.includes(want) ? want : fr[0];
    const id = crypto.randomBytes(9).toString('base64url');
    run('INSERT INTO join_requests(id,guild_id,from_id,to_id,state,created_at) VALUES(?,?,?,?,?,?)', id, gid, req.uid, to, 'pending', Date.now());
    postDm(req.uid, to, `🚪 /join/${id}`);
    res.json({ request: jrPub(get('SELECT * FROM join_requests WHERE id=?', id), req.uid) });
  }));
  app.get('/api/join-requests/:id', auth, wrap((req, res) => {
    const r = get('SELECT * FROM join_requests WHERE id=?', String(req.params.id));
    if (!r || (r.from_id !== req.uid && r.to_id !== req.uid)) return req.query.peek ? res.json({ gone: true }) : bad(res, 'Pedido não encontrado', 404);
    res.json({ request: jrPub(r, req.uid) });
  }));
  app.post('/api/join-requests/:id/:action(accept|decline)', auth, wrap((req, res) => {
    const r = get('SELECT * FROM join_requests WHERE id=?', String(req.params.id));
    if (!r || r.to_id !== req.uid) return bad(res, 'Pedido não encontrado', 404);
    const st = jrState(r);
    if (st === 'expired') return bad(res, 'Este pedido expirou', 410);
    if (st === 'accepted') return res.json({ request: jrPub(r, req.uid) });
    if (req.params.action === 'decline') {
      run("UPDATE join_requests SET state='declined', answered_at=? WHERE id=?", Date.now(), r.id);
      dispatch([req.uid], 'JOIN_REQUEST_UPDATE', jrPub(get('SELECT * FROM join_requests WHERE id=?', r.id), req.uid)); // quem pediu não é avisado
      return res.json({ request: jrPub(get('SELECT * FROM join_requests WHERE id=?', r.id), req.uid) });
    }
    if (!canInvite(r.guild_id, req.uid)) return bad(res, 'Você não pode mais convidar pessoas para este servidor', 403);
    if (isBanned(r.guild_id, r.from_id)) return bad(res, 'Essa pessoa foi banida deste servidor', 403);
    if (!isMember(r.guild_id, r.from_id)) { const why = lim.guildJoinOther(r.from_id); if (why) return bad(res, why, 409); joinGuild(r.guild_id, r.from_id); }
    run("UPDATE join_requests SET state='accepted', answered_at=? WHERE id=?", Date.now(), r.id);
    const done = get('SELECT * FROM join_requests WHERE id=?', r.id);
    dispatch([r.to_id], 'JOIN_REQUEST_UPDATE', jrPub(done, r.to_id)); dispatch([r.from_id], 'JOIN_REQUEST_UPDATE', jrPub(done, r.from_id));
    res.json({ request: jrPub(done, req.uid) });
  }));
  return { callInv };
}
