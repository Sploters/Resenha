// Central de boas-vindas do servidor: o que um membro novo vê ao entrar (apresentação, regras, perguntas de interesse e
// canais recomendados), configurada pelo admin nas configurações do servidor, sem bot.
//
// Configuração (uma por servidor, guild_onboarding.data em JSON):
//   { enabled, intro, rules: [texto], require_rules, channels: [ids recomendados para todos],
//     questions: [{ id, title, multi, options: [{ id, label, emoji, desc, roles: [ids], channels: [ids] }] }],
//     resources: [{ channel_id, title, desc }] }   ← cartões de canais fixos na página, que existe mesmo com a central desligada
// A página "Boas-vindas" é a entrada de todo servidor; regras, aceite e perguntas só valem com a central ligada.
// Cargos das opções: só os abaixo do cargo mais alto de quem configura e sem permissão de moderação/administração (a
// resposta do membro dá o cargo sozinha, então não pode virar porta para permissões). Conferido de novo ao concluir.
// Regras obrigatórias: até aceitar, o membro não manda mensagem no servidor (server/routes/messages.js → mustAccept);
// quem gerencia o servidor não passa por isso.
//
// Membro (member_onboarding): rules_at (aceitou), done_at (concluiu), answers ({ pergunta: [opções] }). Sai do servidor:
// a linha some junto (FK), e ao voltar a central aparece de novo.
//
// Rotas:
//   GET  /api/guilds/:id/onboarding            { config, me: { rules_at, done_at, answers } }
//   PUT  /api/guilds/:id/onboarding            (Gerenciar servidor) a configuração inteira
//   POST /api/guilds/:id/onboarding/complete   { rules: bool, answers } → dá/tira os cargos das opções escolhidas
//   PUT  /api/guilds/:id/onboarding/welcome    (Gerenciar servidor) os blocos da página { blocks }
// Evento: GUILD_ONBOARDING_UPDATE { guild_id, onboarding: summary } para os membros quando a configuração ou os blocos mudam.
//
// Blocos da página (guild_welcome.blocks em JSON; sem linha = o padrão da página, public/onboarding.js WELCOME_DEFAULT):
//   [{ type: 'banner' | 'games' | 'podium' | 'about', w: 'full' | 'half', img?: '/files/…', text?: string }], no máximo um de cada
//   tipo. banner: imagem só da Boas-vindas (separada do banner do servidor). about ("Texto e imagem"): imagem opcional e o
//   texto; sem text salvo vale a apresentação da central (config.intro), então nada do texto atual se perde. Imagens: só
//   PNG, JPG ou WebP, conferidas pelos primeiros bytes do arquivo enviado (eventart.js fileImageType). Vale o último que salvar.
import { fileImageType } from './eventart.js';
export const LIMITS = { intro: 1000, rules: 16, rulesStored: 20, rule: 300, questions: 6, options: 12, title: 100, label: 60, desc: 100, emoji: 16, roles: 5, channels: 10, resources: 6 };

