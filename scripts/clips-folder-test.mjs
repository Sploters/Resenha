// Clipes em Vídeos\Resenha\<Jogo> (public/cliplocal.js + clipfolder.js + desktop/clipstore.js): os clipes que já estavam no
// app viram arquivos sem se perder (fechar no meio, disco cheio, clipe que não passa), e a página continua funcionando com
// o vídeo no arquivo: assistir, compartilhar, editar, renomear, excluir, arquivo que sumiu.
// Uso: node scripts/clips-folder-test.mjs   (BROWSER=caminho do Chrome/Edge; SHOTS=1 grava as telas)
//   ELECTRON=caminho do electron.exe: no app de verdade (Windows), aberto escondido, com pasta de dados e de vídeos de teste
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const { createClipStore } = createRequire(import.meta.url)('../desktop/clipstore.js');
const PORT = 3288, BASE = `http://localhost:${PORT}`, DIR = path.resolve('.testdata-clipsfolder'), OUT = '.testshots/clipsfolder', APP = process.env.ELECTRON;
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', VID = path.join(DIR, 'Vídeos'), ROOT = path.join(VID, 'Resenha');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms)), sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const until = async (fn, ms = 20000) => { for (let t = 0; t < ms; t += 60) { const v = await fn(); if (v) return v; await sleep(60); } return null; };
fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(VID, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: path.join(DIR, 'srv'), RTC_PORT: '41168', RTC_IPS: '127.0.0.1' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const tree = () => (fs.existsSync(ROOT) ? fs.readdirSync(ROOT, { recursive: true }).map(String).filter(f => fs.statSync(path.join(ROOT, f)).isFile()).map(f => f.replace(/\//g, '\\')).sort() : []);
const file = (rel) => path.join(ROOT, ...rel.split('\\')), shaFile = (rel) => sha(fs.readFileSync(file(rel)));

// ---------- navegador com a ponte falsa, ou o app de verdade ----------
let p, browser, proc, token, space = 1e13, store; const shown = [], closed = []; // closed: os de antes de cada "fechar o app", com o arquivo ainda aberto
const watch = () => p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
async function bridge() { // a ponte do preload, com o clipstore.js de verdade do outro lado
  if (store) closed.push(store); store = createClipStore({ root: () => ROOT, index: () => path.join(DIR, 'app', 'clipes-arquivos.json'), freeBytes: async () => space, trash: async (f) => { fs.mkdirSync(path.join(DIR, 'lixeira'), { recursive: true }); fs.renameSync(f, path.join(DIR, 'lixeira', Date.now() + '-' + path.basename(f))); } });
  await store.sweep();
}
const mountBridge = () => p.evaluate(() => {
  const b64 = (u) => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(new Blob([u])); }), c = window.clipsCall;
  window.lcDesktop = { clipFiles: { begin: (o) => c('begin', o), write: async (id, u) => c('write', id, await b64(u)), finish: (id) => c('finish', id), abort: (id) => c('abort', id), stat: (l) => c('stat', l), rename: (id, t) => c('rename', id, t), remove: (id) => c('remove', id), show: (id) => c('show', id || null),
    read: async (id, o, n) => { const r = await c('read', id, o, n); return r == null ? null : Uint8Array.from(atob(r), x => x.charCodeAt(0)); } } };
});
const ready = async () => { await p.waitForSelector('#rail .rail-wrap', { timeout: 120000 }); await sleep(700); if (!APP) await mountBridge(); };
async function start() {
  if (APP) {
    const ad = path.join(DIR, 'app'); proc = spawn(APP, ['desktop', '--mute-audio', '--disable-audio-output', '--hidden', '--remote-debugging-port=9351', '--user-data-dir=' + ad + '/ud'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, LC_TEST_APPDATA: ad, LC_TEST_SERVER: BASE, LC_TEST_NO_UPDATE: '1', LC_TEST_VIDEOS: VID } });
    browser = null; for (let i = 0; i < 60 && !browser; i++) { await sleep(500); try { browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9351', defaultViewport: null }); } catch { } }
    p = await until(async () => (await browser.pages()).find(x => x.url().startsWith(BASE)), 30000); watch();
    if (!await p.evaluate(() => localStorage.lc_token)) { await p.evaluate((t) => { localStorage.lc_token = t; }, token); await p.reload(); }
  } else {
    if (!browser) { browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] }); p = await browser.newPage(); await p.setViewport({ width: 1280, height: 820 }); watch(); await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, token);
      await p.exposeFunction('clipsCall', async (m, ...a) => { if (m === 'show') { shown.push(a[0] && await store.pathOf(BASE, a[0])); return true; } if (m === 'write') a[1] = new Uint8Array(Buffer.from(a[1], 'base64')); const r = await store[m](BASE, ...a); return m === 'read' && r ? Buffer.from(r).toString('base64') : r; }); }
    await bridge(); await p.goto(BASE);
  }
  await ready();
}
const stop = async () => { if (APP) { try { await browser.disconnect(); } catch { } proc.kill(); await sleep(1200); } };
const shot = (n) => (process.env.SHOTS ? p.screenshot({ path: `${OUT}/${APP ? 'app-' : ''}${n}.png` }) : null);

