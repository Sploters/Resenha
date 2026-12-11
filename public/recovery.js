// Códigos de recuperação (server/recovery.js): o jeito de voltar à conta quando a senha some, sem e-mail e sem outro
// aparelho logado.
//  - showRecoveryCodes: mostra os 8 códigos uma vez (logo depois de criar a conta, ou ao gerar novos), com Baixar e Copiar;
//  - recoverDialog: "Esqueceu sua senha?" → usuário, um código e a senha nova → entra (os outros aparelhos saem);
//  - recoveryCard: Configurações › Minha conta, quantos sobram e o botão de gerar novos (pede a senha).
import { h, icon, whenGone } from './util.js';
import { api, modal } from './state.js';
import { nativeApp } from './pwa.js';
import { noPassword, ownerBody, ownerNote } from './oauth.js';

const fmtDate = (t) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

export function showRecoveryCodes(codes, username) {
  const txt = () => [`Resenha — códigos de recuperação da conta @${username || ''} (${location.host})`, `Gerados em ${fmtDate(Date.now())}`, '',
    'Cada código vale uma vez. Use em "Esqueceu sua senha?" na tela de entrar.', 'Códigos gerados de novo substituem estes.', '',
    ...codes.map((c, i) => `${i + 1}. ${c}`), ''].join('\n');
  const info = h('small.rc-info', { role: 'status' });
  const download = () => {
    const a = h('a', { href: URL.createObjectURL(new Blob([txt()], { type: 'text/plain;charset=utf-8' })), download: `resenha-codigos-${username || 'conta'}.txt` });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    info.textContent = 'Arquivo baixado. Guarde num lugar seguro, fora deste aparelho se puder.';
    return false;
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(txt()); info.textContent = 'Copiado. Cole num gerenciador de senhas ou numa nota segura.'; }
    catch { info.textContent = nativeApp() ? 'Não deu para copiar aqui: tire uma foto da tela ou anote à mão.' : 'Não deu para copiar aqui: use Baixar ou anote à mão.'; }
    return false;
  };
  return new Promise((res) => {
    const m = modal('Guarde seus códigos de recuperação', 'Se esquecer a senha, cada código destrava a conta uma vez. Eles não aparecem de novo.',
      h('div.rc-box',
        h('ol.rc-grid', codes.map(c => h('li', h('code', c)))),
        h('p.rc-tip', icon('lock', 16), 'Guarde num gerenciador de senhas, numa foto ou no papel. Quem tiver um código e o seu usuário consegue trocar a sua senha.'),
        info),
      // no app Android (mobile/) o WebView não salva arquivo de blob: (não há DownloadListener), então lá fica só o Copiar
      [!nativeApp() && { label: 'Baixar', cls: 'grey', fn: download }, { label: 'Copiar', cls: 'grey', fn: copy }, { label: 'Já guardei', cls: 'green' }].filter(Boolean),
      { sticky: true, width: 'min(480px, 94vw)' });
    whenGone(m.el, () => res());
  });
}

export function recoverDialog(username, onToken) {
  const u = h('input', { name: 'username', autocomplete: 'username', maxLength: 32, value: username || '', autocapitalize: 'none', autocorrect: 'off' });
  const c = h('input.rc-code', { name: 'recovery-code', autocomplete: 'one-time-code', maxLength: 20, placeholder: 'XXXX-XXXX-XXXX', autocapitalize: 'characters', autocorrect: 'off' });
  const p = h('input', { type: 'password', name: 'new-password', autocomplete: 'new-password' });
  u.spellcheck = c.spellcheck = false;
  const err = h('div.err', { role: 'alert' });
  modal('Entrar com um código de recuperação', 'Use um dos códigos que você guardou ao criar a conta e escolha uma senha nova.',
    h('form', { onsubmit: (e) => e.preventDefault() },
      h('label.f', 'Nome de usuário', u), h('label.f', 'Código de recuperação', c),
      h('label.f', 'Senha nova', p, h('small.auth-hint', 'Pelo menos 8 caracteres. Ao entrar, os outros aparelhos saem da conta.')), err),
    [{ label: 'Cancelar', cls: 'link' }, { label: 'Trocar a senha e entrar', cls: 'green', fn: async () => {
      err.textContent = '';
      if (!u.value.trim() || !c.value.trim() || !p.value) { err.textContent = 'Preencha os três campos'; return false; }
      try {
        const r = await api('POST', '/recover', { username: u.value.trim(), code: c.value, password: p.value });
        onToken(r.token, { recovered: true, left: r.left });
      } catch (x) { err.textContent = x.message; return false; }
    } }], { width: 'min(440px, 94vw)' });
  // com o usuário já preenchido, o cursor vai direto para o código: na hora, e não num timer. Com a página ocupada, o timer
  // atrasava e tirava o cursor do campo em que a pessoa já digitava (o fim da senha nova ia parar no código)
  if (username) c.focus();
}

// a última resposta fica guardada: reabrir Minha conta mostra o texto na hora (box.done) e confere por trás (box.ready)
let lastRc = null;
export function recoveryCard(username) {
  const line = h('p.rc-status', 'Carregando…'), box = h('div.rc-card', line);
  const load = async () => {
    const s = await api('GET', '/me/recovery-codes').catch(() => null);
    if (s) lastRc = s;
    paint(s || (box.done ? lastRc : null));
  };
  const paint = (s) => {
    if (!s) { line.textContent = 'Não deu para ver os códigos agora.'; return; }
    line.textContent = !s.total ? 'Você ainda não tem códigos. Sem eles, se esquecer a senha, só dá para voltar pelo QR Code de outro aparelho logado ou pedindo ao administrador.'
      : !s.left ? 'Você já usou todos os códigos. Gere novos para ter como voltar se esquecer a senha.'
        : `${s.left} de ${s.total} códigos sem usar, gerados em ${fmtDate(s.created_at)}.`;
    line.classList.toggle('warn', !s.left);
  };
  const generate = () => {
    const p = h('input', { type: 'password', name: 'password', autocomplete: 'current-password' });
    modal('Gerar códigos novos', 'Os códigos antigos deixam de valer.', noPassword() ? ownerNote() : h('label.f', 'Senha atual', p),
      [{ label: 'Cancelar', cls: 'link' }, { label: 'Gerar', fn: async () => {
        const b = await ownerBody(p); if (!b) return false; // conta sem senha: confirma pelo Discord/Google (public/oauth.js)
        let r; try { r = await api('POST', '/me/recovery-codes', b); } catch (x) { if (noPassword()) { modal('Não deu certo', null, h('p', x.message), [{ label: 'Ok' }]); return false; } p.setCustomValidity(x.message); p.reportValidity(); setTimeout(() => p.setCustomValidity(''), 1500); return false; }
        setTimeout(() => showRecoveryCodes(r.codes, username).then(load), 0);
      } }]);
  };
  box.append(h('button.btn.grey', { type: 'button', onclick: generate }, 'Gerar códigos novos'));
  if (lastRc) { paint(lastRc); box.done = true; }
  box.ready = load();
  return box;
}
