// Galeria de clipes do servidor: todos os clipes salvos nas salas de voz, num só lugar.
// Abas Todos / Meus / Favoritos, busca, prévia que só carrega quando aparece na tela, player com anterior/próximo,
// renomear, favoritar, baixar, ir para a mensagem e apagar. Atualiza em tempo real (CLIP_CREATE/UPDATE/DELETE).
// Comentários no player (lista, caixa de escrever e apagar), com contador no cartão e no player (CLIP_COMMENT_CREATE/DELETE).
import { h, icon, fsVideo, fitVideoModal, whenGone, thumbUrl, skeleton, clipLink, clipVideoLink } from './util.js';
import { openTrimmer } from './cliptrim.js';
import { trackWatch } from './clipwatch.js';
import { postClip } from './clips.js';
import { stagger, pulse } from './motion.js';
import { S, tryApi, toast, menu, modal, confirmBox, promptBox, can, PERM, guild, nameOf } from './state.js';

let ctx = {}; // injetado por app.js: go(gid, cid), jumpTo(mid)
export const initClipsGallery = (c) => { ctx = c; };

const st = { gid: null, filter: 'all', q: '', clips: [], total: 0, more: false, loading: false, root: null, focus: null, focusPages: 0, toTop: false };
// "Ver na galeria" (do player em popup ou do clipe no chat): a galeria abre com aquele clipe à vista e destacado
export function galleryFocus(id) { st.focus = id || null; st.focusPages = 0; }
// saiu da galeria: solta a tela antiga (cartões e vídeos); os clipes carregados ficam para a volta
export function releaseClips() { if (st.root && !st.root.isConnected) { st.root.querySelectorAll('video').forEach(v => { v.pause(); v.removeAttribute('src'); v.load(); }); st.root = null; } }
const ago = (t) => { const s = (Date.now() - t) / 1000; if (s < 60) return 'agora'; if (s < 3600) return `há ${Math.floor(s / 60)} min`; if (s < 86400) return `há ${Math.floor(s / 3600)} h`; const d = Math.floor(s / 86400); return d < 30 ? `há ${d} d` : new Date(t).toLocaleDateString('pt-BR'); };
const mb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const canEdit = (c) => c.author.id === S.me.id || can(c.guild_id, PERM.MANAGE_MESSAGES);
const who = (u) => (u ? nameOf(u.id, st.gid) || u.display_name : 'alguém');
const fileName = (c) => c.title.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) + (c.url.includes('.mp4') ? '.mp4' : '.webm');

// engajamento (server/clipstats.js): visualizações qualificadas, curtidas, compartilhamentos e retenção
const num = (n) => n >= 1e4 ? Math.round(n / 1e3) + ' mil' : n >= 1e3 ? (Math.round(n / 100) / 10).toString().replace('.', ',') + ' mil' : String(n);
export function clipStatsRow(st, { retention = false, cls = 'cstats', comments = null } = {}) {
  if (!st && comments == null) return null;
  const it = (ic, n, sg, pl) => h('span', { title: `${n} ${n === 1 ? sg : pl}` }, icon(ic, 13), num(n));
  return h('div.' + cls, st && it('eye', st.views, 'visualização', 'visualizações'), st && it('heart', st.likes, 'curtida', 'curtidas'), st && it('clipshare', st.shares, 'compartilhamento', 'compartilhamentos'),
    comments != null && it('dm', comments, 'comentário', 'comentários'),
    retention && st?.retention != null && h('span', { title: `Em média, quem assiste vê ${st.retention}% do clipe` }, icon('clock', 13), st.retention + '% assistido'));
}
// curtir/descurtir (o autor não curte o próprio clipe: o botão nem aparece)
export async function toggleLike(c) {
  const r = await tryApi(c.liked ? 'DELETE' : 'PUT', `/clips/${c.id}/like`);
  if (r) { Object.assign(c, { liked: r.liked, stats: r.stats }); upsert({ ...r, fav: c.fav }); }
  return r;
}
// métricas em tempo real (CLIP_STATS): troca só a linha de números do cartão e do player aberto, sem redesenhar
// a grade (a prévia do mouse e o vídeo do player continuam tocando)
const players = new Set(); // players abertos: { list, repaint(id) }
export function onClipStats(d) {
  const id = String(d.id);
  for (const c of st.clips) if (String(c.id) === id) {
    c.stats = d.stats;
    const row = st.root?.querySelector(`.clipcard[data-id="${CSS.escape(id)}"] .cstats`);
    if (row) row.replaceWith(clipStatsRow(c.stats, { comments: c.comments }));
  }
  for (const p of players) p.update(id, d.stats);
}
// comentário novo ou apagado (só chega a quem vê o clipe): contador do cartão e lista do player aberto
export function onClipComment(t, d) {
  const id = String(d.clip_id);
  for (const c of st.clips) if (String(c.id) === id) {
    c.comments = d.count;
    const row = st.root?.querySelector(`.clipcard[data-id="${CSS.escape(id)}"] .cstats`);
    if (row) row.replaceWith(clipStatsRow(c.stats, { comments: c.comments }));
  }
  for (const p of players) p.comment(t, d);
}
const mineClip = (c) => (c.author?.id || c.author_id) === S.me.id;

