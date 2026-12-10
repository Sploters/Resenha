// Só o build de produção na raiz (server/static.js, server/index.js; pentest ARTEX achados 6 e 14, QA /APP.JS):
// - toda página (inclusive pasta, ex.: /avatars/) é a de produção, com os pacotes app.<hash>.js; nunca o index.html do
//   disco, que carrega os módulos soltos;
// - nenhum .js/.css da raiz sai com os comentários do código-fonte;
// - nome com outras maiúsculas (/APP.JS, /files/<NOME>) não acha o arquivo (o disco do Windows ignora maiúsculas).
// Uso: node scripts/static-prod-test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = await ownServer('staticprod', 3283, 41083);
const get = async (p) => { const r = await fetch(BASE + p, { headers: { 'accept-encoding': 'identity' }, redirect: 'manual' }); return { s: r.status, t: r.headers.get('content-type') || '', b: await r.text() }; };
// os pacotes ficam prontos uma fração de segundo depois de subir
// a página de produção traz o pacote do app na meta lc-app (o script do começo do <body> o carrega; server/static.js)
const PROD = /<meta name="lc-app" content="\/app\.[A-Z0-9]{8}\.js">/;
for (let i = 0; i < 100 && !PROD.test((await get('/')).b); i++) await sleep(200);
const DEV = /src="\/app\.js(\?|")/;

console.log('páginas');
for (const p of ['/', '/avatars/', '/avatars', '/icons/', '/vendor/', '/qualquer/rota', '/u/joao.silva', '/@me']) {
  const r = await get(p);
  ok(r.s === 200 && /text\/html/.test(r.t) && PROD.test(r.b) && !DEV.test(r.b), `${p}: página de produção (pacotes), não a do disco`, { s: r.s, prod: PROD.test(r.b), dev: DEV.test(r.b) });
}

console.log('código sem comentários');
const pub = path.resolve('public'), files = fs.readdirSync(pub).filter((f) => /\.(js|css)$/.test(f));
let leaked = [];
for (const f of files) {
  const src = fs.readFileSync(path.join(pub, f), 'utf8');
  const notes = src.split('\n').map((l) => l.trim()).filter((l) => /^(\/\/|\/\*|\*)\s*\S.{24,}/.test(l)).slice(0, 5).map((l) => l.replace(/^(\/\/|\/\*|\*)\s*/, '').slice(0, 40));
  if (!notes.length) continue;
  const r = await get('/' + f);
  if (r.s === 200 && notes.some((n) => r.b.includes(n))) leaked.push(f);
}
ok(files.length > 50 && leaked.length === 0, `${files.length} arquivos .js/.css da raiz: nenhum sai com os comentários do código-fonte`, leaked.slice(0, 5));

console.log('maiúsculas');
for (const p of ['/APP.JS', '/State.js', '/STYLE.CSS', '/Index.html']) {
  const r = await get(p);
  ok(r.s === 404 || (r.s === 200 && /text\/html/.test(r.t) && PROD.test(r.b)), `${p}: não entrega o arquivo por outro nome`, { s: r.s, t: r.t });
}
const up = path.resolve('.testdata-staticprod', 'uploads'); fs.mkdirSync(up, { recursive: true });
fs.writeFileSync(path.join(up, 'abcdef0123456789abcdef01.txt'), 'oi');
ok((await get('/files/abcdef0123456789abcdef01.txt')).s === 200, '/files/<nome exato>: 200');
ok((await get('/files/ABCDEF0123456789ABCDEF01.TXT')).s === 404, '/files/<NOME EM MAIÚSCULAS>: 404');
console.log(fails ? `\n${fails} FALHA(S)` : '\nstatic-prod-test: tudo ok');
process.exit(fails ? 1 : 0);
