// Reabrir o app onde parou: o último canal (ou conversa direta) e, se a pessoa estava lendo mais para cima, a mesma
// mensagem no mesmo ponto da tela. Antes abrir o app (ou o site sem #/...) caía sempre nos Amigos e no fim do chat.
// - lc_rota: o endereço (#/servidor/canal ou #/@me/conversa) da última tela de chat; vale só para abrir sem endereço
//   (nav.js applyRoute na 1ª vez), nunca numa reconexão. No celular (mobile.js cuida da pilha de telas) não muda nada;
// - lc_pos: { cid, mid, off } da mensagem no alto do chat quando a pessoa rolou para cima (no fim, apaga). Ao abrir o
//   mesmo canal pela rota guardada, o chat.js volta para ela (restoreSpot).
const ROUTE = 'lc_rota', POS = 'lc_pos';
const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const write = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { } };
const CHAT_ROUTE = /^#\/(?:\d{6,24}|@me)\/\d{6,24}$/;

export function saveRoute(hash) { if (CHAT_ROUTE.test(hash)) write(ROUTE, hash); }
// canal de chat que a 1ª tela vai abrir (o do endereço ou, sem endereço e fora do celular, o guardado), sem gastar o
// firstOpen: o app.js pede as mensagens dele junto com a conexão
export function openingChannel(hash, phone) {
  const h = hash && hash !== '#' && hash !== '#/' ? hash : phone ? '' : read(ROUTE) || '';
  return CHAT_ROUTE.test(h) ? h.slice(h.lastIndexOf('/') + 1) : null;
}
// 1ª abertura da página (uma vez só; reconexão não passa aqui): arma a volta para a posição guardada (vale também no F5,
// que mantém o endereço) e, abrindo sem endereço, devolve a rota guardada
let used = false, pending = null;
export function firstOpen(hash, phone) {
  if (used) return null; used = true;
  if (phone) return null;
  pending = read(POS);
  if (hash && hash !== '#' && hash !== '#/') return null;
  const r = read(ROUTE); return r && CHAT_ROUTE.test(r) ? r : null;
}

// rolagem feita pela pessoa (box.userAt: mainview.js stickToBottom): guarda a mensagem do alto; no fim, apaga
let t = 0;
export function trackSpot(box, cid) {
  if (Date.now() - (box.userAt || 0) > 1500) return;
  pending = null; clearTimeout(t);
  t = setTimeout(() => {
    if (!box.isConnected) return;
    if (box.scrollHeight - box.scrollTop - box.clientHeight < 120) { if (read(POS)?.cid === cid) write(POS, null); return; }
    const top = box.getBoundingClientRect().top, el = [...box.querySelectorAll(':scope > [data-mid]')].find(e => e.getBoundingClientRect().bottom > top);
    if (el) write(POS, { cid, mid: el.dataset.mid, off: Math.round(el.getBoundingClientRect().top - top) });
  }, 400);
}

// 1ª abertura do canal da rota guardada: volta para a mensagem e o ponto onde a pessoa estava. jump(mid) traz o trecho
// em volta quando ela não está entre as carregadas (msgactions.js jumpTo)
// A abertura pode montar o canal mais de uma vez (a cópia guardada e depois a do servidor): cada montagem nos primeiros
// 6 s volta para o ponto; a pessoa rolando (trackSpot) encerra
export async function restoreSpot(box, cid, jump) {
  const p = pending; if (!p || p.cid !== cid) return;
  p.until ||= Date.now() + 6000; if (Date.now() > p.until) { pending = null; return; }
  let el = box.querySelector(`:scope > [data-mid="${p.mid}"]`);
  if (!el) { await jump(p.mid); el = box.querySelector(`:scope > [data-mid="${p.mid}"]`); el?.classList.remove('hl'); }
  if (!el) return;
  box.stick = false;
  box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top - p.off;
}
