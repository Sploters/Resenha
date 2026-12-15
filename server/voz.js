// Processo da voz: o SFU (mediasoup) vive aqui, e o resto do servidor (HTTP, gateway, banco: server/index.js) roda como
// processo filho. Como os servidores de voz do Discord: atualizar ou reiniciar o servidor NÃO derruba as chamadas.
// A voz, a câmera e a transmissão vão do app direto para as portas do SFU (UDP/TCP 40000, nativa 40001-40010), que
// continuam abertas enquanto o filho reinicia. Quando o filho volta, ele pega daqui quem estava em cada sala (state) e
// cada app retoma a própria sessão (VOICE_RESUME): para ninguém a pessoa saiu da sala.
//
// Uso: node server/voz.js (é o que o deploy/resenha.service roda). `node server/index.js` sozinho continua funcionando
// com o SFU no mesmo processo (desenvolvimento e testes).
// Container próprio (deploy/servidor.sh): com VOZ_SOCK=<caminho> a voz NÃO abre o app; o app roda no container dele e
// conecta por um socket Unix nesse caminho (server/vozcanal.js, as mesmas mensagens do IPC). Trocar o container do app
// (código, dependências, Dockerfile) não toca nas chamadas. VOZ_HOST: o nome deste container na rede interna do Docker
// (o app manda o RTP do bot de música e o túnel da voz para ele).
// Sinais: SIGUSR2 = reiniciar só o app (deploy/servidor.sh, código novo do servidor já no disco); SIGHUP = repassa ao
// app (interface nova sem reiniciar); SIGTERM/SIGINT = encerra tudo. O app que cair sozinho volta em 1 s, 2 s, 5 s…
//
// Conversa com o filho (IPC, server/sfuproxy.js): pedidos { id, call, args } -> { re: id, data | error }; avisos daqui
// para lá: notify (eventos do SFU para uma pessoa), info (estado para as consultas síncronas), sfu_event, native_closed.
import { fork } from 'node:child_process';
import crypto from 'node:crypto';
import { serveVoz } from './vozcanal.js';
import './parentwatch.js'; // testes: encerra junto com quem abriu (EXIT_WITH_PARENT)
import { fileURLToPath } from 'node:url';
import { startTunnelServer } from './voztunnel.js';
import { startSfu, sfuEnabled, sfuJoin, sfuLeave, sfuModerate, sfuDropVideo, sfuSetTeams, sfuRequest, sfuAttachRtp, sfuAttachNative, sfuLoad, sfuWorkers, sfuEvents, onSfuEvent, sfuRooms, sfuLastVoices } from './sfu.js';

const APP = fileURLToPath(new URL('./index.js', import.meta.url));
const SOCK = process.env.VOZ_SOCK || '', HOST = SOCK ? process.env.VOZ_HOST || '127.0.0.1' : '127.0.0.1';
if (SOCK && !process.env.RTC_PLAIN_IP) process.env.RTC_PLAIN_IP = '0.0.0.0'; // RTP do bot de música vem de outro container
const BOOT = crypto.randomBytes(6).toString('hex'); // esta voz: o app sabe se reconectou à mesma ou a uma nova (salas vazias)
const log = (...a) => console.log('  [voz]', ...a);
let child = null, stopping = false, restartAsked = false, crashes = 0, startedAt = 0, lastMsgAt = 0;
let snap = null, snapAt = 0; // o último retrato que o app mandou (estado de cada pessoa nas salas: mudo, tela, cargo…)
const handles = new Map(); let hid = 0; // RTP do bot de música e transmissões nativas: h -> { kind, cid, uid, close, producer, out }

const toChild = (m) => { try { if (child?.connected) child.send(m); } catch { } };
const info = () => ({ enabled: sfuEnabled(), workers: sfuWorkers(), events: sfuEvents(), lastVoice: sfuLastVoices() });
const notifyFor = (cid, uid) => (t, d) => toChild({ ev: 'notify', cid, uid, t, d });
onSfuEvent((kind, text) => { toChild({ ev: 'sfu_event', kind, text }); toChild({ ev: 'info', info: info() }); });
setInterval(() => toChild({ ev: 'info', info: info() }), 2000).unref();

function track(kind, cid, uid, res, out) {
  const h = ++hid, e = { kind, cid, uid, close: res.close, producer: res.producer, out: { h, ...out } };
  handles.set(h, e);
  const gone = () => { if (!handles.delete(h)) return; if (kind === 'native') toChild({ ev: 'native_closed', h }); };
  res.producer?.observer.on('close', gone); res.transport?.observer.on('close', gone);
  return e.out;
}

