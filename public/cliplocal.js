// Clipes guardados SÓ neste aparelho (como no Discord): o vídeo fica no IndexedDB do app/navegador e nada sobe para o
// servidor até a pessoa escolher compartilhar (+ do campo de mensagem → Compartilhar um clipe). Sem imports de UI.
// No app do Windows com a ponte clipFiles (clipfolder.js), o vídeo passa para um arquivo em Vídeos\Resenha\<Jogo> e o
// registro fica só com os dados, a miniatura e o número do arquivo (c.file no lugar de c.blob): use clipVideo(c).
import { clipFiles, writeClipFile, readClipFile } from './clipfolder.js';
import { stemsIn } from './clipstems.js';
import { accounts } from './accounts.js';
// cada clipe é da conta que gravou (várias contas no mesmo aparelho: Trocar de Conta). A conta aberta é a 1ª da lista de
// contas do aparelho (public/accounts.js, atualizada a cada abertura). Clipe de antes, sem dono: fica com a 1ª conta que o listar
const ownerNow = () => accounts()[0]?.id || null;
const DB = 'resenha-clips', ST = 'clips';
let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { const s = r.result.createObjectStore(ST, { keyPath: 'id' }); s.createIndex('created', 'created'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { dbp = null; no(r.error); };
  });
  // pede para o navegador não apagar os clipes sozinho quando o disco aperta (no app desktop já é persistente)
  navigator.storage?.persist?.().catch(() => { });
  return dbp;
}
const tx = async (mode, fn) => {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction(ST, mode), s = t.objectStore(ST); let out;
    Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => ok(out); t.onerror = () => no(t.error); t.onabort = () => no(t.error || new Error('Sem espaço para guardar o clipe'));
  });
};
const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const listeners = new Set();
export const onLocalClips = (f) => (listeners.add(f), () => listeners.delete(f));
const changed = () => listeners.forEach(f => { try { f(); } catch { } });

// favorito (f) e "novo até abrir" (n) ficam fora do registro, no localStorage: mexer no registro regrava o vídeo inteiro
// no disco. Clipe de antes desta marca não tem nada guardado (não aparece como novo)
const FLAGS = 'lc_clipflags';
export function clipFlags() { try { return JSON.parse(localStorage.getItem(FLAGS)) || {}; } catch { return {}; } }
export function setClipFlag(id, patch) { // patch null: esquece o clipe
  const all = clipFlags(), cur = { ...all[id], ...patch };
  for (const k of Object.keys(cur)) if (!cur[k]) delete cur[k];
  if (patch && Object.keys(cur).length) all[id] = cur; else if (all[id]) delete all[id]; else return;
  try { localStorage.setItem(FLAGS, JSON.stringify(all)); } catch { }
  if (patch) changed();
}

// miniatura: um quadro do começo do vídeo, 640×360 em JPEG (a lista não precisa abrir o vídeo para mostrar)
const TW = 640, TH = 360;
export async function makeThumb(blob) {
  const url = URL.createObjectURL(blob), v = document.createElement('video');
  v.muted = true; v.preload = 'auto'; v.src = url;
  try {
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = no; setTimeout(no, 6000); });
    v.currentTime = Math.min(1, (v.duration || 2) / 2); await new Promise((ok) => { v.onseeked = ok; setTimeout(ok, 1500); });
    const c = document.createElement('canvas'); c.width = TW; c.height = TH;
    const g = c.getContext('2d'), w = v.videoWidth || 16, hh = v.videoHeight || 9, k = Math.min(TW / w, TH / hh);
    g.fillStyle = '#000'; g.fillRect(0, 0, TW, TH); g.drawImage(v, (TW - w * k) / 2, (TH - hh * k) / 2, w * k, hh * k);
    return await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.75));
  } catch { return null; } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
// clip: { blob, title, secs, streamerId, who, game, hasAudio, guildId, channelId, mix (volume por faixa, clipmix.js) }
// stems: o vídeo tem as faixas separadas
export async function addLocalClip(clip) {
  const rec = { id: newId(), created: Date.now(), owner: ownerNow(), ...clip, size: clip.blob.size, thumb: null, stems: stemsIn(new Uint8Array(await clip.blob.slice(0, 65536).arrayBuffer())).length > 0 };
  await tx('readwrite', (s) => s.put(rec));
  setClipFlag(rec.id, { n: 1 }); changed(); moveClips();
  makeThumb(clip.blob).then((thumb) => thumb && updateLocalClip(rec.id, { thumb })).catch(() => { });
  return rec.id;
}
export const getLocalClip = (id) => tx('readonly', (s) => req(s.get(id)));
// a lista vem sem os vídeos na memória: o IndexedDB entrega o Blob como referência ao arquivo em disco
export const listLocalClips = async () => {
  const me = ownerNow(), all = await tx('readonly', (s) => req(s.getAll()));
  if (me) for (const c of all) if (!c.owner) { c.owner = me; tx('readwrite', (s) => s.put(c)).catch(() => { }); }
  return all.filter(c => !me || c.owner === me).sort((a, b) => b.created - a.created);
};
// vídeo novo (editor): fica no IndexedDB até virar arquivo; o arquivo antigo (old) só sai depois que o novo foi conferido
export async function updateLocalClip(id, patch) {
  let file = null;
  await tx('readwrite', async (s) => {
    const cur = await req(s.get(id)); if (!cur) return;
    const rec = { ...cur, ...patch }; if (patch.blob) { rec.size = patch.blob.size; rec.rev = (cur.rev || 0) + 1; if (cur.file) { rec.old = [...(cur.old || []), cur.file]; delete rec.file; } }
    s.put(rec); file = rec.file;
  });
  changed();
  if (patch.blob) moveClips(); else if (patch.title && file && clipFiles()) await renameFile(id, file, patch.title);
}
async function renameFile(id, file, title) {
  const r = await clipFiles().rename(file.id, title).catch(() => null); if (!r?.ok || r.rel === file.rel) return;
  await tx('readwrite', async (s) => { const cur = await req(s.get(id)); if (cur?.file?.id === file.id) s.put({ ...cur, file: { ...cur.file, rel: r.rel } }); }); changed();
}
// o arquivo vai para a Lixeira do Windows. Se ele estiver em uso, lança e o clipe continua na lista
async function dropFile(file) {
  const cf = clipFiles(); if (!cf) return;
  await cf.stat([file]); const r = await cf.remove(file.id); if (!r?.ok) throw new Error(r?.msg || 'o app não respondeu');
}
export async function deleteLocalClip(id) {
  const c = await getLocalClip(id); for (const f of [c?.file, ...(c?.old || [])]) if (f) await dropFile(f);
  await tx('readwrite', (s) => s.delete(id)); setClipFlag(id, null); changed();
}
// devolve quantos não deu para apagar (arquivo em uso)
export async function clearLocalClips() { let left = 0; for (const c of await listLocalClips()) await deleteLocalClip(c.id).catch(() => { left++; }); return left; }
export async function localClipsUsage() { const l = await listLocalClips().catch(() => []); return { count: l.length, bytes: l.reduce((n, c) => n + (c.size || 0), 0) }; }

