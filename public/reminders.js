// "Me lembre disso" (server/reminders.js): clique direito numa mensagem → Me lembre disso → em 20 min, 1 h, 3 h, hoje à
// noite, amanhã cedo ou num horário escolhido. Na hora chega o aviso com "Ir para a mensagem" e "Adiar 1 h"; a lista
// fica na Caixa de entrada → Lembretes. Sincroniza entre aparelhos (evento REMINDERS).
import { h, icon, avatar } from './util.js';
import { S, api, toast, notify, modal, user, channelById } from './state.js';
import { playSound } from './sounds.js';

const ctx = {}; // injetado por app.js: go, jumpTo, inboxChanged()
export const initReminders = (c) => Object.assign(ctx, c);
S.reminders = [];

export async function loadReminders() {
  const r = await api('GET', '/reminders').catch(() => null);
  if (Array.isArray(r)) setList(r);
}
function setList(list) { S.reminders = list; ctx.inboxChanged?.(); }
export const pendingFor = (mid) => S.reminders.find(r => r.message_id === mid && !r.fired_at && !r.saved);
export const savedFor = (mid) => S.reminders.find(r => r.message_id === mid && r.saved);
export const firedCount = () => S.reminders.filter(r => r.fired_at).length;

const hhmm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
export function whenText(t) {
  const d = new Date(t), today = new Date(), tom = new Date(); tom.setDate(tom.getDate() + 1);
  if (d.toDateString() === today.toDateString()) return 'hoje às ' + hhmm(t);
  if (d.toDateString() === tom.toDateString()) return 'amanhã às ' + hhmm(t);
  return d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }) + ' às ' + hhmm(t);
}
// opções do menu: horários prontos (os que já passaram hoje ficam de fora)
export function presets(now = new Date()) {
  const at = (days, hour) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return +d; };
  const out = [['Em 20 minutos', +now + 20 * 60e3], ['Em 1 hora', +now + 3600e3], ['Em 3 horas', +now + 3 * 3600e3]];
  if (now.getHours() < 18) out.push(['Hoje à noite (20:00)', at(0, 20)]);
  out.push(now.getHours() < 6 ? ['Hoje de manhã (09:00)', at(0, 9)] : ['Amanhã de manhã (09:00)', at(1, 9)]); // de madrugada, "de manhã" é hoje
  const toSat = (6 - now.getDay() + 7) % 7 || 7; if (toSat > 1) out.push(['No fim de semana (sáb. 10:00)', at(toSat, 10)]);
  return out;
}

async function setReminder(m, due, note) {
  try {
    const r = await api('POST', '/reminders', { message_id: m.id, due_at: due, ...(note ? { note } : {}) });
    S.reminders = [...S.reminders.filter(x => x.id !== r.id), r]; ctx.inboxChanged?.();
    toast(`Vou te lembrar ${whenText(r.due_at)}`);
  } catch (e) { toast(e.message, true); }
}
export async function dropReminder(id) {
  S.reminders = S.reminders.filter(x => x.id !== id); ctx.inboxChanged?.();
  await api('DELETE', '/reminders/' + id).catch(() => { });
}
function customModal(m) {
  const pad = (n) => String(n).padStart(2, '0'), d = new Date(Date.now() + 3600e3);
  const val = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const when = h('input', { type: 'datetime-local', value: val, min: val.slice(0, 10) + 'T00:00' });
  const note = h('input', { type: 'text', maxlength: 200, placeholder: 'Ex.: responder o Beto, ver o vídeo…' });
  modal('Me lembre disso', null, h('div', h('label.f', 'Quando', when), h('label.f', 'Recado (opcional)', note)),
    [{ label: 'Cancelar', cls: 'link' }, { label: 'Lembrar', fn: async () => {
      const t = new Date(when.value).getTime();
      if (!Number.isFinite(t) || t < Date.now() + 55e3) { toast('Escolha um horário daqui a pelo menos 1 minuto', true); return false; }
      await setReminder(m, t, note.value.trim());
    } }]);
}
// "Salvar mensagem" (sem horário): fica na Caixa de entrada → Lembretes → Salvas, até tirar
export function saveItem(m) {
  if (!m?.id || m.type === 1) return null;
  const cur = savedFor(m.id);
  return { label: cur ? 'Tirar das salvas' : 'Salvar mensagem', hint: cur ? null : 'Fica na Caixa de entrada → Lembretes', fn: async () => {
    if (cur) { dropReminder(cur.id); toast('Tirada das salvas'); return; }
    try { const r = await api('POST', '/reminders', { message_id: m.id, saved: true }); S.reminders = [...S.reminders.filter(x => x.id !== r.id), r]; ctx.inboxChanged?.(); toast('Mensagem salva: está na Caixa de entrada → Lembretes'); }
    catch (e) { toast(e.message, true); }
  } };
}
// item do clique direito na mensagem (public/msgactions.js)
export function reminderItem(m) {
  if (!m?.id || m.type === 1) return null;
  const cur = pendingFor(m.id);
  return { label: 'Me lembre disso', hint: cur ? 'Marcado para ' + whenText(cur.due_at) : null,
    sub: [...presets().map(([l, t]) => ({ label: l, fn: () => setReminder(m, t) })), { label: 'Escolher data e hora…', fn: () => customModal(m) },
      cur && '-', cur && { label: 'Cancelar lembrete', danger: true, fn: () => { dropReminder(cur.id); toast('Lembrete cancelado'); } }] };
}

// ---------------------------------------------------------------- eventos do servidor
export function onReminderEvent(t, d) {
  if (t === 'REMINDERS') return setList(Array.isArray(d) ? d : []);
  if (t === 'REMINDER_FIRE') banner(d);
}
export function openReminder(r) {
  document.getElementById('remind-banner')?.remove();
  const ch = channelById(r.channel_id) || r.channel; if (!ch) return;
  ctx.go?.(ch.guild_id || '@me', r.channel_id); setTimeout(() => ctx.jumpTo?.(r.message_id), 600);
}
const title = (r) => r.note ? `Lembrete: ${r.note}` : `Lembrete: mensagem de ${r.message?.author?.display_name || 'alguém'}`;
const excerpt = (r) => {
  const c = r.message?.content || '', where = r.channel?.guild_id ? `#${r.channel.name}` : 'Mensagem direta';
  return c && !c.startsWith('e2ee:') ? `${where}: ${c.replace(/\s+/g, ' ').slice(0, 120)}` : where;
};
function banner(r) {
  document.getElementById('remind-banner')?.remove();
  const a = r.message?.author;
  const el = h('div#remind-banner.callinv.inbanner', { role: 'alert' },
    a ? avatar(user(a.id) || a, 48, { status: false }) : h('span.in-bigic', icon('clock', 26)),
    h('div', { style: { flex: 1, minWidth: 0 } }, h('b', title(r)), h('div.cbsub', excerpt(r))),
    h('div.ib-btns',
      h('button.btn.grey', { onclick: () => { el.remove(); dropReminder(r.id); setReminder({ id: r.message_id }, Date.now() + 3600e3, r.note); } }, 'Adiar 1 h'),
      h('button.btn.green', { onclick: () => { dropReminder(r.id); openReminder(r); } }, 'Ir para a mensagem')));
  document.body.append(el);
  if (S.me?.status !== 'dnd') playSound('mention');
  notify(title(r), excerpt(r), () => openReminder(r));
  setTimeout(() => { if (document.getElementById('remind-banner') === el) el.remove(); }, 120000);
}
