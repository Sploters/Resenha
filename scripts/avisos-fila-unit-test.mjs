// Fila de avisos de celular que falharam (server/pushqueue.js e server/push.js), com relógio de mentira:
// - falha passageira volta com espera crescente (30 s, 2 min, 10 min) e, depois disso, sai como venenosa (registrada);
// - recusa definitiva (4xx) é venenosa já; um aviso travado não segura os outros; vencido sai sem tentar;
// - a fila sobrevive a um reinício (arquivo em DATA_DIR) e o arquivo ilegível vira registro do que se perdeu;
// - server/push.js: ntfy fora do ar (503) entra na fila e é entregue na tentativa seguinte.
// Uso: node scripts/avisos-fila-unit-test.mjs
// tempo-ci: 2
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPushQueue, DELAYS } from '../server/pushqueue.js';
import { createPush } from '../server/push.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const flush = () => new Promise(r => setTimeout(r, 0));
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pushfila-'));
let t = 1_000_000; const now = () => t;
const logs = [], calls = [];
const err = (status) => Object.assign(new Error(status ? 'respondeu ' + status : 'sem rede'), status ? { status } : {});
let behavior = {}; // id do aviso -> função que decide o resultado da tentativa
const q = createPushQueue({ dataDir: dir, now, every: 0, log: (l) => logs.push(l), attempt: async (it) => { calls.push(it.name); const f = behavior[it.name]; if (f) await f(); } });

q.failed({ via: 'ntfy', kind: 'mention', name: 'a', topic: 't', payload: { title: 'x' } }, err(503));
q.failed({ via: 'ntfy', kind: 'mention', name: 'b', topic: 't', payload: { title: 'y' } }, err());
q.failed({ via: 'ntfy', kind: 'mention', name: 'c', topic: 't', payload: { title: 'z' } }, err(400));
ok(q.size() === 2 && logs.some(l => /venenoso.*ntfy\/mention.*400/.test(l)), '503 e sem rede entram na fila; 400 é venenoso na hora', { size: q.size(), logs });
q.tick(); await flush();
ok(calls.length === 0, 'antes dos 30 s ninguém tenta');
behavior = { a: () => { throw err(503); } }; // 'a' continua falhando; 'b' passa
t += DELAYS[0]; q.tick(); await flush();
ok(calls.join() === 'a,b' && q.size() === 1 && q.list()[0].name === 'a', '30 s depois: tenta os dois; o que passou sai, o outro espera', { calls, size: q.size() });
t += DELAYS[1] - 1; q.tick(); await flush();
ok(calls.length === 2, 'espera crescente: 2 min antes da 3ª tentativa');
t += 1; q.tick(); await flush(); t += DELAYS[2]; q.tick(); await flush();
ok(calls.length === 4 && q.size() === 0 && logs.some(l => /venenoso.*depois de 4 tentativa/.test(l)), 'depois de 4 tentativas: sai como venenoso', { calls, logs: logs.slice(-2) });
await wait(300);
const poisoned = fs.readFileSync(path.join(dir, 'push-venenosos.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
ok(poisoned.length === 2 && poisoned.every(x => x.kind === 'mention' && !('payload' in x) && !('topic' in x)), 'venenosos registrados em push-venenosos.log, sem o texto nem o tópico', poisoned);

// um travado não segura os outros
calls.length = 0; let release; behavior = { lento: () => new Promise(r => { release = r; }) };
q.failed({ via: 'web', kind: 'reminder', name: 'lento', endpoint: 'e1', payload: {} }, err(502));
q.failed({ via: 'web', kind: 'reminder', name: 'rapido', endpoint: 'e2', payload: {} }, err(502));
t += DELAYS[0]; q.tick(); await flush();
ok(calls.join() === 'lento,rapido' && q.size() === 1, 'um aviso demorando não segura os outros', { calls, size: q.size() });
release(); await flush(); await flush();
ok(q.size() === 0, 'o demorado termina depois, sozinho');

// vencido: call de 15 min atrás não é mais avisada
calls.length = 0; behavior = {};
q.failed({ via: 'ntfy', kind: 'voice', name: 'call', topic: 't', payload: {} }, err(503));
t += 16 * 60e3; q.tick(); await flush();
ok(calls.length === 0 && q.size() === 0 && logs.some(l => /vencido sem entregar: ntfy\/voice/.test(l)), 'call vencida (15 min) sai sem tentar');

// reinício: a fila volta do arquivo
q.failed({ via: 'ntfy', kind: 'reminder', name: 'guardado', topic: 't', payload: { title: 'lembrete' } }, err(503));
await wait(400);
const q2 = createPushQueue({ dataDir: dir, now, every: 0, log: (l) => logs.push(l), attempt: async (it) => { calls.push('2:' + it.name); } });
ok(q2.size() === 1 && q2.list()[0].payload.title === 'lembrete' && logs.some(l => /retomada: 1/.test(l)), 'depois de reiniciar, a fila volta do arquivo', q2.list());
t += DELAYS[0]; q2.tick(); await flush();
ok(calls.includes('2:guardado') && q2.size() === 0, 'e o aviso guardado é entregue');
q.stop(); q2.stop();
fs.writeFileSync(path.join(dir, 'push-fila.json'), '{quebrado');
createPushQueue({ dataDir: dir, now, every: 0, log: (l) => logs.push(l), attempt: async () => { } }).stop();
ok(logs.some(l => /fila de avisos perdida: arquivo ilegível/.test(l)), 'arquivo ilegível: registra que a fila se perdeu');

// server/push.js: ntfy fora (503) e depois de volta
let up = false; const posts = [];
const push = createPush({ prefsOf: () => ({ pushTopic: 'resenha-teste-123456' }), isOnline: () => false, log: () => { }, now, queueEvery: 0,
  fetchFn: async (u, o) => { posts.push(JSON.parse(o.body).title); return { ok: up, status: up ? 200 : 503 }; } });
ok(push.send('u1', 'mention', { title: 'Ana mencionou você', body: 'oi', path: '/#/g/c' }), 'menção enviada');
await flush(); await flush();
ok(push.queue.size() === 1, 'ntfy respondeu 503: o aviso entra na fila');
up = true; t += DELAYS[0]; push.queue.tick(); await flush(); await flush();
ok(posts.length === 2 && posts[1] === 'Ana mencionou você' && push.queue.size() === 0, 'ntfy de volta: o aviso é entregue na tentativa seguinte', posts);
push.queue.stop();

fs.rmSync(dir, { recursive: true, force: true });
console.log(fails ? `\n${fails} falha(s)` : '\navisos-fila: tudo ok');
process.exit(fails ? 1 : 0);
