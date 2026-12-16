// AutoMod nativo por servidor, sem bot (Configurações do servidor → AutoMod; public/automod.js). Regras:
// - palavras: lista do servidor; acha mesmo com acento, maiúscula, letra repetida e troca por número (p0rr4); "x*"
//   começa com, "*x" termina com, "*x*" em qualquer parte; frase com espaço vale inteira;
// - links: todos os links (fora os domínios liberados e o próprio site) ou só convites de outros servidores (Discord e
//   convites do Resenha de outro servidor);
// - spam e flood: mensagens demais em poucos segundos, a mesma mensagem repetida ("kkk" e "sim" não contam) e menções
//   demais numa mensagem;
// - anti-invasão: muitas entradas em pouco tempo pausam as entradas novas por um tempo (a moderação libera antes), e
//   idade mínima da conta para entrar;
// - advertências (da moderação ou do AutoMod): ao chegar no limite em 30 dias, castigo automático.
// Cada regra tem ação (bloquear, bloquear + advertência, bloquear + castigo) e exceções por cargo e por canal (o canal de
// uma categoria liberada também fica de fora). Dono, administração e moderação (Gerenciar servidor, Gerenciar mensagens,
// Moderar membros) nunca são barrados. Tudo vai para o registro de auditoria com a ação "automod_*" (sem pessoa).
// Conversa protegida (e2ee) não é lida pelo servidor: fica de fora.
const WARN_WINDOW = 30 * 86400e3, DUPE_WINDOW = 60e3, ACT_GAP = 30e3, MAX_WORDS = 300, MAX_ALLOW = 50;
const ACTIONS = new Set(['block', 'warn', 'timeout']);
export const AM_DEFAULTS = {
  words: { on: false, list: [], action: 'block', roles: [], channels: [] },
  links: { on: false, mode: 'invites', allow: [], action: 'block', roles: [], channels: [] },
  spam: { on: false, msgs: 6, secs: 5, dupes: 3, mentions: 6, action: 'timeout', roles: [], channels: [] },
  raid: { on: false, joins: 10, mins: 2, pause: 30, minAge: 0 },
  warn: { limit: 3, timeout: 60 },
  timeout: 10,
};
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' };
// texto comparável: minúsculas, sem acento, números trocados por letras e letras repetidas juntadas
export const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[013457@$]/g, c => LEET[c]).replace(/(.)\1+/g, '$1');
const words = (s) => norm(s).replace(/[^a-z0-9*\s]+/g, ' ').trim().split(/\s+/).filter(Boolean);
export function wordHit(content, list) {
  const text = String(content || '').replace(/<[@#][!&]?\d+>/g, ' '), toks = words(text), flat = ' ' + toks.join(' ') + ' ', glued = toks.join('');
  for (const raw of list || []) {
    const p = words(raw).join(' '); if (!p || p === '*') continue;
    const core = p.replace(/^\*|\*$/g, '').replace(/\*/g, ''); if (!core) continue;
    const hit = p.startsWith('*') && p.endsWith('*') ? glued.includes(core.replace(/ /g, ''))
      : p.endsWith('*') ? toks.some(t => t.startsWith(core)) || flat.includes(' ' + core)
        : p.startsWith('*') ? toks.some(t => t.endsWith(core))
          : flat.includes(' ' + core + ' ');
    if (hit) return String(raw).slice(0, 40);
  }
  return null;
}
const TLD = 'com|net|org|io|gg|br|me|tv|co|xyz|app|dev|info|ly|link|site|online|shop|store|ru|cn|uk|de|fr|es|pt|it|nl|us|ca|au|jp|in|top|club|live|stream|art|biz|cc|to|sh|so|ai|vc|fm|ws|be|pl|tk|ml|ga|cf|gq|click|fun|lol|pro';
const LINK = new RegExp(`(?:https?:\\/\\/[^\\s<>]+|\\bwww\\.[^\\s<>]+|\\b(?:[a-z0-9-]+\\.)+(?:${TLD})\\b(?:\\/[^\\s<>]*)?)`, 'gi');
export const linksOf = (s) => (String(s || '').match(LINK) || []).map(u => { const m = /^(?:https?:\/\/)?([^/?#:\s]+)(?::\d+)?([^\s]*)$/i.exec(u); return m ? { host: m[1].toLowerCase().replace(/^www\./, ''), path: m[2] || '' } : null; }).filter(Boolean);
const under = (host, d) => host === d || host.endsWith('.' + d);
const DISCORD_INVITE = (l) => (l.host === 'discord.gg' && /^\/[\w-]+/.test(l.path)) || ((under(l.host, 'discord.com') || under(l.host, 'discordapp.com')) && /^\/invite\//i.test(l.path));
const cleanList = (v, max, len) => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[\n,]/)).map(x => String(x).trim().slice(0, len)).filter(Boolean))].slice(0, max);
const ids = (v) => (Array.isArray(v) ? v : []).map(String).filter(x => /^\d{1,24}$/.test(x)).slice(0, 100);
const pick = (v, ok, d) => (ok.includes(+v) ? +v : d);

export function createAutoMod({ db, all, get, run, newId, can, P, dispatch, guildMemberIds, memberObj, audit, currentVoice, leaveVoice, siteHost = () => '', now = () => Date.now() }) {
  try { db.exec('ALTER TABLE guilds ADD COLUMN automod TEXT'); } catch { /* já existe */ }
  try { db.exec('ALTER TABLE guilds ADD COLUMN raid_until INTEGER'); } catch { /* já existe */ }
  db.exec(`CREATE TABLE IF NOT EXISTS warnings(id TEXT PRIMARY KEY, guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE, user_id TEXT NOT NULL,
      by_id TEXT, reason TEXT DEFAULT '', created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_warnings_member ON warnings(guild_id, user_id, created_at);`);
  const cache = new Map(); // gid -> configuração (lida a cada envio)
  const settings = (gid) => {
    if (cache.has(gid)) return cache.get(gid);
    let s = {}; try { s = JSON.parse(get('SELECT automod s FROM guilds WHERE id=?', gid)?.s || '{}'); } catch { /* inválido: padrão */ }
    const out = {}; for (const k of Object.keys(AM_DEFAULTS)) out[k] = typeof AM_DEFAULTS[k] === 'object' ? { ...AM_DEFAULTS[k], ...(s[k] || {}) } : (s[k] ?? AM_DEFAULTS[k]);
    if (cache.size > 500) cache.clear();
    cache.set(gid, out); return out;
  };
  const isMod = (gid, uid) => !!get('SELECT 1 x FROM guilds WHERE id=? AND owner_id=?', gid, uid) || can(gid, uid, P.ADMIN | P.MANAGE_GUILD | P.MANAGE_MESSAGES | P.MODERATE);
  const modsOf = (gid) => guildMemberIds(gid).filter(u => can(gid, u, P.MODERATE | P.MANAGE_GUILD));
  const memberUpdate = (gid, uid) => dispatch(guildMemberIds(gid), 'MEMBER_UPDATE', { guild_id: gid, ...memberObj(gid, uid) });
  // a regra vale para esta pessoa neste canal? (cargo ou canal/categoria nas exceções: não)
  const applies = (r, ch, uid) => {
    if (!r?.on) return false;
    if (r.channels?.length && (r.channels.includes(ch.id) || (ch.parent_id && r.channels.includes(ch.parent_id)))) return false;
    if (r.roles?.length && all('SELECT role_id FROM member_roles WHERE guild_id=? AND user_id=?', ch.guild_id, uid).some(x => r.roles.includes(x.role_id))) return false;
    return true;
  };

  function timeout(gid, uid, mins, why) {
    const until = now() + Math.max(1, mins) * 60e3;
    run('UPDATE members SET timeout_until=? WHERE guild_id=? AND user_id=? AND COALESCE(timeout_until,0)<?', until, gid, uid, until);
    const c = currentVoice?.(uid); if (c && get('SELECT 1 x FROM channels WHERE id=? AND guild_id=?', c, gid)) leaveVoice(uid, c);
    audit(gid, null, 'member_timeout', uid, new Date(until).toISOString() + ' — AutoMod: ' + why);
    memberUpdate(gid, uid);
  }
  // advertência (da moderação ou do AutoMod); no limite em 30 dias, castigo automático
  function warn(gid, uid, by, reason) {
    const t = now(), s = settings(gid);
    run('INSERT INTO warnings(id,guild_id,user_id,by_id,reason,created_at) VALUES(?,?,?,?,?,?)', newId(), gid, uid, by, String(reason || '').slice(0, 300), t);
    const count = get('SELECT COUNT(*) n FROM warnings WHERE guild_id=? AND user_id=? AND created_at>?', gid, uid, t - WARN_WINDOW).n;
    audit(gid, by, 'member_warn', uid, `${count}ª${reason ? ' — ' + String(reason).slice(0, 200) : ''}`);
    dispatch([uid], 'MOD_WARNING', { guild_id: gid, reason: String(reason || '').slice(0, 300), count, limit: s.warn.limit, auto: !by });
    if (s.warn.limit > 0 && count >= s.warn.limit && s.warn.timeout > 0) timeout(gid, uid, s.warn.timeout, `${count} advertências em 30 dias`);
    return count;
  }

  // ---- mensagens ----
  const recent = new Map(); // "<gid>:<uid>" -> [{ t, k }] (k: texto comparável)
  const acted = new Map(); // "<gid>:<uid>:<regra>" -> instante da última ação (tentativas seguidas só são barradas)
  const LABEL = { words: 'palavra bloqueada', links: 'link', invites: 'convite de outro servidor', flood: 'mensagens rápidas demais', dupes: 'mensagem repetida', mentions: 'menções demais' };
  const ERR = { words: 'Sua mensagem tem uma palavra bloqueada neste servidor', links: 'Links não são permitidos aqui', invites: 'Convites de outros servidores não são permitidos aqui', flood: 'Calma: você mandou mensagens rápido demais', dupes: 'Você já mandou essa mensagem várias vezes', mentions: 'Menções demais numa mensagem só' };
  function act(ch, uid, rule, r, sample) {
    const gid = ch.guild_id, key = `${gid}:${uid}:${rule}`, t = now(), s = settings(gid);
    if (t - (acted.get(key) || 0) >= ACT_GAP) {
      acted.set(key, t); if (acted.size > 5000) for (const [k, v] of acted) if (t - v > ACT_GAP) acted.delete(k);
      audit(gid, null, 'automod_' + rule, uid, `#${ch.name || 'canal'}${sample ? ': ' + String(sample).slice(0, 120) : ''}`);
      const why = `${LABEL[rule]} em #${ch.name || 'canal'}`;
      if (r.action === 'warn') warn(gid, uid, null, 'AutoMod: ' + why);
      else if (r.action === 'timeout') timeout(gid, uid, s.timeout, why);
    }
    return { error: ERR[rule], rule };
  }
  // antes de gravar (envio e edição): null = pode; { error } = barrada
  function check(ch, uid, content, { edit = false, e2ee = false } = {}) {
    if (!ch?.guild_id || e2ee || isMod(ch.guild_id, uid)) return null;
    const s = settings(ch.guild_id), text = String(content || '');
    if (text && applies(s.words, ch, uid) && s.words.list.length) { const w = wordHit(text, s.words.list); if (w) return act(ch, uid, 'words', s.words, w); }
    if (text && applies(s.links, ch, uid)) {
      const own = siteHost();
      for (const l of linksOf(text)) {
        const inviteOther = DISCORD_INVITE(l) || (own && under(l.host, own) && /^\/(invite|convite)\/([\w-]+)/i.test(l.path) && (get('SELECT guild_id g FROM invites WHERE code=?', /^\/(?:invite|convite)\/([\w-]+)/i.exec(l.path)[1])?.g || ch.guild_id) !== ch.guild_id);
        if (inviteOther) return act(ch, uid, 'invites', s.links, l.host + l.path);
        if (s.links.mode === 'all' && !(own && under(l.host, own)) && !s.links.allow.some(d => under(l.host, d))) return act(ch, uid, 'links', s.links, l.host);
      }
    }
    if (edit || !applies(s.spam, ch, uid)) return null;
    const mentions = new Set((text.match(/<@[!&]?\d+>/g) || [])).size + (/@(everyone|here)\b/.test(text) ? 1 : 0);
    if (s.spam.mentions > 0 && mentions > s.spam.mentions) return act(ch, uid, 'mentions', s.spam, `${mentions} menções`);
    const key = `${ch.guild_id}:${uid}`, t = now(), k = norm(text).replace(/\s+/g, ' ').trim();
    const list = (recent.get(key) || []).filter(x => t - x.t < DUPE_WINDOW); list.push({ t, k });
    recent.set(key, list.slice(-30)); if (recent.size > 5000) for (const [x, v] of recent) if (!v.length || t - v.at(-1).t > DUPE_WINDOW) recent.delete(x);
    if (list.filter(x => t - x.t < s.spam.secs * 1000).length > s.spam.msgs) { recent.set(key, []); return act(ch, uid, 'flood', s.spam, `${s.spam.msgs}+ em ${s.spam.secs} s`); }
    if (k.length >= 6 && s.spam.dupes > 0 && list.filter(x => x.k === k).length >= s.spam.dupes) return act(ch, uid, 'dupes', s.spam, text.slice(0, 80));
    return null;
  }

  // ---- anti-invasão ----
  const joins = new Map(); // gid -> [instantes]
  const paused = (gid) => (get('SELECT raid_until t FROM guilds WHERE id=?', gid)?.t || 0) > now();
  // antes de entrar por convite ou servidor público: null = pode; texto = motivo da recusa
  function joinCheck(gid, uid) {
    if (paused(gid)) return 'Este servidor pausou a entrada de gente nova por alguns minutos (proteção contra invasão). Tente de novo mais tarde.';
    const r = settings(gid).raid;
    if (r.on && r.minAge > 0) {
      const born = get('SELECT created_at c FROM users WHERE id=?', uid)?.c || 0;
      if (now() - born < r.minAge * 3600e3) return `Este servidor só aceita contas com mais de ${r.minAge >= 24 ? r.minAge / 24 + (r.minAge === 24 ? ' dia' : ' dias') : r.minAge + ' h'}. Tente de novo mais tarde.`;
    }
    return null;
  }
  function onJoin(gid) {
    const r = settings(gid).raid; if (!r.on) return;
    const t = now(), list = (joins.get(gid) || []).filter(x => t - x < r.mins * 60e3); list.push(t); joins.set(gid, list);
    if (list.length < r.joins || paused(gid)) return;
    const until = t + r.pause * 60e3;
    run('UPDATE guilds SET raid_until=? WHERE id=?', until, gid); joins.set(gid, []);
    audit(gid, null, 'automod_raid', null, `${list.length} entradas em ${r.mins} min: entradas pausadas por ${r.pause} min`);
    dispatch(modsOf(gid), 'AUTOMOD_RAID', { guild_id: gid, until, joins: list.length });
  }

  // ---- rotas ----
  function sanitize(cur, b) {
    const s = structuredClone(cur), act = (v, d) => (ACTIONS.has(v) ? v : d);
    if (b.words) { const w = b.words; s.words = { on: w.on ?? s.words.on, list: w.list !== undefined ? cleanList(w.list, MAX_WORDS, 40) : s.words.list, action: act(w.action, s.words.action), roles: w.roles ? ids(w.roles) : s.words.roles, channels: w.channels ? ids(w.channels) : s.words.channels }; s.words.on = !!s.words.on; }
    if (b.links) { const l = b.links; s.links = { on: !!(l.on ?? s.links.on), mode: l.mode === 'all' || l.mode === 'invites' ? l.mode : s.links.mode, allow: l.allow !== undefined ? cleanList(l.allow, MAX_ALLOW, 80).map(d => d.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0]).filter(d => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) : s.links.allow, action: act(l.action, s.links.action), roles: l.roles ? ids(l.roles) : s.links.roles, channels: l.channels ? ids(l.channels) : s.links.channels }; }
    if (b.spam) { const p = b.spam; s.spam = { on: !!(p.on ?? s.spam.on), msgs: pick(p.msgs, [4, 5, 6, 8, 10], s.spam.msgs), secs: pick(p.secs, [3, 5, 10], s.spam.secs), dupes: pick(p.dupes, [0, 2, 3, 4, 5], s.spam.dupes), mentions: pick(p.mentions, [0, 3, 5, 6, 8, 10, 20], s.spam.mentions), action: act(p.action, s.spam.action), roles: p.roles ? ids(p.roles) : s.spam.roles, channels: p.channels ? ids(p.channels) : s.spam.channels }; }
    if (b.raid) { const r = b.raid; s.raid = { on: !!(r.on ?? s.raid.on), joins: pick(r.joins, [5, 10, 15, 20, 30], s.raid.joins), mins: pick(r.mins, [1, 2, 5, 10], s.raid.mins), pause: pick(r.pause, [10, 30, 60, 180], s.raid.pause), minAge: pick(r.minAge, [0, 1, 24, 72, 168], s.raid.minAge) }; }
    if (b.warn) s.warn = { limit: pick(b.warn.limit, [0, 2, 3, 5], s.warn.limit), timeout: pick(b.warn.timeout, [10, 60, 1440, 10080], s.warn.timeout) };
    if (b.timeout !== undefined) s.timeout = pick(b.timeout, [1, 5, 10, 60, 1440], s.timeout);
    return s;
  }
  const view = (gid) => ({ settings: settings(gid), raid_until: paused(gid) ? get('SELECT raid_until t FROM guilds WHERE id=?', gid).t : null });
  function mount(app, { auth, wrap, bad, outranks, ABOVE, clean }) {
    const seeOk = (gid, uid) => can(gid, uid, P.MANAGE_GUILD | P.MODERATE);
    app.get('/api/guilds/:gid/automod', auth, wrap((req, res) => {
      if (!seeOk(req.params.gid, req.uid)) return bad(res, 'Sem permissão', 403);
      res.set('Cache-Control', 'no-store').json(view(req.params.gid));
    }));
    app.patch('/api/guilds/:gid/automod', auth, wrap((req, res) => {
      const gid = req.params.gid; if (!can(gid, req.uid, P.MANAGE_GUILD)) return bad(res, 'Sem permissão', 403);
      const s = sanitize(settings(gid), req.body || {});
      run('UPDATE guilds SET automod=? WHERE id=?', JSON.stringify(s), gid); cache.delete(gid);
      audit(gid, req.uid, 'automod_settings', null, Object.keys(req.body || {}).filter(k => k in AM_DEFAULTS).join(', '));
      res.json(view(gid));
    }));
    app.post('/api/guilds/:gid/automod/unpause', auth, wrap((req, res) => {
      const gid = req.params.gid; if (!seeOk(gid, req.uid)) return bad(res, 'Sem permissão', 403);
      run('UPDATE guilds SET raid_until=NULL WHERE id=?', gid); joins.delete(gid);
      audit(gid, req.uid, 'automod_unpause'); res.json(view(gid));
    }));
    // advertências de um membro (Moderar membros, acima do cargo dele)
    const target = (req, res) => {
      const { gid, uid } = req.params;
      if (!can(gid, req.uid, P.MODERATE)) { bad(res, 'Sem permissão', 403); return null; }
      if (!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, uid)) { bad(res, 'Membro não encontrado', 404); return null; }
      return { gid, uid };
    };
    app.get('/api/guilds/:gid/members/:uid/warnings', auth, wrap((req, res) => {
      const t = target(req, res); if (!t) return;
      res.set('Cache-Control', 'no-store').json({ limit: settings(t.gid).warn.limit, since: now() - WARN_WINDOW,
        warnings: all('SELECT id, by_id, reason, created_at FROM warnings WHERE guild_id=? AND user_id=? ORDER BY created_at DESC LIMIT 50', t.gid, t.uid) });
    }));
    app.post('/api/guilds/:gid/members/:uid/warnings', auth, wrap((req, res) => {
      const t = target(req, res); if (!t) return;
      if (t.uid === req.uid || !outranks(t.gid, req.uid, t.uid)) return bad(res, ABOVE, 403);
      const reason = clean(req.body?.reason, 300); if (!reason) return bad(res, 'Escreva o motivo da advertência');
      res.json({ count: warn(t.gid, t.uid, req.uid, reason) });
    }));
    app.delete('/api/guilds/:gid/warnings/:id', auth, wrap((req, res) => {
      const gid = req.params.gid; if (!can(gid, req.uid, P.MODERATE)) return bad(res, 'Sem permissão', 403);
      const w = get('SELECT * FROM warnings WHERE id=? AND guild_id=?', req.params.id, gid); if (!w) return bad(res, 'Advertência não encontrada', 404);
      run('DELETE FROM warnings WHERE id=?', w.id); audit(gid, req.uid, 'member_warn_remove', w.user_id, w.reason || '');
      res.json({});
    }));
  }
  return { check, joinCheck, onJoin, warn, settings, mount };
}
