// Boas-vindas do servidor (server/onboarding.js), a parte que o app usa desde a abertura: o estado de cada servidor (ST, carregado
// sob demanda; a versão v diz quando recarregar), a linha "Boas-vindas" no topo da lista de canais, o aviso no campo de
// mensagem enquanto as regras obrigatórias não foram aceitas e a abertura sozinha, uma vez por sessão, ao entrar num servidor
// em que a pessoa ainda não concluiu a central ligada (onbAutoOpen, chamado pela navegação).
// A página e o editor das configurações ficam em welcome.js, que só baixa quando uma das telas abre (welcomeMod).
import { h, icon } from './util.js';
import { S, tryApi, toast, can, PERM, guild, modal } from './state.js';
import { go } from './nav.js';
import { lazy } from './lazy.js';
export const welcomeMod = lazy('welcome', () => import('./welcome.js')); // carregado só quando usado (lazy.js)

export const ST = new Map(); // gid -> { config, v, me, can_edit }
const loading = new Map(), autoShown = new Set();
export const fresh = (gid) => { const st = ST.get(gid), v = guild(gid)?.onboarding?.v || 0; return st && st.v === v ? st : null; };
export function loadOnb(gid, force = false) {
  if (!force && fresh(gid)) return Promise.resolve(ST.get(gid));
  if (loading.has(gid)) return loading.get(gid);
  const p = tryApi('GET', `/guilds/${gid}/onboarding`).then(r => { loading.delete(gid); if (r) ST.set(gid, r); return r; });
  loading.set(gid, p); return p;
}
const exempt = (gid) => guild(gid)?.owner_id === S.me?.id || can(gid, PERM.MANAGE_GUILD);
// central ligada e a pessoa ainda não concluiu (ponto na linha "Boas-vindas")
export const onbPending = (gid) => { const st = fresh(gid); return !!guild(gid)?.onboarding?.enabled && !!st && !st.me?.done_at; };
// regras obrigatórias ainda não aceitas: o campo de mensagem vira um aviso (o servidor recusa o envio de qualquer jeito)
export function needsRules(gid) {
  const o = guild(gid)?.onboarding; if (!gid || !o?.require_rules || exempt(gid)) return false;
  const st = fresh(gid);
  if (!st) { loadOnb(gid).then(r => { if (r && !r.me?.rules_at && S.view.gid === gid) document.getElementById('composer-wrap')?.replaceWith(rulesLock(gid)); }); return false; }
  return !st.me?.rules_at;
}
export const rulesLock = (gid) => h('div#composer-wrap', h('div.composer-locked.onb-lock', { role: 'status' }, icon('shield', 18),
  h('span', 'Aceite as regras do servidor para participar.'), h('button.btn.sm', { type: 'button', 'data-k': 'rules-open', onclick: () => rulesModal(gid) }, 'Ler e aceitar as regras')));
// "Ler e aceitar as regras" (barra do canal e da sala, ou qualquer ação recusada com code 'rules'): as regras com o aceite,
// salvas pela mesma chamada da página (POST …/onboarding/complete). after: o que a pessoa tentava fazer (entrar na sala)
let rulesDlg = null;
export async function rulesModal(gid, after) {
  if (rulesDlg?.el.isConnected) return;
  const st = await loadOnb(gid), c = st?.config; if (!c) return;
  if (st.me?.rules_at || !c.require_rules || !c.rules?.length || exempt(gid)) return void after?.();
  const btn = h('button.btn.green', { type: 'button', disabled: true, 'data-k': 'rules-accept' }, 'Aceitar e continuar');
  const body = h('div.rules-modal', h('ol.onb-rules', c.rules.map((r, i) => h('li.onb-rule', h('span.onb-n', { 'aria-hidden': 'true' }, String(i + 1)), h('span', r)))),
    h('label.onb-accept', h('input', { type: 'checkbox', 'data-k': 'rules-check', onchange: (e) => { btn.disabled = !e.target.checked; } }), h('span', 'Li e aceito as regras')));
  const dlg = rulesDlg = modal(`Regras de ${guild(gid)?.name || 'servidor'}`, 'Para participar (conversar, reagir, entrar nas salas…), leia e aceite as regras.', body, []);
  btn.onclick = async () => {
    btn.disabled = true;
    const r = await tryApi('POST', `/guilds/${gid}/onboarding/complete`, { rules: true, answers: st.me?.answers || {} });
    if (!r) { btn.disabled = false; return; }
    ST.set(gid, { ...st, me: r.me }); dlg.close(); toast('Regras aceitas. Pode participar!'); rulesChanged(gid); after?.();
  };
  dlg.el.querySelector('.mf')?.append(h('button.btn.link', { type: 'button', onclick: () => dlg.close() }, 'Agora não'), btn);
}
const rulesChanged = (gid) => { document.querySelectorAll('.rules-vbar').forEach(b => b.remove()); if (S.view.gid === gid) import('./mainview.js').then(m => m.renderMain()); };
// liberado pela moderação ("Liberar sem aceite"): some a trava sem recarregar
export function onMeUpdate(d) { const st = ST.get(d.guild_id); if (st) ST.set(d.guild_id, { ...st, me: d.me }); rulesChanged(d.guild_id); }
// navegação entrou num servidor: na primeira vez da sessão, se a pessoa não concluiu, abre a central
export function onbAutoOpen(gid) {
  if (!guild(gid)?.onboarding?.enabled || autoShown.has(gid)) return;
  autoShown.add(gid);
  welcomeMod.load().catch(() => { }); // a página já vem junto com o estado
  loadOnb(gid).then(r => { if (r && !r.me?.done_at && S.view.gid === gid && S.view.kind === 'guild') go(gid, 'welcome'); });
}
// GUILD_ONBOARDING_UPDATE: a configuração mudou (o resumo vem no evento; o resto recarrega quando precisar)
export function onbUpdated(d) {
  const g = guild(d.guild_id); if (!g) return;
  g.onboarding = d.onboarding || null;
  // a versão que já está aqui (quem salvou os blocos recebe o próprio aviso): nada a recarregar nem redesenhar
  const st = ST.get(d.guild_id); if (st && d.onboarding && st.v === d.onboarding.v) return false;
  ST.delete(d.guild_id);
  return S.view.gid === d.guild_id;
}
// linha fixa no topo da lista de canais, em todo servidor (a página existe mesmo com a central desligada)
export function onbRow(g) {
  if (g.onboarding?.enabled && !fresh(g.id)) loadOnb(g.id).then(() => { const el = document.querySelector('#side-list .onb-row'); if (el && onbPending(g.id)) el.classList.add('pending'); });
  return h('div.ch.onb-row' + (S.view.kind === 'welcome' && S.view.gid === g.id ? '.active' : '') + (onbPending(g.id) ? '.pending' : ''),
    { role: 'button', tabIndex: 0, title: 'A entrada do servidor: quem está aqui, o que está rolando e por onde começar', onclick: () => go(g.id, 'welcome'), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(g.id, 'welcome'); } } },
    h('span.chic', icon('home', 20)), h('span.name', 'Boas-vindas'), h('i.onb-dot', { 'aria-label': 'Falta concluir' }));
}
// Para stage.js e userbar.js usarem as regras sem importar este arquivo (o import fixo prendia o activity.js a quase todo o app: static-vers-test).
S.rulesGate = { needsRules, rulesModal };
