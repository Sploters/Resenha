// Imagem só da voz (Dockerfile.voz): tem tudo o que o server/voz.js importa e as mesmas versões de mediasoup e ws da raiz.
// Sem isto, mudar uma dependência na raiz (ou um import novo na voz) quebraria a voz só no servidor.
// Uso: node scripts/voz-imagem-unit-test.mjs
import fs from 'node:fs';
import path from 'node:path';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const df = fs.readFileSync('Dockerfile.voz', 'utf8');
const copied = new Set((df.match(/^COPY (server\/[^\n]+) \.\/server\/$/m)?.[1] || '').split(/\s+/).filter(Boolean));
// imports locais (estáticos e dinâmicos) a partir do server/voz.js
const need = new Set(), pkgs = new Set(), todo = ['server/voz.js'];
while (todo.length) {
  const f = todo.pop(); if (need.has(f)) continue; need.add(f);
  const src = fs.readFileSync(f, 'utf8');
  for (const m of src.matchAll(/(?:from\s+|import\(\s*)'([^']+)'/g)) {
    const s = m[1];
    if (s.startsWith('.')) todo.push(path.posix.join(path.posix.dirname(f), s));
    else if (!s.startsWith('node:')) pkgs.add(s.split('/')[0]);
  }
}
const missing = [...need].filter(f => !copied.has(f));
ok(!missing.length, 'o Dockerfile.voz copia todos os arquivos que a voz importa', missing);
const root = JSON.parse(fs.readFileSync('package-lock.json', 'utf8')).packages, voz = JSON.parse(fs.readFileSync('voz/package.json', 'utf8')).dependencies;
const vozLock = JSON.parse(fs.readFileSync('voz/package-lock.json', 'utf8')).packages;
ok([...pkgs].every(p => voz[p]), 'voz/package.json tem todo pacote que a voz importa', [...pkgs]);
for (const p of Object.keys(voz)) {
  ok(voz[p] === root['node_modules/' + p]?.version, `${p}: mesma versão da raiz (${root['node_modules/' + p]?.version})`, voz[p]);
  ok(vozLock['node_modules/' + p]?.version === voz[p], `${p}: voz/package-lock.json em dia`, vozLock['node_modules/' + p]?.version);
}
console.log(fails ? `\n${fails} FALHA(S)` : '\nimagem da voz: ok'); process.exit(fails ? 1 : 0);
