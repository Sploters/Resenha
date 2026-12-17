// SFU (mediasoup): cada pessoa envia áudio/vídeo uma vez ao servidor, que repassa aos outros.
// Se o mediasoup não carregar (ou RTC=0), o gateway cai para a malha P2P antiga.
import os from 'node:os';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.RTC_PORT || 40000);
const SOURCES = ['mic', 'cam', 'screen', 'screenaudio'];
const KIND_OF = { mic: 'audio', screenaudio: 'audio', cam: 'video', screen: 'video' }; // a fonte define o tipo (permissões de vídeo e mudo valem por fonte)
// pedidos de quadro-chave dos clipes (case 'keyframe'): producer -> hora do último
const KEY_GAP_MS = Number(process.env.CLIP_KEY_GAP_MS || 4000), keyAsked = new Map();
const MEDIA_CODECS = [
  { kind: 'audio', mimeType: 'audio/opus', clockRate: 48000, channels: 2 },
  { kind: 'video', mimeType: 'video/VP8', clockRate: 90000, parameters: { 'x-google-start-bitrate': 1000 } },
  // High: o Chromium só usa a placa de vídeo (NVENC/AMF/QuickSync) com várias camadas neste perfil; o Baseline cai no OpenH264 (CPU)
  { kind: 'video', mimeType: 'video/H264', clockRate: 90000, parameters: { 'packetization-mode': 1, 'profile-level-id': '640032', 'level-asymmetry-allowed': 1 } },
  { kind: 'video', mimeType: 'video/H264', clockRate: 90000, parameters: { 'packetization-mode': 1, 'profile-level-id': '42e01f', 'level-asymmetry-allowed': 1 } },
];

// Workers do mediasoup: cada um é um processo (1 núcleo). Cada sala fica inteira num worker (o com menos gente na hora
// em que a sala abre). SFU_WORKERS=N (ou "auto": núcleos, até 4); padrão 1. Cada worker extra escuta numa porta própria
// (RTC_EXTRA_PORT, padrão 40011, 40012…; 40001-40010 são da transmissão nativa) que precisa estar aberta como a 40000.
const EXTRA_PORT = Number(process.env.RTC_EXTRA_PORT || 40011);
const workers = []; // { worker, webRtcServer, port, dead, lastRu, peakCpu, restarts, diedAt }
// Recuperação: worker que morre é recriado sozinho na mesma porta (espera 1 s, 2 s, 5 s… até 60 s entre tentativas) e
// quem estava nas salas dele recebe SFU_RESET: o app refaz só a conexão de mídia (sem sair da sala nem avisar os outros)
// e cai num worker vivo. Antes a sala ficava muda até todo mundo sair, e o servidor precisava ser reiniciado.
let msMod = null;
const events = []; // últimos acontecimentos do SFU (painel de saúde do servidor)
let onEvent = () => { };
export const onSfuEvent = (fn) => { onEvent = fn; };
const note = (kind, text) => { events.push({ at: Date.now(), kind, text }); if (events.length > 50) events.shift(); console.log('  SFU:', text); try { onEvent(kind, text); } catch { } };
// Piso da banda estimada de cada espectador. Sem ele o consumidor começa na camada MENOR (480x270) e leva 10-25 s (às vezes nunca) para subir,
// porque a estimativa de banda no servidor fica em ~0,3-0,5 Mbps enquanto só a camada pequena é enviada. 0 desliga (internet muito lenta).
const MIN_OUT_KBPS = process.env.SFU_MIN_OUT_KBPS != null ? Math.max(0, +process.env.SFU_MIN_OUT_KBPS || 0) : 6000;
const WEAK_KBPS = 800; // piso para quem mostrou perda (a camada leve da transmissão + voz cabem)
// O piso vale só na SUBIDA (vídeo novo ou retomado): passado FLOOR_MS, a estimativa de banda do servidor (atraso e perda,
// pelo transport-cc) volta a mandar. Antes ele valia para sempre: quem tinha menos de 6 Mbps livres (ou o upload do
// servidor dividido entre vários espectadores) recebia acima do que o caminho aguentava; sem perda logo de cara (a fila
// do roteador/VPN segura), a nota não caía, a fila crescia e a transmissão chegava com oscilação de 20 ms ou mais e
// quadros atrasados/descartados (10-30 fps). SFU_FLOOR_MS=0 mantém o piso sempre (comportamento antigo).
const FLOOR_MS = process.env.SFU_FLOOR_MS != null ? Math.max(0, +process.env.SFU_FLOOR_MS || 0) : 15000;
function rampFloor(t) {
  if (!(MIN_OUT_KBPS > 0) || t.closed || t.appData.weak) return;
  clearTimeout(t.appData.floorTimer);
  if (!t.appData.floorOn) { t.appData.floorOn = true; t.setMinOutgoingBitrate(MIN_OUT_KBPS * 1000).catch(() => { }); }
  if (FLOOR_MS > 0) t.appData.floorTimer = setTimeout(() => {
    if (t.closed || t.appData.weak) return;
    t.appData.floorOn = false; t.setMinOutgoingBitrate(0).catch(() => { }); // 0 tira o piso
  }, FLOOR_MS);
  t.appData.floorTimer?.unref?.();
}
// internet fraca de quem recebe: por WEAK_MS o piso de subida não vale para ela
const WEAK_MS = 60e3;
function markWeak(t) { t.appData.weak = true; clearTimeout(t.appData.weakT); t.appData.weakT = setTimeout(() => { t.appData.weak = false; }, WEAK_MS); t.appData.weakT.unref?.(); }
// O app de quem ouve avisou que a voz está falhando por falta de banda, e quanto sobra para o vídeo (public/voiceguard.js):
// - o teto faz o vídeo caber (ou parar) na hora e sai em SLOW_MS;
// - o vídeo pausa por SLOW_PAUSE_MS: o navegador seguia pedindo de novo cada pedaço perdido, e esses reenvios, que não
//   respeitam a estimativa de banda, ocupavam a conexão por mais 3 s;
// - depois, se o vídeo ficou parado (sem nada saindo, a estimativa não sobe sozinha), tenta a camada leve. Se a voz falhar
//   de novo, o app avisa e a próxima tentativa demora mais: 6 s, 20 s, 1 min, 3 min
const SLOW_MS = 6000, SLOW_PAUSE_MS = 1000, TRY_MS = [SLOW_MS, 20e3, 60e3, 180e3], TRY_FOR_MS = 5000;
async function slowDown(peer, kbps) {
  const t = [...peer.transports.values()].find(x => x.appData?.dir === 'recv' && !x.closed); if (!t) return;
  const a = t.appData, now = Date.now(), later = (k, f, ms) => { clearTimeout(a[k]); a[k] = setTimeout(() => { if (!t.closed) f().catch(() => { }); }, ms); a[k].unref?.(); };
  const videos = () => [...peer.consumers.values()].filter(c => c.kind === 'video' && !c.closed && !c.paused);
  a.tries = a.tryAt && now - a.tryAt < 30e3 ? Math.min((a.tries || 0) + 1, TRY_MS.length - 1) : 0; // a última tentativa não aguentou 30 s
  if (+kbps < 150) a.tries = Math.max(1, a.tries); // nem a camada leve cabe no que está chegando: não tenta já
  markWeak(t); clearTimeout(a.floorTimer); clearTimeout(a.slowT);
  if (a.floorOn) { a.floorOn = false; await t.setMinOutgoingBitrate(0); }
  const held = videos();
  await Promise.all([t.setMaxOutgoingBitrate(Math.max(30, Math.min(8000, +kbps || 30)) * 1000), ...held.map(c => c.pause())]);
  later('holdT', async () => { for (const c of [...(a.held || [])]) if (!c.closed && !c.appData.clientPaused && micMayPlay(peer, c)) { await c.resume(); wakeLayers(c); } a.held = null; }, SLOW_PAUSE_MS);
  a.held = new Set([...(a.held || []), ...held]); // outro aviso durante a pausa: volta tudo junto
  later('slowT', async () => {
    await t.setMaxOutgoingBitrate(0); // 0 tira o teto
    later('slowT', async () => {
      const still = videos().filter(c => !c.currentLayers && c.type !== 'simple'); if (!still.length) return;
      a.tryAt = Date.now(); a.floorOn = true; await t.setMinOutgoingBitrate(WEAK_KBPS * 1000); still.forEach(wakeLayers);
      later('floorTimer', async () => { a.floorOn = false; await t.setMinOutgoingBitrate(0); }, TRY_FOR_MS);
    }, TRY_MS[a.tries] - SLOW_MS);
  }, SLOW_MS);
}
// Vídeo em camadas retomado ou novo: o mediasoup escolhe a camada de cada um na hora do 'resume', quando nenhum pacote
// chegou ainda. Camada sem banda medida não é opção, ele fica em "nenhuma" e só refaz a conta quando a estimativa de banda
// muda; como nada sai, ela não muda: quem assistia ficava com a imagem parada por 1 a 6 s. Aqui a conta é refeita até a
// camada sair do zero. Trocar a prioridade do consumidor é o pedido de nova conta que o mediasoup aceita sem mexer em
// camada nem em banda (volta para 1 em seguida). Sem banda de verdade, continua em "nenhuma" e isto desiste.
const WAKE_MS = 40, WAKE_FOR_MS = 4000;
// O Chromium ignora um pedido de quadro-chave feito menos de 300 ms depois do anterior, e o mediasoup só repete o dele
// 1 s depois: a camada escolhida logo após o 'resume' esperava esse 1 s parada. Com este intervalo o 2º pedido sai no
// primeiro instante em que o navegador atende.
const KEY_EVERY_MS = 350;
function wakeLayers(c) {
  if (c.closed || (c.type !== 'simulcast' && c.type !== 'svc') || c.appData.waking) return;
  const end = Date.now() + WAKE_FOR_MS;
  const stop = () => { clearInterval(c.appData.waking); c.appData.waking = null; };
  c.appData.waking = setInterval(() => {
    if (c.closed || c.paused || c.producerPaused || c.currentLayers || Date.now() > end) return stop();
    c.setPriority(2).then(() => c.setPriority(1)).catch(() => { });
  }, WAKE_MS);
  c.appData.waking.unref?.();
}
const rooms = new Map(); // channelId -> { router, peers: Map<userId, Peer> }

