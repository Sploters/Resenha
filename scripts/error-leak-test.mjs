// Erro não mostra detalhes internos: endereço malformado (ex.: /%zz) responde 400 genérico, e nenhum erro que escapa de
// uma rota (JSON inválido, corpo grande demais, erro inesperado) devolve a pilha ou os caminhos do servidor, com ou sem
// NODE_ENV=production (antes o tratador padrão do Express mostrava os dois). Uso: node scripts/error-leak-test.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { rmRetry } from './rmretry.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const ROOT = path.resolve('.'), LEAK = [/\n\s+at /, /\bat [\w.<>]+ \(/, /node_modules/, /server[\\/]/, /[A-Z]:\\/, /\/home\/|\/app\//, /URIError|SyntaxError|PayloadTooLarge|Error:/];
const leaks = (b) => LEAK.filter((re) => re.test(b)).map(String).concat(b.includes(ROOT) ? ['raiz do projeto'] : []);

for (const env of ['', 'production']) {
  console.log(`NODE_ENV=${env || '(nenhum)'}`);
  const PORT = 3423, DATA = './.testdata-errleak';
  rmRetry(DATA);
  const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, NODE_ENV: env, PORT: String(PORT), HTTPS: '0', DATA_DIR: DATA, EXIT_WITH_PARENT: '1' }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 300; i++) { try { await fetch(`http://localhost:${PORT}/api/server-info`); break; } catch { await sleep(100); } }
    const req = (p, method = 'GET', headers = {}, body = null) => new Promise((res) => {
      const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers }, (x) => { let b = ''; x.on('data', (d) => { b += d; }).on('end', () => res({ s: x.statusCode, b })); });
      r.on('error', (e) => res({ s: 0, b: String(e) })); if (body) r.write(body); r.end();
    });
    for (const [p, want] of [['/api/%zz', 404], ['/%zz', 400], ['/x/%E0%A4%A', 400], ['/files/%zz', 400], ['/files/%zz/nome', 400], ['/app.js%zz', 400]]) {
      const r = await req(p);
      ok(r.s === want && !leaks(r.b).length, `GET ${p} → ${want}, sem detalhes internos`, { s: r.s, vazou: leaks(r.b), b: r.b.slice(0, 80) });
    }
    const j = await req('/api/login', 'POST', { 'content-type': 'application/json' }, '{"username":');
    ok(j.s === 400 && !leaks(j.b).length, 'JSON inválido → 400, sem detalhes internos', { s: j.s, vazou: leaks(j.b), b: j.b.slice(0, 80) });
    const big = await req('/api/login', 'POST', { 'content-type': 'application/json' }, JSON.stringify({ x: 'a'.repeat(2 << 20) }));
    ok(big.s === 413 && !leaks(big.b).length, 'corpo grande demais → 413, sem detalhes internos', { s: big.s, vazou: leaks(big.b), b: big.b.slice(0, 80) });
    ok((await req('/app.js')).s === 200 && (await req('/')).s === 200, 'páginas normais continuam 200');
  } finally { srv.kill(); await sleep(500); }
}

console.log('tratador de erros, sem servidor (erro inesperado de uma rota)');
const { errorHandler } = await import('../server/httperror.js').catch(() => ({}));
ok(typeof errorHandler === 'function', 'server/httperror.js exporta errorHandler');
if (errorHandler) {
  const fake = (p) => { const r = { p, code: 0, body: '', headersSent: false, logs: [] }; r.res = { get headersSent() { return r.headersSent; }, status(c) { r.code = c; return this; }, type() { return this; }, set() { return this; }, json(o) { r.body = JSON.stringify(o); return this; }, send(b) { r.body = String(b); return this; } }; r.req = { method: 'GET', path: p, originalUrl: p, socket: { destroy() { r.destroyed = true; } } }; return r; };
  const log = console.error; const logged = []; console.error = (...a) => logged.push(a.join(' '));
  const boom = new Error('falha interna em ' + ROOT + '/server/x.js'), a = fake('/api/qualquer'), b = fake('/pagina');
  errorHandler(boom, a.req, a.res, () => { }); errorHandler(boom, b.req, b.res, () => { });
  const c = fake('/x'); c.headersSent = true; errorHandler(boom, c.req, c.res, () => { });
  console.error = log;
  ok(a.code === 500 && /^\{"error":"[^"]+"\}$/.test(a.body) && !leaks(a.body).length && !a.body.includes('falha interna'), 'API: 500 com { error } genérico, sem a mensagem nem a pilha', a.body);
  ok(b.code === 500 && !leaks(b.body).length && !b.body.includes('falha interna'), 'página: 500 genérico, sem a mensagem nem a pilha', b.body);
  ok(c.destroyed && !c.body, 'resposta já começada: só fecha a conexão');
  ok(logged.some((l) => l.includes('falha interna')), 'o detalhe vai só para o log do servidor');
}
console.log(fails ? `\n${fails} FALHA(S)` : '\nerror-leak-test: tudo ok');
process.exit(fails ? 1 : 0);
