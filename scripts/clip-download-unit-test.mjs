// Baixar clipe em MP4 (server/routes/clips.js): só quem vê o clipe pede e baixa, o MP4 fica guardado fora de /files e
// sai por link assinado; clipe já MP4 não converte. E "Fixar no meu perfil" desligado: a rota não fixa mais e a
// migração tira o clipe fixado de todos, com o registro para desfazer. Uso: node scripts/clip-download-unit-test.mjs
// tempo-ci: 25
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { rmRetry } from './rmretry.mjs';
const PORT = 3548, BASE = `http://localhost:${PORT}`, DATA = './.testdata-clipdl';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true });
let srv = null;
const start = async () => {
  srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC_PORT: '41548', RTC_IPS: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'ignore'] });
  srv.log = ''; srv.stdout.on('data', (b) => { srv.log += b; });
  for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); return; } catch { await sleep(200); } }
};
const stop = async () => { const p = srv; if (!p) return; const done = new Promise(r => p.once('exit', r)); p.kill(); await Promise.race([done, sleep(5000)]); srv = null; };
const call = (tok, m, p, b, raw, type = 'video/webm') => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': raw ? type : 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: raw || (b ? JSON.stringify(b) : undefined) })
  .then(async r => ({ http: r.status, ...(await r.json().catch(() => ({}))) }));
const U = {};
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-12345' }); U[n] = { tok: r.token, id: (await call(r.token, 'PATCH', '/me', {})).id }; };
// vídeo de verdade (2 s, VP8 + Opus) para o ffmpeg converter; sem ffmpeg na máquina, a conversão fica de fora do teste
const SRC = path.join(DATA, 'fonte.webm');
const ff = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=15', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
  '-t', '2', '-c:v', 'libvpx', '-b:v', '200k', '-c:a', 'libopus', SRC], { windowsHide: true });
