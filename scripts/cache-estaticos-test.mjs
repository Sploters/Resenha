// Cache dos estáticos (server/static.js): ícones (/icons), bibliotecas (/vendor) e worklets/workers da raiz citados no
// texto entregue (página, pacotes, módulos soltos) saem com ?v=<versão> e cache longo ("immutable"), como os módulos;
// sem a versão, imagem fica com 1 h de cache e o resto revalida (no-cache). O sw.js nunca ganha versão.
// Uso: node scripts/cache-estaticos-test.mjs
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('cacheest', 3769, 41969);
const get = async (p) => { const r = await fetch(BASE + p); return { st: r.status, cc: r.headers.get('cache-control'), text: /\.(png|jpg|svg|webp|wasm)(\?|$)/.test(p) ? '' : await r.text() }; };
{
  let page = ''; for (let i = 0; i < 100 && !/name="lc-ui"/.test(page); i++) { page = (await get('/')).text; await sleep(200); }
  // página: favicon e ícone com versão
  const fav = /href="(\/icons\/favicon-32\.png\?v=[0-9a-f]{10})"/.exec(page)?.[1];
  ok(!!fav, 'página: favicon com ?v=<versão>', page.match(/\/icons\/[^"]+/g));
  ok((await get(fav)).cc === 'public, max-age=31536000, immutable', 'ícone com a versão: cache longo');
  ok((await get('/icons/favicon-32.png')).cc === 'public, max-age=3600', 'ícone sem versão: 1 h de cache (não mais no-cache)');
  ok((await get('/icons/favicon-32.png?v=velha')).cc === 'public, max-age=3600', 'versão desconhecida: sem cache longo');
  // texto entregue (pacotes, se ligados, e módulos soltos): worklet, biblioteca e ícone com versão
  const files = [...new Set([...(page.match(/\/[\w.-]+\.js(\?v=\w+)?/g) || [])])];
  const lazy = (/name="lc-lazy" content="([^"]*)"/.exec(page)?.[1] || '').split(' ').filter(Boolean).map(x => { const [f, v] = x.split(':'); return `/${f}?v=${v}`; });
  const mods = /name="lc-mods" content="([^"]+)"/.exec(page)?.[1];
  let all = ''; for (const f of [...files, ...lazy, ...(mods ? [mods] : [])]) all += '\n' + (await get(f)).text;
  if (mods) for (const f of (/name="lc-files" content="([^"]+)"/.exec(page)?.[1] || '').split(' ').filter(n => n.endsWith('.js'))) all += '\n' + (await get('/' + f)).text;
  const work = /["'`]\/(agc-worklet\.js\?v=[0-9a-f]{10})["'`]/.exec(all)?.[1], vend = /\/(vendor\/msc\/mediasoup-client\.js\?v=[0-9a-f]{10})/.exec(all)?.[1], icon = /\/(icons\/icon-192\.png\?v=[0-9a-f]{10})/.exec(all)?.[1];
  ok(!!work && !/["'`]\/agc-worklet\.js["'`]/.test(all), 'worklet citado no código com a versão do módulo', work);
  ok(!!vend && !/\/vendor\/msc\/mediasoup-client\.js["'`]/.test(all), 'biblioteca (/vendor) citada com a versão do arquivo', vend);
  ok(!!icon, 'ícone citado no código com a versão', icon);
  ok(/["'`]\/sw\.js["'`]/.test(all) && !/\/sw\.js\?v=/.test(all), 'sw.js continua sem versão (o endereço do service worker não muda)');
  for (const [p, nome] of [[work, 'worklet'], [vend, 'biblioteca'], [icon, 'ícone']]) if (p) ok((await get('/' + p)).cc === 'public, max-age=31536000, immutable', `${nome} com a versão: cache longo`);
  ok((await get('/agc-worklet.js')).cc === 'no-cache', 'worklet sem versão: revalida (no-cache)');
  ok((await get('/vendor/msc/mediasoup-client.js')).cc === 'no-cache', 'biblioteca sem versão: revalida (no-cache)');
  ok((await get('/sw.js')).cc === 'no-cache', 'sw.js: revalida (no-cache)');
}
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
