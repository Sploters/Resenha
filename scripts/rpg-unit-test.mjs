// Mesa de RPG (server/rpg.js) sem servidor: dados, fichas, permissões, inimigos escondidos, combate e persistência.
// Uso: node scripts/rpg-unit-test.mjs
import { DatabaseSync } from 'node:sqlite';
import { createRpg, roll, parseRoll, narr, mod, prof } from '../server/rpg.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
const db = new DatabaseSync(':memory:');
const get = (q, ...a) => db.prepare(q).get(...a), all = (q, ...a) => db.prepare(q).all(...a), run = (q, ...a) => db.prepare(q).run(...a);
const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; }; // rnd fixo: (k - 1) / faces + ε dá k
const face = (k, f) => (k - 1) / f + 1e-9;

// ---------- dados ----------
{ const r = roll('2d6+3', { rnd: seq(face(4, 6), face(5, 6)) }); ok(r.total === 12 && r.parts[0].rolls.length === 2, '2d6+3 soma dados e modificador', r); }
{ const r = roll('1d20', { adv: 'adv', rnd: seq(face(3, 20), face(17, 20)) }); ok(r.total === 17 && r.expr === '2d20kh1' && r.parts[0].rolls[0].drop, 'vantagem: 2d20, fica o maior', r); }
{ const r = roll('d20+5', { adv: 'dis', rnd: seq(face(3, 20), face(17, 20)) }); ok(r.total === 8, 'desvantagem: fica o menor', r); }
{ const r = roll('1d20', { rnd: seq(face(20, 20)) }); ok(r.crit && !r.fumble, '20 natural é crítico'); }
{ const r = roll('1d20+10', { rnd: seq(face(1, 20)) }); ok(r.fumble && !r.crit && r.total === 11, '1 natural é falha crítica (mesmo com bônus)'); }
{ const r = roll('2d6', { rnd: seq(face(6, 6)) }); ok(!r.crit, '2d6 somados não marcam crítico'); }
{ const r = roll('4d6dl1', { rnd: seq(face(1, 6), face(4, 6), face(5, 6), face(6, 6)) }); ok(r.total === 15, '4d6dl1 descarta o menor', r); }
{ const r = roll('1d6r2', { rnd: seq(face(1, 6), face(5, 6)) }); ok(r.total === 5 && r.parts[0].rolls[0].was === 1, 'r2: rerrola uma vez quem tirou 2 ou menos', r); }
{ const r = roll('1d7+1d13-2', { rnd: seq(face(7, 7), face(1, 13)) }); ok(r.total === 6, 'dados personalizados e modificador negativo', r); }
{ const r = roll('1d20+@for', { attrs: { FOR: 3 }, rnd: seq(face(10, 20)) }); ok(r.total === 13, '@atributo usa o valor da ficha (sem diferenciar maiúsculas)', r); }
{ const r = roll('1d6!', { rnd: seq(face(6, 6), face(6, 6), face(2, 6)) }); ok(r.total === 14 && r.parts[0].rolls.length === 3, 'explosão no máximo', r); }
{ const r = roll('d%', { rnd: seq(face(42, 100)) }); ok(r.total === 42, 'd% é d100'); }
ok(throws(() => parseRoll('1d1'), /faces/), 'recusa d1');
ok(throws(() => parseRoll('500d6'), /dados/), 'recusa dados demais');
ok(throws(() => parseRoll('1d20+@SOR', { FOR: 1 }), /atributo/), 'atributo que a ficha não tem: explica');
ok(throws(() => parseRoll('bola'), /Não entendi/), 'texto qualquer: explica o formato');
ok(narr(20, 20) === 'Ileso' && narr(9, 20) === 'Muito ferido' && narr(0, 20) === 'Derrotado', 'estados narrativos');

// ---------- mesa ----------
const R = createRpg({ db, get, run, rnd: Math.random, now: () => 1e12 });
const C = 'ch1', members = ['mestre', 'ana', 'beto'];
const op = (uid, d) => R.op(C, uid, d, members);
R.open(C, 'mestre', members);
ok(R.view(C, 'ana').gm === 'mestre' && !R.view(C, 'ana').me_gm && R.view(C, 'mestre').me_gm, 'quem abre é o mestre');
ok(op('ana', { op: 'char.save', char: { name: 'Lyra', cls: 'Maga', level: 3, hp: { max: 18 }, res: { name: 'Mana', max: 30 }, attrs: { INT: 4 }, tags: ['elfa', 'elfa', 'curiosa'] } }).ok, 'jogadora cria ficha');
let lyra = R.view(C, 'ana').chars[0];
ok(lyra.hp.cur === 18 && lyra.res.cur === 30 && lyra.tags.length === 2 && R.view(C, 'ana').active.ana === lyra.id, 'vida/mana cheias, tags sem repetição, ficha ativa', lyra);
op('ana', { op: 'char.save', char: { name: 'Lyra 2' } });
ok(R.view(C, 'ana').chars.length === 2, 'vários personagens por jogador');
ok(op('beto', { op: 'char.hp', id: lyra.id, delta: -5 }).error, 'outro jogador não mexe na ficha alheia');
ok(op('mestre', { op: 'char.hp', id: lyra.id, delta: -25 }).ok && R.view(C, 'ana').chars[0].hp.cur === -7, 'mestre causa dano (pode ficar negativa)');
op('ana', { op: 'char.hp', id: lyra.id, delta: 999 });
ok(R.view(C, 'ana').chars[0].hp.cur === 18, 'cura não passa do máximo');
op('ana', { op: 'char.hp', id: lyra.id, res: true, delta: -10 });
ok(R.view(C, 'ana').chars[0].res.cur === 20, 'gasta mana');
op('ana', { op: 'tags', id: lyra.id, tags: ['ferida', 'em fuga'] });
ok(R.view(C, 'beto').chars[0].tags.join() === 'ferida,em fuga', 'tags editadas na hora aparecem para todos');
op('ana', { op: 'roll', expr: '1d20+@INT', label: 'Arcanismo' });
const lr = R.view(C, 'beto').log.at(-1);
ok(lr.kind === 'roll' && lr.roll.parts.length === 2 && lr.char === lyra.id, 'rolagem com atributo da ficha ativa vai para o histórico de todos', lr);
op('mestre', { op: 'roll', expr: '1d20', secret: true });
ok(R.view(C, 'mestre').log.at(-1).gm && R.view(C, 'ana').log.at(-1).id === lr.id, 'rolagem secreta do mestre não aparece para jogadores');
ok(op('ana', { op: 'roll', expr: '1d20', secret: true }).ok && !R.view(C, 'ana').log.at(-1).gm, 'jogador não faz rolagem secreta');

// ---------- inimigos ----------
ok(op('ana', { op: 'foe.save', foe: { name: 'Goblin' } }).error, 'jogador não cria inimigo');
op('mestre', { op: 'foe.save', foe: { name: 'Dragão', boss: true, mode: 'hidden', hp: { max: 200 }, weak: 'gelo', attacks: 'Sopro 10d6' } });
const drag = R.view(C, 'mestre').foes[0];
ok(!R.view(C, 'ana').foes.length, 'inimigo preparado fica escondido dos jogadores');
op('mestre', { op: 'foe.show', id: drag.id, on: true });
op('mestre', { op: 'foe.hp', id: drag.id, delta: -30 });
let pv = R.view(C, 'ana').foes[0];
ok(pv && pv.boss && pv.dmg === 30 && !pv.hp && !pv.weak && !pv.attacks, 'modo oculto: jogador vê só o dano, sem vida, fraquezas nem ataques', pv);
ok(/sofreu 30/.test(R.view(C, 'ana').log.at(-1).text) && !/200/.test(R.view(C, 'ana').log.at(-1).text), 'histórico do jogador não revela a vida');
op('mestre', { op: 'foe.save', foe: { ...drag, mode: 'narr' } });
pv = R.view(C, 'ana').foes[0];
ok(pv.state === 'Arranhado' && pv.dmg === undefined && !pv.hp && R.view(C, 'mestre').foes[0].hp.cur === 170, 'modo narrativo: só o estado; editar não cura', pv);
op('mestre', { op: 'foe.save', foe: { ...drag, mode: 'show' } });
ok(R.view(C, 'ana').foes[0].hp.cur === 170, 'modo visível: números para todos');
op('mestre', { op: 'foe.dup', id: drag.id });
ok(R.view(C, 'mestre').foes[1].name === 'Dragão 2' && !R.view(C, 'ana').foes[1], 'duplicar cria cópia escondida e numerada');

