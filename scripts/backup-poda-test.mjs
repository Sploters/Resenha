// Prazo das cópias do deploy (server/backup.js pruneDeployCopies, o mesmo de deploy/servidor.sh podar_backups):
// data-*.tgz e banco-antes-* com mais de 7 dias saem, menos a mais nova de cada tipo (mesmo velha); as recentes ficam;
// código, config do container e outros arquivos nunca são tocados.
// Uso: node scripts/backup-poda-test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { pruneDeployCopies } from '../server/backup.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };

const DIR = './.testdata-backup-poda', DAY = 86400e3, now = Date.now();
fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(DIR, { recursive: true });
const make = (name, daysAgo) => { const p = path.join(DIR, name); fs.writeFileSync(p, 'x'); const t = new Date(now - daysAgo * DAY); fs.utimesSync(p, t, t); };
make('banco-antes-pr1.db.gz', 30); make('banco-antes-pr2.db.gz', 8); make('banco-antes-pr3.db.gz', 2);
make('data-20261101-000000.tgz', 40); make('data-20261102-000000.tgz', 20); // só velhas: a mais nova fica
make('codigo-antes-pr1.tgz', 30); make('container-antes-pr1.json', 30); make('config-antes-pr1.json', 30); make('outro.txt', 30);
const removed = pruneDeployCopies(DIR, 7, now).sort();
const left = fs.readdirSync(DIR).sort();
ok(JSON.stringify(removed) === JSON.stringify(['banco-antes-pr1.db.gz', 'banco-antes-pr2.db.gz', 'data-20261101-000000.tgz']), 'saem as cópias com dados de mais de 7 dias', removed);
ok(left.includes('banco-antes-pr3.db.gz'), 'a cópia recente fica');
ok(left.includes('data-20261102-000000.tgz'), 'a mais nova de cada tipo fica, mesmo com mais de 7 dias');
ok(['codigo-antes-pr1.tgz', 'container-antes-pr1.json', 'config-antes-pr1.json', 'outro.txt'].every(f => left.includes(f)), 'código, config e outros arquivos não são tocados', left);
ok(JSON.stringify(pruneDeployCopies(DIR, 7, now)) === '[]', 'rodar de novo não apaga mais nada');
ok(JSON.stringify(pruneDeployCopies('./nao-existe-xyz', 7, now)) === '[]', 'pasta que não existe: nada');
fs.rmSync(DIR, { recursive: true, force: true });

console.log(fails ? `\n${fails} FALHA(S)` : '\nbackup-poda-test: tudo ok');
process.exit(fails ? 1 : 0);
