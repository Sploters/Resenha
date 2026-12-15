// Baixar um clipe (galeria, player e cartão no chat), com duas opções: WEBM é o arquivo original; o MP4 de um clipe
// gravado em WEBM o servidor converte uma vez (server/routes/clips.js) e entrega por um link que vale 10 min e só para
// quem vê o clipe. Enquanto converte, o botão fica "Preparando…" (rosa) e o download começa sozinho quando fica pronto.
import { h, icon, clipVideoLink, clipFileName, downloadUrl, publicOrigin } from './util.js';
import { tryApi, toast, menu } from './state.js';

export const clipIsMp4 = (c) => /\.mp4(\/|$)/.test(String(c?.url || ''));
const busy = new Map(); // id do clipe -> promessa da preparação do MP4
// botões de baixar na tela (data-mp4 = id do clipe): rosa e "Preparando…" enquanto o MP4 daquele clipe é preparado
export function paintDl(b) {
  const on = busy.has(b.dataset.mp4 || ''); b.classList.toggle('prep', on);
  const s = b.querySelector('.dlbl'); if (s) s.textContent = on ? 'Preparando…' : 'Baixar';
}
const paintAll = () => document.querySelectorAll('[data-mp4]').forEach(paintDl);

export function downloadClip(c, fmt) {
  if (fmt === 'webm' || clipIsMp4(c)) return downloadUrl(clipVideoLink(c) + '?download=1', clipFileName(c));
  if (busy.has(c.id)) { toast('O MP4 deste clipe está sendo preparado. O download começa sozinho.'); return busy.get(c.id); }
  const p = (async () => {
    for (let i = 0, said = false; i < 200; i++) { // até ~8 min (o servidor desiste antes)
      const r = await tryApi('POST', `/clips/${encodeURIComponent(c.id)}/mp4`);
      if (!r) return; // erro (sem acesso, grande demais, falhou): tryApi já mostrou
      if (r.status === 'ready') { downloadUrl(publicOrigin() + r.url, ''); if (said) toast('MP4 pronto: baixando.'); return; }
      if (!said) { said = true; toast(r.position > 1 ? `Preparando o MP4 (${r.position - 1} na frente)… o download começa sozinho.` : 'Preparando o MP4… o download começa sozinho.'); }
      await new Promise(res => setTimeout(res, 2500));
    }
    toast('O MP4 está demorando demais. Tente de novo daqui a pouco.', true);
  })().finally(() => { busy.delete(c.id); paintAll(); });
  busy.set(c.id, p); paintAll(); return p;
}

// as duas opções; clipe gravado em MP4 só tem o MP4
export function downloadMenu(e, c, size = '') {
  const mp4 = clipIsMp4(c);
  menu(e, [
    { head: 'Baixar' },
    { label: 'MP4', icon: 'clipdl', hint: busy.has(c.id) ? 'preparando…' : mp4 ? size : 'abre em qualquer lugar', fn: () => downloadClip(c, 'mp4') },
    !mp4 && { label: 'WEBM (original)', icon: 'clipdl', hint: size, fn: () => downloadClip(c, 'webm') },
  ]);
}

// botão "Baixar" que abre as duas opções. b._clip troca o clipe (player que passa de um clipe para outro)
export function dlButton(sel, c, { label = false, size = '', isz = 18 } = {}) {
  const b = h(sel, { type: 'button', title: 'Baixar (MP4 ou WEBM)', 'data-mp4': c.id, onclick: (e) => { e.stopPropagation(); const cc = b._clip || c; downloadMenu(e, cc, typeof size === 'function' ? size(cc) : size); } },
    icon('clipdl', isz), label ? h('span.dlbl', 'Baixar') : null);
  paintDl(b); return b;
}
