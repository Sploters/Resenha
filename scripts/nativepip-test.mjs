// BG4, app Android: a janelinha do sistema (PiP) mostra só a transmissão assistida (public/nativepip.js). Sem SFU: um
// quadro de transmissão de mentira no palco, com um vídeo de canvas, e S.watching apontando para ele.
// Uso: node scripts/nativepip-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const BASE = await ownServer('nativepip', 3501, 42001);
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
try {
  const a = await call('', 'POST', '/register', { username: 'alice', password: 'Teste.senha-123' });
  const p = await browser.newPage(); await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, a.token);
  await p.goto(BASE); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
  ok(await p.evaluate(() => typeof window.__lcPip === 'function' && window.__lcPipCandidate() === false), 'sem transmissão à vista: não é candidata');
  // transmissão de mentira assistida
  await p.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 320; c.height = 180; const x = c.getContext('2d');
    setInterval(() => { x.fillStyle = '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0'); x.fillRect(0, 0, 320, 180); }, 50);
    const s = c.captureStream(20); window.__fake = s;
    const tile = document.createElement('div'); tile.className = 'tile screen'; tile.dataset.key = 's:u1';
    const v = document.createElement('video'); v.muted = true; v.srcObject = s; tile.append(v); document.body.append(tile);
    window.__lc.S.watching = new Set(['u1']);
  });
  ok(await p.evaluate(() => window.__lcPipCandidate()), 'transmissão à vista: candidata (o app entra sozinho na janelinha)');
  await p.evaluate(() => window.__lcPip(true)); await sleep(600);
  const on = await p.evaluate(() => {
    const b = document.querySelector('#native-pip'), v = b?.querySelector('video'), r = b?.getBoundingClientRect();
    return { box: !!b, mesmo: v?.srcObject === window.__fake, tocando: !!v && !v.paused && v.readyState >= 2, cobre: !!r && r.width === innerWidth && r.height === innerHeight,
      z: b && getComputedStyle(b).zIndex, classe: document.documentElement.classList.contains('native-pip'), palco: !!document.querySelector('.tile.screen[data-key="s:u1"]') };
  });
  ok(on.box && on.mesmo && on.tocando && on.cobre && on.classe, 'na janelinha: só o vídeo da transmissão, tocando, cobrindo tudo', on);
  ok(on.palco, 'o palco continua montado embaixo (a transmissão segue chegando)');
  await p.evaluate(() => window.__lcPip(false)); await sleep(200);
  const off = await p.evaluate(() => ({ box: !!document.querySelector('#native-pip'), classe: document.documentElement.classList.contains('native-pip') }));
  ok(!off.box && !off.classe, 'saiu da janelinha: volta a tela normal', off);
  // transmissão acabou: não é mais candidata
  await p.evaluate(() => window.__fake.getTracks().forEach(t => t.stop()));
  ok(await p.evaluate(() => window.__lcPipCandidate() === false), 'transmissão encerrada: não é mais candidata');
  await p.evaluate(() => window.__lcPip(true)); await sleep(200);
  ok(await p.evaluate(() => !document.querySelector('#native-pip')), 'sem transmissão viva, a janelinha não ganha vídeo velho');
  await p.evaluate(() => window.__lcPip(false));
} finally { await browser.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo'); process.exit(fails ? 1 : 0);
