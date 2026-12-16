// Pacotes da interface (server/bundle.mjs + server/static.js): a abertura em poucos arquivos em vez de ~130 módulos.
// - a página aponta para app.<hash>.js, um CSS só (ui.<hash>.css) e o modulepreload só dos pedaços da abertura (metas
//   lc-app e lc-boot, que o script do começo do <body> transforma em modulepreload e <script type="module">);
// - sem conta logada, na raiz: só o pacote da tela de entrar (lc-pre, public/preauth.js), sem o app inteiro;
// - os pacotes respondem com cache longo; a abertura tem poucos arquivos; não sobra import de módulo solto (./x.js);
// - num navegador: o app abre só com os pacotes (nenhum módulo solto pedido) e o __lc.import pega a MESMA instância do
//   state.js que o app usa;
// - deploy que muda um módulo (SIGHUP): o pacote dele troca de nome; os da versão anterior continuam servidos
//   (página aberta antes da atualização abrindo uma tela sob demanda).
// Uso: node scripts/static-bundle-test.mjs   (PORT=3438)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import puppeteer from 'puppeteer-core';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(200); } return false; };
const PORT = +(process.env.PORT || 3438), RTC = process.env.RTC_PORT || '41438', DIR = path.resolve('.testdata-staticbundle'), PUB = path.join(DIR, 'public');
fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(DIR, { recursive: true });
fs.cpSync('public', PUB, { recursive: true });
let log = '';
const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, STATIC_BUNDLE: '', STATIC_SQUEEZE: '1', STATIC_SQUEEZE_DELAY_MS: '0', PORT: String(PORT), HTTPS: '0', DATA_DIR: DIR, PUBLIC_DIR: PUB, RTC_PORT: RTC, RTC_IPS: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
process.on('exit', () => { try { srv.kill(); } catch { } });
const BASE = `http://localhost:${PORT}`;
if (!await until(() => fetch(BASE + '/api/server-info').then(() => true, () => false), 30000)) { console.log('servidor não subiu'); process.exit(1); }
const HASHED = /^[\w-]+\.[A-Z0-9]{8}\.(js|css)$/;
const page = async () => {
  const html = await (await fetch(BASE + '/')).text();
  const meta = (n) => new RegExp(`<meta name="${n}" content="([^"]*)">`).exec(html)?.[1];
  return {
    html, ui: meta('lc-ui'), mods: meta('lc-mods'), files: (meta('lc-files') || '').split(' ').filter(Boolean),
    app: (meta('lc-app') || '').slice(1),
    preauth: (meta('lc-pre') || '').split(' ').filter(Boolean).map(f => f.slice(1)),
    // o CSS vem pelo script do index.html (lc-css; na tela de entrar, lc-precss: scripts/precss-test.mjs): nenhum <link> fixo
    css: [...html.matchAll(/<link rel="stylesheet" href="\/([^"]+)">/g)].map(m => m[1]).concat(meta('lc-css') ? [meta('lc-css').slice(1)] : []),
    pre: (meta('lc-boot') || '').split(' ').filter(Boolean).map(f => f.slice(1)),
  };
};
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const bA = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const a = await page();
  ok(HASHED.test(a.app || '') && a.app.startsWith('app.'), 'a página carrega o pacote app.<hash>.js', a.app);
  ok(a.css.length === 1 && HASHED.test(a.css[0]), 'um CSS só (ui.<hash>.css) no lugar dos vários', a.css);
  ok(a.pre.length >= 1 && a.pre.every(f => HASHED.test(f)), 'modulepreload só de pacotes', a.pre.length);
  // até 28: cada tela que baixa sob demanda (Watch Together, controle remoto...) faz o esbuild separar uns pedaços pequenos
  // a mais na abertura, mas o total de bytes cai (o objetivo é não voltar aos ~130 módulos soltos)
  ok(a.pre.length + 2 <= 28, `abertura com poucos arquivos (${a.pre.length + 2})`);
  ok(/^\/lc-mods\.[A-Z0-9]{8}\.js$/.test(a.mods || '') && a.files.includes(a.app) && a.files.includes(a.css[0]), 'lc-mods e lc-files na página', { mods: a.mods, files: a.files.length });
  const r = await fetch(`${BASE}/${a.app}`);
  ok(r.status === 200 && /immutable/.test(r.headers.get('cache-control') || '') && /javascript/.test(r.headers.get('content-type') || ''), 'pacote: 200, JS, cache longo');
  const rc = await fetch(`${BASE}/${a.css[0]}`), cssText = await rc.text();
  ok(rc.status === 200 && /text\/css/.test(rc.headers.get('content-type') || '') && cssText.length > 50000, 'CSS junto: 200, text/css, com o conteúdo dos arquivos', cssText.length);
  // depois de no ar, o servidor recomprime no máximo em segundo plano: menos bytes que a compressão da subida, mesmo conteúdo
  const naRede = async () => { const x = await fetch(`${BASE}/${a.css[0]}`, { headers: { 'accept-encoding': 'br' } }); return { n: +x.headers.get('content-length'), t: await x.text(), tag: x.headers.get('etag') }; };
  const q9 = zlib.brotliCompressSync(Buffer.from(cssText), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: Buffer.byteLength(cssText) } }).length;
  let rede; await until(async () => { rede = await naRede(); return rede.n < q9 * 0.96; }, 30000);
  ok(rede.n > 0 && rede.n < q9 * 0.96 && rede.t === cssText && rede.tag === rc.headers.get('etag'), 'compressão máxima em segundo plano, com o mesmo conteúdo', { antes: q9, agora: rede.n });
  // nenhum import de módulo solto dentro dos pacotes da abertura (seria uma segunda instância)
  const loose = [];
  for (const f of [a.app, ...a.pre]) { const t = await (await fetch(`${BASE}/${f}`)).text(); for (const m of t.matchAll(/(?:from|import)\s*\(?\s*["']\.\/([\w.-]+\.js)["']/g)) if (!HASHED.test(m[1])) loose.push(`${f} -> ${m[1]}`); }
  ok(!loose.length, 'pacotes não importam módulos soltos', loose.slice(0, 5));

  ok(a.preauth[0]?.startsWith('preauth.') && a.preauth.every(f => HASHED.test(f)) && a.preauth.length < a.pre.length, 'tela de entrar com pacote próprio, menor que o do app', a.preauth.length);
  // sem conta logada: baixa só os pacotes da tela de entrar
  const q = await bA.newPage(); const qreqs = [];
  q.on('request', x => { const u = new URL(x.url()); if (/\.js$/.test(u.pathname) && u.origin === BASE) qreqs.push(u.pathname.slice(1)); });
  await q.goto(BASE); await q.waitForSelector('#auth input[autocomplete=username]', { timeout: 15000 }).catch(() => { });
  const extra = qreqs.filter(f => !a.preauth.includes(f) && !/worker|worklet|^sw\.js$|^vendor\//.test(f));
  ok(qreqs.includes(a.preauth[0]) && !qreqs.includes(a.app) && !extra.length, 'sem conta logada: só os pacotes da tela de entrar', extra.slice(0, 5));
  await q.close();

  // no navegador, logado: abre só com pacotes, sem erro, e o __lc.import é a mesma instância do app
  const tok = (await (await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'pacotes', password: 'Teste.senha-123' }) })).json()).token;
  const p = await bA.newPage(); const errs = [], reqs = [];
  await p.evaluateOnNewDocument((x) => { localStorage.lc_token = x; }, tok);
  p.on('pageerror', e => errs.push(e.message)); p.on('request', q => { const u = new URL(q.url()); if (/\.js$/.test(u.pathname) && u.origin === BASE) reqs.push(u.pathname.slice(1)); });
  await p.goto(BASE); await sleep(2500);
  const looseReq = reqs.filter(f => !HASHED.test(f) && !/worker|worklet|^sw\.js$|^vendor\//.test(f));
  ok(!errs.length, 'a página abre sem erro', errs.slice(0, 3));
  ok(!looseReq.length, 'nenhum módulo solto baixado na abertura', looseReq.slice(0, 8));
  const same = await p.evaluate(async () => { const st = await window.__lc.import('state.js'); return st.S === window.__lc.S; }).catch(e => 'erro: ' + e.message);
  ok(same === true, '__lc.import("state.js") devolve a mesma instância que o app usa', same);
  const auth = await p.evaluate(async () => typeof (await window.__lc.import('auth.js')) === 'object').catch(e => 'erro: ' + e.message);
  ok(auth === true, '__lc.import de uma tela sob demanda funciona', auth);

  // deploy: muda um módulo folha só de uma tela sob demanda; o resto dos pacotes mantém o nome
  // (SIGHUP não existe no Windows: lá o kill derruba o servidor; a parte do deploy roda no Linux, como no GitHub)
  if (process.platform === 'win32') throw Object.assign(new Error('skip'), { skip: true });
  const before = new Set(a.files);
  fs.appendFileSync(path.join(PUB, 'radar.js'), '\nexport const __teste = 1;\n');
  srv.kill('SIGHUP');
  ok(await until(async () => (await page()).ui !== a.ui), 'SIGHUP: versão nova');
  const b = await page();
  const kept = b.files.filter(f => before.has(f)), novos = b.files.filter(f => !before.has(f));
  // (o hash de quem importa inclui o nome do importado, então parte dos pacotes troca junto: uma vez por deploy)
  const radar = (x) => x.files.find(f => f.startsWith('radar.'));
  ok(radar(b) && radar(b) !== radar(a) && novos.length < b.files.length, 'o pacote mexido troca de nome', { novos: novos.length, mantidos: kept.length });
  const gone = [...before].filter(f => !b.files.includes(f));
  const old = await Promise.all(gone.map(f => fetch(`${BASE}/${f}`).then(x => x.status)));
  ok(gone.length >= 1 && old.every(s => s === 200), 'pacotes da versão anterior continuam servidos', { gone, old });
} catch (e) { if (e.skip) console.log('  (pulado no Windows: troca de versão por SIGHUP)'); else ok(false, 'erro: ' + e.message); }
await bA.close(); srv.kill();
if (fails) console.log('\n--- log do servidor ---\n' + log.slice(-3000));
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
