// Furo no CGNAT para o programa nativo (server/punch.js openNative; native/lc-stream/src/furo.rs do outro lado):
// 1) antes de o app avisar, o furo não responde ao programa;
// 2) avisado (ip:porta exatos do STUN), o furo manda os primeiros pacotes para lá e responde ao pedido STUN do programa com o
//    endereço dele, sem repassar o pedido à porta da transmissão nativa;
// 3) o vídeo vai e as respostas (RTCP) voltam pelo furo;
// 4) outra porta do mesmo IP não entra; dados inválidos são recusados;
// 5) o caminho de sempre (ICE do navegador, open) continua igual: o pedido vai ao mediasoup e o furo não responde por ele.
// Sem navegador e sem internet: STUN de mentira local. Uso: node scripts/punch-native-test.mjs
import dgram from 'node:dgram';
import { startPunch } from '../server/punch.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const MAGIC = 0x2112a442;
const sock = async () => { const s = dgram.createSocket('udp4'); await new Promise(r => s.bind(0, '127.0.0.1', r)); s.inbox = []; s.on('message', (m, from) => s.inbox.push({ m, from })); return s; };
const binding = (id) => { const b = Buffer.alloc(20); b.writeUInt16BE(1, 0); b.writeUInt32BE(MAGIC, 4); id.copy(b, 8); return b; };
const mapped = (b) => { if (b.length < 32 || b.readUInt16BE(0) !== 0x0101) return null; return { port: b.readUInt16BE(26) ^ (MAGIC >>> 16), ip: [24, 16, 8, 0].map(s => ((b.readUInt32BE(28) ^ MAGIC) >>> s) & 255).join('.') }; };
// STUN de mentira: responde com o endereço de quem perguntou
const stun = await sock();
stun.on('message', (q, from) => {
  if (q.length < 20 || q.readUInt16BE(0) !== 1) return;
  const r = Buffer.alloc(32); r.writeUInt16BE(0x0101, 0); r.writeUInt16BE(12, 2); q.copy(r, 4, 4, 20);
  r.writeUInt16BE(0x0020, 20); r.writeUInt16BE(8, 22); r.writeUInt8(1, 25); r.writeUInt16BE(from.port ^ (MAGIC >>> 16), 26);
  r.writeUInt32BE((from.address.split('.').reduce((a, x) => (a << 8) + +x, 0) ^ MAGIC) >>> 0, 28); stun.send(r, from.port, from.address);
});
const punch = await startPunch({ stun: '127.0.0.1:' + stun.address().port, allowPrivate: true });
try {
  for (let i = 0; i < 20 && !punch.address(); i++) await sleep(50);
  const pub = punch.address();
  ok(!!pub && pub.ip === '127.0.0.1', 'furo com endereço "público" (STUN local)', pub);
  ok(punch.stun().length === 1, 'servidores STUN do furo à disposição do app', punch.stun());
  const nat = await sock(), app = await sock(), other = await sock(), ice = await sock(), webrtc = await sock(); // nat: porta da transmissão nativa; app: o programa
  nat.on('message', (m, from) => { if (m[0] === 0x80) nat.send(Buffer.from('rtcp:' + m.subarray(1)), from.port, from.address); });

  // 1) sem aviso: silêncio
  app.send(binding(Buffer.alloc(12, 1)), pub.port, pub.address || pub.ip); await sleep(300);
  ok(app.inbox.length === 0 && nat.inbox.length === 0, '1) antes do aviso o furo não responde nem repassa', { app: app.inbox.length, nat: nat.inbox.length });

  // 2) avisado: tiros para o programa, resposta com o endereço dele, pedido não repassado
  ok(punch.openNative('u1', '127.0.0.1', app.address().port, nat.address().port) === 1, '2) liberado pelo ip:porta exatos');
  await sleep(150);
  ok(app.inbox.some(x => x.m.readUInt16BE(0) === 0x0011 && x.from.port === pub.port), '2) o furo manda os primeiros pacotes para o programa', app.inbox.length);
  app.inbox.length = 0;
  app.send(binding(Buffer.alloc(12, 2)), pub.port, pub.ip); await sleep(200);
  const m2 = app.inbox.map(x => mapped(x.m)).find(Boolean);
  ok(m2 && m2.ip === '127.0.0.1' && m2.port === app.address().port, '2) responde ao pedido STUN com o endereço do programa', m2);
  ok(nat.inbox.length === 0, '2) o pedido STUN não vai à porta da transmissão nativa', nat.inbox.length);

  // 3) vídeo e respostas
  app.inbox.length = 0;
  for (let i = 0; i < 5; i++) app.send(Buffer.from([0x80, 0x66, 0, i, 1, 2, 3]), pub.port, pub.ip);
  await sleep(250);
  ok(nat.inbox.length === 5 && nat.inbox.every(x => x.m[0] === 0x80 && x.from.address === '127.0.0.1'), '3) o vídeo chega à porta da transmissão nativa', nat.inbox.length);
  ok(app.inbox.filter(x => /^rtcp:/.test(String(x.m)) && x.from.port === pub.port).length === 5, '3) as respostas voltam ao programa pelo furo', app.inbox.map(x => String(x.m)));

  // 4) outra porta do mesmo IP e dados inválidos
  other.send(binding(Buffer.alloc(12, 3)), pub.port, pub.ip); other.send(Buffer.from([0x80, 1, 2]), pub.port, pub.ip); await sleep(200);
  ok(other.inbox.length === 0 && nat.inbox.length === 5, '4) outra porta do mesmo IP não entra', { other: other.inbox.length, nat: nat.inbox.length });
  ok(punch.openNative('u1', '8.8.8.8x', 1234, 40001) === 0 && punch.openNative('u1', '127.0.0.1', 70000, 40001) === 0 && punch.openNative('u1', '127.0.0.1', 1234, 'x') === 0, '4) endereço, porta ou destino inválidos: recusado');

  // 5) caminho de sempre: o ICE do navegador vai ao mediasoup (que responde), o furo não responde por ele
  ok(punch.open('u2', [{ ip: '127.0.0.1', port: ice.address().port }], webrtc.address().port) === 1, '5) ICE do navegador liberado como antes');
  await sleep(100); ice.inbox.length = 0;
  ice.send(binding(Buffer.alloc(12, 4)), pub.port, pub.ip); await sleep(200);
  ok(webrtc.inbox.some(x => x.m.readUInt16BE(0) === 1) && !ice.inbox.some(x => mapped(x.m)), '5) o pedido do ICE vai ao mediasoup, sem resposta do furo', { webrtc: webrtc.inbox.length, ice: ice.inbox.length });
  for (const s of [nat, app, other, ice, webrtc]) s.close();
} catch (e) { ok(false, 'erro: ' + (e.stack || e.message)); }
punch.close(); stun.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
