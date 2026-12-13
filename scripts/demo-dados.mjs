// Gera public/demodata.js, os dados do modo demonstração (/demo, public/demo.js): sobe um servidor local vazio, cria
// pessoas, servidores, canais, mensagens, amizades e jogos de mentira, abre o app como "Você" e grava o READY e as
// respostas (GET) que a interface pede num passeio pelas telas. Assim os dados têm exatamente o formato do servidor.
// Nada aqui toca a produção. Uso: node scripts/demo-dados.mjs   (precisa do Edge; BROWSER= troca o navegador)
import { rmRetry } from './rmretry.mjs';
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import WebSocket from 'ws';
import puppeteer from 'puppeteer-core';
const PORT = 3789, MOCK = 3790, BASE = `http://localhost:${PORT}`, DATA = '.testdata-demo';
const EXE = process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const sid = (n) => '7656119800000010' + n;
const LOBBY = '109775243063459211';
const players = {
  [sid(1)]: { steamid: sid(1), personaname: 'analu', personastate: 1, communityvisibilitystate: 3, gameid: '730', gameextrainfo: 'Counter-Strike 2', lobbysteamid: LOBBY },
  [sid(2)]: { steamid: sid(2), personaname: 'brunao', personastate: 1, communityvisibilitystate: 3, gameid: '892970', gameextrainfo: 'Valheim' },
};
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/openid/login') return res.end('ns:http://specs.openid.net/auth/2.0\nis_valid:true\n');
  if (u.pathname.startsWith('/ISteamUser/GetPlayerSummaries')) return res.end(JSON.stringify({ response: { players: (u.searchParams.get('steamids') || '').split(',').map(i => players[i]).filter(Boolean) } }));
  res.statusCode = 404; res.end('{}');
}).listen(MOCK);
rmRetry(DATA);
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, WS_URL_TOKEN: '1', PORT, HTTPS: '0', DATA_DIR: DATA, STATIC_BUNDLE: '0', STEAM_OPENID_URL: `http://127.0.0.1:${MOCK}/openid/login`, STEAM_API_BASE: `http://127.0.0.1:${MOCK}`, STEAM_API_KEY: 'x', ACTIVITY_POLL_MS: '500' }, stdio: 'ignore' });
for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = async (t, m, p, b) => { const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(t ? { authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${m} ${p}: ${r.status} ${JSON.stringify(d)}`); return d; };

// ---------- pessoas ----------
const PEOPLE = [['voce', 'Você', 'online', ''], ['analu', 'Ana Lu', 'online', 'bora de cs?'], ['brunao', 'Brunão', 'online', ''], ['carlinha', 'Carlinha', 'idle', 'volto já'],
  ['diegao', 'Diegão', 'dnd', 'rankeada, não perturbe'], ['edu', 'Edu', 'online', ''], ['fe', 'Fê', 'idle', '']];
// cada pessoa fica conectada (online, e a Steam dela é consultada); o id vem do READY
const U = {}, sockets = [];
const online = (tok) => new Promise((res, rej) => { const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + tok); sockets.push(ws); ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.t === 'READY') res(m.d.user.id); }); ws.on('error', rej); });
for (const [u, name, status, cs] of PEOPLE) {
  const r = await call('', 'POST', '/register', { username: u, password: 'Demo.senha-12345' });
  await call(r.token, 'PATCH', '/me', { display_name: name, status, custom_status: cs });
  U[u] = { tok: r.token, id: await online(r.token) };
}
const me = U.voce;
for (const u of Object.keys(U).filter(k => k !== 'voce')) { await call(me.tok, 'POST', '/relationships', { username: u }); await call(U[u].tok, 'PUT', '/relationships/' + me.id, {}); }

// ---------- servidores, canais e mensagens ----------
const say = async (who, cid, content) => { const m = await call(U[who].tok, 'POST', `/channels/${cid}/messages`, { content }); await sleep(30); return m; };
const react = (who, cid, mid, e) => call(U[who].tok, 'PUT', `/channels/${cid}/messages/${mid}/reactions/${encodeURIComponent(e)}`);
const g1 = await call(me.tok, 'POST', '/guilds', { name: 'Resenha da Firma' });
const inv1 = await call(me.tok, 'POST', `/guilds/${g1.id}/invites`, {});
for (const u of ['analu', 'brunao', 'carlinha', 'diegao', 'edu', 'fe']) await call(U[u].tok, 'POST', `/invites/${inv1.code}`);
const chs1 = (await call(me.tok, 'GET', `/guilds/${g1.id}/channels`)).channels || g1.channels;
const geral = chs1.find(c => c.type === 0), cat = (t) => chs1.find(c => c.type === 4 && c.position === (t ? 10 : 0))?.id;
const memes = await call(me.tok, 'POST', `/guilds/${g1.id}/channels`, { name: 'memes', type: 0, parent_id: cat(0) });
const rank = await call(me.tok, 'POST', `/guilds/${g1.id}/channels`, { name: 'Rankeada', type: 2, parent_id: cat(1) });
const voz1 = chs1.find(c => c.type === 2);
const m1 = await say('analu', geral.id, 'Boa noite, turma! Alguém pra um cs mais tarde?');
await say('brunao', geral.id, 'eu topo, só termino o Valheim aqui');
await say('carlinha', geral.id, 'to dentro depois das 22h');
const m4 = await say('diegao', geral.id, 'quem perder paga a pizza 🍕');
await say('edu', geral.id, 'apostado');
await say('voce', geral.id, 'fechou, chamo vocês na Rankeada');
await say('fe', geral.id, 'gravei um clipe insano ontem, já mando');
await react('brunao', geral.id, m1.id, '🔥'); await react('carlinha', geral.id, m1.id, '🔥'); await react('voce', geral.id, m4.id, '😂'); await react('edu', geral.id, m4.id, '😂');
await say('edu', memes.id, 'quando o time inteiro decide fazer rush B sem avisar');
await say('analu', memes.id, 'KKKKKKKK clássico');
await say('fe', memes.id, 'o Diegão no último round 💀');
const g2 = await call(U.analu.tok, 'POST', '/guilds', { name: 'Noite do CS' });
const inv2 = await call(U.analu.tok, 'POST', `/guilds/${g2.id}/invites`, {});
for (const u of ['voce', 'diegao', 'edu']) await call(U[u].tok, 'POST', `/invites/${inv2.code}`);
const chs2 = (await call(U.analu.tok, 'GET', `/guilds/${g2.id}/channels`)).channels || g2.channels;
const geral2 = chs2.find(c => c.type === 0), voz2 = chs2.find(c => c.type === 2);
await say('analu', geral2.id, 'Mix hoje 21h, quem vem?');
await say('diegao', geral2.id, 'presente');
await say('edu', geral2.id, 'levo o café ☕');
const dm = await call(me.tok, 'POST', '/dms', { user_id: U.analu.id }).catch((e) => { console.log('dm:', e.message); return null; });
if (dm?.id) { await say('analu', dm.id, 'oi! viu o clipe da Fê?'); await say('voce', dm.id, 'vi, ficou muito bom'); await say('analu', dm.id, 'bora jogar mais tarde?'); }

// ---------- jogos (Steam simulada) ----------
const link = async (u, n) => { const r = await call(U[u].tok, 'POST', '/integrations/steam/link'); const rt = new URL(r.url).searchParams.get('openid.return_to'), x = new URL(rt);
  for (const [k, v] of Object.entries({ 'openid.ns': 'http://specs.openid.net/auth/2.0', 'openid.mode': 'id_res', 'openid.op_endpoint': `http://127.0.0.1:${MOCK}/openid/login`, 'openid.claimed_id': `https://steamcommunity.com/openid/id/${sid(n)}`, 'openid.identity': `https://steamcommunity.com/openid/id/${sid(n)}`, 'openid.return_to': rt, 'openid.response_nonce': 'n' + n, 'openid.assoc_handle': '1', 'openid.signed': 's', 'openid.sig': 'OK' })) x.searchParams.set(k, v);
  await fetch(x); };
await link('analu', 1); await link('brunao', 2);
await sleep(2500); // a Steam simulada é consultada (as pessoas estão conectadas)

// ---------- passeio pela interface como "Você": grava as respostas ----------
const gets = {}; let ready = null;
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage(); await page.setViewport({ width: 1400, height: 900 });
  page.on('response', async (r) => {
    const u = new URL(r.url()); if (!u.pathname.startsWith('/api/') || r.request().method() !== 'GET' || !r.ok() || /recovery|e2ee|identities|sessions|devices/.test(u.pathname)) return;
    const ct = r.headers()['content-type'] || ''; if (!ct.includes('json')) return;
    try { gets[u.pathname.slice(4) + u.search] = await r.json(); } catch { /* corpo indisponível */ }
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' }); await page.evaluate((t) => localStorage.setItem('lc_token', t), me.tok);
  await page.goto(BASE, { waitUntil: 'domcontentloaded' }); await page.waitForSelector('#rail .rail-wrap', { timeout: 20000 }); await sleep(2500);
  const tour = [['@me', null], [g1.id, geral.id], [g1.id, memes.id], [g2.id, geral2.id], ...(dm?.id ? [['@me', dm.id]] : [])];
  for (const [g, c] of tour) { await page.evaluate((g, c) => window.__lc.go(g, c), g, c); await sleep(1500); }
  for (const k of ['account', 'connections', 'voice', 'perf']) { await page.evaluate((k) => window.__lc.openSettings(k), k); await sleep(900); await page.keyboard.press('Escape'); await sleep(300); }
  // o READY completo (o mesmo que a página recebeu)
  ready = await new Promise((res, rej) => { const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + me.tok); ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.t === 'READY') { ws.close(); res(m.d); } }); ws.on('error', rej); });
} finally { await browser.close(); for (const s of sockets) s.close(); srv.kill(); mock.close(); }

