// Tela de entrar / criar conta e "Entrar com QR Code".
// Entrar: cartão em duas colunas, com o formulário à esquerda e o QR Code à direita (some em telas estreitas).
// O QR leva ao endereço /qr/<código> deste servidor: o celular já logado abre, confirma e o computador entra sozinho
// (server/qrlogin.js). Criar conta: só o formulário.
import { h, icon, avatar, loadPublicOrigin, imgUrl } from './util.js';
import { api, modal, loginDevice } from './state.js';
import { isPhone } from './phone.js';
import { nativeApp } from './pwa.js';
import { showRecoveryCodes, recoverDialog } from './recovery.js';
import { oauthButtons, resumeOAuth } from './oauth.js';

const req = (label, input, extra) => h('label.f.auth-f', h('span.auth-l', label, h('span.auth-req', { 'aria-hidden': 'true' }, ' *')), input, extra);
// celular com toque: o teclado não abre sozinho e o Enter leva ao próximo campo (no computador nada muda)
const touch = () => isPhone() && matchMedia('(pointer: coarse)').matches;
// login e códigos: o teclado do celular não põe maiúscula, não corrige nem sublinha
const plain = (el) => { el.setAttribute('autocapitalize', 'none'); el.setAttribute('autocorrect', 'off'); el.spellcheck = false; return el; };

// ---------- QR Code ----------
let qrLib = null;
const loadQr = () => (qrLib ||= import('/vendor/qr/qrcode.js').then(m => m.default || m.qrcode));
// desenha o QR em SVG (módulos escuros sobre branco), com o ícone do Resenha no meio
async function qrSvg(text) {
  const qrcode = await loadQr();
  const q = qrcode(0, 'H'); q.addData(text); q.make(); // nível H: o ícone no meio cobre até ~30% sem atrapalhar a leitura
  const n = q.getModuleCount(), m = 2, size = n + m * 2, logo = Math.round(n * 0.22), lo = Math.floor((size - logo) / 2);
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const cx = x + m, cy = y + m;
    if (q.isDark(y, x) && !(cx >= lo - 1 && cx < lo + logo + 1 && cy >= lo - 1 && cy < lo + logo + 1)) d += `M${cx} ${cy}h1v1h-1z`;
  }
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'QR Code para entrar');
  svg.innerHTML = `<rect width="${size}" height="${size}" rx="1.5" fill="#fff"/><path d="${d}" fill="#111214" shape-rendering="crispEdges"/>`
    + `<image href="/icons/icon-192.png" x="${lo}" y="${lo}" width="${logo}" height="${logo}" preserveAspectRatio="xMidYMid meet"/>`;
  return svg;
}

// coluna do QR: gera o código, consulta o servidor e, aprovado no celular, entra com a chave recebida
function qrPanel(onToken) {
  const box = h('div.auth-qrbox'), title = h('h2', 'Entrar com QR Code'), sub = h('p');
  const col = h('div.auth-qr', box, title, sub);
  let code = null, pollKey = null, timer = null, dead = false;
  const stop = () => { clearTimeout(timer); timer = null; };
  const idle = () => { title.textContent = 'Entrar com QR Code'; sub.replaceChildren('No celular em que você já entrou no Resenha, abra o app na aba ', h('b', 'Você › Entrar no PC com QR Code'), ' (ou use a câmera do celular) e leia este código.'); };
  const expired = () => {
    stop(); box.className = 'auth-qrbox off';
    box.replaceChildren(h('button.auth-qrnew', { onclick: () => start() }, icon('refresh', 22), h('span', 'Gerar outro QR Code')));
    title.textContent = 'O QR Code expirou'; sub.textContent = 'Por segurança ele vale só 2 minutos.';
  };
  const poll = async () => {
    if (dead || !col.isConnected) return stop();
    // a consulta leva o segredo que só este aparelho recebeu (cabeçalho, fora da URL; server/qrlogin.js). 401/403: o
    // servidor não conhece mais o código (reiniciou, já entregou a chave): mostra "expirou"
    const r = await fetch(`/api/qr-login/${encodeURIComponent(code)}`, { headers: { 'X-QR-Poll': pollKey }, cache: 'no-store' })
      .then((x) => (x.status === 401 || x.status === 403 ? { state: 'expired' } : x.ok ? x.json() : null)).catch(() => null);
    if (dead || !col.isConnected) return;
    if (r?.state === 'approved' && r.token) { dead = true; return onToken(r.token); }
    if (r?.state === 'expired' || r?.state === 'canceled') return r.state === 'canceled' ? start(true) : expired();
    if (r?.state === 'scanned' && r.user) {
      box.className = 'auth-qrbox scanned'; box.replaceChildren(avatar(r.user, 72, { status: false }));
      title.textContent = `Olá, ${r.user.display_name}!`; sub.textContent = 'Confirme no celular para entrar.';
    }
    timer = setTimeout(poll, 1500);
  };
  async function start(again) {
    stop(); box.className = 'auth-qrbox loading'; box.replaceChildren(h('div.auth-spin')); idle();
    if (again) sub.textContent = 'O pedido foi recusado no celular. Leia o QR Code de novo se quiser entrar.';
    const r = await api('POST', '/qr-login').catch(() => null);
    if (!col.isConnected) return;
    if (!r?.code) { box.className = 'auth-qrbox off'; box.replaceChildren(h('button.auth-qrnew', { onclick: () => start() }, icon('refresh', 22), h('span', 'Tentar de novo'))); sub.textContent = 'Não deu para gerar o QR Code agora.'; return; }
    code = r.code; pollKey = r.poll;
    const svg = await qrSvg(`${await loadPublicOrigin()}/qr/${code}`).catch(() => null); // o celular abre pelo endereço oficial
    if (!col.isConnected) return;
    box.className = 'auth-qrbox'; box.replaceChildren(svg || h('small', 'QR Code indisponível'));
    timer = setTimeout(poll, 1500);
    setTimeout(() => { if (code === r.code && col.isConnected && box.className === 'auth-qrbox') expired(); }, Math.max(5000, r.expires_at - Date.now()));
  }
  start();
  return col;
}

