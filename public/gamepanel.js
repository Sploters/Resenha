// Painel do jogo aberto no PC, no pé da barra lateral, logo acima do painel de voz (só no app do Windows, que é quem detecta
// o jogo): ícone e nome do jogo, o estado dos clipes com o atalho da pessoa e dois botões, fazer clipe e transmitir o jogo.
// Cada botão só aparece quando funciona: transmitir, numa chamada e sem transmissão sua no ar; clipe, quando há transmissão
// para clipar (a sua ou a que você assiste).
import { h, icon } from './util.js';
import { S, channelById, nameOf } from './state.js';
import { hotkey, comboLabel } from './ui.js';
import { voice } from './gateway.js';
import { gameIcon, titleEl } from './activityjogo.js';
import { clipping, clipSecs, lenLabel, saveClip } from './clips.js';
import { clipHotkey, clipTarget, clipMenu, clipCtx, clipCaptured, enableClips } from './stage.js';
import { shareGame, shareKeyHint } from './share.js';

let game = null, el = null, sig = '';
const own = () => 's:' + S.me.id;
// jogo que o app detectou (desktopsetup.js); null = fechou
export function setLocalGame(g) { game = g?.title ? g : null; refreshGamePanel(); }

// o que dá para clipar agora. on: já está gravando; senão o botão liga os clipes, como o do quadro da transmissão
function clipState() {
  if (!voice?.active) return null;
  const key = voice.screen ? own() : clipTarget() || [...(S.watching || [])].map(uid => 's:' + uid)[0], on = !!key && clipping(key);
  return on || key && (voice.screen ? S.prefs.clipsOn !== true : S.prefs.clipsOn === false) ? { key, on } : null;
}
function build() {
  const clip = clipState(), share = !!voice?.active && !voice.screen, k = hotkey('keyClip'), secs = lenLabel(clipSecs());
  const of = clip && (clip.key === own() ? 'da sua transmissão' : `da transmissão de ${nameOf(clip.key.slice(2), channelById(voice.channelId)?.guild_id)}`);
  const status = clip?.on ? [h('span', 'Clipes'), k && h('span', { 'aria-hidden': 'true' }, '·'), k && h('span.gp-keys', comboLabel(k).split(' + ').map(x => h('kbd', x)))]
    : h('span', clip ? 'Clipes desligados' : share ? 'Transmita para fazer clipes' : 'Jogando agora');
  const next = JSON.stringify([game.id, game.title, !!game.icon, clip, of, share, k, secs, shareKeyHint()]);
  if (el && next === sig) return el; // nada mudou: o mesmo elemento (recriar no meio de um clique engole o clique)
  sig = next;
  const a = { game: { ...game, icon: !game.icon || String(game.icon).startsWith('data:') ? game.icon : 'data:image/png;base64,' + game.icon } };
  const label = clip?.on ? `Fazer clipe dos últimos ${secs} ${of}` : 'Ligar os clipes';
  el = h('div#game-panel', { role: 'group', 'aria-label': `Jogando ${game.title}` },
    gameIcon(a, 36),
    h('div.gp-txt', titleEl(a, 'b'), h('div.gp-st', status)),
    clip && h('button.ibtn.gp-clip' + (clip.on ? '' : '.off'), { type: 'button', 'aria-label': label, title: clip.on ? `${label}${k ? ` (${comboLabel(k)})` : ''} · clique direito: mais opções` : `${label}: grava os últimos segundos ${of}`,
      onclick: () => (!clipping(clip.key) ? enableClips() : clip.key === own() ? saveClip(clip.key, clipSecs(), { ...clipCtx(clip.key), onCaptured: clipCaptured(clipSecs()) }) : clipHotkey()),
      oncontextmenu: (e) => { e.preventDefault(); clipMenu(e, clip.key); } }, icon('clip', 20)),
    share && h('button.ibtn.gp-share', { type: 'button', 'aria-label': `Transmitir ${game.title}`, title: `Transmitir ${game.title}${shareKeyHint()}`, onclick: () => shareGame(game) }, icon('screen', 20)));
  el.querySelector('.gp-txt b').title = game.title;
  return el;
}
export const gamePanel = () => (game && S.me ? build() : null); // a barra lateral (side.js) põe no lugar
// o jogo, a gravação ou o atalho mudou sem a barra lateral ser redesenhada
export function refreshGamePanel() {
  const area = document.getElementById('user-area'), old = document.getElementById('game-panel'), now = gamePanel();
  if (!now) { const box = old?.parentElement; old?.remove(); if (box && !box.children.length) box.remove(); el = null; sig = ''; return; }
  if (old === now || !area) return;
  if (old) return old.replaceWith(now);
  const box = area.querySelector(':scope > .ua-vp'); if (box) box.prepend(now); else area.prepend(h('div.ua-vp', now));
}
document.addEventListener('settings-closed', refreshGamePanel); // atalho ou duração trocados nas configurações
