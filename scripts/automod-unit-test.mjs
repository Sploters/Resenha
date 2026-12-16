// AutoMod nativo (server/automod.js) sem rede: palavras (acento, número no lugar de letra, letra repetida, curingas),
// links e convites, spam/flood/repetida/menções, exceções por cargo e canal, moderação nunca barrada, ações (advertir e
// castigo), advertências chegando ao castigo, anti-invasão (pausa e libera) e idade mínima da conta.
// Uso: node scripts/automod-unit-test.mjs
// tempo-ci: 2
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { createAutoMod, wordHit, linksOf } from '../server/automod.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };

// palavras e links, isolados
ok(wordHit('que P0RRRA é essa', ['porra']) && wordHit('Você é um IDIÓTA', ['idiota']) && !wordHit('portão aberto', ['porra']), 'palavra: maiúscula, acento, número e letra repetida; outra palavra não');
ok(wordHit('golpeado', ['golpe*']) && wordHit('supergolpe', ['*golpe']) && wordHit('xxgolpexx', ['*golpe*']) && !wordHit('golpeado', ['golpe']), 'curingas: começa, termina, em qualquer parte; sem curinga só a palavra inteira');
ok(wordHit('compre seguidores agora', ['seguidores agora']) && !wordHit('<@123> oi', ['123']), 'frase inteira; menção não conta como texto');
ok(linksOf('veja https://YouTube.com/x e www.site.net e exemplo.com.br/a, mas ok.tchau não').map(l => l.host).join(' ') === 'youtube.com site.net exemplo.com.br', 'links: com e sem https, sem confundir "ok.tchau"', linksOf('veja https://YouTube.com/x e www.site.net e exemplo.com.br/a, mas ok.tchau não'));

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, created_at INTEGER); CREATE TABLE guilds(id TEXT PRIMARY KEY, owner_id TEXT);
  CREATE TABLE members(guild_id TEXT, user_id TEXT, timeout_until INTEGER); CREATE TABLE member_roles(guild_id TEXT, user_id TEXT, role_id TEXT);
  CREATE TABLE invites(code TEXT PRIMARY KEY, guild_id TEXT); CREATE TABLE channels(id TEXT PRIMARY KEY, guild_id TEXT);
  INSERT INTO guilds VALUES ('g1', 'dono'), ('g2', 'x'); INSERT INTO invites VALUES ('meu', 'g1'), ('outro', 'g2');
  INSERT INTO users VALUES ('dono', 0), ('mod', 0), ('ana', 0), ('bia', 0), ('vip', 0);
  INSERT INTO members VALUES ('g1','dono',NULL), ('g1','mod',NULL), ('g1','ana',NULL), ('g1','bia',NULL), ('g1','vip',NULL);
  INSERT INTO member_roles VALUES ('g1', 'vip', '901');`);
const all = (s, ...a) => db.prepare(s).all(...a), get = (s, ...a) => db.prepare(s).get(...a), run = (s, ...a) => db.prepare(s).run(...a);
const P = { ADMIN: 1, MANAGE_GUILD: 2, MANAGE_MESSAGES: 8, MODERATE: 256 };
const perms = { dono: 1, mod: 256 }, rank = { dono: 3, mod: 2 };
let t = 1e12, n = 0; const audits = [], sent = [];
const am = createAutoMod({ db, all, get, run, newId: () => String(++n), can: (g, u, bit) => perms[u] === 1 || ((perms[u] || 0) & bit) !== 0, P, now: () => t,
  dispatch: (to, ev, d) => sent.push({ to, ev, d }), guildMemberIds: () => ['dono', 'mod', 'ana', 'bia', 'vip'], memberObj: (g, u) => ({ user_id: u }),
  audit: (g, actor, action, target, details) => audits.push({ actor, action, target, details }), currentVoice: () => null, leaveVoice: () => { }, siteHost: () => 'resenha.io' });
const ch = { id: 'c1', guild_id: 'g1', name: 'geral', parent_id: 'cat' }, memes = { id: '702', guild_id: 'g1', name: 'memes', parent_id: null };
const chk = (...a) => { t += 2e3; return am.check(...a); };
const tout = (u) => (get('SELECT timeout_until t FROM members WHERE guild_id=? AND user_id=?', 'g1', u)?.t || 0) > t;

// rotas (só a configuração, pelo express)
const app = express(); app.use(express.json());
am.mount(app, { auth: (req, res, next) => { req.uid = req.get('x-uid'); next(); }, wrap: (fn) => (req, res) => fn(req, res), bad: (res, m, s = 400) => res.status(s).json({ error: m }), outranks: (g, a, b) => a !== b && (rank[a] || 0) > (rank[b] || 0), ABOVE: 'acima', clean: (s, m) => String(s ?? '').trim().slice(0, m) });
const srv = app.listen(0), base = `http://127.0.0.1:${srv.address().port}/api`;
const call = (uid, m, p, b) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', 'x-uid': uid }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ s: r.status, d: await r.json() }));

