// Envio de arquivos do compositor.
// - Até 8 MB: um envio só (POST /api/upload). Se a internet cair no meio, espera voltar e manda de novo.
// - Maior: em pedaços de 8 MB (server/uploads.js). Se a internet cair (4G, troca de Wi-Fi, celular bloqueado), espera
//   voltar, pergunta ao servidor quanto já chegou e continua dali, sem recomeçar. Mostra o progresso.
// - Vídeo vai "mais leve" por padrão (videolight.js). Se ainda passar do limite do servidor, é apertado no próprio aparelho
//   até caber (compressVideo, por WebCodecs, com o Mediabunny carregado só nessa hora), em vez do "arquivo muito grande".
import { S, api, tabId } from './state.js';
import { plainClip } from './clipstems.js';
import { httpErrText } from './errtext.js';

const SMALL = 8 * 1024 * 1024;
// velocidade de envio deste aparelho (bytes/s), medida nos envios de verdade (média que puxa para o mais recente)
const SPEED_KEY = 'lc_upBps';
export function upSpeed() { try { const v = +localStorage.getItem(SPEED_KEY); return v > 0 ? v : null; } catch { return null; } }
export function noteSpeed(bytes, ms) {
  if (!(bytes >= 1048576) || !(ms > 50)) return; // pedaço pequeno não diz nada (vira só a ida e volta)
  const v = bytes / (ms / 1000), old = upSpeed();
  try { localStorage.setItem(SPEED_KEY, String(Math.round(old ? old * 0.4 + v * 0.6 : v))); } catch { }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const online = () => navigator.onLine !== false ? Promise.resolve() : new Promise(r => addEventListener('online', r, { once: true }));
let limitP = null;
// limite do servidor (bytes); o servidor antigo não informa: 100 MB (padrão do MAX_UPLOAD_MB)
export const maxUpload = () => (limitP ||= fetch('/api/server-info').then(r => r.json()).then(j => +j.max_upload || 100 * 1048576, () => 100 * 1048576));
export const isVideo = (f) => /^video\//.test(f.type) || /\.(mp4|mov|m4v|webm|mkv|avi|3gp)$/i.test(f.name);

// XHR (e não fetch) para ter o progresso dentro do pedaço; erro de rede = rejeita (o laço espera a conexão voltar)
function put(url, body, onBytes, signal) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('PUT', '/api' + url); x.setRequestHeader('Authorization', 'Bearer ' + (S.token || '')); x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = (e) => onBytes(e.loaded);
    x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch { } resolve({ status: x.status, ...j }); };
    x.onerror = x.ontimeout = () => reject(new Error('rede'));
    x.onabort = () => reject(new Error('Envio cancelado'));
    signal?.addEventListener('abort', () => x.abort(), { once: true });
    x.send(body);
  });
}

// envio de corpo inteiro (até 8 MB) por XHR: o fetch não informa o progresso do envio, e no 4G uma foto de 5 MB ficava
// vários segundos só com "Enviando…". Também dá para cancelar (o X da prévia), o que antes não interrompia o envio.
function postSmall(file, onProgress, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Envio cancelado'));
    const x = new XMLHttpRequest();
    x.open('POST', `/api/upload?name=${encodeURIComponent(file.name)}`);
    x.setRequestHeader('Authorization', 'Bearer ' + (S.token || '')); x.setRequestHeader('X-LC-Tab', tabId);
    x.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.min(0.99, e.loaded / e.total)); };
    x.onload = () => {
      let j = {}; try { j = JSON.parse(x.responseText || '{}'); } catch { }
      if (x.status >= 200 && x.status < 300) return resolve(j);
      const e = new Error(j.error || httpErrText(x.status)); e.status = x.status; e.data = j; reject(e);
    };
    x.onerror = x.ontimeout = () => { const e = new Error('falha de conexão'); e.net = true; reject(e); };
    x.onabort = () => reject(new Error('Envio cancelado'));
    signal?.addEventListener('abort', () => x.abort(), { once: true });
    x.send(file);
  });
}
// envio pequeno com a internet caindo no meio (4G, troca de Wi-Fi): espera voltar e manda de novo, como o envio em pedaços,
// em vez de "Falha ao enviar". Servidor fora do ar (5xx): tenta algumas vezes. Recusa de verdade (4xx) e cancelar: erro na hora.
async function postSmallRetry(file, onProgress, signal, onWait) {
  for (let wait = 1000, bad = 0; ; wait = Math.min(wait * 2, 15000)) {
    const t0 = performance.now();
    try { const r = await postSmall(file, onProgress, signal); noteSpeed(file.size, performance.now() - t0); onWait?.(false); return r; } // velocidade só da tentativa que deu certo
    catch (e) {
      if (signal?.aborted || !(e.net || (e.status >= 500 && ++bad < 5))) throw e;
      onWait?.(true); onProgress(0); await online(); await sleep(wait);
      if (signal?.aborted) throw new Error('Envio cancelado');
    }
  }
}

