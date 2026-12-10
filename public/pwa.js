// App instalável (PWA): registra o service worker (sw.js) e oferece "Instalar a Resenha".
// - Android e Chrome/Edge no computador: o navegador avisa que dá para instalar (beforeinstallprompt) e o cartão
//   mostra o botão "Instalar".
// - iPhone/iPad (Safari não tem botão de instalar): o cartão explica Compartilhar → Adicionar à Tela de Início.
// Só funciona em HTTPS com certificado válido (ou localhost). No app desktop não roda: ele já é um app.
// O cartão aparece depois de 20 s de uso; "Agora não" esconde por 14 dias.
// App Android (mobile/: Capacitor abrindo https://resenha.io): já é um app, então sem cartão nem "Instalar"; a página
// ganha html.native-app; links para outro site, nova aba e download abrem no navegador do celular (a WebView do app não
// tem abas nem baixa arquivos; os envios têm endereço público aleatório, sem login).
import { h, icon } from './util.js';
import { isPhone } from './phone.js';

const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const KEY = 'lc_pwa_later';
const later = () => { try { return Date.now() - (+localStorage.getItem(KEY) || 0) < 14 * 864e5; } catch { return false; } };

// o app se identifica no fim do user agent (mobile/capacitor.config.json appendUserAgent) e pela ponte do Capacitor
export const nativeApp = () => /\bResenhaApp\//.test(navigator.userAgent) || window.Capacitor?.isNativePlatform?.() === true;

// abre fora do app: navegador do celular (aba do Chrome por cima, plugin Browser); sem a ponte, outro site ainda sai da
// WebView sozinho (o Capacitor manda endereço de fora para o navegador). blob:, data: e mailto: seguem o caminho normal.
export function openOutside(url) {
  let u; try { u = new URL(url, location.href); } catch { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  const away = u.origin !== location.origin, nat = window.Capacitor?.nativePromise;
  if (nat) { nat('Browser', 'open', { url: u.href, toolbarColor: '#1E1F22' }).catch(() => { if (away) location.href = u.href; }); return true; }
  if (away) { location.href = u.href; return true; }
  return false;
}

function initNativeApp() {
  document.documentElement.classList.add('native-app');
  const open = window.open;
  window.open = function (url, ...rest) { return url && openOutside(String(url)) ? null : open.call(window, url, ...rest); };
  // depois dos cliques da página (ex.: "Abrir link externo?" do chat cancela o clique e chama window.open)
  addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0) return;
    const a = e.target instanceof Element && e.target.closest('a[href]'); if (!a) return;
    let u; try { u = new URL(a.href, location.href); } catch { return; }
    if ((u.origin !== location.origin || a.target === '_blank' || a.hasAttribute('download')) && openOutside(u.href)) e.preventDefault();
  });
  qrLinks();
  appPushTaps();
}

// link de login /qr/<código> deste servidor aberto no app (QR lido pela câmera ou por outro leitor; AndroidManifest.xml):
// o código vai para a confirmação de sempre (public/gateway.js qrFromLink, evento 'lc-qr'). Chega pelo plugin App do
// Capacitor: o link que abriu o app (getLaunchUrl) ou o que chegou com ele aberto (appUrlOpen). Cada código conta uma vez
// por sessão do app: recarregar a página não repete o pedido
function qrLinks() {
  const cap = window.Capacitor; if (!cap?.nativePromise) return;
  const seen = () => { try { return JSON.parse(sessionStorage.getItem('lc_qr_seen') || '[]'); } catch { return []; } };
  const onUrl = (url) => {
    let u; try { u = new URL(url); } catch { return; }
    const m = u.host === location.host && /^\/qr\/([\w-]{20,64})\/?$/.exec(u.pathname); if (!m) return;
    const s = seen(); if (s.includes(m[1])) return;
    try { sessionStorage.setItem('lc_qr_seen', JSON.stringify([...s, m[1]].slice(-20))); } catch { /* sem armazenamento */ }
    if (location.pathname === u.pathname) return; // a página já abriu nesse endereço: o fluxo normal do /qr/ cuida
    dispatchEvent(new CustomEvent('lc-qr', { detail: m[1] }));
  };
  try { cap.nativeCallback?.('App', 'addListener', { eventName: 'appUrlOpen' }, (d) => d?.url && onUrl(d.url)); } catch { /* app sem o plugin App */ }
  cap.nativePromise('App', 'getLaunchUrl', {}).then((r) => r?.url && onUrl(r.url)).catch(() => { });
}