ok(am.check(ch, 'ana', 'porra') === null, 'desligado por padrão: nada é barrado');
ok((await call('ana', 'PATCH', '/guilds/g1/automod', { words: { on: true } })).s === 403 && (await call('mod', 'PATCH', '/guilds/g1/automod', { words: { on: true } })).s === 403, 'só quem gerencia o servidor muda as regras');
ok((await call('mod', 'GET', '/guilds/g1/automod')).s === 200 && (await call('ana', 'GET', '/guilds/g1/automod')).s === 403, 'moderação vê; membro comum não');
let r = await call('dono', 'PATCH', '/guilds/g1/automod', { words: { on: true, list: 'porra\ngolpe*\n', action: 'warn', roles: ['901'], channels: ['702'] }, links: { on: true, mode: 'invites' }, spam: { on: true, msgs: 4, secs: 5, dupes: 3, mentions: 3, action: 'timeout' }, timeout: 5, warn: { limit: 2, timeout: 60 } });
ok(r.s === 200 && r.d.settings.words.list.join() === 'porra,golpe*' && r.d.settings.spam.msgs === 4 && r.d.settings.timeout === 5 && audits.at(-1).action === 'automod_settings', 'dono salva as regras (lista limpa, registro na auditoria)', r.d);
ok((await call('dono', 'PATCH', '/guilds/g1/automod', { spam: { msgs: 999, action: 'banir' } })).d.settings.spam.msgs === 4 && am.settings('g1').spam.action === 'timeout', 'valor fora das opções é ignorado');

// palavras
let x = am.check(ch, 'ana', 'que p0rra');
ok(x?.rule === 'words' && /palavra bloqueada/.test(x.error) && audits.some(a => a.action === 'automod_words' && a.target === 'ana' && a.actor === null), 'palavra barrada e registrada sem pessoa (AutoMod)', x);
ok(sent.some(s => s.ev === 'MOD_WARNING' && s.to[0] === 'ana' && s.d.auto && s.d.count === 1), 'ação "advertir": a pessoa recebe a advertência');
ok(am.check(ch, 'ana', 'porra de novo')?.rule === 'words' && get('SELECT COUNT(*) n FROM warnings WHERE user_id=?', 'ana').n === 1, 'tentativa logo em seguida: barrada sem advertir de novo');
ok(am.check(memes, 'ana', 'porra') === null && am.check(ch, 'vip', 'porra') === null, 'exceções: canal liberado e cargo liberado');
ok(am.check({ ...ch, id: 'c3', parent_id: '702' }, 'ana', 'porra') === null, 'canal dentro de categoria liberada também fica de fora');
ok(am.check(ch, 'mod', 'porra') === null && am.check(ch, 'dono', 'porra') === null, 'dono e moderação nunca são barrados');
ok(am.check(ch, 'ana', 'porra', { e2ee: true }) === null && am.check({ id: 'd1', guild_id: null }, 'ana', 'porra') === null, 'conversa protegida e DM ficam de fora');
t += 31e3; am.check(ch, 'ana', 'golpeado');
ok(tout('ana') && audits.some(a => a.action === 'member_timeout' && /AutoMod: 2 advertências/.test(a.details)), '2ª advertência em 30 dias: castigo automático', audits.at(-1));
ok(am.check(ch, 'ana', 'texto ok', { edit: true }) === null, 'texto normal passa');

// links e convites (2 s entre as mensagens: o flood não entra no meio)
ok(chk(ch, 'bia', 'entra lá https://discord.gg/abc')?.rule === 'invites' && chk(ch, 'bia', 'https://resenha.io/invite/outro')?.rule === 'invites', 'convite do Discord e de outro servidor do Resenha: barrados');
ok(chk(ch, 'bia', 'https://resenha.io/invite/meu') === null && chk(ch, 'bia', 'olha youtube.com/watch') === null, 'convite deste servidor e link comum passam (modo só convites)');
await call('dono', 'PATCH', '/guilds/g1/automod', { links: { mode: 'all', allow: 'https://www.youtube.com/\ntwitch.tv' } });
ok(chk(ch, 'bia', 'olha m.youtube.com/x') === null && chk(ch, 'bia', 'clips.twitch.tv/a') === null && chk(ch, 'bia', 'https://resenha.io/x') === null, 'modo todos: sites liberados, subdomínios e o próprio site passam');
ok(chk(ch, 'bia', 'baixa em mega.nz/x ou bit.ly/y')?.rule === 'links', 'modo todos: outro link barrado');
ok(chk(ch, 'bia', 'link editado bit.ly/z', { edit: true })?.rule === 'links', 'edição também passa pelo filtro');

