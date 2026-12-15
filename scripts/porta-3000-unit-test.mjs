// A porta 3000 (HTTP, sem criptografia) não é publicada em nenhuma interface do servidor, e o deploy/conferir-tunel.sh
// reprova se ela estiver aberta. Roda os scripts de verdade com docker, ssh e curl falsos (nada de Docker nem rede).
// Uso: node scripts/porta-3000-unit-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASH = process.platform === 'win32' ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'].find((p) => fs.existsSync(p)) : 'bash';
if (!BASH) { console.log('bash do Git não encontrado: teste pulado'); process.exit(0); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'resenha-3000-')), BIN = path.join(TMP, 'bin'), HOME = path.join(TMP, 'home');
fs.mkdirSync(BIN); fs.mkdirSync(path.join(HOME, 'resenha'), { recursive: true }); fs.mkdirSync(path.join(HOME, 'resenha-data'));
for (const f of ['server', 'public', 'deploy']) fs.mkdirSync(path.join(HOME, 'resenha', f));
for (const f of ['server/voz.js', 'server/sfu.js', 'server/index.js', 'package.json', 'Dockerfile']) fs.writeFileSync(path.join(HOME, 'resenha', f), f + '\n');
const fake = (name, body) => fs.writeFileSync(path.join(BIN, name), '#!/bin/sh\n' + body + '\n', { mode: 0o755 });
const sh = (p) => p.replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_, d) => '/' + d.toLowerCase());
const run = (args, env) => {
  const r = spawnSync(BASH, ['-c', 'PATH="$FAKEBIN:$PATH"; export PATH; exec sh "$@"', 'sh', ...args], { windowsHide: true, cwd: ROOT, encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: sh(HOME), FAKEBIN: sh(BIN), LOGF: sh(path.join(TMP, 'docker.log')), ...env } });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};
