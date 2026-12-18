// Contas que entraram neste aparelho ("Trocar de Conta", no cartão do próprio usuário: public/quick.js). Fica só a sessão
// de cada uma (o token que o servidor deu no login), nunca a senha. Trocar, adicionar, remover e sair: public/gateway.js.
const KEY = 'lc_accounts', MAX = 5;
export function accounts() {
  try { const l = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(l) ? l.filter(a => a && typeof a.id === 'string' && typeof a.token === 'string') : []; } catch { return []; }
}
const store = (l) => { try { if (l.length) localStorage.setItem(KEY, JSON.stringify(l)); else localStorage.removeItem(KEY); } catch { /* sem armazenamento */ } };
// a conta aberta entra (ou se atualiza) no topo da lista. Entrou de novo nela com outra sessão: a antiga deixa de valer
export function rememberAccount(me, token) {
  if (!me?.id || !token) return;
  const l = accounts(), old = l.find(a => a.id === me.id);
  if (old && old.token !== token) fetch('/api/logout', { method: 'POST', headers: { authorization: 'Bearer ' + old.token } }).catch(() => { });
  store([{ id: me.id, username: me.username, display_name: me.display_name || me.username, avatar: me.avatar || null, color: me.color || null, token }, ...l.filter(a => a.id !== me.id)].slice(0, MAX));
}
export const forgetAccount = (id) => store(accounts().filter(a => a.id !== id));
export const forgetToken = (token) => token && store(accounts().filter(a => a.token !== token));
// O que fica no navegador ao trocar de conta: o que é do aparelho (sessões guardadas, versão do app, aparelho de login,
// diagnóstico de voz, avisos de instalar/atualizar, layout da janela). Todo o resto (rascunhos, última conversa, abas,
// pastas recolhidas, ajustes da conta, recentes da busca, pedido de aviso do app…) sai: a próxima conta não vê nada da
// anterior. Dos ajustes (lc_prefs), ficam só os da máquina (microfone, saída, câmera, modo leve: DEVICE_PREF_KEYS)
const KEEP = /^lc_(accounts|token|dev|desk_seen|desk_ver|sw_fail|v_.+|vcap_day|voz_.+|pwa_later|upd_later|official_later|wpe_aviso|hide_side|dshape|anstage)$/;
export function wipeAccountData(deviceKeys = []) {
  try {
    const prefs = (() => { try { return JSON.parse(localStorage.getItem('lc_prefs') || '{}') || {}; } catch { return {}; } })();
    const dev = Object.fromEntries(deviceKeys.filter(k => k in prefs).map(k => [k, prefs[k]]));
    for (const k of Object.keys(localStorage)) if (!KEEP.test(k)) localStorage.removeItem(k);
    if (Object.keys(dev).length) localStorage.setItem('lc_prefs', JSON.stringify(dev));
  } catch { /* sem armazenamento */ }
  try { for (const k of Object.keys(sessionStorage)) if (k.startsWith('lc_')) sessionStorage.removeItem(k); } catch { /* idem */ }
}
