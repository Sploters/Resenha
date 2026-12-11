// Tom da mensagem: segurar o botão de enviar (ou clique direito / toque longo) escolhe 📢 Gritar, 💬 Normal ou 🤫 Baixinho.
// O tom fica guardado na mensagem no servidor (messages.tone: 'shout' | 'soft'; server/routes/messages.js) e aparece igual
// no chat, na citação (resposta) e ao encaminhar. Na notificação vai só o texto.
import { menu } from './state.js';

export const TONES = { shout: '📢 Gritar', soft: '🤫 Baixinho' };
export const toneCls = (t) => (TONES[t] ? '.tone-' + t : '');

// abre as 3 opções perto do botão; pick(tom) envia (null = normal)
export function toneMenu(btn, pick) {
  const r = btn.getBoundingClientRect();
  menu({ preventDefault() { }, clientX: Math.max(8, r.right - 220), clientY: r.top - 150 }, [
    { head: 'Enviar com o tom' },
    { label: '📢 Gritar', hint: 'Texto maior, em negrito e amarelo', fn: () => pick('shout') },
    { label: '💬 Normal', hint: 'Como sempre', fn: () => pick(null) },
    { label: '🤫 Baixinho', hint: 'Menor, em itálico e apagado', fn: () => pick('soft') },
  ]);
}

// segurar (450 ms) ou clique direito no botão abre o menu; o clique que vem depois de segurar não envia de novo.
// Segurando, o menu abre quando o dedo solta (aberto antes, o soltar do dedo o fechava no celular)
export function toneHold(btn, pick) {
  let t = 0, held = false;
  const open = () => toneMenu(btn, pick);
  const arm = () => { held = true; btn.classList.add('tone-armed'); navigator.vibrate?.(12); };
  const disarm = () => { clearTimeout(t); btn.classList.remove('tone-armed'); };
  btn.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; held = false; disarm(); t = setTimeout(arm, 450); });
  btn.addEventListener('pointerup', () => { disarm(); if (held) setTimeout(open, 0); });
  for (const ev of ['pointerleave', 'pointercancel']) btn.addEventListener(ev, () => { if (!held) disarm(); });
  btn.addEventListener('contextmenu', (e) => { e.preventDefault(); if (e.pointerType === 'touch' || held) return; disarm(); open(); });
  btn.addEventListener('click', (e) => { if (held) { held = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
}
