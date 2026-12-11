// Watch Together: a interface (painel, controles, fila, busca, pessoas). O motor de sincronização fica em public/watch.js
import { h, icon, avatar } from './util.js';
import { SERVICES, LEVELS, SERVICE_IDS, ERRORS } from './watchsvc.js';
import { user, menu, toast, closeFloating } from './state.js';
import { fmtTime, expectedPos, waitingStart, parseTime, syncState } from './watchsync.js';
import { QUALITY_LABEL } from './watchplayers.js';
import { togglePlay, doSearch, W, store, seekTo, setVol, setCc, minimizeWatch, ctx, isHost, setMode, canCtl, nm, setLiveKey, liveBtn, openWatch, leaveWatch, act, grant, liveNow, goLive, askControl, resync, lockedHint, BEHIND_LIVE, levelOf, desk, bridgeFor, report, openServiceWindow, watchCmd, me, addItem, external } from './watch.js'; // external: também é global do navegador (window.external), o eslint não acusava a falta

// ---------- interface ----------
export let ui = null;
export function build() {
  if (ui) return ui;
  const playerHost = h('div.wt-player');
  const catcher = h('div.wt-catch', { onclick: () => togglePlay(), ondblclick: () => fullscreen() });
  const overlay = h('div.wt-ov');
  const stagebox = h('div.wt-stagebox', playerHost, catcher, overlay);
  stagebox.addEventListener('wheel', volWheel, { passive: false }); // rodinha em cima do vídeo: volume (só para você)
  const head = h('div.wt-head'), controls = h('div.wt-ctl'), side = h('aside.wt-side'), people = h('div.wt-people');
  const search = h('input.wt-search', { type: 'search', maxLength: 500, autocomplete: 'off', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(search.value); } } });
  const main = h('div.wt-main', { onpointermove: () => fsWake(), onpointerdown: () => fsWake() }, stagebox, controls);
  const askbar = h('div.wt-askbar');
  const root = h('div#wt.wt.hidden', { tabindex: '-1', role: 'region', 'aria-label': 'Watch Together', onkeydown: keys }, head, askbar, h('div.wt-body', main, side));
  document.body.append(root);
  // mini player arrastável pelo cabeçalho (não cobre o que você quer ver); a posição fica guardada neste aparelho
  head.addEventListener('pointerdown', (e) => {
    if (!root.classList.contains('mini') || e.target.closest('button')) return;
    const r = root.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    head.setPointerCapture(e.pointerId); root.classList.add('dragging');
    const move = (ev) => { const x = Math.max(4, Math.min(innerWidth - r.width - 4, ev.clientX - dx)), y = Math.max(4, Math.min(innerHeight - r.height - 4, ev.clientY - dy)); W.miniPos = { right: innerWidth - x - r.width, bottom: innerHeight - y - r.height }; applyMiniPos(); };
    const up = () => { head.removeEventListener('pointermove', move); root.classList.remove('dragging'); store.set('miniPos', W.miniPos); };
    head.addEventListener('pointermove', move); head.addEventListener('pointerup', up, { once: true });
  });
  ui = { root, head, askbar, playerHost, catcher, overlay, stagebox, controls, side, people, search, main };
  return ui;
}
function keys(e) {
  if (e.target.closest('input, textarea, [contenteditable]')) return;
  if (e.key === ' ' || e.key === 'k') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); seekTo((W.player?.time() || 0) - 5); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); seekTo((W.player?.time() || 0) + 5); }
  else if ((e.key === 'N' || e.key === 'n') && e.shiftKey) { e.preventDefault(); skipNow(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); setVol(Math.min(100, (W.muted ? 0 : W.vol) + 5), false); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); const v = Math.max(0, (W.muted ? 0 : W.vol) - 5); setVol(v, v === 0); }
  else if (e.key === 'm') setVol(W.vol, !W.muted);
  else if (e.key === 'c') setCc(!W.cc);
  else if (e.key === 'f') fullscreen();
  else if (e.key === 'Escape' && !document.fullscreenElement) minimizeWatch();
}
function fullscreen() { if (!ui) return; if (document.fullscreenElement) document.exitFullscreen?.(); else ui.main.requestFullscreen?.().catch(() => { }); }
// tela cheia: o vídeo ocupa o monitor inteiro e os controles ficam por cima, sumindo com o mouse parado (antes a
// barra ficava embaixo do vídeo e "roubava" um pedaço da tela, como acontecia com os clipes)
let fsIdleT = 0;
function fsWake() {
  if (!ui || document.fullscreenElement !== ui.main) return;
  ui.main.classList.remove('fsidle'); clearTimeout(fsIdleT);
  fsIdleT = setTimeout(() => { if (!holding && !ui.controls.matches(':hover')) ui.main.classList.add('fsidle'); else fsWake(); }, 2500);
}
if (typeof document !== 'undefined') document.addEventListener('fullscreenchange', () => { if (!ui) return; if (document.fullscreenElement === ui.main) fsWake(); else { clearTimeout(fsIdleT); ui.main.classList.remove('fsidle'); } });

