// Sala de voz separada por times (server/index.js VOICE_TEAM, server/sfu.js sfuSetTeams, public/voicerooms.js): todos na
// mesma call; quem é do mesmo time se ouve, o outro time não ouve, não vê a câmera e não ouve o soundboard; quem está sem
// time ouve todos e é ouvido por todos. Parte 1 pelo gateway (regras); parte 2 com 4 navegadores (kbps de voz e de vídeo).
// Uso: node scripts/voice-teams-test.mjs   (BROWSER=caminho do Chromium/Edge)
import WebSocket from 'ws';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { ownServer } from './test-server.mjs';
const BASE = process.env.BASE || await ownServer('voiceteams', 3441, 41760);
let fails = 0;
const ok = (c, msg, extra) => { console.log((c ? '  ok   ' : '  FAIL ') + msg + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const call = async (tok, method, path, body) => {
  const r = await fetch(BASE + '/api' + path, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
function gateway(tok) {
  const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + tok), q = [], waiters = [];
  ws.on('message', (raw) => { const m = JSON.parse(raw); const i = waiters.findIndex(w => w.t === m.t && (!w.f || w.f(m.d))); if (i >= 0) waiters.splice(i, 1)[0].res(m.d); else q.push(m); });
  return {
    ws, send: (t, d) => ws.send(JSON.stringify({ t, d })), flush: () => { q.length = 0; },
    wait: (t, f, ms = 4000) => new Promise((res, rej) => { const i = q.findIndex(m => m.t === t && (!f || f(m.d))); if (i >= 0) return res(q.splice(i, 1)[0].d); const w = { t, f, res }; waiters.push(w); setTimeout(() => { const k = waiters.indexOf(w); if (k >= 0) { waiters.splice(k, 1); rej(new Error('timeout ' + t)); } }, ms); }),
  };
}
const got = (p) => p.then(() => true, () => false);
const sfx = Math.random().toString(36).slice(2, 7);
async function person(name) {
  const tok = (await call('', 'POST', '/register', { username: name + sfx, password: 'Teste.senha-123' })).data.token;
  const gw = gateway(tok), ready = await gw.wait('READY');
  return { tok, gw, id: ready.user.id };
}

// ---------- parte 1: regras do servidor ----------
const own = await person('dono'), a = await person('ana'), b = await person('bia'), c = await person('caio'), d = await person('duda');
const g = (await call(own.tok, 'POST', '/guilds', { name: 'Times' })).data;
const gc = await own.gw.wait('GUILD_CREATE');
const inv = (await call(own.tok, 'POST', `/guilds/${g.id}/invites`)).data;
for (const u of [a, b, c, d]) { await call(u.tok, 'POST', `/invites/${inv.code}`); await u.gw.wait('GUILD_CREATE'); }
const room = gc.channels.find(x => x.type === 2);
const join = async (u) => { u.gw.flush(); const w = u.gw.wait('VOICE_STATE', x => x.user_id === u.id && x.channel_id === room.id); u.gw.send('VOICE_JOIN', { channel_id: room.id }); await w.catch(() => null); };
const leave = async (u) => { u.gw.flush(); const w = u.gw.wait('VOICE_STATE', x => x.user_id === u.id && !x.channel_id); u.gw.send('VOICE_LEAVE', {}); await w.catch(() => null); };
for (const u of [a, b, c, d]) await join(u);

// fora da sala não mexe nos times
own.gw.send('VOICE_TEAM', { set: { [a.id]: 'blue' } }); await sleep(400);
ok(!(await got(b.gw.wait('VOICE_STATE', x => x.user_id === a.id && x.team, 600))), 'quem não está na sala não separa os times');

const seen = d.gw.wait('VOICE_STATE', x => x.user_id === c.id && x.team === 'red'), told = c.gw.wait('VOICE_TEAM_SET', x => x.by === a.id && x.team === 'red');
a.gw.send('VOICE_TEAM', { set: { [a.id]: 'blue', [b.id]: 'blue', [c.id]: 'red', [d.id]: 'verde', ninguem: 'red' } });
ok(await got(seen), 'ana separa: todos veem caio no time vermelho');
ok(await got(told), 'caio é avisado de que a ana o colocou no time vermelho');
ok(!(await got(own.gw.wait('VOICE_STATE', x => x.user_id === d.id && x.team, 500))), 'cor que não existe (verde) deixa a duda sem time');

// soundboard: o outro time não ouve; quem está sem time ouve e é ouvido por todos
const sb = (u) => u.gw.wait('SOUNDBOARD', x => x.user_id === a.id, 1000);
for (const u of [a, b, c, d]) u.gw.flush();
a.gw.send('SOUNDBOARD', { url: '/files/x.ogg', name: 'buzina' });
const [sa, sbb, sc, sd] = await Promise.all([a, b, c, d].map(u => got(sb(u))));
ok(sa && sbb && !sc && sd, 'soundboard da ana (azul): ana, bia e duda (sem time) ouvem; caio (vermelho) não', { sa, sbb, sc, sd });
const sbD = (u) => u.gw.wait('SOUNDBOARD', x => x.user_id === d.id, 1000);
await sleep(1200); // fora da rajada do limite do soundboard
d.gw.send('SOUNDBOARD', { url: '/files/y.ogg', name: 'risada' });
const all = await Promise.all([a, b, c].map(u => got(sbD(u))));
ok(all.every(Boolean), 'soundboard da duda (sem time): todos ouvem', all);

// sair e voltar: entra sem time
await leave(c); await join(c);
ok(!(await got(a.gw.wait('VOICE_STATE', x => x.user_id === c.id && x.team, 500))), 'caio saiu e voltou: entra sem time');
// juntar todo mundo
const back = b.gw.wait('VOICE_STATE', x => x.user_id === a.id && !x.team && x.channel_id === room.id);
c.gw.send('VOICE_TEAM', { clear: true });
ok(await got(back), 'qualquer um da sala junta todo mundo de novo (time some)');
for (const u of [a, b, c, d]) await leave(u);
for (const u of [own, a, b, c, d]) u.gw.ws.close();

// ---------- parte 2: o áudio e o vídeo de verdade (4 navegadores) ----------
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const WAV = path.resolve('./.testdata-voiceteams.wav');
{ // "fala" contínua: tom com vibrato e volume variando (um tom puro a redução de ruído apaga)
  const rate = 48000, n = rate * 30, pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) { const t = i / rate; pcm[i] = Math.round(0.4 * 32767 * Math.sin(2 * Math.PI * (220 + 30 * Math.sin(2 * Math.PI * 5 * t)) * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * t))); }
  const hd = Buffer.alloc(44); hd.write('RIFF', 0); hd.writeUInt32LE(36 + n * 2, 4); hd.write('WAVEfmt ', 8); hd.writeUInt32LE(16, 16); hd.writeUInt16LE(1, 20); hd.writeUInt16LE(1, 22);
  hd.writeUInt32LE(rate, 24); hd.writeUInt32LE(rate * 2, 28); hd.writeUInt16LE(2, 32); hd.writeUInt16LE(16, 34); hd.write('data', 36); hd.writeUInt32LE(n * 2, 40);
  fs.writeFileSync(WAV, Buffer.concat([hd, Buffer.from(pcm.buffer)]));
}
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', protocolTimeout: 90000, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + WAV, '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
async function page(tok) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport({ width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok);
  await p.goto(BASE); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
  return p;
}
// kbps que chegam de uid (voz ou vídeo da câmera)
const kbpsFrom = (p, uid, source = 'mic', ms = 2000) => p.evaluate(async (uid, source, ms) => {
  const s = window.__lc.voice.sfu, recv = [...s.consumers.values()].filter(e => e.source === source && e.uid === uid).map(e => e.c.rtpReceiver);
  const snap = async () => { let n = 0; for (const r of recv) (await r.getStats()).forEach(x => { if (x.type === 'inbound-rtp') n += x.bytesReceived || 0; }); return n; };
  const x = await snap(); await new Promise(r => setTimeout(r, ms)); return Math.round(((await snap()) - x) * 8 / ms);
}, uid, source, ms);
try {
  const [ra, rb, rc, rd] = [await person('alice'), await person('bruno'), await person('carla'), await person('davi')];
  const g2 = (await call(ra.tok, 'POST', '/guilds', { name: 'Turma' })).data, inv2 = (await call(ra.tok, 'POST', `/guilds/${g2.id}/invites`)).data.code;
  for (const u of [rb, rc, rd]) await call(u.tok, 'POST', '/invites/' + inv2);
  for (const u of [ra, rb, rc, rd]) u.gw.ws.close();
  const [A, B, C, D] = [await page(ra.tok), await page(rb.tok), await page(rc.tok), await page(rd.tok)];
  const vc = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(x => x.type === 2).id, g2.id);
  for (const p of [A, B, C, D]) await p.evaluate(async (vc) => { await window.__lc.voice.join(vc); for (let i = 0; i < 100 && !window.__lc.voice.sfu?.ready; i++) await new Promise(r => setTimeout(r, 100)); }, vc);
  await sleep(3000);
  ok((await Promise.all([A, B, C, D].map(p => p.evaluate(() => !!window.__lc.voice.sfu?.ready)))).every(Boolean), 'os quatro na sala pelo SFU');
  await C.evaluate(() => window.__lc.voice.toggleCam()); await sleep(3000); // carla liga a câmera
  ok((await kbpsFrom(A, rc.id, 'cam')) > 20, 'antes dos times, a alice vê a câmera da carla');
  ok((await kbpsFrom(C, ra.id)) > 10, 'antes dos times, a carla ouve a alice');
  // alice e bruno azuis, carla vermelha, davi sem time
  await A.evaluate((ids) => window.__lc.voice.send('VOICE_TEAM', { set: ids }), { [ra.id]: 'blue', [rb.id]: 'blue', [rc.id]: 'red' });
  await sleep(1500);
  const [ab, ac, ad, ca, da, ac2] = [await kbpsFrom(B, ra.id), await kbpsFrom(C, ra.id), await kbpsFrom(D, ra.id), await kbpsFrom(A, rc.id), await kbpsFrom(A, rd.id), await kbpsFrom(A, rc.id, 'cam')];
  ok(ab > 10, 'bruno (azul) ouve a alice (azul)', ab);
  ok(ac < 2, 'carla (vermelha) não recebe nada da voz da alice', ac);
  ok(ca < 2, 'alice não recebe nada da voz da carla', ca);
  ok(ac2 < 2, 'alice não recebe a câmera da carla', ac2);
  ok(ad > 10, 'davi (sem time) ouve a alice', ad);
  ok(da > 10, 'alice ouve o davi (sem time)', da);
  // a lista da sala na alice, em grupos por cor
  await A.evaluate((gid, cid) => window.__lc.go(gid, cid), g2.id, vc);
  const groups = await A.waitForFunction(() => document.querySelectorAll('.vusers.byteam .vgroup').length === 3, { timeout: 5000 }).then(() => A.$$eval('.vusers.byteam .vgroup', els => els.map(e => e.querySelector('.vg-name').textContent + ':' + e.querySelector('.vg-n').textContent)), () => []);
  ok(groups.join() === 'Time azul:2,Time vermelho:1,Sem time:1', 'na lista da sala: Time azul, Time vermelho e Sem time', groups);
  ok(await A.$eval(`.tile.utile.rival[data-uid="${rc.id}"]`, () => true).catch(() => false), 'no palco da alice, a carla aparece como do outro time (sem câmera)');
  fs.mkdirSync('.testshots', { recursive: true }); await A.screenshot({ path: '.testshots/voice-teams.png' });
  // carla vira azul: passa a ouvir e ver
  await A.evaluate((id) => window.__lc.voice.send('VOICE_TEAM', { set: { [id]: 'blue' } }), rc.id); await sleep(1500);
  ok((await kbpsFrom(C, ra.id)) > 10, 'carla trocou para o azul: ouve a alice', null);
  ok((await kbpsFrom(A, rc.id, 'cam')) > 20, 'e a alice volta a ver a câmera da carla');
  await A.evaluate((id) => window.__lc.voice.send('VOICE_TEAM', { set: { [id]: 'red' } }), rc.id); await sleep(1200);
  await B.evaluate(() => window.__lc.voice.send('VOICE_TEAM', { clear: true })); await sleep(1500);
  ok((await kbpsFrom(C, ra.id)) > 10, 'times desfeitos: todos se ouvem de novo');
} catch (e) { ok(false, 'erro: ' + e.message); }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\nTIMES OK');
process.exit(fails ? 1 : 0);
