// "Anteriormente na campanha" e a próxima sessão (I5), na mesa de RPG (server/rpg.js) sem servidor: o rascunho sai do
// que aconteceu na última noite da sala (missões, decisões, cenas, críticos, falhas críticas, inimigos derrotados), sem
// nada do que é só do mestre; só o mestre vê o rascunho; mostrar vira cena para todos; e o evento marcado na sala aparece
// como "próxima sessão".
// Uso: node scripts/rpg-recap-unit-test.mjs
import { DatabaseSync } from 'node:sqlite';
import { createRpg } from '../server/rpg.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const db = new DatabaseSync(':memory:');
const get = (q, ...a) => db.prepare(q).get(...a), all = (q, ...a) => db.prepare(q).all(...a), run = (q, ...a) => db.prepare(q).run(...a);
db.exec(`CREATE TABLE voice_sessions(id TEXT, guild_id TEXT, channel_id TEXT, started_at INTEGER, ended_at INTEGER);
  CREATE TABLE events(id TEXT, guild_id TEXT, title TEXT, channel_id TEXT, starts_at INTEGER, cancelled_at INTEGER);
  CREATE TABLE event_rsvps(event_id TEXT, user_id TEXT);`);
let t = 1e12; const now = () => t;
// d20 sempre 20 até virar 1 (crítico, depois falha crítica)
let nat = 20, dice = false; const rnd = () => (dice ? (nat - 1) / 20 + 1e-9 : Math.random()); // fixo só nas rolagens (os ids também usam o sorteio)
const R = createRpg({ db, get, run, all, rnd, now });
const C = 'sala', members = ['gm', 'ana', 'beto'], o = (u, d) => R.op(C, u, d, members), V = (u) => R.view(C, u);
R.open(C, 'gm', members);
o('ana', { op: 'char.save', char: { name: 'Lyra', hp: { max: 20 } } });
o('beto', { op: 'char.save', char: { name: 'Borin', hp: { max: 30 } } });
// sessão passada (antes da noite): não entra
o('gm', { op: 'jr.save', entry: { kind: 'missao', title: 'Missão velha' } });
t += 3600e3; const from = t;
// a noite
o('gm', { op: 'jr.save', entry: { kind: 'missao', title: 'Resgatar o ferreiro' } });
o('gm', { op: 'scene.save', scene: { title: 'A taverna do Javali', text: 'Fumaça e cerveja.' }, show: true });
dice = true; o('ana', { op: 'roll', expr: '1d20', label: 'Ataque' }); nat = 1; o('beto', { op: 'roll', expr: '1d20', label: 'Furtividade' }); nat = 20; dice = false;
o('gm', { op: 'roll', expr: '1d20', label: 'Segredo', secret: true });
o('gm', { op: 'foe.save', foe: { name: 'Lobo', hp: { max: 10 } } });
const lobo = V('gm').foes[0]; o('gm', { op: 'foe.show', id: lobo.id, on: true }); o('gm', { op: 'foe.hp', id: lobo.id, delta: -10 });
o('gm', { op: 'foe.save', foe: { name: 'Espião escondido', hp: { max: 5 } } });
const esp = V('gm').foes.find(f => f.name === 'Espião escondido'); o('gm', { op: 'foe.hp', id: esp.id, delta: -5 });
o('gm', { op: 'ev.save', ev: { title: 'O guarda desconfia', options: ['Convencer', 'Fugir'] } });
o('ana', { op: 'ev.vote', id: V('ana').events[0].id, opt: 0 });
o('gm', { op: 'ev.close', id: V('gm').events[0].id, text: 'O portão se abre.' });
t += 3600e3; const to = t;
run('INSERT INTO voice_sessions VALUES(?,?,?,?,?)', 'n1', 'g1', C, from, to);
t += 7 * 864e5; // uma semana depois
ok(o('ana', { op: 'recap.draft' }).error, 'só o mestre monta o "Anteriormente…"');
ok(o('gm', { op: 'recap.draft' }).ok, 'mestre pede o rascunho');
const draft = V('gm').recap?.text || '';
ok(!V('ana').recap, 'jogadores não veem o rascunho');
ok(draft.includes('Resgatar o ferreiro') && !draft.includes('Missão velha'), 'missão da última noite (e não as de antes)', draft);
ok(draft.includes('O guarda desconfia') && draft.includes('O portão se abre'), 'decisão do grupo', draft);
ok(draft.includes('A taverna do Javali'), 'cena mostrada', draft);
ok(/Críticos\n• Lyra \(Ataque\)/.test(draft) && /Falhas críticas\n• Borin \(Furtividade\)/.test(draft), 'crítico e falha crítica com quem rolou', draft);
ok(draft.includes('Lobo') && !draft.includes('Espião'), 'inimigo derrotado em cena (o escondido não)', draft);
ok(!draft.includes('Segredo'), 'rolagem secreta do mestre fica de fora', draft);
ok(V('gm').recap.from === from && V('gm').recap.to === to, 'janela = a última noite da sala');
ok(o('gm', { op: 'recap.show', text: '' }).error, 'não mostra vazio');
o('gm', { op: 'recap.show', text: 'Anteriormente: o grupo entrou na cidade.' });
const sc = V('ana').scene;
ok(sc?.kind === 'anteriormente' && sc.title === 'Anteriormente…' && /entrou na cidade/.test(sc.text), 'mostrar: vira cena na tela de todos', sc);
ok(!V('gm').recap, 'rascunho some depois de mostrar');
o('gm', { op: 'recap.show', text: 'De novo.' });
ok(V('gm').scenes.filter(s => s.kind === 'anteriormente').length === 1, 'fica guardado só o último "Anteriormente…"');
// sem noite nova: o próximo rascunho começa do último mostrado
o('gm', { op: 'recap.draft' });
ok(V('gm').recap.from === t, 'sem noite nova: começa do último "Anteriormente…" mostrado', V('gm').recap);
// próxima sessão
ok(V('ana').next === null, 'sem evento: nada de próxima sessão');
run('INSERT INTO events VALUES(?,?,?,?,?,NULL)', 'e1', 'g1', 'Sessão 5', C, t + 3 * 864e5);
run('INSERT INTO events VALUES(?,?,?,?,?,NULL)', 'e0', 'g1', 'Outra sala', 'outra', t + 864e5);
run('INSERT INTO event_rsvps VALUES(?,?)', 'e1', 'ana');
const nx = V('beto').next;
ok(nx?.id === 'e1' && nx.title === 'Sessão 5' && nx.going === 1, 'evento marcado nesta sala vira "próxima sessão" no topo da mesa', nx);
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo'); process.exit(fails ? 1 : 0);
