// Soundboard: sons pessoais (sincronizados na conta) + sons dos servidores, tocados para toda a sala de voz.
import { h, icon, avatar, initials, whenGone, soundEmoji, debounce } from './util.js';
import { S, api, tryApi, toast, savePrefs, modal, popout, closeFloating, can, PERM, confirmBox, menu, emojiPicker } from './state.js';
import { toggle, slider, comboFromEvent, comboLabel, captureKey, hotkey } from './ui.js';
import { trimAudio, decodeAudio, MAX_FILE } from './soundtrim.js';
import { touchOnly } from './phone.js';

const MAX_BYTES = 2 * 1024 * 1024, MAX_SECS = 15;
const vol = (s) => s.volume ?? s.vol ?? 100;
export const mySounds = () => (S.prefs.mySounds ||= []);
const favs = () => (S.prefs.sbFav ||= []);

// todas as fontes: pessoais + servidores
export function soundSources() {
  const out = [{ key: 'me', title: 'Meus sons', own: true, sounds: mySounds() }];
  for (const g of S.guilds.values()) if ((g.sounds || []).length) out.push({ key: g.id, title: g.name, guild: g, sounds: g.sounds, off: !!(S.prefs.sbOffGuilds || {})[g.id] });
  return out;
}
export const findSound = (id) => { for (const src of soundSources()) { const s = src.sounds.find(x => x.id === id); if (s) return s; } return null; };
// som de entrada na call (I10): um som para todas as salas (S.prefs.entrySound) e, se quiser, outro por servidor
// (S.prefs.entrySoundG[gid]; '-' = nenhum neste servidor). Vai junto do VOICE_JOIN; o servidor limita a 1 a cada 5 min.
export const ENTRY_SECS = 5;
export function entrySoundId(gid) { const g = (S.prefs.entrySoundG || {})[gid]; const id = g !== undefined && g !== '' ? g : S.prefs.entrySound; return id && id !== '-' ? id : null; }
export function entryPayload(gid) { const s = entrySoundId(gid) && findSound(entrySoundId(gid)); return s ? { url: s.url, volume: vol(s), name: s.name, emoji: s.emoji } : null; }

