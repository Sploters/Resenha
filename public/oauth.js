// Entrar com Discord e Google (server/oauth.js): botões na tela de login, cadastro com o nome e a foto do provedor, e em
// Minha conta vincular, desvincular e confirmar quem é (conta sem senha). Só aparece o provedor que o servidor ligou.
// Navegador: o login vai na mesma aba (volta em /?oauth=<id>); vincular e confirmar abrem uma janelinha, para a página
// (e a chamada) não recarregar. App de PC e Android: o navegador do sistema (o Google recusa WebView e o Electron), e o
// app busca o resultado com o segredo `poll`, que só ele tem.
import { h, icon } from './util.js';
import { api, modal, toast, S } from './state.js';
import { nativeApp, openOutside } from './pwa.js';
import { showRecoveryCodes } from './recovery.js';

const KEY = 'lc_oauth_flow'; // fluxo na mesma aba: { id, poll } até a volta
const NAMES = { discord: 'Discord', google: 'Google' };
const isApp = () => !!window.lcDesktop || nativeApp();
// logos oficiais, sem alteração (fonte no comentário de cada arquivo e em public/ux.css)
const LOGO = { discord: '/icons/discord-mark-white.svg', google: '/icons/google-g.svg' };
const logoImg = (p, cls = '') => h('img' + cls, { src: LOGO[p], alt: '', draggable: false });
let infoP = null;
const info = () => (infoP ||= fetch('/api/server-info').then(r => r.json()).catch(() => ({})));
export const providers = async () => (await info()).oauth || [];

const poll = (id, secret) => fetch(`/api/oauth/poll/${encodeURIComponent(id)}`, { headers: { 'X-OAuth-Poll': secret }, cache: 'no-store' })
  .then(r => r.json().then(j => (r.ok ? j : { state: 'done', kind: 'error', error: j.error || 'Pedido expirado. Tente de novo.' })), () => null);

// começa o fluxo e espera o resultado. win: janela aberta já no clique (navegador; sem ela o pop-up é bloqueado)
async function run(p, mode, { me = false, win = null, body = {} } = {}) {
  const tab = !isApp() && mode === 'login';
  let r;
  try { r = await api('POST', me ? `/oauth/${p}/start-me` : `/oauth/${p}/start`, { ...body, client: isApp() ? 'app' : 'web', tab, mode }); }
  catch (e) { win?.close(); modal(`Entrar com ${NAMES[p]}`, null, h('p', e.message), [{ label: 'Ok' }]); return null; }
  if (tab) { try { sessionStorage.setItem(KEY, JSON.stringify({ id: r.id, poll: r.poll })); } catch { /* sem armazenamento */ } location.href = r.url; return new Promise(() => { }); }
  if (isApp()) { if (!openOutside(r.url)) window.open(r.url, '_blank'); } // Android: aba do Chrome; PC: navegador do sistema
  else if (win && !win.closed) win.location.href = r.url;
  else { modal(`Entrar com ${NAMES[p]}`, null, h('p', 'O navegador bloqueou a janela do login. Libere as janelas deste site e tente de novo.'), [{ label: 'Ok' }]); return null; }
  return new Promise((done) => {
    let stop = false, t = 0;
    const m = modal(isApp() ? `Continue no navegador` : `Continue na janela do ${NAMES[p]}`, null,
      h('p.oa-wait', h('span.auth-spin'), isApp() ? `Entre com o ${NAMES[p]} no navegador que abriu e depois volte para cá.` : 'Quando terminar, a janela fecha sozinha.'),
      [{ label: 'Cancelar', cls: 'grey', fn: () => { stop = true; clearTimeout(t); win?.close(); done(null); } }], { sticky: true });
    const tick = async () => {
      if (stop) return;
      const x = await poll(r.id, r.poll);
      if (stop) return;
      if (x?.state === 'done') { stop = true; m.close(); win?.close(); return done(x); }
      // janelinha fechada sem terminar: mais duas consultas (a volta pode estar chegando) e desiste
      if (win?.closed) { win = null; t = setTimeout(async () => { const y = await poll(r.id, r.poll); if (!stop) { stop = true; m.close(); done(y?.state === 'done' ? y : null); } }, 2500); return; }
      t = setTimeout(tick, 1500);
    };
    t = setTimeout(tick, 1500);
  }).then((x) => (x ? { ...x, id: r.id, poll: r.poll } : null));
}
const popup = () => (isApp() ? null : window.open('about:blank', 'lc-oauth', 'popup,width=520,height=720'));

