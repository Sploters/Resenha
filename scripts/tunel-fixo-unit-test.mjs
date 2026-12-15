// Link fixo (deploy/tunel-fixo.sh): login, criar <domínio> e subir; o conferir-tunel.sh lê o domínio da config e o
// servidor.sh mostra o link no deploy sem mexer nele. Roda os scripts de verdade com ssh, docker, curl e sleep falsos: o
// ssh falso roda o comando remoto aqui mesmo, com a HOME numa pasta temporária (nada de Docker, rede nem Cloudflare).
// Uso: node scripts/tunel-fixo-unit-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASH = process.platform === 'win32' ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'].find((p) => fs.existsSync(p)) : 'bash';
if (!BASH) { console.log('bash do Git não encontrado: teste pulado'); process.exit(0); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'resenha-fixo-')), BIN = path.join(TMP, 'bin'), HOME = path.join(TMP, 'home'), LOG = path.join(TMP, 'docker.log');
const D = path.join(HOME, 'resenha-tunnel'), ID = '6ff42ae2-765d-4adf-8112-31c55c1551ef';
fs.mkdirSync(BIN); fs.mkdirSync(HOME);
const fake = (name, body) => fs.writeFileSync(path.join(BIN, name), '#!/bin/sh\n' + body + '\n', { mode: 0o755 });
const sh = (p) => p.replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_, d) => '/' + d.toLowerCase());
const run = (args, env = {}) => {
  fs.writeFileSync(LOG, '');
  const r = spawnSync(BASH, ['-c', 'PATH="$FAKEBIN:$PATH"; export PATH; exec sh "$@"', 'sh', ...args], { windowsHide: true, cwd: ROOT, encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: sh(HOME), FAKEBIN: sh(BIN), LOGF: sh(LOG), TUNEL_URL: '', SERVIDOR: '', ...env } });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), docker: fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean) };
};
const ler = (f) => { try { return fs.readFileSync(path.join(D, f), 'utf8'); } catch { return null; } };
try {
  // ssh falso: pula as opções e roda o comando remoto aqui (PATH só com os falsos e o sistema)
  fake('ssh', `while [ "$1" = -o ]; do shift 2; done; shift; PATH="$FAKEBIN:/usr/bin:/bin" exec sh -c "$*"`);
  fake('sleep', 'exit 0');
  // docker falso: registra tudo; login grava o cert.pem; create grava a credencial; route dns falha com ROTA=existe
  // (a não ser com --overwrite-dns); o contêiner fixo "existe" depois do run
  fake('docker', `echo "$*" >>"$LOGF"; P="$HOME/resenha-tunnel"
case "$1" in
  network) [ "$SEM_REDE" = 1 ] && exit 1 ;;
  rm) rm -f "$LOGF.fixo" ;;
  logs) case "$*" in *fixo*) echo "INF Registered tunnel connection connIndex=0 location=gru01" ;; *) echo https://reserva-x.trycloudflare.com ;; esac ;;
  inspect) case "$*" in
      *Running*resenha-tunnel-fixo) [ "$FIXO_PARADO" = 1 ] && echo false || echo true ;;
      *IPAddress*) echo "172.17.0.2 172.18.0.2 " ;;
      *Networks*) [ "$FORA_DA_REDE" = 1 ] && echo "bridge " || echo "bridge resenha-tunel " ;;
      *Env*) echo TUNNEL_PORT=3001 ;;
      *resenha-tunnel-fixo) [ -f "$LOGF.fixo" ] || exit 1 ;;
    esac ;;
  port) echo "3443/tcp -> 0.0.0.0:3443" ;;
  run) case "$*" in
      # como na imagem de verdade: /home/nonroot é 0700 do usuário dela, e o contêiner roda com o usuário do servidor
      *"/home/nonroot"*) echo "open /home/nonroot/.cloudflared: permission denied" >&2; exit 1 ;;
      *" tunnel login"*) echo "Please open the following URL and log in with your Cloudflare account: https://dash.cloudflare.com/argotunnel?aud=&callback=x"; [ "$SEM_AUTORIZAR" = 1 ] || printf CERT >"$P/cert.pem" ;;
      *" tunnel create "*) printf '{"AccountTag":"a","TunnelSecret":"s","TunnelID":"${ID}"}' >"$P/tunel.json"; echo "Created tunnel resenha with id ${ID}" ;;
      *" route dns "*) if [ "$ROTA" = existe ] && ! echo "$*" | grep -q -- --overwrite-dns; then echo "Failed to add route: code: 1003, reason: Failed to create record resenha.io with err An A, AAAA, or CNAME record with that host already exists." >&2; exit 1; fi
        echo "Added CNAME resenha.io which will route to this tunnel tunnelID=${ID}" ;;
      *"--name resenha-tunnel-fixo"*) touch "$LOGF.fixo" ;;
    esac ;;
esac
exit 0`);
  const passo = (p, env = {}) => run(['deploy/tunel-fixo.sh', ...p, 'umbrel@192.0.2.1'], env);
  const posix = process.platform !== 'win32'; // no Windows, o chmod do Git Bash não muda as permissões de verdade
  const modo = (f) => (fs.statSync(path.join(D, f)).mode & 0o777).toString(8);

  // ---------- login ----------
  let r = passo(['criar', 'resenha.io']);
  ok(r.code === 1 && /Falta o login/.test(r.out) && !r.docker.some((l) => /tunnel (create|route)/.test(l)), 'criar antes do login: para sem criar nada', r);
  r = passo(['login'], { SEM_AUTORIZAR: '1' });
  ok(r.code === 1 && /autorização não chegou/.test(r.out) && ler('cert.pem') === null, 'login sem autorizar: avisa e não grava nada', r);
  r = passo(['login']);
  const lg = r.docker.find((l) => / tunnel login/.test(l)) || '';
  ok(r.code === 0 && /dash\.cloudflare\.com\/argotunnel/.test(r.out) && ler('cert.pem') === 'CERT', 'login: mostra o link de autorização e o cert.pem fica no servidor (~/resenha-tunnel)', r);
  ok(/^run --rm /.test(lg) && /--user \d+:\d+ /.test(lg) && / -e HOME=\/cf /.test(lg) && /resenha-tunnel:\/cf\/\.cloudflared /.test(lg) && /cloudflare\/cloudflared:\d{4}\.\d+\.\d+ tunnel login$/.test(lg), 'login: cloudflared de uma vez só, sem root, versão fixa', lg);
  if (posix) ok(modo('cert.pem') === '600' && (fs.statSync(D).mode & 0o777).toString(8) === '700', 'login: pasta 700 e cert.pem 600');

  // ---------- criar ----------
  r = passo(['criar', 'resenha.io'], { ROTA: 'existe' });
  ok(r.code === 1 && /já existe um registro A, AAAA ou CNAME em resenha\.io/i.test(r.out) && /SOBRESCREVER=1/.test(r.out) && /DNS > Records/.test(r.out), 'criar com registro já no domínio: para, diz o que fazer no painel', r);
  ok(ler('cert.pem') === 'CERT' && ler('config.yml') === null && ler('tunel.json') !== null, 'criar com registro já no domínio: mantém o cert.pem para tentar de novo e não grava a config', [ler('cert.pem'), ler('config.yml')]);
  r = passo(['criar', 'resenha.io'], { ROTA: 'existe', SOBRESCREVER: '1' });
  ok(r.code === 0 && !r.docker.some((l) => / tunnel create /.test(l)) && /uso o mesmo/.test(r.out), 'criar de novo: reaproveita o túnel já criado (não cria outro)', r);
  ok(r.docker.some((l) => new RegExp(` tunnel route dns --overwrite-dns ${ID} resenha\\.io$`).test(l)), 'SOBRESCREVER=1: troca o registro (--overwrite-dns) pelo túnel', r.docker);
  const cfg = ler('config.yml') || '';
  ok(cfg === `tunnel: ${ID}\ncredentials-file: /etc/cloudflared/tunel.json\ningress:\n  - hostname: resenha.io\n    service: http://resenha:3001\n  - service: http_status:404\n`, 'criar: config com o ID, resenha.io → http://resenha:3001 e, por último, 404', cfg);
  ok(ler('cert.pem') === null && /cert\.pem apagado/.test(r.out), 'criar: apaga o cert.pem no fim (só o tunel.json fica)', r.out);
  if (posix) ok(modo('config.yml') === '600' && modo('tunel.json') === '600', 'criar: config e credencial 600');
  fs.rmSync(D, { recursive: true, force: true });
  passo(['login']); r = passo(['criar', 'Resenha.IO'], { MANTER_CERT: '1' });
  ok(r.code === 0 && r.docker.some((l) => new RegExp(` tunnel create --credentials-file /cf/\\.cloudflared/tunel\\.json resenha$`).test(l)) && r.docker.some((l) => new RegExp(` tunnel route dns ${ID} resenha\\.io$`).test(l)), 'criar: cria o túnel "resenha" e aponta o domínio (minúsculo), sem trocar registro', r.docker);
  ok(ler('cert.pem') === 'CERT' && /MANTER_CERT=1/.test(r.out), 'MANTER_CERT=1: guarda o cert.pem e avisa', r.out);
  r = run(['deploy/tunel-fixo.sh', 'criar', 'resenha io', 'umbrel@192.0.2.1']);
  ok(r.code === 1 && /Informe o domínio/.test(r.out) && r.docker.length === 0, 'criar com domínio inválido: para antes do servidor', r);

  // ---------- subir ----------
  r = passo(['subir'], { SEM_REDE: '1' });
  ok(r.code === 1 && /rede resenha-tunel não existe/.test(r.out) && !r.docker.some((l) => /^run /.test(l)), 'subir sem a rede do deploy: para', r);
  r = passo(['subir']);
  const up = r.docker.find((l) => /--name resenha-tunnel-fixo/.test(l)) || '';
  ok(r.code === 0 && /Link fixo no ar: https:\/\/resenha\.io/.test(r.out), 'subir: o link fixo fica no ar e mostra o endereço', r);
  ok(/^run -d --name resenha-tunnel-fixo --restart=always --network resenha-tunel --user \d+:\d+ -e HOME=\/tmp -v \S+resenha-tunnel:\/etc\/cloudflared:ro cloudflare\/cloudflared:\d{4}\.\d+\.\d+ tunnel --no-autoupdate --config \/etc\/cloudflared\/config\.yml run$/.test(up), 'subir: restart always, rede resenha-tunel, sem root, pasta só leitura, versão fixa', up);
  ok(!r.docker.some((l) => /resenha-tunnel( |$)/.test(l.replace(/resenha-tunnel-fixo/g, '').replace(/resenha-tunnel:/g, ''))), 'subir: não mexe no túnel rápido de reserva (resenha-tunnel)', r.docker);

  // ---------- conferir-tunel.sh: lê o domínio da config e confere os dois ----------
  fake('curl', `for a; do case "$a" in http*) u=$a ;; esac; done
case "$u" in *resenha.io*) [ "$FIXO_FORA" = 1 ] && { printf 000; exit 7; }; printf 200 ;; *trycloudflare*|*:3443/*) printf 200 ;; *) printf 000; exit 7 ;; esac`);
  r = run(['deploy/conferir-tunel.sh', 'umbrel@192.0.2.1']);
  ok(r.code === 0 && /ok {4}Cloudflare Tunnel responde: https:\/\/resenha\.io/.test(r.out) && /ok {4}Cloudflare Tunnel responde: https:\/\/reserva-x\.trycloudflare\.com/.test(r.out), 'conferir-tunel: confere o link fixo (da config) e o de reserva', r.out);
  r = run(['deploy/conferir-tunel.sh', 'umbrel@192.0.2.1'], { FIXO_FORA: '1' });
  ok(r.code === 1 && /FALHA Cloudflare Tunnel: http 000 em https:\/\/resenha\.io/.test(r.out), 'conferir-tunel: link fixo fora do ar → falha', r.out);

  // ---------- servidor.sh: o deploy mostra o link fixo e não mexe nele ----------
  const src = fs.readFileSync(path.join(ROOT, 'deploy/servidor.sh'), 'utf8');
  const fn = (n) => src.slice(src.indexOf(`${n}() {`), src.indexOf('\n}\n', src.indexOf(`${n}() {`)) + 3);
  fs.writeFileSync(path.join(TMP, 'fixo.sh'), fn('tunel_fixo') + 'tunel_fixo\n');
  r = run([sh(path.join(TMP, 'fixo.sh'))]);
  ok(r.code === 0 && /Link fixo: https:\/\/resenha\.io \(resenha-tunnel-fixo; não foi mexido\)/.test(r.out) && !r.docker.some((l) => /^(run|rm|stop|kill)/.test(l)), 'servidor.sh: mostra o link fixo e não mexe nele', r);
  r = run([sh(path.join(TMP, 'fixo.sh'))], { FIXO_PARADO: '1' });
  ok(/AVISO: o link fixo .* está parado: https:\/\/resenha\.io/.test(r.out) && /tunel-fixo\.sh subir/.test(r.out), 'servidor.sh: avisa quando o link fixo está parado', r.out);
  r = run([sh(path.join(TMP, 'fixo.sh'))], { FORA_DA_REDE: '1' });
  ok(/AVISO: o container do Resenha não está na rede resenha-tunel .*https:\/\/resenha\.io.*TUNEL=1/.test(r.out), 'servidor.sh: avisa quando o container trocado saiu da rede (TUNEL=0) e o link fixo não chega', r.out);
  ok(/aviso_3000\n {2}if \[ "\$1" != app \]; then tunel_fixo; fi/.test(src), 'servidor.sh: confere o link fixo de novo depois da troca do container');
  fs.rmSync(path.join(TMP, 'docker.log.fixo'), { force: true });
  r = run([sh(path.join(TMP, 'fixo.sh'))]);
  ok(r.code === 0 && r.out === '', 'servidor.sh sem link fixo: não diz nada', r);
} finally { fs.rmSync(TMP, { recursive: true, force: true }); }
console.log(fails ? `\n${fails} FALHA(S)` : '\ntunel-fixo-unit-test: tudo ok');
process.exit(fails ? 1 : 0);