const sink = (el) => { if (S.prefs.outputId && el.setSinkId) el.setSinkId(S.prefs.outputId).catch(() => { }); };
export function playLocal(url, volumePct = 100, maxSecs = MAX_SECS) {
  try {
    const a = new Audio(url); a.volume = Math.min(1, volumePct / 100 * (S.prefs.sbVolume ?? 70) / 100); sink(a); a.play().catch(() => { });
    a.addEventListener('timeupdate', () => { if (a.currentTime >= maxSecs) { a.pause(); a.dispatchEvent(new Event('ended')); } }); // nunca toca além do limite, mesmo se o arquivo for maior
    return a;
  } catch { }
}
// um som por pessoa (como no Discord): quando a MESMA pessoa toca outro, o anterior dela para em todos que ouvem (cada app
// corta pelo user_id do SOUNDBOARD); sons de pessoas diferentes tocam juntos. uid -> { a: <audio>, end: tira o anel }
const playingBy = new Map();
function stopPrev(uid) { const p = playingBy.get(uid); if (!p) return; playingBy.delete(uid); try { p.a?.pause(); } catch { } p.end?.(); }
function track(uid, a, end) { playingBy.set(uid, { a, end }); a?.addEventListener('ended', () => { if (playingBy.get(uid)?.a === a) playingBy.delete(uid); }); }
// recebido do servidor (alguém na sala tocou)
export function onIncoming(msg, voice) {
  const secs = msg.entry ? ENTRY_SECS : MAX_SECS;
  if (msg.entry && S.prefs.sbNoEntry) return; // não quer ouvir o som de entrada dos outros (o som padrão de "entrou" toca no lugar)
  const uid = msg.user_id;
  voice?.clipSound?.(msg.url, msg.volume, secs, uid); // clipes gravando levam o som mesmo que aqui ele esteja mudo
  if (uid) stopPrev(uid);
  if (S.prefs.sbMuted || voice?.deafened || S.prefs.sbMutedUsers?.[msg.user_id]) return;
  const a = playLocal(msg.url, msg.volume, secs);
  let end = null;
  if (uid && voice) { // anel roxo no avatar enquanto o som toca
    voice.sbActive.add(uid); voice.onUpdate?.(true);
    let t; end = () => { clearTimeout(t); voice.sbActive.delete(uid); voice.onUpdate?.(true); };
    t = setTimeout(end, 3000);
    if (a) { a.addEventListener('loadedmetadata', () => { clearTimeout(t); t = setTimeout(end, Math.min(secs, a.duration || 3) * 1000 + 100); }); a.addEventListener('ended', end); }
  }
  if (uid) track(uid, a, end);
  const stage = document.getElementById('stage');
  if (stage) {
    const who = S.users.get(msg.user_id)?.display_name || 'alguém';
    const el = h('div.sbflash', h('span.e', soundEmoji(msg.emoji)), h('span', msg.entry ? `${who} chegou` : `${who}: ${msg.name || 'som'}`));
    stage.append(el); setTimeout(() => el.remove(), 2600);
  }
}
// anti-spam (servidor: server/sblimit.js): até 12 sons em 10 s à vontade; passou disso, espera de 10 s, que cresce
// (20, 40, 60 s) para quem continua. O servidor avisa (SOUNDBOARD_LIMIT) e aqui o app segura os cliques até liberar.
let sbUntil = 0, sbToldAt = 0;
const sbWait = () => Math.ceil((sbUntil - Date.now()) / 1000);
export function sbLimited(d) {
  sbUntil = Date.now() + (+d.secs || 10) * 1000; sbToldAt = Date.now();
  toast(d.strikes > 1 ? `Calma aí! Soundboard bloqueado por ${d.secs} s (continuou no spam, a espera aumentou).` : `Calma aí! Muitos sons seguidos: o soundboard volta em ${d.secs} s.`, true);
}
export function trigger(sound, voice, { preview = false } = {}) {
  if (!sound) return;
  if (!preview && voice?.deafened) return toast('Soundboard indisponível enquanto você está ensurdecido.', true);
  // em espera: o aviso sai uma vez a cada 4 s, não a cada clique (era o aviso de erro mais visto: 237 em 14 dias, quase
  // todos cliques seguidos na mesma espera; etapa 3, item 5)
  if (!preview && voice?.active && sbWait() > 0) { if (Date.now() - sbToldAt > 4000) { sbToldAt = Date.now(); toast(`Soundboard em espera: volta em ${sbWait()} s.`, true); } return; }
  if (!preview && sound.id) { const u = (S.prefs.sbUse ||= {}); u[sound.id] = (u[sound.id] || 0) + 1; savePrefs(); } // alimenta "Usados com frequência"
  if (!preview && voice?.active) voice.send('SOUNDBOARD', { url: sound.url, volume: vol(sound), name: sound.name, emoji: sound.emoji });
  else { if (!preview && !voice?.active) toast('Entre em uma sala de voz para tocar para os outros. Tocando prévia.'); const k = S.me?.id || 'eu'; stopPrev(k); track(k, playLocal(sound.url, vol(sound)), null); } // prévia: também um som por vez
}
// Atalhos: os que a pessoa definiu em cada som (clique direito → "Definir atalho" ou Configurações → Atalhos) + Alt +
// teclado numérico 1–9. Cada posição do teclado numérico pode ter um som escolhido (S.prefs.sbSlots[i] = id), ficar
// vazia. Nada é preenchido sozinho: só vale o que a pessoa escolheu (antes as posições vazias pegavam os primeiros sons
// automaticamente, e apareciam atalhos que ninguém tinha definido). No app desktop valem com o jogo em foco enquanto você
// está numa chamada (syncSoundKeys).
export const NUMPAD_SLOTS = 9;
export const slotPicks = () => { const a = Array.isArray(S.prefs.sbSlots) ? S.prefs.sbSlots : []; return Array.from({ length: NUMPAD_SLOTS }, (_, i) => (typeof a[i] === 'string' ? a[i] : null)); };
// lista de 9 posições (som ou null); `auto` diz se a posição foi preenchida automaticamente
export function numpadSlots(gid = null) {
  if (S.prefs.sbNumpad === false) return [];
  return slotPicks().map((id) => { const x = id && findSound(id); return x ? { sound: x, auto: false } : null; });
}
export const numpadSounds = (gid = null) => numpadSlots(gid).filter(Boolean).map(x => x.sound);
// combinação -> id do som (os atalhos próprios ganham de um padrão com a mesma tecla)
export function soundKeys(gid = null) {
  const map = new Map();
  numpadSlots(gid).forEach((x, i) => x && map.set(`Alt+Numpad${i + 1}`, x.sound.id));
  for (const [id, c] of Object.entries(S.prefs.sbKeys || {})) if (c) map.set(c, id);
  return map;
}
// define o atalho próprio de um som (uma tecla toca um som só: quem já usava essa combinação perde)
export function setSoundKey(id, combo) {
  const k = (S.prefs.sbKeys ||= {});
  if (combo) { for (const [x, c] of Object.entries(k)) if (c === combo && x !== id) delete k[x]; k[id] = combo; } else delete k[id];
  savePrefs(); document.dispatchEvent(new Event('sb-changed'));
}
// quem já usa a combinação (outro som, uma posição do teclado numérico ou um atalho do app)
const APP_KEYS = { keyMute: 'Silenciar microfone', keyDeafen: 'Ensurdecer', keyClip: 'Salvar clipe', keyShare: 'Transmitir', keyFx: 'Efeito de voz', pttKey: 'Push-to-talk', keySb: 'Abrir soundboard', keyReplay: 'Ouvir os últimos 15 segundos' };
// atalho que abre/fecha o soundboard (o botão do painel de voz). Clique direito no botão ou Configurações → Atalhos
export function toggleSoundboardKey() {
  if (document.querySelector('.popout.sb-pop')) { closeFloating(); return; }
  const b = document.querySelector('.vp-sb:not([disabled])');
  if (b) b.click(); else toast(document.querySelector('.vp-sb') ? 'Soundboard indisponível enquanto você está ensurdecido.' : 'Entre numa sala de voz para abrir o soundboard.');
}
export function sbOpenKeyDialog() {
  const btn = h('button.btn.grey.sbkey-cap'), info = h('div.sbkey-info');
  const paint = () => { const k = hotkey('keySb'); info.textContent = k ? `Apertar ${comboLabel(k)} abre e fecha o soundboard (com o app em foco).` : 'Sem atalho: só pelo botão.'; };
  captureKey(btn, hotkey('keySb'), (c) => {
    const clash = Object.entries(APP_KEYS).find(([k]) => k !== 'keySb' && hotkey(k) === c) || Object.entries(S.prefs.sbKeys || {}).find(([, x]) => x === c);
    S.prefs.keySb = c; savePrefs(); paint();
    toast(clash ? `${comboLabel(c)} abre o soundboard (atenção: também é usado por ${APP_KEYS[clash[0]] ? `"${APP_KEYS[clash[0]]}"` : `o som "${findSound(clash[0])?.name || '?'}"`})` : `${comboLabel(c)} abre o soundboard`, !!clash);
  }, { empty: 'Clique e aperte as teclas', placeholder: 'Aperte a tecla ou combinação… (Esc cancela)' });
  paint();
  const pop = document.querySelector('.popout.sb-pop:not(.leaving)'); pop?.classList.add('pinned');
  const dlg = modal('Atalho do soundboard', 'Abre e fecha o soundboard sem tirar a mão do teclado. Ex.: Ctrl + Shift + B, F4.', h('div.sbkey-dlg', btn, info),
    [{ label: 'Remover atalho', cls: 'grey', keep: true, fn: () => { S.prefs.keySb = ''; savePrefs(); btn.textContent = 'Clique e aperte as teclas'; paint(); } }, { label: 'Concluir' }]);
  dlg.el.style.zIndex = '98'; if (pop) whenGone(dlg.el, () => pop.classList.remove('pinned'));
  setTimeout(() => btn.click(), 50);
}
export function keyConflict(id, combo) {
  if (!combo) return null;
  for (const [x, c] of Object.entries(S.prefs.sbKeys || {})) if (c === combo && x !== id) { const s = findSound(x); if (s) return { sound: s, text: `o som "${s.name}"` }; }
  const m = /^Alt\+Numpad([1-9])$/.exec(combo), slot = m && numpadSlots()[m[1] - 1];
  if (slot && slot.sound.id !== id) return { slot: true, text: `Alt + NumPad ${m[1]} ("${slot.sound.name}")` };
  for (const [k, l] of Object.entries(APP_KEYS)) if (hotkey(k) === combo) return { app: true, text: `o atalho "${l}" do app` };
  return null;
}
// define o atalho e avisa o que mudou (um som que perdeu a tecla, ou o choque com um atalho do app)
export function assignKey(s, combo) {
  const was = (S.prefs.sbKeys || {})[s.id];
  if (!combo) { setSoundKey(s.id, ''); if (was) toast(`Atalho de "${s.name}" removido`); return; }
  const cf = keyConflict(s.id, combo);
  setSoundKey(s.id, combo);
  const k = comboLabel(combo);
  toast(!cf ? `${k} toca "${s.name}"` : cf.app ? `${k} toca "${s.name}" (atenção: também é ${cf.text})` : `${k} agora toca "${s.name}" (antes era ${cf.text})`, !!cf?.app);
}
export function setSlot(i, id) { // id: som, '' vazio, null automático
  const a = slotPicks(); a[i] = id;
  if (id) a.forEach((x, j) => { if (j !== i && x === id) a[j] = null; }); // o mesmo som não fica em duas posições
  S.prefs.sbSlots = a; savePrefs(); document.dispatchEvent(new Event('sb-changed'));
}
const voiceGid = (voice) => (voice?.channelId && [...S.guilds.values()].find(g => (g.channels || []).some(c => c.id === voice.channelId))?.id) || null;
export const keyOfSound = (id, voice) => { for (const [c, x] of soundKeys(voiceGid(voice))) if (x === id) return c; return null; };
export function handleKey(e, voice) { // atalho por som (enquanto o app está em foco)
  const c = comboFromEvent(e); if (!c) return false;
  const id = soundKeys(voiceGid(voice)).get(c); if (!id) return false;
  const s = findSound(id); if (!s) return false;
  e.preventDefault(); if (!e.repeat) trigger(s, voice); return true;
}
// app desktop: registra os atalhos dos sons no Windows (funcionam com o jogo em foco) só enquanto você está numa
// chamada, para não roubar Alt + teclado numérico dos outros programas fora dela. Só reenvia quando muda.
let sentKeys = '';
export function syncSoundKeys(voice) {
  const d = window.lcDesktop; if (!d?.setSoundKeys) return;
  const list = voice?.active ? [...soundKeys(voiceGid(voice))].map(([combo, id]) => ({ combo, id })) : [];
  const k = JSON.stringify(list); if (k === sentKeys) return; sentKeys = k;
  d.setSoundKeys(list);
}
export const playSoundById = (id, voice) => { const s = findSound(id); if (s) trigger(s, voice); };