// ---------- tela de login ----------
export async function oauthButtons(o, code = () => '') {
  const list = await providers();
  if (!list.length) return null;
  return h('div.oa-btns', h('div.oa-or', h('span', 'ou')), ...list.map(({ id, name }) => h(`button.btn.block.oa-btn.oa-${id}`, { type: 'button', onclick: () => login(id, { ...o, signupCode: code() || o.signupCode }) }, logoImg(id, '.oa-logo'), `Entrar com ${name}`)));
}
async function login(p, o) {
  const r = await run(p, 'login');
  if (r) finish(r, o);
}
function finish(r, o) {
  if (r.kind === 'login') return o.onToken(r.token);
  if (r.kind === 'signup') return signupForm(r, o);
  modal('Não deu certo', null, h('p', r.error || 'Tente de novo.'), [{ label: 'Ok' }]);
}
// volta do provedor na mesma aba (/?oauth=<id>): busca o resultado com o segredo guardado na ida
export async function resumeOAuth(o) {
  const id = new URLSearchParams(location.search).get('oauth'); if (!id) return false;
  history.replaceState(null, '', '/' + location.hash);
  let f = null; try { f = JSON.parse(sessionStorage.getItem(KEY) || 'null'); sessionStorage.removeItem(KEY); } catch { /* sem armazenamento */ }
  if (!f || f.id !== id) return false;
  const r = await poll(f.id, f.poll);
  if (r?.state === 'done') finish({ ...r, id: f.id, poll: f.poll }, o);
  return true;
}

