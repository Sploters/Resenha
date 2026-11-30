// Painel "quem está falando" por cima do jogo (I1), lado da página. Só no app desktop do Windows com o programa nativo
// que sabe desenhar (desktop/speakoverlay.js → native/lc-audio/src/overlay.rs) e com a opção ligada em Configurações →
// Voz e vídeo → "Por cima do jogo" (desligada por padrão).
// Enquanto a pessoa está numa chamada, a cada 150 ms monta o estado da sala (quem está, quem fala, um aviso curto de
// quem entrou, saiu ou começou a transmitir) e manda para o app; o app só repassa quando muda e esconde o painel com a
// Resenha na frente. Os avatares vão uma vez por pessoa (PNG 64×64 desenhado num canvas).
import { S, nameOf, user, channelById } from './state.js';
import { imgUrl } from './util.js';

const D = () => window.lcDesktop;
export const overlayPrefs = () => ({ on: S.prefs.overlayOn === true, corner: ['tl', 'tr', 'bl', 'br'].includes(S.prefs.overlayCorner) ? S.prefs.overlayCorner : 'tl', only: S.prefs.overlayOnly === true });
let cap = null;
export const overlayCapable = () => (cap ||= (D()?.speakOverlayCapable ? D().speakOverlayCapable().catch(() => false) : Promise.resolve(false)));

let timer = null, getVoice = () => null, prev = null, note = '', noteUntil = 0;
const avSent = new Map(); // id -> endereço do avatar já mandado
const NOTE_MS = 3500;

// chamado quando a pessoa entra/sai da chamada ou muda a opção: liga ou desliga a leitura periódica
export function speakOverlaySync(voiceGetter) {
  if (voiceGetter) getVoice = voiceGetter;
  const v = getVoice(), want = !!D()?.speakOverlay && overlayPrefs().on && !!v?.active;
  if (want && !timer) { prev = null; timer = setInterval(tick, 150); tick(); }
  else if (!want && timer) { clearInterval(timer); timer = null; prev = null; D()?.speakOverlay({ on: false }); }
}

function tick() {
  const v = getVoice(); if (!v?.active) return speakOverlaySync();
  const cid = v.channelId, gid = channelById(cid)?.guild_id;
  const here = [...S.voice.values()].filter(x => x.channel_id === cid && !x.bot);
  const people = here.map(x => { const u = user(x.user_id); return { id: x.user_id, name: nameOf(x.user_id, gid) || u.display_name || '?', speaking: v.speaking.has(x.user_id), color: /^#[0-9a-f]{6}$/i.test(u.color || '') ? u.color : '#5865f2' }; });
  // avisos: entrou, saiu, começou a transmitir (a primeira leitura depois de entrar não avisa nada)
  const now = new Map(here.map(x => [x.user_id, x]));
  if (prev) {
    const name = (id) => nameOf(id, gid) || user(id).display_name || 'alguém';
    let n = '';
    for (const [id, x] of now) { if (!prev.has(id)) n = `${name(id)} entrou`; else if (x.screen && !prev.get(id).screen) n = `${name(id)} começou a transmitir`; }
    for (const id of prev.keys()) if (!now.has(id)) n = `${name(id)} saiu`;
    if (n) { note = n; noteUntil = Date.now() + NOTE_MS; }
  }
  prev = new Map([...now].map(([id, x]) => [id, { screen: !!x.screen }]));
  if (Date.now() > noteUntil) note = '';
  for (const p of people) sendAvatar(p.id);
  D()?.speakOverlay({ ...overlayPrefs(), on: true, people, note });
}

function sendAvatar(id) {
  const src = user(id).avatar; if (!src || avSent.get(id) === src) return;
  avSent.set(id, src);
  const img = new Image(); img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d'), s = Math.min(img.naturalWidth, img.naturalHeight);
      g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, 64, 64);
      D()?.speakOverlayAvatar(id, c.toDataURL('image/png').split(',')[1]);
    } catch { avSent.delete(id); } // imagem de outro endereço sem permissão: fica a bolinha com a inicial
  };
  img.onerror = () => { };
  img.src = imgUrl(src, 64) || src;
}
