// Entrar com Discord e Google (OAuth 2.0; no Google, OpenID Connect). Só identidade: Discord com o escopo "identify" e
// Google com "openid profile", sem e-mail. No banco fica só provedor + ID da pessoa no provedor (user_identities); o nome
// e a foto do provedor só preenchem o cadastro (a foto vira um arquivo nosso, como um avatar enviado).
//
// Credenciais (criadas pelo dono da instalação no Discord e no Google; nunca no código): variáveis DISCORD_CLIENT_ID,
// DISCORD_CLIENT_SECRET, GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET, ou o arquivo <pasta de dados>/oauth.json
// { "discord": { "client_id": "…", "client_secret": "…" }, "google": { … } } (relido a cada minuto). Provedor sem as duas:
// o botão nem aparece. URL de retorno: <endereço oficial>/api/oauth/<discord|google>/callback.
//
// Fluxos (cada um vale TTL, uma vez só; ficam na memória: o servidor reiniciou no meio, a pessoa tenta de novo):
//   POST /api/oauth/:p/start     {client, tab}        -> { id, poll, url }   entrar ou criar conta (sem login)
//   POST /api/oauth/:p/start-me  {mode, client, tab, password} -> { id, poll, url }   logado: vincular (link) ou confirmar (reauth)
//   GET  /api/oauth/:p/callback?code&state                                   volta do provedor
//   GET  /api/oauth/poll/:id     (X-OAuth-Poll)       -> { state: 'pending' } | resultado
//   POST /api/oauth/signup       {id, username, display_name, code, avatar} (X-OAuth-Poll) -> { token, recovery_codes }
//   GET  /api/me/identities                          -> { has_password, providers, identities }
//   POST /api/me/identities/:p/unlink {password}
// Resultado: { kind: 'login', token } | { kind: 'signup', suggest } | { kind: 'linked' } | { kind: 'reauth' } |
//   { kind: 'error', error }.
//
// Segurança:
// - state = id aleatório (192 bits) do fluxo; Google com PKCE (S256; o verificador fica no servidor). O Discord recebe o
//   segredo do app no servidor (cliente confidencial), sem PKCE.
// - Navegador (client 'web'): o início grava um cookie HttpOnly (SameSite=Lax) e a volta só vale com ele: quem manda o
//   link do provedor para outra pessoa não recebe a conta dela.
// - App de PC e Android (client 'app'): o login acontece no navegador do sistema (o Google recusa WebView e o Electron), e o
//   app busca o resultado com o segredo `poll`, que só ele tem (fora da URL). Antes de ir ao provedor, o navegador mostra
//   "Entrar no Resenha em <aparelho>?" (GET/POST /api/oauth/go/:id, com cookie SameSite=Strict contra envio de outro
//   site): quem recebe um link desses de outra pessoa vê para onde vai a conta antes de continuar. O "Continuar" grava o
//   cookie lc_oauth (como no navegador) e a volta só vale com ele: quem confirma a ida e manda o link do provedor para
//   outra pessoa não recebe a sessão dela.
// - Vincular só logado (start-me com a sessão) e com a senha (body.password) ou, sem senha, depois de confirmar pelo
//   provedor (server/reauth.js); nunca pelo e-mail. Um Discord/Google só pode estar numa conta; uma conta tem
//   no máximo um de cada. Desvincular pede a senha (ou, sem senha, confirmar pelo provedor: server/reauth.js) e nunca tira
//   o último jeito de entrar.
// - Cadastro pelo provedor passa pelas mesmas regras do cadastro com senha: convite (server/signup.js), limites por IP,
//   nome de usuário válido e livre; conta suspensa não entra.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { deviceName } from './qrlogin.js';
import { markReauth, hasPassword, ownerOk, ownerError } from './reauth.js';
import { pwMatches } from './accounts.js';
import { createRecoveryCodes } from './recovery.js';
import { uxSignup } from './ux.js';

