// Busca de GIFs (server/gifs.js) sem "estouro de cache": buscas iguais ao mesmo tempo fazem UMA consulta ao serviço;
// se ela falha, todas recebem o erro e a promessa sai do cache (a busca seguinte consulta de novo e dá certo).
// Serviço de GIFs simulado no formato da KLIPY, lento (400 ms) para as buscas se encontrarem no meio do caminho.
// Uso: node scripts/gifs-junto-test.mjs
// tempo-ci: 10
import http from 'node:http';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const asked = []; let failNext = 0;
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), q = u.searchParams.get('q') || '';
  asked.push(q);
  setTimeout(() => {
    if (q === 'falha' && failNext > 0) { failNext--; res.statusCode = 500; return res.end('{}'); }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ result: true, data: { data: [{ id: 1, slug: 'g1', title: q, type: 'gif', file: { md: { gif: { url: 'http://127.0.0.1/a.gif', width: 10, height: 10, size: 1 } }, sm: { gif: { url: 'http://127.0.0.1/a.gif', width: 10, height: 10, size: 1 } } } }], current_page: 1, per_page: 24, has_next: false } }));
  }, 400);
}).listen(0);
const BASE = await ownServer('gifs-junto', 3635, 41935, { DISCOVER_OFF: '1', KLIPY_API_KEY: 'chave-teste', KLIPY_API_BASE: `http://127.0.0.1:${mock.address().port}` });
const call = (tok, p) => fetch(BASE + '/api' + p, { headers: { authorization: 'Bearer ' + tok } }).then(async r => ({ s: r.status, d: await r.json().catch(() => ({})) }));
const toks = []; for (const n of ['ana', 'beto', 'caio']) toks.push((await (await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: n, password: 'Teste.senha-123' }) })).json()).token);

const r1 = await Promise.all(Array.from({ length: 6 }, (_, i) => call(toks[i % 3], '/gifs/search?q=gato')));
ok(r1.every(r => r.s === 200 && r.d.gifs?.length === 1) && asked.filter(q => q === 'gato').length === 1, '6 buscas iguais juntas: uma consulta ao serviço', { st: r1.map(r => r.s), consultas: asked.filter(q => q === 'gato').length });
const r2 = await call(toks[0], '/gifs/search?q=gato');
ok(r2.s === 200 && asked.filter(q => q === 'gato').length === 1, 'depois, a mesma busca sai do cache');
await Promise.all([call(toks[0], '/gifs/search?q=cachorro'), call(toks[1], '/gifs/search?q=gato%20bravo')]);
ok(asked.includes('cachorro') && asked.includes('gato bravo'), 'buscas diferentes não se misturam');

failNext = 1;
const r3 = await Promise.all(Array.from({ length: 4 }, (_, i) => call(toks[i % 3], '/gifs/search?q=falha')));
ok(r3.every(r => r.s === 502) && asked.filter(q => q === 'falha').length === 1, 'consulta que falha: todas as buscas juntas recebem o erro, com uma consulta só', { st: r3.map(r => r.s) });
const r4 = await call(toks[0], '/gifs/search?q=falha');
ok(r4.s === 200 && asked.filter(q => q === 'falha').length === 2, 'a falha sai do cache: a busca seguinte consulta de novo e dá certo', { st: r4.s });

mock.close();
console.log(fails ? `\n${fails} falha(s)` : '\ngifs-junto: tudo ok');
process.exit(fails ? 1 : 0);
