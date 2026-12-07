// Leitor de QR do celular e link /qr/ no app (public/qrscan.js, public/auth.js, public/pwa.js qrLinks, public/gateway.js
// qrFromLink). A câmera é trocada por um canvas que mostra um QR de verdade (gerado pelo /vendor/qr), então o código
// passa pelo leitor de verdade (BarcodeDetector ou jsQR). Confere:
//  - celular: "Entrar no PC com QR Code" na aba Você; a câmera não é pedida antes do toque; lê o QR, desliga a câmera e
//    mostra "Entrar como <nome> no PC?"; Entrar → o PC recebe a sessão; Recusar → o PC vê "canceled";
//  - QR de outro site: aviso e a câmera continua; Cancelar desliga a câmera; código já usado: aviso de expirado;
//  - tela do QR no PC diz onde fica o leitor; página /qr/ no Chrome do Android tem "Abrir no app Resenha" (intent com o
//    pacote e volta para o site), e não aparece no PC nem no app; ?sem-app=1 explica que o app não está instalado;
//  - app Android: link /qr/<código> que abriu o app (getLaunchUrl) mostra a confirmação sem recarregar, uma vez só.
// Uso: node scripts/qr-leitor-test.mjs   (BROWSER=caminho do Chrome/Edge)
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = await ownServer('qrleitor', 3281, 41081);
const PC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const AND_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
const call = async (m, p, { tok, poll, body, ua } = {}) => {
  const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(ua ? { 'user-agent': ua } : {}), ...(tok ? { authorization: 'Bearer ' + tok } : {}), ...(poll ? { 'x-qr-poll': poll } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
const reg = await call('POST', '/register', { body: { username: 'ana', password: 'Teste.senha-123', display_name: 'Ana Leitora' } });
const A = reg.j.token;
const pcCode = async () => (await call('POST', '/qr-login', { ua: PC_UA })).j; // o PC (Chrome no Windows) abre a tela do QR

// câmera falsa: canvas com o QR de window.__qrText (trocável), e registro de pedidos e de faixas desligadas
const fakeCam = () => {
  window.__cam = { asked: 0, opts: null, stopped: 0 };
  window.__qrText = '';
  const cv = document.createElement('canvas'); cv.width = 480; cv.height = 480;
  // desenho síncrono (o gerador carregado uma vez): sem corrida entre um quadro em branco e o QR pela metade
  let qrcode = null; const lib = () => (qrcode ? Promise.resolve() : import('/vendor/qr/qrcode.js').then((m) => { qrcode = m.default; }));
  const draw = () => {
    if (window.__qrText && !qrcode) { lib(); return; }
    const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, 480, 480);
    if (window.__qrText) {
      const q = qrcode(0, 'M'); q.addData(window.__qrText); q.make();
      const n = q.getModuleCount(), s = Math.floor(400 / n), o = Math.floor((480 - n * s) / 2); cx.fillStyle = '#000';
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) cx.fillRect(o + x * s, o + y * s, s, s);
    }
  };
  setInterval(draw, 100);
  const gum = async (c) => {
    window.__cam.asked++; window.__cam.opts = JSON.parse(JSON.stringify(c));
    const st = cv.captureStream(10); for (const t of st.getTracks()) { const stop = t.stop.bind(t); t.stop = () => { window.__cam.stopped++; stop(); }; }
    return st;
  };
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: gum, enumerateDevices: async () => [], addEventListener() { }, removeEventListener() { } }, configurable: true });
};

