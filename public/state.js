import { h, icon, EMOJIS, setHour12, plainTs, whenGone, initials } from './util.js';
import { originAt, originFrom, leave } from './motion.js';
import { backCloses } from './backclose.js';
import { asSheet, sheetMode } from './sheet.js';
import { themeDef, paintTheme, SOLID_THEMES, adaptColor } from './themes.js';
import { openViewer } from './viewer.js';
import { quietNow } from './quiet.js';
import { e2eeOutgoing, decryptDeep } from './e2ee.js';
import { isPhone } from './phone.js';
import { NET_ERR, httpErrText, plainErr } from './errtext.js';
export { NET_ERR };

export const PERM = { ADMIN: 1, MANAGE_GUILD: 2, MANAGE_CHANNELS: 4, MANAGE_MESSAGES: 8, KICK: 16, CREATE_INVITE: 32, MANAGE_ROLES: 64, BAN: 128, MODERATE: 256, VOICE_MOD: 512, VIEW_MSGLOG: 1024, PRIORITY: 2048 };
export const PERM_LABELS = [
  [PERM.ADMIN, 'Administrador', 'Todas as permissões; ignora qualquer restrição.'],
  [PERM.MANAGE_GUILD, 'Gerenciar servidor', 'Alterar nome e ícone do servidor.'],
  [PERM.MANAGE_CHANNELS, 'Gerenciar canais', 'Criar, editar e excluir canais.'],
  [PERM.MANAGE_MESSAGES, 'Gerenciar mensagens', 'Excluir mensagens de outros e fixar mensagens.'],
  [PERM.KICK, 'Expulsar membros', 'Remover membros do servidor.'],
  [PERM.CREATE_INVITE, 'Criar convite', 'Gerar links de convite e chamar pessoas de fora para as salas. Só faz diferença com "Membros sem cargo podem convidar" desligado (Configurações do servidor › Convites).'],
  [PERM.MANAGE_ROLES, 'Gerenciar cargos', 'Criar cargos e atribuí-los a membros.'],
  [PERM.BAN, 'Banir membros', 'Banir e desbanir membros do servidor.'],
  [PERM.MODERATE, 'Castigar membros', 'Impedir temporariamente que alguém fale, reaja ou entre em voz.'],
  [PERM.PRIORITY, 'Orador prioritário', 'Ligar "Falar com prioridade" na sala: enquanto a pessoa fala, as outras vozes ficam mais baixas para todos (bom para quem comanda a raid).'],
  [PERM.VOICE_MOD, 'Moderar voz', 'Mutar e ensurdecer pessoas nas salas de voz, mover entre salas e desconectar da chamada (só quem está abaixo do seu cargo).'],
  [PERM.VIEW_MSGLOG, 'Ver registro de mensagens', 'Consultar no Registro de auditoria as mensagens editadas e excluídas dos canais do servidor (com o texto antes e depois). Conversas diretas nunca entram.'],
];