// cadastro com o provedor: nome de usuário (sugerido, dá para trocar), nome de exibição, foto e o convite se precisar
async function signupForm(r, o) {
  const s = r.suggest || {}, name = NAMES[s.provider] || 'provedor', inf = await info();
  const u = h('input', { name: 'username', maxLength: 32, value: s.username || '', autocomplete: 'off', autocapitalize: 'none', spellcheck: false });
  const dn = h('input', { name: 'display_name', maxLength: 32, value: s.display_name || '' });
  const code = h('input', { name: 'invite', maxLength: 64, value: o.signupCode || '', autocomplete: 'off', autocapitalize: 'none' });
  const photo = h('input', { type: 'checkbox', checked: true });
  const err = h('p.oa-err', { role: 'alert' });
  const needCode = inf.registration_mode === 'invite';
  modal(`Criar conta com o ${name}`, `Falta só escolher como você aparece no Resenha. Do ${name} guardamos só o ID da conta, nunca o e-mail.`, h('div.oa-signup',
    h('label.f', 'Nome de usuário', u, h('small.auth-hint', 'Seu login no Resenha. É por ele que os amigos te adicionam.')),
    h('label.f', 'Nome de exibição', dn),
    needCode && h('label.f', 'Código de convite', code),
    s.avatar && h('label.oa-photo', photo, ` Usar a foto do ${name}`),
    err),
  [{ label: 'Cancelar', cls: 'link' }, { label: 'Criar conta', cls: 'green', fn: async () => {
    err.textContent = '';
    const res = await fetch('/api/oauth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-OAuth-Poll': r.poll }, body: JSON.stringify({ id: r.id, username: u.value.trim(), display_name: dn.value.trim(), code: code.value.trim(), avatar: photo.checked }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { err.textContent = j.error || 'Não deu para criar a conta.'; return false; }
    if (j.guild_id) try { sessionStorage.setItem('lc_after_signup', j.guild_id); } catch { /* idem */ }
    if (j.recovery_codes?.length && !navigator.webdriver) await showRecoveryCodes(j.recovery_codes, u.value.trim());
    o.onToken(j.token);
  } }], { sticky: true, width: 'min(440px, 94vw)' });
}

// ---------- Minha conta ----------
export const noPassword = () => S.meIdent?.has_password === false;
export async function loadIdentities() { S.meIdent = await api('GET', '/me/identities').catch(() => null); return S.meIdent; }
// conta sem senha: confirma pelo provedor vinculado (vale 5 min no servidor, server/reauth.js)
export async function reauth() {
  const p = S.meIdent?.identities?.[0]?.provider; if (!p) return false;
  const r = await run(p, 'reauth', { me: true, win: popup() });
  if (r?.kind === 'reauth') return true;
  if (r) modal('Não deu certo', null, h('p', r.error || 'Tente de novo.'), [{ label: 'Ok' }]);
  return false;
}
// corpo dos pedidos que pedem a senha: { password } ou, sem senha, {} depois de confirmar pelo provedor (null: desistiu)
export async function ownerBody(pw) { return noPassword() ? ((await reauth()) ? {} : null) : { password: pw?.value ?? '' }; }
export const ownerNote = () => h('p.oa-note', `Sua conta não tem senha: para confirmar, entre de novo com o ${NAMES[S.meIdent?.identities?.[0]?.provider] || 'Discord ou o Google'}.`);

// box.ready: promessa de quando os dados chegam; box.done: já desenhado na hora (com o que S.meIdent tinha guardado).
// Minha conta espera o ready antes de se mostrar, para a página não pular com o bloco chegando depois
export function identitiesCard(onChange) {
  const box = h('div.oa-ids', h('p.oa-status', 'Carregando…'));
  const draw = async () => paint(await loadIdentities());
  const paint = (d) => {
    if (!d) { box.replaceChildren(h('p.oa-status', 'Não deu para carregar agora.')); return; }
    const linked = new Map(d.identities.map(x => [x.provider, x]));
    const ids = [...new Set([...d.providers.map(x => x.id), ...linked.keys()])];
    if (!ids.length) { box.replaceChildren(h('p.oa-status', 'Este servidor não ligou o login com Discord nem com Google.')); return; }
    box.replaceChildren(...ids.map((p) => {
      const l = linked.get(p);
      return h('div.oa-row', h('span.oa-logo.oa-' + p, logoImg(p)), h('div.oa-t', h('b', NAMES[p]), h('small', l ? `Vinculado em ${new Date(l.created_at).toLocaleDateString('pt-BR')}` : 'Não vinculado')),
        l ? h('button.btn.grey', { type: 'button', onclick: () => unlink(p) }, 'Desvincular')
          : d.providers.some(x => x.id === p) && h('button.btn', { type: 'button', onclick: () => link(p) }, 'Vincular'));
    }), noPassword() && h('p.oa-note', 'Sua conta não tem senha: você entra pelo Discord ou pelo Google. Crie uma senha abaixo para ter outro jeito de entrar.'));
    onChange?.(d);
  };
  // vincular pede a senha ou, sem senha, confirmar antes pelo provedor já vinculado (o servidor exige: server/oauth.js).
  // A janelinha do provedor abre no toque em Continuar (senão o navegador a bloqueia)
  const link = (p) => {
    const pw = h('input', { type: 'password', name: 'password', autocomplete: 'current-password' });
    const note = ownerNote();
    let confirmed = false;
    const go = async (body) => {
      const r = await run(p, 'link', { me: true, win: popup(), body });
      if (r?.kind === 'linked') { toast(`${NAMES[p]} vinculado. Agora dá para entrar com ele.`); draw(); }
      else if (r) modal('Não deu certo', null, h('p', r.error || 'Tente de novo.'), [{ label: 'Ok' }]);
    };
    modal(`Vincular o ${NAMES[p]}`, `Depois dá para entrar com o ${NAMES[p]} nesta conta.`, noPassword() ? note : h('label.f', 'Senha atual', pw),
      [{ label: 'Cancelar', cls: 'link' }, { label: 'Continuar', fn: async () => {
        if (!noPassword()) { go({ password: pw.value }); return; }
        if (!confirmed) {
          if (!(await reauth())) return false;
          confirmed = true; note.textContent = `Confirmado. Toque em Continuar e entre com o ${NAMES[p]} que você quer vincular.`; return false;
        }
        go({});
      } }]);
  };
  const unlink = (p) => {
    const pw = h('input', { type: 'password', name: 'password', autocomplete: 'current-password' });
    modal(`Desvincular o ${NAMES[p]}`, `Você deixa de entrar com o ${NAMES[p]} nesta conta.`, noPassword() ? ownerNote() : h('label.f', 'Senha atual', pw),
      [{ label: 'Cancelar', cls: 'link' }, { label: 'Desvincular', cls: 'red', fn: async () => {
        const body = await ownerBody(pw); if (!body) return false;
        try { await api('POST', `/me/identities/${p}/unlink`, body); } catch (e) { toast(e.message, true); return false; }
        toast(`${NAMES[p]} desvinculado`); draw();
      } }]);
  };
  // já carregado antes: desenha na hora e confere por trás; só redesenha se algo mudou
  const old = S.meIdent && JSON.stringify(S.meIdent);
  if (old) { paint(S.meIdent); box.done = true; box.ready = loadIdentities().then(d => { if (d && JSON.stringify(d) !== old) paint(d); }); }
  else box.ready = draw();
  return box;
}

// senha da conta sem senha: cria a primeira (confirmando pelo provedor antes)
export function createPasswordForm(done) {
  const n = h('input', { type: 'password', name: 'new-password', autocomplete: 'new-password' }), n2 = h('input', { type: 'password', name: 'new-password-2', autocomplete: 'new-password' });
  return h('form.oa-newpw', { onsubmit: (e) => e.preventDefault() }, h('input', { type: 'text', name: 'username', autocomplete: 'username', value: S.me.username, hidden: true, readOnly: true }),
    h('label.f', 'Nova senha', n), h('label.f', 'Confirmar nova senha', n2),
    h('p.oa-note', 'Sua conta ainda não tem senha. Para criar, você confirma com o Discord ou o Google. Depois dá para entrar com o nome de usuário e a senha também.'),
    h('button.btn', { type: 'button', onclick: async () => {
      if (n.value !== n2.value) return toast('As senhas não coincidem', true);
      if (!(await reauth())) return;
      try { await api('POST', '/me/password', { new: n.value }); } catch (e) { return toast(e.message, true); }
      toast('Senha criada'); n.value = n2.value = ''; await loadIdentities(); done?.();
    } }, icon('lock', 16), ' Criar senha'));
}
