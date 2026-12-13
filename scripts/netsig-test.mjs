// Sinal de internet na chamada (public/netsig.js, VOICE_NET no server/index.js), com a regra do usuário: o admin do
// servidor recebe o atraso de todos o tempo todo; os outros só recebem quem está com conexão ruim (250 ms ou mais) e a volta
// ao normal (para apagar o aviso). Quem não está na chamada não recebe nada; valor inválido é ignorado.
// Uso: node scripts/netsig-test.mjs
import WebSocket from 'ws';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('netsig', 3781, 41981);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (u) => { const t = (await call('', 'POST', '/register', { username: u, password: 'Teste.senha-123' })).token; await call(t, 'PATCH', '/me', {}); return t; };
const A = await reg('dona'), B = await reg('beto'), C = await reg('caio'), D = await reg('duda');
const g = await call(A, 'POST', '/guilds', { name: 'T' });
const inv = await call(A, 'POST', `/guilds/${g.id}/invites`, {});
for (const t of [B, C, D]) await call(t, 'POST', `/invites/${inv.code}`, {});
const conn = (tok) => new Promise((res) => { const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + tok); ws.got = []; ws.on('message', (raw) => { const m = JSON.parse(raw); ws.got.push(m); if (m.t === 'READY') res({ ws, ready: m.d }); }); });
const a = await conn(A), b = await conn(B), c = await conn(C), d = await conn(D);
const vch = a.ready.guilds.find(x => x.id === g.id).channels.find(x => x.type === 2);
const send = (x, t, dd) => x.ws.send(JSON.stringify({ t, d: dd }));
for (const x of [a, b, c]) { send(x, 'VOICE_JOIN', { channel_id: vch.id }); await sleep(300); } // a dona (admin), beto e caio; duda fora
await sleep(400);
const nets = (x) => x.ws.got.filter(m => m.t === 'VOICE_NET');
const clear = () => { for (const x of [a, b, c, d]) x.ws.got.length = 0; };
const net = async (x, ms) => { clear(); send(x, 'VOICE_NET', { ms }); await sleep(1100); }; // 1 por segundo (limite do servidor)

await net(b, 60);
ok(nets(a).length === 1 && nets(a)[0].d.ms === 60 && nets(a)[0].d.bad === false && nets(a)[0].d.user_id === b.ready.user.id, 'conexão boa: a dona (admin) recebe o atraso exato', nets(a).map(m => m.d));
ok(nets(c).length === 0 && nets(b).length === 0, 'conexão boa: os outros da chamada não recebem nada');
await net(b, 380);
ok([a, b, c].every(x => nets(x).length === 1 && nets(x)[0].d.bad === true && nets(x)[0].d.ms === 380), 'conexão ruim (380 ms): todos da chamada recebem, com o valor real');
ok(nets(d).length === 0, 'quem não está na chamada não recebe nada');
await net(b, 70);
ok([a, b, c].every(x => nets(x).length === 1 && nets(x)[0].d.bad === false), 'voltou ao normal: todos recebem uma vez, para apagar o aviso');
await net(b, 75);
ok(nets(a).length === 1 && nets(c).length === 0, 'de novo bom: só a dona recebe');
await net(c, 'abc'); await net(c, -5);
ok([a, b, c].every(x => nets(x).length === 0), 'valor inválido é ignorado');
send(d, 'VOICE_NET', { ms: 900 }); await sleep(600);
ok(nets(a).length === 0, 'quem não está na chamada não manda sinal');
for (const x of [a, b, c, d]) x.ws.close();
console.log(fails ? `\n${fails} FALHA(S)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
