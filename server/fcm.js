// Aviso no app Android (mobile/) pelo Firebase Cloud Messaging, sem o ntfy: o app registra o aparelho em Configurações →
// Notificações e o servidor manda pela API HTTP v1 do FCM. Os avisos e os interruptores são os mesmos do ntfy e do Web
// Push (server/push.js). Regras:
// - a credencial (a conta de serviço do projeto no Firebase) fica num arquivo fora do repositório,
//   DATA_DIR/firebase-conta.json. Sem ele, nada muda: o app não oferece o aviso e o ntfy segue como está. O arquivo é
//   relido quando muda (não precisa reiniciar o servidor);
// - o servidor só fala com oauth2.googleapis.com e fcm.googleapis.com (o endereço não vem do arquivo nem do aparelho);
// - o token de acesso do Google vale 1 h e é reaproveitado; nunca vai para o log;
// - aparelho que o FCM diz que não existe mais sai da lista; no máximo MAX_DEVICES aparelhos por pessoa.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MAX_DEVICES = 10;
export const FILE = 'firebase-conta.json';
export const TOKEN_RE = /^[\w:.-]{20,4096}$/; // o registro do aparelho no FCM (~160 caracteres)
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const b64u = (b) => Buffer.from(b).toString('base64url');

// a conta de serviço (o JSON que o Firebase baixa): { projectId, email, key } ou null (sem arquivo ou inválido)
export function loadAccount(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8'));
    if (!/^[a-z0-9-]{4,64}$/.test(j.project_id || '') || !/^[^@\s]+@[^@\s]+$/.test(j.client_email || '') || !j.private_key) return null;
    return { projectId: j.project_id, email: j.client_email, key: crypto.createPrivateKey(j.private_key) };
  } catch { return null; }
}

