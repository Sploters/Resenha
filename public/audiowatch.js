// Vigia do envio de áudio (microfone e som da transmissão), a cada 5 s na chamada pelo servidor de mídia (SFU).
// Caso real (14/12, Windows 10, Valorant, dois monitores): a transmissão caiu, o microfone ficou mudo para os outros e a
// transmissão nova veio sem som, até a pessoa sair e entrar na sala. Nada avisava: deste lado tudo parecia ligado.
// Aqui só a decisão (sem navegador, testada em scripts/audio-watch-unit-test.mjs); quem age é public/voice.js audioWatch:
// - 'produce': o produtor sumiu (deste lado ou no servidor) em 2 leituras seguidas -> manda de novo (os outros recebem o
//   produtor novo e voltam a ouvir). Duas leituras: um produtor que está nascendo (transmissão começando) não conta.
// - 'reconnect': o produtor existe nos dois lados, mas nenhum pacote chega ao servidor em 3 leituras (~15 s) -> refaz a
//   conexão de mídia sem sair da sala.
// Até 4 consertos em 5 min: se nem assim volta, não fica refazendo em laço.
// sources: { mic|screenaudio: { live, prod, paused } } (live: há trilha ao vivo para mandar; prod: produtor aberto aqui)
// server: { mic|screenaudio: { packets, paused } } com só os produtores de áudio abertos no servidor; null = sem resposta
export const AW_MISS = 2, AW_STUCK = 3, AW_MAX = 4, AW_WINDOW_MS = 300e3;
export const newAudioWatch = () => ({ last: {}, miss: {}, fixes: [] });
export function audioWatchStep(w, sources, server, now = Date.now()) {
  if (!server || typeof server !== 'object') return null; // sem resposta do servidor: não dá para saber, não mexe
  for (const [src, s] of Object.entries(sources)) {
    if (!s?.live) { delete w.last[src]; w.miss[src] = 0; continue; }
    const sv = server[src];
    if (!s.prod || !sv) {
      delete w.last[src];
      if ((w.miss[src] = (w.miss[src] || 0) + 1) < AW_MISS) continue;
      w.miss[src] = 0; return budget(w, now) ? { act: 'produce', src } : null;
    }
    w.miss[src] = 0;
    if (s.paused || sv.paused) { delete w.last[src]; continue; } // pausado de propósito (moderação): sem pacotes é o normal
    let prev = w.last[src]; const n = +sv.packets || 0;
    // menos pacotes que na leitura anterior: é outro produtor (a transmissão parou e recomeçou entre duas leituras, trocou de
    // fonte), contando do zero. Comparado com o velho ele parecia parado até passar a contagem dele, e a conexão inteira era
    // refeita à toa ~10 s depois (voz e vídeo cortavam e o clipe em gravação se perdia)
    if (prev && n < prev.n) prev = null;
    if (prev && n <= prev.n) {
      if (++prev.stuck < AW_STUCK) continue;
      delete w.last[src]; return budget(w, now) ? { act: 'reconnect', src } : null;
    }
    w.last[src] = { n, stuck: 0 };
  }
  return null;
}
function budget(w, now) {
  w.fixes = w.fixes.filter(t => now - t < AW_WINDOW_MS);
  if (w.fixes.length >= AW_MAX) return false;
  w.fixes.push(now); return true;
}
