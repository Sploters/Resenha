// Foto de perfil nítida (server/thumbs.js ?c=1 + public/util.js imgUrl(url, lado, true)).
// O avatar é recortado em quadrado/círculo (object-fit: cover). A versão normal cabe o lado MAIOR no tamanho pedido, então
// uma foto em pé de 600x960 pedida em 128 vinha 80x128 e o recorte esticava 80 px até 128 (avatar borrado, bug de 05/12).
// - ?c=1: o lado MENOR fica com pelo menos o tamanho pedido (128 -> 128x205), nunca maior que o original;
// - foto deitada também (o lado menor é a altura);
// - sem c=1 (foto do chat, inteira): continua cabendo o lado maior;
// - o cliente pede c=1 nos avatares e vai até 3x de densidade (antes parava em 2x).
// Sem navegador. Uso: node scripts/avatar-thumbs-test.mjs   (PORT=3477; precisa do ffmpeg)
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(250); } return null; };
const FF = process.env.FFMPEG_PATH || 'ffmpeg';
const PORT = +(process.env.PORT || 3477), RTC = process.env.RTC_PORT || '41477', DIR = path.resolve('.testdata-avthumbs'), BASE = `http://localhost:${PORT}`;
fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(DIR, { recursive: true });

// cliente: o endereço que o avatar pede
globalThis.Element = class { }; globalThis.DocumentFragment = class { };
globalThis.window = globalThis; globalThis.localStorage = { getItem() { return null; }, setItem() { } };
globalThis.document = { documentElement: { classList: { add() { }, toggle() { }, remove() { } }, dataset: {} }, addEventListener() { }, querySelectorAll: () => [], createElement: () => ({ style: {} }) };
globalThis.matchMedia = () => ({ matches: false, addEventListener() { } });
const { imgUrl } = await import('../public/util.js');
const F = '/files/' + 'a'.repeat(24) + '.png/foto.png';
globalThis.devicePixelRatio = 3;
ok(imgUrl(F, 40, true) === `/thumbs/${'a'.repeat(24)}.png?s=120&c=1`, 'avatar em tela 3x: pede 3x e o recorte (c=1)', imgUrl(F, 40, true));
ok(imgUrl(F, 40) === `/thumbs/${'a'.repeat(24)}.png?s=80`, 'foto comum segue até 2x, sem c=1', imgUrl(F, 40));
globalThis.devicePixelRatio = 1;
ok(imgUrl(F, 120, true) === `/thumbs/${'a'.repeat(24)}.png?s=120&c=1`, 'tela 1x: o tamanho mostrado', imgUrl(F, 120, true));
ok(/^\/avatars\/s128\/3\.webp/.test(imgUrl('/avatars/3.png', 120, true)), 'avatar padrão (quadrado) continua nas versões prontas', imgUrl('/avatars/3.png', 120, true));

// servidor: fotos de teste com detalhe (o WebP precisa ficar menor que o PNG)
const TALL = path.join(DIR, 'empe.png'), WIDE = path.join(DIR, 'deitada.png');
execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=600x960', '-frames:v', '1', TALL], { windowsHide: true });
execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=960x600', '-frames:v', '1', WIDE], { windowsHide: true });
const GIFT = path.join(DIR, 'anim.gif');
execFileSync(FF, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=200x320:r=10:d=2', '-vf', 'split[a][b];[a]palettegen[p];[b][p]paletteuse', GIFT], { windowsHide: true });
// tamanho lido do cabeçalho do WebP (o ffprobe do Ubuntu não lê WebP animado: dava 0x0)
const dims = (b) => {
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') return { w: 0, h: 0 };
  const k = b.toString('latin1', 12, 16);
  if (k === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  if (k === 'VP8L') { const v = b.readUInt32LE(21); return { w: (v & 0x3fff) + 1, h: ((v >>> 14) & 0x3fff) + 1 }; }
  return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff }; // 'VP8 '
};
const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT: String(PORT), HTTPS: '0', DATA_DIR: DIR, RTC_PORT: RTC, RTC_IPS: '127.0.0.1' }, stdio: 'ignore' });
process.on('exit', () => { try { srv.kill(); } catch { } });
if (!await until(() => fetch(BASE + '/api/server-info').then(() => true, () => false), 30000)) { console.log('servidor não subiu'); process.exit(1); }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const upload = async (tok, file) => (await fetch(`${BASE}/api/upload?name=${path.basename(file)}`, { method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': 'image/png' }, body: fs.readFileSync(file) })).json();
const get = async (q) => { const r = await fetch(BASE + q); return { r, buf: Buffer.from(await r.arrayBuffer()) }; };
try {
  const reg = await call('', 'POST', '/register', { username: 'perfilado', password: 'Teste.senha-123' });
  const idOf = (up) => /\/files\/([a-f0-9]{24}\.png)\//.exec(up.url || '')?.[1];
  const tall = idOf(await upload(reg.token, TALL)), wide = idOf(await upload(reg.token, WIDE));
  ok(!!tall && !!wide, 'fotos enviadas');
  const a = await get(`/thumbs/${tall}?s=128&c=1`), da = dims(a.buf);
  ok(a.r.headers.get('content-type') === 'image/webp' && /immutable/.test(a.r.headers.get('cache-control') || ''), 'recorte: WebP com cache longo', a.r.headers.get('content-type'));
  ok(da.w === 128 && da.h === 205, 'foto em pé, s=128&c=1: 128 de largura (lado menor), proporção mantida', da);
  ok(fs.existsSync(path.join(DIR, 'uploads', tall + '.c128.webp')), 'arquivo próprio do recorte (.c128.webp)');
  const b = await get(`/thumbs/${tall}?s=128`), db = dims(b.buf);
  ok(db.w === 80 && db.h === 128, 'sem c=1 (foto inteira): lado maior em 128, como antes', db);
  const c = await get(`/thumbs/${wide}?s=96&c=1`), dc = dims(c.buf);
  ok(dc.h === 96 && dc.w === 154, 'foto deitada, s=96&c=1: 96 de altura (lado menor)', dc);
  const d = await get(`/thumbs/${tall}?s=1600&c=1`);
  const dd = d.r.headers.get('content-type') === 'image/webp' ? dims(d.buf) : { w: 600, h: 960, original: true };
  ok(dd.w <= 600 && dd.h <= 960, 'nunca maior que o original', dd);
  // foto de perfil animada (GIF em pé): o WebP animado do recorte também garante o lado menor
  const gUp = await (await fetch(`${BASE}/api/upload?name=anim.gif`, { method: 'POST', headers: { authorization: 'Bearer ' + reg.token, 'content-type': 'image/gif' }, body: fs.readFileSync(GIFT) })).json();
  const gid = /\/files\/([a-f0-9]{24}\.gif)\//.exec(gUp.url || '')?.[1];
  const g = await until(async () => { const x = await fetch(`${BASE}/thumbs/${gid}?s=64&c=1`); return x.headers.get('content-type') === 'image/webp' ? Buffer.from(await x.arrayBuffer()) : null; }, 60000);
  const dg = g ? dims(g) : null;
  ok(!!dg && dg.w === 64 && dg.h === 102 && fs.existsSync(path.join(DIR, 'uploads', gid + '.ac64.webp')), 'GIF em pé, s=64&c=1: WebP animado com 64 de largura (.ac64.webp)', dg);
} catch (e) { ok(false, 'erro: ' + e.message); }
srv.kill(); await sleep(300); fs.rmSync(DIR, { recursive: true, force: true });
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
