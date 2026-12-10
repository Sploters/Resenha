import { h, icon, avatar, framePos, parsePos, whenGone, soundEmoji, debounce, cleanLinks, publicOrigin } from './util.js';
import { onboardingPage } from './onboarding.js';
import { recoveryCard } from './recovery.js';
import { INV_DEFAULT, invPickers, invDesc, invGone } from './invopts.js';
import { identitiesCard, createPasswordForm, noPassword, ownerBody, ownerNote } from './oauth.js';
import { QUIET_DEFAULT, quietNow } from './quiet.js';
import { S, api, tryApi, loadMembers, savePrefs, muteOn, setDevice, focusOn, setFocus, user, guild, can, perms, outranks, roleBelow, PERM, PERM_LABELS, toast, confirmBox, promptBox, modal, menu, nameOf, desktop, applyTheme, emojiPicker, channelById, roleColorMode, systemContrast, systemReduceMotion, CH_ALL, CH_LABELS, CH_VIEW } from './state.js';
import { createMic, newAudioContext, NOISE_MODES, VOICE_BITRATES, CAPTURE_METHODS, captureMode } from './voice.js';
import { profileCard } from './card.js';
import { seg, toggle, row, section, factChips, slider, qualityPanel, captureKey, comboLabel, hotkey, KEY_DEFAULTS, desktopHotkeys, infoTip, choiceCards, vrow, toggleCards, NOISE_INFO, noisePrev } from './ui.js';
import { playSound, SOUND_DEFS, soundCfg, SOUND_GROUP_VOL } from './sounds.js';
import { soundSources, addSound, editSound, playLocal, soundVol, findSound, slotPicks, setSlot, NUMPAD_SLOTS, assignKey, keyOfSound, ENTRY_SECS } from './soundboard.js';
import { applyOutput, FOCUS_TIMES, focusUntilOf, focusLabel } from './quick.js';
import { timeoutDialog, removeTimeout, banDialog, timedOutUntil, bansPage, auditPage, repPage } from './mod.js';
import { LANGS, myLang } from './translate.js';
import { SOLID_THEMES, GRADIENT_THEMES, gradientCss, decodeTheme, PROFILE_THEMES, PROFILE_THEME_GROUPS, parseColorPair, isLightPair, NAME_FONTS, NAME_EFFECTS, TWO_COLOR_EFFECTS, FIXED_COLOR_EFFECTS, styleName } from './themes.js';
import { openThemeEditor, shareTheme } from './themeeditor.js';
import { prettyName, DEFAULT_NAME_WORDS } from './chnames.js';
import { PREVIEW_TRIGGERS } from './chpreview.js';
import { MAX_VOL } from './quick.js';
import { refreshFreeze } from './freeze.js';
import { refreshAwayPause } from './awaypause.js';
import { connectionsPage } from './activity.js';
import { intentPrefsBlock } from './intents.js';
import { boraPrefsBlock } from './bora.js';
import { litePage, liteOn } from './lite.js';
import { openNativeTest } from './nativetest.js';
import { codecPanel } from './codecs.js';
import { newsPage } from './changelog.js';
import { backCloses } from './backclose.js';
import { checkAppUpdate, installAppUpdate, silentUpdate, runAppUpdate } from './appupdate.js';
import { openReport } from './diag.js';
import { openVoiceHelp, resetVoiceSettings } from './voicehelp.js';
import { storagePage, serverStoragePage } from './storagepage.js';
import { localClipsUsage, clearLocalClips, onLocalClips } from './cliplocal.js';
import { openMyClips, mb } from './myclips.js';
import { stopAllBuffers } from './clips.js';
import { openMyMessages } from './mymessages.js';
import { track, clearUx, uxOn, settingsPage } from './ux.js';
import { e2eeLoad, e2eeState, e2eeSupported, myFingerprintKey, setupModal, unlockModal, changePassModal, newKeyModal, resetModal, lockHere, setPaused } from './e2ee.js';
import { syncGlobalPtt, globalPttSupported } from './ptt.js';
import { isPhone, touchOnly } from './phone.js';

const SWATCHES = ['#4b8bff', '#5865f1', '#57f287', '#fee75c', '#eb459e', '#ed4245', '#3ba55d', '#faa61a', '#9b59b6', '#1abc9c', '#e67e22', '#3498db', '#95a5a6', '#2c2f33', '#ffffff'];
const save = () => savePrefs();

