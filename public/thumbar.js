// App desktop no Windows: conta ao app se há chamada e se o microfone e o som estão desligados, para os botões na
// miniatura da barra de tarefas (desktop/thumbar.js). Chamado a cada mudança da chamada (stage.js voiceUpdate); só manda
// quando muda. O clique num botão volta como atalho ('mute' / 'deafen' / 'leave', public/desktopsetup.js).
import { desktop } from './state.js';
let sent = '';
export function syncCallButtons(voice) {
  if (!desktop?.setCallButtons) return; // navegador ou app desktop de antes deste recurso
  const st = voice?.active ? { muted: !!voice.muted, deafened: !!voice.deafened } : null, k = JSON.stringify(st);
  if (k === sent) return;
  sent = k; desktop.setCallButtons(st);
}
