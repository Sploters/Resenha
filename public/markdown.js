// Markdown estilo Discord (sempre escapa primeiro): negrito, itálico, código, citações, spoilers, menções e links. Usado por public/util.js
import { esc, tsHtml, h, icon } from './util.js';

// ---- markdown estilo Discord (sempre escapa primeiro) ----
export function md(src, ctx = {}) {
  const store = [];
  const keep = (html) => `\u0000${store.push(html) - 1}\u0000`;
  let s = String(src);
  s = s.replace(/```(?:[\w+-]*\n)?([\s\S]*?)```/g, (_, c) => keep(`<pre class="md-pre">${esc(c.replace(/\n$/, ''))}</pre>`));
  s = s.replace(/`([^`\n]+)`/g, (_, c) => keep(`<span class="md-code">${esc(c)}</span>`));
  s = esc(s);
  // <t:1731350000:R> etc.: horário que cada um vê no próprio fuso e formato (relativo se atualiza sozinho)
  s = s.replace(/&lt;t:(-?\d{1,12})(?::([tTdDfFR]))?&gt;/g, (_, sec, f = 'f') => keep(tsHtml(+sec, f)));
  s = s.replace(/&lt;@&amp;(\d+)&gt;/g, (_, id) => { const r = ctx.roleOf?.(id); if (!r) return keep('<span class="mention">@cargo-apagado</span>'); const c = /^#[0-9a-f]{3,8}$/i.test(r.color || '') && r.color.toLowerCase() !== '#99aab5' ? r.color : ''; return keep(`<span class="mention role-mention"${c ? ` style="--rc:${c}"` : ''}>@${esc(r.name)}</span>`); });
  s = s.replace(/&lt;@(\d+)&gt;/g, (_, id) => { const n = ctx.userName?.(id); return keep(n ? `<span class="mention" data-uid="${id}">@${esc(n)}</span>` : '<span class="mention">@desconhecido</span>'); });
  s = s.replace(/&lt;a?:(\w+):(\d+)&gt;/g, (_, name, id) => { const u = ctx.emojiUrl?.(id); return u ? keep(`<img class="cemoji" loading="lazy" decoding="async" src="${esc(u)}" alt=":${name}:" title=":${name}:">`) : `:${name}:`; });
  s = s.replace(/:([a-z0-9_+-]+):/g, (m, n) => SHORT[n] || m);
  s = s.replace(/(^|\s)(@everyone|@here)\b/g, '$1<span class="mention">$2</span>');
  // links, menções e emojis vão prontos para o guarda (keep): o negrito/itálico/spoiler de depois não mexe dentro do
  // href nem dos atributos (ex.: https://site.com/_x_ ou ||x|| num link quebravam o HTML)
  s = s.replace(/(https?:\/\/[^\s<\u0000]+[^\s<\u0000.,;:!?)\]'"*|~])/g, (u) => keep(`<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`));
  s = s.replace(/\*\*\*([^*\n]+)\*\*\*/g, '<b><i>$1</i></b>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/__([^_\n]+)__/g, '<u>$1</u>').replace(/(^|[^\w*])\*([^*\n]+)\*(?!\w)/g, '$1<i>$2</i>').replace(/(^|[^\w_])_([^_\n]+)_(?!\w)/g, '$1<i>$2</i>')
    .replace(/~~([^~\n]+)~~/g, '<s>$1</s>').replace(/\|\|([^|\n]+)\|\|/g, '<span class="spoiler">$1</span>');
  s = s.replace(/^(#{1,3}) (.+)$/gm, (_, h, t) => `<span class="md h${h.length}" style="display:block;font-weight:700;font-size:${[1.5, 1.25, 1.1][h.length - 1]}em;margin:6px 0 2px">${t}</span>`);
  s = s.replace(/^&gt; (.*)$/gm, '<span class="md-quote">$1</span>');
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => store[+i]);
  s = s.replace(/<\/span>\n/g, m => m.length > 8 ? '</span>' : m).replace(/<\/pre>\n/g, '</pre>');
  return s;
}
export const SHORT = { smile: '😄', grin: '😁', joy: '😂', rofl: '🤣', wink: '😉', heart_eyes: '😍', kiss: '😘', thinking: '🤔', sunglasses: '😎', cry: '😢', sob: '😭', angry: '😠', rage: '😡', scream: '😱', sleepy: '😴', skull: '💀', ghost: '👻', poop: '💩', clown: '🤡', robot: '🤖', thumbsup: '👍', '+1': '👍', thumbsdown: '👎', '-1': '👎', ok_hand: '👌', wave: '👋', clap: '👏', pray: '🙏', muscle: '💪', fire: '🔥', star: '⭐', sparkles: '✨', zap: '⚡', boom: '💥', '100': '💯', heart: '❤️', broken_heart: '💔', tada: '🎉', gift: '🎁', trophy: '🏆', rocket: '🚀', eyes: '👀', check: '✅', x: '❌', warning: '⚠️', question: '❓', pizza: '🍕', beer: '🍺', coffee: '☕', cake: '🎂', dog: '🐶', cat: '🐱', sun: '☀️', moon: '🌙', rainbow: '🌈', lol: '😆', ok: '👌', shrug: '🤷', facepalm: '🤦' };
// endereço oficial (Configurações → Administração → Convites de cadastro; server/siteurl.js): o que vai nos links que o
// app gera para mandar a alguém. Sem ele, o endereço desta página (que pode ser o IP da VPN ou um túnel provisório)
let PUB = null, pubP = null;
export const publicOrigin = () => PUB || location.origin;
export const setPublicOrigin = (u) => { PUB = u || null; };
export const loadPublicOrigin = () => (pubP ||= fetch('/api/server-info').then(r => r.json()).then(j => { if (j?.public_url) PUB = j.public_url; return publicOrigin(); }, () => publicOrigin()));
// links de convite (/invite/CODIGO, com ou sem endereço) viram cartão no chat
const INVITE_G = /(?:https?:\/\/[^\s/]+|(?<![\w./]))\/invite\/([A-Za-z0-9_-]{4,32})\b/g;
// convite para a chamada (/call/ID, criado pelo servidor): vira cartão com Entrar/Recusar
const CALL_G = /(?:(?:📞|📺|🎮)\s*)?(?:https?:\/\/[^\s/]+|(?<![\w./]))\/call\/([A-Za-z0-9_-]{8,32})\b/gu;
// pedido para entrar num servidor (/join/ID, I14): vira cartão com Aceitar/Recusar
const JOIN_G = /(?:🚪\s*)?(?<![\w./])\/join\/([A-Za-z0-9_-]{8,32})\b/gu;
export const joinCodes = (s) => [...new Set([...String(s || '').matchAll(JOIN_G)].map(m => m[1]))].slice(0, 3);
export const callCodes = (s) => [...new Set([...String(s || '').matchAll(CALL_G)].map(m => m[1]))].slice(0, 3);
export const inviteCodes = (s) => [...new Set([...String(s || '').matchAll(INVITE_G)].map(m => m[1]))].slice(0, 3);
export const stripInvites = (s) => String(s || '').replace(INVITE_G, '').replace(CALL_G, '').replace(JOIN_G, '').replace(/[ \t]+$/gm, '').trim();
// link de clipe (…/#/clip/ID): aponta para o clipe, não para o arquivo, então vale mesmo depois de renomear; vira cartão no chat
const CLIP_G = /(?:https?:\/\/[^\s/]+)?\/#\/clip\/(\d{1,24})\b/g;
export const clipLinkIds = (s) => [...new Set([...String(s || '').matchAll(CLIP_G)].map(m => m[1]))].slice(0, 3);
export const stripClipLinks = (s) => String(s || '').replace(CLIP_G, '').replace(/[ \t]+$/gm, '').trim();
export const clipLink = (id) => `${publicOrigin()}/#/clip/${id}`;
// link direto do vídeo com o nome atual do clipe no fim (o servidor acha o arquivo pela primeira parte; o nome é o do download)
export const clipVideoLink = (c) => publicOrigin() + c.url.replace(/\/[^/]*$/, '/') + encodeURIComponent(String(c.title || 'clipe').replace(/[\\/:*?"<>|#%]+/g, '_').slice(0, 80) + (c.url.includes('.mp4') ? '.mp4' : '.webm'));
export const clipFileName = (c) => String(c.title || 'clipe').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) + (c.url.includes('.mp4') ? '.mp4' : '.webm');
// baixar um arquivo do servidor do mesmo jeito da Galeria e dos Clipes: link com download (o servidor manda como anexo com
// ?download=1), posto na página e clicado. No app de PC o Electron salva; no app Android o clique num link com download
// abre no navegador do celular (public/pwa.js), que baixa
export function downloadUrl(href, name) { const a = h('a', { href, download: name || '' }); document.body.append(a); a.click(); a.remove(); }
export const inviteText = (s) => String(s || '').replace(INVITE_G, '📨 Convite de servidor').replace(CALL_G, '📞 Convite para a chamada').replace(JOIN_G, '🚪 Pedido para entrar no servidor');
export const isImageUrl = (u) => /^https?:\/\/\S+\.(png|jpe?g|gif|webp|avif)(\?\S*)?$/i.test(u);
// mensagem só de emojis (até 27) mostra grande. Sem expressão com repetição dentro de repetição: a anterior,
// ^(\s*(A|B)(…)*\s*){1,27}$, tinha várias formas de casar o mesmo texto e "😀 😀 … 😀 x" levava 22 s com 14 emojis
// (com 27, travava para sempre a aba de quem abrisse o canal). Agora: tira tudo que é emoji e conta os grafemas.
const EMOJI_PART = /[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}\ufe0f\s]|\u200d/gu, EMOJI_HEAD = /^[\p{Extended_Pictographic}\p{Emoji_Presentation}]/u;
const graphemes = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter() : null;
export const onlyEmoji = (s) => {
  const t = String(s || '').trim(); if (!t || t.length > 400 || t.replace(EMOJI_PART, '')) return false;
  const parts = graphemes ? [...graphemes.segment(t)].map(x => x.segment).filter(x => x.trim()) : [...t.replace(/\s+/g, '')];
  return parts.length <= 27 && parts.every(x => EMOJI_HEAD.test(x) || /^\p{Emoji_Modifier}/u.test(x));
};

export const EMOJIS = {
  'Rostos': '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😙 😚 😋 😛 😝 😜 🤪 🤨 🧐 🤓 😎 🥳 😏 😒 😞 😔 😟 😕 🙁 ☹️ 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤬 🤯 😳 🥵 🥶 😱 😨 😰 😥 😓 🤗 🤔 🤭 🤫 🤥 😶 😐 😑 😬 🙄 😯 😦 😧 😮 😲 🥱 😴 🤤 😪 😵 🤐 🥴 🤢 🤮 🤧 😷 🤒 🤕 🤑 🤠 😈 👿 👹 👺 🤡 💩 👻 💀 ☠️ 👽 👾 🤖'.split(' '),
  'Gestos': '👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐 🖖 👋 🤏 💪 🙏 🤝 👏 🙌 👐 🤲 ✍️ 💅 🤳'.split(' '),
  'Corações': '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟'.split(' '),
  'Objetos': '🎉 🎊 🎈 🎁 🏆 🥇 ⚽ 🏀 🎮 🎲 🎯 🎵 🎶 🎤 🎧 📷 💻 📱 💡 🔥 ⭐ 🌟 ✨ ⚡ 💥 💯 ✅ ❌ ❓ ❗ ⚠️ 🚀 🍕 🍔 🍟 🍺 ☕ 🍰 🍎 🐶 🐱 🦊 🐸 🐵 🌈 ☀️ 🌙'.split(' '),
};

// append/prepend/replaceChildren nativos escrevem "false"/"null" na tela quando recebem `cond && elemento`; aqui esses valores são ignorados
for (const fn of ['append', 'prepend', 'replaceChildren']) for (const P of [Element.prototype, DocumentFragment.prototype]) {
  const orig = P[fn]; if (!orig) continue;
  P[fn] = function (...a) { return orig.apply(this, a.filter(x => x != null && x !== false)); };
}

// Vídeo com controles nativos, mas a tela cheia é da caixa em volta e não do <video>.
// A tela cheia do próprio <video> leva o Chromium/Windows a mandar o vídeo direto para a placa
// (sobreposição de hardware, realce de vídeo do driver); em alguns PCs isso deixa a imagem escura e
// com cores estouradas. Assim o vídeo continua sendo desenhado pela página, igual fora da tela cheia.
// Player próprio: controles flutuando sobre o vídeo, que somem sozinhos (com o cursor) enquanto toca; em tela cheia o
// vídeo ocupa a tela inteira. Progresso com trecho carregado e bolha de tempo no hover, volume lembrado entre vídeos,
// velocidade e atalhos (espaço/K, ← →, J/L, ↑ ↓, M, F, 0–9).
const vfmt = (s) => { s = isFinite(s) ? Math.max(0, Math.floor(s)) : 0; const hh = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = String(s % 60).padStart(2, '0'); return hh ? `${hh}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`; };
const vPref = { get: (k, d) => { try { const x = localStorage.getItem('lc_v_' + k); return x == null ? d : JSON.parse(x); } catch { return d; } }, set: (k, x) => { try { localStorage.setItem('lc_v_' + k, JSON.stringify(x)); } catch { } } };
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
// janela (modal) com vídeo do tamanho do vídeo: classe .vfit (features.css) + --ar (largura/altura do vídeo) e --chrome
// (altura de tudo que não é vídeo: título, barra, rodapé). A largura sai da altura que sobra nos 90vh × proporção, e nada
// rola: vídeo vertical, 4:3 ou ultrawide cabem inteiros. stage: o elemento em volta do vídeo. 2 passadas porque a largura
// nova pode mudar a quebra de linha do título/rodapé
export function fitVideoModal(md, stage, v) {
  md.classList.add('vfit');
  const t = md.querySelector('.mh h2'); if (t && !t.title) t.title = t.textContent;
  const fit = () => {
    if (!md.isConnected || document.fullscreenElement) return;
    if (v.videoWidth && v.videoHeight) md.style.setProperty('--ar', (v.videoWidth / v.videoHeight).toFixed(4));
    for (let n = 0; n < 2; n++) md.style.setProperty('--chrome', Math.ceil(md.scrollHeight - stage.offsetHeight) + 'px');
  };
  v.addEventListener('loadedmetadata', fit);
  addEventListener('resize', fit); whenGone(md, () => removeEventListener('resize', fit));
  fit(); return fit;
}
// opts.dl = { href, name }: botão "Baixar" na barra do vídeo (vídeos e clipes do chat)
export function fsVideo(attrs = {}, cls = '', opts = {}) {
  const v = h('video', { playsInline: true, disablePictureInPicture: true, preload: 'metadata', ...attrs }); // só a duração e o 1º quadro até dar play
  v.setAttribute('controlslist', 'nofullscreen noremoteplayback');
  v.volume = vPref.get('vol', 1); v.muted = !!attrs.muted || vPref.get('muted', false);
  const box = h('div.fsvid' + cls, { tabIndex: 0 }, v);
  const isFs = () => document.fullscreenElement === box;
  const toggleFs = () => { if (isFs()) document.exitFullscreen?.().catch(() => { }); else box.requestFullscreen?.().catch(() => { }); };
  const playPause = () => (v.paused || v.ended ? v.play().catch(() => { }) : v.pause());
  const btn = (cl, title, fn, ico) => h('button.vc-btn' + cl, { type: 'button', title, onclick: (e) => { e.stopPropagation(); fn(); } }, icon(ico, 20));

  // ---- barra de progresso ----
  const buf = h('div.vc-buf'), prog = h('div.vc-prog', h('i.vc-knob')), hov = h('div.vc-hov'), bubble = h('div.vc-bubble');
  const track = h('div.vc-track', h('div.vc-rail', buf, hov, prog), bubble);
  const frac = (e) => { const r = track.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  let scrub = false, wasPlaying = false;
  const seekTo = (f) => { if (isFinite(v.duration)) { v.currentTime = f * v.duration; paintTime(); } };
  track.addEventListener('pointermove', (e) => { const f = frac(e); hov.style.width = f * 100 + '%'; bubble.style.left = f * 100 + '%'; bubble.textContent = vfmt(f * v.duration); if (scrub) seekTo(f); });
  track.addEventListener('pointerleave', () => { if (!scrub) hov.style.width = '0'; });
  track.addEventListener('pointerdown', (e) => { e.stopPropagation(); scrub = true; wasPlaying = !v.paused; v.pause(); track.setPointerCapture(e.pointerId); box.classList.add('scrub'); seekTo(frac(e)); });
  const endScrub = () => { if (!scrub) return; scrub = false; box.classList.remove('scrub'); hov.style.width = '0'; if (wasPlaying) v.play().catch(() => { }); };
  track.addEventListener('pointerup', endScrub); track.addEventListener('pointercancel', endScrub);

  // ---- botões ----
  const play = btn('.vc-play', 'Tocar / pausar (espaço)', playPause, 'play');
  const time = h('div.vc-time', h('span', '0:00'), h('i', '/'), h('span', '0:00'));
  const volIco = () => (v.muted || !v.volume ? 'volmute' : v.volume < 0.5 ? 'vollow' : 'vol');
  const mute = btn('.vc-mute', 'Som (M)', () => { v.muted = !v.muted; if (!v.muted && !v.volume) v.volume = 0.5; }, volIco());
  const volFill = h('div.vc-vfill'), volRail = h('div.vc-vrail', volFill, h('i.vc-vknob'));
  const volSlot = h('div.vc-vslot', volRail);
  const setVolAt = (e) => { const r = volRail.getBoundingClientRect(); const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); v.volume = x; v.muted = x === 0; };
  volRail.addEventListener('pointerdown', (e) => { e.stopPropagation(); volRail.setPointerCapture(e.pointerId); setVolAt(e); const mv = (ev) => setVolAt(ev); volRail.addEventListener('pointermove', mv); volRail.addEventListener('pointerup', () => volRail.removeEventListener('pointermove', mv), { once: true }); });
  const volume = h('div.vc-vol', mute, volSlot);
  const speed = h('button.vc-btn.vc-speed', { type: 'button', title: 'Velocidade', onclick: (e) => { e.stopPropagation(); const i = SPEEDS.indexOf(v.playbackRate); v.playbackRate = SPEEDS[(i + 1) % SPEEDS.length]; } }, '1×');
  const fs = btn('.fsvbtn', 'Tela cheia (F)', toggleFs, 'expand');
  const dl = opts.dl && btn('.vc-dl', 'Baixar', () => downloadUrl(opts.dl.href, opts.dl.name), 'dl');
  const bar = h('div.vc-bar', { onclick: (e) => e.stopPropagation(), ondblclick: (e) => e.stopPropagation() }, track, h('div.vc-row', play, time, h('div.vc-sp'), speed, volume, dl, fs));
  const flash = h('div.vc-flash'), big = h('div.vc-big', icon('play', 34));
  box.append(flash, big, bar);

  // ---- pintura ----
  const paintTime = () => {
    const d = v.duration, t = v.currentTime, p = isFinite(d) && d ? (t / d) * 100 : 0;
    prog.style.width = p + '%'; time.children[0].textContent = vfmt(t); time.children[2].textContent = vfmt(d);
    let b = 0; for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= t + 0.5) b = Math.max(b, v.buffered.end(i));
    buf.style.width = (isFinite(d) && d ? Math.min(100, (b / d) * 100) : 0) + '%';
  };
  const paintPlay = () => { const on = !v.paused && !v.ended; play.replaceChildren(icon(on ? 'pause' : 'play', 20)); box.classList.toggle('playing', on); box.classList.toggle('ended', v.ended); if (!on) wake(); };
  const paintVol = () => { mute.replaceChildren(icon(volIco(), 20)); volFill.style.width = (v.muted ? 0 : v.volume) * 100 + '%'; vPref.set('vol', v.volume); if (!attrs.muted) vPref.set('muted', v.muted); };
  for (const ev of ['timeupdate', 'durationchange', 'loadedmetadata', 'progress', 'seeked']) v.addEventListener(ev, paintTime);
  for (const ev of ['play', 'pause', 'ended']) v.addEventListener(ev, paintPlay);
  v.addEventListener('volumechange', paintVol);
  v.addEventListener('ratechange', () => (speed.textContent = String(v.playbackRate).replace('.', ',') + '×'));
  v.addEventListener('waiting', () => box.classList.add('loading')); for (const ev of ['playing', 'canplay', 'pause']) v.addEventListener(ev, () => box.classList.remove('loading'));
  paintVol();

  // ---- codec que este aparelho não toca (ex.: H.265/HEVC de celular num PC sem decodificação pela placa de vídeo) ----
  // Sem isto ficava a rodinha girando ou só o som com a imagem preta. Avisa e oferece baixar o arquivo.
  // 'vc-result' (uma vez por vídeo): 'ok' tocou, 'fail' erro de decodificação/formato, 'noimg' só o som (medição em app.js)
  let told = false; const tell = (r) => { if (!told) { told = true; box.dispatchEvent(new CustomEvent('vc-result', { detail: r })); } };
  v.addEventListener('playing', () => { if (v.videoWidth > 0) tell('ok'); });
  const unplayable = (why, r = 'fail') => {
    tell(r);
    if (box.classList.contains('vc-err')) return;
    box.classList.remove('loading', 'playing'); box.classList.add('vc-err'); v.pause();
    const src = v.currentSrc || v.src;
    box.append(h('div.vc-errbox', { onclick: (e) => e.stopPropagation() }, icon('warn', 24), h('b', 'Este aparelho não consegue reproduzir este vídeo'), h('small', why),
      src && !src.startsWith('blob:') ? h('a.btn.sm', { href: src, download: '', target: '_blank', rel: 'noopener' }, 'Baixar o vídeo') : null));
  };
  v.addEventListener('error', () => { const c = v.error?.code; if (c === 3 || c === 4) unplayable(c === 3 ? 'O arquivo está corrompido ou usa um codec que este aparelho não decodifica.' : 'O formato ou o codec do vídeo (ex.: H.265/HEVC) não é suportado aqui. Veja Configurações > Transmissão > Codecs de vídeo.'); });
  v.addEventListener('loadedmetadata', () => { if (v.videoWidth === 0 && v.videoHeight === 0) unplayable('Só o áudio tocaria: o codec da imagem (ex.: H.265/HEVC) não é suportado aqui. Veja Configurações > Transmissão > Codecs de vídeo.', 'noimg'); });

  // ---- some sozinho: 2,5 s parado com o vídeo tocando (cursor some junto) ----
  let idle = 0;
  const wake = () => { box.classList.add('awake'); clearTimeout(idle); idle = setTimeout(() => { if (!v.paused && !scrub && !box.matches(':has(.vc-bar:hover)')) box.classList.remove('awake'); }, 2500); };
  box.addEventListener('pointermove', wake); box.addEventListener('pointerdown', wake);
  box.addEventListener('pointerleave', () => { if (!v.paused) box.classList.remove('awake'); });
  const pulse = (ico) => { flash.replaceChildren(icon(ico, 30)); flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go'); };

  // ---- toque (celular/tablet), como nos apps de vídeo: 1 toque mostra os controles (com eles à mostra, toca/pausa);
  // 2 toques no terço esquerdo/direito voltam/avançam 10 s e cada toque seguido soma mais 10 s (−20 s, +30 s…);
  // 2 toques no meio = tela cheia; segurar o dedo toca em 2× enquanto segurar. O mouse continua como antes. ----
  let lastPT = 'mouse', tapT = 0, lastTap = 0, lastSide = 9, seekEnd = 0, seekAcc = 0, seekDir = 0, holdT = 0, held = false, holdRate = 1, wasAwake = false;
  const seekL = h('div.vc-seek.l'), seekR = h('div.vc-seek.r'), holdTag = h('div.vc-hold', '2×');
  box.append(seekL, seekR, holdTag);
  const sideOf = (e) => { const r = v.getBoundingClientRect(), x = (e.clientX - r.left) / (r.width || 1); return x < 0.35 ? -1 : x > 0.65 ? 1 : 0; };
  const seekBy = (dir) => {
    const d = v.duration; if (!isFinite(d) || !d) return;
    if (dir !== seekDir) seekAcc = 0; seekDir = dir; seekAcc += 10;
    v.currentTime = Math.max(0, Math.min(d, v.currentTime + dir * 10));
    const el = dir < 0 ? seekL : seekR; (dir < 0 ? seekR : seekL).classList.remove('go');
    el.textContent = (dir < 0 ? '−' : '+') + seekAcc + ' s'; el.classList.remove('go'); void el.offsetWidth; el.classList.add('go');
    clearTimeout(seekEnd); seekEnd = setTimeout(() => { seekAcc = 0; seekDir = 0; }, 800);
  };
  const endHold = () => { clearTimeout(holdT); if (held) { v.playbackRate = holdRate; box.classList.remove('held'); } };
  v.addEventListener('pointerdown', (e) => {
    lastPT = e.pointerType; if (e.pointerType !== 'touch') return;
    wasAwake = box.classList.contains('awake'); held = false; clearTimeout(holdT);
    holdT = setTimeout(() => { if (v.paused) return; held = true; holdRate = v.playbackRate; v.playbackRate = 2; box.classList.add('held'); }, 450);
  });
  v.addEventListener('pointercancel', () => { endHold(); held = false; }); // começou a rolar a página: não é toque
  v.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'touch') return;
    endHold(); if (held) { held = false; return; }
    const now = e.timeStamp, s = sideOf(e);
    if (s && seekAcc && s === seekDir) { clearTimeout(tapT); lastTap = now; seekBy(s); return; } // sequência de toques: soma
    if (now - lastTap < 300 && s === lastSide) { clearTimeout(tapT); lastTap = 0; if (s) seekBy(s); else toggleFs(); return; }
    lastTap = now; lastSide = s; clearTimeout(tapT);
    tapT = setTimeout(() => { if (wasAwake || v.paused) { pulse(v.paused ? 'play' : 'pause'); playPause(); } }, 300);
  });
  v.addEventListener('contextmenu', (e) => { if (lastPT === 'touch') e.preventDefault(); }); // segurar = 2×, não o menu

  // ---- clique / duplo clique / teclado ----
  let clickT = 0;
  v.addEventListener('click', () => { if (lastPT === 'touch') return; clearTimeout(clickT); clickT = setTimeout(() => { pulse(v.paused ? 'play' : 'pause'); playPause(); }, 180); });
  big.addEventListener('click', (e) => { e.stopPropagation(); playPause(); });
  v.addEventListener('dblclick', (e) => { e.preventDefault(); if (lastPT === 'touch') return; clearTimeout(clickT); toggleFs(); });
  v.addEventListener('loadedmetadata', () => box.classList.toggle('vert', v.videoHeight > v.videoWidth * 1.1)); // vídeo em pé (celular)
  box.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    const k = e.key.toLowerCase(), d = v.duration || 0; let ok = true;
    if (k === ' ' || k === 'k') { pulse(v.paused ? 'play' : 'pause'); playPause(); }
    else if (k === 'arrowleft' || k === 'j') v.currentTime = Math.max(0, v.currentTime - (k === 'j' ? 10 : 5));
    else if (k === 'arrowright' || k === 'l') v.currentTime = Math.min(d, v.currentTime + (k === 'l' ? 10 : 5));
    else if (k === 'arrowup') { v.muted = false; v.volume = Math.min(1, v.volume + 0.1); }
    else if (k === 'arrowdown') v.volume = Math.max(0, v.volume - 0.1);
    else if (k === 'm') v.muted = !v.muted;
    else if (k === 'f') toggleFs();
    else if (/^[0-9]$/.test(k) && d) v.currentTime = (+k / 10) * d;
    else ok = false;
    if (ok) { e.preventDefault(); e.stopPropagation(); wake(); }
  });
  const onFs = () => { box.classList.toggle('isfs', isFs()); fs.replaceChildren(icon(isFs() ? 'shrink' : 'expand', 20)); fs.title = isFs() ? 'Sair da tela cheia (F)' : 'Tela cheia (F)'; if (isFs()) box.focus(); };
  document.addEventListener('fullscreenchange', onFs); queueMicrotask(() => whenGone(box, () => { document.removeEventListener('fullscreenchange', onFs); clearTimeout(idle); }));
  wake(); paintPlay();
  box.video = v;
  return box;
}

