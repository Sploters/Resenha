// Troca do AppImage pela versão nova (desktop/appimage.js, usada pela atualização no Linux):
// - o arquivo do app passa a ter o conteúdo novo, executável (755), sem sobrar a cópia temporária;
// - um "programa aberto" com o arquivo antigo continua lendo o conteúdo antigo (troca por renomear, não por regravar);
// - pasta sem permissão de escrita: não troca, o app fica como estava e o motivo vai para o log (só no Linux/macOS).
// Uso: node scripts/appimage-unit-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { swapAppImage } = createRequire(import.meta.url)('../desktop/appimage.js');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appimage-')), app = path.join(dir, 'Resenha-1.0.64-x86_64.AppImage'), novo = path.join(dir, 'baixado.AppImage');
fs.writeFileSync(app, 'versao-antiga', { mode: 0o755 }); fs.writeFileSync(novo, 'versao-nova', { mode: 0o644 });
const aberto = process.platform !== 'win32' ? fs.openSync(app, 'r') : null; // o app rodando com o arquivo antigo (no Windows um arquivo aberto não pode ser trocado; o AppImage é só Linux)
const logs = [], log = (...a) => logs.push(a.join(' '));
ok(swapAppImage({ file: novo, target: app, log }) === true, 'troca feita');
ok(fs.readFileSync(app, 'utf8') === 'versao-nova', 'o arquivo do app tem a versão nova');
if (process.platform !== 'win32') ok((fs.statSync(app).mode & 0o777) === 0o755, 'executável (755)', (fs.statSync(app).mode & 0o777).toString(8));
ok(!fs.readdirSync(dir).some(n => n.endsWith('.novo')), 'sem cópia temporária sobrando', fs.readdirSync(dir));
if (process.platform !== 'win32') { const b = Buffer.alloc(13); fs.readSync(aberto, b, 0, 13, 0); ok(b.toString() === 'versao-antiga', 'o app aberto continua lendo o arquivo antigo (troca atômica por renomear)', b.toString()); }
if (aberto != null) fs.closeSync(aberto);
ok(swapAppImage({ file: path.join(dir, 'nao-existe'), target: app, log }) === false && fs.readFileSync(app, 'utf8') === 'versao-nova', 'download sumiu: não troca e o app fica como estava');
ok(swapAppImage({ file: novo, target: null, log }) === false, 'sem AppImage (ex.: .deb): não faz nada');
if (process.platform !== 'win32' && process.getuid?.() !== 0) {
  const ro = path.join(dir, 'somente-leitura'); fs.mkdirSync(ro); const app2 = path.join(ro, 'Resenha.AppImage'); fs.writeFileSync(app2, 'antiga', { mode: 0o755 }); fs.chmodSync(ro, 0o555);
  const n = logs.length;
  ok(swapAppImage({ file: novo, target: app2, log }) === false && fs.readFileSync(app2, 'utf8') === 'antiga', 'pasta sem permissão de escrita: não troca, app intacto');
  ok(logs.length > n && /não deu para trocar o AppImage/.test(logs.at(-1)), 'o motivo vai para o log', logs.at(-1));
  fs.chmodSync(ro, 0o755);
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
