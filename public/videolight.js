// "Mais leve": todo vídeo que vai para o servidor (clipe ou anexo do chat) é compactado aqui, no aparelho de quem envia.
// Alvo: até 1080p, ~6 Mbps (menos em resoluções menores) e até 60 FPS; se o aparelho não acompanha 60, refaz a 30. O
// original nunca é mexido. As funções devolvem null quando não compensa, não dá ou falha: quem chama manda o original.
// - lightClip: clipe da Resenha (WebM): cliprecode.js, áudio copiado e quadro-chave a cada ~1 s (o corte no servidor
//   continua funcionando)
// - lightVideo: qualquer outro vídeo, pelo Mediabunny (carregado só nessa hora)
import { canCompress } from './upload.js';
import { shrinkClip, tracksOf, framesOf } from './cliprecode.js';
import { splitWebm } from './webm.js';

export const MAX_SHORT = 1080, MAX_FPS = 60, CLIP_AUDIO = 160e3;
const WORTH = 0.85; // só recomprime se a taxa alvo for menor que isto da original
// taxa de vídeo pelo lado menor da imagem de saída
export const lightBps = (short) => (short >= 900 ? 6e6 : short >= 650 ? 4e6 : short >= 450 ? 2e6 : 1.2e6);
const fit = (max, secs, audio) => (max ? max * 0.9 * 8 / Math.max(1, secs) - audio : Infinity);

// { w, h } do clipe, lido só do começo do arquivo; null se não deu
export async function clipDims(blob) {
  try { const v = tracksOf(new Uint8Array(await blob.slice(0, 65536).arrayBuffer())).find(t => t.type === 1); return v?.w && v?.h ? { w: v.w, h: v.h } : null; } catch { return null; }
}
// taxa do vídeo para o clipe "mais leve", ou null quando o original já é leve o bastante
async function clipTarget(blob, secs, max) {
  if (!canCompress()) return null;
  const d = await clipDims(blob), short = d ? Math.min(d.w, d.h, MAX_SHORT) : MAX_SHORT;
  const bps = Math.round(Math.min(lightBps(short), fit(max, secs, CLIP_AUDIO))), src = blob.size * 8 / Math.max(1, secs);
  return bps > 2e5 && bps + CLIP_AUDIO < src * WORTH ? bps : null;
}
// tamanho previsto (bytes) do clipe "mais leve"; null = vai como está
export async function clipEstimate(blob, secs, max) { const b = await clipTarget(blob, secs, max); return b && Math.round((b + CLIP_AUDIO) * Math.max(1, secs) / 8); }

const canceled = () => Object.assign(new Error('Envio cancelado'), { canceled: true });
const SLOW = 'lento';
// roda a compressão com três proteções: cancelar responde na hora; parada por 20 s (codificador travado) desiste; e muito
// devagar para 60 FPS (previsão acima de 3x a duração e de 1 min) avisa com SLOW
async function guarded(run, { signal, onProgress, secs, watchPace }) {
  if (signal?.aborted) throw canceled();
  const ctl = new AbortController(), t0 = performance.now(); let last = t0, iv = 0, off = null;
  const stop = new Promise((_, no) => {
    const end = (e) => { no(e); ctl.abort(); };
    off = () => end(canceled()); signal?.addEventListener('abort', off, { once: true });
    iv = setInterval(() => { if (performance.now() - last > 20000) end(new Error('a compressão parou de responder')); }, 1000);
    run.slow = () => end(new Error(SLOW));
  });
  const prog = (p) => { last = performance.now(); const el = (last - t0) / 1000; if (watchPace && el > 5 && p > 0.01 && el / p > Math.max(60, secs * 3)) run.slow(); onProgress?.(Math.min(1, p)); };
  const work = run(prog, ctl.signal); work.catch(() => { }); // depois de desistir, o erro dela não interessa
  try { return await Promise.race([work, stop]); } finally { clearInterval(iv); signal?.removeEventListener('abort', off); }
}
async function at60or30(make, o, secs, fps) {
  const high = !(fps <= 31);
  try { return await guarded(make(MAX_FPS), { ...o, secs, watchPace: high }); }
  catch (e) { if (e.message !== SLOW) throw e; return guarded(make(30), { ...o, secs, watchPace: false }); }
}
const failed = (e) => { if (e?.canceled) throw e; console.warn('vídeo: compressão não deu, vai o original', e); return null; };

