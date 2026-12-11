// Visualizador de imagens (public/viewer.js): os botões ficam visíveis e clicáveis
// - PC (site): barra no alto, cada botão recebe o clique
// - app desktop (html.lc-desk + barra de título de 28 px por cima de tudo): a barra desce para baixo dela
// - celular: botões embaixo, ao alcance do polegar, dentro da tela; deslizar troca a imagem, pinça dá zoom, com zoom
//   arrastar move a imagem, segurar o dedo não abre a lente
// - membros: o cartão "você" sem cargo não mostra .mm-role (o dono mostra "Dono")
// Uso: node scripts/visualizador-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('visualiz', 3771, 41971);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().catch(() => ({})));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const browser = await puppeteer.launch({ executablePath: process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: 'new', args: ['--no-sandbox'] });
const LIST = ['/icons/icon-512.png', '/icons/icon-192.png', '/icons/logo-96.png'].map((src, k) => ({ src, name: `imagem-${k + 1}.png`, size: 0 }));
// abre o visualizador e mede cada botão: dentro da tela e é ele que recebe o clique no centro
const open = (p, i = 0) => p.evaluate(async (L, i) => { const v = await window.__lc.import('viewer.js'); v.openViewer(L[i].src, { list: L }); }, LIST, i);
const buttons = (p) => p.evaluate(() => [...document.querySelectorAll('#lightbox .vtools .ibtn')].map(b => {
  const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
  return { t: b.title, top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), hit: !!hit && b.contains(hit) };
}));
const inside = (B, W, H) => B.every(b => b.top >= 0 && b.left >= 0 && b.bottom <= H && b.right <= W);
async function page(vp, tok) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport(vp); p.on('pageerror', e => console.log('PAGEERROR', e.message));
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap, #mnav', { timeout: 20000 });
  return p;
}
// gestos de toque de verdade (CDP: viram pointer events com pointerType "touch")
async function gestures(p) {
  const cdp = await p.target().createCDPSession();
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const drag = async (from, to, steps = 8) => { await touch('touchStart', from); for (let s = 1; s <= steps; s++) { await touch('touchMove', from.map(([x, y], k) => [x + (to[k][0] - x) * s / steps, y + (to[k][1] - y) * s / steps])); await sleep(16); } await touch('touchEnd', []); await sleep(350); };
  const st = () => p.evaluate(() => ({ n: document.querySelector('#lightbox .vcount')?.textContent || '', tf: document.querySelector('#lightbox .vimg')?.style.transform || '', lens: !!document.querySelector('#lightbox .vimg.lensing'), open: !!document.getElementById('lightbox') }));
  await open(p); await p.waitForSelector('#lightbox .vimg img'); await sleep(400);
  await drag([[320, 420]], [[60, 430]]);
  let s = await st(); ok(s.n === '2 de 3', 'celular: deslizar para a esquerda passa para a próxima', s);
  await drag([[60, 420]], [[330, 410]]);
  s = await st(); ok(s.n === '1 de 3', 'celular: deslizar para a direita volta para a anterior', s);
  await drag([[195, 300]], [[200, 302]], 2);
  // segurar o dedo: sem lente (zoom só por pinça)
  await touch('touchStart', [[195, 420]]); await sleep(700); s = await st(); await touch('touchEnd', []); await sleep(200);
  ok(!s.lens && s.open && (await st()).n === '1 de 3', 'celular: segurar o dedo não abre a lente nem fecha', s);
  // pinça: abre os dedos e a imagem amplia
  await drag([[160, 420], [230, 420]], [[60, 420], [330, 420]]);
  s = await st(); const z = +(/scale\(([\d.]+)\)/.exec(s.tf)?.[1] || 1);
  ok(z > 2, 'celular: pinça dá zoom', s);
  // ampliada: arrastar move a imagem em vez de trocar
  const tx0 = +(/translate\((-?[\d.]+)px/.exec(s.tf)?.[1] || 0);
  await drag([[200, 420]], [[90, 400]]);
  s = await st(); const tx1 = +(/translate\((-?[\d.]+)px/.exec(s.tf)?.[1] || 0);
  ok(s.n === '1 de 3' && s.open && tx1 < tx0, 'celular: com zoom, arrastar move a imagem (não troca, não fecha)', { s, tx0, tx1 });
  // pinça para fechar os dedos volta ao tamanho normal; depois deslizar troca de novo
  await drag([[60, 420], [330, 420]], [[180, 420], [210, 420]]);
  s = await st(); ok(!/scale/.test(s.tf), 'celular: fechar a pinça volta ao tamanho normal', s);
  await drag([[320, 420]], [[60, 430]]);
  s = await st(); ok(s.n === '2 de 3', 'celular: sem zoom, deslizar volta a trocar', s);
  await sleep(800); const bx = await p.evaluate(() => { const r = document.querySelector('#lightbox .vtools .ibtn[title^="Fechar"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await touch('touchStart', [bx]); await sleep(80); await touch('touchEnd', []); await sleep(300);
  ok(!(await p.$('#lightbox')), 'celular: depois dos gestos, Fechar ainda fecha no primeiro toque');
}
try {
  const a = await reg('fotos');
  // ---------- PC (site) ----------
  let p = await page({ width: 1280, height: 720 }, a.tok);
  await open(p); await p.waitForSelector('#lightbox .vtools .ibtn'); await sleep(300);
  let B = await buttons(p);
  ok(B.length >= 6 && inside(B, 1280, 720), 'PC: todos os botões dentro da tela', B);
  ok(B.every(b => b.hit), 'PC: cada botão recebe o clique (nada por cima)', B.filter(b => !b.hit));
  await p.click('#lightbox .vtools .ibtn[title^="Fechar"]'); await sleep(200);
  ok(!(await p.$('#lightbox')), 'PC: Fechar fecha');
  // ---------- app desktop: barra de título de 28 px por cima de tudo (como o desktop/main.js põe) ----------
  await p.evaluate(() => { document.documentElement.classList.add('lc-desk'); const t = document.createElement('div'); t.id = 'lc-titlebar'; t.style.cssText = 'position:fixed;top:0;left:0;right:0;height:28px;z-index:2147483000;background:#1e1f22'; document.body.append(t); });
  await open(p); await p.waitForSelector('#lightbox .vtools .ibtn'); await sleep(300);
  B = await buttons(p);
  ok(B.every(b => b.top >= 28), 'app desktop: botões abaixo da barra de título', B.map(b => b.top));
  ok(B.every(b => b.hit), 'app desktop: cada botão recebe o clique (a barra de título não cobre)', B.filter(b => !b.hit));
  await p.click('#lightbox .vtools .ibtn[title^="Fechar"]'); await sleep(200);
  ok(!(await p.$('#lightbox')), 'app desktop: Fechar fecha');
  await p.browserContext().close();
  // ---------- celular ----------
  for (const [W, H] of [[390, 844], [320, 640]]) {
    p = await page({ width: W, height: H, isMobile: true, hasTouch: true }, a.tok);
    await open(p); await p.waitForSelector('#lightbox .vtools .ibtn'); await sleep(300);
    B = await buttons(p);
    ok(B.length >= 6 && inside(B, W, H), `celular ${W}x${H}: todos os botões dentro da tela`, B);
    ok(B.every(b => b.top > H * 0.75), `celular ${W}x${H}: botões embaixo, ao alcance do polegar`, B.map(b => b.top));
    ok(B.every(b => b.hit && b.w >= 34), `celular ${W}x${H}: cada botão recebe o toque e tem tamanho de dedo`, B);
    await p.tap('#lightbox .vtools .ibtn[title^="Fechar"]'); await sleep(200);
    ok(!(await p.$('#lightbox')), `celular ${W}x${H}: Fechar fecha`);
    if (W === 390) await gestures(p);
    await p.browserContext().close();
  }
  // ---------- mm-role: sem cargo, nada embaixo do nome (o dono continua com "Dono") ----------
  const b = await reg('semcargo');
  const gd = await call(a.tok, 'POST', '/guilds', { name: 'Galera' }); const code = (await call(a.tok, 'POST', `/guilds/${gd.id}/invites`)).code;
  await call(b.tok, 'POST', '/invites/' + code);
  for (const [u, nome, quer] of [[b, 'sem cargo', false], [a, 'dono', true]]) {
    p = await page({ width: 1280, height: 720 }, u.tok);
    await p.evaluate((gid) => window.__lc.go(gid), gd.id);
    await p.waitForSelector('#members .mem-mecard', { timeout: 10000 }).catch(() => null);
    const r = await p.evaluate(() => { const c = document.querySelector('#members .mem-mecard'); return c && { role: c.querySelector('.mm-role')?.textContent ?? null, name: c.querySelector('.mm-name')?.textContent }; });
    ok(!!r && (quer ? /Dono/.test(r.role || '') : r.role === null), `cartão "você" (${nome}): ${quer ? 'mostra Dono' : 'sem mm-role'}`, r);
    await p.browserContext().close();
  }
} catch (e) { console.log('ERRO', e); fails++; }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
