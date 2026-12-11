// Salas de voz para gamers, lado do app (servidor: server/voicerooms.js):
// - senha: pergunta antes de entrar (e de novo se o servidor recusar) e guarda na memória desta página (voice.roomPass);
// - limite: "2/5" e cadeado na barra lateral; sala cheia avisa sem montar o microfone;
// - orador prioritário: "Falar com prioridade" (só com a permissão; clique direito em você na sala); enquanto fala, os apps
//   dos outros abaixam as demais vozes.
import { h, icon } from './util.js';
import { S, nameOf, can, PERM, toast, modal, channelById } from './state.js';

let voiceRef = null, rerender = () => { };
export function initVoiceRooms(voice, onChange) { voiceRef = voice; rerender = onChange || rerender; }

// ---- senha e limite ----
const bypass = (c) => !!c?.guild_id && (can(c.guild_id, PERM.MANAGE_CHANNELS) || can(c.guild_id, PERM.VOICE_MOD));
export const roomCount = (cid) => { let n = 0; for (const v of S.voice.values()) if (v.channel_id === cid && !v.bot) n++; return n; };
export function roomFull(c) {
  const lim = c?.user_limit | 0;
  return lim > 0 && !bypass(c) && roomCount(c.id) >= lim && S.voice.get(S.me.id)?.channel_id !== c.id;
}
export function askRoomPassword(c, wrong = false) {
  return new Promise((res) => {
    const inp = h('input', { type: 'password', maxLength: 64, autocomplete: 'off', name: 'room-pass' });
    let done = false; const fin = (v) => { if (done) return; done = true; res(v); };
    const m = modal(wrong ? 'Senha errada' : 'Sala com senha', c?.name || '', h('label.f', wrong ? 'Tente de novo' : 'Digite a senha da sala', inp),
      [{ label: 'Cancelar', cls: 'link', fn: () => fin(null) }, { label: 'Entrar', fn: () => fin(inp.value) }]);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && inp.value) { fin(inp.value); m.close(); } });
  });
}
// antes de entrar: false = não entra (cancelou a senha ou a sala está cheia)
export async function beforeRoomJoin(c, moved) {
  if (!c || c.type !== 2 || moved) return true;
  if (roomFull(c)) { toast(`A sala está cheia (${roomCount(c.id)}/${c.user_limit})`, true); return false; }
  if (c.voice_locked && !bypass(c) && !voiceRef?.roomPass[c.id]) {
    const pw = await askRoomPassword(c); if (!pw) return false;
    voiceRef.roomPass[c.id] = pw;
  }
  return true;
}
// VOICE_DENIED da sala: true se tratou (senha pedida de novo; sala cheia)
export async function onRoomDenied(d, rejoin) {
  if (d.code === 'full') { toast(d.reason, true); return true; }
  if (d.code !== 'need_password' && d.code !== 'wrong_password') return false;
  const c = channelById(d.channel_id);
  delete voiceRef.roomPass[d.channel_id];
  const pw = await askRoomPassword(c, d.code === 'wrong_password'); if (!pw) return true;
  voiceRef.roomPass[d.channel_id] = pw; rejoin(d.channel_id);
  return true;
}
// barra lateral: cadeado e "2/5"
export function roomBadge(c) {
  if (c?.type !== 2) return null;
  const lim = c.user_limit | 0, n = lim ? roomCount(c.id) : 0;
  return [c.voice_locked ? h('span.vr-lock', { title: 'Sala com senha' }, icon('lock', 12)) : null,
    lim ? h('span.vr-cap' + (n >= lim ? '.full' : ''), { title: n >= lim ? 'Sala cheia' : `Até ${lim} pessoas` }, `${n}/${lim}`) : null].filter(Boolean);
}
// configurações do canal (sala de voz): limite e senha. patch() devolve o que mudou para o PATCH /channels/:id
export function roomSettingsFields(c) {
  const lim = h('input', { type: 'number', min: 0, max: 99, value: c.user_limit | 0, style: { width: '90px' } });
  const pw = h('input', { type: 'password', maxLength: 64, autocomplete: 'new-password', name: 'room-pass-new', placeholder: c.voice_locked ? 'Deixe vazio para manter a senha atual' : 'Sem senha' });
  let clear = false;
  const clearBtn = c.voice_locked && h('button.btn.grey.sm', { type: 'button', onclick: () => { clear = !clear; clearBtn.textContent = clear ? 'A senha sai ao salvar (desfazer)' : 'Tirar a senha'; pw.disabled = clear; } }, 'Tirar a senha');
  const el = h('div', h('label.f', 'Limite de pessoas', h('div.vr-row', lim, h('small.mut', '0 = sem limite. Quem gerencia canais ou modera voz entra mesmo com a sala cheia.'))),
    h('label.f', 'Senha da sala', h('div.vr-row', pw, clearBtn || ''), h('small.mut', 'Quem gerencia canais ou modera voz entra sem senha. Quem já acertou não digita de novo até a senha mudar.')));
  return { el, patch() {
    const out = {}, n = Math.max(0, Math.min(99, Math.round(+lim.value || 0)));
    if (n !== (c.user_limit | 0)) out.user_limit = n;
    if (clear) out.password = ''; else if (pw.value.trim()) out.password = pw.value;
    return out;
  } };
}


