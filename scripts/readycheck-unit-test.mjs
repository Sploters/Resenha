// "Todo mundo pronto?" (server/readycheck.js), só a lógica, com relógio falso: quem pode perguntar, respostas, fim quando
// todos respondem, prazo esgotado ("não respondeu" diferente de "Não"), quem sai no meio, quem entra no meio, anti-spam.
// Uso: node scripts/readycheck-unit-test.mjs
import { createReadyCheck, READY_MS, READY_COOLDOWN_MS, READY_RESULT_MS } from '../server/readycheck.js';
let fails = 0;
const ok = (c, msg, extra) => { console.log((c ? '  ok   ' : '  FAIL ') + msg + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); if (!c) fails++; };
let t = 1000; const timers = new Map(); let tid = 0;
const fake = { set: (fn, ms) => { const id = ++tid; timers.set(id, { fn, at: t + ms }); return id; }, clear: (id) => timers.delete(id) };
const advance = (ms) => { t += ms; for (const [id, x] of [...timers]) if (x.at <= t) { timers.delete(id); x.fn(); } };
const room = { s1: ['ana', 'bia'] }, sent = [];
const rc = createReadyCheck({ members: (c) => room[c] || [], roomSend: (c, type, d) => sent.push({ c, type, d }), now: () => t, timers: fake });
const last = () => sent.at(-1)?.d;

ok(rc.op('s1', 'ana', { start: true }) === 'few', 'com 2 pessoas na chamada não pergunta');
ok(rc.op('s1', 'caio', { start: true }) === 'notin', 'quem não está na chamada não pergunta');
room.s1 = ['ana', 'bia', 'caio'];
ok(rc.op('s1', 'ana', { start: true }) === null, 'com 3 pessoas, ana pergunta');
ok(last()?.members.join() === 'ana,bia,caio' && last().answers.ana === 'yes' && !last().done && last().left_ms === READY_MS && last().total_ms === READY_MS, 'todos recebem a lista, ana já conta como Sim, prazo de 30 s', last());
ok(rc.op('s1', 'bia', { start: true }) === 'busy', 'uma verificação por vez por chamada');
ok(rc.op('s1', 'bia', { answer: 'talvez' }) === 'bad', 'resposta que não existe é recusada');
ok(rc.op('s1', 'bia', { answer: 'yes', id: 999 }) === 'closed', 'resposta para outra verificação é recusada');
ok(rc.op('s1', 'bia', { answer: 'no' }) === null && last().answers.bia === 'no' && !last().done, 'bia diz Não: todos veem na hora');
ok(rc.op('s1', 'bia', { answer: 'yes' }) === null && last().answers.bia === 'yes', 'bia muda para Sim');
room.s1.push('duda');
ok(rc.op('s1', 'duda', { answer: 'yes' }) === 'notincluded' && !rc.state('s1').members.includes('duda'), 'quem entrou no meio não entra na lista');
rc.onLeave('s1', 'caio'); room.s1 = room.s1.filter(u => u !== 'caio');
ok(last()?.done && last().members.join() === 'ana,bia' && last().missing.length === 0, 'caio sai no meio: sai da lista e, como só faltava ele, termina', last());
ok(rc.op('s1', 'bia', { answer: 'no' }) === 'closed', 'depois do fim não aceita resposta');

// prazo esgotado: "não respondeu" é diferente de "Não"
room.s1 = ['ana', 'bia', 'caio', 'duda'];
ok(rc.op('s1', 'ana', { start: true }) === 'cooldown', 'ana não pergunta de novo antes de 10 s');
ok(rc.op('s1', 'bia', { start: true }) === null, 'bia pergunta (a anterior terminou)');
const id2 = last().id;
rc.op('s1', 'ana', { answer: 'no', id: id2 }); rc.op('s1', 'caio', { answer: 'yes', id: id2 });
advance(READY_MS - 1); ok(!rc.state('s1').done && rc.state('s1').left_ms === 1, 'ainda aberta 1 ms antes do prazo');
advance(1);
const end = last();
ok(end.done && end.left_ms === 0 && end.missing.join() === 'duda' && end.answers.ana === 'no' && !end.answers.duda, 'prazo acabou: duda "não respondeu", ana "Não"', end);
// quem entra depois do fim não vê o resultado antigo; quem volta de uma queda vê o fim recente (até READY_RESULT_MS)
ok(rc.state('s1') === null, 'entrar na chamada logo depois do fim: não recebe o resultado (só verificação aberta)');
advance(3000);
const back = rc.state('s1', READY_RESULT_MS);
ok(back?.done && back.id === id2 && back.ended_ms === 3000 && back.missing.join() === 'duda', 'voltar de uma queda 3 s depois do fim: recebe o fim, com quanto tempo faz', back);
advance(READY_RESULT_MS - 3000);
ok(rc.state('s1', READY_RESULT_MS) === null && rc.state('s1') === null, `${READY_RESULT_MS / 1000} s depois do fim: ninguém recebe mais o resultado`);
advance(READY_COOLDOWN_MS - READY_RESULT_MS);
ok(rc.op('s1', 'ana', { start: true }) === null, 'depois de 10 s ana pergunta de novo');
rc.drop('s1'); ok(rc.state('s1') === null && timers.size === 0, 'sala vazia: a verificação some e o prazo é cancelado');
// quem perguntou e mais um saem: segue aberta com quem ficou, até responder ou o prazo
room.s2 = ['x', 'y', 'z']; rc.op('s2', 'x', { start: true }); const n = sent.length;
for (const u of ['x', 'y']) rc.onLeave('s2', u);
ok(!last().done && last().members.join() === 'z' && sent.length === n + 2, 'saem 2 de 3 (inclusive quem perguntou): segue aberta só com z', last());
ok(rc.op('s2', 'z', { answer: 'yes' }) === null && last().done && last().missing.length === 0, 'z responde: termina');
rc.onLeave('s2', 'z'); ok(rc.state('s2', READY_RESULT_MS)?.done && rc.state('s2') === null, 'sair depois do fim não reabre nem apaga o resultado');
room.s3 = ['p', 'q', 'r']; rc.op('s3', 'p', { start: true }); for (const u of ['p', 'q', 'r']) rc.onLeave('s3', u);
ok(rc.state('s3') === null, 'todos saem da lista: a verificação some');
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
