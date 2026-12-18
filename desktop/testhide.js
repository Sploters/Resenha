// Testes e medições no Windows (LC_TEST_APPDATA, posto por todo script que abre o app): nenhuma janela do app aparece na
// tela de quem usa o PC. Antes, cada teste ou medição abria o app de verdade na tela, roubando o foco.
//   - toda janela nasce escondida e, ao "aparecer", fica fora da tela (x,y = -16000), sem ícone na barra de tarefas,
//     sem pegar o foco (show vira showInactive; focus, moveTop e piscar o ícone não fazem nada). Não é -32000: o
//     Windows usa essa posição para janela minimizada;
//   - toda página muda (setAudioMuted), mesmo se o script esquecer o --mute-audio;
//   - sem ícone na bandeja, sem o painel "quem está falando" por cima de jogos, sem avisos do Windows (notificações),
//     sem abrir links no navegador e sem caixas de diálogo (respondem "cancelar");
//   - a página continua visível para o Chromium (o main.js já desliga a desaceleração de janela coberta:
//     CalculateNativeWinOcclusion e disable-backgrounding-occluded-windows), então quadros, timers e medidas seguem iguais;
//   - se o script que abriu o app morrer sem fechá-lo (teste que falhou no meio), o app fecha sozinho em ~1 s.
// No Linux (CI, com xvfb) nada muda. LC_TEST_SHOW=1 mostra as janelas (só para depurar à mão).
const OFF = -16000;
const on = process.platform === 'win32' && !!process.env.LC_TEST_APPDATA && process.env.LC_TEST_SHOW !== '1';
// trava: no Windows, o app sem instalar (o Electron de desktop/node_modules, que neste PC só testes e medições abrem) nem
// começa sem LC_TEST_APPDATA, porque a janela apareceria na tela de quem usa o PC. O app instalado (isPackaged) e o CI
// (Linux) não mudam; TESTES_COM_JANELA=1 (a mesma do scripts/comjanela.mjs) abre com janela mesmo assim.
const semTrava = process.platform === 'win32' && !process.env.LC_TEST_APPDATA && process.env.TESTES_COM_JANELA !== '1';

function hideWindow(w) {
  const keep = () => {
    if (w.isDestroyed()) return;
    const b = w.getBounds(); // folga: com a escala do Windows (125%…) a posição volta arredondada
    if (b.x > OFF / 2 || b.y > OFF / 2) w.setBounds({ x: OFF, y: OFF, width: b.width, height: b.height });
  };
  try { w.setSkipTaskbar(true); keep(); } catch { /* janela já fechada */ }
  w.show = () => { keep(); w.showInactive(); w.setSkipTaskbar(true); }; // de novo depois de mostrar: o Windows pode recriar o botão
  for (const m of ['focus', 'moveTop', 'flashFrame', 'center', 'maximize', 'setFullScreen']) w[m] = () => { };
  w.setBounds = ((set) => (b) => set.call(w, { ...b, x: OFF, y: OFF }))(w.setBounds);
  w.setPosition = () => { };
  w.on('move', keep);
}

function install(app, exit = (c) => process.exit(c)) {
  if (semTrava && !app.isPackaged) {
    console.error('app sem instalar no Windows: só abre escondido (LC_TEST_APPDATA, ver desktop/testhide.js); com janela, TESTES_COM_JANELA=1');
    return exit(1); // antes de qualquer janela: o main.js chama install() logo no começo
  }
  if (!on) return;
  app.on('browser-window-created', (_e, w) => hideWindow(w));
  // som: toda página do app nasce muda, além do --mute-audio de cada script (teste nenhum toca som no PC). A medida do
  // que iria para o alto-falante (scripts/audio-parado-smoke-test.mjs) é feita na página e não muda
  app.on('web-contents-created', (_e, wc) => { try { wc.setAudioMuted(true); } catch { /* já fechada */ } });
  // nada de fora do app na tela: link não abre o navegador de quem usa o PC; caixa de diálogo responde "cancelar" sozinha
  let shell, dialog; try { ({ shell, dialog } = require('electron')); } catch { /* fora do Electron (teste de unidade) */ }
  if (shell) try { shell.openExternal = async (u) => { console.log('(teste oculto) não abre ' + u); }; } catch { /* só leitura */ }
  if (dialog) try {
    dialog.showMessageBox = async (a, b) => { const o = b || a || {}; return { response: o.cancelId ?? o.defaultId ?? 0, checkboxChecked: false }; };
    dialog.showErrorBox = (t, m) => console.error('(teste oculto) erro: ' + t + ' ' + m);
  } catch { /* só leitura */ }
  const parent = process.ppid;
  setInterval(() => { try { process.kill(parent, 0); } catch (e) { if (e.code !== 'EPERM') app.exit(0); } }, 1000).unref();
}

module.exports = { on, install, OFF };
