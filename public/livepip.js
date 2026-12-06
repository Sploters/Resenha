import { h, icon } from './util.js';
import { S, toast } from './state.js';
import { isPhone } from './phone.js';

// ---------- prévia (quadro) de uma transmissão ----------
const thumbs = new Map(); // uid -> { url, at }
export function snapshot(uid, stream) {
  const old = thumbs.get(uid);
  if (old && Date.now() - old.at < 15000) return Promise.resolve(old.url);
  if (!stream?.getVideoTracks().length) return Promise.resolve(old?.url || null);
  return new Promise((res) => {
    const v = h('video', { muted: true, playsInline: true }); v.muted = true; v.srcObject = stream;
    const done = (url) => { v.srcObject = null; if (url) thumbs.set(uid, { url, at: Date.now() }); res(url || old?.url || null); };
    const t = setTimeout(() => done(null), 2500);
    v.onloadeddata = () => {
      clearTimeout(t);
      try {
        const c = document.createElement('canvas'), w = Math.min(v.videoWidth || 640, 480);
        c.width = w; c.height = Math.round(w * (v.videoHeight || 360) / (v.videoWidth || 640));
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        done(c.toDataURL('image/jpeg', .7));
      } catch { done(null); }
    };
    v.play?.().catch(() => { });
  });
}

// ---------- cartão ao passar o mouse no "Ao vivo" da lista de voz ----------
// Os ouvintes vão como props do h() (streamHover devolve onmouseenter/onmouseleave): a lista é redesenhada com morph(),
// que reaproveita a linha da pessoa e troca só os ouvintes do h(). Com addEventListener direto, a linha guardava o ouvinte
// de quando a pessoa transmitia: depois que ela parava, o cartão "Transmitindo agora" (com o último quadro) seguia abrindo;
// e quem começava a transmitir com a linha já na tela ficava sem cartão. live() confere na hora de abrir.
let card = null, cardTimer = null, cardUid = null;
export function hideStreamCard() { clearTimeout(cardTimer); card?.remove(); card = null; cardUid = null; }
// a transmissão de alguém acabou: fecha o cartão dela e esquece o quadro guardado (a próxima não mostra o quadro velho)
export function streamEnded(uid) { thumbs.delete(uid); if (cardUid === uid) hideStreamCard(); }
export function streamHover({ uid, mine, live, getStream, onWatch }) {
  return {
    onmouseenter() {
      const row = this;
      clearTimeout(cardTimer);
      cardTimer = setTimeout(async () => {
        hideStreamCard();
        if (!live() || !row.isConnected) return;
        const img = h('img', { draggable: false }), ph = h('div.sc-ph', icon('screen', 32));
        const prev = h('div.sc-prev', { onclick: () => { hideStreamCard(); onWatch(); } }, ph, img, h('div.sc-hover', mine ? 'Você está transmitindo!' : 'Assistir transmissão'));
        const watch = h('button.btn.sc-btn' + (mine ? '' : '.green'), { disabled: mine, onclick: () => { hideStreamCard(); onWatch(); } }, icon('screen', 16), mine ? 'Você está transmitindo!' : 'Assistir transmissão');
        card = h('div.streamcard', { onmouseleave: hideStreamCard },
          h('div.sc-head', h('span', 'Transmitindo agora'), h('span.live', 'Ao vivo')), prev, watch);
        cardUid = uid;
        document.body.append(card);
        const r = row.getBoundingClientRect(), cw = 260, ch = card.offsetHeight;
        card.style.left = Math.min(r.right + 8, innerWidth - cw - 8) + 'px';
        card.style.top = Math.max(8, Math.min(r.top, innerHeight - ch - 8)) + 'px';
        const mineCard = card, url = await snapshot(uid, getStream());
        if (url && card === mineCard && live()) { img.src = url; prev.classList.add('has'); }
      }, 350);
    },
    onmouseleave(e) { clearTimeout(cardTimer); if (!e.relatedTarget?.closest?.('.streamcard')) setTimeout(() => { if (card && !card.matches(':hover')) hideStreamCard(); }, 120); },
  };
}

