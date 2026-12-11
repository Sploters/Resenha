// Watch Together: interface + motor de sincronização do cliente. Servidor: server/watch.js; decisões técnicas em
// docs/WATCH-TOGETHER.md.
// - Camada própria (#wt, fixa no <body>): o player nunca muda de lugar no DOM (mover um iframe recarrega o vídeo).
//   Aberta, cobre o palco da chamada (a barra da chamada continua visível); minimizada ou fora da tela da chamada,
//   vira um mini player no canto. A voz continua a mesma: é tudo na mesma página.
// - Comandos só nascem de cliques/atalhos na interface do Resenha; eventos do player viram só relatórios (anti-eco).
// - A cada 400 ms o motor compara a posição do player com a esperada (estado do servidor + relógio comum) e corrige.
import { h, icon, avatar } from './util.js';
import { S, toast, user, nameOf, menu, confirmBox, modal } from './state.js';
import { SERVICES, ERRORS, effectiveLevel, parseLink, ytPlaylist } from './watchsvc.js';
import { expectedPos, createClock, decide, waitingStart } from './watchsync.js';
import { makePlayer } from './watchplayers.js';
import { vrrSource, vrrPoke } from './vrrfix.js';
import { watchCtx } from './watchgate.js';
import { ui, paintOverlay, paintSyncBadge, paint, paintAsk, paintPeople, build, paintControls, paintTime, place, holding, paintSide, paintHead } from './watchui.js';
export { placeWatch } from './watchui.js';

// o contexto do app (send, voice, channelById...) fica no portão (watchgate.js, initWatch): este módulo baixa sob demanda
export const ctx = watchCtx;
// app desktop: o YouTube toca num iframe (não é um <video> desta página), então avisa o anti-piscada (public/vrrfix.js)
// que tem vídeo tocando — sem isso, com G-Sync/FreeSync em janela, o monitor ficava trocando de frequência e piscando
vrrSource(() => !!W.joined && !!W.player && W.player.state() === 'playing' && !ui?.root.classList.contains('hidden'));

