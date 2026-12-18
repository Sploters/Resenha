// Ao lado do nome da transmissão, para quem assiste: resolução e FPS ao vivo ("1280×720 · 30 fps"); e o botão "Parar de
// assistir" no vermelho de sair/desligar, com contraste AA (pedido do usuário, 06/12). Checa:
// 1) quem assiste vê "LxA · N fps" com o FPS perto do que chega; quem transmite (prévia) vê só a resolução;
// 2) a tela para de mandar quadros: o FPS cai a 0 em poucos segundos; volta quando os quadros voltam;
// 3) "Parar de assistir" e "Parar transmissão" no mesmo vermelho, texto branco com contraste >= 4,5:1, nos temas escuro e claro;
// 4) no celular (390x844) o rótulo e o botão aparecem sem passar o mouse.
// Capturas em .testshots/streamlabel/<SHOTS ou depois>-*.png. Uso: node scripts/stream-label-test.mjs (BROWSER=<Chrome>)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
const OUT = '.testshots/streamlabel', TAG = process.env.SHOTS || 'depois'; fs.mkdirSync(OUT, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x).slice(0, 500) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('streamlabel', 3534, 41834, { DISCOVER_OFF: '1' });
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
async function session(tok, phone) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport(phone ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => {
    localStorage.lc_token = t;
    // tela falsa 1280x720 a 30 FPS; window.__still = true para de desenhar (quadros param de sair)
    navigator.mediaDevices.getDisplayMedia = async () => { const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const x = c.getContext('2d'); let k = 0; setInterval(() => { if (window.__still) return; k++; x.fillStyle = `hsl(${k * 5 % 360} 60% 40%)`; x.fillRect(0, 0, 1280, 720); x.fillStyle = '#fff'; x.fillRect((k * 13) % 1200, 300, 80, 80); }, 33); return c.captureStream(30); };
  }, tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap');
  return p;
}
const label = (P, uid) => P.evaluate((u) => document.querySelector(`.tile.screen[data-key="s:${u}"] .sinfo, .tile.screen .sinfo`)?.textContent || '', uid);
const hover = async (P) => { const b = await P.evaluate(() => { const r = document.querySelector('.tile.screen')?.getBoundingClientRect(); return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }); if (b) { await P.mouse.move(b.x, b.y); await P.mouse.move(b.x + 5, b.y + 5); } await sleep(300); };
// contraste WCAG entre duas cores rgb()
const contrast = (P, sel) => P.evaluate((sel) => {
  const el = document.querySelector(sel); if (!el) return null;
  const cs = getComputedStyle(el), rgb = (s) => s.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
  const L = (c) => { const [r, g, b] = c.map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const a = L(rgb(cs.backgroundColor)), b = L(rgb(cs.color));
  return { bg: cs.backgroundColor, fg: cs.color, ratio: +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2) };
}, sel);
try {
  const ra = await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' }), rb = await api('', 'POST', '/register', { username: 'beto', password: 'Teste.senha-123' });
  const g = await api(ra.token, 'POST', '/guilds', { name: 'Live' }); const inv = await api(ra.token, 'POST', `/guilds/${g.id}/invites`); await api(rb.token, 'POST', `/invites/${inv.code}`);
  const A = await session(ra.token), B = await session(rb.token);
  const aid = await A.evaluate(() => window.__lc.S.me.id);
  const vch = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2), g.id);
  for (const p of [A, B]) { await p.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, vch.id); await sleep(500); await p.evaluate(() => [...document.querySelectorAll('#stage .btn')].find(b => /Entrar/.test(b.textContent))?.click()); }
  await sleep(2500);
  await A.evaluate(() => { window.__lc.S.selfPreview = true; return window.__lc.voice.toggleScreen({ res: 720, fps: 30, audio: false, hint: 'motion' }); });
  for (let i = 0; i < 60 && !(await B.evaluate((a) => !!window.__lc.voice.peers.get(a)?.streams.screen, aid)); i++) await sleep(150);
  await B.evaluate((a) => document.querySelector(`.tile.cstream[data-key="s:${a}"] .btn.green`)?.click(), aid);
  await sleep(5000); await hover(B);
  // ---------- 1) rótulo ----------
  const lb = await label(B, aid);
  const m = /^(\d+)×(\d+) · (\d+) fps$/.exec(lb);
  ok(!!m && +m[3] >= 15 && +m[3] <= 40, '1) quem assiste vê resolução e FPS ao vivo', lb);
  await B.screenshot({ path: `${OUT}/${TAG}-assistindo.png` });
  await sleep(2500); const lb2 = await label(B, aid);
  ok(/ · \d+ fps$/.test(lb2), '1) o FPS continua aparecendo depois de redesenhos', lb2);
  await hover(A); const la = await label(A, aid);
  ok(/^\d+×\d+$/.test(la), '1) quem transmite (prévia) vê só a resolução', la);
  // ---------- 2) tela parada ----------
  await A.evaluate(() => { window.__still = true; });
  let z = ''; for (let i = 0; i < 16 && !/ · 0 fps$/.test(z); i++) { await sleep(500); z = await label(B, aid); }
  ok(/ · 0 fps$/.test(z), '2) sem quadros novos: cai a 0 fps', z);
  await A.evaluate(() => { window.__still = false; });
  let back = ''; for (let i = 0; i < 16; i++) { await sleep(500); back = await label(B, aid); const f = +(/ · (\d+) fps$/.exec(back)?.[1] || 0); if (f >= 10) break; }
  ok(+(/ · (\d+) fps$/.exec(back)?.[1] || 0) >= 10, '2) os quadros voltam: o FPS volta', back);
  // diagnóstico (instável no CI em 18/12: às vezes os quadros não voltavam em 8 s): o que chega a quem assiste e quanto demora
  if (+(/ · (\d+) fps$/.exec(back)?.[1] || 0) < 10) {
    const inb = () => B.evaluate(async (aid) => { const e = [...(window.__lc.voice?.sfu?.consumers?.values() || [])].find(x => x.uid === aid && x.source === 'screen'); if (!e) return null; let o; (await e.c.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'video') o = r; }); return o && { rx: o.framesReceived, dec: o.framesDecoded, key: o.keyFramesDecoded, pli: o.pliCount, fir: o.firCount, w: o.frameWidth, kb: Math.round((o.bytesReceived || 0) / 1024), paused: e.c.paused, layers: e.c.currentLayers ?? null }; }, aid);
    const out = () => A.evaluate(async () => { const v = window.__lc.voice, pr = v?.sfu?.producers ? [...v.sfu.producers.values()].find(x => x.source === 'screen' || x.kind === 'video') : null, pc = pr?.p || pr?.producer || pr; if (!pc?.getStats) return null; const l = []; (await pc.getStats()).forEach(r => { if (r.type === 'outbound-rtp' && r.kind === 'video') l.push({ rid: r.rid, sent: r.framesSent, key: r.keyFramesEncoded, act: r.active, lim: r.qualityLimitationReason, w: r.frameWidth }); }); return l; });
    const t0 = Date.now(), d0 = { in: await inb(), out: await out() };
    let lb = back; while (Date.now() - t0 < 30000 && +(/ · (\d+) fps$/.exec(lb)?.[1] || 0) < 10) { await sleep(500); lb = await label(B, aid); }
    console.log('    diag: quadros parados 8 s depois de voltar', JSON.stringify(d0), '| depois:', JSON.stringify({ in: await inb(), out: await out() }), '| o rótulo voltou', +(/ · (\d+) fps$/.exec(lb)?.[1] || 0) >= 10 ? `em mais ${((Date.now() - t0) / 1000).toFixed(1)} s` : 'não, em 30 s', lb);
  }
  // 2b) o palco redesenhando a cada 0,3 s (QA, #68): ainda cai a 0 e volta
  await B.evaluate(() => { window.__rr = setInterval(() => document.dispatchEvent(new Event('voice-rerender')), 300); });
  const before = await B.evaluate(() => document.querySelector('.tile.screen .sinfo')); await sleep(700);
  const swapped = await B.evaluate((el) => el !== document.querySelector('.tile.screen .sinfo'), before);
  await A.evaluate(() => { window.__still = true; });
  let z2 = ''; for (let i = 0; i < 16 && !/ · 0 fps$/.test(z2); i++) { await sleep(500); z2 = await label(B, aid); }
  await A.evaluate(() => { window.__still = false; });
  let b2 = ''; for (let i = 0; i < 16; i++) { await sleep(500); b2 = await label(B, aid); if (+(/ · (\d+) fps$/.exec(b2)?.[1] || 0) >= 10) break; }
  await B.evaluate(() => clearInterval(window.__rr));
  ok(swapped && / · 0 fps$/.test(z2) && +(/ · (\d+) fps$/.exec(b2)?.[1] || 0) >= 10, '2) com o palco redesenhando a cada 0,3 s: cai a 0 e volta', { swapped, z2, b2 });
  // ---------- 3) cor e contraste ----------
  await hover(B);
  for (const theme of ['dark', 'light']) {
    await B.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme); await A.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await hover(B); await hover(A);
    const cb = await contrast(B, '.tile.screen .sctl .sc-main'), ca = await contrast(A, '.tile.screen .sctl .sc-stop');
    ok(cb && cb.bg === (theme === 'light' ? 'rgb(230, 32, 122)' : 'rgb(255, 46, 136)') && cb.ratio >= 4.5, `3) "Parar de assistir" rosa com contraste AA (tema ${theme})`, cb);
    ok(ca && ca.bg === cb?.bg && ca.ratio >= 4.5, `3) "Parar transmissão" no mesmo vermelho (tema ${theme})`, ca);
    await B.screenshot({ path: `${OUT}/${TAG}-botao-${theme}.png` });
  }
  const btnTxt = await B.evaluate(() => document.querySelector('.tile.screen .sctl .sc-main')?.textContent);
  ok(/Parar de assistir/.test(btnTxt || ''), '3) o botão vermelho é o "Parar de assistir"', btnTxt);
  // ---------- 4) celular ----------
  const rc = await api('', 'POST', '/register', { username: 'caio', password: 'Teste.senha-123' }); await api(rc.token, 'POST', `/invites/${inv.code}`);
  const C = await session(rc.token, true);
  await C.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, vch.id); await sleep(500);
  await C.evaluate(() => [...document.querySelectorAll('button, .btn')].find(b => /^Entrar( na sala de voz)?$/.test(b.textContent.trim()))?.click()); await sleep(2500);
  await C.evaluate((a) => document.querySelector(`.tile.cstream[data-key="s:${a}"] .btn.green`)?.click(), aid); await sleep(5000);
  const lc = await label(C, aid), vis = await C.evaluate(() => { const e = document.querySelector('.tile.screen .sctl .sc-main'), l = document.querySelector('.tile.screen > .label'); return e && l && +getComputedStyle(e.parentElement).opacity > 0.5 && +getComputedStyle(l).opacity > 0.5; });
  ok(/ · \d+ fps$/.test(lc) && vis, '4) celular: rótulo com FPS e botão à vista sem mouse', { lc, vis });
  await C.screenshot({ path: `${OUT}/${TAG}-celular.png` });
} catch (e) { ok(false, 'erro: ' + (e.stack || e.message)); }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
