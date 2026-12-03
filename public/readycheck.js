// "Todo mundo pronto?" na chamada, lado do app (servidor: server/readycheck.js). Com 3 ou mais pessoas na chamada aparece
// o botão na barra; quem clica pergunta a todos, cada um responde Sim ou Não em até 30 s e o cartão acima da barra mostra,
// ao vivo, quem disse Sim, quem disse Não e quem falta. No fim, quem não respondeu aparece como "não respondeu" (diferente
// de "Não") e o resultado fica na tela por alguns segundos.
// - som curto ao chegar a pergunta (Configurações → Sons), exceto para quem perguntou e para quem está ensurdecido;
// - quem entrou na chamada depois da pergunta vê o cartão, mas não responde;
// - numa queda curta o servidor reenvia o estado na volta (VOICE_RESUME); se mesmo assim o prazo passar sem resultado,
//   o cartão fecha sozinho STALE_MS depois (não fica preso em "0 s" com o botão desativado).
import { h, icon } from './util.js';
import { S, nameOf, toast, channelById } from './state.js';
import { playSound } from './sounds.js';
import { roomCount } from './voicerooms.js';

export const READY_MIN = 3, RESULT_MS = 8000, STALE_MS = 3000;
let voiceRef = null, rerender = () => { }, rc = null, hideT = 0, tick = 0;
export function initReadyCheck(voice, onChange) { voiceRef = voice; rerender = onChange || rerender; }

const ERR = {
  notin: 'Só quem está na chamada pode usar o "Todo mundo pronto?".', few: `Precisa de pelo menos ${READY_MIN} pessoas na chamada.`,
  busy: 'Já tem um "Todo mundo pronto?" aberto nesta chamada.', cooldown: 'Espere alguns segundos para perguntar de novo.',
  closed: 'Esse "Todo mundo pronto?" já terminou.', notincluded: 'Você entrou depois da pergunta: só acompanha esta verificação.',
};
const secsLeft = () => Math.max(0, Math.ceil((rc.ends - Date.now()) / 1000));
const pctLeft = () => Math.max(0, Math.min(100, (rc.ends - Date.now()) / (rc.total_ms || 30000) * 100));
const state = (u) => rc.answers[u] || (rc.done ? 'none' : 'wait');
const stale = () => !!rc && !rc.done && Date.now() > rc.ends + STALE_MS; // o prazo passou e o resultado não chegou
const clear = () => { rc = null; clearTimeout(hideT); };
const LABEL = { yes: 'Pronto', no: 'Não', wait: 'Aguardando', none: 'Não respondeu' };
const ICO = { yes: 'check', no: 'x', wait: 'clock', none: 'clock' };

export function onReadyCheck(t, d) {
  if (t === 'READY_CHECK_ERR') return toast(ERR[d.code] || 'Não deu para fazer a verificação.', true);
  if (!voiceRef?.active || d.channel_id !== voiceRef.channelId) return;
  if (d.none) { if (rc) { clear(); rerender(); } return; } // voltou de uma queda e não há verificação (nem fim recente)
  const fresh = rc?.id !== d.id, ended = d.done && !rc?.done;
  rc = { ...d, ends: Date.now() + (d.left_ms || 0) };
  clearTimeout(hideT);
  if (fresh && !d.done && d.by !== S.me.id && d.members.includes(S.me.id) && !voiceRef.deafened) playSound('readyCheck');
  if (d.done) { const id = d.id; hideT = setTimeout(() => { if (rc?.id === id) { rc = null; rerender(); } }, Math.max(500, RESULT_MS - (d.ended_ms || 0))); }
  const box = document.querySelector('#stage .rcbox');
  if (fresh || ended || !box) rerender(); else box.replaceWith(readyPanel() || '');
  startTick();
}
// contagem: só o número e a barrinha mudam (sem redesenhar o palco a cada segundo)
function startTick() {
  if (tick) return;
  tick = setInterval(() => {
    const box = document.querySelector('#stage .rcbox');
    if (stale()) { clear(); clearInterval(tick); tick = 0; rerender(); return; }
    if (!rc || rc.done || !box) { clearInterval(tick); tick = 0; return; }
    const l = box.querySelector('.rc-left'), b = box.querySelector('.rc-bar i');
    if (l) l.textContent = secsLeft() + ' s';
    if (b) b.style.width = pctLeft() + '%';
  }, 250);
}
const answer = (a) => { if (rc && !rc.done) voiceRef.send('READY_CHECK', { answer: a, id: rc.id }); };

