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

module.exports = { swapAppImage };
