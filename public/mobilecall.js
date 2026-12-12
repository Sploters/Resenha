// Chamada no celular (até 640 px, ou deitado: public/phone.js). No computador nada daqui aparece nem roda.
// 1) Barra "Na chamada" no topo quando você está numa chamada e abre outra tela (conversa, lista, Amigos): nome da sala,
//    microfone e desligar; tocar nela volta para a sala. Caiu da chamada (S.rejoin, userbar.js): a mesma barra oferece
//    "Reconectar", porque o painel de voz fica na lista e não se via de dentro de uma conversa.
// 2) Tela acesa durante a chamada (Wake Lock): o celular não apaga a tela no meio da conversa. O navegador solta o pedido
//    quando a página fica escondida; ao voltar para o app ele é feito de novo.
// 3) Controles na tela bloqueada e na central de mídia (Media Session): nome da sala, microfone, câmera e desligar.
// Wake Lock e Media Session só com tela de toque (celular de verdade), não numa janela estreita do computador.
import { h, icon } from './util.js';
import { S, user, guild, channelById, dmPeer } from './state.js';
import { chName } from './chnames.js';
import { phoneMq } from './phone.js';

const narrow = phoneMq;
const touch = matchMedia('(pointer: coarse)');
export const phoneCall = () => narrow.matches;
export const touchPhone = () => narrow.matches && touch.matches;
const root = document.documentElement;
let hooks = null; // { voice, go, toggle, rejoin, dismiss }: ligados pelo app (userbar.js), sem import circular
export function mobileCallHooks(x) { hooks = x; }

const roomName = (cid) => {
  const ch = channelById(cid); if (!ch) return 'Chamada';
  if (ch.type === 1) return 'Chamada com ' + (user(dmPeer(ch)?.id)?.display_name || '');
  const g = guild(ch.guild_id);
  return chName(ch) + (g ? ' · ' + g.name : '');
};

// ---------- 1) barra "Na chamada" ----------
let bar = null, barKey = '';
function syncBar(voice) {
  const inCall = !!voice?.active && voice.channelId, rj = !inCall && S.rejoin?.cid;
  const cid = inCall ? voice.channelId : rj;
  const show = phoneCall() && !!S.me && !!cid && S.view?.cid !== cid;
  root.classList.toggle('m-incall', show);
  if (!show) { bar?.remove(); bar = null; barKey = ''; return; }
  const key = [cid, !!rj, voice?.muted, voice?.deafened, voice?.recovering, roomName(cid)].join('|');
  if (bar?.isConnected && key === barKey) return;
  barKey = key;
  const ch = channelById(cid), back = () => hooks?.go(ch?.guild_id || '@me', cid);
  const el = h('div#mcall' + (rj ? '.rejoin' : voice.recovering ? '.recovering' : ''), { role: 'region', 'aria-label': 'Chamada' },
    h('button.mc-go', { type: 'button', onclick: rj ? () => hooks?.rejoin() : back, 'aria-label': rj ? 'Reconectar à chamada' : 'Voltar para a chamada' },
      icon(rj ? 'phoneoff' : 'voice', 18),
      h('span.mc-t', h('b', rj ? 'Você caiu da chamada' : voice.recovering ? 'Reconectando…' : 'Na chamada'), h('span', roomName(cid)))),
    rj ? [h('button.mc-btn.mc-rj', { type: 'button', onclick: () => hooks?.rejoin() }, 'Reconectar'),
      h('button.mc-btn.mc-ic', { type: 'button', 'aria-label': 'Dispensar', title: 'Dispensar', onclick: () => hooks?.dismiss() }, icon('x', 20))]
      : [h('button.mc-btn.mc-ic' + (voice.muted ? '.off' : ''), { type: 'button', 'aria-label': voice.muted ? 'Ativar microfone' : 'Silenciar', 'aria-pressed': String(!!voice.muted), onclick: () => hooks?.toggle('mute') }, icon(voice.muted ? 'micoff' : 'mic', 20)),
        h('button.mc-btn.mc-ic.mc-leave', { type: 'button', 'aria-label': 'Sair da chamada', title: 'Sair da chamada', onclick: () => voice.leave() }, icon('callleave', 20))]);
  if (bar?.isConnected) bar.replaceWith(el); else document.body.append(el);
  bar = el;
}

// ---------- 2) tela acesa ----------
let wl = null, wlBusy = false, wlWant = false;
async function wakeLock(on) {
  wlWant = on;
  if (!on) { const w = wl; wl = null; w?.release?.().catch(() => { }); return; }
  if (wl || wlBusy || document.hidden || !navigator.wakeLock?.request) return;
  wlBusy = true;
  try {
    const w = await navigator.wakeLock.request('screen');
    w.addEventListener?.('release', () => { if (wl === w) wl = null; });
    if (wlWant) wl = w; else w.release().catch(() => { });
  } catch { /* sem bateria suficiente, aba escondida ou navegador sem suporte: a tela apaga como antes */ }
  wlBusy = false;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && wlWant) wakeLock(true); });

// ---------- 3) tela bloqueada e central de mídia ----------
const ACTS = ['togglemicrophone', 'togglecamera', 'hangup'];
let msOn = false, msName = '';
function setAct(a, fn) { try { navigator.mediaSession.setActionHandler(a, fn); } catch { /* ação que o navegador não conhece */ } }
function syncSession(voice, on) {
  const ms = navigator.mediaSession; if (!ms) return;
  if (!on) {
    if (!msOn) return; msOn = false; msName = '';
    for (const a of ACTS) setAct(a, null);
    ms.metadata = null; return;
  }
  if (!msOn) {
    msOn = true;
    setAct('togglemicrophone', () => hooks?.toggle('mute'));
    setAct('togglecamera', () => voice.toggleCam?.().catch?.(() => { }));
    setAct('hangup', () => voice.leave());
  }
  const name = roomName(voice.channelId);
  if (name !== msName && typeof MediaMetadata === 'function') {
    msName = name;
    ms.metadata = new MediaMetadata({ title: name, artist: 'Resenha · na chamada', artwork: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' }] });
  }
  try { ms.setMicrophoneActive?.(!voice.muted); ms.setCameraActive?.(!!voice.cam); } catch { }
}

export function sync() {
  const voice = hooks?.voice?.();
  syncBar(voice);
  const on = touchPhone() && !!voice?.active;
  wakeLock(on);
  syncSession(voice, on);
}
// a barra depende da tela aberta: troca de tela (hash) e virar o celular (largura) refazem
addEventListener('hashchange', () => setTimeout(sync, 0));
narrow.addEventListener?.('change', sync);