// "Esqueceu sua senha?": sem e-mail de recuperação (o servidor é de vocês), então diz o que dá para fazer de verdade
function forgotHelp(username, onToken) {
  const m = modal('Esqueceu sua senha?', null, h('div.auth-forgot',
    h('p', 'O Resenha roda no servidor de vocês, então não há e-mail de recuperação. Dá para voltar de três jeitos:'),
    h('ol',
      h('li', h('b', 'Use um código de recuperação'), ' (os que você guardou ao criar a conta) e escolha uma senha nova. ',
        h('button.btn.green.rc-use', { type: 'button', onclick: () => { m.close(); recoverDialog(username, onToken); } }, 'Usar um código')),
      h('li', h('b', 'Entre com o QR Code'), ' (botão "Entrar com o celular"), lendo com o celular em que você ainda está logado. Depois troque a senha em ', h('i', 'Configurações › Minha conta'), '.'),
      h('li', h('b', 'Peça ao administrador do servidor'), ' para redefinir sua senha. Ele roda no servidor: ', h('code', 'node scripts/reset-password.mjs <usuário> <senha nova>'), '.'))),
  [{ label: 'Entendi' }]);
}

// tela de entrar que já vem no index.html (#auth com data-pre, à vista antes do JavaScript): o cartão, o formulário e o
// título ficam no lugar, sem sair da página, e ganham o resto em volta. Um título novo (ou o mesmo tirado e posto de
// volta) contava como o "maior conteúdo" de novo uns 5 s depois no 4G, mesmo com a tela à vista desde o início
function takePre(root) {
  if (!root.hasAttribute('data-pre')) return null;
  root.removeAttribute('data-pre');
  const card = root.querySelector(':scope > .pa-card'), form = card?.querySelector(':scope > .pa-form'), title = form?.querySelector(':scope > h1');
  return title ? { card, form, title } : null;
}
// mode: 'login' | 'register'; o: { invited, onToken(token) }
// convite aberto sem conta: o servidor para onde a pessoa vai (capa, ícone, nome, online), pela mesma consulta pública do
// cartão de convite (GET /api/invites/:código?peek=1). Enquanto carrega, ou se o convite não vale, fica o aviso de antes
function inviteCard(code) {
  const note = h('p.sub.invited', icon('invite', 18), 'Você foi convidado! Entre para aceitar o convite.');
  if (!code) return note;
  const box = h('div.auth-inv', note);
  api('GET', `/invites/${encodeURIComponent(code)}?peek=1`).then((r) => {
    const g = r?.guild; if (!g || r.gone) return;
    const ic = g.icon ? h('img.auth-inv-ic', { src: imgUrl(g.icon, 56), alt: '' }) : h('div.auth-inv-ic', (g.name || '?').slice(0, 2).toUpperCase());
    box.replaceChildren(
      h('div.auth-inv-cover', { style: g.banner ? { backgroundImage: `url("${imgUrl(g.banner, 420, true)}")` } : g.accent ? { background: g.accent } : null }),
      h('div.auth-inv-row', ic, h('div.auth-inv-t', h('small', 'Você foi convidado para'), h('b', g.name),
        h('span.auth-inv-n', h('i.auth-inv-dot'), `${r.online || 0} online`, h('span', ' · ' + (r.members === 1 ? '1 membro' : `${r.members || 0} membros`))))));
    box.classList.add('on');
  }, () => { });
  return box;
}

