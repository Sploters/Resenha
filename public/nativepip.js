// App Android (BG4): janela flutuante do sistema (PiP) com a transmissão que a pessoa está assistindo. O WebView não tem a
// API de PiP de vídeo do navegador (livepip.js popOut): o app inteiro vira a janelinha (mobile/ MainActivity) e aqui a
// página mostra só o vídeo por cima de tudo. O app pergunta se há transmissão à vista (__lcPipCandidate) para entrar
// sozinho ao sair do app só nesse caso, e avisa ao entrar e sair da janelinha (__lcPip).
// O palco continua montado embaixo (sem display: none): a transmissão segue chegando (stage.js applyVisibility).
import { S } from './state.js';

let box = null;
// a transmissão em foco primeiro; senão a primeira assistida que tem vídeo na tela
function watchedVideo() {
  const ids = [typeof S.focus === 'string' && S.focus.startsWith('s:') ? S.focus.slice(2) : null, ...(S.watching || [])];
  for (const uid of ids) {
    if (!uid) continue;
    const v = document.querySelector(`.tile.screen[data-key="s:${CSS.escape(uid)}"] video`);
    if (v?.srcObject?.getVideoTracks?.().some(t => t.readyState === 'live')) return v;
  }
  return null;
}
export const pipCandidate = () => !!watchedVideo();
export function nativePip(on) {
  box?.remove(); box = null;
  document.documentElement.classList.toggle('native-pip', !!on);
  if (on) {
    const src = watchedVideo();
    if (src) {
      const v = document.createElement('video');
      v.autoplay = true; v.playsInline = true; v.muted = true; // o som da transmissão já toca pela chamada
      v.srcObject = src.srcObject;
      Object.assign(v.style, { width: '100%', height: '100%', objectFit: 'contain', background: '#000' });
      box = document.createElement('div'); box.id = 'native-pip';
      Object.assign(box.style, { position: 'fixed', inset: '0', zIndex: '2147483647', background: '#000', display: 'flex' });
      box.append(v); document.body.append(box);
      v.play().catch(() => { });
    }
  }
  document.dispatchEvent(new Event('lc-native-pip')); // stage.js: na janelinha a transmissão não pausa
}
window.__lcPip = nativePip;
window.__lcPipCandidate = pipCandidate;
