// Modo demonstração (/demo) e Configurações → Desempenho (Edge headless, servidor local com a interface empacotada como
// na produção). Confere: abre sem conta com servidores, pessoas e conversas de mentira; mandar mensagem aparece só na
// tela; chamada de voz avisa; nada vai para o servidor (sem WebSocket, sem pedido à API); e a conta de verdade aberta no
// mesmo navegador fica intacta. Uso: node scripts/demo-test.mjs   (SHOT=arquivo.png salva uma imagem)
import { rmRetry } from './rmretry.mjs';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';
const PORT = 3791, BASE = `http://localhost:${PORT}`, DATA = '.testdata-demo-test';
const EXE = process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA);
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA }, stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage(); await page.setViewport({ width: 1400, height: 900 });
  const errors = [], net = []; page.on('pageerror', e => errors.push(e.message));
  // a conta "de verdade" deste navegador
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { localStorage.setItem('lc_token', 'CONTA-REAL'); localStorage.setItem('lc_prefs', '{"real":1}'); });
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/') || u.pathname.startsWith('/gateway')) net.push(r.method() + ' ' + u.pathname); });
  await page.goto(BASE + '/demo', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#rail .rail-wrap', { timeout: 20000 }); await sleep(1500);
  ok(await page.evaluate(() => !!document.querySelector('#demo-badge') && /Modo demonstração/i.test(document.querySelector('#demo-badge').textContent)), 'abre sem conta, com o selo "Modo demonstração"');
  const st = await page.evaluate(() => ({ guilds: [...window.__lc.S.guilds.values()].map(g => g.name), friends: [...window.__lc.S.rels.values()].filter(r => r.type === 1).length, acts: window.__lc.S.activities.size, voice: window.__lc.S.voice.size }));
  ok(st.guilds.includes('Resenha da Firma') && st.guilds.includes('Noite do CS'), 'servidores de mentira', st.guilds);
  ok(st.friends >= 5 && st.acts >= 2 && st.voice >= 3, 'amigos, jogos e gente em chamada', st);
  const g = await page.evaluate(() => { const g = [...window.__lc.S.guilds.values()].find(x => x.name === 'Resenha da Firma'); return { gid: g.id, cid: g.channels.find(c => c.type === 0 && c.name === 'geral').id }; });
  await page.evaluate((g) => window.__lc.go(g.gid, g.cid), g); await sleep(1200);
  ok(await page.evaluate(() => /quem perder paga a pizza/.test(document.querySelector('#messages')?.textContent || document.body.innerText)), 'conversa do canal aparece');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  // mandar mensagem: aparece só nesta tela
  await page.evaluate(() => { const t = document.querySelector('#composer textarea, #msg-input, .composer textarea, [contenteditable="true"]'); t.focus(); });
  await page.keyboard.type('mensagem da demonstração'); await page.keyboard.press('Enter'); await sleep(800);
  ok(await page.evaluate(() => (document.body.innerText.match(/mensagem da demonstração/g) || []).length === 1), 'mensagem mandada aparece uma vez');
  // chamada de voz: avisa
  const vc = await page.evaluate(() => [...window.__lc.S.guilds.values()].find(x => x.name === 'Resenha da Firma').channels.find(c => c.type === 2).id);
  await page.evaluate((c) => window.__lc.joinVoice(c), vc); await sleep(500);
  ok(await page.evaluate(() => /não dá para entrar em chamada/.test(document.body.innerText)), 'entrar em chamada avisa que não dá');
  // Configurações → Desempenho
  await page.evaluate(() => window.__lc.openSettings('perf')); await sleep(900);
  ok(await page.evaluate(() => [...document.querySelectorAll('h2')].some(x => x.textContent === 'Desempenho') && !!document.querySelector('.usage')), 'Configurações → Desempenho com o consumo ao vivo');
  ok(await page.evaluate(() => !!document.querySelector('.ni[data-k="perf"]')), 'Desempenho aparece no menu das configurações');
  await page.keyboard.press('Escape');
  const sent = net.filter(x => x !== 'GET /api/desktop/update'); // versão mais nova do app de PC: pública, sem conta
  ok(sent.length === 0, 'nada foi pedido ao servidor com conta (API nem conexão)', sent.slice(0, 8));
  console.log('       gravações barradas:', JSON.stringify(await page.evaluate(() => window.__lc.S.demoWrites || [])));
  ok(errors.length === 0, 'nenhum erro de JavaScript', errors.slice(0, 5));
  // a conta de verdade ficou como estava
  const p2 = await browser.newPage(); await p2.goto(BASE, { waitUntil: 'domcontentloaded' });
  const real = await p2.evaluate(() => [localStorage.getItem('lc_token'), localStorage.getItem('lc_prefs')]);
  ok(real[0] === 'CONTA-REAL' && real[1] === '{"real":1}', 'a conta de verdade do navegador ficou intacta', real);
} catch (e) { console.log('ERRO', e); fails++; }
finally { await browser.close(); srv.kill(); await sleep(300); rmRetry(DATA); console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); setTimeout(() => process.exit(fails ? 1 : 0), 200); }
