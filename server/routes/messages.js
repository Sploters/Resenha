// Mensagens: histórico, fixadas, busca, caixa de entrada, enviar/editar/apagar (com menções e @everyone limitados) e,
// em mountMessageActions, fixar, spoiler, reações e marcar como lido. São duas funções porque, no index.js, enquetes e
// clipes são registrados entre as duas partes (a ordem das rotas no express fica a mesma de antes).
// forum e clips chegam por getter (d.forum, d.clips): são criados mais abaixo no index.js, então só são lidos na hora da requisição
import path from 'node:path';
import { imageSize } from '../imgsize.js';
import { VIDEO_KINDS } from '../thumbs.js';
import { messageContent, isE2ee } from '../e2ee.js';
import { uxFirst } from '../ux.js';
import { linksOf } from '../media.js';
import { tx } from '../db.js';

export function mountMessages(app, d) {
  const { auth, wrap, bad, clean, db, all, get, run, newId, ignoredJson, P, CH, chp, can, timedOut, rateOk, reputation, slow, dispatch, channelAudience, channelFor, canAccessChannel, messageObj, audit, isFileUrl, unlinkIfUnused, UPLOAD_DIR, msglog, canView, viewAll, blindGuilds } = d;
  // Messages
  app.get('/api/channels/:id/messages', auth, wrap((req, res) => {
    const ch = channelFor(req, res); if (!ch) return;
    const limit = Math.min(+req.query.limit || 50, 100);
    let rows;
    if (req.query.around) {
      const a = all('SELECT * FROM messages WHERE channel_id=? AND id<=? ORDER BY id DESC LIMIT 25', ch.id, String(req.query.around));
      const b = all('SELECT * FROM messages WHERE channel_id=? AND id>? ORDER BY id ASC LIMIT 25', ch.id, String(req.query.around));
      rows = [...a, ...b].sort((x, y) => (x.id < y.id ? 1 : -1));
    } else if (req.query.oldest) rows = all('SELECT * FROM messages WHERE channel_id=? ORDER BY id ASC LIMIT ?', ch.id, limit).reverse();
    else if (req.query.after) rows = all('SELECT * FROM messages WHERE channel_id=? AND id>? ORDER BY id ASC LIMIT ?', ch.id, String(req.query.after), limit).reverse();
    else if (req.query.before) rows = all('SELECT * FROM messages WHERE channel_id=? AND id<? ORDER BY id DESC LIMIT ?', ch.id, String(req.query.before), limit);
    else rows = all('SELECT * FROM messages WHERE channel_id=? ORDER BY id DESC LIMIT ?', ch.id, limit);
    res.json(rows.reverse().map(messageObj));
  }));
  app.get('/api/channels/:id/pins', auth, wrap((req, res) => {
    const ch = channelFor(req, res); if (!ch) return;
    res.json(all('SELECT * FROM messages WHERE channel_id=? AND pinned=1 ORDER BY id DESC', ch.id).map(messageObj));
  }));
  // Busca: texto livre no índice FTS (sem acento, por prefixo) + filtros de:nome tem:imagem|arquivo|link|video em:canal
  const HAS = {
    imagem: "m.attachments GLOB '*.[pP][nN][gG]\"*' OR m.attachments GLOB '*.[jJ][pP]*' OR m.attachments GLOB '*.[gG][iI][fF]\"*' OR m.attachments GLOB '*.[wW][eE][bB][pP]\"*'",
    video: "m.attachments GLOB '*.[mM][pP]4\"*' OR m.attachments GLOB '*.[wW][eE][bB][mM]\"*'",
    arquivo: "m.attachments <> '[]'", link: "m.content LIKE '%http%'",
  };
  HAS.image = HAS.imagem; HAS.file = HAS.arquivo; HAS.anexo = HAS.arquivo;
  function parseSearch(q) {
    const out = { terms: [], from: [], has: [], in: [] };
    for (const t of q.match(/(?:[^\s"]+|"[^"]*")+/g) || []) {
      const m = t.match(/^(de|from|tem|has|em|in):(.+)$/i), v = m?.[2].replace(/^[@#"]+|"$/g, '');
      if (m && v) out[{ de: 'from', from: 'from', tem: 'has', has: 'has', em: 'in', in: 'in' }[m[1].toLowerCase()]].push(v.toLowerCase());
      else out.terms.push(t.replace(/"/g, ''));
    }
    return out;
  }
  // filtros da busca (texto, de:, tem:, em:) num conjunto de canais; null = nada a procurar
  // scope: { guild } (um servidor), { channel } (uma DM sua), { all: true } (suas DMs + todos os seus servidores) ou {} (suas DMs)
  function searchWhere(uid, q, scope) {
    const p = parseSearch(q), where = ['m.type = 0'], args = [];
    const gid = scope.guild || null;
    if (gid) {
      if (!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, uid) || !canView(gid, uid)) return null; // servidor privado sem cargo: nada
      where.push('c.guild_id = ?'); args.push(gid);
    } else if (scope.channel) {
      if (!get('SELECT 1 x FROM dm_participants WHERE channel_id=? AND user_id=?', scope.channel, uid)) return null;
      where.push('m.channel_id = ?'); args.push(scope.channel);
    } else if (scope.all) {
      where.push('(m.channel_id IN (SELECT channel_id FROM dm_participants WHERE user_id=?) OR c.guild_id IN (SELECT guild_id FROM members WHERE user_id=?))'); args.push(uid, uid);
      const blind = blindGuilds(uid); // servidores privados onde ainda não vê os canais
      if (blind.length) { where.push('(c.guild_id IS NULL OR c.guild_id NOT IN (SELECT value FROM json_each(?)))'); args.push(JSON.stringify(blind)); }
    } else { where.push('m.channel_id IN (SELECT channel_id FROM dm_participants WHERE user_id=?)'); args.push(uid); }
    // sala de voz sem "Conectar" fica escondida da pessoa (public/state.js chVisible): o chat dela também fica fora da busca
    if (gid || scope.all) {
      const hidden = all(`SELECT * FROM channels WHERE type=2 AND guild_id ${gid ? '= ?' : 'IN (SELECT guild_id FROM members WHERE user_id=?)'}`, gid || uid)
        .filter(ch => !chp.chCan(ch, uid, CH.CONNECT)).map(ch => ch.id);
      if (hidden.length) { where.push('m.channel_id NOT IN (SELECT value FROM json_each(?))'); args.push(JSON.stringify(hidden)); }
    }
    const fts = p.terms.map(t => t.replace(/[^\p{L}\p{N}_.-]+/gu, ' ').trim()).filter(Boolean).flatMap(t => t.split(/\s+/)).map(t => `"${t}"*`).join(' ');
    if (!fts && p.terms.length) return null; // só pontuação
    for (const name of p.from) {
      where.push('m.author_id IN (SELECT id FROM users WHERE lower(username)=? OR lower(display_name)=?' + (gid ? ' UNION SELECT user_id FROM members WHERE guild_id=? AND lower(nickname)=?' : '') + ')');
      args.push(name, name); if (gid) args.push(gid, name);
    }
    for (const k of p.has) { if (!HAS[k]) return null; where.push('(' + HAS[k] + ')'); }
    for (const name of p.in) { where.push('lower(c.name) = ?'); args.push(name); }
    if (!fts && !p.from.length && !p.has.length && !p.in.length) return null;
    // rest: tudo menos o texto (para as consultas que começam pelo índice de busca)
    const rest = where.join(' AND '), restArgs = [...args];
    if (fts) { where.push('m.rowid IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?)'); args.push(fts); }
    return { where: where.join(' AND '), args, fts, rest, restArgs };
  }
  const FTS_SCAN = 1000;
  const searchScope = (req) => (req.query.guild ? { guild: String(req.query.guild) } : req.query.channel ? { channel: String(req.query.channel) } : req.query.all ? { all: true } : {});
  // ordem: new (mais novas), old (mais antigas) ou relevant (melhor pontuação do índice de busca); 50 por vez, offset para as
  // próximas ("Ver as N mensagens" da busca na coluna das conversas, public/gsearch.js)
  app.get('/api/search', auth, wrap((req, res) => {
    const q = clean(req.query.q, 200); if (!q) return res.json([]);
    const w = searchWhere(req.uid, q, searchScope(req)); if (!w) return res.json([]);
    const sort = String(req.query.sort || 'new'), off = Math.max(0, Math.min(5000, parseInt(req.query.offset, 10) || 0));
    // texto comum (mais de FTS_SCAN mensagens no banco todo) em tudo/DMs: anda pelas mensagens da mais nova para a mais antiga
    // e para nas 50 primeiras que batem (o + impede de começar pelo índice de busca). Antes juntava e ordenava todas as que
    // batem: "j" com 300 mil mensagens levava 230 ms por letra (scripts/busca-bench.mjs). Servidor e DM já vão pelo canal.
    const scan = sort !== 'relevant' && w.fts && !req.query.guild && !req.query.channel && get('SELECT count(*) n FROM messages_fts WHERE messages_fts MATCH ?', w.fts).n > FTS_SCAN;
    const rows = scan
      ? all(`SELECT m.* FROM messages m JOIN channels c ON c.id=m.channel_id WHERE ${w.rest} AND +m.rowid IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?) ORDER BY m.id ${sort === 'old' ? 'ASC' : 'DESC'} LIMIT 50 OFFSET ?`, ...w.restArgs, w.fts, off)
      : sort === 'relevant' && w.fts
      ? all(`SELECT m.* FROM messages m JOIN channels c ON c.id=m.channel_id JOIN messages_fts f ON f.rowid=m.rowid WHERE ${w.where} AND messages_fts MATCH ? ORDER BY bm25(messages_fts), m.id DESC LIMIT 50 OFFSET ?`, ...w.args, w.fts, off)
      : all(`SELECT m.* FROM messages m JOIN channels c ON c.id=m.channel_id WHERE ${w.where} ORDER BY m.id ${sort === 'old' ? 'ASC' : 'DESC'} LIMIT 50 OFFSET ?`, ...w.args, off);
    res.json(rows.map(messageObj));
  }));
  // busca em tudo, agrupada: um item por servidor (quantas mensagens, em quantos canais) e um por conversa
  app.get('/api/search/groups', auth, wrap((req, res) => {
    const q = clean(req.query.q, 200); if (!q) return res.json([]);
    const scope = String(req.query.scope || 'all');
    const w = searchWhere(req.uid, q, scope === 'dms' ? {} : scope === 'all' ? { all: true } : { guild: scope }); if (!w) return res.json([]);
    const sort = String(req.query.sort || 'new');
    // com texto, começa pelo índice de busca (CROSS JOIN fixa a ordem): num servidor só, o SQLite preferia passar por todas as
    // mensagens dos canais dele ("j" num servidor de 300 mil: 470 → 90 ms)
    const from = w.fts ? `messages_fts f CROSS JOIN messages m ON m.rowid=f.rowid CROSS JOIN channels c ON c.id=m.channel_id WHERE messages_fts MATCH ? AND ${w.rest}` : `messages m JOIN channels c ON c.id=m.channel_id WHERE ${w.where}`;
    const rows = all(`SELECT c.guild_id g, CASE WHEN c.guild_id IS NULL THEN m.channel_id END dm, COUNT(*) n, COUNT(DISTINCT m.channel_id) chs, MAX(m.created_at) last, MIN(m.created_at) first
    FROM ${from} GROUP BY COALESCE(c.guild_id, m.channel_id)
    ORDER BY ${sort === 'old' ? 'first ASC' : sort === 'relevant' ? 'n DESC, last DESC' : 'last DESC'} LIMIT 50`, ...(w.fts ? [w.fts, ...w.restArgs] : w.args));
    res.json(rows.map(r => ({ guild_id: r.g || null, channel_id: r.dm || null, count: r.n, channels: r.chs, last: r.last, first: r.first })));
  }));
  // Caixa de entrada: menções, respostas e @everyone dirigidos a mim, de todos os servidores e DMs
  app.get('/api/inbox', auth, wrap((req, res) => {
    const before = req.query.before ? String(req.query.before) : '99999999999999999999';
    const rows = all(`SELECT m.*, mm.kind, c.guild_id, c.name channel_name FROM mentions mm JOIN messages m ON m.id=mm.message_id JOIN channels c ON c.id=m.channel_id
    WHERE mm.user_id=? AND m.id<? AND m.author_id NOT IN (SELECT value FROM json_each(?)) AND (c.guild_id IN (SELECT guild_id FROM members WHERE user_id=?) OR c.id IN (SELECT channel_id FROM dm_participants WHERE user_id=?))
    AND (c.guild_id IS NULL OR c.guild_id NOT IN (SELECT value FROM json_each(?)))
    ORDER BY m.id DESC LIMIT 30`, req.uid, before, ignoredJson(req.uid), req.uid, req.uid, JSON.stringify(blindGuilds(req.uid))); // servidor privado sem cargo: fora // quem a pessoa ignorou não aparece na Caixa de entrada
    res.json(rows.map(r => {
      const rs = get('SELECT last_id FROM read_states WHERE user_id=? AND channel_id=?', req.uid, r.channel_id);
      return { ...messageObj(r), guild_id: r.guild_id, channel_name: r.channel_name, kind: r.kind, unread: !rs || rs.last_id < r.id };
    }));
  }));
  // Quem a mensagem marca: só contas que estão no canal (no máximo 50 por mensagem). @everyone/@here de quem não modera
  // notifica no máximo 1 vez a cada 5 min por servidor: sem isso, 5 mensagens por segundo com @everyone num servidor de
  // 5.000 pessoas gravavam 25 mil linhas na caixa de entrada por segundo (a mensagem continua indo; só não notifica).
  const everyoneAt = new Map(); // `${gid}:${uid}` -> última @everyone que notificou
  setInterval(() => { const old = Date.now() - 300e3; for (const [k, t] of everyoneAt) if (t < old) everyoneAt.delete(k); }, 60e3).unref();
  function resolveMentions(content, ch, authorId, fresh = true) {
    if (ch.guild_id && /@everyone|@here/.test(content)) {
      const k = ch.guild_id + ':' + authorId, mod = can(ch.guild_id, authorId, P.MANAGE_MESSAGES) || can(ch.guild_id, authorId, P.MODERATE);
      if (mod || !fresh || Date.now() - (everyoneAt.get(k) || 0) > 300e3) { if (fresh && !mod) everyoneAt.set(k, Date.now()); return { everyone: true, ids: channelAudience(ch) }; }
    }
    const want = [...new Set([...content.matchAll(/<@(\d{1,24})>/g)].map(x => x[1]))].slice(0, 50);
    const isIn = ch.guild_id ? (id) => !!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', ch.guild_id, id)
      : (id) => !!get('SELECT 1 x FROM dm_participants WHERE channel_id=? AND user_id=?', ch.id, id);
    const ids = new Set(want.filter(isIn));
    // @cargo (<@&id>): marca quem tem o cargo neste servidor. Quem não modera notifica cada cargo no máximo 1 vez a cada 5 min
    // (mesma conta do @everyone: um cargo pode ter o servidor inteiro)
    if (ch.guild_id) {
      const mod = can(ch.guild_id, authorId, P.MANAGE_MESSAGES) || can(ch.guild_id, authorId, P.MODERATE);
      for (const rid of [...new Set([...content.matchAll(/<@&(\d{1,24})>/g)].map(x => x[1]))].slice(0, 5)) {
        if (!get('SELECT 1 x FROM roles WHERE id=? AND guild_id=?', rid, ch.guild_id)) continue;
        const k = ch.guild_id + ':' + authorId + ':' + rid;
        if (!mod && fresh && Date.now() - (everyoneAt.get(k) || 0) <= 300e3) continue;
        if (fresh && !mod) everyoneAt.set(k, Date.now());
        for (const r of all('SELECT user_id FROM member_roles WHERE guild_id=? AND role_id=?', ch.guild_id, rid)) ids.add(r.user_id);
      }
    }
    // servidor privado: quem ainda não vê os canais não é marcado (nem caixa de entrada nem aviso)
    const sees = ch.guild_id && !viewAll(ch.guild_id) ? (id) => canView(ch.guild_id, id) : null;
    return { everyone: false, ids: sees ? [...ids].filter(sees) : [...ids] };
  }
  function saveMentions(m, ch, mn) { // grava quem deve ver esta mensagem na caixa de entrada (uma transação: 5.000 linhas levam ms, não segundos)
    tx(() => {
      run("DELETE FROM mentions WHERE message_id=? AND kind<>'reply'", m.id);
      for (const id of mn.ids) if (id !== m.author_id) run('INSERT OR IGNORE INTO mentions VALUES(?,?,?)', m.id, id, mn.everyone ? 'everyone' : 'mention');
    });
  }
  // envio idempotente: o app manda um nonce único por mensagem e o repete em cada nova tentativa (rede caiu, túnel
  // respondeu 502…). O par (autor, nonce) fica guardado por NONCE_MS; se vier de novo, devolve a mesma mensagem sem
  // duplicar. A conferência e a gravação rodam no mesmo trecho síncrono: dois pedidos iguais ao mesmo tempo não passam juntos.
  const TONES = new Set(['shout', 'soft']); // tom da mensagem (public/tone.js)
  const NONCE_MS = 10 * 60e3, NONCE_RE = /^[\w-]{8,64}$/;
  db.exec(`CREATE TABLE IF NOT EXISTS message_nonces(user_id TEXT NOT NULL, nonce TEXT NOT NULL, message_id TEXT NOT NULL, channel_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(user_id, nonce)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS message_nonces_at ON message_nonces(at);`);
  let noncePruned = 0;
  const nonceOf = (req) => (typeof req.body?.nonce === 'string' && NONCE_RE.test(req.body.nonce) ? req.body.nonce : null);
  function repeated(req, res, ch, nonce) {
    const hit = get('SELECT message_id, channel_id FROM message_nonces WHERE user_id=? AND nonce=? AND at>?', req.uid, nonce, Date.now() - NONCE_MS);
    if (!hit) return false;
    if (hit.channel_id !== ch.id) { bad(res, 'Este envio já foi usado em outra conversa', 409); return true; }
    const row = get('SELECT * FROM messages WHERE id=?', hit.message_id);
    if (!row) { res.json({ id: hit.message_id, channel_id: ch.id, deleted: true, repeated: true }); return true; } // apagada nesse meio-tempo: não volta
    const mentions = all("SELECT user_id FROM mentions WHERE message_id=? AND kind<>'reply'", row.id).map(x => x.user_id);
    res.json({ ...messageObj(row), guild_id: ch.guild_id, mentions, ...(ch.type === 11 ? { forum_id: ch.parent_id } : {}), repeated: true });
    return true;
  }
  // enviar: a rota e a mensagem agendada (server/scheduled.js, sendAs abaixo) passam pelas mesmas regras
  const sendMessage = (req, res) => {
    const ch = channelFor(req, res); if (!ch) return;
    const nonce = nonceOf(req);
    if (nonce && repeated(req, res, ch, nonce)) return; // tentativa repetida de um envio que já entrou
    if (ch.type === 4 || ch.type === 15 || ch.type === 17) return bad(res, 'Canal não aceita mensagens');
    if (!d.forum.canReply(ch, req.uid)) return bad(res, 'Este post está trancado: só a moderação comenta', 403);
    if (timedOut(ch.guild_id, req.uid)) return bad(res, 'Você está de castigo neste servidor', 403);
    if (d.rulesBlock(ch.guild_id, req.uid, res, 'mandar mensagens')) return; // server/onboarding.js
    // DM para quem a pessoa só conhece por um servidor cujas regras ela ainda não aceitou (server/onboarding.js dmBlocked)
    if (ch.type === 1) { const gid = d.dmRules(req.uid, get('SELECT user_id FROM dm_participants WHERE channel_id=? AND user_id<>?', ch.id, req.uid)?.user_id); if (gid) return res.status(403).json({ error: 'Aceite as regras do servidor para mandar mensagem a quem você conheceu lá', code: 'rules', guild_id: gid }); }
    if (!chp.chCan(ch, req.uid, CH.SEND)) return bad(res, 'Você não tem permissão para enviar mensagens neste canal', 403);
    // agendada esperando o modo lento: confere antes do limite de velocidade, senão cada tentativa gastaria o limite da
    // pessoa (com várias na fila, as outras dela e até o que ela digita falhavam com "rápido demais")
    if (req.scheduled) { const left = slow.wait(ch, req.uid); if (left) return slow.refuse(res, left); }
    if (!rateOk(req.uid)) return bad(res, 'Você está enviando mensagens rápido demais', 429);
    { const wait = reputation.slowWait(ch.guild_id, req.uid); // soft-mute da reputação: 1 mensagem a cada N segundos
      if (wait) return res.status(429).json({ error: `Envio limitado pela comunidade: espere ${wait >= 60 ? Math.ceil(wait / 60) + ' min' : wait + ' s'} para a próxima mensagem`, retry_after: wait, softmute: true }); }
    { const left = slow.wait(ch, req.uid); if (left) return slow.refuse(res, left); } // modo lento do canal (server/slowmode.js); recusada não reinicia o contador
    const mc = messageContent(req.body.content, ch); if (mc.error) return bad(res, mc.error);
    const content = mc.content; // protegida (e2ee:…): o servidor guarda e repassa sem conseguir ler (server/e2ee.js)
    { const am = d.automod?.check(ch, req.uid, content, { e2ee: mc.e2ee }); if (am) return res.status(403).json({ error: am.error, code: 'automod', rule: am.rule }); } // AutoMod do servidor (server/automod.js)
    const atts = (Array.isArray(req.body.attachments) ? req.body.attachments : []).slice(0, 10)
      .filter(a => a && isFileUrl(a.url))
      .map(a => {
        const o = { url: a.url, name: clean(a.name, 200), size: +a.size || 0, type: clean(a.type, 100) };
        if (VIDEO_KINDS.includes(a.vc)) o.vc = a.vc; // codec da imagem do vídeo (finalizeUpload), para medir quem não consegue assistir
        if (a.spoiler === true) o.spoiler = true; // anexo marcado como spoiler no envio: fica borrado para todos até clicar
        if (typeof a.alt === 'string' && a.alt.trim() && a.enc !== true) o.alt = clean(a.alt, 1000); // texto alternativo (descrição para leitor de tela)
        if (a.enc === true) o.enc = true; // arquivo cifrado no aparelho (conversa protegida): nome e tipo de verdade vão dentro da mensagem cifrada
        if (a.voice === true) { // mensagem de voz: forma de onda (base64, até 256 barras) e duração
          o.voice = true; o.duration = Math.max(0, Math.min(3600, +a.duration || 0));
          o.waveform = /^[A-Za-z0-9+/=]{0,400}$/.test(a.waveform || '') ? a.waveform : '';
        }
        // foto: largura e altura lidas do arquivo (o chat reserva o espaço antes dela carregar; server/imgsize.js)
        if (!o.enc && /^image\//.test(o.type)) { const sz = imageSize(path.join(UPLOAD_DIR, path.basename(a.url.split('/')[2] || ''))); if (sz) Object.assign(o, sz); }
        return o;
      });
    if (!content.trim() && !atts.length) return bad(res, 'Mensagem vazia');
    // galeria: post novo precisa de foto ou vídeo; comentário (resposta a um post) pode ser só texto
    if (ch.type === 16 && !req.body.reply_to && !atts.some(a => /^(image|video)\//.test(a.type) || /\.(png|jpe?g|gif|webp|avif|mp4|webm|mov|m4v)$/i.test(a.name || a.url))) return bad(res, 'Na galeria, cada post precisa de uma foto ou vídeo (para comentar, responda a um post)');
    if (atts.length && !chp.chCan(ch, req.uid, CH.ATTACH)) return bad(res, 'Você não tem permissão para enviar arquivos neste canal', 403);
    if (ch.type === 1) {
      const other = all('SELECT user_id FROM dm_participants WHERE channel_id=? AND user_id<>?', ch.id, req.uid)[0];
      if (other && get('SELECT 1 x FROM relationships WHERE user_id=? AND other_id=? AND type=2', other.user_id, req.uid)) return bad(res, 'Você não pode enviar mensagens para este usuário', 403);
    }
    // encaminhada: a original tem de existir num canal que a pessoa vê, não ser protegida nem enquete/evento, e o texto
    // tem de ser o mesmo (numa conversa protegida o servidor não lê: confia no app). Guarda só de onde veio, não o autor.
    let fwd = null;
    if (req.body.forward && typeof req.body.forward === 'object') {
      const sc = get('SELECT * FROM channels WHERE id=?', String(req.body.forward.channel_id || ''));
      const om = sc && canAccessChannel(req.uid, sc) && get('SELECT * FROM messages WHERE id=? AND channel_id=?', String(req.body.forward.message_id || ''), sc.id);
      if (!om || (om.type || 0) !== 0 || isE2ee(om.content) || /^(📊|📅)/u.test(om.content || '')) return bad(res, 'Esta mensagem não pode ser encaminhada');
      if (!mc.e2ee && content !== (om.content || '')) return bad(res, 'O texto encaminhado não confere com o original');
      const sg = sc.guild_id && get('SELECT name FROM guilds WHERE id=?', sc.guild_id);
      fwd = JSON.stringify({ channel_id: sc.id, guild_id: sc.guild_id || null, message_id: om.id, created_at: om.created_at, ...(om.tone ? { tone: om.tone } : {}),
        from: sc.guild_id ? `#${sc.name}${sg ? ' · ' + sg.name : ''}` : sc.type === 1 ? 'Mensagem direta' : 'Grupo' });
    }
    // resposta: só a uma mensagem que existe neste canal (antes qualquer texto era guardado, até 1 MB)
    const replyTo = req.body.reply_to && /^\d{1,24}$/.test(String(req.body.reply_to)) && get('SELECT 1 x FROM messages WHERE id=? AND channel_id=?', String(req.body.reply_to), ch.id) ? String(req.body.reply_to) : null;
    // tom (📢 gritar / 🤫 baixinho): encaminhada leva o da original; senão o que veio no envio
    const tone = fwd ? (JSON.parse(fwd).tone || null) : (TONES.has(req.body.tone) ? req.body.tone : null);
    const id = newId();
    // uma transação só para as gravações do envio (mensagem, nonce, lido, menções e a marca de resposta): ou entra tudo
    // ou nada (antes, um erro no meio deixava a mensagem sem as menções ou sem o "lido")
    const { row, mn, rep } = tx(() => {
      run('INSERT INTO messages(id,channel_id,author_id,content,created_at,reply_to,attachments,fwd,tone) VALUES(?,?,?,?,?,?,?,?,?)',
        id, ch.id, req.uid, content, Date.now(), fwd ? null : replyTo, JSON.stringify(atts), fwd, tone);
      if (nonce) run('INSERT OR REPLACE INTO message_nonces VALUES(?,?,?,?,?)', req.uid, nonce, id, ch.id, Date.now());
      if (!req.scheduled) run('INSERT INTO read_states VALUES(?,?,?) ON CONFLICT(user_id,channel_id) DO UPDATE SET last_id=excluded.last_id', req.uid, ch.id, id);
      const row = get('SELECT * FROM messages WHERE id=?', id);
      const mn = fwd ? { everyone: false, ids: [] } : resolveMentions(content, ch, req.uid); // encaminhada não marca ninguém de novo
      // resposta marca quem escreveu a original (como o "@ LIGADO" do Discord), a não ser que quem responde desligue (reply_ping: false)
      if (row.reply_to && req.body.reply_ping !== false && !mn.everyone) { const ra = get('SELECT author_id FROM messages WHERE id=? AND channel_id=?', row.reply_to, ch.id)?.author_id; if (ra && ra !== req.uid && !mn.ids.includes(ra) && canAccessChannel(ra, ch)) mn.ids.push(ra); } // quem saiu do servidor não é marcado
      saveMentions(row, ch, mn);
      const rep = row.reply_to && get('SELECT author_id FROM messages WHERE id=? AND channel_id=?', row.reply_to, ch.id);
      if (rep && rep.author_id !== req.uid) run('INSERT OR REPLACE INTO mentions VALUES(?,?,?)', id, rep.author_id, 'reply');
      return { row, mn, rep };
    });
    slow.mark(ch, req.uid); // no mesmo trecho síncrono da conferência: dois envios ao mesmo tempo não passam juntos
    if (nonce && Date.now() - noncePruned > 60e3) { noncePruned = Date.now(); run('DELETE FROM message_nonces WHERE at<?', Date.now() - NONCE_MS); }
    d.clips.recordClipShares(row, req.uid);
    // aviso no celular de quem foi marcado pelo nome ou teve a mensagem respondida (o @everyone não; server/pushalerts.js)
    d.pushAlerts?.onMention(row, ch, [...(mn.everyone ? [] : mn.ids), ...(rep && rep.author_id !== req.uid ? [rep.author_id] : [])], isE2ee(content));
    d.pushAlerts?.onDm(row, ch, isE2ee(content)); // DM e grupo: aviso de mensagem nova (o marcado já recebeu o da menção)
    const msg = { ...messageObj(row), guild_id: ch.guild_id, mentions: mn.ids, ...(ch.type === 11 ? { forum_id: ch.parent_id } : {}) }; // comentário de post: o app conta sem tratar como canal
    dispatch(channelAudience(ch), 'MESSAGE_CREATE', msg);
    uxFirst(req.uid, 'message');
    if (!req.scheduled) dispatch([req.uid], 'READ_STATE', { channel_id: ch.id, last_id: id, latest: true, tab: req.get('x-lc-tab') || null }); // respondeu num aparelho: lido em todos
    res.json(ch.guild_id && reputation.slowWait(ch.guild_id, req.uid) ? { ...msg, slow_wait: reputation.slowWait(ch.guild_id, req.uid) } : msg);
  };
  app.post('/api/channels/:id/messages', auth, wrap(sendMessage));
  app.patch('/api/channels/:id/messages/:mid', auth, wrap((req, res) => {
    const ch = channelFor(req, res); if (!ch) return;
    const m = get('SELECT * FROM messages WHERE id=? AND channel_id=?', req.params.mid, ch.id);
    if (!m || m.author_id !== req.uid) return bad(res, 'Sem permissão', 403);
    if (m.xpost) return bad(res, 'Esta mensagem veio de um canal de anúncios seguido: edite a original', 403);
    const mc = messageContent(req.body.content, ch); if (mc.error) return bad(res, mc.error);
    const content = mc.content;
    if (!content.trim()) return bad(res, 'Mensagem vazia');
    { const am = d.automod?.check(ch, req.uid, content, { edit: true, e2ee: mc.e2ee }); if (am) return res.status(403).json({ error: am.error, code: 'automod', rule: am.rule }); } // AutoMod: a edição não escapa das palavras e links
    if (get('SELECT 1 x FROM polls WHERE message_id=?', m.id)) return bad(res, 'Enquetes não podem ser editadas');
    if (get('SELECT 1 x FROM events WHERE message_id=?', m.id)) return bad(res, 'Anúncios de evento não podem ser editados (edite o evento)');
    run('UPDATE messages SET content=?,edited_at=? WHERE id=?', content, Date.now(), m.id);
    msglog.record('edit', ch, m, req.uid, content); // registro de mensagens (só servidores; server/msglog.js)
    // editar para pôr @everyone conta como uma nova @everyone; editar uma que já notificava mantém
    saveMentions(m, ch, resolveMentions(content, ch, req.uid, !/@everyone|@here/.test(m.content || '')));
    dispatch(channelAudience(ch), 'MESSAGE_UPDATE', { ...messageObj(get('SELECT * FROM messages WHERE id=?', m.id)), guild_id: ch.guild_id });
    if (m.pub) d.follows?.sourceEdited(m, content); // publicada: as cópias acompanham (server/follows.js)
    res.json({});
  }));
  app.delete('/api/channels/:id/messages/:mid', auth, wrap((req, res) => {
    const ch = channelFor(req, res); if (!ch) return;
    const m = get('SELECT * FROM messages WHERE id=? AND channel_id=?', req.params.mid, ch.id);
    if (!m || (m.author_id !== req.uid && !(ch.guild_id && can(ch.guild_id, req.uid, P.MANAGE_MESSAGES)))) return bad(res, 'Sem permissão', 403);
    const sharedIds = all('SELECT clip_id FROM clip_shares WHERE message_id=?', m.id).map(r => r.clip_id); // a mensagem levava o link: o compartilhamento sai
    run('DELETE FROM messages WHERE id=?', m.id);
    msglog.record('delete', ch, m, req.uid);
    d.clips.dropClipsOfMessage(m.id);
    for (const cid of sharedIds) d.clips.pushClipStats(cid);
    if (m.author_id !== req.uid) audit(ch.guild_id, req.uid, 'message_delete', m.author_id, `#${ch.name}: ${(m.content || '').slice(0, 200)}`);
    dispatch(channelAudience(ch), 'MESSAGE_DELETE', { id: m.id, channel_id: ch.id, guild_id: ch.guild_id });
    if (m.pub) d.follows?.sourceGone(m.id); // publicada: as cópias ficam com "[mensagem original apagada]"
    res.json({});
  }));
  // remove um anexo da mensagem (a mensagem some se ficar sem texto e sem anexos)
  app.delete('/api/channels/:id/messages/:mid/attachments/:idx', auth, wrap((req, res) => {
    const ch = channelFor(req, res); if (!ch) return;
    const m = get('SELECT * FROM messages WHERE id=? AND channel_id=?', req.params.mid, ch.id);
    if (!m || (m.author_id !== req.uid && !(ch.guild_id && can(ch.guild_id, req.uid, P.MANAGE_MESSAGES)))) return bad(res, 'Sem permissão', 403);
    const atts = JSON.parse(m.attachments || '[]'), i = +req.params.idx;
    if (!Number.isInteger(i) || !atts[i]) return bad(res, 'Anexo não encontrado', 404);
    const [gone] = atts.splice(i, 1);
    for (const c of all('SELECT * FROM clips WHERE message_id=? AND url=?', m.id, String(gone.url))) { run('DELETE FROM clips WHERE id=?', c.id); dispatch(channelAudience(ch), 'CLIP_DELETE', { id: c.id, guild_id: c.guild_id }); }
    if (m.author_id !== req.uid) audit(ch.guild_id, req.uid, 'message_delete', m.author_id, `#${ch.name}: anexo ${gone.name}`);
    if (!atts.length && !(m.content || '').trim()) {
      run('DELETE FROM messages WHERE id=?', m.id);
      dispatch(channelAudience(ch), 'MESSAGE_DELETE', { id: m.id, channel_id: ch.id, guild_id: ch.guild_id });
    } else {
      run('UPDATE messages SET attachments=? WHERE id=?', JSON.stringify(atts), m.id);
      dispatch(channelAudience(ch), 'MESSAGE_UPDATE', { ...messageObj(get('SELECT * FROM messages WHERE id=?', m.id)), guild_id: ch.guild_id });
    }
    unlinkIfUnused(gone.url);
    res.json({});
  }));
  // tira um link do texto da mensagem (aba Arquivos → Excluir): quem enviou ou quem tem "Gerenciar mensagens" (admin/cargo).
  // "[texto](link)" vira só o texto; a mensagem some se ficar sem texto e sem anexos.
  app.delete('/api/channels/:id/messages/:mid/links', auth, wrap((req, res) => {
    const ch = channelFor(req, res); if (!ch) return;
    const m = get('SELECT * FROM messages WHERE id=? AND channel_id=?', req.params.mid, ch.id);
    if (!m || (m.author_id !== req.uid && !(ch.guild_id && can(ch.guild_id, req.uid, P.MANAGE_MESSAGES)))) return bad(res, 'Sem permissão', 403);
    const url = String(req.query.url || req.body?.url || '');
    if (!url || !linksOf(m.content).includes(url)) return bad(res, 'Link não encontrado', 404);
    const esc = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const content = String(m.content || '')
      .replace(new RegExp('\\[([^\\]]*)\\]\\(<?' + esc + '>?\\)', 'g'), '$1')
      .replace(new RegExp('<' + esc + '>', 'g'), '')
      .split(url).join('')
      .replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (m.author_id !== req.uid) audit(ch.guild_id, req.uid, 'message_delete', m.author_id, `#${ch.name}: link ${url.slice(0, 180)}`);
    if (!content && JSON.parse(m.attachments || '[]').length === 0) {
      run('DELETE FROM messages WHERE id=?', m.id);
      msglog.record('delete', ch, m, req.uid);
      d.clips.dropClipsOfMessage(m.id);
      dispatch(channelAudience(ch), 'MESSAGE_DELETE', { id: m.id, channel_id: ch.id, guild_id: ch.guild_id });
    } else {
      run('UPDATE messages SET content=?,edited_at=? WHERE id=?', content, Date.now(), m.id);
      msglog.record('edit', ch, m, req.uid, content);
      dispatch(channelAudience(ch), 'MESSAGE_UPDATE', { ...messageObj(get('SELECT * FROM messages WHERE id=?', m.id)), guild_id: ch.guild_id });
    }
    res.json({});
  }));
  // manda uma mensagem como a pessoa, pelas mesmas regras da rota (mensagem agendada): { status, data }
  function sendAs(uid, channelId, body) {
    let status = 200, data = null;
    const res = { headersSent: false, status(c) { status = c; return res; }, json(x) { data = x; res.headersSent = true; return res; } };
    // scheduled: não marca o canal como lido (a pessoa não estava lá quando a mensagem saiu)
    try { sendMessage({ uid, scheduled: true, params: { id: String(channelId) }, body: body || {}, get: () => null }, res); } catch (e) { status = 500; data = { error: e.message }; }
    return { status, data };
  }
  return { sendAs };
}

export function mountMessageActions(app, d) {
  const { auth, wrap, bad, clean, get, all, run, ignoredJson = () => '[]', P, CH, chp, can, timedOut, dispatch, channelAudience, channelFor, canAccessChannel, messageObj, audit } = d;
  function setPin(req, res, v) {
    const ch = channelFor(req, res); if (!ch) return;
    if (ch.guild_id && !can(ch.guild_id, req.uid, P.MANAGE_MESSAGES)) return bad(res, 'Sem permissão', 403);
    const m = get('SELECT * FROM messages WHERE id=? AND channel_id=?', req.params.mid, ch.id);
    if (!m) return bad(res, 'Mensagem não encontrada', 404);
    run('UPDATE messages SET pinned=? WHERE id=?', v, m.id);
    dispatch(channelAudience(ch), 'MESSAGE_UPDATE', { ...messageObj(get('SELECT * FROM messages WHERE id=?', m.id)), guild_id: ch.guild_id });
    res.json({});
  }
  // spoiler na mensagem de outra pessoa: o autor ou um moderador (gerenciar mensagens) esconde conteúdo e anexos para todos,
  // sem precisar apagar e pedir para postar de novo. Numa conversa direta só o autor; os outros usam o "só para mim" do app.
  function setSpoiler(req, res, v) {
    const ch = channelFor(req, res); if (!ch) return;
    const m = get('SELECT * FROM messages WHERE id=? AND channel_id=?', req.params.mid, ch.id);
    if (!m) return bad(res, 'Mensagem não encontrada', 404);
    const mod = ch.guild_id && can(ch.guild_id, req.uid, P.MANAGE_MESSAGES);
    if (m.author_id !== req.uid && !mod) return bad(res, 'Só quem enviou ou um moderador pode marcar como spoiler para todos', 403);
    // o autor não desfaz o spoiler que um moderador pôs
    if (!v && m.spoiler_by && m.spoiler_by !== req.uid && m.spoiler_by !== m.author_id && !mod) return bad(res, 'Um moderador marcou esta mensagem como spoiler', 403);
    run('UPDATE messages SET spoiler_by=? WHERE id=?', v ? req.uid : null, m.id);
    if (m.author_id !== req.uid) audit(ch.guild_id, req.uid, v ? 'message_spoiler' : 'message_unspoiler', m.author_id, `#${ch.name}: ${(m.content || '').slice(0, 200) || 'anexo'}`);
    dispatch(channelAudience(ch), 'MESSAGE_UPDATE', { ...messageObj(get('SELECT * FROM messages WHERE id=?', m.id)), guild_id: ch.guild_id });
    res.json({});
  }
  app.put('/api/channels/:id/messages/:mid/spoiler', auth, wrap((req, res) => setSpoiler(req, res, 1)));
  app.delete('/api/channels/:id/messages/:mid/spoiler', auth, wrap((req, res) => setSpoiler(req, res, 0)));
  app.put('/api/channels/:id/pins/:mid', auth, wrap((req, res) => setPin(req, res, 1)));
  app.delete('/api/channels/:id/pins/:mid', auth, wrap((req, res) => setPin(req, res, 0)));
  // combo de reação: a mesma reação somada muitas vezes em pouco tempo "esquenta" (5+ em 1 min: nível 1; 10+: nível 2, COMBO).
  // Conta cada reação que entrou (de qualquer pessoa, também quem tira e põe de novo); guarda o maior nível alcançado
  const COMBO_MS = 60e3, comboHits = new Map(); // 'mensagem|emoji' -> horários das reações que entraram
  function comboHit(mid, emoji) {
    const k = mid + '|' + emoji, now = Date.now(), hits = (comboHits.get(k) || []).filter(t => now - t < COMBO_MS);
    hits.push(now); comboHits.set(k, hits);
    if (comboHits.size > 5000) for (const [kk, v] of comboHits) if (now - v[v.length - 1] >= COMBO_MS) comboHits.delete(kk);
    const level = hits.length >= 10 ? 2 : hits.length >= 5 ? 1 : 0;
    if (level) run('INSERT INTO reaction_combos VALUES(?,?,?) ON CONFLICT(message_id, emoji) DO UPDATE SET level=MAX(level, excluded.level)', mid, emoji, level);
  }
  function reaction(req, res, add) {
    const ch = channelFor(req, res); if (!ch) return;
    const m = get('SELECT * FROM messages WHERE id=? AND channel_id=?', req.params.mid, ch.id);
    if (!m) return bad(res, 'Mensagem não encontrada', 404);
    const emoji = clean(req.params.emoji, 64);
    if (add && timedOut(ch.guild_id, req.uid)) return bad(res, 'Você está de castigo neste servidor', 403);
    if (add && d.rulesBlock(ch.guild_id, req.uid, res, 'reagir')) return; // tirar a própria reação continua valendo
    // sem permissão de reagir: ainda pode somar a uma reação que já existe (como no Discord), não criar uma nova
    if (add && !chp.chCan(ch, req.uid, CH.REACT) && !get('SELECT 1 x FROM reactions WHERE message_id=? AND emoji=?', m.id, emoji)) return bad(res, 'Você não tem permissão para reagir neste canal', 403);
    if (add) { if (run('INSERT OR IGNORE INTO reactions VALUES(?,?,?)', m.id, req.uid, emoji).changes) comboHit(m.id, emoji); }
    else run('DELETE FROM reactions WHERE message_id=? AND user_id=? AND emoji=?', m.id, req.uid, emoji);
    dispatch(channelAudience(ch), 'MESSAGE_UPDATE', { ...messageObj(get('SELECT * FROM messages WHERE id=?', m.id)), guild_id: ch.guild_id });
    res.json({});
  }
  app.put('/api/channels/:id/messages/:mid/reactions/:emoji', auth, wrap((req, res) => reaction(req, res, true)));
  app.delete('/api/channels/:id/messages/:mid/reactions/:emoji', auth, wrap((req, res) => reaction(req, res, false)));
  // lido: grava e avisa NA HORA os outros aparelhos da mesma conta (READ_STATE): o celular tira a não lida, apaga o
  // número do ícone e fecha a notificação daquela conversa — sem "notificação fantasma" do que já foi lido no PC.
  // message_id (opcional): lido até ali (nunca volta para trás); sem ele, até a última mensagem do canal.
  // "quem já viu" (public/seen.js): em DM, grupo e canal com até SEEN_MAX pessoas, cada um vê até onde os outros leram.
  // Quem desliga em Privacidade (privacy.reads.seen) não aparece para os outros e não recebe o dos outros
  const SEEN_MAX = 10;
  function seenAudience(ch) { // quem está na conversa; null se for grande demais
    if (ch.guild_id && get('SELECT COUNT(*) n FROM members WHERE guild_id=?', ch.guild_id).n > 50) return null; // servidor com mais de 50: nem confere canal por canal (o lido é frequente)
    const ids = channelAudience(ch), vis = ch.guild_id ? ids.filter(u => canAccessChannel(u, ch)) : ids;
    return vis.length <= SEEN_MAX ? vis : null;
  }
  app.get('/api/channels/:id/seen', auth, wrap((req, res) => {
    const ch = channelFor(req, res); if (!ch) return;
    if (!d.privacy.seenOn(req.uid)) return res.json({ off: true, seen: [] });
    const aud = seenAudience(ch); if (!aud) return res.json({ big: true, max: SEEN_MAX, seen: [] });
    const others = aud.filter(u => u !== req.uid && d.privacy.seenOn(u));
    const rows = others.length ? all(`SELECT user_id, last_id FROM read_states WHERE channel_id=? AND user_id IN (${others.map(() => '?').join(',')})`, ch.id, ...others) : [];
    res.json({ max: SEEN_MAX, seen: rows });
  }));
  function markRead(uid, ch, upTo, tab) {
    const last = get('SELECT MAX(id) m FROM messages WHERE channel_id=?', ch.id).m; if (!last) return null;
    let id = upTo && upTo < last ? upTo : last;
    const cur = get('SELECT last_id l FROM read_states WHERE user_id=? AND channel_id=?', uid, ch.id)?.l;
    if (cur && cur >= id) id = cur;
    else run('INSERT INTO read_states VALUES(?,?,?) ON CONFLICT(user_id,channel_id) DO UPDATE SET last_id=excluded.last_id', uid, ch.id, id);
    dispatch([uid], 'READ_STATE', { channel_id: ch.id, last_id: id, latest: id === last, tab: tab || null });
    if (id !== cur && d.privacy.seenOn(uid)) { const aud = seenAudience(ch); if (aud) { const to = aud.filter(u => u !== uid && d.privacy.seenOn(u)); if (to.length) dispatch(to, 'SEEN', { channel_id: ch.id, user_id: uid, last_id: id }); } }
    return id;
  }
  // "Marcar como não lida" (clique direito numa mensagem): o lido volta para logo antes dela, nos aparelhos todos
  // (UNREAD_STATE). Conta as mensagens dos outros a partir dali (até 100, como o READY); se só houver as minhas, conta 1.
  app.post('/api/channels/:id/unread', auth, wrap((req, res) => {
    const ch = channelFor(req, res); if (!ch) return;
    const m = req.body?.message_id && get('SELECT id, created_at FROM messages WHERE id=? AND channel_id=?', String(req.body.message_id), ch.id);
    if (!m) return bad(res, 'Mensagem não encontrada', 404);
    const prev = get('SELECT MAX(id) p FROM messages WHERE channel_id=? AND id<?', ch.id, m.id).p || '0';
    run('INSERT INTO read_states VALUES(?,?,?) ON CONFLICT(user_id,channel_id) DO UPDATE SET last_id=excluded.last_id', req.uid, ch.id, prev);
    const n = get('SELECT COUNT(*) n FROM (SELECT 1 FROM messages WHERE channel_id=? AND id>? AND author_id<>? AND author_id NOT IN (SELECT value FROM json_each(?)) LIMIT 100)', ch.id, prev, req.uid, ignoredJson(req.uid)).n;
    const first = get('SELECT id, created_at FROM messages WHERE channel_id=? AND id>? AND author_id<>? ORDER BY id LIMIT 1', ch.id, prev, req.uid) || m;
    const d = { channel_id: ch.id, count: Math.max(1, n), last_id: get('SELECT MAX(id) m FROM messages WHERE channel_id=?', ch.id).m, first_id: first.id, first_at: first.created_at, tab: req.get('x-lc-tab') || null };
    dispatch([req.uid], 'UNREAD_STATE', d);
    res.json(d);
  }));
  app.post('/api/channels/:id/ack', auth, wrap((req, res) => {
    const ch = channelFor(req, res); if (!ch) return;
    const id = markRead(req.uid, ch, req.body?.message_id ? String(req.body.message_id) : null, req.get('x-lc-tab'));
    res.json({ last_id: id });
  }));
}