try {
  // ---------- deploy/servidor.sh ----------
  // docker falso: registra os "run"; o túnel rápido antigo aponta para a 3000 e passa para a porta interna (a não ser com FALHA=1)
  fake('docker', `case "$1" in
  run) echo "$*" >>"$LOGF"; case "$*" in *resenha-tunnel-novo*) [ "$FALHA" = 1 ] && exit 1; touch "$LOGF.novo";; esac ;;
  pull) exit 1 ;;
  image) [ "$SEM_IMAGEM" = 1 ] && exit 1; exit 0 ;;
  logs) echo "https://novo-endereco.trycloudflare.com" ;;
  inspect)
    case "$*" in
      *Args*resenha-tunnel) if [ -f "$LOGF.novo" ]; then echo "tunnel --no-autoupdate --url http://resenha:3001"; else echo "\${ARGS_TUNEL:-tunnel --url http://192.0.2.1:3000}"; fi ;;
      *Env*resenha) echo TUNNEL_PORT=3001 ;;
      *Networks*resenha) echo "bridge resenha-tunel " ;;
      *Networks*resenha-tunnel) echo "bridge " ;;
      *Running*resenha-voz*) ;; # servidor antigo: voz e app num container só (o deploy separa)
      *Running*) echo true ;;
    esac ;;
esac
exit 0`);
  fake('sleep', 'exit 0'); fake('ip', 'exit 0');
  const deploy = (env) => { for (const f of ['docker.log', 'docker.log.novo']) fs.rmSync(path.join(TMP, f), { force: true }); fs.rmSync(path.join(HOME, '.resenha-deploy'), { recursive: true, force: true });
    const r = run(['deploy/servidor.sh', 'instalar', '192.0.2.1', '1'], env); let log = ''; try { log = fs.readFileSync(path.join(TMP, 'docker.log'), 'utf8'); } catch { }
    return { ...r, main: log.split('\n').find((l) => / --name resenha /.test(l)) || '', fwd: log.split('\n').find((l) => / --name resenha-vpn /.test(l)) || '' }; };
  // VPN_IP=1 (padrão): a 3443 fica no encaminhador resenha-vpn (rede do servidor, server/vpnproxy.js) e o Resenha só publica a
  // porta interna em 127.0.0.1; VPN_IP=0: o jeito antigo (3443 publicada direto no Resenha, sem o resenha-vpn)
  for (const [tunel, vpn] of [['1', '1'], ['0', '1'], ['1', '0']]) {
    const r = deploy({ TUNEL: tunel, VPN_IP: vpn });
    const portas = [...r.main.matchAll(/(?:-p|--publish)[ =](\S+)/g)].map((m) => m[1]);
    if (vpn === '0') ok(r.code === 0 && portas.includes('3443:3443') && !r.fwd, `TUNEL=${tunel} VPN_IP=0: o container sobe com a 3443 (HTTPS) publicada, sem o resenha-vpn`, r);
    else ok(r.code === 0 && !portas.includes('3443:3443') && portas.includes('127.0.0.1:3444:3444') && /VPN_PROXY_PORT=3444 /.test(r.main) && /VPN_PROXY_FROM=\S+/.test(r.main)
      && / --network host /.test(r.fwd) && /VPN_LISTEN_PORT=3443 /.test(r.fwd) && /server\/vpnproxy\.js/.test(r.fwd), `TUNEL=${tunel}: a 3443 (HTTPS) fica no resenha-vpn, na rede do servidor, e o Resenha só publica a porta interna em 127.0.0.1`, { main: r.main, fwd: r.fwd, out: r.out });
    ok(portas.length > 0 && !portas.some((p) => /(^|:)(3000|3001)(\/tcp)?$/.test(p)) && !/ -P | --publish-all| --network host/.test(r.main), `TUNEL=${tunel}: a 3000 e a porta do túnel não são publicadas`, portas);
    // quem já tinha o deploy anterior (mesmo código, sem o "portas=") precisa trocar o container, senão a 3000 ficaria aberta
    const velho = run(['-c', `cd "$HOME/resenha" && H=$(find server/voz.js server/sfu.js server/punch.js server/voztunnel.js server/ipv6watch.js package.json package-lock.json Dockerfile -type f 2>/dev/null | LC_ALL=C sort | xargs sha1sum | sha1sum | cut -c1-40); [ "${tunel}" != 0 ] && H=$(echo "$H tunel=3001" | sha1sum | cut -c1-40); echo $H`]).out.trim();
    const novo = fs.readFileSync(path.join(HOME, '.resenha-deploy', 'rodando-voz'), 'utf8').trim();
    ok(/^[0-9a-f]{40}$/.test(velho) && /^[0-9a-f]{40}$/.test(novo) && velho !== novo, `TUNEL=${tunel}: quem tinha o deploy anterior troca o container`, { velho, novo });
    ok(/AVISO.*porta 3000/.test(r.out) === (tunel === '0'), `TUNEL=${tunel}: ${tunel === '0' ? 'avisa que o túnel antigo ficou na 3000' : 'sem aviso, porque o túnel passou para a porta interna (com a imagem que já estava no servidor)'}`, r.out);
  }
  ok(/AVISO.*porta 3000/.test(deploy({ TUNEL: '1', FALHA: '1' }).out), 'o túnel novo não subiu: avisa que o antigo aponta para a 3000 fechada');
  ok(/não consegui baixar a imagem[\s\S]*AVISO.*porta 3000/.test(deploy({ TUNEL: '1', SEM_IMAGEM: '1' }).out), 'sem a imagem do túnel: não mexe nele e avisa');
  const av = (ARGS_TUNEL, TUNEL) => deploy({ ARGS_TUNEL, TUNEL }).out;
  for (const a of ['tunnel --no-autoupdate run --token x', 'tunnel --config /c.yml run', 'tunnel --url http://192.0.2.1:3000 run --token x']) {
    ok(/AVISO.*túnel nomeado.*à mão/.test(av(a, '0')) && !/TUNEL=1/.test(av(a, '0')), `nomeado com TUNEL=0: manda conferir o destino à mão (${a})`);
    const o = av(a, '1'); ok(/túnel nomeado.*não foi mexido.*3000/.test(o) && !/Rode o deploy de novo/.test(o), `nomeado com TUNEL=1: avisa e não manda rodar com TUNEL=1 (${a})`, o);
  }
  ok(/AVISO.*porta interna.*TUNEL=1/.test(av('tunnel --url http://resenha:3001', '0')), 'rápido na porta interna com TUNEL=0: avisa que o túnel cai');

  // ---------- deploy/conferir-tunel.sh ----------
  // curl falso: cada porta responde 200 se estiver em ABERTAS; ssh falso: portas publicadas em PUB
  fake('ssh', `case "$*" in *"docker port"*) printf '%s\\n' $PUB ;; *Networks*) echo "172.17.0.2 172.18.0.2 " ;; *Env*) echo TUNNEL_PORT=3001 ;; *logs*) echo https://x.trycloudflare.com ;; esac`);
  fake('curl', `for u; do :; done; while [ $# -gt 0 ]; do case "$1" in http*) u=$1 ;; esac; shift; done
case "$u" in *trycloudflare*) printf 200; exit 0 ;; esac
p=\${u#*://*:}; p=\${p%%/*}; case " $ABERTAS " in *" $p "*) printf 200 ;; *) printf 000; exit 7 ;; esac`);
  const conf = (ABERTAS, PUB) => run(['deploy/conferir-tunel.sh', 'u@192.0.2.1'], { ABERTAS, PUB, TUNEL_URL: '' });
  let r = conf('3443', '3443/tcp'); ok(r.code === 0, 'conferir: 3000 fechada e 3443 aberta → ok', r);
  r = conf('3000 3443', '3443/tcp'); ok(r.code === 1 && /FALHA porta 3000 pela VPN/.test(r.out), 'conferir: 3000 responde pela VPN → falha', r);
  r = conf('3443', '3000/tcp 3443/tcp'); ok(r.code === 1 && /FALHA porta 3000: o Docker a publica/.test(r.out), 'conferir: 3000 publicada (mesmo sem responder pela VPN) → falha', r);
  r = conf('', '3443/tcp'); ok(r.code === 1 && /FALHA porta 3443/.test(r.out), 'conferir: 3443 não responde → falha', r);
  r = conf('3001 3443', '3443/tcp'); ok(r.code === 1 && /FALHA porta 3001 pela VPN/.test(r.out), 'conferir: a porta do túnel responde pela VPN → falha', r);
} finally { fs.rmSync(TMP, { recursive: true, force: true }); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nporta-3000-unit-test: tudo ok');
process.exit(fails ? 1 : 0);
