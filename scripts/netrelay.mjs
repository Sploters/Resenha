// Relé UDP entre os navegadores e o SFU, para os testes de rede ruim: perde, atrasa, embaralha, limita a banda e corta.
// O SFU escuta em 127.0.0.2 e anuncia `host`, onde o relé escuta. No Windows o Chromium não manda UDP de uma placa de rede
// para o 127.0.0.1: lá o relé usa o endereço da rede local deste PC.
import dgram from 'node:dgram'; import net from 'node:net'; import os from 'node:os';
export function relayHost() {
  if (process.platform !== 'win32') return '127.0.0.1';
  const v4 = Object.entries(os.networkInterfaces()).flatMap(([n, l]) => l.map(x => ({ n, ...x }))).filter(x => x.family === 'IPv4' && !x.internal && !/vEthernet|WSL|Hyper-V/i.test(x.n)).map(x => x.address);
  return v4.find(a => a.startsWith('192.168.')) || v4.find(a => a.startsWith('10.')) || v4[0] || '127.0.0.1';
}
export const relayEnv = (port, host = relayHost()) => ({ RTC_PORT: String(port), RTC_ANNOUNCED_IP: host, RTC_LISTEN_IP: '127.0.0.2', RTC_PUNCH: '0', RTC_LAN_IP: '' });
const CLEAN = { loss: 0, burst: 0, delay: 0, jitter: 0, kbps: 0, cut: false };
// net.up / net.down: { loss, burst, delay, jitter, kbps, cut }; loss e burst só pegam mídia (STUN e DTLS passam, senão nem
// conecta); kbps: fila de até 300 ms, o que passar disso cai (como um roteador cheio); cut: nada passa
export async function startRelay(port, host = relayHost()) {
  const net = { up: { ...CLEAN }, down: { ...CLEAN } }; let fresh = null; const front = dgram.createSocket('udp4'), back = new Map(); let closed = false; const count = { passed: 0, lost: 0 };
  const isRtp = (m) => m[0] >= 128 && m[0] <= 191;
  const through = (c, st, m, out) => {
    if (c.cut) { count.lost++; return; }
    if (isRtp(m)) { if (st.burst > 0) { st.burst--; count.lost++; return; } if (c.burst && Math.random() < c.burst) { st.burst = 4; count.lost++; return; } if (Math.random() < c.loss) { count.lost++; return; } }
    let wait = c.delay + (c.jitter ? (Math.random() * 2 - 1) * c.jitter : 0);
    if (c.kbps) { const now = performance.now(), ms = m.length * 8 / c.kbps, free = Math.max(now, st.free || 0); if (free - now > 300) { count.lost++; return; } st.free = free + ms; wait += st.free - now; }
    count.passed++; const go = () => { if (!closed) out(); }; wait <= 0 ? go() : setTimeout(go, wait);
  };
  front.on('message', (msg, from) => {
    const k = from.address + ':' + from.port; let b = back.get(k);
    if (!b) { b = { s: dgram.createSocket('udp4'), up: {}, down: {}, port: from.port, net: fresh }; back.set(k, b); b.s.on('message', (m) => through((b.net || net).down, b.down, m, () => front.send(m, from.port, from.address))); }
    through((b.net || net).up, b.up, msg, () => b.s.send(msg, port, '127.0.0.2'));
  });
  await new Promise((r, j) => { front.once('error', j); front.bind(port, host, r); });
  const set = (n, c = {}) => { Object.assign(n.up, CLEAN, c, c.up || {}); Object.assign(n.down, CLEAN, c, c.down || {}); };
  return { net, back, count, host, set: (c) => set(net, c),
    // rede própria para as conexões destas portas (as de uma pessoa, do getStats dela) e para as que aparecerem depois.
    // swap(): a pessoa trocou de rede: os caminhos de antes morrem, os novos funcionam
    group(ports) { let own = { up: { ...CLEAN }, down: { ...CLEAN } }, mine = new Set([...back.values()].filter(b => ports.includes(b.port))); for (const b of mine) b.net = own; fresh = own;
      return { size: mine.size, set: (c) => set(own, c), swap() { set(own, { cut: true }); own = { up: { ...CLEAN }, down: { ...CLEAN } }; fresh = own; } }; },
    close() { closed = true; front.close(); for (const b of back.values()) b.s.close(); } };
}
// O mesmo para o site e o WebSocket de uma pessoa: um proxy TCP. cut: nada passa e conexão nova fica sem resposta (sem
// aviso de fim, como sair do alcance do Wi-Fi); drop(): as conexões abertas somem de vez (troca de rede: o IP mudou)
export async function startTcpProxy(port, to) {
  const st = { cut: false, delay: 0 }, all = new Set();
  const pipe = (a, b, dead) => a.on('data', (d) => { if (st.cut || dead.gone) return; const go = () => { if (!b.destroyed) b.write(d); }; st.delay ? setTimeout(go, st.delay) : go(); }).on('error', () => { }).on('close', () => { if (!st.cut && !dead.gone) b.destroy(); });
  const srv = net.createServer((c) => { const dead = { gone: st.cut }; if (st.cut) { all.add({ c, dead }); c.on('error', () => { }); return; } const s = net.connect(to, 'localhost'); c.setNoDelay(true); s.setNoDelay(true); const e = { c, s, dead }; all.add(e); pipe(c, s, dead); pipe(s, c, dead); });
  await new Promise(r => srv.listen(port, '127.0.0.1', r));
  return { st, drop() { for (const e of all) e.dead.gone = true; }, close() { srv.close(); for (const e of all) { e.c.destroy(); e.s?.destroy(); } } };
}
