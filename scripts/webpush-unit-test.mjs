// Web Push (server/webpush.js) sem rede: chaves VAPID guardadas e reaproveitadas, mensagem cifrada que o aparelho abre
// (RFC 8291), assinatura VAPID válida, só serviços de push conhecidos, assinatura vencida (410) sai, rotas de
// ativar/desligar e o server/push.js mandando pelo Web Push com os mesmos interruptores do ntfy.
// Uso: node scripts/webpush-unit-test.mjs
// tempo-ci: 2
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { createWebPush, encrypt, okEndpoint, loadVapid, MAX_SUBS } from '../server/webpush.js';
import { createPush } from '../server/push.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// o aparelho: chaves dele e a leitura da mensagem cifrada
const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
const auth = crypto.randomBytes(16), p256dh = ua.getPublicKey().toString('base64url'), authS = auth.toString('base64url');
function decrypt(buf) {
  const salt = buf.subarray(0, 16), rs = buf.readUInt32BE(16), n = buf[20], as = buf.subarray(21, 21 + n), ct = buf.subarray(21 + n);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', ua.computeSecret(as), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), as]), 32));
  const k = (info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from(info), len));
  const d = crypto.createDecipheriv('aes-128-gcm', k('Content-Encoding: aes128gcm\0', 16), k('Content-Encoding: nonce\0', 12)); d.setAuthTag(ct.subarray(-16));
  const pt = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]);
  return { rs, n, last: pt[pt.length - 1], text: pt.subarray(0, pt.length - 1).toString() };
}
const x = decrypt(encrypt('olá 🎮', p256dh, authS));
ok(x.text === 'olá 🎮' && x.last === 2 && x.rs === 4096 && x.n === 65, 'a mensagem cifrada abre no aparelho (aes128gcm, registro único)', x);
ok(encrypt('a', p256dh, authS).subarray(0, 16).toString('hex') !== encrypt('a', p256dh, authS).subarray(0, 16).toString('hex'), 'sal novo a cada mensagem');

