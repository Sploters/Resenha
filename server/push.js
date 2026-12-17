// Aviso no celular pelo ntfy (https://ntfy.sh): cada pessoa escolhe um tópico próprio em Configurações → Notificações
// (prefs.pushTopic, guardado nas preferências da conta) e assina esse tópico no app do ntfy (Android/iPhone).
//
// Só os avisos que importam: "Bora?" (chamaram a turma, formou, começou), convite direto para a chamada, menção e alguém
// entrando numa call de um servidor dela (server/pushalerts.js). Regras:
// - só quando a pessoa NÃO está com o Resenha aberto (no app ela já recebe o aviso na tela); menção e call vão mesmo com o
//   app aberto em outra conversa (quem chama já pulou quem está olhando aquela conversa);
// - Não perturbe: nada;
// - cada tipo pode ser desligado (prefs.pushBora, prefs.pushInvites; ligados por padrão quando há tópico);
// - orçamento: no máximo PER_DAY avisos por pessoa a cada 24 h (o convite direto não conta: é para ela);
// - o servidor do ntfy é o da instalação (NTFY_URL, padrão https://ntfy.sh): a pessoa não escolhe endereço (o servidor
//   do Resenha não faz pedido para um endereço qualquer digitado por alguém).
// O conteúdo passa pelo servidor do ntfy: o texto é curto (quem, o jogo, a sala) e o tópico, aleatório, é a senha.
// O mesmo aviso, com as mesmas regras e interruptores, vai também para os aparelhos que ativaram o Web Push (iPhone com o
// site na Tela de Início, navegadores): server/webpush.js (web); e para o app Android com o Firebase configurado:
// server/fcm.js (fcm). A pessoa pode ter um caminho só, ou vários.
// Falhou (sem rede, ntfy ou serviço de push fora): server/pushqueue.js tenta de novo com espera crescente e, depois de
// poucas vezes, descarta como "venenoso" (registrado), sem segurar os outros avisos; a fila sobrevive a um reinício.
import { quietNow } from '../public/quiet.js';
import { createPushQueue } from './pushqueue.js';
export const PER_DAY = 8;
export const TOPIC_RE = /^[A-Za-z0-9_-]{12,64}$/;

