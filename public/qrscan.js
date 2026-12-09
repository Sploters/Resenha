// Leitor de QR Code do celular: aba Você › "Entrar no PC com QR Code" (public/settings.js). A câmera de trás só liga quando
// a pessoa toca no botão; lido o QR da tela de login do PC/site (public/auth.js qrPanel), o código segue para a mesma
// confirmação de sempre ("Entrar como X no PC?", public/auth.js approveQr; server/qrlogin.js: vale 2 min e uma vez só).
// Só aceita QR de login deste servidor (endereço /qr/<código> daqui ou do endereço oficial); outro QR mostra um aviso e
// a câmera continua. Lê com o BarcodeDetector do navegador quando ele lê QR; senão com o jsQR (public/vendor/jsqr,
// carregado só aqui). O código vai para public/gateway.js pelo evento 'lc-qr' (sem recarregar: não derruba chamada).
import { h, icon, loadPublicOrigin, whenGone } from './util.js';
import { modal } from './state.js';

const QR_PATH = /^\/qr\/([\w-]{20,64})\/?$/;
// código de login do QR lido, ou null se não for um QR de login deste servidor
export function qrLoginCode(text, origins) {
  let u; try { u = new URL(String(text || '').trim()); } catch { return null; }
  if (!origins.includes(u.origin)) return null;
  const m = QR_PATH.exec(u.pathname); return m ? m[1] : null;
}

let jsqrP = null;
const loadJsQr = () => (jsqrP ||= import('/vendor/jsqr/jsqr.js').then(m => m.default));
// leitor: BarcodeDetector (Chrome do Android) ou jsQR num canvas reduzido (até 640 px no lado maior)
async function reader() {
  try {
    if ('BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats()).includes('qr_code')) {
      const bd = new window.BarcodeDetector({ formats: ['qr_code'] });
      return async (v) => (await bd.detect(v)).map(c => c.rawValue);
    }
  } catch { /* sem o leitor do navegador: jsQR */ }
  const jsQR = await loadJsQr(), cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
  return async (v) => {
    const k = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
    cv.width = Math.round(v.videoWidth * k); cv.height = Math.round(v.videoHeight * k);
    cx.drawImage(v, 0, 0, cv.width, cv.height);
    const r = jsQR(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: 'dontInvert' });
    return r ? [r.data] : [];
  };
}

const CAM_ERR = {
  NotAllowedError: 'O Resenha não tem permissão para usar a câmera. Libere a câmera para o Resenha nas configurações do celular e toque no botão de novo.',
  NotFoundError: 'Não achamos uma câmera neste aparelho.',
  NotReadableError: 'A câmera está sendo usada por outro app. Feche o outro app e tente de novo.',
};

export async function scanLoginQr() {
  const title = 'Entrar no PC com QR Code';
  if (!navigator.mediaDevices?.getUserMedia) return modal(title, null, h('p', 'Este navegador não deixa usar a câmera. Use o app Resenha ou o Chrome do celular.'), [{ label: 'Ok' }]);
  const video = h('video.qrs-video', { muted: true, autoplay: true, playsinline: true, 'aria-label': 'Imagem da câmera' });
  video.muted = true; video.playsInline = true;
  const msg = h('p.qrs-msg', { role: 'status' }, 'No PC, abra a tela de login do Resenha e aponte a câmera para o QR Code.');
  let stream = null, done = false, timer = 0;
  const stop = () => { done = true; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null; };
  const m = modal(title, null, h('div.qrs', h('div.qrs-box', video, h('div.qrs-frame', icon('qrcode', 28))), msg), [{ label: 'Cancelar', cls: 'grey' }], { width: 'min(420px, 94vw)' });
  whenGone(m.el, stop); // fechou (Cancelar, voltar do celular, toque fora): a câmera desliga na hora
  try {
    // a permissão da câmera é pedida aqui, só depois do toque no botão
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch (e) {
    if (!done) msg.textContent = CAM_ERR[e?.name] || 'Não deu para abrir a câmera agora. Tente de novo.';
    return;
  }
  if (done) { stream.getTracks().forEach(t => t.stop()); return; }
  video.srcObject = stream; video.play().catch(() => { });
  const origins = [...new Set([location.origin, await loadPublicOrigin().catch(() => location.origin)])];
  const read = await reader().catch(() => null);
  if (!read) { msg.textContent = 'Não deu para ler QR Codes neste aparelho.'; return; }
  let wrongAt = 0;
  const tick = async () => {
    if (done) return;
    let texts = [];
    if (video.readyState >= 2 && video.videoWidth) texts = await read(video).catch(() => []);
    if (done) return;
    for (const t of texts) {
      const code = qrLoginCode(t, origins);
      if (code) { m.close(); stop(); dispatchEvent(new CustomEvent('lc-qr', { detail: code })); return; }
      if (Date.now() - wrongAt > 3000) { wrongAt = Date.now(); msg.textContent = 'Esse QR Code não é o de login do Resenha. Leia o QR da tela de login do PC.'; }
    }
    timer = setTimeout(tick, 180);
  };
  tick();
}