for (const [u, want] of [['https://web.push.apple.com/QGx', true], ['https://fcm.googleapis.com/fcm/send/x', true], ['https://updates.push.services.mozilla.com/wpush/v2/x', true],
  ['https://wns2-par02p.notify.windows.com/w/?token=x', true], ['http://web.push.apple.com/x', false], ['https://evil.com/x', false], ['https://push.apple.com.evil.com/x', false],
  ['https://127.0.0.1/x', false], ['https://web.push.apple.com:8443/x', false], ['nada', false]]) ok(okEndpoint(u) === want, `endereço ${want ? 'aceito' : 'recusado'}: ${u}`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webpush-'));
const v1 = loadVapid(dir), v2 = loadVapid(dir);
ok(v1.publicKey === v2.publicKey && v1.privateKey === v2.privateKey && fs.existsSync(path.join(dir, 'vapid.json')), 'chaves VAPID geradas uma vez e reaproveitadas');

const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON; CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES (\'u1\'), (\'u2\');');
const all = (s, ...a) => db.prepare(s).all(...a), get = (s, ...a) => db.prepare(s).get(...a), run = (s, ...a) => db.prepare(s).run(...a);
const sent = []; let status = 201;
const wp = createWebPush({ db, all, get, run, dataDir: dir, subject: () => 'https://resenha.test', log: () => { }, fetchFn: async (url, o) => { sent.push({ url, o }); return { status, ok: status < 300 }; } });
ok(wp.publicKey === v1.publicKey, 'usa as chaves guardadas');

// rotas
const app = express(); app.use(express.json());
const wrap = (fn) => (req, res) => fn(req, res), wrapA = (fn) => (req, res) => Promise.resolve(fn(req, res));
wp.mount(app, { auth: (req, res, next) => { req.uid = req.get('x-uid'); next(); }, wrap, wrapA, bad: (res, m) => res.status(400).json({ error: m }) });
const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}/api`;
const call = (uid, m, p, b) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', 'x-uid': uid }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ s: r.status, d: await r.json() }));
const ep = 'https://web.push.apple.com/QGxAbc';
ok((await call('u1', 'GET', '/push/web')).d.key === wp.publicKey, 'GET /push/web devolve a chave pública');
ok((await call('u1', 'POST', '/push/web', { endpoint: 'https://evil.com/x', keys: { p256dh, auth: authS } })).s === 400, 'endereço desconhecido: recusado');
ok((await call('u1', 'POST', '/push/web', { endpoint: ep, keys: { p256dh, auth: 'curta' } })).s === 400, 'chave do aparelho inválida: recusada');
ok((await call('u1', 'POST', '/push/web', { endpoint: ep, keys: { p256dh, auth: authS } })).s === 200 && wp.has('u1') && !wp.has('u2'), 'aparelho ativado para quem pediu');
for (let i = 0; i < MAX_SUBS + 2; i++) { await call('u2', 'POST', '/push/web', { endpoint: ep + 'z' + i, keys: { p256dh, auth: authS } }); await sleep(2); }
ok((await call('u2', 'GET', '/push/web')).d.devices === MAX_SUBS, `no máximo ${MAX_SUBS} aparelhos por pessoa`);
await call('u2', 'POST', '/push/web', { endpoint: ep, keys: { p256dh, auth: authS } });
ok(!wp.has('u1') || get('SELECT user_id FROM web_push_subs WHERE endpoint=?', ep).user_id === 'u2', 'outra conta entrou no aparelho: o aparelho passa a ser dela');
await call('u1', 'POST', '/push/web', { endpoint: ep, keys: { p256dh, auth: authS } });
await call('u2', 'POST', '/push/web/off', { endpoint: ep });
ok(wp.has('u1'), 'desligar só vale para o próprio aparelho da pessoa');

// entrega
sent.length = 0;
ok(await wp.send('u1', { title: 'Ana mencionou você', body: '#geral: bora', url: '/#/g/c', tag: 'mention' }, { ttl: 900 }) === 1, 'entregue (201)');
const r = sent[0], hd = r?.o.headers || {};
ok(r?.url === ep && hd['Content-Encoding'] === 'aes128gcm' && hd.TTL === '900' && hd.Urgency === 'high', 'pedido ao serviço de push com os cabeçalhos certos', hd);
ok(JSON.parse(decrypt(r.o.body).text).title === 'Ana mencionou você', 'o aparelho lê o aviso');
const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(hd.Authorization || '') || [];
const [jh, jp, js] = String(t).split('.'), claims = JSON.parse(Buffer.from(jp || '', 'base64url').toString() || '{}');
const pub = Buffer.from(k || '', 'base64url'), pk = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
ok(k === wp.publicKey && crypto.verify('sha256', Buffer.from(`${jh}.${jp}`), { key: pk, dsaEncoding: 'ieee-p1363' }, Buffer.from(js, 'base64url')), 'assinatura VAPID confere com a chave pública');
ok(claims.aud === 'https://web.push.apple.com' && claims.sub === 'https://resenha.test' && claims.exp > Date.now() / 1000 && claims.exp <= Date.now() / 1000 + 86400, 'JWT: aud, sub e validade', claims);
status = 410; await wp.send('u1', { title: 'x' });
ok(!wp.has('u1'), 'assinatura que acabou (410) sai da lista');
status = 500; await call('u1', 'POST', '/push/web', { endpoint: ep, keys: { p256dh, auth: authS } });
ok(await wp.send('u1', { title: 'x' }) === 0 && wp.has('u1'), 'erro do serviço não apaga a assinatura');
status = 201;

// server/push.js: mesmos interruptores, sem tópico do ntfy
const prefs = { u1: {} }, webCalls = [];
const fakeWeb = { has: (uid) => uid === 'u1', send: async (uid, msg, o) => { webCalls.push({ uid, msg, o }); return 1; } };
const push = createPush({ prefsOf: (u) => prefs[u], isOnline: () => false, web: fakeWeb, log: () => { }, fetchFn: async () => { throw new Error('ntfy não devia ser chamado'); } });
ok(push.has('u1') && !push.has('u2'), 'has(): aparelho com Web Push conta como aviso no celular');
ok(push.send('u1', 'mention', { title: 'm', body: 'b', path: '/channels/g1/c1' }) && webCalls[0]?.msg.url === '/#/g1/c1' && webCalls[0]?.msg.tag === 'mention:/channels/g1/c1', 'menção vai pelo Web Push, com o link e a tag da conversa', webCalls[0]);
ok(push.send('u1', 'voice', { title: 'v', path: '/#/g/c' }) && webCalls[1]?.o.ttl === 900, 'call: some depois de 15 min se não entregar');
prefs.u1 = { pushMentions: false, pushVoice: false };
ok(!push.send('u1', 'mention', { title: 'm' }) && !push.send('u1', 'voice', { title: 'v' }) && webCalls.length === 2, 'interruptores desligados: nada');
ok(!push.send('u2', 'mention', { title: 'm' }), 'sem tópico e sem aparelho: nada');

// aviso em dobro: usando o Resenha no PC agora (ACTIVE), mensagem e menção não vibram o celular junto
{ let using = true; const calls = [], pf = { u1: {} };
  const px = createPush({ prefsOf: (u) => pf[u], isOnline: () => true, inUse: () => using, web: { has: () => true, send: async (uid, msg) => { calls.push(msg.title); return 1; } }, log: () => { }, fetchFn: async () => { throw new Error('ntfy'); } });
  ok(!px.send('u1', 'dm', { title: 'd' }) && !px.send('u1', 'mention', { title: 'm' }) && !calls.length, 'outro aparelho em uso: DM e menção não vão para o celular');
  ok(px.send('u1', 'call', { title: 'c' }) && calls.includes('c'), 'ligação continua tocando no celular');
  using = false; ok(px.send('u1', 'dm', { title: 'd2' }) && calls.includes('d2'), 'parou de mexer no PC: o celular volta a avisar');
  using = true; pf.u1 = { quietElsewhere: false }; ok(px.send('u1', 'dm', { title: 'd3' }) && calls.includes('d3'), '"Silenciar quando estiver em outro aparelho" desligado: avisa nos dois'); }

srv.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(fails ? `\n${fails} falha(s)` : '\nwebpush: tudo ok');
process.exit(fails ? 1 : 0);
