// Painel "quem está falando" por cima do jogo (I1), lado da página (public/speakoverlay.js) com o app desktop simulado
// (window.lcDesktop): a opção aparece em Configurações → Voz e vídeo só quando o programa nativo sabe desenhar; desligada
// por padrão (nada é mandado); ligada, na chamada manda a sala (quem está, quem fala), o aviso de quem entrou/saiu e o
// avatar de cada um uma vez; sair da chamada desliga o painel.
// Uso: node scripts/speakoverlay-ui-test.mjs
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3305, BASE = `http://localhost:${PORT}`, DATA = './.testdata-ovui';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA); fs.mkdirSync(DATA, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC: '0' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().catch(() => ({})));
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const page = async (tok, desktop) => {
  const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 1280, height: 860 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t, d) => {
    localStorage.lc_token = t;
    if (d) { window.__ov = []; window.__av = []; window.lcDesktop = { isDesktop: true, speakOverlay: (s) => window.__ov.push(JSON.parse(JSON.stringify(s))), speakOverlayAvatar: (id, png) => window.__av.push({ id, n: png.length }), speakOverlayCapable: async () => true }; }
  }, tok, desktop);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); return p;
};
const join = async (p, gid, cid) => { await p.evaluate((g, c) => window.__lc.go(g, c), gid, cid); await sleep(400); await p.evaluate(() => [...document.querySelectorAll('#stage .btn')].find(x => /Entrar/.test(x.textContent))?.click()); await p.waitForFunction(() => window.__lc.voice?.active, { timeout: 20000 }); await sleep(600); };
try {
  const A = await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' }); await call(A.token, 'PATCH', '/me', {});
  const B = await call('', 'POST', '/register', { username: 'beto', password: 'Teste.senha-123' }); await call(B.token, 'PATCH', '/me', {});
  const g = await call(A.token, 'POST', '/guilds', { name: 'Turma' });
  const inv = await call(A.token, 'POST', `/guilds/${g.id}/invites`, {}); await call(B.token, 'POST', `/invites/${inv.code}`, {});
  const pa = await page(A.token, true), pb = await page(B.token, false);
  const vch = await pa.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(x => x.type === 2), g.id);
  // configurações: a seção aparece no app com o programa nativo
  await pa.evaluate(() => window.__lc.openSettings('voice')); await sleep(800);
  ok(await pa.evaluate(() => /Por cima do jogo/i.test(document.body.innerText) && /Mostrar por cima do jogo/.test(document.body.innerText)), 'Voz e vídeo tem "Por cima do jogo" (app desktop)', await pa.evaluate(() => ({ botao: /entrar na sala/i.test(document.body.innerText), trecho: (document.body.innerText.match(/.{0,80}(cima do jogo|ENTRAR NA SALA).{0,80}/is) || [''])[0] })));
  if (process.env.SHOT) { await pa.evaluate(() => [...document.querySelectorAll('h3, .sect, div')].find(e => /^Por cima do jogo$/i.test(e.textContent.trim()))?.scrollIntoView()); await sleep(300); await pa.screenshot({ path: process.env.SHOT }); }
  await pb.evaluate(() => window.__lc.openSettings('voice')); await sleep(800);
  ok(await pb.evaluate(() => !/Mostrar por cima do jogo/.test(document.body.innerText)), 'no navegador a opção não aparece');
  await pa.keyboard.press('Escape'); await pb.keyboard.press('Escape'); await sleep(300);
  // desligada por padrão: entrar na call não manda nada
  await join(pa, g.id, vch.id); await sleep(500);
  ok(await pa.evaluate(() => window.__ov.length === 0), 'desligado por padrão: nada é mandado');
  await pa.evaluate(() => { window.__lc.S.prefs.overlayOn = true; window.__lc.S.prefs.overlayCorner = 'br'; window.__lc.savePrefs(); });
  await pa.evaluate(() => window.__lc.import('speakoverlay.js').then(m => m.speakOverlaySync())); await sleep(500);
  let last = await pa.evaluate(() => window.__ov.at(-1));
  ok(last?.on === true && last.corner === 'br' && last.people.length === 1 && last.people[0].name === 'ana', 'ligado: manda a sala', last);
  ok(await pa.evaluate(() => window.__av.some(a => a.n > 100)), 'avatar mandado (PNG)');
  await join(pb, g.id, vch.id); await sleep(800);
  last = await pa.evaluate(() => window.__ov.at(-1));
  ok(last.people.length === 2 && last.note === 'beto entrou', 'aviso "beto entrou"', last);
  // falando (simulado): o nível da voz do beto que chega à Ana fica alto, e o medidor de verdade (voice.js poll, a cada
  // 100 ms) marca quem fala. Antes o teste punha o id em voice.speaking à mão e o poll seguinte tirava de novo (o áudio
  // de teste do beto quase sempre está em silêncio): o painel só via "aceso" se lesse antes disso
  const bid = last.people.find(p => p.name === 'beto').id;
  await pa.waitForFunction((id) => window.__lc.voice.analysers?.has(id), { timeout: 10000 }, bid).catch(() => { });
  ok(await pa.evaluate((id) => {
    const a = window.__lc.voice.analysers.get(id); if (!a) return false;
    if (a.rx) a.rx.getSynchronizationSources = () => [{ audioLevel: 0.5, timestamp: performance.timeOrigin + performance.now() }];
    else a.an.getByteTimeDomainData = (buf) => buf.fill(200);
    return true;
  }, bid), 'a Ana recebe a voz do beto (medidor de quem fala)');
  await pa.waitForFunction((id) => window.__ov.at(-1)?.people.find(p => p.id === id)?.speaking === true, { timeout: 5000 }, bid).catch(() => { });
  ok((await pa.evaluate(() => window.__ov.at(-1))).people.find(p => p.id === bid).speaking === true, 'quem fala vai aceso');
  await sleep(600);
  ok((await pa.evaluate(() => window.__ov.at(-1))).people.find(p => p.id === bid).speaking === true, 'continua aceso enquanto fala');
  await pb.evaluate(() => window.__lc.voice.leave()); await sleep(1500);
  last = await pa.evaluate(() => window.__ov.at(-1));
  ok(last.people.length === 1 && last.note === 'beto saiu', 'aviso "beto saiu"', last);
  await pa.evaluate(() => window.__lc.voice.leave()); await sleep(800);
  ok((await pa.evaluate(() => window.__ov.at(-1))).on === false, 'saiu da chamada: painel desligado');
} finally { await browser.close(); srv.kill(); rmRetry(DATA); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo'); process.exit(fails ? 1 : 0);