// ---------- quem está em chamada (injetado: sem áudio de verdade) ----------
const vs = (uid, cid, o = {}) => ({ channel_id: cid, user_id: uid, mute: false, deaf: false, ...o });
const G1 = ready.guilds.find(g => g.id === g1.id), G2 = ready.guilds.find(g => g.id === g2.id);
G1.voice_states = [vs(U.brunao.id, rank.id, { screen: true }), vs(U.carlinha.id, rank.id, { mute: true }), vs(U.edu.id, rank.id)];
G2.voice_states = [vs(U.diegao.id, voz2.id)];
void voz1;
// tira o que é da sessão (servidores de conexão, chaves) e marca a hora da gravação (o demo.js anda tudo para "agora")
const STRIP = /^(ice|token|ticket|secret|password|email|phone|totp.*|push.*|session.*)$/i;
const clean = (o) => { if (Array.isArray(o)) return o.map(clean); if (!o || typeof o !== 'object') return o; const r = {}; for (const [k, v] of Object.entries(o)) if (!STRIP.test(k)) r[k] = clean(v); return r; };
const out = { at: Date.now(), me: me.id, ready: clean(ready), gets: clean(gets) };
fs.writeFileSync('public/demodata.js', '// Dados do modo demonstração (gerados por scripts/demo-dados.mjs; não editar à mão). Pessoas e conversas de mentira.\n' +
  'export default ' + JSON.stringify(out) + ';\n');
rmRetry(DATA);
console.log(`public/demodata.js: ${(fs.statSync('public/demodata.js').size / 1024).toFixed(0)} KB, ${Object.keys(gets).length} respostas gravadas`);
setTimeout(() => process.exit(0), 300);
