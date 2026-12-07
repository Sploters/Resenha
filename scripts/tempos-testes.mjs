// Tempo de cada teste (segundos), usado por scripts/run-tests.mjs para dividir as partes do GitHub por igual.
// De onde vem, nesta ordem:
//   1. scripts/tests-tempos.json: tempos medidos no GitHub, atualizados por `node scripts/atualizar-tempos.mjs <resultados>`
//      (o artefato "tempos-parte-N" de cada execução). Um PR NÃO precisa mexer nele: era o `secs` do tests.json, que
//      conflitava em quase todo PR (cada um somava sua linha no mesmo lugar);
//   2. comentário `// tempo-ci: 90` nas primeiras linhas do próprio teste, para um teste novo e demorado;
//   3. 60 s.
import fs from 'node:fs';
import path from 'node:path';

export const PADRAO = 60;
export const ARQUIVO = 'scripts/tests-tempos.json';
export const nomeDe = (f) => path.basename(f).replace(/\.mjs$/, '');

export function lerTempos(arquivo = ARQUIVO) {
  try { return JSON.parse(fs.readFileSync(arquivo, 'utf8')); } catch { return {}; }
}
// `// tempo-ci: N` nas 15 primeiras linhas do teste
export function tempoDoCabecalho(texto) {
  const m = /^\s*\/\/.*\btempo-ci:\s*(\d+)/m.exec(String(texto).split('\n').slice(0, 15).join('\n'));
  return m ? +m[1] : null;
}
export function tempoDe(f, tempos, dir = 'scripts', ler = (p) => fs.readFileSync(p, 'utf8')) {
  const n = nomeDe(f);
  if (Number.isFinite(tempos?.[n])) return tempos[n];
  try { const t = tempoDoCabecalho(ler(path.join(dir, path.basename(f)))); if (t) return t; } catch { }
  return PADRAO;
}
// junta resultados (lista de { f, secs, ok } do `run-tests.mjs --json`) nos tempos: só os que passaram, sem os testes que
// não existem mais, chaves em ordem (uma linha nova cai no meio do arquivo, não sempre no fim)
export function juntarTempos(tempos, resultados, existe = () => true) {
  const out = { ...tempos };
  for (const r of resultados) if (r?.ok && Number.isFinite(r.secs)) out[nomeDe(r.f)] = Math.max(1, Math.round(r.secs));
  return Object.fromEntries(Object.keys(out).filter(existe).sort().map(k => [k, out[k]]));
}
export const formatarTempos = (t) => '{\n' + Object.entries(t).map(([k, v]) => `  ${JSON.stringify(k)}: ${v}`).join(',\n') + '\n}\n';
