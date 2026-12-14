// Canal de atualização do app de PC (server/desktopupdate.js), sem rede, com um GitHub de mentira: a 1ª consulta busca a
// release e as assinaturas; as seguintes, com nada novo, fazem um pedido só (304) e repetem a mesma resposta; pedidos
// juntos dividem a consulta; versão nova aparece na consulta seguinte, com a assinatura dela; GitHub fora do ar mantém a última.
// Uso: node scripts/desktop-update-unit-test.mjs
import https from 'node:https'; import fs from 'node:fs'; import { Readable } from 'node:stream'; import { EventEmitter } from 'node:events';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const DIR = './.testdata-updunit'; fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(DIR);
process.env.DESKTOP_ASAR = '1'; delete process.env.GITHUB_TOKEN;
const rel = (v, id, pre = '') => ({ tag_name: (pre ? 'next-v' : 'v') + v, prerelease: !!pre, draft: false, assets: [`Resenha-${pre}Setup-${v}.exe`, `Resenha-app-${v}.asar`].flatMap((n, i) => [{ id: id + i * 2, name: n, size: 1000 + i }, { id: id + i * 2 + 1, name: n + '.sig', size: 300 }]) });
let latest = rel('1.0.1', 100), nexts = [rel('0.1.0', 500, 'Next-'), latest], down = false, log = [];
https.get = (u, o, cb) => {
  const p = u.pathname + u.search, req = new EventEmitter(); req.destroy = () => { };
  log.push(p.replace('/repos/Sploters/Resenha', ''));
  setTimeout(() => {
    if (down) return req.emit('error', new Error('sem rede'));
    const sig = /assets\/(\d+)/.exec(p), body = JSON.stringify(sig ? { sig: sig[1] } : p.includes('per_page') ? nexts : latest), etag = `"${body.length}-${latest.tag_name}"`;
    const same = !sig && o.headers['If-None-Match'] === etag, r = Readable.from(same ? [] : [Buffer.from(body)]);
    r.statusCode = same ? 304 : 200; r.headers = sig ? {} : { etag }; cb(r);
  }, 5);
  return req;
};
const routes = {}; const { mountDesktopUpdate } = await import('../server/desktopupdate.js');
mountDesktopUpdate({ get: (p, h) => { routes[p] = h; } }, DIR);
let shift = 0; const real = Date.now; Date.now = () => real() + shift;
const ask = (p = '/api/desktop/update') => new Promise((r) => routes[p]({ params: {} }, { set: () => { }, json: r }));
const during = async (fn) => { log = []; const r = await fn(); return [r, log]; };

const [a, la] = await during(() => ask());
ok(a.version === '1.0.1' && a.signature?.sig === '101' && a.asar?.signature?.sig === '103' && la.length === 3, 'a 1ª consulta traz a versão e as duas assinaturas', la);
const [, lb] = await during(() => ask()); ok(lb.length === 0, 'logo depois: resposta guardada, nenhum pedido ao GitHub');
shift += 3 * 60e3;
const [c, lc] = await during(() => ask());
ok(lc.length === 1 && JSON.stringify(c) === JSON.stringify(a), 'mais tarde, nada novo: um pedido só e a mesma resposta', lc);
shift += 3 * 60e3;
const [d, ld] = await during(() => Promise.all([ask(), ask(), ask()]));
ok(ld.length === 1 && d.every(x => x.version === '1.0.1'), 'três pedidos juntos: uma consulta só', ld);
latest = rel('1.0.2', 200); shift += 3 * 60e3;
const [e, le] = await during(() => ask());
ok(e.version === '1.0.2' && e.signature?.sig === '201' && e.asar?.signature?.sig === '203' && le.length === 3, 'versão nova: aparece já nesta consulta, com as assinaturas dela', le);
down = true; shift += 3 * 60e3;
ok((await ask()).version === '1.0.2', 'GitHub fora do ar: continua a última versão conhecida');
down = false; shift += 3 * 60e3;
const [n, ln] = await during(() => ask('/api/desktop-next/update')); shift += 3 * 60e3; const [n2, ln2] = await during(() => ask('/api/desktop-next/update'));
ok(n.version === '0.1.0' && !n.asar && JSON.stringify(n2) === JSON.stringify(n) && ln.length === 2 && ln2.length === 1, 'canal do Next: o mesmo, sem .asar', [ln.length, ln2.length]);
Date.now = real; fs.rmSync(DIR, { recursive: true, force: true });
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