const hasFF = ff.status === 0 && fs.existsSync(SRC);
if (!hasFF) console.log('  (sem ffmpeg nesta máquina: a conversão em si fica de fora)');
try {
  await start();
  for (const n of ['alice', 'bruno', 'davi']) await reg(n);
  const g = await call(U.alice.tok, 'POST', '/guilds', { name: 'Jogatina' }), code = (await call(U.alice.tok, 'POST', `/guilds/${g.id}/invites`)).code;
  await call(U.bruno.tok, 'POST', '/invites/' + code);
  const ch = (await call(U.alice.tok, 'GET', `/guilds/${g.id}/channels`)).channels.find(c => c.type === 0);
  const up = await call(U.bruno.tok, 'POST', '/upload?name=x.webm', null, hasFF ? fs.readFileSync(SRC) : Buffer.from('video de mentira para o teste'));
  const clip = (await call(U.bruno.tok, 'POST', `/channels/${ch.id}/clips`, { url: up.url, name: 'x.webm', size: up.size, secs: 2 })).clip;
  ok(!!clip?.id, 'clipe WEBM criado');
  const P = `/clips/${clip.id}/mp4`;
  ok((await call(U.davi.tok, 'POST', P)).http === 404, 'quem não vê o clipe não pede o MP4 (404)');
  ok((await call('', 'POST', P)).http === 401, 'sem login não pede o MP4 (401)');
  // clipe gravado em MP4: baixa o original, nada de converter
  const up4 = await call(U.bruno.tok, 'POST', '/upload?name=y.mp4', null, Buffer.from('mp4 de mentira'), 'video/mp4');
  const c4 = (await call(U.bruno.tok, 'POST', `/channels/${ch.id}/clips`, { url: up4.url, name: 'y.mp4', size: up4.size, secs: 2 })).clip;
  if (c4?.id) ok((await call(U.alice.tok, 'POST', `/clips/${c4.id}/mp4`)).http === 400, 'clipe já MP4: não converte (400)');
  if (hasFF) {
    let r = await call(U.alice.tok, 'POST', P);
    ok(r.http === 200 && ['preparing', 'ready'].includes(r.status), 'pedido aceito: preparando ou pronto', r);
    for (let i = 0; i < 120 && r.http === 200 && r.status === 'preparing'; i++) { await sleep(500); r = await call(U.alice.tok, 'POST', P); }
    ok(r.status === 'ready' && /^\/api\/clips\/[^/]+\/mp4\/[^/]+\/.+\.mp4$/.test(r.url || ''), 'MP4 pronto com link assinado', r.url);
    const f = await fetch(BASE + r.url), body = Buffer.from(await f.arrayBuffer());
    ok(f.status === 200 && /video\/mp4/.test(f.headers.get('content-type') || '') && /attachment/.test(f.headers.get('content-disposition') || ''), 'link baixa o MP4 como anexo', [f.status, f.headers.get('content-type')]);
    ok(body.slice(4, 8).toString() === 'ftyp', 'o arquivo é MP4 de verdade (ftyp)');
    ok(/no-store/.test(f.headers.get('cache-control') || ''), 'sem cache público');
    // o MP4 fica fora de /files: o endereço público do clipe com .mp4 não existe
    const hash = up.url.split('/')[2].replace('.webm', '');
    ok(fs.existsSync(path.join(DATA, 'clip-mp4', hash + '.mp4')), 'MP4 guardado em DATA_DIR/clip-mp4 (para não converter de novo)');
    ok((await fetch(`${BASE}/files/${hash}.mp4/x.mp4`)).status === 404, 'o MP4 não tem endereço público em /files');
    ok((await call(U.bruno.tok, 'POST', P)).status === 'ready', 'segundo pedido: pronto na hora (guardado)');
    // link mexido: outra pessoa, outra assinatura ou outro clipe
    const [, , , , , tk, name] = r.url.split('/'); const [uid, exp, sig] = tk.split('.');
    ok((await fetch(`${BASE}/api/clips/${clip.id}/mp4/${U.davi.id}.${exp}.${sig}/${name}`)).status === 404, 'link com outra pessoa no lugar: 404');
    ok((await fetch(`${BASE}/api/clips/${clip.id}/mp4/${uid}.${exp}.${sig.slice(0, -2)}xx/${name}`)).status === 404, 'assinatura mexida: 404');
    ok((await fetch(`${BASE}/api/clips/${clip.id}/mp4/${uid}.${+exp + 1000}.${sig}/${name}`)).status === 404, 'validade mexida: 404');
    if (c4?.id) ok((await fetch(`${BASE}/api/clips/${c4.id}/mp4/${tk}/${name}`)).status === 404, 'link de um clipe usado em outro: 404');
  }
  // "Fixar no meu perfil" desligado: a rota não fixa mais
  await call(U.bruno.tok, 'PATCH', '/me', { pinned_clip: clip.id });
  await stop();
  const db = new DatabaseSync(path.join(DATA, 'resenha.db'));
  ok(db.prepare('SELECT pinned_clip p FROM users WHERE id=?').get(U.bruno.id)?.p == null, 'PATCH /me não fixa mais clipe no perfil');
  // perfis com clipe fixado de antes: a migração tira de todos e guarda quem tinha qual
  db.prepare('UPDATE users SET pinned_clip=? WHERE id IN (?,?)').run(clip.id, U.alice.id, U.bruno.id); db.close();
  await start(); await stop();
  const db2 = new DatabaseSync(path.join(DATA, 'resenha.db'));
  ok(db2.prepare('SELECT COUNT(*) n FROM users WHERE pinned_clip IS NOT NULL').get().n === 0, 'migração tirou o clipe fixado de todos os perfis');
  ok(db2.prepare('SELECT COUNT(*) n FROM clips').get().n >= 1, 'clipes continuam lá (só desvinculou)');
  db2.close();
  const recs = fs.readdirSync(DATA).filter(f => /^fixados-removidos-.*\.json$/.test(f));
  const rec = recs.length === 1 ? JSON.parse(fs.readFileSync(path.join(DATA, recs[0]), 'utf8')) : null;
  ok(rec?.count === 2 && rec.pins.some(p => p.user_id === U.alice.id && p.pinned_clip === clip.id) && rec.pins.some(p => p.user_id === U.bruno.id), 'registro para desfazer: quem tinha qual clipe', rec?.count);
  ok(fs.existsSync(path.join(DATA, 'uploads', up.url.split('/')[2])), 'arquivo do clipe continua no disco');
  await start(); await stop();
  ok(fs.readdirSync(DATA).filter(f => /^fixados-removidos-/.test(f)).length === 1, 'reiniciar de novo não cria outro registro');
} catch (e) { console.log('  FAIL exceção', e.stack || e); fails++; } finally {
  await stop(); await sleep(300); rmRetry(DATA);
}
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo');
process.exit(fails ? 1 : 0);
