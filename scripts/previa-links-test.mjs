// Prévia dos links no WhatsApp/Discord (server/preview.js): as tags og:/twitter: saem no HTML da rota, sem JavaScript.
// Confere: convite que vale mostra nome, descrição e o banner do "Sobre nós" (og:image absoluta em /og/, JPEG); sem
// banner, a imagem padrão; convite vencido, inválido e /s/ de servidor privado: a prévia genérica do Resenha; /s/ de
// servidor público mostra o servidor; texto com aspas e < > vai escapado; a imagem padrão existe e é leve.
// Uso: node scripts/previa-links-test.mjs
// tempo-ci: 15
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('previa-links', 3597, 41897);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); return { n, tok: r.token }; };
const page = async (p) => { const r = await fetch(BASE + p); return { s: r.status, b: await r.text() }; };
const meta = (html, k) => (new RegExp(`<meta (?:property|name)="${k}" content="([^"]*)">`).exec(html) || [])[1];

const ana = await reg('ana');
const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma "do" <Zé>' });
const inv = await call(ana.tok, 'POST', `/guilds/${g.id}/invites`, {});
// sem banner: nome, "N membros" e a imagem padrão
let r = await page('/invite/' + inv.code);
ok(r.s === 200 && /<div id="app"|<script/.test(r.b), 'a rota do convite segue sendo a página do app');
ok(meta(r.b, 'og:title') === 'Turma &quot;do&quot; &lt;Zé&gt;' && /<title>Turma &quot;do&quot; &lt;Zé&gt; · Resenha<\/title>/.test(r.b), 'og:title com o nome do servidor, escapado', meta(r.b, 'og:title'));
ok(/1 membro/.test(meta(r.b, 'og:description') || ''), 'sem descrição: "1 membro"', meta(r.b, 'og:description'));
ok(/^https?:\/\/[^/]+\/og-resenha\.jpg$/.test(meta(r.b, 'og:image') || '') && meta(r.b, 'twitter:card') === 'summary_large_image', 'sem banner: imagem padrão em URL absoluta', meta(r.b, 'og:image'));
// com o banner e o texto do "Sobre nós"
const db = new DatabaseSync('./.testdata-previa-links/resenha.db');
const up = fs.readdirSync('./.testdata-previa-links').includes('uploads') ? './.testdata-previa-links/uploads' : null;
const hex = 'ab'.repeat(12) + '.png', dir = up || './.testdata-previa-links/uploads';
fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync('public/icons/icon-512.png', dir + '/' + hex);
db.prepare('INSERT INTO guild_welcome(guild_id, blocks, updated_at) VALUES(?,?,?)').run(g.id, JSON.stringify([{ type: 'about', w: 'full', img: `/files/${hex}/banner.png`, text: 'A melhor turma de jogos.' }]), Date.now());
r = await page('/invite/' + inv.code);
ok(meta(r.b, 'og:description') === 'A melhor turma de jogos.', 'descrição: o texto do "Sobre nós"', meta(r.b, 'og:description'));
ok(new RegExp(`^https?://[^/]+/og/${hex}$`).test(meta(r.b, 'og:image') || ''), 'og:image: o banner do "Sobre nós" pela rota /og/', meta(r.b, 'og:image'));
const im = await fetch(BASE + '/og/' + hex, { redirect: 'manual' });
ok((im.status === 200 && im.headers.get('content-type') === 'image/jpeg') || (im.status === 302 && im.headers.get('location') === '/og-resenha.jpg'), 'a imagem sai em JPEG (ou, sem ffmpeg, a padrão)', { s: im.status, t: im.headers.get('content-type') });
ok((await fetch(BASE + '/og/%2e%2e%2fresenha.db')).status === 404 && (await fetch(BASE + '/og/x.png')).status === 404, 'rota /og/ só aceita arquivo de imagem enviado');
// descrição do servidor público vence o "Sobre nós"
db.prepare('UPDATE guilds SET description=? WHERE id=?').run('Servidor aberto da turma', g.id);
r = await page('/invite/' + inv.code);
ok(meta(r.b, 'og:description') === 'Servidor aberto da turma', 'com descrição do servidor, ela vai na prévia', meta(r.b, 'og:description'));
// vencido e inválido: genérica
db.prepare('UPDATE invites SET expires_at=? WHERE code=?').run(Date.now() - 1000, inv.code);
r = await page('/invite/' + inv.code);
ok(meta(r.b, 'og:title') === 'Resenha' && /og-resenha\.jpg$/.test(meta(r.b, 'og:image') || '') && !/Turma/.test(r.b), 'convite vencido: prévia genérica, sem nada do servidor', meta(r.b, 'og:title'));
r = await page('/invite/naoexiste123');
ok(meta(r.b, 'og:title') === 'Resenha' && !/Turma/.test(r.b), 'convite inválido: prévia genérica');
// /s/<id>: privado não mostra; público mostra
r = await page('/s/' + g.id);
ok(meta(r.b, 'og:title') === 'Resenha' && !/Turma/.test(r.b), 'link /s/ de servidor privado: prévia genérica');
db.prepare("UPDATE guilds SET access_mode='public' WHERE id=?").run(g.id);
r = await page('/s/' + g.id);
ok(/^Turma/.test(meta(r.b, 'og:title') || '') && /og\//.test(meta(r.b, 'og:image') || ''), 'link /s/ de servidor público: prévia do servidor', meta(r.b, 'og:title'));
r = await page('/');
ok(!/og:title/.test(r.b), 'a página inicial continua igual (sem as tags)');
const def = await fetch(BASE + '/og-resenha.jpg');
const size = (await def.arrayBuffer()).byteLength;
ok(def.status === 200 && /image\/jpeg/.test(def.headers.get('content-type') || '') && size < 150e3, 'imagem padrão: JPEG leve', { s: def.status, size });
console.log(fails ? `\n${fails} FALHA(S)` : '\nprevia-links-test: tudo ok');
process.exit(fails ? 1 : 0);
