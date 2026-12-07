// Excluir a própria conta (server/routes/account.js, deleteAccount e POST /api/me/delete), só servidor:
//  - confirmação: sem o nome de usuário digitado recusa (400); senha errada recusa (403); nome sem diferença de maiúsculas;
//  - servidor criado por ela com outros membros: a administração passa ao membro mais antigo (não ao mais novo);
//    servidor só dela: apagado;
//  - mensagens dela somem de vez (servidor e DM), as dos outros ficam; reação dela some; DM só entre as duas some;
//  - arquivos: o anexo e a foto de perfil saem do disco; o arquivo de outra pessoa fica;
//  - nenhuma linha de nenhuma tabela aponta mais para ela; não entra mais (senha nem sessão antiga).
// Uso: node scripts/excluir-conta-test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const BASE = await ownServer('excluir', 3570, 41870), DIR = './.testdata-excluir', PW = 'Teste.senha-123';
const call = async (tok, m, p, body) => {
  const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
const db = () => new DatabaseSync(`${DIR}/resenha.db`, { readOnly: true });
const q = (sql, ...p) => { const d = db(); try { return d.prepare(sql).all(...p); } finally { d.close(); } };
const reg = async (u) => { const r = await call('', 'POST', '/register', { username: u, password: PW }); return { tok: r.j.token, id: q('SELECT id FROM users WHERE username=?', u)[0]?.id }; };
const upload = async (tok, name) => (await (await fetch(BASE + `/api/upload?name=${name}`, { method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': 'image/png' }, body: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, Math.floor(Math.random() * 250)]) })).json()).url;
const onDisk = (url) => fs.existsSync(path.join(DIR, 'uploads', String(url).split('/')[2] || '-'));

await reg('adm'); // primeira conta (administradora da instalação)
const ze = await reg('ze_teste'), bia = await reg('bia'), caio = await reg('caio');
ok(ze.tok && bia.tok && caio.tok, 'contas criadas');

// servidor do Zé com Bia (entra primeiro) e Caio; outro servidor só dele
const g1 = (await call(ze.tok, 'POST', '/guilds', { name: 'Grupo do Zé' })).j, g2 = (await call(ze.tok, 'POST', '/guilds', { name: 'Só o Zé' })).j;
const inv = (await call(ze.tok, 'POST', `/guilds/${g1.id}/invites`)).j.code;
await call(bia.tok, 'POST', `/invites/${inv}`); await sleep(30); await call(caio.tok, 'POST', `/invites/${inv}`);
const text = q('SELECT id FROM channels WHERE guild_id=? AND type=0 ORDER BY position LIMIT 1', g1.id)[0].id;

// mensagens, anexo, reação, foto de perfil e DM
const fZe = await upload(ze.tok, 'ze.png'), fAvatar = await upload(ze.tok, 'avatar.png'), fBia = await upload(bia.tok, 'bia.png');
const mZe = (await call(ze.tok, 'POST', `/channels/${text}/messages`, { content: 'mensagem do Zé', attachments: [{ url: fZe, name: 'ze.png', size: 12, type: 'image/png' }] })).j;
const mBia = (await call(bia.tok, 'POST', `/channels/${text}/messages`, { content: 'mensagem da Bia', attachments: [{ url: fBia, name: 'bia.png', size: 12, type: 'image/png' }] })).j;
await call(ze.tok, 'PUT', `/channels/${text}/messages/${mBia.id}/reactions/${encodeURIComponent('👍')}`);
await call(ze.tok, 'PATCH', '/me', { avatar: fAvatar });
const dm = (await call(ze.tok, 'POST', '/dms', { user_id: bia.id })).j;
await call(ze.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'oi Bia' }); await call(bia.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'oi Zé' });
ok(mZe.id && mBia.id && dm.id && onDisk(fZe) && onDisk(fAvatar) && onDisk(fBia), 'preparo: mensagens, DM e arquivos no disco', { mZe: mZe.id, mBia: mBia.id, dm: dm.id });
ok(q('SELECT COUNT(*) n FROM reactions WHERE user_id=?', ze.id)[0].n === 1 && q('SELECT avatar FROM users WHERE id=?', ze.id)[0].avatar === fAvatar, 'preparo: reação e foto do Zé gravadas');
// fórum: post do Zé com anexo e comentário da Bia com anexo; post da Bia com anexo (fica)
const forum = (await call(ze.tok, 'POST', `/guilds/${g1.id}/channels`, { name: 'Fórum', type: 15 })).j;
const fPost = await upload(ze.tok, 'post.png'), fCom = await upload(bia.tok, 'com.png'), fPostBia = await upload(bia.tok, 'postbia.png');
const att = (url) => [{ url, name: 'x.png', size: 12, type: 'image/png' }];
const pZe = (await call(ze.tok, 'POST', `/forums/${forum.id}/posts`, { title: 'Post do Zé', content: 'texto', attachments: att(fPost) })).j;
const cBia = (await call(bia.tok, 'POST', `/channels/${pZe.id}/messages`, { content: 'comentário da Bia', attachments: att(fCom) })).j;
const pBia = (await call(bia.tok, 'POST', `/forums/${forum.id}/posts`, { title: 'Post da Bia', content: 'texto', attachments: att(fPostBia) })).j;
ok(forum.id && pZe.id && cBia.id && pBia.id && onDisk(fPost) && onDisk(fCom) && onDisk(fPostBia), 'preparo: fórum, posts, comentário e anexos', { forum: forum.id, pZe: pZe.id, cBia: cBia.id, pBia: pBia.id });

// confirmação
ok((await call(ze.tok, 'POST', '/me/delete', { password: PW })).s === 400, 'sem digitar o nome de usuário: recusa');
ok((await call(ze.tok, 'POST', '/me/delete', { password: PW, username: 'bia' })).s === 400, 'com o nome de outra pessoa: recusa');
ok((await call(ze.tok, 'POST', '/me/delete', { password: 'errada', username: 'ze_teste' })).s === 403, 'senha errada: recusa');
ok(q('SELECT COUNT(*) n FROM users WHERE id=?', ze.id)[0].n === 1, 'e a conta continua lá');
const r = await call(ze.tok, 'POST', '/me/delete', { password: PW, username: ' ZE_Teste ' });
ok(r.s === 200, 'senha + nome de usuário (sem diferença de maiúsculas): exclui', r);
await sleep(500); // os arquivos saem do disco logo depois da resposta (fs.unlink)

// o que sobrou
ok(q('SELECT COUNT(*) n FROM users WHERE id=?', ze.id)[0].n === 0, 'a conta sumiu');
ok(q('SELECT owner_id FROM guilds WHERE id=?', g1.id)[0]?.owner_id === bia.id, 'servidor com outros membros: a administração passa à Bia (membro mais antigo), não ao Caio');
ok(q('SELECT COUNT(*) n FROM guilds WHERE id=?', g2.id)[0].n === 0, 'servidor só dele: apagado');
ok(q('SELECT COUNT(*) n FROM messages WHERE author_id=?', ze.id)[0].n === 0, 'nenhuma mensagem dele em lugar nenhum (sem "[apagada]")');
ok(q('SELECT COUNT(*) n FROM messages WHERE id=?', mBia.id)[0].n === 1, 'a mensagem da Bia no servidor fica');
ok(q('SELECT COUNT(*) n FROM reactions WHERE user_id=?', ze.id)[0].n === 0, 'a reação dele some');
ok(q('SELECT COUNT(*) n FROM channels WHERE id=?', dm.id)[0].n === 0, 'a DM só entre os dois some');
ok(!onDisk(fZe) && !onDisk(fAvatar), 'o anexo e a foto de perfil saem do disco');
ok(onDisk(fBia), 'o arquivo da Bia fica');
ok(q('SELECT COUNT(*) n FROM channels WHERE id=?', pZe.id)[0].n === 0 && q('SELECT COUNT(*) n FROM forum_posts WHERE id=?', pZe.id)[0].n === 0 && q('SELECT COUNT(*) n FROM messages WHERE id=?', cBia.id)[0].n === 0, 'post do Zé no fórum some com o canal e os comentários (sem canal órfão)');
ok(!onDisk(fPost) && !onDisk(fCom), 'os anexos do post e do comentário saem do disco');
ok(q('SELECT COUNT(*) n FROM forum_posts WHERE id=?', pBia.id)[0].n === 1 && onDisk(fPostBia), 'o post da Bia e o anexo dele ficam');
ok(!q("SELECT c.id FROM channels c LEFT JOIN forum_posts p ON p.id = c.id WHERE c.type = 11 AND p.id IS NULL").length, 'nenhum canal de post sem post');
{
  const d = db(), left = [];
  try {
    for (const { name } of d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '%fts%' AND name NOT IN ('admin_log', 'audit_log')").all())
      for (const c of d.prepare(`PRAGMA table_info("${name}")`).all()) if (/(^|_)(id|by)$/.test(c.name) && d.prepare(`SELECT COUNT(*) n FROM "${name}" WHERE "${c.name}"=?`).get(ze.id).n) left.push(`${name}.${c.name}`);
  } finally { d.close(); }
  ok(!left.length, 'nenhuma tabela aponta mais para ele (fora os registros de moderação)', left);
}
ok((await call('', 'POST', '/login', { username: 'ze_teste', password: PW })).s === 401, 'não entra mais com a senha');
ok((await call(ze.tok, 'GET', '/sessions')).s === 401, 'a sessão antiga não vale mais');
ok((await call(bia.tok, 'GET', '/sessions')).s === 200, 'a Bia continua entrando');

console.log(fails ? `\n${fails} FALHA(S)` : '\nexcluir-conta-test: tudo ok');
process.exit(fails ? 1 : 0);
