// Aviso no iPhone (e em qualquer navegador com Web Push) sem app de terceiro: o site instalado na Tela de Início
// (iOS 16.4+) assina os avisos em Configurações → Notificações e o servidor manda direto pelo serviço de push do aparelho
// (Apple, Google, Mozilla, Microsoft). Os avisos e os interruptores são os mesmos do ntfy (server/push.js).
// - chaves VAPID (identificam este servidor para o serviço de push): geradas na 1ª vez e guardadas em DATA_DIR/vapid.json,
//   fora do repositório (quem tem o arquivo consegue mandar aviso para quem assinou este servidor);
// - o texto vai cifrado para o aparelho (RFC 8291, aes128gcm): o serviço de push não lê;
// - só manda para os serviços de push conhecidos: o endereço vem do navegador, mas o servidor não faz pedido para um
//   endereço qualquer;
// - assinatura que o serviço diz que acabou (404/410) sai da lista; no máximo MAX_SUBS aparelhos por pessoa.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MAX_SUBS = 10;
const HOSTS = /^(?:[a-z0-9-]+\.)*(?:push\.apple\.com|fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/i;
const b64u = (b) => Buffer.from(b).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s || ''), 'base64url');
export const okEndpoint = (u) => { try { const x = new URL(u); return String(u).length <= 1024 && x.protocol === 'https:' && !x.port && HOSTS.test(x.hostname); } catch { return false; } };
const okKeys = (k) => fromB64u(k?.p256dh).length === 65 && fromB64u(k.p256dh)[0] === 4 && fromB64u(k?.auth).length === 16;

// chaves do servidor: { publicKey (ponto P-256 sem compressão, base64url), privateKey (d, base64url) }
export function loadVapid(dir) {
  const f = path.join(dir, 'vapid.json');
  try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (fromB64u(j.publicKey).length === 65 && j.privateKey) return j; } catch { /* ainda não existe */ }
  const jwk = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
  const j = { publicKey: b64u(Buffer.concat([Buffer.from([4]), fromB64u(jwk.x), fromB64u(jwk.y)])), privateKey: jwk.d };
  fs.writeFileSync(f, JSON.stringify(j), { mode: 0o600 });
  return j;
}

// mensagem cifrada para o aparelho (RFC 8291 + RFC 8188, um registro só)
export function encrypt(text, p256dh, authSecret) {
  const ua = fromB64u(p256dh), auth = fromB64u(authSecret), salt = crypto.randomBytes(16);
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const as = ecdh.getPublicKey(), shared = ecdh.computeSecret(ua);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const head = Buffer.alloc(21); salt.copy(head, 0); head.writeUInt32BE(4096, 16); head[20] = as.length;
  return Buffer.concat([head, as, body]);
}

export function createWebPush({ db, all, get, run, dataDir, subject = () => 'https://resenha.io', log = console.log, now = () => Date.now(), fetchFn = (...a) => fetch(...a) }) {
  db.exec(`CREATE TABLE IF NOT EXISTS web_push_subs(endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS web_push_subs_user ON web_push_subs(user_id);`);
  const vapid = loadVapid(dataDir), pub = fromB64u(vapid.publicKey);
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: vapid.privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) } });
  const jwts = new Map(); // origem do serviço -> { t, until }: a mesma assinatura serve por 1 h
  const jwt = (aud) => {
    const hit = jwts.get(aud); if (hit && hit.until > now()) return hit.t;
    const sub = String(subject() || 'https://resenha.io');
    const h = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' })), p = b64u(JSON.stringify({ aud, exp: Math.floor(now() / 1000) + 12 * 3600, sub: /^(https:|mailto:)/.test(sub) ? sub : 'https://resenha.io' }));
    const t = `${h}.${p}.${b64u(crypto.sign('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }))}`;
    jwts.set(aud, { t, until: now() + 3600e3 }); return t;
  };
  async function deliver(s, msg, { ttl = 86400, urgency = 'high' } = {}) {
    const r = await fetchFn(s.endpoint, { method: 'POST', signal: AbortSignal.timeout(10000), body: encrypt(JSON.stringify(msg), s.p256dh, s.auth),
      headers: { Authorization: `vapid t=${jwt(new URL(s.endpoint).origin)}, k=${vapid.publicKey}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: urgency } });
    if (r.status === 404 || r.status === 410) { run('DELETE FROM web_push_subs WHERE endpoint=?', s.endpoint); return false; }
    if (!r.ok) throw Object.assign(new Error('serviço de push respondeu ' + r.status), { status: r.status });
    return true;
  }
  const subsOf = (uid) => all('SELECT endpoint, p256dh, auth FROM web_push_subs WHERE user_id=?', uid);
  // msg: { title, body, url, tag }. Devolve quantos aparelhos aceitaram. onFail(endpoint, erro): o aparelho que falhou
  // (a fila de server/pushqueue.js tenta de novo só esse)
  async function send(uid, msg, opts, onFail) {
    const subs = subsOf(uid), out = await Promise.allSettled(subs.map(s => deliver(s, msg, opts)));
    out.forEach((x, i) => { if (x.status === 'rejected') { log(`[celular] aviso web não enviado: ${x.reason?.message}`); onFail?.(subs[i].endpoint, x.reason); } });
    return out.filter(x => x.value === true).length;
  }
  // nova tentativa para um aparelho (fila): se ele saiu da lista nesse meio-tempo, não há o que fazer
  async function retry(endpoint, msg, opts) {
    const s = get('SELECT endpoint, p256dh, auth FROM web_push_subs WHERE endpoint=?', endpoint);
    if (s) await deliver(s, msg, opts);
  }
  return {
    send, retry,
    publicKey: vapid.publicKey,
    has: (uid) => !!get('SELECT 1 FROM web_push_subs WHERE user_id=? LIMIT 1', uid),
    mount(app, { auth, wrap, wrapA, bad }) {
      app.get('/api/push/web', auth, wrap((req, res) => res.json({ key: vapid.publicKey, devices: subsOf(req.uid).length })));
      app.post('/api/push/web', auth, wrap((req, res) => {
        const { endpoint, keys } = req.body || {};
        if (!okEndpoint(endpoint) || !okKeys(keys)) return bad(res, 'Assinatura de aviso inválida');
        run(`INSERT INTO web_push_subs(endpoint, user_id, p256dh, auth, created_at) VALUES(?,?,?,?,?)
          ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, p256dh=excluded.p256dh, auth=excluded.auth`, endpoint, req.uid, keys.p256dh, keys.auth, now());
        run(`DELETE FROM web_push_subs WHERE user_id=? AND endpoint NOT IN (SELECT endpoint FROM web_push_subs WHERE user_id=? ORDER BY created_at DESC LIMIT ${MAX_SUBS})`, req.uid, req.uid);
        res.json({ ok: true });
      }));
      app.post('/api/push/web/off', auth, wrap((req, res) => { run('DELETE FROM web_push_subs WHERE endpoint=? AND user_id=?', String(req.body?.endpoint || ''), req.uid); res.json({ ok: true }); }));
      app.post('/api/push/web/test', auth, wrapA(async (req, res) => {
        const n = await send(req.uid, { title: 'Resenha', body: 'Pronto! Os avisos do Resenha vão chegar neste aparelho.', url: '/', tag: 'teste' });
        res.json({ sent: n });
      }));
    },
  };
}
