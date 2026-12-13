// Balão de fala na chamada: quem está na chamada e manda mensagem no chat daquela sala ganha um balão de HQ em cima do
// próprio avatar, no quadro da chamada (stage.js), por 5 s. Fundo branco, texto preto em negrito, contorno preto de 3 px,
// sombra dura, levemente torto, rabinho apontando para o avatar. Texto longo cortado com "…"; emoji aparece normal
// (emoji do servidor vira :nome:, menção vira @nome). Mensagem nova da mesma pessoa troca o balão e conta os 5 s de novo.
import { h } from './util.js';
import { S, mentionText, channelById } from './state.js';
import { voice } from './gateway.js';

const SHOW_MS = 5000, MAX = 70;
const said = new Map(); // uid -> { text, until, at, tilt }
const cut = (s) => { const a = [...s]; return a.length > MAX ? a.slice(0, MAX - 1).join('').trimEnd() + '…' : s; }; // por letra: não parte emoji ao meio

// o balão da pessoa, se ela falou há menos de 5 s (entra no quadro a cada redesenho da chamada)
export function callBubble(uid) {
  const b = said.get(uid); if (!b || Date.now() >= b.until) return null;
  return h('div.cbubble' + (Date.now() - b.at < 400 ? '.pop' : ''), { style: { '--tilt': b.tilt + 'deg' }, 'aria-hidden': 'true' }, h('span', b.text));
}
function paint(uid) {
  for (const t of document.querySelectorAll(`#stage .tile.utile[data-uid="${CSS.escape(uid)}"]`)) {
    const old = t.querySelector(':scope > .cbubble'), el = callBubble(uid);
    if (old && el) old.replaceWith(el); else if (old) old.remove(); else if (el) t.append(el);
  }
}
// MESSAGE_CREATE (gateway.js): só mensagens do chat da chamada em que estou, de alguém que está nela
export function onCallMessage(m) {
  if (!voice?.active || !m || m.channel_id !== voice.channelId || !m.author_id) return;
  if (S.voice.get(m.author_id)?.channel_id !== voice.channelId) return;
  const gid = channelById(m.channel_id)?.guild_id || null;
  let text = mentionText(m.content || '', gid).replace(/\s+/g, ' ').trim();
  if (!text && m.attachments?.length) text = '📎 ' + (m.attachments.length > 1 ? `${m.attachments.length} anexos` : 'anexo');
  if (!text) return;
  const prev = said.get(m.author_id);
  said.set(m.author_id, { text: cut(text), until: Date.now() + SHOW_MS, at: Date.now(), tilt: Math.round((Math.random() * 4 - 2) * 10) / 10 });
  clearTimeout(prev?.timer); paint(m.author_id);
  said.get(m.author_id).timer = setTimeout(() => { said.delete(m.author_id); paint(m.author_id); }, SHOW_MS + 50);
}
