// Clipes como arquivos em Vídeos\Resenha\<Jogo> (só no app do Windows que tem a ponte clipFiles; desktop/clipstore.js grava
// e confere). Navegador, celular e app antigo não têm a ponte: o vídeo continua no IndexedDB (cliplocal.js).
// Aqui só há nomes, pedaços do vídeo e o id do arquivo: o caminho no disco é assunto do app.
const PART = 4 * 1048576;
export const clipFiles = () => globalThis.lcDesktop?.clipFiles || null;

// grava o vídeo na pasta. Devolve { id, rel, sha, size } só depois de o app reler o arquivo e conferir com o que recebeu
export async function writeClipFile({ key, folder, title, blob }) {
  const cf = clipFiles(), bad = (r) => Object.assign(new Error(r?.msg || 'o app não respondeu'), { why: r?.why || 'erro' });
  const b = await cf.begin({ key, folder, title, size: blob.size }); if (!b?.ok) throw bad(b);
  const size = blob.size; if (b.done) return { ...b.done, size }; // já tinha sido gravado (o app fechou antes de a página anotar)
  try { for (let o = 0; o < blob.size; o += PART) { const r = await cf.write(b.id, new Uint8Array(await blob.slice(o, o + PART).arrayBuffer())); if (!r?.ok) throw bad(r); } }
  catch (e) { cf.abort(b.id).catch(() => { }); throw e; }
  const r = await cf.finish(b.id); if (!r?.ok) throw bad(r);
  return { id: r.id, rel: r.rel, sha: r.sha, size };
}
// o vídeo do arquivo, ou null se ele saiu da pasta
export async function readClipFile(file) {
  const cf = clipFiles(); if (!cf) return null;
  await cf.stat([file]); const parts = [];
  for (let o = 0; ;) { const p = await cf.read(file.id, o, PART); if (!p) return null; if (p.length) parts.push(new Blob([p])); o += p.length; if (p.length < PART) break; }
  return parts.length ? new Blob(parts, { type: 'video/webm' }) : null;
}
