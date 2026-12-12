// Vídeo "mais leve" no post do fórum e no canal de galeria (public/videopost.js), como no chat: compacta antes de subir,
// mostra o antes e o depois, dá para mandar o original, cancelar no meio (com o mouse de verdade), e vai o original quando
// não dá para compactar. Na galeria, "Postar" espera o que ainda está subindo.
// Uso: node scripts/video-post-test.mjs   (BROWSER=caminho do Chrome/Edge; precisa do ffmpeg; SHOTS=1 grava as telas)
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
const PORT = 3291, BASE = `http://localhost:${PORT}`, DATA = './.testdata-videopost', OUT = '.testshots/videopost';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms)), sha = (b) => crypto.createHash('sha1').update(b).digest('hex');
rmRetry(DATA); fs.mkdirSync(DATA + '/in', { recursive: true }); if (process.env.SHOTS) fs.mkdirSync(OUT, { recursive: true });
const film = (name, secs, bps) => { execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', secs, '-c:v', 'libx264', '-b:v', bps, '-minrate', bps, '-maxrate', bps, '-bufsize', '2M', '-x264-params', 'nal-hrd=cbr', '-c:a', 'aac', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${DATA}/in/${name}`].map(String), { windowsHide: true }); return fs.readFileSync(`${DATA}/in/${name}`); };
const big = film('lance.mp4', 5, '14M'), over = film('longo.mp4', 14, '8M'), tiny = film('curto.mp4', 2, '1M'); const bad = Buffer.concat([Buffer.from('isto não é um vídeo '), crypto.randomBytes(2e6)]); fs.writeFileSync(DATA + '/in/quebrado.mp4', bad);
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC: '0', MAX_UPLOAD_MB: '12' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const get = async (u) => Buffer.from(await (await fetch(BASE + u)).arrayBuffer());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const a = await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' }), g = await call(a.token, 'POST', '/guilds', { name: 'Vídeos' });
  const gal = await call(a.token, 'POST', `/guilds/${g.id}/channels`, { name: 'fotos', type: 16 }), forum = await call(a.token, 'POST', `/guilds/${g.id}/channels`, { name: 'ideias', type: 15 });
  const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 860 }); p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, a.token); await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); await sleep(800);
  const shot = (n) => (process.env.SHOTS ? p.screenshot({ path: `${OUT}/${n}.png` }) : null);
  const go = async (id) => { await p.evaluate((g, c) => window.__lc.go(g, c), g.id, id); await sleep(700); };
  // a prévia na janela: nome/tamanhos, etapa e botões de cada anexo
  const items = (sel) => p.evaluate((s) => [...document.querySelectorAll(s + ' .pf-it')].map(i => ({ up: i.querySelector('.up-st')?.textContent || null, q: i.querySelector('.pv-q')?.textContent || '', off: !!i.querySelector('.pv-q .btn')?.disabled })), sel);
  const done = async (sel, n = 1) => { let l; for (let i = 0; i < 500; i++) { l = await items(sel); if (l.length === n && l.every(x => !x.up)) break; await sleep(120); } return l; };
  const seen = (sel, re) => p.waitForFunction((s, r) => new RegExp(r).test(document.querySelector(s + ' .up-st')?.textContent || ''), { timeout: 30000, polling: 10 }, sel, re).then(() => true, () => false);
  // clique de gente: aperta, segura um pouco e solta (um botão recriado no meio não recebe o clique)
  const press = async (sel) => { const b = await p.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }); await p.mouse.move(b.x, b.y); await p.mouse.down(); await sleep(130); await p.mouse.up(); };
  const btn = (re) => p.evaluate((re) => { const b = [...document.querySelectorAll('.modal .btn')].find(x => new RegExp(re).test(x.textContent)); b?.click(); return !!b; }, re);

  for (const w of [{ name: 'fórum', id: forum.id, sel: '.fo-thumbs', x: '.fo-thumb .ibtn', inp: '.fo-attrow input[type=file]', open: () => p.evaluate(() => [...document.querySelectorAll('button')].find(b => /Criar post/.test(b.textContent)).click()) },
    { name: 'galeria', id: gal.id, sel: '.gal-prev', x: '.gal-pv .x', inp: '.gal-new input[type=file]', open: () => p.evaluate(() => [...document.querySelectorAll('button')].find(b => /^Postar/.test(b.textContent.trim())).click()) }]) {
    console.log(w.name); await go(w.id); await w.open(); await p.waitForSelector(w.inp); const put = async (...f) => (await p.$(w.inp)).uploadFile(...f.map(x => `${DATA}/in/${x}`));
    await put('lance.mp4'); ok(await seen(w.sel, 'Comprimindo… [1-9]'), 'mostra "Comprimindo… N%"'); await shot(w.name + '-1-comprimindo');
    await press(w.x); await sleep(900); ok(!(await items(w.sel)).length, 'o X cancela no meio da compressão (clique de mouse)');
    await put('lance.mp4'); let l = await done(w.sel); ok(/\(era 8[.,]\d MB\)Usar original \(8[.,]\d MB\)/.test(l[0]?.q || ''), 'mais leve por padrão, com o antes e o depois', l); await shot(w.name + '-2-pronto');
    ok(await btn('^Usar original'), 'botão do original'); l = await done(w.sel); ok(/original.*Mais leve/.test(l[0]?.q || ''), 'trocou para o original', l); ok(await btn('^Mais leve$'), 'e volta ao mais leve'); await done(w.sel);
    await put('longo.mp4', 'curto.mp4', 'quebrado.mp4'); await sleep(50);
    if (w.name === 'galeria') { await p.type('.gal-new textarea', 'Melhores lances'); await btn('^Postar$'); await sleep(200); ok(await p.evaluate(() => /Posta assim que/.test(document.querySelector('.gal-new').textContent)), '"Postar" espera o que está subindo'); }
    else { l = await done(w.sel, 4); ok(l.length === 4 && /era 1[34][.,]\d MB/.test(l[1].q) && l[1].off && !l[2].q && /original/.test(l[3].q), 'acima do limite: compactado e sem a opção do original; curto e o que não compacta vão como estão', l); await shot(w.name + '-3-quatro');
      await p.type('.fo-in-title', 'Melhores lances'); await btn('^Postar$'); }
    let at = null; for (let i = 0; i < 400 && !at; i++) { await sleep(150); at = w.name === 'galeria' ? (await call(a.token, 'GET', `/channels/${gal.id}/messages?limit=5`)).find?.(m => m.attachments?.length)?.attachments : (await call(a.token, 'GET', `/forums/${forum.id}/posts`)).posts?.[0]?.attachments; }
    ok(at?.length === 4 && at.every(x => /^video\//.test(x.type)), 'postou os quatro vídeos', at?.map(x => [x.name, x.size]));
    if (at?.length === 4) { const b = await Promise.all(at.map(x => get(x.url))); ok(b[0].length < big.length * 0.75 && b[1].length < over.length && b[1].length <= 12 * 1048576 && b[0].length === at[0].size, 'os pesados chegaram mais leves', b.map(x => x.length)); ok(sha(b[2]) === sha(tiny) && sha(b[3]) === sha(bad), 'o curto e o que não compacta chegaram iguais ao original');
      fs.writeFileSync(DATA + '/r.mp4', b[0]); const st = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width:format=duration', '-of', 'json', DATA + '/r.mp4'], { windowsHide: true })); ok(st.streams.length === 2 && Math.abs(st.format.duration - 5) < 0.5, 'toca com imagem e som', st.streams.map(s => s.codec_type)); }
    ok(await p.waitForFunction(() => !document.querySelector('.modal'), { timeout: 5000 }).then(() => true, () => false), 'a janela fecha');
  }
  // fechar a janela no meio: para tudo e não posta nada
  console.log('cancelar'); const n0 = (await call(a.token, 'GET', `/channels/${gal.id}/messages?limit=50`)).length; await p.evaluate(() => [...document.querySelectorAll('button')].find(b => /^Postar/.test(b.textContent.trim())).click()); await p.waitForSelector('.gal-new input[type=file]'); await (await p.$('.gal-new input[type=file]')).uploadFile(DATA + '/in/lance.mp4'); await seen('.gal-prev', 'Comprimindo'); await btn('^Postar$'); await sleep(150); await btn('^Cancelar$'); await sleep(2500);
  ok(await p.evaluate(() => !document.querySelector('.modal')) && (await call(a.token, 'GET', `/channels/${gal.id}/messages?limit=50`)).length === n0, 'Cancelar depois de "Postar": não posta');
  // sem compressão no aparelho: o original, sem a opção
  await p.evaluate(() => { delete window.VideoEncoder; [...document.querySelectorAll('button')].find(b => /^Postar/.test(b.textContent.trim())).click(); }); await p.waitForSelector('.gal-new input[type=file]'); await (await p.$('.gal-new input[type=file]')).uploadFile(DATA + '/in/lance.mp4'); const s = await done('.gal-prev'); ok(s.length === 1 && !s[0].q, 'aparelho que não compacta: sem a opção', s); await btn('^Postar$');
  let m = null; for (let i = 0; i < 60; i++) { await sleep(150); m = (await call(a.token, 'GET', `/channels/${gal.id}/messages?limit=50`)); if (m.length > n0) break; } const z = [...m].sort((x, y) => y.created_at - x.created_at)[0].attachments[0]; ok(m.length === n0 + 1 && sha(await get(z.url)) === sha(big), 'e vai o original');
  // no chat, o mesmo clique de mouse no X
  await p.reload(); await p.waitForSelector('#rail .rail-wrap'); await sleep(800); const tx = await p.evaluate((g) => window.__lc.S.guilds.get(g).channels.find(c => c.type === 0).id, g.id); await go(tx); await (await p.$('#composer input[type=file]') || await p.$('input[type=file]')).uploadFile(DATA + '/in/lance.mp4');
  ok(await seen('#attach-prev', 'Comprimindo… [1-9]'), 'chat: comprimindo'); await press('#attach-prev .x'); await sleep(900); ok(await p.evaluate(() => !document.querySelector('#attach-prev .prev-item') && !window.__lc.S.pending.length), 'chat: o X cancela no meio (clique de mouse)');
} catch (e) { console.log('  ERRO', e); fails++; } finally { await browser.close(); srv.kill(); await sleep(400); rmRetry(DATA); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