// botão da barra da chamada: só com 3 ou mais pessoas (bots não contam)
export function readyButton(ch) {
  if (!voiceRef?.active || voiceRef.channelId !== ch.id || roomCount(ch.id) < READY_MIN) return null;
  const open = !!rc && !rc.done && !stale() && rc.channel_id === ch.id;
  return h('button.roundbtn.rc-btn' + (open ? '.active' : ''), {
    title: open ? '"Todo mundo pronto?" em andamento' : 'Todo mundo pronto? (pergunta a todos da chamada)', 'aria-label': 'Todo mundo pronto?',
    disabled: open, onclick: () => voiceRef.send('READY_CHECK', { start: true }),
  }, icon('check', 22));
}

// cartão acima da barra (vai dentro da .bar da chamada)
export function readyPanel() {
  if (!rc) return null;
  if (!voiceRef?.active || rc.channel_id !== voiceRef.channelId || stale()) { clear(); return null; } // saiu da chamada, ou o fim não chegou
  if (!rc.done) startTick(); // a contagem para sem o cartão na tela (outro canal aberto): volta junto com ele
  const me = S.me.id, gid = channelById(rc.channel_id)?.guild_id, inList = rc.members.includes(me), mine = rc.answers[me];
  const yes = rc.members.filter(u => rc.answers[u] === 'yes').length, no = rc.members.filter(u => rc.answers[u] === 'no').length, wait = rc.members.length - yes - no;
  const who = rc.by === me ? 'Você perguntou' : `${nameOf(rc.by, gid)} perguntou`;
  const title = !rc.done ? 'Todo mundo pronto?' : !no && !wait ? 'Todo mundo pronto!' : `${yes} de ${rc.members.length} prontos`;
  const sub = !rc.done ? `${who} · ${wait ? `falta${wait > 1 ? 'm' : ''} ${wait}` : 'todos responderam'}`
    : [no && `${no} disse não`, wait && `${wait} não respondeu`].filter(Boolean).join(' · ') || 'Bora jogar!';
  return h('div.rcbox' + (rc.done ? '.done' + (!no && !wait ? '.allin' : '') : ''), { role: 'status', 'aria-live': 'polite', onclick: (e) => e.stopPropagation() },
    h('div.rc-head', h('b', title), !rc.done && h('span.rc-left', secsLeft() + ' s'),
      rc.done && h('button.rc-x', { title: 'Fechar', 'aria-label': 'Fechar', onclick: () => { clear(); rerender(); } }, icon('x', 14))),
    h('div.rc-sub', sub),
    !rc.done && h('div.rc-bar', h('i', { style: { width: pctLeft() + '%' } })),
    h('ul.rc-list', rc.members.map(u => h('li.rc-' + state(u), { title: `${nameOf(u, gid)}: ${LABEL[state(u)]}` },
      icon(ICO[state(u)], 14), h('span', nameOf(u, gid) + (u === me ? ' (você)' : '')), h('small', LABEL[state(u)])))),
    !rc.done && inList && h('div.rc-ans',
      h('button.btn.green.sm' + (mine === 'yes' ? '.on' : ''), { 'aria-pressed': String(mine === 'yes'), onclick: () => answer('yes') }, icon('check', 16), 'Sim'),
      h('button.btn.red.sm' + (mine === 'no' ? '.on' : ''), { 'aria-pressed': String(mine === 'no'), onclick: () => answer('no') }, icon('x', 16), 'Não')),
    !rc.done && !inList && h('div.rc-sub', 'Você entrou depois da pergunta: só acompanha.'));
}
