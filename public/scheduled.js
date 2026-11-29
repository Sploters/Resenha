// "Enviar mais tarde" (server/scheduled.js): + do campo de mensagem → Enviar mais tarde… abre a janela com o texto que
// estava no campo e os horários prontos; a faixa acima do campo mostra as agendadas deste canal (editar, mandar agora,
// cancelar). Sincroniza entre aparelhos (SCHEDULED); falha na hora de sair (perdeu a permissão…) avisa e fica na lista.
import { h, icon } from './util.js';
import { S, api, toast, notify, modal, confirmBox } from './state.js';
import { presets, whenText } from './reminders.js';
import { protectFiles } from './e2ee.js';

S.scheduled = [];
export async function loadScheduled() {
  const r = await api('GET', '/scheduled').catch(() => null);
  if (Array.isArray(r)) { S.scheduled = r; renderSchedBar(); }
}
export function onScheduledEvent(t, d) {
  if (t === 'SCHEDULED') { S.scheduled = Array.isArray(d) ? d : []; renderSchedBar(); return; }
  if (t === 'SCHEDULED_FAILED') {
    const where = d.channel ? (d.channel.guild_id ? '#' + d.channel.name : 'a conversa') : 'o canal';
    toast(`Mensagem agendada para ${where} não saiu: ${d.error}`, true);
    notify('Mensagem agendada não saiu', `${where}: ${d.error}`);
  }
}
const pad = (n) => String(n).padStart(2, '0');
const localInput = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

// janela de agendar (nova) ou editar (s: a agendada)
export async function scheduleModal(ch, s = null) {
  if (!s && await protectFiles(ch.id)) return toast('Conversa protegida: agendar mensagem ainda não funciona aqui.', true);
  const ta = document.querySelector('#composer textarea'), fromComposer = !s && ta?.dataset.cid === ch.id ? ta.value : '';
  const text = h('textarea.sched-text', { rows: 4, maxlength: 4000, placeholder: 'Escreva a mensagem…' }); text.value = s ? s.content : fromComposer;
  let at = s ? s.send_at : presets()[1][1];
  const when = h('input', { type: 'datetime-local', value: localInput(at), onchange: () => { at = new Date(when.value).getTime(); drawChips(); } });
  const chips = h('div.sched-chips');
  const drawChips = () => chips.replaceChildren(...presets().filter(([l]) => l !== 'Em 20 minutos').map(([l, t]) => h('button.sched-chip' + (Math.abs(t - at) < 60e3 ? '.on' : ''), { type: 'button', onclick: () => { at = t; when.value = localInput(t); drawChips(); } }, l)));
  drawChips();
  modal(s ? 'Editar mensagem agendada' : 'Enviar mais tarde', ch.guild_id ? '#' + ch.name : null,
    h('div.sched-modal', text, h('div.f', h('span', 'Quando'), chips, when), h('p.hintline', 'Sai sozinha na hora, mesmo com o app fechado. Dá para editar, mandar agora ou cancelar na faixa acima do campo de mensagem.')),
    [{ label: 'Cancelar', cls: 'link' }, { label: s ? 'Salvar' : 'Agendar', fn: async () => {
      const content = text.value.trim(); if (!content) { toast('Escreva a mensagem', true); return false; }
      if (!Number.isFinite(at) || at < Date.now() + 55e3) { toast('Escolha um horário daqui a pelo menos 1 minuto', true); return false; }
      try {
        const r = s ? await api('PATCH', '/scheduled/' + s.id, { content, send_at: at }) : await api('POST', `/channels/${ch.id}/scheduled`, { content, send_at: at, reply_to: S.replyTo?.id, reply_ping: S.prefs.replyPing !== false });
        S.scheduled = [...S.scheduled.filter(x => x.id !== r.id), r].sort((a, b) => a.send_at - b.send_at); renderSchedBar();
        if (!s && fromComposer && ta?.isConnected) { ta.value = ''; ta.dispatchEvent(new Event('input')); }
        toast(`Mensagem agendada para ${whenText(r.send_at)}`);
      } catch (e) { toast(e.message, true); return false; }
    } }], { width: 'min(520px, 94vw)' });
  setTimeout(() => { text.focus(); text.setSelectionRange(text.value.length, text.value.length); }, 50);
}

// faixa acima do campo: "2 mensagens agendadas neste canal" e a lista ao abrir
let openList = false;
export function renderSchedBar() {
  const bar = document.getElementById('sched-bar'); if (!bar) return;
  const cid = document.querySelector('#composer textarea')?.dataset.cid, list = S.scheduled.filter(s => s.channel_id === cid);
  if (!list.length) { bar.classList.add('hidden'); bar.replaceChildren(); openList = false; return; }
  bar.classList.remove('hidden');
  const failed = list.filter(s => s.error).length;
  const head = h('button.sched-head', { type: 'button', 'aria-expanded': String(openList), onclick: () => { openList = !openList; renderSchedBar(); } },
    icon('clock', 16), h('span', list.length === 1 ? `1 agendada · sai ${whenText(list[0].send_at)}` : `${list.length} agendadas · a próxima ${whenText(list[0].send_at)}`),
    failed > 0 && h('b.sched-err', failed === 1 ? '1 não saiu' : `${failed} não saíram`), icon('caret', 14));
  const row = (s) => h('div.sched-row' + (s.error ? '.err' : ''),
    h('div.sched-txt', h('small', s.error ? 'Não saiu: ' + s.error : whenText(s.send_at)), h('span', s.content.length > 140 ? s.content.slice(0, 140) + '…' : s.content)),
    h('div.sched-btns',
      h('button.ibtn', { title: 'Editar', 'aria-label': 'Editar', onclick: () => { const ch = { id: s.channel_id, ...(s.channel || {}) }; scheduleModal(ch, s); } }, icon('edit', 16)),
      h('button.ibtn', { title: 'Mandar agora', 'aria-label': 'Mandar agora', onclick: async () => { try { await api('POST', `/scheduled/${s.id}/send`); } catch (e) { toast(e.message, true); } } }, icon('send', 16)),
      h('button.ibtn', { title: 'Cancelar', 'aria-label': 'Cancelar', onclick: async () => { if (!await confirmBox('Cancelar mensagem agendada', 'Ela não vai ser enviada.', 'Cancelar mensagem')) return; S.scheduled = S.scheduled.filter(x => x.id !== s.id); renderSchedBar(); api('DELETE', '/scheduled/' + s.id).catch(() => { }); } }, icon('trash', 16))));
  bar.replaceChildren(head, openList && h('div.sched-list', list.map(row)));
}
