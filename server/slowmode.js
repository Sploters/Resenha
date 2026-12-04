// Modo lento por canal: cada pessoa espera um intervalo entre uma mensagem e a próxima naquele canal (5 s a 6 h; 0 =
// desligado, o padrão). Coluna channels.slowmode (segundos). Só quem gerencia o canal muda (server/routes/channels.js).
// Vale em TODOS os caminhos que põem uma mensagem de alguém num canal: a rota de mensagens (texto, resposta, encaminhada,
// anexo, mensagem de voz, mensagem agendada), comentário em post de fórum ou conversa (type 11: segue o intervalo do canal
// pai e conta junto com ele), post novo de fórum, enquete, clipe, anúncio de evento e rolagem da mesa de RPG.
// Quem modera (dono, administrador, gerenciar canais, gerenciar mensagens ou moderar membros) não tem limite.
// - wait(ch, uid): segundos que faltam (0 = pode mandar). Não marca nada: mensagem recusada não reinicia o contador.
// - mark(ch, uid): chame logo depois de gravar a mensagem, no mesmo trecho síncrono da conferência (wait). O Node roda um
//   pedido por vez entre dois "await": dois envios ao mesmo tempo não passam juntos (o 2º já vê a marca do 1º).
// A hora do último envio fica na memória (apagar a mensagem não zera a espera). Depois de reiniciar o servidor, a primeira
// conferência lê a última mensagem (ou post) da pessoa naquele canal no banco.
export const SLOW_MIN = 5, SLOW_MAX = 6 * 3600;
export const SLOW_STEPS = [0, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600];

// valor vindo da tela/API: inteiro 0 ou de 5 a 21600 segundos; qualquer outra coisa -> null (recusado)
export function slowValue(v) {
  if (typeof v !== 'number' && !(typeof v === 'string' && /^\d{1,6}$/.test(v))) return null;
  const n = Number(v);
  return Number.isInteger(n) && (n === 0 || (n >= SLOW_MIN && n <= SLOW_MAX)) ? n : null;
}

// "1 min 30 s", "2 h", "45 s"
export function slowLabel(s) {
  s = Math.max(0, Math.ceil(+s || 0));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return [hh && `${hh} h`, mm && `${mm} min`, ss && `${ss} s`].filter(Boolean).join(' ') || '0 s';
}

export function createSlowMode({ get, exempt, now = () => Date.now() }) {
  const last = new Map(); // `${canal}:${pessoa}` -> hora do último envio aceito
  // o canal cujo intervalo vale: o próprio; comentário em post/conversa (type 11) sem intervalo próprio segue o pai
  const source = (ch) => {
    if (!ch?.guild_id) return null;
    if (ch.slowmode > 0) return ch;
    if (ch.type === 11 && ch.parent_id) { const p = get('SELECT id,guild_id,type,slowmode FROM channels WHERE id=?', ch.parent_id); if (p?.slowmode > 0) return p; }
    return null;
  };
  const fromDb = (src, uid, since) => {
    const m = get(`SELECT MAX(created_at) t FROM messages WHERE author_id=? AND created_at>? AND (type IS NULL OR type=0)
      AND channel_id IN (SELECT id FROM channels WHERE id=? OR parent_id=?)`, uid, since, src.id, src.id)?.t || 0;
    let p = 0; try { p = get('SELECT MAX(created_at) t FROM forum_posts WHERE forum_id=? AND author_id=? AND created_at>?', src.id, uid, since)?.t || 0; } catch { /* sem fórum */ }
    return Math.max(m, p);
  };
  function wait(ch, uid) {
    const src = source(ch); if (!src) return 0;
    if (exempt(src.guild_id, uid)) return 0;
    const k = src.id + ':' + uid, t = now();
    let at = last.get(k);
    if (at === undefined) { at = fromDb(src, uid, t - src.slowmode * 1000); last.set(k, at); }
    const left = at + src.slowmode * 1000 - t;
    return left > 0 ? Math.ceil(left / 1000) : 0;
  }
  function mark(ch, uid) {
    const src = source(ch); if (!src || exempt(src.guild_id, uid)) return;
    last.set(src.id + ':' + uid, now());
    if (last.size > 50000) { const old = now() - SLOW_MAX * 1000; for (const [k, v] of last) if (v < old) last.delete(k); }
  }
  // resposta 429 padrão (o app mostra a contagem com retry_after)
  const refuse = (res, left) => res.status(429).json({ error: `Modo lento: espere ${slowLabel(left)} para mandar outra mensagem neste canal`, retry_after: left, slowmode: true });
  return { wait, mark, refuse, source };
}