// Apresentação para quem chega em resenha.io sem conta e sem convite: o que é o Resenha e o que tem de diferente. No
// computador fica ao lado do cartão de entrar; no celular, embaixo dele (o entrar continua a 1 toque, como antes)
function landingPanel(register, login) {
  const item = (ic, t, d) => h('li', h('span.ld-ic', icon(ic, 20)), h('div', h('b', t), h('span', d)));
  return h('section.landing', { 'aria-label': 'Sobre o Resenha' },
    h('h2', 'A resenha da sua turma, num lugar só'),
    h('p.ld-sub', 'Chat, voz, vídeo e transmissão de tela com os seus amigos, no seu servidor.'),
    h('ul.ld-list',
      item('headset', 'Salas de voz sempre abertas', 'Entra e sai quando quiser, sem ligar para ninguém.'),
      item('screen', 'Transmissão de tela em até 60 fps', 'Mostre o jogo com o som dele, em até 1080p ou mais.'),
      item('play', 'Assistir junto', 'Vídeos sincronizados para todo mundo, com a voz rolando.'),
      item('gamepad', 'Bora jogar?', 'Chame a turma e veja na hora quem topa.')),
    login && h('button.btn.ld-cta', { type: 'button', onclick: register }, 'Criar uma conta'));
}