export function createFcm({ db, all, get, run, dataDir, log = console.log, now = () => Date.now(), fetchFn = (...a) => fetch(...a) }) {
  db.exec(`CREATE TABLE IF NOT EXISTS app_push_devices(token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS app_push_devices_user ON app_push_devices(user_id);`);
  let acc = null, mtime = 0, checked = -Infinity, access = null; // access: { t, until } ou { p } (pedido em andamento)
  // relê o arquivo quando ele muda (confere no máximo a cada 30 s)
  function account() {
    if (now() - checked < 30e3) return acc;
    checked = now();
    let m = 0; try { m = fs.statSync(path.join(dataDir, FILE)).mtimeMs; } catch { /* sem o arquivo */ }
    if (m !== mtime) {
      mtime = m; acc = m ? loadAccount(dataDir) : null; access = null;
      log(acc ? '[celular] avisos do app (Firebase) ligados' : m ? `[celular] ${FILE} inválido: avisos do app desligados` : '[celular] avisos do app (Firebase) desligados');
    }
    return acc;
  }
  // token de acesso do Google (OAuth 2.0 com JWT assinado pela conta de serviço); um pedido só por vez
  function bearer(a) {
    if (access?.until > now()) return Promise.resolve(access.t);
    if (access?.p) return access.p;
    const iat = Math.floor(now() / 1000);
    const h = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' })), c = b64u(JSON.stringify({ iss: a.email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 }));
    const assertion = `${h}.${c}.${b64u(crypto.sign('sha256', Buffer.from(`${h}.${c}`), a.key))}`;
    const p = (async () => {
      const r = await fetchFn(TOKEN_URL, { method: 'POST', signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString() });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.access_token) throw Object.assign(new Error(`o Google recusou a conta de serviço do Firebase (${r.status})`), { status: r.status });
      access = { t: j.access_token, until: now() + Math.max(60, (Number(j.expires_in) || 3600) - 300) * 1000 };
      return access.t;
    })();
    access = { p };
    p.catch(() => { if (access?.p === p) access = null; });
    return p;
  }
  // msg: { title, body, url, tag }. true = entregue; false = aparelho saiu da lista (ou o servidor não tem a credencial)
  async function deliver(token, msg, { ttl = 86400, channel = 'avisos' } = {}) {
    const a = account(); if (!a) return false;
    const tag = msg.tag ? String(msg.tag) : '';
    const message = { token, notification: { title: String(msg.title || 'Resenha'), body: String(msg.body || '') }, data: { url: String(msg.url || '/'), tag },
      android: { priority: 'HIGH', ttl: `${ttl}s`, notification: { channel_id: channel, ...(tag ? { tag } : {}) } } }; // ligação: canal "chamadas" (toque de chamada; AvisosAppPlugin.java)
    const r = await fetchFn(`https://fcm.googleapis.com/v1/projects/${a.projectId}/messages:send`, { method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + await bearer(a), 'Content-Type': 'application/json' }, body: JSON.stringify({ message }) });
    if (r.ok) return true;
    const j = await r.json().catch(() => ({})), err = j.error || {}, code = (err.details || []).map(d => d?.errorCode).find(Boolean) || '';
    if (r.status === 404 || code === 'UNREGISTERED' || (r.status === 400 && /registration token/i.test(err.message || ''))) { run('DELETE FROM app_push_devices WHERE token=?', token); return false; }
    if (r.status === 401) access = null; // o token de acesso venceu antes da hora: a nova tentativa pede outro
    throw Object.assign(new Error(`Firebase respondeu ${r.status}${code ? ' ' + code : ''}`), { status: r.status === 401 ? 503 : r.status });
  }
  const diagSeen = new Map(); // pessoa -> horários dos relatos de registro que parou (POST /api/push/app/diag)
  const devicesOf = (uid) => all('SELECT token FROM app_push_devices WHERE user_id=?', uid).map(x => x.token);
  // devolve quantos aparelhos aceitaram. onFail(token, erro): o aparelho que falhou (server/pushqueue.js tenta de novo só esse)
  async function send(uid, msg, opts, onFail) {
    if (!account()) return 0;
    const list = devicesOf(uid), out = await Promise.allSettled(list.map(t => deliver(t, msg, opts)));
    out.forEach((x, i) => { if (x.status === 'rejected') { log(`[celular] aviso do app não enviado: ${x.reason?.message}`); onFail?.(list[i], x.reason); } });
    return out.filter(x => x.value === true).length;
  }
  async function retry(token, msg, opts) { if (get('SELECT 1 FROM app_push_devices WHERE token=?', token)) await deliver(token, msg, opts); }
  return {
    send, retry,
    has: (uid) => !!account() && !!get('SELECT 1 FROM app_push_devices WHERE user_id=? LIMIT 1', uid),
    mount(app, { auth, wrap, wrapA, bad }) {
      app.get('/api/push/app', auth, wrap((req, res) => res.json({ on: !!account(), devices: devicesOf(req.uid).length })));
      app.post('/api/push/app', auth, wrap((req, res) => {
        const token = String(req.body?.token || '');
        if (!account()) return bad(res, 'Os avisos do app ainda não foram configurados neste servidor');
        if (!TOKEN_RE.test(token)) return bad(res, 'Registro do aparelho inválido');
        run(`INSERT INTO app_push_devices(token, user_id, created_at) VALUES(?,?,?)
          ON CONFLICT(token) DO UPDATE SET user_id=excluded.user_id, created_at=excluded.created_at`, token, req.uid, now());
        run(`DELETE FROM app_push_devices WHERE user_id=? AND token NOT IN (SELECT token FROM app_push_devices WHERE user_id=? ORDER BY created_at DESC LIMIT ${MAX_DEVICES})`, req.uid, req.uid);
        res.json({ ok: true });
      }));
      // o app conta onde o registro do aparelho parou (public/avisosapp.js): em 18/12 nenhum aparelho estava registrado e
      // nada dizia por quê. Só a etapa e a mensagem curta do erro (sem o registro do aparelho), no máximo 5 por pessoa por dia
      app.post('/api/push/app/diag', auth, wrap((req, res) => {
        const t = now(), k = req.uid, l = (diagSeen.get(k) || []).filter(x => t - x < 864e5);
        if (l.length < 5) { l.push(t); diagSeen.set(k, l); log(`[celular] registro do aparelho parou em "${String(req.body?.etapa || '?').slice(0, 20)}": ${String(req.body?.erro || '').replace(/[\w:.-]{40,}/g, '…').slice(0, 160)}`); }
        res.json({ ok: true });
      }));
      app.post('/api/push/app/off', auth, wrap((req, res) => { run('DELETE FROM app_push_devices WHERE token=? AND user_id=?', String(req.body?.token || ''), req.uid); res.json({ ok: true }); }));
      app.post('/api/push/app/test', auth, wrapA(async (req, res) => {
        const n = await send(req.uid, { title: 'Resenha', body: 'Pronto! Os avisos do Resenha vão chegar neste aparelho.', url: '/', tag: 'teste' });
        res.json({ sent: n });
      }));
    },
  };
}