// ---------- janela flutuante (miniatura) ----------
// ctx: { voice, roomName(), openRoom(), settings(), stop(), streamOf(uid), nameOf(uid) }
let pip = null, pipKey = null;
const pos = { x: null, y: null, w: 320 };
// celular: no máximo 40% da altura e a largura da tela menos 16 px, e sempre acima do campo de mensagem e da barra de abas
// (deitado, os 320 px fixos a 24 px do pé cobriam o botão de enviar)
const pipW = () => isPhone() ? Math.max(160, Math.min(pos.w, innerWidth - 16, Math.round(innerHeight * .4 * 16 / 9))) : pos.w;
const floorY = () => {
  let y = innerHeight;
  if (isPhone()) for (const id of ['composer-wrap', 'mnav']) { const r = document.getElementById(id)?.getBoundingClientRect(); if (r?.height && r.top < y) y = r.top; }
  return y;
};
const clamp = () => {
  if (!pip) return;
  pip.style.width = pipW() + 'px';
  const w = pip.offsetWidth, hh = pip.offsetHeight, fy = floorY();
  pos.x = Math.max(8, Math.min(pos.x ?? innerWidth - w - 24, innerWidth - w - 8));
  pos.y = Math.max(8, Math.min(pos.y ?? fy - hh - 24, fy - hh - 8));
  pip.style.transform = `translate(${pos.x}px,${pos.y}px)`;
};
// volta para dentro da tela por uma curva (ponto do meio deslocado para o lado), assentando com ease-out
function arcTo(from, to) {
  const dx = to.x - from.x, dy = to.y - from.y, dist = Math.hypot(dx, dy), k = Math.min(.18, 30 / Math.max(1, dist)) * dist;
  const mid = { x: from.x + dx / 2 - (dy / (dist || 1)) * k, y: from.y + dy / 2 + (dx / (dist || 1)) * k };
  const t = (p) => `translate(${p.x}px,${p.y}px)`;
  pip.style.transform = t(to);
  try { pip.animate([{ transform: t(from) }, { transform: t(mid), offset: .5 }, { transform: t(to) }], { duration: 300, easing: 'cubic-bezier(.23, 1, .32, 1)' }); } catch { }
}
let dragged = false, clickT = 0;
function build() {
  pip = h('div.livepip', { title: 'Clique para voltar para a sala · arraste para mover · dois cliques: tela cheia' });
  pip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button,.lp-resize')) return;
    const sx = e.clientX - (pos.x ?? 0), sy = e.clientY - (pos.y ?? 0), x0 = e.clientX, y0 = e.clientY;
    dragged = false;
    pip.classList.add('drag'); pip.setPointerCapture(e.pointerId);
    // passar da borda: a janela vai, mas cada vez mais presa (elástico); ao soltar volta para dentro em arco
    let shown = null;
    const mv = (m) => {
      if (Math.hypot(m.clientX - x0, m.clientY - y0) > 4) dragged = true; // arrastou: o clique ao soltar não conta
      pos.x = m.clientX - sx; pos.y = m.clientY - sy; const rx = pos.x, ry = pos.y; clamp();
      if (!document.documentElement.classList.contains('anim')) return;
      const band = (d) => Math.sign(d) * 90 * (1 - 1 / (Math.abs(d) / 160 + 1)); // até ~90 px além da borda, com resistência
      shown = { x: pos.x + band(rx - pos.x), y: pos.y + band(ry - pos.y) };
      pip.style.transform = `translate(${shown.x}px,${shown.y}px)`;
    };
    const up = () => {
      pip.classList.remove('drag'); pip.removeEventListener('pointermove', mv); pip.removeEventListener('pointerup', up);
      if (shown && (Math.abs(shown.x - pos.x) > 1 || Math.abs(shown.y - pos.y) > 1)) arcTo(shown, { x: pos.x, y: pos.y });
      shown = null;
    };
    pip.addEventListener('pointermove', mv); pip.addEventListener('pointerup', up);
  });
  document.body.append(pip);
}
function resizer() {
  return h('div.lp-resize', {
    onpointerdown: (e) => {
      e.stopPropagation(); const el = e.currentTarget, sx = e.clientX, w0 = pos.w; el.setPointerCapture(e.pointerId);
      const mv = (m) => { pos.w = Math.max(240, Math.min(640, w0 + m.clientX - sx)); clamp(); };
      const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
    },
  });
}
export function removePip() { pip?.remove(); pip = null; pipKey = null; }
export function updatePip(ctx) {
  const { voice } = ctx;
  const outside = voice?.active && S.view.cid !== voice.channelId;
  const mineUp = !!voice?.screen;
  const theirs = outside && !mineUp ? [...voice.peers.keys()].find(uid => S.voice.get(uid)?.screen && !voice.closedStreams.has(uid) && ctx.streamOf(uid)) : null;
  if (!outside || (!mineUp && !theirs)) return removePip();
  const key = mineUp ? 'me' : theirs, stream = mineUp ? null : ctx.streamOf(theirs);
  if (!pip) build();
  // um clique (sem arrastar): volta para a sala; dois: volta e abre em tela cheia. No 1º teste, cliques repetidos na janela
  // flutuante não faziam nada (só o duplo clique e o título levavam de volta)
  pip.onclick = (e) => { if (dragged || e.target.closest('button,.lp-resize,.lp-title')) return; clearTimeout(clickT); clickT = setTimeout(() => ctx.openRoom(), 250); };
  pip.ondblclick = (e) => { clearTimeout(clickT); if (e.target.closest('button,.lp-resize')) return; ctx.openRoom(); ctx.fullscreen?.(mineUp ? null : theirs); };
  if (pipKey !== key + (stream?.id || '')) {
    pipKey = key + (stream?.id || '');
    let body;
    if (mineUp) body = h('div.lp-idle', h('b', 'Sua transmissão continua ativa!'), h('span', 'Pausamos esta prévia para economizar recursos.'));
    else { const v = h('video', { autoplay: true, playsInline: true, muted: true, disablePictureInPicture: true }); v.muted = true; v.srcObject = stream; v.play?.().catch(() => { }); body = v; }
    pip.replaceChildren(
      h('div.lp-video', body),
      h('div.lp-top', h('div.lp-title', { role: 'button', title: 'Voltar para a sala', onclick: ctx.openRoom }, icon('chevl', 18), h('span', ctx.roomName()))),
      h('div.lp-bottom', h('span.lp-name', mineUp ? S.me.display_name : ctx.nameOf(theirs)),
        h('span.lp-btns', h('button.ibtn', { title: 'Janela flutuante sobre outros apps', onclick: () => popOut(mineUp ? voice.screen : stream) }, icon('external', 20)), h('button.ibtn', { title: 'Voltar para a transmissão em tela cheia (clique duplo)', onclick: () => { ctx.openRoom(); ctx.fullscreen?.(mineUp ? null : theirs); } }, icon('expand', 20)), mineUp && h('button.ibtn', { title: 'Configurações da transmissão', onclick: ctx.settings }, icon('gear', 20)),
          h('button.ibtn', { title: mineUp ? 'Parar transmissão' : 'Fechar transmissão', onclick: () => (mineUp ? ctx.stop() : (voice.closeStream(theirs), updatePip(ctx))) }, icon(mineUp ? 'screen' : 'x', 20)))),
      resizer());
  }
  clamp();
  if (isPhone()) setTimeout(clamp, 400); // a tela nova (e o campo de mensagem) entra depois da transição
}
addEventListener('resize', () => { clamp(); setTimeout(clamp, 400); }); // girar o celular troca o layout depois do resize