// ---------- combate ----------
op('beto', { op: 'char.save', char: { name: 'Bruk', attrs: { DES: 2 } } });
op('mestre', { op: 'combat.start' });
let cb = R.view(C, 'mestre').combat;
ok(cb.order.length === 3 && cb.round === 1, 'combate: fichas ativas da chamada + inimigos em cena (não os escondidos)', cb);
ok(R.view(C, 'ana').combat.order.length === 3, 'jogador vê a ordem');
const eLyra = cb.order.find(e => e.ref === lyra.id), eDrag = cb.order.find(e => e.kind === 'f');
ok(op('beto', { op: 'combat.init', id: eLyra.id, set: 30 }).error, 'iniciativa alheia: não');
op('ana', { op: 'combat.init', id: eLyra.id, set: 5 });
op('mestre', { op: 'combat.init', id: eDrag.id, set: 20 });
op('mestre', { op: 'combat.init', all: true });
cb = R.view(C, 'mestre').combat;
ok(cb.order.every(e => e.init != null) && cb.order[0].id === eDrag.id, 'ordem pela iniciativa, mestre rola o resto', cb.order);
op('ana', { op: 'cond.add', id: lyra.id, name: 'Envenenado', turns: 1 });
ok(R.view(C, 'beto').chars[0].conds[0].name === 'Envenenado', 'condição com duração');
const steps = cb.order.length; for (let i = 0; i < steps; i++) op('mestre', { op: 'combat.next' });
ok(R.view(C, 'mestre').combat.round === 2, 'próximo turno avança a rodada');
ok(!R.view(C, 'mestre').chars[0].conds.length, 'condição some quando acaba a duração');
ok(op('ana', { op: 'combat.next' }).error, 'jogador não passa o turno');
op('mestre', { op: 'foe.del', id: drag.id });
ok(R.view(C, 'mestre').combat.order.length === steps - 1, 'inimigo apagado sai do combate');
op('mestre', { op: 'combat.end' });
ok(!R.view(C, 'ana').combat, 'encerrar combate');

// ---------- mestre e config ----------
ok(op('ana', { op: 'gm.set' }).error, 'não assume com o mestre na chamada');
ok(op('ana', { op: 'gm.set' }) && R.op(C, 'ana', { op: 'gm.set' }, ['ana', 'beto']).ok && R.view(C, 'ana').me_gm, 'assume quando o mestre saiu da chamada');
ok(R.op(C, 'ana', { op: 'cfg', attrs: ['Corpo', 'Mente'], attrRoll: '{v}d6' }, ['ana']).ok && R.view(C, 'beto').attrs.join() === 'Corpo,Mente', 'mestre troca os atributos e a rolagem (universal)');
ok(R.op(C, 'ana', { op: 'cfg', attrRoll: 'abc' }, ['ana']).error, 'rolagem de atributo inválida é recusada');
ok(R.op(C, 'beto', { op: 'char.save', char: { name: 'X', img: 'javascript:alert(1)' } }, ['ana', 'beto']).ok && R.view(C, 'ana').chars.at(-1).img === '', 'imagem só de /files, /avatars ou https');

// ---------- D&D 5e: valor do atributo vira modificador ----------
ok(mod(17) === 3 && mod(10) === 0 && mod(8) === -1 && mod(20) === 5 && mod(1) === -5, 'modificador: (valor − 10) ÷ 2, para baixo');
ok(prof(1) === 2 && prof(4) === 2 && prof(5) === 3 && prof(13) === 5 && prof(20) === 6, 'proficiência pelo nível');
{
  const D = 'dnd', m2 = ['gm', 'joa'], o = (u, d) => R.op(D, u, d, m2);
  R.open(D, 'gm', m2);
  ok(R.view(D, 'gm').sys === 'dnd5e' && R.view(D, 'gm').attrRoll === '1d20+{m}', 'mesa nova já é D&D 5e');
  o('joa', { op: 'char.save', char: { name: 'Tor', level: 5, attrs: { FOR: 15, DES: 12 }, abon: { FOR: 2 } } });
  o('joa', { op: 'roll', expr: '1d20+@FOR+@PROF' });
  const parts = R.view(D, 'joa').log.at(-1).roll.parts;
  ok(parts[1].v === 3 && parts[2].v === 3, 'FOR 15 + 2 da raça = 17 → +3 no dado (não +17); proficiência do nível 5 = +3', parts);
  ok(o('joa', { op: 'char.save', char: { name: 'Y', attrs: { FOR: 99 } } }).ok && R.view(D, 'joa').chars.at(-1).attrs.FOR === 30, 'valor do atributo vai até 30');
  o('gm', { op: 'foe.save', foe: { name: 'Lobo', hp: { max: 11 }, ini: 2 } });
  const lobo = R.view(D, 'gm').foes[0];
  o('gm', { op: 'roll', expr: '1d20+4', as: 'f:' + lobo.id });
  ok(R.view(D, 'gm').log.at(-1).who === 'Lobo' && R.view(D, 'gm').log.at(-1).gm && R.view(D, 'joa').log.at(-1)?.who !== 'Lobo', 'mestre rola pelo inimigo; fora de cena, só ele vê');
  ok(o('joa', { op: 'roll', expr: '1d20', as: 'f:' + lobo.id }).error, 'jogador não rola pelo inimigo');
  o('gm', { op: 'foe.show', id: lobo.id, on: true }); o('gm', { op: 'foe.dup', id: lobo.id });
  o('gm', { op: 'combat.start' });
  const cb = R.view(D, 'gm').combat;
  ok(cb.order.length === 2 && cb.order.every(e => Number.isFinite(e.init)), 'começar combate já rola a iniciativa de todos (o lobo fora de cena não entra)', cb.order);
  const first = cb.order[0], second = cb.order[1];
  const foeE = cb.order.find(e => e.kind === 'f');
  o('gm', { op: 'foe.hp', id: foeE.ref, set: 0 });
  if (first.kind === 'c') { o('gm', { op: 'combat.next' }); ok(R.view(D, 'gm').combat.round === 2 && R.view(D, 'gm').combat.cur === first.id, 'inimigo derrotado é pulado no próximo turno'); }
  else { o('gm', { op: 'combat.next' }); ok(R.view(D, 'gm').combat.cur === second.id, 'próximo turno vai para a ficha'); o('gm', { op: 'combat.next' }); ok(R.view(D, 'gm').combat.round === 2 && R.view(D, 'gm').combat.cur === second.id, 'inimigo derrotado é pulado no próximo turno'); }
  // mesa salva antes do sistema de atributos
  run('INSERT INTO rpg_tables(channel_id, data, updated_at) VALUES(?,?,?)', 'velha', JSON.stringify({ v: 1, gm: 'gm', name: 'X', attrs: ['FOR', 'DES', 'CON', 'INT', 'SAB', 'CAR'], conds: [], attrRoll: '1d20+{v}', initRoll: '1d20', chars: [{ id: 'a', owner: 'joa', name: 'A', attrs: { FOR: 3 }, tags: [], hp: { cur: 1, max: 1 } }], active: {}, foes: [], combat: null, log: [] }), 1);
  const V = R.view('velha', 'gm');
  ok(V.sys === 'dnd5e' && V.attrRoll === '1d20+{m}' && V.initRoll === '1d20+@DES' && V.chars[0].abon, 'mesa antiga com atributos de D&D passa para o sistema novo', V);
}

