// Volta ao app no meio da chamada (public/voice.js onReturn; iPhone com o site na Tela de Início, celular) sem navegador:
// o contexto de áudio "interrompido" volta a tocar, as vozes pausadas pelo sistema tocam de novo, o microfone encerrado é
// montado de novo (uma vez só) e, fora da chamada ou ainda fora da tela, nada acontece.
// Uso: node scripts/volta-app-unit-test.mjs
// tempo-ci: 1
import fs from 'node:fs';
const stubs = `const playSound = () => { }, createFx = () => null, loadFx = async () => { }, FX_IDS = [], track = () => { }, stopTimer = () => { }, cancelTimer = () => { }, timing = () => { };
class CallQuality { drop() { } summary() { return null; } } class VoiceGov { } const SAMPLE_MS = 5000, recordCallQuality = () => { }, attachTap = () => null;`;
const src = stubs + fs.readFileSync(new URL('../public/voicetela.js', import.meta.url), 'utf8') + '\n' + fs.readFileSync(new URL('../public/voice.js', import.meta.url), 'utf8').replace(/^(import .*|export \* from .*)$/gm, '');
const docH = {}, winH = {};
globalThis.document = { addEventListener: (t, f) => { (docH[t] ||= []).push(f); }, dispatchEvent() { }, hidden: false };
const ua = (userAgent) => Object.defineProperty(globalThis, 'navigator', { value: { userAgent, maxTouchPoints: 0, platform: '' }, configurable: true });
ua('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
globalThis.window = { addEventListener: (t, f) => { (winH[t] ||= []).push(f); } };
const { Voice } = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
console.warn = () => { };
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };

const v = new Voice({ send() { }, ice: () => [], myId: 'eu', onUpdate() { }, prefs: {} });
let resumed = 0, played = 0, rebuilt = 0;
v.rebuildMic = () => { rebuilt++; return Promise.resolve(); }; v.note = () => { };
const audio = (paused) => ({ paused, play: async () => { played++; } });
const setup = () => {
  v.ctx = { state: 'interrupted', resume: async () => { resumed++; } };
  v.peers = new Map([['a', { audioEl: audio(true), screenAudioEl: audio(false) }], ['b', { audioEl: audio(false) }]]);
  v.micGraph = { rawTrack: { readyState: 'ended' } };
  resumed = played = rebuilt = 0;
};

setup(); v.channelId = null; v.onReturn();
ok(resumed + played + rebuilt === 0, 'fora da chamada: nada');
setup(); v.channelId = 'sala'; document.hidden = true; docH.visibilitychange.forEach(f => f());
ok(resumed + played + rebuilt === 0, 'ainda fora da tela: nada');
setup(); document.hidden = false; docH.visibilitychange.forEach(f => f());
ok(resumed >= 1, 'voltou para a tela: o contexto interrompido volta a tocar'); // a remontagem do microfone também pede
ok(played === 1, 'só a voz pausada pelo sistema toca de novo');
ok(rebuilt === 1, 'microfone encerrado: monta de novo');
setup(); v._rb = Promise.resolve(); winH.pageshow.forEach(f => f());
ok(resumed === 1 && rebuilt === 0, 'voltou da memória (pageshow): religa o áudio; o microfone já estava sendo montado, não repete');
v._rb = null;
setup(); v.ctx.state = 'running'; v.micGraph.rawTrack.readyState = 'live'; v.peers = new Map(); v.onReturn();
ok(resumed + played + rebuilt === 0, 'nada parado: nada a fazer');

// computador: nada muda (só o celular para o áudio fora da tela)
ua('Mozilla/5.0 (Windows NT 10.0; Win64; x64) resenha-desktop/1.0.71'); v.channelId = 'sala'; v._rb = null;
setup(); v.onReturn();
ok(resumed + played + rebuilt === 0, 'computador: voltar à janela não mexe no áudio nem no microfone', { resumed, played, rebuilt });

console.log(fails ? `\n${fails} falha(s)` : '\nvolta-app: tudo ok');
process.exit(fails ? 1 : 0);
