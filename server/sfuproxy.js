// O SFU visto do app quando ele roda como filho do processo da voz (server/voz.js): a mesma API do server/sfu.js, só que
// cada operação vira um pedido por IPC. As consultas síncronas (sfuEnabled, sfuWorkers, sfuEvents, sfuLastVoice) leem o
// estado que o processo da voz manda a cada 2 s. Os eventos do SFU para uma pessoa (notify) chegam por aqui e vão para a
// função registrada no sfuJoin (ou no sfuAdopt, para quem já estava na sala quando o app reiniciou).
// Voz no próprio container (LC_VOZ_SOCK): as mesmas mensagens por um socket Unix (server/vozcanal.js). O app não sai
// quando a voz some: tenta de novo e, se voltar uma voz NOVA (outro BOOT: salas vazias), manda SFU_RESET a quem estava
// nas salas pela mesma função de cada um. O app de cada pessoa refaz só a mídia (SFU_REJOIN), sem sair da sala; o bot
// de música entra de novo sozinho (server/music.js sfuReset).
import { EventEmitter } from 'node:events';
import dns from 'node:dns/promises';
import { connectVoz } from './vozcanal.js';

let seq = 0, info = { enabled: false, workers: [], events: [], lastVoice: {} }, onEvt = () => { };
const pend = new Map(), notifies = new Map(), natives = new Map(); // natives: h -> producer (proxy)
const key = (cid, uid) => cid + '|' + uid;
const SOCK = process.env.LC_VOZ_SOCK || '';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let ch = null, boot = null; // ch: canal do socket (no fork é o próprio process); boot: a voz em que este app está

function onMsg(m) {
  if (!m || typeof m !== 'object') return;
  if (m.re) { const p = pend.get(m.re); if (!p) return; pend.delete(m.re); clearTimeout(p.t); if (m.error) p.rej(new Error(m.error)); else p.res(m.data); return; }
  if (m.ev === 'notify') { try { notifies.get(key(m.cid, m.uid))?.(m.t, m.d); } catch (e) { console.error('sfu notify', e); } }
  else if (m.ev === 'info') info = m.info;
  else if (m.ev === 'sfu_event') { try { onEvt(m.kind, m.text); } catch { } }
  else if (m.ev === 'native_closed') { const p = natives.get(m.h); if (p) { natives.delete(m.h); p.closed = true; p.observer.emit('close'); } }
}
if (!SOCK) {
  process.on('message', onMsg);
  // o processo da voz sumiu (não deveria: ele é o pai): sem ele não há chamada nenhuma, então o app sai junto
  process.on('disconnect', () => { console.error('  processo da voz desconectou: encerrando o app'); process.exit(1); });
}
const failAll = (why) => { for (const [id, p] of pend) { pend.delete(id); clearTimeout(p.t); p.rej(new Error(why)); } };
// a voz respondeu ao hello: túnel da voz (para server/tunnelproxy.js) e, numa voz nova, o reinício da mídia de todos
function hello(r) {
  info = r.info;
  if (r.tunnel) { process.env.LC_TUNNEL_HOST = r.tunnel.host; process.env.LC_TUNNEL_PORT = String(r.tunnel.port); process.env.LC_TUNNEL_KEY = r.tunnel.key; }
  const fresh = !!(boot && r.boot && r.boot !== boot); boot = r.boot || boot;
  if (!fresh) return;
  console.log(`  Voz: conectado a um processo da voz novo; ${notifies.size} participante(s) refazem a mídia nele`);
  for (const [h, p] of natives) { natives.delete(h); p.closed = true; p.observer.emit('close'); }
  for (const fn of [...notifies.values()]) { try { fn('SFU_RESET', { reason: 'voz' }); } catch (e) { console.error('sfu reset', e); } }
}
let linking = null, firstHello = null;
function link() {
  return (linking ||= (async () => {
    for (let i = 0; ; i++) {
      try {
        const c = await connectVoz(SOCK);
        ch = c; c.on('message', onMsg);
        c.on('close', () => { if (ch !== c) return; ch = null; info = { ...info, enabled: false }; failAll('o processo da voz desconectou'); console.log('  Voz: a conexão com o processo da voz caiu; tentando de novo'); link(); });
        linking = null;
        try { hello(await call('hello')); firstHello?.(); } catch (e) { console.log('  Voz: hello falhou', e.message); c.close(); }
        return;
      } catch { if (i === 0) console.log(`  Voz: esperando o processo da voz em ${SOCK}`); await sleep(Math.min(2000, 250 * (i + 1))); }
    }
  })());
}
// RTP do bot de música: o endereço da voz (nome do container na rede interna) vira IP uma vez só
const ips = new Map();
const hostIp = async (h) => (!h || h === '127.0.0.1') ? '127.0.0.1' : ips.get(h) || (await dns.lookup(h, { family: 4 }).then(r => { ips.set(h, r.address); return r.address; }));

