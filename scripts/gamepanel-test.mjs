// Painel do jogo aberto no PC, acima do painel de voz (servidor real + navegador; o app desktop é simulado em window.lcDesktop):
// - fora da chamada: ícone, nome e "Jogando agora", sem botões; no navegador (sem o app) não existe
// - na chamada: transmitir vai direto no jogo, sem o seletor, mesmo com a sala fora da tela
// - transmitindo: some o de transmitir e aparece o de clipe; desligados, o 1º clique liga, o 2º salva; mostra o atalho da pessoa
// - clipes automáticos continuam desligados; o jogo fechou, o painel some
// Uso: BROWSER=/caminho/do/chrome node scripts/gamepanel-test.mjs
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3327, BASE = `http://localhost:${PORT}`, DATA = './.testdata-gp';
const EXE = process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA); fs.mkdirSync('.testshots', { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41127', RTC_IPS: '127.0.0.1', GAMES_SYNC: '0', DEALS: '0' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const fakeDesktop = () => {
  const T = (window.__t = { selected: null, flashes: [], game: true, changed: null });
  const png = () => { const c = document.createElement('canvas'); c.width = 32; c.height = 32; const x = c.getContext('2d'); x.fillStyle = '#4a7'; x.fillRect(0, 0, 32, 32); return c.toDataURL(); };
  window.lcDesktop = {
    isDesktop: true,
    getSources: async () => [{ id: 'screen:0:0', name: 'Tela inteira', type: 'screen', thumbnail: png(), appIcon: null }, { id: 'window:4242:0', name: 'Jogo de Teste', type: 'window', thumbnail: null, appIcon: png(), pid: 5150, game: true }],
    detectGame: async () => (T.game ? { id: 'teste', title: 'Jogo de Teste', icon: png().split(',')[1] } : null),
    onGameChanged: (f) => { T.changed = f; },
    selectSource: async (id, name) => { T.selected = { id, name }; return true; },
    appAudioCapable: async () => ({ ok: false }), onAppAudio: () => { }, onAppAudioEvent: () => { }, appAudioStop: () => { },
    clipFlash: (o) => T.flashes.push(o), onHotkey: () => { },
    setSettings: async () => true, getSettings: async () => ({}), setBadge: () => { }, setThrottle: () => { },
  };
  navigator.mediaDevices.getDisplayMedia = async () => {
    const c = document.createElement('canvas'); c.width = 640; c.height = 360; const x = c.getContext('2d'); let n = 0;
    setInterval(() => { x.fillStyle = `hsl(${n++ % 360},60%,40%)`; x.fillRect(0, 0, 640, 360); }, 33);
    return new MediaStream(c.captureStream(30).getVideoTracks());
  };
};
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
try {
  const tok = (await call('', 'POST', '/register', { username: 'gamer', password: 'Teste.senha-123' })).token;
  const g = await call(tok, 'POST', '/guilds', { name: 'Jogatina' });
  const web = await browser.newPage(); await web.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok); await web.goto(BASE); await web.waitForSelector('#rail .rail-wrap'); await sleep(4000);
  ok(await web.evaluate(() => !document.querySelector('#game-panel')), 'no navegador, sem o app: o painel não existe'); await web.close();
  const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok); await p.evaluateOnNewDocument(fakeDesktop);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); await p.evaluate((gid) => window.__lc.go(gid), g.id);
  const look = () => p.evaluate(() => { const e = document.querySelector('#game-panel'), v = document.querySelector('#voice-panel'), b = e?.getBoundingClientRect(); return e && { nome: e.querySelector('b').textContent, st: e.querySelector('.gp-st').innerText.replace(/\s+/g, ' ').trim(), icone: !!e.querySelector('.gicon img'), clip: e.querySelector('.gp-clip') ? (e.querySelector('.gp-clip.off') ? 'off' : 'on') : null, share: !!e.querySelector('.gp-share'), acima: v ? b.bottom <= v.getBoundingClientRect().top + 1 : null, cabe: e.scrollWidth <= e.clientWidth }; });
  const wait = (f, ms = 12000) => p.waitForFunction(f, { timeout: ms }).then(() => true).catch(() => false);
  // com o dedo no botão, a barra é redesenhada (alguém entrou, o ping mudou): o clique tem de valer mesmo assim
  const press = async (sel) => { await sleep(1000); const b = await p.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, sel); await p.mouse.move(...b); await p.mouse.down(); await p.evaluate(() => document.dispatchEvent(new Event('focus-mode'))); await sleep(80); await p.mouse.up(); };
  const shot = async (n) => (await p.$('#user-area')).screenshot({ path: `.testshots/gamepanel-${n}.png` });
  await wait(() => !!document.querySelector('#game-panel'));
  let s = await look(); ok(s?.nome === 'Jogo de Teste' && s.icone && s.st === 'Jogando agora' && !s.clip && !s.share, 'fora da chamada: ícone, nome e "Jogando agora", sem botões', s); await shot('1-fora');
  const rooms = await p.evaluate((gid) => { const c = window.__lc.S.guilds.get(gid).channels; return { voz: c.find(x => x.type === 2).id, texto: c.find(x => x.type === 0).id }; }, g.id);
  await p.evaluate((gid, r) => { window.__lc.go(gid, r.texto); window.__lc.joinVoice(r.voz); }, g.id, rooms);
  await wait(() => window.__lc.voice?.active && !!document.querySelector('#game-panel .gp-share'));
  s = await look(); ok(s?.share && !s.clip && s.acima && s.st === 'Transmita para fazer clipes', 'na chamada: só o de transmitir, em cima do painel de voz', s); await shot('2-chamada');
  await press('#game-panel .gp-share'); await wait(() => !!window.__lc.voice.screen && !!document.querySelector('#game-panel .gp-clip'));
  ok(await p.evaluate(() => window.__t.selected?.id === 'window:4242:0' && !document.querySelector('.modal') && !document.querySelector('#stage')), 'transmitir: direto na janela do jogo, sem o seletor e sem sair do canal de texto');
  s = await look(); ok(s && !s.share && s.clip === 'off' && s.st === 'Clipes desligados', 'transmitindo, com os clipes desligados: só o de clipe, apagado', s);
  await press('#game-panel .gp-clip'); await wait(() => !!document.querySelector('#game-panel .gp-clip:not(.off)'));
  s = await look(); ok(s?.clip === 'on' && /^Clipes · F8$/i.test(s.st), '1º clique liga a gravação (com a sala fora da tela) e mostra o atalho', s);
  ok(await p.evaluate(() => window.__lc.S.prefs.autoClips !== true && !document.querySelector('.vp-auto')), 'os clipes automáticos continuam desligados');
  await p.evaluate(() => { window.__el = document.querySelector('#game-panel'); document.dispatchEvent(new Event('focus-mode')); document.dispatchEvent(new Event('settings-closed')); });
  ok(await p.evaluate(() => window.__el === document.querySelector('#game-panel')), 'redesenhar a barra sem mudança mantém o mesmo elemento (o clique não se perde)');
  await sleep(5000); await p.evaluate(() => { window.__t.flashes = []; }); await press('#game-panel .gp-clip');
  const salvo = await p.waitForFunction(() => /Clipe salvo/.test(document.querySelector('.clipflash')?.innerText || '') || window.__t.flashes.some(f => f.ok && /Clipe salvo/.test(f.title)), { timeout: 15000 }).then(() => true).catch(() => false);
  ok(salvo, '2º clique: salva o clipe', await p.evaluate(() => document.querySelector('.clipflash')?.innerText || window.__t.flashes));
  await p.evaluate(() => { window.__lc.S.prefs.keyClip = 'Ctrl+Shift+KeyK'; document.dispatchEvent(new Event('settings-closed')); });
  s = await look(); ok(/^Clipes · CTRL SHIFT K$/i.test(s?.st || '') && s.cabe, 'atalho trocado pela pessoa: o painel mostra as teclas novas, sem transbordar', s); await shot('3-transmitindo');
  await p.evaluate(() => { document.documentElement.dataset.theme = 'light'; }); await shot('4-claro');
  await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; window.__lc.voice.toggleScreen(); }); await wait(() => !!document.querySelector('#game-panel .gp-share'));
  s = await look(); ok(s?.share && !s.clip, 'parou de transmitir: volta o de transmitir e some o de clipe', s);
  await p.evaluate(() => { window.__t.game = false; window.__t.changed?.(null); }); await wait(() => !document.querySelector('#game-panel'));
  ok(await p.evaluate(() => !document.querySelector('#game-panel') && !!document.querySelector('#voice-panel')), 'o jogo fechou: o painel some e o de voz fica');
} catch (e) { console.log('ERRO', e); fails++; }
await browser.close(); srv.kill(); rmRetry(DATA);
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
