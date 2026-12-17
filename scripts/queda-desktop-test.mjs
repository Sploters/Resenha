// App Electron de verdade com o servidor salvo fora do ar (desktop/queda.js, desktop/queda.html, desktop/main.js):
// 1) túnel morto da Cloudflare (530 com a página de erro 1016): a tela própria "saiu do ar" com "Ir para resenha.io",
//    "Outro host" e "Tentar de novo"; "Tentar de novo" abre o servidor quando ele volta
// 2) página de erro que chega com 200 (não é o app): também cai na tela; "Outro host" abre a tela de escolha
// 3) nome que não existe (DNS) e a internet também sem resposta: não culpa o servidor nem oferece o resenha.io
// 4) servidor saudável com tropeço (502 nas primeiras respostas): abre normalmente, sem tela de queda
// 5) página do app aberta com o /api/server-info falhando: a página fica (nunca é trocada)
// 6) servidor que aceita a conexão e nunca responde (nenhum evento de carga): prazo da navegação e depois a tela de queda
// Nada vai à internet: a "prova de internet" (o resenha.io respondendo) é um servidor local (LC_TEST_OFFICIAL_PROBE).
// Uso: node scripts/queda-desktop-test.mjs   (no Linux, com xvfb)
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const electronPath = require('../desktop/node_modules/electron');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const DIR = '.testdata-queda'; fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync('.testshots', { recursive: true });

const CF = (code) => `<!DOCTYPE html><html><head><title>teste.trycloudflare.com | ${code}: Origin DNS error</title></head><body><h1>Error ${code}</h1><p>Cloudflare</p></body></html>`;
const APP = '<!doctype html><html><head><meta name="apple-mobile-web-app-title" content="Resenha"><title>Resenha</title></head><body><div id="app">app do Resenha (teste)</div></body></html>';
// servidor falso com modo trocável: 'dead530' | 'dead200' | 'alive' | 'flaky' (N respostas 502 e depois vivo) | 'appNoInfo'
function fake(port, mode) {
  const s = { mode, hits: 0, info: 0 };
  s.srv = http.createServer((req, res) => {
    s.hits++; const info = req.url.startsWith('/api/server-info'); if (info) s.info++;
    const m = s.mode === 'flaky' && s.hits > 3 ? 'alive' : s.mode;
    if (m === 'dead530') { res.writeHead(530, { 'content-type': 'text/html' }); return res.end(CF(1016)); }
    if (m === 'dead200') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(CF(1016)); }
    if (m === 'flaky') { res.writeHead(502, { 'content-type': 'text/html' }); return res.end(CF(502)); }
    if (m === 'appNoInfo' && info) { res.writeHead(530, { 'content-type': 'text/html' }); return res.end(CF(1016)); }
    if (info) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ name: 'Servidor de teste' })); }
    res.writeHead(200, { 'content-type': 'text/html' }); res.end(APP);
  }).listen(port, '127.0.0.1');
  return s;
}
const probe = fake(3471, 'alive'); // "o resenha.io respondeu" = a internet funciona
let run = 0;
async function openApp(server, { probeUrl = 'http://127.0.0.1:3471', env: more = {} } = {}) {
  run++; const appdata = `${process.cwd()}/${DIR}/app${run}`, port = 9340 + run;
  const env = { ...process.env, XDG_CONFIG_HOME: appdata, APPDATA: appdata, LC_TEST_APPDATA: appdata, LC_TEST_SERVER: server, LC_TEST_OFFICIAL_PROBE: probeUrl, LC_TEST_NO_UPDATE: '1', ...more };
  const proc = spawn(electronPath, ['desktop', '--mute-audio', '--disable-audio-output', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), `--remote-debugging-port=${port}`, `--user-data-dir=${appdata}/ud`], { windowsHide: true, stdio: 'ignore', env });
  let browser; for (let i = 0; i < 40 && !browser; i++) { await sleep(500); try { browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null }); } catch { } }
  const close = async () => { try { await browser?.disconnect(); } catch { } proc.kill(); await sleep(800); };
  return { browser, close };
}
// espera a janela principal chegar a uma página (por pedaço da URL); devolve a página
async function waitPage(browser, part, ms = 25000) {
  for (let t = 0; t < ms; t += 300) { const p = (await browser.pages()).find((x) => x.url().includes(part)); if (p) return p; await sleep(300); }
  return null;
}
async function outage(browser, ms) {
  for (let t = 0; t < (ms || 30000); t += 300) {
    const p = (await browser.pages()).find((x) => x.url().includes('queda.html') && !x.url().includes('kind=checking'));
    if (p) { await sleep(200); return p; } await sleep(300);
  }
  return null;
}
const view = (p) => p.evaluate(() => ({ title: document.getElementById('title').textContent, text: document.getElementById('text').textContent,
  official: !document.getElementById('official').hidden ? document.getElementById('official').textContent : null, mainIsOfficial: document.getElementById('official').className === 'main' && !document.getElementById('official').hidden,
  other: document.getElementById('other').textContent, retry: document.getElementById('retry').textContent, kind: new URLSearchParams(location.search).get('kind') }));

