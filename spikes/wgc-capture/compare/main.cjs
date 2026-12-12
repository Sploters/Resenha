// Lado Chromium da comparação (spikes/wgc-capture/compare/medir.mjs): uma janela escondida do Electron captura o monitor
// principal pelo caminho do Chromium (desktopCapturer + getUserMedia, o mesmo serviço de captura que o app usa), em
// 1920x1080 a até 60 quadros/s, e lê cada quadro (MediaStreamTrackProcessor), sem codificar nem mostrar. CAP=0 abre a
// mesma janela sem capturar (linha de base). Escreve "inicio" quando a captura começa e, no fim, uma linha JSON.
const { app, BrowserWindow, desktopCapturer } = require('electron');
const SECS = +(process.env.SECS || 60), CAP = process.env.CAP !== '0';
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, contextIsolation: true, sandbox: true } });
  await w.loadFile(require('path').join(__dirname, 'vazio.html')); // arquivo local: contexto seguro, onde existe mediaDevices
  const src = CAP ? (await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }))[0]?.id : null;
  const page = async (id, secs) => {
    const out = { fps: 0, quadros: 0, tamanho: '' };
    if (!id) { await new Promise(r => setTimeout(r, (secs + 4) * 1000)); return out; }
    const st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxWidth: 1920, maxHeight: 1080, maxFrameRate: 60 } } });
    const tr = st.getVideoTracks()[0], rd = new MediaStreamTrackProcessor({ track: tr }).readable.getReader();
    let n = 0, t0 = 0, stop = false;
    setTimeout(() => { t0 = performance.now(); n = 0; }, 2000); // 2 s de aquecimento
    setTimeout(() => { stop = true; }, (secs + 4) * 1000);
    while (!stop) { const { value, done } = await rd.read(); if (done) break; if (!out.tamanho) out.tamanho = value.displayWidth + 'x' + value.displayHeight; value.close(); n++; }
    out.quadros = n; out.fps = +(n / ((performance.now() - t0) / 1000)).toFixed(1);
    tr.stop(); return out;
  };
  const run = w.webContents.executeJavaScript(`(${page.toString()})(${JSON.stringify(src)}, ${SECS})`);
  setTimeout(() => process.stdout.write('inicio\n'), 3000);
  const r = await run.catch(e => ({ erro: String(e?.message || e) }));
  process.stdout.write(JSON.stringify(r) + '\n');
  app.exit(0);
});