export function mountOnboarding(app, d) {
  const { auth, wrap, bad, db, all, get, run, dispatch, guildMemberIds, memberObj, refreshVoicePerms, can, P, rankOf, audit, clean, canAccessChannel, chp, CH, isFileUrl, UPLOAD_DIR } = d;
  db.exec(`CREATE TABLE IF NOT EXISTS guild_onboarding(guild_id TEXT PRIMARY KEY REFERENCES guilds(id) ON DELETE CASCADE, data TEXT NOT NULL, updated_at INTEGER);
  CREATE TABLE IF NOT EXISTS member_onboarding(guild_id TEXT NOT NULL, user_id TEXT NOT NULL, rules_at INTEGER, done_at INTEGER, answers TEXT DEFAULT '{}',
    PRIMARY KEY(guild_id, user_id), FOREIGN KEY(guild_id, user_id) REFERENCES members(guild_id, user_id) ON DELETE CASCADE);
  CREATE TABLE IF NOT EXISTS guild_welcome(guild_id TEXT PRIMARY KEY REFERENCES guilds(id) ON DELETE CASCADE, blocks TEXT NOT NULL, updated_at INTEGER, updated_by TEXT);`);
  const WTYPES = ['banner', 'games', 'podium', 'about'], WIMG = new Set(['image/png', 'image/jpeg', 'image/webp']);
  const welcomeRow = (gid) => get('SELECT blocks, updated_at FROM guild_welcome WHERE guild_id=?', gid);
  const welcomeOf = (gid) => { const r = welcomeRow(gid); try { return r ? JSON.parse(r.blocks) : null; } catch { return null; } };
  // permissões que um cargo dado pela resposta do membro não pode ter
  const DANGER = P.ADMIN | P.MANAGE_GUILD | P.MANAGE_CHANNELS | P.MANAGE_MESSAGES | P.KICK | P.MANAGE_ROLES | P.BAN | P.MODERATE | P.VOICE_MOD | P.VIEW_MSGLOG;
  const cache = new Map(); // guild_id -> config (ou null)
  const EMPTY = { enabled: false, intro: '', rules: [], require_rules: false, channels: [], questions: [], resources: [] };
  function config(gid) {
    if (cache.has(gid)) return cache.get(gid);
    const r = get('SELECT data, updated_at FROM guild_onboarding WHERE guild_id=?', gid);
    let c = null; if (r) { try { c = { ...EMPTY, ...JSON.parse(r.data), v: r.updated_at || 0 }; } catch { c = null; } }
    // o limite caiu de 20 para 16 regras: nada é apagado. Servidor com 17–20 mostra as 16 primeiras; as outras ficam
    // guardadas e ocultas (não aparecem nem entram no aceite) até o admin escolher quais 16 mostrar (rules_pick: o aviso)
    if (c) { c.rules_hidden = Array.isArray(c.rules_hidden) ? c.rules_hidden : []; if (c.rules.length > LIMITS.rules) { c.rules_hidden = [...c.rules.slice(LIMITS.rules), ...c.rules_hidden]; c.rules = c.rules.slice(0, LIMITS.rules); c.rules_pick = true; } }
    cache.set(gid, c); return c;
  }
  // o que vai no guildFull (todo mundo do servidor): ligado, regras obrigatórias e a versão. Desligada com configuração salva
  // também manda a versão: os cartões de recursos da página mudam sem a central ligada e o app precisa saber recarregar
  // a versão conta a configuração e os blocos da página (trocar só os blocos também faz o app recarregar)
  const summary = (gid) => {
    const c = config(gid), wv = welcomeRow(gid)?.updated_at || 0; if (!c && !wv) return null;
    return { enabled: !!c?.enabled, require_rules: !!(c?.enabled && c.require_rules && c.rules.length), v: Math.max(c?.v || 0, wv) };
  };
  const isMember = (gid, uid) => !!get('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?', gid, uid);
  const meOf = (gid, uid) => { const r = get('SELECT rules_at, done_at, answers FROM member_onboarding WHERE guild_id=? AND user_id=?', gid, uid); let answers = {}; try { answers = JSON.parse(r?.answers || '{}') || {}; } catch { } return { rules_at: r?.rules_at || null, done_at: r?.done_at || null, answers }; };
  const exempt = (gid, uid) => get('SELECT owner_id FROM guilds WHERE id=?', gid)?.owner_id === uid || can(gid, uid, P.MANAGE_GUILD);
  // regras obrigatórias ainda não aceitas: não manda mensagem (texto do erro mostrado no app)
  function mustAccept(gid, uid) {
    if (!gid) return false;
    const c = config(gid); if (!c?.enabled || !c.require_rules || !c.rules.length) return false;
    return !get('SELECT rules_at FROM member_onboarding WHERE guild_id=? AND user_id=?', gid, uid)?.rules_at && !exempt(gid, uid);
  }
  const safeRole = (r) => r && !((r.perms | 0) & DANGER);

  // ---- validação da configuração (o que não vale é descartado; cargo proibido = erro, para o admin saber) ----
  function sanitize(gid, uid, b) {
    const txt = (v, n) => clean(String(v ?? ''), n) || '';
    const id = (v, used) => { let s = /^[a-z0-9]{1,16}$/i.test(String(v || '')) ? String(v) : ''; while (!s || used.has(s)) s = Math.random().toString(36).slice(2, 10); used.add(s); return s; };
    const roles = new Map(all('SELECT id, name, perms, position FROM roles WHERE guild_id=?', gid).map(r => [r.id, r]));
    const chans = new Set(all('SELECT id FROM channels WHERE guild_id=? AND type NOT IN (4, 11)', gid).map(c => c.id));
    const mine = rankOf(gid, uid);
    const chList = (l) => [...new Set((Array.isArray(l) ? l : []).map(String))].filter(x => chans.has(x)).slice(0, LIMITS.channels);
    const roleList = (l) => {
      const out = [];
      for (const rid of [...new Set((Array.isArray(l) ? l : []).map(String))].slice(0, LIMITS.roles)) {
        const r = roles.get(rid); if (!r) continue;
        if (!safeRole(r)) throw new Error(`O cargo "${r.name}" tem permissões de moderação ou administração e não pode ser dado pelas respostas`);
        if (r.position >= mine) throw new Error(`O cargo "${r.name}" está igual ou acima do seu cargo mais alto`);
        out.push(rid);
      }
      return out;
    };
    const qIds = new Set();
    const questions = (Array.isArray(b.questions) ? b.questions : []).slice(0, LIMITS.questions).map(q => {
      const oIds = new Set();
      const options = (Array.isArray(q?.options) ? q.options : []).slice(0, LIMITS.options).map(o => ({ id: id(o?.id, oIds), label: txt(o?.label, LIMITS.label), emoji: txt(o?.emoji, LIMITS.emoji), desc: txt(o?.desc, LIMITS.desc), roles: roleList(o?.roles), channels: chList(o?.channels) })).filter(o => o.label);
      return { id: id(q?.id, qIds), title: txt(q?.title, LIMITS.title), multi: q?.multi !== false, options };
    }).filter(q => q.title && q.options.length);
    const rules = (Array.isArray(b.rules) ? b.rules : []).map(r => txt(r, LIMITS.rule)).filter(Boolean);
    if (rules.length > LIMITS.rules) throw new Error(`Até ${LIMITS.rules} regras visíveis`);
    const rules_hidden = (Array.isArray(b.rules_hidden) ? b.rules_hidden : []).map(r => txt(r, LIMITS.rule)).filter(Boolean).slice(0, LIMITS.rulesStored - rules.length);
    // recursos: canal fixo com título e descrição curta (um canal só uma vez); sem título, a página usa o nome do canal
    const seen = new Set(), resources = (Array.isArray(b.resources) ? b.resources : []).map(r => ({ channel_id: String(r?.channel_id || ''), title: txt(r?.title, LIMITS.label), desc: txt(r?.desc, LIMITS.desc) }))
      .filter(r => chans.has(r.channel_id) && !seen.has(r.channel_id) && seen.add(r.channel_id)).slice(0, LIMITS.resources);
    return { enabled: !!b.enabled, intro: txt(b.intro, LIMITS.intro), rules, rules_hidden, require_rules: !!b.require_rules && rules.length > 0, channels: chList(b.channels), questions, resources };
  }

  app.get('/api/guilds/:id/onboarding', auth, wrap((req, res) => {
    const gid = req.params.id; if (!isMember(gid, req.uid)) return bad(res, 'Sem permissão', 403);
    const c = config(gid), canEdit = can(gid, req.uid, P.MANAGE_GUILD), { v, rules_hidden, rules_pick, ...cfg } = c || EMPTY;
    if (canEdit) Object.assign(cfg, { rules_hidden: rules_hidden || [], rules_pick: !!rules_pick }); // regras ocultas: só quem edita
    // título e descrição dos recursos são texto do admin: quem não vê o canal não recebe o cartão (quem edita recebe todos,
    // senão salvar apagaria os que ele não vê)
    // (sala de voz sem "Conectar" fica escondida da pessoa, como no app: state.js chVisible)
    const sees = (ch) => canAccessChannel(req.uid, ch) && (ch.type !== 2 || chp.chCan(ch, req.uid, CH.CONNECT));
    const resources = (cfg.resources || []).filter(r => canEdit || sees(get('SELECT * FROM channels WHERE id=?', r.channel_id)));
    res.json({ config: { ...cfg, resources }, v: Math.max(v || 0, welcomeRow(gid)?.updated_at || 0), me: meOf(gid, req.uid), can_edit: canEdit, welcome: welcomeOf(gid) });
  }));
  app.put('/api/guilds/:id/onboarding', auth, wrap((req, res) => {
    const gid = req.params.id; if (!can(gid, req.uid, P.MANAGE_GUILD)) return bad(res, 'Sem permissão', 403);
    let c; try { c = sanitize(gid, req.uid, req.body || {}); } catch (e) { return bad(res, e.message); }
    if (c.enabled && !c.intro && !c.rules.length && !c.questions.length && !c.channels.length) return bad(res, 'Escreva uma apresentação, regras, perguntas ou canais recomendados antes de ligar');
    const now = Date.now();
    run('INSERT INTO guild_onboarding(guild_id, data, updated_at) VALUES(?,?,?) ON CONFLICT(guild_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at', gid, JSON.stringify(c), now);
    cache.delete(gid);
    audit?.(gid, req.uid, 'onboarding_update', null, c.enabled ? 'ligada' : 'desligada');
    dispatch(guildMemberIds(gid), 'GUILD_ONBOARDING_UPDATE', { guild_id: gid, onboarding: summary(gid) });
    res.json({ config: c, v: now });
  }));
  app.put('/api/guilds/:id/onboarding/welcome', auth, wrap((req, res) => {
    const gid = req.params.id; if (!can(gid, req.uid, P.MANAGE_GUILD)) return bad(res, 'Sem permissão', 403);
    const list = req.body?.blocks; if (!Array.isArray(list)) return bad(res, 'Blocos inválidos');
    // imagem que já estava salva não é conferida de novo (o arquivo pode ter sumido: a página esconde o bloco)
    const had = new Set((welcomeOf(gid) || []).map(b => b?.img).filter(Boolean)), seen = new Set(), blocks = [];
    for (const b of list.slice(0, 12)) {
      const type = String(b?.type || ''); if (!WTYPES.includes(type) || seen.has(type)) continue; seen.add(type);
      const x = { type, w: b?.w === 'half' ? 'half' : 'full' };
      if ((type === 'banner' || type === 'about') && b?.img) {
        const img = String(b.img);
        if (!isFileUrl(img) || (!had.has(img) && !WIMG.has(fileImageType(UPLOAD_DIR, img)))) return bad(res, 'A imagem precisa ser PNG, JPG ou WebP');
        x.img = img;
      }
      if (type === 'about' && b?.text != null) x.text = clean(String(b.text), LIMITS.intro) || '';
      blocks.push(x);
    }
    run('INSERT INTO guild_welcome(guild_id, blocks, updated_at, updated_by) VALUES(?,?,?,?) ON CONFLICT(guild_id) DO UPDATE SET blocks=excluded.blocks, updated_at=excluded.updated_at, updated_by=excluded.updated_by',
      gid, JSON.stringify(blocks), Date.now(), req.uid);
    audit?.(gid, req.uid, 'welcome_update', null, blocks.map(b => b.type).join(','));
    const onboarding = summary(gid);
    dispatch(guildMemberIds(gid), 'GUILD_ONBOARDING_UPDATE', { guild_id: gid, onboarding });
    res.json({ blocks, onboarding });
  }));
  app.post('/api/guilds/:id/onboarding/complete', auth, wrap((req, res) => {
    const gid = req.params.id, uid = req.uid; if (!isMember(gid, uid)) return bad(res, 'Sem permissão', 403);
    const c = config(gid); if (!c?.enabled) return bad(res, 'A central de boas-vindas está desligada');
    const prev = meOf(gid, uid), now = Date.now();
    const rulesOk = !!prev.rules_at || !!req.body?.rules;
    if (c.require_rules && c.rules.length && !rulesOk) return bad(res, 'Aceite as regras para continuar');
    // respostas válidas na configuração atual (pergunta de escolha única guarda só a primeira)
    const raw = req.body?.answers && typeof req.body.answers === 'object' ? req.body.answers : {}, answers = {};
    for (const q of c.questions) {
      const ids = new Set(q.options.map(o => o.id)), got = [...new Set((Array.isArray(raw[q.id]) ? raw[q.id] : []).map(String))].filter(x => ids.has(x));
      if (got.length) answers[q.id] = q.multi ? got : got.slice(0, 1);
    }
    const rolesFrom = (ans) => new Set(c.questions.flatMap(q => q.options.filter(o => (ans[q.id] || []).includes(o.id)).flatMap(o => o.roles)));
    const want = rolesFrom(answers), had = rolesFrom(prev.answers);
    const roles = new Map(all('SELECT id, perms FROM roles WHERE guild_id=?', gid).map(r => [r.id, r]));
    const cur = new Set(all('SELECT role_id FROM member_roles WHERE guild_id=? AND user_id=?', gid, uid).map(r => r.role_id));
    const added = [], removed = [];
    for (const rid of want) if (!cur.has(rid) && safeRole(roles.get(rid))) { run('INSERT OR IGNORE INTO member_roles VALUES(?,?,?)', gid, uid, rid); added.push(rid); }
    for (const rid of had) if (!want.has(rid) && cur.has(rid) && safeRole(roles.get(rid))) { run('DELETE FROM member_roles WHERE guild_id=? AND user_id=? AND role_id=?', gid, uid, rid); removed.push(rid); }
    run(`INSERT INTO member_onboarding(guild_id, user_id, rules_at, done_at, answers) VALUES(?,?,?,?,?)
      ON CONFLICT(guild_id, user_id) DO UPDATE SET rules_at=COALESCE(member_onboarding.rules_at, excluded.rules_at), done_at=excluded.done_at, answers=excluded.answers`,
      gid, uid, rulesOk ? (prev.rules_at || now) : null, now, JSON.stringify(answers));
    if (added.length || removed.length) {
      dispatch(guildMemberIds(gid), 'MEMBER_UPDATE', { guild_id: gid, ...memberObj(gid, uid) });
      refreshVoicePerms?.(gid);
    }
    res.json({ me: meOf(gid, uid), added, removed });
  }));
  // "Liberar sem aceite" (menu do membro): quem tem Gerenciar servidor libera a pessoa da trava, com registro na auditoria
  app.post('/api/guilds/:id/members/:uid/rules-release', auth, wrap((req, res) => {
    const gid = req.params.id, uid = String(req.params.uid);
    if (!can(gid, req.uid, P.MANAGE_GUILD)) return bad(res, 'Sem permissão', 403);
    if (!isMember(gid, uid)) return bad(res, 'Membro não encontrado', 404);
    if (meOf(gid, uid).rules_at) return res.json({ me: meOf(gid, uid), already: true });
    run(`INSERT INTO member_onboarding(guild_id, user_id, rules_at, answers) VALUES(?,?,?,'{}')
      ON CONFLICT(guild_id, user_id) DO UPDATE SET rules_at=COALESCE(member_onboarding.rules_at, excluded.rules_at)`, gid, uid, Date.now());
    audit?.(gid, req.uid, 'rules_release', uid, null);
    dispatch([uid], 'GUILD_ONBOARDING_ME', { guild_id: gid, me: meOf(gid, uid) });
    res.json({ me: meOf(gid, uid) });
  }));
  // DM para quem a pessoa só conhece pelo servidor: bloqueia (devolve o servidor) se os dois não são amigos, não havia DM
  // entre eles antes de ela entrar e todos os servidores em comum são servidores onde ela ainda não aceitou as regras
  function dmBlocked(uid, other) {
    if (!other || other === uid || get('SELECT 1 x FROM relationships WHERE user_id=? AND other_id=? AND type=1', uid, other)) return null;
    const common = all('SELECT a.guild_id gid, a.joined_at FROM members a JOIN members b ON b.guild_id=a.guild_id AND b.user_id=? WHERE a.user_id=?', other, uid);
    if (!common.length || !common.every(x => mustAccept(x.gid, uid))) return null;
    const dm = get(`SELECT c.created_at FROM channels c JOIN dm_participants p1 ON p1.channel_id=c.id AND p1.user_id=? JOIN dm_participants p2 ON p2.channel_id=c.id AND p2.user_id=?
      WHERE c.type=1 ORDER BY c.created_at LIMIT 1`, uid, other);
    if (dm && dm.created_at < Math.min(...common.map(x => x.joined_at || 0))) return null;
    return common[0].gid;
  }
  return { summary, mustAccept, config, dmBlocked };
}