// a prévia (primeiro quadro) só é baixada quando o cartão entra na tela
// miniatura (imagem pequena do servidor) no lugar do vídeo; o vídeo só começa a baixar quando o mouse passa por cima (prévia)

async function load(reset) {
  // trocar de aba/busca no meio de um "Carregar mais" (ou de outra busca) descartava o pedido novo e a resposta velha
  // aparecia sob a aba nova: o pedido novo vale e a resposta velha é ignorada
  const seq = reset ? (st.seq = (st.seq || 0) + 1) : st.seq || 0;
  if (st.loading && !reset) return; st.loading = true;
  if (reset && !st.clips.length) draw(); // mostra os cartões cinza (antes aparecia "Nenhum clipe ainda" enquanto carregava)
  const before = reset ? '' : st.clips.at(-1)?.id || '';
  const qs = new URLSearchParams({ filter: st.filter, ...(st.q ? { q: st.q } : {}), ...(before ? { before } : {}) });
  const gid = st.gid, r = await tryApi('GET', `/guilds/${gid}/clips?${qs}`);
  if (seq !== (st.seq || 0)) return; // filtro/busca mudou no meio
  st.loading = false;
  if (!r || gid !== st.gid) return;
  st.clips = reset ? r.clips : [...st.clips, ...r.clips]; st.total = r.total; st.more = r.clips.length === 30;
  if (reset) st.toTop = true; // filtro/busca nova: começa do topo; "Carregar mais" mantém onde estava
  draw();
  if (reset) stagger(st.root?.querySelector('.cgrid'), 30, 9); // 1ª página em cascata
  if (st.focus) showFocus();
}
// leva até o clipe pedido: carrega mais páginas se ele ainda não apareceu, rola até ele e destaca por alguns segundos
function showFocus() {
  const id = st.focus, el = st.root?.querySelector(`.clipcard[data-id="${CSS.escape(String(id))}"]`);
  if (el) {
    st.focus = null;
    el.scrollIntoView({ block: 'center', behavior: document.documentElement.classList.contains('anim') ? 'smooth' : 'auto' });
    el.classList.add('focus'); setTimeout(() => el.classList.remove('focus'), 3000);
    return;
  }
  if (st.more && ++st.focusPages <= 20) return void load(false);
  st.focus = null; toast('Esse clipe não está mais na galeria', true);
}

function card(c, i) {
  const v = h('video', { muted: true, playsInline: true, preload: 'none', disablePictureInPicture: true, poster: thumbUrl(c.url) || undefined });
  v.muted = true;
  const thumb = h('div.cthumb', { title: 'Assistir', onclick: () => player(i), onmouseenter: () => { if (!v.src) v.src = c.url; v.currentTime = 0; v.play().catch(() => { }); }, onmouseleave: () => { v.pause(); try { v.currentTime = 0; } catch { } } },
    v, h('span.cdur', `${c.secs}s`), !c.has_audio && h('span.cmute', { title: 'Sem áudio' }, icon('micoff', 14)), h('span.cplay', icon('play', 28)));
  const fav = h('button.ibtn' + (c.fav ? '.on' : ''), { title: c.fav ? 'Tirar dos favoritos' : 'Favoritar', onclick: (e) => { e.stopPropagation(); toggleFav(c); } }, icon('star', 18));
  const like = !mineClip(c) && h('button.ibtn.clike' + (c.liked ? '.on' : ''), { title: c.liked ? 'Descurtir' : 'Curtir', 'aria-pressed': String(!!c.liked), onclick: async (e) => { e.stopPropagation(); const r = await toggleLike(c); if (r?.liked) pulse(st.root?.querySelector(`.clipcard[data-id="${CSS.escape(String(c.id))}"] .clike`)); } }, icon('heart', 18));
  return h('div.clipcard', { 'data-id': c.id, oncontextmenu: (e) => moreMenu(e, c) }, thumb,
    h('div.cinfo',
      h('div.ctitle', { title: c.title }, c.title),
      h('div.cmeta', c.streamer && h('span', 'de ', h('b', who(c.streamer))), h('span', 'clipado por ', h('b', who(c.author))), h('span', ago(c.created_at))),
      clipStatsRow(c.stats, { comments: c.comments }),
      h('div.cbtns', fav, like,
        h('a.ibtn', { title: `Baixar (${mb(c.size)})`, href: clipVideoLink(c) + '?download=1', download: fileName(c), onclick: (e) => e.stopPropagation() }, icon('clipdl', 18)),
        h('button.ibtn', { title: 'Mais opções', onclick: (e) => { e.stopPropagation(); moreMenu(e, c); } }, icon('more', 18)))));
}

