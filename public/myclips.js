// Página "Seus clipes" (tela cheia): os clipes guardados só neste aparelho, por jogo (ou por quem transmitia). Abre pela barra
// da esquerda, pelo + do campo de mensagem → "Compartilhar um clipe" (já com o canal escolhido), pelo menu do clipe e pelas
// Configurações → Clipes. Passar o mouse mostra Compartilhar / Editar; o menu ⋯ tem favoritar, baixar, renomear e excluir.
// Nada sobe para o servidor até compartilhar (o clipe entra no chat do canal e na galeria de clipes daquele servidor).
// No app do Windows os vídeos são arquivos em Vídeos\Resenha\<Jogo> (cliplocal.js): o registro vem sem o vídeo (withVideo).
import { h, icon, avatar, whenGone } from './util.js';
import { S, user, desktop, modal, toast, confirmBox, promptBox, menu, channelById, chCan, CH, CH_KINDS } from './state.js';
import { chName } from './chnames.js';
import { listLocalClips, getLocalClip, addLocalClip, updateLocalClip, deleteLocalClip, onLocalClips, clipFlags, setClipFlag, clipVideo, missingClips, clipsMove, moveClips } from './cliplocal.js';
import { clipFiles } from './clipfolder.js';
import { openTrimmer } from './cliptrim.js';
import { postClip, clipSecs, lenLabel } from './clips.js';
import { clipEstimate } from './videolight.js';
import { finalClip, viewBlob, gainsOf, createMixPlayer } from './clipmix.js';
import { maxUpload, canCompress } from './upload.js';
import { gameIcon, gameTitle } from './activityjogo.js';
import { backCloses } from './backclose.js';
import { openSettings } from './nav.js';
import { hotkey, comboLabel } from './ui.js';
import { touchOnly } from './phone.js';

const ago = (t) => { const s = (Date.now() - t) / 1000; if (s < 60) return 'agora'; if (s < 3600) return `há ${Math.floor(s / 60)} min`; if (s < 86400) return `há ${Math.floor(s / 3600)} h`; const d = Math.floor(s / 86400); return d < 30 ? `há ${d} d` : new Date(t).toLocaleDateString('pt-BR'); };
export const mb = (n) => (n >= 1073741824 ? (n / 1073741824).toFixed(1).replace('.', ',') + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const dur = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const fileName = (c) => (c.title || 'clipe').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) + '.webm';

