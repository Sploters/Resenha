// Modelos do Resenha (ideia #141): o link de modelo copia só a ESTRUTURA de um servidor — cargos (nome, cor, permissões),
// categorias, canais (nome, tópico, ordem, modo lento, limite da sala, tags e regras do fórum) e as permissões por canal,
// mais o que o @everyone faz (servidor privado). Nunca leva mensagens, membros, cargos de quem, convites, emojis, sons,
// posts de fórum, texto de documento, senha de sala nem imagens. Um modelo por servidor (como no Discord):
// - Config. do servidor › Modelo do servidor: "Gerar link de modelo"; quando o servidor muda, "Sincronizar" grava a
//   estrutura de agora no mesmo link; "Apagar modelo" desfaz o link (o servidor não muda).
// - Adicionar um servidor › "Criar a partir de um modelo" (ou o link #/modelo/<código>): prévia e servidor novo, com
//   quem cria de dono e sozinho dentro.
// Quem gera, sincroniza e apaga: Gerenciar servidor. Quem usa: qualquer conta logada com o link.
import crypto from 'node:crypto';
import { slowValue } from './slowmode.js';

const CH_TYPES = [0, 2, 4, 5, 15, 16, 17];
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const newCode = () => Array.from(crypto.randomBytes(12), b => ALPHA[b % ALPHA.length]).join('');
export const CODE_RE = /^[A-Za-z0-9]{12}$/;

