// Apaga a pasta de dados de um teste. No Windows, logo depois do srv.kill() o banco (SQLite) ainda fica preso por alguns
// instantes ao processo que está terminando, e o fs.rmSync falha com EPERM/EBUSY: o teste que passou terminava com erro.
// Tenta de novo por até 15 s (no Linux apaga na primeira).
import fs from 'node:fs';
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export function rmRetry(dir) {
  for (const end = Date.now() + 15000; ;) {
    try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch (e) {
      if (!['EPERM', 'EBUSY', 'ENOTEMPTY', 'EACCES'].includes(e.code) || Date.now() > end) throw e;
      nap(150);
    }
  }
}
