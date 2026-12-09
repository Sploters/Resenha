// Janela do jogo (gameModal em public/activity.js): capa em pé no lugar do ícone (.gm-icon.gm-cover) e arte deitada no banner
// (.gm-art), na ordem Steam > IGDB > Twitch, com o crédito "Imagens: IGDB.com" só quando alguma imagem vem do IGDB.
// Sem rede: as imagens do IGDB, da Twitch e da Steam e a resposta de /api/steam-art são servidas pelo próprio navegador
// (interceptação), e o servidor roda sem a chave do IGDB (vale o catálogo, public/gamecatalog.js).
// Uso: node scripts/janela-jogo-igdb-test.mjs  (prints em .testshots/janela-jogo)
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process'; import fs from 'node:fs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
const OUT = '.testshots/janela-jogo', PORT = 3479, BASE = `http://localhost:${PORT}`, DATA = './.testdata-janela-jogo';
fs.mkdirSync(OUT, { recursive: true }); rmRetry(DATA); fs.mkdirSync(DATA, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (c || x === undefined ? '' : '  ' + JSON.stringify(x))); if (!c) fails++; };
// PNG 1×1 válido (as imagens falsas)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const STEAM = { 2344520: { appid: 2344520, image: 'https://cdn.steam.test/d4/header.jpg', cover: 'https://cdn.steam.test/d4/cover.jpg', icon: 'https://cdn.steam.test/d4/icon.jpg' } };

