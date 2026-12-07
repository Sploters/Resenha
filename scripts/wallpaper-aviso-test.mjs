// App desktop com o Wallpaper Engine aberto (desktop/main.js detecta e avisa): a página oferece UMA vez, neste aparelho,
// desligar a aceleração de hardware (contorno da janela piscando no Windows 11). Com a aceleração já desligada, nada.
// A ponte do app (window.lcDesktop) é simulada. Uso: node scripts/wallpaper-aviso-test.mjs
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process'; import fs from 'node:fs';
const EXE = process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 3563, BASE = `http://localhost:${PORT}`, DATA = './.testdata-wpe';
rmRetry(DATA); fs.mkdirSync(DATA, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC: '0' }, stdio: 'ignore' });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
const TITLE = 'A tela do Resenha está piscando?';
try {
  const a = await call('', 'POST', '/register', { username: 'alice', password: 'Teste.senha-123' });
  // ctx: contexto do navegador (o mesmo = mesmo aparelho/localStorage); st: o que getSettings do app responde
  const open = async (ctx, st) => {
    const P = await ctx.newPage(); await P.setViewport({ width: 1300, height: 800 });
    await P.evaluateOnNewDocument((t, st) => {
      localStorage.lc_token = t; window.__set = []; window.__relaunch = 0;
      const fns = { isDesktop: true, getSettings: () => Promise.resolve(st), setSettings: (p) => { window.__set.push(p); return Promise.resolve({}); },
        relaunch: () => { window.__relaunch++; return Promise.resolve(true); }, onWallpaperEngine: (f) => { window.__wpe = f; } };
      window.lcDesktop = new Proxy(fns, { get: (o, k) => (k in o ? o[k] : () => Promise.resolve({})) });
    }, a.token, st);
    await P.goto(BASE); await P.waitForSelector('#rail'); await sleep(1500); return P;
  };
  const modalTitle = (P) => P.evaluate(() => [...document.querySelectorAll('.modal .mh h2')].map(x => x.textContent));
  const press = (P, label) => P.evaluate((l) => [...document.querySelectorAll('.modal button')].find(b => b.textContent.trim() === l)?.click(), label);
  // 1) app aberto sem o Wallpaper Engine: nada; ele abre depois (aviso do app): aviso aparece; "Desligar e reiniciar"
  const c1 = await browser.createBrowserContext();
  const A = await open(c1, { hardwareAcceleration: true, wallpaperEngine: false });
  ok(!(await modalTitle(A)).includes(TITLE), 'sem o Wallpaper Engine: nenhum aviso');
  await A.evaluate(() => { window.__wpe?.(); }); await sleep(600);
  ok((await modalTitle(A)).includes(TITLE), 'Wallpaper Engine abriu: aviso com o contorno');
  await press(A, 'Desligar e reiniciar'); await sleep(400);
  const r1 = await A.evaluate(() => ({ set: window.__set, relaunch: window.__relaunch }));
  ok(r1.set.some(p => p.hardwareAcceleration === false) && r1.relaunch === 1, '"Desligar e reiniciar" desliga a aceleração e reinicia o app', r1);
  // 2) mesmo aparelho, de novo com ele aberto: não repete
  const A2 = await open(c1, { hardwareAcceleration: true, wallpaperEngine: true });
  ok(!(await modalTitle(A2)).includes(TITLE), 'mesmo aparelho: o aviso não repete');
  // 3) outro aparelho, Wallpaper Engine já detectado antes da página abrir: aviso na abertura; "Cancelar" não muda nada
  const c2 = await browser.createBrowserContext();
  const B = await open(c2, { hardwareAcceleration: true, wallpaperEngine: true });
  ok((await modalTitle(B)).includes(TITLE), 'detectado antes da página abrir: aviso na abertura');
  await press(B, 'Cancelar'); await sleep(300);
  const r2 = await B.evaluate(() => ({ set: window.__set, relaunch: window.__relaunch }));
  ok(!r2.set.some(p => 'hardwareAcceleration' in p) && r2.relaunch === 0, '"Cancelar": não mexe na aceleração nem reinicia', r2);
  // 4) aceleração já desligada: nada
  const c3 = await browser.createBrowserContext();
  const C = await open(c3, { hardwareAcceleration: false, wallpaperEngine: true });
  ok(!(await modalTitle(C)).includes(TITLE), 'aceleração já desligada: nenhum aviso');
} catch (e) { console.log('ERRO', e); fails++; }
await browser.close(); srv.kill(); rmRetry(DATA);
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); setTimeout(() => process.exit(fails ? 1 : 0), 300);
