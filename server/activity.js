// Atividade social (Fase 1): agendador, cache, backoff e eventos. Agnóstico de plataforma: só fala com os adaptadores de server/integrations.
//
// PRIVACIDADE — uma única regra decide quem vê a atividade de alguém (usada no tempo real, no READY e no feed, para não divergirem):
//   canSee(viewer, owner) = viewer === owner  OU  (conta vinculada E os dois são amigos aceitos).
// (Exceção: "A semana da galera" soma, sem identificar, o que canSee esconde. Ver weekFor.)
// ATIVIDADE SEMPRE LIGADA (09/12/2026): a opção de não mostrar o jogo da conta vinculada (linked_accounts.visibility =
// 'off') e a privacidade da presença (server/privacy.js) não valem mais para a atividade nem para as estatísticas: a
// privacidade da presença ficou só para o status online. O "off" antigo continua no banco, sem uso. Jogos escondidos: não
// dá mais para esconder um jogo novo, mas os escondidos ANTES da mudança (game_prefs.hidden = 1) continuam fora de tudo
// (decisão do usuário; KEEP_OLD_HIDDEN). O que ainda esconde: o modo invisível e esses jogos escondidos antes.
// 'link_visibility' (o fato de ter a conta vinculada) segue com a regra própria.
//
// Plataforma 'pc' (sem conta vinculada): o app desktop detecta o jogo aberto no PC (a mesma detecção da transmissão: pasta de
// loja/jogos, executável conhecido ou janela em tela cheia) e informa. Quem vê: amigos aceitos + quem divide um servidor com
// a pessoa, sempre (a opção "Quem pode ver meu jogo do PC" saiu em 24/11/2026; quem tinha escolhido algo mais restrito
// recebe uma mensagem uma vez: server/db.js pc-always-on-1). Para não aparecer, o modo invisível.
// Modo invisível: ninguém vê ao vivo; conta, sem identificar, na semana. Partida gravada nessas condições
// leva data.priv = 1 e nunca aparece com nome (feed, "jogou por 2 h", jogo do clipe, avatares da semana). No histórico vale
// o priv da partida, não o status de agora (seePast); o priv do "Ninguém" antigo no PC não esconde mais (legacyPc).
//
// HORAS: só contam enquanto a pessoa está numa sala de voz (servidor ou ligação na DM; mutada, ensurdecida ou na sala de
// espera também vale). Jogo aberto sem call aparece ao vivo, mas não soma horas. game_stop.data.seconds = segundos em call;
// data.open = tempo total com o jogo aberto (só informativo).
import { PollError } from './integrations/errors.js';
import { isLauncher } from './launchers.js';
import { gameKey, genericId, groupGames } from './gamekey.js';

const LOCAL_STALE_MS = 90000; // o app desktop informa o jogo a cada ~20 s
// jogos escondidos antes da atividade sempre ligada (game_prefs.hidden = 1): true = continuam fora (ao vivo, feed,
// semana, jogos do servidor, pódio, sessões de voz, resumo diário), como antes; false = aparecem como os outros
const KEEP_OLD_HIDDEN = true;
const MIN_SECS = 30, MAX_BACKOFF_MS = 15 * 60 * 1000, KEEP_DAYS = 30, KEEP_PER_USER = 200, STALE_X = 3;

