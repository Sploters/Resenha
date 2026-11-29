// Horário de silêncio (Configurações → Notificações): todo dia, de "from" a "to" (ex.: 23:00 às 08:00), os servidores
// ficam sem som e sem aviso (as não lidas continuam contando); mensagens diretas e chamadas ainda avisam, a não ser que
// a pessoa desligue isso também. No celular (ntfy), o "Bora?" e os convites para a call não chegam nesse horário
// (server/push.js usa esta mesma função com o fuso guardado em prefs.quiet.tz).
// prefs.quiet = { on: true, from: '23:00', to: '08:00', dms: true, tz: 'America/Sao_Paulo' }
// Sem import nenhum de propósito: o servidor também usa (server/push.js) e state.js importa daqui.
export const QUIET_DEFAULT = { on: false, from: '23:00', to: '08:00', dms: true };
const mins = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? Math.min(23, +m[1]) * 60 + Math.min(59, +m[2]) : null; };
// minutos desde a meia-noite naquele fuso (sem fuso válido: o do aparelho/servidor)
function minuteOfDay(date, tz) {
  if (tz) { try { const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date); return +p.find(x => x.type === 'hour').value * 60 + +p.find(x => x.type === 'minute').value; } catch { /* fuso inválido */ } }
  return date.getHours() * 60 + date.getMinutes();
}
// está no horário de silêncio agora? (intervalo que passa da meia-noite, como 23:00 → 08:00, também vale)
export function quietNow(prefs, date = new Date()) {
  const q = prefs?.quiet; if (!q?.on) return false;
  const a = mins(q.from), b = mins(q.to); if (a == null || b == null || a === b) return false;
  const t = minuteOfDay(date, q.tz);
  return a < b ? t >= a && t < b : t >= a || t < b;
}
