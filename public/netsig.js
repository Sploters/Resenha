// Sinal de internet de cada pessoa na chamada: 4 tracinhos ao lado do nome, no quadro da pessoa (stage.js).
// Cada app manda o próprio atraso (o ping até o servidor de voz, medido em ping.js) a cada 5 s (VOICE_NET); o servidor
// repassa conforme a regra do usuário: o admin do servidor recebe o de todos o tempo todo (tracinhos azuis, atraso exato
// ao passar o mouse); os outros só recebem quem está com conexão ruim (250 ms ou mais), e aí o quadro fica rosa, com o
// avatar um pouco apagado e a etiqueta "travando · 380 ms". Sem notícia há 15 s (saiu, caiu, voltou ao normal): some.
import { h } from './util.js';
import { lastPing } from './ping.js';
import { voice, gwSend } from './gateway.js';
import { can, PERM, channelById } from './state.js';

const net = new Map(); // uid -> { ms, bad, at }
const STALE = 15e3;
const cur = (uid) => { const n = net.get(uid); return n && Date.now() - n.at < STALE && voice?.active && n.cid === voice.channelId ? n : null; };
export const netBad = (uid) => !!cur(uid)?.bad;
const bars = (ms) => (ms <= 80 ? 4 : ms <= 150 ? 3 : ms < 250 ? 2 : 1);

// o elemento ao lado do nome (ou null, sem nada a mostrar)
export function netSig(uid) {
  const n = cur(uid); if (!n) return null;
  const on = bars(n.ms), tip = n.bad ? `Conexão ruim: ${n.ms} ms de atraso` : `Conexão boa: ${n.ms} ms de atraso`;
  const el = h('span.netsig' + (n.bad ? '.bad' : ''), { title: tip, 'aria-label': tip, 'data-uid': uid },
    h('span.nbars', [1, 2, 3, 4].map(i => h('i' + (i <= on ? '.on' : '')))),
    n.bad && h('span.ntag', `travando · ${n.ms} ms`));
  return el;
}
// repinta só o quadro da pessoa, sem redesenhar a chamada inteira
function paint(uid) {
  for (const t of document.querySelectorAll(`#stage .tile.utile[data-uid="${CSS.escape(uid)}"]`)) {
    t.classList.toggle('netbad', netBad(uid));
    const label = t.querySelector(':scope > .label'); if (!label) continue;
    const old = label.querySelector('.netsig'), el = netSig(uid);
    if (old && el) old.replaceWith(el); else if (old) old.remove(); else if (el) label.append(el);
  }
}
export function onNet(d) {
  if (!d?.user_id || !Number.isFinite(d.ms)) return;
  // conexão boa: só o admin mostra (os outros recebem só a volta ao normal, que apaga o aviso)
  const gid = channelById(d.channel_id)?.guild_id;
  if (!d.bad && !(gid && can(gid, PERM.ADMIN))) net.delete(d.user_id);
  else net.set(d.user_id, { ms: d.ms, bad: !!d.bad, at: Date.now(), cid: d.channel_id });
  paint(d.user_id);
}
// envia o próprio atraso a cada 5 s na chamada; e apaga quem ficou sem notícia
setInterval(() => {
  if (voice?.active) { const p = lastPing(); if (p != null) gwSend('VOICE_NET', { ms: p }); }
  for (const [uid, n] of net) if (Date.now() - n.at >= STALE || !voice?.active) { net.delete(uid); paint(uid); }
}, 5000);
