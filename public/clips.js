// Clipes de transmissão: buffer circular por transmissão e o corte dos últimos 15 s a 2 min. Como no Discord, o clipe fica
// guardado só neste aparelho (cliplocal.js) até a pessoa compartilhar; quem preferir pode postar direto no chat da sala.
import { h } from './util.js';
import { S, api, toast } from './state.js';
import { addLocalClip } from './cliplocal.js';
import { createBuffer, createMixer, createNativeBuffer, createTapBuffer } from './clipbuf.js';
import { lazy } from './lazy.js';
import { plainClip } from './clipstems.js';
import { touchOnly } from './phone.js';
import { uploadFile, maxUpload } from './upload.js';
import { lightClip } from './videolight.js';
import { sendBox } from './sendbox.js';
const trimMod = lazy('cliptrim', () => import('./cliptrim.js')); // carregado só quando usado (lazy.js)

const bufs = new Map(); // chave da transmissão -> buffer
export const clipping = (key) => bufs.has(key);
export const clipLengths = [15, 30, 60, 120];
export const lenLabel = (n) => (n >= 120 ? `${n / 60} min` : `${n}s`);
// tamanho do clipe do atalho e quanto o buffer guarda (o maior entre 60 s e a duração escolhida, mais a folga do quadro-chave)
export const clipSecs = () => (clipLengths.includes(S.prefs.clipSecs) ? S.prefs.clipSecs : 30);
const keepMs = () => Math.max(60, clipSecs()) * 1000 + 5000;
export const maxClipSecs = () => Math.max(60, clipSecs());
// onde o clipe vai: 'local' (padrão, só neste aparelho) ou 'post' (sobe e posta no chat da sala, como antes)
// FPS do clipe: 30, 60 (padrão) ou 0 = o da transmissão (até 120)
export const clipFps = () => ([30, 60, 0].includes(S.prefs.clipFps) ? S.prefs.clipFps : 60);
export const clipDest = () => (S.prefs.clipDest === 'post' ? 'post' : 'local');
export const clipKeys = () => [...bufs.keys()];
// diagnóstico (relatório de problema / testes): quantas fontes de áudio entram no clipe de cada transmissão
export const clipInfo = (key) => { const b = bufs.get(key); return b && { hasAudio: !!b.hasAudio, audioSources: b.mixer?.size ?? (b.hasAudio ? 1 : 0), fps: b.fps, maxFps: b.maxFps, limiter: b.how, bps: b.bps, mime: b.mimeType, native: !!b.native, mode: b.mode, stems: b.mixer?.stems ? { ...b.mixer.stems.st, packs: b.mixer.stems.st.packs.map(l => l.length) } : null, last: b.last || null, error: b.error || null }; };

