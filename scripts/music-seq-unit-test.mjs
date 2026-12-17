// Bot de música no reinício só do app (server/music.js saveAll/resumeAll): o app novo continua mandando para o MESMO envio
// da voz, com a numeração dos pacotes seguindo a do app anterior. Antes o número recomeçava num valor sorteado: quando
// caía para trás, quem estava na sala parava de receber a música por minutos (a cifra da mídia trata número já passado
// como repetido), com o bot aparecendo tocando. Sem Chrome, ffmpeg nem voz: os pacotes chegam a uma porta UDP daqui.
// Uso: node scripts/music-seq-unit-test.mjs
import dgram from 'node:dgram';
import { performance } from 'node:perf_hooks';
import { initMusic, saveAll, resumeAll, stopAll, _sessions as sessions } from '../server/music.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const rx = dgram.createSocket('udp4'), got = [];
rx.on('message', (b, from) => got.push({ seq: b.readUInt16BE(2), ts: b.readUInt32BE(4), ssrc: b.readUInt32BE(8), port: from.port, at: performance.now() }));
await new Promise(r => rx.bind(0, '127.0.0.1', r));
const CID = 'sala', BOT = 'bot', PORT = rx.address().port, calls = [];
const rtpOf = (ssrc) => ({ h: ssrc, v: null, port: PORT, host: '127.0.0.1', ssrc, payloadType: 101, close() { calls.push('fecha ' + ssrc); } });
initMusic({ db: null, get: (q, id) => id === BOT && /LIKE/.test(q) ? { x: 1 } : null, all: () => [], run: () => { }, newId: () => 'n', send: () => { }, leaveBot: () => { },
  voice: new Map([[CID, new Map([[BOT, { bot: {} }], ['ana', { ws: {} }]])]]),
  rejoinBotSfu: async () => { calls.push('entra de novo'); }, attachRtp: async () => rtpOf(222), adoptRtp: async (c, b, r) => { calls.push('adota'); return rtpOf(r.ssrc); }, dropRtp: () => { } });

// n pacotes de 20 ms, como o pace() manda
const toca = async (n) => { const out = sessions.get(CID).out; for (let i = 0; i < n; i++) { out.send(Buffer.alloc(80, 1), performance.now()); await sleep(20); } await sleep(30); };
const base = { guildId: 'g', channelId: CID, botId: BOT, n: 1, queue: [], history: [], current: null, at: 0 };
await resumeAll([base]); // sem envio guardado: entra no SFU e começa a numeração
ok(sessions.has(CID) && calls.join() === 'entra de novo', 'o bot entra na sala', calls);
await toca(10);
ok(got.length === 10, 'os pacotes chegam', got.length);

for (let volta = 1; volta <= 5; volta++) { // cinco reinícios seguidos do app
  const salvo = JSON.parse(JSON.stringify(saveAll())), a = got.at(-1); calls.length = 0;
  ok(!sessions.size && salvo.length === 1, `reinício ${volta}: o app antigo parou e guardou a sessão`);
  await sleep(120); await resumeAll(salvo); const n0 = got.length; await toca(5);
  const b = got[n0], real = b.at - a.at, rtp = ((b.ts - a.ts) >>> 0) / 48;
  ok(calls.join() === 'adota' && b.ssrc === a.ssrc && b.port === a.port, `reinício ${volta}: o mesmo envio (ssrc e porta)`, calls);
  ok(b.seq === ((a.seq + 1) & 0xffff), `reinício ${volta}: a numeração dos pacotes continua`, { antes: a.seq, depois: b.seq });
  ok(Math.abs(rtp - real) < 60, `reinício ${volta}: o relógio do RTP acompanha o tempo parado`, { parado: Math.round(real), relogio: Math.round(rtp) });
}
{ // guardado por um app de antes desta mudança, sem a numeração: não adota o envio antigo, entra de novo (envio novo)
  const salvo = JSON.parse(JSON.stringify(saveAll())); delete salvo[0].rtp.pos; calls.length = 0;
  await resumeAll(salvo); const n0 = got.length; await toca(3);
  ok(calls.join() === 'entra de novo' && got[n0].ssrc === 222, 'sem a numeração guardada: entra de novo na sala com um envio novo', calls);
}
stopAll(); rx.close();
console.log(fails ? `\n${fails} FALHA(S)` : '\nNUMERAÇÃO DA MÚSICA NO REINÍCIO OK'); process.exit(fails ? 1 : 0);
