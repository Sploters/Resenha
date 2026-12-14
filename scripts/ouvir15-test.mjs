// "Ouvir os últimos 15 segundos" (public/ouvir15.js): 5 pessoas numa sala, cada voz com um tom só seu e falando na hora
// marcada. Confere quem é guardado (nem noclip, nem quem eu silenciei), a linha, o texto, a etiqueta no quadro, a call a 20%
// e de volta ao que era, apagar na hora com noclip, fim sozinho, sair da call, atalho, celular e que nada vai para os outros.
// Uso: node scripts/ouvir15-test.mjs   (CUSTO=1: mede também CPU e memória com as 5 pessoas falando sem parar)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SHOTS = '.testshots'; fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('ouvir15', 3478, 41478);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => { const r = await call('', 'POST', '/register', { username: name, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id, name }; };
const launch = () => puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
const bA = await launch(), bO = await launch();
async function page(browser, tok, hz) {
  const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 1440, height: 900 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((tok, hz) => {
    localStorage.lc_token = tok; localStorage.lc_prefs ||= JSON.stringify({ noiseMode: 'off', vadGate: false, gate: false, fanFilter: false, agc: false, echo: false });
    navigator.mediaDevices.getUserMedia = async (c) => { if (!c?.audio) return new MediaStream(); const ac = window.__ac ||= new AudioContext(), o = ac.createOscillator(), g = ac.createGain(), d = ac.createMediaStreamDestination(); o.frequency.value = hz; g.gain.value = 0; o.connect(g).connect(d); o.start(); for (const x of window.__mics || []) x.disconnect(); window.__mics = [g]; return d.stream; };
    window.__fala = (on) => { for (const g of window.__mics || []) g.gain.value = on ? .4 : 0; };
  }, tok, hz);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap', { timeout: 60000 }); return p;
}
const M = (p, fn, ...a) => p.evaluate(`(async () => { const m = await window.__lc.import('ouvir15.js'); return (${fn})(m, ...${JSON.stringify(a)}); })()`);
const fala = async (p, ms) => { await p.evaluate(() => window.__fala(true)); await sleep(ms); await p.evaluate(() => window.__fala(false)); };
const vol = (p, uid) => p.evaluate((uid) => { const x = window.__lc.voice.peers.get(uid), b = x?.audioElBoost; return x?.audioEl && { v: +x.audioEl.volume.toFixed(3), g: b ? +b.gain.gain.value.toFixed(3) : null }; }, uid);
const painel = (p) => p.evaluate(() => ({ strip: !!document.querySelector('#voice-panel .vp-replay'), txt: document.querySelector('.vp-replay .rp-txt')?.textContent, segs: [...document.querySelectorAll('.rp-seg')].map(x => x.title), row: document.querySelectorAll('#voice-panel .row button').length, tags: [...document.querySelectorAll('#stage .rp-tag')].map(x => [x.parentElement.dataset.uid, x.textContent]), view: window.__lc.S.view.cid }));
const entra = async (p, cid) => { await p.evaluate(async (cid) => { await window.__lc.voice.join(cid); window.__lc.voice.muted && window.__lc.voice.toggleMute(); }, cid); await p.waitForFunction(() => window.__lc.voice?.sfu?.ready, { timeout: 20000 }); };
try {
  const [ana, edu, bia, caio, duda] = [await reg('ana'), await reg('edu'), await reg('bia'), await reg('caio'), await reg('duda')], todos = [ana, edu, bia, caio, duda];
  const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma' }), inv = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).code; for (const x of todos.slice(1)) await call(x.tok, 'POST', '/invites/' + inv);
  const A = await page(bA, ana.tok, 300), E = await page(bO, edu.tok, 500), B = await page(bO, bia.tok, 900), C = await page(bO, caio.tok, 1300), D = await page(bO, duda.tok, 1700);
  const [txt, vc] = await A.evaluate((gid) => { const c = window.__lc.S.guilds.get(gid).channels; return [c.find(x => x.type === 0).id, c.find(x => x.type === 2).id]; }, g.id);
  await C.evaluate(() => { window.__lc.S.prefs.clipVoiceOff = true; });
  for (const p of [A, E, B, C, D]) await entra(p, vc);
  await A.waitForFunction(() => window.__lc.voice.peers.size === 4 && [...window.__lc.voice.peers.values()].every(p => p.audioEl), { timeout: 20000 });
  await A.evaluate((e, b, d) => { const v = window.__lc.voice; v.setVolume(b, 50); v.setVolume(e, 150); window.__lc.S.prefs.mutedUsers = { [d]: true }; v.applyVolume(d); }, edu.id, bia.id, duda.id);
  await A.evaluate((gid, t) => window.__lc.go(gid, t), g.id, txt); await sleep(1500);
  ok((await M(A, 'm => m.toggleReplay()')) === undefined && !(await M(A, 'm => m.replaying()')), 'ninguém falou: só avisa, não abre');
  await fala(E, 2000); await sleep(1500); const antes = [await vol(A, edu.id), await vol(A, bia.id)];
  await Promise.all([fala(B, 1500), fala(C, 1500), fala(D, 1500)]); await sleep(800);
  let st = await M(A, 'm => m.replayStats()'); ok(st.every(x => [edu.id, bia.id].includes(x.uid)) && st.length === 2, 'guarda só Edu e Bia (Caio não quer, Duda silenciada)', st.map(x => [x.secs, x.bytes]));
  ok(st.every(x => x.secs < 2.8), 'silêncio não é guardado');
  // clique no botão: abre a linha e não troca de tela
  const bts = await A.evaluate(() => [...document.querySelectorAll('#voice-panel .vp-btns button')].map(b => b.getAttribute('aria-label') || b.dataset.tn || b.title));
  ok(bts.length === 3 && /^Sua voz/.test(bts[0]) && /últimos 15/.test(bts[1]) && /^Sair da chamada/.test(bts[2]) && !/espera/i.test(await A.$eval('#voice-panel', e => e.outerHTML)), 'painel de voz: Sua voz, ↺15 e Sair da chamada, nesta ordem', bts);
  await A.click('#voice-panel .rp-btn'); await sleep(700);
  let q = await painel(A), s = await M(A, 'm => m.replayState()');
  ok(q.strip && q.row === 4, 'linha aberta; continuam 4 quadradinhos', q.row); ok(q.view === txt, 'o clique não foi para a sala');
  ok(/^edu, há \d+ s$/.test(q.txt), 'texto "Edu, há 9 s"', q.txt); ok(q.segs.length === 2, 'um trecho de cada um', q.segs);
  const [[sE], [sB]] = s.segs; ok(Math.abs(sE[1] - sE[0] - 2) < .35 && Math.abs(sB[1] - sB[0] - 1.5) < .35 && Math.abs(sB[0] - sE[1] - 1.5) < .4, 'duração e intervalo dos trechos batem com a fala', s.segs);
  ok(Math.abs(15 - sE[0] - 5.8 - .2) < 1, 'hora do trecho bate com a hora em que falou', +(15 - sE[0]).toFixed(2));
  const dur = [await vol(A, edu.id), await vol(A, bia.id)]; ok(dur[0].v === .2 && dur[0].g === antes[0].g && dur[1].v === .1, 'call ao vivo a 20%; o ganho que vai para os clipes não muda', { antes, dur });
  const el = await A.evaluate(() => { const v = window.__lc.voice, t = new Set(v.clipTracks().flatMap(x => x.stream.getTracks().map(y => y.id))); return { clipe: t.size, mic: v.mic.getAudioTracks().length }; }); ok(el.clipe >= 3, 'fontes do clipe são as de sempre', el);
  const naClipe = await A.evaluate(async () => { const v = window.__lc.voice, c = new AudioContext(), a = c.createAnalyser(), b = new Float32Array(2048); for (const x of v.clipTracks()) c.createMediaStreamSource(x.stream).connect(a); let m = 0; for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 50)); a.getFloatTimeDomainData(b); for (const x of b) m = Math.max(m, Math.abs(x)); } await c.close(); return +m.toFixed(4); });
  ok(await M(A, 'm => m.replaying()') && naClipe < .01, 'tocando a repetição com a call calada: nada chega às fontes do clipe', naClipe);
  await A.evaluate(() => { const b = document.querySelector('.rp-line').getBoundingClientRect(); document.querySelector('.rp-line').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: b.left + b.width * .62 })); });
  const tom = await M(E, '() => new Promise(r => { const v = window.__lc.voice, s = v.peers.get(' + JSON.stringify(ana.id) + ').audioEl.raw, c = new AudioContext(), a = c.createAnalyser(), b = new Float32Array(2048); c.createMediaStreamSource(s).connect(a); let m = 0, n = 0; const t = setInterval(() => { a.getFloatTimeDomainData(b); for (const x of b) m = Math.max(m, Math.abs(x)); if (++n > 20) { clearInterval(t); c.close(); r(m); } }, 50); })'); ok(tom < .01, 'quem está na call não ouve a repetição', tom);
  await A.screenshot({ path: SHOTS + '/ouvir15-pc.png' });
  // palco: etiqueta no quadro; clicar na linha pula para o trecho
  await M(A, 'm => m.stopReplay()'); await fala(B, 1500); await A.evaluate((gid, v) => window.__lc.go(gid, v), g.id, vc); await sleep(700);
  await A.click('#voice-panel .rp-btn'); await sleep(400);
  s = await M(A, 'm => m.replayState()'); const alvo = s.segs[s.uids.indexOf(bia.id)].at(-1), r = await A.evaluate(() => { const b = document.querySelector('.rp-line').getBoundingClientRect(); return { x: b.x, y: b.y + b.height / 2, w: b.width }; });
  await A.mouse.click(r.x + r.w * (alvo[0] + .3) / 15, r.y); await sleep(300); q = await painel(A); s = await M(A, 'm => m.replayState()');
  ok(/^bia, há \d+ s$/.test(q.txt) && s.pos > alvo[0] && s.pos < alvo[1], 'clicar na linha pula para o trecho', [q.txt, +s.pos.toFixed(2)]);
  ok(q.tags.length === 1 && q.tags[0][0] === bia.id && /^há \d+ s$/.test(q.tags[0][1]), 'etiqueta no quadro de quem falou', q.tags);
  await A.screenshot({ path: SHOTS + '/ouvir15-sala.png' });
  // fim sozinho: volumes de antes
  await A.waitForFunction(() => !document.querySelector('.vp-replay'), { timeout: 6000 }).catch(() => { }); const fim = [await vol(A, edu.id), await vol(A, bia.id)];
  ok(!(await painel(A)).strip && JSON.stringify(fim) === JSON.stringify(antes) && !(await painel(A)).tags.length, 'fecha sozinha no fim e os volumes voltam', fim);
  // atalho; noclip no meio apaga na hora
  await Promise.all([fala(E, 1200), fala(B, 1200)]); await A.evaluate(() => { window.__lc.S.prefs.keyReplay = 'F9'; }); await sleep(300); await A.keyboard.press('F9'); await sleep(400);
  await A.evaluate(() => { const e = [...document.querySelectorAll('.rp-seg')].sort((a, b) => parseFloat(b.style.left) - parseFloat(a.style.left))[0], b = e.getBoundingClientRect(); document.querySelector('.rp-line').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: b.left + 8 })); }); await sleep(200);
  q = await painel(A); ok(q.strip && /^\S+ e \S+, há \d+ s$/.test(q.txt || ''), 'atalho abre; quem falou junto aparece junto', q.txt);
  await E.evaluate(() => { window.__lc.S.prefs.clipVoiceOff = true; window.__lc.voice.sendState(); }); await sleep(700);
  s = await M(A, 'm => m.replayState()'); st = await M(A, 'm => m.replayStats()'); ok(s && !s.uids.includes(edu.id) && !st.some(x => x.uid === edu.id), 'Edu ligou o noclip: trecho apagado na hora', [s?.uids.length, st.length]);
  await A.evaluate(() => document.querySelector('.rp-live').click()); await sleep(200); ok(!(await painel(A)).strip && (await vol(A, bia.id)).v === .5, '"Voltar ao vivo" fecha e devolve o volume');
  // transmitindo com o áudio do PC inteiro: bloqueado; começar assim para a repetição antes de ir ao ar; áudio por programa: liberado
  await fala(B, 1500); await M(A, 'm => m.toggleReplay()'); const tocava = await M(A, 'm => m.replaying()');
  const tr = await A.evaluate(async () => { const v = window.__lc.voice, cv = document.createElement('canvas'); cv.width = 640; cv.height = 360; cv.getContext('2d').fillRect(0, 0, 9, 9); window.__cv = cv; const m = await window.__lc.import('ouvir15.js');
    navigator.mediaDevices.getDisplayMedia = async () => { const s = cv.captureStream(5), c = window.__ac, d = c.createMediaStreamDestination(); s.addTrack(d.stream.getAudioTracks()[0]); return s; };
    const pub = v.publish; let noAr = null; v.publish = function (k, ...a) { if (k === 'screen') noAr = m.replaying(); return pub.call(this, k, ...a); }; await v.toggleScreen({ res: 720, fps: 15, audio: true }); v.publish = pub; return { noAr, screen: !!v.screen }; }); await sleep(600);
  await A.evaluate(() => document.querySelector('#voice-panel .rp-btn').click()); await sleep(400);
  const bl = await A.evaluate(() => document.querySelector('#voice-panel .rp-btn').getAttribute('aria-disabled')), abriu = await M(A, 'm => m.replaying()');
  ok(tocava && tr.screen && tr.noAr === false && bl === 'true' && !abriu, 'áudio do PC inteiro: a repetição para antes de a transmissão ir ao ar e o botão fica bloqueado', { tocava, ...tr, bl, abriu });
  await A.evaluate(() => { window.__lc.voice.appAudio = { mode: 'exclude', node: { disconnect() { } }, track: { stop() { } } }; window.__lc.voice.onUpdate(); }); await sleep(300); await M(A, 'm => m.toggleReplay()');
  ok(await M(A, 'm => m.replaying()'), 'áudio por programa (app de PC): liberado'); await M(A, 'm => m.stopReplay()'); await A.evaluate(() => window.__lc.voice.toggleScreen()); await sleep(500);
  // celular: dentro do "Mais", e a linha em cima da barra
  await A.setViewport({ width: 390, height: 844 }); await sleep(800); await fala(B, 1000);
  await A.evaluate(() => document.querySelector('#stage .morebtn').click()); await sleep(300);
  const cel = await A.evaluate(() => { const b = document.querySelector('#stage .bar .rp-big'), o = b && getComputedStyle(b).display !== 'none'; b?.click(); return o; }); await sleep(500);
  const cs = await A.evaluate(() => { const e = document.querySelector('#stage .bar .vp-replay'), r = e?.getBoundingClientRect(); return r && { x: Math.round(r.x), w: Math.round(r.width), b: Math.round(r.bottom), bar: Math.round(document.querySelector('#stage .bar').getBoundingClientRect().top) }; });
  ok(cel && cs && cs.x >= 0 && cs.x + cs.w <= 390 && cs.b <= cs.bar + 1, 'celular: botão no "Mais" e linha acima da barra', cs); await A.screenshot({ path: SHOTS + '/ouvir15-cel.png' });
  // sair da call no meio: para, apaga e não deixa nada ligado
  await A.evaluate(() => window.__lc.voice.leave()); await sleep(400); ok(!(await M(A, 'm => m.replaying()')) && !(await M(A, 'm => m.replayStats()')).length && (await A.evaluate(() => window.__lc.voice.replayDuck)) === 1, 'sair da call: para de tocar e apaga tudo');
  await A.setViewport({ width: 1440, height: 900 });
  // app de PC: o atalho global ('replay') abre; a mesma tecla chegando também pela página não fecha; o próximo aperto fecha
  const P = await (await bA.createBrowserContext()).newPage(); await P.setViewport({ width: 1440, height: 900 }); P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await P.evaluateOnNewDocument((tok) => { localStorage.lc_token = tok; localStorage.lc_prefs = JSON.stringify({ keyReplay: 'Ctrl+Alt+KeyR' }); window.__set = []; window.lcDesktop = { isDesktop: true, replayHotkey: true, onHotkey: (f) => { window.__hk = f; }, setSettings: async (s) => { window.__set.push(s); return true; }, getSettings: async () => ({}), detectGame: async () => null, setBadge: () => { }, setThrottle: () => { } }; }, ana.tok);
  await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap', { timeout: 60000 }); await entra(P, vc); await P.waitForFunction((b) => window.__lc.voice.peers.get(b)?.audioEl, { timeout: 20000 }, bia.id); await sleep(1000); await fala(B, 1500); await sleep(300);
  const acc = await P.evaluate(() => window.__set.filter(x => 'hotkeyReplay' in x).at(-1)?.hotkeyReplay);
  await P.evaluate(() => { window.__hk('replay'); dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', ctrlKey: true, altKey: true, bubbles: true })); window.__hk('replay'); }); await sleep(500); const g1 = await M(P, 'm => m.replaying()');
  await sleep(300); await P.evaluate(() => window.__hk('replay')); await sleep(200); const g2 = await M(P, 'm => m.replaying()');
  ok(acc === 'CommandOrControl+Alt+R' && g1 && !g2, 'app de PC: atalho global abre uma vez só e o próximo aperto fecha', { acc, g1, g2 });
  const ac = await P.evaluate(async () => { const u = await window.__lc.import('ui.js'), S = window.__lc.S; return ['KeyR', 'Shift+KeyR', 'F9', 'Ctrl+KeyJ', ''].map(k => { S.prefs.keyReplay = k; return u.desktopHotkeys().hotkeyReplay; }); }); ok(JSON.stringify(ac) === '["","","F9","CommandOrControl+J",""]', 'letra sozinha não vira atalho global (travaria a digitação no PC todo)', ac); await P.close();
  if (process.env.CUSTO) {
    const cdp = await bA.target().createCDPSession(), cpu = async () => (await cdp.send('SystemInfo.getProcessInfo')).processInfo.reduce((s, x) => s + x.cpuTime, 0);
    await A.evaluate(() => { window.__lc.S.prefs.mutedUsers = {}; window.__M = window.MediaStreamTrackProcessor; });
    for (const p of [E, C]) await p.evaluate(() => { window.__lc.S.prefs.clipVoiceOff = false; window.__lc.voice.sendState(); });
    const F = await page(bO, (await (async () => { const f = await reg('fabi'); await call(f.tok, 'POST', '/invites/' + inv); return f; })()).tok, 2100); await entra(F, vc);
    const falando = process.env.CALADOS !== '1'; if (falando) for (const p of [E, B, C, D, F]) await p.evaluate(() => window.__fala(true));
    const R = { com: [], sem: [] }, T = +(process.env.SECS || 20);
    for (let i = 0; i < +(process.env.RODADAS || 4); i++) for (const m of i % 2 ? ['com', 'sem'] : ['sem', 'com']) {
      await A.evaluate((on) => { window.MediaStreamTrackProcessor = on ? window.__M : undefined; }, m === 'com'); await entra(A, vc); await sleep(5000);
      const a = await cpu(), t = performance.now(), j0 = await A.evaluate(() => (window.__jt = [...window.__lc.voice.sfu.consumers.values()].length)); await sleep(T * 1000); const pc = (await cpu() - a) / (performance.now() - t) * 1e5;
      const s = await M(A, 'm => m.replayStats()'), perda = await A.evaluate(async () => { let c = 0, t = 0; for (const e of window.__lc.voice.sfu.consumers.values()) for (const r of (await e.c.getStats()).values()) if (r.type === 'inbound-rtp') { c += r.concealedSamples || 0; t += r.totalSamplesReceived || 0; } return t ? +(c / t * 100).toFixed(2) : null; });
      R[m].push(+pc.toFixed(1)); console.log(`   ${m} o recurso: CPU ${pc.toFixed(1)}% de um núcleo, ${j0} vozes, ${(s.reduce((x, y) => x + y.bytes, 0) / 1048576).toFixed(2)} MB guardados, som refeito ${perda}%`);
      if (m === 'com' && i === 0 && falando) { const t0 = performance.now(); await M(A, 'm => m.toggleReplay()'); console.log('   abrir a repetição com 5 pessoas:', Math.round(performance.now() - t0), 'ms'); await M(A, 'm => m.stopReplay()'); }
      await A.evaluate(() => window.__lc.voice.leave()); await sleep(1500);
    }
    const md = (l) => l.reduce((a, b) => a + b, 0) / l.length; console.log(`   MÉDIA sem ${md(R.sem).toFixed(1)}%  com ${md(R.com).toFixed(1)}%  diferença ${(md(R.com) - md(R.sem)).toFixed(1)} pontos`);
  }
} catch (e) { console.log(e.stack || e); fails++; }
finally { await bA.close(); await bO.close(); }
console.log(fails ? `${fails} falha(s)` : 'tudo certo'); process.exit(fails ? 1 : 0);
