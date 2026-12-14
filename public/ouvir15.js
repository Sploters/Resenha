// "Ouvir os últimos 15 segundos": perdeu o que alguém disse na call? O botão no painel de voz toca de novo, só para você.
// - Guarda os últimos 15 s das vozes dos OUTROS, só na memória (public/ouvir15-worker.js) e só durante a call. Nada vai ao
//   servidor nem ao disco; sair da call apaga tudo.
// - Ficam de fora: a sua voz, bots, quem desligou "Permitir que minha voz entre em clipes" (noclip) e quem você silenciou.
//   Ligou isso no meio: o trecho da pessoa some na hora, mesmo tocando.
// - Enquanto toca, a call ao vivo desce a 20% (voice.setReplay, no volume do elemento: não entra nos clipes) e volta no fim.
//   O som sai só num <audio> desta página: não passa pelo microfone nem pelas fontes dos clipes (voice.clipTracks).
// - Transmissão: com o áudio de um programa, desta tela ou "tudo menos a Resenha" (app de PC, lc-audio), o Windows deixa o som
//   da Resenha de fora. Com o áudio do PC inteiro não dá para garantir: aí o recurso fica bloqueado, e começar a transmitir
//   assim para a repetição antes de a transmissão ir ao ar (voice.beforeScreen). O clipe próprio usa esse mesmo áudio.
import { h, icon } from './util.js';
import { S, nameOf, user, toast, channelById } from './state.js';
import { createFx, loadFx } from './voicefx.js';

const SECS = 15, COLORS = ['#4b8bff', '#ff2e88', '#ffd23f', '#2ee6a6', '#b07bff', '#ff8a3d', '#4fd8ff', '#c6e84b'];
export const replaySupported = () => typeof MediaStreamTrackProcessor === 'function' && typeof Worker === 'function' && !S.demo;

let W = null, V = null, asks = 0; const on = new Map(), kept = new Set(), waits = new Map(); // on: uid -> faixa de áudio sendo guardada; kept: quem pode ter som guardado
const post = (m, move) => { try { W?.postMessage(m, move || []); } catch { } };
const ask = (op, extra) => new Promise((ok) => { if (!W) return ok([]); const id = ++asks; waits.set(id, ok); post({ op, id, ...extra }); setTimeout(() => { if (waits.delete(id)) ok([]); }, 3000); });
export const replayStats = () => ask('stats'); // testes e medição
export const replayState = () => run && { pos: posNow(run), end: run.end, uids: run.list.map(x => x.uid), segs: run.list.map(x => x.segs) };

// não pode ser guardada: bot (música), noclip, silenciada por mim
const barred = (v, uid) => uid === S.me?.id || !!S.voice.get(uid)?.bot || !!v.isMusicBot?.(uid) || !!v.noClip?.(uid) || !!S.prefs.mutedUsers?.[uid];
// transmitindo o áudio do PC inteiro (navegador, ou app sem o áudio por programa): a repetição poderia sair na transmissão e no
// clipe. Aba do navegador não entra: ela só leva o som dela mesma
export const replayBlocked = (v) => !!v?.screen && !v.appAudio && v.screen.getAudioTracks().some(t => t.readyState === 'live') && v.screen.getVideoTracks()[0]?.getSettings?.().displaySurface !== 'browser';
const BLOCKED = 'Indisponível enquanto você transmite com o áudio do PC: a repetição poderia sair na transmissão.';
// chamado a cada mudança da call (entrou, saiu, mutou, noclip, silenciei): acerta de quem guardar. Nunca lança
export function syncReplay(v) {
  try {
    V = v || V; if (!replaySupported()) return;
    if (!V?.active) { if (W) { W.terminate(); W = null; } on.clear(); kept.clear(); for (const ok of waits.values()) ok([]); waits.clear(); if (run) stopReplay(); return; }
    if (run && replayBlocked(V)) stopReplay();
    for (const uid of [...kept]) if (barred(V, uid)) { kept.delete(uid); on.delete(uid); post({ op: 'drop', uid }); cutUser(uid); } // apaga já, mesmo de quem já tinha mutado
    const want = new Map();
    for (const p of V.peers.values()) { const t = p.audioEl?.raw?.getAudioTracks?.()[0]; if (t?.readyState === 'live' && !barred(V, p.uid) && !S.voice.get(p.uid)?.mute) want.set(p.uid, t); }
    for (const uid of [...on.keys()]) if (want.get(uid) !== on.get(uid)) { on.delete(uid); if (!want.has(uid)) post({ op: 'off', uid }); }
    for (const [uid, t] of want) if (!on.has(uid)) {
      if (!W) { W = new Worker(new URL('./ouvir15-worker.js', import.meta.url)); W.onmessage = ({ data: m }) => { const ok = waits.get(m.id); waits.delete(m.id); ok?.(m.list); }; W.onerror = (e) => console.warn('ouvir 15 s', e.message); }
      const { readable } = new MediaStreamTrackProcessor({ track: t }); W.postMessage({ op: 'add', uid, readable }, [readable]); on.set(uid, t); kept.add(uid);
    }
  } catch (e) { console.warn('ouvir 15 s', e); }
}

