// Recuperação da voz (public/voice.js) sem navegador: retomada da sessão depois de a conexão com o servidor cair
// (só a última vale; caiu de novo durante a espera não tira da sala), refazer a mídia esperando a conexão voltar, um
// reinício de ICE por transporte de cada vez e o 'online' da rede sem reiniciar o transporte que nunca conectou.
// Uso: node scripts/voice-recover-unit-test.mjs
import fs from 'node:fs';
// voice.js importa módulos do navegador: carrega o arquivo com os imports trocados por versões vazias
const stubs = `const playSound = () => { }, createFx = () => null, loadFx = async () => { }, FX_IDS = [], track = () => { }, stopTimer = () => { }, cancelTimer = () => { }, timing = () => { };
class CallQuality { drop() { } summary() { return null; } } const SAMPLE_MS = 5000, recordCallQuality = () => { }, attachTap = () => null;`;
const src = stubs + fs.readFileSync(new URL('../public/voicetela.js', import.meta.url), 'utf8') + '\n' + fs.readFileSync(new URL('../public/voice.js', import.meta.url), 'utf8').replace(/^import .*$/gm, '');
const handlers = {};
globalThis.document = { addEventListener() { }, dispatchEvent() { }, hidden: false };
globalThis.window = { addEventListener: (t, f) => { (handlers[t] ||= []).push(f); } };
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
const { Voice } = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
console.warn = () => { }; // avisos esperados (pedidos cancelados ao sair)
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Voice "na sala" sem mídia de verdade: guarda o que mandaria ao servidor; up=false simula a conexão caída
function mk() {
  const sent = [], v = new Voice({ send: (t, d) => { if (!v.up) return false; sent.push({ t, d }); }, myId: 'me', onUpdate() { }, prefs: {} });
  v.up = true; v.sent = sent; v.channelId = 'c1'; v.updateMonitor = () => { }; v.sendStateNow = () => { }; v.capLog = () => { };
  v.rejoins = 0; v.rejoin = () => { v.rejoins++; };
  return v;
}
const count = (v, t, op) => v.sent.filter(m => m.t === t && (!op || m.d.op === op)).length;