function moreMenu(e, c) {
  menu(e, [
    { label: 'Assistir', icon: 'play', fn: () => player(st.clips.findIndex(x => x.id === c.id)) },
    canEdit(c) && { label: 'Renomear…', icon: 'edit', fn: () => rename(c) },
    { label: c.fav ? 'Tirar dos favoritos' : 'Favoritar', icon: 'star', fn: () => toggleFav(c) },
    /\.webm\//.test(c.url) && { label: 'Cortar', icon: 'cliptrim', fn: () => trimCopy(c) },
    { label: 'Baixar', icon: 'clipdl', hint: mb(c.size), fn: () => { const a = h('a', { href: clipVideoLink(c) + '?download=1', download: fileName(c) }); document.body.append(a); a.click(); a.remove(); } },
    { label: 'Ir para a mensagem', icon: 'dm', fn: () => { ctx.go(c.guild_id, c.channel_id); setTimeout(() => ctx.jumpTo?.(c.message_id), 600); } },
    { label: 'Compartilhar…', icon: 'clipshare', fn: () => ctx.share?.(c) },
    { label: 'Copiar link do clipe', icon: 'link', fn: () => { navigator.clipboard?.writeText(clipLink(c.id)); toast('Link do clipe copiado'); } },
    c.author?.id === S.me.id && (S.me.pinned_clip === c.id
      ? { label: 'Tirar do meu perfil', icon: 'pin', fn: async () => { if (await tryApi('PATCH', '/me', { pinned_clip: null })) { S.me.pinned_clip = null; toast('Clipe tirado do perfil'); } } }
      : { label: 'Fixar no meu perfil', icon: 'pin', hint: 'Vira o banner do seu cartão', fn: async () => { if (await tryApi('PATCH', '/me', { pinned_clip: c.id })) { S.me.pinned_clip = c.id; toast('Clipe fixado no seu perfil'); } } }),
    canEdit(c) && '-',
    canEdit(c) && { label: 'Apagar clipe', icon: 'cliptrash', danger: true, fn: () => remove(c) },
  ]);
}
// corta um clipe da galeria: o original fica; a cópia cortada vira um clipe novo no mesmo canal. O editor abre na hora,
// tocando do servidor. Ao salvar: início num quadro-chave = o servidor recorta (nada é baixado nem enviado); senão o vídeo
// é baixado e cortado aqui no ponto exato (o servidor só recorta no quadro-chave, até ~1 s antes) e a cópia sobe.
function trimCopy(c) {
  const f = /^\/files\/([a-f0-9]{24}\.webm)\//.exec(c.url)?.[1];
  try {
    openTrimmer({
      url: c.url,
      keys: () => tryApi('GET', `/clips/${c.id}/keyframes`).then(r => r?.keys || []),
      strip: () => `/thumbs/${f}/strip`,
      download: async () => { const r = await fetch(c.url); if (!r.ok) throw new Error('não consegui baixar o clipe (HTTP ' + r.status + ')'); return new Uint8Array(await r.arrayBuffer()); },
      serverCut: async ({ startMs, endMs, title }) => {
        toast('Cortando…');
        const r = await tryApi('POST', `/clips/${c.id}/trim`, { start_ms: startMs, end_ms: endMs, title });
        if (!r) return false;
        toast('Cópia cortada salva na galeria e postada no chat da sala'); return true;
      },
    }, { title: (c.title + ' (cortado)').slice(0, 100), action: 'Salvar cópia cortada',
      onSave: async ({ blob, secs, title }) => {
        const ok = await postClip(blob, { channelId: c.channel_id, secs, streamerId: c.streamer?.id || null, hasAudio: !!c.has_audio, title: title || c.title, quiet: true });
        if (ok) toast('Cópia cortada salva na galeria e postada no chat da sala');
        return ok;
      } });
  } catch (e) { toast('Não consegui abrir o editor: ' + e.message, true); }
}
async function rename(c) {
  const t = await promptBox('Renomear clipe', 'Nome', c.title); if (t == null || !t.trim() || t.trim() === c.title) return;
  const r = await tryApi('PATCH', `/clips/${c.id}`, { title: t.trim() }); if (r) upsert(r);
}
async function toggleFav(c) {
  const r = await tryApi(c.fav ? 'DELETE' : 'PUT', `/clips/${c.id}/fav`); if (!r) return;
  if (st.filter === 'fav' && !r.fav) { st.clips = st.clips.filter(x => x.id !== c.id); draw(); } else upsert(r);
  if (r.fav) pulse(st.root?.querySelector(`.clipcard[data-id="${CSS.escape(String(c.id))}"] .ibtn.on`)); // confirmação: favoritado
}
async function remove(c) {
  if (!await confirmBox('Apagar clipe', `"${c.title}" sai da galeria e do chat da sala, e o vídeo é apagado do servidor.`, 'Apagar')) return;
  if (await tryApi('DELETE', `/clips/${c.id}`)) toast('Clipe apagado');
}
function upsert(c) { const i = st.clips.findIndex(x => x.id === c.id); if (i >= 0) { st.clips[i] = c; draw(); } }

