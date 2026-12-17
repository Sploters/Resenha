// Entrada rápida na voz (public/voice.js fastAsk, server/index.js sfuPrepare): a resposta da entrada já traz os canais de
// mídia e as vozes da sala ligadas. Confere: 2ª entrada sem pedidos a mais e com som; navegador que mudou o que recebe cai no
// jeito normal; app antigo (sem "fast") segue funcionando; ensurdecido entra com as vozes paradas; quem liga a câmera
// enquanto a outra pessoa ainda conecta não se perde. Uso: node scripts/voice-fast-join-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('fastjoin', 3468, 41468);
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => { const r = await api('', 'POST', '/register', { username: name, password: 'Teste.senha-123' }); return { tok: r.token, id: (await api(r.token, 'PATCH', '/me', {})).id }; };
const br = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
try {
  const a = await reg('ana'), b = await reg('bia'), g = await api(a.tok, 'POST', '/guilds', { name: 'T' });
  await api(b.tok, 'POST', '/invites/' + (await api(a.tok, 'POST', `/guilds/${g.id}/invites`)).code);
  const vch = (await api(a.tok, 'GET', `/guilds/${g.id}/channels`)).channels.find(c => c.type === 2);
  const open = async (tok) => { const p = await (await br.createBrowserContext()).newPage(); p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok); await p.goto(`${BASE}/#/${g.id}/${vch.id}`); await p.waitForFunction(() => window.__lc?.voice && window.__lc.S?.synced, { timeout: 60000 });
    await p.evaluate(() => { const v = window.__lc.voice, s = v.send; window.__ops = []; v.send = function (t, d) { window.__ops.push(t === 'SFU' ? d.op : t); return s.call(this, t, d); }; }); return p; };
  const A = await open(a.tok), B = await open(b.tok);
  const join = async (p) => { await p.evaluate((c) => { window.__ops.length = 0; return window.__lc.voice.join(c); }, vch.id); };
  const leave = async (p) => { await p.evaluate(() => window.__lc.voice.leave()); await sleep(500); };
  const heard = (p, uid, t = 8000) => p.waitForFunction(async (uid) => { const e = [...(window.__lc.voice.sfu?.consumers.values() || [])].find(x => x.uid === uid && x.source === 'mic'); if (!e) return false; const st = [...(await e.c.rtpReceiver.getStats()).values()].find(x => x.type === 'inbound-rtp'); return (st?.packetsReceived || 0) > 20; }, { timeout: t, polling: 100 }, uid).then(() => true, () => false);
  const ops = (p) => p.evaluate(() => window.__ops.filter(x => ['transport', 'producers', 'consume', 'resume', 'pause'].includes(x)));
  await join(B); await B.waitForFunction(() => window.__lc.voice.sfu?.producers?.mic, { timeout: 15000 });

  await join(A); ok(await heard(A, b.id), '1ª entrada neste navegador: ouve quem já estava', await ops(A)); ok(await heard(B, a.id), 'e quem já estava ouve quem entrou');
  ok(!!(await A.evaluate(() => localStorage.lc_voz_caps)), 'guarda o que este navegador recebe para a próxima vez');
  await leave(A); await join(A); const o2 = (ok(await heard(A, b.id), '2ª entrada: ouve quem já estava'), await ops(A));
  ok(!o2.some(x => x !== 'pause'), 'sem pedir canais, lista nem vozes: tudo veio na resposta da entrada', o2); ok(await heard(B, a.id), 'e é ouvida');

  await leave(A); await A.evaluate(() => { const v = window.__lc.voice, f = v.fastAsk; v.fastAsk = function () { const r = f.call(this); this._askCaps = { codecs: [], headerExtensions: [] }; this.fastAsk = f; return r; }; });
  await join(A); const n3 = await heard(A, b.id); ok(n3, 'o navegador mudou o que recebe: as vozes entram do jeito normal', await ops(A));
  const recv = await A.evaluate(async () => [...(await window.__lc.voice.sfu.recv.getStats()).values()].filter(x => x.type === 'inbound-rtp').length); ok(recv === 1, 'e uma voz só por pessoa', recv);

  await leave(A); await A.evaluate(() => { const v = window.__lc.voice, f = v.fastAsk; v.fastAsk = function () { f.call(this); this.fastAsk = f; return {}; }; });
  await join(A); ok(await heard(A, b.id), 'app antigo (sem o pedido rápido): entra passo a passo', await ops(A));

  await leave(A); await A.evaluate(() => window.__lc.voice.toggleDeaf()); await join(A); await sleep(2500);
  const pk = () => A.evaluate(async (uid) => { const e = [...(window.__lc.voice.sfu?.consumers.values() || [])].find(x => x.uid === uid && x.source === 'mic'); const st = e && [...(await e.c.rtpReceiver.getStats()).values()].find(x => x.type === 'inbound-rtp'); return st?.packetsReceived || 0; }, b.id);
  const p1 = await pk(); await sleep(1000); const p2 = await pk(); ok(p2 - p1 < 5, 'entrou ensurdecida: as vozes ficam paradas no servidor', { p1, p2 });
  await A.evaluate(() => window.__lc.voice.toggleDeaf()); ok(await heard(A, b.id), 'ligou o som: volta a ouvir');

  // a câmera da Bia liga enquanto a Ana ainda está montando a conexão
  await leave(A); await A.evaluate(() => { const v = window.__lc.voice, f = v.sfuStart; v.sfuStart = async function (x) { this.sfuStart = f; await new Promise(r => setTimeout(r, 2500)); return f.call(this, x); }; });
  const j = join(A); await sleep(700); await B.evaluate(() => window.__lc.voice.toggleCam()); await j;
  ok(await A.waitForFunction((uid) => [...(window.__lc.voice.sfu?.consumers.values() || [])].some(e => e.uid === uid && e.source === 'cam'), { timeout: 10000 }, b.id).then(() => true, () => false), 'câmera ligada enquanto a outra pessoa conectava: aparece');
} catch (e) { ok(false, 'erro: ' + e.message); }
await br.close(); console.log(fails ? `\n${fails} falha(s)` : '\nTudo certo'); process.exit(fails ? 1 : 0);
