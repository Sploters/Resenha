// Partes do app carregadas só quando usadas (import() dinâmico): ficam fora dos pacotes da abertura. No celular com 4G
// lento cada 100 KB a menos na abertura é ~0,5 s a menos até a primeira tela (Lighthouse mobile, 2026-12-05: 273 KB do
// pacote principal sem uso no início). Cada módulo tem um ponteiro só, aqui, usado por todos que o chamam.
// - call(nome, ...args): carrega (na 1ª vez) e chama; devolve a promessa do resultado. Já carregado: chama na hora.
//   Não carregou (sem rede): avisa e devolve undefined.
// - ifLoaded(nome, ...args): só se já carregou ou está carregando (eventos que só importam com a tela aberta).
// - m: o módulo, se já carregou (para quem desenha na hora e pode esperar o próximo redesenho).
// - ready(fn): roda fn(módulo) ao carregar (o contexto que o app.js injeta).
import { toast } from './state.js';

function lazy(load) {
  let m = null, p = null; const hooks = [];
  const get = () => (p ||= load().then((x) => { for (const f of hooks) f(x); m = x; return x; }, (e) => { p = null; throw e; }));
  const failed = (e) => { console.warn('[lazy]', e?.message || e); toast('Não deu para abrir agora. Confira a conexão e tente de novo.', true); };
  return {
    get m() { return m; },
    load: get,
    ready(fn) { if (m) fn(m); else hooks.push(fn); },
    call(name, ...a) { return m ? Promise.resolve(m[name](...a)) : get().then((x) => x[name](...a), failed); },
    ifLoaded(name, ...a) { if (m) return m[name](...a); if (p) p.then((x) => x[name](...a), () => { }); },
  };
}
export const rpgMod = lazy(() => import('./rpg.js')); // Mesa de RPG na chamada
export const clipsMod = lazy(() => import('./clipsgallery.js')); // galeria de clipes e o player de um clipe
export const filesMod = lazy(() => import('./files.js')); // aba Arquivos
export const importerMod = lazy(() => import('./importer.js')); // importar conversa do Discord
export const themeEdMod = lazy(() => import('./themeeditor.js')); // editor de tema
export const trimMod = lazy(() => import('./cliptrim.js')); // editor de corte do clipe
export const myClipsMod = lazy(() => import('./myclips.js')); // clipes guardados no aparelho
export const nativeTestMod = lazy(() => import('./nativetest.js')); // teste da captura nativa (app de PC)
export const discordImpMod = lazy(() => import('./discordimport.js')); // importar estrutura do Discord