// comentários do clipe aberto no player: os mais antigos em cima, caixa de escrever embaixo. Apaga o seu; o dono do
// servidor e quem gerencia mensagens apagam qualquer um (o servidor confere de novo). Texto sempre como texto (h()).
const COM_MAX = 500;
const canDropCom = (c, m) => m.author?.id === S.me.id || (!!c?.guild_id && can(c.guild_id, PERM.MANAGE_MESSAGES));
function commentsBox(onSize) {
  let clip = null, list = [], more = false, seq = 0, busy = false;
  const name = (u) => (u ? nameOf(u.id, clip?.guild_id) || u.display_name : 'alguém');
  const count = h('span.pccount'), items = h('div.pclist', { role: 'log', 'aria-live': 'polite' });
  const older = h('button.btn.grey.pcmore', { type: 'button', hidden: true, onclick: () => load(true) }, 'Ver comentários anteriores');
  const inp = h('textarea.pcin', { name: 'clip-comment', 'aria-label': 'Escreva um comentário', placeholder: 'Escreva um comentário…', maxLength: COM_MAX, rows: 1 });
  const send = h('button.btn.pcsend', { type: 'submit' }, icon('send', 16), 'Comentar');
  const form = h('form.pcform', { onsubmit: (e) => { e.preventDefault(); post(); } }, inp, send);
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); post(); } });
  const el = h('section.pcoms', { 'aria-label': 'Comentários' }, h('div.pchead', icon('dm', 16), h('b', 'Comentários'), count), older, items, form);
  const paintCount = () => { const n = clip?.comments ?? list.length; count.textContent = num(n); count.title = `${n} ${n === 1 ? 'comentário' : 'comentários'}`; };
  const row = (m) => h('div.pcom', { 'data-id': m.id },
    h('div.pcmeta', h('b', name(m.author)), h('span', ago(m.created_at)),
      canDropCom(clip, m) && h('button.ibtn.pcdel', { type: 'button', title: 'Apagar comentário', 'aria-label': 'Apagar comentário', onclick: () => drop(m) }, icon('trash', 14))),
    h('div.pctxt', m.content));
  const paint = (where) => {
    const keep = items.scrollHeight - items.scrollTop;
    items.replaceChildren(...(list.length ? list.map(row) : [h('div.pcempty', 'Ninguém comentou ainda. Comente primeiro!')]));
    older.hidden = !more; paintCount();
    if (where === 'end') items.scrollTop = items.scrollHeight; else if (where === 'keep') items.scrollTop = items.scrollHeight - keep; // anteriores entram acima sem pular
    onSize();
  };
  async function load(prev) {
    const c = clip, my = ++seq; if (!c) return;
    const qs = prev && list[0] ? '?before=' + encodeURIComponent(list[0].id) : '';
    const r = await tryApi('GET', `/clips/${c.id}/comments${qs}`);
    if (!r || my !== seq || clip !== c) return;
    list = prev ? [...r.comments.filter(m => !list.some(x => x.id === m.id)), ...list] : r.comments; more = r.more; c.comments = r.count;
    paint(prev ? 'keep' : 'end');
  }
  async function post() {
    const c = clip, t = inp.value.trim(); if (!c || !t || busy) return;
    if (t.length > COM_MAX) return toast(`Comentário longo demais (máximo ${COM_MAX} caracteres)`, true);
    busy = true; send.disabled = true;
    const r = await tryApi('POST', `/clips/${c.id}/comments`, { content: t });
    busy = false; send.disabled = false;
    if (!r) return; // tryApi já avisou (limite de frequência, sem acesso…)
    c.comments = r.count;
    if (clip !== c) return;
    inp.value = '';
    if (!list.some(x => x.id === r.comment.id)) list.push(r.comment);
    paint('end');
  }
  async function drop(m) {
    if (!await confirmBox('Apagar comentário', 'O comentário sai do clipe para todo mundo.', 'Apagar')) return;
    const c = clip, r = await tryApi('DELETE', `/clips/${c.id}/comments/${m.id}`); if (!r) return;
    c.comments = r.count; if (clip === c) { list = list.filter(x => x.id !== m.id); paint(); }
  }
  return {
    el,
    show(c) { clip = c; list = []; more = false; seq++; inp.value = ''; items.replaceChildren(); older.hidden = true; paintCount(); load(false); },
    event(t, d) {
      if (!clip || String(clip.id) !== String(d.clip_id)) return;
      clip.comments = d.count;
      const end = items.scrollHeight - items.scrollTop - items.clientHeight < 40; // estava lendo o fim: acompanha o novo
      if (t === 'CLIP_COMMENT_CREATE' && !list.some(x => x.id === d.comment.id)) list.push(d.comment);
      if (t === 'CLIP_COMMENT_DELETE') list = list.filter(x => x.id !== d.id);
      paint(end ? 'end' : 'keep');
    },
  };
}

