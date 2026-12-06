// Voltar do navegador (ou o botão/gesto de voltar do celular) fecha o que está aberto por cima — configurações, imagem
// ampliada, janelas — em vez de trocar a tela de baixo e deixar o painel aberto. Cada camada aberta põe uma entrada no
// histórico com o mesmo endereço (lcOver = profundidade); voltar tira as camadas acima da entrada que ficou.
// Fechar pelo X/Esc chama a função devolvida, que tira a entrada do histórico também.
// No celular as telas (conversa, Amigos, Jogos…) também são camadas (mobile.js); trocar de tela passa por unwindTo.
const stack = [];
let skip = 0; // voltas que nós mesmos pedimos (fechou pelo X): o popstate delas não fecha mais nada
let unwinding = null; // unwindTo esperando o voltar terminar
const waiting = []; // unwindTo pedido enquanto um voltar nosso ainda não terminou
let tidy = null; // celular (mobile.js): entrada que sobrou acima da camada de cima sai do histórico na hora
// camada que trocou por outra (o painel de GIF pelo de emoji) pode deixar uma entrada sem dona embaixo da nova: o tidy a tira
// quando a nova fecha. Profundidade = a de cima + 1 (com as camadas contíguas, o mesmo que antes)
export function backCloses(close) {
  const depth = topDepth() + 1, e = { close, depth, done: false };
  stack.push(e);
  // a entrada já existe quando uma camada troca por outra do mesmo nível (abrir as configurações de novo): reaproveita
  if (history.state?.lcOver !== depth) history.pushState({ ...(history.state || {}), lcOver: depth }, '');
  return (keepHistory) => {
    if (e.done) return; e.done = true;
    const i = stack.indexOf(e); if (i >= 0) stack.splice(i, 1);
    if (keepHistory) return;
    // a volta espera o código atual terminar: se no mesmo instante outra camada abriu no lugar desta (menu trocado pelo
    // submenu, uma janela pela seguinte), ela fica com a mesma entrada. Antes, o voltar pedido aqui chegava depois da
    // entrada nova e deixava uma entrada sobrando (era preciso apertar voltar duas vezes). Uma troca de tela no celular
    // (unwindTo) já tira esta entrada junto com as outras
    setTimeout(() => {
      if (tidy?.()) return settle(); // celular: tira todas as entradas acima da camada que ficou
      if (!unwinding && !stack.some(x => x.depth >= depth) && history.state?.lcOver === depth) { skip++; history.back(); }
    }, 0);
  };
}
// fecha as camadas acima de depth (sem cada uma pedir o seu voltar), tira as entradas delas do histórico de uma vez e,
// quando o voltar termina, chama fn(hashMudou) — ainda dentro do popstate, antes do hashchange que ele traz
export function unwindTo(depth, fn) {
  if (skip || unwinding) { waiting.push(() => unwindTo(depth, fn)); return; }
  while (stack.length && stack[stack.length - 1].depth > depth) { const e = stack.pop(); if (!e.done) { e.done = true; try { e.close('nav'); } catch (err) { console.error(err); } } }
  const n = (history.state?.lcOver || 0) - depth;
  if (n <= 0) return fn(false);
  const from = location.href;
  unwinding = () => fn(location.href !== from);
  history.go(-n);
}
// troca de tela (go, link do chat) com um voltar nosso ainda a caminho (fechou uma janela logo antes): espera ele terminar.
// Sem isso o voltar chegava depois do endereço novo e desfazia a troca (a tela voltava para a anterior)
export function afterNav(fn) { if (skip || unwinding) waiting.push(fn); else fn(); }
export const topDepth = () => (stack.length ? stack[stack.length - 1].depth : 0);
export const navBusy = () => !!(skip || unwinding);
// f() diz se o histórico deve ficar sem sobras: entradas acima da camada de cima (que ficaram de uma troca, ou o avançar do
// Safari para uma que já fechou) saem assim que aparecem. Só no celular; no computador fica como sempre foi
export const tidyHistory = (f) => { tidy = f; };
function settle() {
  if (skip || unwinding) { if (!waiting.includes(settle)) waiting.push(settle); return; }
  const cur = history.state?.lcOver || 0, top = topDepth();
  if (cur > top) { skip++; history.go(top - cur); }
}
const next = () => { while (!skip && !unwinding && waiting.length) waiting.shift()(); };
addEventListener('popstate', () => {
  if (unwinding) { const f = unwinding; unwinding = null; try { f(); } catch (err) { console.error(err); } next(); return; }
  if (skip) { skip--; next(); return; }
  const d = history.state?.lcOver || 0;
  while (stack.length && stack[stack.length - 1].depth > d) { const e = stack.pop(); if (!e.done) { e.done = true; try { e.close(); } catch (err) { console.error(err); } } }
  if (tidy?.() && d > topDepth()) { skip++; history.go(topDepth() - d); }
});
