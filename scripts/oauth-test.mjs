// Entrar com Discord e Google (server/oauth.js, server/reauth.js), só servidor, com o provedor de mentira de
// scripts/oauth-mock.mjs:
//  - credenciais por variável (Discord) e pelo arquivo <dados>/oauth.json (Google); o server-info lista os dois;
//  - escopos sem e-mail (Discord "identify", Google "openid profile"), state, PKCE S256 no Google;
//  - navegador: a volta só vale no navegador que começou (cookie); uma volta só; segredo do poll errado não vê nada;
//  - cadastro: nome sugerido, nome ocupado/inválido, convite, foto só de endereço permitido; no banco só provedor + ID
//    (o e-mail que o provedor mandou não fica em lugar nenhum); conta sem senha não entra por senha;
//  - entrar de novo; vincular só logado (e os conflitos); confirmar quem é (reauth) vale só nesta sessão;
//  - desvincular não tira o último jeito de entrar; criar senha; suspensa não entra; excluir apaga os vínculos;
//  - app (PC/Android): página de confirmação com cookie, sem ela não vai ao provedor; resultado pelo poll;
//  - endereço oficial: começar de outra origem no navegador é recusado; provedor desconhecido 404; cancelar no provedor.
// Uso: node scripts/oauth-test.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
import { oauthMock } from './oauth-mock.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };

const CREDS = { discord: { id: 'disc-id', secret: 'disc-secret' }, google: { id: 'goog-id.apps', secret: 'goog-secret' } };
const PORT = 3566, MOCK = await oauthMock(3567, CREDS), DIR = './.testdata-oauthx';
fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(DIR, { recursive: true });
fs.writeFileSync(`${DIR}/oauth.json`, JSON.stringify({ google: { client_id: CREDS.google.id, client_secret: CREDS.google.secret } }));
const BASE = await ownServer('oauth', PORT, 41866, { DATA_DIR: DIR, TRUST_PROXY_FROM: '127.0.0.1,::1', OAUTH_TEST_BASE: MOCK.base, PUBLIC_URL: `http://localhost:${PORT}`,
  DISCORD_CLIENT_ID: CREDS.discord.id, DISCORD_CLIENT_SECRET: CREDS.discord.secret, GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' });

// quem é o dono da sessão (o app recebe o próprio usuário pelo WebSocket; aqui lemos do banco)
const meOf = (tok) => { const db = new DatabaseSync(`${DIR}/resenha.db`, { readOnly: true }); try { return db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?').get(crypto.createHash('sha256').update(String(tok)).digest('hex')) || {}; } finally { db.close(); } };
let ipN = 10; const ip = () => `198.51.100.${ipN++}`;
const call = async (m, p, body, tok, extra = {}) => {
  const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip(), ...(tok ? { authorization: 'Bearer ' + tok } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, j: await r.json().catch(() => ({})), r };
};
const poll = (f, secret = f.poll) => call('GET', `/oauth/poll/${f.id}`, null, null, { 'x-oauth-poll': secret });
// navegador: começa (cookie), vai ao provedor (volta com o código) e volta ao Resenha com o cookie
async function web(p, profile, { tok, mode, tab = false, cookie: useCookie = true, body = {} } = {}) {
  const st = await call('POST', `/oauth/${p}/${tok ? 'start-me' : 'start'}`, { ...body, client: 'web', tab, mode }, tok);
  if (st.s !== 200) return { st };
  const cookie = (st.r.headers.getSetCookie?.() || []).find(c => c.startsWith('lc_oauth='));
  MOCK.next = profile;
  const back = (await fetch(st.j.url, { redirect: 'manual' })).headers.get('location');
  const cb = await fetch(back, { redirect: 'manual', headers: useCookie && cookie ? { cookie: cookie.split(';')[0] } : {} });
  const res = await poll(st.j);
  return { st, f: st.j, cookie, back, cb, res: res.j, rs: res.s, auth: MOCK.auths.at(-1) };
}

const DISC = { id: '80351110224678912', username: 'zeca_gamer', global_name: 'Zé Carlos', avatar: 'a_1269e74af4df7417b13759eae50c83dc', email: 'ze.segredo@exemplo.com' };
const GOO = { sub: '110169484474386276334', name: 'Bia Souza', picture: `${MOCK.base}/avatar.png`, email: 'bia.segredo@exemplo.com' };

// administradora (primeira conta, com senha) e alguém com o nome que o Discord vai sugerir
const admin = await call('POST', '/register', { username: 'ana', password: 'senha-boa-123' });
await call('POST', '/register', { username: 'zeca_gamer', password: 'senha-boa-123' });
const info = (await call('GET', '/server-info')).j;
ok(JSON.stringify(info.oauth) === JSON.stringify([{ id: 'discord', name: 'Discord' }, { id: 'google', name: 'Google' }]), 'server-info: Discord (variável) e Google (oauth.json) ligados', info.oauth);
ok((await call('POST', '/oauth/apple/start', { client: 'web' })).s === 404, 'provedor desconhecido: 404');

// ---- Discord, cadastro pelo navegador ----
let w = await web('discord', DISC, { cookie: false });
ok(w.cb.status === 403, 'volta sem o cookie de quem começou: recusa (link do provedor mandado para outra pessoa)', w.cb.status);
ok(w.res.state === 'pending', 'e o fluxo continua esperando', w.res);
w = await web('discord', DISC);
const a = new URLSearchParams(w.st.j.url.split('?')[1]);
ok(a.get('scope') === 'identify' && a.get('state') === w.f.id && a.get('client_id') === 'disc-id' && !a.get('code_challenge') && a.get('redirect_uri') === `${BASE}/api/oauth/discord/callback`, 'Discord: escopo só "identify", state = id do fluxo, URL de retorno oficial', Object.fromEntries(a));
ok(/HttpOnly/.test(w.cookie) && /SameSite=Lax/.test(w.cookie) && /Path=\/api\/oauth/.test(w.cookie), 'cookie da ida: HttpOnly, SameSite=Lax, só em /api/oauth', w.cookie);
ok(w.cb.status === 200 && /Pronto/.test(await w.cb.text()), 'volta com o cookie: página "Pronto!"', w.cb.status);
ok(w.res.state === 'done' && w.res.kind === 'signup' && w.res.suggest.username === 'zeca_gamer2' && w.res.suggest.display_name === 'Zé Carlos' && w.res.suggest.avatar === true, 'resultado: cadastro, nome sugerido (ocupado ganha número) e nome de exibição do Discord', w.res);
ok((await fetch(w.back, { redirect: 'manual', headers: { cookie: w.cookie.split(';')[0] } })).status === 410, 'a mesma volta não vale de novo');
ok((await poll(w.f, 'segredo-errado')).s === 410, 'poll com segredo errado: nada');
const su = (body, f = w.f) => call('POST', '/oauth/signup', { id: f.id, ...body }, null, { 'x-oauth-poll': f.poll });
ok((await su({ username: 'zeca_gamer' })).s === 409, 'cadastro com nome ocupado: 409 (escolhe outro)');
ok((await su({ username: 'a b' })).s === 400, 'nome inválido: 400');
ok((await call('POST', '/oauth/signup', { id: w.f.id, username: 'zeca' }, null, { 'x-oauth-poll': 'x' })).s === 410, 'cadastro sem o segredo do poll: recusa');
let r = await su({ username: 'zeca', display_name: 'Zé', avatar: true });
const zeTok = r.j.token;
ok(r.s === 200 && zeTok && r.j.recovery_codes?.length === 8, 'cadastro: entra e recebe os 8 códigos de recuperação', r.j);
let me = meOf(zeTok);
ok(me.username === 'zeca' && me.display_name === 'Zé' && !/discordapp/.test(me.avatar || ''), 'conta criada; foto de endereço não permitido não é baixada (fica um avatar padrão)', me);
ok((await poll(w.f)).s === 410, 'o fluxo acabou depois do cadastro');
ok((await call('POST', '/login', { username: 'zeca', password: '' })).s === 401 && (await call('POST', '/login', { username: 'zeca', password: 'x' })).s === 401, 'conta sem senha não entra por senha');
let ids = (await call('GET', '/me/identities', null, zeTok)).j;
ok(ids.has_password === false && ids.identities.length === 1 && ids.identities[0].provider === 'discord' && !('subject' in ids.identities[0]), 'Minha conta: sem senha, Discord vinculado (o ID do provedor não vai para a tela)', ids);

// ---- entrar de novo ----
w = await web('discord', DISC);
ok(w.res.kind === 'login' && w.res.token && meOf(w.res.token).username === 'zeca', 'Discord de novo: entra na mesma conta');
const zeTok2 = w.res.token;
ok((await poll(w.f)).s === 410, 'a chave da sessão sai uma vez só');

// ---- Google: PKCE, foto ----
w = await web('google', GOO);
const g = new URLSearchParams(w.st.j.url.split('?')[1]);
ok(g.get('scope') === 'openid profile' && g.get('code_challenge_method') === 'S256' && /^[\w-]{43}$/.test(g.get('code_challenge') || '') && g.get('prompt') === 'select_account', 'Google: escopo "openid profile" (sem e-mail), PKCE S256 e escolher a conta', Object.fromEntries(g));
ok(w.res.kind === 'signup' && w.res.suggest.username === 'bia.souza', 'Google: troca com o verificador do PKCE e sugere bia.souza', w.res);
r = await su({ username: 'bia.souza', avatar: true }, w.f);
const biaTok = r.j.token; me = meOf(biaTok);
ok(r.s === 200 && /^\/files\/[0-9a-f]{24}\.png\/avatar\.png$/.test(me.avatar || ''), 'foto do Google baixada e guardada como arquivo do Resenha', me.avatar);
ok((await fetch(BASE + me.avatar)).status === 200, 'e a foto abre');

// ---- só provedor + ID no banco ----
{
  const db = new DatabaseSync(`${DIR}/resenha.db`, { readOnly: true });
  const cols = db.prepare('PRAGMA table_info(user_identities)').all().map(c => c.name).join(',');
  ok(cols === 'provider,subject,user_id,created_at', 'tabela de vínculos: só provedor, ID, conta e data', cols);
  const rows = db.prepare('SELECT provider, subject FROM user_identities ORDER BY provider').all();
  ok(rows.length === 2 && rows[0].subject === DISC.id && rows[1].subject === GOO.sub, 'vínculos gravados', rows);
  db.close();
  const raw = ['resenha.db', 'resenha.db-wal'].map(f => { try { return fs.readFileSync(`${DIR}/${f}`).toString('latin1'); } catch { return ''; } }).join('');
  ok(!raw.includes('segredo@exemplo.com') && !raw.includes('ze.segredo') && !raw.includes('bia.segredo'), 'o e-mail que o provedor mandou não está no banco');
}

// ---- vincular (logado), conflitos ----
const anaTok = admin.j.token;
ok((await call('POST', '/oauth/google/start-me', { client: 'web', mode: 'link' })).s === 401, 'vincular sem estar logado: 401');
const ANA_PW = { password: 'senha-boa-123' };
for (const client of ['web', 'app']) {
  ok((await call('POST', '/oauth/google/start-me', { client, mode: 'link' }, anaTok)).s === 403, `vincular (${client}) só com a sessão, sem a senha: recusa`);
  ok((await call('POST', '/oauth/google/start-me', { client, mode: 'link', password: 'errada' }, anaTok)).s === 403, `vincular (${client}) com a senha errada: recusa`);
}
w = await web('discord', DISC, { tok: anaTok, mode: 'link', body: ANA_PW });
ok(w.res.kind === 'error' && /outra conta/.test(w.res.error), 'Discord de outra conta: não vincula', w.res);
const GOO_ANA = { sub: '200000000000000000001', name: 'Ana', picture: null };
w = await web('google', GOO_ANA, { tok: anaTok, mode: 'link', body: ANA_PW });
ok(w.res.kind === 'linked', 'Ana vincula o Google dela (com a senha)', w.res);
w = await web('google', { sub: '200000000000000000002', name: 'Ana 2' }, { tok: anaTok, mode: 'link', body: ANA_PW });
ok(w.res.kind === 'error' && /já tem um Google/.test(w.res.error), 'um Google por conta', w.res);
ids = (await call('GET', '/me/identities', null, anaTok)).j;
ok(ids.has_password === true && ids.identities.map(x => x.provider).join() === 'google', 'Ana: com senha e Google vinculado', ids);
w = await web('google', GOO_ANA);
ok(w.res.kind === 'login' && meOf(w.res.token).username === 'ana', 'entrar com o Google vinculado leva à conta da Ana');

// ---- confirmar quem é (conta sem senha) ----
ok((await call('POST', '/me/username', { username: 'zeca2' }, zeTok)).s === 403, 'sem senha e sem confirmar: trocar o nome recusa');
ok((await call('POST', '/me/recovery-codes', {}, zeTok)).s === 403, 'nem gerar códigos novos');
// quem só pegou a sessão de uma conta sem senha não vincula o próprio Google (para depois "confirmar" com ele e criar
// senha, excluir ou desvincular o Discord do dono)
for (const client of ['web', 'app']) ok((await call('POST', '/oauth/google/start-me', { client, mode: 'link' }, zeTok)).s === 403, `sem senha e sem confirmar: vincular (${client}) recusa`);
ok((await call('GET', '/me/identities', null, zeTok)).j.identities.length === 1, 'e nada foi vinculado');
w = await web('discord', { ...DISC, id: '999' }, { tok: zeTok, mode: 'reauth' });
ok(w.res.kind === 'error' && /vinculado a esta conta/.test(w.res.error), 'confirmar com outro Discord: recusa', w.res);
ok((await call('POST', '/me/username', { username: 'zeca2' }, zeTok)).s === 403, 'e continua sem poder');
w = await web('discord', DISC, { tok: zeTok, mode: 'reauth' });
ok(w.res.kind === 'reauth', 'confirmar com o Discord certo', w.res);
r = await call('POST', '/me/username', { username: 'zeca2' }, zeTok);
ok(r.s === 200, 'agora troca o nome', r.j);
ok((await call('POST', '/me/username', { username: 'zeca3' }, zeTok2)).s === 403, 'a confirmação vale só na sessão que confirmou (o outro aparelho não)');
r = await call('POST', '/me/identities/discord/unlink', {}, zeTok);
ok(r.s === 409, 'desvincular o único jeito de entrar: recusa (cria uma senha antes)', r.j);
ok((await call('POST', '/me/recovery-codes', {}, zeTok)).s === 200, 'gerar códigos novos depois de confirmar');
r = await call('POST', '/me/password', { new: 'senha-nova-zeca-1' }, zeTok);
ok(r.s === 200, 'cria a primeira senha (depois de confirmar)', r.j);
ok((await call('POST', '/login', { username: 'zeca2', password: 'senha-nova-zeca-1' })).s === 200, 'e entra com ela');
ok((await call('POST', '/me/identities/discord/unlink', { password: 'errada' }, zeTok)).s === 403, 'com senha: desvincular pede a senha certa');
ok((await call('POST', '/me/identities/discord/unlink', { password: 'senha-nova-zeca-1' }, zeTok)).s === 200, 'desvincula com a senha');
w = await web('discord', DISC);
ok(w.res.kind === 'signup', 'Discord desvinculado: entrar com ele vira cadastro novo', w.res);

// ---- suspensa não entra ----
const biaId = meOf(biaTok).id;
ok((await call('POST', `/admin/users/${biaId}/ban`, { reason: 'teste' }, anaTok)).s === 200, 'administradora suspende a Bia');
w = await web('google', GOO);
ok(w.res.kind === 'error' && /suspensa/.test(w.res.error), 'conta suspensa não entra pelo Google', w.res);
await call('POST', `/admin/users/${biaId}/unban`, {}, anaTok);

// ---- convite ----
await call('POST', '/admin/signup/mode', { mode: 'invite' }, anaTok);
const NOVO = { id: '424242', username: 'novato', global_name: 'Novato' };
w = await web('discord', NOVO);
ok((await su({ username: 'novato' }, w.f)).s === 403, 'só com convite: cadastro pelo Discord sem código recusa');
const code = (await call('POST', '/admin/signup/codes', { max_uses: 1, days: 1 }, anaTok)).j.code;
r = await su({ username: 'novato', code }, w.f);
ok(r.s === 200 && r.j.token, 'com o código: cria', r.j);
await call('POST', '/admin/signup/mode', { mode: 'open' }, anaTok);

// ---- excluir apaga os vínculos ----
w = await web('discord', NOVO, { tok: r.j.token, mode: 'reauth' });
w = await web('google', { sub: '300000000000000000001', name: 'Novato' }, { tok: r.j.token, mode: 'link' });
ok(w.res.kind === 'linked', 'conta sem senha vincula o Google depois de confirmar pelo Discord', w.res);
ok((await call('POST', '/me/delete', { username: 'novato' }, r.j.token)).s === 200, 'conta sem senha exclui depois de confirmar (e digitar o nome)');
w = await web('discord', NOVO);
ok(w.res.kind === 'signup', 'e o Discord dela fica livre (cadastro novo)', w.res);

// ---- cancelar no provedor ----
w = await web('discord', 'deny');
ok(w.res.kind === 'error' && /cancelou/.test(w.res.error), 'cancelou no Discord: avisa', w.res);

// ---- endereço oficial ----
r = await call('POST', '/oauth/discord/start', { client: 'web' }, null, { origin: 'http://192.168.0.10:3000' });
ok(r.s === 409 && /abra o Resenha pelo endereço/.test(r.j.error), 'navegador fora do endereço oficial: pede para abrir pelo oficial', r);

// ---- app (PC/Android): confirmação no navegador do sistema ----
let st = await call('POST', '/oauth/google/start', { client: 'app' }, null, { origin: 'http://192.168.0.10:3000' });
ok(st.s === 200 && st.j.url === `${BASE}/api/oauth/go/${st.j.id}` && !(st.r.headers.getSetCookie?.() || []).length, 'app: link de confirmação no endereço oficial, sem cookie', st.j);
const n0 = MOCK.auths.length;
ok((await fetch(`${BASE}/api/oauth/google/callback?state=${st.j.id}&code=x`, { redirect: 'manual' })).status === 403, 'app: volta sem passar pela confirmação recusa');
const go = await fetch(st.j.url), goCookie = (go.headers.getSetCookie?.() || []).find(c => c.startsWith('lc_oago='));
const goHtml = await go.text();
ok(go.status === 200 && /Entrar com o Google/.test(goHtml) && /Continuar no Google/.test(goHtml) && /SameSite=Strict/.test(goCookie || ''), 'página "Entrar com o Google" com o aparelho e cookie SameSite=Strict', goCookie);
ok((await fetch(st.j.url, { method: 'POST', redirect: 'manual' })).status === 403, 'Continuar sem o cookie da página: recusa');
const cont = await fetch(st.j.url, { method: 'POST', redirect: 'manual', headers: { cookie: goCookie.split(';')[0] } });
ok(cont.status === 303 && cont.headers.get('location').startsWith(`${MOCK.base}/google/authorize?`), 'Continuar vai ao Google', cont.headers.get('location'));
const oaCookie = (cont.headers.getSetCookie?.() || []).find(c => c.startsWith('lc_oauth='));
ok(/HttpOnly/.test(oaCookie || '') && /SameSite=Lax/.test(oaCookie) && /Path=\/api\/oauth;/.test(oaCookie), 'Continuar grava o cookie da volta (HttpOnly, SameSite=Lax, /api/oauth)', oaCookie);
ok((await fetch(st.j.url)).status === 410, 'a página não abre de novo');
MOCK.next = GOO_ANA;
const back = (await fetch(cont.headers.get('location'), { redirect: 'manual' })).headers.get('location');
// quem confirmou a ida e mandou o link do provedor para outra pessoa: a volta no navegador dela não tem o cookie
ok((await fetch(back, { redirect: 'manual' })).status === 403, 'app: volta sem o cookie do navegador que confirmou recusa (link do provedor mandado para outra pessoa)');
ok((await poll(st.j)).j.state === 'pending', 'e o app de quem mandou não recebe sessão nenhuma');
const done = await fetch(back, { headers: { cookie: oaCookie.split(';')[0] } });
ok(done.status === 200 && /volte para o app/.test(await done.text()), 'volta: "Feche esta aba e volte para o app"');
r = await poll(st.j);
ok(r.j.kind === 'login' && meOf(r.j.token).username === 'ana' && MOCK.auths.length === n0 + 1, 'o app pega a sessão pelo poll', r.j);

// ---- o app desiste no meio (Resenha Next: Cancelar ou fechar) ----
const desiste = (f, secret = f.poll) => call('DELETE', `/oauth/poll/${f.id}`, null, null, { 'x-oauth-poll': secret });
const sessoes = () => { const db = new DatabaseSync(`${DIR}/resenha.db`, { readOnly: true }); try { return db.prepare('SELECT COUNT(*) n FROM sessions').get().n; } finally { db.close(); } };
const ida = async () => { // o app pede e a pessoa confirma no navegador, até a volta do provedor
  const f = (await call('POST', '/oauth/google/start', { client: 'app' }, null, {})).j, g = await fetch(f.url), gc = (g.headers.getSetCookie?.() || []).find(c => c.startsWith('lc_oago='));
  const c = await fetch(f.url, { method: 'POST', redirect: 'manual', headers: { cookie: gc.split(';')[0] } }); MOCK.next = GOO_ANA;
  const volta = (await fetch(c.headers.get('location'), { redirect: 'manual' })).headers.get('location'), ck = (c.headers.getSetCookie?.() || []).find(x => x.startsWith('lc_oauth=')).split(';')[0];
  return { f, termina: () => fetch(volta, { redirect: 'manual', headers: { cookie: ck } }) };
};
const nSes = sessoes();
let d = await ida(); ok((await desiste(d.f, 'x')).s === 410 && (await desiste(d.f)).s === 200, 'app: só quem tem o segredo cancela');
ok((await d.termina()).status === 410 && sessoes() === nSes, 'app: terminar no navegador depois de cancelar não cria sessão');
d = await ida(); ok((await d.termina()).status === 200 && sessoes() === nSes + 1, 'app: terminou antes do cancelamento (sessão criada)');
ok((await desiste(d.f)).s === 200 && sessoes() === nSes && (await poll(d.f)).s === 410, 'e cancelar sem ter buscado encerra essa sessão');

// ---- volta do navegador na mesma aba ----
w = await web('discord', NOVO, { tab: true });
ok(w.cb.status === 303 && w.cb.headers.get('location') === `/?oauth=${w.f.id}`, 'login na mesma aba: volta para /?oauth=<id>', w.cb.headers.get('location'));

console.log(fails ? `\n${fails} FALHA(S)` : '\noauth-test: tudo ok');
process.exit(fails ? 1 : 0);