export const S = {
  token: localStorage.getItem('lc_token'), me: null, ice: [],
  users: new Map(), guilds: new Map(), dms: new Map(), rels: new Map(),
  unread: {}, mentions: {}, voice: new Map(), // userId -> voice state
  messages: new Map(), loaded: new Map(), typing: new Map(),
  view: { kind: 'home', gid: null, cid: null, tab: 'online' },
  collapsed: new Set(JSON.parse(localStorage.getItem('lc_collapsed') || '[]')),
  lastChannel: JSON.parse(localStorage.getItem('lc_last') || '{}'),
  prefs: Object.assign({ volume: 100, echo: true, agc: true, noiseMode: 'rnnoise', gate: false, gateDb: -45, vadGate: true, vadSens: 50, fanFilter: true, fanStrength: 50, inputVolume: 100, inputMode: 'vad', pttKey: 'KeyV',
    zoom: 100, compact: false, desktopNotif: true, sounds: true, callSounds: true, inputId: '', outputId: '', videoId: '', theme: 'dark', accent: '', reduceMotion: false,
    screen: { res: 1080, fps: 30, audio: true, hint: 'motion' },
    soundVolume: 80, fontFamily: 'default', msgGap: 17, radius: 8, hour12: false, highContrast: false, saturation: 100, underlineLinks: false, embedLinks: true, awayPause: true, roleColors: true,
    confirmLinks: false, devMode: false, notifPreview: true, voiceBitrate: 'auto', camRes: 720, camFps: 30, keyMute: 'Ctrl+Shift+KeyM', keyDeafen: 'Ctrl+Shift+KeyD', keyClip: 'F8', keyFx: 'Ctrl+Shift+KeyE' },
    JSON.parse(localStorage.getItem('lc_prefs') || '{}')),
  replyTo: null, editing: null, pending: [], membersOpen: true, viewers: new Map(), watching: new Set(),
};
const DEVICE_KEYS = ['inputId', 'outputId', 'videoId', 'inputLabel', 'outputLabel', 'videoLabel', 'clipsOn', 'lightMode', 'lightPrev', 'liteAuto', 'liteAutoGame', 'camMirror']; // específicos de cada máquina: não sincronizam
export const DEVICE_PREF_KEYS = DEVICE_KEYS;
// armazenamento do navegador começou vazio (app reinstalado, pasta de dados nova, outro endereço do servidor):
// o app desktop guarda uma cópia dos ajustes desta máquina e devolve (ver restoreDevicePrefs)
export const freshStorage = !localStorage.getItem('lc_prefs');
let syncTimer;
// mudança ainda não enviada à conta: marcada no aparelho, para não se perder se o app fechar/atualizar antes do envio
// (antes, ao abrir de novo, o que estava na conta passava por cima e a mudança sumia)
const DIRTY = 'lc_prefs_dirty';
export const prefsDirty = () => { try { return !!localStorage.getItem(DIRTY); } catch { return false; } };
const syncBody = () => { const p = { ...S.prefs }; DEVICE_KEYS.forEach(k => delete p[k]); unlite(p); return { settings: p }; };
// Duas abas/aparelhos mudando ajustes ao mesmo tempo: cada um manda só o que mudou desde a última versão da conta que
// conhece (`base`, guardada no aparelho para valer depois de recarregar) e o servidor junta. Ao receber a versão de
// outro aparelho, o que ainda não foi enviado daqui fica (antes era sobrescrito e depois enviado de volta com o valor velho).
const BASE = 'lc_prefs_base';
let baseRaw = (() => { try { return JSON.parse(localStorage.getItem(BASE) || 'null'); } catch { return null; } })();
// vale só para a conta que a gravou (outra conta no mesmo navegador começa sem base: a conta dela manda, como antes)
const baseOf = () => (baseRaw && S.me?.id && baseRaw.u === S.me.id ? baseRaw.s : null);
export const prefsBase = () => baseOf();
// cópia inteira, não só da 1ª camada: os objetos de dentro (notas, conversas fixadas, silenciados) iam para S.prefs e para a
// base como o mesmo objeto, e mudar um item mudava os dois: o app achava que nada tinha mudado e não mandava para a conta
export const setPrefsBase = (settings) => { const raw = settings && typeof settings === 'object' && S.me?.id ? JSON.stringify({ u: S.me.id, s: settings }) : 'null'; baseRaw = JSON.parse(raw); try { localStorage.setItem(BASE, raw); } catch { } };
// o que mudou aqui e a conta ainda não tem: { patch: {chave: valor}, removed: [chaves] } (null sem base conhecida)
export function prefsDiff() {
  const base = baseOf(); if (!base) return null;
  const cur = syncBody().settings, patch = {}, removed = [];
  for (const k in cur) if (!same(cur[k], base[k])) patch[k] = cur[k];
  for (const k in base) if (!(k in cur)) removed.push(k);
  return { patch, removed };
}
// mudou de novo enquanto o envio ia (fixar e desafixar em seguida)? O valor voltou a ser o da base, parecia não mudado, e a
// resposta do envio desfazia a 2ª mudança. `sent`: cópia do que foi enviado ({ patch, removed })
const sinceSent = (k, v, sent) => !!sent && (k in sent.patch ? !same(v, sent.patch[k]) : sent.removed.includes(k) && v !== undefined);
// junta a versão da conta (`remote`) com a deste aparelho, em 3 vias contra a `base`: o que mudou lá e não mudou aqui é
// adotado; o que mudou aqui e ainda não foi enviado fica. Devolve true se algo mudou aqui.
export function mergeRemote(remote, sent) {
  if (!remote || typeof remote !== 'object') return false;
  const old = baseOf(), cur = syncBody().settings, local = { ...S.prefs }, took = {};
  for (const k of new Set([...Object.keys(remote), ...Object.keys(old || {})])) {
    if (DEVICE_KEYS.includes(k)) continue;
    const pending = (old ? !same(cur[k], old[k]) : false) || sinceSent(k, cur[k], sent); // sem base conhecida: vale a conta (como antes)
    if (pending || same(cur[k], remote[k])) continue;
    if (k in remote) { S.prefs[k] = remote[k]; took[k] = remote[k]; } else if (old && k in old) { delete S.prefs[k]; took[k] = undefined; }
  }
  setPrefsBase(remote);
  relite(took, local);
  const changed = Object.keys(took).length > 0;
  if (changed) try { localStorage.setItem('lc_prefs', JSON.stringify(S.prefs)); } catch { }
  return changed;
}
const pushPrefs = () => {
  const d = prefsDiff();
  if (d && !Object.keys(d.patch).length && !d.removed.length) { try { localStorage.removeItem(DIRTY); } catch { } return Promise.resolve(); }
  // sem base (primeiro envio deste aparelho): vão as preferências inteiras e a resposta é exatamente o que foi enviado.
  // Esse envio passa a ser a base; senão o que mudou aqui enquanto ele ia (ex.: migração do ganho automático) parecia
  // "mudança da conta" e era desfeito pela resposta (scripts/noise-env-test.mjs)
  const body = JSON.parse(JSON.stringify(d || syncBody())), sent = d && body; // cópia: o que muda durante o envio não entra nela
  return api('PUT', '/me/settings', body).then((r) => { if (!d && r?.settings) setPrefsBase(body.settings); if (r?.settings && mergeRemote(r.settings, sent)) S.onPrefsMerged?.(); const left = prefsDiff(), ks = left && [...Object.keys(left.patch), ...left.removed]; if (!ks?.length) try { localStorage.removeItem(DIRTY); } catch { } else if (!syncTimer && ks.some(k => sinceSent(k, left.patch[k], sent))) savePrefs(); }).catch(() => { });
};
export const pushPrefsNow = () => { clearTimeout(syncTimer); syncTimer = null; return pushPrefs(); };
// fechando (atualização, reinício, F5) com envio pendente: manda já, num pedido que sobrevive ao fechamento da página
addEventListener('pagehide', () => {
  if (!syncTimer || !S.token) return;
  clearTimeout(syncTimer); syncTimer = null;
  try { fetch('/api/me/settings', { method: 'PUT', keepalive: true, headers: { Authorization: 'Bearer ' + S.token, 'Content-Type': 'application/json' }, body: JSON.stringify(prefsDiff() || syncBody()) }).then(r => r.ok && localStorage.removeItem(DIRTY)).catch(() => { }); } catch { }
});
let lastDev = '';
const backupDevicePrefs = () => { // cópia no app desktop (fora do navegador): sobrevive mesmo se o armazenamento da página for apagado
  if (!desktop?.setSettings) return;
  const d = {}; for (const k of DEVICE_KEYS) if (S.prefs[k] !== undefined) d[k] = S.prefs[k];
  const j = JSON.stringify(d); if (j === lastDev) return; lastDev = j;
  desktop.setSettings({ devicePrefs: d }).catch?.(() => { });
};
// várias abas/janelas do app no mesmo navegador dividem o localStorage: quando uma muda um ajuste deste aparelho (modo
// leve, dispositivos de áudio…), as outras adotam os mesmos valores — senão a próxima gravação de uma aba desfazia o que a
// outra acabou de ligar (ex.: modo leve voltava desligado ao recarregar)
window.addEventListener('storage', (e) => {
  if (e.key === BASE) { try { baseRaw = JSON.parse(e.newValue || 'null'); } catch { } return; } // a outra aba recebeu a versão da conta
  if (e.key !== 'lc_prefs' || !e.newValue) return;
  let p; try { p = JSON.parse(e.newValue); } catch { return; }
  // mesma conta no mesmo aparelho: vale o que a outra aba gravou (inclusive o que o modo leve aplicou)
  if (JSON.stringify(S.prefs) === e.newValue) return;
  for (const k of Object.keys(S.prefs)) if (!(k in p)) delete S.prefs[k];
  Object.assign(S.prefs, p);
  document.dispatchEvent(new Event('prefs-changed-elsewhere'));
});
export const savePrefs = () => {
  // armazenamento cheio ou bloqueado: a gravação local falha, mas o envio à conta segue (antes a exceção parava tudo aqui)
  try { localStorage.setItem('lc_prefs', JSON.stringify(S.prefs)); } catch (e) { console.warn('preferências não gravadas no navegador', e.name); }
  backupDevicePrefs();
  clearTimeout(syncTimer); syncTimer = null;
  if (S.token && S.synced) { try { localStorage.setItem(DIRTY, '1'); } catch { } syncTimer = setTimeout(() => { syncTimer = null; pushPrefs(); }, 1200); }
};
// armazenamento vazio no app desktop: devolve dispositivos de áudio/vídeo e outros ajustes desta máquina guardados no app
export async function restoreDevicePrefs() {
  if (!freshStorage || !desktop?.getSettings) return false;
  const d = (await desktop.getSettings().catch(() => null))?.devicePrefs;
  if (!d || typeof d !== 'object') return false;
  for (const k of DEVICE_KEYS) if (d[k] !== undefined && (S.prefs[k] === undefined || S.prefs[k] === '')) S.prefs[k] = d[k];
  try { localStorage.setItem('lc_prefs', JSON.stringify(S.prefs)); } catch { } return true;
}
// dispositivo salvo pelo id; se o id mudou (driver atualizado, outra porta USB, atualização do app/Windows), acha o mesmo
// aparelho pelo nome em vez de cair no padrão do sistema. Desconectado agora: mantém o escolhido (volta quando religar).
const DEVS = [['inputId', 'inputLabel', 'audioinput'], ['outputId', 'outputLabel', 'audiooutput'], ['videoId', 'videoLabel', 'videoinput']];
export async function resolveDevices() {
  const ds = await navigator.mediaDevices?.enumerateDevices?.().catch(() => null); if (!ds) return false;
  let changed = false;
  for (const [key, lab, kind] of DEVS) {
    const id = S.prefs[key], list = ds.filter(d => d.kind === kind); if (!id) continue;
    const hit = list.find(d => d.deviceId === id);
    if (hit) { if (hit.label && S.prefs[lab] !== hit.label) { S.prefs[lab] = hit.label; changed = true; } continue; }
    if (!list.some(d => d.label)) continue; // sem permissão ainda: os nomes vêm vazios, não dá para conferir
    const same = S.prefs[lab] && list.find(d => d.label === S.prefs[lab] && !/^(default|communications)$/.test(d.deviceId));
    if (same) { S.prefs[key] = same.deviceId; changed = true; }
  }
  if (changed) savePrefs();
  return changed;
}
// escolheu um dispositivo: guarda o id e o nome (o nome é o que permite reencontrá-lo se o id mudar)
export function setDevice(key, deviceId, label) {
  const lab = DEVS.find(d => d[0] === key)?.[1];
  S.prefs[key] = deviceId || '';
  if (lab) { if (deviceId && label) S.prefs[lab] = label; else delete S.prefs[lab]; }
  savePrefs();
}
// modo leve é só desta máquina: a conta guarda os valores de antes, e o que vem da conta vira o novo "antes"
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function unlite(p) { const lp = S.prefs.lightPrev; if (lp) for (const k in lp.applied) if (same(p[k], lp.applied[k])) { if (lp.prev[k] === null) delete p[k]; else p[k] = lp.prev[k]; } }
// `local`: valores desta máquina antes de puxar a conta. Item mudado à mão aqui deixa de ser do modo leve (vale o que a pessoa escolheu)
export function relite(remote, local) {
  const lp = S.prefs.lightPrev; if (!lp) return;
  for (const k in lp.applied) {
    if (!(k in remote)) continue;
    if (same(local[k], lp.applied[k])) { lp.prev[k] = remote[k]; S.prefs[k] = lp.applied[k]; } else { delete lp.prev[k]; delete lp.applied[k]; }
  }
}
export const desktop = window.lcDesktop || null; // ponte do app Electron (preload)
// App desktop: a janela roda sem desaceleração (backgroundThrottling: false, para voz, atalhos e clipes não atrasarem) e, com
// isso, o Electron nunca marca a página como escondida: minimizada ou na bandeja ela seguia "visível" — baixando o vídeo da
// transmissão assistida, medindo ping 1x/s, desenhando quem fala. O app (desde a 1.0.25) avisa o estado real da janela e
// aqui document.hidden/visibilityState passam a refletir isso; todo o resto do app já reage a 'visibilitychange'.
if (desktop?.onWindowState) {
  const H = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden'), V = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
  let winHidden = false;
  if (H?.get && V?.get) {
    Object.defineProperty(document, 'hidden', { configurable: true, get() { return winHidden || H.get.call(this); } });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get() { return winHidden ? 'hidden' : V.get.call(this); } });
    desktop.onWindowState((st) => { const h = !!st?.hidden; if (h === winHidden) return; winHidden = h; document.dispatchEvent(new Event('visibilitychange')); });
  }
}
export function applyTheme() {
  const r = document.documentElement;
  const grad = themeDef(S.prefs.theme, S.prefs.customThemes);
  r.dataset.theme = grad ? grad.base : (SOLID_THEMES[S.prefs.theme] ? S.prefs.theme : 'dark'); paintTheme(r, grad); r.style.fontSize = S.prefs.zoom + '%';
  // Resenha 2.0: azul elétrico é o destaque padrão. O azul-roxo antigo (#5865f2) era o padrão gravado nos ajustes de todo
  // mundo, então ele conta como "padrão" e vira o novo; quem quiser o antigo escolhe o #5865f1 da lista (mesma cor).
  // O "Visual clássico" volta ao antigo.
  const classic = !!S.prefs.classicLayout, acc = String(S.prefs.accent || '').toLowerCase();
  // no tema Brasa, sem cor escolhida, o destaque é o laranja-brasa
  const a = (!acc || acc === '#5865f2') ? (r.dataset.theme === 'brasa' ? '#ff7a1a' : classic ? '#5865f2' : '#4b8bff') : acc;
  r.style.setProperty('--brand', a); r.style.setProperty('--brand-hover', `color-mix(in srgb, ${a} 80%, black)`);
  const rm = reduceMotionOn();
  r.classList.toggle('reduce-motion', rm); r.classList.toggle('anim', S.prefs.animations !== false && !rm && !systemReduceMotion()); // também o "reduzir movimento" do sistema
  // um azul só (pop.css): no tema padrão, sem cor de destaque escolhida, os botões usam o azul da Pop em vez do #4b8bff
  r.classList.toggle('pop-btn', a === '#4b8bff' && a !== acc && !grad && r.dataset.theme === 'dark');
  r.classList.toggle('classic', classic); r.classList.toggle('high-contrast', highContrastOn()); r.classList.toggle('underline-links', !!S.prefs.underlineLinks);
  // Geist é a fonte do texto em todo o app, também no "Visual clássico"; a "Clássica" é a do sistema, que era a que aparecia
  // de fato (a "gg sans" que o CSS pedia não vem com o app)
  const fonts = { default: '"Geist", "Segoe UI", system-ui, sans-serif', ggsans: '"Noto Sans", "Segoe UI", Helvetica, Arial, sans-serif', serif: 'Georgia, "Times New Roman", serif', mono: 'Consolas, "Cascadia Mono", "Courier New", monospace', rounded: '"Trebuchet MS", "Segoe UI", sans-serif', dyslexia: '"Comic Sans MS", "Comic Neue", "Segoe UI", sans-serif' };
  r.style.setProperty('--font', fonts[S.prefs.fontFamily] || fonts.default);
  r.style.setProperty('--msg-gap', (S.prefs.msgGap ?? 17) + 'px'); r.style.setProperty('--radius', (S.prefs.radius ?? 8) + 'px');
  r.style.setProperty('--sat', (S.prefs.saturation ?? 100) + '%'); r.style.setProperty('--con', (S.prefs.contrast ?? 100) + '%'); r.classList.toggle('sat-on', (S.prefs.saturation ?? 100) != 100 || (S.prefs.contrast ?? 100) != 100);
  if (!sysWatch && typeof matchMedia === 'function') { sysWatch = true; for (const q of ['(forced-colors: active)', '(prefers-contrast: more)', '(prefers-reduced-motion: reduce)']) matchMedia(q).addEventListener?.('change', () => applyTheme()); } setHour12(S.prefs.hour12);
}
// emojis personalizados de todos os servidores
export const allEmojis = () => [...S.guilds.values()].flatMap(g => (g.emojis || []).map(e => ({ ...e, guild: g.name, gid: g.id })));
// id que a lista deste aparelho ainda não tem (emoji recém-criado, lista velha): pergunta ao servidor uma vez, guarda no
// servidor certo (o campo passa a sugerir) e avisa para redesenhar ('emoji-found'); id que não existe fica como :nome:
const emoAsked = new Map();
export const emojiUrl = (id) => {
  const e = allEmojis().find(x => x.id === id); if (e) return e.url;
  if (emoAsked.has(id)) return emoAsked.get(id) || undefined;
  emoAsked.set(id, null);
  api('GET', `/emojis/${id}`).then(r => {
    if (!r?.url) return; emoAsked.set(id, r.url);
    const g = S.guilds.get(r.guild_id); if (g && !(g.emojis ||= []).some(x => x.id === r.id)) g.emojis.push({ id: r.id, name: r.name, url: r.url });
    document.dispatchEvent(new Event('emoji-found'));
  }).catch(() => { });
};
// lista do servidor conferida no máximo a cada 30 s (o campo vai sugerir/enviar :nome:): emoji novo funciona sem recarregar
const emoFresh = new Map();
export function refreshEmojis(gid) {
  if (!S.guilds.has(gid) || Date.now() - (emoFresh.get(gid) || 0) < 30000) return; emoFresh.set(gid, Date.now());
  api('GET', `/guilds/${gid}/emojis`).then(l => { const g = S.guilds.get(gid); if (g && Array.isArray(l)) g.emojis = l; }).catch(() => { });
}
const EMO_CODE = /<(a?):(\w+):(\d+)>/g;
// :nome: no texto → <:nome:id> (ou <a:…>) ao enviar/salvar: primeiro o que foi escolhido no campo (picked: nome → código),
// depois o emoji com esse nome no servidor aberto e, por fim, em outro servidor seu. Fora de `código`; "12:30:45" não conta
export function customEmojiCodes(text, picked, gid) {
  return String(text).split(/(```[\s\S]*?```|`[^`\n]+`)/).map((part, i) => i % 2 ? part : part.replace(/(?<![<\w]):(\w{2,32}):(?!\d)/g, (all, name) => {
    const code = picked?.get(name); if (code) return code;
    const e = (S.guilds.get(gid)?.emojis || []).find(x => x.name === name) || allEmojis().find(x => x.name === name);
    return e ? `<:${e.name}:${e.id}>` : all;
  })).join('');
}
// <:nome:id> nos nós de texto de um elemento (citação, prévias, busca) vira a imagem; sem imagem, fica :nome:
export function emojify(el) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), hits = [];
  for (let n; (n = w.nextNode());) if (n.data.includes(':') && /<a?:\w+:\d+>/.test(n.data)) hits.push(n);
  for (const n of hits) {
    const out = []; let last = 0;
    n.data.replace(EMO_CODE, (all, a, name, id, at) => {
      out.push(n.data.slice(last, at)); last = at + all.length;
      const u = emojiUrl(id); out.push(u ? h('img.cemoji', { src: u, alt: `:${name}:`, title: `:${name}:`, draggable: false }) : `:${name}:`);
    });
    out.push(n.data.slice(last)); n.replaceWith(...out.filter(x => x !== ''));
  }
  return el;
}

// Chamadas à API.
// - GET igual em andamento: quem pede de novo recebe a mesma resposta (uma ida ao servidor só; cada um ganha a sua cópia).
// - Perfis (/users/:id) ficam guardados por 10 s (passar o mouse em vários lugares não repete o pedido); qualquer
//   alteração (POST/PUT/PATCH/DELETE) limpa o guardado.
// - O tempo de cada chamada fica em S.apiSlow (as lentas) para o relatório de velocidade (rum.js).
const inflight = new Map(), short = new Map(), SHORT_MS = 10e3, SHORT = /^\/users\/\d+$/;
S.apiSlow = [];
// pré-busca da abertura (public/app.js boot): os GET que o app sempre faz logo depois do READY saem junto com a conexão,
// sem esperar o WebSocket abrir (pelo túnel isso levava de 0,3 s a 1,3 s). O primeiro api() do mesmo endereço usa a
// resposta já a caminho; passado PRE_MS sem ninguém pedir, ela é descartada (o api() busca de novo).
const pre = new Map(), PRE_MS = 20e3; // caminho -> { at, p }
export function prefetch(paths) {
  if (!S.token) return;
  for (const path of paths) if (!pre.has(path)) { const p = request('GET', path); p.catch(() => { }); pre.set(path, { at: Date.now(), p }); }
}
const takePre = (path) => { const x = pre.get(path); if (!x) return null; pre.delete(path); return Date.now() - x.at < PRE_MS ? x.p : null; };
// fontes do Descobrir (discover.js). Na primeira abertura da tela (ou com o app abrindo direto nela), os pedidos saem junto
// com o download do módulo dela, sem esperar ele chegar e rodar: ~0,2 s a menos no celular até a imagem maior da tela (o LCP),
// que vem dessas respostas. Aba Notícias ou Torneios: só a fonte dela. Sem interesses, também as sugestões da caixa de
// interesses (/lfg/meta): chegando junto, a caixa já aparece inteira, sem crescer e empurrar a página depois
export const DISCOVER_SOURCES = ['charts', 'deals', 'upcoming', 'tournaments', 'news'];
export const prefetchDiscover = (tab) => {
  if (tab === 'news' || tab === 'tournaments') return prefetch(['/discover/' + tab]);
  prefetch([...DISCOVER_SOURCES.map(k => '/discover/' + k), ...(S.prefs.discoverInterests?.length ? [] : ['/lfg/meta'])]);
};
// código do aparelho para o login (server/routes/auth.js): um por conta que já entrou neste navegador, renovado uma vez por
// semana. Fica depois de sair da conta: com ele, senhas erradas de outras pessoas (de muitos IPs, ou da VPN, onde todo mundo
// chega com o mesmo IP) não travam o login do dono neste aparelho
const loginDevs = () => { try { return JSON.parse(localStorage.lc_dev || '{}') || {}; } catch { return {}; } };
export const loginDevice = (username) => loginDevs()[String(username || '').trim().toLowerCase()]?.c;
export async function keepLoginDevice(username) {
  const k = String(username || '').trim().toLowerCase(), cur = loginDevs()[k];
  if (!k || !S.token || (cur && Date.now() - (cur.at || 0) < 7 * 864e5)) return;
  const r = await api('POST', '/login-device', { device: cur?.c }).catch(() => null); if (!r?.device) return;
  const all = loginDevs(); all[k] = { c: r.device, at: Date.now() };
  try { localStorage.lc_dev = JSON.stringify(Object.fromEntries(Object.entries(all).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 10))); } catch { /* armazenamento bloqueado */ }
}
export async function api(method, path, body) {
  if (method === 'GET') {
    const hit = short.get(path); if (hit && Date.now() - hit.at < SHORT_MS) return structuredClone(hit.data);
    if (inflight.has(path)) return structuredClone(await inflight.get(path));
    const p = (takePre(path) || request(method, path, body)).finally(() => inflight.delete(path));
    inflight.set(path, p);
    const data = await p; if (SHORT.test(path)) { short.set(path, { at: Date.now(), data: structuredClone(data) }); if (short.size > 100) for (const [k, v] of short) if (Date.now() - v.at >= SHORT_MS) short.delete(k); } // perfis vistos numa sessão longa: os vencidos saem
    return data;
  }
  short.clear();
  if (method === 'POST' && SEND_RE.test(path) && body && typeof body === 'object' && !(body instanceof Blob)) return sendWithRetry(path, body.nonce ? body : { ...body, nonce: newNonce() });
  return request(method, path, body);
}
// id desta aba/janela (sobrevive ao F5): o servidor reconhece a conexão antiga da mesma aba (sai da sala de voz na hora)
// e manda os avisos de "lido"/configurações só para os OUTROS aparelhos saberem de onde veio a mudança
// bilhete de uso único (~30 s) para abrir o WebSocket sem pôr a chave da sessão na URL (server/wsticket.js). Sem rede ou
// sem resposta em 6 s: '' (a conexão abre, o servidor recusa e a reconexão de sempre tenta de novo)
export async function wsTicket() {
  if (hooks.api) return '';
  const ask = async () => {
    try {
      const r = await fetch('/api/ws-ticket', { method: 'POST', headers: { Authorization: 'Bearer ' + (S.token || ''), 'X-LC-Tab': tabId }, cache: 'no-store', signal: AbortSignal.timeout(6000) });
      return r.ok ? String((await r.json()).ticket || '') : '';
    } catch { return ''; }
  };
  // a rede trocou sem aviso: o navegador reaproveita uma conexão que morreu com a rede antiga e o pedido fica pendurado até
  // os 6 s. Sem resposta em 1,5 s pede de novo, por outra; vale a primeira que chegar (o bilhete que sobra vence em 30 s)
  return new Promise((ok) => {
    let open = 0, more = [];
    const go = async () => { open++; const k = await ask(); open--; if (k || !open) { more.forEach(clearTimeout); ok(k); } };
    go(); more = [1500, 3000].map((ms) => setTimeout(go, ms));
  });
}
export const tabId = (() => { try { let t = sessionStorage.getItem('lc_tab'); if (!t) sessionStorage.setItem('lc_tab', t = Math.random().toString(36).slice(2, 12)); return t; } catch { return Math.random().toString(36).slice(2, 12); } })();
const MSG_PATH = /^\/channels\/(\d+)\/messages(?:\/\d+)?$/;
// id único de um envio (o servidor ignora a repetição do mesmo; server/routes/messages.js). Sem HTTPS não há randomUUID
export const newNonce = () => (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''));
const SEND_RE = /^\/channels\/\d+\/messages$/;
// mandar mensagem: sem rede ou com o túnel respondendo 502/503/504, tenta de novo sozinho (até 3 vezes: 1 s, 2 s e 4 s
// depois) com o MESMO nonce: se a 1ª tinha chegado e só a resposta se perdeu, o servidor devolve a mesma mensagem
async function sendWithRetry(path, body) {
  for (let i = 0; ; i++) {
    try { return await request('POST', path, body); } catch (e) {
      if (!(e.network || e.status === 502 || e.status === 503 || e.status === 504) || i >= 3) throw e;
      await new Promise(r => setTimeout(r, 1000 * 2 ** i));
    }
  }
}
// modo demonstração (public/demo.js): as chamadas à API são respondidas lá, sem servidor
export const hooks = { api: null };
async function request(method, path, body) {
  if (hooks.api) return hooks.api(method, path, body);
  // conversa direta protegida: o texto sai daqui já cifrado (public/e2ee.js); o que volta cifrado é aberto antes de usar
  const mp = (method === 'POST' || method === 'PATCH') && body && !(body instanceof Blob) && MSG_PATH.exec(path);
  if (mp) body = await e2eeOutgoing(mp[1], body);
  const opt = { method, headers: { Authorization: 'Bearer ' + (S.token || ''), 'X-LC-Tab': tabId } };
  if (body instanceof Blob) { opt.body = body; opt.headers['Content-Type'] = body.type || 'application/octet-stream'; }
  else if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; }
  const t0 = performance.now();
  // sem rede: o envio tenta de novo (sendWithRetry). A mensagem do navegador ("Failed to fetch", "NetworkError when
  // attempting to fetch resource.", "Load failed") ia crua para o aviso: era o 2º e o 3º erro mais visto (etapa 3, item 5)
  const r = await fetch('/api' + path, opt).catch((e) => { const n = new Error(NET_ERR); n.network = true; n.cause = e; throw n; });
  const txt = await r.text().catch(() => '');
  let data; try { data = txt ? JSON.parse(txt) : {}; } catch { data = {}; }
  if (r.ok && txt.includes('"e2ee:1:')) await decryptDeep(data).catch(() => { });
  const ms = performance.now() - t0; if (ms > 300 && S.apiSlow.length < 40) S.apiSlow.push({ r: method + ' /api' + path, ms: Math.round(ms) });
  if (!r.ok) { const e = new Error(data.error || httpErrText(r.status)); e.status = r.status; e.data = data; throw e; }
  return data;
}
// recusado por regras obrigatórias ainda não aceitas (code 'rules', server/index.js rulesBlock): abre as regras com o aceite
export const tryApi = async (...a) => { try { return await api(...a); } catch (e) { toast(e.message, true); if (e?.data?.code === 'rules' && e.data.guild_id) S.rulesGate?.rulesModal(e.data.guild_id); return null; } };

// ---------- consultas ----------
// bot de música: não é uma pessoa nem membro do servidor; o estado de voz dele traz { kind, n, name }
export const botOf = (id) => S.voice.get(id)?.bot || null;
export const user = (id) => { const b = botOf(id); if (b) return { id, username: 'bot', display_name: b.name || 'Música', bot: b, status: 'online' };
  return S.users.get(id) || { id, username: 'desconhecido', display_name: 'Usuário desconhecido', status: 'offline' }; };
export const guild = (id) => S.guilds.get(id);
export function channelById(id) {
  if (S.dms.has(id)) return S.dms.get(id);
  if (S.posts?.has(id)) return S.posts.get(id); // post de fórum (public/forum.js): não vem no READY
  for (const g of S.guilds.values()) { const c = g.channels.find(c => c.id === id); if (c) return c; }
  return null;
}
export const member = (gid, uid) => S.guilds.get(gid)?.members.get(uid);
// servidor grande: o READY traz só quem estava online (g.partial); a lista inteira chega aqui, uma vez, ao abrir o servidor
// (ou as configurações dele). Membros que já chegaram por evento enquanto carregava ficam como estão (são mais novos).
const memberLoads = new Map();
export function loadMembers(gid) {
  const g = S.guilds.get(gid); if (!g?.partial) return Promise.resolve(g);
  if (memberLoads.has(gid)) return memberLoads.get(gid);
  const p = api('GET', `/guilds/${gid}/members`).then((r) => {
    if (S.guilds.get(gid) !== g) return loadMembers(gid); // reconectou no meio (READY novo): pede de novo para o servidor novo
    for (const u of r.users) { const old = S.users.get(u.id); S.users.set(u.id, old ? { ...old, ...u } : u); }
    for (const m of r.members) if (!g.members.has(m.user_id)) g.members.set(m.user_id, m);
    g.partial = false; document.dispatchEvent(new CustomEvent('members-loaded', { detail: gid }));
    return g;
  }).finally(() => memberLoads.delete(gid));
  memberLoads.set(gid, p); return p;
}
// apelido só seu (perfil → "Apelido para você", I8): vale em todo lugar, só para você; sincroniza junto das preferências
export const myNick = (uid) => (S.prefs.nicks && typeof S.prefs.nicks[uid] === 'string' && S.prefs.nicks[uid]) || '';
export const shownName = (uid) => myNick(uid) || user(uid).display_name || user(uid).username;
export function setMyNick(uid, v) { const n = (S.prefs.nicks ||= {}); v = String(v || '').trim().slice(0, 32); if (v) n[uid] = v; else delete n[uid]; S.prefs.nicks = { ...n }; savePrefs(); }
// texto sem markdown (resposta citada, notificação, prévias): <@id> → @Nome, <@&id> → @cargo, <#id> → #canal, <:nome:id> → :nome:
// (keepEmoji: o código do emoji fica, para o emojify trocar pela imagem depois)
export const mentionText = (s, gid, keepEmoji) => (keepEmoji ? (x) => x : (x) => x.replace(/<a?:(\w+):\d+>/g, ':$1:'))(String(s || '').replace(/<@!?(\d+)>/g, (_, id) => '@' + (nameOf(id, gid) || 'desconhecido'))
  .replace(/<@&(\d+)>/g, (_, id) => '@' + (guild(gid)?.roles?.find(r => r.id === id)?.name || 'cargo')).replace(/<#(\d+)>/g, (_, id) => '#' + (channelById(id)?.name || 'canal')));
export function nameOf(uid, gid) { return myNick(uid) || member(gid, uid)?.nickname || user(uid).display_name || user(uid).username; }
// Cores dos cargos (Acessibilidade): 'name' pinta o nome, 'dot' põe uma bolinha da cor ao lado do nome (o nome fica na cor
// do texto, sempre legível em qualquer tema), 'off' não mostra. roleColors=false é a opção antiga (liga/desliga).
export const roleColorMode = () => S.prefs.roleColorMode || (S.prefs.roleColors === false ? 'off' : 'name');
export function topRole(gid, uid) {
  const g = guild(gid), m = g?.members.get(uid); if (!g || !m) return null;
  return g.roles.filter(r => m.roles.includes(r.id) && r.color && r.color !== '#99aab5').sort((a, b) => b.position - a.position)[0] || null;
}
export function roleColor(gid, uid) { return roleColorMode() === 'name' ? adaptColor(topRole(gid, uid)?.color || '') : ''; } // cor clara escurece no tema claro (themes.js)
export function roleDot(gid, uid) {
  if (roleColorMode() !== 'dot') return null;
  const r = topRole(gid, uid); return r ? h('span.role-dot', { style: { background: r.color }, title: 'Cargo: ' + r.name }) : null;
}
// "Sincronizar temas de perfil": cartões de perfil dos outros usam o tema do app em vez das cores escolhidas pela pessoa
export const profileThemeOn = (u) => !!(u?.theme_primary && u?.theme_accent) && !(S.prefs.syncProfileThemes && u.id !== S.me?.id);
// alto contraste / menos movimento do sistema operacional (Windows: Temas de contraste; macOS/iOS/Android: Aumentar contraste
// e Reduzir movimento), seguidos enquanto "Sincronizar com o sistema" estiver ligado
const mq = (q) => typeof matchMedia === 'function' && matchMedia(q);
export const systemContrast = () => !!(mq('(forced-colors: active)')?.matches || mq('(prefers-contrast: more)')?.matches);
export const systemReduceMotion = () => !!mq('(prefers-reduced-motion: reduce)')?.matches;
export const highContrastOn = () => !!S.prefs.highContrast || (S.prefs.syncContrast !== false && systemContrast());
export const reduceMotionOn = () => !!S.prefs.reduceMotion || (S.prefs.syncMotion !== false && systemReduceMotion());
let sysWatch = false;
export function perms(gid) {
  const g = guild(gid); if (!g) return 0;
  if (g.owner_id === S.me.id) return 0xffffff;
  let p = 0; const m = g.members.get(S.me.id);
  for (const r of g.roles) if (m?.roles.includes(r.id)) p |= r.perms;
  return p & PERM.ADMIN ? 0xffffff : p;
}
export const can = (gid, bit) => (perms(gid) & bit) !== 0;
// pode convidar para o servidor: "Criar convite" (dono e administradores sempre) ou a opção "membros sem cargo podem convidar" (padrão)
export const canInvite = (g) => !!g && (can(g.id, PERM.CREATE_INVITE) || g.invite_all !== 0);
// hierarquia de cargos (espelho de rankOf em server/index.js): vale o cargo mais alto; o dono fica acima de todos
export function rankOf(gid, uid) {
  const g = guild(gid); if (!g) return 0;
  if (g.owner_id === uid) return 1e9;
  const m = g.members.get(uid); let p = 0;
  for (const r of g.roles) if (m?.roles.includes(r.id) && r.position > p) p = r.position;
  return p;
}
export const outranks = (gid, uid) => uid !== S.me.id && rankOf(gid, S.me.id) > rankOf(gid, uid);
export const roleBelow = (gid, r) => r.position < rankOf(gid, S.me.id);
// permissões por canal/categoria (espelho de server/chperms.js): canal sincronizado segue a categoria; post de fórum segue o fórum
export const CH = { SEND: 1, ATTACH: 2, REACT: 4, CONNECT: 8, SPEAK: 16, VIDEO: 32 }, CH_ALL = 63;
export const CH_LABELS = [[CH.SEND, 'Enviar mensagens', 'Escrever no chat (e criar posts, num fórum)'], [CH.ATTACH, 'Enviar arquivos', 'Anexar imagens, vídeos e outros arquivos'],
  [CH.REACT, 'Adicionar reações', 'Sem ela, ainda dá para somar a uma reação que já está lá'], [CH.CONNECT, 'Conectar', 'Entrar na sala de voz'],
  [CH.SPEAK, 'Falar', 'Sem ela, a pessoa entra e ouve, mas ninguém escuta o microfone dela'], [CH.VIDEO, 'Vídeo', 'Ligar a câmera e transmitir a tela na sala']];
export function permSource(g, ch) {
  if (!g || !ch) return ch;
  if (ch.type === 11 && ch.parent_id) ch = g.channels.find(c => c.id === ch.parent_id) || ch;
  if (ch.type !== 4 && ch.parent_id && ch.perm_sync !== 0) return g.channels.find(c => c.id === ch.parent_id && c.type === 4) || ch;
  return ch;
}
export function chPerms(ch) {
  const g = ch && guild(ch.guild_id); if (!g) return CH_ALL;
  if (can(g.id, PERM.ADMIN) || can(g.id, PERM.MANAGE_CHANNELS)) return CH_ALL;
  // anúncios (5) e documento (17): por padrão só quem gerencia mensagens escreve
  const mine = new Set(g.members.get(S.me.id)?.roles || []);
  // servidor privado: o que o @everyone tem no servidor (everyone_perms) mais o que os cargos devolvem (ch_allow)
  let gb = (g.everyone_perms ?? CH_ALL) & CH_ALL;
  if (gb !== CH_ALL) for (const r of g.roles || []) if (mine.has(r.id)) gb |= (r.ch_allow | 0) & CH_ALL;
  const base = ((ch.type === 5 || ch.type === 17) && !can(g.id, PERM.MANAGE_MESSAGES) ? CH_ALL & ~(CH.SEND | CH.ATTACH) : CH_ALL) & gb;
  const ows = g.channel_perms?.[permSource(g, ch)?.id] || []; if (!ows.length) return base;
  let p = base; const ev = ows.find(o => o.target === 'everyone'); if (ev) p = (p & ~ev.deny) | ev.allow;
  let a = 0, d = 0;
  for (const o of ows) if (mine.has(o.target)) { a |= o.allow; d |= o.deny; }
  return ((p & ~d) | a) & CH_ALL;
}
export const chCan = (ch, bit) => (chPerms(ch) & bit) !== 0;
// sala de voz em que a pessoa não pode entrar nem aparece para ela; só fica visível enquanto ela está lá dentro (movida por
// alguém com cargo) e some de novo quando ela sai. Quem gerencia canais vê todas.
export const chVisible = (ch) => !ch || ((!ch.guild_id || canViewGuild(guild(ch.guild_id))) && (ch.type !== 2 || chCan(ch, CH.CONNECT) || S.voice.get(S.me?.id)?.channel_id === ch.id));
// servidor privado sem leitura (everyone_view 0, "Deixar servidor privado"): só vê os canais quem tem um cargo com "Ver os canais"
// (ch_allow & CH_VIEW), o dono e quem gerencia canais (espelho de canView em server/index.js)
export const CH_VIEW = 64;
export function canViewGuild(g) {
  if (!g || g.everyone_view !== 0 || can(g.id, PERM.ADMIN) || can(g.id, PERM.MANAGE_CHANNELS)) return true;
  const mine = g.members.get(S.me.id)?.roles || [];
  return (g.roles || []).some(r => mine.includes(r.id) && (r.ch_allow & CH_VIEW));
}
// tipos de canal (ideia "Kinds of Channels", Stoat #1027): texto, anúncios e galeria têm conversa; documento é uma página
export const CH_KINDS = { 0: ['hash', 'Texto'], 2: ['voice', 'Voz'], 5: ['announcefill', 'Anúncios'], 15: ['forumfill', 'Fórum'], 16: ['galleryfill', 'Galeria'], 17: ['doc', 'Documento'] };
export const isChatCh = (c) => !!c && (c.type === 0 || c.type === 5 || c.type === 16);
export const dmPeer = (dm) => dm.recipients.find(r => r.id !== S.me.id) || dm.recipients[0];
export function relType(uid) { return S.rels.get(uid)?.type || 0; }
// política de notificação por servidor/canal (salva nas preferências)
// silenciado (canal ou servidor): true = até reativar, número = até esse horário (ms)
export const muteOn = (v) => v === true || (typeof v === 'number' && v > Date.now());
export const MUTE_TIMES = [[15, 'Por 15 minutos'], [60, 'Por 1 hora'], [180, 'Por 3 horas'], [480, 'Por 8 horas'], [1440, 'Por 24 horas'], [0, 'Até eu reativar']];
export const muteValue = (min) => (min ? Date.now() + min * 60e3 : true);
export function channelMuted(cid) { return muteOn((S.prefs.notifyCfg?.channels || {})[cid]); }
// servidor silenciado, mas este canal (ou a categoria dele) reativado: avisa normalmente, o resto do servidor continua quieto
export const channelUnmuted = (ch) => { const u = S.prefs.notifyCfg?.chUnmute || {}; return !!(ch && (u[ch.id] || (ch.parent_id && u[ch.parent_id]))); };
export const serverMuted = (gid) => !!(gid && muteOn(S.prefs.notifyCfg?.[gid]?.muted));
export const isIgnored = (uid) => !!(uid && S.prefs.ignored?.[uid]); // "Ignorar" (public/usermenu.js ignoreItem)
export function setChannelUnmuted(cid, on) { const c = (S.prefs.notifyCfg ||= {}), u = (c.chUnmute ||= {}); if (on) u[cid] = true; else delete u[cid]; savePrefs(); }
export function notifPolicy(ch) {
  const c = S.prefs.notifyCfg || {}, g = ch?.guild_id ? (c[ch.guild_id] || {}) : {};
  return { level: (c.chLevel || {})[ch?.id] || g.level || 'all', muted: !!((muteOn(g.muted) && !channelUnmuted(ch)) || channelMuted(ch?.id)), noEveryone: !!g.noEveryone };
}

// ---------- UI utilitários ----------
const layer = () => document.getElementById('layer');
export const toastHooks = []; // telemetria (public/ux.js): conta os avisos de erro mostrados
// mensagem crua do navegador que chegava ao aviso por outros caminhos (envio de arquivo, fetch direto, microfone): em
// português e com o que fazer (public/errtext.js)
export function toast(msg, err, ms = 3500) {
  if (typeof msg === 'string') { const pt = plainErr(msg); if (pt) { msg = pt; ms = Math.max(ms, 6000); } }
  for (const f of toastHooks) { try { f(msg, err); } catch { } }
  document.getElementById('toast')?.remove();
  const t = h('div#toast' + (err ? '.err' : ''), msg); document.body.append(t);
  setTimeout(() => leave(t, 160), ms);
}
export function modal(title, sub, body, buttons = [], opts = {}) {
  // a janela encolhe e some (mais rápido que a entrada); voltar do navegador/celular também fecha
  const close = (how) => { if (how !== 'back') unBack(); if (bd.isConnected && !bd.classList.contains('leaving')) leave(bd, 160); };
  const bd = h('div.backdrop', { onmousedown: (e) => { if (e.target === bd && !opts.sticky) close(); } },
    h('div.modal', opts.width ? { style: { width: opts.width } } : null,
      h('div.mh', h('h2', title), sub && h('p', sub)),
      h('div.mb', body),
      h('div.mf', buttons.map(b => h('button.btn' + (b.cls ? '.' + b.cls : ''), { onclick: async () => { if (b.fn) { const r = await b.fn(); if (r === false) return; } if (!b.keep) close(); } }, b.label)))));
  layer().append(bd); bd.querySelector('input,textarea')?.focus();
  // Esc fecha a janela de cima (clipe, jogo, anúncio…), a não ser que o Esc tenha fechado um menu/emoji dentro dela,
  // que um campo já o tenha usado (renomear o clipe) ou que a janela peça confirmação (sticky)
  const onEsc = (e) => {
    if (e.key !== 'Escape' || opts.sticky || escFloat || e.defaultPrevented || document.getElementById('lightbox')) return;
    const top = [...(layer()?.querySelectorAll('.backdrop:not(.leaving)') || [])].pop(); if (top !== bd) return;
    e.preventDefault(); e.stopImmediatePropagation(); close();
  };
  document.addEventListener('keydown', onEsc);
  const unBack = backCloses(() => close('back')); whenGone(bd, () => { unBack(); document.removeEventListener('keydown', onEsc); }); // tirada da tela por outro caminho: sai do histórico também
  return { close: () => close(), el: bd };
}
export function confirmBox(title, text, label = 'Confirmar') {
  return new Promise(res => modal(title, text, h('div'), [{ label: 'Cancelar', cls: 'link', fn: () => res(false) }, { label, cls: 'red', fn: () => res(true) }]));
}
export function promptBox(title, label, value = '', okLabel = 'Salvar') {
  return new Promise(res => {
    const inp = h('input', { value, maxLength: 100 });
    const m = modal(title, '', h('label.f', label, inp), [{ label: 'Cancelar', cls: 'link', fn: () => res(null) }, { label: okLabel, fn: () => res(inp.value.trim()) }]);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { res(inp.value.trim()); m.close(); } });
    inp.select();
  });
}
// havia menu/emoji aberto quando o Esc foi apertado? (lido antes de closeFloating fechar; aí o Esc é só do menu)
let escFloat = false;
addEventListener('keydown', (e) => { if (e.key === 'Escape') escFloat = !!layer()?.querySelector('.menu:not(.leaving),.popout:not(.static):not(.pinned):not(.leaving),.emoji-picker:not(.pinned):not(.leaving)'); }, true); // .pinned: painel que abriu uma janela por cima (ex.: soundboard → atalho de um som; seletor de emoji → nome do emoji novo) e fica até ela fechar
// fecha só os menus abertos por cima de um painel flutuante (keepFloat: soundboard, mídia favorita), deixando o painel; true se fechou
function closeMenusOnly(esc = false) {
  const ms = [...(layer()?.querySelectorAll('.menu:not(.leaving):not(.sbvolmenu)') || [])], pane = layer()?.querySelector('.popout:not(.static):not(.leaving)');
  if (!ms.length || !pane || (esc && !escFloat)) return false;
  ms.forEach(m => { m.__unBack?.(); leave(m, 120); }); return true;
}
export function closeFloating() { layer().querySelectorAll('.menu:not(.leaving),.popout:not(.static):not(.pinned):not(.leaving),.emoji-picker:not(.pinned):not(.leaving)').forEach(e => { e.__unBack?.(); leave(e, e.classList.contains('menu') ? 120 : 160); }); } // voltam para onde foram abertos (folha do celular: sai do histórico na hora, sheet.js)
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('.menu,.popout:not(.static):not(.pinned),.emoji-picker,[data-keepfloat]')) closeFloating();
  else if (!e.target.closest('.menu')) closeMenusOnly(); // clique no painel, fora do menu aberto por cima dele: fecha só o menu
}, true); // prévias (.static) não seguram menus abertos; [data-keepfloat]: botão que abre o próprio painel ao passar o mouse (o clique nele decide)
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !closeMenusOnly(true)) closeFloating(); }); // menu por cima de um painel: o Esc fecha só o menu; o visualizador de imagens trata o próprio Esc
// (sem fechar no blur: o menu continua aberto ao dar alt+tab)

const EDGE = 12; // margem de segurança: menu nunca encosta nem sai da borda da janela
// flip: sem espaço à direita ou embaixo do clique, o menu abre para a esquerda ou para cima do ponto (como no Discord), em
// vez de ser empurrado contra a borda por cima do ponto do clique
function place(el, x, y, { flip = false } = {}) {
  el.style.maxHeight = `calc(100vh - ${EDGE * 2}px)`; el.style.maxWidth = `calc(100vw - ${EDGE * 2}px)`; el.style.overflowY = 'auto'; // menu maior que a tela rola por dentro
  layer().append(el);
  // tamanho de layout, não o da tela: a animação de entrada começa encolhida (scale), e com getBoundingClientRect o menu
  // parecia menor do que é — um menu comprido aberto embaixo passava da borda (no celular, "Apagar mensagem" sumia)
  const r = { width: el.offsetWidth, height: el.offsetHeight };
  const ox = x, oy = y;
  if (flip && x + r.width > innerWidth - EDGE && x - r.width >= EDGE) x -= r.width;
  if (flip && y + r.height > innerHeight - EDGE && y - r.height >= EDGE) y -= r.height;
  el.style.left = Math.max(EDGE, Math.min(x, innerWidth - r.width - EDGE)) + 'px';
  el.style.top = Math.max(EDGE, Math.min(y, innerHeight - r.height - EDGE)) + 'px';
  originAt(el, ox, oy); // cresce a partir do clique
}
export const menuHooks = []; // telemetria (public/ux.js): menu aberto / fechado sem escolher nada
// opts.keepFloat: menu aberto de dentro de um painel flutuante (ex.: mídia favorita) que deve continuar aberto
// opts.keys: menu que se usa também pelo teclado (setas, Enter, Esc, → e ← no submenu). O foco vai para o menu e o item em
//   destaque é o que tem o foco, com o mouse também. opts.byKey: aberto pelo teclado (começa no 1º item que dá para usar);
//   opts.back: devolve o elemento que recebe o foco quando o teclado fecha o menu. Sem opts.keys o foco não sai de onde está
export function menu(e, items, opts = {}) {
  const prev = opts.keys ? document.activeElement : null;
  e.preventDefault(); if (opts.keepFloat) layer().querySelectorAll('.menu:not(.leaving)').forEach(m => leave(m, 120)); else closeFloating();
  let picked = false;
  const refocus = () => { const t = opts.back?.() || prev; if (t?.isConnected) t.focus({ preventScroll: true }); };
  const firstIt = (el) => el.querySelector('.it:not([aria-disabled="true"])') || el;
  let pt = opts.byKey ? null : e.clientX + ',' + e.clientY; // último ponto do mouse: parado em cima do menu não tira o foco do teclado
  // item: '-' (divisória), { head } (rótulo de grupo) ou { label (texto, ou função que devolve os nós; aí text é o texto puro),
  // fn, danger, disabled (apagado, sem clique), icon (nome do ícone, à esquerda; iconRed: no rosa de perigo), checked (caixa marcável), sub: [itens] (submenu ao passar o mouse) }
  const build = (list, depth, from) => { const el = h('div.menu' + (opts.keys ? '.ctx' : ''), { 'data-depth': depth, role: 'menu', tabIndex: opts.keys ? -1 : null, 'aria-label': opts.keys && !depth ? opts.label : null }, list.filter(Boolean).map(i => {
    if (i === '-') return h('div.sp', { role: 'separator' });
    if (i.head) return h('div.mhd', i.head); // rótulo de grupo (não clicável)
    // controle dentro do menu (ex.: volume): mexer nele conta como usar o menu, não como "fechou sem escolher"
    if (i.node) return h('div.mnode', { oninput: () => { picked = true; }, onchange: () => { picked = true; } }, i.node);
    const cbx = i.checked !== undefined ? h('span.cbx' + (i.checked ? '.on' : ''), i.checked && icon('check', 16)) : null;
    const lab = typeof i.label === 'function' ? i.label() : i.label;
    const aria = { role: cbx ? 'menuitemcheckbox' : i.radio !== undefined ? 'menuitemradio' : 'menuitem', 'aria-checked': cbx ? String(!!i.checked) : i.radio !== undefined ? String(!!i.radio) : null, 'aria-disabled': i.disabled ? 'true' : null,
      'aria-haspopup': i.sub ? 'menu' : null, 'aria-expanded': i.sub ? 'false' : null, tabIndex: opts.keys ? -1 : null };
    const row = h('div.it' + (i.danger ? '.danger' : '') + (i.brand ? '.brand' : '') + (i.icon ? '.hasic' : '') + (i.disabled ? '.off' : ''), aria, i.icon && h('span.mic' + (i.iconRed ? '.red' : ''), icon(i.icon, 18)), i.hint ? h('div.itl', h('span', lab), h('small', i.hint)) : i.icon || opts.keys ? h('span.mlab', lab) : lab, cbx, i.radio !== undefined && h('span.radio' + (i.radio ? '.on' : '')),
      i.sub && (opts.keys ? h('span.car', { 'aria-hidden': 'true' }, icon('chevr', 18)) : h('span', { 'aria-hidden': 'true', style: { marginLeft: 'auto', opacity: .7 } }, '›')));
    const closeDeeper = row.__close = () => { row.parentNode?.querySelectorAll('.it[aria-expanded="true"]').forEach(r => r.setAttribute('aria-expanded', 'false')); layer().querySelectorAll('.menu:not(.leaving)').forEach(m => { if (+m.dataset.depth > depth) leave(m, 100); }); };
    if (i.disabled) { row.onmouseenter = row.__enter = closeDeeper; return row; }
    if (i.sub) {
      const open = (byKey) => { if (opts.keys && row.getAttribute('aria-expanded') === 'true') return byKey === true && firstIt(row.__sub).focus(); closeDeeper(); row.setAttribute('aria-expanded', 'true'); const r = row.getBoundingClientRect(), sub = row.__sub = build(i.sub, depth + 1, row); if (root.style.zIndex) sub.style.zIndex = root.style.zIndex; place(sub, r.right + 2, r.top - 6); const w = { width: sub.offsetWidth, right: parseFloat(sub.style.left) + sub.offsetWidth }; if (w.right > innerWidth - EDGE) sub.style.left = Math.max(EDGE, r.left - w.width - 2) + 'px'; if (byKey === true) firstIt(sub).focus(); };
      // tela estreita (celular): não há espaço para abrir ao lado e o submenu cobria o menu cortando itens (radar V14).
      // Lá, tocar troca o menu pelo submenu, com "‹ voltar" no topo para o menu de antes
      const narrow = () => isPhone();
      const swap = (byKey) => { const back = { label: '‹ ' + (i.text || (typeof i.label === 'string' ? i.label : 'Voltar')), keepFloat: false, fn: () => setTimeout(() => menu(e, items, opts), 0) }; picked = true; setTimeout(() => menu(e, [back, '-', ...i.sub], opts.keys ? { ...opts, byKey: byKey === true } : opts), 0); };
      row.onmouseenter = row.__enter = () => { if (!narrow()) open(); }; row.onclick = () => (narrow() ? swap() : open()); row.__open = () => (narrow() ? swap(true) : open(true));
    } else { row.onmouseenter = row.__enter = closeDeeper; row.onclick = () => {
        picked = true;
        if (i.ux) menuHooks.forEach(f => { try { f('pick', e, i.ux); } catch { } }); // telemetria: qual item (rótulo fixo, ex.: 'desenhar')
        if (!cbx) { if (i.keepFloat) layer().querySelectorAll('.menu:not(.leaving)').forEach(e => leave(e, 120)); else closeFloating(); i.fn?.(); return; } // keepFloat: fecha só o menu (o painel de onde ele saiu continua)
        i.checked = !i.checked; i.fn?.(); row.setAttribute('aria-checked', String(i.checked)); cbx.classList.toggle('on', i.checked); cbx.replaceChildren(...(i.checked ? [icon('check', 16)] : [])); // caixa de seleção: o menu fica aberto
      }; }
    return row;
  }));
    if (opts.keys) menuKeys(el, depth, from);
    return el;
  };
  // menu com teclado (opts.keys). Item apagado recebe o foco (o leitor de tela anuncia), mas o Enter nele não faz nada
  const menuKeys = (el, depth, from) => {
    for (const r of el.children) r.onmouseenter = null; // aqui o destaque e o submenu seguem o foco (mousemove abaixo)
    el.onmousemove = (ev) => {
      const k = ev.clientX + ',' + ev.clientY; if (k === pt) return; const first = pt === null; pt = k; if (first) return;
      const r = ev.target.closest('.it'); if (!r || r === document.activeElement) return;
      el.classList.add('bymouse'); r.focus({ preventScroll: true }); r.__enter?.(); // .bymouse: sem o contorno de foco do teclado
    };
    el.onkeydown = (ev) => {
      if (ev.ctrlKey || ev.altKey || ev.metaKey) return; el.classList.remove('bymouse');
      const its = [...el.querySelectorAll('.it')], n = its.indexOf(document.activeElement), cur = its[n], to = (x) => { if (cur?.getAttribute('aria-expanded') === 'true') cur.__close(); its.at(x % its.length)?.focus(); };
      if (ev.key === 'ArrowDown') to(n + 1); else if (ev.key === 'ArrowUp') to(n < 0 ? -1 : n - 1); else if (ev.key === 'Home') to(0); else if (ev.key === 'End') to(-1);
      else if (ev.key === 'ArrowRight') cur?.__open?.();
      else if (ev.key === 'ArrowLeft') { if (from) { from.focus(); from.__close(); } }
      else if (ev.key === 'Enter' || ev.key === ' ') { if (!cur || cur.getAttribute('aria-disabled')) { /* apagado */ } else if (cur.__open) cur.__open(); else { if (cur.getAttribute('role') === 'menuitem') refocus(); cur.click(); } }
      else if (ev.key === 'Escape') return refocus(); // quem fecha é o ouvinte do Esc lá em cima
      else if (ev.key === 'Tab') { refocus(); closeFloating(); }
      else return;
      ev.preventDefault(); ev.stopPropagation();
    };
    el.oncontextmenu = (ev) => ev.preventDefault();
  };
  const root = build(items, 0);
  if (opts.cls) root.classList.add(...opts.cls.split(' ')); // opts.cls: visual próprio (ex.: 'gmenu', o menu do servidor)
  if (opts.width) root.style.width = Math.round(opts.width) + 'px'; // opts.width: mesma largura de quem abriu
  // menu aberto de dentro de um painel que fica acima da camada dos menus (soundboard, busca rápida de sons, .dsub): o menu
  // vai para cima dele. Antes ficava atrás do painel e só aparecia o pedaço que sobrava para fora, embaixo
  const host = e.target?.closest?.('.popout'), hz = host ? parseInt(getComputedStyle(host).zIndex, 10) || 0 : 0;
  if (hz >= 95) root.style.zIndex = String(hz + 1);
  place(root, e.clientX, e.clientY, { flip: !!opts.flip });
  if (sheetMode()) asSheet(root, () => { root.__unBack?.(); leave(root, 120); }); // celular: folha inferior (sheet.js)
  if (opts.keys) (opts.byKey ? firstIt(root) : root).focus({ preventScroll: true });
  if (menuHooks.length) { menuHooks.forEach(f => { try { f('open', e); } catch { } }); whenGone(root, () => { if (!picked) menuHooks.forEach(f => { try { f('abandoned', e); } catch { } }); }); }
  return root; // quem abriu pode saber quando o menu fechou (ex.: a seta do nome do servidor, side.js)
}
export function popout(anchor, node, side = 'right') {
  closeFloating();
  const r = anchor.getBoundingClientRect(), el = h('div.popout', node);
  layer().append(el); const w = { width: el.offsetWidth, height: el.offsetHeight }; // tamanho de layout (a animação de entrada começa encolhida)
  const x = side === 'left' ? r.left - w.width - 8 : r.right + 8;
  el.style.left = Math.max(8, Math.min(x, innerWidth - w.width - 8)) + 'px';
  el.style.top = Math.max(8, Math.min(r.top, innerHeight - w.height - 8)) + 'px';
  originFrom(el, anchor); // cresce a partir do botão que abriu
  if (sheetMode()) asSheet(el, () => { el.__unBack?.(); leave(el, 160); }); // celular: folha inferior (sheet.js)
  return el;
}
// Emojis do painel em blocos de 5 linhas com content-visibility: só o que aparece é diagramado e desenhado. Antes,
// abrir montava e media o painel inteiro de uma vez: 144 ms de layout + 118 ms desenhando as letras coloridas no 1º
// clique (INP 280–330 ms no trace). EMOJI_COLS: 336 px úteis ÷ 40 px por emoji.
// Seletor grande (aba Emoji, big): grade de 9 colunas de 48 px no computador e 7 no celular (features.css); blocos de 63
// emojis (múltiplo de 9 e de 7), senão um bloco terminaria no meio da linha e a grade sairia desalinhada.
const EMOJI_COLS = 8, EMOJI_CHUNK = EMOJI_COLS * 5, BIG = { cols: 9, per: 63, row: 48 };
function emojiChunks(nodes, big) {
  const out = [], per = big ? BIG.per : EMOJI_CHUNK, cols = big ? BIG.cols : EMOJI_COLS, row = big ? BIG.row : 40;
  for (let i = 0; i < nodes.length; i += per) {
    const part = nodes.slice(i, i + per);
    out.push(h('div.emoji-chunk', { style: { containIntrinsicSize: `auto ${Math.ceil(part.length / cols) * row}px` } }, ...part));
  }
  return out;
}
// favoritos (clique direito no emoji) e usados recentemente: ficam na conta (S.prefs) e sincronizam entre aparelhos.
// Emoji do servidor é guardado como <:nome:id>; o que não está mais disponível some da lista sem apagar o favorito.
const emojiFavs = () => (Array.isArray(S.prefs.emojiFavs) ? S.prefs.emojiFavs : []);
const emojiRecent = () => (Array.isArray(S.prefs.emojiRecent) ? S.prefs.emojiRecent : []);
function noteEmojiUse(code) { S.prefs.emojiRecent = [code, ...emojiRecent().filter(x => x !== code)].slice(0, 24); savePrefs(); }
function toggleEmojiFav(code) {
  const on = emojiFavs().includes(code);
  S.prefs.emojiFavs = on ? emojiFavs().filter(x => x !== code) : [code, ...emojiFavs()].slice(0, 60); savePrefs();
  toast(on ? 'Emoji tirado dos favoritos' : 'Emoji nos favoritos');
}
function emojiParts(onPick, opts) {
  const grid = h('div.emoji-grid'), q = h('input', { placeholder: 'Pesquisar emoji ou categoria' }), big = !!opts.big;
  const customs = () => (opts.noCustom ? [] : allEmojis()), chunks = (nodes) => emojiChunks(nodes, big);
  const pick = (code, e) => { noteEmojiUse(code); onPick(code, e); closeFloating(); };
  // um emoji (unicode ou <:nome:id>) como botão: clique escolhe, clique direito favorita
  const cell = (code) => {
    const m = /^<:(\w+):(\d+)>$/.exec(code), ce = m && customs().find(e => e.id === m[2]);
    if (m && !ce) return null;
    const fav = emojiFavs().includes(code), tip = (ce ? ':' + ce.name + ':' : code) + (fav ? ' · ★ favorito' : '') + ' — clique direito: ' + (fav ? 'tirar dos favoritos' : 'favoritar');
    return h('span' + (fav ? '.efav' : ''), { title: tip, ...(ce ? { 'data-eid': ce.id } : {}), onclick: () => pick(code, ce || undefined), oncontextmenu: (ev) => { ev.preventDefault(); toggleEmojiFav(code); draw(); } },
      ce ? h('img', { src: ce.url, loading: 'lazy', decoding: 'async', style: { width: big ? '40px' : '32px', height: big ? '40px' : '32px', objectFit: 'contain' } }) : code);
  };
  // seções: favoritos, recentes, cada servidor com emojis e as categorias padrão. A busca olha os emojis de todos os
  // servidores (pelo nome) e as categorias padrão (pelo nome da categoria)
  const gIcon = (g) => g.icon ? h('img.emo-gi', { src: g.icon, alt: '', loading: 'lazy' }) : h('i.emo-gi', initials(g.name));
  const sections = (f) => {
    const out = [];
    if (!f) {
      const favs = emojiFavs().map(cell).filter(Boolean), rec = emojiRecent().filter(c => !emojiFavs().includes(c)).map(cell).filter(Boolean).slice(0, 16);
      out.push({ key: 'fav', title: 'Favoritos', ic: () => icon('star', 18), nodes: favs, hint: 'Clique com o botão direito num emoji para favoritar' });
      if (rec.length) out.push({ key: 'rec', title: 'Usados recentemente', ic: () => icon('clock', 18), nodes: rec });
    }
    if (!opts.noCustom) for (const g of S.guilds.values()) {
      const list = (g.emojis || []).filter(e => !f || e.name.toLowerCase().includes(f)); if (!list.length) continue;
      out.push({ key: 'g' + g.id, title: g.name, ic: () => gIcon(g), nodes: list.map(e => cell(`<:${e.name}:${e.id}>`)).filter(Boolean) });
    }
    for (const [cat, list] of Object.entries(EMOJIS)) if (!f || cat.toLowerCase().includes(f)) out.push({ key: 'u' + cat, title: cat, ic: () => h('i.emo-ue', list[0]), nodes: list.map(cell) });
    return out;
  };
  // seletor grande (big): coluna à esquerda com um ícone por seção (clique leva até ela; o destaque acompanha a rolagem) e
  // cabeçalhos que recolhem/expandem, como no soundboard. O recolhido fica na conta (S.prefs.emojiClosed); na busca, tudo aberto
  const closed = () => (S.prefs.emojiClosed ||= {});
  const rail = big ? h('div.emo-rail', { role: 'navigation', 'aria-label': 'Seções de emoji' }) : null;
  let cur = '', lock = 0;
  const mark = () => rail?.querySelectorAll('.emo-rb').forEach(b => b.classList.toggle('on', b.dataset.k === cur));
  const spy = () => {
    if (!rail || Date.now() < lock) return;
    const gt = grid.getBoundingClientRect().top; let k = null;
    for (const el of grid.querySelectorAll('.emo-sec')) { if (el.getBoundingClientRect().top - gt <= 8) k = el.dataset.sec; else break; }
    cur = k || grid.querySelector('.emo-sec')?.dataset.sec || ''; mark();
  };
  const secEl = (k) => [...grid.querySelectorAll('.emo-sec')].find(el => el.dataset.sec === k);
  const go = (k) => {
    if (closed()[k] && !q.value) { delete closed()[k]; savePrefs(); draw(); } // recolhida: abre ao ir até ela
    const el = secEl(k); if (!el) return;
    cur = k; lock = Date.now() + 700; mark(); // marca já, mesmo que a grade não role (seção no fim)
    grid.scrollTo({ top: el.getBoundingClientRect().top - grid.getBoundingClientRect().top + grid.scrollTop, behavior: 'smooth' });
  };
  const toggleSec = (k) => { if (closed()[k]) delete closed()[k]; else closed()[k] = true; savePrefs(); draw(); };
  function draw() {
    const f = q.value.toLowerCase(), secs = sections(f), top = grid.scrollTop;
    if (!big) return grid.replaceChildren(...secs.flatMap(s => [h('div.cap', s.title), ...(s.nodes.length ? chunks(s.nodes) : [h('div.emoji-hint', s.hint)])]));
    grid.replaceChildren(...secs.map(s => {
      const shut = !f && !!closed()[s.key];
      return h('div.emo-sec', { 'data-sec': s.key },
        h('button.emo-sec-h', { type: 'button', 'aria-expanded': String(!shut), title: shut ? 'Mostrar' : 'Recolher', onclick: () => toggleSec(s.key) }, s.ic(), h('b', s.title), icon(shut ? 'chevr' : 'chevdown', 16)),
        !shut && (s.nodes.length ? chunks(s.nodes) : h('div.emoji-hint', s.hint)));
    }), ...(secs.length ? [] : [h('div.emoji-hint', 'Nenhum emoji encontrado')]));
    rail.replaceChildren(...secs.map(s => h('button.emo-rb', { type: 'button', title: s.title, 'aria-label': s.title, 'data-k': s.key, onclick: () => go(s.key) }, s.ic())));
    grid.scrollTop = top; spy();
  }
  if (big) grid.addEventListener('scroll', spy, { passive: true });
  q.oninput = () => { grid.scrollTop = 0; draw(); }; draw();
  const body = big ? h('div.emo-main', rail, grid) : grid;
  if (!('addIn' in opts)) return [q, body];
  // "Adicionar Emoji" ao lado da busca (aba Emoji do seletor grande): o mesmo envio das configurações do servidor
  // (serversettings.js). No servidor que a pessoa gerencia, vai direto para ele; em DM ou num servidor sem permissão, ela
  // escolhe entre os servidores que gerencia (com um só, vai direto). Sem nenhum, o botão não aparece. O emoji novo
  // entra na grade na hora, sem recarregar.
  const mine = [...S.guilds.values()].filter(g => can(g.id, PERM.MANAGE_GUILD));
  if (!mine.length) return [q, body];
  const addTo = async (gid) => {
    const { addCustomEmoji } = await import('./serversettings.js');
    const em = await addCustomEmoji(gid, grid.closest('.emoji-picker'));
    if (!em || !grid.isConnected) return;
    q.value = ''; if (closed()['g' + gid]) { delete closed()['g' + gid]; savePrefs(); } draw(); // seção recolhida: abre para mostrar o novo
    grid.querySelector(`[data-eid="${em.id}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  const add = h('button.btn.grey.sm.emo-add', { type: 'button', title: 'Enviar um emoji personalizado para um servidor', onclick: (e) => {
    const here = mine.find(g => g.id === opts.addIn) || (mine.length === 1 && mine[0]);
    if (here) return addTo(here.id);
    menu(e, mine.map(g => ({ label: 'Adicionar em ' + g.name, fn: () => addTo(g.id) })), { keepFloat: true });
  } }, 'Adicionar Emoji');
  return [h('div.emo-head', q, add), body];
}
// aba "Emoji" do seletor de expressões do campo de mensagem (exprpicker.js): emojis maiores e o "Adicionar Emoji"
export const emojiPanel = (onPick, opts = {}) => h('div.xp-body.xp-emoji', ...emojiParts(onPick, { big: true, addIn: null, ...opts }));
// painel solto (reações, status, soundboard)
export function emojiPicker(anchor, onPick, opts = {}) {
  closeFloating();
  const el = h('div.emoji-picker', ...emojiParts(onPick, opts)), r = anchor.getBoundingClientRect();
  place(el, r.right - 352, r.top - 348); if (parseFloat(el.style.top) < 8) el.style.top = (r.bottom + 8) + 'px';
}
// Com a aba parada, diagrama os emojis do painel escondido, aos poucos: a 1ª busca da fonte colorida de cada emoji
// (cara no Windows) sai do clique que abre o painel. Uma vez por sessão; sem efeito na tela.
// Trace real (2026-11-11): 24 emojis por vez custavam 15–30 ms de layout cada e os 10 lotes caíam logo na abertura do app
// (~150 ms entre 0,3 e 0,5 s, com a thread principal 70% ocupada). Agora começa 4 s depois de chamado, lotes de 6 e só
// quando o navegador dá uma folga de pelo menos 12 ms (senão espera a próxima); sem prazo, para não furar a fila.
let emojiWarm = false;
export function warmEmojis() {
  if (emojiWarm) return; emojiWarm = true;
  const idle = window.requestIdleCallback ? (f) => requestIdleCallback(f) : (f) => setTimeout(() => f({ timeRemaining: () => 50 }), 300);
  const all = Object.values(EMOJIS).flat(); let i = 0;
  const box = h('div.emoji-grid', { 'aria-hidden': 'true', style: { position: 'fixed', left: '0', top: '0', width: '336px', visibility: 'hidden', pointerEvents: 'none', contain: 'layout style size', height: '0', overflow: 'hidden' } });
  const step = (dl) => {
    if (i >= all.length) return box.remove();
    if (document.hidden) return setTimeout(() => idle(step), 2000); // aba escondida: a fonte não muda, espera voltar
    while (i < all.length && dl.timeRemaining() > 12) {
      box.replaceChildren(...all.slice(i, i += 6).map(e => h('span', e)));
      if (!box.isConnected) document.body.append(box);
      void box.firstChild.getBoundingClientRect(); // diagrama agora, nesta folga
    }
    idle(step);
  };
  setTimeout(() => idle(step), 4000);
}
export const lightbox = (src, opts) => openViewer(src, opts);