export function mountTemplates(app, d) {
  const { auth, wrap, bad, clean, db, all, get, run, newId, tx, lim, P, chp, can, dispatch, guildFull, audit, userPub } = d;
  db.exec(`CREATE TABLE IF NOT EXISTS guild_templates(code TEXT PRIMARY KEY, guild_id TEXT NOT NULL UNIQUE REFERENCES guilds(id) ON DELETE CASCADE,
    creator_id TEXT, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', data TEXT NOT NULL, uses INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);`);
  const CH_ALL = chp.CH_ALL, ROLE_CH = CH_ALL | 64; // 64: "Ver os canais" do cargo (servidor privado, server/index.js canView)
  const forumCfg = (s) => { try { const c = JSON.parse(s || '{}'); return { tags: Array.isArray(c.tags) ? c.tags : [], guidelines: String(c.guidelines || ''), ...(c.requireTag ? { requireTag: true } : {}), ...(+c.archiveAfter ? { archiveAfter: +c.archiveAfter } : {}), ...(c.layout ? { layout: c.layout } : {}) }; } catch { return { tags: [], guidelines: '' }; } };

  // a estrutura de agora, com chaves próprias (r0, c0…) no lugar dos ids do servidor
  function snapshot(gid) {
    const g = get('SELECT * FROM guilds WHERE id=?', gid);
    const roles = all('SELECT * FROM roles WHERE guild_id=? ORDER BY position DESC, id', gid);
    const chans = all('SELECT * FROM channels WHERE guild_id=? AND type<>11 ORDER BY position, created_at, id', gid);
    const rk = new Map(roles.map((r, i) => [r.id, 'r' + i])), ck = new Map(chans.map((c, i) => [c.id, 'c' + i]));
    return {
      name: g.name, description: g.description || '', everyone_perms: (g.everyone_perms ?? CH_ALL) & CH_ALL, everyone_view: g.everyone_view !== 0, invite_all: g.invite_all !== 0,
      roles: roles.map(r => ({ key: rk.get(r.id), name: r.name, color: r.color, perms: r.perms | 0, ch_allow: (r.ch_allow | 0) & ROLE_CH })),
      channels: chans.map(c => ({
        key: ck.get(c.id), type: c.type, name: c.name, topic: c.topic || '', parent: c.parent_id ? ck.get(c.parent_id) || null : null, perm_sync: c.perm_sync !== 0,
        ...(c.slowmode ? { slowmode: c.slowmode } : {}), ...(c.type === 2 && c.user_limit ? { user_limit: c.user_limit } : {}),
        ...(c.type === 4 && (c.color || c.emoji) ? { color: c.color || '', emoji: c.emoji || '' } : {}),
        ...(c.type === 15 ? { forum: forumCfg(c.forum) } : {}),
        overwrites: chp.overwrites(c.id).map(o => ({ target: o.target === 'everyone' ? 'everyone' : rk.get(o.target), allow: o.allow, deny: o.deny })).filter(o => o.target)
          .sort((a, b) => a.target.localeCompare(b.target)),
      })),
    };
  }
  const dataOf = (t) => { try { return JSON.parse(t.data); } catch { return null; } };
  const counts = (s) => ({ roles: s.roles.length, categories: s.channels.filter(c => c.type === 4).length, channels: s.channels.filter(c => c.type !== 4).length });
  const view = (t, withDirty) => {
    const s = dataOf(t) || { roles: [], channels: [] };
    return { code: t.code, name: t.name, description: t.description, uses: t.uses, created_at: t.created_at, updated_at: t.updated_at,
      counts: counts(s),
      // só no servidor de origem: quem gerou e se o servidor mudou (a prévia pública não mostra quem é)
      ...(withDirty ? { creator: t.creator_id ? userPub(t.creator_id) : null, dirty: JSON.stringify(snapshot(t.guild_id)) !== t.data } : {}) };
  };
  const gate = (req, res) => {
    const g = get('SELECT * FROM guilds WHERE id=?', req.params.id);
    if (!g || !can(g.id, req.uid, P.MANAGE_GUILD)) { bad(res, 'Só quem gerencia o servidor mexe no modelo', 403); return null; }
    return g;
  };
  const tplOf = (gid) => get('SELECT * FROM guild_templates WHERE guild_id=?', gid);

  // ---------- no servidor de origem ----------
  app.get('/api/guilds/:id/template', auth, wrap((req, res) => {
    const g = gate(req, res); if (!g) return;
    const t = tplOf(g.id); res.json(t ? view(t, true) : null);
  }));
  app.post('/api/guilds/:id/template', auth, wrap((req, res) => {
    const g = gate(req, res); if (!g) return;
    if (tplOf(g.id)) return bad(res, 'Este servidor já tem um modelo. Use "Sincronizar" para atualizar.', 409);
    const name = clean(req.body?.name, 100) || g.name, desc = clean(req.body?.description, 300), now = Date.now();
    let code; do code = newCode(); while (get('SELECT 1 x FROM guild_templates WHERE code=?', code));
    run('INSERT INTO guild_templates(code,guild_id,creator_id,name,description,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)', code, g.id, req.uid, name, desc, JSON.stringify(snapshot(g.id)), now, now);
    audit(g.id, req.uid, 'template_create', code, name);
    res.json(view(tplOf(g.id), true));
  }));
  // sincronizar: a estrutura de agora no mesmo link (nome e descrição podem mudar junto)
  app.put('/api/guilds/:id/template', auth, wrap((req, res) => {
    const g = gate(req, res); if (!g) return;
    const t = tplOf(g.id); if (!t) return bad(res, 'Este servidor ainda não tem modelo', 404);
    const name = req.body?.name !== undefined ? clean(req.body.name, 100) || t.name : t.name, desc = req.body?.description !== undefined ? clean(req.body.description, 300) : t.description;
    run('UPDATE guild_templates SET data=?, name=?, description=?, updated_at=? WHERE code=?', JSON.stringify(snapshot(g.id)), name, desc, Date.now(), t.code);
    audit(g.id, req.uid, 'template_sync', t.code, name);
    res.json(view(tplOf(g.id), true));
  }));
  app.delete('/api/guilds/:id/template', auth, wrap((req, res) => {
    const g = gate(req, res); if (!g) return;
    const t = tplOf(g.id); if (!t) return res.json({});
    run('DELETE FROM guild_templates WHERE code=?', t.code); // só o link; o servidor não muda
    audit(g.id, req.uid, 'template_delete', t.code, t.name);
    res.json({});
  }));

  // ---------- quem recebe o link ----------
  const byCode = (req, res) => {
    const code = String(req.params.code || '');
    const t = CODE_RE.test(code) && get('SELECT * FROM guild_templates WHERE code=?', code);
    if (!t) { bad(res, 'Modelo não encontrado. O link pode ter sido apagado.', 404); return null; }
    return t;
  };
  // prévia: o que vem (nomes de cargos e canais), sem ids e sem nada do servidor de origem além disso
  app.get('/api/templates/:code', auth, wrap((req, res) => {
    const t = byCode(req, res); if (!t) return;
    const s = dataOf(t) || { roles: [], channels: [] };
    res.json({ ...view(t, false), private: s.everyone_perms === 0 || s.everyone_view === false,
      roles: s.roles.map(r => ({ name: r.name, color: r.color })),
      channels: s.channels.map(c => ({ key: c.key, type: c.type, name: c.name, parent: c.parent })) });
  }));
  app.post('/api/templates/:code/use', auth, wrap((req, res) => {
    const t = byCode(req, res); if (!t) return;
    const s = dataOf(t); if (!s) return bad(res, 'Modelo com defeito', 500);
    const name = clean(req.body?.name, 100) || t.name || s.name; // sem nome: o do modelo (nota do QA, #150)
    { const why = lim.guildJoin(req.uid); if (why) return bad(res, why, 409); }
    const gid = newId(), now = Date.now(), uid = req.uid;
    tx(() => {
      run('INSERT INTO guilds(id,name,owner_id,created_at,description,everyone_perms,invite_all,everyone_view) VALUES(?,?,?,?,?,?,?,?)', gid, name, uid, now, clean(s.description, 1024),
        (+s.everyone_perms | 0) & CH_ALL, s.invite_all === false ? 0 : 1, s.everyone_view === false ? 0 : 1);
      run('INSERT INTO members(guild_id,user_id,joined_at) VALUES(?,?,?)', gid, uid, now);
      const roleId = new Map(), chanId = new Map(), roles = (Array.isArray(s.roles) ? s.roles : []).slice(0, 250);
      roles.forEach((r, i) => { const id = newId(); roleId.set(r.key, id); run('INSERT INTO roles(id,guild_id,name,color,perms,position,ch_allow) VALUES(?,?,?,?,?,?,?)', id, gid, clean(r.name, 50) || 'cargo', clean(r.color, 9) || '#99aab5', (+r.perms | 0) & 0xffffff, roles.length - i, (+r.ch_allow | 0) & ROLE_CH); });
      const chans = (Array.isArray(s.channels) ? s.channels : []).filter(c => CH_TYPES.includes(+c.type)).slice(0, 500);
      chans.forEach(c => chanId.set(c.key, newId()));
      // categorias primeiro (o canal aponta para elas), na ordem do modelo
      for (const c of [...chans.filter(x => +x.type === 4), ...chans.filter(x => +x.type !== 4)]) {
        const id = chanId.get(c.key), type = +c.type, parent = type !== 4 && c.parent && chans.some(x => x.key === c.parent && +x.type === 4) ? chanId.get(c.parent) : null;
        run('INSERT INTO channels(id,guild_id,type,name,topic,position,parent_id,created_at,perm_sync) VALUES(?,?,?,?,?,?,?,?,?)', id, gid, type, clean(c.name, 100) || 'canal', clean(c.topic, 1024), chans.indexOf(c), parent, now, c.perm_sync === false ? 0 : 1);
        if (c.slowmode && slowValue(c.slowmode)) run('UPDATE channels SET slowmode=? WHERE id=?', slowValue(c.slowmode), id);
        if (type === 2 && +c.user_limit > 0) run('UPDATE channels SET user_limit=? WHERE id=?', Math.min(99, +c.user_limit | 0), id);
        if (type === 4 && (c.color || c.emoji)) run('UPDATE channels SET color=?,emoji=? WHERE id=?', /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '', String(c.emoji || '').slice(0, 32), id);
        if (type === 15) run('UPDATE channels SET forum=? WHERE id=?', JSON.stringify(forumCfg(JSON.stringify(c.forum || {}))), id);
        const ows = (Array.isArray(c.overwrites) ? c.overwrites : []).map(o => ({ target: o.target === 'everyone' ? 'everyone' : roleId.get(o.target), allow: o.allow, deny: o.deny })).filter(o => o.target);
        if (ows.length) chp.setOverwritesNoTx(id, gid, ows);
      }
      run('UPDATE guild_templates SET uses=uses+1 WHERE code=?', t.code);
    });
    dispatch([uid], 'GUILD_CREATE', guildFull(gid));
    res.json({ id: gid });
  }));
}
