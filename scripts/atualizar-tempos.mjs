// Atualiza scripts/tests-tempos.json com os tempos medidos no GitHub (artefatos "tempos-parte-N" da execução dos
// Testes, um JSON por parte, gravados por `run-tests.mjs --json`). Fica um PR só de tempos, sem conflito com os outros.
// Uso: node scripts/atualizar-tempos.mjs pasta-ou-arquivo.json [...]
import fs from 'node:fs';
import path from 'node:path';
import { ARQUIVO, lerTempos, juntarTempos, formatarTempos } from './tempos-testes.mjs';

const entradas = process.argv.slice(2);
if (!entradas.length) { console.log('uso: node scripts/atualizar-tempos.mjs <pasta ou .json do run-tests --json> [...]'); process.exit(1); }
const arquivos = entradas.flatMap(e => fs.statSync(e).isDirectory() ? fs.readdirSync(e, { recursive: true }).filter(f => /\.json$/.test(f)).map(f => path.join(e, f)) : [e]);
const resultados = arquivos.flatMap(f => { const j = JSON.parse(fs.readFileSync(f, 'utf8')); return Array.isArray(j) ? j : []; });
const antes = lerTempos(), depois = juntarTempos(antes, resultados, (n) => fs.existsSync(path.join('scripts', n + '.mjs')));
fs.writeFileSync(ARQUIVO, formatarTempos(depois));
const mudou = Object.keys(depois).filter(k => antes[k] !== depois[k]).length, saiu = Object.keys(antes).filter(k => !(k in depois)).length;
console.log(`${resultados.length} resultado(s) de ${arquivos.length} arquivo(s): ${mudou} tempo(s) novo(s) ou mudado(s), ${saiu} teste(s) que não existem mais removido(s)`);
