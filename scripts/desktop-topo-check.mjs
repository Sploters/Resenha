// Topo do APP DE PC numa linha só (só Windows; abre o app desta pasta contra um servidor de teste local): faixa de abas no
// lugar da barra "Resenha", setas voltar/avançar, lupa, Ctrl+T, Ctrl+R sem recarregar, F5 recarrega, botão de atualizar
// trazido para a faixa e área de arrastar a janela. Fora da suíte (abre janela). Uso: node scripts/desktop-topo-check.mjs [rótulo]  (foto em .testshots)
import { rmRetry } from './rmretry.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const electronPath = require('../desktop/node_modules/electron');
const PORT = 3404, BASE = `http://localhost:${PORT}`, DATA = './.testdata-topo', APPD = process.cwd() + '/.testdata-topo-app', LABEL = process.argv[2] || 'atual';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA); rmRetry(APPD); fs.mkdirSync('.testshots', { recursive: true });
const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT: String(PORT), HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41404', RTC_IPS: '127.0.0.1', EXIT_WITH_PARENT: '1' }, stdio: 'ignore' });
for (let i = 0; i < 300; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(100); } }
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const ra = await api('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' });
const g = await api(ra.token, 'POST', '/guilds', { name: 'Topo' });
const app = spawn(electronPath, ['desktop', '--mute-audio', '--disable-audio-output', '--remote-debugging-port=9336', '--user-data-dir=' + APPD + '/ud'], { windowsHide: true, stdio: 'ignore', env: { ...process.env, LC_TEST_APPDATA: APPD, LC_TEST_SERVER: BASE, LC_TEST_NO_UPDATE: '1' } });
const res = { rotulo: LABEL }, fails = [];
const ok = (cond, msg) => { if (!cond) fails.push(msg); };
try {
  let b = null; for (let i = 0; i < 60 && !b; i++) { await sleep(500); try { b = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9336', defaultViewport: null }); } catch { } }
  if (!b) throw new Error('o app não abriu a porta de depuração');
  let page = null; for (let i = 0; i < 60 && !page; i++) { page = (await b.pages()).find(p => p.url().startsWith(BASE)); if (!page) await sleep(500); }
  await page.evaluate((t) => { localStorage.lc_token = t; }, ra.token); await page.reload();
  await page.waitForFunction(() => window.__lc?.S?.synced && document.getElementById('chtabs'), { timeout: 60000 });
  const cid = await page.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0).id, g.id);
  await page.evaluate(() => window.__lc.go('@me')); await sleep(600);
  await page.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, cid); await sleep(1200);
  const box = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), vis: !!e.offsetParent || getComputedStyle(e).position === 'fixed' }; }, sel);
  res.faixa = await box('#chtabs'); res.barra_antiga = await page.evaluate(() => { const t = document.getElementById('lc-titlebar'); return t ? getComputedStyle(t).display : 'sem barra'; });
  res.lupa = await box('#chtabs .ct-search'); res.voltar = await box('#chtabs .ct-back'); res.app_topo = (await box('#app'))?.y;
  res.atualizar_na_faixa = await page.evaluate(() => document.getElementById('lc-upd')?.parentElement?.id || null);
  res.arrasta = await page.evaluate(() => [getComputedStyle(document.getElementById('chtabs')).webkitAppRegion || getComputedStyle(document.getElementById('chtabs')).appRegion, getComputedStyle(document.querySelector('#chtabs .ct-tab')).webkitAppRegion || getComputedStyle(document.querySelector('#chtabs .ct-tab')).appRegion]);
  ok(res.faixa && res.faixa.y === 0 && res.faixa.h === 28 && res.faixa.x === 0, 'faixa não está no topo com 28 px: ' + JSON.stringify(res.faixa));
  ok(res.barra_antiga === 'none', 'barra antiga ainda aparece: ' + res.barra_antiga);
  ok(res.app_topo === 28, 'conteúdo não começa logo abaixo da faixa: ' + res.app_topo);
  ok(res.voltar && res.lupa && res.voltar.x < res.lupa.x, 'setas/lupa fora do lugar');
  ok(res.atualizar_na_faixa === 'chtabs', 'botão de atualizar não veio para a faixa: ' + res.atualizar_na_faixa);
  ok(res.arrasta[0] === 'drag' && res.arrasta[1] === 'no-drag', 'áreas de arrastar erradas: ' + res.arrasta);
  // voltar/avançar: acende depois de navegar; volta para Amigos; Alt+→ avança de novo
  const arrows = () => page.evaluate(() => [!document.querySelector('#chtabs .ct-back')?.disabled, !document.querySelector('#chtabs .ct-fwd')?.disabled]);
  res.setas_no_canal = await arrows(); ok(res.setas_no_canal[0] === true && res.setas_no_canal[1] === false, 'setas no canal: ' + res.setas_no_canal);
  await page.click('#chtabs .ct-back'); await sleep(800);
  res.voltou_para = await page.evaluate(() => location.hash); res.setas_depois_de_voltar = await arrows();
  ok(/#\/@me/.test(res.voltou_para), 'voltar não foi para Amigos: ' + res.voltou_para); ok(res.setas_depois_de_voltar[1] === true, 'avançar não acendeu');
  await page.keyboard.down('Alt'); await page.keyboard.press('ArrowRight'); await page.keyboard.up('Alt'); await sleep(800);
  res.alt_direita = await page.evaluate(() => location.hash); ok(res.alt_direita.includes(cid), 'Alt+→ não avançou: ' + res.alt_direita);
  // lupa: a barra "Buscar" das conversas fica escondida até a lupa abrir
  await page.evaluate(() => window.__lc.go('@me')); await sleep(800);
  res.busca_escondida = await page.evaluate(() => { const q = document.querySelector('#side-head .dm-q'); return !!q && !q.offsetParent; });
  await page.click('#chtabs .ct-search'); await sleep(500);
  res.lupa_abre_e_foca = await page.evaluate(() => document.activeElement?.id === 'dm-q' && !!document.querySelector('#side-head .dm-q')?.offsetParent);
  await page.keyboard.press('Escape'); await page.click('#chtabs .ct-tab'); await sleep(400);
  res.busca_volta_a_esconder = await page.evaluate(() => !document.querySelector('#side-head .dm-q')?.offsetParent);
  ok(res.busca_escondida, 'barra Buscar continua aparecendo no app de PC'); ok(res.lupa_abre_e_foca, 'lupa não abriu a busca'); ok(res.busca_volta_a_esconder, 'busca não voltou a ser só a lupa');
  // Ctrl+T abre aba; Ctrl+R não recarrega; F5 recarrega
  const n0 = await page.evaluate(() => document.querySelectorAll('#chtabs .ct-tab').length);
  await page.keyboard.down('Control'); await page.keyboard.press('KeyT'); await page.keyboard.up('Control'); await sleep(400);
  res.abas = [n0, await page.evaluate(() => document.querySelectorAll('#chtabs .ct-tab').length)]; ok(res.abas[1] === n0 + 1, 'Ctrl+T não abriu aba: ' + res.abas);
  await page.evaluate(() => { window.__vivo = 1; });
  await page.keyboard.down('Control'); await page.keyboard.press('KeyR'); await page.keyboard.up('Control'); await sleep(2500);
  res.ctrl_r_recarregou = await page.evaluate(() => window.__vivo !== 1).catch(() => true); ok(!res.ctrl_r_recarregou, 'Ctrl+R recarregou o app');
  await page.screenshot({ path: `.testshots/topo-${LABEL}.png`, clip: { x: 0, y: 0, width: 1280, height: 140 } }).catch(() => { });
  await page.keyboard.press('F5'); await sleep(3000);
  res.f5_recarregou = await page.evaluate(() => window.__vivo !== 1).catch(() => true); ok(res.f5_recarregou, 'F5 não recarregou');
  b.disconnect();
} catch (e) { fails.push('erro: ' + e.message); }
finally { try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { } srv.kill(); await sleep(1500); rmRetry(DATA); try { rmRetry(APPD); } catch { } }
console.log(JSON.stringify(res, null, 1)); console.log(fails.length ? 'FALHOU:\n- ' + fails.join('\n- ') : 'OK');
process.exit(fails.length ? 1 : 0);
