// Arquivo que vai para o servidor pelo chat (composer.js), pelo post do fórum (forum.js) ou pela galeria (chkinds.js): a
// mesma preparação do vídeo nos três. Vai "mais leve" por padrão (videolight.js), com a opção do original; se não der ou
// não diminuir, vai o original; acima do limite do servidor, é apertado até caber (upload.js compressVideo).
import { h, bytes } from './util.js';
import { uploadFile, compressVideo, maxUpload, isVideo, canCompress } from './upload.js';
import { lightVideo } from './videolight.js';
import { plainClip } from './clipstems.js';

const LIGHT_MIN = 1.5 * 1048576; // vídeo menor que isto vai como está
// a placa de vídeo comprime um de cada vez; quem foi cancelado na fila não ocupa a vez
let line = Promise.resolve();
const inLine = (signal, fn) => { const p = line.then(() => (signal.aborted ? null : fn())); line = p.catch(() => { }); return p; };

// devolve { file, note, squeezed }: note é o "antes e depois"; squeezed, que só coube apertando. Lança se não cabe no limite
export async function readyFile(file, { light, max, signal, onCompress }) {
  file = await plainClip(file); // antes de comprimir: o clipe não leva as faixas separadas
  const before = file.size, lim = `${Math.round(max / 1048576)} MB`, was = () => `${bytes(file.size)} (era ${bytes(before)})`; let note = '';
  if (light && isVideo(file) && file.size > LIGHT_MIN) {
    const l = await inLine(signal, () => { onCompress(0); return lightVideo(file, { max, signal, onProgress: onCompress }); });
    if (l) { file = l; note = was(); }
  }
  if (file.size <= max || signal.aborted) return { file, note };
  if (!isVideo(file)) throw new Error(`arquivo muito grande (limite de ${lim})`);
  try { file = await inLine(signal, () => compressVideo(file, max, onCompress, signal)) || file; } catch (e) { throw new Error(`vídeo maior que o limite de ${lim} e não deu para comprimir: ${e.message}`); }
  return { file, note: was(), squeezed: true };
}

// ---------- andamento na prévia ----------
// p: { state: 'up'|'ok', stage: 'prep'|'compress'|'up', pct, wait }
const upLabel = (p) => p.wait ? 'Sem conexão — continua quando voltar' : p.stage === 'prep' ? 'Preparando…' : p.stage === 'compress' ? `Comprimindo… ${p.pct || 0}%` : p.stage === 'up' && p.pct < 100 ? `Enviando… ${p.pct || 0}%` : 'Enviando…';
export function upEl(p) {
  p.upTxt = document.createTextNode(upLabel(p)); p.upBar = h('i.up-bar', { style: { width: (p.pct || 0) + '%' } });
  return h('div.up-st' + (p.wait ? '.wait' : ''), p.upTxt, p.stage && p.upBar);
}
// porcentagem nova: só muda o texto e a barra. Redesenhar a prévia a cada 1% trocava os botões no meio do clique, e o X
// não pegava enquanto o vídeo comprimia. Devolve false quando a etapa mudou e é preciso redesenhar
export function upTick(p, stage, f) {
  const n = Math.floor(f * 100), same = p.stage === stage && p.upTxt?.isConnected; if (same && p.pct === n) return true;
  p.pct = n; p.stage = stage; if (!same) return false;
  p.upTxt.data = upLabel(p); p.upBar.style.width = n + '%'; return true;
}
// linha do vídeo na prévia: tamanho (antes e depois) e o botão que troca entre mais leve e original
export function videoRow(p, setQuality) {
  if (!p.video || p.orig.size <= LIGHT_MIN || !canCompress()) return null;
  const light = p.quality === 'light', done = p.state === 'ok';
  return h('div.pv-q', done && h('small', p.note || `${bytes(p.size)} · original`),
    light ? (!done || p.note) && h('button.btn.grey.sm', { type: 'button', disabled: p.over, title: p.over ? 'O original passa do limite do servidor' : 'Enviar sem compactar', onclick: () => setQuality('original') }, `Usar original (${bytes(p.orig.size)})`)
      : h('button.btn.grey.sm', { type: 'button', title: 'Compactar neste aparelho antes de enviar', onclick: () => setQuality('light') }, 'Mais leve'));
}

// ---------- anexo das janelas de postar (fórum e galeria) ----------
// Começa a preparar e subir assim que é escolhido. draw(): redesenhar; fail(a, erro): não deu (quem chama tira da lista).
// Pronto: { state: 'ok', url, name, size, type }
export function postFile(orig, { draw, fail }) {
  const a = { orig, video: isVideo(orig), quality: 'light', preview: /^image\//.test(orig.type) ? URL.createObjectURL(orig) : null };
  a.setQuality = (q) => { if (a.quality === q) return; a.quality = q; a.ctrl.abort(); a.job = run(a, draw, fail); };
  a.drop = () => { a.state = 'gone'; a.ctrl.abort(); if (a.preview) URL.revokeObjectURL(a.preview); }; // tirar da lista, cancelar ou fechar a janela
  a.row = () => videoRow(a, a.setQuality);
  a.job = run(a, draw, fail); return a;
}
async function run(a, draw, fail) {
  const { signal } = a.ctrl = new AbortController(), tick = (stage) => (f) => { if (!signal.aborted && !upTick(a, stage, f)) draw(); };
  Object.assign(a, { name: a.orig.name, type: a.orig.type, size: a.orig.size, state: 'up', stage: 'prep', pct: 0, wait: false, url: null, note: '' });
  try {
    await null; draw(); // depois de entrar na lista de quem chamou
    const max = await maxUpload(); a.over = a.orig.size > max;
    const { file, note } = await readyFile(a.orig, { light: a.quality === 'light', max, signal, onCompress: tick('compress') }); if (signal.aborted) return;
    tick('up')(0);
    const r = await uploadFile(file, { signal, onProgress: tick('up'), onWait: (w) => { if (!signal.aborted && a.wait !== w) { a.wait = w; draw(); } } }); if (signal.aborted) return;
    Object.assign(a, { url: r.url, name: r.name || file.name, size: r.size || file.size, type: r.type || file.type, note, state: 'ok' }); draw();
  } catch (e) { if (!signal.aborted) { a.state = 'err'; fail(a, e); } }
}
// espera terminar tudo o que está subindo, inclusive o que a pessoa trocar ou escolher no meio
export async function settled(files) { let l; while ((l = files().filter(a => a.state === 'up')).length) await Promise.all(l.map(a => a.job)); }