// ---------- tocar ----------
let run = null, busy = false; // run: { list, ctx, dest, lim, el, nodes, from, t0, end, timer, strip }
const repaint = () => document.dispatchEvent(new Event('voice-rerender'));
export const replaying = () => !!run;
const posNow = (r) => Math.min(SECS, r.from + Math.max(0, r.ctx.currentTime - r.t0));
export async function toggleReplay(v) {
  V = v || V; if (run) return stopReplay();
  if (busy || !V?.active) return; if (replayBlocked(V)) return toast(BLOCKED); if (!replaySupported()) return toast('Este navegador não guarda os últimos 15 segundos da call.');
  busy = true;
  try {
    const cid = V.channelId, not = [...V.peers.keys()].filter(uid => barred(V, uid));
    const list = (await ask('snap', { not })).filter(x => !barred(V, x.uid)).sort((a, b) => a.segs[0][0] - b.segs[0][0]);
    if (V.channelId !== cid || run) return;
    if (!list.length) return toast('Ninguém falou nos últimos 15 segundos.');
    const ctx = V.getCtx(), lim = ctx.createDynamicsCompressor(), dest = ctx.createMediaStreamDestination(), el = document.createElement('audio');
    lim.threshold.value = -3; lim.knee.value = 3; lim.ratio.value = 20; lim.attack.value = .002; lim.release.value = .15; lim.connect(dest);
    if (list.some(x => V.fxFor(x.uid))) await loadFx(ctx).catch(() => { });
    if (V.channelId !== cid || replayBlocked(V)) return;
    list.forEach((x, i) => { x.buf = ctx.createBuffer(1, x.pcm.length, x.rate); x.buf.copyToChannel(x.pcm, 0); x.pcm = null; x.color = COLORS[i % COLORS.length]; x.name = nameOf(x.uid, channelById(cid)?.guild_id) || user(x.uid).display_name; });
    el.srcObject = dest.stream; if (S.prefs.outputId && el.setSinkId) el.setSinkId(S.prefs.outputId).catch(() => { }); el.play?.().catch(() => { });
    run = { list, ctx, dest, lim, el, nodes: new Map(), from: 0, t0: 0, end: SECS }; setEnd(run);
    run.strip = buildStrip(run); V.setReplay(true);
    seek(Math.max(0, list[0].segs[0][0] - .2)); run.timer = setInterval(tick, 100); repaint();
  } finally { busy = false; }
}
const setEnd = (r) => { r.end = Math.min(SECS, Math.max(...r.list.map(x => x.segs.at(-1)[1])) + .4); }; // depois da última fala não há o que esperar
function silence(r) { for (const n of r.nodes.values()) { try { n.src.stop(); } catch { } n.src.disconnect(); n.fx?.stop(); n.g.disconnect(); } r.nodes.clear(); }
function seek(pos) {
  const r = run; if (!r) return; silence(r); pos = Math.max(0, Math.min(r.end - .05, pos));
  const at = r.ctx.currentTime + .03; r.from = pos; r.t0 = at; r.wall = Date.now() + (r.end - pos) * 1000 + 4000; // wall: se o áudio do PC parar, a call não fica baixa para sempre
  for (const x of r.list) {
    const src = r.ctx.createBufferSource(), g = r.ctx.createGain(), id = V.fxFor(x.uid); let fx = null; src.buffer = x.buf; g.gain.value = V.replayGain(x.uid);
    try { if (id) { fx = createFx(r.ctx, id); src.connect(fx.input); fx.output.connect(g); } } catch { fx = null; } // com o mesmo efeito de voz que a call tem
    if (!fx) src.connect(g); g.connect(r.lim); src.start(at, pos); r.nodes.set(x.uid, { src, g, fx });
  }
  tick();
}
export function stopReplay() {
  const r = run; if (!r) return; run = null; clearInterval(r.timer); silence(r);
  try { r.el.pause(); r.el.srcObject = null; r.lim.disconnect(); r.dest.stream.getTracks().forEach(t => t.stop()); } catch { }
  document.querySelectorAll('.rp-tag').forEach(e => e.remove()); r.strip.remove(); V?.setReplay(false); repaint();
}
function cutUser(uid) {
  const r = run, n = r?.nodes.get(uid); if (!r || !r.list.some(x => x.uid === uid)) return;
  if (n) { try { n.src.stop(); } catch { } n.src.disconnect(); n.fx?.stop(); n.g.disconnect(); r.nodes.delete(uid); }
  r.list = r.list.filter(x => x.uid !== uid); if (!r.list.length) return stopReplay();
  setEnd(r); drawSegs(r); tick();
}
export function replayVolume(uid) { const n = run?.nodes.get(uid); if (n) n.g.gain.value = V.replayGain(uid); } // mexeu no volume da pessoa enquanto toca

