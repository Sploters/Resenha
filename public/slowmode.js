// Modo lento do canal na tela (a regra de verdade fica no servidor: server/slowmode.js). Acima do campo de mensagem, uma
// faixa diz que o canal tem modo lento e conta quanto falta para a próxima mensagem. Antes da hora, o Enter não envia: o
// texto fica no campo. Se o servidor recusar (outro aparelho mandou antes, por exemplo), o texto volta ao campo e a
// contagem passa a usar o tempo que o servidor informou. Quem modera não tem limite.
import { h, icon } from './util.js';
import { S, can, PERM, channelById } from './state.js';

export const SLOW_STEPS = [0, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600];
const MOD = PERM.ADMIN | PERM.MANAGE_CHANNELS | PERM.MANAGE_MESSAGES | PERM.MODERATE;

// "1 min 30 s", "2 h", "45 s"
export function slowLabel(s) {
  s = Math.max(0, Math.ceil(+s || 0));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return [hh && `${hh} h`, mm && `${mm} min`, ss && `${ss} s`].filter(Boolean).join(' ') || '0 s';
}
const clock = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}` : `${Math.floor(s / 60)}`) + ':' + String(s % 60).padStart(2, '0');

// o intervalo que vale neste canal: o dele, ou o do canal pai (comentário em post de fórum ou conversa). null = sem modo lento
export function slowOf(ch, perm = can) {
  if (!ch?.guild_id) return null;
  const src = ch.slowmode > 0 ? ch : ch.type === 11 && ch.parent_id ? channelById(ch.parent_id) : null;
  if (!(src?.slowmode > 0)) return null;
  return { id: src.id, secs: src.slowmode, exempt: perm(ch.guild_id, MOD) };
}
const next = () => (S.slowNext ||= {}); // canal -> quando pode mandar de novo
export function slowLeft(ch, now = Date.now()) {
  const s = slowOf(ch); if (!s || s.exempt) return 0;
  const t = (next()[s.id] || 0) - now;
  return t > 0 ? Math.ceil(t / 1000) : 0;
}
// mensagem aceita: começa a contagem (o servidor contou a partir de agora)
export function slowSent(ch) { const s = slowOf(ch); if (s && !s.exempt) next()[s.id] = Date.now() + s.secs * 1000; renderSlowBar(); }
// o servidor recusou (429 com slowmode): o tempo dele vale
export function slowRefused(ch, secs) { const s = slowOf(ch); if (s) next()[s.id] = Date.now() + Math.max(1, Math.ceil(+secs || 0)) * 1000; renderSlowBar(); }

export function renderSlowBar() {
  clearTimeout(renderSlowBar.t);
  const bar = document.getElementById('slow-bar'); if (!bar) return;
  const ch = channelById(S.view.cid), s = slowOf(ch);
  bar.classList.toggle('hidden', !s);
  if (!s) return bar.replaceChildren();
  const left = s.exempt ? 0 : slowLeft(ch);
  bar.replaceChildren(icon('clock', 16), h('span', h('b', 'Modo lento: '), `1 mensagem a cada ${slowLabel(s.secs)} por pessoa.`,
    s.exempt ? ' Você modera este canal: sem limite para você.' : left ? h('b.sl-wait', ` Próxima em ${clock(left)}.`) : ' Você já pode mandar.'));
  bar.classList.toggle('waiting', !!left);
  if (left) renderSlowBar.t = setTimeout(renderSlowBar, 1000);
}