function call(name, ...args) {
  return new Promise((res, rej) => {
    const id = ++seq;
    const t = setTimeout(() => { pend.delete(id); rej(new Error('o processo da voz não respondeu')); }, 20e3);
    pend.set(id, { res, rej, t });
    try { if (SOCK) { if (!ch?.connected) throw new Error('o processo da voz não está conectado'); ch.send({ id, call: name, args }); } else process.send({ id, call: name, args }); } catch (e) { clearTimeout(t); pend.delete(id); rej(e); }
  });
}
const quiet = (p) => { p.catch(() => { }); };

export const sfuSplit = true;
export async function startSfu() {
  if (!SOCK) { hello(await call('hello')); return info.enabled; }
  // container próprio: espera a voz até 30 s (deploy: ela sobe antes do app); sem ela, sobe sem SFU e segue tentando
  await Promise.race([new Promise(r => { firstHello = r; link(); }), sleep(30e3)]);
  return info.enabled;
}
export const sfuEnabled = () => info.enabled;
export const sfuWorkers = () => info.workers;
export const sfuEvents = () => info.events;
export const onSfuEvent = (fn) => { onEvt = fn; };
export const sfuLastVoice = (cid) => info.lastVoice?.[cid] || 0;
export const sfuLoad = () => call('load');
export function sfuJoin(cid, uid, notify) { notifies.set(key(cid, uid), notify); return call('join', cid, uid); }
export function sfuLeave(cid, uid) { notifies.delete(key(cid, uid)); quiet(call('leave', cid, uid)); }
export function sfuModerate(cid, uid, o) { quiet(call('moderate', cid, uid, o)); }
export function sfuDropVideo(cid, uid, on = true) { quiet(call('dropVideo', cid, uid, on)); }
export function sfuSetTeams(cid, teams) { quiet(call('teams', cid, teams)); }
export const sfuRequest = (cid, uid, op, d) => call('request', cid, uid, op, d);
export async function sfuAttachRtp(cid, uid) {
  const r = await call('attachRtp', cid, uid);
  return { ...r, host: await hostIp(r.host).catch(() => '127.0.0.1'), close: () => quiet(call('detach', r.h)) };
}
// transmissão nativa: o "producer" daqui é uma sombra do de lá (id, closed, getStats e o aviso de fechado)
function nativeHandle(r) {
  const producer = { id: r.producer_id, closed: false, observer: new EventEmitter(), getStats: () => call('pstats', r.h) };
  natives.set(r.h, producer);
  return { ...r, producer, close: () => { natives.delete(r.h); producer.closed = true; quiet(call('detach', r.h)); } };
}
export async function sfuAttachNative(cid, uid, layers) { return nativeHandle(await call('attachNative', cid, uid, layers)); }

// ---- reinício do app sem derrubar as chamadas (server/index.js restoreVoice) ----
// quem está em cada sala no processo da voz, o último retrato que este app mandou e as transmissões nativas vivas
export async function sfuRestore() {
  const s = await call('state');
  return { ...s, natives: (s.natives || []).map(nativeHandle) };
}
// quem já estava na sala: os eventos do SFU para essa pessoa voltam a ter para onde ir
export function sfuAdopt(cid, uid, notify) { notifies.set(key(cid, uid), notify); }
export const sfuSnapshot = (data) => call('snapshot', data);
// bot de música depois do reinício do app (server/music.js resumeAll): o envio RTP dele ficou aberto aqui. Vivo (o
// produtor ainda existe e já recebeu áudio) = o app novo continua mandando para ele; senão fecha e devolve null
export async function sfuRtpAdopt(r) {
  const st = await call('pstats', r.h).catch(() => []);
  if (Array.isArray(st) && st.length) return { h: r.h, port: r.port, host: r.host || '127.0.0.1', ssrc: r.ssrc, payloadType: r.payloadType, close: () => quiet(call('detach', r.h)) };
  quiet(call('detach', r.h)); return null;
}
export const sfuRtpDrop = (r) => { if (r?.h) quiet(call('detach', r.h)); };
