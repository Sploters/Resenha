// Aparelhos de áudio/câmera só são consultados quando precisa (gateway.js + voice.buildMic): abrir o app sem entrar em
// chamada não lista os aparelhos nem escuta "aparelho ligado" (no Chromium isso sobe o serviço de câmera e o de áudio,
// ~200 MB no app desktop). Ao entrar na chamada, um microfone salvo com id velho é reencontrado pelo nome e o aviso de
// aparelho ligado passa a valer. Uso: node scripts/devices-lazy-test.mjs (BROWSER=<caminho do Chrome/Edge>)
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3403, BASE = `http://localhost:${PORT}`, DATA = './.testdata-devlazy';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA);
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41403', RTC_IPS: '127.0.0.1', EXIT_WITH_PARENT: '1' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
try {
  const ra = await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' });
  const g = await api(ra.token, 'POST', '/guilds', { name: 'Aparelhos' });
  const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  // nome do microfone falso (com permissão já dada, os nomes aparecem) e um id salvo que não existe mais
  await p.evaluateOnNewDocument((t) => {
    localStorage.lc_token = t; window.__calls = [];
    const md = navigator.mediaDevices, en = md.enumerateDevices.bind(md), ae = md.addEventListener.bind(md);
    md.enumerateDevices = (...a) => { window.__calls.push('enumerateDevices'); return en(...a); };
    md.addEventListener = (ty, ...a) => { window.__calls.push('listener ' + ty); return ae(ty, ...a); };
  }, ra.token);
  await p.goto(BASE); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
  const cid = await p.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0).id, g.id);
  await p.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, cid); await sleep(6000);
  ok((await p.evaluate(() => window.__calls)).length === 0, 'aberto sem chamada: nada de listar aparelhos nem escutar "aparelho ligado"', await p.evaluate(() => window.__calls));
  const real = await p.evaluate(async () => { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop()); const d = (await navigator.mediaDevices.enumerateDevices()).find(x => x.kind === 'audioinput' && !/^(default|communications)$/.test(x.deviceId)); window.__calls = []; return { id: d.deviceId, label: d.label }; });
  await p.evaluate((label) => { const S = window.__lc.S; S.prefs.inputId = 'id-velho-de-antes-da-atualizacao'; S.prefs.inputLabel = label; }, real.label);
  const vc = await p.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2).id, g.id);
  await p.evaluate((vc) => window.__lc.voice.join(vc), vc);
  await p.waitForFunction(() => window.__lc.voice?.micGraph, { timeout: 20000 }).catch(() => { });
  await sleep(1500);
  const after = await p.evaluate(() => ({ id: window.__lc.S.prefs.inputId, calls: window.__calls }));
  ok(after.id === real.id, 'na chamada: o microfone salvo é reencontrado pelo nome', { salvo: after.id, real: real.id });
  ok(after.calls.includes('listener devicechange'), 'na chamada: passa a escutar "aparelho ligado"', after.calls);
  ok(await p.evaluate(() => !!window.__lc.voice.micGraph), 'microfone aberto');
} catch (e) { ok(false, 'erro: ' + e.message); }
finally { await browser.close(); srv.kill(); rmRetry(DATA); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
