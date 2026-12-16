// Avisos do app Android pelo Firebase (server/fcm.js) sem rede: sem a credencial nada muda; com ela, token de acesso
// assinado pela conta de serviço e reaproveitado, mensagem no formato da API HTTP v1, aparelho que acabou sai da lista,
// arquivo relido quando aparece, rotas de ativar/desligar e o server/push.js mandando pelo app com os mesmos interruptores.
// Uso: node scripts/fcm-unit-test.mjs
// tempo-ci: 2
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { createFcm, loadAccount, FILE, MAX_DEVICES } from '../server/fcm.js';
import { createPush } from '../server/push.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fcm-'));
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const conta = { type: 'service_account', project_id: 'resenha-teste', client_email: 'avisos@resenha-teste.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
ok(loadAccount(dir) === null, 'sem o arquivo: sem credencial');

const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON; CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES (\'u1\'), (\'u2\');');
const all = (s, ...a) => db.prepare(s).all(...a), get = (s, ...a) => db.prepare(s).get(...a), run = (s, ...a) => db.prepare(s).run(...a);
let t = 1e12; const calls = []; let reply = () => ({ status: 200, body: { name: 'projects/x/messages/1' } }); const logs = [];
const fcm = createFcm({ db, all, get, run, dataDir: dir, now: () => t, log: (m) => logs.push(m), fetchFn: async (url, o) => {
  calls.push({ url, o });
  const r = url.startsWith('https://oauth2.googleapis.com/') ? { status: 200, body: { access_token: 'ya29.segredo', expires_in: 3599 } } : reply();
  return { status: r.status, ok: r.status < 300, json: async () => r.body };
} });

// rotas
const app = express(); app.use(express.json());
const wrap = (fn) => (req, res) => fn(req, res), wrapA = (fn) => (req, res) => Promise.resolve(fn(req, res));
fcm.mount(app, { auth: (req, res, next) => { req.uid = req.get('x-uid'); next(); }, wrap, wrapA, bad: (res, m) => res.status(400).json({ error: m }) });
const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}/api`;
const call = (uid, m, p, b) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', 'x-uid': uid }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ s: r.status, d: await r.json() }));
const tok = 'fYk3:APA91b' + 'x'.repeat(140);

ok((await call('u1', 'GET', '/push/app')).d.on === false, 'servidor sem a credencial: o app não oferece o aviso');
ok((await call('u1', 'POST', '/push/app', { token: tok })).s === 400 && !fcm.has('u1'), 'sem a credencial: não registra aparelho');
ok(await fcm.send('u1', { title: 'x' }) === 0 && calls.length === 0, 'sem a credencial: nada sai');

fs.writeFileSync(path.join(dir, FILE), JSON.stringify(conta));
ok((await call('u1', 'GET', '/push/app')).d.on === false, 'o arquivo é conferido no máximo a cada 30 s');
t += 31e3;
ok((await call('u1', 'GET', '/push/app')).d.on === true && logs.some(m => /ligados/.test(m)), 'arquivo apareceu: avisos do app ligados sem reiniciar');
ok((await call('u1', 'POST', '/push/app', { token: 'curto' })).s === 400, 'registro inválido: recusado');
ok((await call('u1', 'POST', '/push/app', { token: tok })).s === 200 && fcm.has('u1') && !fcm.has('u2'), 'aparelho ativado para quem pediu');
for (let i = 0; i < MAX_DEVICES + 2; i++) { t += 1; await call('u2', 'POST', '/push/app', { token: tok + 'z' + i }); }
ok((await call('u2', 'GET', '/push/app')).d.devices === MAX_DEVICES, `no máximo ${MAX_DEVICES} aparelhos por pessoa`);
await call('u2', 'POST', '/push/app/off', { token: tok });
ok(fcm.has('u1'), 'desligar só vale para o próprio aparelho da pessoa');

// entrega
calls.length = 0;
ok(await fcm.send('u1', { title: 'Ana mencionou você', body: '#geral: bora', url: '/#/g/c', tag: 'mention' }, { ttl: 900 }) === 1, 'entregue');
const [tk, ms] = calls;
const form = new URLSearchParams(tk?.o.body || ''), [jh, jp, js] = String(form.get('assertion')).split('.'), claims = JSON.parse(Buffer.from(jp || '', 'base64url').toString() || '{}');
ok(tk?.url === 'https://oauth2.googleapis.com/token' && form.get('grant_type') === 'urn:ietf:params:oauth:grant-type:jwt-bearer', 'pede o token de acesso ao Google');
ok(crypto.verify('sha256', Buffer.from(`${jh}.${jp}`), publicKey, Buffer.from(js || '', 'base64url')) && JSON.parse(Buffer.from(jh, 'base64url')).alg === 'RS256', 'JWT assinado pela conta de serviço (RS256)');
ok(claims.iss === conta.client_email && claims.scope === 'https://www.googleapis.com/auth/firebase.messaging' && claims.aud === 'https://oauth2.googleapis.com/token' && claims.exp - claims.iat === 3600, 'JWT: iss, scope, aud e validade', claims);
const m = JSON.parse(ms?.o.body || '{}').message || {};
ok(ms?.url === 'https://fcm.googleapis.com/v1/projects/resenha-teste/messages:send' && ms.o.headers.Authorization === 'Bearer ya29.segredo', 'manda pela API HTTP v1 do projeto, com o token');
ok(m.token === tok && m.notification?.title === 'Ana mencionou você' && m.data?.url === '/#/g/c' && m.android?.ttl === '900s' && m.android?.priority === 'HIGH' && m.android?.notification?.channel_id === 'avisos' && m.android?.notification?.tag === 'mention', 'mensagem: aparelho, texto, link, validade e canal', m);
calls.length = 0; await fcm.send('u1', { title: 'y' });
ok(calls.length === 1 && !calls[0].url.includes('oauth2'), 'token de acesso reaproveitado');
calls.length = 0; await fcm.send('u1', { title: 'Ana está ligando', tag: 'call' }, { ttl: 120, channel: 'chamadas' });
ok(JSON.parse(calls[0]?.o.body || '{}').message?.android?.notification?.channel_id === 'chamadas', 'ligação vai pelo canal "chamadas" (toque de chamada)');
t += 3600e3; calls.length = 0; await fcm.send('u1', { title: 'y' });
ok(calls.length === 2 && calls[0].url.includes('oauth2'), 'token vencido: pede outro');
ok(!logs.some(m => m.includes('ya29') || m.includes('BEGIN')), 'token e chave fora do log');

reply = () => ({ status: 401, body: {} });
let err = null; await fcm.send('u1', { title: 'z' }, {}, (_, e) => { err = e; });
ok(err?.status === 503 && fcm.has('u1'), '401: a nova tentativa (fila) pede outro token e o aparelho fica', err?.status);
calls.length = 0; reply = () => ({ status: 200, body: {} }); await fcm.retry(tok, { title: 'z' }, {});
ok(calls.length === 2 && calls[0].url.includes('oauth2'), 'nova tentativa com token novo');
reply = () => ({ status: 500, body: {} }); err = null;
ok(await fcm.send('u1', { title: 'z' }, {}, (_, e) => { err = e; }) === 0 && err?.status === 500 && fcm.has('u1'), 'erro do Firebase não apaga o aparelho');
reply = () => ({ status: 404, body: { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } } });
await fcm.send('u1', { title: 'z' });
ok(!fcm.has('u1'), 'aparelho que acabou (UNREGISTERED) sai da lista');

fs.writeFileSync(path.join(dir, FILE), '{"project_id":"x"}'); fs.utimesSync(path.join(dir, FILE), new Date(), new Date(Date.now() + 5000)); t += 31e3;
ok((await call('u2', 'GET', '/push/app')).d.on === false && !fcm.has('u2'), 'arquivo inválido: avisos do app desligados');
fs.writeFileSync(path.join(dir, FILE), JSON.stringify(conta)); fs.utimesSync(path.join(dir, FILE), new Date(), new Date(Date.now() + 9000)); t += 31e3;
ok(fcm.has('u2'), 'arquivo consertado: volta');

// server/push.js: mesmos interruptores, pelo app, e a fila tenta de novo pelo app
const prefs = { u1: {} }, sent = [], retried = [];
const fakeApp = { has: (uid) => uid === 'u1', send: async (uid, msg, o, onFail) => { sent.push({ uid, msg, o }); if (msg.title === 'falha') onFail('tk1', Object.assign(new Error('x'), { status: 503 })); return 1; }, retry: async (tk, msg) => { retried.push({ tk, msg }); } };
let pt = Date.now();
const push = createPush({ prefsOf: (u) => prefs[u], isOnline: () => false, fcm: fakeApp, dataDir: dir, queueEvery: 0, log: () => { }, now: () => pt, fetchFn: async () => { throw new Error('ntfy não devia ser chamado'); } });
ok(push.has('u1') && !push.has('u2'), 'has(): app com o Firebase conta como aviso no celular');
ok(push.send('u1', 'mention', { title: 'm', body: 'b', path: '/channels/g1/c1' }) && sent[0]?.msg.url === '/#/g1/c1' && sent[0]?.msg.tag === 'mention:/channels/g1/c1', 'menção vai pelo app, com o link e a tag da conversa', sent[0]);
prefs.u1 = { pushMentions: false };
ok(!push.send('u1', 'mention', { title: 'm' }) && sent.length === 1, 'interruptor desligado: nada');
prefs.u1 = {};
push.send('u1', 'invite', { title: 'falha' });
await new Promise(r => setTimeout(r, 20));
ok(push.queue.size() === 1 && push.queue.list()[0].via === 'app', 'falhou: entra na fila do app', push.queue.list());
pt += 31e3; push.queue.tick(); await new Promise(r => setTimeout(r, 20));
ok(retried[0]?.tk === 'tk1' && retried[0].msg.title === 'falha' && push.queue.size() === 0, 'a fila tenta de novo pelo app, só aquele aparelho', retried);
push.queue.stop();
srv.close();
console.log(fails ? `\n${fails} falha(s)` : '\nfcm: tudo ok');
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
process.exit(fails ? 1 : 0);