// ---------- pasta Vídeos\Resenha (app do Windows) ----------
// o vídeo do clipe, esteja ele no IndexedDB ou na pasta. null: a pessoa apagou ou mudou o arquivo de lugar
export async function clipVideo(c) { const b = c.blob || (c.file ? await readClipFile(c.file) : null); if (!b) changed(); return b; }
// quais clipes da lista estão sem o arquivo (Set de ids)
export async function missingClips(list) {
  const cf = clipFiles(), l = list.filter(c => c.file && !c.blob); if (!l.length) return new Set();
  const on = cf ? await cf.stat(l.map(c => c.file)).catch(() => null) : {}; if (!on) return new Set();
  return new Set(l.filter(c => !on[c.file.id]).map(c => c.id));
}
// Passa os vídeos do IndexedDB para a pasta, um por vez, do mais novo para o mais antigo. A ordem nunca muda: copiar, o app
// conferir o arquivo gravado, e só então, numa transação só, trocar o vídeo do registro pelo número do arquivo. Qualquer
// erro (disco cheio, app fechado no meio) deixa o clipe como estava; tenta de novo no próximo clipe ou na próxima abertura
let moving = null, again = false, left = 0, moveErr = null;
const badClips = new Set(); // não deu nesta sessão: não trava a fila dos outros
// { busy, left: quantos ainda estão no app, err: { why: 'espaco' | 'erro', msg } do último que não passou }
export const clipsMove = () => ({ busy: !!moving, left, err: left ? moveErr : null });
export function moveClips(retry) {
  if (!clipFiles()) return Promise.resolve();
  if (retry) badClips.clear();
  again = true;
  moving ||= (async () => { while (again) { again = false; await moveAll(); } })().catch((e) => { moveErr = { why: 'erro', msg: e.message }; }).finally(() => { moving = null; changed(); });
  return moving;
}
async function moveAll() {
  const { gameTitle } = await import('./activityjogo.js');
  for (;;) {
    const list = await listLocalClips(), todo = list.filter(c => c.blob && !badClips.has(c.id)); left = list.filter(c => c.blob).length;
    for (const c of list) if (c.file && c.old?.length && !badClips.has('old:' + c.id)) await dropOld(c);
    const c = todo[0]; if (!c) return; changed();
    try {
      const folder = c.game ? gameTitle({ game: { title: c.game } }) : c.who ? `Transmissão de ${c.who}` : 'Outros';
      const file = await writeClipFile({ key: c.id + ':' + (c.rev || 0), folder, title: c.title, blob: c.blob });
      const done = await tx('readwrite', async (s) => {
        const cur = await req(s.get(c.id)); if (!cur?.blob || (cur.rev || 0) !== (c.rev || 0) || cur.blob.size !== c.blob.size) return null; // apagado ou editado no meio
        const { blob: _, ...rest } = cur; s.put({ ...rest, file }); return rest;
      });
      if (!done) await dropFile(file).catch(() => { }); else if (done.title !== c.title) await renameFile(c.id, file, done.title);
    } catch (e) {
      console.warn('clipes: ficou no app', c.id, e); moveErr = { why: e.why || 'erro', msg: e.message };
      if (e.why === 'espaco') return;
      badClips.add(c.id);
    }
  }
}
// depois de editar: o arquivo novo já vale; sai o antigo e o novo fica com o nome dele
async function dropOld(c) {
  try {
    for (const f of c.old) await dropFile(f);
    await tx('readwrite', async (s) => { const cur = await req(s.get(c.id)); if (cur?.file?.id === c.file.id) { const { old: _, ...rest } = cur; s.put(rest); } });
    await renameFile(c.id, c.file, c.title);
  } catch (e) { console.warn('clipes: arquivo antigo em uso', c.id, e); badClips.add('old:' + c.id); }
}
if (clipFiles()) setTimeout(moveClips, 20000); // o que já estava guardado no app, com a abertura já resolvida
