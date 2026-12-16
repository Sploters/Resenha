// Avisos no celular (ntfy, Web Push e o app Android pelo Firebase; server/push.js) de menção, mensagem direta, ligação
// numa conversa direta e alguém entrando numa call num servidor da pessoa. Cada tipo liga e desliga em Configurações ›
// Bora? e celular (prefs.pushMentions, pushDms, pushCalls, pushVoice; ligados por padrão). Regras, além das do push.js (Não perturbe, horário de silêncio):
// - não avisa quem está com o app aberto na mesma conversa: menção, se alguma tela da pessoa mostra aquele canal agora;
//   call, se ela já está na sala ou alguma tela dela mostra aquele servidor (a lista da sala já aparece ali). Tela
//   escondida (app em segundo plano, aba minimizada) não conta: o app manda VIEW sem canal (public/gateway.js syncView);
// - servidor ou canal silenciado nas notificações da pessoa: nada;
// - menção: só quem foi marcado pelo nome ou teve a mensagem respondida (o @everyone não vai para o celular); no máximo
//   um aviso por canal a cada 30 s;
// - call: quem entrou precisa estar visível para a pessoa (invisível e presença escondida não avisam); no máximo um aviso
//   por servidor a cada 10 min, e conta no limite do dia do push.js;
// - mensagem direta (DM e grupo): todos da conversa menos o autor, com o mesmo intervalo da menção (30 s por conversa;
//   quem foi marcado recebe um aviso só);
// - ligação: quem começa a call numa conversa direta (sala vazia) avisa os outros da conversa que não estão nela.
const muteOn = (v, t) => v === true || (typeof v === 'number' && v > t); // o mesmo de public/state.js
const MENTION_GAP = 30e3, VOICE_GAP = 10 * 60e3, CALL_GAP = 60e3;

