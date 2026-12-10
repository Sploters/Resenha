// Corridas: pedidos iguais ao mesmo tempo não passam do limite nem contam duas vezes.
// - convite com 1 uso: 6 pessoas entrando juntas, só 1 entra e o convite fica com 1 uso;
// - enquete de uma resposta: 12 votos da mesma pessoa ao mesmo tempo terminam com 1 voto dela; na de várias respostas,
//   cada opção conta a pessoa uma vez;
// - envio de mensagem (uma transação: mensagem + lido + menções): 5 envios juntos com menção, cada um com a sua menção.
// Uso: node scripts/corridas-test.mjs
// tempo-ci: 12
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('corridas', 3634, 41934, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ s: r.status, d: await r.json().catch(() => ({})) }));
const reg = async (n) => { const t = (await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' })).d.token; return { t, id: (await call(t, 'PATCH', '/me', {})).d.id }; };
const ana = await reg('ana'), beto = await reg('beto');
const g = (await call(ana.t, 'POST', '/guilds', { name: 'Turma' })).d;
const open = (await call(ana.t, 'POST', `/guilds/${g.id}/invites`)).d.code; await call(beto.t, 'POST', '/invites/' + open);
const chans = (await call(ana.t, 'GET', `/guilds/${g.id}/channels`)).d;
const text = (Array.isArray(chans) ? chans : []).find(c => c.type === 0) || (await call(ana.t, 'POST', `/guilds/${g.id}/channels`, { name: 'geral', type: 0 })).d;

// convite de 1 uso
const one = (await call(ana.t, 'POST', `/guilds/${g.id}/invites`, { max_uses: 1, new: true })).d.code;
const people = []; for (let i = 0; i < 6; i++) people.push(await reg('p' + i));
const res = await Promise.all(people.map(p => call(p.t, 'POST', '/invites/' + one)));
const inv = (await call(ana.t, 'GET', `/guilds/${g.id}/invites`)).d.find(x => x.code === one);
ok(res.filter(r => r.s === 200).length === 1 && res.filter(r => r.s === 410).length === 5 && inv?.uses === 1, 'convite de 1 uso: 6 juntas, só 1 entra', { st: res.map(r => r.s), uses: inv?.uses });

// enquetes
const poll = async (multi) => (await call(ana.t, 'POST', `/channels/${text.id}/polls`, { question: multi ? 'Quais?' : 'Qual?', options: ['a', 'b', 'c'], duration_h: 0, multi })).d.poll;
const p1 = await poll(false);
await Promise.all(Array.from({ length: 12 }, (_, i) => call(beto.t, 'PUT', `/polls/${p1.id}/vote`, { options: [String(1 + i % 3)] })));
const pollNow = async (pid) => (await call(beto.t, 'GET', `/channels/${text.id}/messages?limit=50`)).d.find(m => m.poll?.id === pid)?.poll;
const s1 = await pollNow(p1.id);
ok(s1 && s1.options.reduce((n, o) => n + o.voters.filter(u => u === beto.id).length, 0) === 1, 'enquete de uma resposta: 12 votos juntos, 1 voto da pessoa', s1?.options);
const p2 = await poll(true);
const r2 = await Promise.all(Array.from({ length: 12 }, () => call(beto.t, 'PUT', `/polls/${p2.id}/vote`, { options: ['1', '2'] })));
const fin = r2.at(-1).d;
ok(r2.every(r => r.s === 200) && fin.options[0].voters.length === 1 && fin.options[1].voters.length === 1 && fin.options[2].voters.length === 0, 'enquete de várias: cada opção conta a pessoa uma vez, sem erro', { st: [...new Set(r2.map(r => r.s))], o: fin.options?.map(o => o.voters.length) });

// envios juntos com menção (o limite é 5 de uma vez): cada mensagem com a sua menção na caixa de entrada
await new Promise(r => setTimeout(r, 4500)); // enche o balde do limite de envio
const sends = await Promise.all(Array.from({ length: 5 }, (_, i) => call(ana.t, 'POST', `/channels/${text.id}/messages`, { content: `<@${beto.id}> junto ${i}` })));
const ids = sends.filter(r => r.s === 200).map(r => r.d.id);
const got = (await call(beto.t, 'GET', '/inbox')).d.map(m => m.id);
ok(ids.length === 5 && sends.every(r => r.d.mentions?.includes(beto.id)), '5 envios juntos: todos entram, cada um marcando a pessoa', sends.map(r => r.s));
ok(ids.every(id => got.includes(id)), 'caixa de entrada com as 5 menções', { got: got.length });

console.log(fails ? `\n${fails} falha(s)` : '\ncorridas: tudo ok');
process.exit(fails ? 1 : 0);