// player: vídeo grande, anterior/próximo (botões e setas), Esc fecha; lápis ao lado do nome renomeia ali mesmo
// list: os clipes navegáveis (a galeria passa os dela; o popup do "Ativo agora" passa só um). opts.standalone: aberto fora da galeria
function player(i, list = st.clips, opts = {}) {
  if (i < 0 || !list[i]) return;
  // a prévia do cartão (mouse em cima) continuaria tocando atrás do player: dois vídeos decodificando pesam em máquina fraca
  st.root?.querySelectorAll('.clipcard video').forEach(x => x.pause());
  let cur = i;
  const vbox = fsVideo({ autoplay: true, preload: 'auto' }, '.pvid'), v = vbox.video;
  const title = h('b.pttl'), meta = h('div.pmeta'), prev = h('button.pnav.prev', { title: 'Anterior (←)', onclick: () => show(cur - 1) }, icon('chevl', 28)), next = h('button.pnav.next', { title: 'Próximo (→)', onclick: () => show(cur + 1) }, icon('chevr', 28));
  const pen = h('button.ibtn.pedit', { title: 'Renomear', onclick: () => editTitle() }, icon('edit', 16));
  const trow = h('div.ptrow', title, pen);
  const dl = h('a.btn.grey', { download: '' }, icon('clipdl', 16), 'Baixar');
  const shareBtn = h('button.btn', { type: 'button', onclick: () => ctx.share?.(list[cur]) }, icon('clipshare', 16), 'Compartilhar');
  const likeBtn = h('button.btn.grey.plike', { type: 'button', onclick: async () => { const c = list[cur]; const r = await toggleLike(c); if (r && list[cur] === c) { paintLike(c); if (r.liked) pulse(likeBtn); } } });
  const stats = h('div.pstats');
  const paintLike = (c) => { likeBtn.hidden = mineClip(c); likeBtn.classList.toggle('on', !!c.liked); likeBtn.setAttribute('aria-pressed', String(!!c.liked)); likeBtn.replaceChildren(icon('heart', 16), c.liked ? 'Curtido' : 'Curtir'); stats.replaceChildren(clipStatsRow(c.stats, { retention: true, cls: 'pstatrow' }) || ''); };
  let stopWatch = null; // sessão de exibição do clipe que está tocando (clipwatch.js)
  let refit = () => { };
  const coms = commentsBox(() => refit());
  const live = { update: (id, stats) => { for (const c of list) if (String(c.id) === id) c.stats = stats; if (String(list[cur]?.id) === id) paintLike(list[cur]); },
    comment: (t, d) => { for (const c of list) if (String(c.id) === String(d.clip_id)) c.comments = d.count; coms.event(t, d); } };
  players.add(live);
  // fora da galeria: atalho para a galeria do servidor (e para a mensagem no chat)
  const member = (c) => !!c && S.guilds.has(c.guild_id); // recebeu por link e não é do servidor: sem atalhos para a galeria/mensagem
  const extra = opts.standalone && member(list[cur]) && [h('button.btn.grey', { onclick: () => { dlg.close(); galleryFocus(list[cur].id); ctx.go(list[cur].guild_id, 'clips'); } }, icon('clip', 16), 'Ver na galeria'),
    list[cur].message_id && h('button.btn.grey', { onclick: () => { const c = list[cur]; dlg.close(); ctx.go(c.guild_id, c.channel_id); setTimeout(() => ctx.jumpTo?.(c.message_id), 600); } }, icon('dm', 16), 'Ir para a mensagem')];
  const box = h('div.clipplayer', h('div.pstage', prev, vbox, next), h('div.pbar', h('div.ptxt', trow, meta, stats), h('div.pbtns', extra, likeBtn, dl, shareBtn)), coms.el);
  const show = (k) => {
    if (k < 0 || k >= list.length) return; cur = k; const c = list[k];
    if (trow.querySelector('input')) trow.replaceChildren(title, pen);
    v.poster = thumbUrl(c.url) || ''; v.src = c.url; v.play().catch(() => { });
    stopWatch?.(); stopWatch = trackWatch(v, c.id); // só vira visualização se a pessoa assistir de verdade (server/clipstats.js)
    paintLike(c); coms.show(c);
    title.textContent = c.title; title.title = c.title; pen.hidden = !canEdit(c);
    meta.textContent = `${c.streamer ? 'de ' + who(c.streamer) + ' · ' : ''}clipado por ${who(c.author)} · ${ago(c.created_at)} · ${c.secs}s${c.has_audio ? '' : ' · sem áudio'}`;
    dl.href = clipVideoLink(c) + '?download=1'; dl.download = fileName(c);
    prev.disabled = k === 0; next.disabled = k === list.length - 1; prev.hidden = next.hidden = list.length < 2;
  };
  // renomear no lugar: Enter salva, Esc ou clicar fora cancela/salva
  const editTitle = () => {
    const c = list[cur]; if (!c || !canEdit(c) || trow.querySelector('input')) return;
    const inp = h('input.pttlin', { name: 'clip-title', 'aria-label': 'Nome do clipe', value: c.title, maxLength: 100 });
    let done = false;
    const finish = async (save) => {
      if (done) return; done = true;
      const t = inp.value.trim();
      if (save && t && t !== c.title) {
        const r = await tryApi('PATCH', `/clips/${c.id}`, { title: t });
        if (r) { Object.assign(c, { title: r.title }); upsert({ ...r, fav: c.fav }); if (list[cur]?.id === c.id) { title.textContent = title.title = r.title; dl.href = clipVideoLink(c) + '?download=1'; dl.download = fileName(c); } }
      }
      if (inp.isConnected) trow.replaceChildren(title, pen);
    };
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') { e.preventDefault(); finish(false); } });
    inp.addEventListener('blur', () => finish(true));
    trow.replaceChildren(inp); inp.focus(); inp.select();
  };
  const keys = (e) => { if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return; if (e.key === 'ArrowLeft') show(cur - 1); if (e.key === 'ArrowRight') show(cur + 1); };
  addEventListener('keydown', keys); queueMicrotask(() => whenGone(box, () => { removeEventListener('keydown', keys); stopWatch?.(); players.delete(live); }));
  const dlg = modal('Clipe', null, box);
  box.querySelector('.pcin')?.blur(); // o modal foca o 1º campo: a caixa de comentário prenderia as setas (anterior/próximo) e abriria o teclado no celular
  const md = dlg.el.querySelector('.modal');
  md.classList.add('clipmodal');
  md.querySelector('.mf')?.remove(); // sem rodapé: fechar fica no X do topo (e clicando fora)
  md.querySelector('.mh')?.append(h('button.inv-x', { title: 'Fechar', onclick: dlg.close }, icon('x', 20)));
  show(cur); refit = fitVideoModal(md, box.querySelector('.pstage'), v); // janela do tamanho do clipe (util.js); os comentários entram no cálculo
}