export function createPushAlerts({ push, prefsOf, all, get, userPub, looking, lookingGuild, inCall, canJoin, presenceVisible, isInvisible, now = () => Date.now() }) {
  const last = new Map(); // "<uid>:<tipo>:<onde>" -> instante do último aviso
  const gapOk = (k, ms) => {
    const t = now(); if (t - (last.get(k) || 0) < ms) return false;
    last.set(k, t);
    if (last.size > 5000) for (const [x, v] of last) if (t - v > VOICE_GAP) last.delete(x);
    return true;
  };
  const muted = (p, gid, cid) => { const c = p.notifyCfg || {}, t = now(); return (!!gid && muteOn(c[gid]?.muted, t)) || muteOn((c.channels || {})[cid], t); };
  const nameOf = (uid) => userPub(uid)?.display_name || 'Alguém';
  // texto da mensagem para o aviso: menções viram @nome, canais #nome, emojis :nome:
  const plain = (s) => String(s || '').replace(/<@!?(\d{1,24})>/g, (m, id) => '@' + nameOf(id))
    .replace(/<#(\d{1,24})>/g, (m, id) => '#' + (get('SELECT name FROM channels WHERE id=?', id)?.name || 'canal'))
    .replace(/<a?:(\w+):\d+>/g, ':$1:').replace(/\s+/g, ' ').trim();

  // msg: a mensagem salva; ids: quem foi marcado (sem o @everyone) e o autor da mensagem respondida
  function onMention(msg, ch, ids, e2ee) {
    if (!ids?.length) return;
    const g = ch.guild_id ? get('SELECT name FROM guilds WHERE id=?', ch.guild_id) : null;
    const where = g ? `#${ch.name} · ${g.name}` : ch.name || 'Conversa';
    const text = e2ee ? 'Mensagem protegida' : plain(msg.content).slice(0, 300) || 'Mensagem com anexo';
    const path = ch.guild_id ? `/#/${ch.guild_id}/${ch.id}` : `/#/@me/${ch.id}`;
    for (const uid of new Set(ids)) {
      if (!uid || uid === msg.author_id || looking(uid, ch.id)) continue;
      const p = prefsOf(uid) || {};
      if (!push.has(uid, p) || p.pushMentions === false || muted(p, ch.guild_id, ch.id) || !gapOk(`${uid}:m:${ch.id}`, MENTION_GAP)) continue;
      push.send(uid, 'mention', { title: `${nameOf(msg.author_id)} mencionou você`, body: `${where}: ${text}`, tags: 'speech_balloon', path });
    }
  }

  // mensagem nova numa conversa direta (sem servidor): avisa quem participa, menos o autor
  function onDm(msg, ch, e2ee) {
    if (!ch || ch.guild_id) return;
    const g = ch.name ? ch.name : null, text = e2ee ? 'Mensagem protegida' : plain(msg.content).slice(0, 300) || 'Mensagem com anexo';
    for (const { user_id: uid } of all('SELECT user_id FROM dm_participants WHERE channel_id=?', ch.id)) {
      if (!uid || uid === msg.author_id || looking(uid, ch.id)) continue;
      const p = prefsOf(uid) || {};
      if (!push.has(uid, p) || p.pushDms === false || muted(p, null, ch.id) || !gapOk(`${uid}:m:${ch.id}`, MENTION_GAP)) continue;
      push.send(uid, 'dm', { title: g ? `${nameOf(msg.author_id)} em ${g}` : nameOf(msg.author_id), body: text, tags: 'speech_balloon', path: `/#/@me/${ch.id}` });
    }
  }

  // uid acabou de entrar na sala ch; peers: quantos já estavam (0 = começou a call)
  function onVoiceJoin(ch, uid, peers = 1) {
    if (ch && !ch.guild_id) { if (!peers) onDmCall(ch, uid); return; }
    if (!ch?.guild_id || ch.type !== 2 || isInvisible(uid)) return;
    const g = get('SELECT name FROM guilds WHERE id=?', ch.guild_id); if (!g) return;
    for (const { user_id: to } of all('SELECT user_id FROM members WHERE guild_id=?', ch.guild_id)) {
      if (to === uid) continue;
      const p = prefsOf(to) || {};
      if (!push.has(to, p) || p.pushVoice === false || inCall(to) === ch.id || lookingGuild(to, ch.guild_id) || muted(p, ch.guild_id, ch.id)) continue;
      if (!canJoin(to, ch) || !presenceVisible(to, uid) || !gapOk(`${to}:v:${ch.guild_id}`, VOICE_GAP)) continue;
      push.send(to, 'voice', { title: `${nameOf(uid)} entrou em ${ch.name}`, body: `Call em ${g.name} · toque para entrar`, tags: 'loud_sound', path: `/#/${ch.guild_id}/${ch.id}` });
    }
  }
  // ligação numa conversa direta: avisa quem não está na call nem olhando a conversa
  function onDmCall(ch, uid) {
    for (const { user_id: to } of all('SELECT user_id FROM dm_participants WHERE channel_id=?', ch.id)) {
      if (to === uid || inCall(to) === ch.id || looking(to, ch.id)) continue;
      const p = prefsOf(to) || {};
      if (!push.has(to, p) || p.pushCalls === false || muted(p, null, ch.id) || !gapOk(`${to}:c:${ch.id}`, CALL_GAP)) continue;
      push.send(to, 'call', { title: `${nameOf(uid)} está ligando`, body: ch.name ? `Call no grupo ${ch.name} · toque para entrar` : 'Toque para atender', tags: 'telephone_receiver', priority: 5, path: `/#/@me/${ch.id}` });
    }
  }
  // evento de servidor (server/events.js, EVENT_REMINDER): para quem respondeu Vou/Talvez (ou subiu da espera). kind:
  // 'soon' (começa em 30 min), 'start', 'call' (alguém chamou quem ainda não está na sala), 'promoted' (abriu vaga),
  // 'cancelled'. O toque abre a sala do evento (ou o canal do anúncio, ou o servidor). Foi pedido pela pessoa: o servidor
  // silenciado não segura (o Não perturbe e o horário de silêncio do push.js valem)
  function onEvent(uids, ev, kind, by) {
    const g = ev.guild_id ? get('SELECT name FROM guilds WHERE id=?', ev.guild_id) : null, t = String(ev.title || 'Evento').slice(0, 80);
    const title = { soon: `Começa em 30 min: ${t}`, start: `Começou: ${t}`, call: `${by?.display_name || 'Alguém'} está chamando: ${t}`, promoted: `Abriu vaga: você está em ${t}`, cancelled: `Cancelado: ${t}` }[kind];
    if (!title) return;
    const cid = ev.channel_id || ev.announce_id, path = ev.guild_id ? `/#/${ev.guild_id}${cid ? '/' + cid : ''}` : '/';
    const body = [g?.name, kind === 'call' || kind === 'start' ? 'toque para entrar na sala' : ''].filter(Boolean).join(' · ') || 'Evento';
    for (const to of new Set(uids || [])) {
      const p = prefsOf(to) || {};
      if (!push.has(to, p) || p.pushEvents === false) continue;
      push.send(to, 'event', { title, body, tags: 'calendar', priority: kind === 'call' || kind === 'start' ? 5 : 4, path });
    }
  }
  return { onMention, onDm, onVoiceJoin, onEvent };
}
