// Espiar a transmissão antes de entrar na sala, na interface (public/peek.js), com dois navegadores de verdade: quem está
// fora vê a imagem pequena com "Ao vivo", o jogo e "Assistir"; o que passa pelo servidor é cifrado; desligar em
// Configurações > Transmissão apaga a imagem; parar de transmitir some com tudo; e "Assistir" entra na sala. Com alguém
// olhando, o quadro seguinte já está pronto quando o pedido chega.
// Uso: node scripts/peek-ui-test.mjs  (BROWSER=caminho do Chromium)
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('peekui', 3792, 41992, { RTC_IPS: '127.0.0.1', GAMES_SYNC: '0', DEALS: '0', DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
// tela de mentira toda verde: a cor prova que a imagem que chegou é a da transmissão
const setup = (t) => { localStorage.lc_token = t; navigator.mediaDevices.getDisplayMedia = async () => { const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const x = c.getContext('2d'); let n = 0; setInterval(() => { x.fillStyle = '#00c000'; x.fillRect(0, 0, 1280, 720); x.fillStyle = '#fff'; x.fillRect(n++ % 60, 0, 4, 4); }, 50); return c.captureStream(20); }; };
try {
  const tok = (await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' })).token, tok2 = (await call('', 'POST', '/register', { username: 'bia', password: 'Teste.senha-123' })).token;
  const g = await call(tok, 'POST', '/guilds', { name: 'Resenha' }), inv = await call(tok, 'POST', `/guilds/${g.id}/invites`, {}); await call(tok2, 'POST', `/invites/${inv.code}`);
  const page = async (t) => {
    const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport({ width: 1280, height: 800 });
    p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await p.evaluateOnNewDocument(setup, t); await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); return p;
  };
  const P = await page(tok), Q = await page(tok2); // P = ana (transmite), Q = bia (fora da sala)
  const net = []; Q.on('response', async (r) => { if (/\/peek\//.test(r.url())) net.push({ st: r.status(), body: await r.text().catch(() => '') }); });
  let asks = 0; const answers = []; P.on('request', (r) => { if (/\/api\/peek\//.test(r.url())) { asks++; try { answers.push(JSON.parse(r.postData())); } catch { /* sem corpo */ } } });
  const room = await P.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2).id, g.id);
  await P.evaluate((gid, r) => { window.__lc.go(gid, r); window.__lc.joinVoice(r); }, g.id, room); await P.waitForFunction(() => window.__lc.voice?.active, { timeout: 15000 });
  await P.evaluate(() => window.__lc.voice.toggleScreen({ res: 360, fps: 30, audio: false, hint: 'motion' }));
  const sid = await P.evaluate(() => window.__lc.S.me.id);
  await Q.waitForFunction((u) => window.__lc.S.voice.get(u)?.screen, { timeout: 15000 }, sid);
  await sleep(3000); ok(asks === 0, 'ninguém olhando: nenhuma imagem é gerada', asks);

  await Q.evaluate((gid, r) => window.__lc.go(gid, r), g.id, room);
  const has = (ms = 15000) => Q.waitForFunction(() => document.querySelector('#stage .tile.peek.has'), { timeout: ms, polling: 200 }).then(() => true, () => false);
  ok(await has(), 'fora da sala: a imagem da transmissão aparece');
  const t = await Q.evaluate(() => { const e = document.querySelector('#stage .tile.peek'), c = e.querySelector('canvas'), d = c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data; return { w: c.width, h: c.height, px: [...d], live: e.querySelector('.live')?.textContent, age: e.querySelector('.pk-age').textContent, go: e.querySelector('.pk-go').textContent, who: e.querySelector('.pk-who b').textContent }; });
  ok(t.px[1] > 120 && t.px[0] < 80 && t.px[2] < 80, 'a imagem é a da tela dela', t.px);
  ok(t.w <= 384 && t.h <= 216, 'imagem pequena', [t.w, t.h]);
  ok(t.live === 'Ao vivo' && /^imagem de/.test(t.age) && t.go === 'Assistir' && !!t.who, 'selo "Ao vivo", idade da imagem, nome e "Assistir"', t);
  const sent = net.find(n => n.body.includes('"data"')), raw = sent && Buffer.from(JSON.parse(sent.body).data, 'base64');
  ok(raw && raw.length < 48 * 1024 && raw.subarray(0, 3).toString('hex') !== 'ffd8ff' && !raw.includes('JFIF'), 'pelo servidor só passa a imagem cifrada', raw?.length);

  // enquanto alguém olha, o próximo quadro fica pronto antes do pedido seguinte (o pedido não espera tirar o quadro)
  const imgs = () => answers.filter(x => x.data), n1 = imgs().length;
  for (let i = 0; i < 80 && imgs().length <= n1; i++) await sleep(250);
  const [a1, a2] = imgs().slice(n1 - 1);
  ok(a2 && a2.age >= 1000 && a2.age < 9000, 'o pedido seguinte acha o quadro já pronto', { antes: a1 && { ms: a1.ms, idade: a1.age }, depois: a2 && { ms: a2.ms, idade: a2.age } });

  // desliga em Configurações > Transmissão: a imagem some no pedido seguinte
  await P.evaluate(() => { window.__lc.S.prefs.streamPeek = false; });
  ok(await Q.waitForFunction(() => { const e = document.querySelector('#stage .tile.peek'); return e && !e.classList.contains('has') && e.querySelector('canvas').width === 1; }, { timeout: 20000, polling: 200 }).then(() => true, () => false), 'desligou a prévia: a imagem some de quem está olhando');
  ok(await Q.evaluate(() => /está transmitindo/.test(document.querySelector('#stage .tile.peek .vwait')?.textContent || '')), 'e volta o quadro "está transmitindo", com "Assistir"');

  // sai da tela: tudo some da memória e os pedidos param
  await Q.evaluate(() => window.__lc.go('@me')); await sleep(3000); const n = net.length; await sleep(4000);
  ok(net.length === n, 'saiu da tela: para de pedir', [n, net.length]);

  // "Assistir" entra na sala
  await P.evaluate(() => { delete window.__lc.S.prefs.streamPeek; });
  await Q.evaluate((gid, r) => window.__lc.go(gid, r), g.id, room); await has();
  await Q.evaluate(() => document.querySelector('#stage .pk-go').click());
  ok(await Q.waitForFunction((r) => window.__lc.voice?.channelId === r && !document.querySelector('#stage .tile.peek'), { timeout: 15000, polling: 200 }, room).then(() => true, () => false), '"Assistir" entra na sala e o quadro de espiar sai');
  await Q.evaluate(() => window.__lc.voice.leave());
  ok(await has(), 'saiu da sala: volta a espiar');
  await P.evaluate(() => window.__lc.voice.stopLocal('screen'));
  ok(await Q.waitForFunction(() => !document.querySelector('#stage .tile.peek'), { timeout: 10000, polling: 200 }).then(() => true, () => false), 'a transmissão acabou: o quadro some');

  // a chave em Configurações > Transmissão
  await P.evaluate(() => window.__lc.openSettings?.('stream'));
  const lig = await P.waitForFunction(() => [...document.querySelectorAll('#settings .row, #settings .srow, #settings label, #settings div')].some(e => /prévia para quem ainda não entrou/.test(e.textContent)), { timeout: 8000 }).then(() => true, () => false);
  ok(lig, 'a opção está em Configurações > Transmissão');
} catch (e) { console.log('  FAIL exceção', e.stack || e.message); fails++; }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
