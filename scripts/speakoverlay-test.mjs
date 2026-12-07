// Painel "quem está falando" por cima do jogo (I1): desktop/speakoverlay.js + lc-audio --serve de verdade. Fora do Windows
// o programa anota cada estado em LC_OVERLAY_TEST (o desenho em si é testado pelo cargo test e pelo --overlay-preview).
// Confere: some com a Resenha na frente e volta quando ela sai; só repassa quando muda; avatar vai antes do estado (uma vez);
// o programa reabriu: avatar e estado de novo; "só quem fala" e o limite de 8 com "+N"; desligar esconde.
// Uso: (cd native/lc-audio && cargo build) && node scripts/speakoverlay-test.mjs
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
// o mais novo entre release e debug: um release velho não passa na frente do debug que acabou de ser compilado
const exe = ['release', 'debug'].map(k => path.resolve(`native/lc-audio/target/${k}/lc-audio`)).filter(f => fs.existsSync(f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
if (!exe) { console.error('falta o lc-audio (cargo build em native/lc-audio)'); process.exit(2); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overlay-')), LOG = path.join(dir, 'overlay.log');
const env = { ...process.env, LC_OVERLAY_TEST: LOG };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const lines = () => { try { return fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const procs = [];
const { createHelper } = require('../desktop/helper.js');
const { createSpeakOverlay } = require('../desktop/speakoverlay.js');
const h = createHelper({ exe, spawnFn: (c, a, o) => { const p = spawn(c, a, { windowsHide: true, ...o, env }); procs.push(p); return p; }, retryMs: 100 });
let focused = false;
const ov = createSpeakOverlay({ helper: () => h, focused: () => focused });
// PNG 2×2 de verdade (zlib + CRC do Node)
import zlib from 'node:zlib';
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 6;
const raw = Buffer.from([0, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255, 255]);
const avatarB64 = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
try {
  const capable = await ov.capable();
  ok(capable === true, 'programa nativo sabe desenhar o painel');
  // lc-audio compilado antes do painel (overlay.rs): diz isso em vez de seguir e cair num TypeError mais abaixo
  if (capable !== true) throw new Error(`${path.relative('.', exe)} não anuncia o painel ("overlay" no hello): programa antigo? Recompile com cargo build --release em native/lc-audio`);
  const people = [{ id: 'a', name: 'Ana', speaking: true, color: '#23a55a' }, { id: 'b', name: 'Beto', speaking: false }];
  ov.avatar('a', avatarB64);
  ov.set({ on: true, corner: 'br', people, note: '' }); await sleep(400);
  let L = lines();
  ok(L.length === 1 && L[0].shown && L[0].corner === 'br' && L[0].rows.map(r => r.name).join() === 'Ana,Beto', 'mostra a sala', L);
  ok(L[0].rows[0].avatar === true && L[0].rows[1].avatar === false, 'avatar chegou antes do estado (e só de quem mandou)', L[0]?.rows);
  ov.set({ on: true, corner: 'br', people, note: '' }); await sleep(300);
  ok(lines().length === 1, 'estado igual não é repassado');
  for (let i = 0; i < 10; i++) ov.set({ on: true, corner: 'br', people: [{ ...people[0], speaking: i % 2 === 0 }, people[1]], note: '' });
  await sleep(400);
  ok(lines().length <= 3, 'rajada de mudanças: no máximo ~10 por segundo', lines().length);
  ok(lines().at(-1).rows[0].speaking === false, 'o último estado sempre chega');
  focused = true; ov.refresh(); await sleep(300);
  ok(lines().at(-1).shown === false, 'Resenha na frente: o painel some');
  focused = false; ov.refresh(); await sleep(300);
  ok(lines().at(-1).shown === true, 'Resenha saiu da frente: volta');
  ov.set({ on: true, only: true, people, note: '' }); await sleep(300);
  ok(lines().at(-1).rows.map(r => r.name).join() === 'Ana', '"só quem fala"');
  ov.set({ on: true, people: Array.from({ length: 11 }, (_, i) => ({ id: 'p' + i, name: 'P' + i })), note: 'Ana entrou' }); await sleep(300);
  ok(lines().at(-1).rows.length === 8 && lines().at(-1).note === 'Ana entrou · +3', 'até 8 pessoas, o resto vira "+N"', lines().at(-1));
  // o programa cai e reabre: avatar e estado de novo
  const before = lines().length;
  ov.set({ on: true, people, note: '' }); await sleep(300);
  procs.at(-1).kill(); await sleep(2500); // o painel reenvia 1 s depois da queda (e o programa reabre)
  ok(lines().length > before + 1 && lines().at(-1).rows[0].avatar === true, 'programa reabriu: avatar e estado mandados de novo', lines().at(-1));
  ov.set({ on: false }); await sleep(300);
  ok(lines().at(-1).shown === false, 'desligar esconde');
} finally { h.stop(); for (const p of procs) try { p.kill(); } catch { } fs.rmSync(dir, { recursive: true, force: true }); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo'); process.exit(fails ? 1 : 0);
