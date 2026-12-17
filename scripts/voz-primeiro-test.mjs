// Voz primeiro: quem abre uma transmissão com internet de 150 kbps continua ouvindo a conversa; o vídeo cede. Antes a voz
// perdia 70% a 90% até fechar a transmissão (server/sfu.js slowDown, public/voiceguard.js). Usa um cenário da medição
// scripts/voice-badnet-bench.mjs. Uso: node scripts/voz-primeiro-test.mjs
// tempo-ci: 45
import { spawnSync } from 'node:child_process'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const r = spawnSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'voice-badnet-bench.mjs'), 'abre a transmissão com 150'], { windowsHide: true, encoding: 'utf8', timeout: 150000, env: { ...process.env, PORTA: process.env.PORTA || '3479', V: '', FALA: '' } });
const m = /abre a transmissão com 150 kbps\s+(\{.*\})/.exec(r.stdout || ''); let fails = 0;
const ok = (c, t, x) => { console.log((c ? '  ok   ' : '  FAIL ') + t + '  ' + JSON.stringify(x)); if (!c) fails++; };
if (!m) { console.log('  FAIL a medição não terminou', (r.stdout || '').slice(-800), (r.stderr || '').slice(-400)); process.exit(1); }
const d = JSON.parse(m[1]);
ok(d.pedidos >= 1, 'o app avisou que a voz estava falhando', d.pedidos);
ok(d.primeiros6s.picote < 45, 'primeiros 6 s: a maior parte da voz chega (antes ~85% perdida)', d.primeiros6s);
ok(d.depois.picote < 25, 'depois: voz limpa, mesmo com uma nova tentativa do vídeo (antes ~75% perdida)', d.depois);
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
