// "Entrar na partida" (Steam SIMULADA, sem chave real): o servidor só manda `join` quando a Steam diz que dá para entrar
// (grupo de jogo aberto; servidor de jogo que aceita o "conectar", com endereço público), só para quem pode ver a
// atividade, atualiza ao entrar/sair do grupo, e a página /api/steam/entrar só monta steam:// a partir de números válidos.
// Uso: node scripts/joingame-test.mjs
import { rmRetry } from './rmretry.mjs';
import http from 'node:http';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { joinOf, joinUrl } from '../server/integrations/steam.js';
const PORT = 3787, MOCK = 3788, BASE = `http://127.0.0.1:${PORT}`, DATA = '.testdata-joingame', POLL = 400;
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---------- regras puras ----------
const SID = '76561198000000001', LOB = '109775243063459211';
ok(JSON.stringify(joinOf({ steamid: SID, gameid: '892970', lobbysteamid: LOB })) === JSON.stringify({ app: '892970', lobby: LOB, sid: SID }), 'grupo de jogo aberto vira join (qualquer jogo)');
ok(joinOf({ steamid: SID, gameid: '730', gameserverip: '169.254.10.2:27015' }) === null, 'CS2 em partida oficial (retransmissão da Steam): sem botão');
ok(joinOf({ steamid: SID, gameid: '730', gameserverip: '=[A:1:123:456]:0' }) === null, 'endereço de retransmissão em outro formato: sem botão');
ok(joinOf({ steamid: SID, gameid: '440', gameserverip: '192.168.0.10:27015' }) === null, 'servidor na rede da casa: sem botão');
ok(joinOf({ steamid: SID, gameid: '440', gameserverip: '0.0.0.0:0' }) === null, 'sem servidor (0.0.0.0:0): sem botão');
ok(joinOf({ steamid: SID, gameid: '440', gameserverip: '45.12.3.4:27015' })?.server === '45.12.3.4:27015', 'TF2 em servidor público: join com o servidor');
ok(joinOf({ steamid: SID, gameid: '1172470', gameserverip: '45.12.3.4:27015' }) === null, 'jogo que não aceita o "conectar" da Steam: sem botão');
ok(joinOf({ steamid: SID, gameid: '13464178283654823936', lobbysteamid: LOB }) === null, 'atalho de jogo de fora da Steam: sem botão');
ok(joinOf({ steamid: SID, gameid: '570', lobbysteamid: '0' }) === null, 'lobby zerado: sem botão');
ok(joinUrl({ app: '892970', lobby: LOB, sid: SID }) === `steam://joinlobby/892970/${LOB}/${SID}`, 'endereço do grupo de jogo');
ok(joinUrl({ app: '440', server: '45.12.3.4:27015' }) === 'steam://connect/45.12.3.4:27015', 'endereço do servidor');
for (const bad of [{ app: '440', server: 'javascript:alert(1)' }, { app: 'x', lobby: LOB, sid: SID }, { app: '892970', lobby: LOB + '"', sid: SID }, { app: '892970', lobby: LOB, sid: '1' }, { app: '1172470', server: '45.12.3.4:27015' }, {}])
  ok(joinUrl(bad) === null, 'pedaço inválido não vira endereço', bad);

// ---------- Steam simulada ----------
const id = (n) => '7656119800000000' + n;
const players = {}; const setP = (n, over) => { players[id(n)] = { steamid: id(n), personaname: 'Steam' + n, personastate: 1, communityvisibilitystate: 3, ...over }; };
setP(1, {}); setP(2, { gameid: '892970', gameextrainfo: 'Valheim', lobbysteamid: LOB }); setP(3, { communityvisibilitystate: 1, gameid: '892970', lobbysteamid: LOB });
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/openid/login' && req.method === 'POST') { let b = ''; req.on('data', d => b += d); req.on('end', () => res.end('ns:http://specs.openid.net/auth/2.0\nis_valid:true\n')); return; }
  if (u.pathname.startsWith('/ISteamUser/GetPlayerSummaries/v2')) return res.end(JSON.stringify({ response: { players: (u.searchParams.get('steamids') || '').split(',').map(i => players[i]).filter(Boolean) } }));
  res.statusCode = 404; res.end();
}).listen(MOCK);

