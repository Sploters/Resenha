// Sino na sala de voz (server/voicewatch.js): "me avise quando tiver gente". Clique direito numa sala de voz → Me avise
// quando… (2+ a 5+ pessoas) ou numa pessoa → Avisar quando entrar numa call. Vale uma vez só, até as 4 h da manhã (mínimo 6 h);
// na sala também "Sempre que alguém entrar": toda vez, até desligar, no máximo 1 aviso a cada 10 min (o servidor controla).
// O sininho ao lado da sala mostra o pedido ativo. O aviso chega com som (sem som em Não perturbe), notificação e Entrar;
// com o app fechado, pelo celular (ntfy, Configurações → Notificações).
import { h, icon, avatar } from './util.js';
import { S, api, toast, notify, user, channelById, guild } from './state.js';
import { playSound } from './sounds.js';
import { chName } from './chnames.js';

const ctx = {}; // injetado por app.js: go, joinVoice, renderSide
export const initVoiceWatch = (c) => Object.assign(ctx, c);
S.vwatch = new Map(); // 'room:<cid>' | 'user:<uid>' -> pedido
const key = (kind, target) => kind + ':' + target;

export async function loadVoiceWatches() {
  const r = await api('GET', '/voice-watches').catch(() => null);
  if (Array.isArray(r)) setList(r);
}
function setList(list) {
  S.vwatch.clear();
  for (const w of list) if (w.expires_at > Date.now()) S.vwatch.set(key(w.kind, w.target), w);
  ctx.renderSide?.();
}
export const roomWatch = (cid) => { const w = S.vwatch.get(key('room', cid)); return w && w.expires_at > Date.now() ? w : null; };
export const userWatch = (uid) => { const w = S.vwatch.get(key('user', uid)); return w && w.expires_at > Date.now() ? w : null; };

// vale até as próximas 4 h da manhã (quem joga de madrugada não perde o pedido à meia-noite), mas pelo menos 6 h: pedido
// feito às 2 h da manhã vale até as 8 h (o servidor limita a 24 h)
export function defaultUntil(now = new Date()) {
  const t = new Date(now); t.setHours(4, 0, 0, 0);
  if (t <= now) t.setDate(t.getDate() + 1);
  return Math.min(Math.max(+t, +now + 6 * 3600e3), +now + 24 * 3600e3);
}
// "04:00" ou "amanhã 04:00" (às 8 h da manhã, "até 04:00" sozinho parecia já ter passado; radar V23)
const untilTxt = (t) => (new Date(t).toDateString() === new Date().toDateString() ? '' : 'amanhã ') + new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

async function setWatch(kind, target, min, always = false) {
  try {
    const w = await api('PUT', '/voice-watches', { kind, target, min, ...(always ? { always: true } : {}), until: defaultUntil() });
    S.vwatch.set(key(kind, target), w); ctx.renderSide?.();
    toast(w.always ? `Aviso toda vez que alguém entrar em ${chName(w.channel)} (no máximo 1 a cada 10 min, até você desligar)`
      : kind === 'room' ? `Aviso quando ${chName(w.channel)} tiver ${min}+ pessoas (uma vez, até ${untilTxt(w.expires_at)})` : `Aviso quando ${w.user.display_name} entrar numa call (uma vez, até ${untilTxt(w.expires_at)})`);
  } catch (e) { toast(e.message, true); }
}
async function clearWatch(kind, target) {
  S.vwatch.delete(key(kind, target)); ctx.renderSide?.();
  await api('DELETE', `/voice-watches/${kind}/${target}`).catch(() => { });
}

// item do clique direito numa sala de voz (public/chmenu.js)
export function roomWatchItem(c) {
  const w = roomWatch(c.id), opt = (n) => ({ label: `Tiver ${n}+ pessoas`, radio: !w?.always && w?.min === n, fn: () => setWatch('room', c.id, n) });
  const always = { label: 'Sempre que alguém entrar', radio: !!w?.always, fn: () => setWatch('room', c.id, null, true) };
  return { label: 'Me avise quando…', icon: 'bell', hint: w?.always ? 'Sempre · até 1 aviso a cada 10 min' : w ? `${w.min}+ pessoas · até ${untilTxt(w.expires_at)}` : `Uma vez só, até ${untilTxt(defaultUntil())}`,
    sub: [opt(2), opt(3), opt(4), opt(5), '-', always, w && '-', w && { label: 'Parar de avisar', danger: true, fn: () => { clearWatch('room', c.id); toast('Aviso da sala desligado'); } }] };
}
// item do clique direito numa pessoa (public/usermenu.js)
export function userWatchItem(uid) {
  if (!uid || uid === S.me?.id || user(uid)?.bot) return null;
  const w = userWatch(uid);
  return { label: 'Avisar quando entrar numa call', checked: !!w, fn: () => (w ? (clearWatch('user', uid), toast('Aviso desligado')) : setWatch('user', uid)) };
}
// sininho ao lado do nome da sala (public/side.js)
export const roomWatchMark = (c) => { const w = c.type === 2 && roomWatch(c.id); return w ? h('span.vwatchmark', { title: w.always ? 'Você é avisado toda vez que alguém entra (no máximo 1 aviso a cada 10 min)' : `Você vai ser avisado quando tiver ${w.min}+ pessoas (até ${untilTxt(w.expires_at)})` }, icon('bell', 12)) : null; };

// ---------------------------------------------------------------- eventos do servidor
export function onVoiceWatchEvent(t, d) {
  if (t === 'VOICE_WATCHES') return setList(Array.isArray(d) ? d : []);
  if (t === 'VOICE_WATCH_FIRE') banner(d);
}
function banner(d) {
  document.getElementById('vwatch-banner')?.remove();
  const ch = channelById(d.channel.id) || d.channel, g = guild(d.channel.guild_id) || d.guild;
  const byUser = (d.reason === 'user' || d.reason === 'join') && d.user; // "sempre" (join): quem entrou, se dá para ver a presença dele
  const title = byUser ? `${d.user.display_name} entrou em ${chName(ch)}` : d.reason === 'join' ? `Alguém entrou em ${chName(ch)}` : `${d.count} pessoas em ${chName(ch)}`;
  const names = (d.people || []).filter(u => !(byUser && u.id === d.user.id)).map(u => u.display_name); // no aviso de pessoa, ela já está no título (radar V18)
  const sub = [g?.name, names.length ? names.slice(0, 4).join(', ') + (names.length > 4 ? ` e mais ${names.length - 4}` : '') : null].filter(Boolean).join(' · ');
  const enter = () => { el.remove(); ctx.go?.(d.channel.guild_id, d.channel.id); ctx.joinVoice?.(d.channel.id); };
  const el = h('div#vwatch-banner.callinv.inbanner.vwatch-banner', { role: 'alert' },
    byUser ? avatar(user(d.user.id) || d.user, 48, { status: false }) : h('span.in-bigic', icon('bell', 26)),
    h('div', { style: { flex: 1, minWidth: 0 } }, h('b', title), h('div.cbsub', sub)),
    h('div.ib-btns', h('button.btn.grey', { onclick: () => el.remove() }, 'Depois'), h('button.btn.green', { onclick: enter }, icon('voice', 14), 'Entrar')));
  document.body.append(el);
  if (S.me?.status !== 'dnd') playSound('event');
  notify(title, sub, enter);
  setTimeout(() => { if (document.getElementById('vwatch-banner') === el) el.remove(); }, 90000);
}
