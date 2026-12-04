// Mensagem agendada x modo lento (server/scheduled.js + server/slowmode.js), sem navegador e com relógio falso:
// a agendada espera a vez dela (até o intervalo de 6 h) em vez de falhar depois de RETRY_MS (10 min); várias no mesmo
// canal saem uma por intervalo; desligar ou encurtar o modo lento no meio libera em até 1 min; comentário (type 11) segue
// o pai; tenta no máximo 1 vez por minuto e as que esperam não travam as outras; desiste depois de 30 dias; outros 429
// continuam com os 10 min; "mandar agora" barrado pelo modo lento não estraga a agendada.
// Rodar: node scripts/agendada-modo-lento-unit-test.mjs
import { DatabaseSync } from 'node:sqlite';
import { mountScheduled, RETRY_MS, MAX_MS } from '../server/scheduled.js';
import { createSlowMode } from '../server/slowmode.js';

let fails = 0;
const ok = (c, m, x) => { if (c) console.log('  ok  ', m); else { fails++; console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x)); } };

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY);
  CREATE TABLE guilds(id TEXT PRIMARY KEY, name TEXT);
  CREATE TABLE channels(id TEXT PRIMARY KEY, guild_id TEXT, type INTEGER, parent_id TEXT, name TEXT, slowmode INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE messages(id TEXT PRIMARY KEY, channel_id TEXT, author_id TEXT, content TEXT, type INTEGER, created_at INTEGER);
  INSERT INTO users VALUES('ana'); INSERT INTO users VALUES('beto'); INSERT INTO guilds VALUES('g1','Turma');`);
const get = (q, ...a) => db.prepare(q).get(...a), all = (q, ...a) => db.prepare(q).all(...a), run = (q, ...a) => db.prepare(q).run(...a);
const H = 3600e3, M = 60e3, D = 864e5;
let T = Date.UTC(2026, 11, 4, 12), seq = 0, calls = 0;
const forced = new Map(); // canal -> resposta 429 fixa (simula recusa sem depender do relógio)
const newId = () => String(T * 1000 + seq++);
const events = [];
const dispatch = (uids, t, d) => events.push({ t, d });
const slow = createSlowMode({ get, exempt: () => false, now: () => T });

// o envio normal, como em server/routes/messages.js: confere o modo lento, grava e marca
function sendAs(uid, cid, body) {
  calls++;
  if (forced.has(cid)) return { status: 429, data: forced.get(cid) };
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
const { tick } = mountScheduled(app, { auth, wrap, bad, db, all, get, run, newId, dispatch, canAccessChannel: () => true, sendAs, now: () => T, log: () => { } });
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
const waiting = (id) => !!pending(id) && !pending(id).error;
const sentText = (cid, text) => !!get('SELECT 1 x FROM messages WHERE channel_id=? AND content=?', cid, text);
const failed = () => events.filter((e) => e.t === 'SCHEDULED_FAILED').length;
const chan = (id, slowmode, extra = {}) => run('INSERT INTO channels(id,guild_id,type,parent_id,name,slowmode) VALUES(?,?,?,?,?,?)', id, 'g1', extra.type ?? 0, extra.parent ?? null, id, slowmode);
const schedule = async (cid, content, inMs) => (await call('POST', `/api/channels/${cid}/scheduled`, { content, send_at: T + inMs })).body;
const SLOW = { error: 'Modo lento: espere 1 min para mandar outra mensagem neste canal', retry_after: 60, slowmode: true };

console.log('modo lento de 6 h (o maior): a agendada espera o intervalo inteiro');
chan('c6h', 21600);
ok(sendAs('ana', 'c6h', { content: 'mensagem de agora' }).status === 200, 'a pessoa manda uma mensagem (começa o intervalo de 6 h)');
const T0 = T;
const a = await schedule('c6h', 'agendada 6h', 2 * M);
ok(a?.id && waiting(a.id), 'agenda para daqui a 2 min');
T = a.send_at; tick();
ok(waiting(a.id), 'na hora: o modo lento barra e ela continua na fila, sem erro');
ok(pending(a.id).retry_at === T + M, 'próxima tentativa daqui a 1 min (falta mais que isso)', pending(a.id).retry_at - T);
let c0 = calls; T += 15e3; tick();
ok(calls === c0, 'na rodada seguinte (15 s) nem tenta: espera o retry_at');
T = a.send_at + RETRY_MS + M; tick();
ok(waiting(a.id) && failed() === 0, 'depois dos 10 min de antes (RETRY_MS): continua esperando, sem falhar e sem aviso de falha');
T = T0 + 6 * H - 30e3; tick();
ok(waiting(a.id) && !sentText('c6h', 'agendada 6h'), '30 s antes de fechar as 6 h: ainda espera');
ok(pending(a.id).retry_at === T0 + 6 * H, 'faltando 30 s: a próxima tentativa é na hora exata em que libera', pending(a.id).retry_at - T0);
T = T0 + 6 * H; tick();
ok(!pending(a.id) && sentText('c6h', 'agendada 6h') && failed() === 0, 'fechou o intervalo: sai sozinha');

console.log('várias no mesmo canal: saem uma por intervalo, na ordem, sem falhar');
chan('cfila', 3600);
sendAs('ana', 'cfila', { content: 'antes' });
const T1 = T, f1 = await schedule('cfila', 'fila 1', 2 * M), f2 = await schedule('cfila', 'fila 2', 3 * M), f3 = await schedule('cfila', 'fila 3', 4 * M);
for (let t = T1 + 2 * M; t <= T1 + 3 * H + 5 * M; t += M) { T = t; tick(); }
const order = all("SELECT content, created_at FROM messages WHERE channel_id='cfila' AND content LIKE 'fila %' ORDER BY created_at");
ok(order.map((x) => x.content).join(',') === 'fila 1,fila 2,fila 3' && !pending(f1.id) && !pending(f2.id) && !pending(f3.id), 'as 3 saíram, na ordem do horário', order);
ok(order.length === 3 && order[1].created_at - order[0].created_at >= H && order[2].created_at - order[1].created_at >= H, 'uma por intervalo (1 h entre elas)', order.map((x) => (x.created_at - T1) / M));
ok(failed() === 0, 'a 3ª (2 h depois do horário) não falhou');

console.log('modo lento desligado no meio da espera');
chan('c1h', 3600);
sendAs('ana', 'c1h', { content: 'antes' });
const b = await schedule('c1h', 'agendada desligou', 2 * M);
T = b.send_at + 30 * M; tick();
ok(waiting(b.id), '30 min depois do horário (já passou dos 10 min): esperando');
run('UPDATE channels SET slowmode=0 WHERE id=?', 'c1h');
T += M; tick();
ok(!pending(b.id) && sentText('c1h', 'agendada desligou') && failed() === 0, 'desligou: sai em até 1 min');

console.log('intervalo encurtado no meio da espera');
chan('cmuda', 21600);
sendAs('ana', 'cmuda', { content: 'antes' });
const c = await schedule('cmuda', 'agendada encurtou', 2 * M);
T = c.send_at + 20 * M; tick();
ok(waiting(c.id), 'com 6 h: esperando');
run('UPDATE channels SET slowmode=60 WHERE id=?', 'cmuda');
T += M; tick();
ok(!pending(c.id) && sentText('cmuda', 'agendada encurtou'), 'baixou para 1 min (já passou): sai em até 1 min');

console.log('comentário de post/conversa (type 11) segue o modo lento do pai');
chan('forum', 7200, { type: 15 }); chan('post1', 0, { type: 11, parent: 'forum' });
sendAs('ana', 'post1', { content: 'comentário' });
const p = await schedule('post1', 'agendada no post', 2 * M);
T = p.send_at + 90 * M; tick();
ok(waiting(p.id), 'pai com 2 h: 1 h 30 depois do horário, ainda esperando');
T = p.send_at + 2 * H; tick();
ok(!pending(p.id) && sentText('post1', 'agendada no post'), 'fechou o intervalo do pai: sai');

console.log('as que esperam não travam as outras (a rodada pega até 100; 120 de outra pessoa esperando)');
chan('ctrava', 0); chan('cvez', 0);
forced.set('ctrava', SLOW);
for (let i = 0; i < 120; i++) run('INSERT INTO scheduled_messages(id,user_id,channel_id,content,send_at,created_at) VALUES(?,?,?,?,?,?)', 'trava' + i, 'beto', 'ctrava', 'trava ' + i, T - 5 * M, T);
const v = await schedule('cvez', 'na vez dela', M);
T += M; tick(); T += 15e3; tick();
ok(!pending(v.id) && sentText('cvez', 'na vez dela'), '120 esperando o modo lento: a nova, em outro canal, sai mesmo assim');
c0 = calls; T += 15e3; tick();
ok(calls === c0, 'e as 120 não são tentadas a cada rodada (só depois do retry_at)', calls - c0);
run("DELETE FROM scheduled_messages WHERE channel_id='ctrava'");

console.log('tem limite: não fica para sempre na fila');
chan('c1min', 60);
const e = await schedule('c1min', 'barrada sempre', 2 * M);
forced.set('c1min', SLOW);
const f0 = failed();
T = e.send_at + 29 * D; tick();
ok(waiting(e.id), 'barrada pelo modo lento por 29 dias: ainda espera');
T = e.send_at + MAX_MS + 1e3; tick();
ok(pending(e.id)?.error?.startsWith('Modo lento') && failed() === f0 + 1, 'passou de 30 dias: falha com o motivo e avisa a pessoa', pending(e.id));
forced.delete('c1min');

console.log('outro 429 (sem modo lento) continua com os 10 min de antes');
chan('clivre', 0);
const g = await schedule('clivre', 'outro limite', 2 * M);
forced.set('clivre', { error: 'Muitas mensagens. Espere um pouco.' });
T = g.send_at + RETRY_MS - 1e3; tick();
ok(waiting(g.id) && pending(g.id).retry_at == null, 'antes dos 10 min: tenta de novo (a cada rodada, como antes)');
T = g.send_at + RETRY_MS + 1e3; tick();
ok(pending(g.id)?.error === 'Muitas mensagens. Espere um pouco.', 'passou dos 10 min: falha como antes');
forced.delete('clivre');

console.log('esperou o modo lento e, ao liberar, levou "rápido demais": os 10 min contam de quando liberou');
chan('csolta', 3600);
sendAs('ana', 'csolta', { content: 'antes' });
const sl = await schedule('csolta', 'solta depois', 2 * M);
T = sl.send_at + 30 * M; tick();
ok(waiting(sl.id), '30 min esperando o modo lento');
run('UPDATE channels SET slowmode=0 WHERE id=?', 'csolta');
forced.set('csolta', { error: 'Você está enviando mensagens rápido demais' });
T += M; tick();
ok(waiting(sl.id), 'desligou e a tentativa levou "rápido demais": continua na fila (o horário dela já tem 31 min)', pending(sl.id)?.error);
T += 8 * M; tick();
ok(waiting(sl.id), '8 min depois de liberar: ainda tenta');
forced.delete('csolta'); T += 15e3; tick();
ok(!pending(sl.id) && sentText('csolta', 'solta depois'), 'o limite passou: sai');
const sl2 = await schedule('csolta', 'sempre rápido demais', 2 * M);
forced.set('csolta', { error: 'Você está enviando mensagens rápido demais' });
T = sl2.send_at + RETRY_MS + 1e3; tick();
ok(pending(sl2.id)?.error === 'Você está enviando mensagens rápido demais', 'sem modo lento no caminho: os 10 min continuam contando do horário');
forced.delete('csolta');

console.log('"mandar agora" com o modo lento ainda correndo');
chan('cmanual', 300);
sendAs('ana', 'cmanual', { content: 'antes' });
const h = await schedule('cmanual', 'manual', H);
let r = await call('POST', `/api/scheduled/${h.id}/send`);
ok(r.code === 429 && r.body?.slowmode === true && r.body?.retry_after > 0, 'responde 429 com a espera', r.body);
ok(waiting(h.id) && pending(h.id).send_at === h.send_at && pending(h.id).retry_at == null, 'a agendada continua igual: sem erro e no mesmo horário');
T += 5 * M + 1e3;
r = await call('POST', `/api/scheduled/${h.id}/send`);
ok(r.code === 200 && !pending(h.id) && sentText('cmanual', 'manual'), 'depois do intervalo: "mandar agora" manda');

console.log('editar a agendada limpa a espera');
chan('cedit', 3600);
sendAs('ana', 'cedit', { content: 'antes' });
const k = await schedule('cedit', 'editar', 2 * M);
T = k.send_at; tick();
ok(pending(k.id).retry_at > T, 'barrada: tem retry_at');
await call('PATCH', `/api/scheduled/${k.id}`, { content: 'editada' });
ok(pending(k.id).retry_at == null && pending(k.id).tries === 0, 'editou: retry_at e tries zerados');

console.log(fails ? `\n${fails} FALHA(S)` : '\nagendada-modo-lento-unit-test: tudo ok');
process.exit(fails ? 1 : 0);