// clipe (WebM) mais leve, ou null (vai o original). Lança só quando cancelado
export async function lightClip(blob, secs, { max, ...o } = {}) {
  try {
    const bitrate = await clipTarget(blob, secs, max); if (!bitrate) return null;
    const bytes = new Uint8Array(await blob.arrayBuffer()), sp = splitWebm(bytes); if (!sp) return null;
    const v = tracksOf(sp.header).find(t => t.type === 1), fps = v ? framesOf(sp).filter(f => f.track === v.num).length / Math.max(1, secs) : 0;
    const r = await at60or30((maxFps) => (prog, signal) => shrinkClip(bytes, bitrate, prog, signal, { maxShort: MAX_SHORT, maxFps }), o, secs, fps);
    return r.bytes.length < blob.size * 0.95 ? new Blob([r.bytes], { type: 'video/webm' }) : null;
  } catch (e) { return failed(e); }
}

// vídeo qualquer mais leve (File), ou null (vai o original). Lança só quando cancelado
export async function lightVideo(file, { max, ...o } = {}) {
  if (!canCompress()) return null;
  try {
    const MB = await import('/vendor/mediabunny/mediabunny.js');
    const open = () => new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    const input = open(), vt = await input.getPrimaryVideoTrack(); if (!vt) return null;
    const secs = await input.computeDuration(), at = await input.getPrimaryAudioTrack(); if (!(secs > 0)) return null;
    const dw = vt.displayWidth, dh = vt.displayHeight, src = Math.min(dw, dh), audio = 128e3;
    const bitrate = Math.round(Math.min(lightBps(Math.min(src, MAX_SHORT)), fit(max, secs, audio)));
    if (bitrate < 2e5 || bitrate + audio >= file.size * 8 / secs * WORTH) return null;
    // para caber no limite do servidor a taxa pode ficar baixa: a imagem diminui junto
    const k = Math.min(1, (bitrate > 4.5e6 ? MAX_SHORT : bitrate > 1.6e6 ? 720 : bitrate > 7e5 ? 480 : 360) / src), even = (n) => Math.max(2, Math.round(n * k / 2) * 2);
    const vcodec = await MB.getFirstEncodableVideoCodec(['avc', 'vp9', 'av1', 'vp8'], { width: even(dw), height: even(dh), bitrate }); if (!vcodec) return null;
    const mp4 = vcodec === 'avc', acodec = at && await MB.getFirstEncodableAudioCodec(mp4 ? ['aac', 'opus'] : ['opus', 'vorbis'], { bitrate: audio });
    const keep = at && (mp4 ? at.codec === 'aac' : at.codec === 'opus'); // som que já serve: copiado, sem perder nada
    if (at && !keep && !acodec) return null; // sem codificador de áudio o vídeo iria mudo
    const fps = await vt.computePacketStats(120).then(x => x.averagePacketRate, () => 0);
    // acima de 30 FPS a taxa de quadros vai junto: sem ela o codificador supõe 30 e o arquivo sai quase com o dobro
    const make = (maxFps) => async (prog, signal) => {
      const output = new MB.Output({ format: mp4 ? new MB.Mp4OutputFormat({ fastStart: 'in-memory' }) : new MB.WebMOutputFormat(), target: new MB.BufferTarget() });
      const conv = await MB.Conversion.init({ input: open(), output, audio: keep ? {} : at ? { codec: acodec, bitrate: audio } : { discard: true },
        video: { ...(dw >= dh ? { height: even(dh) } : { width: even(dw) }), codec: vcodec, bitrate, ...(fps > 31 ? { frameRate: fps > 55 ? maxFps : Math.min(maxFps, Math.round(fps)) } : {}) } });
      if (!conv.isValid) throw new Error('formato não suportado');
      const cancel = () => conv.cancel().catch(() => { }); if (signal.aborted) cancel(); else signal.addEventListener('abort', cancel, { once: true });
      conv.onProgress = prog; await conv.execute(); return output.target.buffer;
    };
    const buf = await at60or30(make, o, secs, fps); if (!(buf.byteLength < file.size * 0.95)) return null;
    const ext = mp4 ? 'mp4' : 'webm';
    return new File([buf], file.name.replace(/\.[^.]+$/, '') + '.' + ext, { type: 'video/' + ext, lastModified: file.lastModified });
  } catch (e) { return failed(e); }
}