export function createActivityService({ all, get, run, newId, dispatch, isInvisible = () => false, inVoice = () => false, isOnline, getAdapter, listAdapters, notifyAccount = () => { }, clipsWeek = null, now = () => Date.now(), log = () => { } }) {
  const intervalMs = () => +process.env.ACTIVITY_POLL_MS || Math.max(MIN_SECS, +process.env.STEAM_POLL_SECS || 60) * 1000; // ACTIVITY_POLL_MS: só para testes
  const current = new Map();   // `${uid}:${platform}` -> { uid, platform, game:{id,title}, since, state, at }  (só o que está PUBLICADO)
  const cache = new Map();     // `${platform}:${external_id}` -> { snap, at }  (último snapshot, evita reconsultar)
  const health = new Map();    // platform -> { failures, nextAt, disabled, lastError, lastOk }
  let timer = null, running = false, lastTickAt = 0, stopped = false;

  // ---- regras de privacidade ----
  const friendsOf = (uid) => all(`SELECT r1.other_id id FROM relationships r1 JOIN relationships r2 ON r2.user_id=r1.other_id AND r2.other_id=r1.user_id
    WHERE r1.user_id=? AND r1.type=1 AND r2.type=1`, uid).map(r => r.id);
  const areFriends = (a, b) => !!get('SELECT 1 x FROM relationships r1 JOIN relationships r2 ON r2.user_id=r1.other_id AND r2.other_id=r1.user_id WHERE r1.user_id=? AND r1.other_id=? AND r1.type=1 AND r2.type=1', a, b);
  const acct = (uid, platform) => get('SELECT * FROM linked_accounts WHERE user_id=? AND platform=?', uid, platform);
  const shareGuild = (a, b) => !!get('SELECT 1 x FROM members m1 JOIN members m2 ON m2.guild_id=m1.guild_id WHERE m1.user_id=? AND m2.user_id=?', a, b);
  const guildPeers = (uid) => all('SELECT DISTINCT m2.user_id id FROM members m1 JOIN members m2 ON m2.guild_id=m1.guild_id WHERE m1.user_id=? AND m2.user_id<>?', uid, uid).map(r => r.id);
  const rule = (viewer, owner, platform) => {
    if (platform === 'pc') return areFriends(viewer, owner) || shareGuild(viewer, owner);
    return !!acct(owner, platform) && areFriends(viewer, owner);
  };
  const canSee = (viewer, owner, platform) => viewer === owner || (!isInvisible(owner) && rule(viewer, owner, platform)); // invisível: ninguém vê o que a pessoa está jogando (como o Discord)
  // HISTÓRICO (partida que já acabou: semana, "Nos últimos dias", jogos do servidor): o que decide é como a partida foi
  // jogada (data.priv, gravado na hora), não o status de agora. Ficar invisível hoje não tira o nome do que a pessoa jogou
  // às claras antes (antes tirava: ela contava no número de jogadores da semana, mas sem rosto e sem nome)
  const seePast = (viewer, owner, platform) => viewer === owner || rule(viewer, owner, platform);
  // partida do PC gravada como privada pelo "Ninguém" antigo, antes de a opção sair (24/11/2026, migração pc-always-on-1 em
  // server/db.js, que avisou a pessoa): vale como as outras. Privada de verdade, daqui para frente, só a jogada invisível
  let pcCut = 0; const noticed = new Map();
  const legacyPc = (ev, d) => {
    if (ev.platform !== 'pc' || !d?.priv) return false;
    if (!pcCut) { try { pcCut = +get("SELECT v FROM meta WHERE k='pc-always-on-1'")?.v || 0; } catch { /* sem a tabela meta (testes) */ } } // só guarda quando acha
    if (!pcCut || ev.created_at > pcCut) return false;
    if (!noticed.has(ev.user_id)) noticed.set(ev.user_id, !!get('SELECT pc_notice_at v FROM users WHERE id=?', ev.user_id)?.v);
    return noticed.get(ev.user_id);
  };
  const privEv = (ev, d) => !!d?.priv && !legacyPc(ev, d);
  // quem recebe os eventos de `owner`: ele mesmo + amigos aceitos (PC: + quem divide um servidor), fora do modo invisível
  const audience = (owner, platform) => isInvisible(owner) ? [owner] : base(owner, platform);
  const base = (owner, platform) => {
    if (platform === 'pc') return [...new Set([owner, ...friendsOf(owner), ...guildPeers(owner)])];
    return acct(owner, platform) ? [owner, ...friendsOf(owner)] : [owner];
  };
  const pub = (e) => e && ({ user_id: e.uid, platform: e.platform, game: e.game, since: e.since, state: e.state, ...(e.join ? { join: e.join } : {}) }); // join: dá para entrar na partida (Steam)

  const publish = (uid, platform, entry /* ou null */) => { // SEMPRE filtra os destinatários antes de enviar
    dispatch(audience(uid, platform), 'ACTIVITY_UPDATE', { user_id: uid, platform, activity: pub(entry) });
  };
  const record = (uid, platform, kind, game, data) => {
    learnArt(platform, game.id, game.title, data);
    if (data && !Object.keys(data).length) data = null;
    run('INSERT INTO activities(id,user_id,platform,kind,game_id,title,data,created_at) VALUES(?,?,?,?,?,?,?,?)', newId(), uid, platform, kind, game.id, game.title, data ? JSON.stringify(data) : null, now());
    run('DELETE FROM activities WHERE user_id=? AND created_at<?', uid, now() - KEEP_DAYS * 864e5);
    run('DELETE FROM activities WHERE user_id=? AND id NOT IN (SELECT id FROM activities WHERE user_id=? ORDER BY created_at DESC LIMIT ?)', uid, uid, KEEP_PER_USER);
  };
  // imagem do jogo guardada junto com o evento (o histórico mostra o ícone/arte mesmo depois que a pessoa parou de jogar)
  const artOf = (game, platform) => { const o = {}; if (game.icon) o.icon = game.icon; const st = platform === 'steam' ? game.id : game.steam; if (st) o.steam = String(st); return Object.keys(o).length ? o : null; };
  // Arte que faltou numa partida (número da Steam e ícone do programa): vem de outra partida do MESMO jogo. Sem isso, o
  // histórico ("Ativo agora", Noites, ranking da semana, jogos do servidor) mostrava o controle genérico para jogos como
  // Deadlock, Subnautica e Isaac: a partida guardada sem o número da Steam (a loja respondeu depois de 5 s, jogo da Epic,
  // partida antiga) não tinha de onde tirar a imagem, e ao juntar várias partidas o número só sobrevivia se a mais
  // antiga fosse lida primeiro. Memória por jogo (plataforma:id e nome) + consulta ao banco uma vez por jogo (10 min).
  const artMemo = new Map(), artMiss = new Map();
  const nameKey = (t) => 'n:' + String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const learnArt = (platform, gid, title, d) => {
    const st = platform === 'steam' ? gid : d?.steam; if (!st && !d?.icon) return;
    for (const k of [platform + ':' + gid, nameKey(title)]) { const o = artMemo.get(k) || {}; artMemo.set(k, { steam: st ? String(st) : o.steam, icon: d?.icon || o.icon }); }
    if (artMemo.size > 5000) artMemo.delete(artMemo.keys().next().value);
  };
  function artFor(platform, gid, title) {
    if (platform === 'steam') return { steam: String(gid) };
    const k = platform + ':' + gid, hit = artMemo.get(k) || artMemo.get(nameKey(title)); if (hit) return hit;
    if (now() - (artMiss.get(k) || 0) < 10 * 60e3) return {};
    artMiss.set(k, now()); if (artMiss.size > 5000) artMiss.delete(artMiss.keys().next().value);
    try {
      for (const r of all("SELECT game_id, title, data FROM activities WHERE (game_id=? OR title=?) AND data LIKE '%\"steam\"%' ORDER BY created_at DESC LIMIT 5", gid, title || '')) learnArt(platform, r.game_id, r.title, parse(r.data));
      if (!artMemo.has(k)) for (const r of all("SELECT game_id, title, data FROM activities WHERE (game_id=? OR title=?) AND data LIKE '%\"icon\"%' ORDER BY created_at DESC LIMIT 5", gid, title || '')) learnArt(platform, r.game_id, r.title, parse(r.data));
    } catch { /* sem banco: fica sem */ }
    return artMemo.get(k) || artMemo.get(nameKey(title)) || {};
  }
  // jogo com a arte completa: a da própria partida (d) e, no que faltar, a de outra partida do mesmo jogo
  const gameOf = (id, title, d, platform = 'pc') => {
    const a = d?.steam && d?.icon ? {} : artFor(platform, id, title), steam = d?.steam || a.steam, icon = d?.icon || a.icon;
    return { id, title, ...(icon ? { icon } : {}), ...(steam && platform !== 'steam' ? { steam } : {}) };
  };
  const hiddenGame = (uid, platform, gameId) => KEEP_OLD_HIDDEN && !!get('SELECT 1 x FROM game_prefs WHERE user_id=? AND platform=? AND game_id=? AND hidden=1', uid, platform, gameId);
  // resumo diário permanente por pessoa e jogo (activities some em 30 dias): segundos em call e partidas, no dia (fuso de
  // weekFor) em que a partida terminou. Partida privada (invisível / "Ninguém"), jogo escondido antes da
  // atividade sempre ligada e launcher não entram.
  run(`CREATE TABLE IF NOT EXISTS activity_daily(day TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL, game_id TEXT NOT NULL, title TEXT, secs_call INTEGER NOT NULL DEFAULT 0, sessions INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(day, user_id, platform, game_id)) WITHOUT ROWID`);
  // secs_open: tempo total com o jogo aberto (em call ou não), para os "jogos que costuma jogar" do perfil
  try { run('ALTER TABLE activity_daily ADD COLUMN secs_open INTEGER NOT NULL DEFAULT 0'); } catch { /* já existe */ }
  // mesmo jogo com outro id na mesma plataforma (processo do launcher × do jogo, nome com "™" ou versão; server/gamekey.js):
  // grava no id que a pessoa já tem para ele (o mais jogado), para o resumo não ganhar uma linha repetida
  const dailyId = (uid, platform, game) => {
    const id = String(game.id), k = gameKey(game.title, id); let best = null; if (genericId(id)) return id; // id de emulador/motor: vários jogos
    for (const r of all('SELECT game_id, title, SUM(secs_open)+SUM(secs_call)+SUM(sessions) t, MAX(day) d FROM activity_daily WHERE user_id=? AND platform=? GROUP BY game_id', uid, platform))
      if ((r.game_id === id || (!genericId(r.game_id) && gameKey(r.title, r.game_id) === k)) && (!best || r.t > best.t)) best = r;
    return best ? best.game_id : id;
  };
  const addDaily = (uid, platform, game, secs, t, open = 0) => {
    if (hiddenGame(uid, platform, game.id) || isLauncher(game)) return;
    try {
      run(`INSERT INTO activity_daily(day,user_id,platform,game_id,title,secs_call,sessions,secs_open) VALUES(?,?,?,?,?,?,1,?)
        ON CONFLICT(day,user_id,platform,game_id) DO UPDATE SET secs_call=secs_call+excluded.secs_call, sessions=sessions+1, title=excluded.title, secs_open=secs_open+excluded.secs_open`, dayKey(t), uid, platform, dailyId(uid, platform, game), game.title || null, Math.max(0, Math.round(secs) || 0), Math.max(0, Math.round(open) || 0));
    } catch (e) { log('[atividade] resumo diário: ' + e.message); }
  };

  // horas em call: vAcc = ms já contados; vSince = desde quando está em voz (null fora de voz). Atualizado nos ganchos de
  // voz (onVoice) e, por garantia, a cada informe do app / rodada do agendador
  const touchVoice = (e) => {
    const v = !!inVoice(e.uid), t = now();
    if (v && e.vSince == null) e.vSince = t;
    else if (!v && e.vSince != null) { e.vAcc += t - e.vSince; e.vSince = null; }
  };
  const counted = (e) => e.vAcc + (e.vSince != null ? now() - e.vSince : 0);
  // ninguém além da pessoa vê esta partida ao vivo? (invisível) — fica marcada para sempre. As gravadas antes de 24/11/2026
  // com o jogo do PC em "Ninguém" também têm priv, mas não escondem mais (legacyPc: a opção saiu e a pessoa foi avisada)
  const isPriv = (uid) => isInvisible(uid);
  const newEntry = (uid, platform, game, state) => {
    const t = now(), e = { uid, platform, game, since: t, state, at: t, priv: isPriv(uid, platform), vAcc: 0, vSince: inVoice(uid) ? t : null };
    current.set(uid + ':' + platform, e);
    record(uid, platform, 'game_start', game, { ...artOf(game, platform), ...(e.priv ? { priv: 1 } : {}) });
    return e;
  };
  // a privacidade mudou no meio da partida (Ninguém ⇄ visível, invisível ⇄ online): fecha o trecho atual e abre outro com a
  // regra nova, para cada trecho respeitar a escolha daquele momento (o "jogando há" continua contando do começo)
  const resegment = (uid, platform) => {
    const e = current.get(uid + ':' + platform); if (!e || !!e.priv === isPriv(uid, platform)) return e;
    clear(uid, platform, { notify: false });
    const n = newEntry(uid, platform, e.game, e.state); n.seg = n.since; n.since = e.since; n.join = e.join; return n; // seg: começo do trecho (tempo aberto sem contar duas vezes)
  };
  // encerra o que está publicado (jogo parou, conta desvinculada, privacidade desligada…)
  const clear = (uid, platform, { notify = true, why = 'stop', audienceOverride = null } = {}) => {
    const k = uid + ':' + platform, cur = current.get(k); if (!cur) return;
    current.delete(k);
    if (why === 'stop') {
      const secs = Math.max(0, Math.round(counted(cur) / 1000));
      record(uid, platform, 'game_stop', cur.game, { seconds: secs, open: Math.max(0, Math.round((now() - cur.since) / 1000)), ...artOf(cur.game, platform), ...(cur.priv ? { priv: 1 } : {}) });
      if (!cur.priv) addDaily(uid, platform, cur.game, secs, now(), (now() - (cur.seg || cur.since)) / 1000);
    }
    if (notify) dispatch(audienceOverride || audience(uid, platform), 'ACTIVITY_UPDATE', { user_id: uid, platform, activity: null });
  };

  // aplica um snapshot de uma conta: publica/atualiza/encerra
  function apply(a, snap) {
    const k = a.user_id + ':' + a.platform, prev = current.get(k);
    run('UPDATE linked_accounts SET display_name=?, avatar=?, profile_url=?, last_sync=?, sync_state=? WHERE user_id=? AND platform=?',
      snap.name ?? a.display_name, snap.avatar ?? a.avatar, snap.profileUrl ?? a.profile_url, now(), snap.visibility === 'private' ? 'private' : 'ok', a.user_id, a.platform);
    const newState = snap.visibility === 'private' ? 'private' : 'ok';
    if (a.sync_state !== newState || (snap.name && a.display_name !== snap.name) || (snap.avatar && a.avatar !== snap.avatar)) notifyAccount(a.user_id, a.platform); // a página Contas vinculadas atualiza sozinha
    const game = snap.game && !hiddenGame(a.user_id, a.platform, snap.game.id) ? snap.game : null;
    if (!game) return clear(a.user_id, a.platform);
    const join = snap.join || null; // "Entrar na partida": entrou num grupo de jogo, saiu dele, trocou de servidor
    if (prev && prev.game.id === game.id) {
      prev.at = now(); prev.state = snap.state; touchVoice(prev); const cur = resegment(a.user_id, a.platform); if (cur.game.title !== game.title) cur.game = game;
      if (JSON.stringify(cur.join || null) !== JSON.stringify(join)) { cur.join = join; publish(a.user_id, a.platform, cur); }
      return;
    }
    if (prev) clear(a.user_id, a.platform); // trocou de jogo: fecha o anterior
    const e = newEntry(a.user_id, a.platform, game, snap.state); e.join = join;
    publish(a.user_id, a.platform, e);
  }

  // vale consultar esta conta? (sem ninguém para ver, não gasta chamada)
  const worthPolling = (a) => isOnline(a.user_id) || friendsOf(a.user_id).some(isOnline);

  async function pollPlatform(ad) {
    const h = health.get(ad.id) || { failures: 0, nextAt: 0, disabled: null, lastError: null, lastOk: null }; health.set(ad.id, h);
    if (h.disabled || now() < h.nextAt) return;
    const accounts = all('SELECT * FROM linked_accounts WHERE platform=?', ad.id).filter(worthPolling);
    if (!accounts.length) return;
    try {
      const snaps = await ad.poll([...new Set(accounts.map(a => a.external_id))]); // UMA consulta em lote para todos
      h.failures = 0; h.lastError = null; h.lastOk = now();
      for (const a of accounts) {
        const cur = acct(a.user_id, a.platform); if (!cur || cur.external_id !== a.external_id) continue; // mudou durante a consulta
        const snap = snaps.get(a.external_id);
        cache.set(a.platform + ':' + a.external_id, { snap: snap || null, at: now() });
        if (!snap) { run("UPDATE linked_accounts SET sync_state='not_found', last_sync=? WHERE user_id=? AND platform=?", now(), a.user_id, a.platform); clear(a.user_id, a.platform); continue; }
        apply(cur, snap);
      }
    } catch (e) {
      h.lastError = e.message || String(e); h.failures++;
      const st = e instanceof PollError ? e.status : 0;
      if (st === 401 || st === 403) { h.disabled = 'credencial inválida ou ausente'; log(`[atividade] ${ad.id}: ${h.disabled} — consultas suspensas`); }
      else h.nextAt = now() + Math.min(intervalMs() * 2 ** h.failures, MAX_BACKOFF_MS);
      for (const a of accounts) { const st = h.disabled ? 'unavailable' : 'error'; run('UPDATE linked_accounts SET sync_state=? WHERE user_id=? AND platform=?', st, a.user_id, a.platform); if (a.sync_state !== st) notifyAccount(a.user_id, a.platform); }
      // dados ficam como estavam; entradas velhas deixam de ser exibidas pelo critério de staleness
    }
  }

  async function tick() {
    if (running || stopped) return; running = true; lastTickAt = now();
    try {
      for (const ad of listAdapters()) { if (!ad.configured()) continue; await pollPlatform(ad).catch(e => log('[atividade] erro: ' + e.message)); }
      const stale = now() - STALE_X * intervalMs();
      for (const [k, e] of current) if (e.at < stale && !isOnline(e.uid) && !friendsOf(e.uid).some(isOnline)) current.delete(k); // ninguém vendo e dado velho
      for (const e of [...current.values()]) if (e.platform === 'pc' && now() - e.at > LOCAL_STALE_MS) clear(e.uid, 'pc');
      for (const e of current.values()) touchVoice(e); // o app parou de informar (fechou, travou)
    } finally { running = false; }
  }
  const schedule = () => { if (stopped) return; timer = setTimeout(async () => { await tick(); schedule(); }, intervalMs()); timer.unref?.(); };

  // ---- consultas (estado inicial e feed): mesma regra canSee ----
  const fresh = (e) => now() - e.at <= STALE_X * intervalMs(); // dado velho (Steam fora do ar, ninguém consultando) não é mostrado
  function readyFor(viewer) {
    try {
      const out = [];
      for (const e of current.values()) if (fresh(e) && canSee(viewer, e.uid, e.platform)) out.push(pub(e));
      return out;
    } catch (e) { log('[atividade] readyFor: ' + e.message); return []; }
  }
  function feedFor(viewer, { limit = 40 } = {}) {
    const ids = [viewer, ...friendsOf(viewer)], now0 = now();
    const friends = ids.map(uid => {
      const accounts = all('SELECT * FROM linked_accounts WHERE user_id=?', uid);
      const playing = [...current.values()].filter(e => e.uid === uid && fresh(e) && canSee(viewer, uid, e.platform)).map(pub);
      const links = uid === viewer ? accounts : accounts.filter(a => a.link_visibility !== 'off');   // o fato de ter a conta vinculada tem regra própria
      return { user_id: uid, playing, linked: links.map(a => ({ platform: a.platform, name: a.display_name, profile_url: a.profile_url })) };
    });
    const events = all(`SELECT a.* FROM activities a LEFT JOIN linked_accounts la ON la.user_id=a.user_id AND la.platform=a.platform
      WHERE a.user_id IN (${ids.map(() => '?').join(',')}) AND (la.user_id IS NOT NULL OR a.user_id=? OR a.platform='pc') AND a.created_at>? ORDER BY a.created_at DESC LIMIT ?`, ...ids, viewer, now0 - 7 * 864e5, limit * 3)
      .filter(ev => (ev.user_id === viewer || !privEv(ev, parse(ev.data))) && seePast(viewer, ev.user_id, ev.platform) && !hiddenGame(ev.user_id, ev.platform, ev.game_id) && !isLauncher({ id: ev.game_id, title: ev.title })).slice(0, limit)
      .map(ev => ({ id: ev.id, user_id: ev.user_id, platform: ev.platform, kind: ev.kind, game: gameOf(ev.game_id, ev.title, parse(ev.data), ev.platform), seconds: ev.data ? JSON.parse(ev.data).seconds : null, at: ev.created_at }));
    return { friends, events };
  }

  // ---- jogos que a galera mais joga num servidor ("Jogos da turma", "Jogam aqui" e o cartão de convite) ----
  // Critério v1 (P&D, 08/12/2026, Shared/pd-jogos-da-turma-criterio-2026-12-08.md): janela de 30 dias (fuso de weekFor) e,
  // para cada pessoa p que conta em cada jogo g,
  //   contrib(p,g) = r × [ 2 + min(√h, 2) + 0,5 × min(dj, 6) ]
  //   r  = 1 se jogou g nos últimos 7 dias; 0,5 se só nos dias 8 a 30
  //   h  = horas em call com o jogo aberto (activity_daily.secs_call), no máximo 4 h por dia
  //   dj = dias em que p e mais alguém daqui tiveram 10 min ou mais em call com g aberto
  // Nota do jogo = soma das contrib; aparece com MIN_PLAYERS pessoas que contam. Desempate: mais pessoas nos últimos 7 dias,
  // mais horas, o jogado mais recentemente, o nome de A a Z. Cada pessoa vale no máximo 7 pontos por jogo: juntar gente pesa
  // mais do que jogar muito sozinho. Quem conta: membro, com 20 min ou mais com o jogo aberto na janela, e só o que jogou
  // depois de entrar no servidor (joined_at; sair e voltar zera). Ficam de fora, como antes: partida jogada invisível,
  // jogo escondido antes da atividade sempre ligada e launcher (o "off" da conta vinculada não tira mais ninguém).
  // "Jogando agora" e a chama (hot) são só selos: a partida em andamento conta como no weekFor. Guardado por 10 min.
  const GG_TTL = 10 * 60e3, ggCache = new Map();
  const GG_MIN_OPEN = 20 * 60, GG_DAY_CAP = 4 * 3600, GG_PAIR = 10 * 60, GG_WEEK = 7;
  const ggContrib = (recent, h, dj) => (recent ? 1 : 0.5) * (2 + Math.min(Math.sqrt(h), 2) + 0.5 * Math.min(dj, 6));
  const r2 = (n) => Math.round(n * 100) / 100;
  // o mesmo jogo pode vir pela Steam (appid), pelo PC com o appid ou só com o nome: casa por qualquer um dos dois
  const ggKeys = (platform, gameId, title, d) => { const st = platform === 'steam' ? gameId : d?.steam; return [st && 's:' + st, 'n:' + String(title || gameId).toLowerCase().replace(/[^a-z0-9]+/g, '')].filter(Boolean); };
  // todos os jogos do servidor com a nota e as contribuições de cada pessoa (people: uid, pts, h, dj, recent), do mais
  // pontuado para o menos. minOpen: segundos com o jogo aberto para a pessoa contar; sinceJoin: só o que jogou depois de
  // entrar no servidor (as sugestões de jogos usam minOpen 0 e sinceJoin false: qualquer partida da turma, como antes)
  function guildScores(gid, { days = 30, minOpen = GG_MIN_OPEN, sinceJoin = true } = {}) {
    const ck = gid + ':' + days + ':' + minOpen + ':' + sinceJoin, hit = ggCache.get(ck); if (hit && now() - hit.at < GG_TTL) return hit.list;
    const t0 = now(), since = t0 - days * 864e5, week = t0 - GG_WEEK * 864e5;
    const dayList = []; for (let i = days - 1; i >= 0; i--) dayList.push(dayKey(t0 - i * 864e5));
    const inWin = new Set(dayList), weekDays = new Set(dayList.slice(-GG_WEEK)), today = dayList[dayList.length - 1];
    const joined = new Map(all('SELECT user_id, joined_at FROM members WHERE guild_id=?', gid).map(r => [r.user_id, sinceJoin ? +r.joined_at || 0 : 0]));
    const joinDay = new Map([...joined].map(([u, t]) => [u, t ? dayKey(t) : '']));
    const shares = (uid, platform) => platform === 'pc' || !!acct(uid, platform);
    const memo = new Map(), ok = (uid, platform, gameId, title) => { const k = uid + ':' + platform + ':' + gameId; if (!memo.has(k)) memo.set(k, shares(uid, platform) && !hiddenGame(uid, platform, gameId) && !isLauncher({ id: gameId, title })); return memo.get(k); };
    const games = new Map();
    // dois baldes do mesmo jogo, ligados depois (a partida do PC com o appid da Steam e outro nome): viram um só, sem
    // deixar o primeiro órfão (antes as horas dele sumiam)
    const fuse = (x, y) => {
      if (y.art > x.art) { x.art = y.art; x.platform = y.platform; x.game = { ...x.game, ...y.game }; }
      else { if (!x.game.icon && y.game.icon) x.game.icon = y.game.icon; if (!x.game.steam && y.game.steam && x.platform !== 'steam') x.game.steam = y.game.steam; }
      if (y.at > x.at) x.at = y.at;
      for (const u of y.now) x.now.add(u);
      for (const [uid, q] of y.people) {
        const p = x.people.get(uid); if (!p) { x.people.set(uid, q); continue; }
        p.recent ||= q.recent; if (q.first < p.first) p.first = q.first; if (q.last > p.last) p.last = q.last;
        for (const [pl, b] of q.plat) { const a = p.plat.get(pl); if (!a) { p.plat.set(pl, b); continue; } a.open += b.open; for (const [dk, sv] of b.day) a.day.set(dk, (a.day.get(dk) || 0) + sv); }
      }
      for (const [k, v] of games) if (v === y) games.set(k, x);
    };
    // jogo (juntando Steam e PC) e a pessoa nele, com o que veio de cada plataforma; t: quando jogou (a arte e a plataforma
    // vêm da partida mais recente); kd: de onde vêm as chaves (no resumo diário do PC, o appid aprendido de outra partida)
    const slot = (uid, platform, gameId, title, d, t, kd = d) => {
      if (!ok(uid, platform, gameId, title)) return null;
      const ks = ggKeys(platform, gameId, title, kd), found = [...new Set(ks.map(k => games.get(k)).filter(Boolean))];
      let x = found[0];
      if (!x) x = { platform, game: { id: gameId, title }, at: 0, art: -1, now: new Set(), people: new Map() };
      for (const y of found.slice(1)) fuse(x, y);
      for (const k of ks) games.set(k, x);
      if (d && t >= x.art) { x.art = t; x.platform = platform; const ng = gameOf(gameId, title, d, platform); x.game = { ...ng, ...(!ng.icon && x.game.icon ? { icon: x.game.icon } : {}), ...(!ng.steam && x.game.steam && platform !== 'steam' ? { steam: x.game.steam } : {}) }; }
      else if (d) { if (!x.game.icon && d.icon) x.game.icon = d.icon; if (!x.game.steam && d.steam && x.platform !== 'steam') x.game.steam = String(d.steam); } // partida mais antiga lida depois: completa a arte que faltou
      if (t > x.at) x.at = t;
      let p = x.people.get(uid); if (!p) x.people.set(uid, p = { plat: new Map(), recent: false, first: Infinity, last: 0 });
      if (t < p.first) p.first = t; if (t > p.last) p.last = t; // last: o "Último jogo" da lista do pódio // primeira vez que jogou na janela (desempate do pódio: quem chegou primeiro)
      let b = p.plat.get(platform); if (!b) p.plat.set(platform, b = { day: new Map(), open: 0 });
      return { x, p, b };
    };
    const addDay = (b, dk, secs) => { if (secs > 0) b.day.set(dk, (b.day.get(dk) || 0) + secs); };
    // horas em call por dia (resumo permanente; partida invisível não entra nele). O dia da entrada vem das partidas,
    // com só o que terminou depois de entrar
    for (const r of all(`SELECT d.day, d.user_id, d.platform, d.game_id, d.title, d.secs_call FROM activity_daily d JOIN members m ON m.user_id=d.user_id AND m.guild_id=?
      WHERE d.day>=?`, gid, dayList[0])) {
      if (!inWin.has(r.day) || r.day <= joinDay.get(r.user_id)) continue;
      const s0 = slot(r.user_id, r.platform, r.game_id, r.title, null, Date.parse(r.day + 'T12:00:00Z'), r.platform === 'steam' ? null : artFor(r.platform, r.game_id, r.title)); if (!s0) continue;
      addDay(s0.b, r.day, +r.secs_call || 0); if (weekDays.has(r.day)) s0.p.recent = true;
    }
    // partidas (30 dias): tempo com o jogo aberto, quando jogou e as horas do dia da entrada
    for (const ev of all(`SELECT a.user_id, a.platform, a.kind, a.game_id, a.title, a.data, a.created_at FROM activities a JOIN members m ON m.user_id=a.user_id AND m.guild_id=?
      WHERE a.created_at>? AND a.kind IN ('game_start','game_stop')`, gid, since)) {
      if (ev.created_at < (joined.get(ev.user_id) || 0)) continue; // antes de entrar no servidor
      const d = parse(ev.data); if (privEv(ev, d)) continue; // partida jogada invisível não entra no cartão do servidor
      const s0 = slot(ev.user_id, ev.platform, ev.game_id, ev.title, d, ev.created_at); if (!s0) continue;
      if (ev.created_at >= week) s0.p.recent = true;
      if (ev.kind !== 'game_stop') continue;
      s0.b.open += +d.open || +d.seconds || 0; // partida antiga sem "open": no mínimo o tempo em call
      const dk = dayKey(ev.created_at); if (dk === joinDay.get(ev.user_id) && inWin.has(dk)) addDay(s0.b, dk, +d.seconds || 0);
    }
    // quem está jogando agora: a partida em andamento já conta
    for (const e of current.values()) {
      if (e.priv || !joined.has(e.uid) || isInvisible(e.uid)) continue;
      const s0 = slot(e.uid, e.platform, e.game.id, e.game.title, e.game, t0); if (!s0) continue;
      s0.x.now.add(e.uid); s0.p.recent = true;
      s0.b.open += Math.max(0, t0 - Math.max(e.since, joined.get(e.uid) || 0)) / 1000;
      addDay(s0.b, today, counted(e) / 1000);
    }
    const list = [];
    // por pessoa e dia, o MAIOR entre as plataformas (o app do PC e a Steam veem a mesma partida: não conta em dobro); o tempo
    // aberto também é o maior
    const merged = (p) => { const day = new Map(); let open = 0; for (const b of p.plat.values()) { if (b.open > open) open = b.open; for (const [dk, sv] of b.day) if (sv > (day.get(dk) || 0)) day.set(dk, sv); } return { day, open }; };
    for (const x of new Set(games.values())) {
      const mp = new Map([...x.people].map(([uid, p]) => [uid, merged(p)]));
      const pair = new Map(); for (const m of mp.values()) for (const [dk, sv] of m.day) if (sv >= GG_PAIR) pair.set(dk, (pair.get(dk) || 0) + 1);
      const people = [];
      for (const [uid, p] of x.people) {
        const { day, open } = mp.get(uid);
        let secs = 0, capped = 0, dj = 0;
        for (const [dk, sv] of day) { secs += sv; capped += Math.min(sv, GG_DAY_CAP); if (sv >= GG_PAIR && pair.get(dk) >= 2) dj++; }
        if (Math.max(open, secs) < minOpen) continue; // abriu e fechou: não conta
        const h = capped / 3600;
        people.push({ uid, pts: ggContrib(p.recent, h, dj), h, dj, recent: p.recent, first: p.first, last: p.last, play: Math.round(Math.max(open, secs)) }); // play: segundos de jogo (aberto ou em call, o maior)
      }
      if (!people.length) continue;
      const week7 = people.filter(p => p.recent).length, hours = people.reduce((n, p) => n + p.h, 0);
      list.push({ platform: x.platform, game: x.game, at: x.at, score: r2(people.reduce((n, p) => n + p.pts, 0)), players: people.length, week: week7, playing: x.now.size, hours, people });
    }
    list.sort((a, b) => b.score - a.score || b.week - a.week || b.hours - a.hours || b.at - a.at || String(a.game.title || '').localeCompare(String(b.game.title || ''), 'pt'));
    ggCache.set(ck, { at: now(), list });
    if (ggCache.size > 500) for (const [k, v] of ggCache) if (now() - v.at > GG_TTL) ggCache.delete(k);
    return list;
  }
  // ---- pódio da turma: quem mais movimenta os jogos da lista (página Boas-vindas, lista de membros e perfil) ----
  // Pontos da pessoa = soma das contrib dela nos jogos que estão na lista (os que chegam ao mínimo de pessoas, até 30, como
  // a Boas-vindas pede): jogo que só ela joga não conta. Desempate: mais dias juntos, mais horas (já com o limite por dia),
  // quem chegou primeiro (a primeira partida que conta na janela). Calculado 1 vez por dia (fuso de weekFor) e guardado; quem
  // aparece (privacidade, ainda membro) é decidido a cada pedido (routes/guilds.js), para quem desligar sair na hora.
  const podCache = new Map();
  // quem esconde um jogo, desliga ou desvincula a Steam sai na hora: as listas guardadas (jogos e pódio) são refeitas
  const ggForget = () => { ggCache.clear(); podCache.clear(); };
  function guildRanking(gid, { minPlayers = +process.env.GUILD_GAMES_MIN || 2 } = {}) {
    const day = dayKey(now()), hit = podCache.get(gid); if (hit && hit.day === day) return hit.rank;
    const per = new Map();
    for (const x of guildScores(gid).filter(x => x.players >= minPlayers).slice(0, 30)) for (const p of x.people) {
      const o = per.get(p.uid) || { uid: p.uid, pts: 0, dj: 0, h: 0, first: Infinity, play: 0, games: [] };
      o.pts += p.pts; o.dj += p.dj; o.h += p.h; o.play += p.play || 0; if (p.first < o.first) o.first = p.first; per.set(p.uid, o);
      o.games.push({ platform: x.platform, game: x.game, play: p.play || 0, last: p.last || 0 });
    }
    // lista do pódio: tempo de jogo somado, os jogos do mais jogado para o menos e o último jogo (o jogado mais recentemente)
    const rank = [...per.values()].map(o => ({ ...o, pts: r2(o.pts), h: Math.round(o.h * 10) / 10, games: o.games.sort((a, b) => b.play - a.play),
      lastGame: o.games.reduce((m, g) => (!m || g.last > m.last ? g : m), null) }))
      .sort((a, b) => b.pts - a.pts || b.dj - a.dj || b.h - a.h || a.first - b.first || (a.uid < b.uid ? -1 : 1));
    podCache.set(gid, { day, rank });
    if (podCache.size > 500) for (const [k, v] of podCache) if (v.day !== day) podCache.delete(k);
    return rank;
  }
  function guildGames(gid, { days = 30, limit = 8, minPlayers = +process.env.GUILD_GAMES_MIN || 2, minOpen = GG_MIN_OPEN, sinceJoin = true } = {}) {
    return guildScores(gid, { days, minOpen, sinceJoin }).filter(x => x.players >= minPlayers).slice(0, limit)
      .map(x => ({ platform: x.platform, game: x.game, players: x.players, week: x.week, playing: x.playing, hours: Math.round(x.hours * 10) / 10, score: x.score, hot: x.week >= 3 || x.playing >= 3 }));
  }

  // "Jogos populares" da Boas-vindas: o mesmo critério e a mesma ordem da lista do servidor (guildScores), só com quem
  // passa em open (server/routes/guilds.js: quem ainda é membro). Quem não passa não conta em nada: nem nas pessoas de
  // cada jogo, nem na nota, nem no resumo dos 7 dias, e o rosto nunca aparece. members: quantas pessoas jogaram (20 min
  // ou mais nos 30 dias); week: "X pessoas jogaram Y jogos nos últimos 7 dias", com até 3 rostos.
  // me: se quem pede pode entrar na lista (conta vinculada ou partida do PC nos 30 dias); why: 'none' quando não
  function popularGames(gid, { open = () => true, me = null, limit = 8, minPlayers = +process.env.GUILD_GAMES_MIN || 2, faces = 3 } = {}) {
    const memo = new Map(), vis = (u) => { if (!memo.has(u)) memo.set(u, !!open(u)); return memo.get(u); };
    const rows = guildScores(gid).map(x => {
      const people = x.people.filter(p => vis(p.uid));
      return { platform: x.platform, game: x.game, at: x.at, people, score: r2(people.reduce((n, p) => n + p.pts, 0)), week: people.filter(p => p.recent).length, hours: people.reduce((n, p) => n + p.h, 0) };
    }).filter(x => x.people.length);
    const shown = rows.filter(x => x.people.length >= minPlayers)
      .sort((a, b) => b.score - a.score || b.week - a.week || b.hours - a.hours || b.at - a.at || String(a.game.title || '').localeCompare(String(b.game.title || ''), 'pt')).slice(0, limit);
    const recent = new Map(); let games7 = 0;
    for (const x of rows) { let any = false; for (const p of x.people) if (p.recent) { any = true; recent.set(p.uid, (recent.get(p.uid) || 0) + p.pts); } if (any) games7++; }
    const users = [...recent].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([u]) => u);
    let mine = null;
    if (me) {
      const has = !!get('SELECT 1 x FROM linked_accounts WHERE user_id=?', me) || !!get("SELECT 1 x FROM activities WHERE user_id=? AND platform='pc' AND created_at>?", me, now() - 30 * 864e5);
      mine = { shares: has, why: has ? null : 'none' };
    }
    return { games: shown.map(x => ({ platform: x.platform, game: x.game, members: x.people.length })), week: { members: users.length, games: games7, users: users.slice(0, faces) }, me: mine };
  }

  // ---- a semana da galera: retrospectiva dos últimos 7 dias (você + amigos), por JOGO e não por evento ----
  // Cada jogo soma as horas de todo mundo, quantas pessoas diferentes jogaram e em que dias; entra no ranking pela nota
  //   nota = √horas + 1,5 × (pessoas − 1) + 0,5 × maior sequência de dias seguidos
  // (raiz das horas: 30 h sozinho não passa por cima de 9 h com 3 amigos). Jogo com atividade insignificante fica de fora:
  // precisa de 1 h no total, ou de 2 pessoas e 20 min. Só contam horas em call (ver o cabeçalho) e o dia só conta com horas.
