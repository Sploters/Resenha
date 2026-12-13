// Avisos de licença do Resenha Next (next/app/avisos.txt, mostrado no app em "Licenças de código aberto"): cada
// biblioteca que vai dentro do executável do Windows, com versão e licença, lidas do `cargo metadata`.
//   node next/avisos.mjs          -> regrava next/app/avisos.txt
//   node next/avisos.mjs --check  -> falha se o arquivo não bate com o Cargo.lock (biblioteca nova sem aviso)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(here, 'app', 'avisos.txt');
export function notices() {
  const m = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--manifest-path', path.join(here, 'Cargo.toml'), '--filter-platform', 'x86_64-pc-windows-msvc'], { encoding: 'utf8', maxBuffer: 64 << 20, windowsHide: true }));
  const pk = new Map(m.packages.map(p => [p.id, p])), nodes = new Map(m.resolve.nodes.map(n => [n.id, n]));
  const root = m.packages.find(p => p.name === 'resenha-next').id, seen = new Set(), todo = [root];
  while (todo.length) { // só o que vai no executável: dependências normais (sem as de compilação e de teste)
    const id = todo.pop(); if (seen.has(id)) continue; seen.add(id);
    for (const d of nodes.get(id)?.deps || []) if (d.dep_kinds.some(k => k.kind === null)) todo.push(d.pkg);
  }
  seen.delete(root);
  const rows = [...seen].map(id => pk.get(id)).map(p => `${p.name} ${p.version}: ${p.license || (p.license_file ? 'ver ' + p.license_file : 'sem licença declarada')}`).sort();
  return `Resenha Next usa estas bibliotecas de código aberto (nome, versão e licença).\nTextos completos das licenças: https://github.com/Sploters/Resenha/blob/main/next/LICENCAS.md\n\n${rows.join('\n')}\n`;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const t = notices();
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') : '';
    if (cur !== t) { console.error('next/app/avisos.txt desatualizado: rode node next/avisos.mjs'); process.exit(1); }
    console.log(`avisos de licença em dia (${t.split('\n').length - 4} bibliotecas)`);
  } else { fs.writeFileSync(OUT, t); console.log(`next/app/avisos.txt: ${t.split('\n').length - 4} bibliotecas`); }
}
