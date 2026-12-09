// Banner do servidor na capa da Boas-vindas (header.onb-hero): o admin troca em Configurações do servidor e a capa aberta
// acompanha sem sair e voltar (GUILD_UPDATE → rs-guild-updated); sem banner volta a capa padrão; quem não tem Gerenciar
// servidor não troca; arquivo que não é imagem (mesmo com nome .png) é recusado.
// Uso: node scripts/banner-boas-vindas-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('bannerbv', 3588, 41888, { DISCOVER_OFF: '1' });
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
const reg = async (n) => (await api('', 'POST', '/register', { username: n, password: 'Teste.senha-123' })).token;
const up = async (tok, name, type, body) => (await (await fetch(`${BASE}/api/upload?name=${name}`, { method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': type }, body })).json()).url;
// PNG 1×1 válido
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const ana = await reg('ana'), beto = await reg('beto');
  const g = await api(ana, 'POST', '/guilds', { name: 'Turma' });
  const inv = await api(ana, 'POST', `/guilds/${g.id}/invites`); await api(beto, 'POST', `/invites/${inv.code}`);
  const img = await up(ana, 'capa.png', 'image/png', PNG), txt = await up(ana, 'nota.png', 'image/png', Buffer.from('isto não é uma imagem'));
  ok(/^\/files\//.test(img) && /^\/files\//.test(txt), 'arquivos enviados', { img, txt });
  const bad = await api(ana, 'PATCH', `/guilds/${g.id}`, { banner: txt });
  ok(bad.status === 400 && /imagem/.test(bad.error || ''), 'texto com nome .png como banner: recusado', bad);
  ok((await api(ana, 'PATCH', `/guilds/${g.id}`, { icon: txt })).status === 400, 'texto como ícone: recusado');

  for (const [w, hgt] of [[1280, 800], [360, 780]]) {
    const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: w, height: hgt });
    p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, beto);
    await p.goto(BASE); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 20000 });
    await p.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await p.waitForSelector('.onb-hero', { timeout: 8000 });
    ok(await p.evaluate(() => !document.querySelector('.onb-hero.has-banner')), `${w} px · sem banner: capa padrão`);
    ok((await api(ana, 'PATCH', `/guilds/${g.id}`, { banner: img })).status === 200, `${w} px · admin põe o banner`);
    const id = /\/files\/([^/]+)/.exec(img)[1];
    const live = await p.waitForFunction((f) => { const e = document.querySelector('.onb-hero.has-banner'); return e && e.style.backgroundImage.includes(f); }, { timeout: 6000 }, id).then(() => true, () => false);
    ok(live, `${w} px · a capa aberta da Boas-vindas muda sozinha (sem sair e voltar)`);
    ok((await api(beto, 'PATCH', `/guilds/${g.id}`, { banner: '' })).status === 403, `${w} px · membro sem Gerenciar servidor não troca`);
    ok(await p.evaluate(() => !!document.querySelector('.onb-hero.has-banner')), `${w} px · e a capa continua`);
    ok((await api(ana, 'PATCH', `/guilds/${g.id}`, { banner: '' })).status === 200, `${w} px · admin remove o banner`);
    const back = await p.waitForFunction(() => { const e = document.querySelector('.onb-hero'); return e && !e.classList.contains('has-banner') && !e.style.backgroundImage; }, { timeout: 6000 }).then(() => true, () => false);
    ok(back, `${w} px · sem banner de novo: a capa aberta volta ao padrão`);
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${w} px · sem rolagem lateral`);
    await p.close();
  }
} finally {
  await browser.close();
}
console.log(fails ? `\n${fails} FALHA(S)` : '\nbanner-boas-vindas-test: tudo ok');
process.exit(fails ? 1 : 0);
