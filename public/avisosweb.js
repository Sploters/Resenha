// Avisos neste aparelho pelo Web Push (server/webpush.js): no iPhone, só com o site instalado na Tela de Início
// (iOS 16.4+), aberto pelo ícone. Os interruptores (menções, calls, Bora…) são os mesmos dos avisos pelo ntfy.
import { api } from './state.js';

export const webPushOk = () => typeof window !== 'undefined' && isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const keyBytes = (k) => Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const sameKey = (sub, k) => { try { const a = new Uint8Array(sub.options?.applicationServerKey || []), b = keyBytes(k); return !a.length || a.length === b.length && a.every((x, i) => x === b[i]); } catch { return true; } };
// o service worker pode demorar (ou nem existir, sem HTTPS): não espera para sempre
const reg = () => Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error('O app ainda não terminou de instalar. Feche e abra de novo.')), 8000))]);
export async function currentSub() { try { return await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() || null; } catch { return null; } }
const save = (sub) => { const j = sub.toJSON(); return api('POST', '/push/web', { endpoint: j.endpoint, keys: j.keys }); };

// chamar direto no toque (o iPhone só pede a permissão num toque da pessoa)
export async function enableWebPush() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Os avisos estão bloqueados. Libere em Ajustes → Notificações → Resenha e tente de novo.' : 'Permissão não dada.');
  const [{ key }, r] = await Promise.all([api('GET', '/push/web'), reg()]);
  let sub = await r.pushManager.getSubscription();
  if (sub && !sameKey(sub, key)) { await sub.unsubscribe().catch(() => { }); sub = null; }
  sub ||= await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  await save(sub);
}
export async function disableWebPush() {
  const sub = await currentSub(); if (!sub) return;
  await api('POST', '/push/web/off', { endpoint: sub.endpoint }).catch(() => { });
  await sub.unsubscribe().catch(() => { });
}
// já ativo neste aparelho: confirma a assinatura no servidor (o endereço pode ter mudado, ou outra conta entrou aqui)
export async function refreshWebPush() { const sub = Notification.permission === 'granted' && await currentSub(); if (sub) await save(sub).catch(() => { }); return !!sub; }
export const testWebPush = () => api('POST', '/push/web/test');
