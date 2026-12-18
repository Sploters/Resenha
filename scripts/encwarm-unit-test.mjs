// Pergunta antecipada à placa de vídeo (public/voice.js → warmVideoEncoders / encodersReady) sem navegador: a resposta
// lenta (o Chromium desiste em 10 s) faz uma 2ª pergunta; sem mediaCapabilities ou com erro, segue sem travar; a
// abertura (prewarmVoice) já pergunta; e a entrada na chamada (sfuStart) só cria a conexão de mídia depois da resposta,
// com a página livre enquanto espera, ou depois do teto de espera.
// Uso: node scripts/encwarm-unit-test.mjs
import fs from 'node:fs';
const stubs = `const playSound = () => { }, createFx = () => null, loadFx = async () => { }, FX_IDS = [], track = () => { }, stopTimer = () => { }, cancelTimer = () => { }, timing = () => { };
class CallQuality { drop() { } summary() { return null; } } const SAMPLE_MS = 5000, recordCallQuality = () => { }, attachTap = () => null;`;
const src = stubs + fs.readFileSync(new URL('../public/voicetela.js', import.meta.url), 'utf8') + '\n' + fs.readFileSync(new URL('../public/voice.js', import.meta.url), 'utf8').replace(/^import .*$/gm, '')
  .replaceAll("import('/vendor/msc/mediasoup-client.js')", 'globalThis.__msc()')
  .replace('setTimeout(r, 20000)', 'setTimeout(r, globalThis.__cap ?? 20000)');
if (!src.includes('setTimeout(r, globalThis.__cap')) throw new Error('teto de espera não encontrado em voice.js');
globalThis.document = { addEventListener() { }, dispatchEvent() { }, hidden: false };
globalThis.window = { addEventListener() { } };
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
globalThis.__msc = async () => ({ Device: globalThis.__Device });
let clock = 0; Object.defineProperty(performance, 'now', { value: () => clock, configurable: true });
Object.defineProperty(globalThis, 'navigator', { value: {}, writable: true, configurable: true });
let n = 0; const load = () => import('data:text/javascript;base64,' + Buffer.from(src + `\n//${n++}`).toString('base64'));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const tick = () => new Promise((r) => setTimeout(r, 0));
// placa falsa: cada pergunta fica pendente até o teste responder (avançando o relógio)
function fakeGpu() {
  const asks = []; globalThis.navigator = { mediaCapabilities: { encodingInfo: () => new Promise((res, rej) => asks.push({ res, rej })) } };
  return asks;
}

