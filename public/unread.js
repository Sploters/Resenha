// Não lidas e menções: título da aba, ícone (favicon), selo do app e piscar a janela; marcar como lido.
import { S, api, channelById, closeNotifs, channelMuted, channelUnmuted, serverMuted, desktop } from './state.js';
import { renderRail } from './rail.js';
import { renderSide } from './side.js';
import { inboxBadge } from './inbox.js';
import { paintTabBadges } from './plugins.js';
// número no ícone (ideia "notification settings", Stoat #1254): título da aba, ícone da aba (favicon), ícone do app
// instalado (PWA) e barra de tarefas do app desktop. Notificações → "Ícone e barra de tarefas": só menções (padrão),
// menções + ponto para mensagens não lidas, ou nada.
const unreadCounts = () => Object.keys(S.unread).some(cid => { if (!S.unread[cid]) return false; const ch = channelById(cid); if (!ch || channelMuted(cid)) return false; return !ch.guild_id || !serverMuted(ch.guild_id) || channelUnmuted(ch); });
// os dois ícones da aba (48 e 32 px, public/icons/favicon-*.png): o número vai nos dois, desenhado a partir do de 48
const favLinks = [...document.querySelectorAll('link[rel="icon"]')], favBases = favLinks.map(l => l.getAttribute('href')), favLink = favLinks[0], favBase = favBases[0];
let favKey = '';
function setFavicon(n, dot) {
  const key = n ? 'n' + Math.min(n, 10) : dot ? 'dot' : ''; if (!favLink || key === favKey) return; favKey = key;
  if (!key) { favLinks.forEach((l, i) => l.setAttribute('href', favBases[i])); return; }
  const img = new Image();
  img.onload = () => {
    if (favKey !== key) return;
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 64, 64);
    x.fillStyle = '#FF2E88'; x.beginPath(); x.arc(46, 18, n ? 18 : 12, 0, Math.PI * 2); x.fill();
    if (n) { x.fillStyle = '#000'; x.font = 'bold 26px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(n > 9 ? '9+' : String(n), 46, 20); }
    const u = c.toDataURL('image/png'); favLinks.forEach(l => l.setAttribute('href', u));
  };
  img.src = favBase;
}
// menção ou mensagem direta com a janela em segundo plano: o ícone pisca na barra de tarefas (app desktop) ou o título da
// aba alterna com "Nova menção" (navegador) até voltar para a Resenha
let blinkTimer = 0;
export function attention(who) {
  if (S.prefs.taskbarFlash === false || document.hasFocus()) return;
  if (desktop?.flashFrame) return desktop.flashFrame();
  if (blinkTimer || S.prefs.titleBlink === false) return;
  let on = false;
  blinkTimer = setInterval(() => { if (document.hasFocus()) { clearInterval(blinkTimer); blinkTimer = 0; return updateTitle(); } on = !on; document.title = on ? `🔔 ${who || 'Nova menção'}` : baseTitle(); }, 1200);
}
const mentionTotal = () => Object.values(S.mentions).reduce((a, b) => a + b, 0);
const baseTitle = () => { const mode = S.prefs.badgeMode || 'mentions', n = mentionTotal(); return mode === 'off' ? 'Resenha' : (n ? `(${n}) ` : mode === 'unread' && unreadCounts() ? '• ' : '') + 'Resenha'; };
// conversa direta silenciada: continua marcada como não lida, mas sem número na lista, na barra, no título e no ícone.
// Ao vivo a mensagem já não soma (gateway.js); aqui sai o número que estava lá quando silenciou (neste ou em outro aparelho)
export function dropMutedDMs() {
  let n = 0; for (const id of S.dms.keys()) if (S.mentions[id] && channelMuted(id)) { delete S.mentions[id]; n++; }
  if (n) { renderRail(); renderSide(); updateTitle(); }
}
export function updateTitle() {
  const mode = S.prefs.badgeMode || 'mentions', n = mode === 'off' ? 0 : mentionTotal(), dot = mode === 'unread' && !n && unreadCounts();
  if (!blinkTimer) document.title = baseTitle();
  desktop?.setBadge?.(n || (dot ? -1 : 0));
  setFavicon(n, dot);
  try { if (n || dot) navigator.setAppBadge?.(n || undefined)?.catch?.(() => { }); else navigator.clearAppBadge?.()?.catch?.(() => { }); } catch { }
  for (const btn of document.querySelectorAll('.inbox-btn')) { btn.querySelector('.ibadge')?.remove(); const b = inboxBadge(); if (b) btn.append(b); }
  paintTabBadges();
}
// "Marcar como não lida": enquanto a pessoa continua no canal, abrir/focar/chegar mensagem não marca como lido de novo.
// Sai quando ela troca de canal (chat.js loadChannel → releaseUnreadHold) ou pede "Marcar como lido".
let held = null;
export const unreadHeld = (cid) => held === cid;
export function releaseUnreadHold(cid) { if (held && held !== cid) held = null; }
// qualquer troca de tela que não seja o próprio canal (Amigos, Arquivos, outro canal…) solta a trava: ao voltar, marca como lido
addEventListener('hashchange', () => { if (held && !location.hash.split('/').includes(held)) held = null; });
export function applyUnread(d, hold) {
  S.unread[d.channel_id] = { count: d.count, last_id: d.last_id, first_id: d.first_id, first_at: d.first_at };
  if (hold) held = d.channel_id;
  renderRail(); renderSide(); updateTitle();
}
export async function markUnread(m) {
  const d = await api('POST', `/channels/${m.channel_id}/unread`, { message_id: m.id });
  applyUnread(d, S.view.cid === m.channel_id);
  return d;
}
export function ack(cid, force) {
  if (held === cid && !force) return;
  if (held === cid) held = null;
  closeNotifs(cid);
  if (!S.unread[cid] && !S.mentions[cid]) return;
  delete S.unread[cid]; delete S.mentions[cid]; if (S.mentionFrom) delete S.mentionFrom[cid]; api('POST', `/channels/${cid}/ack`).catch(() => { });
  renderRail(); renderSide(); updateTitle();
}