// ---- adicionar/editar ----
// o arquivo pode passar de 15 s / 2 MB: o editor (soundtrim.js) deixa escolher o trecho e só ele sobe
async function pickAudio() {
  // cancelar a janela de arquivos também termina a espera (evento "cancel"); sem isso o botão "Novo som" ficava ocupado
  // até trocar de aba. Navegador sem "cancel": a janela volta ao foco ao fechar, e sem arquivo escolhido vale como cancelar.
  const f = await new Promise(res => {
    let done = false; const end = (v) => { if (done) return; done = true; removeEventListener('focus', onFocus); res(v); };
    const i = h('input', { type: 'file', accept: 'audio/*', onchange: () => end(i.files[0] || null), oncancel: () => end(null) });
    const onFocus = () => setTimeout(() => { if (!i.files?.length) end(null); }, 1000);
    setTimeout(() => addEventListener('focus', onFocus), 0);
    i.click();
  });
  if (!f) return null;
  if (f.size > MAX_FILE) { toast('Arquivo muito grande para cortar aqui (máx. 60 MB)', true); return null; }
  let buf; try { buf = await decodeAudio(f); } catch { buf = null; }
  if (!(buf?.duration > 0)) { toast('Não foi possível ler esse áudio', true); return null; }
  const cut = await trimAudio(f, buf, { maxSecs: MAX_SECS, maxBytes: MAX_BYTES }); if (!cut) return null;
  const fname = cut.whole ? f.name : cut.name + '.wav';
  try { const up = await api('POST', `/upload?name=${encodeURIComponent(fname)}`, cut.blob); return { url: up.url, name: cut.name.slice(0, 32), dur: cut.secs }; }
  catch (e) { toast(e.message, true); return null; }
}
export async function addSound(guildId) {
  const f = await pickAudio(); if (!f) return;
  const st = { name: f.name, emoji: '', volume: 100 };
  const name = h('input', { value: st.name, maxLength: 32, oninput: () => (st.name = name.value) });
  const emo = h('button.btn.grey', { style: { minWidth: '48px', fontSize: '20px' }, onclick: (e) => emojiPicker(e.currentTarget, (x) => { if (x.startsWith('<:')) return; st.emoji = x; emo.textContent = x; }, { noCustom: true }) }, st.emoji);
  const prev = h('button.btn.grey', { onclick: () => playLocal(f.url, st.volume) }, '▶ Ouvir');
  modal('Novo som', (guildId ? 'Será visível para todos do servidor.' : 'Fica na sua conta, em qualquer dispositivo.') + ` Trecho de até ${MAX_SECS}s.`, h('div',
    h('label.f', 'Nome', name), h('label.f', 'Emoji'), emo, h('label.f', { style: { marginTop: '14px' } }, 'Volume ', h('span', '100%'), slider(10, 200, 100, 5, v => (st.volume = v), v => v + '%')), prev),
  [{ label: 'Cancelar', cls: 'link' }, { label: 'Adicionar', fn: async () => {
    if (!st.name.trim()) { toast('Dê um nome ao som', true); return false; }
    if (guildId) return !!(await tryApi('POST', `/guilds/${guildId}/sounds`, { name: st.name, emoji: st.emoji, url: f.url, volume: st.volume }));
    if (mySounds().length >= 30) { toast('Limite de 30 sons pessoais', true); return false; }
    mySounds().push({ id: 'm' + Date.now().toString(36), name: st.name.trim(), emoji: st.emoji, url: f.url, vol: st.volume }); savePrefs(); document.dispatchEvent(new Event('sb-changed'));
  } }]);
}
export async function editSound(src, s) {
  const st = { name: s.name, emoji: soundEmoji.raw(s.emoji), volume: vol(s) };
  const name = h('input', { value: st.name, maxLength: 32, oninput: () => (st.name = name.value) });
  const emo = h('button.btn.grey', { style: { minWidth: '48px', fontSize: '20px' }, onclick: (e) => emojiPicker(e.currentTarget, (x) => { if (x.startsWith('<:')) return; st.emoji = x; emo.textContent = x; }, { noCustom: true }) }, st.emoji);
  modal('Editar som', '', h('div', h('label.f', 'Nome', name), h('label.f', 'Emoji'), emo, h('label.f', { style: { marginTop: '14px' } }, 'Volume', slider(10, 200, st.volume, 5, v => (st.volume = v), v => v + '%')), h('button.btn.grey', { onclick: () => playLocal(s.url, st.volume) }, '▶ Ouvir')),
    [{ label: 'Excluir', cls: 'red', fn: async () => {
      if (!(await confirmBox('Excluir som', `Excluir "${s.name}"?`, 'Excluir'))) return false;
      if (src.own) { S.prefs.mySounds = mySounds().filter(x => x.id !== s.id); savePrefs(); document.dispatchEvent(new Event('sb-changed')); } else await tryApi('DELETE', `/sounds/${s.id}`);
    } }, { label: 'Cancelar', cls: 'link' }, { label: 'Salvar', fn: async () => {
      if (src.own) { Object.assign(s, { name: st.name, emoji: st.emoji, vol: st.volume }); savePrefs(); document.dispatchEvent(new Event('sb-changed')); }
      else await tryApi('PATCH', `/sounds/${s.id}`, { name: st.name, emoji: st.emoji, volume: st.volume });
    } }]);
}

