// O SFU visto do app quando ele roda como filho do processo da voz (server/voz.js): a mesma API do server/sfu.js, só que
// cada operação vira um pedido por IPC. As consultas síncronas (sfuEnabled, sfuWorkers, sfuEvents, sfuLastVoice) leem o
// estado que o processo da voz manda a cada 2 s. Os eventos do SFU para uma pessoa (notify) chegam por aqui e vão para a
// função registrada no sfuJoin (ou no sfuAdopt, para quem já estava na sala quando o app reiniciou).
// Voz no próprio container (LC_VOZ_SOCK): as mesmas mensagens por um socket Unix (server/vozcanal.js). O app não sai
// quando a voz some: tenta de novo e, se voltar uma voz NOVA (outro BOOT: salas vazias), manda SFU_RESET a quem estava
// nas salas pela mesma função de cada um. O app de cada pessoa refaz só a mídia (SFU_REJOIN), sem sair da sala; o bot
// de música entra de novo sozinho (server/music.js sfuReset).
// Troca da voz sem derrubar ninguém (azul-verde, deploy/servidor.sh): o deploy sobe a voz nova em outro container (outras
// portas, outro socket na mesma pasta) e escreve o nome do socket dela em <pasta>/atual. O app liga nela também, passa a
// pôr as salas novas nela e muda as salas abertas uma a uma (server/index.js migrateRoom): cada pessoa liga a mídia na
// nova antes de soltar a velha. Cada voz tem um nome (o arquivo do socket); os eventos de uma pessoa vão com "v" (de qual
// voz vieram) e os pedidos do app dela também (sfuRequest). <pasta>/estado.json diz ao deploy quantas salas cada voz ainda
// tem: a velha sai quando ficar vazia (ou no prazo).
import { EventEmitter } from 'node:events';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import { connectVoz } from './vozcanal.js';

const SOCK = process.env.LC_VOZ_SOCK || '';
// DIR: onde ficam os sockets das vozes; CTRL: o 'atual' e o estado.json (LC_VOZ_DIR; no Windows os sockets são named pipes)
const DIR = SOCK ? path.dirname(SOCK) : '', BASE = SOCK ? path.basename(SOCK) : '', CTRL = process.env.LC_VOZ_DIR || DIR;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const NOINFO = { enabled: false, workers: [], events: [], lastVoice: {} };
let seq = 0, onEvt = () => { }, onNew = () => { }, cur = SOCK ? null : '';
const pend = new Map(); // id -> { res, rej, t, v }
const notifies = new Map(); // v|cid|uid -> função de eventos da pessoa
const natives = new Map(); // v|h -> producer (sombra)
const vozes = new Map(); // nome -> { name, ch, boot, info, rooms: Map<cid, Set<uid>>, linking, tun, ready, keep }
const roomV = new Map(); // cid -> voz onde entra quem chega agora nessa sala
const nk = (v, cid, uid) => v + '|' + cid + '|' + uid;

function vozOf(name) {
  let V = vozes.get(name);
  if (!V) vozes.set(name, V = { name, ch: null, boot: null, info: NOINFO, rooms: new Map(), linking: null, tun: null, ready: false, keep: false });
  return V;
}
const curV = () => vozes.get(cur);
function member(V, cid, uid, on) {
  let s = V.rooms.get(cid);
  if (on) { if (!s) V.rooms.set(cid, s = new Set()); s.add(uid); }
  else if (s) { s.delete(uid); if (!s.size) V.rooms.delete(cid); }
  saveState();
}
// as vozes que têm a pessoa (ou a sala, sem uid)
const holders = (cid, uid) => [...vozes.values()].filter(V => uid == null ? V.rooms.has(cid) : V.rooms.get(cid)?.has(uid));

