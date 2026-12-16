// Velocidade percebida (polimento, etapa 3, item 4; benchmark, não é teste da suíte). Num servidor de teste local:
// 1) mensagem enviada: do Enter até o texto aparecer no chat, com 300 ms de ida e volta na rede (CDP);
// 2) queda curta da conexão com o servidor (a página fecha o WebSocket, como numa troca de Wi-Fi/4G): se a faixa amarela
//    "Conexão perdida" aparece e quanto tempo leva para voltar;
// 3) reabrir o app (página nova, sem endereço) depois de ler um canal rolado para cima: em que tela abre e se a mensagem
//    do alto é a mesma.
// Uso: BROWSER=... node scripts/velocidade-percebida-bench.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('velperc', 3397, 41397, { DISCOVER_OFF: '1', RTC: '0' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().catch(() => ({})));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); await call(r.token, 'PATCH', '/me', {}); return r.token; };
const ana = await reg('ana'), bia = await reg('bia');
const g = await call(ana, 'POST', '/guilds', { name: 'Turma' });
const inv = (await call(ana, 'POST', `/guilds/${g.id}/invites`, {})).code; await call(bia, 'POST', `/invites/${inv}`);
const chs = await call(ana, 'GET', `/guilds/${g.id}/channels`), texts = (chs.channels || chs).filter(c => c.type === 0);
let papo = texts[1]?.id; if (!papo) papo = (await call(ana, 'POST', `/guilds/${g.id}/channels`, { name: 'papo', type: 0 })).id;
for (let i = 0; i < 120; i++) { const r = await call(i % 2 ? ana : bia, 'POST', `/channels/${papo}/messages`, { content: `mensagem ${i} — um pouco de texto para ocupar a linha do chat` }); if (!r.id) { await sleep(1500); i--; } }
const b = await puppeteer.launch({ executablePath: process.env.BROWSER, headless: 'new', args: ['--no-sandbox'] });
const out = {};
try {
  const ctx = await b.createBrowserContext();
  const p = await ctx.newPage(); await p.setViewport({ width: 1440, height: 900 });
  await p.evaluateOnNewDocument((t) => { if (!localStorage.lc_token) localStorage.lc_token = t; const W = window.WebSocket; window.__wss = []; window.WebSocket = function (...x) { const s = new W(...x); window.__wss.push(s); return s; }; window.WebSocket.prototype = W.prototype; Object.assign(window.WebSocket, { OPEN: 1, CLOSED: 3, CONNECTING: 0, CLOSING: 2 }); }, ana);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap', { timeout: 60000 });
  await p.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, papo); await p.waitForSelector('#msgs .msg'); await sleep(1000);
  // 1) mensagem na hora, com rede lenta
  const cdp = await p.createCDPSession(); await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 300, downloadThroughput: -1, uploadThroughput: -1 });
  const envio = [];
  for (let k = 0; k < 3; k++) {
    const txt = 'teste de envio ' + k; await p.focus('#composer textarea, textarea'); await p.keyboard.type(txt);
    const t0 = Date.now(); await p.keyboard.press('Enter');
    await p.waitForFunction((x) => [...document.querySelectorAll('#msgs .msg .body')].some(e => e.textContent.includes(x)), { polling: 'raf', timeout: 10000 }, txt);
    envio.push(Date.now() - t0); await sleep(1500);
  }
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  out.envio = { msAteAparecer: envio };
  // 2) queda curta: fecha o WebSocket do gateway e acompanha a faixa e a volta
  const quedas = [];
  for (let k = 0; k < 3; k++) {
    await sleep(2000);
    quedas.push(await p.evaluate(() => new Promise((res) => {
      const n0 = window.__wss.length, t0 = performance.now(); let faixa = 0;
      window.__wss.at(-1).close();
      const iv = setInterval(() => {
        if (document.querySelector('#reconnect')) faixa += 50;
        const s = window.__wss.at(-1);
        if (window.__wss.length > n0 && s.readyState === 1 && window.__lc.S.me) { clearInterval(iv); res({ voltouMs: Math.round(performance.now() - t0), faixaMs: faixa }); }
        if (performance.now() - t0 > 20000) { clearInterval(iv); res({ voltouMs: null, faixaMs: faixa }); }
      }, 50);
    })));
  }
  out.queda = quedas;
  // 3) rola para cima até a mensagem 60, fecha e abre de novo sem endereço
  // rolagem de verdade (roda do mouse) até a mensagem 80 ficar no alto
  await p.mouse.move(700, 450);
  for (let k = 0; k < 60; k++) { const d = await p.evaluate(() => { const box = document.querySelector('#msgs'), el = [...box.querySelectorAll(':scope > [data-mid]')].find(e => /mensagem 80 /.test(e.textContent)); return el ? Math.round(el.getBoundingClientRect().top - box.getBoundingClientRect().top - 30) : -9999; }); if (Math.abs(d) < 60) break; await p.mouse.wheel({ deltaY: Math.max(-400, Math.min(400, d)) }); await sleep(120); }
  await sleep(1200);
  const antes = await p.evaluate(() => { const box = document.querySelector('#msgs'), top = box.getBoundingClientRect().top, el = [...box.querySelectorAll(':scope > [data-mid]')].find(e => e.getBoundingClientRect().bottom > top); return { cid: window.__lc.S.view.cid, topo: el?.querySelector('.body')?.textContent.trim().slice(0, 14) }; });
  antes.pos = await p.evaluate(() => localStorage.lc_pos || null);
  await p.close();
  const q = await ctx.newPage(); await q.setViewport({ width: 1440, height: 900 });
  await q.goto(BASE + '/'); await q.waitForSelector('#rail .rail-wrap', { timeout: 60000 }); await sleep(2500);
  const depois = await q.evaluate(() => { const box = document.querySelector('#msgs'); if (!box) return { cid: window.__lc.S.view.cid || window.__lc.S.view.kind }; const top = box.getBoundingClientRect().top, el = [...box.querySelectorAll(':scope > [data-mid]')].find(e => e.getBoundingClientRect().bottom > top); return { cid: window.__lc.S.view.cid || window.__lc.S.view.kind, topo: el?.querySelector('.body')?.textContent.trim().slice(0, 14), noFim: box.scrollHeight - box.scrollTop - box.clientHeight < 120 }; });
  out.reabrir = { canalCerto: depois.cid === antes.cid, antes, depois };
  await ctx.close();
  console.log(JSON.stringify(out));
} catch (e) { console.log('ERRO', e.message); }
finally { await b.close(); process.exit(0); }
