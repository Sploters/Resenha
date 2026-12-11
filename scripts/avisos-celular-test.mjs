// Avisos no celular de menção, DM, ligação e call (server/pushalerts.js, server/push.js), com um ntfy de mentira:
// - menção pelo nome e resposta avisam, mesmo com o app aberto em outra conversa; quem está olhando o canal não recebe;
//   o @everyone não vai; no máximo um por canal a cada 30 s; servidor silenciado e o botão desligado não recebem;
// - alguém entrou numa call: avisa quem não está olhando o servidor nem na sala; um por servidor a cada 10 min; quem
//   está invisível não gera aviso; botão desligado não recebe; app escondido (VIEW sem servidor) recebe.
// Uso: node scripts/avisos-celular-test.mjs
// tempo-ci: 15
import http from 'node:http';
import WebSocket from 'ws';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const got = [];
const ntfy = http.createServer((req, res) => { let b = ''; req.on('data', d => (b += d)); req.on('end', () => { try { got.push(JSON.parse(b)); } catch { got.push({ raw: b }); } res.end('{}'); }); });
await new Promise(r => ntfy.listen(0, r));
const BASE = await ownServer('avisos-celular', 3598, 41898, { NTFY_URL: `http://127.0.0.1:${ntfy.address().port}`, DISCOVER_OFF: '1', PUBLIC_URL: 'https://resenha.test' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ _status: r.status, data: await r.json().catch(() => ({})) }));
function gateway(tok) {
  const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + tok), q = [];
  ws.on('message', (raw) => q.push(JSON.parse(raw)));
  return { ws, q, send: (t, d) => ws.send(JSON.stringify({ t, d })),
    wait: async (t, f, ms = 3000) => { for (let i = 0; i < ms / 50; i++) { const k = q.findIndex(m => m.t === t && (!f || f(m.d))); if (k >= 0) return q.splice(k, 1)[0].d; await sleep(50); } return null; } };
}
async function person(name) {
  const tok = (await call('', 'POST', '/register', { username: name, password: 'Teste.senha-123' })).data.token;
  const id = (await call(tok, 'PATCH', '/me', {})).data.id;
  const gw = gateway(tok); await gw.wait('READY');
  await call(tok, 'PUT', '/me/settings', { patch: { pushTopic: 'resenha-' + name + '-12345678' } });
  return { name, tok, id, gw, topic: 'resenha-' + name + '-12345678' };
}
const to = (u) => got.filter(x => x.topic === u.topic);
const ana = await person('ana'), beto = await person('beto'), caio = await person('caio');
const g = (await call(ana.tok, 'POST', '/guilds', { name: 'Turma' })).data;
const code = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).data.code;
for (const u of [beto, caio]) await call(u.tok, 'POST', '/invites/' + code);
await sleep(300);
const chans = (await ana.gw.wait('GUILD_CREATE', d => d.id === g.id))?.channels || [];
const text = chans.find(c => c.type === 0), room = chans.find(c => c.type === 2) || (await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'Sala', type: 2 })).data;
const other = (await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'outro', type: 0 })).data;
const say = (u, content, extra = {}) => call(u.tok, 'POST', `/channels/${text.id}/messages`, { content, ...extra });
const view = async (u, gid, cid) => { u.gw.send('VIEW', { guild_id: gid, channel_id: cid }); await sleep(150); };

