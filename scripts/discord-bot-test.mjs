// Migração do Discord pelo robô oficial (server/discordbot.js) contra um Discord de mentira: autorização com estado,
// código trocado (o servidor do Discord vem da resposta), emojis, figurinhas (Lottie fica de fora), ícone, banner, mapa
// de cargos pelo nome, o robô saindo do servidor do Discord, e quem chega trazendo os cargos (sem os de moderação).
// Uso: node scripts/discord-bot-test.mjs
// tempo-ci: 15
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };

// Discord de mentira
const DG = '111222333', log = [];
const fake = express(); fake.use(express.urlencoded({ extended: false }));
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const botOk = (req, res, next) => (req.get('authorization') === 'Bot bt-segredo' ? next() : res.status(401).json({}));
fake.post('/api/oauth2/token', (req, res) => { log.push('token:' + req.body.code); if (req.body.client_secret !== 'cs-segredo') return res.status(401).json({}); res.json(req.body.code === 'bot-ok' ? { access_token: 'a', guild: { id: DG } } : req.body.code === 'user-ok' ? { access_token: 'utok' } : {}); });
fake.post('/api/oauth2/token/revoke', (req, res) => { log.push('revoke'); res.json({}); });
fake.get(`/api/guilds/${DG}`, botOk, (req, res) => res.json({ id: DG, name: 'Clã do Teste', icon: 'abc', banner: 'a_def' }));
fake.get(`/api/guilds/${DG}/emojis`, botOk, (req, res) => res.json([{ id: '501', name: 'kek' }, { id: '502', name: 'pog', animated: true }]));
fake.get(`/api/guilds/${DG}/stickers`, botOk, (req, res) => res.json([{ id: '601', name: 'gg', format_type: 1 }, { id: '602', name: 'lot', format_type: 3 }]));
fake.get(`/api/guilds/${DG}/roles`, botOk, (req, res) => res.json([{ id: DG, name: '@everyone' }, { id: '701', name: 'Veterano' }, { id: '702', name: 'Mod' }, { id: '703', name: 'Robô', managed: true }]));
fake.delete(`/api/users/@me/guilds/${DG}`, botOk, (req, res) => { log.push('saiu'); res.status(204).end(); });
fake.get(`/api/users/@me/guilds/${DG}/member`, (req, res) => (req.get('authorization') === 'Bearer utok' ? res.json({ roles: ['701', '702'] }) : res.status(401).json({})));
fake.get(/^\/cdn\/.+/, (req, res) => { log.push('cdn:' + req.path); res.type(/\.gif$/.test(req.path) ? 'image/gif' : 'image/png').send(png); });
const fsrv = fake.listen(0), F = `http://127.0.0.1:${fsrv.address().port}`;

const BASE = await ownServer('discordbot', 3396, 41396, { DISCOVER_OFF: '1', PUBLIC_URL: 'http://localhost:3396', DISCORD_API: F + '/api', DISCORD_CDN: F + '/cdn', DISCORD_AUTHORIZE: F + '/authorize', DISCORD_CLIENT_ID: '999', DISCORD_CLIENT_SECRET: 'cs-segredo', DISCORD_BOT_TOKEN: 'bt-segredo' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ s: r.status, d: await r.json().catch(() => ({})) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.d.token, 'PATCH', '/me', {}); return { tok: r.d.token, id: me.d.id }; };
const page = (p) => fetch(BASE + p, { redirect: 'manual' }).then(async r => ({ s: r.status, t: await r.text() }));
const dono = await reg('dono'), bia = await reg('bia');
const gid = (await call(dono.tok, 'POST', '/guilds', { name: 'Turma' })).d.id;
const db = new DatabaseSync('./.testdata-discordbot/resenha.db');
db.prepare('INSERT INTO roles(id,guild_id,name,color,perms,position) VALUES(?,?,?,?,?,?)').run('8801', gid, 'veterano', '#ff0000', 0, 1);
db.prepare('INSERT INTO roles(id,guild_id,name,color,perms,position) VALUES(?,?,?,?,?,?)').run('8802', gid, 'Mod', '#00ff00', 256, 2);

