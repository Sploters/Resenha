// Atualização do AppImage (Linux, desktop/main.js runInstaller): o app é um arquivo só (process.env.APPIMAGE). A versão
// nova, já baixada e conferida com a assinatura, é copiada para o lado do arquivo atual (mesma pasta = mesmo disco) e
// renomeada por cima: troca atômica. O app aberto segue rodando do arquivo antigo (o sistema o mantém até fechar).
// Pasta sem permissão de escrita, disco cheio etc.: não troca, apaga a cópia pela metade e o app fica na versão atual.
// Testado por scripts/appimage-unit-test.mjs.
const fs = require('node:fs');
const path = require('node:path');

function swapAppImage({ file, target, log = () => { } }) {
  if (!file || !target) return false;
  const tmp = path.join(path.dirname(target), '.' + path.basename(target) + '.novo');
  try {
    fs.copyFileSync(file, tmp);
    fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, target);
    return true;
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* nada a limpar */ }
    log('atualização: não deu para trocar o AppImage', target, e.message);
    return false;
  }
}

// O app está rodando de dentro de um AppImage? Só se o executável estiver na montagem dele (APPDIR). Um .deb aberto a
// partir de um AppImage herda APPIMAGE no ambiente e não pode se achar AppImage (trocaria o arquivo do outro app).
function currentAppImage(env = process.env, execPath = process.execPath) {
  const ai = env.APPIMAGE; let dir = env.APPDIR;
  if (!ai || !dir) return null;
  try { dir = fs.realpathSync(dir); } catch { /* compara como veio */ }
  const rel = path.relative(dir, execPath);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? ai : null;
}

// Reabrir o AppImage. O app.relaunch do Electron não serve: ele reabre pelo programa de dentro da montagem do AppImage,
// que some quando este processo fecha (o app fechava e não voltava). Um sh, fora da montagem, espera este processo sair
// (até 30 s, por causa da trava de instância única) e abre o AppImage de novo. O ambiente vai sem o que aponta para a
// montagem antiga (o AppImage novo monta e preenche de novo). O Electron deixa arquivos da montagem abertos para os filhos
// (app.asar, icudtl.dat): sem fechar, o app reaberto os herdava e a montagem antiga (e o AppImage antigo, já trocado no
// disco) ficava presa enquanto ele estivesse aberto. O bash fecha tudo além de 0-2 (o sh do Debian/Ubuntu não fecha
// descritor acima de 9: sem bash, só não fecha).
const REOPEN = '[ -n "$BASH_VERSION" ] && for f in /proc/$$/fd/*; do n=${f##*/}; [ "$n" -gt 2 ] 2>/dev/null && eval "exec $n<&-"; done; i=0; while kill -0 "$1" 2>/dev/null && [ "$i" -lt 300 ]; do sleep 0.1; i=$((i+1)); done; shift; exec "$@"';
function relaunchAppImage({ target, args = [], pid = process.pid, env = process.env, spawn = require('node:child_process').spawn, log = () => { }, shell = fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh' }) {
  if (!target) return false;
  const clean = {};
  // listas (PATH, XDG_DATA_DIRS…): tira só as entradas da montagem; sem PATH o app reaberto não achava o navegador
  for (const [k, v] of Object.entries(env)) {
    if (['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD'].includes(k)) continue;
    const all = String(v).split(path.delimiter), rest = env.APPDIR ? all.filter(x => !x.includes(env.APPDIR)) : all;
    if (rest.length === all.length) clean[k] = v; else if (rest.some(Boolean)) clean[k] = rest.join(path.delimiter);
  }
  try {
    const p = spawn(shell, ['-c', REOPEN, 'resenha-reabrir', String(pid), target, ...args], { windowsHide: true, detached: true, stdio: 'ignore', env: clean });
    p.on?.('error', (e) => log('reabrir o AppImage falhou', e.message)); p.unref?.();
    return true;
  } catch (e) { log('reabrir o AppImage falhou', e.message); return false; }
}

module.exports = { swapAppImage, currentAppImage, relaunchAppImage, REOPEN };
