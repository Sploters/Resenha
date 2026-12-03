// Botões na miniatura da barra de tarefas do Windows (passar o mouse no ícone da Resenha) durante uma chamada: silenciar,
// ensurdecer e sair. Só no Windows; fora de chamada, nenhum botão.
// - o estado vem da página a cada mudança da chamada (public/thumbar.js → preload setCallButtons → 'call-buttons');
// - o clique manda o mesmo comando do atalho global e da bandeja ('hotkey' → public/desktopsetup.js): não há um segundo
//   caminho de mutar, e "Sair da chamada" faz o mesmo que o botão do app (voice.leave);
// - limite do Windows: com a janela escondida na bandeja não há botão na barra de tarefas, então não há miniatura nem botões.
//   Ao reaparecer (show), os botões são postos de novo; minimizada, a janela continua com eles.
const path = require('path');
const ICON_DIR = path.join(__dirname, 'build');

// estado da chamada → botões (sem Electron: testado em node por scripts/thumbar-unit-test.mjs)
function spec(st) {
  if (!st) return [];
  return [
    st.muted ? { key: 'mute', icon: 'thumb-micoff', tooltip: 'Ativar microfone' } : { key: 'mute', icon: 'thumb-mic', tooltip: 'Silenciar microfone' },
    st.deafened ? { key: 'deafen', icon: 'thumb-headoff', tooltip: 'Ativar áudio' } : { key: 'deafen', icon: 'thumb-headset', tooltip: 'Ensurdecer' },
    { key: 'leave', icon: 'thumb-phoneoff', tooltip: 'Sair da chamada' },
  ];
}
const clean = (st) => (st && typeof st === 'object' ? { muted: !!st.muted, deafened: !!st.deafened } : null);

// getWin: janela viva ou null; send: manda o comando para a página; nativeImage: o do Electron (injetado nos testes)
function create({ getWin, send, nativeImage, platform = process.platform }) {
  let state = null; const imgs = new Map();
  const img = (n) => { if (!imgs.has(n)) imgs.set(n, nativeImage.createFromPath(path.join(ICON_DIR, n + '.png'))); return imgs.get(n); };
  function apply() {
    const w = getWin(); if (platform !== 'win32' || !w) return false;
    try { return w.setThumbarButtons(spec(state).map(b => ({ tooltip: b.tooltip, icon: img(b.icon), click: () => send(b.key) }))); } catch { return false; }
  }
  return { set(st) { const n = clean(st); if (JSON.stringify(n) === JSON.stringify(state)) return true; state = n; return apply(); }, apply, get state() { return state; } };
}
module.exports = { spec, create, ICON_DIR };