export function createPush({ prefsOf, isOnline, inUse = () => false, statusOf = () => 'online', publicUrl = () => process.env.PUBLIC_URL, log = console.log, now = () => Date.now(), fetchFn = (...a) => fetch(...a), web = null, fcm = null, dataDir = null, queueEvery = 10e3 }) {
  const base = () => String(process.env.NTFY_URL || 'https://ntfy.sh').replace(/\/+$/, '');
  const sent = new Map(); // uid -> [instantes] das últimas 24 h
  const budgetOk = (uid) => { const t = now(), list = (sent.get(uid) || []).filter(x => t - x < 864e5); sent.set(uid, list); return list.length < PER_DAY; };
  // publicação em JSON (POST na raiz do servidor do ntfy): título e texto em UTF-8, sem os limites de cabeçalho HTTP
  async function post(topic, { title, body, click, tags, priority }) {
    const r = await fetchFn(base() + '/', { method: 'POST', signal: AbortSignal.timeout(8000), headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic, title: String(title || 'Resenha').slice(0, 120), message: String(body || '').slice(0, 400), ...(tags ? { tags: String(tags).split(',') } : {}), ...(priority ? { priority } : {}), ...(click ? { click } : {}) }) });
    if (!r.ok) throw Object.assign(new Error('ntfy respondeu ' + r.status), { status: r.status });
  }
  const queue = createPushQueue({ dataDir, log, now, every: queueEvery,
    attempt: (it) => { const d = it.via === 'app' ? fcm : it.via === 'web' ? web : null; return it.via === 'ntfy' ? post(it.topic, it.payload) : d ? d.retry(it.endpoint, it.payload, it.opts) : Promise.resolve(); } });
  const hasTopic = (p) => !!p.pushTopic && TOPIC_RE.test(String(p.pushTopic));
  const webUrl = (path) => String(path || '/').replace(/^\/channels\/(.+)$/, '/#/$1'); // o app abre a conversa pelo #/servidor/canal
  const clickUrl = (path) => { const u = publicUrl(); return u ? String(u).replace(/\/+$/, '') + (path || '/') : undefined; }; // endereço oficial (server/siteurl.js)
  return {
    // a pessoa recebe aviso no celular por algum caminho (tópico do ntfy, aparelho com Web Push ou app com o Firebase)?
    has: (uid, p = prefsOf(uid) || {}) => hasTopic(p) || !!web?.has(uid) || !!fcm?.has(uid),
    // kind: 'bora' | 'invite' | 'watch' | 'reminder' | 'mention' | 'dm' | 'call' | 'voice' | 'event'. tag do aviso: tipo + conversa (um aviso
    // de outra conversa não some no lugar deste; o mesmo da mesma conversa é trocado pelo mais novo). Devolve true se mandou.
    send(uid, kind, msg) {
      const p = prefsOf(uid) || {}, topic = hasTopic(p) && p.pushTopic, devs = [['web', web], ['app', fcm]].filter(([, d]) => d?.has(uid));
      if (!topic && !devs.length) return false;
      if (kind === 'bora' && p.pushBora === false) return false;
      if (kind === 'invite' && p.pushInvites === false) return false;
      if (kind === 'watch' && p.pushWatch === false) return false; // sino na sala de voz (server/voicewatch.js)
      if (kind === 'reminder' && p.pushReminders === false) return false; // "Me lembre disso" (server/reminders.js)
      if (kind === 'mention' && p.pushMentions === false) return false; // marcaram você ou responderam a sua mensagem
      if (kind === 'voice' && p.pushVoice === false) return false; // alguém entrou numa call de um servidor seu
      if (kind === 'dm' && p.pushDms === false) return false; // mensagem direta (DM e grupo)
      if (kind === 'call' && p.pushCalls === false) return false; // ligação numa conversa direta
      if (kind === 'event' && p.pushEvents === false) return false; // evento de servidor em que ela respondeu Vou/Talvez (server/events.js)
      const anyOpen = kind === 'mention' || kind === 'voice' || kind === 'dm' || kind === 'call' || kind === 'event'; // o app Android em segundo plano segue conectado: estes vão mesmo assim
      if ((!anyOpen && isOnline(uid)) || statusOf(uid) === 'dnd') return false;
      // mensagem e menção com a pessoa usando o Resenha em outro aparelho agora (janela em foco e mexida nos últimos 2 min,
      // evento ACTIVE): o aviso já aparece ali; o celular vibrando junto era aviso em dobro. Parou de mexer, volta a avisar.
      // A opção "Silenciar quando estiver em outro aparelho" desligada mantém os dois. Ligação continua tocando em todos.
      if ((kind === 'dm' || kind === 'mention') && p.quietElsewhere !== false && inUse(uid)) return false;
      if ((kind === 'bora' || kind === 'invite' || anyOpen) && quietNow(p)) return false; // horário de silêncio (public/quiet.js); lembrete e sino foram pedidos pela pessoa
      const free = kind === 'invite' || kind === 'reminder' || kind === 'mention' || kind === 'dm' || kind === 'call' || kind === 'event'; // pedidos da própria pessoa: não gastam o limite do dia
      if (!free && !budgetOk(uid)) return false;
      if (!free) sent.get(uid).push(now());
      if (topic) { const payload = { ...msg, click: msg.click || clickUrl(msg.path) }; post(topic, payload).catch(e => { log(`[celular] aviso não enviado: ${e.message}`); queue.failed({ via: 'ntfy', kind, topic, payload }, e); }); }
      // call e convite perdem o sentido em pouco tempo: o serviço de push não entrega depois de 15 min (Bora: 2 h)
      if (devs.length) {
        const payload = { title: String(msg.title || 'Resenha').slice(0, 120), body: String(msg.body || '').slice(0, 400), url: webUrl(msg.path), tag: (kind + ':' + String(msg.path || '')).slice(0, 120) }, opts = { ttl: kind === 'call' ? 120 : kind === 'voice' || kind === 'invite' ? 900 : kind === 'bora' || kind === 'event' ? 7200 : 86400, ...(kind === 'call' ? { channel: 'chamadas' } : {}) };
        for (const [via, d] of devs) d.send(uid, payload, opts, (endpoint, e) => queue.failed({ via, kind, endpoint, payload, opts }, e)).catch(e => log(`[celular] aviso ${via} não enviado: ${e.message}`));
      }
      return true;
    },
    // botão "Testar" das Configurações: manda na hora (sem as regras acima); erro volta para a pessoa ver
    test(uid, topic) {
      if (!TOPIC_RE.test(String(topic || ''))) return Promise.reject(new Error('Tópico inválido: use de 12 a 64 letras, números, - ou _'));
      return post(topic, { title: 'Resenha', body: 'Pronto! Os avisos do Resenha vão chegar aqui.', tags: 'tada', click: clickUrl('/') });
    },
    server: base,
    queue,
  };
}
