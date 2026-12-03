// Pergunta antecipada à placa de vídeo (public/voice.js → warmVideoEncoders / encodersReady) sem navegador: a resposta
// lenta (o Chromium desiste em 10 s) faz uma 2ª pergunta; sem mediaCapabilities ou com erro, segue sem travar; a
// abertura (prewarmVoice) já pergunta; e a entrada na chamada (sfuStart) só cria a conexão de mídia depois da resposta,
// com a página livre enquanto espera, ou depois do teto de espera.
// Uso: node scripts/encwarm-unit-test.mjs
import fs from 'node:fs';
const stubs = `const playSound = () => { }, createFx = () => null, loadFx = async () => { }, FX_IDS = [], track = () => { }, stopTimer = () => { }, cancelTimer = () => { }, timing = () => { };
class CallQuality { drop() { } summary() { return null; } } const SAMPLE_MS = 5000, recordCallQuality = () => { }, attachTap = () => null;`;
const src = stubs + fs.readFileSync(new URL('../public/voice.js', import.meta.url), 'utf8').replace(/^import .*$/gm, '')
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
  const st = v.sfuStart({ rtpCapabilities: {} }).catch(() => { });
  let timerRan = false; setTimeout(() => { timerRan = true; }, 5); await new Promise((r) => setTimeout(r, 30));
  ok(created === 0 && timerRan, 'esperando a placa: nenhuma conexão criada e a página segue rodando', { created, timerRan });
  clock = 300; asks[0].res({ supported: true }); await st;
  ok(created === 1, 'depois da resposta: cria a conexão', created);
}
{ // 6) placa que nunca responde: depois do teto de espera, entra mesmo assim
  fakeGpu(); clock = 0; globalThis.__cap = 40; const m = await load();
  let created = 0; globalThis.__Device = class { constructor() { created++; } async load() { throw new Error('fim do teste'); } };
  const v = new m.Voice({ send: () => { }, myId: 'me', onUpdate() { }, prefs: {} }); v.channelId = 'c1';
  await v.sfuStart({ rtpCapabilities: {} }).catch(() => { });
  ok(created === 1, 'sem resposta: entra depois do teto', created); delete globalThis.__cap;
}
console.log(fails ? `\n${fails} FALHA(S)` : '\nencwarm-unit-test: tudo ok');
process.exit(fails ? 1 : 0);
