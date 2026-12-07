// Nenhum processo filho abre janela de console no Windows. Sem windowsHide, cada node/git/ssh que um teste ou
// ferramenta abre vira uma janela preta piscando na tela (pior ainda debaixo de um processo "detached", que não tem
// console para emprestar aos filhos). Aqui: acha, no código JS do repositório, toda chamada de spawn/spawnSync/exec/
// execSync/execFile/execFileSync/fork do child_process e diz se ela leva windowsHide: true.
// Usado pelo teste scripts/janelas-ocultas-unit-test.mjs (o CI reprova chamada sem) e pode corrigir os arquivos
// (node scripts/janelas-ocultas.mjs --corrigir), sem rodar nenhum processo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';

export const FNS = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'public', 'native', 'dist', 'out', 'android', 'ios', 'build', 'release']);

export function sourceFiles(root) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.testdata')) walk(path.join(d, e.name)); }
      else if (/\.(c|m)?js$/.test(e.name)) out.push(path.join(d, e.name));
    }
  };
  walk(root);
  return out.sort();
}

function parse(src) {
  const o = { ecmaVersion: 'latest', allowHashBang: true, allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true, allowImportExportEverywhere: true };
  try { return acorn.parse(src, { ...o, sourceType: 'module' }); } catch { return acorn.parse(src, { ...o, sourceType: 'script' }); }
}
const isCp = (n) => n && ((n.type === 'Literal' && /^(node:)?child_process$/.test(n.value)));
// require('child_process') | import('node:child_process') | await import(...)
const cpSource = (n) => {
  if (!n) return false;
  if (n.type === 'AwaitExpression') return cpSource(n.argument);
  if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === 'require') return isCp(n.arguments[0]);
  if (n.type === 'ImportExpression') return isCp(n.source);
  return false;
};
function walkAst(n, f) {
  if (!n || typeof n.type !== 'string') return;
  f(n);
  for (const k in n) { if (k === 'parent') continue; const v = n[k]; if (Array.isArray(v)) v.forEach(x => walkAst(x, f)); else if (v && typeof v.type === 'string') walkAst(v, f); }
}
const isFn = (n) => n && (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression');
const hasHide = (obj) => obj.properties.some(p => p.type === 'Property' && !p.computed && (p.key.name || p.key.value) === 'windowsHide' && p.value.type === 'Literal' && p.value.value === true);
const mentionsHide = (obj) => obj.properties.some(p => p.type === 'Property' && (p.key.name || p.key.value) === 'windowsHide');

// cada chamada: { fn, line, ok, fix: [{at, del, text}] } (fix: como deixar com windowsHide: true)
export function findCalls(src) {
  if (!src.includes('child_process')) return [];
  const ast = parse(src), names = new Map(), spaces = new Set();
  walkAst(ast, (n) => {
    if (n.type === 'ImportDeclaration' && isCp(n.source)) for (const s of n.specifiers) {
      if (s.type === 'ImportSpecifier' && FNS.includes(s.imported.name)) names.set(s.local.name, s.imported.name);
      else spaces.add(s.local.name);
    }
    // const run = cp.spawn / ({ spawn = require('node:child_process').spawn }) => …
    const [id, init] = n.type === 'VariableDeclarator' ? [n.id, n.init] : n.type === 'AssignmentPattern' ? [n.left, n.right] : [];
    if (id?.type === 'Identifier' && init?.type === 'MemberExpression' && !init.computed && FNS.includes(init.property.name) && (cpSource(init.object) || (init.object.type === 'Identifier' && spaces.has(init.object.name)))) names.set(id.name, init.property.name);
    if (n.type === 'VariableDeclarator' && cpSource(n.init)) {
      if (n.id.type === 'Identifier') spaces.add(n.id.name);
      else if (n.id.type === 'ObjectPattern') for (const p of n.id.properties) if (p.type === 'Property' && FNS.includes(p.key.name)) names.set(p.value.type === 'Identifier' ? p.value.name : p.value.left?.name, p.key.name);
    }
  });
  const calls = [];
  walkAst(ast, (n) => {
    if (n.type !== 'CallExpression') return;
    const c = n.callee; let fn = null;
    if (c.type === 'Identifier' && names.has(c.name)) fn = names.get(c.name);
    else if (c.type === 'MemberExpression' && !c.computed && FNS.includes(c.property.name) && ((c.object.type === 'Identifier' && spaces.has(c.object.name)) || cpSource(c.object))) fn = c.property.name;
    if (!fn) return;
    const a = n.arguments.slice(); if (isFn(a.at(-1))) a.pop(); // callback do exec/execFile
    const optAt = /^exec(Sync)?$/.test(fn) ? 1 : (a[1] && a[1].type === 'ObjectExpression' ? 1 : 2);
    const opt = a[optAt], line = src.slice(0, n.start).split('\n').length;
    if (opt?.type === 'ObjectExpression') {
      if (hasHide(opt)) return calls.push({ fn, line, ok: true });
      // windowsHide: false só vale marcado na linha com "janela de propósito" (ex.: teste do CI do Windows que precisa da janela)
      if (mentionsHide(opt)) return calls.push({ fn, line, ok: (src.split(/\r?\n/)[line - 1] || '').includes('janela de propósito'), fix: [] });
      const empty = !opt.properties.length;
      return calls.push({ fn, line, ok: false, fix: [{ at: opt.start + 1, del: empty ? opt.end - opt.start - 2 : 0, text: empty ? ' windowsHide: true ' : ' windowsHide: true,' }] });
    }
    if (opt && opt.type !== 'SpreadElement') return calls.push({ fn, line, ok: false, fix: [{ at: opt.start, del: 0, text: '{ windowsHide: true, ...' }, { at: opt.end, del: 0, text: ' }' }] });
    if (opt) return calls.push({ fn, line, ok: false, fix: [] });
    // sem opções: põe depois do último argumento (antes do callback)
    const last = a.at(-1);
    return calls.push({ fn, line, ok: false, fix: [{ at: last.end, del: 0, text: ', { windowsHide: true }' }] });
  });
  return calls;
}

export function fixSource(src) {
  const edits = findCalls(src).filter(c => !c.ok).flatMap(c => c.fix).sort((x, y) => y.at - x.at);
  let s = src; for (const e of edits) s = s.slice(0, e.at) + e.text + s.slice(e.at + e.del);
  return s;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const root = path.resolve(fileURLToPath(import.meta.url), '../..'), fix = process.argv.includes('--corrigir');
  let bad = 0;
  for (const f of sourceFiles(root)) {
    const src = fs.readFileSync(f, 'utf8'); let calls;
    try { calls = findCalls(src); } catch (e) { console.log(`  ? ${path.relative(root, f)}: ${e.message}`); continue; }
    const miss = calls.filter(c => !c.ok); if (!miss.length) continue;
    if (fix) { const out = fixSource(src); fs.writeFileSync(f, out); const left = findCalls(out).filter(c => !c.ok); bad += left.length; console.log(`  ${path.relative(root, f)}: ${miss.length - left.length} corrigida(s)${left.length ? `, ${left.length} à mão (linhas ${left.map(c => c.line).join(', ')})` : ''}`); }
    else { bad += miss.length; console.log(`  ${path.relative(root, f)}: linhas ${miss.map(c => c.line).join(', ')}`); }
  }
  console.log(bad ? `${bad} chamada(s) sem windowsHide: true` : 'todas as chamadas com windowsHide: true');
  process.exit(bad ? 1 : 0);
}
