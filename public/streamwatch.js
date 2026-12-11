// Transmissão travando: o relatório vai sozinho para o servidor (POST /api/rum/stream, server/perf.js), sem ninguém
// precisar abrir "Desempenho" e exportar o .json. A cada 5 s olha:
// - a sua transmissão: enviando bem menos quadros do que captura (o problema que só aparece no PC de quem transmite);
// - a de quem você assiste: perda de pacotes alta ou imagem congelando.
// Quando continua ruim por 30 s seguidos, manda um resumo do último minuto (números do navegador: resolução, FPS, taxa,
// codificador, caminho da conexão, o que o controle da transmissão fez). No máximo um a cada 10 min por transmissão.
// Nada de imagem, som ou mensagem. O administrador vê em GET /api/perf (campo "transmissoes") e em <dados>/stream.log.
import { S } from './state.js';
import { voice } from './gateway.js';
// painel Desempenho (perfpanel.js): só carrega com transmissão na chamada, fora da abertura do app
const perfMod = () => import('./perfpanel.js');
import { UX_VERSION } from './ux.js';

export const SW_TICK = 5000, SW_BAD = 6, SW_GAP = 10 * 60e3, SW_MAX = 6;
const hist = new Map(); // 'host' | 'v:<uid>' -> { reads: [], bad, last }
let sent = 0;
const r1 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
const slot = (k) => { let s = hist.get(k); if (!s) hist.set(k, s = { reads: [], bad: 0, last: 0 }); return s; };
const device = () => (window.lcDesktop ? 'app' : matchMedia('(pointer: coarse)').matches ? 'mobile' : 'desktop');

function post(body) {
  sent++;
  return fetch('/api/rum/stream', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + S.token }, body: JSON.stringify(body) }).catch(() => { });
}
// leitura ruim de novo: conta; 30 s seguidos (e fora do intervalo): manda e zera
function judge(key, read, bad, extra) {
  const s = slot(key); s.reads.push(read); if (s.reads.length > 12) s.reads.shift();
  s.bad = bad ? s.bad + 1 : 0;
  if (s.bad < SW_BAD || sent >= SW_MAX || Date.now() - s.last < SW_GAP) return null;
  s.last = Date.now(); s.bad = 0;
  const body = { device: device(), version: UX_VERSION || null, ua: navigator.userAgent.slice(0, 200), cpus: navigator.hardwareConcurrency || null, reads: s.reads.slice(), ...extra() };
  post(body); return body;
}

export async function streamWatchTick() {
  if (!S.token || !voice?.active) { hist.clear(); return; }
  const out = [];
  // a sua transmissão
  if (voice.screen) {
    const { hostSample, encoderHistory } = await perfMod();
    const read = () => hostSample(performance.now(), 'travada'), x = await (window.__streamWatch?.sample ? window.__streamWatch.sample(read) : read()), want = Math.min(x.asked?.fps || 60, x.fpsCap || 60);
    // tela parada (captura < 10 FPS) não é problema: o navegador só manda quadro quando a imagem muda
    const bad = x.fpsOut != null && (x.fpsCap ?? 0) >= 10 && x.fpsOut < want * 0.6;
    const b = judge('host', { fpsCap: r1(x.fpsCap), fpsOut: r1(x.fpsOut), kbps: Math.round(x.kbps || 0), encMs: r1(x.encMs), limit: x.limit || null, w: x.w || null, h: x.h || null }, bad,
      () => ({ role: 'transmitindo', problema: 'enviando bem menos quadros do que captura', path: x.path, natWhy: x.natWhy || null, encHist: encoderHistory(), encoder: x.encoder || null, hw: x.hwEncoder ?? null, via: x.via || null, rtt: r1(x.rtt), asked: x.asked || null, gov: x.gov || null, layers: x.layers || null }));
    if (b) out.push(b);
  } else hist.delete('host');
  // as transmissões que você está assistindo
  for (const [uid, p] of voice.peers || []) {
    const watching = [...(p.consumers?.values?.() || [])].includes('screen');
    const key = 'v:' + uid; if (!watching) { hist.delete(key); continue; }
    const st = await voice.streamStats(uid); if (!st) continue;
    const { noteFreezes, freezeTimes } = await perfMod();
    noteFreezes(uid, st); // hora de cada travamento (painel Desempenho e este relatório)
    const prev = slot(key).reads.at(-1), froze = prev && st.freezes != null && prev.freezes != null ? st.freezes - prev.freezes : 0;
    const bad = (st.loss ?? 0) > 5 || froze >= 2;
    const b = judge(key, { fps: st.fps ?? null, kbps: st.kbps ?? null, loss: st.loss ?? null, freezes: st.freezes ?? null, w: st.w || null, h: st.h || null, layer: st.layer ?? null }, bad,
      () => ({ role: 'assistindo', streamer: uid, problema: froze >= 2 ? 'imagem congelando' : 'perda de pacotes alta', tunnel: !!st.tunnel, decoder: st.decoder || null, rtt: r1(st.rtt), layerPref: st.layerPref ?? null, travamentos: freezeTimes(uid).slice(-12) }));
    if (b) out.push(b);
  }
  return out;
}

// testes e diagnóstico pelo console: o que o vigia está vendo
window.__streamWatch = { hist, tick: streamWatchTick, sample: null }; // sample(ler): os testes trocam a leitura
let busy = false;
setInterval(() => { if (busy) return; busy = true; streamWatchTick().catch(() => { }).finally(() => { busy = false; }); }, SW_TICK);