export const store = { get: (k, d) => { try { const v = localStorage.getItem('wt.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('wt.' + k, JSON.stringify(v)); } catch { } } };
export const W = {
  sess: null, cid: null, joined: false, open: false, mini: false, lastSeq: -1, clock: createClock(), clockTimer: null,
  player: null, itemId: null, ready: false, error: null, strikes: 0, lastFix: 0, seekLat: 0.25, drift: 0, fixes: 0, residualCheck: 0, rate: 1, nudges: 0, dHist: [], settleUntil: 0, startSeq: -1, startT: 0,
  reports: {}, tab: 'queue', results: null, suggest: null, searching: false, svc: 'youtube', pendingJoin: null,
  autoplayBlocked: false, bufSince: 0, lastReport: 0, lastRepKey: '', ready_ext: false, myPos: null,
  vol: store.get('vol', 80), muted: store.get('muted', false), cc: false, // legendas sempre começam desligadas (ligar vale só até sair)
  qDown: 0, stalls: [], qChangedAt: 0, qOkSince: 0, qProbe: 45_000, qGrace: 0, env: { desktopWindow: false, widevine: false },
};
export const watchState = () => ({ sess: W.sess, joined: W.joined, open: W.open, mini: W.mini, itemId: W.itemId, error: W.error, drift: W.drift, fixes: W.fixes, rate: W.rate, nudges: W.nudges, syncErr: W.player && W.sess?.current ? W.player.time() - expectedPos(W.sess.pb, W.clock.now(), W.sess.current.duration || W.player.duration() || 0) : null, playerTime: W.player?.time?.() ?? null, playerState: W.player?.state?.() ?? null, clockOffset: W.clock.offset, vol: W.vol, muted: W.muted, lastSeq: W.lastSeq, autoplayBlocked: W.autoplayBlocked, reports: W.reports });
// ---------- app desktop: janela do serviço com a conta de cada um (desktop/watchwin.js) ----------
export const desk = typeof window !== 'undefined' && window.lcDesktop?.watchOpen ? window.lcDesktop : null;
W.env.desktopWindow = !!desk;
const bridges = new Map(); // serviço -> estado da ponte
export function bridgeFor(service) {
  let b = bridges.get(service); if (b) return b;
  b = { service, ok: false, widevine: null, last: null, lastAt: 0, open: false, login: false, err: null,
    navigate: (url) => b.open && desk.watchCmd(service, { t: 'navigate', url }),
    cmd: (c) => { if (b.open) desk.watchCmd(service, c); },
    pos: () => { const l = b.last; if (!l) return 0; return l.pos + (!l.paused && !l.buffering ? (performance.now() - b.lastAt) / 1000 : 0); } };
  bridges.set(service, b); return b;
}
desk?.onWatchEvent?.((m) => {
  if (!m?.service) return; const b = bridgeFor(m.service);
  if (m.t === 'drm') { b.widevine = !!m.widevine; W.env.widevine = !!m.widevine; }
  else if (m.t === 'state') { b.last = m; b.lastAt = performance.now(); b.open = true; b.login = false; b.ok = !!b.widevine && !!m.video; }
  else if (m.t === 'login') { b.open = true; b.login = true; b.ok = false; }
  else if (m.t === 'error') { b.err = m.code; if (m.code === 'drm') b.ok = false; }
  else if (m.t === 'closed') { b.open = false; b.ok = false; b.last = null; }
  else if (m.t === 'seek_unsupported') toast('A Netflix não aceitou mudar a posição pela sala: ajuste a posição na janela dela.', true);
  if (W.sess?.current?.service === m.service) { paintOverlay(); paintSyncBadge(); }
});
export async function openServiceWindow(it) {
  const r = await desk.watchOpen({ service: it.service, url: it.url }).catch(() => null);
  if (!r?.ok) return toast('Não foi possível abrir a janela do serviço' + (r?.error ? ': ' + r.error : ''), true);
  bridgeFor(it.service).open = true;
}
export const me = () => S.me?.id;
export const canCtl = (s = W.sess) => !!s && (s.mode === 'sharing' || s.host === me() || s.controllers.includes(me()));
export const isHost = () => W.sess?.host === me();
const gid = () => ctx.channelById(W.cid)?.guild_id;
export const nm = (uid) => (gid() ? nameOf(uid, gid()) : user(uid).display_name);
export const levelOf = (it) => (it ? effectiveLevel(it.service, W.env) : null);
export const external = (it = W.sess?.current) => !!it && SERVICES[it.service]?.level === 'assisted';

// ---------- rede ----------
let rid = 0; const waiting = new Map();
export const watchCmd = (op, extra = {}) => new Promise((resolve, reject) => {
  const id = ++rid; waiting.set(id, { resolve, reject });
  ctx.send('WATCH', { rid: id, op, ...extra });
  setTimeout(() => { if (waiting.delete(id)) reject(new Error('Sem resposta do servidor')); }, op === 'search' || op === 'add' || op === 'add_playlist' ? 90_000 : 15_000);
});
export const act = (op, extra) => watchCmd(op, extra).catch(e => { toast(e.message, true); return null; });
const fire = (op, extra) => ctx.send('WATCH', { op, ...extra }); // sem resposta (relatórios)

async function syncClock(n = 5) {
  for (let i = 0; i < n; i++) {
    const t0 = Date.now();
    try { const r = await watchCmd('clock', { t0 }); W.clock.add(t0, r.t, Date.now()); } catch { }
    await new Promise(r => setTimeout(r, 120));
  }
}

// ---------- eventos do servidor ----------
export function onWatchEvent(t, d) {
  if (t === 'WATCH_RES') { const w = waiting.get(d.rid); if (!w) return; waiting.delete(d.rid); if (d.error) { const e = new Error(d.error); e.code = d.code; w.reject(e); } else w.resolve(d.data); return; }
  const voice = ctx.voice(); if (!voice?.channelId || d.cid !== voice.channelId) return;
  if (t === 'WATCH_END') {
    const was = W.joined;
    teardown();
    if (was) toast(d.reason === 'host_ended' ? 'O anfitrião encerrou o Watch Together' : d.reason === 'empty' ? 'O Watch Together terminou (todos saíram)' : 'O Watch Together terminou');
    ctx.rerender?.(); return;
  }
  if (t === 'WATCH_STATE') return onState(d);
  if (t === 'WATCH_SYNC') {
    if (!W.sess || d.id !== W.sess.id || d.pb.seq <= W.lastSeq) return; // atrasado: já aplicamos um mais novo
    W.sess.pb = d.pb; W.lastSeq = d.pb.seq; W.strikes = 0; W.dHist = []; W.qGrace = performance.now() + 3000; // play/pulo da sala carrega: não é travada da conexão
    applyNow(); paint(); return;
  }
  if (t === 'WATCH_ASK') { if (W.sess && d.id === W.sess.id && isHost() && W.sess.mode === 'hosting' && !W.sess.controllers.includes(d.uid)) { W.asks = [...(W.asks || []).filter(u => u !== d.uid), d.uid]; paintAsk(); if (W.mini || !W.open) toast(`${nm(d.uid)} pediu para controlar o vídeo`); } return; }
  if (t === 'WATCH_MEMBERS') { if (W.sess && d.id === W.sess.id) { W.reports = d.reports; paintPeople(); paintSyncBadge(); } }
}
function onState(d) {
  const prevHost = W.sess?.host, prevId = W.sess?.id;
  if (prevId && prevId !== d.id) teardown(true); // sessão nova na mesma sala
  const prevPb = prevId === d.id ? W.sess?.pb : null;
  if (prevPb && d.pb.seq < prevPb.seq) d.pb = prevPb; // um WATCH_SYNC mais novo já tinha chegado
  W.sess = d; W.cid = d.cid; W.lastSeq = Math.max(W.lastSeq, d.pb.seq);
  const mine = d.members.find(m => m.id === me());
  const was = W.joined;
  W.joined = !!mine?.online;
  if (W.joined && !was) { W.open = true; if (!W.clock.synced) syncClock(); startLoops(); }
  if (!W.joined && was) { destroyPlayer(); W.open = false; }
  // convite aceito / reconexão: entra sozinho
  if (!W.joined && W.pendingJoin === d.cid) { W.pendingJoin = null; act('join'); }
  if (d.notice) toast(d.notice);
  if (d.host_changed?.to === me() && prevHost && prevHost !== me()) toast('Você agora é o anfitrião do Watch Together');
  if (W.asks?.length) W.asks = W.asks.filter(u => isHost() && d.mode === 'hosting' && !d.controllers.includes(u) && d.members.some(m => m.id === u && m.online));
  if (W.joined) { build(); loadCurrent(); }
  paint(); ctx.rerender?.();
}

// ---------- player ----------
function destroyPlayer() { try { W.player?.destroy(); } catch { } W.player = null; W.itemId = null; W.ready = false; W.error = null; }
function loadCurrent() {
  const it = W.sess?.current, host = ui?.playerHost; if (!host) return;
  // nada tocando (fila acabou ou o vídeo atual foi removido): o player sai da tela. Antes ele só pausava e continuava
  // visível atrás do "A fila acabou", e clicar no vídeo dava play só para você
  if (!it) { destroyPlayer(); vrrPoke(); return; }
  if (it.id === W.itemId) return;
  const now = W.clock.now(), dur = it.duration || 0, pb = W.sess.pb;
  const pos = expectedPos(pb, now, dur), play = pb.status === 'playing' && !waitingStart(pb, now);
  const sameKind = W.player && W.player.item?.service === it.service && it.service === 'youtube';
  if (!sameKind) destroyPlayer();
  W.itemId = it.id; W.error = it.error || null; W.ready = false; W.stuckSince = 0; W.mutedTry = false; W.playIssued = false; W.autoplayBlocked = false; W.strikes = 0; W.lastFix = 0; W.ready_ext = false; W.myPos = null; W.rate = 1; W.dHist = []; W.settleUntil = 0; W.startSeq = -1; clearTimeout(W.startT);
  if (!W.player) {
    W.player = makePlayer(it, host, {
      onReady: () => { W.ready = true; applyNow(); paint(); },
      onState: () => { const st = W.player?.state(); if (st === 'playing' && W.autoplayBlocked && navigator.userActivation?.hasBeenActive) tryUnmute(); if (st === 'playing') W.player?.applyCaptions?.(W.cc); if (st === 'buffering') noteStall(); vrrPoke(); report(); paintControls(); },
      onError: (code) => { if (code === 'embed_blocked' && W.sess?.current?.embed_ok) code = 'yt_refused'; if (code === 'autoplay') { W.autoplayBlocked = true; W.player?.setMuted?.(true); W.player?.play?.(); } else W.error = code; report(true); paintOverlay(); },
      onEnded: () => (liveNow() ? liveEnded() : endedHere(true)),
      // live (YouTube ao vivo, link de transmissão): sem duração fixa nem fim por tempo; entra na borda ao vivo. A live
      // acabou de verdade: segue como vídeo normal, com a duração do player
      onLive: (on, d) => { const c = W.sess?.current; if (!c || c.id !== W.itemId) return; if (!!c.live !== on) { c.live = on; c.duration = on ? 0 : Math.round(d || 0); fire('meta', { item_id: c.id, live: on, duration: c.duration }); } if (on) W.player?.goLive?.(); paintControls(); },
      // duração do vídeo deste item (o player só relata depois que o vídeo novo assumiu: ver YouTubePlayer.current).
      // Diferente da que a sala tem (> 3 s) também é relatada: quem controla corrige a da sala
      onDuration: (s) => { const c = W.sess?.current; if (!c || c.id !== W.itemId || !(s > 0)) return; if (!(c.duration > 0) || (canCtl() && Math.abs(c.duration - s) > 3)) { if (!(c.duration > 0)) c.duration = s; fire('meta', { item_id: c.id, duration: s }); paintControls(); } },
    }, W.env);
    W.player.setVolume(W.vol); W.player.setMuted(W.muted); W.player.ccPref = W.cc; W.player.qDown = W.qDown;
    if (external(it) && desk) W.player.attachBridge?.(bridgeFor(it.service)); // app desktop: janela do serviço (desktop/watchwin.js)
  }
  W.qGrace = performance.now() + 4000; W.stalls = []; // começo do vídeo carrega: não conta como travada
  W.player.load(it, { pos, play });
  paintOverlay();
}
// aplica o estado autoritativo ao player agora (comando recebido) — o laço de 400 ms cuida da deriva fina
function applyNow() { if (W.ready) tick(true); }
// item ao vivo agora (a sala já sabe, ou o player daqui descobriu)
export const liveNow = () => !!W.sess?.current?.live;
export const BEHIND_LIVE = 20; // segundos atrás da borda ao vivo para aparecer "Voltar ao vivo"
// a live acabou de verdade (o YouTube só termina uma live quando a transmissão acaba): vira vídeo normal e a sala segue
function liveEnded() {
  const c = W.sess?.current, p = W.player; if (!c || c.id !== W.itemId || !p) return;
  p.wasLive = false; c.live = false; c.duration = Math.round(p.duration() || 0);
  fire('meta', { item_id: c.id, live: false, duration: c.duration }); fire('ended', { item_id: c.id, dur: c.duration, live_end: true }); paintControls();
}
export function goLive() { W.player?.goLive?.(); W.seekShow = null; setTimeout(paintTime, 600); }
function tick(force) {
  const s = W.sess, p = W.player; if (!s?.current || !p || !W.ready || W.error) return;
  const now = W.clock.now(), dur = s.current.duration || p.duration() || 0, pb = s.pb;
  const exp = expectedPos(pb, now, dur), st = p.state();
  if (pb.status === 'playing') {
    if (waitingStart(pb, now)) { // começo marcado: espera parado no ponto exato de partida
      if (st === 'playing') p.pause();
      if (!liveNow() && Math.abs(p.time() - pb.pos) > .05) p.seek(pb.pos); // live: fica na borda ao vivo
      scheduleStart(pb);
      paintOverlay(); return;
    }
    // acabou aqui e a sala ainda acha que está tocando (o servidor ainda não passou para o próximo): espera parado no fim.
    // Antes o play() era mandado de novo — o YouTube recomeça do zero um vídeo terminado, a correção pulava para o fim,
    // ele terminava de novo… e ficava voltando ao início até alguém pausar. Conta a duração do PLAYER (a da sala pode
    // vir arredondada ou errada); só volta a tocar se a sala estiver bem antes do fim (alguém voltou a posição)
    const pdur = p.duration() || dur;
    if (st === 'ended' && !liveNow() && (!(pdur > 0) || exp >= pdur - 2)) { endedHere(); return paintOverlay(); }
    if ((st === 'paused' || st === 'idle' || st === 'ended') && !W.autoplayBlocked) p.play();
    // player travado em "não iniciado" com a sala tocando (som automático bloqueado sem aviso, ou o site recusou):
    // 1º tenta sem som (o navegador sempre deixa) e avisa; se continuar parado, explica em vez de ficar preto
    // o YouTube carregado sem tocar fica em "não iniciado" (estado 'loading' aqui): é preciso mandar o play. Antes isso
    // não acontecia, e depois de 5 s a proteção abaixo tocava sem som (o ícone continuava com o volume ligado)
    if (st === 'loading' && !W.playIssued && !W.autoplayBlocked) { W.playIssued = true; W.stuckSince = performance.now(); p.play(); }
    if (st === 'loading') {
      W.stuckSince = W.stuckSince || performance.now();
      const stuck = performance.now() - W.stuckSince;
      if (stuck > 8000 && !W.mutedTry) { W.mutedTry = true; W.autoplayBlocked = true; p.setMuted(true); p.play(); paintOverlay(); }
      else if (stuck > 15000 && !W.error) { W.error = 'stuck'; report(true); paintOverlay(); return; }
    } else W.stuckSince = 0;
  } else if (st === 'playing' || (st === 'buffering' && pb.status !== 'playing')) p.pause();
  if (pb.status === 'idle' || pb.status === 'ended') return;
  // live: a turma fica na borda ao vivo; só play/pause são combinados. Sem pulo para uma posição absoluta (fica velha):
  // quem ficou para trás (pausou, voltou) vê "Voltar ao vivo" (paintTime)
  if (liveNow()) { W.drift = 0; W.strikes = 0; if (W.rate !== 1) { W.rate = 1; p.setRate(1); } return; }
  if (external(s.current) && !p.controllable) { // assistido: o relógio virtual segue a sala exatamente
    if (Math.abs(p.time() - exp) > .25) p.seek(exp);
    return paintOverlay();
  }
  if (p.buffering()) { if (!W.bufSince) W.bufSince = performance.now(); } else W.bufSince = 0;
  const t = performance.now(), playing = pb.status === 'playing';
  if (t < W.settleUntil && !force) return; // logo depois de um pulo a posição informada pelo player ainda é velha
  // depois de um pulo, mede o que sobrou e ajusta a mira (latência de busca deste player/conexão)
  if (W.residualCheck && t > W.residualCheck && !p.buffering() && playing) { W.residualCheck = 0; const res = p.time() - exp; if (Math.abs(res) < 1.5) W.seekLat = Math.max(0, Math.min(1.5, W.seekLat - res * .6)); }
  // diferença medida = mediana das últimas leituras (uma leitura isolada do player pode vir atrasada)
  const raw = p.time() - exp;
  W.dHist.push(raw); if (W.dHist.length > 5) W.dHist.shift();
  const med = force ? raw : [...W.dHist].sort((a, b) => a - b)[W.dHist.length >> 1];
  const r = decide({ expected: exp, actual: exp + med, playing, buffering: p.buffering(), strikes: force ? 1 : W.strikes, lastFix: force ? 0 : W.lastFix, now: t,
    seekLatency: W.seekLat, canRate: p.canRate && playing, rate: W.rate, seekTol: p.seekTol });
  W.strikes = r.strikes; W.drift = med;
  if (r.action === 'seek') {
    if (W.rate !== 1) { W.rate = 1; p.setRate(1); }
    const pd = p.duration(); // nunca além do fim do vídeo (o YouTube recomeça ou trava num pulo para depois do fim)
    p.seek(pd > 0 ? Math.min(r.target, Math.max(0, pd - 0.25)) : r.target); W.lastFix = t; W.fixes++; W.dHist = []; W.settleUntil = t + 450; W.qGrace = t + 2500;
    if (playing) W.residualCheck = t + 1500;
  } else if (r.action === 'rate' || (r.action === 'wait' && W.rate !== 1)) {
    const nr = r.action === 'rate' ? r.rate : 1;
    if (nr !== W.rate) { W.rate = nr; p.setRate(nr); if (nr !== 1) W.nudges++; }
  }
  if (!playing && W.rate !== 1) { W.rate = 1; p.setRate(1); }
}
// o vídeo acabou neste player: avisa a sala (que passa para o próximo). Se o servidor recusou (ele achou que ainda não
// era o fim), avisa de novo a cada 3 s enquanto continuar parado no fim; o temporizador do servidor também resolve
function endedHere(now) {
  const c = W.sess?.current, p = W.player; if (!c || c.id !== W.itemId || !p) return;
  if (liveNow()) return; // live não termina por "fim do vídeo"; quando acabar de verdade, o player avisa (onLive) e segue como vídeo
  const t = performance.now(); if (!now && t - (W.endedAt || 0) < 3000) return;
  W.endedAt = t; fire('ended', { item_id: c.id, dur: p.duration() || 0 });
}
// começo/play marcado para o instante `at` do servidor: um timer no ponto exato (a conferência periódica a cada 200 ms
// chegava a começar até 400 ms atrasada, e cada um atrasava diferente)
function scheduleStart(pb) {
  if (W.startSeq === pb.seq) return;
  W.startSeq = pb.seq; clearTimeout(W.startT);
  W.startT = setTimeout(() => {
    const P = W.player, cur = W.sess?.pb;
    if (!P || !cur || cur.seq !== pb.seq || cur.status !== 'playing' || W.error) return;
    P.play(); W.dHist = []; W.settleUntil = performance.now() + 300;
  }, Math.max(0, pb.at - W.clock.now()));
}
// tocando sem som porque o navegador bloqueou: volta o som assim que der (a página já teve um clique, ou no próximo)
function tryUnmute() {
  if (!W.autoplayBlocked || W.muted || !W.player) return;
  W.autoplayBlocked = false; W.player.setMuted(false); W.player.setVolume(W.vol);
  setTimeout(() => { if (W.player && W.player.state() !== 'playing' && W.sess?.pb.status === 'playing') { W.autoplayBlocked = true; W.player.setMuted(true); W.player.play(); } paintOverlay(); }, 700);
  paintOverlay();
}
if (typeof window !== 'undefined') window.addEventListener('pointerdown', () => setTimeout(tryUnmute, 0), true);
// ---------- qualidade por pessoa ----------
// Cada um ajusta só a própria resolução: quem tem a conexão mais fraca desce de degrau em vez de ficar travando e
// atrasar (o que obrigaria pulos de correção). Começa em Full HD (ou a maior que o vídeo tiver abaixo disso).
//  - desce 1 degrau: carregando por mais de 1,2 s com a sala tocando, ou 2 travadas em 30 s
//  - sobe 1 degrau: 45 s seguidos sem travar; se travar logo depois de subir, desce e espera o dobro (até 4 min)
const STALL_LONG = 1200, STALL_WIN = 30_000, Q_STEP_GAP = 6000, Q_PROBE_MAX = 240_000;
function noteStall() {
  const t = performance.now();
  if (t < W.qGrace || W.sess?.pb.status !== 'playing' || waitingStart(W.sess.pb, W.clock.now())) return;
  W.stalls = W.stalls.filter(x => t - x < STALL_WIN); W.stalls.push(t);
}
function setQDown(n, why) {
  const p = W.player; if (!p) return;
  n = Math.max(0, Math.min(p.qualityFloor(), n)); if (n === W.qDown) return;
  const up = n < W.qDown, t = performance.now();
  if (!up && t - W.qChangedAt < STALL_WIN && W.qUpAt && t - W.qUpAt < 20_000) W.qProbe = Math.min(Q_PROBE_MAX, W.qProbe * 2); // subiu e travou: espera mais
  if (up) W.qUpAt = t;
  W.qDown = n; W.qChangedAt = t; W.qOkSince = t; W.stalls = []; W.qGrace = t + 3000;
  p.setQualityDown(n); report(true); paintControls();
  if (why) console.debug('[watch] qualidade', n ? `−${n}` : 'máxima', why);
}
function adaptQuality() {
  const s = W.sess, p = W.player; if (!s?.current || !p || !W.ready || W.error || s.current.service !== 'youtube') return;
  const t = performance.now();
  if (s.pb.status !== 'playing' || waitingStart(s.pb, W.clock.now())) { W.qOkSince = t; return; }
  if (p.state() === 'buffering') {
    W.qOkSince = t;
    if (t > W.qGrace && W.bufSince && t - W.bufSince > STALL_LONG && t - W.qChangedAt > Q_STEP_GAP) setQDown(W.qDown + 1, 'carregando há muito tempo');
    return;
  }
  W.stalls = W.stalls.filter(x => t - x < STALL_WIN);
  if (W.stalls.length >= 2 && t - W.qChangedAt > Q_STEP_GAP) return setQDown(W.qDown + 1, 'travadas seguidas');
  if (W.qDown > 0 && p.state() === 'playing' && t - W.qOkSince > W.qProbe && t - W.qChangedAt > W.qProbe) setQDown(W.qDown - 1, 'conexão estável');
  if (W.qDown === 0 && t - W.qChangedAt > Q_PROBE_MAX) W.qProbe = 45_000; // estável faz tempo: volta a ser rápido para subir
}
export function report(now) {
  const s = W.sess, p = W.player; if (!W.joined || !s) return;
  const it = s.current, ext = external(it) && !p?.controllable;
  const r = { state: p?.state() || 'idle', pos: ext ? (W.myPos ?? p?.time() ?? 0) : (p?.time() || 0), buffering: !!p?.buffering() && !ext, error: W.error, item_id: it?.id || null, external: ext, ready: W.ready_ext, level: levelOf(it), q: p?.quality?.() || null, qd: W.qDown };
  const key = [r.state, r.buffering, r.error, r.item_id, r.ready, W.myPos, r.q, r.qd].join('|');
  const t = performance.now();
  if (!now && key === W.lastRepKey && t - W.lastReport < 2000) return;
  W.lastRepKey = key; W.lastReport = t;
  fire('report', r);
}
let loops = null;
function startLoops() {
  if (loops) return;
  // conferência a cada 200 ms; o relógio da sala é reamostrado a cada 10 s (fica a amostra de menor ida e volta)
  loops = [setInterval(() => { tick(); adaptQuality(); report(); paintTime(); }, 200), setInterval(() => W.player?.guardCaptions?.(), 1000), setInterval(() => { if (W.joined) syncClock(2); }, 10_000), setInterval(place, 250)];
}
function stopLoops() { (loops || []).forEach(clearInterval); loops = null; }
function teardown(keepUi) {
  destroyPlayer(); stopLoops();
  W.sess = null; W.joined = false; W.lastSeq = -1; W.qDown = 0; W.stalls = []; W.cc = false; W.reports = {}; W.results = null; W.suggest = null;
  if (!keepUi) { W.open = false; W.mini = false; }
  place();
}

// ---------- ações da interface ----------
export async function startWatch() {
  const v = ctx.voice(); if (!v?.channelId) return toast('Entre numa chamada para começar o Watch Together', true);
  const r = await act('start', { service: W.svc }); if (!r) return;
  W.mini = false; W.open = true; onState(r);
  if (!r.current) { W.tab = 'search'; paint(); setTimeout(() => ui?.search?.focus(), 50); }
}
export async function joinWatch() { const r = await act('join'); if (r) { W.mini = false; onState(r); } }
export const openWatch = () => { if (!W.joined) return joinWatch(); W.open = true; W.mini = false; place(); paint(); ctx.rerender?.(); };
export const minimizeWatch = () => { W.mini = true; place(); ctx.rerender?.(); };
// alguém pediu para assistir uma transmissão da sala (palco, lista, menu): o player vira mini e continua tocando, senão
// ele cobria o palco e a transmissão ficava escondida atrás dele
export const yieldStage = () => { if (W.joined && W.open && !W.mini) { W.mini = true; place(); } };
// transmissões de outras pessoas na sala: aparecem no topo do Watch Together (o palco fica coberto por ele)
export function liveBtn() {
  const list = (ctx.streams() || []).filter(u => u !== me()); if (!list.length) return null;
  const go = (uid) => { minimizeWatch(); ctx.watchStream(uid); };
  const label = list.length === 1 ? `${nm(list[0])} ao vivo` : `${list.length} transmissões`;
  return h('button.wt-hbtn.wt-live', { title: list.length === 1 ? `Assistir a transmissão de ${nm(list[0])} (o vídeo continua no mini player)` : 'Assistir uma transmissão (o vídeo continua no mini player)',
    onclick: (e) => list.length === 1 ? go(list[0]) : menu(e, list.map(uid => ({ label: nm(uid), icon: 'screen', fn: () => go(uid) }))) },
  h('span.wt-livedot', 'AO VIVO'), h('span.wt-livel', label));
}
export let liveKey = '';
export const setLiveKey = (v) => { liveKey = v; }; // public/watchui.js (paintHead)
// sair do Watch Together NÃO é sair da sala: a sessão continua para os outros, e o quadro "Entrar no Watch Together"
// tem de continuar no palco. Antes o estado inteiro era apagado aqui (teardown): o quadro e a entrada do lançador sumiam
// e só voltavam saindo e entrando de novo na chamada
export async function leaveWatch() {
  const r = await act('leave'); if (!r) return;
  destroyPlayer(); stopLoops();
  W.joined = false; W.open = false; W.mini = false; W.qDown = 0; W.stalls = []; W.cc = false; W.reports = {}; W.asks = [];
  if (W.sess) W.sess = { ...W.sess, members: W.sess.members.filter(m => m.id !== me()) };
  place(); ctx.rerender?.();
}
export const pendingWatch = (cid) => { W.pendingJoin = cid; };
export const watchActive = () => !!W.sess;
export const watchJoined = () => W.joined;

// Comando da própria pessoa: aplicado aqui NA HORA (estado provisório), sem esperar a volta do servidor. Antes, entre o
// clique e a resposta, o motor via o player "fora" do estado antigo da sala e o corrigia de volta: clicar na barra fazia
// o vídeo (e a barra) voltar para onde estava e só depois ir para o ponto clicado; pausar dava um play de volta.
// O provisório tem seq + 0,5: qualquer estado mais novo do servidor (seq + 1) o substitui; se o servidor recusar, volta.
const LEAD = 350; // ms, o mesmo PLAY_LEAD do servidor (server/watch.js): play/pulo marcados um pouco no futuro
function optimistic(patch, op, extra) {
  const s = W.sess; if (!s) return;
  const prev = s.pb, pb = { ...prev, ...patch, seq: Math.floor(prev.seq) + .5, by: me() };
  s.pb = pb; W.strikes = 0; W.dHist = []; W.lastFix = 0; applyNow(); paint();
  act(op, extra).then(r => { if (!r && W.sess === s && s.pb === pb) { s.pb = prev; applyNow(); paint(); } });
}
export function togglePlay() {
  const s = W.sess; if (!s?.current) return;
  if (!canCtl()) return lockedHint();
  const now = W.clock.now(), embedded = !external(s.current);
  if (s.pb.status === 'playing') { const pos = W.player?.time(); W.player?.pause(); if (embedded) optimistic({ status: 'paused', pos: pos ?? expectedPos(s.pb, now, s.current.duration), at: now }, 'pause', { pos }); else act('pause', { pos }); }
  else if (embedded) optimistic({ status: 'playing', pos: s.pb.status === 'ended' ? 0 : expectedPos(s.pb, now, s.current.duration), at: now + LEAD }, 'play');
  else act('play'); // assistido: o play vem com a contagem do servidor
}
export function seekTo(pos) {
  if (liveNow()) return; // live: sem pulo para uma posição absoluta ("Voltar ao vivo" leva à borda)
  if (!canCtl()) return lockedHint();
  const s = W.sess; if (!s?.current) return;
  const d = s.current.duration || W.player?.duration() || 0; pos = Math.max(0, d ? Math.min(d - .5, pos) : pos);
  W.player?.seek(pos);
  W.seekShow = { pos, until: performance.now() + 2500 }; // a barra fica no ponto clicado até o player chegar lá
  if (external(s.current)) return act('seek', { pos });
  const playing = s.pb.status === 'playing';
  optimistic({ pos, at: W.clock.now() + (playing ? LEAD : 0) }, 'seek', { pos });
}
export const lockedHint = () => toast(`Só ${nm(W.sess.host)} controla o vídeo agora. Use "Pedir controle" para pedir a vez.`);
export async function askControl() { const r = await act('ask'); if (r && !r.already) toast(`Pedido enviado para ${nm(W.sess.host)}`); }
export const setMode = (mode) => { if (W.sess && W.sess.mode !== mode) act('mode', { mode }); };
export const grant = (uid, on) => { W.asks = (W.asks || []).filter(u => u !== uid); act('grant', { uid, on }); paintAsk(); };
export function setVol(v, muted = W.muted) {
  W.vol = v; W.muted = muted; store.set('vol', v); store.set('muted', muted); W.player?.setVolume(v); W.player?.setMuted(muted);
  if (!muted) W.autoplayBlocked = false;
  // só o ícone e a posição do controle: sem redesenhar a barra (o controle sendo arrastado continua o mesmo)
  const ic = ui?.controls.querySelector('.wt-volbox > .wt-cb'), r = ui?.controls.querySelector('.wt-vol');
  if (ic) { ic.replaceChildren(icon(muted || !v ? 'volmute' : v < 50 ? 'vollow' : 'vol', 18)); ic.title = muted ? 'Ativar som (m)' : 'Silenciar (m)'; }
  if (r && !holding) { r.value = muted ? 0 : v; r.style.setProperty('--p', (muted ? 0 : v) + '%'); }
  if (ui?.overlay.querySelector('.wt-unmute') && !W.autoplayBlocked) paintOverlay();
}
export const setCc = (on) => {
  W.cc = on; W.player?.applyCaptions?.(on, true); paintControls();
  if (on) setTimeout(() => { if (W.cc && W.player?.captionTracks?.() === 0) toast('Este vídeo não tem legendas'); }, 2500);
};
export function resync() { W.lastFix = 0; W.strikes = 1; syncClock(3).then(() => tick(true)); if (W.error && !ERRORS[W.error]?.fatal) { const it = W.sess?.current; W.error = null; W.itemId = null; destroyPlayer(); if (it) loadCurrent(); } toast('Ressincronizando com a sala'); }
async function addLink(raw, extra = {}) {
  let url = String(raw || '').trim(); if (!url) return null;
  if (url.startsWith(location.origin + '/files/')) url = url.slice(location.origin.length);
  const r = await watchCmd('add', { url, service: W.svc, ...extra }).catch(async (e) => {
    if (e.code === 'duplicate' && await confirmBox('Já está na fila', 'Esse vídeo já está na fila. Adicionar de novo mesmo assim?', 'Adicionar')) return watchCmd('add', { url, service: W.svc, ...extra, force: true }).catch(e2 => { toast(e2.message, true); return null; });
    if (e.code !== 'duplicate') toast(e.message, true); return null;
  });
  if (r) toast(`Na fila: ${r.item.title}`);
  return r;
}
export async function addItem(item, extra = {}) {
  const r = await watchCmd('add', { item, ...extra }).catch(async (e) => {
    if (e.code === 'duplicate' && await confirmBox('Já está na fila', `"${item.title}" já está na fila. Adicionar de novo?`, 'Adicionar')) return watchCmd('add', { item, ...extra, force: true }).catch(e2 => { toast(e2.message, true); return null; });
    if (e.code !== 'duplicate') toast(e.message, true); return null;
  });
  if (r) toast(`Na fila: ${r.item.title}`);
  return r;
}
// playlist do YouTube: todos os vídeos entram na fila (até 100). Link de um vídeo aberto dentro da playlist: pergunta
// se é só o vídeo ou a playlist inteira (começando por ele)
const plChoice = () => new Promise(res => modal('Esse link é de uma playlist', 'Adicionar só este vídeo ou a playlist inteira à fila?', h('div'), [
  { label: 'Cancelar', cls: 'link', fn: () => res(null) }, { label: 'Só este vídeo', cls: 'grey', fn: () => res('one') }, { label: 'Playlist inteira', fn: () => res('all') }]));
async function addPlaylist(url, pl) {
  const mode = pl.video ? await plChoice() : 'all'; if (!mode) return null;
  if (mode === 'one') return addLink(url);
  toast('Carregando a playlist…');
  const r = await watchCmd('add_playlist', { url }).catch(e => { toast(e.message, true); return null; });
  if (r) toast(`${r.title ? `"${r.title}"` : 'Playlist'}: ${r.added} ${r.added === 1 ? 'vídeo entrou' : 'vídeos entraram'} na fila` + (r.skipped ? ` (${r.skipped} ${r.skipped === 1 ? 'ficou' : 'ficaram'} de fora: já na fila ou não podem tocar aqui)` : ''));
  return r;
}
export async function doSearch(q) {
  q = q.trim(); if (!q) return;
  const pl = ytPlaylist(q);
  if (pl) { const r = await addPlaylist(q, pl); if (r && ui) ui.search.value = ''; return; }
  const link = parseLink(q.startsWith(location.origin + '/files/') ? q.slice(location.origin.length) : q);
  if (link) { const r = await addLink(q); if (r && ui) ui.search.value = ''; return; }
  if (!SERVICES[W.svc].search) return toast(`${SERVICES[W.svc].name}: cole um link. ${SERVICES[W.svc].hint}.`, true);
  W.searching = true; W.results = null; paintSide();
  const r = await watchCmd('search', { q }).catch(e => { toast(e.message, true); return null; });
  W.searching = false; W.results = r?.results || []; paintSide();
}

// ---------- palco da chamada: quadro da atividade (entrar / abrir) ----------
export function watchTile() {
  const s = W.sess, v = ctx.voice(); if (!s || !v?.channelId || s.cid !== v.channelId) return null;
  if (W.joined && W.open && !W.mini) return null;
  const it = s.current, on = s.members.filter(m => m.online);
  return h('div.tile.wttile', { 'data-key': 'watch' },
    it?.thumb && h('img.wtt-bg', { src: it.thumb, alt: '', referrerPolicy: 'no-referrer' }),
    h('div.wtt', h('span.wt-logo', icon('tv', 22)), h('b', 'Watch Together'), h('span', it ? it.title : 'Escolhendo o que assistir…'),
      h('div.wtt-av', on.slice(0, 5).map(m => avatar(user(m.id), 24, { status: false })), on.length > 5 && h('span', '+' + (on.length - 5))),
      W.joined ? h('button.btn.green', { onclick: openWatch }, icon('expand', 14), 'Abrir') : h('button.btn.green', { onclick: joinWatch }, icon('play', 14), 'Entrar no Watch Together')));
}
// chamado pelo app a cada redesenho da chamada: saiu da sala → fecha tudo
let probed = null;
export function watchVoiceChanged() {
  const v = ctx.voice();
  if (W.sess && (!v?.channelId || v.channelId !== W.cid)) { teardown(); }
  // entrou numa sala: pergunta se já tem Watch Together nela. O servidor manda o estado ao entrar, mas ele pode chegar
  // antes de o app saber em que sala está (e era descartado): o quadro não aparecia e abrir pelo lançador "sumia"
  if (!v?.channelId) probed = null;
  else if (probed !== v.channelId && !W.sess) {
    const cid = probed = v.channelId;
    setTimeout(() => { if (ctx.voice()?.channelId !== cid || W.sess) return;
      watchCmd('state').then(r => { if (r && !r.none && r.cid === cid && !W.sess && ctx.voice()?.channelId === cid) onState(r); }, () => { probed = null; }); }, 1500);
  }
  if (W.joined && ui && (ctx.streams() || []).join(',') !== liveKey) paintHead(); // alguém começou/parou de transmitir
  place();
}

export function watchLauncherEntry() {
  const s = W.sess;
  return { id: 'watch', icon: 'tv', title: 'Watch Together', badge: 'Novo', color: '#e5484d', on: !!s,
    desc: s ? (W.joined ? 'Voltar para o Watch Together' : `Entrar: ${s.members.filter(m => m.online).length} assistindo`) : 'Vídeos do YouTube no mesmo ponto para todos, com fila compartilhada',
    fn: () => (s ? openWatch() : startWatch()) };
}
export const watchSetEnv = (env) => { Object.assign(W.env, env); if (W.joined) paint(); };