// posição da camada: cobre o palco da chamada (menos a barra) ou vira mini player
let lastRect = '';
export function place() {
  if (!W.open || !W.joined) { if (ui) { ui.root.classList.add('hidden'); } document.querySelector('#stage.wt-cover')?.classList.remove('wt-cover'); lastRect = ''; return; }
  build();
  const stage = document.getElementById('stage'), voice = ctx.voice();
  const onCall = stage && voice?.channelId === W.cid && stage.getClientRects().length && stage.offsetWidth > 300;
  const mini = W.mini || !onCall;
  if (ui.root.classList.contains('hidden') || ui.root.classList.contains('mini') !== mini) ccRecheck(); // mudou de tamanho: o YouTube costuma religar a legenda
  ui.root.classList.remove('hidden'); ui.root.classList.toggle('mini', mini);
  stage?.classList.toggle('wt-cover', !mini && !!onCall);
  if (mini) { if (lastRect !== 'mini') { lastRect = 'mini'; Object.assign(ui.root.style, { left: '', top: '', width: '', height: '' }); applyMiniPos(); } return; }
  ui.root.style.right = ui.root.style.bottom = '';
  // topo da barra pela posição no layout (offsetTop), não pelo retângulo na tela: o retângulo inclui o deslocamento da
  // animação de esconder a barra, e o player crescia por cima dela enquanto ela estava escondida
  const r = stage.getBoundingClientRect(), bar = stage.querySelector(':scope > .bar');
  const hgt = Math.max(240, (bar && bar.offsetHeight ? bar.offsetTop : r.height) - 4);
  const key = [r.left, r.top, r.width, hgt].map(Math.round).join(',');
  if (key === lastRect) return; lastRect = key;
  Object.assign(ui.root.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: hgt + 'px' });
  ui.root.classList.toggle('narrow', r.width < 1000); ui.root.classList.toggle('stack', r.width < 760); // layout pela largura real (o chat da sala pode estar aberto ao lado)
}
function applyMiniPos() {
  let p = W.miniPos || store.get('miniPos', null); if (!ui) return;
  // sem posição escolhida: no canto, mas acima da barra da chamada (antes cobria o "Sair da chamada")
  if (!p) {
    const st = document.getElementById('stage'), bar = st?.querySelector(':scope > .bar'); // posição de layout (a barra pode estar escondida/deslocada)
    ui.root.style.right = ui.root.style.bottom = '';
    if (bar?.offsetHeight && st.getClientRects().length) ui.root.style.bottom = Math.max(16, innerHeight - (st.getBoundingClientRect().top + bar.offsetTop) + 8) + 'px';
    return;
  }
  W.miniPos = p; ui.root.style.right = Math.max(4, Math.min(innerWidth - 120, p.right)) + 'px'; ui.root.style.bottom = Math.max(4, Math.min(innerHeight - 80, p.bottom)) + 'px'; }
function ccRecheck() { if (!W.cc) setTimeout(() => W.player?.captionsOff?.(), 50); }
if (typeof document !== 'undefined') { document.addEventListener('visibilitychange', () => { if (!document.hidden) ccRecheck(); }); window.addEventListener('focus', ccRecheck); }
export const placeWatch = () => { if (W.open) place(); };

export function paint() { if (!W.joined) return place(); build(); paintHead(); paintAsk(); paintControls(); paintSide(); paintOverlay(); place(); }