// ---------- perícias, testes pedidos, inspiração, efeitos, reações, fases, inventário, eventos, diário, descanso ----------
{
  const B = 'bg', mm = ['gm', 'ana', 'beto'], o = (u, d) => R.op(B, u, d, mm), V = (u) => R.view(B, u), last = (u) => V(u).log.at(-1);
  R.open(B, 'gm', mm);
  ok(V('ana').skills.length === 18 && V('ana').skills.find(s => s.name === 'Furtividade').attr === 'DES', 'perícias do D&D prontas (configuráveis)');
  o('ana', { op: 'char.save', char: { name: 'Lyra', level: 1, attrs: { FOR: 8, DES: 14, CON: 12, INT: 15, SAB: 10, CAR: 13 }, hp: { max: 20 }, res: { name: 'Mana', max: 10 }, pnotes: 'segredo da Lyra' } });
  o('beto', { op: 'char.save', char: { name: 'Bruk', level: 1, attrs: { FOR: 16, DES: 10 }, hp: { max: 30 } } });
  const lyra = V('ana').chars.find(c => c.name === 'Lyra'), bruk = V('ana').chars.find(c => c.name === 'Bruk');
  ok(V('beto').chars.find(c => c.id === lyra.id).pnotes === undefined && V('gm').chars.find(c => c.id === lyra.id).pnotes === 'segredo da Lyra', 'anotação privada: só a dona e o mestre');
  ok(o('beto', { op: 'char.prof', id: lyra.id, skill: 'Furtividade', on: true }).error, 'perícia treinada de outro: não');
  o('ana', { op: 'char.prof', id: lyra.id, skill: 'Furtividade', on: true });
  o('ana', { op: 'check', key: 'Furtividade', dc: 12 });
  let e = last('ana');
  ok(e.check?.key === 'Furtividade' && e.roll.parts.map(p => p.t).join() === '1d20,@DES,@PROF' && e.roll.parts[1].v === 2 && e.roll.parts[2].v === 2, 'teste: d20 + DES (+2) + proficiência (+2)', e.roll.parts);
  ok(e.check.ok === (e.roll.crit || (!e.roll.fumble && e.roll.total >= 12)), 'sucesso contra a CD (20 natural passa, 1 natural falha)', e.check);
  // teste pedido pelo mestre, com CD escondida
  ok(o('ana', { op: 'ask', key: 'Atletismo', dc: 15 }).error, 'só o mestre pede teste');
  o('gm', { op: 'ask', key: 'Atletismo', dc: 15, dcHidden: true, pass: 'A porta cede.', fail: 'O barulho acorda os guardas.' });
  const ask = V('gm').asks.at(-1);
  ok(ask.targets.length === 2 && V('ana').asks[0].dc === null && V('ana').asks[0].fail === undefined && V('gm').asks.at(-1).dc === 15, 'teste para o grupo; jogador não vê a CD escondida nem as consequências');
  o('ana', { op: 'check', ask: ask.id });
  ok(V('ana').asks[0].res[lyra.id] && last('beto').check.dc === null, 'resposta registrada; a CD continua escondida no histórico', last('beto').check);
  ok(o('ana', { op: 'check', ask: ask.id }).error, 'não repete o teste pedido');
  o('beto', { op: 'check', ask: ask.id, as: 'c:' + bruk.id });
  o('gm', { op: 'ask.close', id: ask.id });
  ok(/Atletismo CD 15: Lyra \d+ [✓✗], Bruk \d+ [✓✗]\. (Sucesso: A porta cede\.|Falha: O barulho acorda os guardas\.)/.test(last('ana').text) && !V('ana').asks.length, 'encerrar: resultado do grupo e a consequência para todos', last('ana').text);
  // rolagem privada
  o('ana', { op: 'roll', expr: '1d20', priv: true });
  ok(last('ana').priv && last('gm').priv && !last('beto').priv, 'rolagem privada: quem rolou e o mestre');
  // inspiração
  ok(o('ana', { op: 'insp', id: lyra.id, delta: 1 }).error, 'jogador não se dá inspiração');
  o('gm', { op: 'insp', id: lyra.id, delta: 1, why: 'boa ideia' });
  ok(V('ana').chars.find(c => c.id === lyra.id).insp === 1 && /ganhou inspiração/.test(last('ana').text), 'mestre dá inspiração (registrado)');
  ok(o('beto', { op: 'insp.use', id: lyra.id, mode: 'adv' }).error, 'só a dona gasta');
  o('ana', { op: 'insp.use', id: lyra.id, mode: 'adv' });
  o('ana', { op: 'roll', expr: '1d20+1' });
  e = last('ana');
  ok(e.roll.adv === 'adv' && e.fx?.includes('Inspiração') && V('ana').chars.find(c => c.id === lyra.id).insp === 0, 'inspiração: vantagem na próxima rolagem de d20', e);
  ok(o('ana', { op: 'insp.use', id: lyra.id, mode: 'reroll' }).error, 'sem inspiração não rola de novo');
  o('gm', { op: 'insp', id: lyra.id, delta: 1 });
  o('ana', { op: 'check', key: 'Arcanismo', dc: 10 });
  const before = last('ana').id;
  o('ana', { op: 'insp.use', id: lyra.id, mode: 'reroll' });
  e = last('ana');
  ok(e.id !== before && /Arcanismo \(inspiração\)/.test(e.label) && e.check?.key === 'Arcanismo', 'inspiração: rola de novo a última (o mesmo teste)', e.label);
  o('gm', { op: 'cfg', insp: { max: 2, reroll: false, adv: true } });
  o('gm', { op: 'insp', id: lyra.id, delta: 1 });
  ok(o('ana', { op: 'insp.use', id: lyra.id, mode: 'reroll' }).error, 'o mestre configura o que a inspiração faz');
  // condições com efeito
  o('gm', { op: 'cond.add', id: bruk.id, name: 'Envenenado' });
  o('beto', { op: 'roll', expr: '1d20+3', as: 'c:' + bruk.id });
  ok(last('beto').roll.adv === 'dis' && last('beto').fx?.includes('Envenenado'), 'envenenado: desvantagem no d20');
  o('beto', { op: 'roll', expr: '2d6', as: 'c:' + bruk.id });
  ok(!last('beto').roll.adv && !last('beto').fx, 'efeito não entra em rolagem sem d20 (dano)');
  o('gm', { op: 'cond.add', id: bruk.id, name: 'Abençoado' });
  o('beto', { op: 'check', key: 'Atletismo', as: 'c:' + bruk.id });
  ok(last('beto').roll.parts.some(p => p.t === '1d4') && last('beto').roll.adv === 'dis', 'abençoado: +1d4 no teste (e o veneno continua)', last('beto').roll.parts.map(p => p.t));
  o('gm', { op: 'cond.add', id: bruk.id, name: 'Invisível' });
  o('beto', { op: 'roll', expr: '1d20', as: 'c:' + bruk.id });
  ok(!last('beto').roll.adv, 'vantagem e desvantagem se anulam');
  // combate: ações por turno, reações, ordem, dano por turno, fases do chefe
  o('gm', { op: 'foe.save', foe: { name: 'Ogro', hp: { max: 100 }, desc: 'Fede.', kind: 'Gigante', phases: [{ name: 'Fúria', at: 50, note: 'ataca duas vezes' }] } });
  const ogro = V('gm').foes[0];
  o('gm', { op: 'foe.show', id: ogro.id, on: true });
  o('gm', { op: 'combat.start' });
  let C = V('gm').combat; const eBruk = C.order.find(x => x.ref === bruk.id), eOgro = C.order.find(x => x.ref === ogro.id);
  o('beto', { op: 'eco', id: eBruk.id, name: 'Ação' });
  ok(V('ana').combat.order.find(x => x.id === eBruk.id).used.includes('Ação'), 'ação gasta aparece para todos');
  ok(o('ana', { op: 'eco', id: eBruk.id, name: 'Ação' }).error, 'ação de outro: não');
  o('gm', { op: 'react.offer', char: bruk.id, name: 'Proteger aliado', text: 'o ogro ataca a Lyra' });
  ok(V('beto').offers.length === 1 && V('ana').offers.length === 0, 'reação oferecida aparece só para o dono da ficha');
  ok(o('gm', { op: 'react.offer', char: bruk.id, name: 'Voar' }).error, 'só reações permitidas pela mesa');
  o('beto', { op: 'react.answer', id: V('beto').offers[0].id, accept: true });
  ok(V('ana').combat.order.find(x => x.id === eBruk.id).used.includes('Reação') && /Bruk reagiu: Proteger aliado/.test(last('ana').text), 'aceitou: gasta a reação e fica no histórico');
  o('gm', { op: 'react.offer', char: bruk.id, name: 'Contra-ataque' });
  ok(o('beto', { op: 'react.answer', id: V('beto').offers[0].id, accept: true }).error, 'reação já usada na rodada: não');
  const i0 = C.order.findIndex(x => x.id === eOgro.id);
  o('gm', { op: 'combat.move', id: eOgro.id, dir: i0 === 0 ? 1 : -1 });
  ok(V('gm').combat.order.findIndex(x => x.id === eOgro.id) === (i0 === 0 ? 1 : i0 - 1), 'mestre ajusta a ordem');
  o('gm', { op: 'cond.add', kind: 'f', id: ogro.id, name: 'Queimando' });
  const hp0 = V('gm').foes[0].hp.cur;
  o('gm', { op: 'combat.next' }); for (let k = 0; k < 4 && V('gm').combat.cur !== eOgro.id; k++) o('gm', { op: 'combat.next' }); // pelo menos um turno passa (a ordem sai das rolagens)
  if (V('gm').combat.cur !== eOgro.id) o('gm', { op: 'combat.next' });
  ok(V('gm').foes[0].hp.cur < hp0, 'queimando: dano no começo do turno', { hp0, now: V('gm').foes[0].hp.cur });
  o('gm', { op: 'foe.hp', id: ogro.id, set: 40 });
  ok(V('ana').foes[0].phaseName === 'Fúria' && V('ana').foes[0].desc === 'Fede.' && !V('ana').log.some(x => /duas vezes/.test(x.text)) && V('gm').log.some(x => /duas vezes/.test(x.text)), 'chefe muda de fase sozinho; o que muda é só do mestre');
  // inventário
  o('ana', { op: 'item.save', char: lyra.id, item: { name: 'Poção de cura', kind: 'pocao', qty: 2, cons: true, heal: '2d4+2' } });
  ok(o('ana', { op: 'item.save', char: lyra.id, item: { name: 'X', heal: 'bola' } }).error, 'cura inválida é recusada');
  o('gm', { op: 'char.hp', id: lyra.id, delta: -15 });
  const pot = V('ana').chars.find(c => c.id === lyra.id).items[0];
  o('ana', { op: 'item.use', char: lyra.id, id: pot.id });
  const ly = V('ana').chars.find(c => c.id === lyra.id);
  ok(ly.hp.cur > 5 && ly.items[0].qty === 1 && /usou Poção de cura: \+\d+ de vida/.test(last('beto').text), 'poção: cura e gasta uma', ly.hp);
  o('ana', { op: 'item.give', char: lyra.id, id: pot.id, to: bruk.id });
  ok(!V('ana').chars.find(c => c.id === lyra.id).items.length && V('ana').chars.find(c => c.id === bruk.id).items[0].name === 'Poção de cura', 'entregar item a outra ficha');
  o('gm', { op: 'item.save', char: lyra.id, item: { name: 'Espada longa', kind: 'arma', props: '1d8 cortante' } });
  ok(/Lyra recebeu Espada longa/.test(last('ana').text), 'mestre entrega item (registrado)');
  ok(o('beto', { op: 'item.save', char: lyra.id, item: { name: 'Roubo' } }).error, 'inventário de outro: não');
  const sw = V('ana').chars.find(c => c.id === lyra.id).items[0];
  o('ana', { op: 'item.eq', char: lyra.id, id: sw.id });
  ok(V('ana').chars.find(c => c.id === lyra.id).items[0].eq, 'equipar');
  // habilidades e magias
  o('ana', { op: 'abil.save', char: lyra.id, abil: { name: 'Mísseis mágicos', kind: 'magia', cost: 3, roll: '3d4+3' } });
  const mm1 = V('ana').chars.find(c => c.id === lyra.id).abil[0];
  o('ana', { op: 'abil.use', char: lyra.id, id: mm1.id });
  ok(V('ana').chars.find(c => c.id === lyra.id).res.cur === 7 && /Mísseis mágicos \(−3 mana\)/.test(last('ana').label), 'magia gasta mana e rola', last('ana').label);
  o('ana', { op: 'abil.use', char: lyra.id, id: mm1.id }); o('ana', { op: 'abil.use', char: lyra.id, id: mm1.id });
  ok(o('ana', { op: 'abil.use', char: lyra.id, id: mm1.id }).error, 'sem mana: não usa');
  // momento decisivo
  o('gm', { op: 'combat.end' });
  ok(o('ana', { op: 'ev.save', ev: { title: 'X', options: ['a'] } }).error, 'só o mestre cria momentos decisivos');
  o('gm', { op: 'ev.save', ev: { title: 'O guarda desconfia', text: 'Ele bloqueia o portão.', options: ['Convencer', 'Lutar', 'Fugir'], check: { key: 'Persuasão', dc: 13, fail: 'Ele chama reforços.' } } });
  const ev = V('ana').events[0];
  ok(ev.open && ev.options.length === 3 && V('ana').asks.at(-1).label === 'O guarda desconfia', 'momento decisivo com opções e teste ligado');
  o('ana', { op: 'ev.vote', id: ev.id, opt: 0 }); o('beto', { op: 'ev.vote', id: ev.id, opt: 0 }); o('beto', { op: 'ev.vote', id: ev.id, opt: 2 });
  ok(V('gm').events[0].votes.beto === 2, 'voto pode mudar');
  o('gm', { op: 'ev.close', id: ev.id, text: 'O portão se abre.' });
  ok(/Decisão: Convencer|Decisão: Fugir/.test(last('ana').text) && V('ana').journal.some(j => j.kind === 'decisao' && /O portão se abre/.test(j.text)), 'decisão registrada no histórico e no diário', last('ana').text);
  // diário
  ok(o('ana', { op: 'jr.save', entry: { kind: 'missao', title: 'X' } }).error && o('ana', { op: 'jr.save', entry: { kind: 'pista', title: 'Pegadas de lobo' } }).ok, 'jogador anota pistas; missões são do mestre');
  o('gm', { op: 'jr.save', entry: { kind: 'missao', title: 'Resgatar o ferreiro' } });
  o('gm', { op: 'jr.save', entry: { kind: 'nota', title: 'O ferreiro é o vilão', priv: true } });
  ok(V('ana').journal.some(j => j.title === 'Resgatar o ferreiro' && j.status === 'ativa') && !V('ana').journal.some(j => /vilão/.test(j.title)) && V('gm').journal.some(j => /vilão/.test(j.title)), 'missão ativa para todos; anotação privada só do mestre');
  const pista = V('gm').journal.find(j => j.kind === 'pista');
  ok(o('beto', { op: 'jr.del', id: pista.id }).error && o('ana', { op: 'jr.del', id: pista.id }).ok, 'apaga só quem escreveu (ou o mestre)');
  // descanso
  o('gm', { op: 'char.hp', id: bruk.id, set: 2 });
  o('gm', { op: 'rest', kind: 'short' });
  ok(V('ana').chars.find(c => c.id === bruk.id).hp.cur === 2 + Math.ceil(30 * .25) && V('ana').chars.find(c => c.id === bruk.id).conds.length === 3, 'descanso curto: um quarto da vida, condições ficam');
  o('gm', { op: 'rest', kind: 'long' });
  const bk = V('ana').chars.find(c => c.id === bruk.id), lx = V('ana').chars.find(c => c.id === lyra.id);
  ok(bk.hp.cur === 30 && !bk.conds.length && lx.res.cur === 10 && /Descanso longo/.test(last('ana').text), 'descanso longo: vida e mana cheias, condições somem');
  ok(o('ana', { op: 'rest', kind: 'long' }).error, 'só o mestre manda descansar');
  ok(R.op(B, 'gm', { op: 'cfg', conds: [{ name: 'Gelado', adv: 'dis', tick: '1d6', bonus: '-1' }] }, mm).ok && V('ana').conds[0].bonus === '-1', 'mestre cria condição com efeitos');
  ok(R.op(B, 'gm', { op: 'cfg', conds: [{ name: 'Ruim', tick: 'abc' }] }, mm).error, 'efeito inválido é recusado');
}

