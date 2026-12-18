// Espiar a transmissão antes de entrar na sala: quem está fora vê uma imagem pequena e recente da tela (public/peek.js).
//
// O servidor só confere a permissão e repassa; nunca vê a imagem aberta nem guarda nada:
//   1. quem quer espiar manda uma chave pública descartável;        POST /api/channels/:cid/peek/:uid { pub }
//   2. o servidor confere, a cada pedido, se a pessoa pode entrar na sala agora (as mesmas regras de entrar: membro,
//      permissão de conectar, castigo, regras aceitas, senha e lotação) e se a transmissão está mesmo no ar;
//   3. o pedido vai para o aparelho de quem transmite (evento PEEK, sem dizer quem pediu), que tira o quadro na hora,
//      diminui e cifra para aquela chave;                            POST /api/peek/:id { pub, iv, data, age, ms } | { off, ms }
//   4. a resposta cifrada vai direto para o pedido que estava esperando, conferindo a permissão de novo.
// Nada em disco, log ou cache. Ninguém olhando = nenhum pedido = nenhum quadro. App antigo ou aparelho travado não
// responde: o pedido vence em WAIT_MS e a tela fica como sempre foi.
import { randomBytes } from 'node:crypto';
export const WAIT_MS = 5000, GAP_MS = 8000; // espera pela imagem; intervalo mínimo entre pedidos da mesma pessoa para a mesma transmissão
export const PER_STREAM = 10, WINDOW_MS = 10e3; // pedidos que chegam a quem transmite por janela: protege o envio da transmissão
const MAX_DATA = 64 * 1024, B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const b64ok = (s, min, max) => typeof s === 'string' && s.length >= min && s.length <= max && B64.test(s);

export function mountPeek(app, { auth, wrap, bad, canEnter, streamer, sendTo, now = () => Date.now() }) {
  const pend = new Map(); // id -> { viewer, uid, cid, end } (só enquanto o pedido espera, no máximo WAIT_MS)
  const last = new Map(), load = new Map(); // "quem:transmissão" -> último pedido; quem transmite -> pedidos da janela
  setInterval(() => { const t = now(); for (const [k, at] of last) if (t - at > GAP_MS) last.delete(k); for (const [k, l] of load) if (!l.some(x => t - x < WINDOW_MS)) load.delete(k); }, 60e3).unref?.();

  app.post('/api/channels/:cid/peek/:uid', auth, wrap((req, res) => {
    res.set('Cache-Control', 'no-store');
    const { cid, uid } = req.params, pub = req.body?.pub, viewer = req.uid;
    if (!b64ok(pub, 88, 88)) return bad(res, 'Pedido inválido');
    if (viewer === uid || !canEnter(viewer, cid)) return bad(res, 'Você não pode ver esta transmissão', 403);
    const st = streamer(cid, uid); if (!st) return bad(res, 'Transmissão encerrada', 404);
    const t = now(), k = viewer + ':' + uid, recent = (load.get(uid) || []).filter(x => t - x < WINDOW_MS);
    if (t - (last.get(k) || 0) < GAP_MS) return bad(res, 'Espere um pouco', 429);
    if (recent.length >= PER_STREAM) return res.json({ none: true });
    last.set(k, t); recent.push(t); load.set(uid, recent);
    const id = randomBytes(12).toString('hex');
    const end = (out, dev) => { const p = pend.get(id); if (!p) return; pend.delete(id); clearTimeout(p.timer); if (dev != null) res.locals.slowNote = `(aparelho de quem transmite: ${dev}ms)`; if (!res.writableEnded && !res.destroyed) res.json(out); };
    pend.set(id, { viewer, uid, cid, end, timer: setTimeout(() => end({ none: true }), WAIT_MS) });
    res.on('close', () => end(null)); // fechou a tela: ninguém mais espera
    sendTo(st, 'PEEK', { id, channel_id: cid, pub });
  }));

  app.post('/api/peek/:id', auth, wrap((req, res) => {
    res.set('Cache-Control', 'no-store');
    const p = pend.get(String(req.params.id)), b = req.body || {};
    if (!p || p.uid !== req.uid) return bad(res, 'Pedido encerrado', 404); // só quem transmite responde
    const dev = Number.isInteger(b.ms) && b.ms >= 0 && b.ms <= WAIT_MS ? b.ms : null; // quanto o aparelho levou: separa aparelho de rede no slow.log
    if (b.off === true) p.end({ off: true }, dev);
    else if (!b64ok(b.pub, 88, 88) || !b64ok(b.iv, 16, 16) || !b64ok(b.data, 24, MAX_DATA)) p.end({ none: true }, dev);
    else if (!canEnter(p.viewer, p.cid) || !streamer(p.cid, p.uid)) p.end({ none: true }); // perdeu a permissão ou acabou enquanto esperava
    else p.end({ pub: b.pub, iv: b.iv, data: b.data, age: Math.min(60e3, Math.max(0, b.age | 0)) }, dev);
    res.json({ ok: true });
  }));
}
