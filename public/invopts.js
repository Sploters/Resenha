// Validade e limite de usos dos convites (server/routes/invites.js): as opções, o texto que descreve um convite e os dois
// seletores, usados no "Convidar" (rail.js inviteModal) e em Configurações do servidor › Convites (settings.js)
import { h } from './util.js';
export const AGE_OPTS = [[1800, '30 minutos'], [3600, '1 hora'], [21600, '6 horas'], [43200, '12 horas'], [86400, '1 dia'], [604800, '7 dias'], [0, 'Nunca']];
export const USE_OPTS = [[0, 'Sem limite'], [1, '1 uso'], [5, '5 usos'], [10, '10 usos'], [25, '25 usos'], [50, '50 usos'], [100, '100 usos']];
export const INV_DEFAULT = { max_age: 604800, max_uses: 0, skip_apply: false }; // 7 dias, sem limite
// quanto falta, em palavras ("6 dias", "3 horas", "20 minutos")
const left = (ms) => {
  const m = Math.max(1, Math.round(ms / 60e3)); if (m < 60) return `${m} minuto${m > 1 ? 's' : ''}`;
  const hh = Math.round(m / 60); if (hh < 48) return `${hh} hora${hh > 1 ? 's' : ''}`;
  const d = Math.round(hh / 24); return `${d} dia${d > 1 ? 's' : ''}`;
};
export const invGone = (i, now = Date.now()) => (i.expires_at && i.expires_at <= now ? 'expired' : i.max_uses > 0 && i.uses >= i.max_uses ? 'used' : null);
// linha da lista em Configurações › Convites: "Expira em 6 dias · 2 de 10 usos"
export function invDesc(i, now = Date.now()) {
  const exp = i.expires_at ? (i.expires_at <= now ? 'Expirado' : `Expira em ${left(i.expires_at - now)}`) : 'Não expira';
  const uses = i.uses || 0, used = i.max_uses ? (uses >= i.max_uses ? `Esgotado (${uses} de ${i.max_uses} usos)` : `${uses} de ${i.max_uses} usos`) : `${uses} uso${uses === 1 ? '' : 's'}`;
  return `${exp} · ${used}${i.skip_apply ? ' · Entra direto, sem pedido' : ''}`;
}
// embaixo do link no "Convidar"
export function invLinkText(i, now = Date.now()) {
  const exp = i.expires_at ? `Este link expira em ${left(i.expires_at - now)}.` : 'Este link de convite não expira.';
  const uses = i.uses || 0;
  return exp + (i.skip_apply ? ' Quem usar entra direto, sem pedido.' : '') + (i.max_uses ? ` Vale para ${i.max_uses === 1 ? '1 pessoa' : i.max_uses + ' pessoas'}${uses ? ` (${uses} já ${uses === 1 ? 'entrou' : 'entraram'})` : ''}.` : '');
}
// os dois seletores; st guarda a escolha ({ max_age, max_uses, skip_apply }). o.skip: mostra "Entra direto, sem pedido"
// (quem tem Expulsar, no modo "Pedir para entrar")
export function invPickers(st, o = {}) {
  const sel = (label, opts, k) => {
    const s = h('select', { 'data-k': k, onchange: (e) => { st[k] = +e.target.value; } }, opts.map(([v, t]) => h('option', { value: String(v) }, t)));
    s.value = String(st[k]); return h('label.inv-opt', h('span', label), s);
  };
  const skip = o.skip && h('label.inv-skip', h('input', { type: 'checkbox', 'data-k': 'skip_apply', checked: !!st.skip_apply, onchange: (e) => { st.skip_apply = e.target.checked; } }),
    h('span', 'Entra direto, sem pedido', h('small', 'Quem usar este convite não passa pelo formulário de "Pedir para entrar".')));
  return h('div.inv-opts', sel('Expira depois de', AGE_OPTS, 'max_age'), sel('Número máximo de usos', USE_OPTS, 'max_uses'), skip || '');
}