{ // 1) duas retomadas seguidas (a conexão caiu de novo logo depois de voltar): a 1ª fica sem resposta, a 2ª dá certo
  const v = mk(); v._gotJoined = true;
  v.linkDown(); const p1 = v.resume(); v.linkDown(); const p2 = v.resume();
  v._resumeWait({ ok: true, channel_id: 'c1' }); await p2;
  await Promise.race([p1, sleep(4300)]);
  ok(v.rejoins === 0, 'retomada antiga sem resposta não entra de novo na sala', v.rejoins);
  ok(!v._linkDown, 'retomada OK libera os pedidos ao SFU');
}
{ // 2) a conexão caiu de novo durante a espera da resposta: nada de entrar de novo (o próximo READY retoma)
  const v = mk(); v._gotJoined = true; v.linkDown();
  const p = v.resume(); v.linkDown(); await p;
  ok(v.rejoins === 0, 'caiu durante a retomada: não entra de novo', v.rejoins);
  ok(v._linkDown, 'continua esperando a conexão');
}
{ // 3) a resposta da entrada (VOICE_JOINED) se perdeu na queda: sem mídia nenhuma, entra de novo
  const v = mk(); v.linkDown(); const p = v.resume(); v._resumeWait({ ok: true, channel_id: 'c1' }); await p;
  ok(v.rejoins === 1, 'sem VOICE_JOINED: entra de novo', v.rejoins);
}
{ // 4) refazer a mídia com a conexão caída espera a retomada; depois dela vai na hora
  const v = mk(); v._gotJoined = v._sfuMode = true; v.linkDown(); v.up = false;
  v.mediaReconnect('ice'); await sleep(1700);
  ok(v._mrDeferred && !v._mrTimer, 'sem conexão: SFU_REJOIN fica para a retomada');
  v.up = true; const p = v.resume(); v._resumeWait({ ok: true, channel_id: 'c1' }); await p; await sleep(1700);
  ok(count(v, 'SFU_REJOIN') === 1, 'retomada refaz a mídia uma vez', count(v, 'SFU_REJOIN'));
  v.leave({ silent: true });
  ok(!v._mrTimer && !v._mrWait && !v.recovering, 'sair limpa a recuperação');
}
{ // 5) um reinício de ICE por transporte de cada vez; o transporte que nunca conectou ('new') fica quieto no 'online'
  const v = mk(); v._gotJoined = v._sfuMode = true;
  const tr = (id, st) => ({ id, connectionState: st, closed: false, restartIce: async () => { }, close() { } });
  const s = { cid: 'c1', ready: true, consumers: new Map(), seen: new Set(), send: tr('s', 'new'), recv: tr('r', 'failed'), timers: new Map() };
  v.sfu = s;
  v.iceRestart(s.recv, s); v.iceRestart(s.recv, s); for (const f of handlers.online) f();
  ok(count(v, 'SFU', 'restart_ice') === 1, 'reinícios simultâneos viram um', count(v, 'SFU', 'restart_ice'));
  ok(!v.sent.some(m => m.d?.transport_id === 's'), "transporte 'new' não é reiniciado");
  ok(s.iceTries === 1, 'gastou uma tentativa só', s.iceTries);
  v.leave({ silent: true });
  ok(s.timers.size === 0, 'sair limpa os reinícios agendados', s.timers.size);
}
// canal de mídia de mentira: pkts sobe sozinho quando flow=true (chegando pacotes)
const media = (v, st = 'connected') => {
  const tr = (id) => { const t = { id, connectionState: st, closed: false, flow: false, n: 0, done: 0, restartIce: async () => { t.done++; }, close() { }, getStats: async () => new Map([['T', { type: 'transport', packetsReceived: t.flow ? ++t.n : t.n }]]) }; return t; };
  const s = v.sfu = { cid: 'c1', ready: true, ever: true, consumers: new Map(), seen: new Set(), send: tr('s'), recv: tr('r'), timers: new Map() };
  v._gotJoined = v._sfuMode = true; v.answer = () => { for (const m of v.sent.splice(0)) if (m.d?.op === 'restart_ice') v.onSfuRes({ rid: m.d.rid, data: { iceParameters: {} } }); else if (m.d?.op) v.onSfuRes({ rid: m.d.rid, data: {} }); };
  return s;
};
{ // 5b) a mídia oscilou e o site responde: reinicia já, sem os 3 s; um teste de conexão só para os dois canais
  const v = mk(), s = media(v, 'disconnected'); let asked = 0; v.onMediaDrop = async () => { asked++; return true; };
  v.watchMedia(s.send, s, 'disconnected'); v.watchMedia(s.recv, s, 'disconnected'); await sleep(50);
  ok(asked === 1, 'a mídia caiu: confere o site uma vez', asked); ok(count(v, 'SFU', 'restart_ice') === 2, 'site responde: reinicia os dois canais na hora', count(v, 'SFU', 'restart_ice'));
  v.leave({ silent: true });
}
{ // 5c) o site também não responde: não gasta tentativa nem refaz a mídia; a retomada reinicia na hora
  const v = mk(), s = media(v, 'disconnected'); v.onMediaDrop = async () => { v.linkDown(); v.up = false; return false; };
  v.watchMedia(s.recv, s, 'disconnected'); await sleep(3200);
  ok(s.iceAgain && !s.iceTries && !v._mrTimer && !v._mrDeferred, 'sem o site: espera a retomada, sem contar tentativa', { tries: s.iceTries });
  v.up = true; const p = v.resume(); v._resumeWait({ ok: true, channel_id: 'c1' }); await p; await sleep(50);
  ok(count(v, 'SFU', 'restart_ice') === 2, 'retomada: reinicia os dois canais já', count(v, 'SFU', 'restart_ice')); v.answer(); await sleep(20);
  ok(s.send.done === 1 && s.recv.done === 1 && !v._mrTimer, 'reinício feito sem refazer a mídia'); v.leave({ silent: true });
}
{ // 5d) a conexão caiu com o pedido de reinício no ar: solta na hora (antes 15 s) e devolve a tentativa
  const v = mk(), s = media(v, 'failed'); v.iceRestart(s.recv, s); v.linkDown(); await sleep(20);
  ok(s.iceAgain && s.iceTries === 0 && !s.iceBusy.size && !v._mrTimer, 'pedido perdido na queda: fica para a retomada', { tries: s.iceTries }); v.leave({ silent: true });
}
{ // 5e) a rede trocou: o que segue chegando não é mexido; o "conectado" que parou de receber reinicia, sem aviso de queda
  const v = mk(), s = media(v); s.send.flow = s.recv.flow = true; await v.mediaBack(); await sleep(20);
  ok(count(v, 'SFU', 'restart_ice') === 0, 'mídia chegando: nada muda'); s.recv.flow = false; const p = v.mediaBack(); await sleep(450); v.answer(); await p;
  ok(s.recv.done === 1 && s.send.done === 0 && !v.recovering, 'só o canal parado reinicia, sem "reconectando"', { recv: s.recv.done, send: s.send.done }); v.leave({ silent: true });
}
{ // 6) pedido ao SFU sem conexão falha na hora (antes, 15 s esperando)
  const v = mk(); v.up = false; const t0 = Date.now();
  const e = await v.sfuReq('producers').then(() => null, (x) => x);
  ok(e && Date.now() - t0 < 100, 'sem conexão: pedido falha na hora', e?.message);
}
{ // 7) sem moderação (modDeaf undefined) e sem ensurdecer: syncVoiceFlow não pede 'levels'/'pause' em laço
  const v = mk(); const ops = [];
  v.sfuReq = async (op) => { ops.push(op); return []; };
  v.sfu = { ready: true, consumers: new Map([['k1', { source: 'mic' }]]) };
  v.syncVoiceFlow(); await sleep(50);
  ok(ops.length === 0, 'sem ensurdecer: nenhum pedido levels/pause', ops.slice(0, 6));
  v.deafened = true; v.syncVoiceFlow(); await sleep(50);
  const n = ops.length; await sleep(100);
  ok(n > 0 && ops.length === n && ops.includes('levels') && ops.includes('pause'), 'ensurdecer: pede levels e pausa uma vez, sem laço', ops);
}
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
