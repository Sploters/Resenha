// Convites para o servidor (criar, ver o cartão, entrar, listar, apagar) e convites para a chamada (server/callinvites.js).
// Devolve o callInv, usado também por Procurar jogadores e A fim de jogar.
// activity chega por getter (d.activity): é criado mais abaixo no index.js, então só é lido na hora da requisição
import crypto from 'node:crypto';
import { createCallInvites } from '../callinvites.js';
import { pruneHits } from '../limits.js';
import { clientIp } from '../clientip.js';
import { tx } from '../db.js';

export function mountInvites(app, d) {
  const { auth, wrap, bad, clean, all, get, run, lim, P, can, audit, dispatch, userPub, pubUser, statusFor, platformsFor, conns, voice, sessions, privacy, social, joinGuild, postDm, ensureDm, guildMemberIds } = d;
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
  const invOut = (i) => ({ code: i.code, uses: i.uses || 0, max_uses: i.max_uses || 0, expires_at: i.expires_at || null, skip_apply: i.skip_apply ? 1 : 0 });
  // Invites
  app.post('/api/guilds/:id/invites', auth, wrap((req, res) => {
    if (!canInvite(req.params.id, req.uid)) return bad(res, 'Sem permissão para criar convites neste servidor', 403);
    // "Convidar pessoas" reaproveita o último convite sem limite de usos que a pessoa criou neste servidor e que ainda vale
    // (como no Discord): abrir o convite várias vezes não enche o servidor de códigos. Código novo só pedindo ({ new: true }:
    // "Gerar novo link" no convite e "Criar convite" em Configurações › Convites)
    if (req.body?.new !== true) {
      const old = all('SELECT * FROM invites WHERE guild_id=? AND creator_id=? AND COALESCE(max_uses,0)=0 AND COALESCE(skip_apply,0)=0 ORDER BY created_at DESC LIMIT 10', req.params.id, req.uid).find(i => !goneWhy(i));
      if (old) return res.json(invOut(old));
    }
    { const why = lim.invite(req.params.id); if (why) return bad(res, why, 409); }
    const age = req.body?.max_age === undefined ? DEF_AGE : +req.body.max_age, uses = req.body?.max_uses === undefined ? 0 : +req.body.max_uses;
    if (!AGES.includes(age)) return bad(res, 'Validade inválida');
    if (!USES.includes(uses)) return bad(res, 'Limite de usos inválido');
    // "Entra direto, sem pedido": só quem tem Expulsar (no modo "Pedir para entrar", os outros convites levam ao formulário)
    const skip = req.body?.skip_apply ? 1 : 0;
    if (skip && !can(req.params.id, req.uid, P.KICK)) return bad(res, 'Só quem pode expulsar membros cria convites que pulam o pedido', 403);
    const code = crypto.randomBytes(5).toString('base64url'), now = Date.now();
    run('INSERT INTO invites(code,guild_id,creator_id,created_at,max_uses,expires_at,skip_apply) VALUES(?,?,?,?,?,?,?)', code, req.params.id, req.uid, now, uses, age ? now + age * 1000 : null, skip);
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
    const i = get('SELECT i.*,g.name,g.icon,g.banner,g.accent,g.access_mode FROM invites i JOIN guilds g ON g.id=i.guild_id WHERE code=?', req.params.code);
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
    res.json({ code: i.code, guild: { id: i.guild_id, name: i.name, icon: i.icon, banner: i.banner, accent: i.accent }, members: ms.length, online, friends, games: d.activity.guildGames(i.guild_id), apply: i.access_mode === 'apply' && !i.skip_apply });
  }));
  app.post('/api/invites/:code', auth, wrap((req, res) => {
    const keys = missKeys(req, req.uid), now = Date.now();
    { const wait = tooMany(keys, now); if (wait) return limited(res, wait); }
    const i = get('SELECT * FROM invites WHERE code=?', req.params.code);
    if (!i) { miss(keys, now); return bad(res, 'Convite inválido ou expirado', 404); }
    if (get('SELECT 1 x FROM bans WHERE guild_id=? AND user_id=?', i.guild_id, req.uid)) return bad(res, 'Você foi banido deste servidor', 403);
    if (!isMember(i.guild_id, req.uid)) {
      { const why = goneWhy(i, now); if (why) return bad(res, GONE[why], 410); }
      // "Pedir para entrar": o convite comum leva ao formulário (ninguém entra e o uso só conta ao enviar o pedido)
      const g = get('SELECT * FROM guilds WHERE id=?', i.guild_id);
      if (g.access_mode === 'apply' && !i.skip_apply) {
        const mine = get("SELECT * FROM applications WHERE guild_id=? AND user_id=? AND state='pending'", g.id, req.uid);
        return res.json({ apply: { code: i.code, guild: { id: g.id, name: g.name, icon: g.icon, banner: g.banner, accent: g.accent }, questions: questionsOf(g), pending: mine ? appPub(mine, { answers: true }) : null } });
      }
      { const why = lim.guildJoin(req.uid); if (why) return bad(res, why, 409); } { const why = d.automod?.joinCheck(i.guild_id, req.uid); if (why) return bad(res, why, 403); } // AutoMod: anti-invasão e idade da conta
      // o uso é contado antes de entrar, numa instrução só que confere validade e limite: com várias pessoas entrando ao
      // mesmo tempo, o último uso vai para uma só (as outras recebem "já foi usado")
      // uso e entrada numa transação só: se a entrada falhar, o uso volta junto (antes era desfeito à mão)
      const took = tx(() => {
        if (!run('UPDATE invites SET uses=uses+1 WHERE code=? AND (expires_at IS NULL OR expires_at>?) AND (COALESCE(max_uses,0)=0 OR uses<max_uses)', i.code, Date.now()).changes) return false;
        joinGuild(i.guild_id, req.uid); return true;
      });
      if (!took) return bad(res, GONE[goneWhy(get('SELECT * FROM invites WHERE code=?', i.code) || i) || 'used'], 410);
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
  // ---------- "Pedir para entrar" (Config. do servidor › Acesso) ----------
  // No modo 'apply', o convite comum leva a um formulário (até 5 perguntas, respostas de até 500 caracteres) e não põe
  // ninguém no servidor; o convite com "Entra direto" (skip_apply, só quem tem Expulsar cria) pula o pedido. Quem pediu
  // não é membro até ser aprovado, então a API já recusa canais, mensagens e membros (403); vê só os próprios pedidos.
  // Revisam o dono, quem tem Gerenciar servidor e quem tem Expulsar (aviso na lista de Membros): Aprovar, Recusar e
  // Conversar (abre a DM com quem pediu). Quem pediu é avisado do resultado (notices) e pode retirar o pedido.
  // Proteções: 3 pedidos por dia por pessoa, 1 pendente por servidor, 24 h depois de uma recusa, 100 pendentes por
  // servidor, banido não pede; as respostas somem 30 dias depois da decisão (rotina diária e a cada leitura).
  const isMember = (gid, uid) => !!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, uid);
  const isBanned = (gid, uid) => !!get('SELECT 1 x FROM bans WHERE guild_id=? AND user_id=?', gid, uid);
  const APP_DAY = 3, APP_MAX = 100, APP_WAIT = 864e5, APP_KEEP = 30 * 864e5, A_LEN = 500;
  const canReview = (gid, uid) => isMember(gid, uid) && (can(gid, uid, P.MANAGE_GUILD) || can(gid, uid, P.KICK));
  const questionsOf = (g) => { try { const q = JSON.parse(g?.apply_questions || '[]'); return Array.isArray(q) ? q.filter(x => typeof x === 'string').slice(0, 5) : []; } catch { return []; } };
  const pendingCount = (gid) => get("SELECT COUNT(*) n FROM applications WHERE guild_id=? AND state='pending'", gid).n;
  const pushCount = (gid) => { const ids = guildMemberIds(gid).filter(u => canReview(gid, u)); if (ids.length) dispatch(ids, 'APPLICATIONS_COUNT', { guild_id: gid, count: pendingCount(gid) }); };
  const sweep = () => run("UPDATE applications SET answers=NULL WHERE state<>'pending' AND decided_at<? AND answers IS NOT NULL", Date.now() - APP_KEEP);
  sweep(); setInterval(sweep, 864e5).unref();
  const notify = (uid, kind, data) => {
    const now = Date.now(), id = Number(run('INSERT INTO notices(user_id,kind,data,created_at) VALUES(?,?,?,?)', uid, kind, JSON.stringify(data), now).lastInsertRowid);
    dispatch([uid], 'NOTICE', { id, kind, data, created_at: now });
  };
  const appGet = (id) => get('SELECT * FROM applications WHERE id=?', String(id));
  function appPub(a, { answers = false } = {}) {
    const g = get('SELECT id,name,icon FROM guilds WHERE id=?', a.guild_id);
    let ans = []; try { ans = JSON.parse(a.answers || '[]'); } catch { }
    return {
      id: a.id, guild: g || { id: a.guild_id, name: '?' }, user: userPub(a.user_id), state: a.state, created_at: a.created_at, decided_at: a.decided_at || null,
      account_created_at: get('SELECT created_at FROM users WHERE id=?', a.user_id)?.created_at || null,
      ...(answers ? { answers: ans.map(x => ({ q: String(x?.q ?? ''), a: String(x?.a ?? '') })), answers_deleted: a.answers == null } : {}),
    };
  }
  app.post('/api/guilds/:id/applications', auth, wrap((req, res) => {
    const gid = String(req.params.id), g = get('SELECT * FROM guilds WHERE id=?', gid), now = Date.now();
    if (!g || g.access_mode !== 'apply') return bad(res, 'Este servidor não recebe pedidos para entrar', 403);
    const inv = get('SELECT * FROM invites WHERE code=? AND guild_id=?', String(req.body?.code || ''), gid);
    if (!inv) return bad(res, 'Convite inválido ou expirado', 404);
    if (isMember(gid, req.uid)) return bad(res, 'Você já está neste servidor', 400);
    if (isBanned(gid, req.uid)) return bad(res, 'Você não pode pedir para entrar neste servidor', 403);
    { const why = goneWhy(inv, now); if (why) return bad(res, GONE[why], 410); }
    if (get("SELECT 1 x FROM applications WHERE guild_id=? AND user_id=? AND state='pending'", gid, req.uid)) return bad(res, 'Você já tem um pedido esperando resposta neste servidor. Espere a resposta ou retire o pedido.', 409);
    const no = get("SELECT decided_at FROM applications WHERE guild_id=? AND user_id=? AND state='rejected' ORDER BY decided_at DESC LIMIT 1", gid, req.uid);
    if (no && now - no.decided_at < APP_WAIT) { const hh = Math.ceil((APP_WAIT - (now - no.decided_at)) / 3600e3); return bad(res, `Seu último pedido foi recusado. Você pode pedir de novo em ${hh} hora${hh > 1 ? 's' : ''}.`, 429); }
    if (get('SELECT COUNT(*) n FROM applications WHERE user_id=? AND created_at>?', req.uid, now - 864e5).n >= APP_DAY) return bad(res, `Você já fez ${APP_DAY} pedidos hoje. Tente de novo amanhã.`, 429);
    if (pendingCount(gid) >= APP_MAX) return bad(res, 'Este servidor está com pedidos demais esperando resposta. Tente de novo mais tarde.', 409);
    const qs = questionsOf(g), raw = Array.isArray(req.body?.answers) ? req.body.answers : [], answers = [];
    for (let k = 0; k < qs.length; k++) {
      const a = typeof raw[k] === 'string' ? raw[k].replace(/\r\n/g, '\n').trim() : '';
      if (!a) return bad(res, 'Responda todas as perguntas');
      if (a.length > A_LEN) return bad(res, `Cada resposta pode ter até ${A_LEN} caracteres`);
      answers.push({ q: qs[k], a });
    }
    // o uso do convite conta ao enviar o pedido, na mesma instrução que confere validade e limite
    // uso e pedido numa transação só: pedido repetido (dois envios ao mesmo tempo) desfaz o uso junto
    const id = crypto.randomBytes(9).toString('base64url');
    let r = 'ok';
    try {
      tx(() => {
        if (!run('UPDATE invites SET uses=uses+1 WHERE code=? AND (expires_at IS NULL OR expires_at>?) AND (COALESCE(max_uses,0)=0 OR uses<max_uses)', inv.code, now).changes) { r = 'used'; return; }
        run('INSERT INTO applications(id,guild_id,user_id,state,answers,invite_code,created_at) VALUES(?,?,?,?,?,?,?)', id, gid, req.uid, 'pending', JSON.stringify(answers), inv.code, now);
      });
    } catch { r = 'dup'; }
    if (r === 'used') return bad(res, GONE.used, 410);
    if (r === 'dup') return bad(res, 'Você já tem um pedido esperando resposta neste servidor.', 409);
    pushCount(gid);
    res.json({ application: appPub(appGet(id), { answers: true }) });
  }));
  // os meus pedidos (pendentes e os dos últimos 30 dias)
  app.get('/api/applications', auth, wrap((req, res) => {
    sweep();
    res.json(all("SELECT * FROM applications WHERE user_id=? AND (state='pending' OR created_at>?) ORDER BY created_at DESC LIMIT 20", req.uid, Date.now() - APP_KEEP).map(a => appPub(a, { answers: true })));
  }));
  app.get('/api/applications/:id', auth, wrap((req, res) => {
    sweep();
    const a = appGet(req.params.id);
    if (!a) return bad(res, 'Pedido não encontrado', 404);
    if (a.user_id !== req.uid && !canReview(a.guild_id, req.uid)) return bad(res, 'Só quem revisa os pedidos vê as respostas', 403);
    res.json({ application: appPub(a, { answers: true }) });
  }));
  // retirar: só quem pediu, só pendente (depois pode mandar outro)
  app.delete('/api/applications/:id', auth, wrap((req, res) => {
    const a = appGet(req.params.id);
    if (!a || a.user_id !== req.uid) return bad(res, 'Pedido não encontrado', 404);
    if (!run("UPDATE applications SET state='withdrawn', decided_at=? WHERE id=? AND state='pending'", Date.now(), a.id).changes) return bad(res, 'Este pedido já foi respondido', 409);
    pushCount(a.guild_id); dispatch([req.uid], 'APPLICATION_UPDATE', appPub(appGet(a.id)));
    res.json({});
  }));
  // revisão (dono, Gerenciar servidor e Expulsar): ?count=1 traz só o número (o aviso na lista de membros)
  app.get('/api/guilds/:id/applications', auth, wrap((req, res) => {
    const gid = String(req.params.id);
    if (!canReview(gid, req.uid)) return bad(res, 'Sem permissão para ver os pedidos', 403);
    if (req.query.count) return res.json({ count: pendingCount(gid) });
    sweep();
    res.json({ count: pendingCount(gid), applications: all("SELECT * FROM applications WHERE guild_id=? AND state='pending' ORDER BY created_at LIMIT 100", gid).map(a => appPub(a, { answers: true })) });
  }));
  app.post('/api/applications/:id/:action(approve|reject)', auth, wrap((req, res) => {
    const a = appGet(req.params.id), ok = req.params.action === 'approve';
    if (!a) return bad(res, 'Pedido não encontrado', 404);
    if (!canReview(a.guild_id, req.uid)) return bad(res, 'Sem permissão para responder pedidos', 403);
    if (a.state !== 'pending') return bad(res, a.state === 'withdrawn' ? 'A pessoa retirou o pedido' : 'Este pedido já foi respondido', 409);
    if (ok && isBanned(a.guild_id, a.user_id)) return bad(res, 'Essa pessoa foi banida deste servidor', 403);
    if (ok && !isMember(a.guild_id, a.user_id)) { const why = lim.guildJoinOther(a.user_id); if (why) return bad(res, why, 409); }
    if (!run('UPDATE applications SET state=?, decided_at=?, decided_by=? WHERE id=? AND state=\'pending\'', ok ? 'approved' : 'rejected', Date.now(), req.uid, a.id).changes) return bad(res, 'Este pedido já foi respondido', 409);
    if (ok && !isMember(a.guild_id, a.user_id)) joinGuild(a.guild_id, a.user_id); // as regras obrigatórias da Boas-vindas continuam valendo
    audit(a.guild_id, req.uid, ok ? 'application_approve' : 'application_reject', a.user_id, null);
    const g = get('SELECT id,name,icon FROM guilds WHERE id=?', a.guild_id), out = appPub(appGet(a.id), { answers: true });
    notify(a.user_id, ok ? 'application_approved' : 'application_rejected', { guild: g, application_id: a.id });
    dispatch([a.user_id], 'APPLICATION_UPDATE', appPub(appGet(a.id))); pushCount(a.guild_id);
    res.json({ application: out });
  }));
  // Conversar: abre a DM entre quem revisa e quem pediu (só quem revisa), guardada no pedido
  app.post('/api/applications/:id/dm', auth, wrap((req, res) => {
    const a = appGet(req.params.id);
    if (!a) return bad(res, 'Pedido não encontrado', 404);
    if (!canReview(a.guild_id, req.uid)) return bad(res, 'Só quem revisa os pedidos pode abrir esta conversa', 403);
    if (a.user_id === req.uid) return bad(res, 'Este pedido é seu');
    const dm = ensureDm(req.uid, a.user_id);
    run('UPDATE applications SET dm_id=? WHERE id=?', dm.id, a.id);
    res.json({ dm });
  }));
  // ---------- servidores públicos (Config. do servidor › Acesso › "Público") ----------
  // Aparecem na busca (nome, ícone, descrição, membros), por nome e descrição, em páginas, e entram direto, sem aprovação:
  // só conta de 3 dias ou mais (a mais nova vê o motivo e ainda entra por convite); banido não entra; 30 entradas por hora
  // por servidor e 10 por hora por pessoa. Deixou de ser público, sai da busca. "Denunciar servidor" guarda a denúncia, que
  // aparece no painel de admin do site (server/admin.js)
  const PUB_AGE = 3 * 864e5, PUB_G_HOUR = 30, PUB_U_HOUR = 10, PUB_PAGE = 20;
  setInterval(() => run('DELETE FROM public_joins WHERE at<?', Date.now() - 864e5), 3600e3).unref();
  app.get('/api/public-guilds', auth, wrap((req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 60).replace(/[%_\\]/g, ''), page = Math.max(0, Math.min(100, Number.parseInt(req.query.page, 10) || 0)), like = `%${q}%`;
    const rows = all(`SELECT g.id, g.name, g.icon, g.banner, g.accent, COALESCE(g.description,'') description, (SELECT COUNT(*) FROM members m WHERE m.guild_id=g.id) members
      FROM guilds g WHERE g.access_mode='public' AND (?='' OR g.name LIKE ? OR COALESCE(g.description,'') LIKE ?)
      ORDER BY members DESC, g.name COLLATE NOCASE LIMIT ? OFFSET ?`, q, like, like, PUB_PAGE + 1, page * PUB_PAGE);
    res.json({ items: rows.slice(0, PUB_PAGE).map(g => ({ ...g, member: isMember(g.id, req.uid) })), page, more: rows.length > PUB_PAGE });
  }));
  app.post('/api/public-guilds/:id/join', auth, wrap((req, res) => {
    const gid = String(req.params.id), g = get('SELECT id, access_mode FROM guilds WHERE id=?', gid), now = Date.now();
    if (!g || g.access_mode !== 'public') return bad(res, 'Este servidor não está aberto ao público', 403);
    if (isMember(gid, req.uid)) return res.json({ id: gid });
    if (isBanned(gid, req.uid)) return bad(res, 'Você foi banido deste servidor', 403);
    if (now - (get('SELECT created_at FROM users WHERE id=?', req.uid)?.created_at || 0) < PUB_AGE) return res.status(403).json({ error: 'Sua conta tem menos de 3 dias, então ainda não entra direto em servidores públicos. Dá para entrar por um convite de alguém do servidor.', code: 'young' });
    if (get('SELECT COUNT(*) n FROM public_joins WHERE user_id=? AND at>?', req.uid, now - 3600e3).n >= PUB_U_HOUR) return bad(res, `Você entrou em ${PUB_U_HOUR} servidores públicos na última hora. Tente de novo mais tarde.`, 429);
    if (get('SELECT COUNT(*) n FROM public_joins WHERE guild_id=? AND at>?', gid, now - 3600e3).n >= PUB_G_HOUR) return bad(res, 'Muita gente entrou neste servidor na última hora. Tente de novo daqui a pouco.', 429);
    { const why = lim.guildJoin(req.uid); if (why) return bad(res, why, 409); } { const why = d.automod?.joinCheck(gid, req.uid); if (why) return bad(res, why, 403); } // AutoMod: anti-invasão e idade da conta
    run('INSERT INTO public_joins(guild_id,user_id,at) VALUES(?,?,?)', gid, req.uid, now);
    joinGuild(gid, req.uid); // as regras obrigatórias da Boas-vindas continuam valendo
    res.json({ id: gid });
  }));
  app.post('/api/public-guilds/:id/report', auth, wrap((req, res) => {
    const gid = String(req.params.id), g = get('SELECT id, access_mode FROM guilds WHERE id=?', gid), now = Date.now();
    if (!g || g.access_mode !== 'public') return bad(res, 'Servidor não encontrado', 404);
    const reason = clean(String(req.body?.reason || ''), 500); if (!reason) return bad(res, 'Conte o motivo da denúncia');
    if (get('SELECT 1 x FROM guild_reports WHERE guild_id=? AND reporter_id=? AND created_at>?', gid, req.uid, now - 864e5)) return bad(res, 'Você já denunciou este servidor hoje', 429);
    if (get('SELECT COUNT(*) n FROM guild_reports WHERE reporter_id=? AND created_at>?', req.uid, now - 864e5).n >= 10) return bad(res, 'Muitas denúncias hoje. Tente de novo amanhã.', 429);
    run('INSERT INTO guild_reports(guild_id,reporter_id,reason,created_at) VALUES(?,?,?,?)', gid, req.uid, reason, now);
    res.json({});
  }));
  // avisos para a pessoa (resultado do pedido; pedido antigo expirado porque o servidor mudou a forma de entrada)
  app.get('/api/notices', auth, wrap((req, res) => {
    res.json(all('SELECT * FROM notices WHERE user_id=? AND seen_at IS NULL ORDER BY id LIMIT 20', req.uid).map(n => { let data = {}; try { data = JSON.parse(n.data || '{}'); } catch { } return { id: n.id, kind: n.kind, data, created_at: n.created_at }; }));
  }));
  app.post('/api/notices/seen', auth, wrap((req, res) => {
    const now = Date.now(); for (const id of (Array.isArray(req.body?.ids) ? req.body.ids : []).slice(0, 50)) run('UPDATE notices SET seen_at=? WHERE id=? AND user_id=? AND seen_at IS NULL', now, Number(id), req.uid);
    res.json({});
  }));
  return { callInv };
}