// abre um clipe pelo id, em popup, de qualquer lugar (ex.: destaque "salvou um clipe" no painel "Ativo agora")
export async function openClip(id) {
  const c = await tryApi('GET', `/clips/${encodeURIComponent(id)}`);
  if (!c) return; // apagado ou sem acesso: tryApi já avisou
  player(0, [c], { standalone: true });
}

function draw() {
  const root = st.root; if (!root || !document.body.contains(root)) return;
  const g = guild(st.gid);
  const tabs = [['all', 'Todos'], ['mine', 'Meus'], ['fav', 'Favoritos']].map(([k, l]) => h('button.ctab' + (st.filter === k ? '.on' : ''), { onclick: () => { if (st.filter === k) return; st.filter = k; st.clips = []; draw(); load(true); } }, l));
  const search = h('input.csearch', { name: 'clip-search', type: 'search', 'aria-label': 'Buscar clipes', placeholder: 'Buscar por nome ou pessoa', value: st.q, oninput: (e) => { clearTimeout(st.t); st.t = setTimeout(() => { st.q = e.target.value.trim(); load(true); }, 250); } });
  const grid = st.loading && !st.clips.length ? skeleton('cards', 6) : h('div.cgrid', st.clips.map(card)); // carregando: cartões cinza
  const empty = !st.clips.length && !st.loading && h('div.cempty', h('div.ceart', icon('clip', 40)),
    h('b', st.q ? 'Nenhum clipe encontrado' : st.filter === 'fav' ? 'Nenhum favorito ainda' : st.filter === 'mine' ? 'Você ainda não tem clipes' : 'Nenhum clipe ainda'),
    h('p', st.q ? 'Tente outro nome.' : st.filter === 'fav' ? 'Clique na estrela de um clipe para guardá-lo aqui.' : 'Numa sala de voz, assista uma transmissão e use o botão de clipes (ou Ctrl+Alt+C) para salvar os últimos segundos. Eles aparecem aqui para todo o servidor.'));
  const focused = document.activeElement?.classList?.contains('csearch');
  const top = st.toTop ? 0 : root.querySelector('.cbody')?.scrollTop || 0; st.toTop = false; // redesenhar não pode jogar a lista para o topo
  root.replaceChildren(
    h('div#topbar', h('span.hash', icon('clip', 24)), h('span', 'Clipes'), h('span.topic', `${st.total} ${st.total === 1 ? 'clipe' : 'clipes'} em ${g?.name || 'este servidor'}`)),
    h('div.cbody', h('div.ctool', h('div.ctabs', tabs), search), grid, empty || null,
      st.more && h('button.btn.grey.cmore', { onclick: () => load(false) }, 'Carregar mais')));
  if (focused) { const s = root.querySelector('.csearch'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  if (top) root.querySelector('.cbody').scrollTop = top;
}

export function renderClips(main, gid) {
  if (st.gid !== gid) Object.assign(st, { gid, filter: 'all', q: '', clips: [], total: 0, more: false });
  if (st.focus) Object.assign(st, { filter: 'all', q: '' }); // o clipe pedido tem de estar na lista: sem filtro nem busca
  st.root = h('div#clipsview'); main.replaceChildren(st.root);
  draw(); load(true);
}

// eventos em tempo real
export function onClipEvent(t, d) {
  if (d.guild_id !== st.gid || !st.root || !document.body.contains(st.root)) return;
  if (t === 'CLIP_CREATE') { st.total++; if (st.filter === 'all' && !st.q) { st.clips.unshift(d); } draw(); }
  if (t === 'CLIP_UPDATE') upsert({ ...d, fav: st.clips.find(x => x.id === d.id)?.fav ?? d.fav });
  if (t === 'CLIP_DELETE') { st.total = Math.max(0, st.total - 1); st.clips = st.clips.filter(x => x.id !== d.id); draw(); }
}