// PNG, JPG, WebP, GIF ou AVIF pelos primeiros bytes (os mesmos que o servidor aceita como capa, server/eventart.js sniff)
async function isImageBlob(f) {
  const b = new Uint8Array(await f.slice(0, 16).arrayBuffer()), t = (i, n) => String.fromCharCode(...b.slice(i, i + n));
  return (b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0xff && b[1] === 0xd8) || (t(0, 4) === 'RIFF' && t(8, 4) === 'WEBP') || t(0, 3) === 'GIF' || t(4, 7) === 'ftypavi';
}
async function uploadFile(accept = 'image/*', maxMB = 12) {
  return new Promise(res => {
    const i = h('input', { type: 'file', accept, onchange: async () => {
      const f = i.files[0]; if (!f) return res(null);
      if (f.size > maxMB * 1048576) { toast(`Arquivo muito grande (máx. ${maxMB} MB)`, true); return res(null); }
      // pedido de imagem: confere os primeiros bytes (o seletor só filtra pelo nome; um texto com nome .png passava)
      if (accept === 'image/*' && !await isImageBlob(f)) { toast('Escolha uma imagem (PNG, JPG, WebP, GIF ou AVIF)', true); return res(null); }
      try { res({ ...(await api('POST', `/upload?name=${encodeURIComponent(f.name)}`, f)), file: f }); } catch (e) { toast(e.message, true); res(null); }
    } });
    i.click();
  });
}
const uploadImage = () => uploadFile('image/*', 12);
// avatares prontos do servidor + opção de enviar uma imagem própria
// ajustar enquadramento: arraste a imagem e use o zoom; salva "x,y,zoom"
function positionEditor(kind, url, current, onSave) {
  const isAv = kind === 'avatar', p = parsePos(current);
  const img = h('img', { src: url, alt: '', draggable: false, style: { position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' } });
  const frame = h('div', { style: { position: 'relative', overflow: 'hidden', cursor: 'grab', touchAction: 'none', background: '#000', margin: '0 auto', ...(isAv ? { width: '220px', height: '220px', borderRadius: '50%' } : { width: '100%', maxWidth: '420px', aspectRatio: '3 / 1', borderRadius: '8px' }) } }, img);
  const apply = () => framePos(img, p.x.toFixed(1) + ',' + p.y.toFixed(1) + ',' + p.z.toFixed(2));
  apply();
  let drag = null;
  frame.onpointerdown = (e) => { frame.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, px: p.x, py: p.y }; frame.style.cursor = 'grabbing'; };
  frame.onpointerup = frame.onpointercancel = () => { drag = null; frame.style.cursor = 'grab'; };
  frame.onpointermove = (e) => {
    if (!drag) return; const r = frame.getBoundingClientRect();
    // arrastar para a direita mostra mais da esquerda da imagem (x diminui); o movimento útil é proporcional ao excesso da imagem
    p.x = Math.max(0, Math.min(100, drag.px - (e.clientX - drag.x) / r.width * 100));
    p.y = Math.max(0, Math.min(100, drag.py - (e.clientY - drag.y) / r.height * 100));
    apply();
  };
  const zoom = h('input', { type: 'range', min: 1, max: 3, step: 0.05, value: p.z, style: { width: '100%', marginTop: '14px' }, oninput: () => { p.z = +zoom.value; apply(); } });
  modal(isAv ? 'Ajustar avatar' : 'Ajustar banner', 'Arraste a imagem para reposicionar e use o controle para dar zoom.', h('div', frame, h('label.f', { style: { marginTop: '14px' } }, 'Zoom'), zoom),
    [{ label: 'Cancelar', cls: 'link' }, { label: 'Centralizar', cls: 'grey', fn: () => { p.x = p.y = 50; p.z = 1; zoom.value = 1; apply(); return false; } }, { label: 'Aplicar', cls: 'green', fn: () => onSave(p.x.toFixed(1) + ',' + p.y.toFixed(1) + ',' + p.z.toFixed(2)) }]);
}
async function avatarPicker(current, onPick) {
  const info = await fetch('/api/server-info').then(r => r.json()).catch(() => ({}));
  let m;
  const pick = (url) => { onPick(url, ''); m.close(); };
  // imagem própria: abre o enquadramento antes; só troca o avatar se o usuário aplicar
  const upload = async () => { const u = await uploadImage(); if (!u) return; m.close(); positionEditor('avatar', u.url, '', (pos) => onPick(u.url, pos)); };
  m = modal('Escolha seu avatar', 'Use um dos avatares prontos ou envie uma imagem sua.', h('div',
    h('div.avgrid', (info.default_avatars || []).map(url => h('button.avopt' + (url === current ? '.on' : ''), { title: 'Usar este avatar', onclick: () => pick(url) }, h('img', { src: url, alt: '' })))),
    h('button.btn', { style: { marginTop: '16px', width: '100%' }, onclick: upload }, 'Enviar uma imagem…')),
  [{ label: 'Cancelar', cls: 'link' }]);
}
const swatches = (cur, onPick) => {
  // cor personalizada: botão com a paleta (o seletor nativo fica invisível por cima); escolhida, o botão ganha a cor.
  // Marcar a seleção só troca classes/estilo: recriar o seletor fecharia o nativo no meio do arraste
  const inp = h('input', { type: 'color', name: 'custom-color', value: /^#[0-9a-f]{6}$/i.test(cur) ? cur : '#5865f2', oninput: (e) => { onPick(e.target.value); mark(e.target.value); } });
  const own = h('label.swcustom', { title: 'Cor personalizada' }, icon('palette', 18), inp);
  const dots = SWATCHES.map(s => h('i', { style: { background: s }, onclick: () => { onPick(s); mark(s); } }));
  const mark = (c) => {
    dots.forEach((d, i) => d.classList.toggle('sel', SWATCHES[i] === c));
    const mine = !!c && !SWATCHES.includes(c); own.classList.toggle('sel', mine); own.style.background = mine ? c : '';
  };
  mark(cur); return h('div.swatches', ...dots, own);
};
const card = (...k) => h('div.card2', ...k);
const msgPrev = (compact) => h('div.mp' + (compact ? '.compact' : ''), [0, 1].map(i => h('div.mp-row', !compact && h('i.mp-av'), h('div.mp-lines', h('b', { style: { width: (compact ? 30 : 40) + i * 8 + '%' } }), h('u', { style: { width: 70 - i * 18 + '%' } })))));
const hint = (t) => h('div.hintline', t); // explicação: vira um ⓘ no título da seção (compactHints)
const note = (t) => h('div.hintline.keep', t); // fica sempre à vista: aviso sério ou lista vazia
// as explicações saem do meio da tela e vão para um ⓘ ao lado do título da seção (ou da página)
function compactHints(pane) {
  for (const el of pane.querySelectorAll('.hintline:not(.keep)')) {
    const box = el.parentElement, sec = box?.classList.contains('card2') ? box.previousElementSibling : el.previousElementSibling;
    let target = sec?.matches?.('h3.sec, h2') ? sec : null;
    if (!target && box?.firstElementChild?.matches?.('h2')) target = box.firstElementChild; // dica solta na página: no título dela
    if (!target || target.querySelector(':scope > .itip')) continue;
    target.append(infoTip([...el.childNodes]));
    el.remove();
  }
}

// ============================ shell ============================
const USER_GROUPS = [
  ['Você', [['account', 'Minha conta', 'senha usuário nome excluir'], ['privacy', 'Privacidade e segurança', 'amizade sessões dispositivos links bloqueados apagar mensagens em massa estatísticas telemetria uso anônimo'], ['connections', 'Contas vinculadas', 'steam jogos atividade vincular conta']]],
  ['Visual', [['appearance', 'Aparência', 'tema cor fonte compacto hora'], ['accessibility', 'Acessibilidade', 'movimento contraste saturação cores dos cargos tema de perfil animações sistema windows'], ['lite', 'Modo leve', 'desempenho otimizar leve fps jogo cpu gpu rápido pesado']]],
  ['Voz e vídeo', [['voice', 'Voz e vídeo', 'microfone ruído eco câmera dispositivo bitrate'], ['stream', 'Transmissão', 'tela resolução fps qualidade codec codecs h264 hevc av1 vp9 placa de vídeo'], ['clips', 'Clipes', 'clipe gravar atalho duração 2 minutos fps 60 120 quadros codificação placa armazenamento aparelho local compartilhar'], ['sounds', 'Sons', 'efeitos silenciar ensurdecer entrar sair'], ['soundboard', 'Soundboard', 'sons pad meme']]],
  ['Aplicativo', [['notifications', 'Notificações', 'avisos menção silenciar servidor'], ['storage', 'Armazenamento', 'espaço cache memória limpar mídias apagar arquivos celular disco cheio'], ['keys', 'Atalhos', 'teclas push-to-talk mutar'], ['extras', 'Recursos extras', 'plugins imagem lente zoom galeria prévia canal nomes volume amplificar links rastreio utm duplo clique responder editar celular plataforma amizade desfeita'], ['advanced', 'Avançado', 'desenvolvedor exportar importar redefinir']]],
  ['Ajuda', [['news', 'Novidades', 'novidades atualização changelog o que mudou versão'], ['fromdiscord', 'Vindo do Discord?', 'discord migrar migração importar onde fica equivalente nitro'], ['report', 'Relatar um problema', 'bug erro problema relatório suporte ajuda travou log diagnóstico']]],
];
const NAV_ICONS = { onboarding: 'home', users: 'users', signup: 'invite', servers: 'grid', uxstats: 'sliders', health: 'bolt', storage: 'file', account: 'user', profile: 'sparkle', privacy: 'shield', connections: 'link', appearance: 'palette', accessibility: 'eye', lite: 'bolt', voice: 'mic', stream: 'screen', clips: 'clip', sounds: 'vol', soundboard: 'soundboard', notifications: 'bell', keys: 'keyboard', extras: 'star', advanced: 'sliders', news: 'news', fromdiscord: 'compass', report: 'warn', app: 'layout',
  overview: 'gear', channels: 'hash', roles: 'tag', emojis: 'smile', members: 'users', bans: 'shield', reputation: 'star', audit: 'clock', invites: 'invite', access: 'lock', template: 'copy' };
const SERVER_PAGES = [['overview', 'Visão geral', 'nome ícone banner dono'], ['channels', 'Canais', 'ordem renomear'], ['roles', 'Cargos', 'permissões'], ['emojis', 'Emojis', ''], ['sounds', 'Soundboard do servidor', 'sons áudio'], ['members', 'Membros', 'expulsar banir castigo'], ['bans', 'Banimentos', 'banir desbanir'], ['reputation', 'Reputação', 'spam trolls denúncia limite soft-mute comunidade'], ['audit', 'Registro de auditoria', 'log moderação histórico'], ['invites', 'Convites', 'link validade expira usos limite'], ['access', 'Acesso', 'entrar como entram só por convite modo'], ['onboarding', 'Boas-vindas', 'onboarding regras entrada novos membros perguntas interesses cargos canais recomendados'], ['template', 'Modelo do servidor', 'modelo template link estrutura copiar sincronizar'], ['storage', 'Armazenamento', 'espaço disco mídias apagar antigas expirar']];

const SETTINGS_KINDS = ['account', 'profile', 'privacy', 'connections', 'appearance', 'accessibility', 'voice', 'stream', 'clips', 'sounds', 'soundboard', 'notifications', 'keys', 'extras', 'advanced', 'app', 'lite', 'news', 'fromdiscord', 'report', 'storage', 'uxstats', 'health', 'users', 'signup', 'servers'];
// Celular (até 640 px): a lista de seções ocupa a tela toda; tocar numa abre a seção na tela toda, com ‹ e o nome no
// topo, e o voltar do celular (ou o ‹) volta para a lista; o X na lista fecha. kind 'home' (aba Você) abre na lista.
// No computador nada muda
export function openSettings(kind, ctx) {
  const prev = document.getElementById('settings');
  if (prev?._reuse?.(kind, ctx)) return; // celular: já aberta, só troca a seção (sem fechar e abrir de novo no histórico)
  if (prev) (prev._close ? prev._close('swap') : prev.remove()); // abrir de novo: fecha direito a anterior (solta os ouvintes; a entrada do voltar fica para esta)
  const phone = isPhone();
  const root = h('div#settings' + (phone ? '.mset' : '')), pane = h('div.pane'), nav = h('div.nav');
  let secBack = null;
  const toList = () => { const b = secBack; secBack = null; root.classList.remove('sub'); b?.(); };
  const head = phone && h('div.mset-head', h('button.ibtn.mset-back', { type: 'button', 'aria-label': 'Voltar', title: 'Voltar', onclick: toList }, icon('chevl', 24)), h('b.mset-t'));
  const content = phone ? h('div.content', head, pane) : h('div.content', pane);
  // a seção ganha uma entrada no histórico por cima da das configurações: voltar mostra a lista
  const enterSection = (key) => {
    if (!phone) return;
    head.querySelector('.mset-t').textContent = key === 'profile' ? 'Perfil' : pageLabel(key);
    root.classList.add('sub');
    if (!secBack) secBack = backCloses(() => { secBack = null; root.classList.remove('sub'); });
  };
  const cleanups = []; const reg = (f) => cleanups.push(f);
  // how: 'back' = fechou pelo voltar do navegador; 'swap' = outra tela de configurações abre no lugar
  const close = (how) => { settingsPage(null, { closing: true }); if (secBack) { const b = secBack; secBack = null; b(how === 'swap'); } if (how !== 'back') unBack(how === 'swap'); cleanups.forEach(f => f()); cleanups.length = 0; root.remove(); document.removeEventListener('keydown', esc); document.removeEventListener('lite-changed', onLite); document.dispatchEvent(new Event('settings-closed')); };
  // (antes o ouvinte de "modo leve mudou" só saía quando o modo leve mudava: segurava a tela inteira na memória a cada abertura)
  const onLite = () => drawNav();
  const esc = (e) => { if (e.key === 'Escape' && !document.getElementById('tedit') && !document.querySelector('.backdrop:not(.leaving)') && !pane.querySelector('.capturing') && !document.querySelector('.popout,.menu,.emoji-picker')) close(); };
  const isServer = kind === 'server', gid = ctx?.gid;
  const R = {
    account: () => accountPage(close), profile: () => profilePage(), privacy: (r) => privacyPage(r), connections: (r) => connectionsPage(r), appearance: () => appearancePage(), accessibility: () => accessibilityPage(),
    voice: (r) => voicePage(ctx, r), stream: () => streamPage(), clips: (r) => clipsPage(r), sounds: () => soundsPage(), soundboard: () => soundboardPage(), notifications: () => notificationsPage(), keys: () => keysPage(), extras: () => extrasPage(ctx), advanced: () => advancedPage(ctx), storage: () => (isServer ? serverStoragePage(gid) : storagePage()), news: () => newsPage(), report: () => reportPage(), app: () => appPage(), lite: () => litePage(ctx),
    // painel de estatísticas de uso: só o administrador da instalação vê (carregado sob demanda)
    fromdiscord: () => { const box = h('div', h('h2', 'Vindo do Discord?'), h('p.ux-empty', 'Carregando…')); import('./fromdiscord.js').then(m => box.replaceWith(m.fromDiscordPage())); return box; }, // guia de quem chega do Discord (carregado sob demanda)
    health: () => { const box = h('div', h('h2', 'Saúde do servidor'), h('p.ux-empty', 'Carregando…')); import('./health.js').then(m => box.replaceWith(m.healthPage())); return box; },
    uxstats: () => { const box = h('div', h('h2', 'Estatísticas de uso'), h('p.ux-empty', 'Carregando…')); import('./uxstats.js').then(m => box.replaceWith(m.uxStatsPage())); return box; },
    servers: () => { const box = h('div', h('h2', 'Servidores'), h('p.ux-empty', 'Carregando…')); import('./adminusers.js').then(m => box.replaceWith(m.adminServersPage())); return box; }, // todos os servidores (server/admin.js)
    signup: () => { const box = h('div', h('h2', 'Convites de cadastro'), h('p.ux-empty', 'Carregando…')); import('./adminusers.js').then(m => box.replaceWith(m.adminSignupPage())); return box; }, // cadastro por convite (server/signup.js)
    users: () => { const box = h('div', h('h2', 'Usuários'), h('p.ux-empty', 'Carregando…')); import('./adminusers.js').then(m => box.replaceWith(m.adminUsersPage())); return box; }, // gerenciamento de contas (server/admin.js)
    template: () => { const box = h('div', h('h2', 'Modelo do servidor'), h('p.ux-empty', 'Carregando…')); import('./templates.js').then(m => box.replaceWith(m.templatePage(gid))); return box; }, // link de modelo (server/templates.js)
    overview: () => overviewPage(gid), channels: () => channelsPage(gid), roles: () => rolesPage(gid), emojis: () => emojisPage(gid), sounds_srv: () => serverSoundsPage(gid), members: () => membersPage(gid), bans: () => bansPage(gid), reputation: () => repPage(gid), audit: () => auditPage(gid), invites: () => invitesPage(gid), access: () => accessPage(gid), onboarding: () => onboardingPage(gid),
  };
  const sKey = (k) => (isServer && k === 'sounds' ? 'sounds_srv' : k);
  let current;
  // telemetria: nome da página (para "abriu e saiu em menos de 2 s")
  const pageLabel = (k) => k === 'profile' ? 'Perfil' : [...USER_GROUPS, ['', SERVER_PAGES], ['', [['app', 'Aplicativo (desktop)'], ['uxstats', 'Estatísticas de uso'], ['health', 'Saúde do servidor'], ['users', 'Usuários'], ['signup', 'Convites de cadastro'], ['servers', 'Servidores']]]].flatMap(([, l]) => l).find(([x]) => x === k)?.[1] || k;
  const show = (key, initial = false) => { settingsPage(pageLabel(key), { initial }); cleanups.forEach(f => f()); cleanups.length = 0; current = key; pane.replaceChildren(); pane.replaceChildren(R[sKey(key)](reg)); compactHints(pane); nav.querySelectorAll('.ni, .nme').forEach(n => n.classList.toggle('active', n.dataset.k === key)); content.scrollTop = 0; if (!initial) enterSection(key); };
  // o Chrome achava que a busca era o campo de usuário (vem antes das senhas de "Minha conta") e a preenchia sozinho:
  // a lista filtrava pelo nome e sumiam todas as abas. Agora a busca se declara busca e texto que entra sem foco é descartado.
  const search = h('input.nsearch', { type: 'search', name: 'settings-search', autocomplete: 'off', spellcheck: false, 'aria-label': 'Buscar configuração', placeholder: 'Buscar configuração…', oninput: () => { if (document.activeElement !== search) search.value = ''; drawNav(); } });
  // só toque: sem a seção Atalhos (teclas do teclado)
  const touch = touchOnly();
  const groups = isServer ? [[guild(gid)?.name || 'Servidor', SERVER_PAGES]] : USER_GROUPS.map(([t, l]) => [t, desktop && t === 'Aplicativo' ? [...l, ['app', 'Aplicativo (desktop)', 'iniciar bandeja hardware']] : touch ? l.filter(([k]) => k !== 'keys') : l]);
  // Administração (só o administrador da instalação): o servidor diz se é; a lista ganha a seção quando a resposta chega
  const ADMIN_GROUP = ['Administração', [['health', 'Saúde do servidor', 'monitoramento cpu memória ram disco rede upload banda sfu worker erros logs alertas vps'], ['uxstats', 'Estatísticas de uso', 'telemetria estatísticas uso dados painel admin cliques funil'], ['users', 'Usuários', 'contas usuários banir suspender excluir apagar conta senha redefinir esqueceu sessões admin'], ['signup', 'Convites de cadastro', 'convite código cadastro registro criar conta fechar abrir cadastro admin'], ['servers', 'Servidores', 'servidores todos excluir entrar admin']]];
  if (!isServer && S.uxAdmin) groups.push(ADMIN_GROUP);
  if (!isServer && S.uxAdmin === undefined) tryApi('GET', '/ux/access').then(r => { S.uxAdmin = !!r?.admin; if (S.uxAdmin && root.isConnected && !groups.includes(ADMIN_GROUP)) { groups.push(ADMIN_GROUP); drawNav(); } });
  let emptyT = 0;
  const drawNav = () => {
    const q = search.value.trim().toLowerCase();
    // telemetria: busca que não achou nada (o termo, depois de a pessoa parar de digitar por 1,5 s)
    clearTimeout(emptyT);
    if (q && !groups.some(([, items]) => items.some(([, l, kw]) => (l + ' ' + kw).toLowerCase().includes(q)))) emptyT = setTimeout(() => track('settings_search_empty', q.slice(0, 40), { once: true }), 1500);
    const meCard = !isServer && S.me && (!search.value.trim() || /perf|avatar|banner|bio|pronom|status/i.test(search.value)) && h('div.nme' + (current === 'profile' ? '.active' : ''), { 'data-k': 'profile', title: 'Editar perfil', onclick: () => show('profile') }, avatar(S.me, 40), h('div.nme-t', h('b', S.me.display_name), h('small', 'Editar perfil')), icon('edit', 16));
    // o campo de busca é o mesmo elemento, mas mudá-lo de lugar no DOM tira o foco: sem isto só a 1ª letra entrava
    const typing = document.activeElement === search, caret = search.selectionStart;
    queueMicrotask(() => { if (typing && search.isConnected && document.activeElement !== search) { search.focus(); search.setSelectionRange(caret, caret); } });
    // celular/toque: o leitor de QR para entrar no PC fica logo abaixo do perfil (public/qrscan.js; a câmera só liga no toque)
    const qrBtn = !isServer && S.me && (phone || touch) && (!q || /qr|pc|computador|entrar|login|c[aâ]mera|celular/i.test(q)) && h('button.nqr', { type: 'button', onclick: () => import('./qrscan.js').then(m => m.scanLoginQr()) },
      icon('qrcode', 22), h('span', h('b', 'Entrar no PC com QR Code'), h('small', 'Leia o QR da tela de login do computador')));
    nav.replaceChildren(h('div.ninner', meCard, qrBtn, search, ...groups.flatMap(([title, items]) => {
      const list = items.filter(([k, l, kw]) => !q || (l + ' ' + kw).toLowerCase().includes(q));
      return list.length ? [h('h6', title), ...list.map(([k, l]) => h('div.ni' + (k === current ? '.active' : ''), { 'data-k': k, onclick: () => show(k) }, icon(NAV_ICONS[sKey(k) === 'sounds_srv' ? 'soundboard' : k] || 'dot', 18), h('span.nl', l), k === 'lite' && liteOn() && h('span.nlite', { title: 'O modo leve está ligado neste computador' }, 'Ativo')))] : [];
    }), !isServer && h('div', { style: { height: '1px', background: 'var(--divider)', margin: '10px 8px' } }),
    !isServer && h('div.ni.danger', { onclick: async () => { if (await confirmBox('Sair', 'Deseja sair da sua conta?', 'Sair')) ctx.logout(); } }, icon('logout', 18), h('span.nl', 'Sair')),
    h('div.nfoot', 'Resenha' + (desktop ? ' Desktop' : ' Web'))));
  };
  root.append(nav, content, h('button.close', { onclick: close, title: 'Fechar (Esc)' }, icon('x', 20), h('small', 'ESC')));
  document.getElementById('layer').append(root); document.addEventListener('keydown', esc);
  const first = isServer ? (['storage', 'onboarding', 'invites', 'access'].includes(ctx?.page) ? ctx.page : 'overview') : (SETTINGS_KINDS.includes(kind) ? kind : 'account');
  current = first; drawNav(); show(first, true);
  root._close = close;
  const unBack = backCloses(() => close('back')); whenGone(root, () => { const b = secBack; secBack = null; b?.(); unBack(); }); // voltar do navegador/celular fecha as configurações
  if (phone && kind !== 'home') enterSection(first); // abriu numa seção (Editar perfil, Notificações…): ‹ volta para a lista
  root._reuse = (k) => { if (!phone || isServer || k === 'server' || !root.isConnected) return false; if (k === 'home') toList(); else show(SETTINGS_KINDS.includes(k) ? k : 'account'); return true; };
  document.addEventListener('lite-changed', onLite);
}

// ============================ Conta ============================
function accountPage(close) {
  const me = S.me;
  // Entrar com Discord / Google (public/oauth.js); conta criada por eles e sem senha: "Criar senha" no lugar de "Alterar"
  const pwSlot = h('div', passwordForm());
  const idSec = section('Entrar com Discord ou Google'), idCard = card(note('Entre com um clique, sem digitar a senha. Do Discord e do Google guardamos só o ID da conta, nunca o e-mail.'), identitiesCard((d) => {
    idSec.hidden = idCard.hidden = !d.providers.length && !d.identities.length;
    if (!d.has_password && !pwSlot.querySelector('.oa-newpw')) pwSlot.replaceChildren(createPasswordForm(() => pwSlot.replaceChildren(passwordForm())));
  }));
  idSec.hidden = idCard.hidden = true;
  return h('div', h('h2', 'Minha conta'),
    card(h('div.accrow', avatar(me, 80), h('div', h('div.big', me.display_name), h('div.mut', '@' + me.username))),
      vrow('Nome de usuário', '@' + me.username, h('button.btn.grey', { onclick: usernameDialog }, 'Alterar')),
      vrow('Nome de exibição', me.display_name, h('button.btn.grey', { onclick: async () => { const n = await promptBox('Nome de exibição', 'Como você aparece para os outros', me.display_name, 'Salvar'); if (n) { await tryApi('PATCH', '/me', { display_name: n }); toast('Nome atualizado'); } } }, 'Editar'))),
    idSec, idCard, section('Senha'), card(pwSlot),
    section('Códigos de recuperação'), card(note('Para voltar à conta se esquecer a senha: cada código vale uma vez, em "Esqueceu sua senha?".'), recoveryCard(me.username)),
    section('Remoção da conta'), card(note('Excluir apaga de vez seu perfil, suas mensagens e seus arquivos. Servidores que você criou passam para o membro mais antigo (ou são apagados, se só você estiver neles). Não dá para desfazer.'), h('button.btn.red', { onclick: () => deleteDialog(close) }, 'Excluir conta')));
}
// prazo real das cópias de segurança (server/backup.js: uma por dia, ficam as 7 mais novas; as de cada atualização do
// servidor saem com 7 dias, menos a mais recente: deploy/servidor.sh podar_backups); o mesmo no PRIVACIDADE.md
const BACKUP_NOTE = 'As cópias de segurança do servidor ainda guardam esses dados por até 7 dias; depois somem sozinhas (só a cópia mais recente de uma atualização do servidor fica até sair outra).';
function passwordForm() {
  const o = h('input', { type: 'password', name: 'current-password', autocomplete: 'current-password' }), n = h('input', { type: 'password', name: 'new-password', autocomplete: 'new-password' }), n2 = h('input', { type: 'password', name: 'new-password-confirm', autocomplete: 'new-password' });
  // dentro de um form com o usuário (escondido): o gerenciador de senhas preenche aqui, e não na busca das configurações
  return h('form', { onsubmit: (e) => e.preventDefault(), autocomplete: 'on' }, h('input', { type: 'text', name: 'username', autocomplete: 'username', value: S.me.username, hidden: true, readOnly: true }),
    h('label.f', 'Senha atual', o), h('label.f', 'Nova senha', n), h('label.f', 'Confirmar nova senha', n2),
    note('Pelo menos 8 caracteres, fora das senhas mais comuns. Ao trocar, os outros aparelhos saem da conta (este continua).'),
    h('button.btn', { type: 'button', onclick: async () => { if (n.value !== n2.value) return toast('As senhas não coincidem', true); const r = await tryApi('POST', '/me/password', { old: o.value, new: n.value }); if (r) { toast(r.ended ? `Senha alterada! ${r.ended} outro${r.ended > 1 ? 's aparelhos saíram' : ' aparelho saiu'} da conta.` : 'Senha alterada!'); o.value = n.value = n2.value = ''; } } }, 'Alterar senha'));
}
function usernameDialog() {
  const u = h('input', { name: 'username', autocomplete: 'off', value: S.me.username, maxLength: 32 }), p = h('input', { type: 'password', name: 'password', autocomplete: 'current-password' });
  modal('Alterar nome de usuário', 'Seus amigos usam esse nome para te adicionar.', h('div', h('label.f', 'Novo nome de usuário', u), noPassword() ? ownerNote() : h('label.f', 'Senha atual', p)),
    [{ label: 'Cancelar', cls: 'link' }, { label: 'Salvar', fn: async () => { const b = await ownerBody(p); if (!b) return false; if (await tryApi('POST', '/me/username', { username: u.value, ...b })) toast('Nome de usuário alterado'); else return false; } }]);
}
// confirmação forte: o aviso do que some, digitar o nome de usuário e a senha (sem senha: confirmar pelo Discord/Google)
function deleteDialog(close) {
  const p = h('input', { type: 'password', name: 'password', autocomplete: 'current-password' });
  const un = h('input', { name: 'confirm-username', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, maxLength: 32 });
  modal('Excluir conta', 'Não dá para desfazer.', h('div.del-acc',
    h('p', 'Isto apaga de vez: seu perfil e sua foto, todas as suas mensagens (em servidores e DMs, sem deixar aviso), seus arquivos e anexos, suas reações, os vínculos com Discord e Google, as conversas que você importou do Discord (com as falas dos outros) e as sessões em todos os aparelhos. Servidores que você criou passam para o membro mais antigo; se só você estiver neles, são apagados.'),
    h('p', BACKUP_NOTE),
    h('label.f', `Digite seu nome de usuário (${S.me.username}) para confirmar`, un),
    noPassword() ? ownerNote() : h('label.f', 'Senha', p)),
  [{ label: 'Cancelar', cls: 'link' }, { label: 'Excluir minha conta para sempre', cls: 'red', fn: async () => {
    if (un.value.trim().toLowerCase() !== String(S.me.username).toLowerCase()) { toast('Digite o seu nome de usuário para confirmar.', true); return false; }
    const b = await ownerBody(p); if (!b) return false;
    if (await tryApi('POST', '/me/delete', { ...b, username: un.value.trim() })) { localStorage.removeItem('lc_token'); location.reload(); } else return false;
  } }]);
}

// ============================ Perfil ============================
function profilePage({ full } = {}) {
  const me = S.me;
  const base = () => ({ name_style: me.name_style ? { ...me.name_style } : null, theme_primary: me.theme_primary || null, theme_accent: me.theme_accent || null, display_name: me.display_name, avatar: me.avatar, banner: me.banner, avatar_pos: me.avatar_pos || '', banner_pos: me.banner_pos || '', color: me.color, banner_color: me.banner_color || me.color, pronouns: me.pronouns || '', bio: me.bio || '', custom_status: me.custom_status || '', status_emoji: me.status_emoji || '' });
  const d = base(), wrap = h('div.profile-ed'), prevBox = h('div.preview'), bar = h('div.savebar.hidden');
  const draft = () => ({ ...me, ...d, status: S.me.status || 'online' }); // a prévia mostra a presença atual (S.me é trocado a cada mudança)
  const redraw = () => { prevBox.replaceChildren(h('div.popout.static', profileCard(draft(), { accent: d.banner ? null : d.banner_color, onEditAvatar: editAvatar, onEditBanner: editBanner }))); };
  const touch = () => { bar.classList.remove('hidden'); redraw(); };
  const changeAvatar = () => avatarPicker(d.avatar, (url, pos) => { d.avatar = url; d.avatar_pos = pos; touch(); });
  const editAvatar = (av) => { const r = av.getBoundingClientRect(); menu({ preventDefault() {}, clientX: r.left, clientY: r.bottom + 6 }, [{ label: 'Trocar avatar', fn: changeAvatar },
    d.avatar && { label: 'Ajustar avatar', fn: () => positionEditor('avatar', d.avatar, d.avatar_pos, (v) => { d.avatar_pos = v; touch(); }) },
    d.avatar && { label: 'Remover avatar', danger: true, fn: () => { d.avatar = null; touch(); } }]); };
  const changeBanner = async () => { const u = await uploadImage(); if (u) positionEditor('banner', u.url, '', (v) => { d.banner = u.url; d.banner_pos = v; touch(); }); };
  const editBanner = (e) => menu({ preventDefault() {}, clientX: e.clientX, clientY: e.clientY }, [{ label: 'Trocar banner', fn: changeBanner },
    d.banner && { label: 'Ajustar banner', fn: () => positionEditor('banner', d.banner, d.banner_pos, (v) => { d.banner_pos = v; touch(); }) },
    d.banner && { label: 'Remover banner', danger: true, fn: () => { d.banner = null; touch(); } }]);
  const bind = (key, input) => { input.value = d[key]; input.oninput = () => { d[key] = input.value; touch(); }; return input; };
  const emojiBtn = h('button.btn.grey', { style: { minWidth: '44px' }, title: 'Escolher emoji', onclick: (e) => emojiPicker(e.currentTarget, (em) => { d.status_emoji = em.startsWith('<:') ? '' : em; emojiBtn.replaceChildren(d.status_emoji || icon('smile', 20)); touch(); }, { noCustom: true }) }, d.status_emoji || icon('smile', 20));
  const themeCard = profileThemeCard(d, touch);
  // atalho de tema embaixo da prévia: o editor completo fica na coluna da esquerda
  const quick = h('div.pquick', h('div.fh', 'Tema rápido'), h('div.pqrow', PROFILE_THEMES.filter((t, i) => i % 3 === 0).slice(0, 12).map(t => h('button', { title: t.name, style: { background: `linear-gradient(${t.p}, ${t.a})` }, onclick: () => themeCard._set(t.p, t.a) })),
    h('button.pqmore', { title: 'Ver todos os temas', onclick: () => themeCard.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, '+')));
  const left = h('div.col',
    card(h('label.f', 'Nome de exibição', bind('display_name', h('input', { maxLength: 32 }))),
      h('label.f', 'Cor do avatar'), swatches(d.color, (c) => { d.color = c; touch(); }), h('label.f', { style: { marginTop: '16px' } }, 'Cor do banner / destaque'), swatches(d.banner_color, (c) => { d.banner_color = c; touch(); }), hint('Com tema do perfil ativo, o banner sem imagem usa a cor principal do tema.')),
    themeCard,
    nameStyleCard(d, touch),
    card(h('label.f', 'Status personalizado'), h('div.btns', emojiBtn, bind('custom_status', h('input', { maxLength: 100, placeholder: 'O que você está fazendo?', style: { flex: 1, background: 'var(--bg-tert)', border: 0, borderRadius: '3px', padding: '10px', minWidth: 0 } }))),
      h('label.f', { style: { marginTop: '16px' } }, 'Presença', seg({ online: 'Online', idle: 'Ausente', dnd: 'Não perturbe', invisible: 'Invisível' }, S.me.status, async (v) => { if (await tryApi('PATCH', '/me', { status: v })) { S.me = { ...S.me, status: v }; redraw(); } })),
      h('label.f', { style: { marginTop: '16px' } }, 'Sobre mim', bind('bio', h('textarea', { rows: 4, maxLength: 300 })))));
  bar.append(h('span', 'Cuidado — você tem alterações não salvas!'), h('div.btns', h('button.btn.link', { onclick: () => { Object.assign(d, base()); bar.classList.add('hidden'); redraw(); wrap.replaceWith(profilePage({ full })); } }, 'Redefinir'),
    h('button.btn.green', { onclick: async () => { const r = await tryApi('PATCH', '/me', { display_name: d.display_name, avatar: d.avatar || '', banner: d.banner || '', avatar_pos: d.avatar_pos || '', banner_pos: d.banner_pos || '', color: d.color, banner_color: d.banner_color, pronouns: d.pronouns, bio: d.bio, custom_status: d.custom_status, status_emoji: d.status_emoji, theme_primary: d.theme_primary || '', theme_accent: d.theme_accent || '', name_style: d.name_style }); if (r) { toast('Perfil salvo!'); bar.classList.add('hidden'); } } }, 'Salvar alterações')));
  wrap.append(h('h2', 'Perfil'), h('div.pgrid', left, h('div.col', quick, h('div.fh', 'Prévia'), prevBox)), bar);
  redraw(); return wrap;
}
// "perfil completo": estilos à esquerda (avatar, banner, cores, tema, estilo do nome) e a prévia do cartão à direita
export function openFullProfile() {
  modal('Seu perfil completo', 'Edite avatar, banner, tema e informações. A prévia mostra como os outros veem o seu perfil.', profilePage({ full: true }), [{ label: 'Fechar', cls: 'link' }], { width: '1040px' });
}

// estilo do nome: fonte, efeito e até duas cores; a prévia ao lado mostra o resultado
function nameStyleCard(d, touch) {
  const box = h('div.nstyle'), name = () => d.display_name || S.me.username;
  const cur = () => d.name_style || { font: 'default', effect: 'solid', c1: '#5865f2', c2: '#eb459e' };
  const upd = (patch) => { d.name_style = { ...cur(), ...patch }; touch(); draw(); };
  const sample = (ns) => styleName(h('span', name()), ns);
  const colorIn = (key, label) => {
    const val = h('span', { style: { fontFamily: 'Consolas, monospace', fontSize: '14px', color: 'var(--text-strong)' } }, cur()[key].toUpperCase());
    const pick = h('input', { type: 'color', value: cur()[key], oninput: () => { d.name_style = { ...cur(), [key]: pick.value }; val.textContent = pick.value.toUpperCase(); touch(); box.querySelectorAll('.nsgrid span.ns').forEach(s => s.style.setProperty(key === 'c1' ? '--n1' : '--n2', pick.value)); } });
    return h('div.pcol', h('label.f', { style: { marginBottom: 0 } }, label), h('div', pick, val));
  };
  const draw = () => {
    const s = cur(), two = TWO_COLOR_EFFECTS.has(s.effect);
    box.replaceChildren(
      hint('Muda como seu nome aparece nas mensagens, na lista de membros e no seu perfil. Todo mundo vê.'),
      h('label.f', { style: { margin: '12px 0 0' } }, 'Fonte'),
      h('div.nsgrid', Object.entries(NAME_FONTS).map(([k, l]) => h('button' + (s.font === k ? '.on' : ''), { onclick: () => upd({ font: k }) }, sample({ ...s, font: k }), h('small', l)))),
      h('label.f', { style: { margin: 0 } }, 'Efeito'),
      h('div.nsgrid', Object.entries(NAME_EFFECTS).map(([k, l]) => h('button' + (s.effect === k ? '.on' : ''), { onclick: () => upd({ effect: k }) }, sample({ ...s, effect: k }), h('small', l)))),
      !FIXED_COLOR_EFFECTS.has(s.effect) && h('div.ptheme', h('div.pcols', colorIn('c1', two ? 'Cor 1' : 'Cor'), two && colorIn('c2', ['gradient', 'shimmer', 'wave', 'chrome'].includes(s.effect) ? 'Cor 2' : 'Cor do efeito'))),
      d.name_style && h('div.pfoot', h('span'), h('button.btn.grey', { onclick: () => { d.name_style = null; touch(); draw(); } }, 'Remover estilo')));
  };
  draw();
  return card(h('label.f', { style: { marginBottom: '4px' } }, 'Estilo do nome'), box);
}

// tema do perfil: duas cores (principal → destaque), de uma galeria por grupos, sorteadas ou coladas do discordthemes.com
function profileThemeCard(d, touch) {
  const ctls = {}, gal = h('div.pgal'), foot = h('div.pfoot'), tabs = h('div.pgtabs');
  let group = Object.keys(PROFILE_THEME_GROUPS).find(g => PROFILE_THEMES.some(t => t.g === g && t.p === d.theme_primary && t.a === d.theme_accent)) || 'dark';
  const sync = () => { // atualiza campos, galeria e rodapé sem recriar os seletores (o nativo fecharia no meio do arraste)
    for (const [k, c] of Object.entries(ctls)) { if (document.activeElement !== c.txt) c.txt.value = d[k]?.toUpperCase() || ''; if (d[k]) c.pick.value = d[k]; }
    gal.querySelectorAll('button').forEach(b => b.classList.toggle('on', d.theme_primary === b.dataset.p && d.theme_accent === b.dataset.a));
    foot.replaceChildren(h('a', { href: 'https://discordthemes.com/', target: '_blank', rel: 'noopener' }, 'Mais temas em discordthemes.com →'),
      d.theme_primary && h('button.btn.grey', { onclick: () => set(null, null) }, 'Remover tema'));
  };
  const set = (p, a) => { d.theme_primary = p; d.theme_accent = a; touch(); sync(); };
  const colorCtl = (label, key) => {
    const other = key === 'theme_primary' ? 'theme_accent' : 'theme_primary';
    // a primeira cor escolhida vale para as duas, para o tema já aparecer
    const apply = (v) => { d[key] = v; d[other] ||= v; touch(); sync(); };
    const txt = h('input', { type: 'text', maxLength: 7, placeholder: '#000000', onchange: () => { const v = parseColorPair(txt.value)?.[0]; if (v) apply(v); else sync(); } });
    const pick = h('input', { type: 'color', value: '#4b8bff', oninput: () => apply(pick.value) });
    ctls[key] = { txt, pick };
    return h('div.pcol', h('label.f', { style: { marginBottom: 0 } }, label), h('div', pick, txt));
  };
  // sorteio: matiz aleatório, a principal escura e a de destaque mais viva (ou o contrário), sempre legível
  const hsl = (hh, ss, ll) => { const f = (n) => { const k = (n + hh / 30) % 12, a = ss * Math.min(ll, 1 - ll); return Math.round(255 * (ll - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); }; return '#' + f(0) + f(8) + f(4); };
  const random = () => { const h1 = Math.random() * 360, h2 = (h1 + 20 + Math.random() * 140) % 360, dark = hsl(h1, .55 + Math.random() * .3, .08 + Math.random() * .14), vivid = hsl(h2, .6 + Math.random() * .35, .38 + Math.random() * .2); Math.random() < .7 ? set(dark, vivid) : set(vivid, dark); };
  const paste = h('input.ppaste', { placeholder: 'Cole as cores aqui (ex.: #53aba9 #2f4451)', oninput: () => { const pr = parseColorPair(paste.value); if (pr) { paste.value = ''; set(...pr); toast('Cores aplicadas na prévia'); } } });
  const drawGal = () => {
    tabs.replaceChildren(...Object.entries(PROFILE_THEME_GROUPS).map(([k, l]) => h('button' + (k === group ? '.on' : ''), { onclick: () => { group = k; drawGal(); } }, l)));
    gal.replaceChildren(...PROFILE_THEMES.filter(t => t.g === group).map(t => h('button' + (isLightPair(t.p, t.a) ? '.tlight' : '.tdark'),
      { 'data-p': t.p, 'data-a': t.a, title: t.name + (t.dt ? ' — discordthemes.com' : '') + `\n${t.p} → ${t.a}`, style: { background: `linear-gradient(${t.p}, ${t.a})` }, onclick: () => set(t.p, t.a) }, t.name)));
    sync();
  };
  const tools = h('div.btns.ptools',
    h('button.btn.grey', { onclick: random, title: 'Sorteia duas cores que combinam' }, '🎲 Surpresa'),
    h('button.btn.grey', { onclick: () => d.theme_primary && set(d.theme_accent, d.theme_primary), title: 'Troca a principal com a de destaque' }, '⇅ Inverter'));
  const box = h('div.ptheme', hint('Duas cores viram o fundo do seu cartão: a principal no topo e a de destaque embaixo. Todo mundo vê.'),
    tabs, gal, h('div.pcols', colorCtl('Principal', 'theme_primary'), colorCtl('Destaque', 'theme_accent')), tools, paste, foot);
  drawGal();
  const el = card(h('label.f.ptitle', { style: { marginBottom: '4px' } }, 'Tema do perfil'), box);
  el._set = set;
  return el;
}

// ============================ Privacidade ============================
const agentName = (a) => {
  const b = /Electron/.test(a) ? 'Resenha Desktop' : /Edg\//.test(a) ? 'Edge' : /Firefox/.test(a) ? 'Firefox' : /Chrome/.test(a) ? 'Chrome' : /Safari/.test(a) ? 'Safari' : 'Navegador';
  const o = /Windows/.test(a) ? 'Windows' : /Android/.test(a) ? 'Android' : /iPhone|iPad/.test(a) ? 'iOS' : /Mac/.test(a) ? 'macOS' : /Linux/.test(a) ? 'Linux' : '';
  return `${b}${o ? ' em ' + o : ''}`;
};
// lista de bloqueados (antes era uma aba em Amigos)
function blockedCard() {
  const box = card();
  const draw = () => {
    const list = [...S.rels.values()].filter(r => r.type === 2);
    box.replaceChildren(...(list.length ? list.map(r => { const u = S.users.get(r.user.id) || r.user; return h('div.frow.blk', { style: { cursor: 'default' } }, avatar(u, 36, { status: false }), h('div.fn', h('b', u.display_name), h('small', '@' + u.username)),
      h('button.btn.grey', { onclick: async () => { if (await tryApi('DELETE', `/relationships/${u.id}`)) { S.rels.delete(u.id); draw(); toast(`${u.display_name} desbloqueado`); } } }, 'Desbloquear')); })
      : [note('Você não bloqueou ninguém. Para bloquear, clique com o botão direito em alguém → Bloquear.')]));
  };
  draw(); return box;
}
// ---------- privacidade: ligações e presença (o servidor aplica: server/privacy.js) ----------
const priv = () => (S.privacy ||= {});
async function savePrivacy(patch) {
  const r = await tryApi('PUT', '/me/settings', { privacy: patch });
  if (r?.privacy) S.privacy = r.privacy;
  return !!r;
}
// quem pode te ligar (DM) e te chamar para uma sala: quem não pode recebe "não está aceitando ligações"
function callsCard() {
  const c = { everyone: true, fof: true, friends: true, servers: true, ...(priv().calls || {}) };
  const box = h('div');
  const opt = (k, label, sub) => row(label, sub, toggle(c[k], async (v) => { c[k] = v; await savePrivacy({ calls: { [k]: v } }); draw(); }));
  const draw = () => box.replaceChildren(
    hint(c.everyone ? 'Qualquer pessoa pode te ligar e te chamar para uma sala de voz.' : 'Quem não puder te ligar recebe o aviso "não está aceitando ligações" e só pode mandar mensagem.'),
    opt('everyone', 'Todo mundo', 'Qualquer pessoa pode te ligar. Desligue para escolher abaixo quem pode.'),
    !c.everyone && opt('friends', 'Amigos', 'Seus amigos podem te ligar.'),
    !c.everyone && opt('fof', 'Amigos de amigos', 'Quem tem um amigo em comum com você.'),
    !c.everyone && opt('servers', 'Membros dos seus servidores', 'Quem está num servidor com você.'),
    !c.everyone && !c.friends && !c.fof && !c.servers && h('div.qinfo', 'Ninguém pode te ligar agora.'));
  draw(); return card(box);
}
// quem vê se você está online. Quem não pode ver te vê offline. O jogo que você está jogando não depende disto: a
// atividade fica sempre ligada (server/activity.js); para não aparecer, o modo invisível.
function presenceCard() {
  const p = { mode: 'everyone', allow: [], deny: [], ...(priv().presence || {}) };
  const box = h('div');
  // pessoas para escolher: amigos primeiro, depois quem divide servidor com você
  const people = () => {
    const ids = new Set([...S.rels.values()].filter(r => r.type === 1).map(r => r.user.id));
    const friends = [...ids];
    for (const g of S.guilds.values()) for (const id of g.members.keys()) if (id !== S.me.id && !user(id)?.bot) ids.add(id);
    return [...ids].map(id => ({ id, u: user(id), friend: friends.includes(id) })).filter(x => x.u && !x.u.username?.startsWith('bot_music_'))
      .sort((a, b) => (b.friend - a.friend) || a.u.display_name.localeCompare(b.u.display_name));
  };
  const chips = (key, emptyTxt) => h('div.pv-people', p[key].length ? p[key].map(id => h('span.pv-chip', avatar(user(id), 20, { status: false }), h('span', user(id)?.display_name || 'alguém'),
    h('button', { type: 'button', title: 'Tirar', onclick: async () => { p[key] = p[key].filter(x => x !== id); await savePrivacy({ presence: { [key]: p[key] } }); draw(); } }, icon('x', 12)))) : h('small.mut', emptyTxt),
    h('button.btn.grey.pv-add', { type: 'button', onclick: () => pick(key) }, icon('plus', 14), 'Escolher pessoas'));
  const pick = (key) => {
    const sel = new Set(p[key]), q = h('input', { placeholder: 'Procurar amigos e membros dos seus servidores' }), list = h('div.pv-pick');
    const drawList = () => { const f = q.value.toLowerCase(); list.replaceChildren(...people().filter(x => !f || x.u.display_name.toLowerCase().includes(f) || x.u.username?.toLowerCase().includes(f)).slice(0, 200).map(x =>
      h('label.pv-pi', h('input', { type: 'checkbox', checked: sel.has(x.id), onchange: (e) => { e.target.checked ? sel.add(x.id) : sel.delete(x.id); } }), avatar(x.u, 28, { status: false }), h('div', h('b', x.u.display_name), h('small', x.friend ? 'Amigo' : 'Membro de servidor'))))); };
    q.oninput = drawList; drawList();
    modal(key === 'allow' ? 'Quem pode ver' : 'Esconder de', key === 'allow' ? 'Só estas pessoas veem quando você está online.' : 'Estas pessoas te veem offline, mesmo que as outras vejam.',
      h('div', q, list), [{ label: 'Cancelar', cls: 'link' }, { label: 'Salvar', fn: async () => { p[key] = [...sel]; if (!(await savePrivacy({ presence: { [key]: p[key] } }))) return false; draw(); toast('Privacidade atualizada'); } }]);
  };
  const draw = () => box.replaceChildren(
    choiceCards([
      ['everyone', 'Todo mundo', h('span.pv-fr', icon('globe', 28))],
      ['friends', 'Só amigos', h('span.pv-fr', icon('users', 28))],
      ['chosen', 'Só quem eu escolher', h('span.pv-fr', icon('user', 28), h('b.pv-ok', icon('check', 14)))]], p.mode,
      async (v) => { p.mode = v; await savePrivacy({ presence: { mode: v } }); draw(); }),
    hint(p.mode === 'everyone' ? 'Todo mundo vê quando você está online.'
      : p.mode === 'friends' ? 'Só seus amigos veem quando você está online. Para os outros você aparece offline — e continua recebendo mensagens normalmente.'
      : 'Só as pessoas escolhidas veem quando você está online. Para todo o resto você aparece offline.'),
    p.mode === 'chosen' && h('div.pv-sub', h('b', 'Quem pode ver'), chips('allow', 'Ninguém escolhido ainda: você aparece offline para todos.')),
    h('div.pv-sub', h('b', 'Esconder de pessoas específicas'), chips('deny', 'Ninguém. Útil para colegas de trabalho, por exemplo.')));
  draw(); return card(box);
}
// memória do grupo (server/sessions.js): suas passagens pelas salas de voz entram no "Desde a última vez" de quem estava fora.
// Ligado por padrão; desligado, você não aparece nas sessões novas (só conta no número de pessoas, sem nome)
function memoryCard() {
  const on = priv().memory?.sessions !== false;
  return card(vrow('Guardar minhas sessões no histórico do grupo', 'Quem esteve na chamada, quando e por quanto tempo, para a galera ver o que perdeu. Conversas diretas (DMs) nunca entram.',
    toggle(on, async (v) => { if (await savePrivacy({ memory: { sessions: v } })) toast(v ? 'Suas sessões voltam a entrar no histórico do grupo' : 'Suas próximas sessões não entram no histórico do grupo'); })),
    mySessions());
}
// as sessões guardadas com você dentro, com "Tirar minha participação" (DELETE /voice-sessions/:id/me)
function mySessions() {
  const box = h('div.mysess');
  const fmt = (s) => { const m = Math.max(1, Math.round((s || 0) / 60)); return m < 60 ? m + ' min' : Math.floor(m / 60) + 'h' + (m % 60 ? String(m % 60).padStart(2, '0') : ''); };
  const draw = async () => {
    const list = await tryApi('GET', '/voice-sessions/mine') || [];
    box.replaceChildren(h('b', { style: { display: 'block', margin: '12px 0 6px' } }, 'Sessões guardadas com você'),
      !list.length ? hint('Nenhuma sessão guardada com você ainda.') : null,
      ...list.map(s => h('div.frow', { style: { cursor: 'default' } },
        h('div.fn', h('b', `${s.channel_name || 'Sala'}${s.guild_name ? ' · ' + s.guild_name : ''}`), h('small', `${new Date(+s.ended_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · você ficou ${fmt(s.secs)}`)),
        h('button.btn.grey.sm', { title: 'Tira o seu nome desta sessão; o resto da sessão continua para quem esteve', onclick: async () => { if (await tryApi('DELETE', `/voice-sessions/${s.id}/me`)) { toast('Você saiu do histórico desta sessão'); draw(); } } }, 'Tirar minha participação'))));
  };
  draw(); return box;
}
// criptografia de ponta a ponta das conversas diretas (public/e2ee.js)
function e2eeCard(reg) {
  const box = card();
  const kidTxt = (k) => k ? k.kid.slice(0, 20).match(/.{4}/g).join(' ') : '';
  const draw = () => {
    const st = e2eeState(), k = myFingerprintKey(), redraw = () => draw();
    // o que a criptografia cobre, em figura: você 🔒 → servidor (embaralhado) → 🔒 amigo, e chips do que entra/fica de fora
    const limits = h('div',
      h('div.e2-flow', h('span', icon('user', 22), 'Você'), h('i', icon('lock')), h('span.e2-srv', icon('globe', 22), h('code', '#x9$f…'), 'Servidor'), h('i', icon('lock')), h('span', icon('user', 22), 'Amigo')),
      factChips([
        ['Protegido', 'ok', [['dm', 'Mensagens'], ['edit', 'Edições'], ['clip', 'Arquivos'], ['mic', 'Áudios'], ['phone', 'Chamadas'], ['screen', 'Vídeo e tela']]],
        ['Fica de fora', 'no', [['smile', 'Reações'], ['users', 'Grupos'], ['search', 'Busca'], ['translate', 'Tradução'], ['screen', '120 FPS']]],
        ['Servidor vê', 'info', [['users', 'Quem fala com quem'], ['clock', 'Quando'], ['file', 'Tamanho dos arquivos']]]]));
    if (st === 'unsupported') return box.replaceChildren(note('Precisa de https:// ou do app desktop.'));
    if (st === 'off') return box.replaceChildren(row('Proteger minhas conversas diretas', 'Ative com uma frase secreta. Vale nas conversas em que os dois ativaram.', h('button.btn.green', { onclick: () => setupModal(redraw) }, 'Ativar')), limits);
    if (st === 'locked') return box.replaceChildren(
      row('Trancada neste aparelho', 'Digite a frase para ler e enviar mensagens protegidas aqui.', h('button.btn.green', { onclick: () => unlockModal(redraw) }, 'Desbloquear')),
      row('Esqueci a frase', 'Apaga as chaves. Mensagens protegidas antigas ficam ilegíveis.', h('button.btn.red', { onclick: () => resetModal(redraw) }, 'Apagar chaves')), limits);
    box.replaceChildren(
      row('Proteger minhas conversas diretas', st === 'paused' ? 'Pausado: novas mensagens chegam sem criptografia.' : 'Ligado. O cadeado no topo da conversa mostra o número de segurança.', toggle(st === 'on', async (v) => { try { await setPaused(!v); } catch (e) { toast(e.message, true); } redraw(); })),
      k && h('div.perm', h('div.rt', 'Sua chave'), h('code.e2-kid', { title: 'Identificador da sua chave pública' }, kidTxt(k))),
      row('Trocar a frase', 'As conversas continuam iguais.', h('button.btn.grey', { onclick: () => changePassModal(redraw) }, 'Trocar')),
      row('Trocar de chave', 'Chave nova nas próximas mensagens; as antigas seguem abrindo.', h('button.btn.grey', { onclick: () => newKeyModal(redraw) }, 'Chave nova')),
      row('Trancar neste aparelho', 'Para computador emprestado. Depois, digite a frase.', h('button.btn.grey', { onclick: async () => { await lockHere(); redraw(); } }, 'Trancar')),
      row('Esqueci a frase', 'Apaga as chaves. Mensagens protegidas antigas ficam ilegíveis.', h('button.btn.red', { onclick: () => resetModal(redraw) }, 'Apagar chaves')),
      limits);
  };
  if (!e2eeSupported()) draw(); else { box.replaceChildren(h('div.hintline.keep', 'Carregando…')); e2eeLoad().then(draw); }
  const on = () => draw(); document.addEventListener('e2ee-changed', on); reg?.(() => document.removeEventListener('e2ee-changed', on));
  return box;
}
function privacyPage(reg) {
  const sessions = h('div');
  const draw = async () => {
    const list = await tryApi('GET', '/sessions') || [];
    sessions.replaceChildren(...list.map(s => h('div.frow.pv-sess', { style: { cursor: 'default' } }, h('span.pv-dev' + (s.current ? '.cur' : ''), icon(/Android|iPhone|iPad|Mobile/.test(s.agent) ? 'phone' : /Electron/.test(s.agent) ? 'layout' : 'screen', 22)), h('div.fn', h('b', agentName(s.agent)), h('small', `${s.current ? 'Este dispositivo • ' : ''}entrou em ${new Date(+s.created_at).toLocaleString('pt-BR')}${!s.current && s.last_seen ? ` • usado por último em ${new Date(+s.last_seen).toLocaleDateString('pt-BR')}` : ''}`)),
      !s.current && h('button.btn.red', { onclick: async () => { await tryApi('DELETE', `/sessions/${s.id}`); draw(); } }, 'Encerrar'))));
  };
  draw();
  return h('div', h('h2', 'Privacidade e segurança'),
    section('Pedidos de amizade'), card(choiceCards([['all', 'Qualquer pessoa pode enviar', h('span.pv-fr', icon('users', 28), h('b.pv-ok', icon('check', 14)))], ['none', 'Ninguém pode enviar', h('span.pv-fr', icon('users', 28), h('b.pv-no', icon('x', 14)))]], S.friendPolicy || 'all', (v) => { S.friendPolicy = v; api('PUT', '/me/settings', { friend_policy: v }).catch(e => toast(e.message, true)); })),
    section('Ligações'), callsCard(),
    section('Quem vê seu status online'), presenceCard(),
    section('Histórico do grupo'), memoryCard(),
    section('Criptografia de ponta a ponta'), e2eeCard(reg),
    section('Suas mensagens'), card(row('Apagar minhas mensagens', 'Apaga de uma vez as mensagens que você enviou.', h('button.btn.red', { onclick: () => openMyMessages() }, 'Abrir')),
      factChips([
        ['Onde', 'info', [['globe', 'Tudo'], ['dm', 'Conversas diretas'], ['hash', 'Um servidor'], ['logout', 'Servidores que saiu']]],
        ['Filtros', 'info', [['calendar', 'Período'], ['search', 'Texto'], ['clip', 'Com arquivos']]],
        ['Antes', 'ok', [['eye', 'Mostra quantas e onde'], ['dl', 'Baixar uma cópia']]]])),
    // rascunhos num cartão próprio (radar V13: no meio do "Apagar minhas mensagens" os chips pareciam ser dele)
    card(
      // rascunhos (server/drafts.js): o servidor guarda o texto que você ainda não enviou, para ele aparecer nos outros aparelhos
      row('Rascunhos em todos os aparelhos', 'O que você começou a escrever num aparelho aparece no campo dos outros. O servidor guarda o rascunho até você enviar (conversas protegidas nunca). Desligado, fica só neste aparelho e os guardados são apagados.',
        toggle(S.prefs.syncDrafts !== false, (v) => { S.prefs.syncDrafts = v; savePrefs(); if (!v) tryApi('DELETE', '/drafts'); }))),
    section('Usuários bloqueados'), blockedCard(),
    section('Ajudar a melhorar o app'), card(row('Enviar estatísticas de uso anônimas', 'Só contagens, sem dizer quem: por exemplo, quantas vezes o Esc é usado para voltar aos Amigos, quanto demora para abrir um canal, quanto o app desktop usa de processador e memória (em faixas, a cada 5 min) ou quantas pessoas usaram o app hoje. Nunca mensagens nem nomes. Ficam 60 dias.', toggle(uxOn(), (v) => { S.prefs.uxStats = v; if (!v) clearUx(); save(); })),
      factChips([['Envia', 'ok', [['pointer', 'Cliques em botões e abas'], ['info', 'Explicações abertas'], ['search', 'Buscas sem resultado'], ['clock', 'Tempos de carregamento'], ['warn', 'Erros do app'], ['users', 'Uso por dia (sem identificar)']]], ['Nunca', 'no', [['dm', 'Mensagens'], ['user', 'Quem fez'], ['file', 'Arquivos']]]]),
      h('button.btn.link.sm.uxv-open', { onclick: () => import('./uxview.js').then(m => m.openUxView()) }, icon('eye', 16), 'Ver o que é enviado')),
    section('Links'), card(toggleCards([{ on: !!S.prefs.confirmLinks, label: 'Confirmar antes de abrir links', sub: 'Mostra o endereço antes de abrir', prev: h('span.pv-link', h('u', 'site.com/…'), h('span.pv-dlg', h('b', 'Abrir link externo?'), h('i'))), fn: v => { S.prefs.confirmLinks = v; save(); } }])),
    section('Como seus dados são tratados'), card(row('Política de privacidade desta instalação', 'O que o servidor guarda, quem vê e o que sai dele (GIFs, tradução, Steam). Nada é vendido nem usado para treinar IA.',
      h('button.btn.grey', { onclick: () => window.open('/privacidade', '_blank', 'noopener') }, 'Ler')),
      row('Achou uma falha de segurança?', 'Como relatar sem expor ninguém e o que esperar de resposta.', h('button.btn.grey', { onclick: () => window.open('/seguranca', '_blank', 'noopener') }, 'Como relatar'))),
    section('Dispositivos conectados'), card(hint('Encerre sessões que você não reconhece.'), sessions, h('button.btn.red', { style: { marginTop: '12px' }, onclick: async () => { if (await confirmBox('Sair de todos os outros dispositivos', 'Essas sessões precisarão entrar de novo.', 'Encerrar todas')) { await tryApi('DELETE', '/sessions'); draw(); } } }, 'Encerrar todas as outras sessões')));
}

// ============================ Aparência / acessibilidade ============================
function appearancePage() {
  const th = h('div.cards'), gr = h('div.cards'), val = h('div.cards'), mine = h('div.cards');
  const pick = (k) => { S.prefs.theme = k; save(); applyTheme(); drawTh(); };
  const gcard = (k, t, extra) => h('div.ncard.tgrad' + (t.base === 'light' ? '.light' : '') + (S.prefs.theme === k ? '.on' : ''), { style: { background: gradientCss(t) }, onclick: () => pick(k) }, extra, h('b', t.name));
  const drawTh = () => {
    th.replaceChildren(...Object.entries(SOLID_THEMES).map(([k, l]) => h('div.ncard.theme-' + k + (S.prefs.theme === k ? '.on' : ''), { onclick: () => pick(k) }, h('b', l))));
    const preset = ([k, t]) => gcard('g:' + k, t, h('div.tact', h('button', { title: 'Personalizar uma cópia', onclick: (e) => { e.stopPropagation(); openThemeEditor({ ...t, name: t.name + ' (cópia)' }, { onExit: drawTh }); } }, icon('edit', 14))));
    const all = Object.entries(GRADIENT_THEMES);
    gr.replaceChildren(...all.filter(([, t]) => !t.group).map(preset));
    val.replaceChildren(...all.filter(([, t]) => t.group === 'valorant').map(preset));
    mine.replaceChildren(...(S.prefs.customThemes || []).map(t => gcard('c:' + t.id, t, h('div.tact',
      h('button', { title: 'Copiar código para compartilhar', onclick: (e) => { e.stopPropagation(); shareTheme(t); } }, icon('link', 14)),
      h('button', { title: 'Editar', onclick: (e) => { e.stopPropagation(); openThemeEditor(t, { onExit: drawTh }); } }, icon('edit', 14)),
      h('button', { title: 'Excluir', onclick: async (e) => { e.stopPropagation(); if (await confirmBox('Excluir tema', `"${t.name}" será removido.`, 'Excluir')) { S.prefs.customThemes = S.prefs.customThemes.filter(x => x !== t); if (S.prefs.theme === 'c:' + t.id) S.prefs.theme = t.base; save(); applyTheme(); drawTh(); } } }, icon('trash', 14))))),
      h('div.ncard.tnew', { onclick: () => openThemeEditor(null, { onExit: drawTh }) }, icon('palette', 20), h('small', 'Criar tema')),
      h('div.ncard.tnew', { onclick: async () => { const code = await promptBox('Importar tema', 'Cole o código do tema', '', 'Importar'); if (code == null) return; const t = decodeTheme(code); if (!t) return toast('Código de tema inválido', true); openThemeEditor(t, { onExit: drawTh }); } }, icon('dl', 20), h('small', 'Importar código')));
  };
  drawTh();
  const set = (k) => (v) => { S.prefs[k] = v; save(); applyTheme(); };
  return h('div', h('h2', 'Aparência'), section('Tema'), card(th),
    section('Temas em gradiente'), card(gr, hint('Passe o mouse num tema e clique no lápis para criar uma versão sua a partir dele.')),
    section('Agentes do Valorant'), card(val, hint('Um tema para cada agente, nas cores dele.')),
    section('Seus temas'), card(mine, hint('Crie um gradiente com até 5 cores e compartilhe: o código colado no chat vira um cartão com o botão "Usar tema".')),
    section('Layout'), card(row('Visual clássico', 'Volta ao visual antigo: colunas grudadas, sem a cor do servidor no fundo, cinzas e azul-roxo de antes. A fonte antiga fica em Fonte › Clássica.', toggle(!!S.prefs.classicLayout, v => { S.prefs.classicLayout = v; save(); applyTheme(); }))),
    section('Cor de destaque'), card(swatches((!S.prefs.accent || S.prefs.accent === '#5865f2') ? (S.prefs.classicLayout ? '#5865f1' : '#4b8bff') : S.prefs.accent, (c) => { S.prefs.accent = c; save(); applyTheme(); })),
    section('Fonte'), card(h('label.f', 'Família da fonte'), choiceCards([['default', 'Padrão (Geist)'], ['ggsans', 'Clássica'], ['rounded', 'Arredondada'], ['serif', 'Serifada'], ['mono', 'Monoespaçada'], ['dyslexia', 'Legível (dislexia)']].map(([k, l]) => [k, l, h('span.ff-prev.ff-' + k, 'Aa')]), S.prefs.fontFamily || 'default', set('fontFamily')),
      h('label.f', 'Tamanho da interface', slider(80, 140, S.prefs.zoom, 5, set('zoom'), v => v + '%'))),
    section('Mensagens'), card(h('label.f', 'Exibição das mensagens'), choiceCards([[0, 'Confortável', msgPrev(false)], [1, 'Compacta', msgPrev(true)]], S.prefs.compact ? 1 : 0, v => { S.prefs.compact = !!v; save(); }),
      h('label.f', { style: { marginTop: '12px' } }, 'Espaço entre grupos de mensagens', slider(0, 32, S.prefs.msgGap, 1, set('msgGap'), v => v + 'px')),
      h('label.f', 'Arredondamento dos cartões', slider(0, 20, S.prefs.radius, 1, set('radius'), v => v + 'px')),
      h('label.f', 'Formato da hora'), choiceCards([[0, '24 horas', h('span.hr-prev', '21:30')], [1, '12 horas', h('span.hr-prev', '9:30 PM')]], S.prefs.hour12 ? 1 : 0, (v) => { S.prefs.hour12 = !!v; save(); applyTheme(); }),
      row('Reações rápidas na mensagem', 'Ao passar o mouse numa mensagem, os 3 emojis que você mais usa aparecem na barrinha, para reagir com um clique.', toggle(S.prefs.quickReacts !== false, v => { S.prefs.quickReacts = v; save(); })),
      row('Mostrar prévias de links no chat', 'Pré-visualiza imagens (.png/.jpg/.gif), vídeos do YouTube/TikTok/Instagram e jogos da loja da Steam.', toggle(S.prefs.embedLinks !== false, v => { S.prefs.embedLinks = v; save(); })),
      row('Enviar imagens no tamanho original', 'Desligado: as fotos são comprimidas antes de enviar (até 2560 px, em WebP — ou AVIF, quando o navegador souber gerar), ficando bem mais leves para enviar e abrir. Fotos .jxl (JPEG XL) e .heic que este aparelho abre viram WebP, para todos conseguirem ver. GIFs nunca são alterados.', toggle(!!S.prefs.imgOriginal, v => { S.prefs.imgOriginal = v; save(); })),
      row('Pausar GIFs e vídeos fora de foco', 'Com a janela minimizada ou atrás de outra (jogando, por exemplo), GIFs, avatares animados e vídeos sem som param e voltam de onde estavam quando você volta. Economiza CPU e placa de vídeo. Vídeo tocando com som continua.', toggle(S.prefs.awayPause !== false, v => { S.prefs.awayPause = v; save(); refreshAwayPause(); }))),
    section('Animações'), card(row('Animações aprimoradas', 'Transições suaves ao trocar de canal, abrir janelas e menus e receber mensagens. "Reduzir animações" em Acessibilidade tem prioridade. Cores dos cargos, avatares animados e contraste ficam em Acessibilidade.', toggle(S.prefs.animations !== false, set('animations')))),
    section('Tradução'), card(
      h('label.f', 'Traduzir mensagens para', (() => { const s = h('select', { onchange: () => { S.prefs.trLang = s.value; save(); } }, Object.entries(LANGS).map(([k, l]) => h('option', { value: k, selected: myLang() === k }, l))); return s; })()),
      row('Manter o original ao enviar com $idioma', 'Ex.: "$en bom dia" envia "good morning" e, em spoiler, o texto original.', toggle(!!S.prefs.trSendOriginal, v => { S.prefs.trSendOriginal = v; save(); }))),
    hint('Clique direito numa mensagem → Traduzir. No compositor, o botão de tradução converte o rascunho. O texto passa pelo servidor, que usa o tradutor configurado (LIBRETRANSLATE_URL ou Google).'));
}
// ============================ Recursos extras (inspirados em plugins) ============================
function linkDemo() { // antes → depois da limpeza dos links
  const ex = ['https://youtu.be/dQw4w9WgXcQ?si=Ab12Cd34&t=42', 'https://open.spotify.com/track/4uLU6hMC?si=9f8e7d6c5b', 'https://loja.com/produto?id=7&utm_source=insta&fbclid=IwAR0x'];
  return h('div.chdemo', ex.map(u => h('div.chdemo-row', h('span.from', u), h('span.arrow', '→'), h('b', cleanLinks(u)))));
}
function extrasPage(ctx) {
  const P = S.prefs, set = (k, after) => (v) => { P[k] = v; save(); after?.(); };
  // nomes de canais: prévia ao vivo com exemplos
  const SAMPLES = ['bate-papo', 'regras_e_avisos', '🎮-jogos-de-rpg', 'faq-do-servidor'];
  const demo = h('div.chdemo');
  const drawDemo = () => demo.replaceChildren(...SAMPLES.map(n => h('div.chdemo-row', h('span.from', '# ' + n), h('span.arrow', '→'), h('b', '# ' + prettyName(n)))));
  const words = h('input', { value: P.chNameWords ?? DEFAULT_NAME_WORDS, placeholder: DEFAULT_NAME_WORDS, oninput: () => { P.chNameWords = words.value; save(); drawDemo(); } });
  drawDemo();
  // volumes salvos
  const vols = h('div');
  const drawVols = () => {
    const ent = Object.entries(P.userVolumes || {});
    vols.replaceChildren(vrow('Volumes salvos por pessoa', ent.length ? ent.map(([id, v]) => `${nameOf(id)}: ${v}%`).join(' • ') : 'Nenhum — todos em 100%.',
      ent.length > 0 && h('button.btn.grey', { onclick: () => { P.userVolumes = {}; P.streamVolumes = {}; save(); ctx?.voice?.peers.forEach((_, id) => ctx.voice.applyVolume(id)); drawVols(); toast('Volumes redefinidos para 100%'); } }, 'Redefinir')));
  };
  drawVols();
  return h('div', h('h2', 'Recursos extras'),
    hint('Recursos inspirados em plugins populares da comunidade, feitos do zero para a Resenha.'),
    section('Mensagens'),
    card(
      row('Tirar rastreio dos links ao enviar', 'Remove de links do YouTube, Spotify, Instagram, TikTok, X, Amazon, Mercado Livre, Shopee e outros o que só serve para rastrear quem compartilhou (utm_, fbclid, si=…). O link continua abrindo a mesma coisa; o tempo do vídeo (t=) e a playlist ficam.', toggle(P.cleanLinks !== false, set('cleanLinks'))),
      linkDemo(),
      row('Duplo clique para editar ou responder', 'Duplo clique na sua mensagem abre a edição; na de outra pessoa, começa a resposta. Links, imagens, vídeos e reações continuam com o clique normal.', toggle(P.dblClickMsg !== false, set('dblClickMsg'))),
      row('Ctrl + ↑ / ↓ para escolher a mensagem a responder', 'No campo de mensagem: Ctrl + ↑ sobe para a mensagem anterior, Ctrl + ↓ desce; passar da última cancela a resposta. Esc também cancela.', toggle(P.quickReply !== false, set('quickReply')))),
    hint('Para marcar um horário que cada um vê no próprio fuso, use o + do campo de mensagem → Inserir horário (ou escreva <t:SEGUNDOS:R>).'),
    section('Pessoas'),
    card(
      row('Avisar quando alguém desfizer a amizade', 'Mostra um aviso na hora e guarda por 30 dias na caixa de entrada → Pedidos, com o botão para mandar o pedido de novo. Também vale se aconteceu com o app fechado.', toggle(P.friendLossNotice === true, set('friendLossNotice')))),
    section('Chamada'),
    card(row('Editor de código nas atividades', 'Mostra o editor de código compartilhado no foguete de atividades da chamada. Desligado, ele só aparece se alguém da sala já abriu.', toggle(P.codeEditor === true, set('codeEditor')))),
    section('Visualizador de imagens'),
    card(
      toggleCards([
        { on: !!P.lensClick, label: 'Lente no clique', sub: 'Desligado: segure o botão', desc: 'Ligado: um clique liga a lente e outro desliga. Desligado: segure o botão do mouse sobre a imagem.', prev: h('span.ex-lens', h('i.ex-img'), h('i.ex-glass'), icon('pointer', 18)), fn: set('lensClick') },
        { on: !!P.lensPixel, label: 'Lente pixelada', sub: 'Pixels nítidos ao ampliar', desc: 'Mostra os pixels nítidos ao ampliar, em vez de suavizar.', prev: h('span.ex-pix', Array.from({ length: 16 }, (_, i) => h('i', { style: { opacity: [1, .6, .3, .8, .5, 1, .7, .4, .9, .3, .6, 1, .4, .8, 1, .5][i] } }))), fn: set('lensPixel') }]),
      h('label.f', { style: { marginTop: '12px' } }, 'Tamanho da lente', slider(100, 500, P.lensSize ?? 220, 10, set('lensSize'), v => v + ' px')),
      h('label.f', 'Ampliação da lente', slider(1.5, 12, P.lensZoom ?? 3, .5, set('lensZoom'), v => v + '×'))),
    hint('No visualizador: ← → trocam de imagem do canal, R gira, F alterna tamanho real, roda do mouse com a lente muda o zoom e Shift + roda muda o tamanho. Clique com o botão direito numa imagem para copiar, salvar ou abrir no navegador.'),
    section('Prévia de canais'),
    card(
      h('label.f', 'Como abrir a prévia'), choiceCards(PREVIEW_TRIGGERS.map(([k, l]) => [k, l, h('span.ex-trig', k === 'hover' ? icon('pointer', 26) : k === 'shift' ? [h('kbd', 'Shift'), icon('pointer', 22)] : k === 'middle' ? h('span.ex-mouse', h('i')) : icon('x', 26))]), P.chPreview ?? 'hover', set('chPreview')),
      h('label.f', { style: { marginTop: '12px' } }, 'Atraso ao passar o mouse', slider(100, 2000, P.chPreviewDelay ?? 450, 50, set('chPreviewDelay'), v => (v / 1000).toFixed(2).replace('.', ',') + ' s')),
      h('label.f', 'Quantidade de mensagens', slider(10, 100, P.chPreviewCount ?? 20, 5, set('chPreviewCount'))),
      h('label.f', 'Altura da prévia', slider(20, 90, P.chPreviewHeight ?? 45, 5, set('chPreviewHeight'), v => v + '% da janela')),
      h('label.f', 'Escurecer o chat atrás da prévia', slider(0, 70, P.chPreviewDim ?? 0, 5, set('chPreviewDim'), v => v + '%')),
      row('Mostrar quem está digitando', null, toggle(P.chPreviewTyping !== false, set('chPreviewTyping')))),
    hint('A prévia não abre o canal nem marca as mensagens como lidas.'),
    section('Nomes de canais'),
    card(
      toggleCards([
        { on: !!P.chCaps, label: 'Maiúscula no início', prev: h('span.ex-name', h('s', 'bate papo'), h('b', 'Bate Papo')), fn: set('chCaps', drawDemo) },
        { on: !!P.chDashes, label: 'Hífens viram espaços', prev: h('span.ex-name', h('s', 'bate-papo'), h('b', 'bate papo')), fn: set('chDashes', drawDemo) },
        { on: !!P.chNoEmoji, label: 'Sem emojis no nome', prev: h('span.ex-name', h('s', '🎮-jogos'), h('b', 'jogos')), fn: set('chNoEmoji', drawDemo) },
        { on: !!P.chNamesVoice, label: 'Também em salas de voz', prev: h('span.ex-name.voice', icon('voice', 20), h('b', 'Sala Geral')), fn: set('chNamesVoice') }]),
      h('label.f', { style: { marginTop: '12px' } }, 'Palavras com grafia fixa (separadas por vírgula)', words),
      demo),
    hint('Só muda como os nomes aparecem para você: na lista, no topo, na caixa de mensagem e nas abas. O nome real do canal continua o mesmo.'),
    section('Volume das pessoas'),
    card(vols),
    hint(`Clique com o botão direito em alguém na chamada → "Volume do usuário" para digitar valores até ${MAX_VOL}% (acima de 100% o som é amplificado). Também dá para ajustar cada pessoa no menu de saída de áudio (seta ao lado do fone).`));
}

function accessibilityPage() {
  const set = (k) => (v) => { S.prefs[k] = v; save(); applyTheme(); };
  const sat = h('div.ac-sat', ['#5865f2', '#23a559', '#f0b232', '#f23f43', '#eb459e'].map(c => h('i', { style: { background: c } })));
  const paintSat = () => { sat.style.filter = `saturate(${(S.prefs.saturation ?? 100) / 100}) contrast(${(S.prefs.contrast ?? 100) / 100})`; };
  paintSat();
  const sysNote = (on, what) => h('small.ac-sys', on ? `O seu sistema está com ${what} ligado agora.` : `O seu sistema está com ${what} desligado agora.`);
  // cores dos cargos: prévia de como um nome aparece em cada modo
  const rcPrev = (mode) => h('span.ac-rc', h('b', { style: mode === 'name' ? { color: '#f47fff' } : null }, 'Ana'), mode === 'dot' && h('span.role-dot', { style: { background: '#f47fff' } }), h('small', 'oi!'));
  return h('div', h('h2', 'Acessibilidade'),
    section('Cores'), card(
      h('label.f', 'Saturação', slider(0, 100, S.prefs.saturation ?? 100, 5, (v) => { set('saturation')(v); paintSat(); }, v => v + '%')),
      h('label.f', 'Contraste', slider(50, 150, S.prefs.contrast ?? 100, 5, (v) => { set('contrast')(v); paintSat(); }, v => v + '%')), sat,
      hint('Saturação baixa ajuda quem tem sensibilidade a cores; contraste acima de 100% deixa textos e bordas mais fortes em qualquer tema.')),
    section('Contraste alto'), card(toggleCards([
      { on: !!S.prefs.highContrast, label: 'Modo de contraste alto', desc: 'Bordas, textos secundários e ícones mais fortes em todos os temas.', prev: h('span.ac-contrast', h('span.lo', 'Aa'), h('span.hi', 'Aa')), fn: set('highContrast') },
      { on: S.prefs.syncContrast !== false, label: 'Sincronizar com o sistema', desc: 'Liga o contraste alto sozinho quando o sistema estiver com contraste alto (Windows: Temas de contraste; Mac/iPhone: Aumentar contraste).', prev: h('span.ac-contrast', icon('screen', 22)), fn: set('syncContrast') }]),
      sysNote(systemContrast(), 'contraste alto')),
    section('Movimento'), card(toggleCards([
      { on: !!S.prefs.reduceMotion, label: 'Reduzir animações', desc: 'Desliga transições e movimentos da interface.', prev: h('span.ac-motion', h('i.am-box'), h('i.am-arrow', '→'), h('i.am-box.still')), fn: set('reduceMotion') },
      { on: S.prefs.syncMotion !== false, label: 'Sincronizar com o sistema', desc: 'Reduz as animações sozinho quando o sistema pedir menos movimento.', prev: h('span.ac-motion', icon('screen', 22)), fn: set('syncMotion') }]),
      sysNote(systemReduceMotion(), '"reduzir movimento"'),
      h('label.f', { style: { marginTop: '12px' } }, 'Avatares e banners animados', seg({ always: 'Sempre animar', speak: 'Só ao falar na chamada', never: 'Nunca animar' }, S.prefs.animMode || 'always', (v) => { S.prefs.animMode = v; save(); refreshFreeze(); }))),
    section('Cores dos cargos'), card(choiceCards([['name', 'Nos nomes', rcPrev('name')], ['dot', 'Ao lado dos nomes', rcPrev('dot')], ['off', 'Não mostrar', rcPrev('off')]], roleColorMode(),
      (v) => { S.prefs.roleColorMode = v; S.prefs.roleColors = v !== 'off'; save(); window.__lc?.renderMessages?.(true); }),
      hint('"Ao lado dos nomes" deixa o nome na cor do texto (sempre legível no seu tema) e mostra a cor do cargo numa bolinha.')),
    section('Cartões de perfil'), card(toggleCards([{ on: !!S.prefs.syncProfileThemes, label: 'Sincronizar temas de perfil', sub: 'Todos os cartões com as cores do seu tema', desc: 'Os cartões de perfil dos outros deixam de usar as cores que cada pessoa escolheu e seguem o tema do app, mais fácil de ler. O seu próprio perfil continua como você montou.',
      prev: h('span.ac-pt', h('i', { style: { background: 'linear-gradient(#f47fff,#5865f2)' } }), h('b', '→'), h('i', { style: { background: 'var(--bg-float)' } })), fn: (v) => { S.prefs.syncProfileThemes = v; save(); } }])),
    section('Links'), card(toggleCards([{ on: !!S.prefs.underlineLinks, label: 'Sublinhar links', desc: 'Todo link no chat aparece sublinhado.', prev: h('span.ac-link', 'veja ', h('u', 'este link')), fn: set('underlineLinks') }])),
    // ideia "Spoiler Button and GIF Freeze Option" (Stoat #1374): para epilepsia fotossensível e sensibilidade à luz
    section('Imagens, vídeos e GIFs'),
    card(h('p.mut', 'Esconder mídia até clicar: fotos, vídeos, GIFs e prévias de links aparecem como um bloco "Mídia escondida" (sem carregar nada por baixo) até você clicar. As suas nunca são escondidas. Quem envia também pode marcar um anexo como spoiler (o olho na prévia do anexo).'),
      choiceCards([['off', 'Mostrar tudo', h('span.ms-prev', h('i.ms-img', icon('image', 22)))], ['servers', 'Esconder nos servidores', h('span.ms-prev', h('i.ms-img.hid', icon('eyeoff', 20)), h('small', 'DMs normais'))], ['all', 'Esconder em todo lugar', h('span.ms-prev', h('i.ms-img.hid', icon('eyeoff', 20)))]],
        S.prefs.mediaHide || 'off', (v) => { S.prefs.mediaHide = v; save(); window.__lc?.renderMessages?.(true); }),
      toggleCards([{ on: !!S.prefs.gifFreeze, label: 'GIFs parados', desc: 'GIFs mostram só o primeiro quadro e animam com o mouse em cima ou ao tocar. Vale no chat, na galeria e nos seletores.',
        prev: h('span.ac-gif', h('b', 'GIF'), icon('pause', 16)), fn: (v) => { S.prefs.gifFreeze = v; save(); window.__lc?.renderMessages?.(true); } }])),
    hint('Dica: em Aparência há uma fonte legível para dislexia e o tamanho da interface.'));
}

// ============================ Voz e vídeo ============================
// painel "quem está falando" por cima do jogo (I1): só no app do Windows com o programa nativo que sabe desenhar
function overlayCard() {
  if (!window.lcDesktop?.speakOverlayCapable) return null;
  const box = h('div');
  import('./speakoverlay.js').then(m => m.overlayCapable().then(ok => {
    if (!ok) return;
    const p = m.overlayPrefs(), sync = () => { save(); m.speakOverlaySync(); };
    box.replaceChildren(section('Por cima do jogo'), card(
      hint('Durante a chamada, com o jogo na frente, um painel pequeno num canto mostra quem está na sala e acende quem está falando, além de avisos de quem entrou, saiu ou começou a transmitir. Não aparece na sua transmissão nem nos clipes, não pega o mouse e some quando a Resenha está na frente. Funciona com o jogo em janela ou em "janela sem borda"; em tela cheia exclusiva o Windows não deixa nada por cima.'),
      row('Mostrar por cima do jogo', null, toggle(p.on, (v) => { S.prefs.overlayOn = v; sync(); })),
      row('Só quem está falando', 'O painel fica vazio (e some) enquanto ninguém fala', toggle(p.only, (v) => { S.prefs.overlayOnly = v; sync(); })),
      row('Canto da tela', null, h('select.ov-corner', { 'aria-label': 'Canto da tela', onchange: (e) => { S.prefs.overlayCorner = e.target.value; sync(); } }, [['tl', 'Em cima, à esquerda'], ['tr', 'Em cima, à direita'], ['bl', 'Embaixo, à esquerda'], ['br', 'Embaixo, à direita']].map(([v, l]) => h('option', { value: v, selected: p.corner === v }, l))))));
  }));
  return box;
}
function voicePage(ctx, reg) {
  const voice = ctx.voice;
  const sel = (kind, key, label, after) => {
    const s = h('select', { onchange: () => { setDevice(key, s.value, s.selectedOptions[0]?.dataset.label); save(); after?.(); } }, h('option', { value: '' }, 'Padrão'));
    navigator.mediaDevices?.enumerateDevices().then(ds => ds.filter(d => d.kind === kind).forEach(d => s.append(h('option', { value: d.deviceId, 'data-label': d.label, selected: S.prefs[key] === d.deviceId }, d.label || d.kind))));
    return h('label.f', label, s);
  };
  const meterBar = h('i'), gateMark = h('b.gatemark'), meterWrap = h('div.meter.big', meterBar, gateMark);
  const placeMark = () => { gateMark.style.left = Math.max(0, Math.min(100, (S.prefs.gateDb + 70) / 70 * 100)) + '%'; };
  // como no Discord: o teste devolve a sua voz pelo dispositivo de saída (dá para desligar e a escolha fica salva)
  let test = null, raf = 0, loopback = S.prefs.micTestLoop !== false, testCtx;
  const noInput = note([h('span.hint-ic', icon('warn', 16)), 'O Resenha não está detectando nenhuma entrada do seu microfone. Verifique se você selecionou o dispositivo de entrada correto.']);
  noInput.style.display = 'none';
  const inCallNote = note('Você está em uma sala de voz: durante o teste, seu microfone e o áudio da sala ficam silenciados. Tudo volta ao parar o teste.');
  inCallNote.style.display = 'none';
  const stopTest = () => {
    cancelAnimationFrame(raf); test?.dispose(); test = null; testCtx?.close(); testCtx = null; meterBar.style.width = '0'; testBtn.textContent = 'Testar microfone';
    noInput.style.display = 'none'; inCallNote.style.display = 'none'; voice.setTestMute?.(false);
  };
  reg(stopTest);
  // reiniciar o teste: um de cada vez (cliques seguidos viram um só); o anterior sempre é desligado antes
  let testBusy = null, testAgain = false;
  const restartTest = () => {
    if (voice.active) voice.rebuildMic();
    if (!test && !testBusy) return;
    if (testBusy) { testAgain = true; return; }
    testBusy = (async () => { do { testAgain = false; stopTest(); await startTest(); } while (testAgain); })().finally(() => { testBusy = null; });
  };
  const startTest = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Acesse via HTTPS ou use o app desktop para usar o microfone.');
      const myCtx = testCtx = newAudioContext(); await myCtx.resume();
      const t = await createMic(S.prefs, myCtx);
      if (testCtx !== myCtx) { t.dispose(); myCtx.close(); return; } // parou (ou recomeçou) enquanto abria o microfone
      test = t; test.setLoopback(loopback);
      if (voice.active) { voice.setTestMute?.(true); inCallNote.style.display = ''; }
      if (test.error) toast(test.error, true);
      // sinal cru (antes de porta de ruído/supressão): um microfone de verdade sempre tem algum chiado; zero absoluto por
      // alguns segundos = nada chegando (dispositivo errado, mutado no hardware/sistema ou desconectado)
      const rawAn = myCtx.createAnalyser(); rawAn.fftSize = 2048; myCtx.createMediaStreamSource(test.raw).connect(rawAn);
      const rawBuf = new Float32Array(rawAn.fftSize), buf = new Uint8Array(test.analyser.fftSize);
      let heardAt = performance.now();
      const loop = () => {
        test.analyser.getByteTimeDomainData(buf); let p = 0; for (const v of buf) p = Math.max(p, Math.abs(v - 128)); const db = 20 * Math.log10(Math.max(p / 128, 1e-4)); meterBar.style.width = Math.max(0, Math.min(100, (db + 70) / 70 * 100)) + '%';
        rawAn.getFloatTimeDomainData(rawBuf); let rp = 0; for (const v of rawBuf) rp = Math.max(rp, Math.abs(v));
        const now = performance.now(), live = test.raw.getAudioTracks().some(tr => tr.readyState === 'live' && !tr.muted);
        if (rp > 1e-4 && live) heardAt = now;
        noInput.style.display = now - heardAt > 4000 ? '' : 'none';
        raf = requestAnimationFrame(loop);
      };
      loop(); testBtn.textContent = 'Parar teste';
    } catch (e) { toast(e.message || 'Falha ao acessar o microfone', true); stopTest(); }
  };
  const testBtn = h('button.btn', { onclick: () => (test ? stopTest() : startTest()) }, 'Testar microfone');
  // supressão de ruído: cada nível mostra a voz (barras altas) e o ruído (pontinhos) que sobra
  // proteção por voz (vadgate-*.js): só existe com a redução por IA; ligada por padrão, com sensibilidade ajustável ao vivo
  const aiNoise = () => ['rnnoise', 'gtcrn'].includes(S.prefs.noiseMode);
  const sensTxt = (v) => (v <= 30 ? 'corta mais ruído' : v >= 70 ? 'protege mais a voz' : 'equilibrada') + ` (${v})`;
  const vadSens = h('label.f', { style: { marginTop: '4px' } }, 'Sensibilidade da proteção por voz',
    slider(0, 100, S.prefs.vadSens ?? 50, 5, (v) => { S.prefs.vadSens = v; }, sensTxt, (v) => { save(); voice.micGraph?.setVadGate?.({ sens: v }); test?.setVadGate?.({ sens: v }); }));
  // trava na voz (vadgate-core.js lock): aprende o volume e o tom de quem está no microfone; muda ao vivo
  const lockBox = h('div', toggleCards([{ on: S.prefs.voiceLock === true, label: 'Só a minha voz', sub: 'Abafa vozes ao fundo',
    desc: 'Aprende, nos primeiros segundos falando, o volume e o tom da SUA voz e abafa as outras: alguém conversando no cômodo ao lado (mãe, namorada, TV), além de latido e moto. Gritar ou rir alto continua passando. Vem desligado: só vale a pena com gente falando perto de você. Se a sua voz ficar baixa ou cortando, desligue. Se outra pessoa for falar no mesmo microfone, desligue.',
    prev: h('span.vp-fx', icon('user', 30)), fn: (v) => { S.prefs.voiceLock = v; save(); voice.micGraph?.setVadGate?.({ lock: v }); test?.setVadGate?.({ lock: v }); } }]));
  // Máxima (GTCRN) pausada no silêncio (voice.js GTCRN_PAUSE_MS): economiza processador; experimental (o começo da fala
  // depois de uma pausa pode sair cortado por ~30 ms, até o modelo voltar), por isso desligado e só para quem quiser testar
  const pauseBox = h('div', toggleCards([{ on: S.prefs.gtcrnPause === true, label: 'Pausar a Máxima no silêncio', sub: 'Experimental: economiza processador',
    desc: 'Depois de 2 segundos sem você falar, a IA da redução Máxima para de processar e volta assim que a proteção por voz ouve a sua fala. Gasta bem menos processador em chamadas longas. Pode cortar um pedacinho do começo da primeira palavra depois de um silêncio: teste ouvindo a gravação do teste de microfone.',
    prev: h('span.vp-fx', icon('pause', 30)), fn: (v) => { S.prefs.gtcrnPause = v; save(); restartTest(); } }]));
  const vadExtra = h('div', vadSens, lockBox, pauseBox);
  vadExtra.style.display = S.prefs.vadGate !== false ? '' : 'none';
  const vadBox = h('div', toggleCards([{ on: S.prefs.vadGate !== false, label: 'Proteção por voz', sub: 'Abafa o que não é fala',
    desc: 'Quando a IA não reconhece voz (latido, moto passando, teclado), o microfone é abafado aos poucos em vez de deixar o barulho passar. Não corta o começo nem o fim das palavras.',
    prev: h('span.vp-fx', icon('waves', 30)), fn: (v) => { S.prefs.vadGate = v; save(); vadExtra.style.display = v ? '' : 'none'; restartTest(); } }]), vadExtra);
  // filtro de ruído constante (public/fanfilter-core.js): ventilador, ar-condicionado, ventoinha. Só com a Forte (a Máxima já tira)
  const fanTxt = (v) => (v <= 30 ? 'suave' : v >= 70 ? 'forte' : 'equilibrado') + ` (${v})`;
  const fanSens = h('label.f', { style: { marginTop: '4px' } }, 'Quanto tirar do ruído constante',
    slider(0, 100, S.prefs.fanStrength ?? 50, 5, (v) => { S.prefs.fanStrength = v; }, fanTxt, (v) => { save(); voice.micGraph?.setFanFilter?.({ strength: v }); test?.setFanFilter?.({ strength: v }); }));
  fanSens.style.display = S.prefs.fanFilter !== false ? '' : 'none';
  const fanBox = h('div', toggleCards([{ on: S.prefs.fanFilter !== false, label: 'Filtro de ventilador', sub: 'Tira o chiado constante',
    desc: 'Aprende o som que não para (ventilador, ar-condicionado, ventoinha do PC, chiado do microfone) e tira só ele, antes da IA. A IA sozinha deixava esse chiado passar por baixo da sua voz. Numa sala silenciosa não muda nada.',
    prev: h('span.vp-fx', icon('waves', 30)), fn: (v) => { S.prefs.fanFilter = v; save(); fanSens.style.display = v ? '' : 'none'; restartTest(); } }]), fanSens);
  const showVad = () => { vadBox.style.display = aiNoise() ? '' : 'none'; pauseBox.style.display = S.prefs.noiseMode === 'gtcrn' ? '' : 'none'; fanBox.style.display = S.prefs.noiseMode === 'rnnoise' ? '' : 'none'; };
  showVad();
  const noiseCards = h('div'), drawNoise = () => noiseCards.replaceChildren(choiceCards(Object.keys(NOISE_MODES).map(k => [k, h('span.nz-l', h('b', NOISE_INFO[k][0]), h('small', NOISE_INFO[k][1])), noisePrev(k)]), S.prefs.noiseMode || 'standard', (k) => { if ((S.prefs.noiseMode || 'standard') === k) return; S.prefs.noiseMode = k; save(); showVad(); restartTest(); }));
  drawNoise(); setTimeout(placeMark, 0);
  // "qual filtro usar?": mede o ruído de fundo do microfone cru (sem nenhum filtro) com a pessoa calada e recomenda.
  // Ambiente silencioso + microfone bom: a IA não tem o que tirar e pode deixar a voz levemente metálica -> Leve.
  const envOut = h('div'); let envBusy = false;
  const envBtn = h('button.btn.grey', { onclick: async () => {
    if (envBusy) return; envBusy = true; envBtn.disabled = true; envOut.replaceChildren();
    let st, ctx;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Acesse via HTTPS ou use o app desktop para usar o microfone.');
      st = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: S.prefs.inputId ? { ideal: S.prefs.inputId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
      ctx = newAudioContext(); await ctx.resume();
      const an = ctx.createAnalyser(); an.fftSize = 2048; ctx.createMediaStreamSource(st).connect(an);
      const buf = new Float32Array(an.fftSize), rms = [];
      for (let left = 4; left > 0; left--) {
        envBtn.textContent = `Fique em silêncio… ${left}`;
        for (let i = 0; i < 25; i++) { await new Promise(r => setTimeout(r, 40)); /* janela de ~43 ms a cada 40 ms: cobre o tempo todo */ an.getFloatTimeDomainData(buf); let e = 0; for (const v of buf) e += v * v; rms.push(Math.sqrt(e / buf.length)); }
      }
      rms.sort((a, b) => a - b);
      const floor = 20 * Math.log10(Math.max(rms[Math.floor(rms.length / 2)], 1e-6)), peaks = 20 * Math.log10(Math.max(rms[Math.floor(rms.length * .9)], 1e-6));
      // ruído que vem e vai (latido, porta, teclado) aparece como picos bem acima do fundo
      const bursty = peaks - floor > 12, pick = floor < -62 && !bursty ? 'standard' : floor < -45 ? 'rnnoise' : 'gtcrn';
      const silent = rms[rms.length - 1] < 1e-5; // nem um pico: nada chegando (zero absoluto)
      const why = silent ? 'Nenhum som chegou do microfone: confira o dispositivo de entrada acima.'
        : pick === 'standard' ? 'Ambiente silencioso. Com pouco ruído, a IA não tem o que tirar e pode até deixar a voz um pouco metálica: o filtro Leve basta.'
        : pick === 'rnnoise' ? (bursty ? 'Apareceram barulhos que vêm e vão (teclado, porta, cachorro…). A IA Forte tira isso sem cortar sua voz.' : 'Há um ruído de fundo constante (ventilador, ar-condicionado, PC). A IA Forte resolve com pouca CPU.')
        : 'Ambiente bem barulhento. A Máxima tira mais ruído, mas usa ~2,5x a CPU da Forte; se o PC pesar, volte para a Forte.';
      const cur = S.prefs.noiseMode || 'standard';
      // Linux: chiado/zumbido constante quase sempre é o reforço do microfone (Mic Boost) alto na placa de som; baixar
      // lá resolve na origem, antes de qualquer filtro (que, com ruído forte, sempre come um pouco da voz)
      const linuxTip = !silent && !bursty && floor >= -55 && /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent)
        ? ' No Linux, ruído constante assim costuma ser o "Mic Boost" (reforço do microfone) alto: abra o pavucontrol ou o alsamixer, baixe o Boost para 0 e compense no volume do microfone.' : '';
      envOut.replaceChildren(note([h('span.hint-ic', icon('waves', 16)), h('span', h('b', `Ruído de fundo: ${Math.round(floor)} dB. `), why + linuxTip,
        !silent && (cur === pick ? h('b', ' Você já está usando o recomendado.') : h('button.btn.sm', { style: { marginLeft: '8px' }, onclick: (e) => { S.prefs.noiseMode = pick; save(); drawNoise(); showVad(); restartTest(); e.currentTarget.replaceWith(h('b', ' Aplicado.')); } }, 'Usar ' + NOISE_INFO[pick][0])))]));
    } catch (e) { toast(e.message || 'Falha ao acessar o microfone', true); }
    finally { st?.getTracks().forEach(t => t.stop()); ctx?.close(); envBusy = false; envBtn.disabled = false; envBtn.textContent = 'Analisar meu ambiente'; }
  } }, 'Analisar meu ambiente');
  reg(() => { envBusy = false; });
  const gateLbl = h('span', S.prefs.gateDb + ' dB');
  const gateBox = h('label.f', { style: { marginTop: '4px' } }, 'Limite da porta: ', h('span', S.prefs.gateDb + ' dB')); gateBox.style.display = S.prefs.gate ? '' : 'none';
  const gate = h('input', { type: 'range', min: -70, max: -10, value: S.prefs.gateDb, oninput: () => { S.prefs.gateDb = +gate.value; gateLbl.textContent = gate.value + ' dB'; gateBox.firstElementChild.textContent = gate.value + ' dB'; placeMark(); }, onchange: () => { save(); restartTest(); } });
  gateBox.append(gate);
  const pttBtn = captureKey(h('button.btn.grey'), S.prefs.pttKey, (c) => { S.prefs.pttKey = c; save(); syncGlobalPtt(); }, { combo: false, mouse: true, label: 'Tecla de push-to-talk: ', empty: 'nenhuma (defina em Atalhos)' });
  const dev = (kind) => async () => { try { const s = await navigator.mediaDevices.getUserMedia(kind === 'cam' ? { video: true } : { audio: true }); s.getTracks().forEach(t => t.stop()); toast('Permissão concedida. Reabra a página para listar os nomes.'); } catch (e) { toast(e.message, true); } };
  const camPrev = h('video', { autoplay: true, muted: true, playsInline: true, style: { width: '100%', borderRadius: '8px', background: '#000', display: 'none', marginTop: '12px', transform: S.prefs.camMirror ? 'scaleX(-1)' : '' } });
  let camStream; reg(() => camStream?.getTracks().forEach(t => t.stop()));
  const camBtn = h('button.btn.grey', { onclick: async () => { if (camStream) { camStream.getTracks().forEach(t => t.stop()); camStream = null; camPrev.style.display = 'none'; return; } try { camStream = await navigator.mediaDevices.getUserMedia({ video: { deviceId: S.prefs.videoId ? { exact: S.prefs.videoId } : undefined, height: { ideal: S.prefs.camRes }, frameRate: { ideal: S.prefs.camFps } } }); camPrev.srcObject = camStream; camPrev.style.display = 'block'; } catch (e) { toast('Câmera: ' + e.message, true); } } }, 'Testar câmera');
  // "Redefinir voz e vídeo": redesenha a página com os valores novos
  const redraw = () => { stopTest(); camStream?.getTracks().forEach(t => t.stop()); root.replaceWith(voicePage(ctx, reg)); };
  // cancelamento de eco do som do próprio app (voice.js echoConstraint): desligado por padrão, cortava a voz com vídeo tocando
  const echoAllRow = row('Cancelar também o som do app', 'Por padrão o cancelamento de eco tira só a voz e as transmissões da chamada. Ligado, tira também vídeos do Watch Together, soundboard e clipes que saem dos seus alto-falantes, mas pode cortar a sua voz enquanto eles tocam. Só faz sentido sem fone de ouvido.',
    toggle(S.prefs.echoAll === true, v => { S.prefs.echoAll = v; save(); restartTest(); }));
  echoAllRow.style.display = S.prefs.echo === false ? 'none' : '';
  const root = h('div', h('h2', 'Voz e vídeo'),
    card(sel('audioinput', 'inputId', 'Dispositivo de entrada', restartTest), sel('audiooutput', 'outputId', 'Dispositivo de saída', () => { applyOutput(voice); test?.setOutput?.(S.prefs.outputId); }),
      h('label.f', 'Volume do microfone', slider(0, 200, S.prefs.inputVolume, 5, v => { S.prefs.inputVolume = v; save(); if (test) test.gain.gain.value = v / 100; if (voice.micGraph) voice.micGraph.gain.gain.value = v / 100; }, v => v + '%')),
      h('label.f', 'Volume geral da voz', slider(0, 100, S.prefs.volume, 5, v => { S.prefs.volume = v; save(); voice.peers.forEach((_, id) => voice.applyVolume(id)); }, v => v + '%')),
      !navigator.mediaDevices?.enumerateDevices ? null : h('button.btn.grey', { onclick: dev('mic') }, 'Pedir permissão do microfone')),
    section('Supressão de ruído'), card(hint('A redução por IA (Forte e Máxima) tira sons que não são voz humana, como cachorro latindo, moto, aspirador, teclado e porta batendo, sem cortar sua fala. Com "Só a minha voz" (logo abaixo), também abafa outras pessoas falando ao fundo. Ela roda 100% no seu aparelho: nenhum áudio sai do seu computador para ser filtrado. Filtra só o SEU microfone (o ruído dos outros depende do filtro deles) e vale para todas as salas, chamadas de vídeo e transmissões até você trocar. Em ambiente silencioso com um microfone bom, prefira Leve ou Sem filtro: a IA pode piorar um pouco a voz.'),
      noiseCards, h('div.btns', { style: { marginTop: '10px' } }, envBtn, h('span', { style: { color: 'var(--text-muted)' } }, 'Mede o ruído do seu ambiente e sugere o filtro')), envOut, fanBox, vadBox,
      toggleCards([
        { on: S.prefs.gate, label: 'Porta de ruído', desc: 'Silencia o microfone abaixo do limite. Útil com teclado mecânico e ventoinhas.', prev: h('span.vp-gate', h('i.g1'), h('i.g2'), h('i.g3'), h('i.g4'), h('i.g5'), h('b.vp-line')), fn: v => { S.prefs.gate = v; save(); gateBox.style.display = v ? '' : 'none'; restartTest(); } },
        { on: S.prefs.echo !== false, label: 'Cancelamento de eco', desc: 'Evita que a voz dos outros saindo dos seus alto-falantes volte pelo microfone.', prev: h('span.vp-echo', icon('vol', 26), h('i.e1'), h('i.e2'), h('i.e3')), fn: v => { S.prefs.echo = v; save(); echoAllRow.style.display = v ? '' : 'none'; restartTest(); } },
        { on: S.prefs.agc === true, label: 'Ganho automático', desc: 'Deixa sua voz sempre no mesmo volume, perto ou longe do microfone: sobe a voz baixa e desce a alta, só enquanto você fala (nas pausas não aumenta o ruído). É do próprio app e nunca mexe no volume do microfone do Windows. Se o seu microfone ficou baixo por causa do ganho automático antigo, volte o volume dele para 100% em Configurações do Windows → Som → Entrada.', prev: h('span.vp-agc', h('i', { style: { height: '30%' } }), h('i', { style: { height: '70%' } }), h('i', { style: { height: '45%' } }), h('b.vp-eq'), h('i.eq', { style: { height: '55%' } }), h('i.eq', { style: { height: '55%' } }), h('i.eq', { style: { height: '55%' } })), fn: v => { S.prefs.agc = v; save(); restartTest(); } }]),
      gateBox, echoAllRow),
    section('Teste de microfone'), card(hint('Está com problemas no microfone? Comece um teste e fale algo: sua voz volta pelo dispositivo de saída escolhido acima e a barra mostra o nível que chega.'),
      h('div.btns', testBtn, h('span', { style: { color: 'var(--text-muted)' } }, 'Ouvir a mim mesmo (use fones!)'), toggle(loopback, (v) => { loopback = v; S.prefs.micTestLoop = v; save(); test?.setLoopback(v); })), meterWrap, noInput, inCallNote),
    overlayCard(),
    section('Botão de entrar na sala'), card(row('Tamanho do botão no palco', 'Fora da chamada, a sala de voz mostra um botão para entrar. Compacto ocupa menos espaço; o botão "Entrar" pequeno no topo, ao lado do nome da sala, aparece sempre.',
      seg({ big: 'Grande', compact: 'Compacto' }, S.prefs.joinBtn === 'compact' ? 'compact' : 'big', (v) => { S.prefs.joinBtn = v; save(); document.dispatchEvent(new Event('join-btn-changed')); }))),
    section('Modo de entrada'), card(choiceCards([['vad', 'Atividade de voz', h('span.im-prev', icon('waves', 28), h('small', 'Fala e já sai'))], ['ptt', 'Push-to-talk', h('span.im-prev', icon('keyboard', 28), h('small', 'Segura a tecla para falar'))]], S.prefs.inputMode || 'vad', v => { S.prefs.inputMode = v; save(); voice.applyMute(); syncGlobalPtt(); }), h('div', { style: { marginTop: '12px' } }, pttBtn), hint(pttHint()),
      row('Avisar quando eu falar mutado', 'Na chamada, com o microfone mutado, um aviso em cima do botão do microfone lembra que ninguém está ouvindo e oferece desmutar. Só o seu aparelho analisa o som: nada sai para a sala.', toggle(S.prefs.mutedTalkWarn !== false, v => { S.prefs.mutedTalkWarn = v; save(); }))),
    section('Qualidade da voz'), card(h('label.f', 'Taxa de bits do áudio', seg(VOICE_BITRATES, S.prefs.voiceBitrate ?? 'auto', v => { S.prefs.voiceBitrate = v; save(); voice?.retuneAudio(); })), hint('Automático: voz mono a 64 kbps, que já soa perfeita; desce para 48 ou 32 kbps se a sua conexão tiver perda ou ping alto. 128 kbps ou mais só faz diferença para música e pesa para todos: o servidor repassa a sua voz para cada pessoa da sala. O nível atual aparece no painel de voz.')),
    section('Efeitos de voz'), card(toggleCards([{ on: S.prefs.hearFx !== false, label: 'Ouvir efeitos de voz dos outros', sub: 'Desligado: todo mundo com a voz normal', desc: 'Dá também para desligar só de uma pessoa: clique direito nela → "Ouvir sem efeito de voz".', prev: h('span.vp-fx', icon('mask', 30), h('i.fx-w'), h('i.fx-w.w2')), fn: v => { S.prefs.hearFx = v; save(); if (voice) for (const uid of voice.peers.keys()) voice.applyVolume(uid); } }])),
    section('Câmera'), card(sel('videoinput', 'videoId', 'Câmera'), h('label.f', 'Resolução', seg({ 360: '360p', 720: '720p', 1080: '1080p' }, S.prefs.camRes, v => { S.prefs.camRes = v; save(); })), h('label.f', 'Quadros por segundo', seg({ 15: '15', 30: '30', 60: '60' }, S.prefs.camFps, v => { S.prefs.camFps = v; save(); })),
      row('Inverter a imagem', 'Espelha a sua câmera para todos na chamada (útil quando a imagem aparece ao contrário, com textos invertidos). Também fica no clique direito do botão da câmera.', toggle(!!S.prefs.camMirror, v => { S.prefs.camMirror = v; save(); camPrev.style.transform = v ? 'scaleX(-1)' : ''; voice?.sendState?.(); })),
      camBtn, camPrev),
    section('Solução de problemas'), card(hint('Não ouve ninguém, ninguém ouve você ou o vídeo não funciona? A verificação confere sozinha mute, permissões da sala e do navegador, aparelhos, o sinal do microfone e a conexão, e mostra o conserto.'),
      h('div.btns', h('button.btn.green', { onclick: () => openVoiceHelp(voice, { nameOf }) }, icon('info', 16), 'Verificar problemas de voz'),
        h('button.btn.grey', { onclick: () => resetVoiceSettings(voice).then(ok => ok && redraw()) }, 'Redefinir voz e vídeo')),
      note('"Redefinir voz e vídeo" volta só microfone, saída, câmera, volumes, modo de entrada e filtros para o padrão. Tema, atalhos e volumes por pessoa ficam.')),
    section('Diagnóstico'), card(h('button.btn.grey', { onclick: async () => { const st = voice.active ? await voice.stats() : []; modal('Diagnóstico de voz', voice.active ? 'Conexões com os outros participantes' : 'Você não está em uma sala de voz', h('div', ...st.map(s => row(user(s.uid).display_name, `estado: ${s.state}`, h('b', s.rtt != null ? s.rtt + ' ms' : '—'))), !st.length && hint('Entre em uma sala de voz para ver os dados.')), [{ label: 'Fechar' }]); } }, 'Ver conexões agora'),
      h('button.btn.grey', { style: { marginLeft: '8px' }, onclick: () => { voice.active ? voice.rebuildMic().then(() => toast('Áudio reiniciado')) : toast('Entre em uma sala primeiro', true); } }, 'Reiniciar áudio')),
    !window.isSecureContext && card(note([h('span.hint-ic', icon('warn', 16)), 'Conexão não segura (HTTP): navegadores só liberam microfone/câmera/tela em HTTPS. Use https://…:3443 ou o aplicativo desktop.'])));
  return root;
}

// ============================ Transmissão ============================
function streamPage() {
  const o = { res: 1080, fps: 30, hint: 'motion', audio: true, ...S.prefs.screen };
  const commit = () => { S.prefs.screen = { res: o.res, fps: o.fps, hint: o.hint, audio: o.audio }; save(); };
  return h('div', h('h2', 'Transmissão de tela'), hint('Valores iniciais de cada transmissão.'),
    card(qualityPanel(o, commit), row('Compartilhar áudio do sistema por padrão', null, toggle(o.audio, v => { o.audio = v; commit(); }))),
    section('Experimental'),
    card(h('label.f', 'Método de captura (Beta)', seg(CAPTURE_METHODS, captureMode(S.prefs), v => { S.prefs.captureMethod = v; save(); })),
      hint('Automático troca sozinho entre WGC e DXGI se a imagem falhar. Clássico = versão anterior. Vale a partir de 60 FPS no app para Windows.')),
    card(row('Teste: transmissão a 120 FPS', 'A transmissão normal fica limitada a ~48 FPS pelo Windows. Este teste usa um programa à parte (pacote de teste) que captura sem esse limite, e mede aqui quantos quadros chegam. Entre numa sala de voz antes.',
      h('button.btn', { onclick: () => openNativeTest() }, 'Abrir teste'))),
    section('Codecs de vídeo'), card(codecPanel()));
}

// ============================ Sons do app ============================
function soundsPage() {
  const groups = { voz: ['Voz', 'mic'], transmissão: ['Transmissão', 'screen'], chat: ['Mensagens e chamadas', 'dm'] };
  // ícone de cada som: o que acontece quando ele toca
  const ICON = { mute: 'micoff', unmute: 'mic', deafen: 'headoff', undeafen: 'headset', selfJoin: 'arrowr', selfLeave: 'phoneoff', join: 'users', leave: 'logout', camOn: 'video', camOff: 'eye',
    streamStart: 'live', streamStop: 'stop', selfStreamStart: 'screen', selfStreamStop: 'stop', ring: 'phone', mention: 'bell', message: 'dm', friend: 'invite', error: 'warn' };
  const tileFor = (name) => {
    const [label] = SOUND_DEFS[name], cfg = soundCfg(name);
    const status = h('small.snd-st', cfg.url ? 'Som personalizado' : 'Som padrão');
    const tile = h('div.snd-tile' + (cfg.on ? '.on' : ''));
    const sw = h('button.snd-sw', { type: 'button', role: 'switch', 'aria-checked': String(!!cfg.on), 'aria-label': (cfg.on ? 'Desligar ' : 'Ligar ') + label, onclick: () => { cfg.on = !cfg.on; save(); tile.classList.toggle('on', cfg.on); sw.setAttribute('aria-checked', String(cfg.on)); } }, h('span.tg-sw'));
    const vol = h('input', { type: 'range', min: 0, max: 100, step: 5, value: cfg.vol, 'aria-label': 'Volume de ' + label, oninput: () => { cfg.vol = +vol.value; volLbl.textContent = vol.value + '%'; }, onchange: () => save() });
    const volLbl = h('small.snd-vl', cfg.vol + '%');
    tile.append(
      h('div.snd-top', h('span.snd-ic', icon(ICON[name] || 'vol', 22)), sw),
      h('b.snd-name', label), status,
      h('div.snd-vol', icon('vollow', 14), vol, volLbl),
      h('div.snd-acts',
        h('button.snd-play', { type: 'button', title: 'Testar', onclick: () => playSound(name, { force: true }) }, icon('play', 16), 'Ouvir'),
        h('button.snd-b', { type: 'button', title: 'Usar seu próprio áudio (até 1 MB, 5 s)', onclick: async () => { const u = await uploadFile('audio/*', 1); if (u) { cfg.url = u.url; save(); status.textContent = 'Som personalizado'; } } }, icon('music', 16)),
        h('button.snd-b', { type: 'button', title: 'Voltar ao som padrão', onclick: () => { cfg.url = null; save(); status.textContent = 'Som padrão'; } }, icon('refresh', 16))));
    return tile;
  };
  // volume de cada grupo, sem mexer nos outros: notificações baixinhas e os sons da chamada no normal (ou o contrário)
  const GV = { chat: ['Volume das notificações', 'Mensagens, menções, mensagens diretas, chamadas recebidas e pedidos de amizade'], voz: ['Volume dos sons da chamada', 'Entrar, sair, mutar, câmera'], transmissão: ['Volume dos sons de transmissão', 'Começar e parar de transmitir'] };
  const groupVol = (g) => { const k = SOUND_GROUP_VOL[g]; return h('div.snd-gvol', h('label.f', GV[g][0], h('small.mut', GV[g][1]), slider(0, 100, S.prefs[k] ?? 100, 5, v => { S.prefs[k] = v; save(); }, v => v + '%', () => playSound({ chat: 'mention', voz: 'join', transmissão: 'streamStart' }[g], { force: true })))); };
  return h('div', h('h2', 'Sons'),
    card(toggleCards([{ on: !!S.prefs.soundsMuted, label: 'Silenciar todos os sons do app', sub: 'Nenhum efeito sonoro toca', prev: h('span.snd-hero', icon('volmute', 30), h('i.sh-x')), fn: v => { S.prefs.soundsMuted = v; save(); } }]),
      h('label.f', { style: { marginTop: '12px' } }, 'Volume geral dos sons', slider(0, 100, S.prefs.soundVolume, 5, v => { S.prefs.soundVolume = v; save(); }, v => v + '%'))),
    // cada grupo fechado por padrão (19 sons com chave, volume e arquivo próprio pesavam a página): abre para personalizar
    ...Object.entries(groups).map(([g, [title, ic]]) => { const names = Object.keys(SOUND_DEFS).filter(n => SOUND_DEFS[n][1] === g), on = names.filter(n => soundCfg(n).on).length;
      return h('details.snd-det', h('summary', icon(ic, 16), h('b', title), h('small.mut', `${on} de ${names.length} ligados`), icon('chevdown', 16)), groupVol(g), h('div.snd-grid', names.map(tileFor))); }),
    hint([icon('music', 14), ' troca o som pelo seu próprio arquivo de áudio; ', icon('refresh', 14), ' volta ao padrão. As configurações acompanham sua conta.']));
}

// ============================ Soundboard (gerenciar) ============================
// atalho direto no som: clicar e apertar a tecla (× remove). Mostra também o Alt + NumPad automático, se houver.
function sbKeyChip(s) {
  const own = (S.prefs.sbKeys || {})[s.id], pad = !own && keyOfSound(s.id, null);
  const btn = captureKey(h('button.sbp-key' + (own ? '.on' : ''), { type: 'button', title: own ? 'Trocar o atalho' : 'Definir atalho: clique e aperte a tecla' }), own || '', (c) => assignKey(s, c),
    { combo: true, empty: pad ? comboLabel(pad).replace('Alt + NumPad ', 'Alt+Num ') : '+ Atalho', placeholder: 'Aperte…' });
  return h('div.sbp-keyrow', btn, own && h('button.sbp-keyrm', { type: 'button', title: 'Remover atalho', 'aria-label': 'Remover atalho de ' + s.name, onclick: () => assignKey(s, '') }, icon('x', 12)));
}
// som de entrada (I10): escolha geral e, opcional, por servidor. Opções agrupadas por origem (meus sons, cada servidor).
function entrySoundCard() {
  const opts = (sel, extra) => [...extra.map(([v, l]) => h('option', { value: v, selected: sel === v }, l)),
    ...soundSources().filter(src => src.sounds.length).map(src => h('optgroup', { label: src.title }, src.sounds.map(x => h('option', { value: x.id, selected: sel === x.id }, `${x.emoji ? x.emoji + ' ' : ''}${x.name}`))))];
  const preview = (id) => { const x = id && findSound(id); if (x) playLocal(x.url, soundVol(x), ENTRY_SECS); };
  const main = h('select', { 'aria-label': 'Som ao entrar numa sala', onchange: (e) => { S.prefs.entrySound = e.target.value || null; save(); preview(e.target.value); } }, opts(S.prefs.entrySound || '', [['', 'Nenhum (som padrão)']]));
  const per = S.prefs.entrySoundG || {};
  const guilds = [...S.guilds.values()];
  const perRows = guilds.map(g => h('label.f.es-g', g.name, h('select', { onchange: (e) => { const m = { ...(S.prefs.entrySoundG || {}) }; if (e.target.value) m[g.id] = e.target.value; else delete m[g.id]; S.prefs.entrySoundG = m; save(); preview(e.target.value); } },
    opts(per[g.id] || '', [['', 'Igual ao de cima'], ['-', 'Nenhum neste servidor']]))));
  return card(h('h3', 'Som ao entrar numa sala'),
    hint(`Quando você entra numa sala de voz, quem já está lá ouve este som no lugar do som normal de entrada (até ${ENTRY_SECS} s, no máximo uma vez a cada 5 minutos).`),
    h('label.f', 'Som', main),
    guilds.length > 0 && h('details.es-per', Object.keys(per).length ? { open: true } : {}, h('summary', 'Escolher um som diferente por servidor'), ...perRows),
    toggleCards([{ on: S.prefs.sbNoEntry !== true, prev: h('span.snd-hero', icon('soundboard', 30)), label: 'Ouvir o som de entrada dos outros', sub: 'Desligado, você ouve o som normal de "entrou" no lugar', fn: v => { S.prefs.sbNoEntry = !v; save(); } }]));
}
function soundboardPage() {
  const box = h('div');
  const draw = () => {
    box.replaceChildren(...soundSources().map(src => {
      const canEdit = src.own || (src.guild && can(src.guild.id, PERM.MANAGE_GUILD));
      const head = h('div.sbp-head',
        src.own ? h('span.sbp-ic', icon('user', 20)) : src.guild?.icon ? h('img.sbp-ic', { src: src.guild.icon, alt: '' }) : h('span.sbp-ic', (src.title || '?').slice(0, 2).toUpperCase()),
        h('div.sbp-t', h('b', src.title), h('small', `${src.sounds.length} ${src.sounds.length === 1 ? 'som' : 'sons'}`)),
        !src.own && h('button.sbp-use' + (!src.off ? '.on' : ''), { type: 'button', role: 'switch', 'aria-checked': String(!src.off), title: 'Mostrar os sons deste servidor no soundboard', onclick: () => { (S.prefs.sbOffGuilds ||= {})[src.key] = !src.off; save(); draw(); } }, h('span.tg-sw'), 'Usar neste servidor'));
      const pads = src.sounds.length ? h('div.sbp-grid' + (src.off ? '.off' : ''), src.sounds.map(s => h('div.sbp-pad',
        h('button.sbp-play', { type: 'button', title: 'Ouvir ' + s.name, onclick: (e) => { playLocal(s.url, soundVol(s)); const b = e.currentTarget; b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit'); } },
          h('span.sbp-e', soundEmoji(s.emoji)), h('span.sbp-n', s.name), h('small.sbp-v', icon('vol', 12), soundVol(s) + '%')),
        canEdit && h('button.sbp-edit', { type: 'button', title: 'Editar ' + s.name, 'aria-label': 'Editar ' + s.name, onclick: () => editSound(src, s) }, icon('edit', 14)),
        sbKeyChip(s))),
        canEdit && src.own && h('button.sbp-pad.sbp-add', { type: 'button', onclick: () => addSound(null) }, icon('plus', 26), h('span', 'Novo som')))
        : h('div.sbp-empty', icon('soundboard', 28), h('span', src.own ? 'Você ainda não tem sons. Adicione um curtinho (até 15 s; dá para cortar um áudio maior aqui).' : 'Nenhum som neste servidor ainda.'), src.own && h('button.btn', { onclick: () => addSound(null) }, '+ Novo som'));
      return card(head, pads);
    }));
  };
  const onChange = () => draw();
  document.addEventListener('sb-changed', onChange); draw(); queueMicrotask(() => whenGone(box, () => document.removeEventListener('sb-changed', onChange)));
  return h('div', h('h2', 'Soundboard'),
    card(toggleCards([{ on: !!S.prefs.sbMuted, label: 'Silenciar sons do soundboard', sub: 'Você deixa de ouvir os sons que os outros tocam', prev: h('span.snd-hero', icon('soundboard', 30), h('i.sh-x')), fn: v => { S.prefs.sbMuted = v; save(); } }]),
      h('label.f', { style: { marginTop: '12px' } }, 'Volume dos sons que você ouve', slider(0, 100, S.prefs.sbVolume ?? 70, 5, v => { S.prefs.sbVolume = v; save(); }, v => v + '%'))),
    entrySoundCard(),
    hint(['Abra o soundboard rapidamente pelo botão ', icon('soundboard', 14), ' da barra do usuário ou da chamada. Clique direito num som: favoritar, atalho, prévia. O botão de atalho embaixo de cada som aqui define a tecla dele.']), box);
}

// ============================ Notificações ============================
// horário de silêncio (public/quiet.js): todo dia, servidores sem som nem aviso; DMs e chamadas ainda avisam (opção)
function quietBlock(redraw) {
  const q = { ...QUIET_DEFAULT, ...(S.prefs.quiet || {}) };
  const save = () => { S.prefs.quiet = { ...q, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }; savePrefs(); redraw(); };
  const time = (k) => h('input.qt-time', { type: 'time', value: q[k], 'aria-label': k === 'from' ? 'Começa às' : 'Termina às', onchange: (e) => { if (e.target.value) { q[k] = e.target.value; save(); } } });
  return h('div.np-quiet',
    h('p.mut', 'Todo dia, nesse horário, os servidores ficam sem som e sem aviso (as não lidas continuam contando). No celular, o "Bora?" e os convites para a call não chegam. Seu status não muda.'),
    row('Ligar o horário de silêncio', quietNow(S.prefs) ? 'Agora está no horário de silêncio' : null, toggle(q.on, (v) => { q.on = v; save(); })),
    q.on && h('div.qt-range', h('span', 'Das'), time('from'), h('span', 'às'), time('to')),
    q.on && row('Mensagens diretas e chamadas ainda avisam', 'Desligue para silenciar tudo nesse horário', toggle(q.dms !== false, (v) => { q.dms = v; save(); })));
}
function notificationsPage() {
  const root = h('div');
  const cfgAll = (S.prefs.notifyCfg ||= {}), chLv = (cfgAll.chLevel ||= {}), chMute = (cfgAll.channels ||= {}), chUn = (cfgAll.chUnmute ||= {});
  const gcfg = (g) => (cfgAll[g.id] ||= { level: 'all', muted: false, noEveryone: false });
  const tile = (on, cls, ic, label, sub, fn, title) => h('button.ntile.big' + cls + (on ? '.on' : ''), { type: 'button', 'aria-pressed': String(on), title, onclick: fn }, ic, h('span.nt-l', label), sub && h('small', sub));
  const levelCards = (cur, on) => choiceCards([
    ['all', 'Todas as mensagens', h('span.nl-prev', icon('bell', 26), h('i.nl-bars', h('b'), h('b'), h('b')))],
    ['mentions', 'Só @menções', h('span.nl-prev.at', '@')],
    ['none', 'Nada', h('span.nl-prev.off', icon('volmute', 26))]], cur || 'all', on);
  const draw = () => {
    const preview = S.prefs.notifPreview !== false;
    // canais com ajuste próprio ou silenciados
    const custom = [...new Set([...Object.keys(chLv), ...Object.keys(chMute), ...Object.keys(chUn)])].map(id => channelById(id)).filter(Boolean);
    const until = (id) => { const u = chMute[id]; return u === true ? 'até você reativar' : u > Date.now() ? 'até ' + new Date(u).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : null; };
    const LVL = { all: 'Todas', mentions: 'Só @menções', none: 'Nada' };
    root.replaceChildren(h('h2', 'Notificações'),
      section('Como você é avisado'),
      card(h('div.np-row',
        h('div.nc-tiles.np-tiles',
          tile(!!S.prefs.desktopNotif, '.nt-desk', icon('screen', 26), 'Área de trabalho', S.prefs.desktopNotif ? 'Ligado' : 'Desligado', async () => {
            if (!S.prefs.desktopNotif && 'Notification' in window && Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') return toast('O navegador bloqueou as notificações', true);
            S.prefs.desktopNotif = !S.prefs.desktopNotif; save(); draw();
          }, 'Avisos do sistema para menções e mensagens diretas quando a janela não está em foco'),
          tile(preview, '.nt-every', icon('eye', 26), 'Mostrar o texto', preview ? 'A mensagem aparece no aviso' : 'Só "Nova mensagem"', () => { S.prefs.notifPreview = !preview; save(); draw(); }, 'Mostrar o texto da mensagem dentro do aviso'),
          tile(S.prefs.quietElsewhere !== false, '.nt-else', icon('phone', 26), 'Só onde estou', S.prefs.quietElsewhere !== false ? 'Silencia aqui se outro aparelho estiver em uso' : 'Avisa em todos os aparelhos', () => { S.prefs.quietElsewhere = S.prefs.quietElsewhere === false; save(); draw(); }, 'Com o PC em uso, o celular (e as outras janelas) não tocam nem mostram aviso; o que você lê num aparelho some das notificações dos outros na hora'),
          tile(false, '.nt-link', icon('vol', 26), 'Sons', 'Abrir a página de sons', () => document.querySelector('#settings .ni[data-k="sounds"]')?.click(), 'Sons de mensagem, menção, chamada e voz')),
        // prévia: como o aviso aparece
        h('div.np-preview', { 'aria-hidden': 'true' }, h('small', 'Prévia'),
          h('div.np-toast' + (S.prefs.desktopNotif ? '' : '.off'), h('div.np-ic', icon('dm', 18)), h('div', h('b', 'Ana Clara'), h('span', preview ? 'bora jogar hoje? 🎮' : 'Nova mensagem')))))),
      card(h('label.f.np-vol', 'Volume das notificações', h('small.mut', 'Mensagens, menções, mensagens diretas, chamadas e pedidos de amizade. Os sons da chamada têm o volume deles, em Sons.'),
        slider(0, 100, S.prefs.notifVolume ?? 100, 5, v => { S.prefs.notifVolume = v; save(); }, v => v + '%', () => playSound('mention', { force: true })))),
      // ideia "notification settings" (Stoat #1254): número no ícone e o ícone piscando na barra de tarefas
      section('Ícone e barra de tarefas'),
      card(h('div.np-badge',
        h('p.mut', 'O que aparece no ícone da Resenha (aba do navegador, app instalado e barra de tarefas do app desktop) quando há algo novo.'),
        choiceCards([
          ['mentions', 'Número de menções', h('span.nb-prev', h('span.nb-ic', icon('dm', 22)), h('b.nb-num', '3'))],
          ['unread', 'Menções e ponto para não lidas', h('span.nb-prev', h('span.nb-ic', icon('dm', 22)), h('b.nb-dot'))],
          ['off', 'Nada no ícone', h('span.nb-prev', h('span.nb-ic', icon('dm', 22)))]], S.prefs.badgeMode || 'mentions',
        (v) => { S.prefs.badgeMode = v; save(); window.__lc?.updateTitle?.(); }),
        toggleCards([
          { on: S.prefs.taskbarFlash !== false, label: 'Piscar quando chamarem você', desc: 'Menção, mensagem direta ou chamada com a Resenha em segundo plano: o ícone pisca na barra de tarefas (app desktop) ou o título da aba alterna (navegador) até você voltar.',
            prev: h('span.nb-prev.blink', h('span.nb-ic', icon('dm', 22))), fn: (v) => { S.prefs.taskbarFlash = v; save(); } },
          { on: S.prefs.notifSound !== false, label: 'Som com o aviso', desc: 'Toca o som de menção junto com o aviso (volume acima; os sons de cada tipo ficam em Sons).',
            prev: h('span.nb-prev', icon('vol', 24)), fn: (v) => { S.prefs.notifSound = v; save(); } }]))),
      ...boraPrefsBlock({ section, row, seg, toggle }), // "Bora?" e avisos no celular pelo ntfy (public/bora.js)
      ...intentPrefsBlock({ section, row, seg }), // "A fim de jogar": quem pode me chamar e jogos silenciados (public/intents.js)
      section('Modo foco'),
      card(h('div.np-focus',
        h('p.mut', 'Só mensagens diretas e chamadas para você tocam som e mostram aviso. Os servidores continuam marcando o que não foi lido, em silêncio. Seu status não muda: os amigos continuam te vendo online.'),
        choiceCards([['off', 'Desligado', h('span.nl-prev', icon('bell', 26))], ['on', 'Ligado', h('span.nl-prev.at', icon('dm', 26))]], focusOn() ? 'on' : 'off',
          (v) => { setFocus(v === 'on' ? true : null); draw(); }),
        focusOn() && h('div.np-focus-t', h('small.mut', 'Modo foco ' + focusLabel() + '. Desligar automaticamente:'),
          h('div.seg', FOCUS_TIMES.map(([l, v]) => h('button', { type: 'button', onclick: () => { setFocus(focusUntilOf(v)); draw(); } }, l)))))),
      section('Horário de silêncio'),
      card(quietBlock(draw)),
      section('Por servidor'),
      ...(S.guilds.size ? [...S.guilds.values()].map(g => {
        const c = gcfg(g), set = (fn) => { fn(); save(); draw(); };
        return card(h('div.np-srv',
          h('div.np-srv-h', g.icon ? h('img.np-gi', { src: g.icon, alt: '' }) : h('div.np-gi', g.name.slice(0, 2).toUpperCase()), h('b', g.name)),
          levelCards(c.level, (v) => set(() => { c.level = v; })),
          h('div.nc-tiles.np-tiles',
            tile(!c.noEveryone, '.nt-every', h('span.nt-chips', h('i', '@everyone'), h('i', '@here')), null, null, () => set(() => { c.noEveryone = !c.noEveryone; }), c.noEveryone ? 'Avisos de @everyone e @here desligados' : 'Receber avisos de @everyone e @here'),
            tile(muteOn(c.muted), '.nt-mute', icon(muteOn(c.muted) ? 'volmute' : 'bell', 24), muteOn(c.muted) ? (c.muted === true ? 'Servidor silenciado' : 'Silenciado até ' + new Date(c.muted).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })) : 'Silenciar servidor', null, () => set(() => { c.muted = !muteOn(c.muted); }), 'Silenciar o servidor inteiro (por um tempo: clique direito no servidor → Silenciar)')),
          muteOn(c.muted) && h('div.np-unmute', icon('bell', 14), h('span', 'Quer avisos só de alguns canais (anúncios, por exemplo)? Clique direito no canal ou na categoria → ', h('b', 'Reativar este canal'), '. O resto do servidor continua silenciado.'),
            ...g.channels.filter(x => chUn[x.id]).map(x => h('span.np-unch', (x.type === 4 ? '' : '#') + x.name)))));
      }) : [note('Você ainda não está em nenhum servidor.')]),
      custom.length > 0 && section('Canais e conversas com ajuste próprio'),
      custom.length > 0 && card(h('div.np-chs', custom.map(ch => {
        const g = ch.guild_id && guild(ch.guild_id), u = until(ch.id), name = ch.type === 1 ? '@' + (user(ch.recipients?.find(r => r.id !== S.me.id)?.id)?.display_name || 'conversa') : '#' + ch.name;
        return h('div.np-ch', h('div.np-ch-t', h('b', name), h('small', [g?.name, ch.type === 4 && 'categoria', chLv[ch.id] && LVL[chLv[ch.id]], u && 'silenciado ' + u, chUn[ch.id] && (muteOn(cfgAll[ch.guild_id]?.muted) ? 'reativado (servidor silenciado)' : 'reativado se o servidor for silenciado')].filter(Boolean).join(' · '))),
          h('button.btn.grey', { onclick: () => { delete chLv[ch.id]; delete chMute[ch.id]; delete chUn[ch.id]; save(); draw(); } }, 'Voltar ao padrão'));
      }))));
  };
  draw();
  return root;
}

// ============================ Clipes ============================
// como na aba Clipes do Discord: ligar, atalho, duração, codificação pela placa e onde ficam. Os clipes ficam só neste
// aparelho (IndexedDB) até a pessoa compartilhar; quem preferir o jeito antigo posta direto no chat da sala.
function clipsPage(reg) {
  const root = h('div');
  const mode = S.prefs.clipsOn === true ? 'all' : S.prefs.clipsOn === false ? 'off' : 'others';
  const restart = () => { stopAllBuffers(); document.dispatchEvent(new Event('voice-rerender')); }; // a gravação recomeça com o ajuste novo
  const keyBtn = () => {
    const btn = captureKey(h('button.btn.grey', { style: { minWidth: '190px' } }), hotkey('keyClip'), (c) => { S.prefs.keyClip = c; save(); if (desktop) desktop.setSettings(desktopHotkeys()); draw(); }, { combo: true, empty: 'Nenhum atalho' });
    return h('div.keyctl', btn, hotkey('keyClip') !== KEY_DEFAULTS.keyClip && h('button.ibtn.key-def', { type: 'button', title: `Voltar ao padrão (${comboLabel(KEY_DEFAULTS.keyClip)})`, onclick: () => { S.prefs.keyClip = KEY_DEFAULTS.keyClip; save(); if (desktop) desktop.setSettings(desktopHotkeys()); draw(); } }, icon('refresh', 16)));
  };
  const usage = h('span.mut', 'Calculando…');
  const refreshUsage = () => localClipsUsage().then(u => { usage.textContent = u.count ? `${u.count} ${u.count === 1 ? 'clipe' : 'clipes'} · ${mb(u.bytes)} neste aparelho` : 'Nenhum clipe guardado neste aparelho'; });
  reg?.(onLocalClips(refreshUsage));
  const draw = () => {
    const secs = [15, 30, 60, 120].includes(S.prefs.clipSecs) ? S.prefs.clipSecs : 30;
    root.replaceChildren(h('h2', 'Clipes'),
      hint('Durante uma transmissão na sala de voz, a Resenha guarda os últimos segundos em segundo plano. Apertou o atalho logo depois do lance, ele vira um clipe. Como no Discord, o clipe fica só neste aparelho: você escolhe qual compartilhar pelo + do campo de mensagem → Compartilhar um clipe.'),
      card(
        row('Gravar clipes', 'Com os clipes automáticos ligados (abaixo), a sua transmissão também grava, mesmo em "Transmissões dos outros". No app desktop, transmitindo a 60 ou 120 FPS pela placa de vídeo, o clipe da sua transmissão reaproveita o vídeo já comprimido para ela e quase não pesa. Nos outros casos (navegador, 30 FPS, PC sem codificador na placa) ele codifica o jogo de novo: em PCs mais fracos pode custar FPS; deixe só nas dos outros ou ligue o Modo leve.',
          seg({ off: 'Desligado', others: 'Transmissões dos outros', all: 'Todas, inclusive a minha' }, mode, (v) => { S.prefs.clipsOn = v === 'all' ? true : v === 'off' ? false : undefined; if (v === 'others') delete S.prefs.clipsOn; save(); restart(); draw(); })),
        row('Clipes automáticos', 'Transmitindo o seu jogo na call, quando a call explode (risada, grito, todo mundo junto) o lance é salvo sozinho, como se você tivesse apertado o atalho. No máximo 3 por transmissão, sempre neste aparelho (nunca posta sozinho). A análise das vozes é só do volume, feita aqui; nada vai para o servidor. Para funcionar, a sua transmissão também passa a ser gravada em segundo plano.',
          toggle(S.prefs.autoClips === true && S.prefs.clipsOn !== false, (v) => { S.prefs.autoClips = v; if (v && S.prefs.clipsOn === false) delete S.prefs.clipsOn; save(); restart(); draw(); })),
        row('Permitir que minha voz entre em clipes', 'Desligado, a sua voz fica fora dos clipes de todo mundo na call (inclusive os seus e os automáticos) e não conta para disparar um clipe automático. Quem está gravando clipes aparece com o ícone de clipe ao lado do nome na sala de voz.',
          toggle(!S.prefs.clipVoiceOff, (v) => { S.prefs.clipVoiceOff = !v; save(); window.__lc?.voice?.sendState?.(); restart(); })),
        row('Atalho do clipe', desktop ? 'Funciona com o jogo em foco (com "Atalhos globais" ligado no app desktop). Mostra um aviso no canto da tela, fora da transmissão, e toca um som.' : 'Com a aba em foco. No app desktop funciona também com o jogo em foco.', keyBtn()),
        row('Duração do clipe', 'Quanto do que acabou de acontecer entra no clipe. Com 2 min, cada transmissão ocupa de ~90 MB (30 FPS) a ~165 MB (120 FPS) de memória enquanto grava.',
          seg({ 15: '15s', 30: '30s', 60: '1 min', 120: '2 min' }, secs, (v) => { const was = Math.max(60, secs); S.prefs.clipSecs = +v; save(); if (Math.max(60, +v) !== was) restart(); draw(); })),
        row('Taxa de quadros do clipe', 'Igual à transmissão grava na taxa de quem transmite, até 120 FPS: mais fluido, mas pesa cerca do dobro de 60 para gravar e o arquivo fica maior. Em PCs mais fracos ou sem codificação pela placa, 30 FPS é o mais leve. Vale para as gravações que recomprimem o vídeo; o clipe das transmissões dos outros (guardado como chega) e o da sua pela placa (app desktop, 60/120 FPS) saem sempre na taxa e na qualidade da transmissão.',
          seg({ 30: '30 FPS', 60: '60 FPS', 0: 'Igual à transmissão' }, [30, 60, 0].includes(S.prefs.clipFps) ? S.prefs.clipFps : 60, (v) => { S.prefs.clipFps = +v; save(); restart(); draw(); })),
        row('Ao salvar um clipe', 'Neste aparelho: ninguém vê até você compartilhar (editar, cortar e escolher o título antes). No chat da sala: sobe na hora para o chat e a galeria do servidor, como antes.',
          seg({ local: 'Guardar neste aparelho', post: 'Postar no chat da sala' }, S.prefs.clipDest === 'post' ? 'post' : 'local', (v) => { S.prefs.clipDest = v; save(); draw(); })),
        row('Codificação pela placa de vídeo', 'Grava o clipe em H.264 com o codificador da placa (quando o aparelho tem), aliviando a CPU. Desligado, usa VP9 pela CPU: arquivo um pouco menor, mais peso no processador.',
          toggle(S.prefs.clipHw !== false, (v) => { S.prefs.clipHw = v; save(); restart(); }))),
      section('Armazenamento'),
      card(row('Clipes guardados', 'Ficam nos dados do app (ou do navegador) neste aparelho e não vão para outros aparelhos. Baixar um clipe salva o arquivo .webm onde você quiser.', usage),
        h('div.btns.keybtns', h('button.btn', { onclick: () => openMyClips() }, icon('clip', 16), 'Ver meus clipes'),
          h('button.btn.red', { onclick: async () => { const u = await localClipsUsage(); if (!u.count) return toast('Nenhum clipe para apagar'); if (await confirmBox('Apagar todos os clipes', `${u.count} ${u.count === 1 ? 'clipe' : 'clipes'} (${mb(u.bytes)}) serão apagados deste aparelho. Clipes já compartilhados continuam no chat. Não dá para desfazer.`, 'Apagar todos')) { await clearLocalClips(); toast('Clipes apagados deste aparelho'); } } }, 'Apagar todos'))),
      section('Requisitos'),
      card(note('Funciona no app desktop e no navegador (Chrome, Edge). O clipe leva o vídeo e o áudio da transmissão, a voz da sala, o soundboard e o bot de música. Gravar as transmissões que você assiste é leve; gravar a sua própria pesa mais no jogo (menos no app desktop a 60/120 FPS, que reaproveita o vídeo da transmissão), por isso fica opcional.')));
    refreshUsage();
  };
  draw();
  return root;
}

// ============================ Atalhos ============================
// cada atalho: trocar (clicar e apertar as teclas), remover (×: fica sem tecla) e, no fim, voltar todos ao padrão ou remover todos
const KEY_ROWS = ['keyMute', 'keyDeafen', 'keyClip', 'keyShare', 'keyFx', 'keySb', 'pttKey'];
function applyKeys() { if (desktop) desktop.setSettings(desktopHotkeys()); syncGlobalPtt(); }
function keysPage() {
  const root = h('div');
  const set = (k, v) => { S.prefs[k] = v; save(); applyKeys(); };
  const ctl = (k, opts = {}) => {
    const cur = hotkey(k), def = KEY_DEFAULTS[k];
    const btn = captureKey(h('button.btn.grey', { style: { minWidth: '190px' } }), cur, (c) => { set(k, c); draw(); }, { combo: true, empty: 'Nenhum atalho', ...opts });
    return h('div.keyctl', btn,
      cur !== def && h('button.ibtn.key-def', { type: 'button', title: `Voltar ao padrão (${comboLabel(def)})`, 'aria-label': 'Voltar ao padrão', onclick: () => { set(k, def); draw(); } }, icon('refresh', 16)),
      cur && h('button.ibtn.key-rm', { type: 'button', title: 'Remover atalho', 'aria-label': 'Remover atalho', onclick: () => { set(k, ''); draw(); toast('Atalho removido'); } }, icon('x', 16)));
  };
  const rows = [['Ctrl + K', 'Buscar pessoas, conversas e mensagens'], ['↑ (campo vazio)', 'Editar sua última mensagem'], ['Ctrl + ↑ / ↓', 'Escolher a mensagem a responder'], ['Esc', 'Cancelar resposta / fechar / sair da conversa direta'], ['Shift + Enter', 'Quebra de linha'], ['Alt + clique na mensagem', 'Marcar como não lida a partir dela']];
  const draw = () => {
    const changed = KEY_ROWS.some(k => hotkey(k) !== KEY_DEFAULTS[k]), any = KEY_ROWS.some(k => hotkey(k));
    const sbN = Object.keys(S.prefs.sbKeys || {}).length;
    root.replaceChildren(h('h2', 'Atalhos'),
      card(row('Silenciar / ativar microfone', desktop ? 'Funciona também com o app em segundo plano.' : 'Com a aba em foco.', ctl('keyMute')),
        row('Ensurdecer / ativar áudio', null, ctl('keyDeafen')),
        row('Salvar clipe da transmissão', 'Salva os últimos segundos da transmissão em destaque. Duração, onde guardar e o resto ficam em Clipes.', ctl('keyClip')),
        row('Iniciar / encerrar transmissão', desktop ? 'Funciona com o jogo aberto. Começa na hora, sem escolher nada: transmite a janela em primeiro plano (jogo em janela ou em tela cheia) com a qualidade e o áudio da última vez.' : 'Transmite com a qualidade e o áudio da última vez; o navegador ainda pede para escolher a tela (no app desktop começa direto na janela da frente).', ctl('keyShare')),
        row('Oferecer transmitir o jogo', 'Ao abrir um jogo durante a chamada, pergunta se você quer transmitir (app desktop).', toggle(S.prefs.gameShareOffer !== false, (v) => { S.prefs.gameShareOffer = v; save(); })),
        row('Ligar / desligar efeito de voz', 'Liga o último efeito usado (Robô na primeira vez) ou desliga. Com o app em foco.', ctl('keyFx')),
        row('Abrir / fechar soundboard', 'O mesmo que clicar no botão do soundboard no painel de voz. Com o app em foco. Também dá para trocar pelo clique direito no botão.', ctl('keySb')),
        row('Push-to-talk', 'Segurar para falar (modo "Push-to-talk" em Voz e vídeo). Aceita tecla ou botão do meio/lateral do mouse. ' + pttHint(), ctl('pttKey', { combo: false, mouse: true }))),
      card(h('div.btns.keybtns',
        h('button.btn.grey', { disabled: !changed, onclick: async () => {
          if (!await confirmBox('Restaurar atalhos padrão', 'Os atalhos voltam ao padrão: ' + KEY_ROWS.map(k => comboLabel(KEY_DEFAULTS[k])).join(', ') + '. Os atalhos do soundboard ficam como estão.', 'Restaurar')) return;
          for (const k of KEY_ROWS) S.prefs[k] = KEY_DEFAULTS[k];
          save(); applyKeys(); draw(); toast('Atalhos restaurados ao padrão');
        } }, icon('refresh', 16), 'Restaurar padrão'),
        h('button.btn.red', { disabled: !any, onclick: async () => {
          if (!await confirmBox('Remover todos os atalhos', 'Nenhuma tecla vai silenciar, ensurdecer, clipar, transmitir, ligar efeito, abrir o soundboard ou falar no push-to-talk até você definir de novo (ou restaurar o padrão).', 'Remover todos')) return;
          for (const k of KEY_ROWS) S.prefs[k] = '';
          save(); applyKeys(); draw(); toast('Atalhos removidos');
        } }, 'Remover todos'),
        sbN > 0 && h('button.btn.grey', { onclick: async () => {
          if (!await confirmBox('Remover atalhos do soundboard', `Remove os atalhos de ${sbN} ${sbN === 1 ? 'som' : 'sons'} do soundboard.`, 'Remover')) return;
          S.prefs.sbKeys = {}; save(); draw(); toast('Atalhos do soundboard removidos');
        } }, `Remover atalhos do soundboard (${sbN})`)),
        hint('O botão ↺ ao lado de um atalho volta só ele ao padrão; o × deixa ele sem tecla.')),
      section('Fixos'), card(...rows.map(([k, d]) => row(d, null, h('kbd', k)))),
      section('Soundboard'),
      card(row('Alt + teclado numérico 1–9', (desktop ? 'Funciona com o jogo em foco enquanto você está numa chamada. ' : 'Com o app em foco. ') + 'Escolha o som de cada tecla abaixo (nenhuma vem preenchida). O Num Lock precisa estar ligado.', toggle(S.prefs.sbNumpad !== false, (v) => { S.prefs.sbNumpad = v; save(); document.dispatchEvent(new Event('sb-changed')); draw(); }))),
      S.prefs.sbNumpad !== false && card(h('div.sbk-slots', numpadRows())),
      section('Outros atalhos do soundboard'),
      card(...customSbRows(), addSbRow()),
      hint('Qualquer tecla ou combinação serve (ex.: F6, Ctrl + 1, Shift + Q)' + (desktop ? '; com Ctrl, Alt ou Shift ela funciona também com o jogo em foco.' : '.') + ' Também dá para definir pelo clique direito num som → "Definir atalho".'));
  };
  // sons que dá para escolher (por fonte), para os <select>
  const soundOpts = (selected, skip = new Set()) => soundSources().filter(src => src.sounds.length).map(src => h('optgroup', { label: src.title },
    src.sounds.filter(x => !skip.has(x.id) || x.id === selected).map(x => h('option', { value: x.id, selected: x.id === selected }, `${x.emoji ? x.emoji + ' ' : ''}${x.name}`))));
  const numpadRows = () => {
    const picks = slotPicks();
    return Array.from({ length: NUMPAD_SLOTS }, (_, i) => {
      const p = picks[i];
      const sel = h('select.sbk-sel', { 'aria-label': `Som do Alt + Num ${i + 1}`, onchange: () => { setSlot(i, sel.value || null); draw(); } },
        h('option', { value: '', selected: !p }, 'Nenhum'),
        ...soundOpts(p || null));
      return row(h('span', h('kbd', 'Alt'), ' + ', h('kbd', `Num ${i + 1}`)), null, sel);
    });
  };
  const customSbRows = () => Object.entries(S.prefs.sbKeys || {}).filter(([id, c]) => c && findSound(id)).map(([id, c]) => {
    const x = findSound(id);
    const btn = captureKey(h('button.btn.grey', { style: { minWidth: '190px' } }), c, (nc) => { assignKey(x, nc); draw(); }, { combo: true });
    return row(`${x.emoji ? x.emoji + ' ' : ''}${x.name}`, null, h('div.keyctl', btn,
      h('button.ibtn', { type: 'button', title: 'Ouvir', 'aria-label': 'Ouvir ' + x.name, onclick: () => playLocal(x.url, soundVol(x)) }, icon('vol', 16)),
      h('button.ibtn.key-rm', { type: 'button', title: 'Remover atalho', 'aria-label': 'Remover atalho', onclick: () => { assignKey(x, ''); draw(); } }, icon('x', 16))));
  });
  const addSbRow = () => {
    const used = new Set(Object.entries(S.prefs.sbKeys || {}).filter(([, c]) => c).map(([id]) => id));
    const opts = soundOpts(null, used);
    if (!opts.some(g => g.children.length)) return row('Adicionar atalho', 'Nenhum som disponível. Adicione sons no Soundboard.', null);
    // escolheu o som: já fica esperando a tecla (sem precisar de um segundo clique)
    const btn = captureKey(h('button.btn', { style: { minWidth: '160px' }, disabled: true }), '', (c) => { const s = findSound(sel.value); if (s) assignKey(s, c); draw(); },
      { combo: true, empty: 'Escolher tecla', placeholder: 'Aperte a tecla…' });
    const sel = h('select.sbk-sel', { 'aria-label': 'Som para o novo atalho', onchange: () => { btn.disabled = !sel.value; if (sel.value) btn.click(); } }, h('option', { value: '' }, 'Escolha um som…'), ...opts);
    return row('Adicionar atalho', 'Escolha o som e aperte a tecla.', h('div.keyctl', sel, btn));
  };
  draw();
  return root;
}

// ============================ Avançado ============================
function advancedPage(ctx) {
  const exportBtn = h('button.btn.grey', { onclick: () => { const p = { ...S.prefs }; ['inputId', 'outputId', 'videoId'].forEach(k => delete p[k]); const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' })), download: 'resenha-configuracoes.json' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10e3); } }, 'Exportar configurações');
  const importBtn = h('button.btn.grey', { onclick: () => { const i = h('input', { type: 'file', accept: '.json', onchange: async () => { try { Object.assign(S.prefs, JSON.parse(await i.files[0].text())); save(); applyTheme(); toast('Configurações importadas'); } catch { toast('Arquivo inválido', true); } } }); i.click(); } }, 'Importar configurações');
  const resetBtn = h('button.btn.red', { onclick: async () => { if (await confirmBox('Redefinir configurações', 'Volta tudo ao padrão (tema, voz, sons, atalhos…).', 'Redefinir')) { const keep = { inputId: S.prefs.inputId, outputId: S.prefs.outputId, videoId: S.prefs.videoId }; for (const k of Object.keys(S.prefs)) delete S.prefs[k]; localStorage.removeItem('lc_prefs'); S.prefs.inputId = keep.inputId; save(); location.reload(); } } }, 'Redefinir tudo');
  const dsk = h('div'); if (desktop) desktop.getSettings().then(s => dsk.replaceChildren(
    row('Aceleração de hardware', 'Usa a GPU para desenhar a interface. Desligue se a janela piscar (por exemplo, com o Wallpaper Engine aberto no Windows 11). Reinicia o app.', toggle(s.hardwareAcceleration !== false, v => { desktop.setSettings({ hardwareAcceleration: v }); toast('Reinicie o app para aplicar'); })),
    row('Limpar cache do app', 'Libera espaço; as configurações e a conta permanecem.', h('button.btn.grey', { onclick: async () => { await desktop.clearCache(); toast('Cache limpo'); } }, 'Limpar')),
    row('Reiniciar o aplicativo', null, h('button.btn.grey', { onclick: () => desktop.relaunch() }, 'Reiniciar'))));
  return h('div', h('h2', 'Avançado'),
    card(row('Modo desenvolvedor', 'Mostra "Copiar ID" nos menus.', toggle(!!S.prefs.devMode, v => { S.prefs.devMode = v; save(); }))),
    desktop && [section('Aplicativo'), card(dsk)],
    section('Configurações'), card(h('div.btns', exportBtn, importBtn, resetBtn), hint('Suas preferências ficam salvas na conta e acompanham você em outros dispositivos (menos os dispositivos de áudio).')),
    section('Informações'), card(row('Contexto seguro (HTTPS)', 'Necessário para microfone, câmera e tela.', h('b', window.isSecureContext ? 'Sim' : 'Não')), vrow('Servidores ICE', (S.ice || []).map(i => i.urls).join(', ') || '—', null), vrow('Navegador', navigator.userAgent.slice(0, 90), null)));
}
// relatar um problema: explica o que vai junto e abre o formulário
function reportPage() {
  return h('div', h('h2', 'Relatar um problema'),
    card(h('p', { style: { marginTop: 0 } }, 'Algo travou, não apareceu ou ficou estranho? Conte o que aconteceu e o relatório vai com as informações técnicas que ajudam a achar a causa: versões do app e do navegador, placa de vídeo, log do app desktop, estado da call e erros recentes.'),
      hint('Não vai senha, chave nem o conteúdo das suas mensagens. Dá para ver tudo antes de enviar.'),
      h('button.btn.green', { style: { marginTop: '12px' }, onclick: () => openReport() }, 'Relatar um problema')));
}
// versão do app desktop com "Procurar atualização": diz se já está na mais nova ou oferece atualizar
function versionRow(version) {
  const status = h('span', `Resenha Desktop ${version}`);
  let latest = null; // depois de achar a versão nova, o mesmo botão passa a atualizar (um handler só)
  const btn = h('button.btn.grey', { onclick: async () => {
    if (latest) {
      if (silentUpdate()) return void runAppUpdate(latest); // tela "Atualizando" com o progresso, até o app fechar e reabrir
      btn.disabled = true; btn.textContent = 'Baixando…';
      if (!await installAppUpdate()) { btn.disabled = false; btn.textContent = `Atualizar para ${latest}`; toast('Baixando o instalador: quando terminar, abra o Resenha-Setup.'); }
      return;
    }
    btn.disabled = true; btn.textContent = 'Procurando…';
    const r = await checkAppUpdate();
    btn.disabled = false;
    if (!r?.latest) { btn.textContent = 'Procurar atualização'; return toast('Não consegui consultar as atualizações agora. Tente de novo em instantes.', true); }
    if (!r.available) { btn.textContent = 'Procurar atualização'; status.textContent = `Resenha Desktop ${version} — você está na versão mais nova`; return toast('Você já está na versão mais nova'); }
    latest = r.latest;
    status.textContent = `Resenha Desktop ${version} — versão ${latest} disponível`;
    btn.className = 'btn green'; btn.textContent = silentUpdate() ? `Reiniciar e atualizar para ${latest}` : `Atualizar para ${latest}`;
  } }, 'Procurar atualização');
  return vrow('Versão', status, btn);
}
// onde o push-to-talk funciona, conforme o lugar em que a Resenha está aberta
function pttHint() {
  if (globalPttSupported()) return 'Funciona também com o jogo em foco (com "Atalhos globais" ligado em Aplicativo). Se o jogo roda como administrador, abra a Resenha como administrador também, senão o Windows não deixa o app ver a tecla.';
  if (desktop) return 'Funciona com a janela do app em foco. Atualize o app para funcionar também com o jogo em foco.';
  return 'Funciona com a aba em foco. No app para Windows funciona também com o jogo em foco.';
}
function appPage() {
  const box = h('div.card2', 'Carregando…');
  desktop.getSettings().then((s) => box.replaceChildren(
    row('Iniciar com o Windows', 'Abre a Resenha ao ligar o computador.', toggle(s.autoStart, v => desktop.setSettings({ autoStart: v }))),
    row('Iniciar minimizado', null, toggle(s.startMinimized, v => desktop.setSettings({ startMinimized: v }))),
    row('Fechar para a bandeja', 'Ao fechar a janela o app continua rodando (para ficar em chamada).', toggle(s.closeToTray, v => desktop.setSettings({ closeToTray: v }))),
    row('Atalhos globais', globalPttSupported() ? 'Mutar/ensurdecer, clipe e push-to-talk funcionam com o app em segundo plano ou com o jogo em foco (veja Atalhos).' : 'Mutar/ensurdecer funcionam com o app em segundo plano (veja Atalhos).', toggle(s.globalHotkeys, v => desktop.setSettings({ globalHotkeys: v }))),
    row('Compatibilidade de vídeo', 'Por padrão o app desenha igual ao navegador. Ligue se as letras ficam borradas ou os vídeos piscam/aparecem escuros só no app (no navegador normais): o vídeo é decodificado pela CPU, em sRGB e sem a sobreposição de vídeo da placa (um pouco mais pesado). Em placas antigas também desenha o texto pela CPU. "Automático" liga sozinho em placas de vídeo antigas. Se o vídeo pisca e para ao passar o mouse em cima, é o G-Sync/FreeSync: no painel da NVIDIA, Configurações do programa → Resenha.exe → Tecnologia de monitor: Atualização fixa.' + (s.gpuName ? ` Placa: ${s.gpuName}.` : '') + ` Agora: ${s.gpuCompatActive ? 'ligada' : 'desligada'}.`,
      h('select.gpucompat', { onchange: async (e) => { await desktop.setSettings({ gpuCompat: e.target.value }); if (await confirmBox('Reiniciar a Resenha?', 'A compatibilidade de vídeo só muda depois de reiniciar o app. Se estiver numa chamada, você sai dela.', 'Reiniciar agora')) desktop.relaunch(); else toast('Vale na próxima vez que abrir o app'); } },
        [['auto', 'Automático'], ['on', 'Ligada'], ['off', 'Desligada']].map(([v, l]) => h('option', { value: v, selected: (s.gpuCompat || 'auto') === v }, l)))),
    vrow('Servidor', s.server, h('button.btn.grey', { onclick: () => desktop.changeServer() }, 'Trocar servidor')),
    versionRow(s.version)));
  return h('div', h('h2', 'Aplicativo (desktop)'), box);
}

// ============================ Servidor ============================
// canal das platinas (I12): "Fulano platinou X" vira mensagem de sistema no canal escolhido
function achChannelCard(gid) {
  const g = guild(gid), texts = g.channels.filter(c => c.type === 0);
  const sel = h('select', { 'aria-label': 'Canal das platinas', onchange: async (e) => { if (await tryApi('PUT', `/guilds/${gid}/ach-channel`, { channel_id: e.target.value || null })) toast(e.target.value ? 'As platinas vão aparecer nesse canal' : 'Sem canal de platinas'); } },
    h('option', { value: '' }, 'Nenhum'), texts.map(c => h('option', { value: c.id }, '#' + c.name)));
  tryApi('GET', `/guilds/${gid}/ach-channel`).then(r => { if (r?.channel_id) sel.value = r.channel_id; });
  return card(row('Canal das platinas', 'Quando alguém do servidor fecha um jogo 100% na Steam, aparece "Fulano platinou …" neste canal. Só conta o que for desbloqueado depois de vincular a Steam, e quem esconde os jogos dos servidores não aparece.', sel));
}
function overviewPage(gid) {
  const g = guild(gid), canEdit = can(gid, PERM.MANAGE_GUILD);
  let icn = g.icon, ban = g.banner, accent = g.accent || '#5865f2';
  const name = h('input', { value: g.name, maxLength: 100, disabled: !canEdit }), desc = h('textarea', { value: g.description || '', rows: 3, maxLength: 300, disabled: !canEdit, placeholder: 'Do que se trata este servidor?' });
  const iconEl = h('div.rail-item', { style: { width: '88px', height: '88px', borderRadius: '50%', fontSize: '30px', cursor: canEdit ? 'pointer' : 'default' } }), bannerEl = h('div.srv-banner');
  const draw = () => { iconEl.replaceChildren(icn ? h('img', { src: icn }) : g.name.split(/\s+/).map(w => w[0]).join('').slice(0, 3)); bannerEl.style.backgroundImage = ban ? `url("${String(ban).replace(/["\\\n]/g, encodeURIComponent)}")` : ''; bannerEl.style.backgroundColor = accent; };
  iconEl.onclick = async () => { if (!canEdit) return; const u = await uploadImage(); if (u) { icn = u.url; draw(); } };
  draw();
  let members = [...g.members.keys()].filter(id => id !== S.me.id);
  if (g.partial) loadMembers(gid).then(() => { members = [...g.members.keys()].filter(id => id !== S.me.id); }).catch(() => { }); // servidor grande: a lista inteira
  return h('div', h('h2', 'Visão geral do servidor'), h('div.card2', { style: { padding: 0, overflow: 'hidden' } }, bannerEl, h('div', { style: { padding: '0 16px 16px', display: 'flex', gap: '16px', alignItems: 'flex-end', marginTop: '-44px', flexWrap: 'wrap' } }, iconEl,
    canEdit && h('div.btns', h('button.btn', { onclick: async () => { const u = await uploadImage(); if (u) { ban = u.url; draw(); } } }, 'Banner'), h('button.btn.grey', { onclick: () => { ban = null; draw(); } }, 'Remover banner'), h('button.btn.grey', { onclick: () => { icn = null; draw(); } }, 'Remover ícone')))),
  card(h('label.f', 'Nome do servidor', name), h('label.f', 'Descrição', desc), h('label.f', 'Cor de destaque'), swatches(accent, (c) => { accent = c; draw(); })),
  canEdit && h('button.btn', { onclick: async () => { if (await tryApi('PATCH', `/guilds/${gid}`, { name: name.value, icon: icn || '', banner: ban || '', description: desc.value, accent })) toast('Servidor salvo!'); } }, 'Salvar alterações'),
  canEdit && achChannelCard(gid),
  canEdit && card(row('Rivalidades', 'Ligado (o padrão), as partidas marcadas no Times e fila viram "Rivalidades" (quem mais ganhou de quem, melhores duplas, sequências) e "Partidas da noite". Desligue se estiver gerando provocação demais.',
    toggle(g.rivalries !== 0, async (v) => { if (await tryApi('PATCH', `/guilds/${gid}`, { rivalries: v })) { g.rivalries = v ? 1 : 0; toast(v ? 'Rivalidades ligadas' : 'Rivalidades desligadas'); } }))),
  g.owner_id === S.me.id && [section('Zona de perigo'), card(
    row('Transferir propriedade', 'Escolha outro membro como dono.', h('button.btn.grey', { onclick: async () => { if (!members.length) return toast('Não há outros membros', true); const sel = h('select', ...members.map(id => h('option', { value: id }, nameOf(id, gid)))); modal('Transferir propriedade', 'O novo dono terá controle total.', h('label.f', 'Novo dono', sel), [{ label: 'Cancelar', cls: 'link' }, { label: 'Transferir', cls: 'red', fn: async () => { if (!(await tryApi('PATCH', `/guilds/${gid}`, { owner_id: sel.value }))) return false; toast('Propriedade transferida'); } }]); } }, 'Transferir')),
    row('Excluir servidor', 'Apaga canais e mensagens para sempre.', h('button.btn.red', { onclick: async () => { if (await confirmBox(`Excluir ${g.name}`, 'Permanente: apaga canais e mensagens.', 'Excluir servidor')) { await tryApi('DELETE', `/guilds/${gid}`); document.getElementById('settings')?.remove(); } } }, 'Excluir')))]);
}
function channelsPage(gid) {
  const g = guild(gid), box = h('div'), canEdit = can(gid, PERM.MANAGE_CHANNELS);
  const draw = () => {
    const cats = g.channels.filter(c => c.type === 4), kids = (pid) => g.channels.filter(c => c.type !== 4 && (c.parent_id || null) === pid);
    const move = async (c, siblings, dir) => { const i = siblings.indexOf(c), j = i + dir; if (j < 0 || j >= siblings.length) return; const o = siblings[j]; const [a, b] = [c.position, o.position]; await tryApi('PATCH', `/channels/${c.id}`, { position: b === a ? b + dir : b }); await tryApi('PATCH', `/channels/${o.id}`, { position: a }); setTimeout(draw, 250); };
    const line = (c, siblings) => h('div.chrow', h('span.ico', icon(c.type === 2 ? 'voice' : c.type === 4 ? 'caret' : c.type === 15 ? 'forum' : 'hash', 16)), h('span.cn', c.name),
      canEdit && h('div.btns', h('button.ibtn', { title: 'Subir', onclick: () => move(c, siblings, -1) }, '▲'), h('button.ibtn', { title: 'Descer', onclick: () => move(c, siblings, 1) }, '▼'),
        h('button.btn.grey', { onclick: async () => { const n = await promptBox('Renomear canal', 'Nome', c.name); if (n) { await tryApi('PATCH', `/channels/${c.id}`, { name: n }); setTimeout(draw, 250); } } }, 'Renomear'),
        h('button.btn.red', { onclick: async () => { if (await confirmBox('Excluir canal', `Excluir ${c.name}?`, 'Excluir')) { await tryApi('DELETE', `/channels/${c.id}`); setTimeout(draw, 250); } } }, 'Excluir')));
    box.replaceChildren(...kids(null).map(c => line(c, kids(null))), ...cats.flatMap(cat => [line(cat, cats), h('div.chkids', ...kids(cat.id).map(c => line(c, kids(cat.id))))]));
  };
  draw();
  const create = (type) => async () => { const n = await promptBox(type === 4 ? 'Nova categoria' : type === 2 ? 'Novo canal de voz' : 'Novo canal de texto', 'Nome', '', 'Criar'); if (n) { await tryApi('POST', `/guilds/${gid}/channels`, { name: n, type }); setTimeout(draw, 300); } };
  return h('div', h('h2', 'Canais'), canEdit && h('div.btns', { style: { marginBottom: '16px' } }, h('button.btn', { onclick: create(0) }, '+ Texto'), h('button.btn', { onclick: create(2) }, '+ Voz'), h('button.btn.grey', { onclick: create(4) }, '+ Categoria')), card(box));
}
function emojisPage(gid) {
  const g = guild(gid), canEdit = can(gid, PERM.MANAGE_GUILD), box = h('div.emoji-list');
  const draw = () => { box.replaceChildren(...(g.emojis || []).map(e => h('div.emoji-item', h('img', { src: e.url }), h('span', ':' + e.name + ':'), canEdit && h('button.ibtn', { title: 'Excluir', onclick: async () => { await tryApi('DELETE', `/emojis/${e.id}`); setTimeout(draw, 250); } }, icon('trash', 16))))); if (!g.emojis?.length) box.append(hint('Nenhum emoji personalizado ainda.')); };
  draw();
  return h('div', h('h2', 'Emojis'), canEdit && card(hint('Envie imagens quadradas (PNG/GIF). Use no chat digitando :nome: ou pelo seletor de emojis.'), h('button.btn', { onclick: async () => {
    const u = await uploadImage(); if (!u) return;
    const nm = await promptBox('Nome do emoji', 'Nome (letras, números e _)', u.name.replace(/\.[^.]+$/, '').replace(/\W/g, '_').slice(0, 32), 'Adicionar'); if (!nm) return;
    if (await tryApi('POST', `/guilds/${gid}/emojis`, { name: nm, url: u.url })) setTimeout(draw, 300);
  } }, 'Enviar emoji')), box);
}
function serverSoundsPage(gid) {
  const g = guild(gid), canEdit = can(gid, PERM.MANAGE_GUILD), box = h('div');
  const draw = () => {
    const src = { key: gid, title: g.name, guild: g, sounds: g.sounds || [] };
    box.replaceChildren(...(src.sounds.length ? src.sounds.map(s => h('div.srow2', h('span.e', soundEmoji(s.emoji)), h('span.n', s.name), h('small.mut', soundVol(s) + '%'), h('button.btn.grey', { onclick: () => playLocal(s.url, soundVol(s)) }, '▶'), canEdit && h('button.btn.grey', { onclick: () => editSound(src, s) }, 'Editar'))) : [hint('Nenhum som neste servidor ainda.')]));
  };
  const onChange = () => draw(); document.addEventListener('sb-changed', onChange); draw(); queueMicrotask(() => whenGone(box, () => document.removeEventListener('sb-changed', onChange)));
  return h('div', h('h2', 'Soundboard do servidor'), canEdit && card(hint('Sons curtos (até 15 s; áudios maiores você corta ao adicionar) que qualquer membro pode tocar na sala de voz, até 48 por servidor.'), h('button.btn', { onclick: () => addSound(gid) }, '+ Adicionar som')), card(box));
}
function invitesPage(gid) {
  const box = h('div'), draw = async () => {
    const list = await tryApi('GET', `/guilds/${gid}/invites`) || [];
    box.replaceChildren(...list.map(i => h('div.frow' + (invGone(i) ? '.inv-gone' : ''), { style: { cursor: 'default' } }, h('div.fn', h('b', `${publicOrigin()}/invite/${i.code}`), h('small', `${invDesc(i)} • por ${nameOf(i.creator_id, gid)}`)),
      h('button.btn.grey', { onclick: () => { navigator.clipboard?.writeText(`${publicOrigin()}/invite/${i.code}`); toast('Copiado!'); } }, 'Copiar'), h('button.btn.red', { onclick: async () => { await tryApi('DELETE', `/invites/${i.code}`); draw(); } }, 'Revogar'))));
    if (!list.length) box.append(note('Nenhum convite ativo.'));
  };
  draw();
  const g = S.guilds.get(gid);
  const who = card(row('Membros sem cargo podem convidar', 'Ligado (o padrão), qualquer membro cria convites e chama pessoas de fora para as salas de voz. Desligado, só quem tem um cargo com "Criar convite" (e o dono e os administradores).',
    toggle(g?.invite_all !== 0, async (v) => { if (await tryApi('PATCH', `/guilds/${gid}`, { invite_all: v })) { if (g) g.invite_all = v ? 1 : 0; toast(v ? 'Qualquer membro pode convidar' : 'Só quem tem "Criar convite" pode convidar'); } })));
  // convite novo com validade e limite de usos (o padrão: 7 dias, sem limite; invopts.js)
  const st = { ...INV_DEFAULT };
  const create = card(invPickers(st, { skip: can(gid, PERM.KICK) && guild(gid)?.access_mode === 'apply' }), h('button.btn', { 'data-k': 'create-invite', style: { marginTop: '12px' }, onclick: async () => { if (await tryApi('POST', `/guilds/${gid}/invites`, { new: true, ...st })) { toast('Convite criado'); draw(); } } }, 'Criar convite'));
  return h('div', h('h2', 'Convites'), who, create, box);
}
// como as pessoas entram (guilds.access_mode, server/routes/guilds.js): "Só por convite" (o padrão) ou "Pedir para entrar",
// com até 5 perguntas (public/apply.js mostra o formulário; os pedidos chegam na lista de Membros)
function accessPage(gid) {
  const g = guild(gid), canEdit = can(gid, PERM.MANAGE_GUILD);
  let mode = g?.access_mode || 'invite';
  const qbox = h('div.acc-qs');
  const opts = h('div.acc-opts', { role: 'radiogroup', 'aria-label': 'Como as pessoas entram' });
  const opt = (k, title, desc) => h('label.acc-opt' + (mode === k ? '.on' : ''), { 'data-k': k }, h('input', { type: 'radio', name: 'acc-mode', value: k, checked: mode === k, disabled: !canEdit,
    onchange: async () => {
      if (!await tryApi('PATCH', `/guilds/${gid}`, { access_mode: k })) { paint(); return; }
      mode = k; if (g) g.access_mode = k; toast(k === 'apply' ? 'Agora as pessoas pedem para entrar' : k === 'public' ? 'Servidor público: aparece na busca' : 'Acesso salvo: só por convite'); paint();
    } }), h('span', h('b', title), h('small', desc)));
  const paint = () => {
    opts.replaceChildren(
      opt('invite', 'Só por convite', 'Entra quem recebe um link de convite. Cada convite pode ter validade e limite de usos (em Convites).'),
      opt('public', 'Público', 'Aparece na busca de servidores, com o nome, o ícone, a descrição (em Visão geral) e o número de membros. Quem tem conta de 3 dias ou mais entra direto, sem aprovação; conta mais nova entra por convite.'),
      opt('apply', 'Pedir para entrar', 'O convite leva a um formulário. A pessoa só entra depois que o dono, um admin ou quem pode expulsar aprovar o pedido (na lista de Membros).'));
    qbox.replaceChildren(...(mode === 'apply' ? [questions()] : []));
  };
  // perguntas do formulário (até 5; resposta em texto de até 500 caracteres)
  const questions = () => {
    let qs = []; try { qs = JSON.parse(g?.apply_questions || '[]'); } catch { }
    const list = h('div.acc-qlist'), add = h('button.btn.grey.sm', { type: 'button', 'data-k': 'add-q', onclick: () => { row(''); sync(); list.lastChild?.querySelector('input')?.focus(); } }, icon('plus', 14), 'Adicionar pergunta');
    const sync = () => { add.disabled = !canEdit || list.children.length >= 5; };
    const row = (v) => list.append(h('div.acc-q', h('input', { value: v, maxLength: 200, placeholder: 'Ex.: Como você conheceu o servidor?', disabled: !canEdit }),
      canEdit && h('button.btn.link.sm', { type: 'button', title: 'Remover pergunta', onclick: (e) => { e.currentTarget.parentElement.remove(); sync(); } }, icon('trash', 14))));
    qs.forEach(row); sync();
    const save = canEdit && h('button.btn.sm', { type: 'button', 'data-k': 'save-qs', onclick: async () => {
      const v = [...list.querySelectorAll('input')].map(i => i.value.trim()).filter(Boolean);
      if (await tryApi('PATCH', `/guilds/${gid}`, { apply_questions: v })) { if (g) g.apply_questions = JSON.stringify(v); toast('Perguntas salvas'); }
    } }, 'Salvar perguntas');
    return h('div.acc-qcard', h('b', 'Perguntas do formulário'), h('small', 'Até 5 perguntas. Quem pede responde cada uma com até 500 caracteres; só quem revisa vê as respostas.'), list, h('div.acc-qbtns', add, save || ''));
  };
  paint();
  return h('div', h('h2', 'Acesso'), card(hint('Como as pessoas entram neste servidor.'), opts, qbox),
    !canEdit && note('Só o dono e quem tem "Gerenciar servidor" mudam o acesso.'));
}
const lockedSwitch = (on, title = 'Igual ou acima do seu cargo mais alto') => h('div.switch' + (on ? '.on' : ''), { role: 'switch', 'aria-checked': String(!!on), 'aria-disabled': 'true', title, style: { opacity: '.45', cursor: 'not-allowed' } });
function rolesPage(gid) {
  // cargos do mais alto para o mais baixo; só os abaixo do seu cargo mais alto podem ser editados, apagados ou movidos
  const g = guild(gid), box = h('div'), editor = h('div'), manage = can(gid, PERM.MANAGE_ROLES);
  const sorted = () => [...g.roles].sort((a, b) => b.position - a.position);
  const move = async (r, dir) => {
    const list = sorted(), i = list.indexOf(r), j = i + dir, o = list[j];
    if (!o || !roleBelow(gid, o)) return;
    [list[i], list[j]] = [list[j], list[i]];
    if (await tryApi('PUT', `/guilds/${gid}/roles/order`, { ids: list.map(x => x.id) })) setTimeout(draw, 200);
  };
  const draw = () => {
    const list = sorted();
    box.replaceChildren(...list.map((r, i) => {
      const ok = manage && roleBelow(gid, r);
      const n = [...g.members.values()].filter(m => m.roles.includes(r.id)).length;
      // linha inteira clicável (hover, seta ">" no fim), contagem junto do nome, setas de ordem agrupadas (radar V4)
      return h('div.role-row', { onclick: () => edit(r), title: ok ? '' : 'Igual ou acima do seu cargo mais alto: só para ver' }, h('i.dot', { style: { background: r.color } }),
        h('span.role-nm', r.name, !ok && manage && h('small.mut', ' 🔒'), h('small.role-n', ` · ${n === 1 ? '1 membro' : n + ' membros'}`)),
        ok && h('span.role-mvs', h('button.role-mv', { type: 'button', title: 'Subir', 'aria-label': 'Subir', disabled: !(list[i - 1] && roleBelow(gid, list[i - 1])), onclick: (e) => { e.stopPropagation(); move(r, -1); } }, icon('chevdown', 16)),
          h('button.role-mv.down', { type: 'button', title: 'Descer', 'aria-label': 'Descer', disabled: !list[i + 1], onclick: (e) => { e.stopPropagation(); move(r, 1); } }, icon('chevdown', 16))),
        h('span.role-go', icon('chevdown', 16)));
    }));
    if (!g.roles.length) box.append(note('Nenhum cargo ainda.'));
  };
  const edit = (r) => {
    const ok = manage && roleBelow(gid, r), mine = perms(gid);
    let color = r.color, p = r.perms, ca = r.ch_allow | 0; const name = h('input', { value: r.name, maxLength: 50, disabled: !ok });
    editor.replaceChildren(card(h('h3', { style: { marginTop: 0, color: 'var(--header)' } }, ok ? 'Editar cargo' : 'Cargo (só para ver)'),
      !ok && note(manage ? 'Este cargo está no seu nível ou acima: só quem está mais alto (ou o dono) pode mudar.' : 'Você não pode gerenciar cargos neste servidor.'),
      h('label.f', 'Nome do cargo', name), h('label.f', 'Cor'), ok ? swatches(color, c => (color = c)) : h('i.dot', { style: { background: color, display: 'inline-block', width: '20px', height: '20px' } }),
      h('div', { style: { marginTop: '16px' } }, PERM_LABELS.map(([bit, label, desc]) => row(label, desc, ok && (mine & bit) ? toggle(p & bit, on => { p = on ? p | bit : p & ~bit; }) : lockedSwitch(p & bit, ok ? 'Você não tem essa permissão, então não pode dar nem tirar' : 'Cargo igual ou acima do seu')))),
      // nos canais: só faz diferença quando o @everyone não tem (servidor privado); os ajustes de cada canal continuam valendo
      h('h3.sec', { 'data-k': 'role-ch' }, 'Nos canais'), note(everyoneAll(g) ? 'Hoje o @everyone já tem tudo nos canais, então estas só passam a valer se o servidor ficar privado.' : 'O @everyone não tem tudo nos canais: estas devolvem a quem tem o cargo.'),
      h('div', [[CH_VIEW, VIEW_LABEL, VIEW_DESC], ...CH_LABELS].map(([bit, label, desc]) => row(label, desc, ok ? toggle(ca & bit, on => { ca = on ? ca | bit : ca & ~bit; }) : lockedSwitch(ca & bit, 'Cargo igual ou acima do seu')))),
      ok && h('div.btns', { style: { marginTop: '16px' } }, h('button.btn', { onclick: async () => { if (await tryApi('PATCH', `/roles/${r.id}`, { name: name.value, color, perms: p, ch_allow: ca })) toast('Cargo salvo!'); setTimeout(draw, 200); } }, 'Salvar'),
        h('button.btn.grey', { 'data-k': 'role-clear', onclick: async () => {
          if (!await confirmBox(`Limpar permissões de ${r.name}`, 'Todas as permissões deste cargo ficam desligadas (no servidor e nos canais). Quem tem o cargo continua com ele. Os ajustes de cada canal não mudam.', 'Limpar permissões')) return;
          // só as que você pode tirar (o servidor recusa tirar uma que você não tem)
          if (await tryApi('PATCH', `/roles/${r.id}`, { perms: p & ~mine, ch_allow: 0 })) { toast('Permissões do cargo limpas'); setTimeout(() => { draw(); edit(guild(gid).roles.find(x => x.id === r.id) || r); }, 250); }
        } }, 'Limpar permissões do cargo'),
        h('button.btn.red', { onclick: async () => { if (await confirmBox('Excluir cargo', `Excluir ${r.name}?`, 'Excluir')) { await tryApi('DELETE', `/roles/${r.id}`); editor.replaceChildren(); setTimeout(draw, 200); } } }, 'Excluir'))));
  };
  // @everyone: todo membro, com ou sem cargo. Aqui ficam o que ele faz nos canais e se convida; mudar exige Gerenciar
  // cargos (e Gerenciar servidor para o convite)
  const editEveryone = () => {
    const gg = guild(gid), canInv = can(gid, PERM.MANAGE_GUILD);
    let ev = (gg.everyone_perms ?? CH_ALL) & CH_ALL, inv = gg.invite_all !== 0, vw = gg.everyone_view !== 0;
    editor.replaceChildren(card(h('h3', { style: { marginTop: 0, color: 'var(--header)' } }, '@everyone'),
      note('Vale para todo membro, com ou sem cargo. Os ajustes de cada canal (permitir/negar) continuam por cima.'),
      row(VIEW_LABEL, 'Desligado, quem não tem um cargo com "Ver os canais" entra no servidor mas não vê nenhum canal', manage ? toggle(vw, on => { vw = on; }) : lockedSwitch(vw, 'Precisa de Gerenciar cargos')),
      h('div', CH_LABELS.map(([bit, label, desc]) => row(label, desc, manage ? toggle(ev & bit, on => { ev = on ? ev | bit : ev & ~bit; }) : lockedSwitch(ev & bit, 'Precisa de Gerenciar cargos')))),
      row('Convidar pessoas', 'Membros sem cargo criam convites', canInv ? toggle(inv, on => { inv = on; }) : lockedSwitch(inv, 'Precisa de Gerenciar servidor')),
      manage && h('div.btns', { style: { marginTop: '16px' } },
        h('button.btn', { 'data-k': 'ev-save', onclick: async () => { if (await tryApi('PATCH', `/guilds/${gid}/everyone`, { perms: ev, view: vw, ...(canInv ? { invite: inv } : {}) })) toast('@everyone salvo!'); setTimeout(draw, 200); } }, 'Salvar'),
        h('button.btn.grey', { 'data-k': 'ev-clear', onclick: async () => {
          if (!await confirmBox('Limpar permissões do @everyone', 'Todo membro sem cargo ' + (gg.everyone_view !== 0 ? 'vai poder só ler os canais de texto' : 'continua sem ver os canais') + ': sem escrever, anexar, reagir, entrar nas salas de voz' + (canInv ? ' nem convidar' : '') + '. Quem tem um cargo que devolve essas permissões (Cargos › Nos canais) continua igual. Dá para ligar de novo aqui.', 'Limpar permissões')) return;
          if (await tryApi('PATCH', `/guilds/${gid}/everyone`, { perms: 0, ...(canInv ? { invite: false } : {}) })) { toast('Permissões do @everyone limpas'); setTimeout(() => { draw(); editEveryone(); }, 250); }
        } }, 'Limpar permissões do cargo'))));
  };
  // assistente "Deixar servidor privado" (server/routes/guilds.js POST /private): confirmação com tudo o que vai mudar
  const makePrivate = async () => {
    const gg = guild(gid), n = gg.member_count || gg.members.size, membro = gg.roles.find(x => x.name.trim().toLowerCase() === 'membro' && roleBelow(gid, x));
    const evAllows = Object.values(gg.channel_perms || {}).filter(l => l.some(o => o.target === 'everyone' && o.allow)).length;
    const body = h('div.priv-steps',
      h('p', 'O que vai mudar:'),
      h('ol',
        h('li', h('b', '@everyone perde tudo, até ver os canais: '), 'ler, escrever, anexar, reagir, entrar nas salas de voz, falar, vídeo e convidar.' + (evAllows ? ` Os "permitir" do @everyone em ${evAllows === 1 ? '1 canal' : evAllows + ' canais'} passam para o Membro.` : '')),
        h('li', membro ? h('span', 'O cargo ', h('b', membro.name), ' (que já existe) ganha o que o @everyone tinha, e ver os canais.') : h('span', 'É criado o cargo ', h('b', 'Membro'), ', com o que o @everyone tinha e ver os canais.')),
        h('li', h('b', `${n === 1 ? 'A pessoa que já está' : 'As ' + n + ' pessoas que já estão'} no servidor ganham o Membro`), ': para elas nada muda.')),
      h('div.priv-warn', { 'data-k': 'priv-warn' }, h('b', 'Atenção: quem entrar depois não vê nenhum canal'), ' (nem ler) até ganhar um cargo. ',
        h('b', 'O Membro não é dado sozinho a quem entra:'), ' alguém da moderação precisa dar, em Membros › Cargos.'),
      h('p.mut', 'Para desfazer: Cargos › @everyone, ligue de novo "Ver os canais" e as outras permissões e salve.'));
    const go = await new Promise(res => modal('Deixar servidor privado', '', body, [{ label: 'Cancelar', cls: 'link', fn: () => res(false) }, { label: 'Deixar privado', cls: 'red', fn: () => res(true) }]));
    if (!go) return;
    const r = await tryApi('POST', `/guilds/${gid}/private`);
    if (r) { toast(`Servidor privado: Membro para ${r.members === 1 ? '1 pessoa' : r.members + ' pessoas'}`); setTimeout(() => { draw(); editEveryone(); }, 300); }
  };
  draw();
  const everyoneRow = h('div.role-row', { 'data-k': 'everyone', onclick: editEveryone, title: 'Todo membro, com ou sem cargo' }, h('i.dot', { style: { background: '#99aab5' } }),
    h('span.role-nm', '@everyone', h('small.role-n', ' · todos os membros')), h('span.role-go', icon('chevdown', 16)));
  const canPrivate = manage && can(gid, PERM.MANAGE_GUILD);
  return h('div', h('h2', 'Cargos'), manage && hint('Cargos mais altos mandam nos mais baixos: você só expulsa, bane, põe de castigo e muda cargos de quem está abaixo do seu cargo mais alto, e só dá permissões que tem. Cargo novo entra no fim da lista.'),
    h('div.btns', { style: { margin: '8px 0 16px' } }, manage && h('button.btn', { onclick: async () => { await tryApi('POST', `/guilds/${gid}/roles`, { name: 'novo cargo' }); setTimeout(draw, 250); } }, 'Criar cargo'),
      canPrivate && h('button.btn.grey', { 'data-k': 'make-private', title: 'Tira tudo do @everyone (até ver os canais), cria o cargo Membro e dá a quem já está', onclick: makePrivate }, icon('lock', 16), ' Deixar servidor privado')),
    box, everyoneRow, editor);
}
const everyoneAll = (g) => ((g?.everyone_perms ?? CH_ALL) & CH_ALL) === CH_ALL && g?.everyone_view !== 0;
const VIEW_LABEL = 'Ver os canais', VIEW_DESC = 'Ver a lista de canais e ler as mensagens quando o @everyone não vê (servidor privado)';
function membersPage(gid) {
  const g = guild(gid), box = h('div'), q = h('input.fsearch', { placeholder: 'Buscar membro', oninput: debounce(() => draw(), 120) });
  const draw = () => {
    box.replaceChildren(...[...g.members.values()].filter(m => nameOf(m.user_id, gid).toLowerCase().includes(q.value.toLowerCase())).map(m => {
      const u = user(m.user_id);
      return h('div.frow', { style: { cursor: 'default' } }, avatar(u, 36, { ring: 'var(--bg-pri)' }), h('div.fn', h('b', nameOf(m.user_id, gid)), h('small', '@' + u.username + (g.owner_id === u.id ? ' • Dono' : '') + (timedOutUntil(gid, u.id) ? ' • de castigo até ' + new Date(timedOutUntil(gid, u.id)).toLocaleString('pt-BR') : ''))),
        can(gid, PERM.MANAGE_ROLES) && g.roles.length > 0 && (u.id === S.me.id || outranks(gid, u.id)) && h('button.btn.grey', { onclick: () => rolePicker(g, m) }, 'Cargos'),
        can(gid, PERM.MODERATE) && outranks(gid, u.id) && h('button.btn.grey', { onclick: () => (timedOutUntil(gid, u.id) ? removeTimeout(gid, u.id) : timeoutDialog(gid, u.id)) }, timedOutUntil(gid, u.id) ? 'Tirar castigo' : 'Castigo'),
        can(gid, PERM.BAN) && outranks(gid, u.id) && h('button.btn.red', { onclick: () => banDialog(gid, u.id, () => setTimeout(draw, 300)) }, 'Banir'),
        can(gid, PERM.KICK) && outranks(gid, u.id) && h('button.btn.red', { onclick: async () => { if (await confirmBox('Expulsar', `Expulsar ${u.display_name}?`, 'Expulsar')) { await tryApi('DELETE', `/guilds/${gid}/members/${u.id}`); setTimeout(draw, 300); } } }, 'Expulsar'));
    }));
  };
  const title = h('h2', `Membros — ${g.member_count || g.members.size}`);
  if (g.partial) { box.append(h('div.qinfo', 'Carregando a lista de membros…')); loadMembers(gid).then(() => { if (!box.isConnected) return; title.textContent = `Membros — ${g.members.size}`; draw(); }).catch(() => { }); }
  else draw();
  return h('div', title, q, box);
}
function rolePicker(g, m) {
  const sel = new Set(m.roles);
  // cargos do seu nível para cima aparecem travados (o servidor também recusa)
  modal(`Cargos de ${nameOf(m.user_id, g.id)}`, '', h('div', g.roles.map(r => {
    const ok = roleBelow(g.id, r);
    return row(r.name, ok ? null : 'Igual ou acima do seu cargo mais alto: só quem está acima pode dar ou tirar', ok ? toggle(sel.has(r.id), on => (on ? sel.add(r.id) : sel.delete(r.id))) : lockedSwitch(sel.has(r.id)));
  })),
    [{ label: 'Cancelar', cls: 'link' }, { label: 'Salvar', fn: () => tryApi('PATCH', `/guilds/${g.id}/members/${m.user_id}`, { roles: [...sel] }) }]);
}
void channelById;
