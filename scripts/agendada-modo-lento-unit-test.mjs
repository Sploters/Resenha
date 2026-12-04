// Mensagem agendada x modo lento (server/scheduled.js + server/slowmode.js), sem navegador e com relógio falso:
// a agendada espera o intervalo inteiro do canal (até 6 h) em vez de falhar depois de RETRY_MS (10 min), sai assim que o
// modo lento é desligado no meio da espera, comentário (type 11) segue o pai, outros 429 continuam com os 10 min e
// "mandar agora" barrado pelo modo lento não estraga a agendada.
// Rodar: node scripts/agendada-modo-lento-unit-test.mjs
import { DatabaseSync } from 'node:sqlite';
import { mountScheduled, RETRY_MS } from '../server/scheduled.js';
import { createSlowMode } from '../server/slowmode.js';

let fails = 0;
const ok = (c, m, x) => { if (c) console.log('  ok  ', m); else { fails++; console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x)); } };

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY);
  CREATE TABLE guilds(id TEXT PRIMARY KEY, name TEXT);
  CREATE TABLE channels(id TEXT PRIMARY KEY, guild_id TEXT, type INTEGER, parent_id TEXT, name TEXT, slowmode INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE messages(id TEXT PRIMARY KEY, channel_id TEXT, author_id TEXT, content TEXT, type INTEGER, created_at INTEGER);
  INSERT INTO users VALUES('ana'); INSERT INTO guilds VALUES('g1','Turma');`);
const get = (q, ...a) => db.prepare(q).get(...a), all = (q, ...a) => db.prepare(q).all(...a), run = (q, ...a) => db.prepare(q).run(...a);
const H = 3600e3, M = 60e3;
let T = Date.UTC(2026, 11, 4, 12), seq = 0, force = null; // force: 429 fixo (simula outro limite)
const newId = () => String(T * 1000 + seq++);
const events = [];
const dispatch = (uids, t, d) => events.push({ t, d });
const slow = createSlowMode({ get, exempt: () => false, now: () => T });
const slowOf = (cid) => slow.source(get('SELECT id,guild_id,type,parent_id,slowmode FROM channels WHERE id=?', cid))?.slowmode || 0; // igual a server/index.js

// o envio normal, como em server/routes/messages.js: confere o modo lento, grava e marca
function sendAs(uid, cid, body) {
  if (force) return { status: 429, data: force };
  const ch = get('SELECT * FROM channels WHERE id=?', cid);
  const left = slow.wait(ch, uid);
  if (left) { let out; slow.refuse({ status: (c) => ({ json: (x) => (out = { status: c, data: x }) }) }, left); return out; }
  const id = newId();
  run('INSERT INTO messages(id,channel_id,author_id,content,type,created_at) VALUES(?,?,?,?,0,?)', id, cid, uid, body.content, T);
  slow.mark(ch, uid);
  return { status: 200, data: { id } };
}

const routes = [];
const app = {}; for (const m of ['get', 'post', 'patch', 'delete']) app[m] = (p, ...fns) => routes.push({ m: m.toUpperCase(), p, fns });
const auth = (req, res, next) => { req.uid = 'ana'; next(); };
const wrap = (fn) => fn, bad = (res, error, code = 400) => res.status(code).json({ error });
const { tick } = mountScheduled(app, { auth, wrap, bad, db, all, get, run, newId, dispatch, canAccessChannel: () => true, sendAs, slowOf, now: () => T, log: () => { } });
async function call(m, path, body) {
  for (const r of routes) {
    if (r.m !== m) continue;
    const names = [], re = new RegExp('^' + r.p.replace(/:(\w+)/g, (_, n) => (names.push(n), '([^/]+)')) + '$'), hit = path.match(re);
    if (!hit) continue;
    const req = { params: Object.fromEntries(names.map((n, i) => [n, hit[i + 1]])), body: body || {}, headers: {} };
    const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    const chain = [...r.fns]; const next = () => chain.shift()?.(req, res, next); next();
    return res;
  }
  throw new Error('rota não achada: ' + m + ' ' + path);
}
const pending = (id) => get('SELECT * FROM scheduled_messages WHERE id=?', id);
const sentText = (cid, text) => !!get('SELECT 1 x FROM messages WHERE channel_id=? AND content=?', cid, text);
const failed = () => events.filter((e) => e.t === 'SCHEDULED_FAILED').length;
const chan = (id, slowmode, extra = {}) => run('INSERT INTO channels(id,guild_id,type,parent_id,name,slowmode) VALUES(?,?,?,?,?,?)', id, 'g1', extra.type ?? 0, extra.parent ?? null, id, slowmode);
const schedule = async (cid, content, inMs) => (await call('POST', `/api/channels/${cid}/scheduled`, { content, send_at: T + inMs })).body;

console.log('modo lento de 6 h (o maior): a agendada espera o intervalo inteiro');
chan('c6h', 21600);
ok(sendAs('ana', 'c6h', { content: 'mensagem de agora' }).status === 200, 'a pessoa manda uma mensagem (começa o intervalo de 6 h)');
const T0 = T;
const a = await schedule('c6h', 'agendada 6h', 2 * M);
ok(a?.id && pending(a.id), 'agenda para daqui a 2 min');
T = a.send_at; tick();
ok(pending(a.id) && !pending(a.id).error, 'na hora: o modo lento barra e ela continua na fila, sem erro');
T = a.send_at + RETRY_MS + M; tick();
ok(pending(a.id) && !pending(a.id).error && failed() === 0, 'depois dos 10 min de antes (RETRY_MS): continua esperando, sem falhar e sem aviso de falha');
T = T0 + 6 * H - 30e3; tick();
ok(pending(a.id) && !pending(a.id).error && !sentText('c6h', 'agendada 6h'), '30 s antes de fechar as 6 h: ainda espera');
ok(pending(a.id).tries >= 3, 'cada tentativa barrada só conta em tries', pending(a.id).tries);
T = T0 + 6 * H + 1e3; tick();
ok(!pending(a.id) && sentText('c6h', 'agendada 6h') && failed() === 0, 'passou o intervalo: sai sozinha na próxima rodada');

console.log('modo lento desligado no meio da espera');
chan('c1h', 3600);
sendAs('ana', 'c1h', { content: 'antes' });
const b = await schedule('c1h', 'agendada desligou', 2 * M);
T = b.send_at + 30 * M; tick();
ok(pending(b.id) && !pending(b.id).error, '30 min depois do horário (já passou dos 10 min): esperando');
run('UPDATE channels SET slowmode=0 WHERE id=?', 'c1h');
T += 15e3; tick();
ok(!pending(b.id) && sentText('c1h', 'agendada desligou') && failed() === 0, 'desligou: sai na rodada seguinte');

console.log('intervalo mudou no meio da espera');
chan('cmuda', 21600);
sendAs('ana', 'cmuda', { content: 'antes' });
const c = await schedule('cmuda', 'agendada encurtou', 2 * M);
T = c.send_at + 20 * M; tick();
ok(pending(c.id) && !pending(c.id).error, 'com 6 h: esperando');
run('UPDATE channels SET slowmode=60 WHERE id=?', 'cmuda');
T += 15e3; tick();
ok(!pending(c.id) && sentText('cmuda', 'agendada encurtou'), 'baixou para 1 min (já passou): sai na rodada seguinte');

console.log('comentário de post/conversa (type 11) segue o modo lento do pai');
chan('forum', 7200, { type: 15 }); chan('post1', 0, { type: 11, parent: 'forum' });
sendAs('ana', 'post1', { content: 'comentário' });
const p = await schedule('post1', 'agendada no post', 2 * M);
T = p.send_at + 90 * M; tick();
ok(pending(p.id) && !pending(p.id).error, 'pai com 2 h: 1 h 30 depois do horário, ainda esperando');
T = p.send_at + 2 * H; tick();
ok(!pending(p.id) && sentText('post1', 'agendada no post'), 'fechou o intervalo do pai: sai');

console.log('tem limite: não fica para sempre na fila');
chan('c1min', 60);
const e = await schedule('c1min', 'barrada sempre', 2 * M);
force = { error: 'Modo lento: espere 1 min para mandar outra mensagem neste canal', retry_after: 60, slowmode: true };
const f0 = failed();
T = e.send_at + RETRY_MS + 30e3; tick();
ok(pending(e.id) && !pending(e.id).error, 'intervalo de 1 min: a janela é 10 min + 1 min (aos 10 min e 30 s, espera)');
T = e.send_at + RETRY_MS + 60e3 + 1e3; tick();
ok(pending(e.id)?.error?.startsWith('Modo lento') && failed() === f0 + 1, 'barrada até o fim da janela: falha com o motivo e avisa a pessoa', pending(e.id));

console.log('outro 429 (sem modo lento) continua com os 10 min de antes');
chan('clivre', 0);
const g = await schedule('clivre', 'outro limite', 2 * M);
force = { error: 'Muitas mensagens. Espere um pouco.' };
T = g.send_at + RETRY_MS - 1e3; tick();
ok(pending(g.id) && !pending(g.id).error, 'antes dos 10 min: tenta de novo');
T = g.send_at + RETRY_MS + 1e3; tick();
ok(pending(g.id)?.error === 'Muitas mensagens. Espere um pouco.', 'passou dos 10 min: falha como antes');
force = null;

console.log('"mandar agora" com o modo lento ainda correndo');
chan('cmanual', 300);
sendAs('ana', 'cmanual', { content: 'antes' });
const h = await schedule('cmanual', 'manual', H);
let r = await call('POST', `/api/scheduled/${h.id}/send`);
ok(r.code === 429 && r.body?.slowmode === true && r.body?.retry_after > 0, 'responde 429 com a espera', r.body);
ok(pending(h.id) && !pending(h.id).error && pending(h.id).send_at === h.send_at, 'a agendada continua igual: sem erro e no mesmo horário');
T += 5 * M + 1e3;
r = await call('POST', `/api/scheduled/${h.id}/send`);
ok(r.code === 200 && !pending(h.id) && sentText('cmanual', 'manual'), 'depois do intervalo: "mandar agora" manda');

console.log(fails ? `\n${fails} FALHA(S)` : '\nagendada-modo-lento-unit-test: tudo ok');
process.exit(fails ? 1 : 0);
