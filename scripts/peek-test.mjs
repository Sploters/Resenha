// Espiar a transmissão antes de entrar na sala (server/peek.js), pela API e pelo gateway: só vê quem pode entrar na sala
// (conferido a cada pedido e de novo na entrega), o servidor repassa só texto cifrado, nada fica em cache, o pedido não diz
// quem está olhando, só quem transmite responde, e sem resposta (app antigo) o pedido vence sozinho.
// Uso: node scripts/peek-test.mjs
import fs from 'node:fs'; import path from 'node:path';
import WebSocket from 'ws';
import { ownServer } from './test-server.mjs';
import { PER_STREAM, WAIT_MS, GAP_MS } from '../server/peek.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('peek', 3791, 41991, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, cache: r.headers.get('cache-control'), data: await r.json().catch(() => ({})) }));
function gateway(tok) {
  const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + tok), q = [];
  ws.on('message', (raw) => q.push(JSON.parse(raw)));
  return { ws, q, send: (t, d) => ws.send(JSON.stringify({ t, d })),
    wait: async (t, f, ms = 3000) => { for (let i = 0; i < ms / 25; i++) { const k = q.findIndex(m => m.t === t && (!f || f(m.d))); if (k >= 0) return q.splice(k, 1)[0].d; await sleep(25); } return null; } };
}
async function person(name) { const tok = (await call('', 'POST', '/register', { username: name, password: 'Teste.senha-123' })).data.token, gw = gateway(tok), r = await gw.wait('READY'); return { tok, gw, id: r.user.id }; }
const ana = await person('ana'), beto = await person('beto'), caio = await person('caio'), fora = await person('fora');
const g = (await call(ana.tok, 'POST', '/guilds', { name: 'Turma' })).data, gc = await ana.gw.wait('GUILD_CREATE', d => d.id === g.id);
const code = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).data.code;
for (const u of [beto, caio]) await call(u.tok, 'POST', '/invites/' + code);
const room = gc.channels.find(c => c.type === 2);
const PUB = 'A'.repeat(87) + '=', IV = 'A'.repeat(16), DATA = Buffer.from('imagem-cifrada-de-teste').toString('base64');
const peek = (u, uid = ana.id, pub = PUB) => call(u.tok, 'POST', `/channels/${room.id}/peek/${uid}`, { pub });
const asked = () => ana.gw.wait('PEEK', null, 1500), noAsk = async () => !(await ana.gw.wait('PEEK', null, 300));
const answer = (u, id, b = { pub: PUB, iv: IV, data: DATA, age: 1200 }) => call(u.tok, 'POST', '/peek/' + id, b);
const gap = () => sleep(GAP_MS + 100);

ok((await peek(beto)).status === 404, 'ninguém transmitindo: nada para ver');
ana.gw.send('VOICE_JOIN', { channel_id: room.id }); await ana.gw.wait('VOICE_STATE', d => d.user_id === ana.id && d.channel_id === room.id);
ok((await peek(beto)).status === 404 && await noAsk(), 'na sala sem transmitir: também não, e o aparelho dela nem é chamado');
ana.gw.send('VOICE_STATE', { screen: true }); await ana.gw.wait('VOICE_STATE', d => d.user_id === ana.id && d.screen);

ok((await fetch(`${BASE}/api/channels/${room.id}/peek/${ana.id}`, { method: 'POST' })).status === 401, 'sem login: recusado');
ok((await peek(fora)).status === 403 && await noAsk(), 'quem não é do servidor: recusado');
ok((await peek(beto, ana.id, 'curta')).status === 400, 'chave inválida: recusada');
{
  const p = peek(beto), ev = await asked();
  ok(ev && Object.keys(ev).sort().join() === 'channel_id,id,pub' && !JSON.stringify(ev).includes(beto.id), 'o pedido chega a quem transmite sem dizer quem está olhando', ev && Object.keys(ev));
  ok((await answer(caio, ev.id)).status === 404, 'outra pessoa não responde no lugar de quem transmite');
  ok((await answer(ana, ev.id)).status === 200, 'quem transmite responde');
  const r = await p;
  ok(r.status === 200 && r.data.data === DATA && r.data.age === 1200 && r.cache === 'no-store', 'a resposta cifrada chega a quem pediu, sem cache', r.cache);
  ok((await answer(ana, ev.id)).status === 404, 'o pedido vale uma vez só');
  ok((await peek(beto)).status === 429, 'pedidos seguidos demais: espera');
}
{ // desligado em Configurações > Transmissão
  const p = peek(caio), ev = await asked(); await answer(ana, ev.id, { off: true });
  ok((await p).data.off === true, 'quem transmite desligou: a resposta é só "desligado"');
}
await gap();
{ // perde a permissão enquanto a imagem está a caminho
  const p = peek(beto), ev = await asked();
  await call(ana.tok, 'PUT', `/channels/${room.id}/perms`, { overwrites: [{ target: 'everyone', allow: 0, deny: 8 }] });
  await answer(ana, ev.id); const r = await p;
  ok(r.data.none === true && !r.data.data, 'perdeu a permissão com o pedido no ar: a imagem não é entregue', r.data);
  await sleep(GAP_MS); ok((await peek(beto)).status === 403 && await noAsk(), 'sem permissão de conectar: recusado no pedido seguinte');
  await call(ana.tok, 'PUT', `/channels/${room.id}/perms`, { overwrites: [] });
}
await call(ana.tok, 'PATCH', `/channels/${room.id}`, { password: 'segredo' });
ok((await peek(beto)).status === 403 && await noAsk(), 'sala com senha: quem não entrou não espia');
await call(ana.tok, 'PATCH', `/channels/${room.id}`, { password: null });
await gap();
{ // app antigo ou aparelho travado
  const t = Date.now(), r = await peek(caio), ms = Date.now() - t; await asked();
  ok(r.data.none === true && ms >= WAIT_MS - 200 && ms < WAIT_MS + 2500, 'sem resposta: o pedido vence sozinho', ms);
}
await gap();
{ // resposta grande demais não passa
  const p = peek(beto), ev = await asked(); await answer(ana, ev.id, { pub: PUB, iv: IV, data: 'A'.repeat(70000) });
  ok((await p).data.none === true, 'imagem grande demais: não é repassada');
}
await gap();
{ // a transmissão acaba com o pedido no ar
  const p = peek(beto), ev = await asked(); ana.gw.send('VOICE_STATE', { screen: false }); await ana.gw.wait('VOICE_STATE', d => d.user_id === ana.id && !d.screen);
  await answer(ana, ev.id); ok((await p).data.none === true, 'a transmissão acabou: a imagem não é entregue');
}
ok(PER_STREAM <= 10, 'no máximo 10 pedidos a cada 10 s chegam a quem transmite');
{ // nada em disco
  const dir = './.testdata-peek', hit = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (fs.readFileSync(f).includes(DATA)) hit.push(f); } };
  walk(dir); ok(!hit.length, 'nada da imagem foi gravado em disco', hit);
}
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
