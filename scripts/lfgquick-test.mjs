// Anúncio de LFG em dois toques (I15): o formulário abre com o jogo aberto no PC, a sala atual e "faltam N" pelo limite da
// sala; na frente só Jogo/Modo/Vagas/Quando/Recado, o resto em "Mais opções" (que lembra a última escolha por jogo).
// "Faltam pessoas" publica direto (saiu do clique direito na sala a pedido do dono; a função continua). O jogo aberto e quem está na sala são simulados na página.
// Uso: node scripts/lfgquick-test.mjs
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3304, BASE = `http://localhost:${PORT}`, DATA = './.testdata-lfgquick';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA); fs.mkdirSync(DATA, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC: '0' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().catch(() => ({})));
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const A = await call('', 'POST', '/register', { username: 'alice', password: 'Teste.senha-123' }); await call(A.token, 'PATCH', '/me', {});
  const g = await call(A.token, 'POST', '/guilds', { name: 'Turma' });
  const vc = await call(A.token, 'POST', `/guilds/${g.id}/channels`, { name: 'Ranked', type: 2 });
  await call(A.token, 'PATCH', `/channels/${vc.id}`, { user_limit: 5 });
  const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 900 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, A.token);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap');
  // jogo aberto no PC + 2 pessoas na sala (simulado)
  await p.evaluate((cid) => { const S = window.__lc.S; S.activities.set('t1', { user_id: S.me.id, platform: 'pc', game: { title: 'VALORANT' }, since: Date.now() }); S.voice.set('x1', { user_id: 'x1', channel_id: cid }); S.voice.set('x2', { user_id: 'x2', channel_id: cid }); }, vc.id);
  await p.evaluate(() => window.__lc.go('@me', 'lfg')); await sleep(1000);
  await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Criar anúncio').click()); await sleep(800);
  const form = await p.evaluate(() => { const m = document.querySelector('.lfgform'); return { game: m.querySelector('.lchip.on')?.textContent, labels: [...m.querySelectorAll('label.f')].map(l => l.childNodes[0]?.textContent), sum: m.querySelector('.lfgmore-sum')?.textContent }; });
  ok(/valorant/i.test(form.game || ''), 'jogo aberto no PC já escolhido', form.game);
  ok(!form.labels.includes('Elo mínimo') && !form.labels.includes('Plataforma') && form.labels.includes('Vagas') && form.labels.includes('Recado (opcional)'), 'na frente só o essencial', form.labels);
  ok(/mic obrigatório/.test(form.sum || ''), 'resumo das opções recolhidas', form.sum);
  await p.evaluate(() => document.querySelector('.lfgmore').click()); await sleep(300);
  const more = await p.$$eval('.lfgform label.f', ls => ls.map(l => l.childNodes[0]?.textContent));
  ok(more.includes('Plataforma') && more.includes('Quem entra'), '"Mais opções" mostra o resto', more);
  // muda "Quem entra" para entrada direta e publica: fica lembrado para o Valorant
  await p.evaluate(() => { const s = [...document.querySelectorAll('.lfgform label.f')].find(l => l.textContent.startsWith('Quem entra')).querySelector('select'); s.value = 'open'; s.dispatchEvent(new Event('change')); });
  await p.evaluate(() => [...document.querySelectorAll('.modal button')].find(b => b.textContent === 'Publicar').click()); await sleep(1000);
  const posts = await call(A.token, 'GET', '/lfg/posts');
  const list = posts.posts || posts;
  ok(Array.isArray(list) && list[0]?.join_mode === 'open', 'anúncio publicado com entrada direta', list?.[0]?.join_mode);
  await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Criar anúncio').click()); await sleep(800);
  ok(/entrada direta/.test(await p.$eval('.lfgmore-sum', e => e.textContent)), 'próximo anúncio do mesmo jogo lembra "entrada direta"');
  await p.keyboard.press('Escape'); await sleep(300);
  // clique direito na sala: "Faltam pessoas" saiu do menu (pedido do dono); a publicação direta continua
  await p.evaluate((gid) => window.__lc.go(gid), g.id); await sleep(800);
  const el = await p.evaluateHandle((cid) => [...document.querySelectorAll('.ch')].find(e => e.textContent.includes('Ranked')), vc.id);
  if (el.asElement()) await el.asElement().click({ button: 'right' }); else console.log('  (sem elemento da sala)');
  await sleep(300);
  ok(await p.$$eval('.menu .it', els => els.length > 0 && !els.some(e => e.textContent.startsWith('Faltam pessoas'))), 'menu da sala sem "Faltam pessoas"');
  await p.keyboard.press('Escape'); await sleep(200);
  await p.evaluate(async (cid) => (await window.__lc.import('lfg.js')).quickPost(cid), vc.id); await sleep(1200);
  const l2 = (await call(A.token, 'GET', '/lfg/posts')); const all = l2.posts || l2;
  const q = all.find(x => x.channel?.id === vc.id && !x.closed);
  ok(q && q.slots === 3 && q.join_mode === 'open', 'publicou direto: sala Ranked, faltam 3 (5 − 2), com a última escolha', q && { slots: q.slots, join: q.join_mode, ch: q.channel?.name });
  ok(await p.evaluate(() => /Anúncio publicado/.test(document.getElementById('toast')?.textContent || '')), 'aviso "Anúncio publicado · Editar"');
} finally { await browser.close(); srv.kill(); rmRetry(DATA); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