// ---------- sistemas, atributos do mestre, condições com efeito, cenas e canais da campanha ----------
{
  db.exec('CREATE TABLE IF NOT EXISTS channels(id TEXT PRIMARY KEY, guild_id TEXT, type INTEGER)');
  for (const [id, g, t] of [['sala', 'g1', 2], ['rolagens', 'g1', 0], ['cenas', 'g1', 16], ['outro', 'g2', 0], ['cat', 'g1', 4]]) run('INSERT INTO channels VALUES(?,?,?)', id, g, t);
  let k3 = 0; // dado sempre no meio; ids diferentes
  const R3 = createRpg({ db, get, run, rnd: () => 0.5 + (k3++ % 1000) * 1e-7 }), mm = ['gm', 'ana'], o = (u, d) => R3.op('sala', u, d, mm), V = (u) => R3.view('sala', u);
  R3.open('sala', 'gm', mm);
  ok(V('gm').setup === false && V('gm').systems.some(s => s.id === 'op') && !V('ana').systems, 'mesa nova pergunta o sistema ao mestre (só ele vê a lista)');
  const cs = V('gm').conds;
  ok(cs.some(c => c.name === 'Abençoado' && c.good === true) && cs.some(c => c.name === 'Protegido' && c.vs === 'dis') && cs.some(c => c.name === 'Envenenado' && c.good === false), 'condições benéficas e prejudiciais prontas', cs.map(c => c.name));
  ok(o('ana', { op: 'preset', id: 'op' }).error && o('gm', { op: 'preset', id: 'op' }).ok, 'só o mestre escolhe o sistema');
  let v = V('ana');
  ok(v.attrs.join() === 'AGI,FOR,INT,PRE,VIG' && v.attrNames.PRE === 'Presença' && v.range.max === 5 && v.setup && v.skills.some(s => s.name === 'Ocultismo'), 'Ordem Paranormal: atributos, nomes, faixa e perícias', v.attrs);
  o('ana', { op: 'char.save', char: { name: 'Dante', attrs: { AGI: 2, FOR: 9, INT: 1, PRE: 3, VIG: 0 }, hp: { max: 20 } } });
  const dante = V('ana').chars[0];
  ok(dante.attrs.FOR === 5 && dante.attrs.VIG === 0, 'valor do atributo fica na faixa do sistema (0 a 5)', dante.attrs);
  o('ana', { op: 'char.prof', id: dante.id, skill: 'Luta', on: true });
  o('ana', { op: 'check', key: 'Luta' });
  let r = V('ana').log.filter(e => e.kind === 'roll').at(-1).roll;
  ok(r.expr === '5d20kh1+@PROF' && r.parts[0].rolls.length === 5 && r.parts[1].v === 5, 'teste em Ordem Paranormal: tantos d20 quanto o atributo, fica o maior, +5 treinado', r.expr);
  o('ana', { op: 'check', key: 'VIG' });
  r = V('ana').log.filter(e => e.kind === 'roll').at(-1).roll;
  ok(r.expr === '2d20kl1', 'atributo 0: rola 2 e fica o menor', r.expr);
  // mestre edita os atributos: renomeia, cria, tira
  ok(o('gm', { op: 'attrs', list: [{ k: 'FORÇA', name: 'Força bruta', from: 'FOR' }, { k: 'AGI', name: 'Agilidade', from: 'AGI' }, { k: 'SOR', name: 'Sorte' }] }).ok, 'mestre edita os atributos');
  v = V('ana'); const d2 = v.chars[0];
  ok(v.attrs.join() === 'FORÇA,AGI,SOR' && d2.attrs['FORÇA'] === 5 && d2.attrs.SOR === 1 && !('PRE' in d2.attrs) && v.skills.find(s => s.name === 'Luta').attr === 'FORÇA' && v.preset === 'custom', 'renomear leva o valor; novo nasce com o inicial; tirado some; perícia segue', { attrs: d2.attrs, p: v.preset });
  ok(o('gm', { op: 'attrs', list: [{ k: 'A' }, { k: 'a' }] }).error, 'siglas repetidas são recusadas');
  // condições: em quais rolagens valem
  o('gm', { op: 'preset', id: 'dnd5e' });
  o('ana', { op: 'cond.add', id: dante.id, name: 'Focado' });
  ok(/Vantagem nos ataques/.test(V('ana').log.filter(e => e.kind === 'cond').at(-1).text), 'o histórico diz o que a condição faz');
  o('ana', { op: 'roll', expr: '1d20+2' });
  ok(V('ana').log.at(-1).roll.adv === 'adv' && V('ana').log.at(-1).fx.includes('Focado'), 'Focado: vantagem no ataque');
  o('ana', { op: 'check', key: 'Atletismo' });
  ok(!V('ana').log.at(-1).roll.adv, 'Focado não vale em teste');
  o('ana', { op: 'cond.del', id: dante.id, name: 'Focado' }); o('ana', { op: 'cond.add', id: dante.id, name: 'Determinado' }); o('ana', { op: 'check', key: 'Atletismo' });
  ok(V('ana').log.at(-1).roll.adv === 'adv', 'Determinado: vantagem no teste');
  // regenerando e perder a vez, no começo do turno
  o('gm', { op: 'char.hp', id: dante.id, set: 10 }); o('ana', { op: 'cond.add', id: dante.id, name: 'Regenerando' }); o('ana', { op: 'cond.add', id: dante.id, name: 'Atordoado' });
  o('gm', { op: 'combat.start' }); o('gm', { op: 'combat.next' });
  v = V('ana');
  ok(v.chars[0].hp.cur === 13 && v.log.some(e => /recuperou 3 \(regenerando\)/.test(e.text)) && v.log.some(e => /atordoado: perde a vez/.test(e.text)), 'Regenerando cura no turno; Atordoado avisa que perde a vez', v.log.slice(-4).map(e => e.text));
  o('gm', { op: 'combat.end' });
  // canais da campanha
  ok(o('gm', { op: 'links.set', links: { dados: 'outro' } }).error && o('gm', { op: 'links.set', links: { dados: 'cat' } }).error, 'só canais de texto do mesmo servidor');
  ok(o('ana', { op: 'links.set', links: { dados: 'rolagens' } }).error && o('gm', { op: 'links.set', links: { dados: 'rolagens', cenas: 'cenas' } }).ok, 'só o mestre liga os canais');
  let res = o('ana', { op: 'roll', expr: '1d20+3', label: 'Ataque' });
  ok(res.posts.length === 1 && res.posts[0].channel_id === 'rolagens' && /Ataque.*\*\*14\*\*/.test(res.posts[0].content) && res.posts[0].uid === 'ana', 'rolagem pública vai para o canal de rolagens', res.posts);
  ok(o('ana', { op: 'roll', expr: '1d20', priv: true }).posts.length === 0 && o('gm', { op: 'roll', expr: '1d20', secret: true }).posts.length === 0, 'privada e secreta não vão para o canal');
  // rolando como: sem ficha sai o apelido de quem rolou (antes saía "Mestre"); "Mestre" só o mestre, escolhendo
  db.exec("CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, username TEXT, display_name TEXT); CREATE TABLE IF NOT EXISTS members(guild_id TEXT, user_id TEXT, nickname TEXT)");
  for (const [id, u, d] of [['gm', 'mestre1', 'Gui'], ['ana', 'ana1', 'Ana'], ['caio', 'caio1', null], ['dora', 'dora1', 'Dora']]) run('INSERT INTO users VALUES(?,?,?)', id, u, d);
  for (const [g, u, n] of [['g1', 'ana', 'Aninha'], ['g2', 'caio', 'Caião'], ['g1', 'dora', '  ']]) run('INSERT INTO members VALUES(?,?,?)', g, u, n);
  const o4 = (u, d) => R3.op('sala', u, d, ['gm', 'ana', 'caio', 'dora']), dice = (r) => r.posts?.[0]?.content.split('**')[1];
  ok(dice(o4('caio', { op: 'roll', expr: '1d20' })) === 'caio1' && V('caio').log.at(-1).who === 'caio1', 'jogador sem ficha: sai o nome dele (sem apelido neste servidor nem nome de exibição: o usuário), não "Mestre"', V('caio').log.at(-1));
  ok(dice(o4('dora', { op: 'roll', expr: '1d20' })) === 'Dora', 'apelido em branco: nome de exibição');
  ok(dice(o4('ana', { op: 'roll', expr: '1d20' })) === 'Dante' && dice(o4('ana', { op: 'roll', expr: '1d20', as: 'c:' + dante.id })) === 'Dante', 'jogador com ficha: sai o personagem');
  ok(dice(o4('ana', { op: 'roll', expr: '1d20', as: 'me' })) === 'Aninha' && !V('ana').log.at(-1).char, 'jogador com ficha escolhendo ele mesmo: o apelido no servidor, sem ficha');
  ok(dice(o4('gm', { op: 'roll', expr: '1d20' })) === 'Gui' && dice(o4('gm', { op: 'roll', expr: '1d20', as: 'me' })) === 'Gui', 'mestre sem ficha: por padrão sai o nome dele');
  res = o4('gm', { op: 'roll', expr: '1d20', as: 'gm', label: 'Goblin' });
  ok(dice(res) === 'Mestre' && V('gm').log.at(-1).asGM && V('ana').log.at(-1).who === 'Mestre', '"Mestre" só quando o mestre escolhe');
  ok(/Só o mestre/.test(o4('ana', { op: 'roll', expr: '1d20', as: 'gm' }).error || '') && /Só o mestre/.test(o4('caio', { op: 'roll', expr: '1d20', as: 'gm' }).error || ''), 'jogador não rola como Mestre');
  ok(/ficha/.test(o4('caio', { op: 'check', key: 'Atletismo', as: 'me' }).error || ''), 'teste de perícia sem ficha: pede uma ficha');
  // cenas preparadas pelo mestre
  res = o('gm', { op: 'scene.save', scene: { title: 'A taverna', text: 'Cheiro de cerveja velha.', img: '/files/taverna.png', kind: 'lugar' } });
  ok(res.ok && !res.posts.length && !V('ana').scenes.length && V('gm').scenes.length === 1, 'cena preparada fica escondida dos jogadores');
  res = o('gm', { op: 'scene.show', id: V('gm').scenes[0].id });
  ok(V('ana').scene?.title === 'A taverna' && res.posts.length === 1 && res.posts[0].channel_id === 'cenas' && res.posts[0].img === '/files/taverna.png', 'mostrar: aparece para todos e vai para o canal de cenas');
  ok(o('gm', { op: 'scene.show', id: V('gm').scenes[0].id }).posts.length === 0, 'mostrar de novo não repete no canal');
  ok(o('ana', { op: 'scene.hide' }).error && o('gm', { op: 'scene.hide' }).ok && V('ana').scene === null, 'só o mestre tira a cena');
  ok(o('ana', { op: 'char.present', id: dante.id }).ok && V('gm').scene?.title === 'Dante', 'jogador apresenta o próprio personagem');
}
// mesa antiga (condições em texto): ganha os efeitos novos e as benéficas
{
  const old = { v: 1, gm: 'gm', name: 'Velha', attrs: ['FOR', 'DES', 'CON', 'INT', 'SAB', 'CAR'], conds: ['Envenenado', { name: 'Cego', desc: 'meu texto', adv: 'dis' }, 'Minha'], attrRoll: '1d20+{v}', initRoll: '1d20', chars: [], active: {}, foes: [], combat: null, log: [] };
  run('INSERT INTO rpg_tables VALUES(?,?,?)', 'antiga-x', JSON.stringify(old), 1);
  const R4 = createRpg({ db, get, run }), v = R4.view('antiga-x', 'gm');
  const cego = v.conds.find(c => c.name === 'Cego');
  ok(cego.desc === 'meu texto' && cego.on === 'atk' && cego.vs === 'adv' && v.conds.some(c => c.name === 'Minha') && v.conds.some(c => c.name === 'Abençoado' && c.good) && v.setup === true, 'mesa antiga: mantém o texto do mestre, ganha efeitos e as benéficas', v.conds.map(c => c.name));
}

