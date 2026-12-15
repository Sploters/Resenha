// Canal entre o app e o processo da voz quando cada um roda no próprio container (deploy/servidor.sh): um socket Unix
// num volume dos dois (VOZ_SOCK no da voz, LC_VOZ_SOCK no do app). Mesmas mensagens do IPC do fork (server/voz.js e
// server/sfuproxy.js), em JSON, uma por linha: { id, call, args } -> { re, data | error } e os avisos { ev, ... }.
// O objeto devolvido imita o filho do fork: send(m), connected, 'message' e 'close'.
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';

function wrap(sock) {
  const ch = new EventEmitter(); let buf = '';
  ch.connected = true;
  ch.send = (m) => { if (!ch.connected) return false; try { sock.write(JSON.stringify(m) + '\n'); return true; } catch { return false; } };
  ch.close = () => { try { sock.destroy(); } catch { } };
  sock.setEncoding('utf8');
  sock.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      try { ch.emit('message', m); } catch (e) { console.error('  [canal da voz]', e); }
    }
  });
  const gone = () => { if (!ch.connected) return; ch.connected = false; ch.emit('close'); };
  sock.on('close', gone); sock.on('error', gone);
  return ch;
}

// lado da voz: cada app que conecta vira um canal (quem decide o que fazer com o anterior é o server/voz.js)
// No Windows (testes) o caminho é um pipe nomeado (\\.\pipe\nome), que não é arquivo.
const isPipe = (f) => /^\\\\[.?]\\pipe\\/.test(f);
export function serveVoz(file, onConn) {
  if (!isPipe(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { fs.rmSync(file, { force: true }); } catch { } // socket de uma voz anterior (o container novo usa o mesmo caminho)
  }
  const srv = net.createServer((s) => onConn(wrap(s)));
  return new Promise((res, rej) => {
    srv.once('error', rej);
    srv.listen(file, () => { if (!isPipe(file)) try { fs.chmodSync(file, 0o660); } catch { } res(srv); });
  });
}

// lado do app
export function connectVoz(file) {
  return new Promise((res, rej) => {
    const s = net.connect(file);
    s.once('connect', () => { s.removeListener('error', rej); res(wrap(s)); });
    s.once('error', rej);
  });
}
