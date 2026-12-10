// Abertura sem conta logada, na raiz do site (a tela de entrar com a apresentação): baixa só o que essa tela usa (~1/10
// do app) em vez do app inteiro. Quem decide é o script do começo do <body> (index.html), com os pacotes ligados
// (server/static.js); convite, QR, código de cadastro, link de servidor e o app desktop continuam pelo app.js.
// Entrou ou criou a conta: o app inteiro vem na mesma página (app.js), já com a sessão, como na abertura logada.
import { S } from './state.js';
import { renderAuth } from './auth.js';
import { initPwa } from './pwa.js';

const d = document.documentElement, a = document.getElementById('auth');
document.getElementById('boot')?.remove(); d.classList.remove('boot');
a.classList.remove('hidden');
renderAuth(a, 'login', { landing: true, invited: false, inviteCode: null, qrPending: false, signupCode: '', onToken: (token) => {
  S.token = token; localStorage.setItem('lc_token', token); document.activeElement?.blur();
  a.classList.add('hidden'); a.replaceChildren();
  import(document.querySelector('meta[name="lc-app"]').content);
} });
// os estilos da casca (html.preauth) saem com a tela de verdade já montada (como no gateway.js)
d.classList.remove('preauth', 'preauth-reg', 'preauth-inv', 'preauth-conv', 'preauth-ld');
initPwa();