// o clipe com o vídeo na mão, ou null (avisando) se o arquivo saiu da pasta
async function withVideo(c) {
  const blob = c && await clipVideo(c).catch((e) => { console.warn('clipes: não leu o vídeo', e); return null; }); if (blob) return { ...c, blob };
  toast(c?.file ? 'O arquivo deste clipe não está mais na pasta Vídeos\\Resenha' : 'Esse clipe não existe mais neste aparelho', true); return null;
}
const openFolder = async (c) => { if (!await clipFiles().show(c?.file?.id)) toast('O Windows não abriu a pasta Vídeos\\Resenha', true); };
export async function download(c) {
  c = await withVideo(c); if (!c) return;
  let blob; try { blob = await finalClip(c.blob, c.mix); } catch (e) { return toast('Não deu para baixar: ' + e.message, true); }
  const url = URL.createObjectURL(blob), a = h('a', { href: url, download: fileName(c) });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
// compartilhar = subir o vídeo e postar no canal (entra também na galeria do servidor, se for um servidor)
async function share(c, ch, quality) {
  const { blob, secs, title } = c;
  const ok = await postClip(blob, { quality, channelId: ch.id, secs, streamerId: c.streamerId, hasAudio: c.hasAudio !== false, title, who: c.who, quiet: true, mix: c.mix });
  if (ok) {
    toast(ch.guild_id ? `Clipe "${title}" enviado para #${chName(ch)} e para a galeria de clipes do servidor` : `Clipe "${title}" compartilhado`);
    const cur = await getLocalClip(c.id).catch(() => null); // marca no aparelho para onde ele já foi
    if (cur) updateLocalClip(c.id, { sent: [...(cur.sent || []).filter(x => x.channelId !== ch.id), { channelId: ch.id, guildId: ch.guild_id || null, at: Date.now() }] }).catch(() => { });
  }
  return ok;
}

// "Mais leve" (padrão: compactado neste aparelho antes de subir) ou "Original". Clipe que já é leve vai como está, sem pergunta
function qualityBox(blob, secs) {
  let value = 'light'; const el = h('div.qpick', h('small.mut', 'Calculando o tamanho…'));
  const opt = (v, name, sub, off) => h('label.qp-o' + (off ? '.off' : ''), h('input', { type: 'radio', name: 'clipq', value: v, checked: value === v, disabled: !!off, onchange: () => { value = v; } }), h('span', h('b', name), h('small', sub)));
  maxUpload().then(async (max) => {
    const est = await clipEstimate(blob, secs, max).catch(() => null), over = blob.size > max, lim = `passa do limite do servidor (${mb(max)})`;
    if (!est) { value = 'original'; return el.replaceChildren(h('small.mut', over ? `Este clipe (${mb(blob.size)}) ${lim}. Corte um trecho em Editar.` : canCompress() ? `Este clipe já é leve (${mb(blob.size)}): vai como está.` : `Este aparelho não compacta vídeo: vai o original (${mb(blob.size)}).`)); }
    el.replaceChildren(opt('light', 'Mais leve', `Recomendado · cerca de ${mb(est)}`), opt('original', 'Original', over ? `${mb(blob.size)} · ${lim}` : mb(blob.size), over));
  });
  return { el, get value() { return value; } };
}
// canal já escolhido (+ → Compartilhar um clipe): só confirma a qualidade. Devolve 'light', 'original' ou null (desistiu)
function confirmSend({ blob, secs, title }, ch) {
  return new Promise((done) => {
    const box = qualityBox(blob, secs); let r = null;
    const m = modal(ch.guild_id ? `Compartilhar em #${chName(ch)}` : 'Compartilhar nesta conversa', `"${title}". O clipe guardado neste aparelho não muda.`, box.el,
      [{ label: 'Cancelar', cls: 'link' }, { label: 'Compartilhar', cls: 'hero', fn: () => { r = box.value; } }], { width: '440px' });
    whenGone(m.el, () => done(r));
  });
}

// canais de servidor onde dá para enviar um clipe (texto e salas de voz, cujo chat recebe os clipes); a sala onde ele foi
// gravado aparece primeiro
const canPost = (ch) => !!ch?.guild_id && [0, 2].includes(ch.type) && chCan(ch, CH.SEND) && chCan(ch, CH.ATTACH);
// devolve { ch, quality } ou null
function pickServerChannel(c) {
  const { blob, secs, title } = c; return new Promise((done) => {
    let picked = null; const box = qualityBox(blob, secs);
    const q = h('input', { type: 'search', placeholder: 'Buscar canal ou servidor', 'aria-label': 'Buscar canal ou servidor', oninput: () => draw() });
    const list = h('div.share-list');
    const origin = c.channelId && channelById(c.channelId);
    const rows = [...S.guilds.values()].flatMap(g => (g.channels || []).filter(canPost).map(ch => ({ ch, label: (ch.type === 2 ? '' : '#') + chName(ch), sub: g.name })));
    if (canPost(origin)) { const i = rows.findIndex(r => r.ch.id === origin.id); if (i > 0) rows.unshift(...rows.splice(i, 1)); }
    const sentTo = new Set((c.sent || []).map(x => x.channelId));
    const draw = () => {
      const t = q.value.trim().toLowerCase();
      const vis = rows.filter(r => !t || (r.label + ' ' + r.sub).toLowerCase().includes(t)).slice(0, 80);
      list.replaceChildren(...vis.map(r => h('div.share-row', h('span.share-ic', icon(CH_KINDS[r.ch.type]?.[0] || 'hash', 18)),
        h('div.share-txt', h('b', r.label), h('small', [r.sub, origin?.id === r.ch.id && 'onde foi gravado', sentTo.has(r.ch.id) && 'já enviado aqui'].filter(Boolean).join(' · '))),
        h('button.btn', { type: 'button', onclick: () => { picked = { ch: r.ch, quality: box.value }; m.close(); } }, 'Enviar'))),
        !vis.length && h('div.dm-empty', rows.length ? 'Nada encontrado' : 'Você não pode enviar arquivos em nenhum canal de servidor'));
    };
    const m = modal('Compartilhar clipe', `"${title}" vai para o chat do canal escolhido e para a galeria de clipes do servidor. O clipe guardado neste aparelho não muda.`,
      h('div.share-box', box.el, h('label.f', q), list), [{ label: 'Cancelar', cls: 'link' }], { width: '480px' });
    whenGone(m.el, () => done(picked));
    draw(); setTimeout(() => q.focus());
  });
}
// "Enviar ao servidor": escolhe o canal e sobe o clipe (c.blob já na mão: o resultado do editor)
export async function sendToServer(c) {
  if (!c.blob && !(c = await withVideo(c))) return false;
  const to = await pickServerChannel(c); if (!to) return false;
  return share(c, to.ch, to.quality);
}
// editor: corta o trecho, muda o volume de cada faixa e troca o título; ✓ salva no aparelho (no lugar do clipe ou, cortando,
// como uma cópia, o que a pessoa escolher) e, com um canal, dá para já compartilhar. Devolve o clipe que ficou
export async function editClip(id, ch, after) {
  const c = await withVideo(await getLocalClip(id)); if (!c) return;
  const saveLocal = async ({ blob, secs, title, whole, mix, copy }) => {
    if (copy) {
      const { id: _, created: _c, file: _f, old: _o, rev: _r, sent: _s, auto: _a, ...rest } = c, t = title && title !== c.title ? title : `${c.title.slice(0, 92)} (corte)`;
      const nid = await addLocalClip({ ...rest, blob, secs, mix, title: t }); toast('Corte salvo como um clipe novo. O original continua como estava'); after?.();
      return { ...rest, id: nid, blob, secs, mix, title: t };
    }
    await updateLocalClip(id, { ...(whole ? {} : { blob, secs, thumb: null }), mix, title: title || c.title });
    if (!whole) import('./cliplocal.js').then(m => m.makeThumb(blob)).then(t => t && updateLocalClip(id, { thumb: t }));
    toast('Clipe salvo neste aparelho'); after?.(); return { ...c, blob, secs, mix, title: title || c.title };
  };
  openTrimmer(new Uint8Array(await c.blob.arrayBuffer()), { heading: 'Editar clipe', title: c.title, mix: c.mix, mine: c.streamerId === S.me.id, copy: true,
    ...(ch ? { action: 'Compartilhar clipe', secondary: { label: 'Salvar', fn: saveLocal },
      onSave: async (r) => { const n = await saveLocal(r), q = await confirmSend(n, ch); if (q) { after?.('shared'); share(n, ch, q); } } }
      : { action: 'Salvar', onSave: saveLocal,
        secondary: { label: 'Salvar e enviar ao servidor', fn: async (r) => { sendToServer(await saveLocal(r)); } } }) });
}

// assistir: o vídeo do aparelho numa janela, com Editar e Compartilhar. Abrir tira o selo NOVO
async function playClip(id, { onShare, onEdit, label }) {
  const c = await withVideo(await getLocalClip(id).catch(() => null)); if (!c) return;
  setClipFlag(id, { n: 0 });
  const raw = new Uint8Array(await c.blob.arrayBuffer()), vols = gainsOf(c.mix), url = URL.createObjectURL(viewBlob(raw)), v = h('video.mc-video', { src: url, controls: true, autoplay: !vols, playsInline: true });
  const mp = vols && createMixPlayer(v, raw, c.mix); mp?.ready.then(() => { if (v.isConnected) v.play().catch(() => { }); });
  v.onerror = () => { if (v.isConnected && v.getAttribute('src')) toast('Não consegui abrir o vídeo deste clipe', true); };
  const m = modal(c.title, [c.who && `de ${c.who}`, ago(c.created), mb(c.size || 0)].filter(Boolean).join(' · '), v,
    [{ label: 'Fechar', cls: 'link' }, { label: 'Editar', cls: 'grey', fn: () => { onEdit(c); } }, { label, cls: 'hero', fn: () => { onShare(c); } }], { width: '900px' });
  whenGone(m.el, () => { mp?.stop(); v.pause(); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); });
}

