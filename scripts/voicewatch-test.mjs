// Sino na sala de voz (server/voicewatch.js), pelo gateway e pela API, com um ntfy de mentira: aviso quando a sala chega
// a N pessoas, aviso quando uma pessoa entra numa call, uma vez só, quem já está na sala não é avisado, privacidade da
// presença, bloqueio, validações e o aviso no celular só para quem está com o app fechado. Sala "sempre": avisa toda vez
// que alguém entra (com intervalo mínimo), continua de pé depois de avisar e chega no celular.
// Uso: node scripts/voicewatch-test.mjs
import http from 'node:http';
import WebSocket from 'ws';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const got = [];
const ntfy = http.createServer((req, res) => { let b = ''; req.on('data', d => (b += d)); req.on('end', () => { try { got.push(JSON.parse(b)); } catch { got.push({ raw: b }); } res.end('{}'); }); });
await new Promise(r => ntfy.listen(0, r));
const BASE = await ownServer('voicewatch', 3431, 41730, { NTFY_URL: `http://127.0.0.1:${ntfy.address().port}`, DISCOVER_OFF: '1', VOICE_WATCH_ALWAYS_GAP_MS: '1500' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ _status: r.status, data: await r.json().catch(() => ({})) }));
function gateway(tok) {
  const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + tok), q = [];
  ws.on('message', (raw) => q.push(JSON.parse(raw)));
  return { ws, q, send: (t, d) => ws.send(JSON.stringify({ t, d })), flush: () => { q.length = 0; },
    wait: async (t, f, ms = 3000) => { for (let i = 0; i < ms / 50; i++) { const k = q.findIndex(m => m.t === t && (!f || f(m.d))); if (k >= 0) return q.splice(k, 1)[0].d; await sleep(50); } return null; } };
}
async function person(name, online = true) {
  const tok = (await call('', 'POST', '/register', { username: name, password: 'Teste.senha-123' })).data.token;
  const id = (await call(tok, 'PATCH', '/me', {})).data.id;
  if (!online) return { tok, id };
  const gw = gateway(tok); await gw.wait('READY');
  return { tok, id, gw };
}
const ana = await person('ana'), beto = await person('beto'), caio = await person('caio'), dani = await person('dani', false), eva = await person('eva');
const g = (await call(ana.tok, 'POST', '/guilds', { name: 'Turma' })).data;
const code = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).data.code;
for (const u of [beto, caio, dani]) await call(u.tok, 'POST', '/invites/' + code);
await sleep(300);
const chans = (await ana.gw.wait('GUILD_CREATE', d => d.id === g.id))?.channels || [];
const room = (Array.isArray(chans) ? chans : []).find(c => c.type === 2) || (await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'Sala', type: 2 })).data;
const text = (Array.isArray(chans) ? chans : []).find(c => c.type === 0);
const join = async (u) => { u.gw.send('VOICE_JOIN', { channel_id: room.id }); await u.gw.wait('VOICE_STATE', d => d.user_id === u.id && d.channel_id === room.id); await sleep(150); };
const leave = async (u) => { u.gw.send('VOICE_LEAVE', {}); await u.gw.wait('VOICE_STATE', d => d.user_id === u.id && !d.channel_id); await sleep(150); };

// validações
ok((await call(ana.tok, 'PUT', '/voice-watches', { kind: 'room', target: room.id, min: 1 }))._status === 400, 'sala: mínimo abaixo de 2 é recusado');
ok(!text || (await call(ana.tok, 'PUT', '/voice-watches', { kind: 'room', target: text.id, min: 2 }))._status === 403, 'canal de texto não vale');
ok((await call(eva.tok, 'PUT', '/voice-watches', { kind: 'room', target: room.id, min: 2 }))._status === 403, 'quem não é do servidor não pede aviso da sala');
ok((await call(ana.tok, 'PUT', '/voice-watches', { kind: 'user', target: eva.id }))._status === 404, 'pessoa sem servidor em comum nem amizade: recusado');
ok((await call(ana.tok, 'PUT', '/voice-watches', { kind: 'user', target: ana.id }))._status === 400, 'não dá para pedir aviso de si mesmo');

// sala: aviso quando chega a 2 pessoas, uma vez só
const w = await call(ana.tok, 'PUT', '/voice-watches', { kind: 'room', target: room.id, min: 2, until: Date.now() + 3600e3 });
ok(w._status === 200 && w.data.min === 2 && w.data.channel?.id === room.id, 'ana pede: avisar quando a sala tiver 2+', w.data);
ok((await ana.gw.wait('VOICE_WATCHES', d => d.length === 1)) !== null, 'os aparelhos da ana recebem a lista');
ana.gw.flush();
await join(beto);
ok(!ana.gw.q.some(m => m.t === 'VOICE_WATCH_FIRE'), 'beto sozinho na sala: ainda não avisa');
await join(caio);
const fire = await ana.gw.wait('VOICE_WATCH_FIRE');
ok(fire?.reason === 'room' && fire.count === 2 && fire.channel.id === room.id && fire.people.length === 2, 'caio entrou: 2 pessoas → ana é avisada com quem está', fire);
ok((await call(ana.tok, 'GET', '/voice-watches')).data.length === 0, 'o pedido some depois de avisar (vale uma vez)');
await leave(caio); ana.gw.flush(); await join(caio); await sleep(200);
ok(!ana.gw.q.some(m => m.t === 'VOICE_WATCH_FIRE'), 'sem pedido, entrar de novo não avisa');

