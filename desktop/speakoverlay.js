// Painel "quem está falando" por cima do jogo (ideia I1; desenho: native/lc-audio/src/overlay.rs). A página manda o
// estado da sala (quem está, quem fala, um aviso curto) e os avatares; aqui decide se o painel aparece e repassa ao
// programa nativo que já fica aberto (desktop/helper.js):
//   - some quando a Resenha está na frente (a pessoa já está vendo a sala) e volta quando ela vai para o jogo;
//   - só manda quando algo muda e no máximo ~10 vezes por segundo (o último estado sempre chega);
//   - o programa nativo caiu ou reabriu: manda de novo os avatares e o estado (o que também o reabre).
// Sem o programa nativo (ou versão sem o painel), não faz nada: a opção nem aparece na página (capable()).

const MAX_AV = 64, GAP_MS = 100;

// opts: { helper: () => helper|null, focused: () => boolean, log? }
function createSpeakOverlay(opts) {
  const log = opts.log || (() => { });
  let state = { on: false }, sentKey = '', timer = null, lastAt = 0, hooked = null, fails = 0;
  const avatars = new Map(); // id -> base64 (para reenviar se o programa reabrir)
  const avSent = new Set();

  const helper = () => {
    const h = opts.helper(); if (!h) return null;
    if (hooked !== h) { // programa (re)aberto: avatares e estado de novo
      hooked = h;
      h.on?.('up', () => { avSent.clear(); sentKey = ''; push(); });
      // caiu: o painel não é pedido fixo do helper (ninguém o reabriria); manda de novo, o que reabre o programa
      h.on?.('down', () => { avSent.clear(); sentKey = ''; setTimeout(push, 1000); });
    }
    return h;
  };
  const wanted = () => ({ ...state, on: !!state.on && !opts.focused() });

  async function send() {
    timer = null; lastAt = Date.now();
    const h = helper(); if (!h) return;
    const w = wanted(), key = JSON.stringify(w);
    if (key === sentKey) return;
    // desligado e nunca mostrado: não precisa abrir o programa só para esconder
    if (!w.on && !sentKey) return;
    sentKey = key;
    try {
      if (w.on) for (const p of w.people || []) if (avatars.has(p.id) && !avSent.has(p.id)) { await h.call('overlay_av', { uid: p.id, png: avatars.get(p.id) }, 2000).catch((e) => log('avatar recusado:', e.message)); avSent.add(p.id); }
      await h.call('overlay', w, 2000); fails = 0;
    } catch (e) {
      sentKey = ''; if (++fails <= 3) log('painel falhou:', e.message);
    }
  }
  function push() {
    if (timer) return;
    const wait = Math.max(0, GAP_MS - (Date.now() - lastAt));
    timer = setTimeout(() => { send(); }, wait);
  }

  return {
    // s: { on, corner, only, people: [{ id, name, speaking, color }], note }
    set(s) {
      if (!s || typeof s !== 'object') return;
      const people = Array.isArray(s.people) ? s.people.slice(0, 24).map(p => ({ id: String(p?.id || '').slice(0, 40), name: String(p?.name || '').slice(0, 32), speaking: !!p?.speaking, color: /^#[0-9a-f]{6}$/i.test(p?.color || '') ? p.color : '#5865f2' })).filter(p => p.id) : [];
      state = { on: !!s.on, corner: ['tl', 'tr', 'bl', 'br'].includes(s.corner) ? s.corner : 'tl', only: !!s.only, people, note: String(s.note || '').slice(0, 60) };
      push();
    },
    avatar(id, png) {
      id = String(id || '').slice(0, 40); if (!id || typeof png !== 'string' || png.length > 400000) return;
      if (avatars.size >= MAX_AV && !avatars.has(id)) { avatars.clear(); avSent.clear(); }
      avatars.set(id, png); avSent.delete(id); push();
    },
    refresh() { push(); }, // a janela da Resenha ganhou ou perdeu o foco
    async capable() { const h = helper(); if (!h) return false; const i = await h.open?.().catch(() => null); return !!i?.overlay; },
    get state() { return wanted(); },
  };
}

module.exports = { createSpeakOverlay };
