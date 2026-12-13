// Balão de fala e sinal de internet no quadro da chamada (public/callbubble.js, public/netsig.js), num navegador de verdade:
// - quem está na chamada manda mensagem no chat da sala: balão em cima do avatar dele, texto longo cortado com "…", emoji
//   normal; some em ~5 s; mensagem de quem não está na chamada não vira balão;
// - sinal: a dona (admin) vê os tracinhos azuis de quem está bem, com o atraso ao passar o mouse; o membro comum não vê nada
//   com conexão boa; com conexão ruim os dois veem o quadro rosa, apagado, com "travando · N ms".
// Uso: node scripts/callbubble-test.mjs   (BROWSER=caminho do Chromium/Edge)
import WebSocket from 'ws';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const BASE = process.env.BASE || await ownServer('callbubble', 3783, 41983);
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
let fails = 0;
const ok = (c, msg, extra) => { console.log((c ? '  ok   ' : '  FAIL ') + msg + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const api = (tok, method, p, body) => fetch(BASE + '/api' + p, { method, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json());
const reg = async (u) => { const t = (await api('', 'POST', '/register', { username: u, password: 'Teste.senha-123' })).token; await api(t, 'PATCH', '/me', {}); return t; };
const A = await reg('dona'), B = await reg('beto'), C = await reg('caio'), D = await reg('duda');
const g = await api(A, 'POST', '/guilds', { name: 'Balões' });
const inv = await api(A, 'POST', `/guilds/${g.id}/invites`, {});
for (const t of [B, C, D]) await api(t, 'POST', `/invites/${inv.code}`, {});
// beto: só pelo gateway (na chamada, sem áudio)
const gw = (tok) => new Promise((res) => { const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + tok); ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.t === 'READY') res({ ws, me: m.d.user }); }); });
const b = await gw(B);

fs.mkdirSync(SH, { recursive: true });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', protocolTimeout: 60000, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
async function page(tok) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport({ width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok);
  await p.goto(BASE); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
  return p;
}
try {
  const [pa, pc] = [await page(A), await page(C)];
  const vc = await pa.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(x => x.type === 2).id, g.id);
  for (const p of [pa, pc]) await p.evaluate(async (gid, vc) => { await window.__lc.voice.join(vc); window.__lc.go(gid, vc); }, g.id, vc);
  b.ws.send(JSON.stringify({ t: 'VOICE_JOIN', d: { channel_id: vc } }));
  const tile = `#stage .tile.utile[data-uid="${b.me.id}"]`;
  for (const p of [pa, pc]) await p.waitForSelector(tile, { timeout: 20000 });

  // 1) balão
  const long = 'Bora jogar mais uma? 🎮 ' + 'Essa partida foi incrível demais, ninguém esperava aquela virada no final '.repeat(3);
  await api(B, 'POST', `/channels/${vc}/messages`, { content: long });
  await pa.waitForSelector(`${tile} > .cbubble`, { timeout: 5000 }).catch(() => null);
  const bub = await pa.$eval(`${tile} > .cbubble`, (el) => { const s = getComputedStyle(el); return { text: el.textContent, bg: s.backgroundColor, color: s.color, weight: +s.fontWeight, border: s.borderTopWidth, shadow: s.boxShadow, tilt: el.style.getPropertyValue('--tilt') }; }).catch(() => null);
  ok(!!bub && bub.text.startsWith('Bora jogar mais uma? 🎮') && bub.text.endsWith('…') && [...bub.text].length <= 70, 'balão em cima do avatar de quem mandou, com emoji e cortado com "…"', bub?.text);
  ok(bub && bub.bg === 'rgb(255, 255, 255)' && bub.color === 'rgb(0, 0, 0)' && bub.weight >= 700 && bub.border === '3px' && /3px 3px 0px/.test(bub.shadow) && Math.abs(parseFloat(bub.tilt)) <= 2, 'visual de HQ: branco, preto em negrito, contorno de 3 px, sombra dura, torto até 2°', bub);
  await sleep(300); await pa.screenshot({ path: `${SH}/balao-chamada.png` });
  await sleep(5600);
  ok(!(await pa.$(`${tile} > .cbubble`)), 'o balão some em ~5 s');
  await api(D, 'POST', `/channels/${vc}/messages`, { content: 'oi de fora' }); await sleep(800);
  ok(!(await pa.$('#stage .cbubble')), 'mensagem de quem não está na chamada não vira balão');

  // 2) sinal de internet
  const sig = (p) => p.$eval(tile, (t) => ({ sig: !!t.querySelector('.netsig'), bad: t.classList.contains('netbad'), on: t.querySelectorAll('.netsig .nbars i.on').length, tag: t.querySelector('.netsig .ntag')?.textContent || '', tip: t.querySelector('.netsig')?.title || '', op: getComputedStyle(t.querySelector(':scope > .avatar') || t).opacity })).catch(() => null);
  b.ws.send(JSON.stringify({ t: 'VOICE_NET', d: { ms: 42 } })); await sleep(1200);
  const [ga, gc] = [await sig(pa), await sig(pc)];
  ok(ga?.sig && !ga.bad && ga.on === 4 && /42 ms/.test(ga.tip), 'admin: tracinhos azuis de quem está bem, com o atraso ao passar o mouse', ga);
  ok(gc && !gc.sig && !gc.bad, 'membro comum: nada com conexão boa', gc);
  b.ws.send(JSON.stringify({ t: 'VOICE_NET', d: { ms: 380 } })); await sleep(1200);
  const [ba, bc] = [await sig(pa), await sig(pc)];
  ok([ba, bc].every(x => x?.sig && x.bad && x.tag === 'travando · 380 ms' && x.on === 1 && +x.op < 1), 'conexão ruim: os dois veem o quadro rosa, apagado, "travando · 380 ms"', [ba, bc]);
  await pc.screenshot({ path: `${SH}/sinal-ruim.png` });
  b.ws.send(JSON.stringify({ t: 'VOICE_NET', d: { ms: 60 } })); await sleep(1200);
  const [na, nc] = [await sig(pa), await sig(pc)];
  ok(na?.sig && !na.bad && nc && !nc.sig && !nc.bad, 'voltou ao normal: o aviso some para o membro; o admin segue vendo azul', [na, nc]);
} catch (e) { console.log('  FAIL', e.message); fails++; }
b.ws.close(); await browser.close();
console.log(fails ? `\n${fails} FALHA(S)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
