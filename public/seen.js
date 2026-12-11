// "Quem já viu": em DM, grupo e canal com até 10 pessoas (server/routes/messages.js SEEN_MAX), mini avatares (14 px,
// empilhados, à direita) logo abaixo da última mensagem que cada pessoa leu; andam quando ela lê mais (evento SEEN).
// Desligado em Configurações → Privacidade (S.privacy.reads.seen === false): o servidor não mostra o seu visto aos
// outros nem manda o dos outros para você; aqui também não se desenha nada.
import { S, api, user, nameOf, channelById } from './state.js';
import { h, avatar } from './util.js';

const seen = new Map(); // canal -> Map(usuário -> último id lido); canal grande ou "visto" desligado: Map vazio
const loading = new Set();
const cmp = (a, b) => (a.length - b.length) || (a < b ? -1 : a > b ? 1 : 0); // ids numéricos em texto
export const seenOff = () => S.privacy?.reads?.seen === false;

export async function loadSeen(cid) {
  if (!cid || seen.has(cid) || loading.has(cid) || seenOff()) return;
  loading.add(cid);
  try { const r = await api('GET', `/channels/${cid}/seen`); seen.set(cid, new Map((r?.seen || []).map(x => [x.user_id, x.last_id]))); }
  catch { /* sem a rota (servidor antigo) ou sem acesso: nada a mostrar */ }
  finally { loading.delete(cid); }
  if (S.view.cid === cid) paintSeen();
}
// evento SEEN: alguém da conversa leu mais
export function onSeen(d) {
  const m = seen.get(d.channel_id); if (!m || seenOff()) return;
  const cur = m.get(d.user_id); if (cur && cmp(cur, d.last_id) >= 0) return;
  m.set(d.user_id, d.last_id); if (S.view.cid === d.channel_id) paintSeen();
}
// mensagem nova: quem mandou leu até ela
export function seenSent(msg) {
  const m = seen.get(msg.channel_id); if (!m || !m.has(msg.author_id)) return;
  m.set(msg.author_id, msg.id);
}
// a opção mudou (Privacidade): esquece tudo; ligada de novo, recarrega ao abrir o canal
export function resetSeen() { seen.clear(); paintSeen(); if (!seenOff()) loadSeen(S.view.cid); }

export function paintSeen() {
  const box = document.getElementById('msgs'); if (!box) return;
  box.querySelectorAll(':scope > .seen-row').forEach(e => e.remove());
  const cid = S.view.cid, m = seen.get(cid); if (!m?.size || seenOff()) return;
  const els = [...box.querySelectorAll(':scope > .msg[data-mid]')]; if (!els.length) return;
  const authorOf = new Map((S.messages.get(cid) || []).map(x => [x.id, x.author_id]));
  const at = new Map(); // mensagem -> quem parou nela
  for (const [uid, last] of m) {
    if (uid === S.me?.id || !last) continue;
    let el = null; for (let i = els.length - 1; i >= 0; i--) if (cmp(els[i].dataset.mid, last) <= 0) { el = els[i]; break; }
    if (!el || authorOf.get(el.dataset.mid) === uid) continue; // parou na própria mensagem: não precisa do "visto"
    (at.get(el) || at.set(el, []).get(el)).push(uid);
  }
  const gid = channelById(cid)?.guild_id;
  for (const [el, uids] of at) {
    const names = uids.map(u => nameOf(u, gid)).join(', ');
    el.after(h('div.seen-row', { title: 'Visto por ' + names, 'aria-label': 'Visto por ' + names },
      uids.slice(0, 6).map(u => avatar(user(u), 14, { status: false })), uids.length > 6 && h('span.seen-more', '+' + (uids.length - 6))));
  }
}
