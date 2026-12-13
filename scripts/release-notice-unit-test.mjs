// Aviso de falha da publicação do app desktop (.github/workflows/desktop-release.yml, job aviso-de-falha): roda o script do
// passo, tirado do próprio workflow, com um `gh` falso que só anota as chamadas. Confere que abre uma issue só quando não
// há outra aberta, comenta na aberta em vez de duplicar, e que o job só roda na falha e só com permissão de issues.
// Precisa do bash (no Windows, o do Git). Uso: node scripts/release-notice-unit-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };

const BASH = process.platform === 'win32' ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'].find(p => fs.existsSync(p)) : 'bash';
if (!BASH) { console.log('bash do Git não encontrado: teste pulado'); process.exit(0); }

// trecho indentado do YAML a partir da linha que casa com re (o bloco dela: as linhas seguintes mais indentadas)
const indent = (l) => l.match(/^ */)[0].length;
function block(lines, re, from = 0) {
  const i = lines.findIndex((l, k) => k >= from && re.test(l)); if (i < 0) return null;
  const base = indent(lines[i]), out = [];
  for (let k = i + 1; k < lines.length && (!lines[k].trim() || indent(lines[k]) > base); k++) out.push(lines[k]);
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return { start: i, lines: out };
}
const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'desktop-release.yml'), 'utf8').replace(/\r/g, '').split('\n');
const job = block(yml, /^ {2}aviso-de-falha:\s*$/);
ok(!!job, 'o workflow tem o job aviso-de-falha');
const jobText = job ? job.lines.join('\n') : '';
ok(/^ {4}needs: \[release, linux\]$/m.test(jobText) && /^ {4}if: failure\(\)$/m.test(jobText), 'roda depois da release (Windows e Linux) e só quando alguma falha');
const perms = job && block(job.lines, /^ {4}permissions:\s*$/);
ok(perms && perms.lines.map(l => l.trim()).join(',') === 'issues: write', 'permissão do job: só issues: write', perms?.lines);
ok(/^permissions: \{\}$/m.test(yml.join('\n')), 'o workflow não dá permissão nenhuma por padrão (cada job pede a sua)');
const rel = block(yml, /^ {2}release:\s*$/), relPerms = rel && block(rel.lines, /^ {4}permissions:\s*$/);
ok(relPerms && relPerms.lines.map(l => l.trim().replace(/\s*#.*$/, '')).join(',') === 'contents: write,id-token: write,attestations: write', 'o job release continua com contents: write (para publicar) e só o do atestado de origem a mais', relPerms?.lines);
const step = job && block(job.lines, /- name: Abrir ou atualizar a issue de aviso/);
const run = step && block(step.lines, /^\s*run: \|\s*$/);
ok(!!run, 'o passo de aviso tem um script');
const min = run ? Math.min(...run.lines.filter(l => l.trim()).map(indent)) : 0;
const script = run ? run.lines.map(l => l.slice(min)).join('\n') + '\n' : 'exit 1\n';
ok(!/\$\{\{/.test(script), 'o script não interpola ${{ }} (tudo vem por env, sem injeção)');
const stepText = step ? step.lines.join('\n') : '';
const ENV = { GH_REPO: 'dono/repo', RUN_URL: 'https://github.com/dono/repo/actions/runs/123', RUN_ATTEMPT: '1', SHA: '0123456789abcdef', OWNER: 'dono' };
for (const k of ['GH_TOKEN', ...Object.keys(ENV)]) ok(new RegExp(`^\\s+${k}: \\$\\{\\{ .+ \\}\\}$`, 'm').test(stepText), `o passo define ${k}`);

// gh falso: anota cada chamada (e o corpo do --body-file); "issue list" responde FAKE_OPEN (número da issue aberta ou nada)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relnotice-')), bin = path.join(tmp, 'bin');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env bash
echo "gh $*" >> "$GH_LOG"
prev=""; for a in "$@"; do if [ "$prev" = "--body-file" ]; then echo "--- corpo ---" >> "$GH_LOG"; cat "$a" >> "$GH_LOG"; echo "--- fim ---" >> "$GH_LOG"; fi; prev="$a"; done
if [ "$1 $2" = "issue list" ]; then [ -n "$FAKE_OPEN" ] && echo "$FAKE_OPEN"; [ -n "$FAKE_FAIL" ] && exit 1; fi
if [ "$1 $2" = "issue create" ]; then echo "https://github.com/$GH_REPO/issues/99"; fi
exit 0
`, { mode: 0o755 });
fs.writeFileSync(path.join(tmp, 'aviso.sh'), script);
function runNotice(extra) {
  const log = path.join(tmp, 'gh.log'); fs.rmSync(log, { force: true });
  const r = spawnSync(BASH, ['-e', path.join(tmp, 'aviso.sh').replace(/\\/g, '/')], { windowsHide: true,
    cwd: tmp, encoding: 'utf8',
    env: { ...process.env, ...ENV, ...extra, GH_TOKEN: 'falso', RUNNER_TEMP: tmp.replace(/\\/g, '/'), GH_LOG: log.replace(/\\/g, '/'), PATH: bin + path.delimiter + process.env.PATH },
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), log: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '' };
}

try {
  // 1. nenhuma issue aberta: cria uma, com a etiqueta, o link da execução e a menção ao dono
  let r = runNotice({ FAKE_OPEN: '' });
  ok(r.code === 0, 'sem issue aberta: o script termina sem erro', r.out);
  ok(/gh label create publicacao-falhou .*--force/.test(r.log), 'garante a etiqueta publicacao-falhou (cria ou atualiza)');
  ok(/gh issue list --label publicacao-falhou --state open/.test(r.log), 'procura uma issue ABERTA com a etiqueta');
  ok(/gh issue create --title Publicação do app desktop falhou --label publicacao-falhou --body-file/.test(r.log), 'abre a issue com título e etiqueta', r.log);
  ok(r.log.includes(ENV.RUN_URL) && r.log.includes('@dono ') && r.log.includes('commit 0123456'), 'corpo com o link da execução, a menção ao dono e o commit', r.log);
  ok(!/gh issue comment/.test(r.log), 'não comenta em nada');
  // 2. já há uma aberta: comenta nela e não abre outra
  r = runNotice({ FAKE_OPEN: '7' });
  ok(r.code === 0 && /gh issue comment 7 --body-file/.test(r.log) && r.log.includes(ENV.RUN_URL), 'issue #7 aberta: comenta nela com o link da execução', r.log);
  ok(!/gh issue create/.test(r.log), 'não abre uma segunda issue');
  ok(!r.log.includes('@dono'), 'o comentário não menciona o dono de novo (quem acompanha a issue já é avisado)');
  // 3. o gh falhou: o passo falha (a execução fica vermelha) em vez de fingir que avisou
  r = runNotice({ FAKE_OPEN: '', FAKE_FAIL: '1' });
  ok(r.code !== 0 && !/gh issue create/.test(r.log), 'gh com erro: o passo falha e não cria nada', r.log);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo');
process.exit(fails ? 1 : 0);