// audio: fontes de áudio do clipe — o áudio da transmissão e o MICROFONE de quem transmite (só no clipe: na transmissão ao
// vivo a voz continua indo separada, como voz da call). ctx: AudioContext para misturar (sem ele, usa só a primeira fonte).
// De onde vem o vídeo do clipe (o áudio é sempre gravado aqui):
// - opts.native: a sua transmissão está indo pelo programa nativo do app desktop: os quadros que ele já comprimiu
//   (clipbuf.js createNativeBuffer) — sem capturar e comprimir a tela de novo
// - opts.tap (voice.screenTap): a transmissão de outra pessoa: os quadros comprimidos como chegam do servidor
//   (createTapBuffer) — sem recomprimir o vídeo decodificado
// - nenhum dos dois (ou não deu): MediaRecorder grava e comprime o vídeo da tela (createBuffer), como sempre
const vsig = (stream) => stream.getVideoTracks().map(t => t.id).join(',');
export function startBuffer(key, stream, audio = [], ctx = null, opts = {}) {
  const sources = (Array.isArray(audio) ? audio : [audio]).filter(x => x?.stream || x?.getAudioTracks), cur = bufs.get(key);
  const mode = opts.native ? 'native' : opts.tap ? 'tap' : 'rec';
  const same = cur && cur.mode === mode && cur.keep === keepMs() && (mode === 'native' || mode === 'tap' && cur.tap === opts.tap
    || mode === 'rec' && cur.stream === stream && cur.vsig === vsig(stream) && cur.hw === (S.prefs.clipHw !== false) && cur.maxFps === clipFps());
  // tap que não deu (navegador sem o encaixe, codec diferente): fica no MediaRecorder sem tentar de novo a cada redesenho
  const fellBack = cur && mode === 'tap' && cur.mode === 'rec' && cur.tapFailed === opts.tap && cur.stream === stream && cur.keep === keepMs();
  if (same || fellBack) { cur.stream = stream; cur.mixer?.set(sources); return; } // áudio mudou (microfone trocado, chegou depois): só remistura, sem perder o que já foi gravado
  if (cur) stopBuffer(key);
  const mixer = ctx ? createMixer(ctx, { stems: touchOnly() ? 0 : keepMs() }) : null; // faixas separadas: só no computador
  mixer?.set(sources);
  const hw = S.prefs.clipHw !== false, audioIn = mixer ? mixer.stream : sources.map(s => s.stream || s).find(s => s.getAudioTracks().length), stems = mixer?.stems;
  let b = mode === 'native' ? createNativeBuffer(audioIn, { keep: keepMs(), stems }) : mode === 'tap' ? createTapBuffer(opts.tap, audioIn, { keep: keepMs(), stems }) : null;
  if (b) b.mode = mode;
  else if (mode !== 'native') {
    b = createBuffer(new MediaStream(stream.getVideoTracks()), audioIn, { keep: keepMs(), hw, maxFps: clipFps(), stems });
    if (b) { b.mode = 'rec'; if (mode === 'tap') b.tapFailed = opts.tap; }
  }
  if (!b) { mixer?.stop(); return; }
  Object.assign(b, { stream, vsig: vsig(stream), mixer, hw });
  if (mixer) Object.defineProperty(b, 'hasAudio', { get: () => mixer.had });
  b.onEnd = () => { if (bufs.get(key) === b) { bufs.delete(key); mixer?.stop(); } };
  bufs.set(key, b);
}
export function stopBuffer(key) { const b = bufs.get(key); bufs.delete(key); b?.stop(); b?.mixer?.stop(); }
export const stopAllBuffers = () => [...bufs.keys()].forEach(stopBuffer);
export const pruneBuffers = (live) => [...bufs.keys()].forEach(k => { if (!live.has(k)) stopBuffer(k); });

const p2 = (n) => String(n).padStart(2, '0');
const stampTitle = (who) => { const d = new Date(); return `${who} — ${p2(d.getDate())}/${p2(d.getMonth() + 1)} ${p2(d.getHours())}:${p2(d.getMinutes())}`; };
// envia o vídeo e posta no canal (o servidor também guarda na galeria do servidor). Devolve true se deu certo.
// quality: 'light' (padrão: compactado aqui antes, videolight.js; se não der ou não compensar, vai o original) ou
// 'original'. O clipe guardado no aparelho não muda. Um envio por vez (a placa de vídeo comprime um de cada vez).
let queue = Promise.resolve();
export function postClip(blob, opts) { const box = sendBox(opts.title || stampTitle(opts.who)), p = queue.then(() => send(blob, opts, box)); queue = p.catch(() => { }); return p; }
async function send(blob, { channelId, secs, streamerId, hasAudio = true, title, who, quiet, quality = 'light', mix }, box) {
  const d = new Date(), name = `clipe-${secs}s-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}.webm`;
  try {
    // nada sobe com as faixas separadas escondidas; com volume escolhido no editor, sobe a mistura refeita nele
    if (mix) box.set('Preparando…'); blob = mix ? await (await import('./clipmix.js')).finalClip(blob, mix) : await plainClip(blob);
    const max = await maxUpload(), orig = blob.size;
    if (quality !== 'original') { box.set('Preparando…'); blob = (await lightClip(blob, secs, { max, signal: box.signal, onProgress: (p) => box.set('Deixando mais leve…', p) })) || blob; }
    if (blob.size > max) throw new Error(`o vídeo passa do limite do servidor (${Math.round(max / 1048576)} MB)`);
    // em pedaços, com o andamento na tela, continuando de onde parou se a conexão oscilar (um clipe longo passa do limite
    // de 100 MB por pedido do Cloudflare)
    const label = `Enviando ${mbTxt(blob.size)}${blob.size < orig ? ` (era ${mbTxt(orig)})` : ''}…`;
    box.set(label, 0);
    const r = await uploadFile(new File([blob], name, { type: 'video/webm' }), { signal: box.signal, onProgress: (p) => box.set(label, p), onWait: (w) => w && box.set('Sem conexão: continua quando voltar') });
    if (box.signal.aborted) throw new Error('Envio cancelado');
    box.lock();
    const t = title || stampTitle(who); // nome padrão distinto (dá para renomear na galeria)
    await api('POST', `/channels/${channelId}/clips`, { url: r.url, name: r.name, size: r.size, secs, streamer_id: streamerId, has_audio: hasAudio, title: t });
    if (!quiet) toast(hasAudio ? 'Clipe postado no chat' : 'Clipe postado, mas sem áudio: esta transmissão não está enviando som.', !hasAudio);
    return true;
  } catch (e) { if (box.signal.aborted) toast('Envio cancelado'); else toast('Falha ao enviar o clipe: ' + e.message, true); return false; }
  finally { box.done(); }
}
const mbTxt = (n) => (n >= 10485760 ? Math.round(n / 1048576) : (n / 1048576).toFixed(1).replace('.', ',')) + ' MB';

