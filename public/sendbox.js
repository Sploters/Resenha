// Andamento do envio de um clipe, num cartão no canto: o que está fazendo, a barra e Cancelar. Fica por cima de qualquer
// tela (a página de clipes pode fechar) até terminar.
import { h, icon } from './util.js';

export function sendBox(title) {
  const ctl = new AbortController(); let host = document.getElementById('sendbox');
  if (!host) document.body.append(host = h('div#sendbox'));
  const lab = h('small', 'Na fila…'), bar = h('i'), x = h('button.btn.grey.sm', { type: 'button', onclick: () => { x.disabled = true; lab.textContent = 'Cancelando…'; ctl.abort(); } }, 'Cancelar');
  const el = h('div.sb-it', { role: 'status' }, icon('clip', 18), h('div.sb-tx', h('b', title), lab, h('div.sb-bar', bar)), x);
  host.append(el);
  return {
    signal: ctl.signal,
    set(text, p) { if (ctl.signal.aborted) return; const n = p == null ? null : Math.max(0, Math.min(100, Math.floor(p * 100))), t = n == null ? text : `${text} ${n}%`; if (lab.textContent !== t) lab.textContent = t; if (n != null) bar.style.width = n + '%'; },
    lock() { x.disabled = true; }, // já subiu: só falta postar
    done() { el.remove(); if (!host.childElementCount) host.remove(); },
  };
}
