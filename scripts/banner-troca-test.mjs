// Capa do servidor na lateral ao trocar de servidor sem F5: a lateral é redesenhada com morph(), que reaproveitava a
// capa do servidor anterior e só copiava os atributos; a capa do servidor ainda não visto ficava só no fundo azul
// (util.js lazyBg). Troca entre 3 servidores com capa, um sem capa e volta a um já visto, a 1280 e a 360 px.
// Uso: node scripts/banner-troca-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('bannertroca', 3587, 41887, { DISCOVER_OFF: '1' });
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const tok = (await api('', 'POST', '/register', { username: 'capas', password: 'Teste.senha-123' })).token;
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--window-size=1280,800'] });
// a capa que está na lateral: o id do arquivo na imagem de fundo (o servidor serve /thumbs/<id>?s=…) e se ela carregou
const shown = (p) => p.evaluate(async () => {
  const el = document.querySelector('#side-head .srv-banner'); if (!el) return { el: false };
  const bg = el.style.backgroundImage || '', m = /\/thumbs\/([a-f0-9]{24}\.png)/.exec(bg) || /\/files\/([a-f0-9]{24}\.png)/.exec(bg);
  let loaded = false;
  const src = /url\("?([^")]+)"?\)/.exec(bg)?.[1];
  if (src) loaded = await new Promise((r) => { const i = new Image(); i.onload = () => r(i.naturalWidth > 0); i.onerror = () => r(false); i.src = src; });
  return { el: true, file: m?.[1] || null, cover: el.classList.contains('srv-cover'), loaded };
});
const waitFile = (p, file) => p.waitForFunction((f) => (document.querySelector('#side-head .srv-banner')?.style.backgroundImage || '').includes(f), { timeout: 6000 }, file).then(() => true, () => false);
try {
  const gs = [];
  for (const [i, cor] of [[1, '#c0392b'], [2, '#27ae60'], [3, '#8e44ad'], [4, null]]) {
    const g = await api(tok, 'POST', '/guilds', { name: 'Servidor ' + i });
    gs.push({ id: g.id, cor });
  }
  const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 1280, height: 800 });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok);
  await p.goto(BASE + '/'); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 20000 });
  // capas diferentes (cada uma de uma cor), enviadas pela página como o admin faria nas configurações
  for (const g of gs.filter(x => x.cor)) {
    const url = await p.evaluate(async (cor) => {
      const c = document.createElement('canvas'); c.width = 960; c.height = 300; const x = c.getContext('2d'); x.fillStyle = cor; x.fillRect(0, 0, 960, 300);
      const blob = await new Promise(r => c.toBlob(r, 'image/png'));
      return (await (await fetch('/api/upload?name=capa.png', { method: 'POST', headers: { authorization: 'Bearer ' + localStorage.lc_token, 'content-type': 'image/png' }, body: blob })).json()).url;
    }, g.cor);
    g.file = /\/files\/([a-f0-9]{24}\.png)/.exec(url || '')?.[1];
    await api(tok, 'PATCH', `/guilds/${g.id}`, { banner: url });
  }
  ok(gs.filter(x => x.cor).every(x => x.file), 'capas enviadas', gs);
  await p.waitForFunction((ids) => ids.every(id => window.__lc.S.guilds.get(id)?.banner), { timeout: 10000 }, gs.filter(x => x.cor).map(x => x.id));

  for (const [w, h] of [[1280, 800], [360, 780]]) {
    await p.setViewport({ width: w, height: h });
    await p.goto(BASE + '/#/' + gs[0].id); await p.reload(); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 20000 });
    if (w < 700) await p.evaluate(() => document.getElementById('app')?.classList.add('nav-open'));
    // 1, 2, 3 (nenhum visto ainda nesta página), o sem capa, e de volta ao 2 (já visto) e ao 1 — tudo sem F5
    for (const g of [gs[0], gs[1], gs[2], gs[3], gs[1], gs[0]]) {
      await p.evaluate((id) => window.__lc.go(id), g.id);
      if (w < 700) await p.evaluate(() => document.getElementById('app')?.classList.add('nav-open'));
      if (!g.cor) {
        const ok4 = await p.waitForFunction(() => document.querySelector('#side-head .srv-banner.srv-cover'), { timeout: 6000 }).then(() => true, () => false);
        ok(ok4, `${w} px · Servidor 4, sem capa: fica a capa gerada (sem imagem)`);
        continue;
      }
      const got = await waitFile(p, g.file), s = await shown(p);
      ok(got && s.file === g.file && s.loaded && !s.cover, `${w} px · Servidor ${gs.indexOf(g) + 1}: a capa dele aparece e carrega`, s);
    }
  }
} finally {
  await browser.close();
}
console.log(fails ? `\n${fails} FALHA(S)` : '\nbanner-troca-test: tudo ok');
process.exit(fails ? 1 : 0);