// ---------- persistência ----------
R.flush(); // o desligamento do servidor grava o que estava esperando (server/index.js shutdown)
const R2 = createRpg({ db, get, run });
ok(R2.view(C, 'ana').chars.length === 4 && R2.view(C, 'ana').me_gm, 'mesa volta do banco (servidor reiniciou)');
R2.open(C, 'beto', ['beto']);
ok(R2.view(C, 'beto').me_gm, 'reabrir sem o mestre na chamada: quem abriu assume');
ok(R2.canClose(C, 'beto', ['beto', 'ana']) && !R2.canClose(C, 'ana', ['beto', 'ana']), 'só o mestre fecha a mesa');

// ---------- peso por dado (radar M4) ----------
{
  for (let i = 0; i < 250; i++) R2.op(C, 'beto', { op: 'roll', expr: '1d20', label: 'x' + i }, ['beto', 'ana']);
  const v = R2.view(C, 'ana'), last = v.log.at(-1);
  ok(v.log.length <= 100 && /x249/.test(JSON.stringify(last)), 'cada pessoa recebe só o fim do histórico (o que o app mostra)', v.log.length);
  R2.flush();
  const before = get('SELECT data FROM rpg_tables WHERE channel_id=?', C).data;
  R2.op(C, 'beto', { op: 'roll', expr: '1d20', label: 'depois' }, ['beto', 'ana']);
  ok(get('SELECT data FROM rpg_tables WHERE channel_id=?', C).data === before, 'o dado não regrava a mesa na hora (junta as ações)');
  R2.flush();
  ok(/depois/.test(JSON.stringify(JSON.parse(get('SELECT data FROM rpg_tables WHERE channel_id=?', C).data).log.at(-1))), 'flush grava a última ação');
}

