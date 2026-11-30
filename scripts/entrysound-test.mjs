// Som de entrada na call (I10): quem entra manda o som junto do VOICE_JOIN; quem já está na sala recebe um SOUNDBOARD
// com entry e o VOICE_STATE vem com entry_sound (o app não toca o som padrão). Sala vazia não toca; no máximo 1 a cada
// 5 min por pessoa; endereço que não é /files/ é ignorado.
// Uso: node scripts/entrysound-test.mjs
import WebSocket from 'ws';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('entrysound', 3346, 41400);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (u) => { const t = (await call('', 'POST', '/register', { username: u, password: 'Teste.senha-123' })).token; await call(t, 'PATCH', '/me', {}); return t; };
const A = await reg('ana'), B = await reg('beto');
const g = await call(A, 'POST', '/guilds', { name: 'T' });
const inv = await call(A, 'POST', `/guilds/${g.id}/invites`, {}); await call(B, 'POST', `/invites/${inv.code}`, {});
const conn = (tok) => new Promise((res) => { const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + tok); ws.got = []; ws.on('message', (raw) => { const m = JSON.parse(raw); ws.got.push(m); if (m.t === 'READY') res({ ws, ready: m.d }); }); });
const a = await conn(A), b = await conn(B);
const vch = a.ready.guilds.find(x => x.id === g.id).channels.find(c => c.type === 2);
const snd = { url: '/files/abc123/entrada.mp3', volume: 80, name: 'Cheguei', emoji: '🎺' };
const join = (c, entry) => c.ws.send(JSON.stringify({ t: 'VOICE_JOIN', d: { channel_id: vch.id, ...(entry ? { entry } : {}) } }));
const leave = (c) => c.ws.send(JSON.stringify({ t: 'VOICE_LEAVE', d: {} }));
const sbs = (c) => c.ws.got.filter(m => m.t === 'SOUNDBOARD');

join(a, snd); await sleep(600);
ok(!a.ws.got.some(m => m.t === 'VOICE_STATE' && m.d.entry_sound), 'sala vazia: nada de som de entrada');
join(b, snd); await sleep(600);
const got = sbs(a);
ok(got.length === 1 && got[0].d.entry === true && got[0].d.url === snd.url && got[0].d.name === 'Cheguei', 'quem já está ouve o som de quem entrou', got.map(m => m.d));
ok(sbs(b).length === 0, 'quem entrou não ouve o próprio som');
const vs = a.ws.got.filter(m => m.t === 'VOICE_STATE' && m.d.channel_id === vch.id && m.d.entry_sound);
ok(vs.length === 1, 'VOICE_STATE avisa entry_sound (o app não toca o som padrão)');
leave(b); await sleep(400); join(b, snd); await sleep(600);
ok(sbs(a).length === 1, 'entrou de novo em menos de 5 min: não repete', sbs(a).length);
leave(a); await sleep(400); join(a, { ...snd, url: 'https://exemplo.com/x.mp3' }); await sleep(600);
ok(sbs(b).length === 0, 'endereço de fora é ignorado');
a.ws.close(); b.ws.close();
console.log(fails ? `\n${fails} FALHA(S)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
