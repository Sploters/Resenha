// Aba Arquivos → Excluir: quem enviou, o dono/admin e quem tem cargo com "Gerenciar mensagens" apagam anexo e link;
// membro sem cargo não. Link apagado sai do texto ("[texto](link)" vira só o texto); sem texto nem anexo, a mensagem some.
// Uso: node scripts/files-delete-test.mjs
import { rmRetry } from './rmretry.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3297, BASE = `http://localhost:${PORT}`, DATA = './.testdata-filesdel';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA); fs.mkdirSync(DATA, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC: '0' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, data: await r.json().catch(() => null) }));
const reg = async (u) => { const r = await call('', 'POST', '/register', { username: u, password: 'Teste.senha-123' }); await call(r.data.token, 'PATCH', '/me', {}); return { token: r.data.token, name: u }; };
const up = (tok, name) => fetch(BASE + '/api/upload?name=' + name, { method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': 'text/plain' }, body: 'conteudo ' + name }).then(r => r.json());
try {
  const dono = await reg('dono'), ana = await reg('ana'), mod = await reg('mod'), beto = await reg('beto');
  const g = (await call(dono.token, 'POST', '/guilds', { name: 'Turma' })).data;
  const code = (await call(dono.token, 'POST', `/guilds/${g.id}/invites`, {})).data.code;
  for (const u of [ana, mod, beto]) await call(u.token, 'POST', `/invites/${code}`, {});
  const mem = (await call(dono.token, 'GET', `/guilds/${g.id}/members`)).data.users; for (const u of [ana, mod, beto]) u.user = mem.find(x => x.username === u.name);
  const role = (await call(dono.token, 'POST', `/guilds/${g.id}/roles`, { name: 'Moderação', perms: 8 })).data;
  const mr = await call(dono.token, 'PATCH', `/guilds/${g.id}/members/${mod.user.id}`, { roles: [role.id] });
  ok(mr.status === 200, 'cargo com "Gerenciar mensagens" dado ao mod', mr);
  const ch = (await call(dono.token, 'POST', `/guilds/${g.id}/channels`, { name: 'teste', type: 0 })).data;
  const send = async (tok, body) => (await call(tok, 'POST', `/channels/${ch.id}/messages`, body)).data;
  const media = async () => (await call(dono.token, 'GET', `/media?guild=${g.id}&kind=all`)).data.items;
  const msg = async (id) => (await call(dono.token, 'GET', `/channels/${ch.id}/messages?limit=50`)).data.find(m => m.id === id);

  const m1 = await send(ana.token, { content: 'olha [o site](https://example.com/a) e https://example.org/b', attachments: [await up(ana.token, 'um.txt'), await up(ana.token, 'dois.txt')] });
  ok((await media()).length === 4, '2 anexos e 2 links na aba', (await media()).map(i => i.name));

  let r = await call(beto.token, 'DELETE', `/channels/${ch.id}/messages/${m1.id}/attachments/0`);
  ok(r.status === 403, 'membro sem cargo não exclui anexo de outro', r.status);
  r = await call(beto.token, 'DELETE', `/channels/${ch.id}/messages/${m1.id}/links?url=${encodeURIComponent('https://example.com/a')}`);
  ok(r.status === 403, 'membro sem cargo não exclui link de outro', r.status);

  r = await call(mod.token, 'DELETE', `/channels/${ch.id}/messages/${m1.id}/attachments/0`);
  ok(r.status === 200, 'cargo com permissão exclui anexo', r.status);
  r = await call(mod.token, 'DELETE', `/channels/${ch.id}/messages/${m1.id}/links?url=${encodeURIComponent('https://example.com/a')}`);
  ok(r.status === 200 && (await msg(m1.id)).content === 'olha o site e https://example.org/b', 'cargo exclui link: "[texto](link)" vira o texto', (await msg(m1.id))?.content);
  r = await call(dono.token, 'DELETE', `/channels/${ch.id}/messages/${m1.id}/links?url=${encodeURIComponent('https://example.org/b')}`);
  ok(r.status === 200 && (await msg(m1.id)).content === 'olha o site e', 'dono do servidor exclui link', (await msg(m1.id))?.content);
  r = await call(ana.token, 'DELETE', `/channels/${ch.id}/messages/${m1.id}/attachments/0`);
  ok(r.status === 200, 'quem enviou exclui o próprio anexo', r.status);
  ok((await media()).length === 0, 'aba Arquivos vazia', (await media()).length);
  ok(!!(await msg(m1.id)), 'mensagem com texto fica');

  const m2 = await send(beto.token, { content: '<https://example.net/c>' });
  r = await call(beto.token, 'DELETE', `/channels/${ch.id}/messages/${m2.id}/links?url=${encodeURIComponent('https://example.net/c')}`);
  ok(r.status === 200 && !(await msg(m2.id)), 'quem enviou exclui o próprio link; mensagem só com o link some');
  r = await call(dono.token, 'DELETE', `/channels/${ch.id}/messages/${m1.id}/links?url=${encodeURIComponent('https://naoexiste.com/x')}`);
  ok(r.status === 404, 'link que não está na mensagem: 404', r.status);
} finally { srv.kill(); rmRetry(DATA); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