// ---------- modelos de ficha: campos, "quem vê"/"quem edita" no servidor e troca de modelo sem perder nada ----------
{
  let k4 = 0;
  const R4 = createRpg({ db, get, run, rnd: () => (k4++ % 100000) / 100000 }), mm = ['gm', 'ana', 'bia'], o = (u, d) => R4.op('modelos', u, d, mm), V = (u) => R4.view('modelos', u);
  R4.open('modelos', 'gm', mm);
  const fid = (u, name) => V(u).fields.find(f => f.name === name)?.id;
  ok(V('gm').systems.some(s => s.id === 't20' && s.fields.includes('PM')) && V('gm').systems.find(s => s.id === 'dnd5e').credit.includes('SRD 5.1'), 'modelos prontos: Tormenta20 na lista, D&D com o crédito do SRD');
  ok(V('ana').fields.some(f => f.name === 'CA' && f.type === 'num' && f.def === 10), 'mesa nova (D&D 5e) já vem com os campos do modelo');
  o('gm', { op: 'preset', id: 'op' });
  ok(V('ana').fields.map(f => f.name).join() === 'Origem,Classe,Trilha,NEX,Patente,Pontos de prestígio,PE,Sanidade,Defesa,Deslocamento (m),Proteção e resistências,Limite de itens categoria I,Limite de itens categoria II,Limite de itens categoria III,Limite de itens categoria IV', 'Ordem Paranormal: NEX, PE, Sanidade, Defesa, Patente, Trilha e limites de itens', V('ana').fields.map(f => f.name));
  ok(V('ana').fields.filter(f => /^Limite de itens/.test(f.name)).every(f => f.type === 'num' && f.edit === 'gm' && f.def === null && f.group === 'Inventário'), 'limites de itens por categoria: número que o mestre preenche, sem valor pronto');
  // o mestre acrescenta um campo só do mestre e um que só ele edita, mas o dono vê
  const keep = V('gm').fields;
  ok(o('ana', { op: 'fields', list: keep }).error, 'só o mestre mexe nos campos');
  ok(o('gm', { op: 'fields', list: [...keep, { name: 'Segredo', type: 'long', vis: 'gm' }, { name: 'Marca', type: 'text', vis: 'owner', edit: 'gm' }, { name: 'Lealdade', type: 'num', min: 0, max: 10, def: 5 }] }).ok, 'mestre acrescenta campos');
  const ids = Object.fromEntries(['NEX', 'PE', 'Sanidade', 'Defesa', 'Classe', 'Segredo', 'Marca', 'Lealdade', 'Trilha'].map(n => [n, fid('gm', n)]));
  ok(!fid('ana', 'Segredo') && fid('ana', 'Marca') && ids.Segredo, 'campo só do mestre: o jogador nem vê que existe');
  o('ana', { op: 'char.save', char: { name: 'Dante', attrs: { AGI: 3, FOR: 2, INT: 1, PRE: 2, VIG: 2 }, hp: { max: 20 }, fv: { [ids.NEX]: '25%', [ids.PE]: { cur: 4, max: 6 }, [ids.Classe]: 'Mago', [ids.Defesa]: 14, [ids.Trilha]: 'Atirador de elite', [ids.Segredo]: 'tentativa', [ids.Marca]: 'tentativa' } } });
  let dante = V('gm').chars.find(c => c.name === 'Dante');
  ok(dante.fv[ids.NEX] === '25%' && dante.fv[ids.PE].cur === 4 && dante.fv[ids.PE].max === 6 && dante.fv[ids.Defesa] === 14 && dante.fv[ids.Lealdade] === 5, 'valores do jogador entram; o que ele não mandou nasce com o inicial', dante.fv);
  ok(dante.fv[ids.Classe] === '', 'lista: opção que não existe não entra');
  ok(dante.fv[ids.Segredo] === '' && dante.fv[ids.Marca] === '', 'o jogador não escreve no campo só do mestre nem no que só o mestre edita');
  o('gm', { op: 'char.save', char: { ...dante, fv: { ...dante.fv, [ids.Segredo]: 'É o traidor', [ids.Marca]: 'Sigilo azul' } } });
  const sa = V('ana').chars.find(c => c.name === 'Dante'), sb = V('bia').chars.find(c => c.name === 'Dante');
  ok(!(ids.Segredo in sa.fv) && !JSON.stringify(V('ana')).includes('traidor') && !JSON.stringify(V('bia')).includes('traidor'), 'quem vê: só do mestre não sai do servidor (nem para o dono)');
  ok(sa.fv[ids.Marca] === 'Sigilo azul' && !(ids.Marca in sb.fv) && !JSON.stringify(V('bia')).includes('Sigilo'), 'quem vê: "dono e mestre" chega ao dono e não aos outros');
  ok(sb.fv[ids.NEX] === '25%', 'campo de todos: os outros veem');
  // o dono salva a ficha (sem os campos que não vê): nada do mestre se perde
  o('ana', { op: 'char.save', char: { ...sa, fv: { ...sa.fv, [ids.Marca]: 'trocada', [ids.NEX]: '30%' } } });
  dante = V('gm').chars.find(c => c.name === 'Dante');
  ok(dante.fv[ids.Segredo] === 'É o traidor' && dante.fv[ids.Marca] === 'Sigilo azul' && dante.fv[ids.NEX] === '30%', 'o dono salva: muda o que pode, o resto fica', dante.fv);
  ok(o('bia', { op: 'char.save', char: { id: dante.id, name: 'x' } }).error, 'outro jogador não salva a ficha alheia');
  ok(o('ana', { op: 'char.field', id: dante.id, fid: ids.PE, v: { cur: 2, max: 6 } }).ok && V('ana').chars.find(c => c.id === dante.id).fv[ids.PE].cur === 2, 'barra direto da ficha (PE gasto)');
  ok(o('ana', { op: 'char.field', id: dante.id, fid: ids.Marca, v: 'x' }).error && o('ana', { op: 'char.field', id: dante.id, fid: ids.Segredo, v: 'x' }).error && o('bia', { op: 'char.field', id: dante.id, fid: ids.PE, v: { cur: 0, max: 6 } }).error, 'direto da ficha: mesmas regras (o mestre preenche, só do mestre, ficha alheia)');
  o('ana', { op: 'char.field', id: dante.id, fid: ids.PE, v: { cur: 4, max: 6 } });
  // valor fora da faixa é cortado; a barra respeita o máximo
  o('gm', { op: 'char.save', char: { ...dante, fv: { ...dante.fv, [ids.Lealdade]: 99, [ids.PE]: { cur: 50, max: 8 } } } });
  dante = V('gm').chars.find(c => c.name === 'Dante');
  ok(dante.fv[ids.Lealdade] === 10 && dante.fv[ids.PE].cur === 8, 'número na faixa do campo; barra não passa do máximo', dante.fv);
  // mestre muda o tipo de um campo: o que não cabe vai para "Campos antigos"
  o('gm', { op: 'fields', list: V('gm').fields.map(f => (f.name === 'Trilha' ? { ...f, type: 'num' } : f)) });
  dante = V('gm').chars.find(c => c.name === 'Dante');
  ok(typeof dante.fv[ids.Trilha] !== 'string' && dante.oldf.some(x => x.name === 'Trilha' && x.v === 'Atirador de elite'), 'tipo novo que não cabe: o valor vai para os campos antigos', dante.oldf);
  // troca para Tormenta20: Defesa e Deslocamento ficam; NEX, PE, Sanidade, Segredo... vão para os campos antigos; atributos que saem também
  o('gm', { op: 'preset', id: 't20' });
  let v = V('gm'); dante = v.chars.find(c => c.name === 'Dante');
  ok(v.attrs.join() === 'FOR,DES,CON,INT,SAB,CAR' && v.range.min === -5 && v.attrRoll === '1d20+{v}' && v.skills.some(s => s.name === 'Misticismo') && v.trained === 2, 'Tormenta20: atributos (o valor é o modificador), perícias e +2 treinado');
  const t20 = Object.fromEntries(v.fields.map(f => [f.name, f.id]));
  ok(dante.fv[t20.Defesa] === 14 && dante.fv[t20['Deslocamento (m)']] === 9, 'mesmo nome: o valor segue (Defesa 14)', dante.fv);
  const of = Object.fromEntries(dante.oldf.map(x => [x.name, x]));
  ok(of.NEX?.v === '30%' && of.PE?.v.max === 8 && of.Segredo?.v === 'É o traidor' && of.Segredo.vis === 'gm' && of['Agilidade (AGI)']?.v === 3 && of['Presença (PRE)']?.v === 2, 'o que o modelo novo não tem vai para "Campos antigos" (com o "quem vê" de antes)', Object.keys(of));
  ok(!JSON.stringify(V('ana')).includes('traidor') && V('ana').chars.find(c => c.name === 'Dante').oldf.some(x => x.name === 'NEX') && !V('bia').chars.find(c => c.name === 'Dante').oldf.length, 'campos antigos: o dono vê os dele (menos os do mestre); os outros, nada');
  // volta para Ordem Paranormal: o que estava guardado volta para os campos de mesmo nome
  o('gm', { op: 'preset', id: 'op' });
  v = V('gm'); dante = v.chars.find(c => c.name === 'Dante');
  const op2 = Object.fromEntries(v.fields.map(f => [f.name, f.id]));
  ok(dante.fv[op2.NEX] === '30%' && dante.fv[op2.PE].max === 8 && dante.fv[op2.Defesa] === 14 && dante.attrs.AGI === 3 && dante.attrs.PRE === 2, 'trocar de volta: valores e atributos guardados voltam', { fv: dante.fv, attrs: dante.attrs });
  ok(!dante.oldf.some(x => x.name === 'NEX' || x.name === 'Agilidade (AGI)'), 'o que voltou sai dos campos antigos');
  ok(dante.fv[op2.Trilha] === 'Atirador de elite', 'a Trilha guardada desde a troca de tipo volta para o campo de texto');
  ok(dante.oldf.some(x => x.name === 'Segredo') && dante.oldf.some(x => x.name === 'Lealdade' && x.v === 10) && !dante.oldf.some(x => /XP|CA|Deslocamento|(DES)/.test(x.name)), 'o que o modelo não tem continua guardado; valor inicial não vira campo antigo', dante.oldf.map(x => x.name));
  // apagar um campo antigo
  const sec = dante.oldf.find(x => x.name === 'Segredo'), tri = dante.oldf.find(x => x.name === 'Lealdade');
  ok(o('ana', { op: 'char.oldf', id: dante.id, oid: sec.id }).error && o('bia', { op: 'char.oldf', id: dante.id, oid: tri.id }).error, 'campo antigo do mestre: o dono não apaga; outro jogador não apaga nada');
  ok(o('ana', { op: 'char.oldf', id: dante.id, oid: tri.id }).ok && !V('gm').chars.find(c => c.name === 'Dante').oldf.some(x => x.name === 'Lealdade'), 'o dono apaga um campo antigo dele');
  // mesa de antes dos modelos (sem fields): ganha os campos do sistema, vazios, e a ficha não perde nada
  run('INSERT INTO rpg_tables VALUES(?,?,?)', 'antiga', JSON.stringify({ v: 1, gm: 'gm', name: 'M', attrs: ['FOR', 'DES', 'CON', 'INT', 'SAB', 'CAR'], conds: [], sys: 'dnd5e', attrRoll: '1d20+{m}', initRoll: '1d20+@DES', chars: [{ id: 'c1', owner: 'ana', name: 'Velha', attrs: { FOR: 12 }, hp: { cur: 5, max: 9 }, conds: [], story: 'antes' }], active: {}, foes: [], combat: null, log: [] }), Date.now());
  const va = R4.view('antiga', 'ana');
  ok(va.fields.some(f => f.name === 'CA') && va.chars[0].story === 'antes' && va.chars[0].attrs.FOR === 12 && va.chars[0].hp.cur === 5, 'mesa antiga: ganha os campos do D&D e a ficha fica como estava');
}