try {
  console.log('1) túnel morto (530 com a página de erro 1016 da Cloudflare)');
  const dead = fake(3472, 'dead530');
  let a = await openApp('http://127.0.0.1:3472');
  ok(!!a.browser, 'Electron iniciou');
  let p = await outage(a.browser);
  ok(!!p, 'mostrou a tela própria em vez da página da Cloudflare');
  if (p) {
    const v = await view(p); await p.screenshot({ path: '.testshots/queda-1-saiu-do-ar.png' });
    ok(v.kind === 'down' && /saiu do ar/.test(v.title) && v.title.includes('127.0.0.1'), 'título: "O servidor … saiu do ar"', v);
    ok(v.mainIsOfficial && /Ir para resenha\.io/.test(v.official), 'botão principal: "Ir para resenha.io"', v);
    ok(v.other === 'Outro host' && v.retry === 'Tentar de novo', 'outras opções: "Outro host" e "Tentar de novo"', v);
    ok(dead.info >= 4, `tentou o /api/server-info ${dead.info} vezes antes de concluir`);
    // nos testes o servidor vem do LC_TEST_SERVER e o config.json só existe se algo foi gravado: sem arquivo, nada trocou
    const cfgFile = `${DIR}/app1/Resenha/config.json`; const saved = fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, 'utf8')) : null;
    ok(!saved?.server || saved.server === 'http://127.0.0.1:3472', 'o servidor salvo continua o mesmo (nada troca sozinho)', saved?.server);
    // o servidor voltou: "Tentar de novo" abre o app
    dead.mode = 'alive';
    await p.click('#retry');
    const back = await waitPage(a.browser, 'http://127.0.0.1:3472', 25000);
    ok(!!back && await back.evaluate(() => !!document.getElementById('app')), '"Tentar de novo" com o servidor de volta: abre o servidor');
  }
  await a.close(); dead.srv.close();

  console.log('2) página de erro que chega com 200 (não é o app)');
  const d200 = fake(3473, 'dead200');
  a = await openApp('http://127.0.0.1:3473');
  p = await outage(a.browser, 40000);
  ok(!!p && (await view(p)).kind === 'down', 'cai na tela "saiu do ar" mesmo com HTTP 200');
  if (p) {
    await p.click('#other');
    ok(!!await waitPage(a.browser, 'connect.html', 10000), '"Outro host": abre a tela de escolha (hosts recentes e confirmação de host novo)');
  }
  await a.close(); d200.srv.close();

  console.log('3) nome que não existe e a internet também sem resposta');
  a = await openApp('http://servidor-que-nao-existe.invalid', { probeUrl: 'http://127.0.0.1:3479' }); // porta sem ninguém
  p = await outage(a.browser);
  if (p) {
    const v = await view(p); await p.screenshot({ path: '.testshots/queda-3-sem-internet.png' });
    ok((v.kind === 'unknown' || v.kind === 'offline') && !/saiu do ar/.test(v.title + v.text), 'não culpa o servidor (pode ser a internet)', v);
    ok(v.official === null && /internet/i.test(v.title + v.text), 'não oferece o resenha.io e fala da internet', v);
  } else ok(false, 'mostrou a tela para o nome que não existe');
  await a.close();

  console.log('4) servidor saudável com tropeço (502 nas 3 primeiras respostas)');
  const flaky = fake(3474, 'flaky');
  a = await openApp('http://127.0.0.1:3474');
  const app4 = await waitPage(a.browser, 'http://127.0.0.1:3474', 30000);
  await sleep(1500);
  const pages4 = (await a.browser.pages()).map((x) => x.url());
  ok(!!app4 && await app4.evaluate(() => !!document.getElementById('app')), 'abriu o servidor depois do tropeço');
  ok(!pages4.some((u) => u.includes('queda.html') && !u.includes('kind=checking')), 'não declarou queda', pages4);
  await a.close(); flaky.srv.close();

  console.log('5) página do app aberta com o /api/server-info falhando');
  const noInfo = fake(3475, 'appNoInfo');
  a = await openApp('http://127.0.0.1:3475');
  const app5 = await waitPage(a.browser, 'http://127.0.0.1:3475', 20000);
  await sleep(12000); // mais que as tentativas (~8 s)
  const urls5 = (await a.browser.pages()).map((x) => x.url());
  ok(!!app5 && urls5.some((u) => u.startsWith('http://127.0.0.1:3475')) && !urls5.some((u) => u.includes('queda.html')), 'a página do app fica (quem está numa chamada não sai por um tropeço)', urls5);
  await a.close(); noInfo.srv.close();

  console.log('6) servidor que aceita a conexão e nunca responde');
  const socks = new Set(), hang = net.createServer((c) => { socks.add(c); c.on('error', () => { }); c.on('close', () => socks.delete(c)); }).listen(3476, '127.0.0.1');
  const t6 = Date.now();
  a = await openApp('http://127.0.0.1:3476', { env: { LC_TEST_LOAD_MS: '3000' } });
  p = await outage(a.browser, 60000);
  const v6 = p && await view(p);
  ok(!!p && v6.kind === 'down' && /saiu do ar/.test(v6.title), `sem resposta nenhuma: tela "saiu do ar" (em ${Math.round((Date.now() - t6) / 1000)} s), não a janela em branco`, v6 || (await a.browser.pages()).map((x) => x.url()));
  if (p) ok(v6.mainIsOfficial && v6.other === 'Outro host' && v6.retry === 'Tentar de novo', 'com as mesmas opções', v6);
  await a.close(); for (const c of socks) c.destroy(); hang.close();
} catch (e) { console.log('  EXCEÇÃO', e.message); fails++; }
probe.srv.close();
console.log(fails ? `\n${fails} FALHA(S)` : '\nQUEDA DESKTOP OK');
setTimeout(() => process.exit(fails ? 1 : 0), 300);