{ // 1) resposta rápida: uma pergunta só, e chamar de novo devolve a mesma espera
  const asks = fakeGpu(); clock = 0; const m = await load();
  const p = m.warmVideoEncoders(); ok(m.warmVideoEncoders() === p, 'mesma espera nas chamadas seguintes');
  clock = 50; asks[0].res({ supported: true }); await p; await tick();
  ok(asks.length === 1, 'resposta rápida: 1 pergunta', asks.length);
}
{ // 2) placa lenta: o Chromium desiste da 1ª pergunta em 10 s; a 2ª volta quando a placa responde
  const asks = fakeGpu(); clock = 0; const m = await load();
  let done = false; m.warmVideoEncoders().then(() => { done = true; });
  clock = 10000; asks[0].res({ supported: true }); await tick(); await tick();
  ok(asks.length === 2 && !done, '1ª pergunta desistiu em 10 s: faz a 2ª e continua esperando', { asks: asks.length, done });
  clock = 14000; asks[1].res({ supported: true }); await tick(); await tick();
  ok(done, 'termina quando a placa responde');
}
{ // 3) navegador sem mediaCapabilities, ou que recusa o tipo "webrtc": segue sem erro
  globalThis.navigator = {}; let m = await load(); await m.warmVideoEncoders(); ok(true, 'sem mediaCapabilities: resolve na hora');
  globalThis.navigator = { mediaCapabilities: { encodingInfo: () => Promise.reject(new TypeError('tipo não suportado')) } };
  m = await load(); await m.warmVideoEncoders(); ok(true, 'pergunta recusada: resolve sem erro');
}
{ // 4) a abertura do app já pergunta (não espera os 4 s do resto do pré-carregamento)
  const asks = fakeGpu(); clock = 0; const m = await load();
  m.prewarmVoice({}); ok(asks.length === 1, 'prewarmVoice pergunta à placa na hora', asks.length);
}
{ // 5) entrar na chamada: a conexão de mídia só é criada depois da resposta, com a página livre enquanto espera
  const asks = fakeGpu(); clock = 0; const m = await load();
  let created = 0; globalThis.__Device = class { constructor() { created++; } async load() { throw new Error('fim do teste'); } };
  const v = new m.Voice({ send: () => { }, myId: 'me', onUpdate() { }, prefs: {} }); v.channelId = 'c1';
  const st = (v._sfuTok = {}, v.sfuStart({ rtpCapabilities: {} })).catch(() => { });
  let timerRan = false; setTimeout(() => { timerRan = true; }, 5); await new Promise((r) => setTimeout(r, 30));
  ok(created === 0 && timerRan, 'esperando a placa: nenhuma conexão criada e a página segue rodando', { created, timerRan });
  clock = 300; asks[0].res({ supported: true }); await st;
  ok(created === 1, 'depois da resposta: cria a conexão', created);
}
{ // 6) placa que nunca responde: depois do teto de espera, entra mesmo assim
  fakeGpu(); clock = 0; globalThis.__cap = 40; const m = await load();
  let created = 0; globalThis.__Device = class { constructor() { created++; } async load() { throw new Error('fim do teste'); } };
  const v = new m.Voice({ send: () => { }, myId: 'me', onUpdate() { }, prefs: {} }); v.channelId = 'c1';
  await (v._sfuTok = {}, v.sfuStart({ rtpCapabilities: {} })).catch(() => { });
  ok(created === 1, 'sem resposta: entra depois do teto', created); delete globalThis.__cap;
}
// sala com SFU: entra, e no meio da espera pela placa sai (leave zera _sfuTok e channelId) ou troca de sala (_sfuTok novo)
for (const [nome, mudar] of [['saiu', (v) => { v._sfuTok = null; v.channelId = null; }], ['trocou de sala', (v) => { v._sfuTok = {}; v.channelId = 'c2'; }]]) {
  const asks = fakeGpu(); clock = 0; const m = await load();
  // o aparelho da biblioteca é um só e pode ficar pronto (serve para a próxima entrada); conta as conexões e os pedidos
  let created = 0, asked = 0; const tr = () => { created++; throw new Error('fim do teste'); };
  globalThis.__Device = class { rtpCapabilities = { codecs: [], headerExtensions: [] }; async load() { } createSendTransport() { tr(); } createRecvTransport() { tr(); } };
  const v = new m.Voice({ send: () => { asked++; }, myId: 'me', onUpdate() { }, prefs: {} }); v.channelId = 'c1';
  v.onJoined({ channel_id: 'c1', peers: [], sfu: { rtpCapabilities: {} } }); await tick();
  mudar(v); asks[0].res({ supported: true }); for (let k = 0; k < 8; k++) await tick();
  ok(created === 0 && asked === 0 && !v.sfu, `SFU, ${nome} esperando a placa: a entrada antiga não cria conexão, não pede nada nem cria this.sfu`, { created, asked, sfu: !!v.sfu });
}
{ // P2P: entra numa sala com a e b; b sai durante a espera -> só conecta com a; e a mesma espera depois de sair não conecta ninguém
  const asks = fakeGpu(); clock = 0; const m = await load();
  const v = new m.Voice({ send: () => { }, myId: 'me', onUpdate() { }, prefs: {} }); v.channelId = 'c1';
  const conn = []; v.connect = (uid, init) => { conn.push(uid + (init ? '>' : '<')); v.peers.set(uid, { pc: {} }); return v.peers.get(uid); };
  v.onJoined({ channel_id: 'c1', peers: ['a', 'b'] }); v.onPeerLeft({ user_id: 'b' });
  asks[0].res({ supported: true }); await tick(); await tick(); await tick();
  ok(conn.join() === 'a>', 'P2P: quem saiu durante a espera fica de fora', conn);
  // sinal (oferta) de c, que sai durante a espera; e de d, que fica
  const m2 = await load(); const asks2 = fakeGpu(); const v2 = new m2.Voice({ send: () => { }, myId: 'me', onUpdate() { }, prefs: {} }); v2.channelId = 'c1';
  const conn2 = []; v2.connect = (uid) => { conn2.push(uid); v2.peers.set(uid, { pc: {} }); return v2.peers.get(uid); };
  const s1 = v2.onSignal({ from: 'c', data: {} }).catch(() => { }), s2 = v2.onSignal({ from: 'd', data: {} }).catch(() => { });
  v2.onPeerLeft({ user_id: 'c' }); asks2[0].res({ supported: true }); await s1; await s2;
  ok(conn2.join() === 'd', 'P2P: sinal de quem saiu durante a espera não cria conexão', conn2);
  const m3 = await load(); const asks3 = fakeGpu(); const v3 = new m3.Voice({ send: () => { }, myId: 'me', onUpdate() { }, prefs: {} }); v3.channelId = 'c1';
  const conn3 = []; v3.connect = (uid) => { conn3.push(uid); return { pc: {} }; };
  const s3 = v3.onSignal({ from: 'e', data: {} }).catch(() => { }); v3._entryN = (v3._entryN || 0) + 1; asks3[0].res({ supported: true }); await s3;
  ok(conn3.length === 0, 'P2P: saiu (entrada nova) durante a espera: sinal antigo não cria conexão', conn3);
}
// app de PC: a pergunta sai já no preload (antes da página e do login) e sem o HEVC, que atrasava a resposta da placa
{
  const pre = fs.readFileSync(new URL('../desktop/preload.js', import.meta.url), 'utf8'), main = fs.readFileSync(new URL('../desktop/main.js', import.meta.url), 'utf8');
  const cedo = pre.indexOf('mediaCapabilities?.encodingInfo('), ponte = pre.indexOf('contextBridge.exposeInMainWorld(');
  ok(cedo > 0 && cedo < ponte && /type: 'webrtc', video: \{ contentType: 'video\/VP8'/.test(pre), 'app de PC: o preload pergunta à placa logo no começo, com a mesma pergunta da página');
  ok(/offFeatures\.add\('PlatformHEVCEncoderSupport'\)/.test(main) && main.indexOf("offFeatures.add('PlatformHEVCEncoderSupport')") < main.indexOf("appendSwitch('disable-features'"), 'app de PC: sem a sondagem do HEVC (entra antes de --disable-features)');
}
console.log(fails ? `\n${fails} FALHA(S)` : '\nencwarm-unit-test: tudo ok');
process.exit(fails ? 1 : 0);
