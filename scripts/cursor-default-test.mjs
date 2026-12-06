// Cursor do mouse na transmissão: oculto por padrão (pedido do usuário, 06/12: o cursor aparecia para quem assiste).
// 1) quem já tinha transmitido (preferência antiga salva "cursor: true"): o seletor abre em "Ocultar" e a captura pede cursor "never";
// 2) "Mostrar": a captura pede "always", fica salvo (cursorOn) e o seletor reabre em "Mostrar";
// 3) o seletor explica onde dá para esconder (navegador: o Chromium mostra mesmo assim).
// O programa nativo recebe o booleano (native-live-test, Linux). Uso: node scripts/cursor-default-test.mjs (BROWSER=<Chrome>)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x).slice(0, 400) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('cursordef', 3536, 41836, { DISCOVER_OFF: '1' });
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
try {
  const ra = await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' });
  const g = await api(ra.token, 'POST', '/guilds', { name: 'Live' });
  const ctx = await browser.createBrowserContext(), A = await ctx.newPage(); await A.setViewport({ width: 1280, height: 800 });
  A.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await A.evaluateOnNewDocument((t) => {
    localStorage.lc_token = t; window.__gdm = [];
    navigator.mediaDevices.getDisplayMedia = async (c) => { window.__gdm.push(c?.video?.cursor ?? null); const cv = document.createElement('canvas'); cv.width = 640; cv.height = 360; const x = cv.getContext('2d'); setInterval(() => { x.fillStyle = '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0'); x.fillRect(0, 0, 640, 360); }, 33); return cv.captureStream(30); };
  }, ra.token);
  await A.goto(BASE); await A.waitForSelector('#rail .rail-wrap');
  const vch = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2), g.id);
  await A.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, vch.id); await sleep(500);
  await A.evaluate(() => [...document.querySelectorAll('#stage .btn')].find(b => /Entrar/.test(b.textContent))?.click());
  await A.waitForFunction(() => window.__lc.voice?.sfu?.ready, { timeout: 15000 });
  const openDialog = async () => { await A.evaluate(async () => (await window.__lc.import('share.js')).startShare()); await A.waitForSelector('.modal .ss-opt', { timeout: 5000 }); await sleep(200); };
  const cursorSeg = () => A.evaluate(() => { const o = [...document.querySelectorAll('.modal .ss-opt')].find(x => /Cursor do mouse/.test(x.textContent)); return o && { on: o.querySelector('.seg button.on')?.textContent, note: o.querySelector('.qinfo')?.textContent || '' }; });
  const transmit = async () => { await A.evaluate(() => [...document.querySelectorAll('.modal .btn')].find(x => /^Transmitir$/.test(x.textContent.trim())).click()); await A.waitForFunction(() => !!window.__lc.voice.screen, { timeout: 10000 }).catch(() => { }); await sleep(800); };
  const stop = async () => { await A.evaluate(() => window.__lc.voice.screen && window.__lc.voice.toggleScreen()); await sleep(800); };
  // ---------- 1) preferência antiga "cursor: true" ----------
  await A.evaluate(() => { window.__lc.S.prefs.screen = { res: 720, fps: 30, hint: 'motion', audio: false, cursor: true }; });
  await openDialog();
  const s1 = await cursorSeg();
  ok(s1?.on === 'Ocultar', '1) quem tinha "cursor: true" salvo: o seletor abre em "Ocultar"', s1);
  ok(/navegador/.test(s1?.note || ''), '3) no navegador o seletor avisa que o Chromium mostra o cursor mesmo oculto', s1?.note);
  await transmit();
  ok((await A.evaluate(() => window.__gdm.at(-1))) === 'never', '1) a captura pede o cursor "never"', await A.evaluate(() => window.__gdm));
  ok((await A.evaluate(() => window.__lc.S.prefs.screen.cursorOn)) === false, '1) fica salvo como oculto (cursorOn: false)');
  await stop();
  // ---------- 2) "Mostrar" ----------
  await openDialog();
  await A.evaluate(() => [...[...document.querySelectorAll('.modal .ss-opt')].find(x => /Cursor do mouse/.test(x.textContent)).querySelectorAll('.seg button')].find(b => b.textContent === 'Mostrar').click());
  await transmit();
  ok((await A.evaluate(() => window.__gdm.at(-1))) === 'always', '2) "Mostrar": a captura pede o cursor "always"', await A.evaluate(() => window.__gdm));
  ok((await A.evaluate(() => window.__lc.S.prefs.screen.cursorOn)) === true, '2) fica salvo (cursorOn: true)');
  await stop();
  await openDialog();
  ok((await cursorSeg())?.on === 'Mostrar', '2) o seletor reabre em "Mostrar"');
  await A.evaluate(() => document.querySelector('.modal .btn.link, .modal .mclose')?.click()); await A.keyboard.press('Escape'); await sleep(300);
  await A.browserContext().close();
} catch (e) { ok(false, 'erro: ' + (e.stack || e.message)); }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
