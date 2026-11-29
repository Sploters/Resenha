// "Chamar quem falta" nos eventos (server/events.js call-missing): só quem organiza; só perto da hora; avisa quem disse
// Vou e não está na sala (não quem já entrou nem quem disse Talvez); no máximo uma vez a cada 3 min.
// Uso: node scripts/event-call-test.mjs
import WebSocket from 'ws';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('eventcall', 3449, 41766, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ _status: r.status, data: await r.json().catch(() => ({})) }));
const gw = (tok) => { const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + tok), q = []; ws.on('message', (raw) => q.push(JSON.parse(raw)));
  return { ws, q, send: (t, d) => ws.send(JSON.stringify({ t, d })), wait: async (t, f, ms = 3000) => { for (let i = 0; i < ms / 50; i++) { const k = q.findIndex(m => m.t === t && (!f || f(m.d))); if (k >= 0) return q.splice(k, 1)[0].d; await sleep(50); } return null; } }; };
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.data.token, 'PATCH', '/me', {}); const g = gw(r.data.token); await g.wait('READY'); return { tok: r.data.token, id: me.data.id, gw: g }; };
const ana = await reg('ana'), beto = await reg('beto'), caio = await reg('caio'), dani = await reg('dani');
const g = (await call(ana.tok, 'POST', '/guilds', { name: 'Raid' })).data;
const gc = await ana.gw.wait('GUILD_CREATE', d => d.id === g.id);
const code = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).data.code;
for (const u of [beto, caio, dani]) await call(u.tok, 'POST', '/invites/' + code);
const room = gc.channels.find(c => c.type === 2).id;
const far = (await call(ana.tok, 'POST', `/guilds/${g.id}/events`, { title: 'Amanhã', starts_at: Date.now() + 864e5, channel_id: room })).data;
ok((await call(ana.tok, 'POST', `/events/${far.id}/call-missing`))._status === 400, 'longe da hora: ainda não dá para chamar');
const ev = (await call(ana.tok, 'POST', `/guilds/${g.id}/events`, { title: 'Raid de hoje', starts_at: Date.now() + 5 * 60e3, channel_id: room })).data;
ok(!!ev.id, 'evento daqui a 5 min, na sala de voz', ev.error);
for (const u of [beto, caio]) await call(u.tok, 'PUT', `/events/${ev.id}/rsvp`, { state: 'yes' });
await call(dani.tok, 'PUT', `/events/${ev.id}/rsvp`, { state: 'maybe' });
ok((await call(beto.tok, 'POST', `/events/${ev.id}/call-missing`))._status === 403, 'quem não organiza não chama');
beto.gw.send('VOICE_JOIN', { channel_id: room }); await beto.gw.wait('VOICE_STATE', d => d.user_id === beto.id && d.channel_id === room); await sleep(200);
for (const u of [beto, caio, dani]) u.gw.q.length = 0;
const r = await call(ana.tok, 'POST', `/events/${ev.id}/call-missing`);
ok(r._status === 200 && r.data.called === 1, 'chama 1: o caio (o beto já está na sala, a dani disse Talvez)', r.data);
const got = await caio.gw.wait('EVENT_REMINDER', d => d.kind === 'call');
ok(got?.event?.id === ev.id && got.by?.id === ana.id, 'o caio recebe o chamado, com quem chamou');
ok(!beto.gw.q.some(m => m.t === 'EVENT_REMINDER' && m.d.kind === 'call') && !dani.gw.q.some(m => m.t === 'EVENT_REMINDER' && m.d.kind === 'call'), 'o beto (na sala) e a dani (talvez) não');
ok((await call(ana.tok, 'POST', `/events/${ev.id}/call-missing`))._status === 429, 'chamar de novo logo em seguida: espera 3 min');
for (const u of [ana, beto, caio, dani]) u.gw.ws.close();
console.log(fails ? `\n${fails} FALHA(S)` : '\nCHAMAR QUEM FALTA OK'); process.exit(fails ? 1 : 0);