rmRetry(DATA);
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, WS_URL_TOKEN: '1', PORT, HTTPS: '0', DATA_DIR: DATA, STEAM_OPENID_URL: `http://127.0.0.1:${MOCK}/openid/login`, STEAM_API_BASE: `http://127.0.0.1:${MOCK}`, STEAM_API_KEY: 'CHAVE-DE-TESTE', ACTIVITY_POLL_MS: String(POLL) }, stdio: 'ignore' });
for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = async (tok, method, path, body) => { const r = await fetch(BASE + '/api' + path, { method, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d }; };
const sfx = Math.random().toString(36).slice(2, 6), NAMES = ['alice', 'bob', 'carol', 'dave'], U = {};
for (const n of NAMES) { const r = await call('', 'POST', '/register', { username: n + sfx, password: 'Teste.senha-12345' }); U[n] = { tok: r.data.token, uname: n + sfx, ev: [] }; }
const connect = (n) => new Promise(res => { const u = U[n], ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + u.tok); u.ws = ws; ws.on('message', raw => { const m = JSON.parse(raw); if (m.t === 'READY') { u.id = m.d.user.id; u.ready = m.d; res(); } else if (m.t === 'ACTIVITY_UPDATE') u.ev.push(m.d); }); });
for (const n of NAMES) await connect(n);
const uid = (n) => U[n].id, last = (viewer, owner) => U[viewer].ev.filter(e => e.user_id === uid(owner)).at(-1);
const befriend = async (a, b) => { await call(U[a].tok, 'POST', '/relationships', { username: U[b].uname }); await call(U[b].tok, 'PUT', '/relationships/' + uid(a), {}); };
const link = async (n, num) => { const r = await call(U[n].tok, 'POST', '/integrations/steam/link'); const rt = new URL(r.data.url).searchParams.get('openid.return_to'), u = new URL(rt);
  const q = { 'openid.ns': 'http://specs.openid.net/auth/2.0', 'openid.mode': 'id_res', 'openid.op_endpoint': `http://127.0.0.1:${MOCK}/openid/login`, 'openid.claimed_id': `https://steamcommunity.com/openid/id/${id(num)}`, 'openid.identity': `https://steamcommunity.com/openid/id/${id(num)}`, 'openid.return_to': rt, 'openid.response_nonce': 'n' + Math.random(), 'openid.assoc_handle': '1', 'openid.signed': 's', 'openid.sig': 'OK' };
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v); return (await fetch(u)).status; };
const waitFor = async (fn, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(100); } return false; };

try {
  await befriend('alice', 'bob'); await befriend('alice', 'carol'); // dave não é amigo de ninguém
  for (const [n, k] of [['alice', 1], ['bob', 2], ['carol', 3]]) ok(await link(n, k) === 200, `${n} vincula a Steam ${k}`);
  ok(await waitFor(() => last('alice', 'bob')?.activity?.join), 'alice recebe o join do bob (grupo de jogo)', last('alice', 'bob')?.activity?.join);
  ok(last('alice', 'bob')?.activity?.join?.sid === id(2) && last('alice', 'bob')?.activity?.join?.lobby === LOB, 'join traz o grupo e a conta do bob');
  ok(!last('dave', 'bob'), 'quem não é amigo não recebe nada');
  await sleep(POLL * 3);
  ok(!U.alice.ev.some(e => e.user_id === uid('carol') && e.activity), 'perfil privado (carol): nada de atividade nem botão');

  // saiu do grupo, mesmo jogo: atualiza sem o join (o botão some)
  delete players[id(2)].lobbysteamid;
  ok(await waitFor(() => last('alice', 'bob')?.activity && !last('alice', 'bob').activity.join), 'saiu do grupo: atualização sem join');
  // TF2 num servidor público: join com o servidor; matchmaking oficial: sem
  Object.assign(players[id(2)], { gameid: '440', gameextrainfo: 'Team Fortress 2', gameserverip: '45.12.3.4:27015' });
  ok(await waitFor(() => last('alice', 'bob')?.activity?.join?.server === '45.12.3.4:27015'), 'TF2 em servidor público: join com o servidor');
  Object.assign(players[id(2)], { gameid: '730', gameextrainfo: 'Counter-Strike 2', gameserverip: '169.254.3.3:27015' });
  ok(await waitFor(() => last('alice', 'bob')?.activity?.game?.id === '730' && !last('alice', 'bob').activity.join), 'CS2 em partida oficial: sem join');

  // READY de quem conecta depois traz o join
  Object.assign(players[id(2)], { gameid: '892970', gameextrainfo: 'Valheim', lobbysteamid: LOB, gameserverip: '0.0.0.0:0' });
  ok(await waitFor(() => last('alice', 'bob')?.activity?.join?.lobby === LOB), 'voltou ao grupo: join de novo');
  U.alice.ws.close(); await connect('alice');
  ok(U.alice.ready.activities?.find(a => a.user_id === uid('bob'))?.join?.lobby === LOB, 'READY traz o join');

  // página que abre a Steam (app de PC)
  const pg = await fetch(`${BASE}/api/steam/entrar?app=892970&lobby=${LOB}&sid=${id(2)}`), html = await pg.text();
  ok(pg.status === 200 && html.includes(`steam://joinlobby/892970/${LOB}/${id(2)}`), 'página monta o steam://joinlobby');
  ok(/script-src 'nonce-/.test(pg.headers.get('content-security-policy') || '') && pg.headers.get('cache-control') === 'no-store', 'página com CSP de nonce e sem cache');
  const pg2 = await fetch(`${BASE}/api/steam/entrar?app=440&server=45.12.3.4:27015`); ok(pg2.status === 200 && (await pg2.text()).includes('steam://connect/45.12.3.4:27015'), 'página monta o steam://connect');
  for (const q of ['app=440&server=javascript:alert(1)', 'app=892970&lobby=1%22%3E%3Cscript%3E&sid=1', 'app[]=1&server=1.2.3.4:5', '']) {
    const r = await fetch(`${BASE}/api/steam/entrar?${q}`), t = await r.text();
    ok(r.status === 400 && !t.includes('steam://') && !t.includes('<script'), 'link inválido: 400, sem steam:// e sem script', q);
  }
} finally {
  for (const n of NAMES) U[n].ws?.close();
  srv.kill(); mock.close(); await sleep(300); rmRetry(DATA);
}
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