// ---------- janela flutuante do sistema (Picture-in-Picture): fica por cima de outros apps ----------
// usa um <video> próprio e fixo, fora da árvore que se redesenha (remover o <video> da página fecharia a janela)
export async function popOut(stream) {
  if (!stream?.getVideoTracks().length) return toast('Transmissão indisponível.', true);
  if (!document.pictureInPictureEnabled) return toast('Seu sistema não suporta janela flutuante.', true);
  try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); } catch { }
  const v = h('video', { autoplay: true, playsInline: true, muted: true, style: { position: 'fixed', left: '0', bottom: '0', width: '2px', height: '2px', opacity: '0', pointerEvents: 'none' } });
  v.muted = true; v.srcObject = stream; document.body.append(v);
  const end = () => { stream.removeEventListener('inactive', quit); v.srcObject = null; v.remove(); };
  const quit = () => { if (document.pictureInPictureElement === v) document.exitPictureInPicture().catch(() => { }); else end(); };
  v.addEventListener('leavepictureinpicture', end);
  stream.addEventListener('inactive', quit);
  try { await v.play(); await v.requestPictureInPicture(); }
  catch (e) { const gone = !stream.active; end(); toast(gone ? 'A transmissão não está mais ativa.' : 'Não foi possível abrir a janela flutuante: ' + (e.message || e.name), true); }
}
