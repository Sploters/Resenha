// Tempo de cada teste e divisão das partes do GitHub (scripts/tempos-testes.mjs, scripts/run-tests.mjs): sem o `secs` no
// tests.json, que conflitava em quase todo PR. Uso: node scripts/tempos-testes-unit-test.mjs
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tempoDoCabecalho, tempoDe, juntarTempos, formatarTempos, lerTempos, PADRAO } from './tempos-testes.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };

ok(tempoDoCabecalho('// Teste de algo\n// tempo-ci: 90\nimport x from "y";') === 90, '`// tempo-ci: 90` no cabeçalho do teste');
ok(tempoDoCabecalho('// Teste de algo (tempo-ci: 45 s)\n') === 45, 'também no meio de um comentário');
ok(tempoDoCabecalho('const tempo = "tempo-ci: 90";\n') === null, 'fora de comentário não vale');
ok(tempoDoCabecalho('\n'.repeat(20) + '// tempo-ci: 90') === null, 'só nas 15 primeiras linhas');

const ler = (p) => ({ 'scripts/novo-test.mjs': '// novo\n// tempo-ci: 120\n', 'scripts/medido-test.mjs': '// tempo-ci: 120\n' })[p.replace(/\\/g, '/')] ?? '// nada\n';
ok(tempoDe('medido-test.mjs', { 'medido-test': 30 }, 'scripts', ler) === 30, 'o tempo medido vale mais que o do cabeçalho');
ok(tempoDe('novo-test.mjs', {}, 'scripts', ler) === 120, 'teste novo sem tempo medido: o do cabeçalho');
ok(tempoDe('outro-test.mjs', {}, 'scripts', ler) === PADRAO && PADRAO === 60, 'sem nada: 60 s');
ok(tempoDe('sumiu-test.mjs', {}, 'scripts', () => { throw new Error('não existe'); }) === 60, 'arquivo que não abre: 60 s, sem erro');

const j = juntarTempos({ 'b-test': 10, 'velho-test': 5, 'a-test': 3 }, [{ f: 'c-test.mjs', ok: true, secs: 41.6 }, { f: 'b-test.mjs', ok: true, secs: 0 }, { f: 'a-test.mjs', ok: false, secs: 300 }], (n) => n !== 'velho-test');
ok(JSON.stringify(j) === JSON.stringify({ 'a-test': 3, 'b-test': 1, 'c-test': 42 }), 'juntar: só os que passaram, arredondado, mínimo 1 s, sem os que sumiram, em ordem', j);

// o arquivo de tempos: em ordem e no formato que o atualizador grava (atualizar não reescreve o arquivo inteiro)
const raw = fs.readFileSync('scripts/tests-tempos.json', 'utf8').replace(/\r\n/g, '\n'), t = lerTempos(); // CRLF: checkout no Windows
const keys = Object.keys(t);
ok(keys.length > 100 && keys.every(k => Number.isFinite(t[k]) && t[k] > 0), 'scripts/tests-tempos.json lido, com os tempos', keys.length);
ok(keys.every((k, i) => !i || keys[i - 1] < k), 'chaves em ordem: uma linha nova cai no meio, não sempre no fim');
ok(raw === formatarTempos(t), 'no formato do atualizador (uma linha por teste)');

// o tests.json não volta a ter os tempos (era o que conflitava)
const cfg = JSON.parse(fs.readFileSync('scripts/tests.json', 'utf8'));
ok(!('secs' in cfg), 'scripts/tests.json sem `secs`: o tempo vai em tests-tempos.json (medido) ou em `// tempo-ci:` no teste');

// as 16 partes do GitHub: cada teste em exatamente uma, e nenhuma parte com o dobro da média
const todos = fs.readdirSync('scripts').filter(f => /-test\.mjs$/.test(f) && !(cfg.off || {})[f.replace(/\.mjs$/, '')]).sort();
// windowsHide: no Windows, pelo run-tests.mjs (filho solto, sem console), cada um abria uma janela de console que, ao
// fechar, derrubava o filho (0xC000013A) e o teste falhava na 1ª vez
const partes = Array.from({ length: 16 }, (_, i) => execFileSync(process.execPath, ['scripts/run-tests.mjs', '--shard', `${i + 1}/16`, '--lista'], { encoding: 'utf8', windowsHide: true, env: { ...process.env, TESTES_COM_JANELA: '1' } }).trim().split('\n').filter(Boolean).map(l => { const [f, s] = l.split(' '); return { f, s: +s }; }));
const vistos = partes.flat().map(x => x.f).sort();
ok(vistos.length === todos.length && vistos.every((f, i) => f === todos[i]), 'as 16 partes juntas têm cada teste uma vez só', { partes: vistos.length, testes: todos.length });
const somas = partes.map(p => p.reduce((a, x) => a + x.s, 0)), media = somas.reduce((a, b) => a + b, 0) / 16;
ok(Math.max(...somas) <= media * 1.5, 'partes equilibradas (a maior até 1,5× a média)', { maior: Math.max(...somas), media: Math.round(media) });

console.log(fails ? `\n${fails} falha(s)` : '\ntempos-testes: tudo ok');
process.exit(fails ? 1 : 0);