const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const errs = (p) => p.on('pageerror', (e) => { console.log('  PAGEERR', e.message); fails++; });
const phone = async (ua = AND_UA, before) => {
  const p = await (await browser.createBrowserContext()).newPage(); errs(p);
  await p.setUserAgent(ua); await p.setViewport({ width: 390, height: 800, isMobile: true, hasTouch: true });
  await p.evaluateOnNewDocument(fakeCam);
  await p.evaluateOnNewDocument((t) => { localStorage.setItem('lc_token', t); localStorage.setItem('lc_tour_done', '1'); }, A);
  if (before) await p.evaluateOnNewDocument(before);
  return p;
};
const modalTitle = (p) => p.evaluate(() => [...document.querySelectorAll('.backdrop:not(.leaving) .mh h2')].map(x => x.textContent).pop() || '');
const clickBtn = (p, label) => p.evaluate((l) => { const b = [...document.querySelectorAll('.backdrop:not(.leaving) .mf button')].find(x => x.textContent.trim() === l); b?.click(); return !!b; }, label);
const openScanner = async (p) => {
  await p.evaluate(() => window.__lc?.openSettings?.('home'));
  await p.waitForSelector('#settings .nqr', { timeout: 15000 });
};
try {
  console.log('celular: leitor na aba Você');
  const p = await phone();
  await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => !!window.__lc?.openSettings && !!document.querySelector('#rail, .mobile, #app:not(.hidden)'), { timeout: 60000 });
  await sleep(800);
  await openScanner(p);
  ok(await p.evaluate(() => /Entrar no PC com QR Code/.test(document.querySelector('#settings .nqr')?.textContent || '')), 'botão "Entrar no PC com QR Code" na lista da aba Você');
  ok(await p.evaluate(() => window.__cam.asked === 0), 'a câmera não é pedida antes do toque');
  let q = await pcCode();
  await p.evaluate(() => { window.__qrText = 'https://exemplo.com/qr/abcdefghijklmnopqrstuvwxyz'; document.querySelector('#settings .nqr').click(); });
  await p.waitForSelector('.qrs-video', { timeout: 10000 });
  await sleep(1500);
  ok(await p.evaluate(() => window.__cam.asked === 1 && /environment/.test(JSON.stringify(window.__cam.opts))), 'tocou: pede a câmera de trás uma vez', await p.evaluate(() => window.__cam));
  await p.waitForFunction(() => /não é o de login/.test(document.querySelector('.qrs-msg')?.textContent || ''), { timeout: 10000 }).catch(() => { });
  const diag = () => p.evaluate(async () => {
    const v = document.querySelector('.qrs-video'), to = (pr) => Promise.race([pr.then(() => 'ok', (e) => 'erro ' + e.message), new Promise(r => setTimeout(() => r('pendente'), 3000))]);
    return { rs: v?.readyState, w: v?.videoWidth, paused: v?.paused, msg: document.querySelector('.qrs-msg')?.textContent, jsqr: await to(import('/vendor/jsqr/jsqr.js')), info: await to(fetch('/api/server-info')), bd: 'BarcodeDetector' in window,
      dec: await (async () => { const j = (await import('/vendor/jsqr/jsqr.js')).default, c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; const x = c.getContext('2d'); x.drawImage(v, 0, 0); return j(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height)?.data || null; })() };
  });
  ok(await p.evaluate(() => /não é o de login/.test(document.querySelector('.qrs-msg')?.textContent || '') && !!document.querySelector('.qrs-video')), 'QR de outro site: aviso e a câmera continua', await diag());
  await p.evaluate((u) => { window.__qrText = u; }, `${BASE}/qr/${q.code}`);
  await p.waitForFunction(() => /^Entrar como /.test([...document.querySelectorAll('.backdrop:not(.leaving) .mh h2')].map(x => x.textContent).pop() || ''), { timeout: 10000 }).catch(() => { });
  ok(await modalTitle(p) === 'Entrar como Ana Leitora no PC?', 'leu o QR do PC: "Entrar como <nome> no PC?"', await modalTitle(p));
  ok(await p.evaluate(() => window.__cam.stopped >= 1 && !document.querySelector('.backdrop:not(.leaving) .qrs-video')), 'leu: a câmera desliga e o leitor fecha', await p.evaluate(() => window.__cam.stopped));
  ok((await call('GET', `/qr-login/${q.code}`, { poll: q.poll })).j.state === 'scanned', 'o PC vê "lido" antes da confirmação (não entra sozinho)');
  await clickBtn(p, 'Entrar'); await sleep(600);
  const got = await call('GET', `/qr-login/${q.code}`, { poll: q.poll });
  ok(got.j.state === 'approved' && !!got.j.token, 'Entrar no celular: o PC recebe a sessão', got.j.state);
  ok((await call('GET', '/auth/check', { tok: got.j.token })).s === 204, 'e a sessão do PC vale');
  ok(await p.evaluate(() => location.pathname === '/'), 'o endereço do celular não muda (não recarrega, não derruba chamada)', await p.evaluate(() => location.pathname));

  console.log('celular: recusar, cancelar e código usado');
  await sleep(500);
  q = await pcCode();
  await openScanner(p); await p.evaluate((u) => { window.__qrText = u; document.querySelector('#settings .nqr').click(); }, `${BASE}/qr/${q.code}`);
  await p.waitForFunction(() => /^Entrar como /.test([...document.querySelectorAll('.backdrop:not(.leaving) .mh h2')].map(x => x.textContent).pop() || ''), { timeout: 10000 }).catch(() => { });
  await clickBtn(p, 'Recusar'); await sleep(500);
  ok((await call('GET', `/qr-login/${q.code}`, { poll: q.poll })).j.state === 'canceled', 'Recusar: o PC vê "canceled" e não entra');
  await sleep(400);
  const before = await p.evaluate(() => ({ ...window.__cam }));
  await openScanner(p); await p.evaluate(() => { window.__qrText = ''; document.querySelector('#settings .nqr').click(); });
  await p.waitForSelector('.qrs-video', { timeout: 10000 }); await sleep(500);
  await clickBtn(p, 'Cancelar'); await sleep(500);
  const after = await p.evaluate(() => ({ ...window.__cam, open: !!document.querySelector('.backdrop:not(.leaving) .qrs-video') }));
  ok(after.asked === before.asked + 1 && after.stopped > before.stopped && !after.open, 'Cancelar: fecha o leitor e desliga a câmera', { before, after });
  await openScanner(p); await p.evaluate((u) => { window.__qrText = u; document.querySelector('#settings .nqr').click(); }, `${BASE}/qr/${q.code}`);
  await p.waitForFunction(() => /expirou|recusado/i.test(document.querySelector('.backdrop:not(.leaving) .mb')?.textContent || ''), { timeout: 10000 }).catch(() => { });
  ok(await p.evaluate(() => /expirou|recusado/i.test([...document.querySelectorAll('.backdrop:not(.leaving) .mb')].map(x => x.textContent).join(' '))), 'código já recusado/usado: aviso, sem confirmação');
  await p.close();

  console.log('PC: tela do QR');
  const pc = await (await browser.createBrowserContext()).newPage(); errs(pc);
  await pc.setViewport({ width: 1280, height: 800 });
  await pc.goto(BASE); await pc.waitForSelector('.auth-qrbtn', { timeout: 60000 }); await pc.evaluate(() => document.querySelector('.auth-qrbtn').click());
  await pc.waitForSelector('.auth-qrbox svg', { timeout: 20000 });
  ok(await pc.evaluate(() => /Você › Entrar no PC com QR Code/.test(document.querySelector('.auth-qr p')?.textContent || '')), 'a tela do QR diz onde fica o leitor no app', await pc.evaluate(() => document.querySelector('.auth-qr p')?.textContent));
  q = await pcCode();
  await pc.goto(`${BASE}/qr/${q.code}`); await pc.waitForSelector('.auth-qrbtn, .sub.invited.qr', { timeout: 30000 });
  ok(await pc.evaluate(() => !document.querySelector('.auth-openapp')), 'link /qr/ no PC: sem "Abrir no app"');
  await pc.close();

  console.log('Chrome do Android (sem conta): link /qr/');
  const w = await (await browser.createBrowserContext()).newPage(); errs(w);
  await w.setUserAgent(AND_UA); await w.setViewport({ width: 390, height: 800, isMobile: true, hasTouch: true });
  await w.goto(`${BASE}/qr/${q.code}`); await w.waitForSelector('.sub.invited.qr', { timeout: 30000 });
  const href = await w.evaluate(() => document.querySelector('.auth-openapp')?.getAttribute('href') || '');
  const host = new URL(BASE).host;
  ok(href.startsWith(`intent://${host}/qr/${q.code}#Intent;scheme=https;package=io.resenha.app;`) && href.includes('S.browser_fallback_url=' + encodeURIComponent(`${BASE}/qr/${q.code}?sem-app=1`)) && href.endsWith(';end'), '"Abrir no app Resenha": intent com o pacote e volta para o site', href);
  await w.goto(`${BASE}/qr/${q.code}?sem-app=1`); await w.waitForSelector('.sub.invited.qr', { timeout: 30000 });
  ok(await w.evaluate(() => !document.querySelector('.auth-openapp') && /não está instalado/.test(document.querySelector('.auth-noapp')?.textContent || '')), 'sem o app (?sem-app=1): explica e segue no site');
  await w.close();

  console.log('app Android: link /qr/ que abriu o app');
  q = await pcCode();
  const launch = `${BASE}/qr/${q.code}`;
  const capStub = (url) => {
    window.__capCalls = [];
    window.Capacitor = { isNativePlatform: () => true, nativePromise: async (pl, m, o) => { window.__capCalls.push(pl + '.' + m); return pl === 'App' && m === 'getLaunchUrl' ? { url } : {}; }, nativeCallback: (pl, m, o) => { window.__capCalls.push(pl + '.' + m + ':' + o?.eventName); return 'cb1'; } };
  };
  const a = await phone(AND_UA + ' ResenhaApp/Android', `(${capStub})(${JSON.stringify(launch)})`);
  await a.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await a.waitForFunction(() => /^Entrar como /.test([...document.querySelectorAll('.backdrop:not(.leaving) .mh h2')].map(x => x.textContent).pop() || ''), { timeout: 60000 }).catch(() => { });
  ok(await modalTitle(a) === 'Entrar como Ana Leitora no PC?', 'abriu pelo link: confirmação no app, sem recarregar', await modalTitle(a));
  ok(await a.evaluate(() => window.__capCalls.includes('App.addListener:appUrlOpen') && window.__cam.asked === 0), 'escuta links novos (appUrlOpen) e não liga a câmera', await a.evaluate(() => window.__capCalls));
  await clickBtn(a, 'Entrar'); await sleep(600);
  ok((await call('GET', `/qr-login/${q.code}`, { poll: q.poll })).j.state === 'approved', 'Entrar: o PC recebe a sessão');
  await a.reload({ waitUntil: 'domcontentloaded' }); await sleep(4000);
  ok(!/^Entrar como /.test(await modalTitle(a)) && !/expirou/i.test(await a.evaluate(() => document.querySelector('.backdrop:not(.leaving) .mb')?.textContent || '')), 'recarregar não repete o pedido do mesmo link', await modalTitle(a));
  await a.close();
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nqr-leitor-test: tudo ok');
process.exit(fails ? 1 : 0);