const calls = {
  hello: async () => ({ info: info(), boot: BOOT, tunnel: SOCK && tun ? { host: HOST, port: tun.port, key: tun.key } : null }),
  join: (cid, uid) => sfuJoin(cid, uid, notifyFor(cid, uid)),
  leave: (cid, uid) => { sfuLeave(cid, uid); return {}; },
  moderate: (cid, uid, o) => { sfuModerate(cid, uid, o); return {}; },
  dropVideo: (cid, uid, on) => { sfuDropVideo(cid, uid, on); return {}; },
  teams: (cid, t) => { sfuSetTeams(cid, t); return {}; },
  request: (cid, uid, op, d) => sfuRequest(cid, uid, op, d),
  load: () => sfuLoad(),
  attachRtp: async (cid, uid) => {
    // a transmissão do bot usa o transporte que o próprio attach abre; guardo o transporte para saber quando fecha
    const r = await sfuAttachRtp(cid, uid);
    return track('rtp', cid, uid, r, { port: r.port, host: HOST, ssrc: r.ssrc, payloadType: r.payloadType });
  },
  attachNative: async (cid, uid, layers) => {
    const r = await sfuAttachNative(cid, uid, layers);
    return track('native', cid, uid, r, { producer_id: r.producer.id, port: r.port, ip: r.ip, ssrc: r.ssrc, ssrcs: r.ssrcs, payloadType: r.payloadType, key: r.key, serverKey: r.serverKey, furo: r.furo || null, stun: r.stun || null });
  },
  detach: (h) => { const e = handles.get(h); if (e) { handles.delete(h); e.close(); } return {}; },
  pstats: async (h) => { const p = handles.get(h)?.producer; return p && !p.closed ? p.getStats() : []; },
  snapshot: (data) => { snap = data; snapAt = Date.now(); return {}; },
  // o app (re)começou: quem está em cada sala aqui, o último retrato que ele mandou e as transmissões nativas vivas
  state: () => ({ rooms: sfuRooms(), snap, natives: [...handles.values()].filter(e => e.kind === 'native' && !e.producer?.closed).map(e => ({ cid: e.cid, uid: e.uid, ...e.out })) }),
};

function onMessage(c, m) {
  if (c !== child || !m || typeof m !== 'object' || !m.id) return; // resposta atrasada de um app que já saiu: ignora
  lastMsgAt = Date.now();
  const fn = calls[m.call];
  Promise.resolve().then(() => { if (!fn) throw new Error('chamada desconhecida: ' + m.call); return fn(...(m.args || [])); })
    .then((data) => { if (c === child && c.connected) c.send({ re: m.id, data: data ?? null }); },
      (e) => { if (c === child && c.connected) c.send({ re: m.id, error: e?.message || String(e) }); });
}

const WAIT = [1000, 2000, 5000, 10000, 30000];
function startApp() {
  startedAt = Date.now();
  const c = child = fork(APP, process.argv.slice(2), { windowsHide: true, env: { ...process.env, LC_VOZ_IPC: '1', ...(tun ? { LC_TUNNEL_PORT: String(tun.port), LC_TUNNEL_KEY: tun.key } : {}) }, stdio: 'inherit' });
  c.on('message', (m) => onMessage(c, m));
  // sem ouvinte, um erro do filho (não abriu, IPC quebrado) derrubava o processo da voz e todas as chamadas.
  // Se nem abriu (sem pid), não vem 'exit': trata como saída
  c.on('error', (e) => { log('erro no app:', e.message); if (c === child && !c.pid) c.emit('exit', null, null); });
  c.on('exit', (code, sig) => {
    if (c !== child) return;
    child = null;
    if (stopping) return finish();
    if (restartAsked) { restartAsked = false; crashes = 0; log('app reiniciado (as chamadas continuam)'); return startApp(); }
    if (Date.now() - startedAt > 60e3) crashes = 0;
    const wait = WAIT[Math.min(crashes++, WAIT.length - 1)];
    log(`o app saiu (${sig || 'código ' + code}); volta em ${wait / 1000} s. As chamadas continuam.`);
    setTimeout(() => { if (!stopping && !child) startApp(); }, wait);
  });
}
// app travado (laço infinito, event loop preso): o processo existe mas não fala mais. Ele manda um retrato a cada 20 s
// no máximo (server/index.js), então sem nenhuma mensagem por VOZ_APP_HANG_MS (padrão 2 min) depois da primeira, é
// encerrado e volta pelo caminho da queda (as chamadas continuam aqui)
const APP_HANG_MS = Number(process.env.VOZ_APP_HANG_MS || 120e3);
setInterval(() => {
  const c = child;
  if (SOCK || !c || stopping || restartAsked || !c.connected || lastMsgAt < startedAt || Date.now() - lastMsgAt < APP_HANG_MS) return;
  log(`o app não responde há ${Math.round((Date.now() - lastMsgAt) / 1000)} s: encerrando para reabrir`);
  try { c.kill('SIGKILL'); } catch { }
}, Math.min(15e3, APP_HANG_MS / 2)).unref();
function restartApp() {
  if (SOCK) return log('SIGUSR2 ignorado: o app roda no container dele (reinicie aquele container)');
  if (!child) return startApp();
  restartAsked = true;
  const c = child; c.kill('SIGTERM');
  setTimeout(() => { if (child === c) c.kill('SIGKILL'); }, 10e3).unref();
}