const svcDot = (id) => h('span.wt-svc', { style: { '--svc': SERVICES[id]?.color || '#888' } }, SERVICES[id]?.name || id);
const thumbOf = (it, cls = '.wt-th') => it.thumb ? h('img' + cls, { src: it.thumb, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' }) : h('div' + cls + '.ph', { style: { '--svc': SERVICES[it.service]?.color } }, h('b', (SERVICES[it.service]?.name || '?')[0]));

// quem controla: o anfitrião escolhe ali mesmo no topo ("Só eu" / "Todos"); os outros veem quem controla
function ctlSwitch() {
  const s = W.sess, sharing = s.mode === 'sharing';
  if (isHost()) {
    const opt = (mode, label, tip) => h('button' + (s.mode === mode ? '.on' : ''), { role: 'radio', 'aria-checked': s.mode === mode ? 'true' : 'false', title: tip, onclick: () => setMode(mode) }, label);
    return h('div.wt-ctlsw', { role: 'radiogroup', 'aria-label': 'Quem controla o vídeo' },
      h('span.wt-ctlsw-l', 'Quem controla'),
      opt('hosting', 'Só eu', 'Só você (e quem você liberar em Pessoas) dá play, pausa, muda a posição e organiza a fila'),
      opt('sharing', 'Todos', 'Todo mundo que está assistindo controla o vídeo e a fila'));
  }
  const mine = canCtl();
  return h('div.wt-ctlinfo', { title: sharing ? 'Todo mundo que está assistindo controla o vídeo e a fila' : mine ? `${nm(s.host)} liberou o controle para você` : `Só ${nm(s.host)} controla o vídeo` },
    icon(sharing || mine ? 'users' : 'lock', 14), h('span', sharing ? 'Todos controlam' : mine ? 'Você pode controlar' : `${nm(s.host)} controla`));
}
export function paintHead() {
  const s = W.sess, host = s.host; setLiveKey((ctx.streams() || []).join(','));
  ui.head.replaceChildren(
    h('div.wt-brand', h('span.wt-logo', icon('tv', 18)), h('div', h('b', 'Watch Together'), h('small', s.current ? s.current.title : 'Nada tocando'))),
    h('div.wt-hsp'),
    liveBtn(),
    h('div.wt-hostchip', { title: `${nm(host)} é o anfitrião` }, avatar(user(host), 20, { status: false }), h('span', nm(host)), icon('crown', 12)),
    ctlSwitch(),
    h('span.wt-hsep'),
    h('button.wt-hbtn', { title: 'Convidar amigos para assistir', onclick: (e) => invitePicker(e.currentTarget) }, icon('invite', 18), h('span.wt-hl', 'Convidar')),
    h('button.wt-hbtn.wt-minbtn', { title: 'Minimizar (Esc): continua tocando e você continua na chamada', 'aria-label': 'Minimizar', onclick: minimizeWatch }, icon('shrink', 18)),
    h('button.wt-hbtn.wt-expbtn', { title: 'Abrir o Watch Together (volta para a chamada)', 'aria-label': 'Expandir', onclick: () => { const v = ctx.voice(), ch = ctx.channelById(W.cid); if (ch && v?.channelId === W.cid && !document.getElementById('stage')) ctx.goCall?.(ch); openWatch(); } }, icon('expand', 18)),
    h('button.wt-hbtn.wt-leave', { title: 'Sair do Watch Together', 'aria-label': 'Sair do Watch Together', onclick: (e) => isHost() ? menu(e, [{ label: 'Sair (outra pessoa vira anfitrião)', icon: 'logout', fn: leaveWatch }, { label: 'Encerrar para todos', icon: 'x', danger: true, fn: () => act('end') }]) : leaveWatch() }, icon('x', 18)));
}
// pedidos de controle (só o anfitrião vê): uma faixa discreta embaixo do topo, com Liberar / Agora não
export function paintAsk() {
  if (!ui) return;
  const list = isHost() && W.sess?.mode === 'hosting' ? (W.asks || []) : [];
  ui.askbar.replaceChildren(...list.slice(0, 3).map(uid => h('div.wt-ask', avatar(user(uid), 20, { status: false }), h('span', h('b', nm(uid)), ' pediu para controlar o vídeo'),
    h('button.btn.sm', { onclick: () => grant(uid, true) }, 'Liberar'),
    h('button.btn.sm.grey', { onclick: () => { W.asks = W.asks.filter(u => u !== uid); paintAsk(); } }, 'Agora não'),
    list.length === 1 && h('button.wt-asklink', { onclick: () => setMode('sharing') }, 'Liberar para todos'))));
}
export let bar = null, holding = false, pendingCtl = false;
// arrastando a barra do vídeo ou o volume: nada redesenha os controles (redesenhar destruía o controle no meio do
// arraste, e o volume "fechava" sozinho); o que ficou pendente é aplicado ao soltar
if (typeof window !== 'undefined') window.addEventListener('pointerup', () => { if (!holding) return; setTimeout(() => { holding = false; ui?.controls.classList.remove('voldrag'); if (pendingCtl) { pendingCtl = false; paintControls(); } }, 0); }, true);
export function paintControls() {
  if (!ui || !W.sess) return;
  if (holding) { pendingCtl = true; return; }
  const s = W.sess, it = s.current, ctl = canCtl(), playing = s.pb.status === 'playing';
  const dis = !it || !ctl, live = liveNow();
  const title = ctl ? '' : ` (só ${nm(s.host)} controla)`;
  const hold = () => { holding = true; };
  bar = h('input.wt-seek', { type: 'range', min: 0, max: 1000, step: 1, value: live ? 1000 : 0, disabled: dis || live, 'aria-label': 'Posição do vídeo', onpointerdown: hold,
    oninput: () => { bar.dragging = true; paintTime(); }, onchange: () => { bar.dragging = false; const d = it?.duration || W.player?.duration() || 0; if (d) seekTo(+bar.value / 1000 * d); } });
  if (live) bar.style.setProperty('--p', '100%'); // live: a barra fica cheia (borda ao vivo)
  // volume: ícone do alto-falante + controle curto que abre ao passar o mouse (só para você), separado da barra do vídeo
  const vol = h('input.wt-vol', { type: 'range', min: 0, max: 100, value: W.muted ? 0 : W.vol, 'aria-label': 'Volume (só para você)', onpointerdown: () => { hold(); ui.controls.classList.add('voldrag'); }, oninput: (e) => { e.target.style.setProperty('--p', e.target.value + '%'); setVol(+e.target.value, +e.target.value === 0); } });
  vol.style.setProperty('--p', (W.muted ? 0 : W.vol) + '%');
  const volIco = W.muted || !W.vol ? 'volmute' : W.vol < 50 ? 'vollow' : 'vol';
  ui.controls.replaceChildren(
    h('div.wt-seekrow', bar),
    h('div.wt-btnrow',
      h('button.wt-cb.wt-prev', { title: 'Anterior' + title, 'aria-label': 'Anterior', disabled: dis, onclick: () => act('prev') }, icon('skip', 18)),
      h('button.wt-cb.wt-pp', { title: (playing ? 'Pausar (espaço)' : 'Reproduzir (espaço)') + title, 'aria-label': playing ? 'Pausar' : 'Reproduzir', disabled: !it, onclick: togglePlay }, icon(playing ? 'pause' : 'play', 22)),
      skipBtn(it, ctl),
      h('div.wt-volbox', { title: 'Volume só para você (ou role o mouse em cima do vídeo)', onwheel: volWheel },
        h('button.wt-cb', { title: W.muted ? 'Ativar som (m)' : 'Silenciar (m)', 'aria-label': W.muted ? 'Ativar som' : 'Silenciar', onclick: () => setVol(W.vol || 60, !W.muted) }, icon(volIco, 18)),
        h('div.wt-volslide', vol)),
      live ? h('span.wt-clock', h('span.wt-livedot', 'AO VIVO'), ' ', h('button.wt-hbtn.wt-golive.hidden', { title: 'Voltar para a borda ao vivo (só para você)', onclick: goLive }, 'Voltar ao vivo'))
        : h('span.wt-clock', h('span.wt-time', '0:00'), h('span.wt-dur', ' / ' + (it?.duration ? fmtTime(it.duration) : '--:--'))),
      h('div.wt-sp'),
      h('span.wt-sync'),
      it?.service === 'youtube' && h('button.wt-cb.wt-ccbtn' + (W.cc ? '.on' : ''), { title: W.cc ? 'Desativar legendas (c) — só para você' : 'Ativar legendas (c) — só para você', 'aria-label': 'Legendas', 'aria-pressed': W.cc ? 'true' : 'false', onclick: () => setCc(!W.cc) }, h('span.wt-cc', 'CC')),
      it && !ctl && h('button.wt-askbtn', { title: `Só ${nm(s.host)} controla o vídeo agora. Peça para controlar também.`, onclick: askControl }, icon('lock', 14), h('span', 'Pedir controle')),
      h('button.wt-cb', { title: 'Ressincronizar com a sala', 'aria-label': 'Ressincronizar', onclick: resync }, icon('refresh', 16)),
      h('button.wt-cb', { title: 'Tela cheia (f)', 'aria-label': 'Tela cheia', onclick: fullscreen }, icon('expand', 16))));
  paintTime(); paintSyncBadge();
}
// pular: botão com texto e o título do próximo à vista (antes era só um ícone igual ao "Anterior", sem dizer o que
// vinha). Quem não controla também pode clicar: aparece o aviso com "Pedir controle" em vez de um botão morto
function skipBtn(it, ctl) {
  const next = W.sess?.queue?.[0];
  const tip = !it ? 'Nada tocando' : next ? `Pular para: ${next.title} (Shift+N)` : 'Pular (a fila está vazia: o vídeo termina) (Shift+N)';
  return h('button.wt-skipbtn', { title: tip + (ctl ? '' : ` — só ${nm(W.sess.host)} controla`), 'aria-label': 'Pular para o próximo', disabled: !it, onclick: skipNow },
    icon('skip', 18), h('span.wt-skipl', next ? 'Próximo' : 'Pular'), next && h('span.wt-skipt', next.title));
}
let skipping = 0;
async function skipNow() {
  const it = W.sess?.current; if (!it) return;
  if (!canCtl()) return lockedHint();
  if (performance.now() - skipping < 800) return; // clique duplo não pula dois vídeos
  skipping = performance.now();
  const next = W.sess.queue?.[0];
  const r = await act('skip', { item_id: it.id });
  if (r && !r.stale) toast(next ? `Pulando para: ${next.title}` : 'Vídeo pulado (a fila acabou)');
}
// volume pela rodinha do mouse em cima do vídeo (ou do alto-falante): 5% por passo, com o valor aparecendo no vídeo
function volWheel(e) {
  if (!W.sess?.current || e.ctrlKey) return; // Ctrl+rodinha continua sendo zoom
  e.preventDefault();
  const step = (e.deltaY < 0 ? 5 : e.deltaY > 0 ? -5 : 0) * (e.shiftKey ? 2 : 1); if (!step) return;
  const cur = W.muted ? 0 : W.vol, v = Math.max(0, Math.min(100, Math.round((cur + step) / 5) * 5));
  setVol(v, v === 0);
  if (!ui) return;
  let osd = ui.stagebox.querySelector('.wt-volosd');
  if (!osd) { osd = h('div.wt-volosd'); ui.stagebox.append(osd); }
  osd.replaceChildren(icon(v === 0 ? 'volmute' : v < 50 ? 'vollow' : 'vol', 20), h('span', v + '%'), h('i', h('b', { style: { width: v + '%' } })));
  osd.classList.add('on'); clearTimeout(osd.t); osd.t = setTimeout(() => osd.classList.remove('on'), 900);
}
export function paintTime() {
  if (!ui || !W.sess?.current || ui.root.classList.contains('hidden')) return;
  const it = W.sess.current, p = W.player, d = it.duration || p?.duration() || 0;
  if (liveNow()) { // live: sem relógio nem duração; "Voltar ao vivo" só para quem ficou para trás
    const gl = ui.controls.querySelector('.wt-golive'); if (!gl) return paintControls();
    gl.classList.toggle('hidden', !(p?.behindLive?.() > BEHIND_LIVE)); return;
  }
  let pos = external(it) && !p?.controllable ? expectedPos(W.sess.pb, W.clock.now(), d) : p?.time() || 0;
  // logo depois de clicar na barra o player ainda diz a posição antiga por um instante (o YouTube demora a pular)
  const sk = W.seekShow; if (sk) { if (performance.now() > sk.until || Math.abs(pos - sk.pos) < 1) W.seekShow = null; else pos = sk.pos; }
  // só escreve o que mudou: cada escrita repinta por cima do vídeo (no app desktop isso já causou piscadas)
  const put = (el, txt) => { if (el && el.textContent !== txt) el.textContent = txt; };
  put(ui.controls.querySelector('.wt-time'), fmtTime(bar?.dragging && d ? +bar.value / 1000 * d : pos));
  if (bar && !bar.dragging && d) { const v = Math.round(pos / d * 1000); if (+bar.value !== v) bar.value = v; }
  if (bar) { const pc = (bar.value / 10) + '%'; if (bar.style.getPropertyValue('--p') !== pc) bar.style.setProperty('--p', pc); }
  if (d) put(ui.controls.querySelector('.wt-dur'), ' / ' + fmtTime(d));
  const cd = ui.overlay.querySelector('.wt-count b'); if (cd) { const left = Math.ceil((W.sess.pb.at - W.clock.now()) / 1000); if (left <= 0) paintOverlay(); else cd.textContent = left; }
  const vc = ui.overlay.querySelector('.wt-vclock'); if (vc) vc.textContent = fmtTime(expectedPos(W.sess.pb, W.clock.now(), d));
  if (W.bufSince && performance.now() - W.bufSince > 8000 && !ui.overlay.querySelector('.wt-slow')) paintOverlay();
  if (!W.bufSince && ui.overlay.querySelector('.wt-slow')) paintOverlay();
}
export function paintSyncBadge() {
  const el = ui?.controls.querySelector('.wt-sync'); if (!el || !W.sess) return;
  const it = W.sess.current;
  if (!it) return el.replaceChildren();
  if (external(it) && !W.player?.controllable) { el.className = 'wt-sync ext'; el.replaceChildren(icon('users', 12), h('span', LEVELS[levelOf(it)].label)); el.title = LEVELS[levelOf(it)].desc; return; }
  const p = W.player, buf = p?.buffering(), d = W.drift;
  const st = W.error ? 'err' : buf ? 'buf' : Math.abs(d) <= .15 ? 'ok' : 'off';
  el.className = 'wt-sync ' + st;
  el.title = st === 'ok' ? `Sincronizado com a sala (diferença ${(d * 1000).toFixed(0)} ms)` : st === 'off' ? `Fora de sincronia por ${(Math.abs(d) * 1000).toFixed(0)} ms — ${W.rate !== 1 ? 'ajustando a velocidade' : 'corrigindo'}` : st === 'buf' ? 'Carregando o vídeo' : 'Erro no player';
  el.replaceChildren(h('i'), h('span', st === 'ok' ? 'Sincronizado' : st === 'off' ? (d > 0 ? '+' : '−') + (Math.abs(d) < 1 ? (Math.abs(d) * 1000).toFixed(0) + ' ms' : Math.abs(d).toFixed(1) + ' s') : st === 'buf' ? 'Carregando…' : 'Erro'));
}

export function paintOverlay() {
  if (!ui || !W.sess) return;
  const s = W.sess, it = s.current, ov = ui.overlay, now = W.clock.now();
  const items = [];
  ui.stagebox.classList.toggle('ext', external(it) && !W.player?.controllable);
  ui.stagebox.classList.toggle('err', !!(it && W.error));
  ui.catcher.classList.toggle('off', !it || (external(it) && !W.player?.controllable));
  if (!it) {
    const goAdd = (id) => { if (id) W.svc = id; W.tab = 'search'; W.results = null; paintSide(); ui.search.focus(); };
    items.push(h('div.wt-empty',
      h('div.wt-empty-ic', icon('tv', 32)),
      h('h2', s.history.length ? 'A fila acabou' : 'O que vamos assistir?'),
      h('p', s.history.length ? 'Adicione mais vídeos para continuar assistindo juntos.' : 'Busque no YouTube ou cole um link. Os vídeos tocam em ordem, no mesmo ponto para todo mundo.'),
      h('div.wt-acts', h('button.btn', { onclick: () => goAdd('youtube') }, icon('search', 16), 'Buscar no YouTube'), h('button.btn.grey', { onclick: () => goAdd() }, icon('link', 16), 'Colar um link')),
      h('div.wt-svcline', 'Também funciona com ', SERVICE_IDS.filter(id => SERVICES[id].level === 'assisted').map((id, i, a) => [h('button', { onclick: () => goAdd(id) }, SERVICES[id].name), i < a.length - 2 ? ', ' : i === a.length - 2 ? ' e ' : '']).flat())));
  } else if (W.error) {
    const e = ERRORS[W.error] || ERRORS.html5, svc = SERVICES[it.service];
    const btn = { open: () => h('button.btn', { onclick: () => window.open(svc.openUrl(it, W.player?.time?.() || 0), '_blank', 'noopener') }, icon('external', 14), 'Abrir ' + svc.on),
      skip: () => canCtl() ? h('button.btn.grey', { onclick: () => act('skip', { item_id: it.id }) }, icon('skip', 14), 'Pular para o próximo') : h('span.wt-hintline', `${nm(s.host)} pode pular este vídeo`),
      retry: () => h('button.btn.grey', { onclick: resync }, icon('refresh', 14), 'Tentar de novo'),
      resume: () => h('button.btn', { onclick: () => { W.error = null; W.player?.setMuted(W.muted); W.player?.play(); paintOverlay(); } }, icon('play', 14), 'Assistir'),
      login: () => h('button.btn', { onclick: () => ctx.serviceLogin ? ctx.serviceLogin(it.service) : window.open(svc.login, '_blank', 'noopener') }, 'Entrar na conta') };
    items.push(h('div.wt-err', h('div.wt-err-ic', icon('warn', 28)), h('b', e.title), h('p', e.text), h('div.wt-acts', e.actions.map(a => btn[a]?.()).filter(Boolean)),
      h('small', 'Os outros participantes continuam assistindo. Você volta a acompanhar no próximo vídeo.')));
  } else if (external(it) && !W.player?.controllable) {
    items.push(externalPanel(it));
  } else if (external(it)) { // controles sincronizados: o vídeo toca na janela do serviço, comandado pela sala
    const svc = SERVICES[it.service];
    items.push(h('div.wt-ext.ctl', { style: { '--svc': svc.color } }, h('div.wt-ext-top', svcDot(it.service), h('span.wt-lvl', { title: LEVELS.controls.desc }, LEVELS.controls.label + ' · experimental')),
      h('h2', it.title), h('p.wt-ext-why', `O vídeo está tocando na janela ${svc.on.replace(/^n[oa] /, 'd' + (svc.on.startsWith('na') ? 'a ' : 'o '))} com a sua conta. Play, pause e posição da sala são aplicados nela.`),
      h('div.wt-acts', h('button.btn', { onclick: () => desk.watchCmd(it.service, { t: 'show' }) }, icon('tv', 14), 'Mostrar a janela'))));
  } else {
    if (!W.ready) items.push(h('div.wt-loading', it.thumb && h('img', { src: it.thumb, alt: '', referrerPolicy: 'no-referrer' }), h('div.wt-spin'), h('span', 'Carregando o vídeo…')));
    else if (waitingStart(s.pb, now) && s.pb.at - now > 300) items.push(h('div.wt-count.soft', h('span', 'Começando juntos'), h('b', Math.ceil((s.pb.at - now) / 1000))));
    if (W.autoplayBlocked) items.push(h('button.wt-unmute', { onclick: () => { W.autoplayBlocked = false; setVol(W.vol || 60, false); W.player?.play(); paintOverlay(); } }, icon('volmute', 18), 'O navegador começou sem som. Clique para ativar o som'));
    if (W.bufSince && performance.now() - W.bufSince > 8000) items.push(h('div.wt-slow', icon('wifi', 16), h('span', 'Sua conexão está lenta: o vídeo está demorando para carregar. Você continua na sala e volta a acompanhar sozinho.'), h('button', { onclick: resync }, 'Ressincronizar')));
    if (s.pb.status === 'paused' && W.ready) items.push(h('div.wt-paused', icon('pause', 18), h('span', s.pb.by ? `Pausado por ${nm(s.pb.by)}` : 'Pausado')));
  }
  ov.replaceChildren(...items);
}
// sincronização assistida: cada um abre na própria conta; o Resenha mostra a posição combinada e conta para o play
function externalPanel(it) {
  const s = W.sess, svc = SERVICES[it.service], lvl = levelOf(it), now = W.clock.now(), pb = s.pb;
  const counting = pb.status === 'playing' && pb.at > now;
  const deskWin = desk && svc.desktopWindow, br = deskWin ? bridgeFor(it.service) : null;
  const myPos = h('input.wt-mypos', { placeholder: 'mm:ss', 'aria-label': 'Em que ponto você está', value: W.myPos != null ? fmtTime(W.myPos) : '', onchange: (e) => { const t = parseTime(e.target.value); W.myPos = t; report(true); } });
  return h('div.wt-ext', { style: { '--svc': svc.color } },
    h('div.wt-ext-top', svcDot(it.service), h('span.wt-lvl', { title: LEVELS[lvl].desc }, LEVELS[lvl].label)),
    h('h2', it.title),
    h('p.wt-ext-why', 'Este serviço protege o vídeo (DRM) e não permite que ele toque dentro de outro app nem seja transmitido. Cada participante assiste na própria conta; o Resenha combina o momento e a posição.'),
    h('div.wt-acts',
      deskWin && h('button.btn', { onclick: () => openServiceWindow(it) }, icon('tv', 14), `Abrir ${svc.on} (janela do app)`),
      h('button.btn' + (deskWin ? '.grey' : ''), { onclick: () => window.open(svc.openUrl(it), '_blank', 'noopener') }, icon('external', 14), deskWin ? 'Abrir no navegador' : `Abrir ${svc.on}`),
      h('button.btn.grey', { onclick: () => window.open(svc.login, '_blank', 'noopener') }, 'Entrar na conta')),
    br?.open && h('div.wt-bridge' + (br.widevine === false || br.err ? '.bad' : ''), icon(br.widevine === false ? 'warn' : 'tv', 14),
      h('span', br.widevine === false ? 'A janela abriu, mas este app não tem o módulo Widevine (DRM) que o serviço exige: o vídeo não vai tocar nela. Use "Abrir no navegador" — a sincronização assistida continua aqui.'
        : br.login ? 'Entre na sua conta na janela do serviço. O login fica guardado só nela.'
        : br.err ? (ERRORS[br.err]?.title || 'Erro no player do serviço')
        : br.last?.video ? 'Vídeo encontrado na janela: os controles da sala vão comandá-lo.' : 'Janela aberta. Escolha o título/episódio nela.')),
    counting ? h('div.wt-count', h('span', 'Dê play em'), h('b', Math.ceil((pb.at - now) / 1000)))
      : h('div.wt-vbox', h('small', pb.status === 'playing' ? 'Tocando — posição combinada' : 'Pausado na posição combinada'), h('b.wt-vclock', fmtTime(expectedPos(pb, now, it.duration))), pb.status === 'playing' ? h('span.wt-go', 'Dê play agora ' + svc.on) : h('span', canCtl() ? 'Quando todos estiverem prontos, aperte play aqui: todos recebem a contagem.' : `${nm(s.host)} vai dar o play com contagem para todos.`)),
    h('div.wt-me',
      h('button.wt-ready' + (W.ready_ext ? '.on' : ''), { onclick: () => { W.ready_ext = !W.ready_ext; report(true); paintOverlay(); } }, icon('check', 14), W.ready_ext ? 'Estou pronto' : 'Marcar como pronto'),
      h('label', 'Estou em', myPos),
      h('small', 'Opcional: ajuda a turma a ver quem está atrasado.')));
}

export function paintSide() {
  if (!ui || !W.sess) return;
  const s = W.sess, nq = s.queue.length + (s.current ? 1 : 0), online = s.members.filter(m => m.online).length;
  // redesenhar não pode tirar o foco de quem está digitando na busca (alguém entra, a fila muda…): guardar ANTES de
  // montar o painel, que já move o campo de lugar
  const focused = document.activeElement === ui.search, a = ui.search.selectionStart, b = ui.search.selectionEnd, scroll = ui.side.querySelector('.wt-pane')?.scrollTop || 0;
  const tab = (id, label, n) => h('button.wt-tab' + (W.tab === id ? '.on' : ''), { role: 'tab', 'aria-selected': W.tab === id ? 'true' : 'false', onclick: () => { W.tab = id; paintSide(); if (id === 'search') { ui.search.focus(); if (!W.results && !W.suggest) loadSuggest(); } } }, label, n ? h('span.wt-n', n) : null);
  const body = W.tab === 'search' ? searchPane() : W.tab === 'people' ? (paintPeople(), ui.people) : queuePane();
  ui.side.replaceChildren(h('div.wt-tabs', { role: 'tablist' }, tab('queue', 'Fila', nq), tab('search', 'Adicionar'), tab('people', 'Pessoas', online)), h('div.wt-pane', body));
  ui.side.querySelector('.wt-pane').scrollTop = scroll;
  if (focused && ui.search.isConnected) { ui.search.focus({ preventScroll: true }); try { ui.search.setSelectionRange(a, b); } catch { } }
}
async function loadSuggest() { const r = await watchCmd('suggest').catch(() => null); W.suggest = r?.results || []; if (W.tab === 'search') paintSide(); }
function queuePane() {
  const s = W.sess, ctl = canCtl(), out = [];
  if (s.current) out.push(h('div.wt-now', thumbOf(s.current), h('div.wt-meta', h('small', s.pb.status === 'playing' ? 'Tocando agora' : s.pb.status === 'paused' ? 'Pausado' : 'Atual'), h('b', s.current.title), h('span', svcDot(s.current.service), s.current.channel && ' · ' + s.current.channel), byLine(s.current)),
    (ctl || s.current.by === me()) && h('button.wt-ib', { title: 'Remover e tocar o próximo', 'aria-label': 'Remover o vídeo atual', onclick: () => act('remove', { id: s.current.id }) }, icon('trash', 16))));
  if (!s.queue.length) out.push(h('div.wt-qempty', s.current ? 'Nada na fila depois deste.' : 'A fila está vazia.', h('button.btn.sm', { onclick: () => { W.tab = 'search'; paintSide(); ui.search.focus(); } }, icon('plus', 14), 'Adicionar vídeos')));
  let drag = null;
  s.queue.forEach((it, i) => {
    const mineOrCtl = ctl || it.by === me();
    const row = h('div.wt-qi', { draggable: ctl ? 'true' : 'false', 'data-id': it.id,
      ondragstart: (e) => { drag = it.id; e.dataTransfer.effectAllowed = 'move'; row.classList.add('drag'); },
      ondragend: () => row.classList.remove('drag'),
      ondragover: (e) => { if (drag && drag !== it.id) { e.preventDefault(); row.classList.add('over'); } },
      ondragleave: () => row.classList.remove('over'),
      ondrop: (e) => { e.preventDefault(); row.classList.remove('over'); if (drag && drag !== it.id) act('move', { id: drag, to: i }); drag = null; } },
      h('span.wt-qn', ctl ? icon('more', 14) : String(i + 1)), thumbOf(it, '.wt-qth'),
      h('div.wt-meta', h('b', { title: it.title }, it.title), h('span', svcDot(it.service), it.duration ? ' · ' + fmtTime(it.duration) : ''), byLine(it)),
      h('div.wt-qa',
        ctl && h('button.wt-ib', { title: 'Tocar agora', 'aria-label': 'Tocar agora', onclick: () => act('play_item', { id: it.id }) }, icon('play', 14)),
        mineOrCtl && h('button.wt-ib', { title: 'Remover da fila', 'aria-label': 'Remover da fila', onclick: () => act('remove', { id: it.id }) }, icon('trash', 14))));
    out.push(row);
  });
  if (s.queue.length && !ctl) out.push(h('div.wt-note', icon('lock', 12), `Você pode adicionar e remover os seus vídeos. ${nm(s.host)} organiza a fila.`));
  return h('div.wt-queue', out);
}
const byLine = (it) => h('span.wt-by', avatar(user(it.by), 14, { status: false }), 'adicionado por ' + (it.by === me() ? 'você' : nm(it.by)));
function searchPane() {
  const svc = SERVICES[W.svc];
  ui.search.placeholder = svc.hint;
  const out = [h('div.wt-svcs', { role: 'radiogroup', 'aria-label': 'Serviço' }, SERVICE_IDS.map(id => h('button.wt-svcchip' + (W.svc === id ? '.on' : ''), { role: 'radio', 'aria-checked': W.svc === id ? 'true' : 'false', style: { '--svc': SERVICES[id].color }, title: LEVELS[SERVICES[id].level].desc, onclick: () => { W.svc = id; W.results = null; paintSide(); ui.search.focus(); } }, h('i'), SERVICES[id].name))),
    h('div.wt-level', h('b', LEVELS[svc.level].label), h('span', LEVELS[svc.level].desc)),
    h('div.wt-sbox', icon(svc.search ? 'search' : 'link', 16), ui.search, h('button.btn.sm', { onclick: () => doSearch(ui.search.value) }, svc.search ? 'Buscar' : 'Adicionar'))];
  if (svc.level === 'assisted') out.push(h('div.wt-note', icon('warn', 12), `${svc.name}: cada participante precisa da própria assinatura. Nada é transmitido de uma pessoa para outra.`));
  if (W.searching) out.push(h('div.wt-spinrow', h('div.wt-spin'), 'Buscando…'));
  const list = W.results || (svc.search ? W.suggest : null);
  if (list) {
    if (!W.results && list.length) out.push(h('div.wt-sub', 'Assistidos recentemente neste servidor'));
    if (W.results && !list.length) out.push(h('div.wt-qempty', 'Nada encontrado.'));
    for (const r of list) out.push(h('div.wt-res', thumbOf(r, '.wt-rth'), h('div.wt-meta', h('b', { title: r.title }, r.title), h('span', [r.channel, r.duration ? fmtTime(r.duration) : ''].filter(Boolean).join(' · '))),
      h('button.wt-add', { title: 'Adicionar à fila', 'aria-label': 'Adicionar à fila: ' + r.title, onclick: () => addItem(r) }, icon('plus', 18))));
  }
  return h('div.wt-search-pane', out);
}
export function paintPeople() {
  if (!ui || !W.sess) return;
  const s = W.sess, voice = ctx.voice(), now = W.clock.now();
  const rows = [...s.members].sort((a, b) => (b.online - a.online) || (a.joined_at - b.joined_at)).map(m => {
    const rep = W.reports[m.id], st = !m.online ? 'offline' : s.current?.live && rep && !rep.error && !rep.buffering && rep.state === (s.pb.status === 'playing' ? 'playing' : 'paused') ? 'ok' : syncState(rep && { ...rep, at: rep.at }, s.pb, now, s.current?.duration || 0); // live: basta tocar/pausar junto
    const label = { ok: 'Sincronizado', ahead: 'Adiantado', behind: 'Atrasado', buffering: 'Carregando', error: rep?.error ? (ERRORS[rep.error]?.title || 'Erro') : 'Erro', offline: 'Reconectando…', external: 'Assistindo fora', ready: 'Pronto', unknown: 'Entrando…' }[st] || st;
    const extra = (rep?.external && rep.pos ? ' · ' + fmtTime(rep.pos) : '') + (m.online && rep?.q && QUALITY_LABEL[rep.q] ? ' · ' + QUALITY_LABEL[rep.q] + (rep.qd ? ' (reduzida)' : '') : '');
    const other = isHost() && m.id !== me();
    const hostMenu = other && m.online ? (e) => menu(e, [{ label: 'Passar o anfitrião', icon: 'crown', fn: () => act('host', { uid: m.id }) }]) : null;
    const lets = s.controllers.includes(m.id);
    // anfitrião no "Só eu": a chave à vista em cada pessoa libera (ou tira) o controle só dela
    const sw = other && s.mode === 'hosting' && h('button.wt-sw' + (lets ? '.on' : ''), { role: 'switch', 'aria-checked': lets ? 'true' : 'false', title: lets ? `${nm(m.id)} pode controlar o vídeo. Clique para tirar` : `Deixar ${nm(m.id)} controlar o vídeo`, 'aria-label': 'Pode controlar: ' + nm(m.id), onclick: () => grant(m.id, !lets) }, h('i'));
    return h('div.wt-person' + (voice?.speaking?.has(m.id) ? '.speaking' : '') + (m.online ? '' : '.off'), { 'data-uid': m.id, oncontextmenu: hostMenu },
      avatar(user(m.id), 32, { status: false }),
      h('div.wt-meta', h('b', nm(m.id), m.id === s.host && h('span.wt-crown', { title: 'Anfitrião' }, icon('crown', 12))), h('span.wt-st.' + st, h('i'), (m.id === s.host ? 'Anfitrião · ' : lets ? 'Controla · ' : '') + label + extra)),
      sw, hostMenu && h('button.wt-ib', { title: 'Opções', 'aria-label': 'Opções de ' + nm(m.id), onclick: hostMenu }, icon('more', 14)));
  });
  const head = isHost()
    ? h('div.wt-pphead', h('div', h('b', 'Quem controla o vídeo'), h('small', s.mode === 'sharing' ? 'Todos podem dar play, pausar, pular e organizar a fila.' : 'Só você e quem estiver com a chave ligada.')),
      h('div.wt-seg', h('button' + (s.mode === 'hosting' ? '.on' : ''), { onclick: () => setMode('hosting') }, 'Só eu'), h('button' + (s.mode === 'sharing' ? '.on' : ''), { onclick: () => setMode('sharing') }, 'Todos')))
    : h('div.wt-pphead', h('div', h('b', s.mode === 'sharing' ? 'Todos controlam o vídeo' : canCtl() ? 'Você pode controlar o vídeo' : `${nm(s.host)} controla o vídeo`), h('small', s.mode === 'sharing' || canCtl() ? 'Play, pausa, posição e fila valem para todo mundo.' : 'Você pode adicionar vídeos e remover os seus.')),
      !canCtl() && s.current && h('button.btn.sm', { onclick: askControl }, 'Pedir controle'));
  ui.people.replaceChildren(head, ...rows, h('button.btn.grey.sm.wt-invbtn', { onclick: (e) => invitePicker(e.currentTarget) }, icon('invite', 14), 'Convidar mais gente'));
}

// convidar: amigos e membros do servidor que não estão na chamada recebem o convite "para assistir junto"
function invitePicker(anchor) {
  const list = ctx.inviteCandidates();
  const body = h('div.wt-inv', h('b', 'Convidar para assistir junto'), h('small', 'A pessoa recebe o convite com toque; aceitar coloca na chamada e abre o Watch Together.'),
    list.length ? h('div.wt-invlist', list.slice(0, 30).map(u => h('div.wt-invrow', avatar(user(u), 28), h('span', nm(u)), h('button.btn.sm', { onclick: async (e) => { const b = e.currentTarget; if (await ctx.invite(u)) { b.disabled = true; b.textContent = 'Enviado'; } } }, 'Convidar')))) : h('div.wt-qempty', 'Ninguém disponível para convidar (amigos ou membros do servidor fora da chamada).'));
  closeFloating();
  const el = h('div.popout.wt-invpop', body); document.getElementById('layer').append(el);
  const r = anchor.getBoundingClientRect(), w = el.getBoundingClientRect();
  el.style.left = Math.max(8, Math.min(r.right - w.width, innerWidth - w.width - 8)) + 'px'; el.style.top = Math.max(8, Math.min(r.bottom + 6, innerHeight - w.height - 8)) + 'px';
}