function onMsg(V, m) {
  if (!m || typeof m !== 'object') return;
  if (m.re) { const p = pend.get(m.re); if (!p) return; pend.delete(m.re); clearTimeout(p.t); if (m.error) p.rej(new Error(m.error)); else p.res(m.data); return; }
  if (m.ev === 'notify') { try { notifies.get(nk(V.name, m.cid, m.uid))?.(m.t, { ...(m.d || {}), v: V.name }); } catch (e) { console.error('sfu notify', e); } }
  else if (m.ev === 'info') V.info = m.info;
  else if (m.ev === 'sfu_event') { if (V.name === cur) try { onEvt(m.kind, m.text); } catch { } }
  else if (m.ev === 'native_closed') { const k = V.name + '|' + m.h, p = natives.get(k); if (p) { natives.delete(k); p.closed = true; p.observer.emit('close'); } }
}
// a voz respondeu ao hello: túnel da voz (para server/tunnelproxy.js) e, numa voz nova, o reinício da mídia de todos
function hello(V, r) {
  V.info = r.info; V.tun = r.tunnel || null; V.ready = true;
  if (V.name === cur) useTunnel(V);
  const fresh = !!(V.boot && r.boot && r.boot !== V.boot); V.boot = r.boot || V.boot;
  if (!fresh) return;
  const mine = [...notifies.entries()].filter(([k]) => k.startsWith(V.name + '|'));
  console.log(`  Voz: conectado a um processo da voz novo (${V.name || 'filho'}); ${mine.length} participante(s) refazem a mídia nele`);
  for (const [k, p] of natives) if (k.startsWith(V.name + '|')) { natives.delete(k); p.closed = true; p.observer.emit('close'); }
  V.rooms.clear(); saveState();
  for (const [, fn] of mine) { try { fn('SFU_RESET', { reason: 'voz', v: V.name }); } catch (e) { console.error('sfu reset', e); } }
}
function useTunnel(V) { const t = V.tun; if (t) { process.env.LC_TUNNEL_HOST = t.host; process.env.LC_TUNNEL_PORT = String(t.port); process.env.LC_TUNNEL_KEY = t.key; } }
const failAll = (V, why) => { for (const [id, p] of pend) if (p.v === V.name) { pend.delete(id); clearTimeout(p.t); p.rej(new Error(why)); } };
// liga numa voz. A atual tenta para sempre; uma velha (sem salas, ou que sumiu) desiste depois de algumas tentativas
function link(V) {
  return (V.linking ||= (async () => {
    for (let i = 0; ; i++) {
      try {
        const c = await connectVoz(path.join(DIR, V.name));
        V.ch = c; c.on('message', (m) => onMsg(V, m));
        c.on('close', () => {
          if (V.ch !== c) return; V.ch = null; V.ready = false; V.info = { ...V.info, enabled: false }; failAll(V, 'o processo da voz desconectou');
          if (V.name === cur || V.keep || V.rooms.size) { console.log(`  Voz: a conexão com o processo da voz (${V.name}) caiu; tentando de novo`); link(V); }
          else { vozes.delete(V.name); saveState(); }
        });
        V.linking = null;
        try { hello(V, await call(V, 'hello')); } catch (e) { console.log('  Voz: hello falhou', e.message); c.close(); }
        return V.ready;
      } catch {
        if (V.name !== cur && !V.keep && i >= 4) {
          // voz velha que não responde (container parado): quem estava nela refaz a mídia na atual
          V.linking = null; vozes.delete(V.name);
          for (const [k, fn] of [...notifies]) if (k.startsWith(V.name + '|')) { notifies.delete(k); try { fn('SFU_RESET', { reason: 'voz' }); } catch { } }
          saveState(); return false;
        }
        if (i === 0) console.log(`  Voz: esperando o processo da voz em ${path.join(DIR, V.name)}`);
        await sleep(Math.min(2000, 250 * (i + 1)));
      }
    }
  })());
}
// a voz que o deploy marcou como a atual (<pasta>/atual: o nome do socket). Sem o arquivo: a do LC_VOZ_SOCK
function readAtual() {
  try { const n = fs.readFileSync(path.join(CTRL, 'atual'), 'utf8').trim(); if (/^[\w.-]{1,64}\.sock$/.test(n)) return n; } catch { }
  return BASE;
}
let changing = null;
async function follow() {
  const want = readAtual();
  if (want === cur || changing === want) return;
  changing = want;
  const V = vozOf(want); V.keep = true;
  const ok = await link(V);
  if (changing !== want) return;
  changing = null;
  if (!ok) return;
  const prev = cur; cur = want; V.keep = false; useTunnel(V); saveState();
  console.log(`  Voz: a voz atual agora é ${want}${prev ? ` (antes ${prev}): as salas abertas passam para ela sem derrubar ninguém` : ''}`);
  for (const [cid] of [...roomV]) if (!vozes.get(roomV.get(cid))?.rooms.has(cid)) roomV.delete(cid);
  if (prev != null && prev !== want) try { onNew(want); } catch (e) { console.error('troca da voz', e); }
}
// estado para o deploy: quantas salas e pessoas cada voz ainda tem (a velha sai quando chega a zero)
let saveT = null;
function saveState() {
  if (!CTRL || saveT) return;
  saveT = setTimeout(() => {
    saveT = null;
    const vz = {}; for (const V of vozes.values()) vz[V.name] = { salas: V.rooms.size, pessoas: [...V.rooms.values()].reduce((n, s) => n + s.size, 0), ligada: !!V.ch };
    try { const f = path.join(CTRL, 'estado.json'); fs.writeFileSync(f + '.tmp', JSON.stringify({ t: Date.now(), atual: cur, vozes: vz })); fs.renameSync(f + '.tmp', f); } catch { }
  }, 200);
  saveT.unref?.();
}

