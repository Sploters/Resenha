// Espiar a transmissão antes de entrar na sala. Fora da sala, o quadro "Fulano está transmitindo" mostra uma imagem pequena
// da tela, renovada a cada ~10 s, com "Ao vivo", o jogo e "Assistir". O caminho e as regras estão em server/peek.js.
//
// Privacidade: a imagem é gerada no aparelho de quem transmite, só quando alguém está olhando, e vai cifrada para a chave
// descartável de quem pediu (ECDH P-256 + HKDF + AES-GCM); o servidor repassa sem conseguir abrir. A chave da chamada não
// entra nisso. Fica só na memória (um <canvas>), e some quando a transmissão acaba ou a tela muda. Desliga em
// Configurações > Transmissão. Conversa direta fica de fora (a chamada pode ser protegida).
import { S, hooks } from './state.js';
import { h, icon } from './util.js';

const EVERY = 10e3, RETRY = 30e3, STALE = 30e3, TICK = 2000, W = 384, H = 216;
const subtle = globalThis.crypto?.subtle, EC = { name: 'ECDH', namedCurve: 'P-256' };
const b64 = (buf) => { const a = new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const newKeys = () => subtle.generateKey(EC, false, ['deriveBits']);
const pubOf = async (kp) => b64(await subtle.exportKey('raw', kp.publicKey));
async function keyFor(kp, pub, cid) {
  const bits = await subtle.deriveBits({ name: 'ECDH', public: await subtle.importKey('raw', unb64(pub), EC, false, []) }, kp.privateKey, 256);
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode('resenha-espiar:' + cid) }, await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
// pedido próprio, fora do api(): nada de cache, de nova tentativa nem de aviso na tela quando falha
async function post(path, body) {
  if (hooks.api) return hooks.api('POST', path, body);
  const r = await fetch('/api' + path, { method: 'POST', headers: { Authorization: 'Bearer ' + (S.token || ''), 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// ---------- quem transmite ----------
// Tirar o quadro (pegar, diminuir, virar JPEG) é o que mais demora, ainda mais com o jogo ocupando a placa: o pedido
// esperava ~1 s em produção. Quem olha pede de novo ~10 s depois de cada resposta; então, enquanto alguém olha, o próximo
// quadro já fica pronto um pouco antes (PRE). Ninguém pedindo, para: no máximo um quadro a mais, que some em EVERY.
let shot = null, pre = null; // { id, at, p }: o último quadro, reaproveitado por quem pedir nos próximos segundos
const PRE = EVERY - 1500;
const limit = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('demorou')), ms))]);
async function grab(track) {
  let src = null, vid = null;
  try {
    if (globalThis.ImageCapture) src = await limit(new ImageCapture(track).grabFrame(), 1500).catch(() => null);
    if (!src) { // tela parada (nenhum quadro novo) ou navegador sem ImageCapture
      vid = document.createElement('video'); vid.muted = vid.playsInline = true; vid.srcObject = new MediaStream([track]);
      await limit(new Promise((ok) => { vid.onloadeddata = ok; vid.play().catch(() => { }); }), 2000); src = vid;
    }
    const w = src.videoWidth || src.width, hh = src.videoHeight || src.height; if (!w || !hh) return null;
    const k = Math.min(1, W / w, H / hh), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(hh * k));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .6));
    return b && new Uint8Array(await b.arrayBuffer());
  } catch { return null; } finally { src?.close?.(); if (vid) vid.srcObject = null; }
}
function frameOf(track, maxAge = EVERY - 1000) {
  if (!track || track.readyState !== 'live') return null;
  if (shot?.id === track.id && Date.now() - shot.at < maxAge) return shot;
  const s = shot = { id: track.id, at: Date.now(), p: grab(track) };
  setTimeout(() => { if (shot === s) shot = null; }, EVERY); // não fica guardado
  return s;
}
// pedido de alguém que está fora da sala (evento PEEK)
export async function onPeek(d, voice) {
  const t0 = performance.now(), say = (b) => post('/peek/' + d.id, { ...b, ms: Math.round(performance.now() - t0) }).catch(() => { }); // ms: quanto levou aqui (vai para o slow.log)
  if (S.prefs.streamPeek === false || voice?.e2ee || !subtle) return say({ off: true });
  const track = () => (voice?.channelId === d.channel_id ? voice.screen?.getVideoTracks()[0] : null);
  const f = frameOf(track()), img = f && await f.p;
  if (!img || S.prefs.streamPeek === false) return say({ none: true });
  try {
    const kp = await newKeys(), iv = crypto.getRandomValues(new Uint8Array(12));
    await say({ pub: await pubOf(kp), iv: b64(iv), data: b64(await subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(kp, d.pub, d.channel_id), img)), age: Date.now() - f.at });
  } catch { return say({ none: true }); }
  clearTimeout(pre); pre = setTimeout(() => { pre = null; if (S.prefs.streamPeek !== false && !voice?.e2ee) frameOf(track(), 3000); }, PRE); // o próximo pedido já acha o quadro
}