const TTL = 10 * 60e3;
const rand = (n = 24) => crypto.randomBytes(n).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('base64url');
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); };
const cookieOf = (req, name) => { for (const c of String(req.headers.cookie || '').split(';')) { const [k, ...v] = c.trim().split('='); if (k === name) return v.join('='); } return ''; };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const PROVIDERS = {
  discord: {
    name: 'Discord', scope: 'identify', pkce: false, env: 'DISCORD',
    urls: { auth: 'https://discord.com/oauth2/authorize', token: 'https://discord.com/api/oauth2/token', me: 'https://discord.com/api/users/@me', revoke: 'https://discord.com/api/oauth2/token/revoke' },
    profile: (j) => ({ subject: j.id, username: j.username, name: j.global_name || j.username, avatar: j.id && j.avatar ? `https://cdn.discordapp.com/avatars/${j.id}/${j.avatar}.png?size=256` : null }),
  },
  google: {
    name: 'Google', scope: 'openid profile', pkce: true, env: 'GOOGLE', extra: { prompt: 'select_account' },
    urls: { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', me: 'https://openidconnect.googleapis.com/v1/userinfo' },
    profile: (j) => ({ subject: j.sub, username: null, name: j.name || j.given_name || '', avatar: j.picture || null }),
  },
};
const AVATAR_HOST = /^(cdn\.discordapp\.com|lh\d+\.googleusercontent\.com)$/;
const AVATAR_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };

// nome de usuário a partir do provedor: sem acento, minúsculo, espaços viram ponto; ocupado ganha um número
export function suggestUsername(raw, taken) {
  const s = String(raw || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, '.')
    .replace(/[^\p{L}\p{N}_.-]/gu, '').replace(/^[._-]+|[._-]+$/g, '').slice(0, 28);
  if (s.length < 2 || /^bot_music_/.test(s)) return '';
  if (!taken(s)) return s;
  for (let i = 2; i < 100; i++) if (!taken(s + i)) return s + i;
  return '';
}

