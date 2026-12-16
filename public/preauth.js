// Abertura sem conta logada, na raiz do site (a tela de entrar com a apresentação): baixa só o que essa tela usa (~1/10
// do app) em vez do app inteiro. Quem decide é o script do começo do <body> (index.html), com os pacotes ligados
// (server/static.js); convite, QR, código de cadastro, link de servidor e o app desktop continuam pelo app.js.
// Entrou ou criou a conta: o app inteiro vem na mesma página (app.js), já com a sessão, como na abertura logada.
import { S } from './state.js';
import { renderAuth } from './auth.js';
import { initPwa } from './pwa.js';

const d = document.documentElement, a = document.getElementById('auth');
const meta = (n) => document.querySelector(`meta[name="${n}"]`)?.content;
// esta abertura vem só com o CSS da tela de entrar (lc-precss, server/csssubset.js); o app precisa do inteiro (lc-css).
// Ao entrar: o CSS inteiro no lugar do da tela de entrar (mesma posição na página) e os pacotes do app baixando ao mesmo
// tempo; o app só monta com o CSS pronto (sem piscar sem estilo)
function appCss() {
  const full = meta('lc-css'), pre = meta('lc-precss');
  const old = pre && [...document.querySelectorAll('link[rel="stylesheet"]')].find(l => l.getAttribute('href') === pre);
  if (!full || !old) return Promise.resolve();
  return new Promise((res) => {
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = full;
    const t = setTimeout(res, 15000);
    l.onload = () => { clearTimeout(t); old.remove(); res(); };
    l.onerror = () => { clearTimeout(t); res(); };
    old.after(l);
  });
}
function preloadApp() {
  for (const f of [meta('lc-app'), ...(meta('lc-boot') || '').split(' ')]) {
    if (!f) continue;
    const l = document.createElement('link'); l.rel = 'modulepreload'; l.href = f; document.head.appendChild(l);
  }
}
document.getElementById('boot')?.remove(); d.classList.remove('boot');
a.classList.remove('hidden');
renderAuth(a, 'login', { landing: true, invited: false, inviteCode: null, qrPending: false, signupCode: '', onToken: (token) => {
  S.token = token; localStorage.setItem('lc_token', token); document.activeElement?.blur();
  preloadApp();
  appCss().then(() => {
    a.classList.add('hidden'); a.replaceChildren();
    import(meta('lc-app'));
  });
} });
// os estilos da casca (html.preauth) saem com a tela de verdade já montada (como no gateway.js)
d.classList.remove('preauth', 'preauth-reg', 'preauth-inv', 'preauth-conv', 'preauth-ld');
initPwa();