// toque num aviso do app Android (Firebase, public/avisosapp.js): abre a conversa ou a sala do aviso (data.url, deste site).
// Com o app fechado, o plugin guarda o toque até a página ouvir
function appPushTaps() {
  const cap = window.Capacitor; if (!cap?.nativeCallback) return;
  try {
    cap.nativeCallback('PushNotifications', 'addListener', { eventName: 'pushNotificationActionPerformed' }, (d) => {
      let u; try { u = new URL(d?.notification?.data?.url || '/', location.origin); } catch { return; }
      if (u.origin === location.origin && u.hash) location.hash = u.hash;
    });
  } catch { /* APK sem o plugin de push */ }
}

let deferred = null, card = null;
export const canInstall = () => !nativeApp() && (!!deferred || (isIos() && !standalone()));

export async function installApp() {
  if (deferred) { deferred.prompt(); const r = await deferred.userChoice.catch(() => null); deferred = null; card?.remove(); return r?.outcome === 'accepted'; }
  if (isIos()) showCard(true);
  return false;
}

export function showCard(force) {
  if (card || standalone() || nativeApp() || (!force && later())) return;
  const ios = !deferred && isIos();
  const close = () => { try { localStorage.setItem(KEY, String(Date.now())); } catch { } card?.remove(); card = null; };
  card = h('div.appupd.pwacard', { role: 'dialog', 'aria-label': 'Instalar a Resenha' },
    h('div.au-ico', h('img', { src: '/icons/icon-192.png', alt: '', width: 36, height: 36 })),
    h('div.au-body',
      h('b', 'Instale a Resenha'),
      ios
        ? h('p', 'Toque em ', h('span.pwa-share', icon('upload', 14)), ' Compartilhar e depois em ', h('b.pwa-inline', 'Adicionar à Tela de Início'), '. Ele abre como app, em tela cheia.')
        : h('p', isPhone() ? 'Abre como um app, na tela cheia, direto da tela inicial do celular, e carrega mais rápido.' : 'Abre como um app, na tela cheia, direto da tela inicial ou da barra de tarefas, e carrega mais rápido.'),
      h('div.au-btns',
        h('button.btn.link', { onclick: close }, ios ? 'Entendi' : 'Agora não'),
        !ios && h('button.btn.green', { onclick: () => installApp() }, 'Instalar'))));
  document.body.append(card);
}

export function initPwa() {
  if (window.lcDesktop || initPwa.done) return; // app desktop: já é um app. done: a tela de entrar (preauth.js) já chamou
  initPwa.done = true;
  const app = nativeApp(); if (app) initNativeApp();
  // HTTPS com certificado autoassinado (:3443 na VPN): o Chrome nunca registra o service worker ("SSL certificate error
  // when fetching the script"). Lembra a falha por 1 dia para não repetir a tentativa (e o aviso) a cada abertura.
  let failedAt = 0; try { failedAt = +localStorage.lc_sw_fail || 0; } catch { }
  if ('serviceWorker' in navigator && isSecureContext && Date.now() - failedAt > 864e5) navigator.serviceWorker.register('/sw.js').then(() => { try { localStorage.removeItem('lc_sw_fail'); } catch { } }, (e) => { if (e?.name === 'SecurityError') try { localStorage.lc_sw_fail = Date.now(); } catch { } });
  if (app) return; // app Android: nada de "Instalar"
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; setTimeout(() => showCard(false), 20000); });
  addEventListener('appinstalled', () => { deferred = null; card?.remove(); card = null; });
  // iPhone no Safari: não há aviso do navegador; o cartão com as instruções aparece só em tela de celular/tablet
  if (isIos() && !standalone() && isSecureContext) setTimeout(() => showCard(false), 20000);
}