export function mountOAuth(app, d) {
  const { auth, wrap, wrapA, bad, get, all, run, newId, clean, site, signup, ipLimited, waitRes, createSession, endSession, banned, joinGuild, COLORS, pickAvatar, dataDir, uploadDir, env = process.env } = d;
  run(`CREATE TABLE IF NOT EXISTS user_identities(provider TEXT NOT NULL, subject TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER, PRIMARY KEY(provider, subject))`);
  run('CREATE INDEX IF NOT EXISTS idx_identities_user ON user_identities(user_id)');
  const TEST = env.OAUTH_TEST_BASE ? String(env.OAUTH_TEST_BASE).replace(/\/+$/, '') : ''; // só os testes (scripts/oauth-test.mjs)
  const urls = (p) => (TEST ? { auth: `${TEST}/${p}/authorize`, token: `${TEST}/${p}/token`, me: `${TEST}/${p}/me` } : PROVIDERS[p].urls);

  // credenciais: variáveis ou <dados>/oauth.json, relidas a cada minuto (dá para pôr sem reiniciar)
  let credCache = null, credAt = 0;
  const creds = (p) => {
    if (!credCache || Date.now() - credAt > 60e3) {
      let file = {}; try { file = JSON.parse(fs.readFileSync(path.join(dataDir, 'oauth.json'), 'utf8')) || {}; } catch { /* sem o arquivo */ }
      credCache = {}; credAt = Date.now();
      for (const [k, v] of Object.entries(PROVIDERS)) {
        const id = String(env[`${v.env}_CLIENT_ID`] || file[k]?.client_id || '').trim(), secret = String(env[`${v.env}_CLIENT_SECRET`] || file[k]?.client_secret || '').trim();
        if (id && secret) credCache[k] = { id, secret };
      }
    }
    return credCache[p] || null;
  };
  const available = () => Object.keys(PROVIDERS).filter(creds).map(id => ({ id, name: PROVIDERS[id].name }));
  const pub = (req) => (site.publicUrl() || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');

  const flows = new Map(); // id -> fluxo
  const sweep = () => { const t = Date.now(); for (const [k, f] of flows) if (t > f.expires) flows.delete(k); };
  const authUrl = (f) => {
    const P = PROVIDERS[f.p], q = new URLSearchParams({ client_id: creds(f.p).id, redirect_uri: f.redirect, response_type: 'code', scope: P.scope, state: f.id, ...(P.extra || {}) });
    if (P.pkce) { q.set('code_challenge', crypto.createHash('sha256').update(f.verifier).digest('base64url')); q.set('code_challenge_method', 'S256'); }
    return `${urls(f.p).auth}?${q}`;
  };

  function start(req, res, mode, uid) {
    const p = req.params.p;
    if (!PROVIDERS[p] || !creds(p)) return bad(res, 'Esse jeito de entrar não está ligado neste servidor.', 404);
    { const w = ipLimited(req, 'oauth', 30, 60e3); if (w) return waitRes(res, w); }
    // vincular pede a senha (ou, sem senha, ter confirmado pelo provedor há pouco): quem só pegou a sessão não põe o
    // próprio Discord/Google na conta para depois "confirmar" com ele, criar senha, excluir ou desvincular o do dono
    if (mode === 'link') { const u = get('SELECT * FROM users WHERE id=?', uid); if (!ownerOk(u, req, pwMatches)) return bad(res, ownerError(u), 403); }
    sweep();
    const client = req.body?.client === 'app' ? 'app' : 'web', base = pub(req);
    // no navegador, o retorno do provedor vai para o endereço oficial; o cookie da ida tem de estar lá (VPN/rede de casa: não)
    if (client === 'web' && site.publicUrl()) {
      const from = String(req.get('origin') || '').replace(/\/+$/, '') || `${req.protocol}://${req.get('host')}`;
      if (from !== base) return bad(res, `Para entrar com ${PROVIDERS[p].name}, abra o Resenha pelo endereço ${base}.`, 409);
    }
    const id = rand(), poll = rand(), now = Date.now();
    const f = { id, p, mode, uid: uid || null, sess: req.tokenHash || null, client, tab: !!req.body?.tab, pollHash: sha(poll), verifier: PROVIDERS[p].pkce ? rand(32) : null,
      agent: deviceName(req.headers['user-agent']), rawAgent: clean(req.headers['user-agent'], 200), redirect: `${base}/api/oauth/${p}/callback`, created: now, expires: now + TTL, step: 'new', result: null };
    flows.set(id, f);
    res.set('Cache-Control', 'no-store');
    if (client === 'web') {
      const c = rand(); f.cookie = sha(c);
      res.append('Set-Cookie', `lc_oauth=${c}; Path=/api/oauth; Max-Age=${TTL / 1e3}; HttpOnly; SameSite=Lax${base.startsWith('https:') ? '; Secure' : ''}`);
      return res.json({ id, poll, url: authUrl(f) });
    }
    res.json({ id, poll, url: `${base}/api/oauth/go/${id}` });
  }
  app.post('/api/oauth/:p/start', wrap((req, res) => start(req, res, 'login', null)));
  app.post('/api/oauth/:p/start-me', auth, wrap((req, res) => start(req, res, req.body?.mode === 'reauth' ? 'reauth' : 'link', req.uid)));

  // página simples do servidor (fora da interface): confirmar a ida (app) e o "pronto"
  const page = (res, title, body, { status = 200, script = '' } = {}) => {
    const nonce = rand(12);
    res.status(status).set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'`, 'Referrer-Policy': 'no-referrer' })
      .type('html').send(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Resenha</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#1e1f22;color:#dbdee1;font:16px/1.5 system-ui,sans-serif}main{max-width:420px;padding:28px;margin:16px;background:#2b2d31;border-radius:12px}h1{font-size:20px;color:#fff;margin:0 0 12px}p{margin:0 0 16px}button{width:100%;padding:12px;border:0;border-radius:6px;background:#5865f2;color:#fff;font:600 16px system-ui;cursor:pointer}small{color:#949ba4}</style>
<main><h1>${esc(title)}</h1>${body}</main>${script ? `<script nonce="${nonce}">${script}</script>` : ''}</html>`);
  };

  // app de PC / Android: o navegador do sistema abre aqui; a pessoa confirma e segue para o provedor
  app.get('/api/oauth/go/:id', (req, res) => {
    const f = flows.get(req.params.id);
    if (!f || f.client !== 'app' || f.step !== 'new' || Date.now() > f.expires) return page(res, 'Link expirado', '<p>Volte ao app Resenha e toque no botão de novo.</p>', { status: 410 });
    const c = rand(); f.goCookie = sha(c);
    res.append('Set-Cookie', `lc_oago=${c}; Path=/api/oauth/go; Max-Age=${TTL / 1e3}; HttpOnly; SameSite=Strict${f.redirect.startsWith('https:') ? '; Secure' : ''}`);
    const what = f.mode === 'link' ? `Vincular o ${PROVIDERS[f.p].name} à sua conta` : f.mode === 'reauth' ? `Confirmar com o ${PROVIDERS[f.p].name}` : `Entrar com o ${PROVIDERS[f.p].name}`;
    page(res, what, `<p>no Resenha em <b>${esc(f.agent)}</b>.</p><p><small>Só continue se foi você que tocou no botão agora, no app. Quem continuar daqui entrega a conta para esse aparelho.</small></p>
<form method="post" action="/api/oauth/go/${esc(f.id)}"><button type="submit">Continuar no ${esc(PROVIDERS[f.p].name)}</button></form>`);
  });
  app.post('/api/oauth/go/:id', (req, res) => {
    const f = flows.get(req.params.id);
    if (!f || f.client !== 'app' || f.step !== 'new' || Date.now() > f.expires) return page(res, 'Link expirado', '<p>Volte ao app Resenha e toque no botão de novo.</p>', { status: 410 });
    if (!f.goCookie || !same(sha(cookieOf(req, 'lc_oago')), f.goCookie)) return page(res, 'Confirme de novo', '<p>Abra o link que o app mostrou e toque em Continuar.</p>', { status: 403 });
    // o navegador que confirmou recebe o cookie da volta: quem confirma e manda o link do provedor para outra pessoa não
    // recebe a conta dela (a volta no navegador da vítima não tem o cookie)
    const c = rand(); f.cookie = sha(c); f.step = 'sent';
    res.append('Set-Cookie', `lc_oauth=${c}; Path=/api/oauth; Max-Age=${TTL / 1e3}; HttpOnly; SameSite=Lax${f.redirect.startsWith('https:') ? '; Secure' : ''}`);
    res.set('Cache-Control', 'no-store').redirect(303, authUrl(f));
  });

  // troca o código pelo perfil (sem guardar o token do provedor)
  async function profileOf(f, code) {
    const P = PROVIDERS[f.p], c = creds(f.p);
    if (!c) throw new Error('provedor desligado');
    const body = new URLSearchParams({ client_id: c.id, client_secret: c.secret, grant_type: 'authorization_code', code, redirect_uri: f.redirect, ...(f.verifier ? { code_verifier: f.verifier } : {}) });
    const t = await fetch(urls(f.p).token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body, signal: AbortSignal.timeout(10e3) });
    const tj = await t.json().catch(() => ({}));
    if (!t.ok || !tj.access_token) throw new Error(`token ${t.status}`);
    const m = await fetch(urls(f.p).me, { headers: { Authorization: `Bearer ${tj.access_token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(10e3) });
    const mj = await m.json().catch(() => ({}));
    if (P.urls.revoke && !TEST) fetch(P.urls.revoke, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, token: tj.access_token }), signal: AbortSignal.timeout(10e3) }).catch(() => { });
    if (!m.ok) throw new Error(`perfil ${m.status}`);
    const prof = P.profile(mj);
    if (!prof.subject || !/^[\w.-]{1,128}$/.test(String(prof.subject))) throw new Error('perfil sem id');
    return { ...prof, subject: String(prof.subject) };
  }

  const identity = (p, subject) => get('SELECT user_id FROM user_identities WHERE provider=? AND subject=?', p, subject);
  const taken = (n) => !!get('SELECT 1 x FROM users WHERE username=?', n);
  function resolve(f, prof) {
    const P = PROVIDERS[f.p], has = identity(f.p, prof.subject);
    if (f.mode === 'login') {
      if (has) {
        if (banned?.has(has.user_id)) return { kind: 'error', error: 'Esta conta foi suspensa pelo administrador' };
        return { kind: 'login', token: createSession(has.user_id, f.rawAgent) };
      }
      f.pending = { subject: prof.subject, name: clean(prof.name, 32), avatar: prof.avatar || null };
      return { kind: 'signup', suggest: { provider: f.p, username: suggestUsername(prof.username || prof.name, taken), display_name: f.pending.name, avatar: !!prof.avatar } };
    }
    if (!f.uid || !get('SELECT 1 x FROM users WHERE id=?', f.uid)) return { kind: 'error', error: 'Sua sessão terminou. Entre de novo e tente outra vez.' };
    if (f.mode === 'reauth') {
      if (has?.user_id !== f.uid) return { kind: 'error', error: `Use o ${P.name} que está vinculado a esta conta.` };
      markReauth(f.sess); return { kind: 'reauth', provider: f.p };
    }
    if (has) return has.user_id === f.uid ? { kind: 'linked', provider: f.p } : { kind: 'error', error: `Este ${P.name} já está ligado a outra conta do Resenha.` };
    if (get('SELECT 1 x FROM user_identities WHERE user_id=? AND provider=?', f.uid, f.p)) return { kind: 'error', error: `Sua conta já tem um ${P.name} vinculado. Desvincule antes de trocar.` };
    run('INSERT INTO user_identities(provider,subject,user_id,created_at) VALUES(?,?,?,?)', f.p, prof.subject, f.uid, Date.now());
    return { kind: 'linked', provider: f.p };
  }

  app.get('/api/oauth/:p/callback', wrapA(async (req, res) => {
    const f = flows.get(String(req.query.state || ''));
    const fail = (msg, status = 400) => page(res, 'Não deu certo', `<p>${esc(msg)}</p><p><small>Volte ao Resenha e tente de novo.</small></p>`, { status });
    if (!f || f.p !== req.params.p || Date.now() > f.expires || f.step === 'done') return fail('Este pedido expirou ou já foi usado.', 410);
    // navegador e app: a volta só vale no navegador que começou (web) ou que confirmou a ida (app), pelo cookie lc_oauth
    if (f.step !== (f.client === 'web' ? 'new' : 'sent') || !f.cookie || !same(sha(cookieOf(req, 'lc_oauth')), f.cookie)) return fail('Este pedido não começou neste navegador.', 403);
    f.step = 'done'; // uma volta só
    res.append('Set-Cookie', 'lc_oauth=; Path=/api/oauth; Max-Age=0; HttpOnly; SameSite=Lax');
    if (req.query.error || !req.query.code) f.result = { kind: 'error', error: req.query.error === 'access_denied' ? `Você cancelou no ${PROVIDERS[f.p].name}.` : `O ${PROVIDERS[f.p].name} não confirmou a entrada.` };
    else {
      try {
        const prof = await profileOf(f, String(req.query.code));
        if (!flows.has(f.id)) return fail('O pedido foi cancelado no app.', 410); // desistiu enquanto o provedor respondia: nenhuma sessão
        f.result = resolve(f, prof);
      }
      catch (e) { console.error('[oauth]', f.p, e.message); f.result = { kind: 'error', error: `Não deu para falar com o ${PROVIDERS[f.p].name} agora. Tente de novo.` }; }
    }
    f.expires = Math.max(f.expires, Date.now() + TTL); // tempo para o cadastro
    if (f.client === 'web' && f.tab) return res.set('Cache-Control', 'no-store').redirect(303, `/?oauth=${encodeURIComponent(f.id)}`);
    const ok = f.result.kind !== 'error';
    if (f.client === 'web') return page(res, ok ? 'Pronto!' : 'Não deu certo', `<p>${ok ? 'Pode fechar esta janela e voltar ao Resenha.' : esc(f.result.error)}</p>`, { script: 'setTimeout(function(){try{window.close()}catch(e){}},400)' });
    page(res, ok ? 'Pronto!' : 'Não deu certo', `<p>${ok ? 'Feche esta aba e volte para o app Resenha.' : esc(f.result.error)}</p>`);
  }));

  const pollFlow = (req) => { const f = flows.get(String(req.params.id || req.body?.id || '')); return f && same(sha(req.get('x-oauth-poll') || ''), f.pollHash) && Date.now() <= f.expires ? f : null; };
  app.get('/api/oauth/poll/:id', wrap((req, res) => {
    res.set('Cache-Control', 'no-store');
    const f = pollFlow(req); if (!f) return bad(res, 'Pedido expirado. Tente de novo.', 410);
    if (!f.result) return res.json({ state: 'pending' });
    if (f.result.kind !== 'signup') flows.delete(f.id); // a chave da sessão sai uma vez só
    res.json({ state: 'done', ...f.result });
  }));

  // quem pediu desistiu (cancelou ou fechou o app): o pedido morre, terminar no navegador não cria sessão e a que já tinha
  // sido criada sem ninguém buscar é encerrada
  app.delete('/api/oauth/poll/:id', wrap((req, res) => {
    res.set('Cache-Control', 'no-store');
    const f = pollFlow(req); if (!f) return bad(res, 'Pedido expirado. Tente de novo.', 410);
    flows.delete(f.id);
    if (f.result?.kind === 'login') endSession(f.result.token);
    res.json({});
  }));

  // foto do provedor vira um arquivo nosso (só dos endereços de foto do Discord e do Google; sem seguir redirecionamento)
  async function saveAvatar(url) {
    let u; try { u = new URL(url); } catch { return null; }
    if (!(TEST ? u.origin === new URL(TEST).origin : u.protocol === 'https:' && AVATAR_HOST.test(u.hostname))) return null;
    const r = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(8e3) }).catch(() => null);
    const ext = r?.ok && AVATAR_TYPES[String(r.headers.get('content-type') || '').split(';')[0].trim()];
    if (!ext) return null;
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length < 32 || buf.length > 2 * 1024 * 1024) return null;
    const fname = crypto.randomBytes(12).toString('hex') + ext;
    fs.writeFileSync(path.join(uploadDir, fname), buf);
    return `/files/${fname}/avatar${ext}`;
  }

  app.post('/api/oauth/signup', wrapA(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const f = pollFlow(req); if (!f?.pending) return bad(res, 'Pedido expirado. Toque no botão do Discord ou do Google de novo.', 410);
    { const w = ipLimited(req, 'regtry', 30, 600e3); if (w) return waitRes(res, w); }
    { const why = signup.gate(req.body?.code); if (why) return bad(res, why, 403); }
    const username = clean(req.body?.username, 32);
    if (!/^[\p{L}\p{N}_.-]{2,32}$/u.test(username)) return bad(res, 'Nome de usuário inválido (2-32 caracteres: letras, números, _ . -)');
    if (taken(username) || /^bot_music_/i.test(username)) return bad(res, 'Esse nome de usuário já existe. Escolha outro.', 409);
    if (identity(f.p, f.pending.subject)) { flows.delete(f.id); return bad(res, `Este ${PROVIDERS[f.p].name} já tem conta. Entre com ele.`, 409); }
    if (ipLimited(req, 'reg', 20, 3600e3)) return bad(res, 'Muitas contas criadas daqui. Tente mais tarde.', 429);
    const avatar = (req.body?.avatar !== false && f.pending.avatar && await saveAvatar(f.pending.avatar).catch(() => null)) || pickAvatar();
    if (!flows.has(f.id) || taken(username)) return bad(res, 'Esse nome de usuário já existe. Escolha outro.', 409); // outro pedido no meio da foto
    const id = newId(), inv = signup.use(req.body?.code, id);
    if (!inv.ok) return bad(res, 'Código de convite inválido, expirado ou já usado', 403);
    flows.delete(f.id);
    // sem senha (pass_hash vazio: nenhuma senha confere, server/reauth.js); dá para criar uma depois em Minha conta
    run('INSERT INTO users(id,username,display_name,pass_hash,salt,color,avatar,created_at) VALUES(?,?,?,?,?,?,?,?)',
      id, username, clean(req.body?.display_name, 32) || f.pending.name || username, '', '', COLORS[Math.floor(Math.random() * COLORS.length)], avatar, Date.now());
    run('INSERT INTO user_identities(provider,subject,user_id,created_at) VALUES(?,?,?,?)', f.p, f.pending.subject, id, Date.now());
    if (inv.guild_id) try { joinGuild(inv.guild_id, id); } catch { /* servidor apagado no meio: a conta fica criada */ }
    const token = createSession(id, f.rawAgent);
    uxSignup(id);
    res.json({ token, recovery_codes: createRecoveryCodes(run, id), ...(inv.guild_id ? { guild_id: inv.guild_id } : {}) });
  }));

  app.get('/api/me/identities', auth, wrap((req, res) => {
    const u = get('SELECT pass_hash FROM users WHERE id=?', req.uid);
    res.json({ has_password: hasPassword(u), providers: available(), identities: all('SELECT provider, created_at FROM user_identities WHERE user_id=? ORDER BY created_at', req.uid) });
  }));
  app.post('/api/me/identities/:p/unlink', auth, wrap((req, res) => {
    const u = get('SELECT * FROM users WHERE id=?', req.uid), p = req.params.p;
    if (!PROVIDERS[p]) return bad(res, 'Provedor desconhecido', 404);
    if (!ownerOk(u, req, pwMatches)) return bad(res, ownerError(u), 403);
    if (!get('SELECT 1 x FROM user_identities WHERE user_id=? AND provider=?', req.uid, p)) return bad(res, 'Não está vinculado', 404);
    const others = get('SELECT COUNT(*) n FROM user_identities WHERE user_id=? AND provider<>?', req.uid, p)?.n || 0;
    if (!hasPassword(u) && !others) return bad(res, 'Crie uma senha antes de desvincular: senão você fica sem como entrar.', 409);
    run('DELETE FROM user_identities WHERE user_id=? AND provider=?', req.uid, p);
    res.json({});
  }));
  return { available };
}