const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC: '0', GAMES_SYNC: '0', DISCOVER_OFF: '1', TWITCH_CLIENT_ID: '', TWITCH_CLIENT_SECRET: '' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const tok = (await (await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ana', password: 'Teste.senha-123' }) })).json()).token;
  const P = await browser.newPage(); P.setDefaultTimeout(15000); await P.setViewport({ width: 1100, height: 800, deviceScaleFactor: 1 });
  P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  let igdbDown = false, riotDown = false;
  await P.setRequestInterception(true);
  P.on('request', (q) => {
    const u = new URL(q.url());
    if (u.host === 'images.igdb.com') return igdbDown ? q.respond({ status: 404, body: '' }) : q.respond({ status: 200, contentType: 'image/png', body: PNG });
    // fora do ar devagar: o erro chega depois de a página já ter montado a lista de banners (o caso que o QA achou no #125)
    if (u.host === 'ddragon.leagueoflegends.com') return riotDown ? setTimeout(() => q.respond({ status: 404, body: '' }), 2000) : q.respond({ status: 200, contentType: 'image/png', body: PNG });
    if (u.host === 'static-cdn.jtvnw.net' || u.host === 'cdn.steam.test') return q.respond({ status: 200, contentType: 'image/png', body: PNG });
    if (u.pathname === '/api/game-art' && /Roblox/.test(u.searchParams.get('titles') || '')) return q.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ Roblox: { cover: 'https://cdn.steam.test/roblox-manual.jpg', manual: true } }) }); // capa trocada à mão pelo admin
    if (u.pathname === '/api/steam-art') { const ids = (u.searchParams.get('ids') || '').split(',').filter(Boolean); return q.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(Object.fromEntries(ids.filter(i => STEAM[i]).map(i => [i, STEAM[i]]))) }); }
    if (u.host !== 'localhost:' + PORT && u.host !== 'localhost') return q.respond({ status: 404, body: '' }); // nada sai para a internet
    q.continue();
  });
  await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok);
  await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap');
  const open = async (a, ms = 1200) => {
    await P.evaluate(() => document.querySelectorAll('.gamemodal').forEach(m => m.closest('.backdrop')?.remove()));
    await P.evaluate(async (a) => (await window.__lc.import('activity.js')).gameModal(a), a);
    await P.waitForSelector('.gamemodal .gm-hero'); await sleep(ms);
    return P.evaluate(() => { const q = (s) => document.querySelector('.gamemodal ' + s);
      return { art: q('.gm-art')?.getAttribute('src') || '', cover: q('.gm-icon.gm-cover')?.getAttribute('src') || '', icon: !!q('.gm-icon'), hasArt: !!q('.gm-hero.has-art'),
        hasCover: !!q('.gm-hero.has-cover'), credit: !!q('.gm-credit') && !q('.gm-credit').hidden, creditT: q('.gm-credit')?.hidden ? '' : q('.gm-credit')?.textContent || '', coverBox: (() => { const r = q('.gm-icon')?.getBoundingClientRect(); return r ? [Math.round(r.width), Math.round(r.height)] : null; })() }; });
  };
  // jogo fora da Steam do catálogo (VALORANT): capa e arte do IGDB, crédito
  const v = await open({ game: { title: 'VALORANT' }, platform: 'pc', since: Date.now() });
  ok(/images\.igdb\.com\/.*\/cod8u8\.jpg$/.test(v.cover) && v.hasCover && v.coverBox?.[1] > v.coverBox?.[0], 'VALORANT: capa em pé do IGDB no lugar do ícone', v);
  ok(/t_1080p\/ar5iqp\.jpg$/.test(v.art) && v.hasArt, 'VALORANT: arte deitada 1920×1080 do IGDB no banner', v.art);
  ok(v.credit, 'VALORANT: crédito "Imagens: IGDB.com"');
  await P.screenshot({ path: OUT + '/01-valorant.png' });
  // jogo da Steam (Diablo IV): banner e capa da Steam primeiro, sem crédito
  const d = await open({ game: { title: 'Diablo IV', steam: '2344520' }, platform: 'pc', since: Date.now() });
  ok(d.art === STEAM[2344520].image && d.cover === STEAM[2344520].cover, 'Diablo IV: Steam primeiro (banner e capa da Steam)', d);
  ok(!d.credit, 'Diablo IV: sem crédito ao IGDB (nada veio de lá)');
  await P.screenshot({ path: OUT + '/02-diablo-steam.png' });
  // LoL: a arte escolhida à mão no catálogo (splash oficial da Jinx, Riot) vem antes da automática do IGDB, com o crédito dos dois
  const JINX = 'https://ddragon.leagueoflegends.com/cdn/img/champion/splash/Jinx_0.jpg';
  const l = await open({ game: { title: 'League of Legends' }, platform: 'pc', since: Date.now() });
  ok(l.art === JINX && l.hasArt && /\/coc99o\.jpg$/.test(l.cover), 'LoL: banner com a arte escolhida (Jinx, Riot) e capa do IGDB', l);
  ok(l.creditT === 'Imagens: IGDB.com · Riot Games', 'LoL: crédito "Imagens: IGDB.com · Riot Games"', l.creditT);
  await P.screenshot({ path: OUT + '/04-lol.png' });
  // IGDB fora do ar: a capa passa para a da Twitch; o banner continua o escolhido, com o crédito só da Riot
  // página nova a cada caso: a imagem que a página já baixou não passaria de novo pela interceptação
  const fresh = async () => { await P.setCacheEnabled(false); await P.reload(); await P.waitForSelector('#rail .rail-wrap'); };
  igdbDown = true; await fresh();
  const t = await open({ game: { title: 'League of Legends' }, platform: 'pc', since: Date.now() });
  ok(/static-cdn\.jtvnw\.net\/ttv-boxart\/21779-600x800\.jpg$/.test(t.cover), 'LoL sem IGDB: capa da Twitch de reserva', t);
  ok(t.art === JINX && t.hasArt, 'LoL sem IGDB: banner com a arte escolhida', t.art);
  ok(t.creditT === 'Imagens: Riot Games', 'LoL sem IGDB: crédito só da Riot', t.creditT);
  igdbDown = false;
  // arte da Riot fora do ar: o banner volta para a arte do IGDB, com o crédito só do IGDB
  riotDown = true; await fresh();
  const rd = await open({ game: { title: 'League of Legends' }, platform: 'pc', since: Date.now() }, 3500);
  ok(/t_1080p\/ar6di\.jpg$/.test(rd.art) && rd.hasArt && rd.creditT === 'Imagens: IGDB.com', 'LoL sem a arte da Riot: banner do IGDB e crédito só do IGDB', rd);
  riotDown = false;
  // jogo desconhecido: nada muda (ícone de controle, sem banner, sem crédito)
  const u = await open({ game: { title: 'Jogo Desconhecido Qualquer' }, platform: 'pc', since: Date.now() });
  ok(u.icon && !u.hasCover && !u.hasArt && !u.credit, 'jogo desconhecido: fica o ícone, sem banner nem crédito', u);
  // capa trocada à mão (fora do IGDB) e o banner do catálogo vindo do IGDB (Roblox): o crédito aparece pelo banner
  const r = await open({ game: { title: 'Roblox' }, platform: 'pc', since: Date.now() });
  ok(r.cover === 'https://cdn.steam.test/roblox-manual.jpg' && /images\.igdb\.com\/.*ar5tpo\.jpg$/.test(r.art) && r.credit, 'Roblox com a capa trocada à mão: banner do IGDB e crédito "Imagens: IGDB.com"', r);
  await P.setViewport({ width: 360, height: 740, deviceScaleFactor: 1 });
  const m = await open({ game: { title: 'VALORANT' }, platform: 'pc', since: Date.now() });
  const wide = await P.evaluate(() => { const md = document.querySelector('.gamemodal'); return md.scrollWidth <= md.clientWidth + 1; });
  ok(m.hasCover && m.hasArt && wide, 'celular (360 px): capa e banner, sem rolagem lateral', { m, wide });
  await P.screenshot({ path: OUT + '/03-valorant-360.png' });
} finally {
  await browser.close(); srv.kill(); await sleep(300); rmRetry(DATA);
}
console.log(fails ? `${fails} falha(s)` : 'tudo ok');
process.exit(fails ? 1 : 0);