// ---------- modo foco / não perturbe ----------
// Modo foco: só mensagens diretas (e chamadas para você) tocam som e mostram aviso; servidores continuam contando como
// não lidas, em silêncio. Independe do status: dá para ficar Online (os amigos veem verde e mandam mensagem) e em foco.
// S.prefs.focusUntil: true = até desligar, número = até esse horário (ms). Não perturbe silencia tudo.
export const focusOn = () => { const f = S.prefs.focusUntil; return f === true || (typeof f === 'number' && f > Date.now()); };
// kind: 'dm' (mensagem direta, chamada, pedido de amizade) | 'server' (canais, procura de grupo, convites de servidor)
// horário de silêncio (public/quiet.js): servidores calados; DMs também, se a pessoa escolheu
export const alertAllowed = (kind) => S.me?.status !== 'dnd' && !(kind === 'server' && (focusOn() || quietNow(S.prefs))) && !(kind === 'dm' && S.prefs.quiet?.dms === false && quietNow(S.prefs));
// mesmo valor de antes (clicou na opção que já estava): nada muda, então nada é salvo nem redesenhado (a lateral piscava)
export function setFocus(until) { if ((until || undefined) === S.prefs.focusUntil) return; if (until) S.prefs.focusUntil = until; else delete S.prefs.focusUntil; savePrefs(); document.dispatchEvent(new Event('focus-mode')); }
// ---------- som / notificação ----------
let actx;
export function beep() {
  if (!S.prefs.sounds || S.prefs.soundsMuted) return;
  const vol = (S.prefs.soundVolume ?? 80) / 100 * (S.prefs.notifVolume ?? 100) / 100; if (vol <= 0) return;
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)(); actx.resume?.();
    const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = 880; o.type = 'sine'; g.gain.setValueAtTime(.12 * vol, actx.currentTime); g.gain.exponentialRampToValueAtTime(.001, actx.currentTime + .25);
    o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + .25);
    clearTimeout(actx._nap); actx._nap = setTimeout(() => { if (actx.state !== 'closed') actx.suspend().catch(() => { }); }, 3000); // dorme sem som tocando
  } catch { }
}
// ---------- aparelhos da conta (sincronização entre PC e celular) ----------
// `S.devices`: as OUTRAS conexões da conta em uso agora (vem do servidor, evento DEVICES). Com outro aparelho em uso e
// este parado, as notificações e sons daqui ficam em silêncio (as não lidas continuam contando) — quem está lendo no PC
// não leva o celular vibrando junto. Desliga em Notificações → "Silenciar quando estiver em outro aparelho".
export const elsewhere = () => (S.devices || []).some(d => d.tab !== tabId);
export const quietHere = () => S.prefs.quietElsewhere !== false && elsewhere() && !(document.hasFocus() && !document.hidden);
// notificações abertas por conversa: lida em qualquer aparelho (READ_STATE), as daqui fecham na hora
const openNotifs = new Map(); // tag (id do canal) -> Set<Notification>
// Android (Chrome): a página não pode criar o aviso direto (new Notification dá TypeError, "Illegal constructor"). Vai pelo
// service worker (sw.js); tocar no aviso abre o app e o sw.js devolve o id, para a página fazer o que o aviso pede
const swClicks = new Map(); // id -> onclick dos avisos mostrados pelo service worker
let swSeq = 0;
navigator.serviceWorker?.addEventListener?.('message', (e) => {
  if (e.data?.type === 'lc-open') { const u = new URL(e.data.url, location.origin); if (u.origin === location.origin && u.hash) location.hash = u.hash; return; } // aviso do Web Push (sw.js)
  if (e.data?.type !== 'lc-notif-click') return;
  const f = swClicks.get(e.data.id); swClicks.delete(e.data.id); window.focus(); f?.();
});
export function notify(title, body, onclick, tag) {
  if (!S.prefs.desktopNotif || !('Notification' in window) || Notification.permission !== 'granted') return;
  if (quietHere()) return;
  // silent: o som do aviso é o do app (com o volume das notificações), não o do sistema por cima
  const opts = { body: plainTs(body).slice(0, 140), silent: true, ...(tag ? { tag: 'lc-' + tag } : {}) };
  let n;
  try { n = new Notification(title, opts); } catch {
    const id = ++swSeq;
    if (onclick) { swClicks.set(id, onclick); if (swClicks.size > 50) swClicks.delete(swClicks.keys().next().value); }
    navigator.serviceWorker?.ready?.then(r => r.showNotification(title, { ...opts, data: { lcId: id } })).catch(() => { });
    return null;
  }
  n.onclick = () => { window.focus(); onclick?.(); n.close(); };
  if (tag) { const set = openNotifs.get(tag) || openNotifs.set(tag, new Set()).get(tag); set.add(n); n.onclose = () => { set.delete(n); if (!set.size) openNotifs.delete(tag); }; }
  return n;
}
export function closeNotifs(tag) {
  for (const n of openNotifs.get(tag) || []) { try { n.close(); } catch { } }
  openNotifs.delete(tag);
  navigator.serviceWorker?.getRegistration?.().then(r => r?.getNotifications?.({ tag: 'lc-' + tag })).then(l => l?.forEach(n => n.close())).catch(() => { });
}
export { h, icon };

// "Fantasma" de popup no app desktop: em alguns PCs (placa de vídeo/driver), quando um popup, menu ou janela flutuante
// fecha, o Windows só atualiza o pedaço que o Chromium disse que mudou e a sombra arredondada do popup fica desenhada
// até um Alt+Tab ou passar o mouse por cima. Ao fechar qualquer coisa flutuante, cobre a janela por 2 quadros com uma
// camada quase transparente (imperceptível): a tela inteira é redesenhada e o resto do popup some.
if (window.lcDesktop) {
  let pending = false;
  const repaint = () => {
    if (pending) return; pending = true;
    requestAnimationFrame(() => {
      const v = document.createElement('div'); v.className = 'lc-repaint'; document.body.append(v);
      requestAnimationFrame(() => requestAnimationFrame(() => { v.remove(); pending = false; }));
    });
  };
  const watch = (el) => el && new MutationObserver((ms) => { if (ms.some(m => [...m.removedNodes].some(n => n.nodeType === 1 && n.className !== 'lc-repaint'))) repaint(); }).observe(el, { childList: true });
  const start = () => { watch(document.getElementById('layer')); watch(document.body); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
}
