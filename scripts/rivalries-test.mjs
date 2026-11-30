// Rivalidades do grupo (I9): cada "Time X venceu" do Times e fila vira uma partida guardada (desfazer apaga); a rota de
// rivalidades diz quem mais ganhou de quem, a melhor dupla, a maior sequência e as últimas partidas; o "você x Fulano" do
// perfil; "Partidas da noite" na página da Noite; e o servidor pode desligar tudo.
// Uso: node scripts/rivalries-test.mjs
import WebSocket from 'ws';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('rivalries', 3347, 41450, { VOICE_SESSION_MIN_MS: '500', VOICE_SESSION_GRACE_MS: '300' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, data: await r.json().catch(() => null) }));
const reg = async (u) => { const t = (await call('', 'POST', '/register', { username: u, password: 'Teste.senha-123' })).data.token; await call(t, 'PATCH', '/me', {}); return t; };
const toks = { ana: await reg('ana'), beto: await reg('beto'), caio: await reg('caio'), duda: await reg('duda') };
const g = (await call(toks.ana, 'POST', '/guilds', { name: 'T' })).data;
const inv = (await call(toks.ana, 'POST', `/guilds/${g.id}/invites`, {})).data;
for (const n of ['beto', 'caio', 'duda']) await call(toks[n], 'POST', `/invites/${inv.code}`, {});
const conn = (tok) => new Promise((res) => { const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + tok); ws.last = null; ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.t === 'ROOM_STATE') ws.last = m.d; if (m.t === 'READY') res({ ws, ready: m.d }); }); });
const C = {}; for (const n of Object.keys(toks)) C[n] = await conn(toks[n]);
const id = {}; for (const n of Object.keys(toks)) id[n] = C[n].ready.user.id;
const name = Object.fromEntries(Object.entries(id).map(([k, v]) => [v, k]));
const vch = C.ana.ready.guilds.find(x => x.id === g.id).channels.find(c => c.type === 2);
for (const n of Object.keys(C)) { C[n].ws.send(JSON.stringify({ t: 'VOICE_JOIN', d: { channel_id: vch.id } })); await sleep(150); }
await sleep(500);
const lob = (d) => C.ana.ws.send(JSON.stringify({ t: 'ROOM_LOBBY', d }));
lob({ op: 'open', game: 'CS2', slots: 4 }); await sleep(300);
const played = [];
async function match(winSide) {
  lob({ op: 'teams', mode: 'luck', pool: 'playing' }); await sleep(300);
  const T = C.ana.ws.last?.lobby?.teams; lob({ op: 'result', win: winSide }); await sleep(300);
  played.push({ a: T.a.map(x => name[x]), b: T.b.map(x => name[x]), win: winSide });
  return T;
}
for (const w of ['a', 'b', 'a']) await match(w);
// um resultado marcado errado e desfeito não conta
await match('a'); lob({ op: 'undo_result' }); await sleep(300); played.pop();
const r = await call(toks.ana, 'GET', `/rivalries?guild=${g.id}`);
const cs = r.data?.games?.[0];
ok(r.status === 200 && r.data.enabled && cs?.name === 'CS2' && cs.played === 3, '3 partidas de CS2 guardadas (a desfeita não conta)', cs && { name: cs.name, played: cs.played });
// confere a conta com o que foi sorteado
const mine = played.map(m => ({ ...m, side: m.a.includes('ana') ? 'a' : 'b' }));
const wins = mine.filter(m => m.side === m.win).length;
ok(cs.wins === wins, 'vitórias da ana batem com os sorteios', { esperado: wins, veio: cs.wins });
ok(cs.recent.length === 3 && cs.recent[0].at >= cs.recent[2].at, 'últimas partidas, da mais nova para a mais antiga');
if (cs.nemesis) { const nm = name[cs.nemesis.user_id], lost = mine.filter(m => m.side !== m.win && (m.side === 'a' ? m.b : m.a).includes(nm)).length; ok(cs.nemesis.losses === lost && lost > 0, `quem mais ganhou da ana: ${nm}`, cs.nemesis); }
else ok(mine.every(m => m.side === m.win), 'sem derrotas, sem "quem mais ganhou de você"');
const vs = await call(toks.ana, 'GET', `/rivalries/vs/${id.beto}`);
const vb = vs.data.games[0], exp = { mine: 0, theirs: 0, together: 0 };
for (const m of mine) { const bs = m.a.includes('beto') ? 'a' : 'b'; if (bs === m.side) exp.together++; else if (m.win === m.side) exp.mine++; else exp.theirs++; }
ok(vb && vb.mine === exp.mine && vb.theirs === exp.theirs && vb.together === exp.together, 'você x beto bate com os sorteios', { veio: vb, esperado: exp });
if (process.env.SHOT) { // captura da janela (só para olhar)
  const { default: puppeteer } = await import('puppeteer-core');
  const b = await puppeteer.launch({ executablePath: '/opt/pw-browsers/chromium', headless: 'new', args: ['--no-sandbox'] });
  const p = await b.newPage(); await p.setViewport({ width: 1100, height: 820 });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, toks.ana);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap');
  await p.evaluate((gid) => window.__lc.import('rivalries.js').then(m => m.rivalriesModal(gid)), g.id); await sleep(1200);
  await p.screenshot({ path: process.env.SHOT }); await b.close();
}
// noite: todos saem, a sessão fecha e a página mostra as partidas
for (const n of Object.keys(C)) C[n].ws.send(JSON.stringify({ t: 'VOICE_LEAVE', d: {} }));
await sleep(1500);
const nights = await call(toks.ana, 'GET', `/nights?guild_id=${g.id}`);
const nid = nights.data?.nights?.[0]?.id;
const night = nid && await call(toks.ana, 'GET', `/nights/${nid}`);
ok(night?.data?.night?.matches?.length === 3 && night.data.night.timeline.some(e => e.kind === 'match'), 'Noite: "Partidas da noite" e na linha do tempo', night?.data?.night?.matches?.length ?? nights.data);
// desligar
ok((await call(toks.beto, 'PATCH', `/guilds/${g.id}`, { rivalries: false })).status === 403, 'só quem gerencia desliga');
await call(toks.ana, 'PATCH', `/guilds/${g.id}`, { rivalries: false });
const off = await call(toks.ana, 'GET', `/rivalries?guild=${g.id}`);
ok(off.data.enabled === false && off.data.games.length === 0, 'servidor desligou: some');
ok((await call(toks.ana, 'GET', `/rivalries/vs/${id.beto}`)).data.games.length === 0, 'e some do "você x Fulano"');
if (nid) ok((await call(toks.ana, 'GET', `/nights/${nid}`)).data.night.matches.length === 0, 'e das "Partidas da noite"');
ok((await call(toks.ana, 'GET', `/rivalries?guild=${g.id}&user=${id.beto}`)).status === 200, 'membro pode ver as rivalidades de outro membro');
const out = await reg('fora');
ok((await call(out, 'GET', `/rivalries?guild=${g.id}`)).status === 404, 'quem não é do servidor não vê');
for (const n of Object.keys(C)) C[n].ws.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