// ---------- quem está fora da sala ----------
const open = new Map(); // uid -> { cid, cv, at, next, busy }: at = de quando é a imagem (0 = sem imagem)
let timer = null;
const tileOf = (uid) => document.querySelector(`#stage .tile.peek[data-uid="${CSS.escape(uid)}"]`);
const ageText = (e) => { const s = Math.round((Date.now() - e.at) / 1000); return s < 3 ? 'imagem de agora' : `imagem de ${s} s atrás`; };
const paint = (uid, e) => { const t = tileOf(uid); if (!t) return; t.classList.toggle('has', !!e.at); const a = t.querySelector('.pk-age'); if (a) a.textContent = e.at ? ageText(e) : ''; };
const wipe = (uid, e) => { e.at = 0; e.cv.width = e.cv.height = 1; paint(uid, e); };
// transmissão encerrada, sala trocada ou tela fechada: a imagem some da memória
export function peekDrop(uid) { const e = open.get(uid); if (!e) return; open.delete(uid); wipe(uid, e); if (!open.size) { clearInterval(timer); timer = null; } }
export async function peekShow(uid, bytes, age = 0) {
  const e = open.get(uid), bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  if (open.get(uid) === e && e) { e.cv.width = bmp.width; e.cv.height = bmp.height; e.cv.getContext('2d').drawImage(bmp, 0, 0); e.at = Date.now() - age; paint(uid, e); }
  bmp.close();
}
async function ask(uid, e) {
  e.busy = true;
  let wait = RETRY; // sem imagem (desligada, sem permissão, app antigo, muita gente olhando): tenta de novo com calma
  try {
    const kp = await newKeys(), r = await post(`/channels/${e.cid}/peek/${uid}`, { pub: await pubOf(kp) });
    if (open.get(uid) !== e) return;
    if (r.data) { await peekShow(uid, new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: unb64(r.iv) }, await keyFor(kp, r.pub, e.cid), unb64(r.data))), r.age); wait = EVERY; }
    else if (r.off) wipe(uid, e);
  } catch { /* fica o quadro de sempre */ } finally { e.busy = false; e.next = Date.now() + wait; }
}
const seen = (t) => { if (document.hidden) return false; const r = t.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
function tick() {
  for (const [uid, e] of open) {
    const t = tileOf(uid); if (!t || !S.voice.get(uid)?.screen) { peekDrop(uid); continue; }
    if (e.at && Date.now() - e.at > STALE) wipe(uid, e); else if (e.at) paint(uid, e);
    if (!e.busy && Date.now() >= e.next && subtle && seen(t)) ask(uid, e);
  }
}
// a cada desenho do palco: as transmissões espiadas agora (nenhuma = limpa tudo)
export function peekSync(uids) {
  for (const uid of [...open.keys()]) if (!uids.includes(uid)) peekDrop(uid);
  if (uids.length && !timer) timer = setInterval(tick, TICK);
  if (uids.length) tick();
}
export function peekTile({ uid, cid, name, game, face, onWatch }) {
  let e = open.get(uid); if (e && e.cid !== cid) { peekDrop(uid); e = null; }
  if (!e) open.set(uid, e = { cid, cv: h('canvas.pk-img', { width: 1, height: 1, 'aria-hidden': 'true' }), at: 0, next: 0, busy: false });
  return h('div.tile.screen.waitvid.peek' + (e.at ? '.has' : ''), { 'data-key': 's:' + uid, 'data-uid': uid }, e.cv,
    h('div.vwait', icon('screen', 28), h('span', `${name} está transmitindo`)),
    h('span.live.pk-live', 'Ao vivo'), h('span.pk-age', e.at ? ageText(e) : ''),
    h('div.pk-foot', face, h('div.pk-who', h('b', name), game && h('span', { title: game }, game)),
      h('button.btn.green.join.pk-go', { title: 'Entrar na sala e assistir', onclick: (ev) => { ev.stopPropagation(); onWatch(); } }, 'Assistir')));
}
