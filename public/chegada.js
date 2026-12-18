// Chegada de quem foi convidado (server/chegada.js): conta, sem dizer quem, até onde a pessoa vai do link até a primeira
// conversa. Só o tipo do link e o passo; cada passo uma vez por chegada. A marca fica neste navegador por 7 dias, para
// contar a 1ª mensagem mesmo que ela venha noutro dia. Depois do login, respeita "Enviar estatísticas de uso" (uxStats).
import { S } from './state.js';

const KEY = 'lc_chegada', TTL = 7 * 864e5, LAST = ['primeira_msg', 'primeira_voz'];
const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v && Date.now() - v.t < TTL && Array.isArray(v.s) ? v : null; } catch { return null; } };
const save = (v) => { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* sem armazenamento: não conta */ } };

// abriu um link de convite sem estar logado. O mesmo link aberto de novo (recarregou, voltou outro dia) não conta outra vez
export function arrivalStart(kind) {
  if (navigator.webdriver && !window.__lcArrivalTest) return; // testes automáticos não entram na conta
  const v = read(); if (v?.k === kind) return;
  save({ k: kind, t: Date.now(), s: [] }); arrivalStep('abriu');
}
export function arrivalStep(step, detail = '') {
  const v = read(); if (!v) return;
  if (S.token && S.prefs?.uxStats === false) return save(null);
  const key = detail ? step + ':' + detail : step;
  if (v.s.includes(key) || (LAST.includes(step) && v.s.includes('entrou'))) return; // a 1ª conversa só conta para conta nova
  v.s.push(key); save(LAST.every(x => v.s.includes(x)) ? null : v); // chegou à conversa por escrito e na voz: acabou
  fetch('/api/chegada', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ k: v.k, s: step, d: detail }) }).catch(() => { });
}
// motivo do erro ao criar a conta, pela resposta (nunca o que foi digitado)
export function signupErrKind(e) {
  if (!e?.status) return 'rede';
  if (e.status === 429) return 'limite';
  const m = String(e.message || '').toLowerCase();
  return /usuário/.test(m) ? 'nome' : /senha/.test(m) ? 'senha' : /código|convite/.test(m) ? 'codigo' : 'outro';
}
export const inviteErrKind = (e) => (e?.status === 429 ? 'limite' : e?.status === 404 ? 'invalido' : e?.status === 403 ? 'banido'
  : e?.status === 410 ? (/usado/.test(String(e.message)) ? 'esgotado' : 'vencido') : 'outro');