// ---------- modelos de ficha: casos do QA (vazamento de "quem vê" na troca de modelo, bônus de atributo, voltas) ----------
{
  let k5 = 0;
  const R5 = createRpg({ db, get, run, rnd: () => (k5++ % 100000) / 100000 }), mm = ['gm', 'ana', 'bia'], o = (u, d) => R5.op('qa45', u, d, mm), V = (u) => R5.view('qa45', u);
  R5.open('qa45', 'gm', mm);
  const F = () => Object.fromEntries(V('gm').fields.map(f => [f.name, f])), me = (u) => V(u).chars.find(c => c.name === 'Kai');
  const setVis = (name, vis, edit) => o('gm', { op: 'fields', list: V('gm').fields.map(f => (f.name === name ? { ...f, vis, ...(edit ? { edit } : {}) } : f)) });
  // D&D com bônus de atributo e perícias treinadas
  o('ana', { op: 'char.save', char: { name: 'Kai', attrs: { FOR: 15, DES: 14, CON: 13, INT: 10, SAB: 12, CAR: 8 }, abon: { FOR: 2, CON: 1, DES: 2 }, hp: { max: 10 } } });
  let kai = me('gm'); o('ana', { op: 'char.prof', id: kai.id, skill: 'Acrobacia', on: true }); o('ana', { op: 'char.prof', id: kai.id, skill: 'Arcanismo', on: true });
  // Tormenta20: Divindade só do mestre, com valor
  o('gm', { op: 'preset', id: 't20' }); setVis('Divindade', 'gm');
  o('gm', { op: 'char.field', id: kai.id, fid: F().Divindade.id, v: 'Tenebra' });
  const sees = (u) => JSON.stringify(V(u)).includes('Tenebra');
  ok(!sees('ana') && !sees('bia') && sees('gm'), 'T20: Divindade só do mestre');
  o('gm', { op: 'preset', id: 'dnd5e' }); o('gm', { op: 'preset', id: 't20' });
  ok(F().Divindade.vis === 'gm' && !sees('ana') && !sees('bia') && me('gm').fv[F().Divindade.id] === 'Tenebra', 'T20 → D&D → T20: Divindade continua só do mestre (com o valor de volta)', F().Divindade.vis);
  o('gm', { op: 'preset', id: 't20' });
  ok(F().Divindade.vis === 'gm' && !sees('bia'), 'escolher de novo o modelo atual não abre o campo fechado');
  // mesmo nome entre modelos: Origem "dono e mestre" na OP → T20
  o('gm', { op: 'preset', id: 'op' }); setVis('Origem', 'owner'); o('gm', { op: 'char.field', id: kai.id, fid: F().Origem.id, v: 'Ocultista amador' });
  o('gm', { op: 'preset', id: 't20' });
  ok(F().Origem.vis === 'owner' && JSON.stringify(V('ana')).includes('Ocultista amador') && !JSON.stringify(V('bia')).includes('Ocultista amador'), 'OP → T20: Origem "dono e mestre" não abre para os outros');
  // o mestre tira o campo secreto e recria com o mesmo nome para todos: o valor antigo não aparece
  o('gm', { op: 'fields', list: V('gm').fields.filter(f => f.name !== 'Divindade') });
  o('gm', { op: 'fields', list: [...V('gm').fields, { name: 'Divindade', type: 'text', vis: 'all' }] });
  ok(!sees('bia') && !sees('ana') && me('gm').oldf.some(x => x.name === 'Divindade' && x.v === 'Tenebra' && x.vis === 'gm'), 'campo secreto recriado como "Todos": o valor antigo fica guardado só para o mestre');
  // estreitar a faixa e desfazer: o valor guardado volta
  const def = F().Defesa; o('gm', { op: 'char.field', id: kai.id, fid: def.id, v: 18 });
  o('gm', { op: 'fields', list: V('gm').fields.map(f => (f.id === def.id ? { ...f, max: 15 } : f)) });
  o('gm', { op: 'fields', list: V('gm').fields.map(f => (f.id === def.id ? { ...f, max: 99 } : f)) });
  ok(me('gm').fv[def.id] === 18, 'estreitar a faixa e desfazer: o valor volta', me('gm').fv[def.id]);
  // T20 → em branco → D&D: atributos com o bônus e perícias treinadas voltam
  o('gm', { op: 'preset', id: 'op' }); o('gm', { op: 'preset', id: 't20' }); o('gm', { op: 'preset', id: 'livre' }); o('gm', { op: 'preset', id: 'dnd5e' });
  kai = me('gm');
  ok(kai.attrs.FOR === 15 && kai.attrs.DES === 14 && kai.attrs.CON === 13 && kai.abon.FOR === 2 && kai.abon.CON === 1 && kai.abon.DES === 2, 'D&D → OP → T20 → em branco → D&D: atributos e bônus de volta', { attrs: kai.attrs, abon: kai.abon });
  ok(kai.prof.includes('Acrobacia') && kai.prof.includes('Arcanismo'), 'perícias treinadas guardadas voltam a ser treinadas', kai.prof);
  // T20 0 → D&D (vira 1) → T20: volta 0
  o('gm', { op: 'preset', id: 't20' }); kai = me('gm');
  o('gm', { op: 'char.save', char: { ...kai, attrs: { ...kai.attrs, SAB: 0 } } });
  o('gm', { op: 'preset', id: 'dnd5e' }); ok(me('gm').attrs.SAB === 1, 'D&D: 0 vira 1 (mínimo do D&D)');
  o('gm', { op: 'preset', id: 't20' }); ok(me('gm').attrs.SAB === 0, 'T20 → D&D → T20: o 0 volta', me('gm').attrs.SAB);
}

