// Fila de avisos de celular que falharam (ntfy e Web Push, server/push.js): tenta de novo com espera crescente, poucas
// vezes; depois tira da fila e registra como "venenoso", sem travar os outros avisos (cada um anda sozinho).
// - Falha passageira (sem rede, tempo esgotado, 429, 5xx): volta para a fila. Recusa definitiva (outros 4xx): venenoso já.
// - Aviso vencido (call ou convite depois de 15 min, Bora depois de 2 h, o resto depois de 24 h) sai sem tentar.
// - A fila vai para DATA_DIR/push-fila.json a cada mudança (sobrevive a um reinício). Arquivo ilegível na abertura: o
//   log diz quantos se perderam (ou que o arquivo estava ilegível). O que sai como venenoso vai para o log e para
//   DATA_DIR/push-venenosos.log (sem o texto do aviso: só tipo, canal, tentativas e o erro).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const DELAYS = [30e3, 2 * 60e3, 10 * 60e3]; // espera antes da 2ª, 3ª e 4ª tentativa
export const MAX_ITEMS = 500;
export const transient = (e) => !e?.status || e.status === 429 || e.status >= 500; // sem status: rede/tempo esgotado
export const lifeOf = (kind) => (kind === 'voice' || kind === 'invite' ? 15 * 60e3 : kind === 'bora' ? 2 * 3600e3 : 24 * 3600e3);

// attempt(item) -> Promise: resolve = entregue; rejeita com erro (status HTTP em e.status quando houver)
export function createPushQueue({ dataDir, attempt, delays = DELAYS, log = console.log, now = () => Date.now(), every = 10e3 } = {}) {
  const file = dataDir && path.join(dataDir, 'push-fila.json'), poisonFile = dataDir && path.join(dataDir, 'push-venenosos.log');
  let items = [];
  if (file && fs.existsSync(file)) {
    try {
      const all = JSON.parse(fs.readFileSync(file, 'utf8')); items = (Array.isArray(all) ? all : []).filter(x => x && x.id && x.until > now());
      const lost = (Array.isArray(all) ? all.length : 0) - items.length;
      if (items.length || lost) log(`[celular] fila de avisos retomada: ${items.length} para tentar de novo${lost ? `, ${lost} vencidos durante a parada (perdidos)` : ''}`);
    } catch (e) { log(`[celular] fila de avisos perdida: arquivo ilegível (${e.message})`); }
  }
  let saveT = null;
  const save = () => {
    if (!file || saveT) return;
    saveT = setTimeout(() => { saveT = null; try { fs.writeFileSync(file + '.tmp', JSON.stringify(items), { mode: 0o600 }); fs.renameSync(file + '.tmp', file); } catch (e) { log(`[celular] não consegui guardar a fila de avisos: ${e.message}`); } }, 200);
    saveT.unref?.();
  };
  const poison = (it, why) => {
    const line = { at: new Date(now()).toISOString(), kind: it.kind, via: it.via, tries: it.tries, erro: String(why || '').slice(0, 200) };
    log(`[celular] aviso descartado (venenoso): ${it.via}/${it.kind} depois de ${it.tries} tentativa(s): ${line.erro}`);
    if (!poisonFile) return;
    try { if (fs.existsSync(poisonFile) && fs.statSync(poisonFile).size > 256e3) fs.renameSync(poisonFile, poisonFile + '.1'); fs.appendFileSync(poisonFile, JSON.stringify(line) + '\n'); } catch { /* disco cheio: fica só no log */ }
  };
  const busy = new Set();
  async function run1(it) {
    busy.add(it.id); it.tries++;
    try { await attempt(it); items = items.filter(x => x !== it); }
    catch (e) {
      if (!transient(e)) { items = items.filter(x => x !== it); poison(it, e.message); }
      else if (it.tries > delays.length) { items = items.filter(x => x !== it); poison(it, e.message); }
      else it.next = now() + delays[it.tries - 1];
    } finally { busy.delete(it.id); save(); }
  }
  function tick() {
    const t = now();
    for (const it of [...items]) {
      if (busy.has(it.id)) continue;
      if (it.until <= t) { items = items.filter(x => x !== it); log(`[celular] aviso vencido sem entregar: ${it.via}/${it.kind} (${it.tries} tentativa(s))`); save(); continue; }
      if (it.next <= t) run1(it); // cada um no seu tempo: um lento ou com erro não segura os outros
    }
  }
  const timer = every ? setInterval(tick, every) : null; timer?.unref?.();
  return {
    // a 1ª tentativa (feita por quem chamou) falhou com `err`: entra na fila se valer a pena
    failed(it, err) {
      const base = { id: crypto.randomUUID(), tries: 1, until: (it.at || now()) + lifeOf(it.kind), ...it };
      if (!transient(err)) return poison(base, err?.message);
      if (items.length >= MAX_ITEMS) return poison(base, 'fila cheia');
      items.push({ ...base, next: now() + delays[0] }); save();
    },
    tick, size: () => items.length, list: () => items.map(x => ({ ...x })),
    stop() { if (timer) clearInterval(timer); if (saveT) { clearTimeout(saveT); saveT = null; } try { if (file) { fs.writeFileSync(file + '.tmp', JSON.stringify(items), { mode: 0o600 }); fs.renameSync(file + '.tmp', file); } } catch { } },
  };
}