// IPv6 público: com CGNAT o IPv4 de casa não recebe conexões, mas o IPv6 de cada aparelho é público. Anunciado além do
// IP da VPN, quem tem IPv6 entra na voz sem VPN (quem tem VPN continua pela VPN; o navegador usa o caminho que funcionar).
// Numa porta própria (RTC_IP6_PORT, padrão 40030; workers extras +1, +2…): um socket anuncia um endereço só.
// O endereço: RTC_ANNOUNCED_IP6 (fixo) ou o arquivo <DATA_DIR>/ipv6, que o servidor (host) atualiza (deploy/ipv6.sh),
// porque o container não enxerga o IPv6 do host e a operadora troca o prefixo de vez em quando. Arquivo mudou: os workers
// são recriados com o endereço novo (as chamadas voltam sozinhas em ~2 s, como na queda de um worker).
// RTC_IP6_LISTEN: onde escutar (padrão 0.0.0.0: no Docker sem IPv6, o docker-proxy entrega o IPv6 do host ao container).
const IP6_PORT = Number(process.env.RTC_IP6_PORT || 40030);
const IP6_FILE = process.env.RTC_IP6_FILE || path.join(process.env.DATA_DIR || 'data', 'ipv6');
const globalV6 = (a) => /^[23][0-9a-f]{0,3}:[0-9a-f:]+$/i.test(a) && !a.includes(':::'); // 2000::/3 (público)
function readIp6() {
  if (process.env.RTC_ANNOUNCED_IP6) return process.env.RTC_ANNOUNCED_IP6.trim();
  try { const a = fs.readFileSync(IP6_FILE, 'utf8').trim().toLowerCase(); return globalV6(a) ? a : null; } catch { return null; }
}
let ip6 = readIp6();
const ip6Port = (port) => (port === PORT ? IP6_PORT : IP6_PORT + (port - EXTRA_PORT + 1));
// Rede de casa: quem está na mesma rede do servidor e abre o site pelo endereço público, sem VPN, não alcança o IP
// anunciado (o da VPN) e ia pelo túnel, com a voz e o vídeo saindo para a internet e voltando. RTC_LAN_IP (o IP do
// servidor na rede local, deploy/servidor.sh) também é anunciado, em porta própria, e vem primeiro: é o caminho mais curto.
// Para quem está em outra rede, esse candidato só não responde
const LAN_IP = (process.env.RTC_LAN_IP || '').trim(), LAN_PORT = Number(process.env.RTC_LAN_PORT || 40050);
const lanPort = (port) => (port === PORT ? LAN_PORT : LAN_PORT + (port - EXTRA_PORT + 1));
function listenInfosLan(port) {
  if (!LAN_IP || !process.env.RTC_ANNOUNCED_IP || process.env.RTC_ANNOUNCED_IP.split(',')[0].trim() === LAN_IP) return [];
  return ['udp', 'tcp'].map((protocol) => ({ protocol, ip: process.env.RTC_LAN_LISTEN || '0.0.0.0', announcedAddress: LAN_IP, port: lanPort(port) }));
}
// IPs anunciados: o da rede de casa; RTC_ANNOUNCED_IP (Docker/NAT) ou todos os IPv4 das interfaces (inclui a da VPN); e o IPv6 público
function listenInfos(port) {
  const out = [...listenInfosLan(port), ...listenInfos4(port)];
  if (ip6) for (const protocol of ['udp', 'tcp']) out.push({ protocol, ip: process.env.RTC_IP6_LISTEN || '0.0.0.0', announcedAddress: ip6, port: ip6Port(port) });
  return out;
}
function listenInfos4(port) {
  const out = [];
  if (process.env.RTC_ANNOUNCED_IP) {
    // RTC_LISTEN_IP: escutar só numa interface (padrão: todas). O scripts/voice-network-test.mjs usa para pôr um relé com
    // perda e atraso entre o navegador e o SFU (escuta em 127.0.0.2, anuncia 127.0.0.1, onde fica o relé)
    const announcedAddress = process.env.RTC_ANNOUNCED_IP.split(',')[0].trim(), ip = process.env.RTC_LISTEN_IP || '0.0.0.0';
    for (const protocol of ['udp', 'tcp']) out.push({ protocol, ip, announcedAddress, port });
    return out;
  }
  const ips = process.env.RTC_IPS ? process.env.RTC_IPS.split(',').map(s => s.trim())
    : [...new Set(Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4').map(i => i.address))];
  for (const ip of ips) for (const protocol of ['udp', 'tcp']) out.push({ protocol, ip, port });
  return out;
}

// Furo no CGNAT (server/punch.js): o candidato que dá ligação direta a quem não tem VPN nem IPv6. Ligado quando há IP
// anunciado (servidor atrás de NAT, no Docker); RTC_PUNCH=0 desliga, =1 liga sempre. Prioridade menor que a de todos os
// caminhos diretos: só vale quando nenhum deles responde
let punch = null;
const PUNCH_PRIORITY = 1_000_000_000;
const withPunch = (candidates) => {
  const a = punch?.address();
  return a ? [...candidates, { foundation: 'furo', priority: PUNCH_PRIORITY, ip: a.ip, address: a.ip, protocol: 'udp', port: a.port, type: 'host' }] : candidates;
};
async function openPunch() {
  const flag = process.env.RTC_PUNCH;
  if (punch || flag === '0' || (flag !== '1' && !process.env.RTC_ANNOUNCED_IP)) return;
  try {
    const { startPunch } = await import('./punch.js');
    punch = await startPunch({ stun: process.env.RTC_PUNCH_STUN, allowPrivate: process.env.RTC_PUNCH_PRIVATE === '1', log: (m) => console.log('  [furo] ' + m) });
  } catch (e) { console.log('  [furo] não abriu: ' + e.message); }
}

export async function startSfu() {
  if (process.env.RTC === '0') return false;
  const want = process.env.SFU_WORKERS === 'auto' ? Math.min(os.availableParallelism?.() || os.cpus().length, 4) : Math.max(1, Math.min(16, Number(process.env.SFU_WORKERS) || 1));
  let ms;
  try { ms = msMod = await import('mediasoup'); } catch (e) { console.log(`  (SFU indisponível, voz em malha P2P: ${e.message})`); return false; }
  for (let i = 0; i < want; i++) {
    const port = i === 0 ? PORT : EXTRA_PORT + i - 1;
    try {
      const w = await openWorker(port);
      workers.push(w);
      if (i === 0) console.log(`  SFU de voz ativo (mediasoup ${ms.version}) na porta ${PORT} UDP/TCP: ${[...new Set(w.infos.map(x => x.announcedAddress || x.ip))].join(', ')}`);
    } catch (e) {
      if (i === 0) { console.log(`  (SFU indisponível, voz em malha P2P: ${e.message})`); return false; }
      console.log(`  (SFU: worker extra na porta ${port} não abriu: ${e.message}; seguindo com ${workers.length})`); break;
    }
  }
  if (workers.length > 1) console.log(`  SFU: ${workers.length} workers (portas ${workers.map(w => w.port).join(', ')})`);
  if (ip6) console.log(`  SFU: IPv6 público ${ip6}, porta ${IP6_PORT} UDP/TCP`);
  watchIp6();
  await openPunch();
  return true;
}
// o arquivo do IPv6 mudou (prefixo novo da operadora): recria os workers para anunciar o endereço novo
function watchIp6() {
  if (process.env.RTC_ANNOUNCED_IP6) return;
  setInterval(() => {
    const now = readIp6();
    if (now === ip6) return;
    note('ipv6_changed', `IPv6 público mudou (${ip6 || 'nenhum'} → ${now || 'nenhum'}): recriando os workers`);
    ip6 = now;
    for (const w of workers) if (!w.dead) { try { process.kill(w.worker.pid, 'SIGKILL'); } catch { } }
  }, Number(process.env.RTC_IP6_CHECK_MS) || 60000).unref?.();
}
async function openWorker(port, prev = null) {
  let worker = null;
  try {
    worker = await msMod.createWorker({ logLevel: 'warn' });
    const infos = listenInfos(port), w = { worker, infos, webRtcServer: await worker.createWebRtcServer({ listenInfos: infos }), port, dead: false, lastRu: null, peakCpu: 0, restarts: prev?.restarts || 0, diedAt: prev?.diedAt || 0, startedAt: Date.now(), noReply: 0 };
    worker.on('died', (err) => onWorkerDied(w, err));
    return w;
  } catch (e) { worker?.close(); throw e; }
}
const RESPAWN_WAIT = [1000, 2000, 5000, 10000, 30000, 60000];
function onWorkerDied(w, err) {
  if (w.dead) return;
  w.dead = true; w.diedAt = Date.now();
  // caiu de novo pouco depois de recriado (crash em laço): a espera continua crescendo em vez de voltar a 1 s
  w.quick = w.diedAt - w.startedAt < 60e3 ? (w.quick || 0) + 1 : 0;
  // quem estava nas salas deste worker refaz a conexão de mídia (cai num worker vivo ou no recriado)
  let peers = 0;
  for (const [cid, r] of [...rooms]) {
    if (r.w !== w) continue;
    rooms.delete(cid);
    for (const p of r.peers.values()) { peers++; try { p.close(); } catch { } try { p.notify('SFU_RESET', { reason: 'worker' }); } catch { } }
  }
  note('worker_died', `worker do mediasoup da porta ${w.port} morreu (${err?.message || 'sem motivo'}); ${peers} pessoa(s) reconectando a mídia`);
  respawn(w, w.quick);
}
// travado (o processo existe mas não responde): conta como morto. SIGKILL faz o mediasoup emitir 'died' e o fluxo acima
// recria o worker; se o 'died' não vier, recupera direto
function killHung(w, why) {
  if (w.dead) return;
  note('worker_hung', `worker do mediasoup da porta ${w.port} não responde (${why}): encerrando para recriar`);
  try { process.kill(w.worker.pid, 'SIGKILL'); } catch { }
  setTimeout(() => onWorkerDied(w, new Error('travado: ' + why)), 3000).unref?.();
}
function respawn(old, attempt) {
  const wait = RESPAWN_WAIT[Math.min(attempt, RESPAWN_WAIT.length - 1)];
  setTimeout(async () => {
    if (!workers.includes(old)) return; // já substituído (não abre dois na mesma porta)
    try {
      const w = await openWorker(old.port, old);
      w.restarts = old.restarts + 1; w.quick = old.quick;
      const i = workers.indexOf(old); if (i >= 0) workers[i] = w; else workers.push(w);
      note('worker_restarted', `worker da porta ${old.port} recriado (${w.restarts}ª vez)`);
    } catch (e) {
      note('worker_restart_failed', `não consegui recriar o worker da porta ${old.port} (tentativa ${attempt + 1}): ${e.message}; tentando de novo em ${RESPAWN_WAIT[Math.min(attempt + 1, RESPAWN_WAIT.length - 1)] / 1000} s`);
      respawn(old, attempt + 1);
    }
  }, wait).unref?.();
}
const live = () => workers.filter(w => !w.dead);
// ligado = o SFU subiu (mesmo com um worker sendo recriado agora: quem entra nesse instante tenta de novo, não cai na malha P2P)
export const sfuEnabled = () => workers.length > 0;
export const sfuReady = () => live().length > 0;
// worker para uma sala nova: o com menos gente agora (empate: menos salas)
function pickWorker() {
  const load = new Map(live().map(w => [w, [0, 0]]));
  for (const r of rooms.values()) { const x = load.get(r.w); if (x) { x[0] += r.peers.size; x[1]++; } }
  return [...load].sort((a, b) => a[1][0] - b[1][0] || a[1][1] - b[1][1])[0]?.[0];
}

async function roomFor(cid) {
  let r = rooms.get(cid);
  if (r && r.w?.dead) { rooms.delete(cid); r = null; } // worker morreu: a sala recomeça noutro
  if (!r) {
    const w = pickWorker(); if (!w) throw new Error('SFU indisponível');
    r = { router: null, peers: new Map(), ready: null, w, cid };
    rooms.set(cid, r);
    // falhou ao criar o roteador: a sala sai do mapa (senão toda entrada seguinte esperava a mesma falha até reiniciar)
    r.ready = w.worker.createRouter({ mediaCodecs: MEDIA_CODECS }).then(router => (r.router = router), (e) => { if (rooms.get(cid) === r) rooms.delete(cid); throw e; });
  }
  await r.ready;
  return r;
}

// Entra na sala: devolve as capacidades RTP do roteador para o cliente carregar o Device
export async function sfuJoin(cid, uid, notify) {
  const r = await roomFor(cid);
  r.peers.get(uid)?.close();
  const peer = { uid, notify, transports: new Map(), producers: new Map(), consumers: new Map(),
    close() { for (const t of this.transports.values()) t.close(); this.transports.clear(); } };
  r.peers.set(uid, peer);
  return { rtpCapabilities: r.router.rtpCapabilities };
}

export function sfuLeave(cid, uid) {
  const r = rooms.get(cid); if (!r) return;
  const peer = r.peers.get(uid); if (!peer) return;
  peer.close(); r.peers.delete(uid); noVideoOf.delete(cid + ':' + uid);
  if (!r.peers.size) { r.router?.close(); rooms.delete(cid); }
}

// Moderação de voz: mutado não tem a voz repassada (o producer do microfone fica pausado no servidor); ensurdecido não
// recebe as vozes dos outros (os consumers de microfone ficam pausados e não voltam a pedido do app)
// Times da sala ("Separar por times", server/index.js VOICE_TEAM): quem está num time não recebe nada de quem está no
// outro (voz, câmera, transmissão e o áudio dela); quem está sem time recebe todos e é recebido por todos. Fica fora da
// sala do mediasoup (sobrevive a um worker recriado); server/index.js limpa quando a sala esvazia.
const teamsOf = new Map(); // cid -> Map(uid -> 'blue' | 'red')
const otherTeam = (cid, a, b) => { const t = teamsOf.get(cid), x = t?.get(a), y = t?.get(b); return !!x && !!y && x !== y; };
const blockedFor = (r, listenerUid, fromUid, source = 'mic') => {
  return !!r?.cid && otherTeam(r.cid, listenerUid, fromUid);
};
const micMayPlay = (listener, c) => !c.appData.wBlocked && !(listener.modDeaf && c.appData.source === 'mic');
// recalcula o bloqueio (times) de cada consumer da sala: pausa o que passou a ser bloqueado e devolve o que o app
// queria tocar (clientPaused === false: pediu resume) quando o bloqueio acaba
function refreshBlocks(r) {
  for (const x of r.peers.values()) for (const c of x.consumers.values()) {
    if (c.closed || !c.appData.from) continue;
    const block = blockedFor(r, x.uid, c.appData.from, c.appData.source);
    if (block === !!c.appData.wBlocked) continue;
    c.appData.wBlocked = block;
    if (block) c.pause().catch(() => { });
    else if (micMayPlay(x, c) && c.appData.clientPaused === false && !(c.appData.tunnel && c.appData.source === 'mic' && x.tunnel?.off)) c.resume().catch(() => { });
  }
}
// teams: { uid: 'blue' | 'red' } (quem não está nele fica sem time); null acaba com os times
export function sfuSetTeams(cid, teams) {
  const m = new Map(Object.entries(teams || {}).filter(([, t]) => t === 'blue' || t === 'red'));
  if (m.size) teamsOf.set(cid, m); else teamsOf.delete(cid);
  const r = rooms.get(cid); if (r) refreshBlocks(r);
}
export function sfuModerate(cid, uid, { mute, deaf }) {
  const r = rooms.get(cid), peer = r?.peers.get(uid); if (!peer) return;
  if (typeof mute === 'boolean' && peer.modMute !== mute) {
    peer.modMute = mute;
    const p = peer.producers.get('mic'); if (p && !p.closed) (mute ? p.pause() : p.resume()).catch(() => { });
  }
  if (typeof deaf === 'boolean' && peer.modDeaf !== deaf) {
    peer.modDeaf = deaf;
    for (const c of peer.consumers.values()) if (!c.closed && c.appData.source === 'mic' && !c.appData.wBlocked) (deaf ? c.pause() : c.resume()).catch(() => { });
  }
}

// perdeu a permissão Vídeo da sala no meio da chamada: fecha câmera e tela (os outros recebem SFU_PRODUCER_CLOSED)
// on=false: a permissão de vídeo voltou (só libera de novo o vídeo pelo túnel; na mídia direta quem barra é o app)
export function sfuDropVideo(cid, uid, on = true) {
  if (on) noVideoOf.set(cid + ':' + uid, true); else noVideoOf.delete(cid + ':' + uid);
  const peer = rooms.get(cid)?.peers.get(uid); if (!peer || !on) return;
  for (const src of ['cam', 'screen', 'screenaudio']) peer.producers.get(src)?.close();
}

const producerInfo = (p, uid) => ({ producer_id: p.id, user_id: uid, kind: p.kind, source: p.appData.source });

// "Falando" medido no servidor (AudioLevelObserver): para quem está ensurdecido, que não recebe as vozes (economiza banda e
// processador) mas continua vendo quem fala. Só quem pediu ('levels') recebe SFU_SPEAKING, e só quando a lista muda.
// Limiar de -50 dBov e 250 ms: bate com o medidor do app em ~83% das amostras, acendendo ~150 ms depois
// (scripts/speaking-server-test.mjs).
const LEVEL_DB = +(process.env.SFU_SPEAK_DB || -50);
function levelsFor(r) {
  return r.levelsP ||= r.router.createAudioLevelObserver({ maxEntries: 16, threshold: LEVEL_DB, interval: 250 }).then((o) => {
    let last = '';
    const push = (ids) => { const k = ids.sort().join(); if (k === last) return; last = k; for (const x of r.peers.values()) if (x.wantLevels) x.notify('SFU_SPEAKING', { ids: ids.filter(id => !blockedFor(r, x.uid, id)) }); };
    o.on('volumes', (v) => (r.lastVoiceAt = Date.now(), push([...new Set(v.map(x => x.producer.appData.uid).filter(Boolean))])));
    o.on('silence', () => push([]));
    r.levelsNow = () => last ? last.split(',') : [];
    return o;
  });
}
// última vez que alguém falou na sala (o mesmo medidor acima, que existe em toda sala com microfone): o deploy só
// atualiza com a sala parada e a página só recarrega sozinha numa chamada parada (server/index.js callActive)
export const sfuLastVoice = (cid) => rooms.get(cid)?.lastVoiceAt || 0;
// Publica o producer na sala e avisa os demais participantes
function registerProducer(r, peer, source, p) {
  peer.producers.get(source)?.close();
  peer.producers.set(source, p);
  if (source === 'mic' && p.kind === 'audio') levelsFor(r).then(o => o.addProducer({ producerId: p.id }).catch(() => { }), () => { });
  if (source === 'mic' && peer.modMute) p.pause().catch(() => { }); // mutado pela moderação: o servidor não repassa a voz
  p.appData.uid = peer.uid;
  p.on('transportclose', () => peer.producers.get(source) === p && peer.producers.delete(source));
  p.observer.on('close', () => {
    if (peer.producers.get(source) === p) peer.producers.delete(source);
    for (const o of r.peers.values()) if (o !== peer) o.notify('SFU_PRODUCER_CLOSED', producerInfo(p, peer.uid));
  });
  for (const o of r.peers.values()) if (o !== peer) o.notify('SFU_NEW_PRODUCER', producerInfo(p, peer.uid));
  for (const o of r.peers.values()) if (o !== peer && o.tunnel) o.tunnel.add(p, peer.uid); // quem ouve pelo túnel (sfuTunnelAttach)
}

// ---------- Voz e vídeo pelo túnel ----------
// Para quem não alcança a mídia direto (CGNAT no servidor, rede só IPv4, sem VPN): a mídia vai e volta pela conexão do
// site (WebSocket em /voz-tunel, que passa pelo Cloudflare Tunnel como o resto; server/voztunnel.js). Aqui ela entra na
// sala por um DirectTransport do mediasoup: o que a pessoa manda vira producer como outro qualquer (os outros não notam
// diferença) e o que a sala transmite sai por consumers cujo RTP vai para o app.
// - Voz (microfone e áudio da transmissão): o app manda o Opus de 20 ms e o carimbo; aqui vira RTP.
// - Vídeo (câmera e tela): o app já manda os pacotes RTP prontos (VP8 ou H.264, public/voztunnel-video.js); pedidos de
//   quadro-chave de quem assiste (PLI/FIR) voltam ao app. O que chega da sala vai como RTP inteiro; vídeo começa pausado
//   e só anda enquanto o app assiste (pause), como na mídia direta.
// Mudo/ensurdecido pela moderação e a permissão de vídeo da sala valem igual.
// out: { add(slot, uid, source, kind, codec), del(slot), frame(slot, seq, ts, payload), rtp(slot, packet), key(source), closed() }
const TUN_PT = 100, TUN_MAX = 1500, TUN_VPT = { vp8: 101, h264: 102 };
const noVideoOf = new Map(); // `${cid}:${uid}` -> sem permissão de vídeo (sfuDropVideo)
// Camada da transmissão que vai pelo túnel. No DirectTransport não há estimativa de banda, e o servidor mandava sempre a
// cheia: uma transmissão de 20 Mbps por TCP através do Cloudflare não passa, e a imagem travava e saltava. Agora vale a
// maior camada que caiba em TUNNEL_VIDEO_KBPS (medida no que quem transmite está mandando); se mesmo assim o envio
// descartar pacotes, desce mais um degrau por um tempo. A camada escolhida à mão no painel de qualidade vale como está.
const TUN_VIDEO_KBPS = Number(process.env.TUNNEL_VIDEO_KBPS || 8000), TUN_TICK = Number(process.env.TUNNEL_LAYER_MS || 2000), TUN_DROPS = 40;
export function tunnelLayer(kbps, { want = 2, limit = 2, cur = 0, max = TUN_VIDEO_KBPS } = {}) {
  const top = Math.max(0, Math.min(want, limit, kbps.length - 1));
  // subir pede folga (90% do teto); continuar na camada tolera um pouco acima (115%), para não ficar trocando
  for (let i = top; i > 0; i--) if (kbps[i] > 0 && kbps[i] <= max * (i > cur ? 0.9 : 1.15)) return i;
  return 0;
}
const TUN_AUDIO = { mic: { channels: 1 }, screenaudio: { channels: 2 } };
export async function sfuTunnelAttach(cid, uid, out, opts = {}) {
  const r = rooms.get(cid), peer = r?.peers.get(uid);
  if (!peer) throw new Error('fora da sala');
  const nvKey = cid + ':' + uid;
  if (!noVideoOf.has(nvKey) && opts.noVideo) noVideoOf.set(nvKey, true);
  peer.tunnel?.close();
  const t = await r.router.createDirectTransport({ maxMessageSize: 262144, appData: { tunnel: true } });
  peer.transports.set(t.id, t);
  const tun = { closed: false, off: false, slots: new Map(), used: new Set(), prod: new Map() };
  const freeSlot = () => { for (let i = 1; i < 256; i++) if (!tun.used.has(i)) { tun.used.add(i); return i; } return 0; };
  const slotOf = (n) => { for (const x of tun.slots.values()) if (x.slot === n) return x; return null; };
  const setLayer = async (x, spatial) => {
    if (x.c.closed || x.cur === spatial) return;
    x.cur = spatial; await x.c.setPreferredLayers({ spatialLayer: spatial, temporalLayer: 2 }).catch(() => { });
  };
  // quanto cada camada está pesando agora (kbps), na ordem das camadas
  const layerKbps = async (p) => {
    const st = await p.getStats().catch(() => []);
    return p.rtpParameters.encodings.map((e) => (st.find(s => (e.rid ? s.rid === e.rid : s.ssrc === e.ssrc))?.bitrate || 0) / 1000);
  };
  const tuneLayer = async (x) => {
    if (x.c.closed || x.layers < 2 || x.source !== 'screen') return;
    if (x.manual >= 0) return setLayer(x, Math.min(x.manual, x.layers - 1));
    const now = Date.now(), drops = x.drops; x.drops = 0;
    if (x.limitUntil && now > x.limitUntil) { x.limit = 2; x.limitUntil = 0; }
    if (drops > TUN_DROPS && x.cur > 0) { x.limit = x.cur - 1; x.limitUntil = now + (x.wait = Math.min((x.wait || 15e3) * 2, 240e3)); }
    const kbps = await layerKbps(x.p);
    if (!kbps.some(k => k > 0)) return; // transmissão ainda começando
    await setLayer(x, tunnelLayer(kbps, { want: x.want, limit: x.limit, cur: x.cur ?? 0 }));
  };
  tun.tick = setInterval(() => { for (const x of tun.slots.values()) tuneLayer(x).catch(() => { }); }, TUN_TICK);
  tun.layer = (n, want, manual) => {
    const x = slotOf(n); if (!x || x.c.kind !== 'video') return;
    x.want = Math.max(0, Math.min(2, want | 0)); x.manual = manual >= 0 && manual <= 2 ? manual : -1;
    tuneLayer(x).catch(() => { });
  };
  tun.add = async (p, ownerUid) => {
    if (tun.closed || p.closed || ownerUid === uid) return;
    if ([...tun.slots.values()].some(x => x.c.producerId === p.id)) return;
    const slot = freeSlot(); if (!slot) return;
    let c;
    try { c = await t.consume({ producerId: p.id, rtpCapabilities: r.router.rtpCapabilities, paused: true }); } catch { tun.used.delete(slot); return; }
    if (tun.closed) { c.close(); return; }
    const source = p.appData.source, video = c.kind === 'video';
    c.appData.source = source; c.appData.tunnel = true; c.appData.from = ownerUid; if (blockedFor(r, uid, ownerUid, source)) c.appData.wBlocked = true;
    const x = { c, slot, p, source, want: 2, manual: -1, limit: 2, limitUntil: 0, drops: 0, cur: null, layers: 0 };
    tun.slots.set(c.id, x); peer.consumers.set(c.id, c);
    const gone = () => { if (!tun.slots.delete(c.id)) return; peer.consumers.delete(c.id); tun.used.delete(slot); if (!tun.closed) out.del(slot); };
    c.on('producerclose', gone); c.on('transportclose', gone); c.observer.on('close', gone);
    if (video) {
      // sem estimativa de banda no DirectTransport: a camada vem da preferência (tela cheia; câmera a do meio)
      if (c.type === 'simulcast' || c.type === 'svc') {
        x.layers = p.rtpParameters.encodings.length;
        await setLayer(x, source === 'cam' ? 1 : 0); // a tela começa na leve e sobe quando se sabe quanto pesa cada camada
      }
      c.on('rtp', (b) => { if (out.rtp(slot, b) === false) x.drops++; });
    } else c.on('rtp', (b) => {
      // RTP -> só o Opus: cabeçalho (12) + CSRCs + extensões + preenchimento
      if (b.length < 12) return;
      let o = 12 + 4 * (b[0] & 0x0f);
      if (b[0] & 0x10) { if (b.length < o + 4) return; o += 4 + 4 * b.readUInt16BE(o + 2); }
      const end = b.length - (b[0] & 0x20 ? b[b.length - 1] : 0);
      if (end <= o) return;
      out.frame(slot, b.readUInt16BE(2), b.readUInt32BE(4), b.subarray(o, end));
    });
    const codec = c.rtpParameters.codecs[0];
    out.add(slot, ownerUid, source, c.kind, codec ? { mime: codec.mimeType, profile: codec.parameters?.['profile-level-id'] || null } : null);
    // ensurdecido (no app ou pela moderação): a voz dos outros não chega. Vídeo espera o app pedir (tun.pause)
    // do outro time (wBlocked): fica pausado até os times mudarem (refreshBlocks devolve o que o app quer tocar)
    if (!video) { c.appData.clientPaused = false; if (!c.appData.wBlocked && !((tun.off || peer.modDeaf) && source === 'mic')) await c.resume().catch(() => { }); }
  };
  // voz que o app manda (microfone ou áudio da transmissão): Opus de 20 ms com o carimbo em amostras de 48 kHz -> RTP
  const audioProducer = (source) => {
    let st = tun.prod.get(source);
    if (st?.p && !st.p.closed) return st.p;
    if (st?.wait) return st.wait;
    if (source !== 'mic' && noVideoOf.get(nvKey)) return null;
    st = { seq: Math.floor(Math.random() * 65535), ssrc: 2000000 + Math.floor(Math.random() * 1e8), p: null };
    tun.prod.set(source, st);
    const ch = TUN_AUDIO[source].channels;
    st.wait = t.produce({ kind: 'audio', appData: { source }, rtpParameters: {
      codecs: [{ mimeType: 'audio/opus', payloadType: TUN_PT, clockRate: 48000, channels: 2, parameters: { useinbandfec: 1, ...(ch === 2 ? { 'sprop-stereo': 1, stereo: 1 } : {}) } }],
      encodings: [{ ssrc: st.ssrc }] } }).then((p) => {
      st.wait = null;
      if (tun.closed || tun.prod.get(source) !== st) { p.close(); return null; }
      st.p = p; registerProducer(r, peer, source, p); return p;
    }, () => { st.wait = null; tun.prod.delete(source); return null; });
    return st.wait;
  };
  tun.audio = async (source, ts, payload) => {
    if (tun.closed || !TUN_AUDIO[source] || !payload.length || payload.length > TUN_MAX) return;
    const p = await audioProducer(source); if (!p || p.closed) return;
    const st = tun.prod.get(source), h = Buffer.allocUnsafe(12);
    h[0] = 0x80; h[1] = TUN_PT; h.writeUInt16BE(st.seq = (st.seq + 1) & 0xffff, 2); h.writeUInt32BE(ts >>> 0, 4); h.writeUInt32BE(st.ssrc, 8);
    try { p.send(Buffer.concat([h, payload])); } catch { }
  };
  // vídeo que o app manda: começa (vstart: codec e ssrc), pacotes RTP prontos (vrtp) e para (stop)
  tun.vstart = async (source, codec, ssrc) => {
    if (tun.closed || (source !== 'cam' && source !== 'screen') || !TUN_VPT[codec]) return false;
    if (noVideoOf.get(nvKey)) return false;
    tun.stop(source);
    ssrc = ssrc >>> 0; if (!ssrc) return false;
    const st = { ssrc, pt: TUN_VPT[codec], p: null };
    tun.prod.set(source, st);
    const fb = [{ type: 'nack', parameter: 'pli' }, { type: 'ccm', parameter: 'fir' }];
    const c = codec === 'vp8'
      ? { mimeType: 'video/VP8', payloadType: st.pt, clockRate: 90000, rtcpFeedback: fb }
      : { mimeType: 'video/H264', payloadType: st.pt, clockRate: 90000, parameters: { 'packetization-mode': 1, 'profile-level-id': '42e01f', 'level-asymmetry-allowed': 1 }, rtcpFeedback: fb };
    let p;
    try { p = await t.produce({ kind: 'video', appData: { source, tunnel: true }, rtpParameters: { codecs: [c], encodings: [{ ssrc }] } }); }
    catch { if (tun.prod.get(source) === st) tun.prod.delete(source); return false; }
    if (tun.closed || tun.prod.get(source) !== st) { p.close(); return false; }
    st.p = p; registerProducer(r, peer, source, p);
    return true;
  };
  tun.vrtp = (source, pkt) => {
    const st = tun.prod.get(source); if (!st?.p || st.p.closed || pkt.length < 12 || pkt.length > TUN_MAX) return;
    if ((pkt[1] & 0x7f) !== st.pt || pkt.readUInt32BE(8) !== st.ssrc) return; // só o que foi anunciado no vstart
    try { st.p.send(pkt); } catch { }
  };
  tun.stop = (source) => {
    const st = tun.prod.get(source); if (!st) return;
    tun.prod.delete(source);
    try { st.p?.close(); } catch { }
    if (peer.producers.get(source) === st.p) peer.producers.delete(source);
  };
  // pedidos de quadro-chave de quem assiste (PLI/FIR que o mediasoup manda ao producer) -> o app força um quadro-chave
  t.on('rtcp', (b) => {
    for (let o = 0; o + 12 <= b.length;) {
      const len = (b.readUInt16BE(o + 2) + 1) * 4, pt = b[o + 1], fmt = b[o] & 0x1f;
      if (pt === 206 && (fmt === 1 || fmt === 4)) {
        const ssrc = fmt === 1 ? b.readUInt32BE(o + 8) : (o + 16 <= b.length ? b.readUInt32BE(o + 12) : 0);
        for (const [source, st] of tun.prod) if (st.ssrc === ssrc && st.pt) out.key(source);
      }
      if (len <= 0) break; o += len;
    }
  });
  // o app assiste (ou parou de assistir) um vídeo/áudio de transmissão; pedido de quadro-chave de um vídeo que chega
  tun.pause = (n, on) => {
    const x = slotOf(n); if (!x || x.c.closed) return;
    x.c.appData.clientPaused = !!on;
    if (!on && (x.c.appData.wBlocked || (x.c.appData.source === 'mic' && (tun.off || peer.modDeaf)))) return;
    (on ? x.c.pause() : x.c.resume()).catch(() => { });
  };
  // este navegador não abre o H.264 daquele vídeo (Linux sem o codec, Firefox): pede a quem transmite para trocar pelo
  // VP8 (como no consume da mídia direta). Vale também para o programa nativo, que então volta à captura do navegador
  tun.nocodec = (n) => {
    const x = slotOf(n); if (!x) return;
    for (const o of r.peers.values()) for (const p of o.producers.values()) {
      if (p.id !== x.c.producerId || p.kind !== 'video' || p.appData.fallbackAsked || !/h264/i.test(p.rtpParameters.codecs[0]?.mimeType || '')) continue;
      p.appData.fallbackAsked = true; o.notify('SFU_CODEC_FALLBACK', { source: p.appData.source, native: !!p.appData.native });
    }
  };
  tun.key = (n) => { const x = slotOf(n); if (x?.c.kind === 'video' && !x.c.closed) x.c.requestKeyFrame().catch(() => { }); };
  tun.setOff = (off) => {
    tun.off = !!off;
    for (const { c } of tun.slots.values()) if (c.appData.source === 'mic' && !c.closed) (tun.off || peer.modDeaf || c.appData.wBlocked ? c.pause() : c.resume()).catch(() => { });
  };
  tun.close = () => { if (tun.closed) return; tun.closed = true; clearInterval(tun.tick); if (peer.tunnel === tun) peer.tunnel = null; peer.transports.delete(t.id); try { t.close(); } catch { } };
  t.observer.on('close', () => { const was = tun.closed; tun.close(); if (!was) out.closed(); });
  peer.tunnel = tun;
  for (const o of r.peers.values()) if (o !== peer) for (const p of o.producers.values()) await tun.add(p, o.uid);
  return { audio: tun.audio, vstart: tun.vstart, vrtp: tun.vrtp, stop: tun.stop, pause: tun.pause, key: tun.key, layer: tun.layer, nocodec: tun.nocodec, setOff: tun.setOff, close: tun.close };
}

// Bot de música: recebe RTP/Opus local (ffmpeg) e publica como o microfone de um participante.
// O ffmpeg deve enviar para 127.0.0.1:<port> com o payload type 101 e o ssrc devolvidos.
export async function sfuAttachRtp(cid, uid) {
  const r = rooms.get(cid), peer = r?.peers.get(uid);
  if (!peer) throw new Error('fora da sala');
  // RTC_PLAIN_IP: 127.0.0.1 (o app no mesmo container) ou 0.0.0.0 (voz no próprio container: o app manda pela rede interna)
  const t = await r.router.createPlainTransport({ listenInfo: { protocol: 'udp', ip: process.env.RTC_PLAIN_IP || '127.0.0.1' }, rtcpMux: true, comedia: true });
  const ssrc = 1000000 + Math.floor(Math.random() * 1e8);
  let p;
  try {
    p = await t.produce({ kind: 'audio', appData: { source: 'mic' }, rtpParameters: {
      codecs: [{ mimeType: 'audio/opus', payloadType: 101, clockRate: 48000, channels: 2, parameters: { useinbandfec: 1, 'sprop-stereo': 1 } }],
      encodings: [{ ssrc }] } });
  } catch (e) { t.close(); throw e; } // sem isto o transporte ficava aberto (porta UDP presa) até o roteador fechar
  peer.transports.set(t.id, t);
  t.observer.on('close', () => peer.transports.delete(t.id));
  registerProducer(r, peer, 'mic', p);
  return { transport: t, producer: p, port: t.tuple.localPort, ssrc, payloadType: 101, close: () => { try { p.close(); } catch { } try { t.close(); } catch { } } };
}

// Transmissão nativa (teste de 120 FPS): um programa no PC captura a tela, comprime em H.264 na placa de vídeo e
// manda RTP puro (UDP) para esta porta. Aparece na sala como a transmissão de tela da pessoa.
// Porta(s): RTC_NATIVE_PORTS (padrão 40001-40010, UDP), anunciadas no mesmo IP do SFU. comedia: o servidor aprende o
// endereço de quem enviar o primeiro pacote (só quem tem o código sabe a porta e o ssrc; numa VPN isso basta para o teste).
const NATIVE_PORTS = (() => { const [a, b] = String(process.env.RTC_NATIVE_PORTS || '40001-40010').split('-').map(Number); return { min: a || 40001, max: b || a || 40010 }; })();
function nativeListen() {
  if (process.env.RTC_ANNOUNCED_IP) return { protocol: 'udp', ip: '0.0.0.0', announcedAddress: process.env.RTC_ANNOUNCED_IP.split(',')[0].trim(), portRange: NATIVE_PORTS };
  return { protocol: 'udp', ip: '0.0.0.0', portRange: NATIVE_PORTS };
}
export const NATIVE_PT = 102;
// layers: quantas camadas (simulcast por ssrc, da mais leve para a cheia); o SFU escolhe para cada espectador a que cabe na banda dele
export async function sfuAttachNative(cid, uid, layers = 1) {
  const r = rooms.get(cid), peer = r?.peers.get(uid);
  if (!peer) throw new Error('fora da sala');
  // SRTP: só quem recebeu a chave (o app de quem transmite, pelo gateway autenticado) consegue mandar vídeo nesta porta
  const t = await r.router.createPlainTransport({ listenInfo: nativeListen(), rtcpMux: true, comedia: true, enableSctp: false, enableSrtp: true, srtpCryptoSuite: 'AES_CM_128_HMAC_SHA1_80' });
  const key = crypto.randomBytes(30).toString('base64');
  try { await t.connect({ srtpParameters: { cryptoSuite: 'AES_CM_128_HMAC_SHA1_80', keyBase64: key } }); } catch (e) { t.close(); throw e; }
  const n = Math.max(1, Math.min(3, layers | 0)), base = 1000000 + Math.floor(Math.random() * 1e8);
  const ssrcs = Array.from({ length: n }, (_, i) => base + i * 7919), ssrc = ssrcs[n - 1];
  let p;
  try {
    p = await t.produce({ kind: 'video', appData: { source: 'screen', native: true, layers: n }, rtpParameters: {
      codecs: [{ mimeType: 'video/H264', payloadType: NATIVE_PT, clockRate: 90000,
        parameters: { 'packetization-mode': 1, 'profile-level-id': '42e01f', 'level-asymmetry-allowed': 1 },
        rtcpFeedback: [{ type: 'nack' }, { type: 'nack', parameter: 'pli' }, { type: 'ccm', parameter: 'fir' }] }],
      encodings: ssrcs.map(x => ({ ssrc: x })) } });
  } catch (e) { t.close(); throw e; }
  t.appData.nativeProducer = p.id; // native_punch acha a porta deste transporte pelo id da transmissão
  peer.transports.set(t.id, t);
  t.observer.on('close', () => peer.transports.delete(t.id));
  registerProducer(r, peer, 'screen', p);
  // furo: endereço público do furo no CGNAT e os servidores STUN dele (o app manda o programa por ali quando a mídia dele já vai pelo furo)
  const furo = punch?.address() || null;
  return { transport: t, producer: p, port: t.tuple.localPort, ip: t.tuple.localAddress, ssrc, ssrcs, payloadType: NATIVE_PT, key, serverKey: t.srtpParameters.keyBase64, furo, stun: furo ? punch.stun() : null,
    close: () => { try { p.close(); } catch { } try { t.close(); } catch { } } };
}

// Requisições do cliente (via gateway). Retorna o payload da resposta ou lança erro.
export async function sfuRequest(cid, uid, op, d) {
  const r = rooms.get(cid), peer = r?.peers.get(uid);
  if (!peer) throw new Error('fora da sala');
  const transport = () => { const t = peer.transports.get(String(d.transport_id)); if (!t) throw new Error('transporte inválido'); return t; };
  switch (op) {
    case 'transport': {
      if ([...peer.transports.values()].filter(t => t.appData?.dir).length >= 2) throw new Error('transportes demais');
      // SCTP ligado: os comandos do jogar junto/controle remoto vão pelo mesmo caminho da mídia (DataChannel, produce_data)
      const t = await r.router.createWebRtcTransport({ webRtcServer: r.w.webRtcServer, enableUdp: true, enableTcp: true, preferUdp: true, initialAvailableOutgoingBitrate: 8_000_000, enableSctp: true, numSctpStreams: { OS: 16, MIS: 16 }, maxSctpMessageSize: 16384, appData: { dir: d.dir === 'send' ? 'send' : 'recv' } });
      if (t.appData.dir === 'recv' && MIN_OUT_KBPS > 0) { await t.setMinOutgoingBitrate(MIN_OUT_KBPS * 1000).catch(() => { }); t.appData.floorOn = true; }
      t.observer.on('close', () => { for (const k of ['floorTimer', 'weakT', 'slowT', 'holdT']) clearTimeout(t.appData[k]); });
      peer.transports.set(t.id, t);
      return { id: t.id, iceParameters: t.iceParameters, iceCandidates: withPunch(t.iceCandidates), dtlsParameters: t.dtlsParameters, sctpParameters: t.sctpParameters };
    }
    // o endereço público de quem está na chamada: o servidor manda o primeiro pacote para lá (furo no CGNAT)
    case 'punch': return { n: punch?.open(uid, d.candidates, r.w.port) || 0 };
    // programa nativo pelo furo: o endereço público que ele descobriu por STUN; o furo libera e repassa à porta da transmissão nativa dele
    case 'native_punch': {
      const t = [...peer.transports.values()].find(x => x.appData?.nativeProducer === String(d.producer_id) && !x.closed);
      if (!t) throw new Error('transmissão nativa não encontrada');
      return { n: punch?.openNative(uid, d.ip, d.port, t.tuple.localPort) || 0 };
    }
    // pelo túnel: testa se a mídia direta já alcança o servidor (public/voice.js probeDirect). Um transporte à parte, só com
    // um canal de dados que ninguém recebe; some sozinho em 20 s
    case 'probe': {
      peer.probe?.close();
      const t = await r.router.createWebRtcTransport({ webRtcServer: r.w.webRtcServer, enableUdp: true, enableTcp: true, preferUdp: true, enableSctp: true, numSctpStreams: { OS: 16, MIS: 16 }, appData: { probe: true } });
      peer.probe = t; peer.transports.set(t.id, t);
      const timer = setTimeout(() => t.close(), 20000); timer.unref?.();
      t.observer.on('close', () => { clearTimeout(timer); peer.transports.delete(t.id); if (peer.probe === t) peer.probe = null; });
      return { id: t.id, iceParameters: t.iceParameters, iceCandidates: withPunch(t.iceCandidates), dtlsParameters: t.dtlsParameters, sctpParameters: t.sctpParameters };
    }
    case 'probe_data': {
      const t = transport(); if (!t.appData.probe) throw new Error('transporte inválido');
      const dp = await t.produceData({ sctpStreamParameters: d.sctpStreamParameters, label: 'probe', protocol: '', appData: { probe: true } });
      return { id: dp.id };
    }
    case 'probe_close': peer.probe?.close(); return {};
    case 'connect': await transport().connect({ dtlsParameters: d.dtlsParameters }); return {};
    // conexão de mídia caiu (troca de Wi-Fi, 4G, oscilação): credenciais ICE novas para o app reconectar sem refazer tudo
    case 'restart_ice': { const t = transport(); return { iceParameters: await t.restartIce() }; }
    case 'produce': {
      const t = transport(), source = String(d.source);
      if (t.appData.dir !== 'send' || !SOURCES.includes(source) || d.kind !== KIND_OF[source]) throw new Error('produção inválida');
      const p = await t.produce({ kind: d.kind, rtpParameters: d.rtpParameters, appData: { source }, ...(d.kind === 'video' ? { keyFrameRequestDelay: KEY_EVERY_MS } : {}) });
      registerProducer(r, peer, source, p);
      return { id: p.id };
    }
    // Comandos do jogar junto pelo caminho da mídia (UDP direto), em vez do gateway (que passa pela Cloudflare duas vezes:
    // quem joga -> servidor -> quem transmite). Cada pessoa tem no máximo um canal de comandos ('input'); quem transmite
    // escolhe de quem recebe (consume_data com o uid de quem joga) e confere cada evento no próprio app (public/remote.js),
    // como o servidor faz no REMOTE_INPUT. O servidor só repassa: o canal não alcança ninguém que não pediu.
    case 'produce_data': {
      const t = transport(); if (t.appData.dir !== 'send') throw new Error('transporte inválido');
      peer.dataProducer?.close();
      const dp = await t.produceData({ sctpStreamParameters: d.sctpStreamParameters, label: 'input', protocol: '', appData: { input: true } });
      peer.dataProducer = dp; dp.observer.on('close', () => { if (peer.dataProducer === dp) peer.dataProducer = null; });
      return { id: dp.id };
    }
    case 'consume_data': {
      const t = transport(), from = r.peers.get(String(d.from)), dp = from?.dataProducer;
      if (t.appData.dir !== 'recv' || from === peer) throw new Error('transporte inválido');
      if (!dp || dp.closed) return { none: true };
      for (const c of t.appData.dataCons || []) if (c.appData.from === from.uid && !c.closed) c.close(); // um por pessoa
      if ((t.appData.dataCons?.size || 0) >= 8) throw new Error('canais demais');
      const c = await t.consumeData({ dataProducerId: dp.id, appData: { from: from.uid } });
      (t.appData.dataCons ||= new Set()).add(c); c.observer.on('close', () => t.appData.dataCons?.delete(c));
      return { id: c.id, dataProducerId: dp.id, sctpStreamParameters: c.sctpStreamParameters, label: c.label, protocol: c.protocol };
    }
    case 'close_producer': { const p = peer.producers.get(String(d.source)); p?.close(); return {}; }
    // vídeo da transmissão pausado por quem transmite (o jogo saiu do monitor capturado, ver voice.js applyOver): os
    // consumidores ficam pausados de verdade (sem cair a nota da conexão de quem assiste) e, ao voltar, o mediasoup pede um
    // quadro-chave. Só o vídeo: o áudio do jogo continua
    // Ao voltar, o vídeo retomado ganha o piso de subida de quem assiste (rampFloor), como no 'resume' de um consumidor: em
    // segundos de pausa a estimativa de banda dessas pessoas caía e o mediasoup não escolhia camada nenhuma até ela subir
    // de novo. Quem assiste ficava com a imagem parada por até ~5 s (scripts/screen-over-test.mjs falhava 3 vezes em 5)
    case 'pause_producer': {
      const p = peer.producers.get('screen'); if (d.source !== 'screen' || !p || p.closed) return {};
      await (d.paused ? p.pause() : p.resume());
      if (!d.paused) for (const x of r.peers.values()) for (const c of x.consumers.values()) if (c.producerId === p.id && !c.closed && !c.paused) { rampFloor(c.appData.recvT); wakeLayers(c); }
      return {};
    }
    case 'producers': { // o que já está sendo transmitido na sala
      const out = [];
      for (const o of r.peers.values()) if (o !== peer) for (const p of o.producers.values()) out.push(producerInfo(p, o.uid));
      return { producers: out };
    }
    case 'consume': {
      const t = transport(), pid = String(d.producer_id);
      if (t.appData.dir !== 'recv') throw new Error('transporte inválido');
      if (!r.router.canConsume({ producerId: pid, rtpCapabilities: d.rtpCapabilities })) {
        // quem pediu não decodifica o codec da transmissão (ex.: H.264 High num PC sem decodificação de vídeo pela placa):
        // pede a quem transmite para trocar pelo VP8, que todo navegador recebe; a nova transmissão chega a todos sozinha
        for (const o of r.peers.values()) for (const p of o.producers.values()) {
          if (p.id !== pid || p.kind !== 'video' || p.appData.native || p.appData.fallbackAsked || !/h264/i.test(p.rtpParameters.codecs[0]?.mimeType || '')) continue;
          p.appData.fallbackAsked = true; o.notify('SFU_CODEC_FALLBACK', { source: p.appData.source });
        }
        throw new Error('não é possível consumir');
      }
      const c = await t.consume({ producerId: pid, rtpCapabilities: d.rtpCapabilities, paused: true });
      peer.consumers.set(c.id, c);
      // conexão fraca de quem recebe: a nota (0-10) do que chega até ela cai com perda. Aí o piso de banda deixa de valer
      // para essa pessoa (senão o servidor seguia mandando vídeo acima do que a internet dela aguenta e a voz picotava)
      // (o piso menor também sai sozinho em FLOOR_MS: antes ficava para sempre, e quem tinha menos de 800 kbps recebia vídeo
      // acima da internet dela até fechar a transmissão, com a voz picotando o tempo todo)
      c.on('score', (sc) => {
        if (sc.score >= 7 || t.appData.weak || !(MIN_OUT_KBPS > WEAK_KBPS)) return;
        markWeak(t); clearTimeout(t.appData.floorTimer); t.setMinOutgoingBitrate(t.appData.floorOn ? WEAK_KBPS * 1000 : 0).catch(() => { });
        if (t.appData.floorOn && FLOOR_MS > 0) { t.appData.floorTimer = setTimeout(() => { if (!t.closed) { t.appData.floorOn = false; t.setMinOutgoingBitrate(0).catch(() => { }); } }, FLOOR_MS); t.appData.floorTimer.unref?.(); }
      });
      c.appData.recvT = t;
      for (const o of r.peers.values()) for (const p of o.producers.values()) if (p.id === pid) { c.appData.source = p.appData.source; c.appData.from = o.uid; }
      if (blockedFor(r, uid, c.appData.from, c.appData.source)) c.appData.wBlocked = true;
      const drop = () => { if (peer.consumers.delete(c.id)) peer.notify('SFU_CONSUMER_CLOSED', { consumer_id: c.id }); };
      c.on('producerclose', drop); c.on('transportclose', () => peer.consumers.delete(c.id));
      return { id: c.id, producer_id: pid, kind: c.kind, rtpParameters: c.rtpParameters, producerPaused: c.producerPaused };
    }
    case 'slow': await slowDown(peer, d.kbps); return {};
    case 'levels': { // quer saber quem fala pelo servidor (ensurdecido): já recebe a lista de agora
      peer.wantLevels = !!d.on; if (peer.wantLevels) await levelsFor(r);
      return { ids: peer.wantLevels ? r.levelsNow?.() || [] : [] };
    }
    case 'pause': { const c = peer.consumers.get(String(d.consumer_id)); if (c) { c.appData.clientPaused = !!d.paused; if (d.paused) await c.pause(); else if (!micMayPlay(peer, c)) { /* ensurdecido pela moderação ou fora de um sussurro */ } else { await c.resume(); if (c.kind === 'video') { rampFloor(c.appData.recvT); wakeLayers(c); } } } return {}; }
    case 'layers': { const c = peer.consumers.get(String(d.consumer_id)); if (c?.kind === 'video') { const sp = Math.max(0, Math.min(2, d.spatial | 0)); const up = sp > (c.preferredLayers?.spatialLayer ?? 2); await c.setPreferredLayers({ spatialLayer: sp, temporalLayer: 2 }).catch(() => { }); if (up) rampFloor(c.appData.recvT); } return {}; }
    // perda de verdade da voz que esta pessoa envia, vista pelo servidor. O relatório RTCP que o navegador recebe não serve:
    // com a correção de erros do Opus ligada, o mediasoup põe nele a PIOR perda entre quem ouve (para o Opus mandar mais
    // correção), então a internet ruim de um ouvinte aparecia como "perda saindo" de quem fala (public/callqual.js)
    // vigia do envio de áudio (public/audiowatch.js): os produtores de áudio abertos desta pessoa e os pacotes recebidos
    case 'myaudio': {
      const out = {};
      for (const [source, p] of peer.producers) {
        if (p.kind !== 'audio' || p.closed) continue;
        let n = 0; for (const st of await p.getStats().catch(() => [])) if (st.type === 'inbound-rtp') n += st.packetCount || 0;
        out[source] = { packets: n, paused: !!p.paused };
      }
      return out;
    }
    case 'upstats': {
      let count = 0, lost = 0, seen = false;
      for (const p of peer.producers.values()) {
        if (p.kind !== 'audio' || p.closed) continue;
        for (const st of await p.getStats().catch(() => [])) if (st.type === 'inbound-rtp') { seen = true; count += st.packetCount || 0; lost += Math.max(0, st.packetsLost || 0); }
      }
      return seen ? { count, lost } : {};
    }
    // quem transmite pelo Chromium pergunta como estão os espectadores da SUA tela (public/voice.js govTick): banda estimada
    // pelo servidor para cada um e a nota do que chega. Decide se as camadas leves do simulcast podem ficar desligadas.
    case 'screen_viewers': {
      const sp = peer.producers.get('screen'); if (!sp || sp.kind !== 'video') return { viewers: [] };
      const viewers = [];
      for (const o of r.peers.values()) {
        if (o === peer) continue;
        for (const c of o.consumers.values()) {
          if (c.closed || c.producerId !== sp.id || c.paused) continue;
          const st = await c.appData.recvT?.getStats().catch(() => null);
          viewers.push({ avail: st?.[0]?.availableOutgoingBitrate ?? null, score: c.score?.score ?? null });
        }
      }
      return { viewers };
    }
    // clipe da transmissão de outra pessoa sem recomprimir (public/cliptap-worker.js): o clipe só começa num quadro-chave e o
    // Chromium quase não manda um sozinho. Quem grava pede; o quadro-chave sai para TODOS que assistem, então vale um por
    // transmissão a cada KEY_GAP_MS, por mais gente que peça
    case 'keyframe': {
      const c = peer.consumers.get(String(d.consumer_id)); if (c?.kind !== 'video') return { ok: false };
      const now = Date.now(), last = keyAsked.get(c.producerId) || 0;
      if (now - last < KEY_GAP_MS) return { ok: false, wait: KEY_GAP_MS - (now - last) };
      keyAsked.set(c.producerId, now); if (keyAsked.size > 500) keyAsked.delete(keyAsked.keys().next().value);
      await c.requestKeyFrame().catch(() => { });
      return { ok: true };
    }
    case 'resume': { const c = peer.consumers.get(String(d.consumer_id)); if (c) c.appData.clientPaused = false; if (c && !micMayPlay(peer, c)) return {}; await c?.resume(); if (c?.kind === 'video') { rampFloor(c.appData.recvT); wakeLayers(c); } return {}; }
    default: throw new Error('operação desconhecida');
  }
}

// Para o painel de admin / diagnóstico
export const sfuStats = () => ({ enabled: sfuEnabled(), rooms: rooms.size, peers: [...rooms.values()].reduce((n, r) => n + r.peers.size, 0) });
// estado de cada worker (painel de saúde): vivo/morto, quantas vezes foi recriado, pico de CPU, salas e pessoas
export const sfuWorkers = () => workers.map(w => ({ port: w.port, pid: w.worker?.pid, alive: !w.dead, restarts: w.restarts || 0, diedAt: w.diedAt || null, startedAt: w.startedAt, peakCpu: w.peakCpu,
  rooms: [...rooms.values()].filter(r => r.w === w).length, peers: [...rooms.values()].filter(r => r.w === w).reduce((n, r) => n + r.peers.size, 0) }));
export const sfuEvents = () => events.slice();

// Carga dos workers do mediasoup: CPU (% de um núcleo, entre duas amostras), memória e contagem de objetos.
// Amostrado a cada 15 s; guarda o pico e as últimas amostras. Se o pico se aproximar de 100% de um núcleo, é hora de usar mais workers.
// Com vários workers: cpu = o do worker mais carregado (é ele que trava primeiro); "per_worker" traz cada um.
const loadHist = []; let peakCpu = 0;
// vigia de travamento: cada amostra é também um "está vivo?" com prazo. HANG_FAILS sem resposta seguidas = travado
const HANG_MS = Number(process.env.SFU_HANG_MS || 10000), HANG_FAILS = 3;
async function ask(w) {
  let t;
  try {
    const ru = await Promise.race([w.worker.getResourceUsage(), new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`sem resposta em ${HANG_MS / 1000} s`)), HANG_MS); })]);
    w.noReply = 0; return ru;
  } catch (e) {
    if (!w.dead && !w.worker.closed && ++w.noReply >= HANG_FAILS) killHung(w, e.message);
    return null;
  } finally { clearTimeout(t); }
}
async function sampleLoad() {
  const ws = live(); if (!ws.length) return null;
  const now = Date.now(), per = [];
  for (const w of ws) {
    const ru = await ask(w); if (!ru) continue;
    let cpu = null;
    if (w.lastRu) { const dt = now - w.lastRu.t, du = (ru.ru_utime + ru.ru_stime) - w.lastRu.cpu; cpu = dt > 0 ? +(du / dt * 100).toFixed(1) : null; } // ru_utime/ru_stime em ms (mediasoup): % de um núcleo
    w.lastRu = { t: now, cpu: ru.ru_utime + ru.ru_stime };
    if (cpu != null) w.peakCpu = Math.max(w.peakCpu, cpu);
    per.push({ port: w.port, cpu, rssMB: Math.round(ru.ru_maxrss / 1024), rooms: [...rooms.values()].filter(r => r.w === w).length, peers: [...rooms.values()].filter(r => r.w === w).reduce((n, r) => n + r.peers.size, 0) });
  }
  let transports = 0, producers = 0, consumers = 0;
  for (const r of rooms.values()) for (const p of r.peers.values()) { transports += p.transports.size; producers += p.producers.size; consumers += p.consumers.size; }
  const cpus = per.map(x => x.cpu).filter(x => x != null), cpu = cpus.length ? Math.max(...cpus) : null;
  const smp = { t: now, cpu, rssMB: per.reduce((n, x) => n + x.rssMB, 0), rooms: rooms.size, peers: [...rooms.values()].reduce((n, r) => n + r.peers.size, 0), transports, producers, consumers, ...(per.length > 1 ? { per_worker: per } : {}) };
  if (cpu != null) peakCpu = Math.max(peakCpu, cpu);
  loadHist.push(smp); if (loadHist.length > 240) loadHist.shift();
  return smp;
}
let sampling = false; // uma amostra por vez (worker travado não empilha pedidos)
setInterval(() => { if (sampling) return; sampling = true; sampleLoad().catch(() => { }).finally(() => { sampling = false; }); }, Number(process.env.SFU_SAMPLE_MS || 15000)).unref();
export async function sfuLoad() {
  const cur = await sampleLoad();
  return { enabled: sfuEnabled(), workers: live().length, current: cur, peakCpuPercent: peakCpu, history: loadHist.slice(-40) };
}

// Para o processo da voz (server/voz.js), que mantém as salas vivas enquanto o app reinicia: quem está em cada sala
// e quando cada uma teve fala pela última vez
export const sfuRooms = () => [...rooms].map(([cid, r]) => ({ cid, peers: [...r.peers.keys()] }));
export const sfuLastVoices = () => Object.fromEntries([...rooms].filter(([, r]) => r.lastVoiceAt).map(([cid, r]) => [cid, r.lastVoiceAt]));
