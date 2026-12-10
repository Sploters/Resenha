// "Retomar de onde parou" e os outros saltos até uma mensagem (resposta citada, Ctrl+↑) rolam SÓ a lista de mensagens:
// cabeçalho, barras e campo de texto não saem do lugar, no PC e no celular. O scrollIntoView rolava também os pais com
// overflow escondido e o app inteiro subia.
// Uso: node scripts/retomar-sem-salto-test.mjs   (capturas em .testshots/retomar; BROWSER=caminho do Chrome/Edge)
// tempo-ci: 35
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3283, BASE = `http://localhost:${PORT}`, OUT = '.testshots/retomar', DIR = './.testdata-retomar';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DIR, RTC_PORT: '41090', RTC_IPS: '127.0.0.1' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id, name: n }; };
// mensagens direto no banco (pela API o limite de envio segura em 5), com id depois do último do banco inteiro
async function insert(cid, author, n, text, reply) {
  const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(DIR + '/resenha.db');
  const last = db.prepare('SELECT id FROM messages ORDER BY length(id) DESC, id DESC LIMIT 1').get()?.id || String(Date.now() * 1000), t0 = Date.now();
  const ins = db.prepare("INSERT INTO messages(id, channel_id, author_id, content, created_at, attachments) VALUES(?,?,?,?,?, '[]')");
  const ids = []; for (let i = 1; i <= n; i++) { const id = String(BigInt(last) + BigInt(i * 1000)); ins.run(id, cid, author, text(i), t0 + i); ids.push(id); }
  db.close(); return ids;
}
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
// fotografia do layout: tudo que não é a lista de mensagens tem que ficar parado; nenhum pai da lista pode ter rolado
const layout = (pa) => pa.evaluate(() => {
  const box = document.querySelector('#msgs'), pos = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return Math.round(r.top) + ',' + Math.round(r.left) + ',' + Math.round(r.height); };
  const rolados = []; for (let e = box?.parentElement; e; e = e.parentElement) if (e.scrollTop || e.scrollLeft) rolados.push((e.id || e.className || e.tagName) + ':' + e.scrollTop + '/' + e.scrollLeft);
  if (document.scrollingElement?.scrollTop) rolados.push('página:' + document.scrollingElement.scrollTop);
  return { composer: pos('#composer'), head: pos('#topbar'), rail: pos('#rail'), rolados, top: box?.scrollTop, siv: window.__siv };
});
const sepTop = (pa) => pa.evaluate(() => { const box = document.querySelector('#msgs'), sep = box?.querySelector(':scope > .newsep'); return sep ? Math.round(sep.getBoundingClientRect().top - box.getBoundingClientRect().top) : null; });
try {
  const A = await reg('ana'), B = await reg('beto');
  const g = await call(A.tok, 'POST', '/guilds', { name: 'Turma' }), code = (await call(A.tok, 'POST', `/guilds/${g.id}/invites`)).code;
  await call(B.tok, 'POST', '/invites/' + code);
  // um canal por aparelho, cada um com 150 não lidas depois da última mensagem que a Ana viu
  const canais = {};
  for (const nome of ['PC', 'celular']) {
    const c = canais[nome] = await call(A.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'longo-' + nome.toLowerCase(), type: 0 });
    await call(A.tok, 'POST', `/channels/${c.id}/messages`, { content: 'última que a Ana viu' });
    await insert(c.id, B.id, 150, i => `longa ${i}\nsegunda linha\nterceira linha`);
  }
  await sleep(300);

  for (const [nome, vp] of [['PC', { width: 1280, height: 860, deviceScaleFactor: 1 }], ['celular', { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }]]) {
    const longo = canais[nome];
    const ctx = await browser.createBrowserContext(), pa = await ctx.newPage(); await pa.setViewport(vp);
    if (vp.isMobile) await pa.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36');
    pa.on('pageerror', e => { console.log('PAGEERR', e.message); fails++; });
    await pa.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, A.tok);
    // o scrollIntoView rola todos os pais que podem rolar (inclusive com overflow escondido): nenhum salto na lista pode usá-lo
    await pa.evaluateOnNewDocument(() => { const o = Element.prototype.scrollIntoView; window.__siv = 0; Element.prototype.scrollIntoView = function (...a) { if (this.closest?.('#msgs')) window.__siv++; return o.apply(this, a); }; });
    await pa.goto(BASE); await pa.waitForFunction(() => window.__lc?.S?.me, { timeout: 120000 }); await sleep(800);
    await pa.evaluate((gid, c) => window.__lc.go(gid, c), g.id, longo.id); await sleep(1500);
    await pa.waitForSelector('#resume-bar', { timeout: 5000 }).catch(() => {});
    // como numa chamada com a barra escondida abaixo do palco: algo sobra abaixo do chat e os pais com overflow escondido
    // (#content no PC, #app no celular) passam a poder rolar. O scrollIntoView rolava esses pais e o app inteiro subia
    await pa.evaluate(() => { for (const s of ['#content', '#app', 'body']) document.querySelector(s)?.append(Object.assign(document.createElement('div'), { className: 't-sobra', style: 'position:absolute;left:0;bottom:-160px;width:4px;height:160px;pointer-events:none' })); });
    const antes = await layout(pa);
    ok(!!(await pa.$('#resume-bar')) && antes.rolados.length === 0, `${nome}: o canal abre no fim com a tarja e nada rolado fora da lista`, antes);
    await pa.evaluate(() => [...document.querySelectorAll('#resume-bar button')].find(b => /Retomar/.test(b.textContent)).click());
    await sleep(1200);
    let depois = await layout(pa), st = await sepTop(pa);
    ok(depois.rolados.length === 0 && !depois.siv, `${nome}: "Retomar de onde parou" não rola nenhum pai da lista`, { rolados: depois.rolados, scrollIntoView: depois.siv });
    ok(depois.composer === antes.composer && depois.head === antes.head && depois.rail === antes.rail, `${nome}: cabeçalho, barras e campo de texto no mesmo lugar`, { antes, depois });
    ok(st !== null && st >= 0 && st < 60 && depois.top < antes.top, `${nome}: a linha "Novas" fica no topo da lista`, { sepTop: st, top: depois.top });
    await pa.screenshot({ path: `${OUT}/${nome}-1-retomar.png` });

    // resposta citada, busca, fixadas (jumpTo até uma mensagem já carregada, bem abaixo da linha "Novas") e Ctrl+↑ (quickReply)
    const alvo = await pa.evaluate(() => { const els = [...document.querySelectorAll('#msgs .msg[data-mid]')]; return els[Math.floor(els.length * 0.7)]?.dataset.mid; });
    await pa.evaluate((mid) => import('./msgactions.js').then(m => m.jumpTo(mid)), alvo); await sleep(600);
    depois = await layout(pa);
    const centro = await pa.evaluate((mid) => { const box = document.querySelector('#msgs'), el = box.querySelector(`[data-mid="${mid}"]`), b = box.getBoundingClientRect(), r = el.getBoundingClientRect(); return Math.round((r.top + r.height / 2) - (b.top + b.height / 2)); }, alvo);
    ok(depois.rolados.length === 0 && !depois.siv && depois.composer === antes.composer && depois.head === antes.head, `${nome}: pular até uma mensagem (resposta, busca, fixadas) não mexe no resto do app`, depois);
    ok(Math.abs(centro) < 40, `${nome}: a mensagem do salto fica no meio da lista`, centro);
    // a última mensagem carregada não dá para centralizar (a lista para no fim): é aí que o scrollIntoView empurrava os pais
    const ultima = await pa.evaluate(() => { const b = document.querySelector('#msgs'); b.scrollTop = 0; return [...b.querySelectorAll('.msg[data-mid]')].pop()?.dataset.mid; });
    await pa.evaluate((mid) => import('./msgactions.js').then(m => m.jumpTo(mid)), ultima); await sleep(600);
    depois = await layout(pa);
    const visU = await pa.evaluate((mid) => { const box = document.querySelector('#msgs'), r = box.querySelector(`[data-mid="${mid}"]`).getBoundingClientRect(), b = box.getBoundingClientRect(); return r.top >= b.top - 1 && r.bottom <= b.bottom + 1; }, ultima);
    ok(depois.rolados.length === 0 && depois.composer === antes.composer && depois.head === antes.head && visU, `${nome}: pular até a última mensagem carregada não sobe o app`, { ...depois, visU });
    if (!vp.isMobile) {
      await pa.click('#composer textarea'); await pa.keyboard.down('Control'); for (let i = 0; i < 40; i++) await pa.keyboard.press('ArrowUp'); await pa.keyboard.up('Control'); await sleep(400);
      depois = await layout(pa);
      const vis = await pa.evaluate(() => { const box = document.querySelector('#msgs'), el = box.querySelector('.msg.qr-target'), b = box.getBoundingClientRect(), r = el?.getBoundingClientRect(); return !!r && r.top >= b.top - 1 && r.bottom <= b.bottom + 1; });
      ok(depois.rolados.length === 0 && !depois.siv && depois.composer === antes.composer && vis, `${nome}: Ctrl+↑ (responder) mostra a mensagem sem mexer no resto do app`, { ...depois, vis });
      await pa.keyboard.press('Escape');
    }
    await pa.screenshot({ path: `${OUT}/${nome}-2-salto.png` });
    await ctx.close();
  }
} catch (e) { console.log('ERRO', e); fails++; }
finally { await browser.close(); srv.kill(); console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); setTimeout(() => process.exit(fails ? 1 : 0), 300); }