// ---------- desenho ----------
const ago = (pos) => { const s = Math.max(1, Math.round(SECS - pos)); return `há ${s} s`; };
function tick() {
  const r = run; if (!r) return; const pos = posNow(r);
  if (pos >= r.end || Date.now() > r.wall) return stopReplay();
  const now = r.list.filter(x => x.segs.some(([a, b]) => pos >= a - .05 && pos <= b + .15)), names = now.map(x => x.name), txt = ago(pos);
  r.mark.style.left = pos / SECS * 100 + '%'; r.line.setAttribute('aria-valuenow', pos.toFixed(1));
  const label = (names.length ? names.join(', ').replace(/, ([^,]*)$/, ' e $1') + ', ' : '') + txt; if (r.txt.textContent !== label) { r.txt.textContent = label; r.txt.title = label; r.line.setAttribute('aria-valuetext', label); }
  // etiqueta no quadro de quem falou (o palco é refeito a cada mudança da call: confere a cada passo)
  const want = new Set(now.map(x => x.uid));
  document.querySelectorAll('#stage .rp-tag').forEach(e => { if (!want.has(e.parentElement?.dataset.uid)) e.remove(); });
  if (want.size && S.view?.cid === V.channelId) for (const t of document.querySelectorAll('#stage .tile.utile[data-uid]')) if (want.has(t.dataset.uid)) {
    let e = t.querySelector(':scope > .rp-tag'); if (!e) t.append(e = h('span.rp-tag', { 'aria-hidden': 'true' })); if (e.textContent !== txt) e.textContent = txt;
  }
}
// quem falou junto divide a altura da linha; sozinho ocupa ela toda
function drawSegs(r) {
  const all = r.list.flatMap(x => x.segs.map(([a, b]) => ({ a, b, x }))).sort((p, q) => p.a - q.a), els = [];
  for (let i = 0; i < all.length;) {
    let j = i, end = all[i].b; while (j + 1 < all.length && all[j + 1].a < end) end = Math.max(end, all[++j].b);
    const lanes = []; for (let k = i; k <= j; k++) { let l = lanes.findIndex(e => e <= all[k].a); if (l < 0) l = lanes.length; lanes[l] = all[k].b; all[k].l = l; }
    for (let k = i; k <= j; k++) { const s = all[k]; els.push(h('i.rp-seg', { title: `${s.x.name}, ${ago(s.a)}`, style: { left: s.a / SECS * 100 + '%', width: Math.max(.8, (s.b - s.a) / SECS * 100) + '%', top: s.l / lanes.length * 100 + '%', height: 100 / lanes.length + '%', background: s.x.color } })); }
    i = j + 1;
  }
  r.segs.replaceChildren(...els);
}
function buildStrip(r) {
  r.segs = h('span.rp-segs'); r.mark = h('span.rp-mark'); r.txt = h('span.rp-txt');
  r.line = h('div.rp-line', { role: 'slider', tabindex: '0', 'aria-label': 'Últimos 15 segundos da call', 'aria-valuemin': '0', 'aria-valuemax': String(SECS),
    onclick: (e) => { const b = r.line.getBoundingClientRect(); seek((e.clientX - b.left) / b.width * SECS); },
    onkeydown: (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); seek(posNow(r) + d); } } }, r.segs, r.mark);
  drawSegs(r);
  return h('div.vp-replay', { role: 'group', 'aria-label': 'Ouvindo os últimos 15 segundos' }, r.line, h('div.rp-row', r.txt, h('button.rp-live', { type: 'button', onclick: () => stopReplay() }, 'Voltar ao vivo')));
}
export const replayStrip = () => run?.strip || null;
const TITLE = 'Ouvir os últimos 15 segundos';
export function replayButton(v, keyTxt, big) {
  if (!replaySupported()) return null; const no = replayBlocked(v);
  return h(big ? 'button.roundbtn.solo-narrow.rp-big' + (run ? '.active' : '') : 'button.rp-btn' + (run ? '.on' : ''), { type: 'button', 'aria-disabled': no ? 'true' : null, title: no ? BLOCKED : run ? 'Voltar ao vivo' : TITLE + (keyTxt ? ` (${keyTxt})` : '') + ': só você ouve', 'aria-label': run ? 'Voltar ao vivo' : TITLE, 'aria-pressed': String(!!run), onclick: (e) => { e.stopPropagation(); toggleReplay(v); } }, icon('back15', big ? 20 : 14), h('b', '15'));
}
