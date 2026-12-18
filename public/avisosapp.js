// Avisos do app Android (mobile/) pelo Firebase (server/fcm.js): o app registra este aparelho e o aviso chega como os do
// próprio Android, sem o ntfy. Mesma interface de public/avisosweb.js (o bloco de Configurações → Notificações usa um ou
// outro). Só aparece com as duas pontas prontas: o APK montado com o Firebase (plugin AvisosApp do app responde ok; sem
// isso o plugin de push do Capacitor fecharia o app) e o servidor com a credencial (GET /api/push/app → on).
// Os interruptores (menções, calls, Bora…) são os mesmos do ntfy. O registro deste aparelho fica em lc_app_push.
import { api } from './state.js';

const cap = () => window.Capacitor;
const KEY = 'lc_app_push';
const call = (m, a = {}) => cap().nativePromise('PushNotifications', m, a);
const saved = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
const keep = (t) => { try { t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY); } catch { /* sem armazenamento */ } };
let native = null, waiting = [];
const nativeOk = () => (native ||= (cap()?.nativePromise ? cap().nativePromise('AvisosApp', 'pronto', {}).then(r => !!r?.ok, () => false) : Promise.resolve(false)));

export const isIOS = () => false;
export const installed = () => true;
export async function webPushOk() { return await nativeOk() && await api('GET', '/push/app').then(r => !!r?.on, () => false); }

// o registro chega por evento (registration / registrationError); o plugin guarda o último para quem ouvir depois
function listen() {
  if (listen.done) return; listen.done = true;
  // registro novo sem ninguém esperando (o Firebase trocou o do aparelho): atualiza no servidor
  const done = (e, t) => { const w = waiting; waiting = []; w.forEach(f => f(e, t)); if (!w.length && t && saved() && t !== saved()) save(t).catch(() => { }); };
  cap().nativeCallback('PushNotifications', 'addListener', { eventName: 'registration' }, (d) => d?.value && done(null, d.value));
  cap().nativeCallback('PushNotifications', 'addListener', { eventName: 'registrationError' }, (d) => done(new Error(d?.error || 'Não deu para registrar o aparelho')));
}
function register() {
  listen();
  return new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error('O Firebase não respondeu. Confira a internet e tente de novo.')), 15000);
    waiting.push((e, tok) => { clearTimeout(t); e ? no(e) : ok(tok); });
    call('register').catch(e => { clearTimeout(t); no(e); });
  });
}
// canal "Avisos" com prioridade alta (o servidor manda nele): o aviso aparece por cima, com som
const channel = () => call('createChannel', { id: 'avisos', name: 'Avisos', description: 'Menções, calls, Bora e convites', importance: 4, visibility: 1 }).catch(() => { });
const save = async (token) => { await api('POST', '/push/app', { token }); keep(token); };

// chamar no toque: o Android 13+ pede a permissão
export async function enableWebPush() {
  const p = await call('requestPermissions');
  if (p?.receive !== 'granted') throw new Error(p?.receive === 'denied' ? 'Os avisos estão bloqueados. Libere em Configurações do Android → Apps → Resenha → Notificações e tente de novo.' : 'Permissão não dada.');
  await channel();
  await save(await register());
  // uma vez por aparelho: pede para o Android não segurar o Resenha na economia de bateria (AvisosAppPlugin.java; APK antigo não tem)
  try { cap().nativePromise('AvisosApp', 'bateria', {}).catch(() => { }); } catch { /* APK sem o método */ }
}
export async function disableWebPush() {
  const t = saved(); keep('');
  if (t) await api('POST', '/push/app/off', { token: t }).catch(() => { });
  await call('unregister').catch(() => { });
}
// já ativo neste aparelho: confirma o registro no servidor (o registro pode ter mudado, ou outra conta entrou aqui)
export async function refreshWebPush() {
  if (!saved()) return false;
  const p = await call('checkPermissions').catch(() => null);
  if (p?.receive !== 'granted') return false;
  await channel();
  await register().then(save).catch(() => { });
  return true;
}
export const testWebPush = () => api('POST', '/push/app/test');

// ao entrar no app Android (gateway.js, depois do login): até 12/12 o aparelho só se registrava se a pessoa achasse
// "Ativar neste aparelho" em Configurações → Notificações, e nenhum aparelho tinha feito isso, então os avisos nunca
// chegavam. Agora, uma vez por aparelho, o app já pede a permissão (Android 13+) e registra. Quem negar não é perguntado
// de novo (dá para ativar em Configurações). Já registrado: só confirma o registro no servidor, como ao abrir as
// Configurações (o registro pode ter mudado, ou outra conta entrou neste aparelho)
// Até 18/12 a marca "já pedi" era gravada ANTES de tentar e o erro era engolido: uma falha qualquer (Firebase sem resposta,
// internet caindo na hora) deixava o aparelho sem registro para sempre, sem aviso nenhum. Agora a marca só fica quando a
// pessoa respondeu à permissão; falhou depois disso, tenta de novo na próxima abertura (no máximo 1 vez por dia), e a
// etapa que parou vai para o registro do servidor (POST /api/push/app/diag), para a próxima leitura dizer a causa.
const ASKED = 'lc_app_push_pedido', FAILED = 'lc_app_push_falhou';
const diag = (etapa, e) => api('POST', '/push/app/diag', { etapa, erro: String(e?.message || e || '') }).catch(() => { });
export async function autoAppPush() {
  if (autoAppPush.done) return; autoAppPush.done = true;
  if (saved()) return refreshWebPush().catch((e) => diag('confirmar', e));
  try { if (localStorage.getItem(ASKED) || Date.now() - (+localStorage.getItem(FAILED) || 0) < 864e5) return; } catch { return; }
  if (!(await nativeOk())) return diag('apk', 'APK antigo ou sem o Firebase (google_app_id)');
  if (!(await api('GET', '/push/app').then(r => !!r?.on, () => false))) return diag('servidor', 'servidor sem a credencial');
  let step = 'permissao';
  try {
    const p = await call('requestPermissions');
    if (p?.receive === 'granted' || p?.receive === 'denied') try { localStorage.setItem(ASKED, '1'); } catch { /* sem armazenamento */ }
    if (p?.receive !== 'granted') return diag('permissao', p?.receive || 'sem resposta');
    await channel(); step = 'registro';
    const tok = await register(); step = 'salvar';
    await save(tok); step = 'bateria';
    try { cap().nativePromise('AvisosApp', 'bateria', {}).catch(() => { }); } catch { /* APK sem o método */ }
  } catch (e) {
    try { localStorage.removeItem(ASKED); localStorage.setItem(FAILED, String(Date.now())); } catch { /* sem armazenamento */ }
    diag(step, e);
  }
}