// ---------- modelos de ficha: notas do QA (atributo cortado volta depois de várias trocas; campo fechado vazio segue fechado) ----------
{
  let k6 = 0;
  const R6 = createRpg({ db, get, run, rnd: () => (k6++ % 100000) / 100000 }), mm = ['gm', 'ana', 'bia'], o = (u, d) => R6.op('qa45b', u, d, mm), V = (u) => R6.view('qa45b', u);
  R6.open('qa45b', 'gm', mm);
  const F = () => Object.fromEntries(V('gm').fields.map(f => [f.name, f])), me = () => V('gm').chars.find(c => c.name === 'Ivy');
  o('ana', { op: 'char.save', char: { name: 'Ivy', attrs: { FOR: 15, DES: 14, CON: 13, INT: 10, SAB: 12, CAR: 8 }, abon: { FOR: 2 }, hp: { max: 10 } } });
  o('gm', { op: 'preset', id: 'op' }); o('gm', { op: 'preset', id: 't20' }); o('gm', { op: 'preset', id: 'dnd5e' });
  let ivy = me();
  ok(ivy.attrs.FOR === 15 && ivy.attrs.DES === 14 && ivy.attrs.CON === 13 && ivy.attrs.SAB === 12 && ivy.abon.FOR === 2, 'D&D → OP → T20 → D&D: os atributos voltam aos valores originais', ivy.attrs);
  ok(!ivy.oldf.some(x => /\((FOR|DES|CON|SAB)\)/.test(x.name)), 'e saem dos campos antigos', ivy.oldf.map(x => x.name));
  // corte em cadeia (nota do QA no #48): D&D 16 → T20 (cortado) → OP (cortado de novo) → D&D: volta o 16
  o('bia', { op: 'char.save', char: { name: 'Zed', attrs: { FOR: 16, DES: 10, CON: 10, INT: 10, SAB: 10, CAR: 10 }, hp: { max: 10 } } });
  o('gm', { op: 'preset', id: 't20' }); o('gm', { op: 'preset', id: 'op' }); o('gm', { op: 'preset', id: 'dnd5e' });
  const zed = V('gm').chars.find(c => c.name === 'Zed');
  ok(zed.attrs.FOR === 16 && !zed.oldf.some(x => /\(FOR\)/.test(x.name)), 'D&D → T20 → OP → D&D (cortado duas vezes): volta o original e sai dos campos antigos', { FOR: zed.attrs.FOR, oldf: zed.oldf.map(x => `${x.name}=${x.v}/${x.c}`) });
  // notas do QA no #52. (1) mexido à mão e depois passou por "Em branco" (o atributo some): volta o mexido, não o original
  const ch6 = (n) => V('gm').chars.find(c => c.name === n);
  o('bia', { op: 'char.save', char: { name: 'Lia', attrs: { FOR: 15, DES: 10, CON: 10, INT: 10, SAB: 10, CAR: 10 }, hp: { max: 10 } } });
  o('gm', { op: 'preset', id: 'op' }); o('bia', { op: 'char.save', char: { ...ch6('Lia'), attrs: { ...ch6('Lia').attrs, FOR: 3 } } });
  o('gm', { op: 'preset', id: 'livre' }); o('gm', { op: 'preset', id: 'dnd5e' });
  ok(ch6('Lia').attrs.FOR === 3 && ch6('Lia').oldf.some(x => x.name === 'Força (FOR)' && x.v === 15), 'mexido à mão → em branco → D&D: volta o valor mexido; o original segue em "Campos antigos"', { FOR: ch6('Lia').attrs.FOR, oldf: ch6('Lia').oldf.map(x => `${x.name}=${x.v}`) });
  // sem mexer: D&D 15 → OP (cortado) → em branco → D&D volta o 15, sem guardar o valor cortado de novo
  o('bia', { op: 'char.save', char: { name: 'Teo', attrs: { FOR: 15, DES: 10, CON: 10, INT: 10, SAB: 10, CAR: 10 }, hp: { max: 10 } } });
  o('gm', { op: 'preset', id: 'op' }); o('gm', { op: 'preset', id: 'livre' });
  ok(ch6('Teo').oldf.filter(x => x.name === 'Força (FOR)').length === 1, 'em branco: o FOR cortado não é guardado de novo (o original já está lá)', ch6('Teo').oldf.map(x => `${x.name}=${x.v}/${x.c}`));
  o('gm', { op: 'preset', id: 'dnd5e' });
  ok(ch6('Teo').attrs.FOR === 15 && !ch6('Teo').oldf.some(x => /\(FOR\)/.test(x.name)), 'D&D → OP → em branco → D&D: volta o 15', ch6('Teo').attrs.FOR);
  // (2) valor igual ao inicial do sistema, mas da ficha (T20 FOR 0 → 2d6 → em branco → D&D): fica guardado e volta como numa
  // troca direta (D&D 1, o mínimo); os atributos que o 2d6 pôs no valor inicial e ninguém mexeu não vão para "Campos antigos"
  o('gm', { op: 'preset', id: 't20' });
  o('bia', { op: 'char.save', char: { name: 'Rui', attrs: { FOR: 0, DES: 2, CON: 1, INT: 0, SAB: 0, CAR: 3 }, hp: { max: 10 } } });
  o('gm', { op: 'preset', id: 'd6' }); o('gm', { op: 'preset', id: 'livre' });
  ok(ch6('Rui').oldf.some(x => x.name.includes('(FOR)') && x.v === 0) && ch6('Rui').oldf.some(x => x.name.includes('(INT)') && x.v === 0) && !ch6('Rui').oldf.some(x => /\((FRI|CHA|AST|EST)\)/.test(x.name)), 'em branco: FOR 0 e INT 0 da ficha ficam guardados; os do 2d6 no valor inicial não', ch6('Rui').oldf.map(x => `${x.name}=${x.v}`));
  o('gm', { op: 'preset', id: 'dnd5e' });
  ok(ch6('Rui').attrs.FOR === 1 && ch6('Rui').attrs.INT === 1, 'D&D: o 0 vira 1 (como na troca direta), não o 10 inicial', ch6('Rui').attrs);
  o('gm', { op: 'preset', id: 't20' });
  ok(ch6('Rui').attrs.FOR === 0 && ch6('Rui').attrs.INT === 0 && ch6('Rui').attrs.CAR === 3, 'de volta ao T20: os valores da ficha voltam', ch6('Rui').attrs);
  ok(!JSON.stringify(V('ana')).includes('adef'), 'a marca dos valores iniciais não vai para os jogadores');
  o('gm', { op: 'preset', id: 'dnd5e' });
  // corte não mexido que some num sistema do meio (QA no #54): D&D CON 28 (+2) → T20 10 → OP (sem CON) → T20 volta 10 com o
  // bônus, não o 0 inicial; → OP → D&D volta o 28
  o('bia', { op: 'char.save', char: { name: 'Cid', attrs: { FOR: 10, DES: 10, CON: 28, INT: 10, SAB: 10, CAR: 10 }, abon: { CON: 2 }, hp: { max: 10 } } });
  o('gm', { op: 'preset', id: 't20' }); o('gm', { op: 'preset', id: 'op' }); o('gm', { op: 'preset', id: 't20' });
  ok(ch6('Cid').attrs.CON === 10 && ch6('Cid').abon.CON === 2, 'D&D 28 → T20 → OP → T20: volta o 10 cortado com o bônus', { CON: ch6('Cid').attrs.CON, abon: ch6('Cid').abon });
  o('gm', { op: 'preset', id: 'op' }); o('gm', { op: 'preset', id: 'dnd5e' });
  ok(ch6('Cid').attrs.CON === 28 && ch6('Cid').abon.CON === 2 && !ch6('Cid').oldf.some(x => /\(CON\)/.test(x.name)), '→ OP → D&D: volta o 28 original e sai dos campos antigos', { CON: ch6('Cid').attrs.CON, oldf: ch6('Cid').oldf.map(x => `${x.name}=${x.v}/${x.c}`) });
  // mexeu à mão no valor cortado: o original não volta sozinho (fica guardado)
  o('gm', { op: 'preset', id: 'op' }); ivy = me();
  o('ana', { op: 'char.save', char: { ...ivy, attrs: { ...ivy.attrs, FOR: 3 } } });
  o('gm', { op: 'preset', id: 'dnd5e' }); ivy = me();
  ok(ivy.attrs.FOR === 3 && ivy.oldf.some(x => x.name === 'Força (FOR)' && x.v === 15), 'valor mexido à mão fica; o original segue em "Campos antigos"', { FOR: ivy.attrs.FOR });
  // campo fechado ainda vazio: segue fechado depois de ir a outro modelo e voltar
  o('gm', { op: 'preset', id: 't20' });
  o('gm', { op: 'fields', list: V('gm').fields.map(f => (f.name === 'Divindade' ? { ...f, vis: 'gm', edit: 'gm' } : f)) });
  o('gm', { op: 'preset', id: 'dnd5e' }); o('gm', { op: 'preset', id: 't20' });
  ok(F().Divindade.vis === 'gm' && F().Divindade.edit === 'gm' && !V('ana').fields.some(f => f.name === 'Divindade'), 'campo "só o mestre" vazio: segue só do mestre depois de T20 → D&D → T20', F().Divindade);
  // o mestre abriu o campo de propósito: a troca de modelo respeita
  o('gm', { op: 'fields', list: V('gm').fields.map(f => (f.name === 'Divindade' ? { ...f, vis: 'all', edit: 'owner' } : f)) });
  o('gm', { op: 'preset', id: 'dnd5e' }); o('gm', { op: 'preset', id: 't20' });
  ok(F().Divindade.vis === 'all', 'o mestre abriu o campo vazio: depois da troca continua aberto');
  ok(!JSON.stringify(V('ana')).includes('fmemo'), 'a memória dos campos não vai para os jogadores');
}

console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo');
process.exit(fails ? 1 : 0);
