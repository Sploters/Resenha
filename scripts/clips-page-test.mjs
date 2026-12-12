// Página "Seus clipes" (public/myclips.js): atalho na barra, estado vazio, mais recentes, seções por jogo, selo NOVO até
// abrir, favoritos, busca, compartilhar com o canal já escolhido, Esc e voltar; no celular cabe na tela.
// Uso: node scripts/clips-page-test.mjs   (BROWSER=caminho do Chrome/Edge; SHOTS=1 grava as telas)
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3287, BASE = `http://localhost:${PORT}`, DIR = './.testdata-clipspage', OUT = '.testshots/clipspage';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DIR, RTC_PORT: '41167', RTC_IPS: '127.0.0.1' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => { const r = await call('', 'POST', '/register', { username: name, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
const shot = (p, n) => (process.env.SHOTS ? p.screenshot({ path: `${OUT}/${n}.png` }) : null);
async function page(tok, vp) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport(vp);
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap', { timeout: 120000 }); await sleep(600);
  return p;
}
// clipes de mentira: um WebM curto gravado de um canvas, guardado pelo mesmo caminho do clipe de verdade
const seed = (p, list) => p.evaluate(async (list) => {
  const { addLocalClip } = await window.__lc.import('cliplocal.js');
  const rec = async (hue) => { const c = document.createElement('canvas'); c.width = 640; c.height = 360; const x = c.getContext('2d'); let n = 0;
    const t = setInterval(() => { x.fillStyle = `hsl(${hue},55%,38%)`; x.fillRect(0, 0, 640, 360); x.fillStyle = '#fff'; x.font = 'bold 90px sans-serif'; x.fillText(String(n++), 40, 120); }, 33);
    const r = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8' }), parts = []; r.ondataavailable = e => parts.push(e.data); r.start(); await new Promise(s => setTimeout(s, 1300));
    await new Promise(s => { r.onstop = s; r.stop(); }); clearInterval(t); return new Blob(parts, { type: 'video/webm' }); };
  for (const [i, c] of list.entries()) { await addLocalClip({ blob: await rec(i * 57), secs: 30, hasAudio: true, ...c }); await new Promise(s => setTimeout(s, 30)); }
}, list);
const st = (p) => p.evaluate(() => { const r = document.getElementById('clipspage'); if (!r) return null; const t = (s) => [...r.querySelectorAll(s)].map(e => e.textContent.trim());
  return { head: t('.cp-ht p')[0], recent: t('.mc-recent .mc-info b'), groups: t('.mc-group h4'), cards: r.querySelectorAll('.mc-group .mc-card').length, news: r.querySelectorAll('.mc-group .mc-new').length, navs: [...r.querySelectorAll('.cp-it')].map(b => b.title), active: r.querySelector('.cp-it.active')?.title, text: r.textContent, over: r.scrollWidth > innerWidth }; });
const open = async (p) => { await p.click('#rail .clips-btn'); await p.waitForSelector('#clipspage .mc-empty, #clipspage .mc-card', { timeout: 8000 }); await sleep(250); };
const gone = (p) => p.waitForFunction(() => !document.getElementById('clipspage'), { timeout: 4000 }).then(() => true, () => false);
try {
  const A = await reg('ana'), B = await reg('beto');
  const g = await call(A.tok, 'POST', '/guilds', { name: 'Turma' }); const code = (await call(A.tok, 'POST', `/guilds/${g.id}/invites`)).code; await call(B.tok, 'POST', '/invites/' + code);
  const p = await page(A.tok, { width: 1280, height: 820 });
  await open(p); let s = await st(p);
  ok(/Nenhum clipe/.test(s.text) && /F8/.test(s.text), 'vazia: explica como gravar, com o atalho'); ok(!/autom[áa]tic/i.test(s.text), 'sem convite para clipes automáticos'); await shot(p, '1-vazia');
  await p.keyboard.press('Escape'); ok(await gone(p), 'Esc fecha a página');
  await seed(p, [{ title: 'Antigo do Beto', who: 'beto', streamerId: B.id }, { title: 'Sem dono' }, { title: 'Ace na B', game: 'VALORANT', who: 'beto', streamerId: B.id }, { title: 'Pentakill', game: 'League of Legends', who: 'ana', streamerId: A.id }, { title: 'Roubo do barão', game: 'League of Legends', who: 'beto', streamerId: B.id, hasAudio: false }]);
  await sleep(1500); await open(p); s = await st(p);
  ok(/^Ficam neste aparelho\. Só sobem quando você compartilhar · 5 clipes · /.test(s.head), 'frase, quantidade e espaço usado', s.head);
  ok(JSON.stringify(s.recent) === JSON.stringify(['Roubo do barão', 'Pentakill', 'Ace na B']), 'os 3 mais recentes em destaque', s.recent);
  ok(JSON.stringify(s.groups) === JSON.stringify(['League of Legends', 'VALORANT', 'Outros', 'Transmissão de beto']), 'uma seção por jogo, por pessoa e "Outros"', s.groups);
  ok(s.cards === 5 && s.news === 5, 'clipes novos com o selo NOVO', { c: s.cards, n: s.news }); ok(s.navs.length === 6 && s.active === 'Início' && !s.navs.includes('Todos os clipes'), 'barra: início, favoritos e um por grupo', s.navs);
  const pink = await p.evaluate(() => { const c = getComputedStyle(document.querySelector('.mc-new')); return [c.color, c.backgroundColor]; }); ok(pink[0] === 'rgb(0, 0, 0)' && pink[1] === 'rgb(255, 46, 136)', 'selo rosa com texto preto', pink);
  await p.hover('.mc-recent .mc-card'); await sleep(250); await shot(p, '2-inicio');
  const btn = await p.evaluate(() => { const b = document.querySelector('.mc-recent .mc-hover .btn'), c = getComputedStyle(b); return [b.textContent, c.backgroundColor, c.color, c.borderTopWidth, getComputedStyle(b.parentElement).opacity]; });
  ok(btn[0] === 'Compartilhar' && btn[1] === 'rgb(255, 228, 0)' && btn[2] === 'rgb(0, 0, 0)' && btn[3] === '2px' && btn[4] === '1', 'com o mouse em cima: Compartilhar amarelo com borda preta', btn);
  // assistir tira o NOVO (o botão do cartão fica embaixo da camada do mouse)
  await p.evaluate(() => document.querySelector('.mc-recent .mc-card .mc-open').click()); await p.waitForSelector('.mc-video', { timeout: 4000 }); await sleep(700);
  ok(await p.evaluate(() => { const v = document.querySelector('.mc-video'); return v.videoWidth === 640 && v.currentTime > 0; }), 'clicar assiste o clipe'); await shot(p, '3-assistir');
  await p.keyboard.press('Escape'); await sleep(350); s = await st(p); ok(s && s.news === 4, 'Esc fecha só o vídeo, e o NOVO sai de quem foi aberto', s?.news);
  // favoritar pelo menu ⋯ e a aba de favoritos
  await p.evaluate(() => document.querySelector('.mc-recent .mc-more').click()); await sleep(200); const its = await p.evaluate(() => [...document.querySelectorAll('.menu .it')].map(x => x.textContent));
  ok(['Assistir', 'Compartilhar', 'Editar', 'Favoritar', 'Renomear', 'Baixar', 'Excluir'].every(x => its.some(i => i.startsWith(x))), 'menu ⋯ com as ações', its);
  await p.evaluate(() => [...document.querySelectorAll('.menu .it')].find(x => /^Favoritar/.test(x.textContent)).click()); await sleep(400);
  await p.click('#clipspage .cp-it[title="Favoritos"]'); s = await st(p); ok(s.cards === 1 && s.active === 'Favoritos' && /Roubo do barão/.test(s.text), 'aba Favoritos', s.cards);
  await p.click('#clipspage .cp-it[title^="League"]'); s = await st(p); ok(s.cards === 2 && s.groups[0] === 'League of Legends', 'ícone do jogo filtra', s.groups); await shot(p, '4-jogo');
  await p.click('#clipspage .cp-it[title="Início"]'); s = await st(p); ok(s.cards === 5, 'o Início mostra todos os clipes');
  // grupo com mais de 8: o Início corta e "Ver todos" (ou o botão do grupo) mostra o resto; nenhum clipe some da página
  const extra = await p.evaluate(async () => { const L = await window.__lc.import('cliplocal.js'), ids = []; for (let i = 0; i < 9; i++) ids.push(await L.addLocalClip({ blob: new Blob([new Uint8Array(64)], { type: 'video/webm' }), secs: 5, title: 'Avulso ' + i })); return ids; });
  await sleep(700); s = await st(p); ok(s.cards === 12, 'Início: até 8 por grupo', s.cards);
  await p.evaluate(() => [...document.querySelectorAll('#clipspage .mc-gh .btn')].find(b => b.textContent === 'Ver todos').click()); s = await st(p); ok(s.cards === 10 && s.groups[0] === 'Outros' && /Sem dono/.test(s.text), '"Ver todos" mostra o grupo inteiro', [s.cards, s.groups]);
  await p.evaluate(async (ids) => { const L = await window.__lc.import('cliplocal.js'); for (const id of ids) await L.deleteLocalClip(id); }, extra); await sleep(500); await p.click('#clipspage .cp-it[title="Início"]');
  await p.type('#clipspage .mc-q', 'valo'); s = await st(p); ok(s.cards === 1 && /Ace na B/.test(s.text), 'busca por jogo', s.cards);
  // Compartilhar sem canal: pergunta o canal; Esc fecha só a janela
  await p.evaluate(() => document.querySelector('#clipspage .mc-card .mc-hover .btn').click()); await p.waitForSelector('.share-box .qpick', { timeout: 4000 }); await sleep(400); await shot(p, '4b-canal-e-qualidade'); await p.keyboard.press('Escape'); await sleep(350);
  ok(!!(await st(p)), 'cancelar a escolha do canal mantém a página'); await p.evaluate(() => history.back()); ok(await gone(p), 'voltar do navegador fecha a página');
  // + → Compartilhar um clipe: já leva o canal
  const cid = await p.evaluate((gid) => { const c = window.__lc.S.guilds.get(gid).channels.find(x => x.type === 0); window.__lc.go(gid, c.id); return c.id; }, g.id); await p.waitForSelector('#composer textarea'); await sleep(500);
  await p.evaluate(() => document.querySelector('#composer > button.ibtn')?.click()); await sleep(300); await p.evaluate(() => [...document.querySelectorAll('.menu .it')].find(x => /Compartilhar um clipe/.test(x.textContent)).click());
  await p.waitForSelector('#clipspage.pick .mc-card', { timeout: 8000 }); s = await st(p); ok(/Escolha um clipe para enviar em #/.test(s.text), 'pelo + o canal já vem escolhido'); await shot(p, '5-canal');
  await p.evaluate(() => [...document.querySelectorAll('.mc-recent .mc-card')].find(c => /Pentakill/.test(c.textContent)).querySelector('.mc-hover .btn').click());
  await p.waitForFunction(() => /já é leve/.test(document.querySelector('.modal .qpick')?.textContent || ''), { timeout: 5000 }).catch(() => { }); ok(await p.evaluate(() => /já é leve/.test(document.querySelector('.modal .qpick')?.textContent || '')), 'clipe que já é leve: avisa, sem pergunta'); await p.evaluate(() => [...document.querySelectorAll('.modal .mf .btn')].find(b => b.textContent === 'Compartilhar').click());
  let l = null; for (let i = 0; i < 30 && !l?.total; i++) { await sleep(400); l = await call(A.tok, 'GET', `/guilds/${g.id}/clips`); }
  ok(l?.total === 1 && l.clips[0].title === 'Pentakill' && l.clips[0].channel_id === cid, 'compartilhar posta no canal escolhido', l?.clips?.[0]?.title); ok(await gone(p), 'e a página fecha');
  await p.evaluate(() => window.__lc.openSettings('clips')); await sleep(900); await p.evaluate(() => [...document.querySelectorAll('#settings .btn')].find(b => /Ver meus clipes/.test(b.textContent)).click()); await p.waitForSelector('#clipspage .mc-card');
  ok(await p.evaluate(() => !document.getElementById('settings')), 'pelas Configurações: a página entra no lugar'); await p.keyboard.press('Escape'); ok(await gone(p), 'Esc fecha');
  // clipe pesado: as duas opções, com "Mais leve" marcado, e o cartão do envio por cima de tudo
  await p.evaluate(async () => { const { addLocalClip, listLocalClips } = await window.__lc.import('cliplocal.js'), b = (await listLocalClips())[0].blob; await addLocalClip({ blob: new Blob([b, new Uint8Array(30 * 1048576)], { type: 'video/webm' }), secs: 5, title: 'Pesado', game: 'VALORANT', who: 'ana', hasAudio: true }); });
  await open(p); await p.evaluate(() => [...document.querySelectorAll('.mc-recent .mc-card')].find(c => /Pesado/.test(c.textContent)).querySelector('.mc-hover .btn').click()); await p.waitForSelector('.qp-o', { timeout: 5000 });
  const qs = await p.evaluate(() => [...document.querySelectorAll('.qp-o')].map(o => [o.textContent, o.querySelector('input').checked])); ok(qs.length === 2 && /^Mais leveRecomendado · cerca de [\d,]+ [KM]B$/.test(qs[0][0]) && qs[0][1] && /^Original3[01],\d MB$/.test(qs[1][0]) && !qs[1][1], 'escolha entre Mais leve (padrão, com o tamanho previsto) e Original', qs); await shot(p, '9-qualidade');
  await p.evaluate(() => [...document.querySelectorAll('.share-row .btn')][0].click()); await p.waitForSelector('#sendbox', { timeout: 5000 }); await shot(p, '10-enviando'); await p.waitForFunction(() => !document.getElementById('sendbox'), { timeout: 60000 }); await p.keyboard.press('Escape'); ok(await gone(p), 'a página continua aberta depois de enviar e fecha no Esc');
  if (process.env.SHOTS) { await open(p); await p.evaluate(() => { document.documentElement.dataset.theme = 'light'; }); await sleep(300); await shot(p, '6-claro'); }
  // celular
  const m = await page(A.tok, { width: 390, height: 844, isMobile: true, hasTouch: true }); await seed(m, [{ title: 'Um título bem comprido para ver se corta certo no cartão do celular', game: 'VALORANT', who: 'beto', streamerId: B.id }, { title: 'Dois', game: 'League of Legends', who: 'ana', streamerId: A.id }]);
  await m.evaluate(() => document.querySelector('#rail .clips-btn').click()); await m.waitForSelector('#clipspage .mc-card'); await sleep(900); s = await st(m); ok(s && !s.over && s.cards === 2, 'celular: cabe na largura', { over: s?.over }); await shot(m, '7-celular');
  if (process.env.SHOTS) { await m.evaluate(() => document.querySelector('#clipspage .close').click()); await sleep(500); await m.evaluate(() => document.querySelector('#mnav [data-tab=servers]').click()); await sleep(700); await shot(m, '8-celular-barra'); }
} catch (e) { console.log('  ERRO', e); fails++; }
await browser.close(); srv.kill(); await sleep(400); try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
