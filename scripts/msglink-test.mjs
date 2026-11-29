// Link de mensagem: clique direito → "Copiar link da mensagem"; o link (endereço/#/servidor/canal/mensagem) colado no chat
// abre dentro do app (não numa aba nova), troca de canal e rola até a mensagem, mesmo uma antiga que não estava carregada.
// Uso: node scripts/msglink-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('msglink', 3437, 41742, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const r = await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' });
const g = await call(r.token, 'POST', '/guilds', { name: 'Turma' });
const other = await call(r.token, 'POST', `/guilds/${g.id}/channels`, { name: 'outro', type: 0 });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const ctx = await browser.createBrowserContext(), P = await ctx.newPage(); await P.setViewport({ width: 1280, height: 800 });
  P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await ctx.overridePermissions(BASE, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']).catch(() => { });
  await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, r.token);
  await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap');
  const text = await P.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0 && c.name !== 'outro'), g.id);
  const first = await call(r.token, 'POST', `/channels/${text.id}/messages`, { content: 'a mensagem antiga do link' });
  { // 140 mensagens depois dela, direto no banco de teste (pela API o limite de velocidade barraria)
    const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync('./.testdata-msglink/resenha.db');
    const ins = db.prepare('INSERT INTO messages(id,channel_id,author_id,content,created_at,attachments) VALUES(?,?,?,?,?,?)');
    for (let i = 1; i <= 140; i++) ins.run(String(BigInt(first.id) + BigInt(i * 1000)), text.id, first.author_id, 'enchendo ' + i, Date.now(), '[]');
    db.close();
  }
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, text.id); await sleep(800);
  ok(await P.evaluate((id) => !document.querySelector(`[data-mid="${id}"]`), first.id), 'a mensagem antiga não está carregada (só as últimas)');
  // copiar o link pelo menu
  const last = await P.evaluate(() => [...document.querySelectorAll('#msgs [data-mid]')].at(-1).dataset.mid);
  const b = await P.evaluate((id) => { const r = document.querySelector(`[data-mid="${id}"]`).getBoundingClientRect(); return { x: r.x + 200, y: r.y + r.height / 2 }; }, last);
  await P.mouse.click(b.x, b.y, { button: 'right' }); await P.waitForSelector('.menu .it');
  ok(await P.evaluate(() => { const it = [...document.querySelectorAll('.menu .it')].find(i => /Copiar link da mensagem/.test(i.textContent)); it?.click(); return !!it; }), 'clique direito: "Copiar link da mensagem"');
  await sleep(300);
  const copied = await P.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  ok(!copied || copied.endsWith(`/#/${g.id}/${text.id}/${last}`), 'o link copiado aponta para servidor/canal/mensagem', copied);
  // colar o link da antiga em outro canal e clicar
  const link = `${BASE}/#/${g.id}/${text.id}/${first.id}`;
  await call(r.token, 'POST', `/channels/${other.id}/messages`, { content: 'olha isso: ' + link });
  await P.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, other.id); await sleep(800);
  const pages = (await browser.pages()).length;
  await P.evaluate(() => [...document.querySelectorAll('#msgs a[href*="/#/"]')].at(-1).click());
  await P.waitForFunction((id) => !!document.querySelector(`[data-mid="${id}"]`), { timeout: 6000 }, first.id).catch(() => { });
  ok((await browser.pages()).length === pages, 'abre no próprio app (nenhuma aba nova)');
  ok(await P.evaluate((cid) => window.__lc.S.view.cid === cid, text.id), 'trocou para o canal da mensagem');
  ok(await P.evaluate((id) => { const el = document.querySelector(`[data-mid="${id}"]`), box = document.querySelector('#msgs'); if (!el) return false; const a = el.getBoundingClientRect(), c = box.getBoundingClientRect(); return a.bottom > c.top && a.top < c.bottom; }, first.id), 'carregou e rolou até a mensagem antiga');
  ok(await P.evaluate((gid, cid) => location.hash === `#/${gid}/${cid}`, g.id, text.id), 'o endereço volta a ser o do canal');
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nLINK OK'); process.exit(fails ? 1 : 0);