// Privacidade: jogos escondidos antes da atividade sempre ligada ficam de fora. Partida jogada invisível CONTA nas horas,
// pessoas e dias, mas sem identificar: vai em `anon` (número), nunca em players/played/playing.
  const TZ = process.env.TZ || 'America/Sao_Paulo';
  const dayKey = (t) => { try { return new Date(t).toLocaleDateString('en-CA', { timeZone: TZ }); } catch { return new Date(t).toISOString().slice(0, 10); } };
  const runOf = (flags) => { let best = 0, cur = 0; for (const f of flags) { cur = f ? cur + 1 : 0; if (cur > best) best = cur; } return best; };
  const parse = (s) => { try { return s ? JSON.parse(s) : {}; } catch { return {}; } };
  // clipes da semana: ranking ponderado, categorias e recomendações vêm de server/clipstats.js (clipsWeek)
  const WEEK_DAYS = 7;
  function weekFor(viewer, { top = 3 } = {}) {
    const t0 = now(), since = t0 - WEEK_DAYS * 864e5, fr = friendsOf(viewer), ids = [viewer, ...fr];
    const days = []; for (let i = WEEK_DAYS - 1; i >= 0; i--) days.push(dayKey(t0 - i * 864e5));
    const dayIdx = new Map(days.map((k, i) => [k, i]));
    const seeMemo = new Map(), see = (uid, platform) => { const k = uid + ':' + platform; if (!seeMemo.has(k)) seeMemo.set(k, seePast(viewer, uid, platform)); return seeMemo.get(k); };
    const ok = (uid, platform, gid, title) => !hiddenGame(uid, platform, gid) && !isLauncher({ id: gid, title });
    const games = new Map(); // chave do jogo -> agregado
    // pub: dá para dizer QUEM jogou (o viewer pode ver a pessoa e a partida não é privada)
    const add = (uid, platform, gid, title, d, t, secs, live, pub) => {
      const di = dayIdx.get(dayKey(t)); if (di === undefined) return;
      const ks = ggKeys(platform, gid, title, d);
      let x = ks.map(k => games.get(k)).find(Boolean);
      if (!x) x = { platform, game: gameOf(gid, title, d, platform), at: 0, secs: 0, players: new Map(), day: Array(WEEK_DAYS).fill(0), active: Array(WEEK_DAYS).fill(false), live: new Set() };
      for (const k of ks) games.set(k, x);
      if (pub && live) x.live.add(uid);
      if (!(secs > 0)) return; // sem horas em call não conta (nem o dia)
      if (t >= x.at) { x.at = t; x.platform = platform; const ng = gameOf(gid, title, d, platform); x.game = { ...x.game, ...ng, ...(x.game.icon && !ng.icon ? { icon: x.game.icon } : {}), ...(x.game.steam && !ng.steam && platform !== 'steam' ? { steam: x.game.steam } : {}) }; }
      else { if (!x.game.icon && d?.icon) x.game.icon = d.icon; if (!x.game.steam && d?.steam && x.platform !== 'steam') x.game.steam = String(d.steam); } // partida mais antiga lida depois: completa a arte
      x.secs += secs; x.day[di] += secs; x.active[di] = true;
      const p = x.players.get(uid) || { secs: 0, days: Array(WEEK_DAYS).fill(false), pub: false, psecs: 0, pdays: Array(WEEK_DAYS).fill(false) };
      p.secs += secs; p.days[di] = true; if (pub) { p.pub = true; p.psecs += secs; p.pdays[di] = true; } x.players.set(uid, p);
    };
    for (const ev of all(`SELECT * FROM activities WHERE user_id IN (${ids.map(() => '?').join(',')}) AND created_at>? AND kind='game_stop'`, ...ids, since)) {
      if (!ok(ev.user_id, ev.platform, ev.game_id, ev.title)) continue;
      const d = parse(ev.data);
      // a partida conta no dia em que terminou; a que começou antes da semana só conta a parte dentro dela
      const secs = Math.max(0, Math.min(+d.seconds || 0, (ev.created_at - since) / 1000));
      add(ev.user_id, ev.platform, ev.game_id, ev.title, d, ev.created_at, secs, false, ev.user_id === viewer || (!privEv(ev, d) && see(ev.user_id, ev.platform)));
    }
    // quem está jogando agora: a partida em andamento já conta (ainda não tem game_stop)
    for (const e of current.values()) if (ids.includes(e.uid) && fresh(e) && ok(e.uid, e.platform, e.game.id, e.game.title))
      add(e.uid, e.platform, e.game.id, e.game.title, e.game, t0, Math.min(counted(e), t0 - since) / 1000, true, e.uid === viewer || (!e.priv && canSee(viewer, e.uid, e.platform)));
    const all7 = [...new Set(games.values())].filter(x => x.players.size).map(x => {
      const ps = [...x.players.entries()], n = ps.length;
      const players = ps.filter(([, p]) => p.pub).sort((a, b) => b[1].psecs - a[1].psecs).map(([uid, p]) => ({ user_id: uid, secs: Math.round(p.psecs), days: p.pdays.filter(Boolean).length, streak: runOf(p.pdays) }));
      const streak = runOf(x.active), hours = x.secs / 3600;
      return { platform: x.platform, game: x.game, secs: Math.round(x.secs), players, anon: n - players.length, playing: [...x.live], day: x.day.map(Math.round), streak,
        score: Math.round((Math.sqrt(hours) + 1.5 * (n - 1) + 0.5 * streak) * 100) / 100, worth: x.secs >= 3600 || (n >= 2 && x.secs >= 1200) };
    });
    const ranked = all7.filter(x => x.worth).sort((a, b) => b.score - a.score || b.secs - a.secs).slice(0, top).map(({ worth, ...x }) => x);
    // por pessoa e jogo (popup do jogo: "Amigos que jogaram"), inclusive jogos fora do ranking — só quem dá para identificar
    const played = all7.flatMap(x => x.players.map(p => ({ ...p, platform: x.platform, game: x.game })));
    // ---- clipes da semana ----
    const myGames = new Set(all7.filter(x => x.players.some(p => p.user_id === viewer)).flatMap(x => ggKeys(x.platform, x.game.id, x.game.title, x.game)));
    const cw = clipsWeek ? clipsWeek(viewer, { played: myGames }) : { clips: [], categories: [], recs: [] };
    return { days, games: ranked, played, clips: cw.clips, clip_categories: cw.categories, clip_recs: cw.recs, clip_quiet: !!cw.quiet };
  }
  // preenche activity_daily uma vez com o histórico que ainda existe (até 30 dias), marcado em meta
  try {
    if (get("SELECT 1 x FROM sqlite_master WHERE name='meta'") && !get("SELECT 1 x FROM meta WHERE k='activity-daily-1'")) {
      for (const ev of all("SELECT user_id, platform, game_id, title, data, created_at FROM activities WHERE kind='game_stop' ORDER BY created_at")) {
        const d = parse(ev.data); if (!d.priv) addDaily(ev.user_id, ev.platform, { id: ev.game_id, title: ev.title }, +d.seconds || 0, ev.created_at);
      }
      run("INSERT INTO meta(k,v) VALUES('activity-daily-1',?)", String(now()));
    }
    // partidas do PC do "Ninguém" antigo ficaram fora do resumo diário (Rewind): entram uma vez, como as outras
    if (get("SELECT 1 x FROM sqlite_master WHERE name='meta'") && !get("SELECT 1 x FROM meta WHERE k='activity-daily-legacy-pc'")) {
      for (const ev of all("SELECT user_id, platform, game_id, title, data, created_at FROM activities WHERE kind='game_stop' AND platform='pc' ORDER BY created_at")) {
        const d = parse(ev.data); if (legacyPc(ev, d)) addDaily(ev.user_id, ev.platform, { id: ev.game_id, title: ev.title }, +d.seconds || 0, ev.created_at);
      }
      run("INSERT INTO meta(k,v) VALUES('activity-daily-legacy-pc',?)", String(now()));
    }
    // tempo aberto (secs_open) das partidas que ainda existem (até 30 dias), uma vez, nas linhas que os passos acima criaram
    if (get("SELECT 1 x FROM sqlite_master WHERE name='meta'") && !get("SELECT 1 x FROM meta WHERE k='activity-daily-open-1'")) {
      for (const ev of all("SELECT user_id, platform, game_id, data, created_at FROM activities WHERE kind='game_stop' ORDER BY created_at")) {
        const d = parse(ev.data), open = Math.max(0, Math.round(+d.open || 0));
        if (open && (!d.priv || legacyPc(ev, d))) run('UPDATE activity_daily SET secs_open=secs_open+? WHERE day=? AND user_id=? AND platform=? AND game_id=?', open, dayKey(ev.created_at), ev.user_id, ev.platform, String(ev.game_id));
      }
      run("INSERT INTO meta(k,v) VALUES('activity-daily-open-1',?)", String(now()));
    }
    // jogos repetidos já gravados (mesma pessoa e plataforma, mesmo jogo com ids diferentes): tudo vai para o id mais jogado.
    // No mesmo dia fica o maior valor entre as linhas (o launcher e o jogo abertos juntos são o mesmo período). Uma vez só;
    // o meta guarda quantas linhas foram mescladas e exemplos. PC × Steam não se misturam aqui (regras de quem vê diferentes):
    // juntam só na leitura (playedFor).
    if (get("SELECT 1 x FROM sqlite_master WHERE name='meta'") && !get("SELECT 1 x FROM meta WHERE k='activity-daily-dedupe-1'")) {
      let merged = 0; const ex = [];
      for (const { user_id, platform } of all('SELECT DISTINCT user_id, platform FROM activity_daily')) {
        const ids = all('SELECT game_id, title, SUM(secs_open)+SUM(secs_call)+SUM(sessions) t, MAX(day) d FROM activity_daily WHERE user_id=? AND platform=? GROUP BY game_id', user_id, platform);
        const by = new Map(); for (const r of ids) { if (genericId(r.game_id)) continue; const k = gameKey(r.title, r.game_id); (by.get(k) || by.set(k, []).get(k)).push(r); }
        for (const g of by.values()) {
          if (g.length < 2) continue;
          const canon = g.reduce((a, b) => (b.t > a.t ? b : a));
          for (const o of g) {
            if (o === canon) continue;
            for (const r of all('SELECT day, title, secs_open, secs_call, sessions FROM activity_daily WHERE user_id=? AND platform=? AND game_id=?', user_id, platform, o.game_id)) {
              run(`INSERT INTO activity_daily(day,user_id,platform,game_id,title,secs_call,sessions,secs_open) VALUES(?,?,?,?,?,?,?,?)
                ON CONFLICT(day,user_id,platform,game_id) DO UPDATE SET secs_call=MAX(secs_call,excluded.secs_call), sessions=MAX(sessions,excluded.sessions), secs_open=MAX(secs_open,excluded.secs_open)`,
              r.day, user_id, platform, canon.game_id, canon.title || r.title, r.secs_call, r.sessions, r.secs_open);
              merged++;
            }
            run('DELETE FROM activity_daily WHERE user_id=? AND platform=? AND game_id=?', user_id, platform, o.game_id);
            if (ex.length < 12) ex.push(`${platform}: ${o.game_id} → ${canon.game_id} (${canon.title || ''})`);
          }
        }
      }
      run("INSERT INTO meta(k,v) VALUES('activity-daily-dedupe-1',?)", JSON.stringify({ at: now(), merged, ex }));
      if (merged) log(`[atividade] jogos repetidos no resumo diário: ${merged} linhas mescladas (${ex.slice(0, 3).join('; ')})`);
    }
  } catch (e) { log('[atividade] preenchendo o resumo diário: ' + e.message); }

  // jogos que a pessoa costuma jogar (aba Atividade do perfil completo), pelo resumo diário permanente: só partidas às
  // claras (activity_daily não guarda as privadas) e com a regra do histórico (seePast). Ordem: tempo jogado pesado pela
  // distância (um jogo de muitas horas há um ano fica atrás do que ela joga agora): tempo / (1 + dias desde a última / 30).
  // Tempo = aberto (secs_open, desde 16/12/2026 e as partidas dos 30 dias antes); no histórico mais velho, o tempo em call.
  // Mesmo jogo com nome ou id diferente (PC × Steam, launcher × jogo, "™", versão; server/gamekey.js) vira um só: no mesmo dia
  // vale o maior trecho entre eles (são o mesmo período visto por fontes diferentes), e os dias se somam; última vez = a
  // mais recente; nome e capa da Steam quando houver. A regra de quem vê é aplicada antes de juntar, por plataforma.
  function playedFor(viewer, owner, { limit = 10 } = {}) {
    const today = Date.parse(dayKey(now()));
    const days = all('SELECT day, platform, game_id, title, secs_open, secs_call, sessions FROM activity_daily WHERE user_id=?', owner).filter(r => seePast(viewer, owner, r.platform));
    const members = new Map(); // platform|id|nome -> { platform, game_id, title, secs, days: [...] }
    for (const r of days) {
      const k = r.platform + '|' + r.game_id + '|' + (r.title || '');
      const m = members.get(k) || members.set(k, { platform: r.platform, game_id: r.game_id, title: r.title, secs: 0, days: [] }).get(k);
      m.days.push(r); m.secs += Math.max(r.secs_open || 0, r.secs_call || 0);
    }
    const list = [...members.values()];
    return groupGames(list).map(ix => {
      const ms = ix.map(i => list[i]), byDay = new Map();
      for (const r of ms.flatMap(m => m.days)) { const d = byDay.get(r.day) || byDay.set(r.day, { open: 0, call: 0, sessions: 0 }).get(r.day); d.open = Math.max(d.open, r.secs_open || 0); d.call = Math.max(d.call, r.secs_call || 0); d.sessions = Math.max(d.sessions, r.sessions || 0); }
      let open = 0, call = 0, sessions = 0, last = ''; for (const [day, d] of byDay) { open += d.open; call += d.call; sessions += d.sessions; if (day > last) last = day; }
      // representante: a Steam (nome da loja e capa pelo appid); senão o que tem arte da Steam ou ícone; senão o mais jogado
      const games = ms.map(m => ({ m, g: gameOf(m.game_id, m.title, null, m.platform) }));
      const rank = ({ m, g }) => (m.platform === 'steam' ? 4 : 0) + (g.steam ? 2 : 0) + (g.icon ? 1 : 0);
      const rep = games.sort((a, b) => rank(b) - rank(a) || b.m.secs - a.m.secs)[0], icon = rep.g.icon || games.find(x => x.g.icon)?.g.icon, steam = rep.m.platform === 'steam' ? null : rep.g.steam || games.find(x => x.g.steam)?.g.steam;
      const secs = Math.max(open, call), age = Math.max(0, Math.round((today - Date.parse(last)) / 864e5));
      return { platform: rep.m.platform, game: { ...rep.g, ...(icon ? { icon } : {}), ...(steam ? { steam } : {}) }, last, secs, sessions, score: (secs || sessions * 60) / (1 + age / 30) };
    }).sort((a, b) => b.score - a.score || (a.last < b.last ? 1 : -1)).slice(0, limit).map(({ score, ...x }) => x);
  }

  // jogos de uma sessão de voz (server/sessions.js), sem nomes: para cada jogo, por quanto tempo alguém da lista jogou
  // dentro de [from, to] (o maior trecho de uma pessoa, em minutos) e quantas pessoas. Mesmas regras do cartão do servidor
  // (guildGames): partida priv, jogo escondido antes e launcher ficam de fora.
  function gamesDuring(uids, from, to, { limit = 5 } = {}) {
    if (!uids.length) return [];
    const shares = (uid, platform) => platform === 'pc' || !!acct(uid, platform);
    const games = new Map(), add = (uid, platform, gid, title, d, a, b) => {
      const ms = Math.min(b, to) - Math.max(a, from); if (ms < 60e3) return;
      if (!shares(uid, platform) || hiddenGame(uid, platform, gid) || isLauncher({ id: gid, title })) return;
      const ks = ggKeys(platform, gid, title, d);
      let x = ks.map(k => games.get(k)).find(Boolean);
      if (!x) x = { title, game_id: String(gid), platform, ms: new Map() };
      for (const k of ks) games.set(k, x);
      x.ms.set(uid, (x.ms.get(uid) || 0) + ms);
    };
    for (const ev of all(`SELECT user_id, platform, game_id, title, data, created_at FROM activities WHERE user_id IN (${uids.map(() => '?').join(',')}) AND kind='game_stop' AND created_at>?`, ...uids, from)) {
      const d = parse(ev.data); if (privEv(ev, d)) continue;
      add(ev.user_id, ev.platform, ev.game_id, ev.title, d, ev.created_at - (+d.open || +d.seconds || 0) * 1000, ev.created_at);
    }
    for (const e of current.values()) if (uids.includes(e.uid) && !e.priv) add(e.uid, e.platform, e.game.id, e.game.title, e.game, e.since, now());
    return [...new Set(games.values())].map(x => ({ title: x.title, game_id: x.game_id, platform: x.platform, mins: Math.round(Math.max(...x.ms.values()) / 60e3), people: x.ms.size }))
      .sort((a, b) => b.people - a.people || b.mins - a.mins).slice(0, limit);
  }
  // jogo do clipe: o que o dono da transmissão (ou quem clipou) estava jogando naquela hora, se você pode ver
  function clipGame(c, viewer) {
    const uid = c.streamer_id || c.author_id;
    const st = get(`SELECT * FROM activities WHERE user_id=? AND kind='game_start' AND created_at<=? AND created_at>? ORDER BY created_at DESC LIMIT 1`, uid, c.created_at + 60e3, c.created_at - 12 * 3600e3);
    if (st && privEv(st, parse(st.data)) && viewer !== uid) return null; // partida jogada invisível
    if (!st) { const e = [...current.values()].find(e => e.uid === uid && e.since <= c.created_at); return e && (!e.priv || viewer === uid) && canSee(viewer, uid, e.platform) && !hiddenGame(uid, e.platform, e.game.id) ? { platform: e.platform, game: e.game } : null; }
    const end = get(`SELECT created_at t FROM activities WHERE user_id=? AND platform=? AND game_id=? AND kind='game_stop' AND created_at>=? ORDER BY created_at LIMIT 1`, uid, st.platform, st.game_id, st.created_at);
    if (end && end.t < c.created_at - 60e3) return null; // a partida já tinha acabado
    if (!seePast(viewer, uid, st.platform) || hiddenGame(uid, st.platform, st.game_id) || isLauncher({ id: st.game_id, title: st.title })) return null;
    return { platform: st.platform, game: gameOf(st.game_id, st.title, parse(st.data), st.platform) };
  }

  // ---- ganchos chamados pelas rotas ----
  // consulta logo (vinculou, ligou a visibilidade): vários pedidos juntos viram UMA consulta. Antes cada um agendava a sua
  // para 200 ms depois (todos passavam pela checagem antes da primeira rodar) e a Steam recebia o mesmo lote várias vezes
  let pokeTimer = null;
  const poke = () => {
    if (stopped || running || pokeTimer || now() - lastTickAt <= 10000) return;
    pokeTimer = setTimeout(() => { pokeTimer = null; tick().catch(() => { }); }, 200); pokeTimer.unref?.();
  };
  return {
    start() { stopped = false; setTimeout(() => tick().catch(() => { }), 3000).unref?.(); schedule(); },
    stop() { stopped = true; clearTimeout(timer); },
    tick, poke, readyFor, feedFor, weekFor, guildGames, popularGames, guildScores, guildRanking, canSee, audience, clipGame, gamesDuring, dayKey, playedFor,
    gameKeys: (g) => ggKeys(g.platform, g.game.id, g.game.title, g.game),
    _ggClear: () => ggForget(),
    onLinked() { poke(); },
    // desvinculou: encerra a publicação (avisando o público ANTES de apagar a conta) e limpa o cache da conta
    onUnlinking(uid, platform, externalId) {
      clear(uid, platform, { why: 'unlink' }); ggForget();
      cache.delete(platform + ':' + externalId);
    },
    // jogo aberto no PC, informado pelo app desktop (game = { id, title } | null). Mesmo fluxo da Steam: publica, troca, encerra.
    reportLocal(uid, game) {
      const k = uid + ':pc'; let prev = current.get(k);
      if (!game || isLauncher(game) || hiddenGame(uid, 'pc', game.id)) return clear(uid, 'pc'); // launcher (Riot Client, Steam…) não é jogo. Em "Ninguém" segue: só a pessoa vê, mas conta na semana
      game = { id: game.id, title: game.title, ...(game.icon ? { icon: game.icon } : {}), ...(game.steam ? { steam: game.steam } : {}), ...(game.known ? { known: game.known } : {}) };
      if (prev && prev.game.id === game.id) {
        prev.at = now(); touchVoice(prev); prev = resegment(uid, 'pc');
        if ((game.icon && prev.game.icon !== game.icon) || (game.steam && prev.game.steam !== game.steam) || prev.game.title !== game.title) { prev.game = { ...prev.game, ...game }; publish(uid, 'pc', prev); } // a imagem (ou o nome certo) chegou depois
        return;
      }
      if (prev) clear(uid, 'pc');
      publish(uid, 'pc', newEntry(uid, 'pc', game, null));
    },
    clearLocal(uid) { clear(uid, 'pc'); }, // fechou o app (última conexão caiu)
    // ficou invisível: a atividade some para todos na hora e a sessão não entra no histórico (nem o "jogou por 2 h" depois);
    // voltou a aparecer: quem pode ver recebe o jogo atual
    onInvisible(uid, invisible) {
      const cands = [...new Set([...friendsOf(uid), ...guildPeers(uid)])];
      for (const e0 of [...current.values()]) if (e0.uid === uid) {
        const e = resegment(uid, e0.platform); void invisible;
        for (const v of cands) dispatch([v], 'ACTIVITY_UPDATE', { user_id: uid, platform: e.platform, activity: canSee(v, uid, e.platform) ? pub(e) : null });
      }
    },
    // entrou/saiu de uma sala de voz (servidor ou DM): começa/para de contar as horas do jogo aberto
    onVoice(uid) { for (const e of current.values()) if (e.uid === uid) touchVoice(e); },
    // amizade criada/desfeita: cada lado passa a ver (ou deixa de ver) o que o outro está jogando, na hora
    onFriendsChanged(a, b) {
      for (const [x, y] of [[a, b], [b, a]]) for (const e of current.values()) if (e.uid === x) dispatch([y], 'ACTIVITY_UPDATE', { user_id: x, platform: e.platform, activity: canSee(y, x, e.platform) ? pub(e) : null });
    },
    status: () => ({ interval_secs: intervalMs() / 1000, platforms: Object.fromEntries([...health].map(([k, v]) => [k, { failures: v.failures, disabled: v.disabled, last_error: v.lastError, last_ok: v.lastOk, next_in_ms: Math.max(0, v.nextAt - now()) }])), published: current.size, cached: cache.size }),
    _state: { current, cache, health },
  };
}