// Sem retrato novo do app por muito tempo, a sala aqui pode ter gente que o app não conhece mais (caiu entre um retrato e
// outro). Quem está aqui e não aparece no retrato há mais de 3 min sai (o app também tira quem não voltar; isto é a rede).
const missing = new Map();
setInterval(() => {
  if (!child || !snap || Date.now() - snapAt > 30e3) return;
  const known = new Set(); for (const [cid, r] of Object.entries(snap.rooms || {})) for (const uid of Object.keys(r.peers || {})) known.add(cid + '|' + uid);
  const now = Date.now(), seen = new Set();
  for (const { cid, peers } of sfuRooms()) for (const uid of peers) {
    const k = cid + '|' + uid; seen.add(k);
    if (known.has(k)) { missing.delete(k); continue; }
    if (!missing.has(k)) missing.set(k, now);
    else if (now - missing.get(k) > 3 * 60e3) { missing.delete(k); log('tirando da sala quem o app não conhece mais', cid, uid); sfuLeave(cid, uid); }
  }
  for (const k of missing.keys()) if (!seen.has(k)) missing.delete(k);
}, 30e3).unref();

function finish() {
  // o app não saiu no prazo (travado): não fica órfão segurando a porta HTTP e o banco
  if (!SOCK && child && child.exitCode === null && child.signalCode === null) { log('o app não saiu: SIGKILL'); try { child.kill('SIGKILL'); } catch { } }
  log('encerrado'); process.exit(); // código 0, ou o process.exitCode (erros em laço)
}
function stop(sig) {
  if (stopping) return; stopping = true;
  log(`${sig} recebido: encerrando o app e a voz`);
  if (!child) return finish();
  if (SOCK) { child.close(); return finish(); } // o app é de outro container: só solta a conexão
  child.kill('SIGTERM');
  setTimeout(finish, 6000).unref(); // o app tem até 6 s para avisar os apps e salvar
}
// erro inesperado aqui derrubava o SFU de todo mundo: registra e segue (o app e os workers continuam). Erro em laço
// (mais de 20 por minuto) é estado quebrado: encerra e o systemd/Docker reabre do zero
let errs = [];
const oops = (what) => (e) => {
  console.error(`  [voz] ${what}:`, e);
  const now = Date.now(); errs = errs.filter(t => now - t < 60e3); errs.push(now);
  if (errs.length > 20 && !stopping) { log('erros demais seguidos: encerrando'); process.exitCode = 1; stop('erros'); }
};
process.on('uncaughtException', oops('erro inesperado'));
process.on('unhandledRejection', oops('promessa rejeitada'));
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGUSR2', () => { log('SIGUSR2: reiniciando só o app'); restartApp(); });
process.on('SIGHUP', () => { if (child && !SOCK) child.kill('SIGHUP'); });

const ok = await startSfu();
// voz pelo túnel (server/voztunnel.js): servidor local; o app recebe a porta e a chave e encaminha /voz-tunel para cá
const tun = ok ? await startTunnelServer({ host: SOCK ? '0.0.0.0' : '127.0.0.1' }).catch((e) => { log('túnel da voz não abriu:', e.message); return null; }) : null;
if (!ok) log('SFU indisponível: o app usa a voz em malha P2P (reiniciar o app derruba essas chamadas)');
if (SOCK) {
  // um app por vez: o que conectar agora é o atual (o anterior, se ainda estiver ligado, é de um container que está saindo)
  await serveVoz(SOCK, (c) => {
    const old = child; child = c; startedAt = Date.now(); lastMsgAt = 0;
    if (old && old !== c) old.close();
    c.on('message', (m) => onMessage(c, m));
    c.on('close', () => { if (child === c) { child = null; log('o app desconectou (as chamadas continuam aqui)'); } });
    log('app conectado pelo socket');
    toChild({ ev: 'info', info: info() });
  });
  log(`esperando o app em ${SOCK}`);
} else startApp();