const RECENT = 3, PER_GAME = 8; // destaque do topo; cartões por jogo no início (o resto em "Ver todos")
const groupOf = (c) => (c.game ? { key: 'g:' + gameTitle({ game: { title: c.game } }), name: gameTitle({ game: { title: c.game } }), game: c.game }
  : c.who ? { key: 'p:' + c.who, name: `Transmissão de ${c.who}`, uid: c.streamerId } : { key: 'o', name: 'Outros' });
const groupIcon = (g, size) => (g.game ? gameIcon({ game: { title: g.game } }, size) : g.uid && S.users.has(g.uid) ? avatar(user(g.uid), size, { status: false }) : icon('screen', Math.round(size * .8)));
const count = (n) => `${n} ${n === 1 ? 'clipe' : 'clipes'}`;

// ch: canal/conversa onde "Compartilhar" posta (sem ele, "Compartilhar" pergunta o canal)
export function openMyClips({ ch } = {}) {
  document.getElementById('settings')?._close?.(); // aberta pelas Configurações: entra no lugar delas
  document.getElementById('clipspage')?._close?.('swap');
  let clips = [], flags = {}, view = 'home', loaded = false, lost = new Set(); // lost: clipes sem o arquivo na pasta
  const folder = !!clipFiles(), here = folder ? 'do seu PC' : 'deste aparelho';
  const where = ch ? (ch.guild_id ? '#' + chName(ch) : 'esta conversa') : null;
  const q = h('input.mc-q', { type: 'search', placeholder: 'Buscar por título, jogo ou pessoa', 'aria-label': 'Buscar clipe', oninput: () => draw() });
  const sum = h('span'), note = h('div.cp-note', { hidden: true, role: 'status' }), nav = h('nav.cp-nav', { 'aria-label': 'Clipes' }), body = h('div.myclips');
  const root = h('div#clipspage' + (ch ? '.pick' : ''), { role: 'dialog', 'aria-label': 'Seus clipes' }, nav,
    h('div.cp-main',
      h('header.cp-head', h('div.cp-ht', h('h1', 'Seus clipes'), h('p', folder ? 'Ficam no seu PC, em Vídeos\\Resenha.' : desktop ? 'Ficam no seu PC.' : 'Ficam neste aparelho.', ' Só sobem quando você compartilhar', sum)),
        folder && h('button.btn.grey.cp-folder', { type: 'button', title: 'Abrir a pasta Vídeos\\Resenha', onclick: () => openFolder() }, icon('folder', 16), 'Abrir pasta'), q),
      note,
      ch && h('div.cp-to', icon('send', 16), h('span', 'Escolha um clipe para enviar em ', h('b', where), '.')),
      body),
    h('button.close', { type: 'button', title: 'Fechar (Esc)', 'aria-label': 'Fechar', onclick: () => close() }, icon('x', 20), h('small', 'ESC')));

  // miniaturas: a mesma URL enquanto o clipe não muda (trocar a cada redesenho fazia a imagem piscar)
  const urls = new Map();
  const thumbUrl = (c) => { if (!c.thumb) return null; const k = c.id + ':' + c.thumb.size; if (!urls.has(k)) urls.set(k, URL.createObjectURL(c.thumb)); return urls.get(k); };
  const freeUrls = (keep) => { for (const [k, u] of urls) if (!keep?.has(k)) { URL.revokeObjectURL(u); urls.delete(k); } };

  // o envio segue no cartão do canto (sendbox.js). Com o canal já escolhido a página fecha; sem ele, pergunta o canal
  const doShare = async (c) => {
    setClipFlag(c.id, { n: 0 }); if (!ch) return sendToServer(c);
    c = await withVideo(c); if (!c) return;
    const q = await confirmSend(c, ch); if (q) { close(); share(c, ch, q); }
  };
  const doEdit = (c) => { setClipFlag(c.id, { n: 0 }); editClip(c.id, ch, (r) => { if (r === 'shared' && ch) close(); }); };
  const shareLabel = ch ? `Compartilhar em ${where}` : 'Compartilhar';
  const play = (c) => playClip(c.id, { onShare: (x) => doShare(x), onEdit: doEdit, label: shareLabel });
  const unlist = async (c) => { try { await deleteLocalClip(c.id); toast('Clipe tirado da lista'); } catch (e) { toast('Não deu para tirar da lista: ' + e.message, true); } };
  const more = (e, c) => { e.stopPropagation(); const fav = !!flags[c.id]?.f; if (lost.has(c.id)) return menu(e, [
    { label: 'Abrir pasta', icon: 'folder', fn: () => openFolder() }, { label: 'Tirar da lista', icon: 'trash', danger: true, fn: () => unlist(c) }]);
  menu(e, [
    { label: 'Assistir', icon: 'play', fn: () => play(c) },
    { label: shareLabel + (ch ? '' : '…'), icon: 'send', hint: ch ? null : 'Escolha um canal de servidor', fn: () => doShare(c) },
    { label: 'Editar', icon: 'edit', fn: () => doEdit(c) },
    ch && { label: 'Enviar ao servidor…', icon: 'upload', hint: 'Chat de um canal e galeria de clipes', fn: () => sendToServer(c) },
    { label: fav ? 'Tirar dos favoritos' : 'Favoritar', icon: 'star', fn: () => setClipFlag(c.id, { f: fav ? 0 : 1 }) },
    { label: 'Renomear', icon: 'edit', fn: async () => { const t = await promptBox('Renomear clipe', 'Título', c.title, 'Salvar'); if (t) await updateLocalClip(c.id, { title: t.slice(0, 100) }); } },
    folder && c.file && { label: 'Mostrar na pasta', icon: 'folder', hint: c.stems ? 'Esse arquivo leva as 3 faixas separadas, no volume em que foram gravadas' : null, fn: () => openFolder(c) },
    (!folder || !c.file || c.stems) && { label: 'Baixar', icon: 'clipdl', hint: folder && c.stems ? 'Para mandar fora daqui: um som só, no volume que você escolheu' : null, fn: () => download(c) },
    '-',
    { label: 'Excluir', icon: 'trash', danger: true, fn: async () => { if (await confirmBox('Excluir clipe', c.file ? `"${c.title}" sai da lista e o arquivo vai para a Lixeira do Windows.` : `"${c.title}" será apagado ${here}. Depois de excluído, não dá para recuperar.`, 'Excluir')) { try { await deleteLocalClip(c.id); toast('Clipe excluído'); } catch (e) { toast('O clipe não foi excluído: ' + e.message, true); } } } }].filter(Boolean)); };

  const card = (c, big) => {
    const th = thumbUrl(c), fl = flags[c.id] || {}, off = lost.has(c.id);
    return h('div.mc-card' + (big ? '.big' : '') + (off ? '.lost' : ''), { 'data-id': c.id, oncontextmenu: (e) => { e.preventDefault(); more(e, c); } },
      h('div.mc-thumb', th ? h('img', { src: th, alt: '', loading: 'lazy', decoding: 'async' }) : icon('clip', 28),
        fl.n && h('span.mc-new', 'Novo'), fl.f && h('span.mc-fav', { title: 'Favorito' }, icon('star', 14)),
        c.hasAudio === false && h('span.mc-mute', { title: 'Sem áudio' }, icon('volmute', 12)), h('span.mc-dur', dur(c.secs || 0)),
        !off && h('button.mc-open', { type: 'button', title: 'Assistir', 'aria-label': `Assistir ${c.title}`, onclick: () => play(c) }),
        off ? h('div.mc-lost', h('b', 'O arquivo não está mais na pasta'), h('button.btn.grey.sm', { type: 'button', onclick: () => unlist(c) }, 'Tirar da lista')) : h('div.mc-hover',
          h('button.btn.hero.sm', { type: 'button', title: ch ? shareLabel : 'Escolher um canal de servidor: o clipe vai para o chat dele e para a galeria de clipes', onclick: () => doShare(c) }, 'Compartilhar'),
          h('button.btn.grey.sm.mc-edit', { type: 'button', onclick: () => doEdit(c) }, icon('edit', 14), 'Editar'))),
      h('div.mc-info', h('b', { title: c.title }, c.title),
        h('small', c.streamerId && S.users.has(c.streamerId) && avatar(user(c.streamerId), 16, { status: false }), h('span', [c.who, ago(c.created), mb(c.size || 0), c.sent?.length && 'no servidor'].filter(Boolean).join(' · '))),
        h('button.ibtn.mc-more', { type: 'button', title: 'Mais opções', 'aria-label': 'Mais opções', onclick: (e) => more(e, c) }, icon('more', 16))));
  };
  const grid = (l, big) => h('div.mc-grid' + (big ? '.big' : ''), l.map(c => card(c, big)));
  const groupsOf = (list) => { const m = new Map(); for (const c of list) { const g = groupOf(c); if (!m.has(g.key)) m.set(g.key, { ...g, list: [] }); m.get(g.key).list.push(c); } return [...m.values()]; };
  const section = (g, all) => h('section.mc-group', h('div.mc-gh', h('span.mc-gi', groupIcon(g, 32)), h('div', h('h4', g.name), h('small', `${count(g.list.length)} · ${ago(g.list[0].created)}`)),
    !all && g.list.length > PER_GAME && h('button.btn.grey.sm', { type: 'button', onclick: () => go(g.key) }, 'Ver todos')), grid(all ? g.list : g.list.slice(0, PER_GAME)));
  const empty = () => { const key = hotkey('keyClip');
    return h('div.mc-empty', h('span.mc-eic', icon('clip', 36)), h('b', 'Nenhum clipe por aqui ainda'),
      h('ol', h('li', 'Entre numa sala de voz em que alguém esteja transmitindo a tela.'),
        h('li', 'Rolou um lance? ', !touchOnly() && key ? ['Aperte ', h('kbd', comboLabel(key)), ' na hora, ou o'] : 'Toque no', ' botão de clipe no quadro da transmissão.'),
        h('li', `Os últimos ${lenLabel(clipSecs()).replace('s', ' s')} aparecem aqui, para cortar, guardar ou compartilhar.`)),
      S.prefs.clipsOn === false && h('p', 'A gravação de clipes está desligada.'),
      h('button.btn.grey', { type: 'button', onclick: () => openSettings('clips') }, icon('gear', 16), 'Configurações dos clipes')); };

  const go = (v) => { view = v; q.value = ''; draw(); root.querySelector('.cp-main').scrollTop = 0; };
  const drawNav = (groups) => {
    const it = (key, label, ic, cls = '') => h('button.cp-it' + cls + (view === key ? '.active' : ''), { type: 'button', title: label, 'aria-label': label, 'aria-current': view === key ? 'page' : null, onclick: () => go(key) }, ic);
    nav.replaceChildren(it('home', 'Início', icon('home', 22)), it('all', 'Todos os clipes', icon('clip', 22)), it('fav', 'Favoritos', icon('star', 22)),
      groups.length > 0 && h('i.cp-sep'), ...groups.map(g => it(g.key, `${g.name} (${g.list.length})`, groupIcon(g, 28), '.cp-g')));
  };
  function draw() {
    if (!loaded) return;
    const groups = groupsOf(clips);
    if (!['home', 'all', 'fav'].includes(view) && !groups.some(g => g.key === view)) view = 'home'; // o último clipe do jogo saiu
    drawNav(groups);
    sum.textContent = clips.length ? ` · ${count(clips.length)} · ${mb(clips.reduce((n, c) => n + (c.size || 0), 0))}` : '';
    q.hidden = !clips.length;
    if (!clips.length) return body.replaceChildren(empty());
    const t = q.value.trim().toLowerCase(), base = view === 'fav' ? clips.filter(c => flags[c.id]?.f) : groups.find(g => g.key === view)?.list || clips;
    const list = base.filter(c => !t || [c.title, c.game, c.who].some(x => x?.toLowerCase().includes(t)));
    if (!list.length) return body.replaceChildren(h('div.mc-empty', h('b', t ? 'Nada encontrado' : 'Nenhum favorito ainda'), !t && h('p', 'No menu ⋯ de um clipe, escolha Favoritar para ele aparecer aqui.')));
    if (t) return body.replaceChildren(...groupsOf(list).map(g => section(g, true)));
    if (view === 'home') return body.replaceChildren(h('section.mc-recent', h('h3', 'Mais recentes'), grid(list.slice(0, RECENT), true)), ...groups.map(g => section(g)));
    if (view === 'all' || view === 'fav') return body.replaceChildren(h('section.mc-group', h('div.mc-gh', h('div', h('h4', view === 'all' ? 'Todos os clipes' : 'Favoritos'), h('small', count(list.length)))), grid(list)));
    body.replaceChildren(section({ ...groups.find(g => g.key === view), list }, true));
  }
  // andamento da passagem para a pasta, ou por que algum clipe ainda não foi
  const drawNote = () => {
    const m = clipsMove(), n = `${m.left} ${m.left === 1 ? 'clipe' : 'clipes'}`; note.hidden = !folder || !m.left || (!m.busy && !m.err); if (note.hidden) return;
    note.replaceChildren(...(m.busy ? [h('span', `Passando para a pasta Vídeos\\Resenha… Falta${m.left === 1 ? '' : 'm'} ${n}.`)]
      : [h('span', `${m.err.why === 'espaco' ? 'Falta espaço no disco' : 'Não deu para gravar na pasta'}: ${n} ${m.left === 1 ? 'continua guardado' : 'continuam guardados'} no app, sem perder nada.`, m.err.why !== 'espaco' && h('small', m.err.msg)), h('button.btn.grey.sm', { type: 'button', onclick: () => moveClips(true) }, 'Tentar de novo')]));
  };
  const load = async () => {
    const l = await listLocalClips().catch((e) => { console.warn('clipes: não abriu a lista', e); return null; });
    if (!root.isConnected) return;
    if (!l) return body.replaceChildren(h('div.mc-empty', h('b', 'Não consegui abrir os clipes guardados'), h('p', 'Feche e abra o app. Os clipes continuam no aparelho.')));
    if (folder) { lost = await missingClips(l); if (!root.isConnected) return; drawNote(); }
    clips = l; flags = clipFlags(); loaded = true; freeUrls(new Set(l.filter(c => c.thumb).map(c => c.id + ':' + c.thumb.size)));
    // redesenhar com o foco num botão do cartão (favoritar, renomear): o foco volta para o mesmo cartão
    const had = document.activeElement?.closest?.('#clipspage .mc-card')?.dataset.id; draw();
    if (had) body.querySelector(`.mc-card[data-id="${had}"] .mc-more`)?.focus({ preventScroll: true });
  };
  const off = onLocalClips(() => load());
  // a pessoa pode ter apagado ou devolvido um arquivo pelo Explorador: confere ao voltar para o app
  const onFocus = async () => { const now = await missingClips(clips); if (root.isConnected && (now.size !== lost.size || [...now].some(id => !lost.has(id)))) { lost = now; draw(); } };
  if (folder) addEventListener('focus', onFocus);

  // Esc fecha a página, menos quando há algo por cima dela (janela, menu, configurações)
  const esc = (e) => { if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.backdrop:not(.leaving), #settings, #lightbox, .menu, .popout, .emoji-picker')) return; e.preventDefault(); close(); };
  const onNav = () => close('nav'); // trocou de tela (aviso, busca, link): a página sai da frente
  let done = false;
  const tidy = (keep) => { if (done) return; done = true; off(); freeUrls(); document.removeEventListener('keydown', esc); removeEventListener('hashchange', onNav); removeEventListener('focus', onFocus); if (keep !== 'back') unBack(!!keep); };
  function close(how) { tidy(typeof how === 'string' ? how : undefined); root.remove(); }
  root._close = close;
  document.getElementById('layer').append(root);
  document.addEventListener('keydown', esc); addEventListener('hashchange', onNav);
  const unBack = backCloses(() => close('back')); whenGone(root, () => tidy());
  load();
  return { el: root, close };
}
export const openShareClip = (ch) => openMyClips({ ch: typeof ch === 'string' ? channelById(ch) : ch });