if (!SOCK) {
  const V = vozOf(''); V.ch = { connected: true, send: (m) => process.send(m) };
  process.on('message', (m) => onMsg(V, m));
  // o processo da voz sumiu (não deveria: ele é o pai): sem ele não há chamada nenhuma, então o app sai junto
  process.on('disconnect', () => { console.error('  processo da voz desconectou: encerrando o app'); process.exit(1); });
}
// RTP do bot de música: o endereço da voz (nome do container na rede interna) vira IP uma vez só
const ips = new Map();
const hostIp = async (h) => (!h || h === '127.0.0.1') ? '127.0.0.1' : ips.get(h) || (await dns.lookup(h, { family: 4 }).then(r => { ips.set(h, r.address); return r.address; }));

function call(V, name, ...args) {
  return new Promise((res, rej) => {
    const id = ++seq;
    if (!V) return rej(new Error('o processo da voz não está conectado'));
    const t = setTimeout(() => { pend.delete(id); rej(new Error('o processo da voz não respondeu')); }, 20e3);
    pend.set(id, { res, rej, t, v: V.name });
    try { if (!V.ch?.connected) throw new Error('o processo da voz não está conectado'); V.ch.send({ id, call: name, args }); } catch (e) { clearTimeout(t); pend.delete(id); rej(e); }
  });
}
const quiet = (p) => { p.catch(() => { }); };
// a voz desta sala para quem entra agora: a marcada (sala em troca) ou a que já tem gente, senão a atual
function roomVoz(cid) {
  const m = roomV.get(cid); if (m != null && vozes.get(m)?.ready) return vozes.get(m);
  const h = holders(cid); return h.find(V => V.name === cur) || h[0] || curV();
}
// a voz de um pedido da pessoa: a que o app dela pediu (v) se ela está lá; senão a que a tem (a da sala primeiro)
function peerVoz(cid, uid, v) {
  if (v != null && vozes.get(String(v))?.rooms.get(cid)?.has(uid)) return vozes.get(String(v));
  const h = holders(cid, uid), r = roomV.get(cid);
  return h.find(V => V.name === r) || h.find(V => V.name === cur) || h[0] || roomVoz(cid);
}

export const sfuSplit = true;
export async function startSfu() {
  if (!SOCK) { hello(vozes.get(''), await call(vozes.get(''), 'hello')); return vozes.get('').info.enabled; }
  // container próprio: espera a voz até 30 s (deploy: ela sobe antes do app); sem ela, sobe sem SFU e segue tentando
  cur = readAtual();
  const V = vozOf(cur);
  // outras vozes na pasta (o app reiniciou no meio de uma troca): liga para retomar quem ainda está nelas
  const others = []; try { for (const f of fs.readdirSync(DIR)) if (f.endsWith('.sock') && f !== cur) others.push(link(vozOf(f))); } catch { }
  await Promise.race([link(V), sleep(30e3)]);
  await Promise.race([Promise.all(others), sleep(3000)]);
  setInterval(() => { follow().catch(() => { }); }, 1000).unref();
  return V.info.enabled;
}
export const sfuEnabled = () => !!curV()?.info.enabled;
export const sfuWorkers = () => curV()?.info.workers || [];
export const sfuEvents = () => curV()?.info.events || [];
export const onSfuEvent = (fn) => { onEvt = fn; };
export const sfuLastVoice = (cid) => Math.max(0, ...[...vozes.values()].map(V => V.info.lastVoice?.[cid] || 0));
export const sfuLoad = () => call(curV(), 'load');
// v: a voz (troca em andamento: a nova). Devolve o que a voz manda e o nome dela (o app guarda para os pedidos)
export async function sfuJoin(cid, uid, notify, v) {
  const V = v != null && vozes.get(v)?.ready ? vozes.get(v) : roomVoz(cid);
  if (!V) throw new Error('o processo da voz não está conectado');
  notifies.set(nk(V.name, cid, uid), notify); member(V, cid, uid, true);
  if (!roomV.has(cid)) roomV.set(cid, V.name);
  try { const r = await call(V, 'join', cid, uid); return { ...r, v: V.name }; }
  catch (e) { notifies.delete(nk(V.name, cid, uid)); member(V, cid, uid, false); throw e; }
}
export function sfuLeave(cid, uid) { for (const V of holders(cid, uid)) sfuLeaveOn(V.name, cid, uid); if (!holders(cid).length) roomV.delete(cid); }
export function sfuLeaveOn(v, cid, uid) { const V = vozes.get(v); if (!V) return; notifies.delete(nk(v, cid, uid)); member(V, cid, uid, false); quiet(call(V, 'leave', cid, uid)); }
export function sfuModerate(cid, uid, o) { for (const V of holders(cid, uid)) quiet(call(V, 'moderate', cid, uid, o)); }
export function sfuDropVideo(cid, uid, on = true) { for (const V of holders(cid, uid)) quiet(call(V, 'dropVideo', cid, uid, on)); }
export function sfuSetTeams(cid, teams) { for (const V of holders(cid)) quiet(call(V, 'teams', cid, teams)); }
export const sfuRequest = (cid, uid, op, d) => call(peerVoz(cid, uid, d?.v), 'request', cid, uid, op, d);
export async function sfuAttachRtp(cid, uid, v) {
  const V = v != null && vozes.get(v) ? vozes.get(v) : peerVoz(cid, uid);
  const r = await call(V, 'attachRtp', cid, uid);
  return { ...r, v: V.name, host: await hostIp(r.host).catch(() => '127.0.0.1'), close: () => quiet(call(V, 'detach', r.h)) };
}
// transmissão nativa: o "producer" daqui é uma sombra do de lá (id, closed, getStats e o aviso de fechado)
function nativeHandle(V, r) {
  const producer = { id: r.producer_id, closed: false, observer: new EventEmitter(), getStats: () => call(V, 'pstats', r.h) };
  natives.set(V.name + '|' + r.h, producer);
  return { ...r, v: V.name, producer, close: () => { natives.delete(V.name + '|' + r.h); producer.closed = true; quiet(call(V, 'detach', r.h)); } };
}
export async function sfuAttachNative(cid, uid, layers, v) { const V = peerVoz(cid, uid, v); return nativeHandle(V, await call(V, 'attachNative', cid, uid, layers)); }