console.log('menções');
await view(beto, g.id, other.id); // beto com o app aberto em outro canal
await view(caio, g.id, text.id); // caio olhando o canal da conversa
await view(ana, null, null); // ana com o app escondido (conexão sem VIEW conta como olhando tudo)
got.length = 0;
const m1 = (await say(ana, `oi <@${beto.id}> e <@${caio.id}>`)).data;
await sleep(400);
ok(to(beto).length === 1 && /ana mencionou você/.test(to(beto)[0].title) && /#general|#geral|#/.test(to(beto)[0].message) && /@beto/.test(to(beto)[0].message), 'beto, com o app em outro canal, recebe "ana mencionou você" com o texto', to(beto));
ok(to(caio).length === 0, 'caio, olhando o canal, não recebe');
ok(/\/#\//.test(to(beto)[0]?.click || ''), 'o toque abre o canal', to(beto)[0]?.click);
await say(ana, `de novo <@${beto.id}>`); await sleep(300);
ok(to(beto).length === 1, 'segunda menção no mesmo canal em menos de 30 s: não repete');
await view(caio, null, null); // caio escondeu o app
await say(beto, 'resposta', { reply_to: m1.id }); await sleep(300);
ok(to(ana).length === 1 && /beto mencionou você/.test(to(ana)[0].title), 'resposta avisa quem escreveu a original', to(ana));
got.length = 0;
await say(ana, '@everyone bora'); await sleep(300);
ok(to(caio).length === 0, '@everyone não vai para o celular');
await call(caio.tok, 'PUT', '/me/settings', { patch: { notifyCfg: { [g.id]: { level: 'all', muted: true } } } });
await say(ana, `<@${caio.id}> oi`); await sleep(300);
ok(to(caio).length === 0, 'servidor silenciado: nada');
await call(caio.tok, 'PUT', '/me/settings', { patch: { notifyCfg: {}, pushMentions: false } });
await call(beto.tok, 'POST', `/channels/${other.id}/messages`, { content: `<@${caio.id}> aqui` }); await sleep(300);
ok(to(caio).length === 0, 'botão de menções desligado: nada');

console.log('calls');
await view(ana, g.id, text.id); // ana olhando o servidor
await view(beto, null, null); // beto com o app escondido
await call(caio.tok, 'PUT', '/me/settings', { patch: { pushVoice: false } });
got.length = 0;
caio.gw.send('VOICE_JOIN', { channel_id: room.id }); await caio.gw.wait('VOICE_STATE', d => d.user_id === caio.id && d.channel_id === room.id); await sleep(400);
ok(to(beto).length === 1 && /caio entrou em/.test(to(beto)[0].title) && /Turma/.test(to(beto)[0].message), 'beto, com o app escondido, recebe "caio entrou em <sala>"', to(beto));
ok(to(ana).length === 0, 'ana, olhando o servidor, não recebe');
caio.gw.send('VOICE_LEAVE', {}); await sleep(300);
await call(caio.tok, 'PUT', '/me/settings', { patch: { pushVoice: true } });
ana.gw.send('VOICE_JOIN', { channel_id: room.id }); await ana.gw.wait('VOICE_STATE', d => d.user_id === ana.id && d.channel_id === room.id); await sleep(400);
ok(to(beto).length === 1, 'beto: outra entrada no mesmo servidor em menos de 10 min não repete');
await view(caio, null, null);
const n0 = to(caio).length;
ana.gw.send('VOICE_LEAVE', {}); await sleep(200);
await call(beto.tok, 'PATCH', '/me', { status: 'invisible' });
beto.gw.send('VOICE_JOIN', { channel_id: room.id }); await sleep(500);
ok(to(caio).length === n0, 'quem está invisível não gera aviso');

console.log('mensagem direta e ligação');
beto.gw.send('VOICE_LEAVE', {}); await call(beto.tok, 'PATCH', '/me', { status: 'online' }); await sleep(200);
await view(ana, null, null); await view(beto, null, null);
const dm = (await call(ana.tok, 'POST', '/dms', { user_id: beto.id })).data;
got.length = 0;
await call(ana.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'oi beto' }); await sleep(300);
ok(to(beto).length === 1 && /^ana$/.test(to(beto)[0].title) && /oi beto/.test(to(beto)[0].message) && /@me/.test(to(beto)[0].click || ''), 'DM: beto recebe a mensagem e o toque abre a conversa', to(beto));
ok(to(ana).length === 0, 'DM: o autor não recebe');
await call(ana.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'de novo' }); await sleep(300);
ok(to(beto).length === 1, 'DM: segunda mensagem em menos de 30 s não repete');
ana.gw.send('VOICE_JOIN', { channel_id: dm.id }); await ana.gw.wait('VOICE_STATE', d => d.user_id === ana.id && d.channel_id === dm.id); await sleep(400);
ok(to(beto).some(x => /ana está ligando/.test(x.title)), 'ligação na DM: beto recebe "ana está ligando"', to(beto));
ana.gw.send('VOICE_LEAVE', {}); await sleep(200);
await call(caio.tok, 'PUT', '/me/settings', { patch: { pushDms: false, pushCalls: false } });
const dm2 = (await call(ana.tok, 'POST', '/dms', { user_id: caio.id })).data;
await call(ana.tok, 'POST', `/channels/${dm2.id}/messages`, { content: 'oi caio' }); await sleep(300);
ana.gw.send('VOICE_JOIN', { channel_id: dm2.id }); await ana.gw.wait('VOICE_STATE', d => d.user_id === ana.id && d.channel_id === dm2.id); await sleep(400);
ok(!to(caio).some(x => /oi caio|ligando/.test(x.message + x.title)), 'botões de DM e ligação desligados: nada', to(caio));
console.log(fails ? `\n${fails} FALHA(S)` : '\navisos-celular-test: tudo ok');
process.exit(fails ? 1 : 0);
