// Relatório de desempenho da transmissão com linha do tempo (public/perfpanel.js, streamwatch.js, server/perf.js e index.js):
// 1) quem transmite: troca de codificador no meio (ex.: placa -> OpenH264) fica com a hora; o resumo que vai a quem
//    assiste leva o motivo de não ir pelo nativo, a qualidade pedida, pedidos de quadro-chave e o codificador de antes;
// 2) quem assiste: o painel mostra essas linhas, e cada travamento fica com a hora (lido pelo vigia a cada 5 s, com o
//    painel fechado também); o .json exportado traz "travamentos" e, no de quem transmite, "codificadores" e "controle";
// 3) servidor: o relatório automático (stream.log) guarda as camadas, o degrau do controle e a lista de travamentos
//    (antes chegavam vazios: o limite de profundidade cortava os números).
// Uso: node scripts/perf-report-test.mjs (BROWSER=<caminho do Chrome>)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x).slice(0, 700) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('perfrep', 3530, 41830, { DISCOVER_OFF: '1' });
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
async function session(tok) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport({ width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => {
    localStorage.lc_token = t;
    navigator.mediaDevices.getDisplayMedia = async () => { const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const x = c.getContext('2d'); let n = 0; setInterval(() => { n++; x.fillStyle = `hsl(${n * 5 % 360} 60% 40%)`; x.fillRect(0, 0, 1280, 720); x.fillStyle = '#fff'; x.fillRect((n * 13) % 1200, 300, 80, 80); }, 33); return c.captureStream(30); };
    window.__blobs = []; const o = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blobs.push(b); return o.call(URL, b); }; // o .json exportado
  }, tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap');
  return p;
}
const exported = (P) => P.evaluate(async () => { [...document.querySelectorAll('#perfpanel .pf-foot button')].find(b => /Exportar/.test(b.textContent)).click(); await new Promise(r => setTimeout(r, 300)); return JSON.parse(await window.__blobs.at(-1).text()); });
try {
  const ra = await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' }), rb = await api('', 'POST', '/register', { username: 'beto', password: 'Teste.senha-123' });
  const rc = await api('', 'POST', '/register', { username: 'caio', password: 'Teste.senha-123' });
  const g = await api(ra.token, 'POST', '/guilds', { name: 'Live' }); const inv = await api(ra.token, 'POST', `/guilds/${g.id}/invites`); await api(rb.token, 'POST', `/invites/${inv.code}`);
  const A = await session(ra.token), B = await session(rb.token);
  const aid = await A.evaluate(() => window.__lc.S.me.id);
  const vch = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2), g.id);
  for (const p of [A, B]) { await p.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, vch.id); await sleep(500); await p.evaluate(() => [...document.querySelectorAll('#stage .btn')].find(b => /Entrar/.test(b.textContent))?.click()); }
  await sleep(3000);
  await A.evaluate(() => window.__lc.voice.toggleScreen({ res: 720, fps: 30, audio: false, hint: 'motion' }));
  for (let i = 0; i < 60 && !(await B.evaluate((a) => !!window.__lc.voice.peers.get(a)?.streams.screen, aid)); i++) await sleep(150);
  await B.evaluate((a) => { const v = window.__lc.voice; v.openStream(a); v.flowVideo?.(a, false); }, aid);
  await sleep(4000);

  // ---------- 1) quem transmite: troca de codificador com a hora, resumo com o porquê ----------
  const r1 = await A.evaluate(async () => {
    const v = window.__lc.voice, pf = await window.__lc.import('perfpanel.js'), pr = v.sfu.producers.screen;
    await pf.hostSample(performance.now(), 'teste'); const first = pf.encoderHistory();
    const orig = pr.getStats.bind(pr); // o Chromium troca de codificador no meio (placa -> processador)
    pr.getStats = async () => new Map([...(await orig())].map(([k, r]) => [k, r.type === 'outbound-rtp' && r.kind === 'video' ? { ...r, encoderImplementation: 'OpenH264', powerEfficientEncoder: false } : r]));
    v._natWhy = 'udp'; v._natWhyText = null; // como no CGNAT: o nativo não passa pelo furo
    await pf.hostSample(performance.now(), 'teste');
    const s = await pf.hostSummary();
    return { first, hist: pf.encoderHistory(), s, keys: Object.keys(s).length };
  });
  ok(r1.first.length === 1 && !!r1.first[0].enc && !!r1.first[0].em, '1) codificador inicial anotado com a hora', r1.first);
  ok(r1.hist.length === 2 && r1.hist[1].enc === 'OpenH264' && r1.hist[1].hw === false, '1) troca para o OpenH264 anotada', r1.hist);
  ok(r1.s.encPrev === r1.first[0].enc.slice(0, 60) && r1.s.encAt === r1.hist[1].em && r1.s.encoder === 'OpenH264', '1) resumo: codificador de antes e hora da troca', r1.s);
  ok(r1.s.natWhy === 'udp' && r1.s.askedRes === 720 && r1.s.askedFps === 30 && Number.isFinite(r1.s.pli) && Number.isFinite(r1.s.huge), '1) resumo: motivo, pedida, quadro-chave e quadros grandes', r1.s);
  ok(r1.keys > 24 && r1.keys <= 40, '1) resumo cabe no limite do servidor', r1.keys);

  // ---------- 2) quem assiste: painel, hora de cada travamento e .json ----------
  await B.evaluate((a) => { // o recebimento passa a travar: o contador do navegador sobe 2 a cada leitura
    const v = window.__lc.voice, orig = v.streamStats.bind(v); let f = 0;
    v.streamStats = async (u) => { const s = await orig(u); if (s && u === a) s.freezes = (f += 2); return s; };
  }, aid);
  await sleep(11500); // 2 leituras do vigia (5 s), com o painel fechado
  const fzClosed = await B.evaluate(async (a) => (await window.__lc.import('perfpanel.js')).freezeTimes(a), aid);
  ok(fzClosed.length >= 2 && fzClosed.every(e => e.n === 2 && !!e.em) && fzClosed.at(-1).total >= 4, '2) travamentos com hora, lidos com o painel fechado', fzClosed);
  await B.evaluate(async (a) => (await window.__lc.import('perfpanel.js')).openPerf(a), aid);
  await sleep(5500);
  const panel = await B.evaluate(() => document.querySelector('#perfpanel .pf-body')?.innerText || '');
  ok(/Por que não foi pelo nativo\s*portas UDP da transmissão fechadas/.test(panel), '2) painel: por que não foi pelo nativo', panel);
  ok(/Qualidade pedida\s*720p a 30 FPS/.test(panel) && /Codificador antes\s*[^\n]+ \(trocou às \d\d:\d\d:\d\d\)/.test(panel), '2) painel: pedida e codificador de antes com a hora', panel.slice(panel.indexOf('Qualidade pedida')));
  ok(/Pedidos de quadro-chave\s*\d+/.test(panel) && /Últimos travamentos\s*\d\d:\d\d:\d\d \(2\)/.test(panel), '2) painel: quadros-chave e hora dos travamentos', panel);
  const jb = await exported(B);
  ok(Array.isArray(jb.travamentos) && jb.travamentos.length >= 2 && jb.quemTransmite?.natWhy === 'udp' && !!jb.quemTransmite?.encAt, '2) .json de quem assiste: travamentos e o porquê de quem transmite', { t: jb.travamentos, q: jb.quemTransmite });
  ok(!('codificadores' in jb), '2) .json de quem assiste não traz o histórico de quem transmite (é do PC dele)');
  await A.evaluate(async () => (await window.__lc.import('perfpanel.js')).openPerf(window.__lc.S.me.id)); await sleep(2500);
  const ja = await exported(A), pa = await A.evaluate(() => document.querySelector('#perfpanel .pf-body')?.innerText || '');
  ok(Array.isArray(ja.codificadores) && ja.codificadores.length === 2 && Array.isArray(ja.controle), '2) .json de quem transmite: codificadores e controle', { c: ja.codificadores, g: ja.controle });
  ok(/Por que não foi pelo nativo/.test(pa) && /Codificador antes/.test(pa), '2) painel de quem transmite com as mesmas linhas', pa);

  // ---------- 3) servidor: relatório automático guarda os números aninhados ----------
  await api(rc.token, 'POST', '/rum/stream', { device: 'app', role: 'transmitindo', problema: 'teste', reads: [{ fpsCap: 57, fpsOut: 14 }], path: 'chromium', natWhy: 'udp',
    encHist: [{ em: '2026-12-06T13:40:00.000Z', enc: 'MediaFoundationVideoEncodeAccelerator (AMDh264Encoder)', hw: true }, { em: '2026-12-06T14:10:00.000Z', enc: 'OpenH264', hw: false }],
    gov: { step: { h: 720, f: 40 }, layersOff: true, note: 'Processador no limite: 720p a 40 FPS.' }, layers: [{ rid: '0', w: 1280, h: 720, fps: 14, pli: 3, huge: 1 }],
    travamentos: [{ em: '2026-12-06T13:45:00.000Z', n: 2, total: 10, fps: 13 }] });
  const rep = ((await api(ra.token, 'GET', '/perf')).transmissoes || []).find(x => x.problema === 'teste'), d = rep?.detalhes || {};
  ok(d.layers?.[0]?.pli === 3 && d.layers[0].w === 1280 && d.gov?.step?.h === 720 && d.gov.step.f === 40, '3) camadas e degrau do controle com os números', d);
  ok(d.natWhy === 'udp' && d.encHist?.[1]?.enc === 'OpenH264' && d.encHist[1].hw === false && d.travamentos?.[0]?.n === 2, '3) motivo, trocas de codificador e travamentos guardados', d);
} catch (e) { ok(false, 'erro: ' + (e.stack || e.message)); }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