// ---- painel (popout) ----
// busca + volume no topo, trilho de categorias à esquerda e seções recolhíveis com os sons em grade (3 por linha)
const toggleFav = (id) => { S.prefs.sbFav = favs().includes(id) ? favs().filter(x => x !== id) : [...favs(), id]; savePrefs(); };
const guildIcon = (g) => g.icon ? h('img.sbgi', { src: g.icon, alt: '' }) : h('span.sbgi', initials(g.name));
export function openSoundboard(anchor, voice, { openSettings } = {}) {
  const closed = () => (S.prefs.sbClosed ||= {}); // seções recolhidas
  let q = '', cur = null, lock = 0;
  const body = h('div.sbpick'), rail = h('div.sbrail'), list = h('div.sblist');
  const search = h('input', { placeholder: 'Encontre o som perfeito', oninput: debounce(() => { q = search.value.trim().toLowerCase(); draw(); }, 120) });
  let pop = null;
  // popup de volume (como o do Discord): menu flutuante ao lado do botão, por cima do painel
  const volMenu = () => {
    const m = h('div.menu.sbvolmenu', { onclick: (e) => e.stopPropagation() },
      h('div.mnode', h('div.sbvl-t', 'Volume da soundboard'), slider(0, 100, S.prefs.sbVolume ?? 70, 1, v => { S.prefs.sbVolume = v; savePrefs(); }, v => v + '%')),
      h('div.mnode.sbvolrow', h('span', 'Silenciar soundboard'), toggle(!!S.prefs.sbMuted, v => { S.prefs.sbMuted = v; savePrefs(); })),
      openSettings && h('div.mnode', h('button.btn.link', { onclick: () => { closeFloating(); openSettings('soundboard'); } }, 'Gerenciar sons…')));
    return m;
  };
  const volBtn = h('button.sbvolbtn', { title: 'Volume da soundboard', onclick: () => {
    const open = document.querySelector('.sbvolmenu'); if (open) { open.remove(); volBtn.classList.remove('on'); return; }
    const m = volMenu(); (pop?.parentElement || document.body).append(m); volBtn.classList.add('on');
    const r = volBtn.getBoundingClientRect(), p = pop.getBoundingClientRect(), w = m.getBoundingClientRect();
    let x = p.right + 8; if (x + w.width > innerWidth - 8) x = p.left - w.width - 8; // à direita do painel; sem espaço, à esquerda
    m.style.left = Math.max(8, x) + 'px'; m.style.top = Math.max(8, Math.min(r.top, innerHeight - w.height - 8)) + 'px';
  } }, icon('voice', 20));
  // seções: favoritos, frequentes, meus sons e cada servidor (com sons, ou vazio se eu puder adicionar)
  const sections = () => {
    const own = { key: 'me', own: true, title: 'Meus sons', sounds: mySounds() };
    const srcs = [own, ...[...S.guilds.values()].filter(g => !(S.prefs.sbOffGuilds || {})[g.id]).map(g => ({ key: g.id, guild: g, title: g.name, sounds: g.sounds || [] }))];
    const all = srcs.flatMap(src => src.sounds.map(s => ({ src, s }))), byId = new Map(all.map(x => [x.s.id, x]));
    const freq = Object.entries(S.prefs.sbUse || {}).filter(([id]) => byId.has(id)).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id]) => byId.get(id));
    return [
      { key: 'fav', title: 'Favoritos', ic: () => icon('star', 18), items: favs().map(id => byId.get(id)).filter(Boolean), empty: h('span', 'Passe o mouse num som e clique na ', icon('star', 14), ' para favoritar.') },
      freq.length && { key: 'freq', title: 'Usados com frequência', ic: () => icon('clock', 18), items: freq },
      ...srcs.map(src => {
        const add = src.own || can(src.guild.id, PERM.MANAGE_GUILD);
        return (src.sounds.length || add) && { key: src.key, title: src.title, ic: () => src.own ? avatar(S.me, 18, { status: false }) : guildIcon(src.guild), items: src.sounds.map(s => ({ src, s })), add: add && (() => addSound(src.own ? null : src.guild.id)) };
      })].filter(Boolean);
  };
  // como no Discord: o som é só emoji + nome. Passando o mouse, o emoji vira a prévia (só você ouve) e aparece a estrela.
  // O atalho fica fora do botão: na dica (title) e no clique direito, onde também se define/remove
  const tile = ({ src, s }) => {
    const fav = favs().includes(s.id), key = keyOfSound(s.id, voice);
    const canEdit = src.own || (src.guild && can(src.guild.id, PERM.MANAGE_GUILD));
    return h('div.sbsnd', { title: s.name + (key ? ` · atalho: ${comboLabel(key)}` : ''), onclick: () => trigger(s, voice),
      oncontextmenu: (e) => menu(e, [{ label: 'Tocar só para mim (prévia)', icon: 'voice', keepFloat: true, fn: () => trigger(s, voice, { preview: true }) },
        { label: fav ? 'Remover dos favoritos' : 'Favoritar', icon: 'star', keepFloat: true, fn: () => { toggleFav(s.id); draw(); } }, '-',
        !touchOnly() && { label: key ? 'Trocar atalho…' : 'Definir atalho…', icon: 'keyboard', hint: key ? comboLabel(key) : null, keepFloat: true, fn: () => keyDialog(s) },
        key && !touchOnly() && { label: 'Remover atalho', keepFloat: true, fn: () => assignKey(s, '') },
        canEdit && '-', canEdit && { label: 'Editar / excluir…', icon: 'edit', fn: () => { closeFloating(); editSound(src, s); } }].filter(Boolean), { keepFloat: true, flip: true }) }, // flip: perto da borda abre para cima/esquerda do clique
      h('button.sbpv', { type: 'button', title: 'Prévia (só você ouve)', 'aria-label': 'Prévia de ' + s.name, onclick: (e) => { e.stopPropagation(); trigger(s, voice, { preview: true }); } },
        h('span.e', soundEmoji(s.emoji)), h('span.pv', icon('voice', 16))),
      h('span.n', s.name),
      h('button.sbfav' + (fav ? '.on' : ''), { type: 'button', title: fav ? 'Remover dos favoritos' : 'Favoritar', 'aria-label': 'Favoritar', onclick: (e) => { e.stopPropagation(); toggleFav(s.id); draw(); } }, icon('star', 14)));
  };
  const draw = () => {
    const secs = sections(), top = list.scrollTop;
    rail.replaceChildren(...secs.map(sec => h('button' + (sec.key === cur ? '.on' : ''), { title: sec.title, 'data-k': sec.key, onclick: () => {
      const el = list.querySelector(`[data-sec="${sec.key}"]`); if (!el) return;
      cur = sec.key; lock = Date.now() + 700; rail.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === cur)); // marca já, mesmo que a lista não role (seção curta)
      list.scrollTo({ top: el.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop, behavior: 'smooth' });
    } }, sec.ic())));
    const shown = secs.map(sec => {
      const items = q ? sec.items.filter(x => x.s.name.toLowerCase().includes(q)) : sec.items;
      if (q && !items.length) return null;
      const shut = !q && closed()[sec.key];
      return h('div.sbsec', { 'data-sec': sec.key },
        h('div.sbsec-h', { onclick: () => { closed()[sec.key] = !closed()[sec.key]; savePrefs(); draw(); } }, sec.ic(), h('b', sec.title), icon(shut ? 'chevr' : 'chevdown', 16)),
        !shut && (items.length || (sec.add && !q) ? h('div.sbrow', items.map(tile), !q && sec.add && h('div.sbsnd.sbadd', { title: 'Adicionar som', onclick: sec.add }, icon('plus', 18), h('span.n', 'Adicionar som')))
          : h('div.sbnote', sec.empty || 'Sem sons aqui.')));
    }).filter(Boolean);
    list.replaceChildren(...(shown.length ? shown : [h('div.sbnote.big', 'Nenhum som encontrado.')]));
    list.scrollTop = top; spy();
  };
  // categoria marcada no trilho = seção visível no topo da lista
  const spy = () => {
    if (Date.now() < lock) return;
    let k = null; for (const el of list.querySelectorAll('[data-sec]')) if (el.offsetTop - list.offsetTop <= list.scrollTop + 8) k = el.dataset.sec;
    k ||= list.querySelector('[data-sec]')?.dataset.sec; if (k === cur) return; cur = k;
    rail.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === k));
  };
  list.onscroll = spy;
  body.append(h('div.sbtop', h('div.sbsearch', icon('search', 16), search), volBtn), rail, list,
    !voice?.active && h('div.sbhint', 'Você não está em uma sala de voz: os sons tocam só para você.'));
  const onChange = () => draw();
  document.addEventListener('sb-changed', onChange);
  queueMicrotask(() => whenGone(body, () => document.removeEventListener('sb-changed', onChange)));
  draw();
  const el = pop = popout(anchor, body, 'up'); el.classList.add('sb-pop');
  const r = anchor.getBoundingClientRect(); el.style.top = Math.max(8, r.top - el.getBoundingClientRect().height - 12) + 'px'; el.style.left = Math.max(8, Math.min(r.left - 120, innerWidth - el.getBoundingClientRect().width - 8)) + 'px';
  spy(); setTimeout(() => search.focus(), 0);
}
// passar o mouse no botão Soundboard do painel de voz: cartão com os 6 sons que você mais toca (clique toca para a sala).
// O painel de voz é redesenhado o tempo todo, então o cartão vive no body e fecha quando o mouse sai dele e de qualquer
// botão [data-sbq] (não depende do botão que o abriu continuar na tela)
export function topSounds(n = 6) {
  const all = soundSources().filter(x => !x.off).flatMap(src => src.sounds), byId = new Map(all.map(x => [x.id, x]));
  const used = Object.entries(S.prefs.sbUse || {}).filter(([id]) => byId.has(id)).sort((a, b) => b[1] - a[1]).map(([id]) => byId.get(id));
  // pouco uso ainda: completa com os favoritos
  for (const id of favs()) { if (used.length >= n) break; const x = byId.get(id); if (x && !used.includes(x)) used.push(x); }
  return used.slice(0, n);
}
let sbq = null, sbqOpenT = 0, sbqCloseT = 0;
const sbqClose = () => { clearTimeout(sbqOpenT); clearTimeout(sbqCloseT); if (!sbq) return; const el = sbq; sbq = null; document.removeEventListener('pointermove', sbqTrack, true); el.classList.add('leaving'); setTimeout(() => el.remove(), 120); };
function sbqTrack(e) {
  if (e.target.closest?.('.sbq, [data-sbq]')) { clearTimeout(sbqCloseT); sbqCloseT = 0; return; }
  if (!sbqCloseT) sbqCloseT = setTimeout(sbqClose, 250);
}
export function quickSoundsHover(btn, voice, openFull) {
  btn.dataset.sbq = '';
  btn.addEventListener('mouseenter', () => { if (btn.disabled || sbq) return; clearTimeout(sbqOpenT); sbqOpenT = setTimeout(() => btn.isConnected && btn.matches(':hover') && quickSounds(btn, voice, openFull), 280); });
  btn.addEventListener('mouseleave', () => clearTimeout(sbqOpenT));
  btn.addEventListener('click', sbqClose, true); // clicar abre a soundboard completa
}
function quickSounds(anchor, voice, openFull) {
  sbqClose();
  const list = topSounds();
  const tile = (s) => h('button.sbsnd.sbq-snd', { type: 'button', title: `Tocar "${s.name}" para a sala`, onclick: () => trigger(s, voice) }, h('span.e', soundEmoji(s.emoji)), h('span.n', s.name));
  const el = sbq = h('div.sbq', { role: 'dialog', 'aria-label': 'Sons mais usados' },
    h('div.sbq-h', icon('clock', 14), h('b', 'Mais usados'), h('button.sbq-all', { type: 'button', onclick: () => { const a = document.querySelector('[data-sbq]:not([disabled])') || anchor; sbqClose(); openFull(a); } }, 'Ver todos')),
    list.length ? h('div.sbrow.sbq-row', list.map(tile)) : h('div.sbnote', 'Os sons que você tocar mais vão aparecer aqui.'));
  document.body.append(el);
  const r = anchor.getBoundingClientRect(), w = el.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w.width / 2, innerWidth - w.width - 8)) + 'px';
  el.style.top = Math.max(8, r.top - w.height - 8) + 'px';
  document.addEventListener('pointermove', sbqTrack, true);
}
function keyDialog(s) {
  // abre já esperando a tecla: é só apertar. Mostra quem perde a tecla antes de você confirmar com outra.
  const btn = h('button.btn.grey.sbkey-cap'), info = h('div.sbkey-info');
  const paintInfo = () => {
    const own = (S.prefs.sbKeys || {})[s.id], pad = !own && keyOfSound(s.id, null);
    info.textContent = own ? `Apertar ${comboLabel(own)} toca este som.` : pad ? `Hoje toca por ${comboLabel(pad)} (teclado numérico). Aperte outra tecla para um atalho próprio.` : 'Sem atalho ainda.';
  };
  captureKey(btn, (S.prefs.sbKeys || {})[s.id], (c) => { assignKey(s, c); paintInfo(); }, { empty: 'Clique e aperte as teclas', placeholder: 'Aperte a tecla ou combinação… (Esc cancela)' });
  paintInfo();
  const desk = window.lcDesktop?.setSoundKeys;
  const pop = document.querySelector('.popout.sb-pop:not(.leaving)'); pop?.classList.add('pinned'); // Esc e cliques na janela não fecham o soundboard atrás
  const dlg = modal(`Atalho: ${s.name}`, desk ? 'Funciona também com o jogo em foco, enquanto você está numa chamada. Use Ctrl, Alt ou Shift + tecla para não atrapalhar o jogo.' : 'Funciona com o app em foco. Ex.: F6, Ctrl + 1, Shift + Q.',
    h('div.sbkey-dlg', btn, info), [{ label: 'Remover atalho', cls: 'grey', keep: true, fn: () => { assignKey(s, ''); btn.textContent = 'Clique e aperte as teclas'; paintInfo(); } }, { label: 'Concluir' }]);
  dlg.el.style.zIndex = '98'; // acima do soundboard (os painéis flutuantes ficam acima das janelas comuns)
  if (pop) whenGone(dlg.el, () => pop.classList.remove('pinned'));
  setTimeout(() => btn.click(), 50);
}
export { vol as soundVol };