ok((await call(dono.tok, 'GET', '/discord-bot/status')).d.on === true, 'robô ligado com as três credenciais');
ok((await call(bia.tok, 'POST', `/guilds/${gid}/discord-bot/start`)).s === 403, 'quem não administra o servidor não começa');
let r = await call(dono.tok, 'POST', `/guilds/${gid}/discord-bot/start`);
const u = new URL(r.d.url), state = u.searchParams.get('state');
ok(u.origin === F && u.searchParams.get('scope') === 'bot' && u.searchParams.get('permissions') === '0' && u.searchParams.get('redirect_uri') === 'http://localhost:3396/api/discord-bot/callback' && state, 'autorização do Discord: escopo bot, sem permissão, volta para o callback', r.d.url);
ok(/Link vencido/.test((await page('/api/discord-bot/callback?code=bot-ok&state=inventado')).t), 'estado inventado: recusado');
const cb = await page(`/api/discord-bot/callback?code=bot-ok&state=${state}&guild_id=999999`);
ok(cb.s === 200 && /Pronto!/.test(cb.t), 'callback: trazido', cb.t.slice(0, 300));
r = await call(dono.tok, 'GET', `/guilds/${gid}/discord-bot/result`);
ok(r.d.emojis === 2 && r.d.stickers === 1 && r.d.icon && r.d.banner && r.d.roles === 2 && r.d.skipped.some(s => /Lottie/.test(s)), 'resultado: 2 emojis, 1 figurinha (a Lottie fica de fora), ícone, banner e 2 cargos ligados', r.d);
ok(log.includes('saiu') && log.includes('cdn:/cdn/emojis/502.gif') && log.includes(`cdn:/cdn/icons/${DG}/abc.png`) && log.includes(`cdn:/cdn/banners/${DG}/a_def.gif`), 'o robô sai do servidor do Discord; emoji animado e banner animado como GIF', log);
const em = db.prepare('SELECT name, url FROM emojis WHERE guild_id=? ORDER BY name').all(gid);
ok(em.map(e => e.name).join() === 'fig_gg,kek,pog' && em.every(e => /^\/files\/[0-9a-f]{24}\.(png|gif)\/discord\./.test(e.url)), 'emojis e figurinha salvos como arquivos daqui', em);
const g = db.prepare('SELECT icon, banner FROM guilds WHERE id=?').get(gid);
ok(/^\/files\//.test(g.icon) && /^\/files\//.test(g.banner), 'ícone e banner salvos');
ok(/Link vencido/.test((await page(`/api/discord-bot/callback?code=bot-ok&state=${state}`)).t), 'o mesmo estado não vale duas vezes');

// quem chega traz os cargos (o de moderação fica para o dono dar)
const inv = (await call(dono.tok, 'POST', `/guilds/${gid}/invites`, { new: true, max_age: 0 })).d.code;
await call(bia.tok, 'POST', `/invites/${inv}`);
ok((await call(bia.tok, 'GET', `/guilds/${gid}/discord-roles`)).d.on === true, 'servidor ligado ao Discord: oferece trazer os cargos');
r = await call(bia.tok, 'POST', `/guilds/${gid}/discord-roles/start`);
const s2 = new URL(r.d.url).searchParams;
ok(s2.get('scope') === 'identify guilds.members.read' && s2.get('redirect_uri') === 'http://localhost:3396/api/discord-bot/cargos', 'autorização de quem chega: só identidade e cargos');
const cg = await page(`/api/discord-bot/cargos?code=user-ok&state=${s2.get('state')}`);
const mine = db.prepare('SELECT role_id FROM member_roles WHERE guild_id=? AND user_id=?').all(gid, bia.id).map(x => x.role_id);
ok(/Cargos trazidos/.test(cg.t) && mine.join() === '8801' && /moderação ficam para o dono/.test(cg.t), 'bia ganha Veterano; Mod (moderação) fica para o dono', { mine, t: cg.t.slice(0, 300) });
await new Promise(r => setTimeout(r, 400));
ok(log.includes('revoke'), 'o acesso da pessoa ao Discord é devolvido na hora');
ok(!/segredo/.test(cb.t + cg.t), 'nada das credenciais nas páginas');

db.close(); fsrv.close();
console.log(fails ? `\n${fails} falha(s)` : '\ndiscord-bot: tudo ok');
process.exit(fails ? 1 : 0);