// o que está no IndexedDB, com o SHA-256 do vídeo que ainda estiver lá
const recs = () => p.evaluate(async () => {
  const { listLocalClips } = await window.__lc.import('cliplocal.js'), hex = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))].map(x => x.toString(16).padStart(2, '0')).join('');
  return Promise.all((await listLocalClips()).map(async c => ({ id: c.id, title: c.title, size: c.size, blob: c.blob ? await hex(c.blob) : null, rel: c.file?.rel || null, sha: c.file?.sha, thumb: !!c.thumb, old: c.old?.length || 0 })));
});
const rec = async (t) => (await recs()).find(c => c.title === t);
// clipes guardados como o app de antes guardava: direto no IndexedDB, com o vídeo no registro. pad: MB a mais no arquivo
const seedOld = (list) => p.evaluate(async (list) => {
  const { makeThumb } = await window.__lc.import('cliplocal.js'), r = await new Promise((s, n) => { const q = indexedDB.open('resenha-clips', 1); q.onsuccess = () => s(q.result); q.onerror = () => n(q.error); q.onupgradeneeded = () => q.result.createObjectStore('clips', { keyPath: 'id' }).createIndex('created', 'created'); });
  const film = async (hue) => { const c = document.createElement('canvas'); c.width = 640; c.height = 360; const x = c.getContext('2d'); let n = 0;
    const t = setInterval(() => { x.fillStyle = `hsl(${hue},55%,38%)`; x.fillRect(0, 0, 640, 360); x.fillStyle = '#fff'; x.font = 'bold 90px sans-serif'; x.fillText(String(n++), 40, 120); }, 33);
    const m = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8' }), parts = []; m.ondataavailable = e => parts.push(e.data); m.start(); await new Promise(s => setTimeout(s, 1300));
    await new Promise(s => { m.onstop = s; m.stop(); }); clearInterval(t); return new Blob(parts, { type: 'video/webm' }); };
  const noise = new Uint8Array(1048576); for (let i = 0; i < 16; i++) crypto.getRandomValues(noise.subarray(i * 65536, (i + 1) * 65536));
  for (const [i, { pad = 0, raw, ...c }] of list.entries()) {
    const blob = raw ? new Blob([raw]) : new Blob([await film(i * 57), ...Array(pad).fill(noise)], { type: 'video/webm' }), thumb = raw ? null : await makeThumb(blob);
    await new Promise((s, n) => { const t = r.transaction('clips', 'readwrite'); t.objectStore('clips').put({ id: 'antigo' + i + c.title.length, created: Date.now() - 60000 + i, secs: 30, hasAudio: true, blob, size: blob.size, thumb, ...c }); t.oncomplete = s; t.onerror = n; });
  } r.close();
}, list);
const move = (retry) => p.evaluate(async (r) => { const m = await window.__lc.import('cliplocal.js'); await m.moveClips(r); return m.clipsMove(); }, !!retry);
const open = async () => { await p.evaluate(() => document.querySelector('#rail .clips-btn').click()); await p.waitForSelector('#clipspage .mc-empty, #clipspage .mc-card', { timeout: 8000 }); await sleep(500); };
const menuOf = async (title) => { await p.evaluate((t) => [...document.querySelectorAll('#clipspage .mc-card')].find(c => c.textContent.includes(t)).querySelector('.mc-more').click(), title); await sleep(250); return p.evaluate(() => [...document.querySelectorAll('.menu .it')].map(x => x.textContent)); };
const pickIt = (re) => p.evaluate((s) => [...document.querySelectorAll('.menu .it')].find(x => new RegExp(s).test(x.textContent)).click(), re);
const press = (label) => p.evaluate((l) => [...document.querySelectorAll('.modal .btn')].find(b => b.textContent.trim() === l).click(), label);
try {
  const A = await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' }); token = A.token; const g = await call(token, 'POST', '/guilds', { name: 'Turma' });
  await start();

  console.log('1) clipes que já estavam no app');
  await seedOld([{ title: 'Ace na B', game: 'VALORANT', who: 'beto' }, { title: 'Roubo: do barão?', game: 'League of Legends', who: 'ana' }, { title: 'Sem jogo', who: 'beto' }, { title: 'CON' }, { title: 'Pesado', game: 'VALORANT', who: 'ana', pad: 90 }]);
  const was = await recs(); ok(was.length === 5 && was.every(c => c.blob && !c.rel), 'cinco clipes no IndexedDB, como no app antigo');
  // fecha no meio da cópia do clipe pesado (o mais novo: é o primeiro da fila)
  p.evaluate(async () => { (await window.__lc.import('cliplocal.js')).moveClips(); }).catch(() => { });
  const part = await until(() => tree().find(f => f.endsWith('.parcial') && fs.statSync(file(f)).size > 4e6)); ok(!!part, 'cópia começou', part && fs.statSync(file(part)).size);
  if (APP) await stop(); await start(); const mid = await recs();
  ok(was.every(w => { const c = mid.find(x => x.id === w.id); return c && (c.blob === w.blob || (c.rel && shaFile(c.rel) === w.blob)); }) && mid.find(c => c.title === 'Pesado').blob, 'fechar no meio: nenhum clipe perdido, o que estava na metade continua no app'); ok(!tree().some(f => f.endsWith('.parcial')), 'a sobra do arquivo pela metade saiu na abertura', tree());
  const m1 = await move(), now = await recs(); ok(!m1.busy && m1.left === 0 && !m1.err, 'continua depois e passa todos', m1);
  ok(now.length === 5 && was.every(w => { const c = now.find(x => x.id === w.id); return !c.blob && c.sha === w.blob && shaFile(c.rel) === w.blob && c.size === w.size && c.thumb; }), 'cada arquivo é idêntico ao clipe (SHA-256) e o vídeo saiu do IndexedDB');
  eq(tree(), ['League of Legends\\Roubo- do barão.webm', 'Outros\\_CON.webm', 'Transmissão de beto\\Sem jogo.webm', 'VALORANT\\Ace na B.webm', 'VALORANT\\Pesado.webm'], 'uma pasta por jogo, com nomes que o Windows aceita');

  console.log('2) a página com os vídeos na pasta');
  await open(); const head = await p.evaluate(() => [document.querySelector('.cp-ht p').textContent, document.querySelector('.cp-folder')?.textContent, document.querySelector('.cp-note').hidden]); ok(/^Ficam no seu PC, em Vídeos\\Resenha\. Só sobem quando você compartilhar · 5 clipes/.test(head[0]) && head[1] === 'Abrir pasta' && head[2], 'cabeçalho com a pasta e o botão', head); await shot('1-pagina');
  await p.evaluate(() => [...document.querySelectorAll('.mc-card')].find(c => /Ace na B/.test(c.textContent)).querySelector('.mc-open').click()); await p.waitForSelector('.mc-video'); ok(await until(() => p.evaluate(() => { const v = document.querySelector('.mc-video'); return v?.videoWidth === 640 && v.currentTime > 0; }), 8000), 'assiste direto do arquivo'); await p.keyboard.press('Escape'); await sleep(400);
  let its = await menuOf('Ace na B'); ok(its.some(i => /^Mostrar na pasta/.test(i)) && !its.some(i => /^Baixar/.test(i)), 'menu: Mostrar na pasta no lugar de Baixar', its);
  if (!APP) { await pickIt('^Mostrar na pasta'); await sleep(300); await p.click('.cp-folder'); await sleep(300); ok(shown.length === 2 && shown[0].endsWith('Ace na B.webm') && !shown[1], 'mostra o arquivo; "Abrir pasta" abre a pasta', shown.map(x => x && path.basename(x))); } else { await p.keyboard.press('Escape'); await sleep(200); }
  await menuOf('Ace na B'); await pickIt('^Renomear'); await p.waitForSelector('.modal input'); await p.$eval('.modal input', (i) => { i.value = 'Ace 1/5'; i.dispatchEvent(new Event('input')); }); await press('Salvar'); ok(await until(() => tree().includes('VALORANT\\Ace 1-5.webm') && !tree().includes('VALORANT\\Ace na B.webm')), 'renomear muda o nome do arquivo'); await sleep(400); ok((await rec('Ace 1/5'))?.rel === 'VALORANT\\Ace 1-5.webm', 'e o registro acompanha');
  // compartilhar lê do arquivo
  const ace = was.find(c => c.title === 'Ace na B'), cid = await p.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0).id, g.id);
  await p.evaluate(async (id) => { const { listLocalClips } = await window.__lc.import('cliplocal.js'), { sendToServer } = await window.__lc.import('myclips.js'); sendToServer((await listLocalClips()).find(c => c.id === id)); }, ace.id); await p.waitForSelector('.share-row .btn', { timeout: 8000 }); await sleep(400); await p.evaluate(() => document.querySelector('.share-row .btn').click());
  const up = await until(async () => { const l = await call(token, 'GET', `/guilds/${g.id}/clips`); return l?.total ? l.clips[0] : null; }); ok(up?.title === 'Ace 1/5' && !!cid, 'compartilhar com o vídeo na pasta', up?.title); const got = up && Buffer.from(await (await fetch(BASE + up.url, { headers: { authorization: 'Bearer ' + token } })).arrayBuffer()); ok(got && sha(got) === ace.blob, 'chegou o mesmo vídeo');

  console.log('3) editar, clipe novo, excluir');
  const cut = await p.evaluate(async (id) => { const { getLocalClip, clipVideo, updateLocalClip, moveClips } = await window.__lc.import('cliplocal.js'), b = await clipVideo(await getLocalClip(id)), n = new Blob([b, new Uint8Array(1234)], { type: 'video/webm' }); await updateLocalClip(id, { blob: n, secs: 12, title: 'Ace 1/5' }); await moveClips(); await moveClips(); return n.size; }, ace.id);
  const ed = await rec('Ace 1/5'); ok(ed && !ed.blob && ed.size === cut && ed.old === 0 && fs.statSync(file(ed.rel)).size === cut && ed.rel === 'VALORANT\\Ace 1-5.webm' && tree().filter(f => f.includes('Ace')).length === 1, 'editar: o arquivo novo toma o lugar do antigo, com o mesmo nome', { ed, t: tree() });
  await p.evaluate(async (id) => { const { getLocalClip, clipVideo, addLocalClip } = await window.__lc.import('cliplocal.js'); await addLocalClip({ blob: await clipVideo(await getLocalClip(id)), title: 'Recém-gravado', game: 'VALORANT', who: 'ana', secs: 5, hasAudio: true }); }, ace.id);
  ok(await until(() => tree().includes('VALORANT\\Recém-gravado.webm')), 'clipe novo vai sozinho para a pasta'); ok(await until(async () => { const r = await rec('Recém-gravado'); return r && !r.blob && r.thumb; }), 'com a miniatura');
  await sleep(500); await menuOf('Recém-gravado'); await pickIt('^Excluir'); await p.waitForSelector('.modal'); ok(await p.evaluate(() => /Lixeira do Windows/.test(document.querySelector('.modal').textContent)), 'excluir avisa que vai para a Lixeira'); await press('Excluir'); ok(await until(async () => !tree().includes('VALORANT\\Recém-gravado.webm') && !(await rec('Recém-gravado'))), 'excluir tira da lista e da pasta');

  console.log('4) arquivo apagado ou mudado de lugar');
  const away = path.join(DIR, 'guardado.webm'); fs.renameSync(file('League of Legends\\Roubo- do barão.webm'), away); await p.evaluate(() => dispatchEvent(new Event('focus'))); ok(await until(() => p.evaluate(() => /O arquivo não está mais na pasta/.test(document.querySelector('.mc-card.lost')?.textContent || '')), 5000), 'o cartão avisa, sem quebrar a página'); await shot('2-sumiu');
  its = await menuOf('Roubo'); ok(its.length === 2 && /^Abrir pasta/.test(its[0]) && /^Tirar da lista/.test(its[1]), 'menu: abrir pasta ou tirar da lista', its); await p.keyboard.press('Escape'); await sleep(200);
  fs.renameSync(away, file('League of Legends\\Roubo- do barão.webm')); await p.evaluate(() => dispatchEvent(new Event('focus'))); ok(await until(() => p.evaluate(() => !document.querySelector('.mc-card.lost')), 5000), 'devolveu o arquivo: o clipe volta');
  fs.rmSync(file('League of Legends\\Roubo- do barão.webm')); await p.evaluate(() => dispatchEvent(new Event('focus'))); await until(() => p.evaluate(() => !!document.querySelector('.mc-card.lost'))); await p.evaluate(() => document.querySelector('.mc-card.lost .mc-lost .btn').click()); ok(await until(async () => !(await rec('Roubo: do barão?'))), 'Tirar da lista');

  console.log('5) o que não passa continua no app');
  await seedOld([{ title: 'Não é vídeo', raw: 'MZ qualquer coisa' }, { title: 'Este passa', game: 'VALORANT' }]); const m2 = await move(true), bad = await rec('Não é vídeo'); ok(m2.left === 1 && m2.err && bad.blob && !bad.rel && (await rec('Este passa')).rel === 'VALORANT\\Este passa.webm', 'um clipe com problema não trava os outros', m2);
  await sleep(400); ok(await p.evaluate(() => { const n = document.querySelector('.cp-note'); return !n.hidden && /1 clipe continua guardado no app/.test(n.textContent) && /Tentar de novo/.test(n.textContent); }), 'a página explica'); await shot('3-aviso');
  if (!APP) {
    await p.evaluate(async (id) => { const m = await window.__lc.import('cliplocal.js'); await m.deleteLocalClip(id); }, bad.id); space = 1000; await seedOld([{ title: 'Disco cheio', game: 'VALORANT' }]); const m3 = await move(true), full = await rec('Disco cheio'); ok(m3.err?.why === 'espaco' && full.blob && !full.rel, 'disco cheio: fica no app', m3); await sleep(300); ok(await p.evaluate(() => /Falta espaço no disco: 1 clipe/.test(document.querySelector('.cp-note').textContent)), 'com aviso');
    space = 1e13; await p.evaluate(() => document.querySelector('.cp-note .btn').click()); ok(await until(async () => (await rec('Disco cheio')).rel), 'liberou espaço: "Tentar de novo" passa'); await sleep(300); ok(await p.evaluate(() => document.querySelector('.cp-note').hidden), 'e o aviso some');
    // sem a ponte (navegador, celular, app antigo): como sempre foi
    await p.evaluate(() => { window.lcDesktop = undefined; document.querySelector('#clipspage .close').click(); }); await sleep(400); await p.evaluate(async () => { const { addLocalClip } = await window.__lc.import('cliplocal.js'); await addLocalClip({ blob: new Blob([new Uint8Array(5000)]), title: 'Sem pasta', secs: 5, hasAudio: true }); }); const n0 = tree().length; await move(); ok((await rec('Sem pasta')).blob && tree().length === n0, 'sem a ponte o vídeo fica no IndexedDB');
    await open(); ok(await p.evaluate(() => !document.querySelector('.cp-folder') && /^Ficam neste aparelho/.test(document.querySelector('.cp-ht p').textContent)), 'e a página não fala da pasta'); its = await menuOf('Sem pasta'); ok(its.some(i => /^Baixar/.test(i)), 'com Baixar no menu');
  }
} catch (e) { console.log('  ERRO', e); fails++; }
function eq(a, b, m) { ok(JSON.stringify(a) === JSON.stringify(b), m, JSON.stringify(a) === JSON.stringify(b) ? undefined : a); }
if (APP) await stop(); else await browser?.close(); srv.kill(); await sleep(600); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5 }); } catch { }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
