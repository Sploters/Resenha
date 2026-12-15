// Comentários nos clipes (server/routes/clips.js): a permissão de ver o clipe vale em tudo (listar, comentar, apagar,
// contador e aviso ao vivo) e quem apaga o quê (o autor o seu; dono do servidor e quem gerencia mensagens, qualquer um).
// Só API e conexão ao vivo, sem navegador. Uso: node scripts/clip-comments-unit-test.mjs
// tempo-ci: 20
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import WebSocket from 'ws';
import { rmRetry } from './rmretry.mjs';
const PORT = 3546, BASE = `http://localhost:${PORT}`, DATA = './.testdata-clipcom';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
fs.rmSync(DATA, { recursive: true, force: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, WS_URL_TOKEN: '1', PORT, HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41546', RTC_IPS: '127.0.0.1' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b, raw) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': raw ? 'video/webm' : 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: raw || (b ? JSON.stringify(b) : undefined) })
  .then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
const U = {};
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-12345' }); U[n] = { tok: r.token, id: (await call(r.token, 'PATCH', '/me', {})).id, ev: [] }; };
const connect = (n) => new Promise(res => {
  const u = U[n]; u.ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + u.tok);
  u.ws.on('message', raw => { const m = JSON.parse(raw); if (m.t === 'READY') res(); else if (/^CLIP_COMMENT_/.test(m.t)) u.ev.push({ t: m.t, ...m.d }); });
});
const evs = (n, t) => U[n].ev.filter(e => e.t === t);
const clear = () => { for (const u of Object.values(U)) u.ev = []; };
try {
  for (const n of ['alice', 'bruno', 'carla', 'davi']) await reg(n);
  const g = await call(U.alice.tok, 'POST', '/guilds', { name: 'Jogatina' }), code = (await call(U.alice.tok, 'POST', `/guilds/${g.id}/invites`)).code;
  for (const n of ['bruno', 'carla']) await call(U[n].tok, 'POST', '/invites/' + code);
  const ch = (await call(U.alice.tok, 'GET', `/guilds/${g.id}/channels`)).channels.find(c => c.type === 0);
  const up = await call(U.bruno.tok, 'POST', '/upload?name=x.webm', null, Buffer.from('video de mentira para o teste'));
  const clip = (await call(U.bruno.tok, 'POST', `/channels/${ch.id}/clips`, { url: up.url, name: 'x.webm', size: up.size, secs: 10 })).clip;
  ok(!!clip?.id && clip.comments === 0, 'clipe criado com contador de comentários zerado', clip?.comments);
  for (const n of Object.keys(U)) await connect(n);
  const P = `/clips/${clip.id}/comments`;

  // ---------- comentar, listar, contador ----------
  const raw = 'oi <b>negrito</b> & <img src=x onerror=alert(1)>';
  const c1 = await call(U.bruno.tok, 'POST', P, { content: '  ' + raw + '  ' });
  ok(c1.status === 200 && c1.comment.content === raw && c1.comment.author.id === U.bruno.id && c1.count === 1, 'comenta; o texto volta como foi escrito (a tela mostra como texto)', c1.comment?.content);
  const c2 = await call(U.carla.tok, 'POST', P, { content: 'valeu' });
  ok(c2.count === 2, 'segundo comentário: contador 2');
  ok((await call(U.bruno.tok, 'POST', P, { content: '   ' })).status === 400, 'comentário vazio é recusado');
  ok((await call(U.bruno.tok, 'POST', P, { content: 'x'.repeat(501) })).status === 400, 'mais de 500 caracteres é recusado');
  const l1 = await call(U.alice.tok, 'GET', P);
  ok(l1.count === 2 && l1.comments.map(c => c.id).join() === [c1.comment.id, c2.comment.id].join() && l1.more === false, 'lista em ordem, do mais antigo ao mais novo', l1.comments?.map(c => c.content));
  ok((await call(U.alice.tok, 'GET', `/clips/${clip.id}`)).comments === 2, 'contador no clipe');
  ok((await call(U.alice.tok, 'GET', `/guilds/${g.id}/clips`)).clips[0].comments === 2, 'contador na galeria');
  await sleep(200);
  ok(evs('alice', 'CLIP_COMMENT_CREATE').length === 2 && evs('carla', 'CLIP_COMMENT_CREATE')[0]?.comment?.id === c1.comment.id && evs('carla', 'CLIP_COMMENT_CREATE')[1]?.count === 2, 'quem vê o clipe recebe os comentários na hora, com o contador');
  ok(U.davi.ev.length === 0, 'quem não é do servidor não recebe nada');
  // quem não é do servidor: nada
  ok((await call(U.davi.tok, 'GET', P)).status === 404 && (await call(U.davi.tok, 'POST', P, { content: 'oi' })).status === 404
    && (await call(U.davi.tok, 'DELETE', `${P}/${c1.comment.id}`)).status === 404 && (await call(U.davi.tok, 'GET', `/clips/${clip.id}`)).status === 404, 'quem não vê o clipe não lista, não comenta, não apaga e não vê o contador');

  // ---------- quem apaga o quê ----------
  clear();
  ok((await call(U.carla.tok, 'DELETE', `${P}/${c1.comment.id}`)).status === 403, 'membro comum não apaga o comentário de outro');
  ok((await call(U.bruno.tok, 'DELETE', `${P}/${c2.comment.id}`)).status === 403, 'nem o autor do clipe apaga o comentário de outro');
  const d1 = await call(U.bruno.tok, 'DELETE', `${P}/${c1.comment.id}`);
  ok(d1.status === 200 && d1.count === 1, 'o autor apaga o próprio comentário', d1);
  ok((await call(U.bruno.tok, 'DELETE', `${P}/${c1.comment.id}`)).status === 404, 'apagado não existe mais');
  ok((await call(U.alice.tok, 'DELETE', `${P}/${c2.comment.id}`)).count === 0, 'o dono do servidor apaga o comentário de outro');
  const mod = await call(U.alice.tok, 'POST', `/guilds/${g.id}/roles`, { name: 'Moderação', perms: 8 }); // gerenciar mensagens
  await call(U.alice.tok, 'PATCH', `/guilds/${g.id}/members/${U.carla.id}`, { roles: [mod.id] });
  const c3 = await call(U.bruno.tok, 'POST', P, { content: 'do bruno' });
  ok((await call(U.carla.tok, 'DELETE', `${P}/${c3.comment.id}`)).status === 200, 'moderação (gerenciar mensagens) apaga o comentário de outro');
  await sleep(200);
  ok(evs('alice', 'CLIP_COMMENT_DELETE').map(e => e.id).join() === [c1.comment.id, c2.comment.id, c3.comment.id].join() && evs('alice', 'CLIP_COMMENT_DELETE').at(-1).count === 0, 'apagar avisa na hora, com o contador');

  // ---------- servidor privado: carla deixa de ver o clipe (cargo de moderação sem "Ver os canais") ----------
  await call(U.alice.tok, 'PATCH', `/guilds/${g.id}/everyone`, { view: false });
  const membro = await call(U.alice.tok, 'POST', `/guilds/${g.id}/roles`, { name: 'Membro', perms: 0 });
  await call(U.alice.tok, 'PATCH', `/roles/${membro.id}`, { ch_allow: 64 });
  await call(U.alice.tok, 'PATCH', `/guilds/${g.id}/members/${U.bruno.id}`, { roles: [membro.id] });
  clear();
  const c4 = await call(U.bruno.tok, 'POST', P, { content: 'só para quem vê' });
  ok(c4.status === 200, 'quem tem o cargo que vê os canais comenta', c4.status);
  ok((await call(U.carla.tok, 'GET', P)).status === 404 && (await call(U.carla.tok, 'POST', P, { content: 'oi' })).status === 404, 'sem ver o clipe: não lista nem comenta');
  ok((await call(U.carla.tok, 'DELETE', `${P}/${c4.comment.id}`)).status === 404, 'sem ver o clipe: nem a moderação apaga');
  ok((await call(U.carla.tok, 'GET', `/clips/${clip.id}`)).status === 404, 'sem ver o clipe: sem o clipe nem o contador');
  const gl = await call(U.carla.tok, 'GET', `/guilds/${g.id}/clips`);
  ok(!gl.clips?.length || gl.clips.every(c => c.comments == null), 'na galeria, o contador não aparece para quem não vê o clipe', gl.clips?.map(c => c.comments));
  ok((await call(U.alice.tok, 'DELETE', `${P}/${c4.comment.id}`)).status === 200, 'o dono apaga');
  await sleep(200);
  ok(evs('bruno', 'CLIP_COMMENT_CREATE').length === 1 && evs('bruno', 'CLIP_COMMENT_DELETE').length === 1, 'quem vê recebe o novo e o apagado');
  ok(U.carla.ev.length === 0 && U.davi.ev.length === 0, 'quem não vê o clipe não recebe nenhum aviso', U.carla.ev.map(e => e.t));

  // ---------- limite de frequência ----------
  const st = [];
  for (let i = 0; i < 7; i++) st.push((await call(U.alice.tok, 'POST', P, { content: 'rajada ' + i })).status);
  ok(st.slice(0, 6).every(s => s === 200) && st[6] === 429, 'mais de 6 comentários em 30 s: espera', st);
  const l2 = await call(U.alice.tok, 'GET', P);
  ok(l2.count === 6 && l2.comments.length === 6, 'contador e lista batem', l2.count);
} catch (e) { console.log('  FAIL exceção', e.stack || e); fails++; } finally {
  for (const u of Object.values(U)) u.ws?.close();
  srv.kill(); await sleep(300); rmRetry(DATA);
}
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo');
process.exit(fails ? 1 : 0);