// roda fn quando el sair da página (popups, painéis, páginas de configuração): solta ouvintes globais na hora,
// em vez de esperar o próximo evento (o que segurava a tela inteira na memória). Um observador só, desligado quando vazio.
const gone = new Map(); let goneObs = null;
export function whenGone(el, fn) {
  gone.set(el, { fn, seen: el.isConnected }); // só conta como "saiu" depois de ter entrado na página
  if (!goneObs) {
    goneObs = new MutationObserver(() => {
      for (const [e, g] of gone) { if (e.isConnected) g.seen = true; else if (g.seen) { gone.delete(e); try { g.fn(); } catch { } } }
      if (!gone.size) { goneObs.disconnect(); goneObs = null; }
    });
    goneObs.observe(document.body, { childList: true, subtree: true });
  }
}

// ouvinte global (window ou document) que vale enquanto el está na página. Sem isto, cada visita a uma tela deixava o
// ouvinte e a tela velha inteira na memória até o próximo evento daquele tipo, que podia nunca vir
export function listenWhile(el, type, fn, target = window) {
  target.addEventListener(type, fn);
  queueMicrotask(() => whenGone(el, () => target.removeEventListener(type, fn)));
}

// miniatura de um vídeo enviado (/files/<id>.webm/...): imagem pequena gerada pelo servidor (server/thumbs.js)
// size: largura da capa na tela (px de tela; o dobro em alta densidade): WebP do tamanho certo em vez do JPEG de 480 px
export const thumbUrl = (url, size) => {
  const m = /^\/files\/([a-f0-9]{24}\.(?:webm|mp4))\//.exec(String(url || '')); if (!m) return null;
  return size ? `/thumbs/${m[1]}?s=${Math.round(size * Math.min(2, Math.max(1, window.devicePixelRatio || 1)))}` : `/thumbs/${m[1]}`;
};