// opts: { onProgress(fração), signal }
export async function uploadFile(file, opts = {}) {
  file = await plainClip(file); // clipe da pasta Vídeos\Resenha anexado à mão: vai sem as faixas separadas
  const onProgress = opts.onProgress || (() => { });
  if (file.size <= SMALL) {
    if (typeof XMLHttpRequest !== 'undefined') { const r = await postSmallRetry(file, onProgress, opts.signal, opts.onWait); onProgress(1); return r; }
    // sem XHR (ambiente de teste antigo): o envio de sempre
    const t0 = performance.now(), r = await api('POST', `/upload?name=${encodeURIComponent(file.name)}`, file);
    noteSpeed(file.size, performance.now() - t0); onProgress(1); return r;
  }
  const start = await api('POST', '/uploads', { name: file.name, size: file.size, type: file.type });
  const id = start.id, chunk = start.chunk || SMALL;
  let off = 0, wait = 1000;
  try {
    while (off < file.size) {
      if (opts.signal?.aborted) throw new Error('Envio cancelado');
      let r;
      onProgress(off / file.size);
      const t0 = performance.now(), len = Math.min(file.size, off + chunk) - off;
      try { const o = off; r = await put(`/uploads/${id}?offset=${off}`, file.slice(off, Math.min(file.size, off + chunk)), (n) => onProgress(Math.min(1, (o + n) / file.size)), opts.signal); }
      catch (e) { // sem conexão: espera voltar e pergunta quanto já chegou
        if (opts.signal?.aborted) throw e;
        opts.onWait?.(true); await online(); await sleep(wait); wait = Math.min(wait * 2, 15000);
        try { off = (await api('GET', `/uploads/${id}`)).received; } catch (e) { if (e.status === 404) throw new Error('O envio expirou. Tente de novo.'); }
        continue;
      }
      if (r.status === 200) { noteSpeed(len, performance.now() - t0); opts.onSpeed?.(upSpeed()); off = r.received; wait = 1000; opts.onWait?.(false); onProgress(off / file.size); continue; }
      if (r.status === 409 && Number.isFinite(r.received)) { off = r.received; await sleep(300); continue; } // pedaço repetido/fora de ordem: segue do que o servidor tem
      if (r.status >= 500 || r.status === 0) { await sleep(wait); wait = Math.min(wait * 2, 15000); continue; }
      throw new Error(r.error || 'Falha no envio');
    }
    return await api('POST', `/uploads/${id}/finish`);
  } catch (e) { api('DELETE', `/uploads/${id}`).catch(() => { }); throw e; }
}

// ---------- compressão de vídeo no aparelho ----------
// Calcula a taxa para caber em ~90% do limite (pela duração), escolhe a resolução pela taxa (1080p/720p/480p/360p, lado
// menor, em pé ou deitado) e no máximo 30 fps. H.264 + AAC quando o aparelho codifica (toca em todo lugar); senão VP9/Opus.
// Se ainda passar do limite, tenta mais uma vez com 70% da taxa. onProgress(fração).
export const canCompress = () => typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined';
export async function compressVideo(file, maxBytes, onProgress = () => { }, signal = null) {
  if (!canCompress()) throw new Error('este aparelho não consegue comprimir vídeo');
  const MB = await import('/vendor/mediabunny/mediabunny.js');
  const run = async (factor) => {
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    const vt = await input.getPrimaryVideoTrack(); if (!vt) throw new Error('vídeo sem imagem');
    const dur = await input.computeDuration(); if (!(dur > 0)) throw new Error('duração desconhecida');
    const audioBps = 96000, vbps = Math.max(200e3, Math.floor((maxBytes * 0.9 * 8 / dur - audioBps) * factor));
    const short = vbps > 4e6 ? 1080 : vbps > 1.6e6 ? 720 : vbps > 700e3 ? 480 : 360;
    const dw = vt.displayWidth, dh = vt.displayHeight, k = Math.min(1, short / Math.min(dw, dh));
    const size = dw >= dh ? { height: Math.round(dh * k / 2) * 2 } : { width: Math.round(dw * k / 2) * 2 };
    const vcodec = await MB.getFirstEncodableVideoCodec(['avc', 'vp9', 'av1', 'vp8'], { width: Math.round(dw * k), height: Math.round(dh * k), bitrate: vbps });
    if (!vcodec) throw new Error('nenhum codificador de vídeo disponível');
    const fmt = vcodec === 'avc' ? new MB.Mp4OutputFormat({ fastStart: 'in-memory' }) : new MB.WebMOutputFormat();
    const acodec = await MB.getFirstEncodableAudioCodec(vcodec === 'avc' ? ['aac', 'opus'] : ['opus', 'vorbis'], { bitrate: audioBps });
    const output = new MB.Output({ format: fmt, target: new MB.BufferTarget() });
    const fps = await vt.computePacketStats(120).then(x => x.averagePacketRate, () => 0);
    const conv = await MB.Conversion.init({ input, output, video: { ...size, codec: vcodec, bitrate: vbps, ...(fps > 31 ? { frameRate: 30 } : {}) }, audio: acodec ? { codec: acodec, bitrate: audioBps } : { discard: true } });
    if (!conv.isValid) throw new Error('formato não suportado');
    conv.onProgress = (p) => onProgress(Math.min(1, p));
    if (signal?.aborted) throw new Error('Envio cancelado'); signal?.addEventListener('abort', () => conv.cancel().catch(() => { }), { once: true });
    await conv.execute();
    const ext = vcodec === 'avc' ? 'mp4' : 'webm';
    return new File([output.target.buffer], file.name.replace(/\.[^.]+$/, '') + '.' + ext, { type: 'video/' + ext, lastModified: file.lastModified });
  };
  let out = await run(1);
  if (out.size > maxBytes) out = await run(0.7);
  if (out.size > maxBytes) throw new Error('mesmo comprimido o vídeo passa do limite (é longo demais)');
  return out;
}
