// Chamada no celular (public/mobilecall.js e public/stage.js), em 390x844 com toque:
// 1) Sala: sem "Transmitir tela" onde o navegador não tem getDisplayMedia (iPhone/Android); ⋯ do participante, layout e
//    WhatsApp com 44 px.
// 2) Em chamada: tela acesa (Wake Lock pedido) e Media Session com o nome da sala.
// 3) Fora da sala (outro canal): barra "Na chamada" no topo, o app desce para ela; microfone da barra silencia; tocar
//    na barra volta para a sala e ela some.
// 4) Alguém transmite: no celular a transmissão fica com o palco e os participantes vão para uma folha (botão no pé com
//    o número); o voltar do celular fecha a folha sem sair da sala. Tocar na transmissão abre a tela cheia; sem a tela
//    cheia do navegador (iPhone) vira uma camada que o voltar fecha.
// 5) Sair: solta a tela acesa e limpa a Media Session; barra some.
// 6) Caiu da chamada (S.rejoin): a barra mostra "Reconectar", que volta para a sala.
// 7) Computador (1440x900): nada disso (sem barra, sem tela acesa, Transmitir tela continua).
// Uso: node scripts/mobile-call-test.mjs  (capturas em .testshots/mcall-*.png)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const PINK = 'rgb(255, 46, 136)', INK = 'rgb(0, 0, 0)'; // --pop-pink e o preto que vai sobre ele
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('mobcall', 3511, 41811, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana'), beto = await reg('beto');
const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma' });
const code = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).code; await call(beto.tok, 'POST', '/invites/' + code);
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--autoplay-policy=no-user-gesture-required'] });
// tela acesa de mentira: conta pedidos e liberações (o headless não tem a de verdade)
const stubs = (phone) => {
  window.__wl = { req: 0, rel: 0 };
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { window.__wl.req++; const s = new EventTarget(); s.release = async () => { window.__wl.rel++; }; return s; } } });
  if (phone) delete MediaDevices.prototype.getDisplayMedia; // celular: o navegador não transmite tela
};
async function page(u, phone) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport(phone ? { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true } : { width: 1440, height: 900 });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, u.tok);
  await p.evaluateOnNewDocument(stubs, phone);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); await sleep(800);
  return { ctx, p };
}
const tap = (p, sel) => p.evaluate((s) => { const el = document.querySelector(s); if (!el) return false; el.click(); return true; }, sel);
const size = (p, sel) => p.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r && { w: Math.round(r.width), h: Math.round(r.height) }; }, sel);
try {
  const B = await page(beto, false), pb = B.p;
  const ch = await pb.evaluate((gid) => { const l = window.__lc.S.guilds.get(gid)?.channels || []; return { t: l.find(c => c.type === 0)?.id, v: l.find(c => c.type === 2)?.id }; }, g.id);
  await pb.evaluate((c) => window.__lc.joinVoice(c), ch.v);
  await pb.waitForFunction(() => window.__lc.voice?.active, { timeout: 15000 });
  const A = await page(ana, true), p = A.p;
  console.log('  (pointer: coarse) =', await p.evaluate(() => matchMedia('(pointer: coarse)').matches));
  await p.evaluate(([gid, c]) => window.__lc.go(gid, c), [g.id, ch.v]); await sleep(800);
  await p.evaluate((c) => window.__lc.joinVoice(c), ch.v);
  await p.waitForFunction(() => window.__lc.voice?.active && document.querySelectorAll('#stage .tile.utile').length > 1, { timeout: 15000 });
  await sleep(800); await p.screenshot({ path: `${SH}/mcall-1-sala.png` });

  // 1) sala
  const bar = await p.evaluate(() => [...document.querySelectorAll('#stage > .bar > button')].filter(b => getComputedStyle(b).display !== 'none').map(b => b.title || b.getAttribute('aria-label')));
  ok(!bar.some(t => /^Transmitir tela/.test(t)) && bar.some(t => /^Sair da chamada/.test(t)), '1) sem "Transmitir tela" no celular sem getDisplayMedia', bar);
  const tm = await p.evaluate(() => { const r = document.querySelector('#stage .tile.utile .tmore')?.getBoundingClientRect(); return r && [r.width, r.height]; });
  ok(tm && tm[0] >= 44 && tm[1] >= 44, '1) ⋯ do participante com 44 px', tm);
  const lay = await size(p, '#vc-layout');
  ok(lay && lay.h >= 44, '1) botão de layout com 44 px', lay);
  const wa = await size(p, '#topbar .wa-btn');
  ok(!wa || (wa.w >= 44 && wa.h >= 44), '1) WhatsApp com 44 px', wa);

  // 2) tela acesa e Media Session
  const st2 = await p.evaluate(() => ({ wl: window.__wl.req, title: navigator.mediaSession?.metadata?.title, artist: navigator.mediaSession?.metadata?.artist }));
  ok(st2.wl >= 1, '2) tela acesa pedida em chamada', st2);
  ok(/geral/i.test(st2.title || '') && /na chamada/.test(st2.artist || ''), '2) Media Session com o nome da sala', st2);

  // 3) barra "Na chamada" fora da sala
  await p.evaluate(([gid, c]) => window.__lc.go(gid, c), [g.id, ch.t]); await sleep(800);
  await p.screenshot({ path: `${SH}/mcall-2-barra.png` });
  const b3 = await p.evaluate(() => { const m = document.getElementById('mcall'), r = m?.getBoundingClientRect(), app = document.getElementById('app').getBoundingClientRect(); return m && { txt: m.textContent, h: Math.round(r.height), top: Math.round(r.top), appTop: Math.round(app.top), btns: [...m.querySelectorAll('button')].map(b => { const q = b.getBoundingClientRect(); return [Math.round(q.width), Math.round(q.height)]; }) }; });
  ok(b3 && /Na chamada/.test(b3.txt) && /Geral/i.test(b3.txt), '3) barra "Na chamada" com a sala', b3);
  ok(b3 && b3.top === 0 && b3.appTop >= b3.h, '3) o app desce para a barra caber', b3);
  ok(b3 && b3.btns.every(([w, hh]) => w >= 44 && hh >= 44), '3) botões da barra com 44 px', b3?.btns);
  await tap(p, '#mcall .mc-btn:not(.mc-leave)'); await sleep(400);
  await p.screenshot({ path: `${SH}/mcall-2b-mudo.png` });
  const c3 = await p.evaluate(() => { const c = (s) => { const x = getComputedStyle(document.querySelector(s)); return [x.backgroundColor, x.color]; }; return { leave: c('#mcall .mc-leave'), off: c('#mcall .mc-btn.off'), box: document.querySelector('#mcall .mc-leave svg').getAttribute('viewBox') }; });
  ok(c3.leave[0] === PINK && c3.leave[1] === INK && c3.off[1] === PINK && c3.box === '0 0 32 32', '3) barra: sair em rosa com a porta, microfone mudo em rosa', c3);
  const m3 = await p.evaluate(() => ({ muted: window.__lc.voice.muted, off: !!document.querySelector('#mcall .mc-btn.off') }));
  ok(m3.muted && m3.off, '3) microfone da barra silencia', m3);
  await tap(p, '#mcall .mc-btn:not(.mc-leave)'); await sleep(300);
  await tap(p, '#mcall .mc-go'); await sleep(900);
  const b3b = await p.evaluate((v) => ({ view: window.__lc.S.view.cid === v, bar: !!document.getElementById('mcall'), cls: document.documentElement.classList.contains('m-incall'), muted: window.__lc.voice.muted }), ch.v);
  ok(b3b.view && !b3b.bar && !b3b.cls && !b3b.muted, '3) tocar na barra volta para a sala e ela some', b3b);
  const c3b = await p.evaluate(async () => { const { voiceToggle } = window.__lc, w = () => new Promise(r => setTimeout(r, 500)); voiceToggle('mute'); await w(); voiceToggle('deaf'); await w(); return [...document.querySelectorAll('#stage .bar .roundbtn.off')].filter(b => b.offsetWidth).map(b => getComputedStyle(b).color); });
  await p.screenshot({ path: `${SH}/mcall-3b-sala-mudo.png` });
  ok(c3b.length === 2 && c3b.every(x => x === PINK), '3) na sala: microfone e som desligados em rosa', c3b);
  await p.evaluate(async () => { window.__lc.voiceToggle('deaf'); if (window.__lc.voice.muted) window.__lc.voiceToggle('mute'); }); await sleep(400);

  // 4) transmissão: participantes em folha e tela cheia
  await pb.evaluate(() => window.__lc.voice.toggleScreen({ res: 360, fps: 30, audio: false, hint: 'motion' }));
  await p.waitForFunction(() => document.querySelector('#stage .tile.cstream .btn.green'), { timeout: 20000 }).catch(() => { });
  await sleep(800); // o quadro entra animado (escala): mede depois
  const cs = await p.evaluate(() => [...document.querySelectorAll('#stage .tile.cstream .cs-acts button')].map(b => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; }));
  ok(cs.length === 2 && cs.every(([w, hh]) => w >= 44 && hh >= 44), '4) Assistir e o olho com 44 px', cs);
  await tap(p, '#stage .tile.cstream .btn.green');
  await p.waitForFunction(() => document.querySelector('#stage .tile.screen video'), { timeout: 20000 }).catch(() => { });
  await sleep(1500); await p.screenshot({ path: `${SH}/mcall-3-transmissao.png` });
  const s4 = await p.evaluate(() => { const b = document.querySelector('#stage .partbtn.mparts'), r = b?.getBoundingClientRect(); return { utiles: document.querySelectorAll('#stage .tile.utile').length, screen: document.querySelectorAll('#stage .tile.screen').length, btn: b && { txt: b.textContent, h: Math.round(r.height) } }; });
  ok(s4.screen === 1 && s4.utiles === 0, '4) transmissão com o palco, sem quadros de participantes', s4);
  ok(s4.btn && s4.btn.txt === '2' && s4.btn.h >= 44, '4) botão de participantes com o número e 44 px', s4.btn);
  await sleep(3000); // parado: no computador os controles somem em 2,5 s; no celular ficam
  const idle = await p.evaluate(() => { const c = document.querySelector('#stage .tile.screen .sctl'); return { sidle: document.getElementById('stage').classList.contains('sidle'), op: c && getComputedStyle(c).opacity, pe: c && getComputedStyle(c).pointerEvents }; });
  ok(idle.op === '1' && idle.pe !== 'none', '4) controles da transmissão continuam à vista sem mexer', idle);
  const hist0 = await p.evaluate(() => history.length);
  await tap(p, '#stage .partbtn.mparts'); await sleep(600);
  await p.screenshot({ path: `${SH}/mcall-4-participantes.png` });
  const s4b = await p.evaluate(() => ({ rows: [...document.querySelectorAll('.sheet.mparts-sheet .mpart')].map(r => [r.textContent, Math.round(r.getBoundingClientRect().height)]) }));
  ok(s4b.rows.length === 2 && s4b.rows.every(r => r[1] >= 52) && s4b.rows.some(r => /beto/.test(r[0])) && s4b.rows.some(r => /\(você\)/.test(r[0])), '4) folha com os 2 participantes, linhas de 52 px', s4b);
  await p.evaluate(() => history.back()); await sleep(700);
  const s4c = await p.evaluate((v) => ({ sheet: !!document.querySelector('.sheet.mparts-sheet:not(.leaving)'), view: window.__lc.S.view.cid === v, inCall: window.__lc.voice.channelId === v }), ch.v);
  ok(!s4c.sheet && s4c.view && s4c.inCall, '4) voltar fecha a folha e fica na sala', s4c);
  await tap(p, '#stage .tile.screen'); await sleep(1500); // 1,5 s: quem transmite pode refazer o envio e a tela cheia acompanha
  const s4d = await p.evaluate(() => ({ box: !!document.querySelector('.fsbox'), fs: !!document.fullscreenElement || !!document.querySelector('.fsbox.fs-over') }));
  ok(s4d.box && s4d.fs, '4) tocar na transmissão abre a tela cheia', s4d);
  await p.evaluate(() => document.exitFullscreen?.().catch(() => { }) || document.querySelector('.fsbox')?.click()); await sleep(500);
  if (await p.evaluate(() => !!document.querySelector('.fsbox'))) { await tap(p, '.fsbox'); await sleep(400); }
  // iPhone: sem tela cheia para um bloco da página
  await p.evaluate(() => { window.__rf = HTMLElement.prototype.requestFullscreen; HTMLElement.prototype.requestFullscreen = undefined; });
  await tap(p, '#stage .tile.screen'); await sleep(600);
  await p.screenshot({ path: `${SH}/mcall-5-tela-cheia-iphone.png` });
  const s4e = await p.evaluate(() => { const b = document.querySelector('.fsbox.fs-over'), r = b?.getBoundingClientRect(); return b && { vis: getComputedStyle(b).display, w: Math.round(r.width), h: Math.round(r.height) }; });
  ok(s4e && s4e.vis === 'flex' && s4e.w === 390 && s4e.h === 844, '4) sem tela cheia do navegador: camada na tela toda', s4e);
  await sleep(3000);
  const fsb = await p.evaluate(() => [...document.querySelectorAll('.fsbox .fs-btn')].map(x => { const r = x.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), getComputedStyle(x.parentElement).opacity]; }));
  ok(fsb.length >= 1 && fsb.every(([w, hh, o]) => w >= 44 && hh >= 44 && o === '1'), '4) botões da tela cheia com 44 px e à vista', fsb);
  await p.evaluate(() => history.back()); await sleep(600);
  const s4f = await p.evaluate((v) => ({ box: !!document.querySelector('.fsbox'), view: window.__lc.S.view.cid === v }), ch.v);
  ok(!s4f.box && s4f.view, '4) voltar fecha a camada e fica na sala', s4f);
  await p.evaluate(() => { HTMLElement.prototype.requestFullscreen = window.__rf; });
  ok(await p.evaluate(() => history.length) <= hist0 + 2, '4) sem entradas sobrando no histórico', { hist0 });
  // janela flutuante da transmissão no canal de texto: dentro da tela e acima do campo de mensagem (em pé e deitado; deitado,
  // os 320 px fixos cobriam o botão de enviar)
  await p.evaluate(([gid, c]) => window.__lc.go(gid, c), [g.id, ch.t]); await sleep(1200);
  const pipBox = () => p.evaluate(() => { const a = document.querySelector('.livepip')?.getBoundingClientRect(), c = document.getElementById('composer-wrap')?.getBoundingClientRect(); return a && c && { pip: [Math.round(a.left), Math.round(a.top), Math.round(a.right), Math.round(a.bottom)], composerTop: Math.round(c.top), vw: innerWidth, vh: innerHeight }; });
  const pipOk = (b) => b && b.pip[0] >= 0 && b.pip[1] >= 0 && b.pip[2] <= b.vw && b.pip[3] <= b.composerTop;
  const pv = await pipBox();
  ok(pipOk(pv), '4) janela da transmissão acima do campo de mensagem (390x844)', pv);
  await p.setViewport({ width: 844, height: 390, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(900);
  await p.screenshot({ path: `${SH}/mcall-6-janela-deitado.png` });
  const pl = await pipBox();
  ok(pipOk(pl) && pl.pip[3] - pl.pip[1] <= 390 * .4 + 1, '4) deitado: janela da transmissão menor e acima do botão de enviar (844x390)', pl);
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(600);
  await p.evaluate(([gid, c]) => window.__lc.go(gid, c), [g.id, ch.v]); await sleep(800);
  await pb.evaluate(() => window.__lc.voice.toggleScreen()); await sleep(800);

  // 5) sair
  await p.evaluate(() => window.__lc.voice.leave()); await sleep(800);
  const s5 = await p.evaluate(() => ({ rel: window.__wl.rel, meta: navigator.mediaSession?.metadata ?? null, bar: !!document.getElementById('mcall') }));
  ok(s5.rel >= 1 && s5.meta === null && !s5.bar, '5) sair solta a tela acesa e limpa a Media Session', s5);

  // 6) caiu da chamada: Reconectar na barra
  await p.evaluate(([gid, c]) => window.__lc.go(gid, c), [g.id, ch.t]); await sleep(600);
  await p.evaluate(async (v) => { window.__lc.S.rejoin = { cid: v, muted: false, deaf: false }; (await window.__lc.import('side.js')).renderSide(); }, ch.v); await sleep(400);
  await p.screenshot({ path: `${SH}/mcall-6-reconectar.png` });
  const s6 = await p.evaluate(() => { const m = document.querySelector('#mcall.rejoin'); return m && { txt: m.textContent, rj: !!m.querySelector('.mc-rj') }; });
  ok(s6 && /caiu da chamada/.test(s6.txt) && s6.rj, '6) barra com "Reconectar"', s6);
  await tap(p, '#mcall .mc-rj');
  await p.waitForFunction((v) => window.__lc.voice?.channelId === v, { timeout: 15000 }, ch.v).catch(() => { });
  await sleep(600);
  const s6b = await p.evaluate((v) => ({ inCall: window.__lc.voice.channelId === v, bar: document.getElementById('mcall')?.textContent || '' }), ch.v);
  ok(s6b.inCall && /Na chamada/.test(s6b.bar), '6) Reconectar volta para a chamada', s6b);
  await p.evaluate(() => window.__lc.voice.leave()); await sleep(400);
  await A.ctx.close();

  // 7) computador
  const D = await page(ana, false), d = D.p;
  await d.evaluate(([gid, c]) => window.__lc.go(gid, c), [g.id, ch.v]); await sleep(600);
  await d.evaluate((c) => window.__lc.joinVoice(c), ch.v);
  await d.waitForFunction(() => window.__lc.voice?.active, { timeout: 15000 }); await sleep(800);
  // sair da chamada e microfone/som desligados em rosa: palco, painel de voz e barra do usuário
  await d.evaluate(() => { window.__lc.voiceToggle('mute'); window.__lc.voiceToggle('deaf'); }); await sleep(600); await d.mouse.move(700, 300); await sleep(300);
  const c7 = await d.evaluate(() => { const c = (s) => { const e = document.querySelector(s), x = e && getComputedStyle(e); return x && [x.backgroundColor, x.color]; }; return { stage: c('#stage .bar .roundbtn.leave'), panel: c('#voice-panel .vp-leave'), mic: c('.pb-mic.on'), deaf: c('.pb-deaf.on'), badge: c('.pb-off'), badgeIc: c('.pb-off svg') }; });
  await d.screenshot({ path: `${SH}/mcall-7-rosa.png` });
  ok(c7.stage?.[0] === PINK && c7.stage[1] === INK && c7.panel?.[1] === 'rgb(255, 61, 144)' && c7.panel[0] === 'rgba(0, 0, 0, 0)' && c7.mic?.[1] === PINK && c7.deaf?.[1] === PINK && c7.badge?.[0] === PINK && c7.badgeIc[1] === INK, '7) sair (ícone rosa sem fundo no painel de voz, rosa cheio na barra), microfone e som desligados em rosa', c7);
  await d.evaluate(() => { window.__lc.voiceToggle('deaf'); if (window.__lc.voice.muted) window.__lc.voiceToggle('mute'); }); await sleep(300);
  const s7 = await d.evaluate(() => ({ share: [...document.querySelectorAll('#stage > .bar > button')].some(b => /^Transmitir tela/.test(b.title)), wl: window.__wl.req, meta: navigator.mediaSession?.metadata ?? null }));
  await d.evaluate(([gid, c]) => window.__lc.go(gid, c), [g.id, ch.t]); await sleep(600);
  s7.bar = await d.evaluate(() => !!document.getElementById('mcall') || document.documentElement.classList.contains('m-incall'));
  s7.appTop = await d.evaluate(() => Math.round(document.getElementById('app').getBoundingClientRect().top));
  ok(s7.share && s7.wl === 0 && s7.meta === null && !s7.bar && s7.appTop === 0, '7) computador: Transmitir tela, sem barra, sem tela acesa nem Media Session', s7);
  await d.evaluate(() => window.__lc.voice.leave());
  await D.ctx.close(); await B.ctx.close();
} catch (e) { console.log('ERRO', e); fails++; }
finally { await browser.close(); console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); setTimeout(() => process.exit(fails ? 1 : 0), 200); }
