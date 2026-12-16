// O app de PC aberto por um teste pode baixar o instalador da versão nova (102 MB) para a pasta temporária: a página
// pede a atualização mesmo com LC_TEST_NO_UPDATE. watchSetups() anota os instaladores que já existiam; a função que ela
// devolve apaga, no fim do teste, só os que apareceram durante ele (o app já fechado).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const RE = /^Resenha-Setup-.*\.exe$|^Resenha-.*-x86_64\.AppImage$/i;
const list = () => { try { return fs.readdirSync(os.tmpdir()).filter((n) => RE.test(n)); } catch { return []; } };
export function watchSetups() {
  const before = new Set(list());
  return () => { for (const n of list()) if (!before.has(n)) try { fs.rmSync(path.join(os.tmpdir(), n), { force: true }); } catch { } };
}
