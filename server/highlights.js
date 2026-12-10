// Destaques do servidor na Boas-vindas (ideia "Server Home", #142): as mensagens mais reagidas da semana, o que está
// acontecendo agora (canais com conversa nos últimos 30 min) e as mensagens que a moderação destacou por 24 h, 3 ou 7 dias.
// Tudo é filtrado por quem pede: só canais que a pessoa vê (servidor privado sem cargo nem chega aqui, server/index.js
// PRIV_PATHS; sala de voz sem "Conectar" fica de fora, como na lista), sem quem ela ignorou, sem mensagem protegida (e2ee)
// nem com spoiler. "Acontecendo agora" mostra quantas mensagens e quantas pessoas, sem nomes: não revela quem está online.
import { isE2ee } from './e2ee.js';

export const HL_HOURS = [24, 72, 168]; // 24 h, 3 dias, 7 dias
export const HL_MAX = 3; // destaques ativos por servidor
const WEEK = 7 * 864e5, NOW_WIN = 30 * 60e3;

export function mountHighlights(app, d) {
  const { auth, wrap, bad, db, all, get, run, can, P, canAccessChannel, chp, CH, messageObj, dispatch, guildMemberIds, audit, ignoredJson, now = () => Date.now() } = d;
  db.exec(`CREATE TABLE IF NOT EXISTS highlights(message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL, by_id TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_highlights_guild ON highlights(guild_id, expires_at);`);
  const isMember = (gid, uid) => !!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, uid);
  // canais do servidor que a pessoa lê: os de conversa e os posts dos fóruns que ela vê; sala de voz só com "Conectar"
  // (o chat dela). Os posts vêm pelo fórum (mesma regra de acesso), sem conferir um por um
  const readable = (gid, uid) => {
    const chs = all('SELECT * FROM channels WHERE guild_id=? AND type IN (0,2,5,15,16)', gid).filter(ch => sees(uid, ch));
    const forums = chs.filter(c => c.type === 15).map(c => c.id);
    const posts = forums.length ? all('SELECT id FROM channels WHERE type=11 AND parent_id IN (SELECT value FROM json_each(?))', JSON.stringify(forums)) : [];
    return [...chs.filter(c => c.type !== 15), ...posts];
  };
  const clean = (rows) => rows.filter(m => !isE2ee(m.content) && !m.spoiler_by);
  const active = (gid) => all('SELECT * FROM highlights WHERE guild_id=? AND expires_at>? ORDER BY created_at DESC', gid, now());
  // o aviso leva a cada pessoa só os ids das mensagens de canais que ela vê (sala de voz só com "Conectar"), como o GET (#154)
  const sees = (uid, ch) => !!ch && canAccessChannel(uid, ch) && (ch.type !== 2 || chp.chCan(ch, uid, CH.CONNECT));
  const changed = (gid) => {
    const hl = active(gid), chs = new Map(), groups = new Map();
    for (const x of hl) if (!chs.has(x.channel_id)) chs.set(x.channel_id, get('SELECT * FROM channels WHERE id=?', x.channel_id));
    for (const uid of guildMemberIds(gid)) {
      const ids = hl.filter(x => sees(uid, chs.get(x.channel_id))).map(x => x.message_id), k = ids.join(',');
      if (!groups.has(k)) groups.set(k, { ids, uids: [] });
      groups.get(k).uids.push(uid);
    }
    for (const { ids, uids } of groups.values()) dispatch(uids, 'HIGHLIGHTS_UPDATE', { guild_id: gid, ids });
  };

  app.get('/api/guilds/:id/highlights', auth, wrap((req, res) => {
    const gid = String(req.params.id), uid = req.uid;
    if (!isMember(gid, uid)) return bad(res, 'Sem permissão', 403);
    const chs = readable(gid, uid), ids = JSON.stringify(chs.map(c => c.id)), ign = ignoredJson(uid), t = now();
    const out = (m, extra) => ({ ...messageObj(m), ...extra });
    // destaques da moderação (ainda valendo) em canais que a pessoa vê
    const okCh = new Set(chs.map(c => c.id));
    const featured = active(gid).filter(x => okCh.has(x.channel_id)).map(x => ({ x, m: get('SELECT * FROM messages WHERE id=?', x.message_id) }))
      .filter(({ m }) => m && !JSON.parse(ign).includes(m.author_id)).map(({ x, m }) => {
        const hide = !!m.spoiler_by || isE2ee(m.content); // spoiler ou protegida: o cartão não mostra o conteúdo
        return out(m, { until: x.expires_at, ...(hide ? { hidden: true, content: '', attachments: [] } : {}) });
      });
    // mais reagidas da semana: pelo número de reações (cada pessoa conta uma vez por emoji)
    const top = clean(all(`SELECT m.*, COUNT(*) n FROM messages m JOIN reactions r ON r.message_id=m.id
      WHERE m.channel_id IN (SELECT value FROM json_each(?)) AND m.created_at>? AND COALESCE(m.type,0)=0 AND m.author_id NOT IN (SELECT value FROM json_each(?))
      GROUP BY m.id ORDER BY n DESC, m.id DESC LIMIT 8`, ids, t - WEEK, ign)).slice(0, 5).map(m => out(m, { score: m.n }));
    // acontecendo agora: canais com pelo menos 2 mensagens de 2 pessoas nos últimos 30 min (sem nomes), sem contar quem
    // a pessoa ignorou (#155)
    const live = all(`SELECT channel_id, COUNT(*) n, COUNT(DISTINCT author_id) people, MAX(created_at) last FROM messages
      WHERE channel_id IN (SELECT value FROM json_each(?)) AND created_at>? AND COALESCE(type,0)=0 AND author_id NOT IN (SELECT value FROM json_each(?))
      GROUP BY channel_id HAVING n>=2 AND people>=2 ORDER BY last DESC LIMIT 4`, ids, t - NOW_WIN, ign).map(r => ({ channel_id: r.channel_id, messages: r.n, people: r.people, last: r.last }));
    res.set('Cache-Control', 'no-store').json({ featured, top, live, can_feature: can(gid, uid, P.MANAGE_MESSAGES), max: HL_MAX });
  }));

  // destacar uma mensagem (moderação: Gerenciar mensagens) por 24 h, 3 dias ou 7 dias; destacar de novo troca o prazo
  app.put('/api/channels/:id/messages/:mid/highlight', auth, wrap((req, res) => {
    const ch = get('SELECT * FROM channels WHERE id=?', String(req.params.id));
    if (!ch?.guild_id || !canAccessChannel(req.uid, ch)) return bad(res, 'Canal não encontrado', 404);
    if (!can(ch.guild_id, req.uid, P.MANAGE_MESSAGES)) return bad(res, 'Sem permissão', 403);
    const m = get('SELECT * FROM messages WHERE id=? AND channel_id=?', String(req.params.mid), ch.id);
    if (!m || (m.type || 0) !== 0) return bad(res, 'Mensagem não encontrada', 404);
    const hours = Number(req.body?.hours);
    if (!HL_HOURS.includes(hours)) return bad(res, 'Escolha 24 horas, 3 dias ou 7 dias');
    const t = now();
    run('DELETE FROM highlights WHERE guild_id=? AND expires_at<=?', ch.guild_id, t);
    const again = !!get('SELECT 1 x FROM highlights WHERE message_id=?', m.id);
    if (!again && active(ch.guild_id).length >= HL_MAX) return bad(res, `Já há ${HL_MAX} destaques. Tire um antes de destacar outro.`, 409);
    run('INSERT OR REPLACE INTO highlights(message_id,guild_id,channel_id,by_id,created_at,expires_at) VALUES(?,?,?,?,?,?)', m.id, ch.guild_id, ch.id, req.uid, t, t + hours * 3600e3);
    audit(ch.guild_id, req.uid, 'message_highlight', m.id, `${hours === 24 ? '24 horas' : hours / 24 + ' dias'} · #${ch.name}`);
    changed(ch.guild_id);
    res.json({ message_id: m.id, until: t + hours * 3600e3 });
  }));
  app.delete('/api/channels/:id/messages/:mid/highlight', auth, wrap((req, res) => {
    const ch = get('SELECT * FROM channels WHERE id=?', String(req.params.id));
    if (!ch?.guild_id || !canAccessChannel(req.uid, ch)) return bad(res, 'Canal não encontrado', 404);
    if (!can(ch.guild_id, req.uid, P.MANAGE_MESSAGES)) return bad(res, 'Sem permissão', 403);
    const x = get('SELECT * FROM highlights WHERE message_id=? AND channel_id=?', String(req.params.mid), ch.id);
    if (!x) return bad(res, 'Esta mensagem não está em destaque', 404);
    run('DELETE FROM highlights WHERE message_id=?', x.message_id);
    audit(ch.guild_id, req.uid, 'message_unhighlight', x.message_id, '#' + ch.name);
    changed(ch.guild_id);
    res.json({});
  }));
  return { active };
}
