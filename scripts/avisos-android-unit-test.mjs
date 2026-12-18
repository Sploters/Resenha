// Avisos do app Android de ponta a ponta no servidor, sem rede: aparelho registrado pela rota, e DM, menção, resposta,
// ligação e evento saindo pelo Firebase (server/pushalerts.js → server/push.js → server/fcm.js) com o app fechado
// (pessoa offline) e em segundo plano (app conectado, olhando outra tela). Confere prioridade alta, canal, validade, link
// do toque (abre a conversa certa: public/pwa.js appPushTaps), tag por conversa (um aviso não some no lugar do de outra
// conversa) e os interruptores. No fim, confere no código do app o canal, a permissão do Android 13+ e a bateria.
// Uso: node scripts/avisos-android-unit-test.mjs
// tempo-ci: 2
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { DatabaseSync } from 'node:sqlite';
import { createFcm, FILE } from '../server/fcm.js';
import { createPush } from '../server/push.js';
import { createPushAlerts } from '../server/pushalerts.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const tick = () => new Promise(r => setTimeout(r, 30));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avisos-'));
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
fs.writeFileSync(path.join(dir, FILE), JSON.stringify({ type: 'service_account', project_id: 'resenha-teste', client_email: 'a@resenha-teste.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }));

const db = new DatabaseSync(':memory:');
db.exec(`PRAGMA foreign_keys = ON; CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES ('u1'), ('u2');
  CREATE TABLE guilds(id TEXT PRIMARY KEY, name TEXT); INSERT INTO guilds VALUES ('g1', 'Turma');
  CREATE TABLE channels(id TEXT PRIMARY KEY, name TEXT); INSERT INTO channels VALUES ('c1', 'geral');
  CREATE TABLE members(guild_id TEXT, user_id TEXT); INSERT INTO members VALUES ('g1', 'u1'), ('g1', 'u2');
  CREATE TABLE dm_participants(channel_id TEXT, user_id TEXT); INSERT INTO dm_participants VALUES ('d1', 'u1'), ('d1', 'u2'), ('d2', 'u1'), ('d2', 'u2');`);
const all = (s, ...a) => db.prepare(s).all(...a), get = (s, ...a) => db.prepare(s).get(...a), run = (s, ...a) => db.prepare(s).run(...a);
let t = 1e12; const out = [];
const logs = [];
const fcm = createFcm({ db, all, get, run, dataDir: dir, now: () => t, log: (l) => logs.push(String(l)), fetchFn: async (url, o) => {
  if (url.startsWith('https://oauth2.googleapis.com/')) return { status: 200, ok: true, json: async () => ({ access_token: 'ya29.x', expires_in: 3599 }) };
  out.push(JSON.parse(o.body).message); return { status: 200, ok: true, json: async () => ({ name: 'projects/x/messages/1' }) };
} });

// registro do aparelho (public/avisosapp.js manda o registro do Firebase para POST /api/push/app)
const app = express(); app.use(express.json());
fcm.mount(app, { auth: (req, res, next) => { req.uid = req.get('x-uid'); next(); }, wrap: (fn) => (req, res) => fn(req, res), wrapA: (fn) => (req, res) => Promise.resolve(fn(req, res)), bad: (res, m) => res.status(400).json({ error: m }) });
const srv = app.listen(0), base = `http://127.0.0.1:${srv.address().port}/api`;
const tok = 'fYk3:APA91b' + 'y'.repeat(140);
const reg = await fetch(base + '/push/app', { method: 'POST', headers: { 'content-type': 'application/json', 'x-uid': 'u2' }, body: JSON.stringify({ token: tok }) });
ok(reg.status === 200 && fcm.has('u2') && !fcm.has('u1'), 'registro do aparelho: a pessoa passa a receber pelo app');
// o app conta onde o registro parou (sem o registro do aparelho no log), no máximo 5 por pessoa por dia
for (let i = 0; i < 7; i++) await fetch(base + '/push/app/diag', { method: 'POST', headers: { 'content-type': 'application/json', 'x-uid': 'u1' }, body: JSON.stringify({ etapa: 'registro', erro: 'falhou ' + tok }) });
const diags = logs.filter(l => l.includes('registro do aparelho parou'));
ok(diags.length === 5 && diags[0].includes('"registro"') && !diags.some(l => l.includes(tok.slice(0, 40))), 'app conta onde o registro parou, sem o registro do aparelho e com limite', diags);
srv.close();

const prefs = { u1: {}, u2: {} }; let online = false;
const push = createPush({ prefsOf: (u) => prefs[u], isOnline: () => online, fcm, dataDir: dir, queueEvery: 0, log: () => { }, now: () => t, fetchFn: async () => { throw new Error('ntfy não devia ser chamado'); } });
const alerts = createPushAlerts({ push, prefsOf: (u) => prefs[u], all, get, userPub: (id) => ({ display_name: id === 'u1' ? 'Ana' : 'Bia' }),
  looking: () => false, lookingGuild: () => false, inCall: () => null, canJoin: () => true, presenceVisible: () => true, isInvisible: () => false, now: () => t });
const ev = { id: 'e1', guild_id: 'g1', title: 'Ranked', channel_id: 'vc1', announce_id: 'c1' };
const tapHash = (m) => { try { return new URL(m?.data?.url || '/', 'https://resenha.io').hash; } catch { return ''; } }; // o que public/pwa.js abre no toque

const cases = [
  ['DM', () => alerts.onDm({ author_id: 'u1', content: 'bora jogar?' }, { id: 'd1', guild_id: null }), { hash: '#/@me/d1', channel: 'avisos', ttl: '86400s', title: 'Ana' }],
  ['menção', () => alerts.onMention({ author_id: 'u1', content: '<@u2> vem' }, { id: 'c1', guild_id: 'g1', name: 'geral' }, ['u2']), { hash: '#/g1/c1', channel: 'avisos', ttl: '86400s', title: 'Ana mencionou você' }],
  ['resposta', () => alerts.onMention({ author_id: 'u1', content: 'concordo' }, { id: 'c1', guild_id: 'g1', name: 'geral' }, ['u2']), { hash: '#/g1/c1', channel: 'avisos', ttl: '86400s', title: 'Ana mencionou você' }],
  ['ligação', () => alerts.onVoiceJoin({ id: 'd1', guild_id: null }, 'u1', 0), { hash: '#/@me/d1', channel: 'chamadas', ttl: '120s', title: 'Ana está ligando' }],
  ['evento', () => alerts.onEvent(['u2'], ev, 'soon'), { hash: '#/g1/vc1', channel: 'avisos', ttl: '7200s', title: 'Começa em 30 min: Ranked' }],
];
for (const [state, on] of [['app fechado', false], ['app em segundo plano', true]]) {
  online = on;
  for (const [name, fire, want] of cases) {
    t += 61e3; out.length = 0; fire(); await tick();
    const m = out[0] || {};
    ok(out.length === 1 && m.token === tok && m.android?.priority === 'HIGH' && m.android?.notification?.channel_id === want.channel && m.android?.ttl === want.ttl && m.notification?.title === want.title,
      `${state}: ${name} sai pelo Firebase com prioridade alta, canal "${want.channel}" e validade ${want.ttl}`, m);
    ok(tapHash(m) === want.hash && m.android?.notification?.tag?.endsWith(want.hash.slice(1)), `${state}: ${name}: o toque abre ${want.hash}`, m.data);
  }
}

// uma conversa não apaga o aviso da outra; a mesma conversa troca pelo mais novo
t += 61e3; out.length = 0;
alerts.onDm({ author_id: 'u1', content: 'a' }, { id: 'd1', guild_id: null }); alerts.onDm({ author_id: 'u1', content: 'b' }, { id: 'd2', guild_id: null }); await tick();
ok(out.length === 2 && out[0].android.notification.tag !== out[1].android.notification.tag, 'DMs de conversas diferentes: avisos separados', out.map(m => m.android?.notification?.tag));
ok(out[0]?.android.notification.tag === 'dm:/#/@me/d1', 'tag = tipo + conversa');

// interruptores e Não perturbe
prefs.u2 = { pushEvents: false }; t += 61e3; out.length = 0; alerts.onEvent(['u2'], ev, 'start'); await tick();
ok(out.length === 0, 'eventos desligados no celular: nada');
prefs.u2 = { pushDms: false }; t += 61e3; out.length = 0; alerts.onDm({ author_id: 'u1', content: 'x' }, { id: 'd1', guild_id: null }); await tick();
ok(out.length === 0, 'DMs desligadas no celular: nada');
prefs.u2 = {}; t += 61e3; out.length = 0; alerts.onEvent(['u2'], ev, 'weekly'); alerts.onEvent(['u1'], ev, 'start'); await tick();
ok(out.length === 0, 'aviso de evento só para tipos conhecidos e para quem tem o app registrado');
t += 61e3; out.length = 0; alerts.onEvent(['u2', 'u2'], { ...ev, channel_id: null }, 'cancelled'); await tick();
ok(out.length === 1 && tapHash(out[0]) === '#/g1/c1' && out[0].notification.title === 'Cancelado: Ranked', 'evento sem sala: abre o canal do anúncio; uma vez por pessoa', out[0]);
push.queue.stop();

// app Android: canal criado ao abrir, permissão do Android 13+, pedido da bateria e toque
const src = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const java = 'mobile/android/app/src/main/java/io/resenha/app/';
ok(/android\.permission\.POST_NOTIFICATIONS/.test(src('mobile/android/app/src/main/AndroidManifest.xml')) && /REQUEST_IGNORE_BATTERY_OPTIMIZATIONS/.test(src('mobile/android/app/src/main/AndroidManifest.xml')), 'manifesto: permissão de avisos (Android 13+) e de bateria');
ok(/canalChamadas\(this\)/.test(src(java + 'MainActivity.java')) && /canalAvisos\(this\)/.test(src(java + 'MainActivity.java')), 'app cria os canais "avisos" e "chamadas" ao abrir');
ok(/"avisos", "Avisos", NotificationManager\.IMPORTANCE_HIGH/.test(src(java + 'AvisosAppPlugin.java')) && /public void bateria\(PluginCall/.test(src(java + 'AvisosAppPlugin.java')), 'canal "avisos" com prioridade alta; método da bateria');
const web = src('public/avisosapp.js');
ok(/call\('requestPermissions'\)/.test(web) && /id: 'avisos'/.test(web) && /'AvisosApp', 'bateria'/.test(web), 'página: pede a permissão, cria o canal e pede a bateria ao ligar');
ok(/pushNotificationActionPerformed/.test(src('public/pwa.js')), 'toque no aviso abre o link do aviso');

console.log(fails ? `\n${fails} falha(s)` : '\navisos-android: tudo ok');
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
process.exit(fails ? 1 : 0);