// spam: flood, repetida e menções
t += 600e3;
ok(am.check(ch, 'bia', '<@1> <@2> <@3> <@4> oi')?.rule === 'mentions', 'menções demais numa mensagem');
t += 31e3; run('UPDATE members SET timeout_until=NULL WHERE user_id=?', 'bia');
for (const m of ['oi', 'kkk', 'kkk', 'kkk']) ok(am.check(ch, 'bia', m) === null, `"${m}" passa (risada repetida não conta)`);
x = am.check(ch, 'bia', 'mais uma');
ok(x?.rule === 'flood' && tout('bia'), 'a 5ª em 5 s é flood: barrada e castigo', x);
t += 60e3;
ok(am.check(ch, 'vip', 'compre agora no meu site') === null && (t += 2e3, am.check(ch, 'vip', 'compre agora no meu site')) === null && (t += 2e3, am.check(ch, 'vip', 'compre agora no meu site'))?.rule === 'dupes', 'a mesma mensagem 3x em 1 min é barrada (o cargo liberado só vale nas palavras)');
ok(am.check(ch, 'vip', 'compre agora', { edit: true }) === null, 'edição não conta como spam');

// advertência manual
ok((await call('ana', 'POST', '/guilds/g1/members/bia/warnings', { reason: 'x' })).s === 403, 'membro comum não adverte');
ok((await call('mod', 'POST', '/guilds/g1/members/dono/warnings', { reason: 'x' })).s === 403 && (await call('mod', 'POST', '/guilds/g1/members/bia/warnings', {})).s === 400, 'não adverte quem está acima; motivo obrigatório');
r = await call('mod', 'POST', '/guilds/g1/members/vip/warnings', { reason: 'ofensa no #geral' });
const wl = await call('mod', 'GET', '/guilds/g1/members/vip/warnings');
ok(r.d.count === 1 && wl.d.warnings[0].reason === 'ofensa no #geral' && wl.d.warnings[0].by_id === 'mod' && wl.d.limit === 2, 'moderação adverte e vê a lista', wl.d);
ok((await call('mod', 'DELETE', `/guilds/g1/warnings/${wl.d.warnings[0].id}`)).s === 200 && !(await call('mod', 'GET', '/guilds/g1/members/vip/warnings')).d.warnings.length, 'retirar advertência');

// anti-invasão
await call('dono', 'PATCH', '/guilds/g1/automod', { raid: { on: true, joins: 5, mins: 1, pause: 10, minAge: 24 } });
run("INSERT INTO users VALUES ('novo', ?)", t - 3600e3);
ok(/mais de 1 dia/.test(am.joinCheck('g1', 'novo') || '') && am.joinCheck('g1', 'ana') === null, 'conta com menos de 1 dia não entra; conta antiga entra');
for (let i = 0; i < 4; i++) { t += 5e3; am.onJoin('g1'); }
ok(am.joinCheck('g1', 'ana') === null, '4 entradas em 1 min: segue aberto');
t += 5e3; am.onJoin('g1');
ok(/pausou/.test(am.joinCheck('g1', 'ana') || '') && sent.some(s => s.ev === 'AUTOMOD_RAID' && s.to.includes('mod') && !s.to.includes('ana')) && audits.some(a => a.action === 'automod_raid'), '5ª entrada: entradas pausadas, moderação avisada');
ok((await call('ana', 'POST', '/guilds/g1/automod/unpause')).s === 403 && (await call('mod', 'POST', '/guilds/g1/automod/unpause')).s === 200 && am.joinCheck('g1', 'ana') === null, 'moderação libera antes');
t += 3600e3; for (let i = 0; i < 5; i++) am.onJoin('g1');
t += 11 * 60e3;
ok(am.joinCheck('g1', 'ana') === null, 'a pausa acaba sozinha');

srv.close();
console.log(fails ? `\n${fails} falha(s)` : '\nautomod: tudo ok');
process.exit(fails ? 1 : 0);