export function renderAuth(root, mode, o) {
  const pre = takePre(root);
  const login = mode === 'login', err = h('div.err', { role: 'alert' });
  const u = plain(h('input', { autocomplete: 'username', maxLength: 32, required: true, 'aria-required': 'true' }));
  // aria-label: o rótulo em volta também tem o olho, e o leitor de tela lia "Senha Mostrar senha". autocapitalize e
  // autocorrect: com a senha à mostra (o olho), o teclado do celular não põe maiúscula nem corrige
  const p = h('input', { type: 'password', autocomplete: login ? 'current-password' : 'new-password', required: true, 'aria-required': 'true', 'aria-label': 'Senha', autocapitalize: 'none' });
  p.spellcheck = false; p.setAttribute('autocorrect', 'off'); // atributo: a propriedade autocorrect do Chrome é sim/não, e 'off' virava ligada
  const dn = h('input', { maxLength: 32, autocomplete: 'nickname' });
  // olho de mostrar a senha, no lugar do "Confirmar senha" (um campo a mais no cadastro; auditoria de UX, item 7)
  const eye = h('button.auth-eye', { type: 'button', 'aria-label': 'Mostrar senha', 'aria-pressed': 'false', title: 'Mostrar senha', onclick: () => {
    const show = p.type === 'password'; p.type = show ? 'text' : 'password';
    eye.title = show ? 'Esconder senha' : 'Mostrar senha'; eye.setAttribute('aria-label', eye.title); eye.setAttribute('aria-pressed', String(show));
    eye.replaceChildren(icon(show ? 'eyeoff' : 'eye', 20)); p.focus();
  } }, icon('eye', 20));
  const pw = h('div.auth-pw', p, eye);
  // código de convite (server/signup.js): o campo aparece quando o servidor só aceita conta com convite, ou quando a
  // pessoa chegou por um link /convite/<código> (já preenchido)
  const code = h('input.auth-code', { maxLength: 32, autocomplete: 'off', autocapitalize: 'characters', autocorrect: 'off', value: o.signupCode || '', placeholder: 'Ex.: K7QF2M9XPA' });
  code.spellcheck = false; // spellcheck: 'false' (texto) virava true na propriedade
  const codeInfo = h('small.auth-hint'), codeBox = h('label.f.auth-f.hidden', h('span.auth-l', 'Código de convite', h('span.auth-req', { 'aria-hidden': 'true' }, ' *')), code, codeInfo);
  let regMode = 'open', recheck = 0;
  const checkCode = async () => {
    const v = code.value.trim(); codeInfo.classList.remove('ok', 'bad');
    if (!v) { codeInfo.textContent = 'Quem administra o servidor manda o código (ou um link que já preenche).'; return; }
    // muitas tentativas (429): diz quanto falta e confere de novo sozinho quando liberar (antes o aviso sumia calado)
    const r = await api('GET', '/signup/' + encodeURIComponent(v)).catch((e) => (e?.status === 429 ? { wait: Math.max(1, Math.ceil(+e.data?.retry_after || 60)) } : null)); if (code.value.trim() !== v) return;
    if (r?.wait) { codeInfo.classList.add('bad'); codeInfo.textContent = `Muitas tentativas. Confiro de novo sozinho em ${r.wait >= 60 ? Math.ceil(r.wait / 60) + ' min' : r.wait + ' s'}.`; clearTimeout(recheck); recheck = setTimeout(() => { if (code.isConnected) checkCode(); }, r.wait * 1e3 + 300); return; }
    if (!r) { codeInfo.textContent = ''; return; }
    codeInfo.classList.add(r.ok ? 'ok' : 'bad');
    codeInfo.textContent = r.ok ? (r.guild ? `Convite válido: você já entra no servidor ${r.guild}.` : 'Convite válido.') : 'Esse código não vale (errado, expirado ou já usado).';
  };
  const go = h('button.btn.block.auth-go', { type: 'submit' }, login ? 'Entrar' : 'Continuar');
  const submit = async (e) => {
    e?.preventDefault(); err.textContent = '';
    if (!u.value.trim()) { err.textContent = 'Digite seu nome de usuário'; return u.focus(); }
    if (!p.value) { err.textContent = 'Digite a senha'; return p.focus(); }
    if (!login && p.value.length < 8) { err.textContent = 'Senha muito curta (mínimo 8 caracteres)'; return p.focus(); }
    if (!login && regMode === 'invite' && !code.value.trim()) { err.textContent = 'Digite o código de convite'; return code.focus(); }
    go.disabled = true;
    try {
      const r = await api('POST', login ? '/login' : '/register', { username: u.value, password: p.value, display_name: dn.value, ...(login ? { device: loginDevice(u.value) } : {}), ...(!login && code.value.trim() ? { code: code.value.trim() } : {}) });
      // convite com servidor: o app abre direto nele, na sala onde a turma está (public/gateway.js, signupRoom)
      if (!login && r.guild_id) try { sessionStorage.setItem('lc_after_signup', r.guild_id); } catch { /* sem armazenamento: abre no início */ }
      // conta nova: os códigos de recuperação aparecem uma vez, antes de entrar (public/recovery.js). Testes automáticos
      // não ganham a janela no meio (como o tour do celular, mobile.js), a não ser que peçam (scripts/recuperacao-ui-test.mjs)
      if (!login && r.recovery_codes?.length && (!navigator.webdriver || window.__forceRecovery)) await showRecoveryCodes(r.recovery_codes, u.value.trim());
      o.onToken(r.token);
    }
    catch (x) { err.textContent = x.message; go.disabled = false; }
  };
  const swap = (e) => { e.preventDefault(); renderAuth(root, login ? 'register' : 'login', o); };
  // Entrar com Discord / Google (public/oauth.js): só os que o servidor ligou; no cadastro leva o código de convite digitado
  const oa = h('div.oa-slot');
  if (!o.qrPending) oauthButtons(o, () => code.value.trim()).then((b) => b && oa.isConnected && oa.replaceChildren(b), () => { });
  if (mode === 'login' && !renderAuth.resumed) { renderAuth.resumed = true; resumeOAuth(o).catch(() => { }); } // voltou do provedor (/?oauth=…)
  const title = login ? 'Entrar no Resenha' : 'Criar uma conta';
  const kids = [
    h('p.sub', login ? 'Sua turma está te esperando.' : 'Junte-se ao servidor dos seus amigos.'),
    o.invited && inviteCard(o.inviteCode),
    o.qrPending && h('p.sub.invited.qr', icon('phone', 18), 'Entre aqui para aprovar o login no outro aparelho.'),
    o.qrPending && openInApp(),
    req('Nome de usuário', u, !login && h('small.auth-hint', 'Seu login. É por ele que os amigos te adicionam (sem espaços).')),
    !login && h('label.f.auth-f', h('span.auth-l', 'Nome de exibição'), dn, h('small.auth-hint', 'O nome que aparece para os outros, pode ter espaço e acento. Dá para mudar depois.')),
    req('Senha', pw, login ? h('a.auth-link.auth-forgot-l', { href: '#', onclick: (e) => { e.preventDefault(); forgotHelp(u.value.trim(), o.onToken); } }, 'Esqueceu sua senha?') : h('small.auth-hint', 'Pelo menos 8 caracteres. Evite senhas comuns (como 12345678) e o seu nome de usuário.')),
    !login && codeBox, // por último: a ordem dos outros campos fica a de sempre
    err, go, oa,
    // QR Code: um botão discreto que troca o cartão pela tela do QR (antes ele ocupava meia tela até para quem nem tem conta)
    login && !o.qrPending && h('button.btn.block.auth-qrbtn', { type: 'button', onclick: () => showQr() }, icon('qrcode', 18), 'Entrar com o celular (QR Code)'),
    // primeira vez: um botão de verdade para criar a conta (o link pequeno "Registre-se" passava batido para quem nunca usou)
    login ? h('div.auth-new', h('span', 'Primeira vez no Resenha?'), h('button.btn.block.grey.auth-newbtn', { type: 'button', onclick: swap }, 'Criar uma conta'))
      : h('p.auth-switch', 'Já tem uma conta? ', h('a.auth-link', { href: '#', onclick: swap }, 'Entrar'))];
  const brand = h('div.auth-brand', h('img', { src: '/icons/icon-192.png', alt: '' }), h('span', 'Resenha'));
  let form, card;
  if (pre) {
    // a tela do index.html: o título fica onde está; o esqueleto em volta dá lugar aos campos de verdade
    ({ form, card } = pre); pre.title.textContent = title;
    form.className = 'auth-form'; form.noValidate = true; form.addEventListener('submit', submit);
    for (const c of [...form.children]) if (c !== pre.title) c.remove();
    pre.title.after(...kids.filter(Boolean));
    card.className = 'auth-card'; card.style.animation = 'none'; // já estava à vista: sem a animação de entrada
    for (const c of [...root.children]) if (c !== card && !(o.landing && c.matches('.landing'))) c.remove(); // a apresentação da casca fica (não pula)
    card.before(brand);
  } else {
    form = h('form.auth-form', { onsubmit: submit, novalidate: true }, h('h1', title), ...kids);
    card = h('div.auth-card', form);
    root.replaceChildren(brand, card);
  }
  // apresentação do Resenha ao lado do cartão (sem convite, QR nem código de cadastro): o formulário não muda
  const ldOn = !!o.landing && !o.qrPending, ldOld = root.querySelector(':scope > .landing');
  root.classList.toggle('has-landing', ldOn);
  if (ldOn && ldOld && pre) { // a da casca (index.html): ganha os ícones e o botão, sem trocar o elemento
    for (const s of ldOld.querySelectorAll('.ld-ic[data-ic]:empty')) s.append(icon(s.dataset.ic, 20));
    const cta = ldOld.querySelector('.ld-cta'); if (cta) { cta.hidden = !login; cta.onclick = () => renderAuth(root, 'register', o); }
  } else { ldOld?.remove(); if (ldOn) root.append(landingPanel(() => renderAuth(root, 'register', o), login)); }
  const showQr = () => card.replaceChildren(h('div.auth-qrview',
    h('button.btn.link.auth-back', { type: 'button', onclick: () => renderAuth(root, 'login', o) }, icon('chevl', 18), 'Voltar'),
    qrPanel(o.onToken)));
  // tecla Enter do teclado do celular: "Seguinte" nos campos do meio e "Ir" no último (que envia)
  const fields = () => [u, !login && dn, p, !login && !codeBox.classList.contains('hidden') && code].filter(Boolean);
  const hints = () => fields().forEach((f, i, a) => f.setAttribute('enterkeyhint', i === a.length - 1 ? 'go' : 'next'));
  hints();
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || !touch()) return;
    const f = fields(), i = f.indexOf(e.target);
    if (i >= 0 && i < f.length - 1) { e.preventDefault(); f[i + 1].focus(); }
  });
  // teclado aberto: o campo tocado fica à vista (no iPhone a tela de entrar não encolhe com o teclado)
  form.addEventListener('focusin', (e) => {
    if (!touch() || e.target.tagName !== 'INPUT') return;
    setTimeout(() => { const r = e.target.getBoundingClientRect(), vh = visualViewport?.height || innerHeight; if (e.target === document.activeElement && (r.bottom > vh - 12 || r.top < 0)) e.target.scrollIntoView({ block: 'center' }); }, 320);
  });
  if (!touch()) u.focus(); // no celular o teclado só abre quando a pessoa toca no campo
  if (!login) {
    code.addEventListener('input', () => { clearTimeout(code._t); code._t = setTimeout(checkCode, 400); });
    if (o.signupCode) { codeBox.classList.remove('hidden'); hints(); checkCode(); }
    // como este servidor aceita contas novas (o campo do código só aparece quando precisa)
    fetch('/api/server-info').then(r => r.json()).then(info => {
      if (!form.isConnected) return;
      regMode = info.registration_mode || (info.registration === false ? 'closed' : 'open');
      if (regMode === 'invite') { codeBox.classList.remove('hidden'); hints(); if (!code.value) checkCode(); }
      if (regMode === 'closed') {
        form.replaceChildren(h('h1', 'Cadastro fechado'), h('p.sub', 'Este servidor não está aceitando contas novas agora. Fale com quem administra o servidor.'),
          h('p.auth-switch', 'Já tem uma conta? ', h('a.auth-link', { href: '#', onclick: swap }, 'Entrar')));
      }
    }, () => { });
  }
}

