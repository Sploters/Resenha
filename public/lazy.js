// Partes do app carregadas só quando usadas (import() dinâmico): ficam fora dos pacotes da abertura. No celular com 4G
// lento cada 100 KB a menos na abertura é ~0,5 s a menos até a primeira tela (Lighthouse mobile, 2026-12-05: 273 KB do
// pacote principal sem uso no início).
// Uso: const xMod = lazy(<nome>, <função que faz o import() do arquivo>); cada arquivo escreve o seu import() (a versão de um
// módulo só muda a de quem o usa de fato: server/static.js), e o mesmo nome devolve o mesmo ponteiro em todo o app.
// - call(nome, ...args): carrega (na 1ª vez) e chama; devolve a promessa do resultado. Já carregado: chama na hora.
//   Não carregou (sem rede): avisa e devolve undefined.
// - ifLoaded(nome, ...args): só se já carregou ou está carregando (eventos que só importam com a tela aberta).
// - m: o módulo, se já carregou (para quem desenha na hora e pode esperar o próximo redesenho).
// - ready(fn): roda fn(módulo) ao carregar (o contexto que o app.js injeta).
import { toast } from './state.js';

const all = new Map();
function make(load) {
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
export function lazy(name, load) {
  let x = all.get(name); if (!x) all.set(name, x = make(load));
  return x;
}
