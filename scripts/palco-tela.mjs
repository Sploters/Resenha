// O que quem assiste VÊ no palco (scripts/voz-container-test.mjs e deploy-chamada-test.mjs): o <video> da transmissão
// de aid com imagem (nem preto, nem "conectando") e o maior intervalo entre quadros desenhados na tela
// (requestVideoFrameCallback) = imagem parada de verdade. op 'reset' zera as contas. Devolve { gap, miss, dark, els, n, base }:
// miss = amostras (a cada 50 ms) sem <video> com imagem; dark = amostras bem mais escuras que a 1ª (tela preta);
// els = quantos <video> diferentes apareceram.
export const tela = (P, aid, op) => P.evaluate(([aid, op]) => {
  let W = window.__vw;
  if (!W) {
    W = window.__vw = { el: null, last: 0 }; const cv = document.createElement('canvas'); cv.width = 32; cv.height = 18; const g = cv.getContext('2d', { willReadFrequently: true });
    const lum = (el) => { g.drawImage(el, 0, 0, 32, 18); const d = g.getImageData(0, 0, 32, 18).data; let x = 0; for (let i = 0; i < d.length; i += 4) x += d[i] + d[i + 1] + d[i + 2]; return x / (d.length / 4) / 3; };
    const frames = (el) => { const f = () => { if (W.el !== el) return; const t = performance.now(); if (W.last) W.gap = Math.max(W.gap, t - W.last); W.last = t; el.requestVideoFrameCallback(f); }; el.requestVideoFrameCallback(f); };
    W.reset = () => Object.assign(W, { gap: 0, last: performance.now(), miss: 0, dark: 0, els: 0, n: 0 }); W.reset();
    setInterval(() => {
      const el = document.querySelector('#stage .tile[data-key="s:' + aid + '"] video'); W.n++;
      if (el !== W.el) { W.el = el; if (el) { W.els++; frames(el); } }
      if (!el || !el.isConnected || el.classList.contains('nofr') || el.readyState < 2 || !el.videoWidth) { W.miss++; return; }
      const l = lum(el); if (!W.base) W.base = l; else if (W.base > 8 && l < W.base * 0.35) W.dark++;
    }, 50);
  }
  if (op === 'reset') W.reset();
  return { gap: Math.round(W.gap), miss: W.miss, dark: W.dark, els: W.els, n: W.n, base: Math.round(W.base || 0) };
}, [aid, op]);
// Maior travada da página (a thread principal sem rodar) desde o último reset: nela as contas de mídia lidas pela página
// (getStats) ficam sem amostra, embora o som toque e o vídeo ande (rodam fora dela). Máquina do CI sobrecarregada.
export const travou = (P, op) => P.evaluate((op) => {
  let H = window.__hb;
  if (!H) { H = window.__hb = { last: performance.now(), max: 0 }; setInterval(() => { const t = performance.now(); H.max = Math.max(H.max, t - H.last); H.last = t; }, 20); }
  if (op === 'reset') { H.max = 0; H.last = performance.now(); }
  return Math.round(H.max);
}, op);
// Medidor DENTRO da página: a cada 100 ms lê o getStats de cada consumer de want ([uid, fonte]) e guarda, por mídia, o
// maior intervalo sem nada novo chegar (áudio = bytes, vídeo = quadros decodificados). Medido de fora (puppeteer), uma
// rodada lenta de outro navegador atrasava a amostra de todos e virava "corte" no CI. op 'start' começa; 'stop' devolve
// { 'uid:fonte': ms }.
export const medidor = (P, op, want) => P.evaluate(async ([op, want]) => {
  let M = window.__med;
  if (op === 'start') {
    if (M) M.stop = true;
    const m = M = window.__med = { prog: {}, stop: false };
    (async () => {
      while (!m.stop) {
        const v0 = window.__lc.voice, out = {};
        for (const e of new Set([v0.sfu, v0._mig?.sfu].filter(Boolean).flatMap(s => [...s.consumers.values()]))) {
          if (!e.shown || e.c.closed) continue;
          const k = want.find(([uid, src]) => uid === e.uid && src === e.source); if (!k) continue;
          let v = 0; try { (await e.c.getStats()).forEach(x => { if (x.type === 'inbound-rtp') v += (x.kind === 'video' ? x.framesDecoded : x.bytesReceived) || 0; }); } catch { }
          out[k.join(':')] = (out[k.join(':')] || '') + e.c.id + '/' + v + ' ';
        }
        const t = performance.now();
        for (const [k, v] of Object.entries(out)) { const p = m.prog[k] ||= { last: v, at: t, gap: 0 }; if (v !== p.last) { p.gap = Math.max(p.gap, t - p.at); p.last = v; p.at = t; } }
        await new Promise(r => setTimeout(r, 100));
      }
    })();
    return null;
  }
  if (!M) return {};
  M.stop = true; const t = performance.now(), r = {};
  for (const [k, p] of Object.entries(M.prog)) r[k] = Math.round(Math.max(p.gap, t - p.at));
  return r;
}, [op, want]);