// ---- troca da voz (azul-verde) ----
export const onVozNova = (fn) => { onNew = fn; };
export const sfuVozAtual = () => cur;
// as vozes que ainda têm gente desta sala, e quem
export const sfuRoomVozes = (cid) => holders(cid).map(V => V.name);
export const sfuRoomPeers = (v, cid) => [...(vozes.get(v)?.rooms.get(cid) || [])];
export const sfuSetRoomVoz = (cid, v) => { roomV.set(cid, v); };
// salas que ainda estão numa voz que não é a atual
export const sfuStaleRooms = () => [...new Set([...vozes.values()].filter(V => V.name !== cur).flatMap(V => [...V.rooms.keys()]))];

// ---- reinício do app sem derrubar as chamadas (server/index.js restoreVoice) ----
// quem está em cada sala em cada voz, o último retrato que este app mandou e as transmissões nativas vivas
export async function sfuRestore() {
  const out = { rooms: [], snap: null, natives: [] };
  const list = [...vozes.values()].filter(V => V.ready);
  for (const V of [...list.filter(V => V.name === cur), ...list.filter(V => V.name !== cur)]) {
    const s = await call(V, 'state').catch(() => null); if (!s) continue;
    for (const r of s.rooms || []) out.rooms.push({ ...r, v: V.name });
    if (s.snap && (!out.snap || (s.snap.t || 0) > (out.snap.t || 0))) out.snap = s.snap;
    out.natives.push(...(s.natives || []).map(n => nativeHandle(V, n)));
  }
  return out;
}
// quem já estava na sala: os eventos do SFU para essa pessoa voltam a ter para onde ir
export function sfuAdopt(cid, uid, notify, v) { const V = v != null ? vozes.get(v) : roomVoz(cid); if (!V) return; notifies.set(nk(V.name, cid, uid), notify); member(V, cid, uid, true); if (!roomV.has(cid)) roomV.set(cid, V.name); }
export const sfuSnapshot = async (data) => { const l = [...vozes.values()].filter(V => V.ready); if (!l.length) throw new Error('sem voz'); await Promise.all(l.map(V => call(V, 'snapshot', data))); };
// bot de música depois do reinício do app (server/music.js resumeAll): o envio RTP dele ficou aberto aqui. Vivo (o
// produtor ainda existe e já recebeu áudio) = o app novo continua mandando para ele; senão fecha e devolve null
export async function sfuRtpAdopt(r) {
  const V = (r.v != null && vozes.get(r.v)) || curV();
  const st = await call(V, 'pstats', r.h).catch(() => []);
  if (Array.isArray(st) && st.length) return { h: r.h, v: V.name, port: r.port, host: r.host || '127.0.0.1', ssrc: r.ssrc, payloadType: r.payloadType, close: () => quiet(call(V, 'detach', r.h)) };
  quiet(call(V, 'detach', r.h)); return null;
}
export const sfuRtpDrop = (r) => { const V = (r?.v != null && vozes.get(r.v)) || curV(); if (r?.h && V) quiet(call(V, 'detach', r.h)); };
