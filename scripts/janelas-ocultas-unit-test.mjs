// Nenhum processo filho abre janela de console no Windows (scripts/janelas-ocultas.mjs):
//  - toda chamada de spawn/spawnSync/exec/execSync/execFile/execFileSync/fork do child_process no repositório (testes,
//    servidor, app de PC, deploy) leva windowsHide: true;
//  - o detector acha as formas de chamar (import, require, namespace, parâmetro padrão) e a correção automática funciona;
//  - o run-tests não usa "detached" no Windows (sem console, cada filho do teste virava uma janela) e deixa de fora os
//    testes que abrem janela de verdade, a não ser com TESTES_COM_JANELA=1.
// Não roda nenhum processo: só lê os arquivos. Uso: node scripts/janelas-ocultas-unit-test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceFiles, findCalls, fixSource } from './janelas-ocultas.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');

const files = sourceFiles(ROOT), miss = [], errs = []; let total = 0;
for (const f of files) {
  let calls; try { calls = findCalls(fs.readFileSync(f, 'utf8')); } catch (e) { errs.push(`${path.relative(ROOT, f)}: ${e.message}`); continue; }
  total += calls.length;
  for (const c of calls) if (!c.ok) miss.push(`${path.relative(ROOT, f)}:${c.line} ${c.fn}`);
}
ok(!errs.length, 'todos os arquivos JS do repositório são lidos', errs);
ok(total > 300, `acha as chamadas do child_process (${total})`, total);
ok(!miss.length, 'todas com windowsHide: true', miss.slice(0, 30));

// formas de chamar
const cases = {
  "import { spawn } from 'node:child_process'; spawn('a', ['b']);": 1,
  "import { execFileSync as x } from 'child_process'; x('a', ['b'], { stdio: 'ignore' });": 1,
  "import * as cp from 'node:child_process'; cp.exec('ls', (e, o) => {});": 1,
  "const { fork } = require('child_process'); fork('m.js', [], {});": 1,
  "const cp = require('node:child_process'); cp.spawnSync('a', opts);": 1,
  "require('node:child_process').execSync('ls');": 1,
  "function f({ spawn = require('node:child_process').spawn }) { spawn('a', [], o); }": 1,
  "const { execFile } = await import('node:child_process'); execFile('a', ['b'], (e) => {});": 1,
  "const re = /x/; re.exec('y'); // child_process": 0,
};
for (const [src, n] of Object.entries(cases)) {
  const c = findCalls(src), fixed = fixSource(src), after = findCalls(fixed);
  ok(c.length === n && c.every(x => !x.ok) && after.length === n && after.every(x => x.ok), `detecta e corrige: ${src.slice(0, 70)}`, { c, fixed });
}
ok(fixSource("import { exec } from 'child_process'; exec('ls', (e) => {});") === "import { exec } from 'child_process'; exec('ls', { windowsHide: true }, (e) => {});", 'exec com callback: as opções entram antes do callback');
ok(fixSource("import { spawn } from 'child_process'; spawn('a', args, o);") === "import { spawn } from 'child_process'; spawn('a', args, { windowsHide: true, ...o });", 'opções numa variável: entram por cima, sem perder as outras');
ok(findCalls("import { spawn } from 'child_process'; spawn('a', [], { windowsHide: false });")[0].ok === false, 'windowsHide: false conta como sem');
ok(findCalls("import { spawn } from 'child_process'; spawn('a', [], { windowsHide: false }); // janela de propósito: teste")[0].ok === true, 'windowsHide: false marcado "janela de propósito" na linha: aceito');

// run-tests
const rt = fs.readFileSync(path.join(ROOT, 'scripts/run-tests.mjs'), 'utf8');
ok(/detached: !WIN/.test(rt) && /const WIN = process\.platform === 'win32'/.test(rt), 'run-tests: sem "detached" no Windows');
ok(/TESTES_COM_JANELA !== '1'/.test(rt) && /cfg\.xvfb/.test(rt), 'run-tests: no Windows, testes com janela de verdade só com TESTES_COM_JANELA=1');

console.log(fails ? `\n${fails} FALHA(S)` : '\njanelas-ocultas-unit-test: tudo ok');
process.exit(fails ? 1 : 0);