// quem já está na sala não é avisado
await leave(beto); await leave(caio);
await call(ana.tok, 'PUT', '/voice-watches', { kind: 'room', target: room.id, min: 2 });
await join(ana); ana.gw.flush(); await join(beto); await sleep(200);
ok(!ana.gw.q.some(m => m.t === 'VOICE_WATCH_FIRE'), 'ana já está na sala: não é avisada');
await leave(ana); await leave(beto);
await call(ana.tok, 'DELETE', `/voice-watches/room/${room.id}`);
ok((await call(ana.tok, 'GET', '/voice-watches')).data.length === 0, 'Parar de avisar apaga o pedido');

// sala "sempre": toda vez que alguém entra, com intervalo mínimo; continua de pé até desligar
const wa = await call(ana.tok, 'PUT', '/voice-watches', { kind: 'room', target: room.id, always: true });
ok(wa._status === 200 && wa.data.always === true && wa.data.expires_at > Date.now() + 300 * 864e5, 'ana pede "sempre" na sala (sem vencer no dia)', wa.data);
ana.gw.flush(); await join(beto);
const fa = await ana.gw.wait('VOICE_WATCH_FIRE');
ok(fa?.reason === 'join' && fa.user?.id === beto.id && fa.count === 1, 'beto entrou sozinho: ana é avisada (quem entrou)', fa);
await leave(beto); ana.gw.flush(); await join(beto); await sleep(250);
ok(!ana.gw.q.some(m => m.t === 'VOICE_WATCH_FIRE'), 'saiu e entrou logo: sem aviso (intervalo mínimo)');
await leave(beto); await sleep(1600); ana.gw.flush(); await join(beto);
ok((await ana.gw.wait('VOICE_WATCH_FIRE'))?.reason === 'join', 'passado o intervalo: avisa de novo');
ok((await call(ana.tok, 'GET', '/voice-watches')).data.some(x => x.always), 'o pedido "sempre" continua depois de avisar');
await leave(beto);
await call(ana.tok, 'DELETE', `/voice-watches/room/${room.id}`);
ana.gw.flush(); await sleep(1600); await join(beto); await sleep(250);
ok(!ana.gw.q.some(m => m.t === 'VOICE_WATCH_FIRE'), 'desligado: entrar não avisa mais');
await leave(beto);

// pessoa: aviso quando beto entrar numa call
ok((await call(ana.tok, 'PUT', '/voice-watches', { kind: 'user', target: beto.id }))._status === 200, 'ana pede: avisar quando beto entrar numa call');
ana.gw.flush(); await join(beto);
const f2 = await ana.gw.wait('VOICE_WATCH_FIRE');
ok(f2?.reason === 'user' && f2.user?.id === beto.id && f2.channel.id === room.id, 'beto entrou: ana é avisada', f2);
await leave(beto);

// privacidade: caio esconde a presença da ana → nada; bloqueio: nem dá para pedir
await call(caio.tok, 'PUT', '/me/settings', { privacy: { presence: { mode: 'everyone', allow: [], deny: [ana.id] } } });
await call(ana.tok, 'PUT', '/voice-watches', { kind: 'user', target: caio.id });
ana.gw.flush(); await join(caio); await sleep(250);
ok(!ana.gw.q.some(m => m.t === 'VOICE_WATCH_FIRE'), 'caio escondeu a presença da ana: entrar numa call não avisa');
await leave(caio);
await call(beto.tok, 'PUT', `/relationships/${ana.id}`, { type: 2 });
ok((await call(ana.tok, 'PUT', '/voice-watches', { kind: 'user', target: beto.id }))._status === 404, 'beto bloqueou a ana: não dá para pedir aviso dele');

// celular: dani (app fechado) pede 2+ → chega no ntfy; ana (app aberto) não recebe no celular
await call(dani.tok, 'PUT', '/me/settings', { patch: { pushTopic: 'resenha-dani-123456' } });
await call(ana.tok, 'PUT', '/me/settings', { patch: { pushTopic: 'resenha-ana-1234567' } });
await call(dani.tok, 'PUT', '/voice-watches', { kind: 'room', target: room.id, min: 2 });
await call(ana.tok, 'PUT', '/voice-watches', { kind: 'room', target: room.id, min: 2 });
got.length = 0; await join(beto); await join(caio); await sleep(400);
ok(got.some(x => x.topic === 'resenha-dani-123456' && /2 pessoas/.test(x.title)), 'dani com o app fechado: aviso no celular', got.map(x => x.topic + ':' + x.title));
ok(!got.some(x => x.topic === 'resenha-ana-1234567'), 'ana com o app aberto: só no app, nada no celular');
await leave(beto); await leave(caio);
await call(dani.tok, 'PUT', '/me/settings', { patch: { pushWatch: false } });
await call(dani.tok, 'PUT', '/voice-watches', { kind: 'room', target: room.id, min: 2 });
got.length = 0; await join(beto); await join(caio); await sleep(400);
ok(!got.some(x => x.topic === 'resenha-dani-123456'), 'dani desligou "sino das salas" no celular: nada chega');
// "sempre" no celular: dani religa o sino e pede "sempre"; caio entra → "caio entrou em <sala>" no ntfy
await leave(beto); await leave(caio);
await call(dani.tok, 'PUT', '/me/settings', { patch: { pushWatch: true } });
await call(dani.tok, 'PUT', '/voice-watches', { kind: 'room', target: room.id, always: true });
got.length = 0; await join(caio); await sleep(400);
ok(got.some(x => x.topic === 'resenha-dani-123456' && /caio entrou em/.test(x.title)), '"sempre" com o app fechado: "caio entrou em…" no celular', got.map(x => x.topic + ':' + x.title));

ntfy.close();
console.log(fails ? `\n${fails} FALHA(S)` : '\nSINO OK'); process.exit(fails ? 1 : 0);
