// "Todo mundo pronto?" numa sala de voz (como o "ready check" dos jogos competitivos): alguém da chamada pergunta, cada
// um responde Sim ou Não em até 30 s e todos veem, ao vivo, quem disse Sim, quem disse Não e quem falta. Termina quando
// todos responderam ou o prazo acaba; aí quem não respondeu fica como "não respondeu" (diferente de "Não").
// - uma verificação por vez por sala; precisa de 3 ou mais pessoas na chamada (bots não contam);
// - entram na lista as pessoas que estavam na chamada na hora da pergunta; quem pergunta já entra como Sim;
// - quem sai da chamada no meio sai da lista; quem entra no meio vê a pergunta, mas não entra nela;
// - contra spam: além do limite de mensagens do gateway (WS_RATE), cada pessoa só pergunta de novo depois de 10 s.
// Estado só em memória: some junto com a sala. Gateway: READY_CHECK { start: true } | { answer: 'yes' | 'no', id };
// o servidor manda READY_CHECK (estado inteiro) para a sala e READY_CHECK_ERR { code } para quem errou.
// Cliente: public/readycheck.js. Teste: scripts/readycheck-test.mjs.
// Quem entra na chamada só recebe a verificação aberta (um resultado antigo não reaparece); quem volta de uma queda
// (VOICE_RESUME) recebe também um fim recente (até READY_RESULT_MS, o tempo que o resultado fica na tela) ou { none }.
export const READY_MS = 30000, READY_MIN = 3, READY_COOLDOWN_MS = 10000, READY_RESULT_MS = 8000;

// members(c): ids de quem está na sala agora (sem bots); roomSend(c, tipo, dados): manda para todos da sala
export function createReadyCheck({ members, roomSend, now = () => Date.now(), timers = { set: setTimeout, clear: clearTimeout }, ms = READY_MS, cooldown = READY_COOLDOWN_MS }) {
  const checks = new Map(); // sala -> { id, by, ends, members, answers: { uid: 'yes' | 'no' }, done, timer }
  const lastAsk = new Map(); // pessoa -> quando perguntou por último
  let seq = 0;
  const view = (c, k) => ({
    channel_id: c, id: k.id, by: k.by, total_ms: ms, left_ms: k.done ? 0 : Math.max(0, k.ends - now()), members: k.members, answers: k.answers, done: k.done,
    ...(k.done ? { missing: k.members.filter(u => !k.answers[u]), ended_ms: now() - k.doneAt } : {}),
  });
  const push = (c, k) => roomSend(c, 'READY_CHECK', view(c, k));
  const allIn = (k) => k.members.every(u => k.answers[u]);
  function finish(c, k) { if (k.done) return; k.done = true; k.doneAt = now(); timers.clear(k.timer); push(c, k); }
  // devolve null (deu certo) ou o código do erro: notin | few | busy | cooldown | closed | notincluded | bad
  function op(c, uid, d) {
    const k = checks.get(c);
    if (d?.start === true) {
      const list = members(c);
      if (!list.includes(uid)) return 'notin';
      if (list.length < READY_MIN) return 'few';
      if (k && !k.done) return 'busy';
      if (now() - (lastAsk.get(uid) ?? -Infinity) < cooldown) return 'cooldown';
      lastAsk.set(uid, now());
      const n = { id: ++seq, by: uid, ends: now() + ms, members: [...list], answers: { [uid]: 'yes' }, done: false };
      n.timer = timers.set(() => finish(c, n), ms); n.timer?.unref?.();
      checks.set(c, n); push(c, n);
      return null;
    }
    if (d?.answer === 'yes' || d?.answer === 'no') {
      if (!k || k.done || (d.id !== undefined && d.id !== k.id)) return 'closed';
      if (!k.members.includes(uid)) return 'notincluded';
      if (k.answers[uid] === d.answer) return null;
      k.answers[uid] = d.answer;
      if (allIn(k)) finish(c, k); else push(c, k);
      return null;
    }
    return 'bad';
  }
  // saiu da chamada: sai da lista (e, se só faltava ele, a verificação termina)
  function onLeave(c, uid) {
    const k = checks.get(c); if (!k || k.done || !k.members.includes(uid)) return;
    k.members = k.members.filter(u => u !== uid); delete k.answers[uid];
    if (!k.members.length) return drop(c);
    if (allIn(k)) finish(c, k); else push(c, k);
  }
  // a sala esvaziou
  function drop(c) { const k = checks.get(c); if (k) timers.clear(k.timer); checks.delete(c); }
  setInterval(() => { const old = now() - 60 * 60e3; for (const [u, t] of lastAsk) if (t < old) lastAsk.delete(u); }, 10 * 60e3).unref?.();
  // estado para quem chega: a verificação aberta ou, com recentMs, uma que terminou há menos que isso; senão null
  function state(c, recentMs = 0) {
    const k = checks.get(c);
    return k && (!k.done || now() - k.doneAt < recentMs) ? view(c, k) : null;
  }
  return { op, onLeave, drop, state };
}