// guarda no aparelho (padrão) ou posta no chat da sala, conforme Configurações → Clipes
// auto: clipe automático (autoclip.js) — sempre fica no aparelho, nunca posta sozinho
async function keepClip(blob, { channelId, secs, streamerId, hasAudio, title, who, game, guildId, auto, mix }) {
  if (clipDest() === 'post' && !auto) return postClip(blob, { channelId, secs, streamerId, hasAudio, title, who, mix });
  try {
    await addLocalClip({ blob, title: title || (auto ? 'Automático: ' : '') + stampTitle(who), secs, streamerId, who, game: game || '', hasAudio, guildId: guildId || null, channelId, ...(auto ? { auto } : {}), ...(mix ? { mix } : {}) });
    // "Mandar para a turma" no próprio aviso: compartilhar sem ir ao + do campo de mensagem
    let sent = false;
    const share = h('button.btn.green.sm', { style: { marginLeft: '10px' }, onclick: () => { if (sent) return; sent = true; document.getElementById('toast')?.remove(); postClip(blob, { channelId, secs, streamerId, hasAudio, title, who, mix }); } }, 'Mandar para a turma');
    toast(h('span', { style: { display: 'inline-flex', alignItems: 'center' } }, auto ? 'Clipe automático salvo neste aparelho.' : hasAudio ? 'Clipe salvo neste aparelho.' : 'Clipe salvo neste aparelho, mas sem áudio.', share), !hasAudio, 8000);
    return true;
  } catch (e) { toast('Não consegui guardar o clipe neste aparelho: ' + (e?.message || 'sem espaço'), true); return false; }
}

// corta os últimos `secs` segundos e guarda (ou posta).
// onCaptured(ok, motivo): chamado logo depois do corte (local, instantâneo), antes de guardar — é a hora do aviso "capturado"
export async function saveClip(key, secs, { channelId, who, game, guildId, onCaptured, auto }) {
  const b = bufs.get(key);
  if (!b) { onCaptured?.(false, 'Os clipes não estão ligados'); return auto ? null : toast('Ative os clipes primeiro.', true); }
  const blob = await b.cut(secs);
  if (!blob) { onCaptured?.(false, 'Ainda não há vídeo suficiente gravado'); return auto ? null : toast('Ainda não há vídeo suficiente gravado. Aguarde alguns segundos.', true); }
  onCaptured?.(true);
  return keepClip(blob, { channelId, secs, streamerId: key.slice(2), hasAudio: !!b.hasAudio, who, game, guildId, auto });
}

// pega o que estiver gravado (até a maior duração) e abre o editor para escolher o trecho antes de guardar/postar
export async function saveClipTrim(key, { channelId, who, game, guildId }) {
  const b = bufs.get(key);
  if (!b) return toast('Ative os clipes primeiro.', true);
  const blob = await b.cut(maxClipSecs());
  if (!blob) return toast('Ainda não há vídeo suficiente gravado. Aguarde alguns segundos.', true);
  const base = { channelId, streamerId: key.slice(2), hasAudio: !!b.hasAudio, who, game, guildId };
  const local = clipDest() === 'local';
  trimMod.call('openTrimmer', new Uint8Array(await blob.arrayBuffer()), { title: stampTitle(who), mine: base.streamerId === S.me.id, action: local ? 'Salvar no aparelho' : 'Postar clipe',
    secondary: local ? { label: 'Postar no chat da sala', fn: ({ blob: cut, secs, title, mix }) => postClip(cut, { ...base, secs, title, mix }) } : null,
    onSave: ({ blob: cut, secs, title, mix }) => keepClip(cut, { ...base, secs, title, mix }) });
}
