// Rotas da atividade de jogos (o serviço fica em server/activity.js): vincular contas das plataformas (integrações), feed
// do "Ativo agora", jogos escondidos e o jogo aberto no PC (ícones e visibilidade). Devolve accountPub/accountOf (avisos
// do serviço de atividade) e resolveLocalGame/saveGameIcon/localNames (ACTIVITY_LOCAL do gateway).
import crypto from 'node:crypto';
import { getAdapter, listAdapters } from '../integrations/index.js';
import { joinUrl } from '../integrations/steam.js';
import { knownGame } from '../../public/gamecatalog.js';

export function mountActivity(app, d) {
  const { auth, wrap, bad, get, run, dispatch, getUser, userPub, activity, games, achievements, discover } = d;
  const linkStates = new Map(); // state -> { uid, platform, returnTo, exp } (uso único, 10 min)
  const publicBase = (req) => (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  const accountPub = (a) => !a ? null : ({ platform: a.platform, external_id: a.external_id, display_name: a.display_name, avatar: a.avatar, profile_url: a.profile_url, visibility: a.visibility, link_visibility: a.link_visibility, linked_at: a.linked_at, last_sync: a.last_sync, sync_state: a.sync_state });
  const accountOf = (uid, platform) => get('SELECT * FROM linked_accounts WHERE user_id=? AND platform=?', uid, platform);
  app.get('/api/integrations', auth, wrap((req, res) => {
    res.json(listAdapters().map(ad => ({ id: ad.id, name: ad.name, capabilities: ad.capabilities, configured: ad.configured(), account: accountPub(accountOf(req.uid, ad.id)) })));
  }));
  app.post('/api/integrations/:platform/link', auth, wrap((req, res) => {
    const ad = getAdapter(req.params.platform); if (!ad) return bad(res, 'Plataforma desconhecida', 404);
    const now = Date.now(); for (const [k, v] of linkStates) if (v.exp < now || (v.uid === req.uid && v.platform === ad.id)) linkStates.delete(k); // só um pedido pendente por conta
    const state = crypto.randomBytes(24).toString('hex'), base = publicBase(req);
    const returnTo = `${base}/api/integrations/${ad.id}/callback?state=${state}`;
    linkStates.set(state, { uid: req.uid, platform: ad.id, returnTo, exp: now + 10 * 60 * 1000 });
    res.json({ url: ad.startLink({ returnTo, realm: base }) });
  }));
  app.get('/api/integrations/:platform/callback', (req, res) => { // aberto: quem chama é o navegador voltando da plataforma; o 'state' liga ao usuário
    const page = (ok, msg) => res.status(ok ? 200 : 400).type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Resenha</title><body style="font-family:system-ui;background:#1e1f22;color:#fff;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0"><div style="text-align:center;max-width:420px;padding:24px"><div style="width:56px;height:56px;margin:0 auto 12px;border-radius:50%;display:grid;place-items:center;background:${ok ? '#23a55a' : '#f0b232'}"><svg viewBox="0 0 24 24" width="32" height="32" fill="#fff"><path d="${ok ? 'm9 16.2-3.5-3.5L4 14.1 9 19 20 8l-1.4-1.4Z' : 'M11 7h2v7h-2Zm0 9h2v2h-2Z'}"/></svg></div><h2 style="margin:0 0 8px">${String(msg).replace(/[<>&]/g, '')}</h2><p style="opacity:.7">${ok ? 'Pode fechar esta janela e voltar à Resenha.' : 'Feche esta janela e tente vincular de novo pela Resenha.'}</p></div></body>`);
    const ad = getAdapter(req.params.platform), state = String(req.query.state || ''), st = linkStates.get(state);
    if (!ad || !st || st.platform !== ad.id) return page(false, 'Pedido expirado ou inválido');
    linkStates.delete(state); // uso único
    if (st.exp < Date.now()) return page(false, 'Pedido expirado');
    ad.finishLink(req.query, { returnTo: st.returnTo }).then(({ external_id }) => {
      const other = get('SELECT user_id FROM linked_accounts WHERE platform=? AND external_id=?', ad.id, external_id);
      if (other && other.user_id !== st.uid) return page(false, 'Esta conta já está vinculada a outro usuário');
      run('DELETE FROM linked_accounts WHERE user_id=? AND platform=?', st.uid, ad.id);
      run('INSERT INTO linked_accounts(user_id,platform,external_id,visibility,linked_at,sync_state) VALUES(?,?,?,?,?,?)', st.uid, ad.id, external_id, 'friends', Date.now(), 'pending');
      dispatch([st.uid], 'INTEGRATION_UPDATE', { platform: ad.id, account: accountPub(accountOf(st.uid, ad.id)) });
      activity.onLinked(); if (ad.id === 'steam') games.onLinked(st.uid);
      page(true, 'Conta ' + ad.name + ' vinculada!');
    }).catch(e => page(false, e.message || 'Falha ao vincular'));
  });
  app.patch('/api/integrations/:platform', auth, wrap((req, res) => {
    const a = accountOf(req.uid, req.params.platform); if (!a) return bad(res, 'Conta não vinculada', 404);
    // visibility (mostrar o jogo aos amigos) não muda mais nada: a atividade fica sempre ligada e o valor antigo fica no
    // banco, sem uso (server/activity.js). Um app antigo que ainda mande recebe a conta como está
    const { visibility, link_visibility } = req.body || {};
    if (link_visibility !== undefined && !['friends', 'off'].includes(link_visibility)) return bad(res, 'Visibilidade inválida');
    if (visibility === undefined && link_visibility === undefined) return bad(res, 'Nada para alterar');
    if (link_visibility !== undefined) run('UPDATE linked_accounts SET link_visibility=? WHERE user_id=? AND platform=?', link_visibility, req.uid, a.platform);
    dispatch([req.uid], 'INTEGRATION_UPDATE', { platform: a.platform, account: accountPub(accountOf(req.uid, a.platform)) });
    res.json(accountPub(accountOf(req.uid, a.platform)));
  }));
  app.delete('/api/integrations/:platform', auth, wrap((req, res) => {
    const p = req.params.platform; if (!getAdapter(p)) return bad(res, 'Plataforma desconhecida', 404);
    const cur = accountOf(req.uid, p); if (cur) activity.onUnlinking(req.uid, p, cur.external_id);
    run('DELETE FROM linked_accounts WHERE user_id=? AND platform=?', req.uid, p);
    run('DELETE FROM activities WHERE user_id=? AND platform=?', req.uid, p); run('DELETE FROM game_prefs WHERE user_id=? AND platform=?', req.uid, p);
    if (p === 'steam') { games.onUnlinked(req.uid); achievements.onUnlinked(req.uid); }
    dispatch([req.uid], 'INTEGRATION_UPDATE', { platform: p, account: null });
    res.json({});
  }));
  app.get('/api/activity/feed', auth, wrap((req, res) => { // amigos (e você), o que estão jogando e eventos recentes — tudo filtrado por activity.canSee
    const f = activity.feedFor(req.uid), week = activity.weekFor(req.uid);
    const ids = [...new Set([...f.friends.map(x => x.user_id), ...week.played.map(x => x.user_id), ...[...week.clips, ...week.clip_categories.map(x => x.clip), ...week.clip_recs].flatMap(c => [c.author_id, c.streamer_id]).filter(Boolean)])];
    res.json({ ...f, week, me: usage(req.uid), users: ids.map(id => userPub(id)).filter(Boolean) });
  }));
  // o quanto a pessoa já usa o Resenha (só ela recebe, só números): o "Ativo agora" se adapta a isso (quem está chegando
  // vê os primeiros passos e explicações; quem já usa há tempo vê o painel enxuto). Contagens com teto: não varre o histórico
  const CAP = 200, D14 = 14 * 864e5;
  function usage(uid) {
    const since = Date.now() - D14, n = (sql, ...a) => { try { return get(sql, ...a)?.n || 0; } catch { return 0; } }; // tabela da memória ausente (servidor antigo/testes)
    return {
      msgs14: n(`SELECT COUNT(*) n FROM (SELECT 1 FROM messages m JOIN channels c ON c.id=m.channel_id WHERE m.author_id=? AND c.guild_id IS NOT NULL AND m.created_at>? LIMIT ${CAP})`, uid, since),
      msgs_any: n('SELECT COUNT(*) n FROM (SELECT 1 FROM messages WHERE author_id=? LIMIT 1)', uid),
      calls14: n(`SELECT COUNT(*) n FROM (SELECT 1 FROM voice_session_members WHERE user_id=? AND first_at>? LIMIT ${CAP})`, uid, since),
      calls_any: n('SELECT COUNT(*) n FROM (SELECT 1 FROM voice_session_members WHERE user_id=? LIMIT 1)', uid),
    };
  }
  // esconder um jogo saiu com a atividade sempre ligada (09/12/2026): o que já estava escondido fica em game_prefs e
  // continua fora (server/activity.js, KEEP_OLD_HIDDEN), mas não aparece mais na tela nem dá para mostrar de novo.
  // Um app antigo que ainda peça recebe o aviso e uma lista vazia
  app.put('/api/activity/games/:platform/:gameId', auth, wrap((req, res) => bad(res, 'Não dá mais para esconder jogos: o que você joga aparece para os amigos e nos servidores.', 410)));
  app.get('/api/activity/hidden', auth, wrap((req, res) => res.json([])));
  // jogos que a pessoa costuma jogar (aba Atividade do perfil completo): mais jogados e mais recentes, com a regra do histórico
  app.get('/api/users/:id/played', auth, wrap((req, res) => {
    const uid = String(req.params.id); if (!get('SELECT 1 x FROM users WHERE id=?', uid)) return bad(res, 'Usuário não encontrado', 404);
    res.json({ games: activity.playedFor(req.uid, uid) });
  }));
  // ícone do jogo (PNG pequeno mandado pelo app desktop): confere que é PNG de verdade, até 32 KB e 128x128; devolve o hash
  // nome e número na Steam do jogo aberto no PC (por executável + título + appid mandados pelo app desktop)
  const localNames = new Map();
  const storeTitle = (t) => String(t || '').replace(/[™®]/g, '').replace(/\s+/g, ' ').trim();
  async function resolveLocalGame(title, steam, known) {
    if (known) return { title: known.title, steam: steam || known.steam || null, known: known.key };
    try {
      if (steam) { const it = await discover.storeItems([steam], 7 * 864e5); return { title: storeTitle(it?.[steam]?.title) || title, steam }; }
      const f = await discover.findApp(title);
      if (f) { const k = knownGame({ steam: f.appid }); return { title: k?.title || f.title, steam: f.appid, ...(k ? { known: k.key } : {}) }; }
    } catch { /* loja fora do ar: fica o nome mandado pelo app */ }
    return { title, steam };
  }
  function saveGameIcon(b64) {
    if (typeof b64 !== 'string' || b64.length > 44000) return null;
    const buf = Buffer.from(b64, 'base64');
    if (buf.length < 33 || buf.length > 32768 || !buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) || buf.toString('latin1', 12, 16) !== 'IHDR') return null;
    const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20); if (!w || !h || w > 128 || h > 128) return null;
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    run('INSERT OR IGNORE INTO game_icons(hash,png,created_at,used_at) VALUES(?,?,?,?)', hash, buf, Date.now(), Date.now());
    return hash;
  }
  run('DELETE FROM game_icons WHERE used_at < ?', Date.now() - 90 * 864e5);
  // público mas impossível de adivinhar (hash do conteúdo); servido como imagem pura, sem nada que rode
  app.get('/game-icons/:f', (req, res) => {
    const m = /^([a-f0-9]{64})\.png$/.exec(req.params.f), r = m && get('SELECT png FROM game_icons WHERE hash=?', m[1]);
    if (!r) return res.sendStatus(404);
    res.set({ 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'public, max-age=31536000, immutable' });
    res.end(Buffer.from(r.png));
  });
  // jogo aberto no PC (app desktop): aparece sempre para amigos e quem divide servidor (a opção de escolher saiu em
  // 24/11/2026). notice_at: a pessoa tinha escolhido algo mais restrito e recebe uma mensagem uma vez (public/activity.js)
  app.get('/api/activity/pc', auth, wrap((req, res) => res.json({ visibility: 'servers', notice_at: getUser(req.uid).pc_notice_at || null })));
  // "Entrar na partida" no app de PC: o app só abre links http(s) no navegador do sistema, então o botão abre esta página,
  // que manda o navegador para o steam:// (o navegador pergunta se pode abrir a Steam). Sem login: só monta o endereço a
  // partir dos números validados (joinUrl), nada de redirecionar para outro lugar.
  app.get('/api/steam/entrar', (req, res) => {
    const q = req.query, one = (v) => (typeof v === 'string' ? v : '');
    const url = joinUrl({ app: one(q.app), lobby: one(q.lobby) || null, sid: one(q.sid), server: one(q.server) });
    const nonce = crypto.randomBytes(12).toString('base64');
    res.status(url ? 200 : 400).set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' })
      .type('html').send(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Entrar na partida · Resenha</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#3D5BFF;color:#111;font:16px/1.5 system-ui,sans-serif}main{max-width:420px;padding:26px 28px;margin:16px;background:#fff;border:3px solid #111;border-radius:16px;box-shadow:6px 6px 0 #111}h1{font-size:24px;font-weight:900;margin:0 0 10px;text-transform:uppercase;letter-spacing:.5px}p{margin:0 0 16px}a.b{display:block;text-align:center;padding:12px;border:3px solid #111;border-radius:10px;background:#FF2E88;color:#fff;font-weight:900;text-decoration:none;box-shadow:3px 3px 0 #111}a.b:active{transform:translate(2px,2px);box-shadow:1px 1px 0 #111}small{display:block;margin-top:14px;color:#555}</style>
<main>${url ? `<h1>Abrindo a Steam…</h1><p>Se o navegador perguntar, permita abrir a Steam. Ela abre o jogo e entra na partida do seu amigo.</p><a class="b" href="${url}">Abrir a Steam</a><small>Precisa ter o jogo na sua conta. Se a partida for só para amigos, vocês precisam ser amigos na Steam. Depois pode fechar esta aba.</small>`
  : '<h1>Link inválido</h1><p>Volte ao Resenha e clique em "Entrar na partida" de novo.</p>'}</main>${url ? `<script nonce="${nonce}">location.href=${JSON.stringify(url)}</script>` : ''}</html>`);
  });
  return { accountPub, accountOf, resolveLocalGame, saveGameIcon, localNames };
}
