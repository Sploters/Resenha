// Medidas da etapa 1 do polimento (benchmark, não é teste da suíte; depende da máquina). Num servidor de teste local:
// - troca de canal (mesmo servidor) e troca de servidor, sem chamada: do go() até as mensagens na tela (como a
//   telemetria channel_switch), com a CPU normal e 4x mais lenta (PC fraco);
// - atraso da voz numa chamada de 2 pessoas pelo SFU: espera no buffer de quem ouve (jitter buffer), ida e volta da
//   rede (RTT) e o atraso estimado da boca ao ouvido = RTT/2 + buffer + 20 ms do quadro Opus + ~20 ms de captura e saída.
//   Aqui a rede é local (RTT ~0): pela internet, some a metade do ping de cada um.
// Os outros números da etapa saem de perf-open (abertura e download), perf-switch (troca em chamada), weight-bench e
// desktop-weight-bench (CPU e memória) e do freeze.log do servidor (travadas).
// Uso: BROWSER=... node scripts/medir-etapa1.mjs   (N=8 trocas por caso)
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER, N = +(process.env.N || 8);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const med = (a) => { const s = a.filter(x => x >= 0).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const BASE = await ownServer('medir1', 3392, 41392, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().catch(() => ({})));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana'), bia = await reg('bia');
const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'];
const open = async (browser, tok) => { const p = await browser.newPage(); await p.setViewport({ width: 1440, height: 900 }); await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok); await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap', { timeout: 60000 }); return p; };
const bA = await puppeteer.launch({ executablePath: EXE, headless: true, args }), bB = await puppeteer.launch({ executablePath: EXE, headless: true, args });
// dois servidores, dois canais de texto em cada, 40 mensagens por canal (o limite de envio pede pausas)
const guilds = [];
for (const name of ['Turma', 'Clã']) {
  const gid = (await call(ana.tok, 'POST', '/guilds', { name })).id;
  const inv = (await call(ana.tok, 'POST', `/guilds/${gid}/invites`, {})).code; await call(bia.tok, 'POST', `/invites/${inv}`);
  guilds.push({ gid, inv });
}
const A = await open(bA, ana.tok);
for (const g of guilds) {
  g.texts = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.filter(c => c.type === 0).map(c => c.id), g.gid);
  if (g.texts.length < 2) { await call(ana.tok, 'POST', `/guilds/${g.gid}/channels`, { name: 'papo', type: 0 }); await sleep(500); g.texts = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.filter(c => c.type === 0).map(c => c.id), g.gid); }
  g.voice = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2)?.id, g.gid);
  for (const cid of g.texts.slice(0, 2)) for (let i = 0; i < 40; i++) { const r = await call(i % 2 ? ana.tok : bia.tok, 'POST', `/channels/${cid}/messages`, { content: `mensagem ${i} de teste com um pouco de texto para ocupar a linha` }); if (!r.id) { await sleep(1500); i--; } }
}
const sw = (gid, cid) => A.evaluate((gid, cid) => new Promise((res) => {
  const t = performance.now(); window.__lc.go(gid, cid);
  const done = () => requestAnimationFrame(() => res(Math.round(performance.now() - t))), stop = t + 15000;
  const k = () => (performance.now() > stop ? res(-1) : window.__lc.S.view.cid === cid && window.__lc.S.messages.has(cid) && document.querySelector('#msgs .msg') && !document.querySelector('#msgs .skeleton') ? done() : setTimeout(k, 2)); k();
}), gid, cid);
const out = {};
const cdp = await A.createCDPSession();
for (const cpu of [1, 4]) {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  const ch = [], sv = [];
  for (let i = 0; i < N; i++) { ch.push(await sw(guilds[0].gid, guilds[0].texts[i % 2])); await sleep(400); }
  if (ch.includes(-1) || sv.includes(-1)) console.log('  troca não terminou:', guilds[0].texts);
  for (let i = 0; i < N; i++) { const g = guilds[i % 2]; sv.push(await sw(g.gid, g.texts[0])); await sleep(400); }
  out[`cpu${cpu}`] = { troca_canal_ms: med(ch.slice(1)), troca_servidor_ms: med(sv.slice(1)), canal: ch, servidor: sv };
}
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
// voz: os dois na mesma sala; mede no lado de quem ouve
const B = await open(bB, bia.tok), vc = guilds[0].voice;
await B.evaluate((gid, cid) => { window.__lc.go(gid, cid); return window.__lc.joinVoice(cid); }, guilds[0].gid, vc);
await A.evaluate((gid, cid) => { window.__lc.go(gid, cid); return window.__lc.joinVoice(cid); }, guilds[0].gid, vc);
await A.waitForFunction(() => window.__lc.voice?.sfu?.ready, { timeout: 30000 }); await B.waitForFunction(() => window.__lc.voice?.sfu?.ready, { timeout: 30000 });
await sleep(12000);
out.voz = await A.evaluate(async () => {
  const v = window.__lc.voice, st = await v.sfu.recv.getStats(), snd = await v.sfu.send.getStats(); let jb = null, jitter = null, rtt = null, lost = null;
  st.forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'audio' && r.jitterBufferEmittedCount > 0) { jb = Math.round(r.jitterBufferDelay / r.jitterBufferEmittedCount * 1000); jitter = Math.round((r.jitter || 0) * 1000); lost = r.packetsLost; } });
  snd.forEach(r => { if (r.type === 'candidate-pair' && r.nominated && r.currentRoundTripTime != null) rtt = Math.round(r.currentRoundTripTime * 1000); });
  return { buffer_ms: jb, jitter_ms: jitter, rtt_ms: rtt, perdidos: lost, atraso_estimado_ms: jb == null ? null : Math.round((rtt || 0) / 2 + jb + 20 + 20) };
});
console.log(JSON.stringify(out));
await bA.close(); await bB.close(); process.exit(0);
