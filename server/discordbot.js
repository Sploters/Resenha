// Migração do Discord pelo robô oficial do Resenha (só meios oficiais: OAuth2 do Discord e um bot que o dono do servidor
// adiciona; nada de token de conta pessoal). Completa o modelo de servidor (server/discordimport.js), que não traz isto:
// - emojis do servidor (até o limite de 100), figurinhas viram emojis "fig_nome" (as animadas em Lottie ficam de fora),
//   ícone e banner (só se o servidor aqui ainda não tiver);
// - o mapa dos cargos (cargo do Discord -> cargo daqui com o mesmo nome), para quem chega trazer os cargos.
// Fluxo do dono: Importar do Discord → "Adicionar o robô e trazer" abre a autorização do Discord (escopo bot, sem
// permissão nenhuma); o Discord volta em /api/discord-bot/callback, o código é trocado (só assim o servidor do Discord é
// confirmado), o robô lê, o Resenha guarda e o robô sai do servidor do Discord na hora.
// Quem chega: depois de entrar, "Trazer meus cargos do Discord" (OAuth2 identify + guilds.members.read) lê os cargos da
// pessoa naquele servidor do Discord e dá os cargos daqui com o mesmo nome. Cargos de moderação e administração não vêm
// sozinhos (o dono dá à mão).
// Credenciais (do dono da instalação, nunca no código nem no log): DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET e
// DISCORD_BOT_TOKEN, ou <pasta de dados>/oauth.json { "discord": { "client_id", "client_secret", "bot_token" } }.
// No portal do Discord, Redirects: <site>/api/discord-bot/callback e <site>/api/discord-bot/cargos.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const API = () => (process.env.DISCORD_API || 'https://discord.com/api/v10').replace(/\/$/, '');
const CDN = () => (process.env.DISCORD_CDN || 'https://cdn.discordapp.com').replace(/\/$/, '');
const AUTH = () => (process.env.DISCORD_AUTHORIZE || 'https://discord.com/oauth2/authorize');
const STATE_MS = 15 * 60e3, MAX_EMOJIS = 100;
const IMG = { 'image/png': '.png', 'image/gif': '.gif', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/apng': '.png' };

export function mountDiscordBot(app, d) {
  const { auth, wrap, bad, get, all, run, newId, can, P, dispatch, guildMemberIds, memberObj, audit, publicUrl, uploadDir, dataDir, env = process.env } = d;
  let fileAt = 0, file = {};
  const creds = () => {
    if (Date.now() - fileAt > 60e3) { fileAt = Date.now(); try { file = JSON.parse(fs.readFileSync(path.join(dataDir, 'oauth.json'), 'utf8')).discord || {}; } catch { file = {}; } }
    return { id: String(env.DISCORD_CLIENT_ID || file.client_id || '').trim(), secret: String(env.DISCORD_CLIENT_SECRET || file.client_secret || '').trim(), bot: String(env.DISCORD_BOT_TOKEN || file.bot_token || '').trim() };
  };
  const on = () => { const c = creds(); return !!(c.id && c.secret && c.bot); };
  const base = () => String(publicUrl() || '').replace(/\/+$/, '');
  const states = new Map(), results = new Map(); // state -> { kind, gid, uid, at }; "<gid>:<uid>" -> resultado da última importação
  const newState = (o) => { const s = crypto.randomBytes(18).toString('base64url'), t = Date.now(); for (const [k, v] of states) if (t - v.at > STATE_MS) states.delete(k); states.set(s, { ...o, at: t }); return s; };
  const takeState = (s, kind) => { const v = states.get(String(s || '')); states.delete(String(s || '')); return v && v.kind === kind && Date.now() - v.at < STATE_MS ? v : null; };
  try { d.db.exec(`CREATE TABLE IF NOT EXISTS discord_links(guild_id TEXT PRIMARY KEY REFERENCES guilds(id) ON DELETE CASCADE, discord_id TEXT NOT NULL, name TEXT, at INTEGER);
    CREATE TABLE IF NOT EXISTS discord_role_map(guild_id TEXT NOT NULL REFERENCES guilds(id) ON DELETE CASCADE, discord_role_id TEXT NOT NULL, role_id TEXT NOT NULL, PRIMARY KEY(guild_id, discord_role_id));`); } catch { /* já existe */ }

  const discord = async (p, o = {}) => {
    const r = await fetch(API() + p, { ...o, redirect: 'error', signal: AbortSignal.timeout(15e3) });
    if (!r.ok) throw Object.assign(new Error(`Discord respondeu ${r.status}`), { status: r.status });
    return r.status === 204 ? null : r.json();
  };
  const bot = (p, o = {}) => discord(p, { ...o, headers: { ...(o.headers || {}), Authorization: 'Bot ' + creds().bot } });
  const exchange = (code, redirect) => discord('/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: creds().id, client_secret: creds().secret, grant_type: 'authorization_code', code: String(code || ''), redirect_uri: redirect }) });
  // imagem do CDN do Discord vira arquivo daqui
  async function saveImg(url, max) {
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15e3) }).catch(() => null);
    const ext = r?.ok && IMG[String(r.headers.get('content-type') || '').split(';')[0].trim()]; if (!ext) return null;
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length < 32 || buf.length > max) return null;
    const fname = crypto.randomBytes(12).toString('hex') + ext;
    fs.writeFileSync(path.join(uploadDir, fname), buf);
    return `/files/${fname}/discord${ext}`;
  }
  const page = (res, title, text, ok = true) => res.status(ok ? 200 : 400).type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="font-family:system-ui,sans-serif;background:#1e1f22;color:#f2f3f5;display:grid;place-items:center;min-height:90vh;margin:0"><div style="max-width:440px;padding:24px;text-align:center"><h2>${title}</h2><p style="color:#b5bac1;line-height:1.5">${text}</p><p><a style="color:#8ab4ff" href="${base() || '/'}">Voltar ao Resenha</a></p></div>`);
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const isAdmin = (gid, uid) => can(gid, uid, P.ADMIN);

  app.get('/api/discord-bot/status', auth, wrap((req, res) => res.json({ on: on() })));

  // dono: começa (devolve o endereço da autorização do Discord) e depois busca o resultado
  app.post('/api/guilds/:id/discord-bot/start', auth, wrap((req, res) => {
    const gid = req.params.id;
    if (!get('SELECT 1 x FROM guilds WHERE id=?', gid) || !isAdmin(gid, req.uid)) return bad(res, 'Só o dono e os administradores trazem do Discord', 403);
    if (!on()) return bad(res, 'O robô do Discord ainda não está ligado neste Resenha', 409);
    results.delete(`${gid}:${req.uid}`);
    const q = new URLSearchParams({ client_id: creds().id, scope: 'bot', permissions: '0', response_type: 'code', redirect_uri: base() + '/api/discord-bot/callback', state: newState({ kind: 'bot', gid, uid: req.uid }), integration_type: '0' });
    res.json({ url: `${AUTH()}?${q}` });
  }));
  app.get('/api/guilds/:id/discord-bot/result', auth, wrap((req, res) => res.set('Cache-Control', 'no-store').json(results.get(`${req.params.id}:${req.uid}`) || { pending: true })));

  app.get('/api/discord-bot/callback', async (req, res) => {
    const st = takeState(req.query.state, 'bot');
    if (!st) return page(res, 'Link vencido', 'Comece de novo pelo Resenha: Importar do Discord → Adicionar o robô e trazer.', false);
    const key = `${st.gid}:${st.uid}`, fail = (m) => { results.set(key, { error: m }); return page(res, 'Não deu certo', esc(m), false); };
    if (req.query.error || !req.query.code) return fail('A autorização foi cancelada no Discord.');
    let dgid = null;
    try {
      if (!isAdmin(st.gid, st.uid)) return fail('Você não administra mais este servidor do Resenha.');
      const tok = await exchange(req.query.code, base() + '/api/discord-bot/callback');
      dgid = String(tok?.guild?.id || ''); if (!/^\d{5,24}$/.test(dgid)) return fail('O Discord não confirmou o servidor.');
      const [g, emojis, stickers, roles] = await Promise.all([bot(`/guilds/${dgid}`), bot(`/guilds/${dgid}/emojis`).catch(() => []), bot(`/guilds/${dgid}/stickers`).catch(() => []), bot(`/guilds/${dgid}/roles`).catch(() => [])]);
      const gid = st.gid, out = { name: String(g?.name || '').slice(0, 100), emojis: 0, stickers: 0, icon: false, banner: false, roles: 0, skipped: [] };
      const mine = get('SELECT icon, banner FROM guilds WHERE id=?', gid);
      // ícone e banner: só se ainda não tem (nada do que já existe é trocado)
      if (g?.icon && !mine.icon) { const u = await saveImg(`${CDN()}/icons/${dgid}/${g.icon}.${g.icon.startsWith('a_') ? 'gif' : 'png'}?size=512`, 8 << 20); if (u) { run('UPDATE guilds SET icon=? WHERE id=?', u, gid); out.icon = true; } }
      else if (g?.icon) out.skipped.push('o ícone (este servidor já tem um)');
      if (g?.banner && !mine.banner) { const u = await saveImg(`${CDN()}/banners/${dgid}/${g.banner}.${g.banner.startsWith('a_') ? 'gif' : 'png'}?size=1024`, 10 << 20); if (u) { run('UPDATE guilds SET banner=? WHERE id=?', u, gid); out.banner = true; } }
      else if (g?.banner) out.skipped.push('o banner (este servidor já tem um)');
      // emojis e figurinhas (figurinha vira emoji "fig_nome"), sem repetir nome e até o limite
      const names = new Set(all('SELECT name FROM emojis WHERE guild_id=?', gid).map(e => e.name.toLowerCase()));
      let room = MAX_EMOJIS - names.size, lottie = 0, full = 0;
      const add = async (name, url, kind) => {
        name = String(name || '').replace(/[^\w]/g, '_').slice(0, 32); if (name.length < 2) name = (name + '__').slice(0, 2);
        if (names.has(name.toLowerCase())) return;
        if (room <= 0) { full++; return; }
        const u = await saveImg(url, 2 << 20); if (!u) return;
        run('INSERT INTO emojis VALUES(?,?,?,?,?,?)', newId(), gid, name, u, st.uid, Date.now()); names.add(name.toLowerCase()); room--; out[kind]++;
      };
      for (const e of (Array.isArray(emojis) ? emojis : []).slice(0, 250)) if (e?.id && /^\d+$/.test(e.id)) await add(e.name, `${CDN()}/emojis/${e.id}.${e.animated ? 'gif' : 'png'}`, 'emojis');
      for (const s of (Array.isArray(stickers) ? stickers : []).slice(0, 60)) {
        if (!s?.id || !/^\d+$/.test(s.id)) continue;
        if (s.format_type === 3) { lottie++; continue; } // Lottie: animação vetorial, sem imagem
        await add('fig_' + s.name, `${CDN()}/stickers/${s.id}.${s.format_type === 4 ? 'gif' : 'png'}`, 'stickers');
      }
      if (lottie) out.skipped.push(`${lottie} figurinha(s) animada(s) em Lottie`);
      if (full) out.skipped.push(`${full} emoji(s) e figurinha(s) (limite de ${MAX_EMOJIS} emojis por servidor)`);
      // cargos: o do Discord aponta para o daqui com o mesmo nome (os do modelo importado têm o mesmo nome)
      const here = new Map(all('SELECT id, name FROM roles WHERE guild_id=?', gid).map(r => [r.name.trim().toLowerCase(), r.id]));
      run('DELETE FROM discord_role_map WHERE guild_id=?', gid);
      for (const r of Array.isArray(roles) ? roles : []) { const id = !r.managed && r.id !== dgid && here.get(String(r.name || '').trim().toLowerCase()); if (id) { run('INSERT OR REPLACE INTO discord_role_map VALUES(?,?,?)', gid, String(r.id), id); out.roles++; } }
      run('INSERT OR REPLACE INTO discord_links VALUES(?,?,?,?)', gid, dgid, out.name, Date.now());
      const ids = guildMemberIds(gid), n = get('SELECT * FROM guilds WHERE id=?', gid);
      if (out.emojis || out.stickers) dispatch(ids, 'EMOJIS_UPDATE', { guild_id: gid, emojis: all('SELECT id,name,url FROM emojis WHERE guild_id=?', gid) });
      if (out.icon || out.banner) dispatch(ids, 'GUILD_UPDATE', { id: n.id, name: n.name, icon: n.icon, banner: n.banner, description: n.description, accent: n.accent, owner_id: n.owner_id });
      audit(gid, st.uid, 'guild_import', null, `Discord (${out.name}): ${out.emojis} emojis, ${out.stickers} figurinhas${out.icon ? ', ícone' : ''}${out.banner ? ', banner' : ''}, ${out.roles} cargos ligados`);
      results.set(key, out);
      page(res, 'Pronto!', `${out.emojis} emojis, ${out.stickers} figurinhas${out.icon ? ', o ícone' : ''}${out.banner ? ', o banner' : ''} e ${out.roles} cargos ligados vieram de ${esc(out.name)}. O robô já saiu do seu servidor do Discord. Pode voltar ao Resenha.`);
    } catch (e) {
      fail(e.status === 401 || e.status === 403 ? 'O Discord recusou o acesso do robô. Confira se ele foi adicionado ao servidor.' : 'O Discord não respondeu. Tente de novo em instantes.');
    } finally {
      if (dgid) bot(`/users/@me/guilds/${dgid}`, { method: 'DELETE' }).catch(() => { }); // o robô não fica no servidor do Discord
    }
  });

  // quem chega: o servidor veio do Discord e tem cargos ligados?
  const linked = (gid) => get('SELECT discord_id, name FROM discord_links WHERE guild_id=?', gid);
  app.get('/api/guilds/:id/discord-roles', auth, wrap((req, res) => {
    const l = linked(req.params.id), n = l ? get('SELECT COUNT(*) n FROM discord_role_map WHERE guild_id=?', req.params.id).n : 0;
    res.json({ on: on() && !!l && n > 0, name: l?.name || '' });
  }));
  app.post('/api/guilds/:id/discord-roles/start', auth, wrap((req, res) => {
    const gid = req.params.id;
    if (!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, req.uid)) return bad(res, 'Entre no servidor antes', 403);
    if (!on() || !linked(gid)) return bad(res, 'Este servidor não veio do Discord pelo robô do Resenha', 409);
    const q = new URLSearchParams({ client_id: creds().id, scope: 'identify guilds.members.read', response_type: 'code', redirect_uri: base() + '/api/discord-bot/cargos', state: newState({ kind: 'roles', gid, uid: req.uid }) });
    res.json({ url: `${AUTH()}?${q}` });
  }));
  // cargos que não vêm sozinhos: os de moderação e administração
  const POWER = P.ADMIN | P.MANAGE_GUILD | P.MANAGE_ROLES | P.MANAGE_CHANNELS | P.BAN | P.KICK | P.MODERATE | P.MANAGE_MESSAGES;
  app.get('/api/discord-bot/cargos', async (req, res) => {
    const st = takeState(req.query.state, 'roles');
    if (!st) return page(res, 'Link vencido', 'Volte ao Resenha e toque de novo em "Trazer meus cargos do Discord".', false);
    if (req.query.error || !req.query.code) return page(res, 'Cancelado', 'Nada mudou. Dá para tentar de novo pelo menu do servidor.', false);
    try {
      const l = linked(st.gid); if (!l || !get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', st.gid, st.uid)) return page(res, 'Não deu certo', 'Você não está mais neste servidor do Resenha.', false);
      const tok = await exchange(req.query.code, base() + '/api/discord-bot/cargos');
      const m = await discord(`/users/@me/guilds/${l.discord_id}/member`, { headers: { Authorization: 'Bearer ' + tok.access_token } }).catch(e => { if (e.status === 404) return null; throw e; });
      fetch(API() + '/oauth2/token/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: creds().id, client_secret: creds().secret, token: tok.access_token }), signal: AbortSignal.timeout(8e3) }).catch(() => { });
      if (!m) return page(res, 'Não achamos você lá', `A sua conta do Discord não está em ${esc(l.name)}.`, false);
      const map = new Map(all('SELECT discord_role_id d, role_id r FROM discord_role_map WHERE guild_id=?', st.gid).map(x => [x.d, x.r]));
      const want = (Array.isArray(m.roles) ? m.roles : []).map(id => map.get(String(id))).filter(Boolean);
      const roles = want.length ? all(`SELECT id, name, perms FROM roles WHERE guild_id=? AND id IN (${want.map(() => '?').join(',')})`, st.gid, ...want) : [];
      const give = roles.filter(r => !(Number(r.perms) & POWER)), held = roles.length - give.length;
      for (const r of give) run('INSERT OR IGNORE INTO member_roles VALUES(?,?,?)', st.gid, st.uid, r.id);
      if (give.length) { audit(st.gid, st.uid, 'member_roles', st.uid, 'do Discord: ' + give.map(r => r.name).join(', ')); dispatch(guildMemberIds(st.gid), 'MEMBER_UPDATE', { guild_id: st.gid, ...memberObj(st.gid, st.uid) }); d.refreshVoicePerms?.(st.gid); }
      page(res, give.length ? 'Cargos trazidos!' : 'Nenhum cargo para trazer', (give.length ? `Você ganhou: ${esc(give.map(r => r.name).join(', '))}.` : 'Os seus cargos do Discord não têm um cargo igual aqui.') + (held ? ` ${held} cargo(s) de moderação ficam para o dono dar.` : '') + ' Pode voltar ao Resenha.');
    } catch { page(res, 'Não deu certo', 'O Discord não respondeu. Tente de novo em instantes.', false); }
  });
  return { on, linked };
}
