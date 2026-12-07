// Cartão "Transmitindo agora" da lista da sala de voz (public/livepip.js streamHover, public/side.js vuserRow).
// Bug: depois que a pessoa parava de transmitir, passar o mouse na linha dela ainda abria o cartão "AO VIVO" com o último
// quadro e "Assistir transmissão" (o ouvinte ficava na linha que o morph() reaproveita). Confere, para quem assiste e para
// quem transmite: o cartão abre só enquanto transmite, fecha quando a transmissão acaba, o "Ao vivo" da lista some, e a
// transmissão começada com a linha já na tela também ganha o cartão.
// Uso: node scripts/streamcard-ui-test.mjs  (BROWSER=caminho do Chromium)
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const PORT = 3363, BASE = `http://localhost:${PORT}`, DATA = './.testdata-streamcard';
rmRetry(DATA);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41363', RTC_IPS: '127.0.0.1', GAMES_SYNC: '0', DEALS: '0' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
const fakeScreen = (t) => { localStorage.lc_token = t; navigator.mediaDevices.getDisplayMedia = async () => { const c = document.createElement('canvas'); c.width = 640; c.height = 360; const x = c.getContext('2d'); let n = 0; setInterval(() => { n++; x.fillStyle = `hsl(${n * 5 % 360} 60% 40%)`; x.fillRect(0, 0, 640, 360); }, 33); return c.captureStream(30); }; };
try {
  const tok = (await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' })).token;
  const tok2 = (await call('', 'POST', '/register', { username: 'bia', password: 'Teste.senha-123' })).token;
  const g = await call(tok, 'POST', '/guilds', { name: 'Resenha' });
  const inv = await call(tok, 'POST', `/guilds/${g.id}/invites`, {}); await call(tok2, 'POST', `/invites/${inv.code}`);
  const page = async (t) => {
    const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 800 });
    p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await p.evaluateOnNewDocument(fakeScreen, t); await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); return p;
  };
  const P = await page(tok), Q = await page(tok2); // P = ana (transmite), Q = bia (assiste)
  const room = await P.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2).id, g.id);
  for (const x of [P, Q]) { await x.evaluate((gid, r) => { window.__lc.go(gid, r); window.__lc.joinVoice(r); }, g.id, room); await x.waitForFunction(() => window.__lc.voice?.active, { timeout: 15000 }); }
  const sid = await P.evaluate(() => window.__lc.S.me.id), row = `#side-list .vuser[data-uid="${sid}"]`;
  await Q.waitForSelector(row, { timeout: 10000 }); await P.waitForSelector(row, { timeout: 10000 });
  const away = (x) => x.mouse.move(1100, 760);
  // passa o mouse na linha da ana e devolve o cartão que abriu (ou null)
  const hover = async (x) => { await x.bringToFront(); await away(x); await sleep(200); await x.hover(row); await sleep(900); return x.evaluate(() => { const c = document.querySelector('.streamcard'); return c ? c.textContent : null; }); };
  const liveBadge = (x) => x.evaluate((sel) => !!document.querySelector(sel + ' .live'), row);
  const cardGone = (x) => x.waitForFunction(() => !document.querySelector('.streamcard'), { timeout: 5000, polling: 100 }).then(() => true).catch(() => false);

  // as linhas já estão na tela quando a transmissão começa (o caso em que o cartão não aparecia)
  ok(!(await hover(Q)), 'antes de transmitir: passar o mouse na linha não abre cartão');
  await P.evaluate(() => window.__lc.voice.toggleScreen({ res: 360, fps: 30, audio: false, hint: 'motion' }));
  ok(await Q.waitForFunction((sel) => !!document.querySelector(sel + ' .live'), { timeout: 10000, polling: 200 }, row).then(() => true).catch(() => false), 'quem assiste: "Ao vivo" aparece na linha de quem transmite');
  ok(await P.waitForFunction((sel) => !!document.querySelector(sel + ' .live'), { timeout: 10000, polling: 200 }, row).then(() => true).catch(() => false), 'quem transmite: "Ao vivo" na própria linha');
  const c1 = await hover(Q);
  ok(/Transmitindo agora/.test(c1 || '') && /Assistir transmissão/.test(c1 || ''), 'transmitindo: o cartão abre para quem assiste, com "Assistir transmissão"', c1);
  await away(Q); ok(await cardGone(Q), 'tirar o mouse fecha o cartão');
  const c2 = await hover(P);
  ok(/Você está transmitindo/.test(c2 || ''), 'quem transmite: o cartão da própria linha diz "Você está transmitindo!"', c2);
  await away(P); await cardGone(P);

  // para com o cartão aberto na tela de quem assiste: o cartão fecha sozinho
  ok(/Transmitindo agora/.test((await hover(Q)) || ''), 'cartão aberto de novo antes de parar');
  await P.evaluate(() => window.__lc.voice.stopLocal('screen'));
  ok(await cardGone(Q), 'parou de transmitir: o cartão aberto fecha sozinho');
  ok(await Q.waitForFunction((sel) => !document.querySelector(sel + ' .live'), { timeout: 10000, polling: 200 }, row).then(() => true).catch(() => false), 'quem assiste: "Ao vivo" some da linha');
  ok(await P.waitForFunction((sel) => !document.querySelector(sel + ' .live'), { timeout: 10000, polling: 200 }, row).then(() => true).catch(() => false), 'quem transmitia: "Ao vivo" some da própria linha');
  const c3 = await hover(Q), c4 = await hover(P);
  ok(c3 === null, 'depois de parar: passar o mouse na linha não abre o cartão (quem assiste)', c3);
  ok(c4 === null, 'depois de parar: nem na tela de quem transmitia', c4);
  ok(!(await liveBadge(Q)) && !(await liveBadge(P)), 'nenhum "Ao vivo" sobrando');

  // transmite de novo: volta a ter cartão
  await P.evaluate(() => window.__lc.voice.toggleScreen({ res: 360, fps: 30, audio: false, hint: 'motion' }));
  await Q.waitForFunction((sel) => !!document.querySelector(sel + ' .live'), { timeout: 10000, polling: 200 }, row).catch(() => { });
  ok(/Transmitindo agora/.test((await hover(Q)) || ''), 'transmitindo de novo: o cartão volta');
  await away(Q); await cardGone(Q);
  // o caso do print: a linha nasce com a pessoa já transmitindo (abriu o servidor depois), e ela para
  await Q.evaluate(() => window.__lc.go('@me')); await sleep(600);
  await Q.evaluate((gid, r) => window.__lc.go(gid, r), g.id, room);
  await Q.waitForFunction((sel) => !!document.querySelector(sel + ' .live'), { timeout: 10000, polling: 200 }, row).catch(() => { });
  ok(/Transmitindo agora/.test((await hover(Q)) || ''), 'linha montada com a transmissão já no ar: cartão abre');
  await away(Q); await cardGone(Q);
  await P.evaluate(() => window.__lc.voice.stopLocal('screen'));
  await Q.waitForFunction((sel) => !document.querySelector(sel + ' .live'), { timeout: 10000, polling: 200 }, row).catch(() => { });
  const c5 = await hover(Q);
  ok(c5 === null, 'e depois que ela para, o cartão não abre mais', c5);
  await P.evaluate(() => window.__lc.voice.toggleScreen({ res: 360, fps: 30, audio: false, hint: 'motion' }));
  await Q.waitForFunction((sel) => !!document.querySelector(sel + ' .live'), { timeout: 10000, polling: 200 }, row).catch(() => { });
  // sai da chamada transmitindo: a linha some e nenhum cartão fica para trás
  await P.evaluate(() => window.__lc.voice.leave());
  ok(await Q.waitForFunction((sel) => !document.querySelector(sel), { timeout: 10000, polling: 200 }, row).then(() => true).catch(() => false), 'saiu da chamada: a linha some');
  ok(await Q.evaluate(() => !document.querySelector('.streamcard')), 'e nenhum cartão fica aberto');
} catch (e) { console.log('ERRO', e); fails++; }
await browser.close(); srv.kill();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