// ---------- aprovar no celular: /qr/<código> ----------
// QR lido por outro leitor no Android: o link abre no navegador. "Abrir no app Resenha" leva o mesmo /qr/<código> para o
// app (intent com o pacote; o app declara os links /qr/ em mobile/android/.../AndroidManifest.xml). Sem o app (ou com um
// APK antigo), o Chrome volta para este endereço com ?sem-app=1 e a pessoa entra por aqui mesmo.
const APP_PKG = 'io.resenha.app';
function openInApp() {
  const code = qrCodeInUrl();
  if (!code || nativeApp() || !/Android/i.test(navigator.userAgent)) return null;
  if (new URLSearchParams(location.search).has('sem-app')) return h('p.sub.auth-noapp', 'O app Resenha não está instalado neste celular (ou está desatualizado). Entre por aqui mesmo.');
  const back = `${location.origin}/qr/${code}?sem-app=1`;
  const href = `intent://${location.host}/qr/${code}#Intent;scheme=https;package=${APP_PKG};S.browser_fallback_url=${encodeURIComponent(back)};end`;
  return h('a.btn.block.auth-openapp', { href }, icon('phone', 18), 'Abrir no app Resenha');
}
export const qrCodeInUrl = () => { const m = /^\/qr\/([\w-]{20,64})\/?$/.exec(location.pathname); return m ? m[1] : null; };
export async function approveQr(code, me) {
  if (qrCodeInUrl()) history.replaceState(null, '', '/' + location.hash); // o endereço volta ao normal (recarregar não repete o pedido)
  let info;
  try { info = await api('POST', `/qr-login/${encodeURIComponent(code)}/scan`); }
  catch (e) { return modal('Entrar com QR Code', null, h('p', e.message), [{ label: 'Ok' }]); }
  return new Promise((res) => {
    // "no PC" quando quem pediu é um computador (Windows, macOS, Linux; server/qrlogin.js device)
    const where = / no (Windows|macOS|Linux)$/.test(info.agent || '') ? 'no PC' : 'no outro aparelho';
    modal(`Entrar como ${me.display_name} ${where}?`, null, h('div.qr-approve',
      h('div.qra-who', avatar(me, 48, { status: false }), h('div', h('b', me.display_name), h('small', me.username))),
      h('div.qra-dev', icon('screen', 20), h('div', h('b', info.agent), h('small', 'pediu para entrar na sua conta agora'))),
      h('p.qra-warn', icon('lock', 16), 'Só confirme se foi você que abriu a tela de login nesse aparelho. Quem entrar terá acesso total à sua conta.')),
    [{ label: 'Recusar', cls: 'grey', fn: async () => { await api('POST', `/qr-login/${encodeURIComponent(code)}/cancel`).catch(() => { }); res(false); } },
      { label: 'Entrar', cls: 'green', fn: async () => { try { await api('POST', `/qr-login/${encodeURIComponent(code)}/approve`); res(true); } catch (e) { modal('Entrar com QR Code', null, h('p', e.message), [{ label: 'Ok' }]); res(false); } } }], { sticky: true, width: 'min(440px, 94vw)' });
  });
}
