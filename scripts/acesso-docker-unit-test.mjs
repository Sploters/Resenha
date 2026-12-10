// Sem acesso ao Docker no servidor (no umbrelOS, o grupo docker se perde a cada reinício), o deploy/umbrel.sh para ANTES
// de enviar o código, com a instrução (usermod agora e o gancho pre-start para sempre). O conferir-tunel.sh e o
// conexoes.sh fazem a mesma conferência. Roda os scripts de verdade com ssh, docker, id e tar falsos: o ssh falso roda
// o comando remoto aqui mesmo (menos o envio do deploy, que só registra), então a conferência é testada de ponta a ponta.
// Uso: node scripts/acesso-docker-unit-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASH = process.platform === 'win32' ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'].find((p) => fs.existsSync(p)) : 'bash';
if (!BASH) { console.log('bash do Git não encontrado: teste pulado'); process.exit(0); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'resenha-docker-')), BIN = path.join(TMP, 'bin'), LOG = path.join(TMP, 'ssh.log');
fs.mkdirSync(BIN);
const fake = (name, body) => fs.writeFileSync(path.join(BIN, name), '#!/bin/sh\n' + body + '\n', { mode: 0o755 });
const sh = (p) => p.replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_, d) => '/' + d.toLowerCase());
const run = (args, env) => {
  fs.writeFileSync(LOG, '');
  const r = spawnSync(BASH, ['-c', 'PATH="$FAKEBIN:$PATH"; export PATH; exec sh "$@"', 'sh', ...args], { windowsHide: true, cwd: ROOT, encoding: 'utf8', timeout: 60000, env: { ...process.env, FAKEBIN: sh(BIN), LOGF: sh(LOG), USUARIO: 'umbrel', DOCKER_MODO: 'ok', SSH_MODO: 'ok', ...env } });
  const calls = fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean);
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), calls };
};
try {
  // ssh falso: pula as opções, registra; o envio do deploy só consome o código; o resto roda aqui (PATH só com os falsos e o sistema)
  fake('ssh', `opts=; while [ "$1" = -o ]; do opts="$opts -o $2"; shift 2; done; host=$1; shift
{ printf '%s' "$host$opts | $*" | tr '\\n' ' '; echo; } >>"$LOGF"
[ "$SSH_MODO" = sem ] && { echo "ssh: connect to host $host port 22: Connection timed out" >&2; exit 255; }
case "$*" in *"servidor.sh instalar"*) cat >/dev/null; exit 0 ;; esac
PATH="$FAKEBIN:/usr/bin:/bin" exec sh -c "$*"`);
  fake('docker', `case "$DOCKER_MODO" in
  negado) echo "permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock: Get \\"http://%2Fvar%2Frun%2Fdocker.sock/v1.51/containers/json\\": dial unix /var/run/docker.sock: connect: permission denied" >&2; exit 1 ;;
  parado) echo "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" >&2; exit 1 ;;
esac; exit 0`);
  fake('id', '[ "$1" = -un ] && echo "$USUARIO"');
  fake('tar', 'exit 0');
  const envio = (r) => r.calls.some((c) => /servidor\.sh instalar/.test(c));
  const instrucao = (r, u = 'umbrel') => r.out.includes(`sudo usermod -aG docker ${u}`) && r.out.includes('~/umbrel/custom-hooks/pre-start') && /entre de novo por SSH/.test(r.out) && /Nada foi mudado no servidor/.test(r.out);

  // ---------- deploy/umbrel.sh ----------
  let r = run(['deploy/umbrel.sh', 'umbrel@192.0.2.1'], { DOCKER_MODO: 'negado' });
  ok(r.code === 1 && instrucao(r), 'umbrel.sh sem o grupo docker: para com a instrução (usermod agora, pre-start para sempre)', r);
  ok(!envio(r) && r.calls.length === 1, 'umbrel.sh sem o grupo docker: não envia o código nem mexe no servidor (só a conferência)', r.calls);
  r = run(['deploy/umbrel.sh', 'fulano@192.0.2.1'], { DOCKER_MODO: 'negado', USUARIO: 'fulano' });
  ok(r.code === 1 && instrucao(r, 'fulano') && !r.out.includes('usermod -aG docker umbrel'), 'umbrel.sh: a instrução usa o usuário do servidor', r);
  r = run(['deploy/umbrel.sh', 'umbrel@192.0.2.1'], { DOCKER_MODO: 'parado' });
  ok(r.code === 1 && /O Docker não respondeu/.test(r.out) && /Is the docker daemon running/.test(r.out) && !/usermod/.test(r.out) && !envio(r), 'umbrel.sh com o Docker parado: para, mostra o erro e não manda rodar usermod', r);
  r = run(['deploy/umbrel.sh', 'umbrel@192.0.2.1'], { SSH_MODO: 'sem' });
  ok(r.code === 1 && /Não consegui entrar no servidor por SSH/.test(r.out) && !/usermod/.test(r.out) && !envio(r), 'umbrel.sh sem SSH: para e não confunde com falta do grupo', r);
  r = run(['deploy/umbrel.sh', 'umbrel@192.0.2.1'], {});
  ok(r.code === 0 && envio(r) && r.calls.length === 2 && !/usermod/.test(r.out), 'umbrel.sh com acesso ao Docker: confere e segue para o envio de sempre', r);

  // ---------- deploy/conferir-tunel.sh ----------
  r = run(['deploy/conferir-tunel.sh', 'umbrel@192.0.2.1'], { DOCKER_MODO: 'negado', TUNEL_URL: '' });
  ok(r.code === 1 && instrucao(r) && r.calls.length === 1, 'conferir-tunel.sh sem o grupo docker: para com a instrução, sem as outras leituras', r);
  ok(/-o BatchMode=yes \|/.test(r.calls[0] || ''), 'conferir-tunel.sh: a conferência usa o ssh sem pedir senha, como o resto do script', r.calls);

  // ---------- deploy/conexoes.sh ----------
  r = run(['deploy/conexoes.sh', 'umbrel@192.0.2.1'], { DOCKER_MODO: 'negado' });
  ok(r.code === 1 && instrucao(r) && !/Não encontrei a Tailscale/.test(r.out), 'conexoes.sh sem o grupo docker: diz que falta o grupo, não que falta a Tailscale', r);
} finally { fs.rmSync(TMP, { recursive: true, force: true }); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nacesso-docker-unit-test: tudo ok');
process.exit(fails ? 1 : 0);