// ---- orador prioritário ----
export const canPriority = () => { const c = channelById(voiceRef?.channelId); return !!c && (!c.guild_id || can(c.guild_id, PERM.PRIORITY)); };
export function togglePriority() {
  if (!canPriority()) return toast('Você não tem a permissão "Orador prioritário" neste servidor', true);
  voiceRef.prio = !voiceRef.prio; voiceRef.sendState(); rerender();
  toast(voiceRef.prio ? 'Falando com prioridade: enquanto você fala, as outras vozes ficam mais baixas para todos' : 'Prioridade desligada');
}

const guildOfRoom = () => channelById(voiceRef?.channelId)?.guild_id;

// ---- times (clique direito na sala → Separar por times) ----
// Todos na mesma call, divididos por cor: quem é do mesmo time se ouve; do outro time não se ouve, não vê a câmera nem a
// transmissão e não ouve o soundboard. Quem está sem time (quem acabou de entrar, por exemplo) ouve e vê todos. Quem
// separa os times precisa estar na sala; o servidor faz valer (server/index.js VOICE_TEAM, server/sfu.js sfuSetTeams).
export const TEAMS = { blue: { name: 'Time azul', short: 'Azul', color: '#3b82f6' }, red: { name: 'Time vermelho', short: 'Vermelho', color: '#ef4444' } };
export const teamOf = (uid) => S.voice.get(uid)?.team || null;
export const roomHasTeams = (cid) => [...S.voice.values()].some(v => v.channel_id === cid && v.team);
// eu e essa pessoa estamos em times diferentes (a voz, a câmera e a transmissão dela não chegam a mim)
export const rivalOf = (uid) => { const a = teamOf(S.me.id), b = teamOf(uid); return !!a && !!b && a !== b; };
export const setTeams = (set) => voiceRef?.channelId && voiceRef.send('VOICE_TEAM', { set });
export const clearTeams = () => voiceRef?.channelId && voiceRef.send('VOICE_TEAM', { clear: true });
export function teamBadge(v) {
  const t = v?.team && TEAMS[v.team]; if (!t) return null;
  return h('span.vr-team.t-' + v.team, { title: t.name, 'aria-label': t.name });
}
const teamItems = (uid) => {
  const cur = teamOf(uid), me = uid === S.me.id;
  return [
    ...Object.entries(TEAMS).map(([k, t]) => ({ label: (me ? 'Entrar no ' : 'Pôr no ') + t.name.toLowerCase(), radio: cur === k, fn: () => cur !== k && setTeams({ [uid]: k }) })),
    cur && { label: me ? 'Sair do time (ouvir todos)' : 'Tirar do time (ouve todos)', fn: () => setTeams({ [uid]: null }) },
  ].filter(Boolean);
};
export function onTeamEvent(t, d) {
  if (t === 'VOICE_TEAM_ERR') return toast(d.reason, true);
  if (t !== 'VOICE_TEAM_SET') return;
  const who = nameOf(d.by, guildOfRoom());
  toast(d.team ? `${who} colocou você no ${TEAMS[d.team].name.toLowerCase()}: agora você só ouve o seu time e quem está sem time` : `${who} tirou você do time: você ouve todos da sala`);
}
// itens do clique direito numa sala de voz (só para quem está nela)
export function roomTeamItems(c) {
  if (!c?.guild_id || c.type !== 2 || voiceRef?.channelId !== c.id) return [];
  return [{ label: 'Separar por times…', hint: roomHasTeams(c.id) ? 'Times separados agora' : 'Azul e vermelho: um time não ouve o outro', fn: () => teamPicker() },
    roomHasTeams(c.id) && { label: 'Juntar todo mundo de novo', fn: clearTeams }].filter(Boolean);
}
// escolher o time de cada um da sala (com sorteio); só manda o que mudou
export function teamPicker() {
  const cid = voiceRef?.channelId; if (!cid) return;
  const gid = guildOfRoom();
  const people = [...S.voice.values()].filter(v => v.channel_id === cid && !v.bot);
  const pick = new Map(people.map(v => [v.user_id, v.team || null]));
  const list = h('div.vr-tlist');
  const opts = [['blue', 'Azul'], ['red', 'Vermelho'], [null, 'Sem time']];
  const draw = () => list.replaceChildren(...people.map(v => h('div.vr-trow', h('span.vr-tname', nameOf(v.user_id, gid), v.user_id === S.me.id && h('small.mut', ' (você)')),
    h('div.vr-tseg', { role: 'radiogroup', 'aria-label': 'Time de ' + nameOf(v.user_id, gid) }, opts.map(([k, l]) => h('button.vr-tbtn' + (k ? '.t-' + k : '.t-none') + (pick.get(v.user_id) === k ? '.on' : ''), { type: 'button', role: 'radio', 'aria-checked': String(pick.get(v.user_id) === k), onclick: () => { pick.set(v.user_id, k); draw(); } }, l))))));
  draw();
  const shuffle = () => { const ids = people.map(v => v.user_id).sort(() => Math.random() - 0.5); ids.forEach((id, i) => pick.set(id, i % 2 ? 'red' : 'blue')); draw(); };
  const tools = h('div.vr-ttools', h('button.btn.grey.sm', { type: 'button', onclick: shuffle }, icon('dice', 14), 'Sortear'), h('button.btn.grey.sm', { type: 'button', onclick: () => { for (const v of people) pick.set(v.user_id, null); draw(); } }, 'Todos sem time'));
  modal('Separar por times', 'Todos continuam na mesma sala. Quem é do mesmo time se ouve; um time não ouve, não vê a câmera nem a transmissão e não ouve o soundboard do outro. Quem está sem time (e quem entrar depois) ouve e vê todos.',
    h('div', tools, list), [
      { label: 'Cancelar', cls: 'link' },
      { label: 'Aplicar', fn: () => { const set = {}; for (const v of people) if ((v.team || null) !== pick.get(v.user_id)) set[v.user_id] = pick.get(v.user_id); if (Object.keys(set).length) setTeams(set); } },
    ]);
}
// itens do clique direito em alguém da minha sala
export function roomUserItems(uid) {
  const vs = S.voice.get(uid), cid = voiceRef?.channelId;
  if (!cid || !vs || vs.channel_id !== cid || vs.bot) return [];
  const c = channelById(cid), out = [];
  if (c?.guild_id) out.push({ label: 'Time', hint: teamOf(uid) ? TEAMS[teamOf(uid)].name : 'Sem time', sub: teamItems(uid) });
  if (uid === S.me.id && canPriority()) out.push({ label: 'Falar com prioridade', checked: !!voiceRef.prio, fn: togglePriority }); // era o clique direito do botão de pedir a vez (que saiu)
  return out;
}
