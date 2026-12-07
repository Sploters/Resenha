// Códigos de recuperação: o jeito de voltar à conta sem e-mail (o servidor é da turma, não há envio de e-mail) e sem outro
// aparelho logado (o QR Code). Ao criar a conta vêm 8 códigos de uso único (XXXX-XXXX-XXXX, 12 letras e números sem os que
// se confundem: 0/O, 1/I/L), mostrados uma vez só para a pessoa guardar. No banco fica só o hash (com o id da conta).
//  - POST /api/recover {username, code, password}: com um código ainda não usado, troca a senha, gasta o código, tira
//    todos os aparelhos da conta (quem tinha a senha velha perde o acesso) e entra. Mesmos limites do login (por conta e
//    por IP, server/accounts.js) e mais 10 tentativas em 10 min por IP. Senha nova fraca não gasta o código.
//  - GET /api/me/recovery-codes: quantos sobram e quando foram gerados (os códigos em si não voltam).
//  - POST /api/me/recovery-codes {password}: gera 8 novos (os antigos deixam de valer). Pede a senha atual: quem pegou
//    um aparelho logado não consegue criar um jeito de voltar depois.
import crypto from 'node:crypto';
import { hashToken, hashPw, pwMatches, passwordProblem, loginBlocked, loginFailed, loginOk } from './accounts.js';
import { clientIp } from './clientip.js';
import { ownerOk, ownerError } from './reauth.js';

export const RC_COUNT = 8;
const ALPHA = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // 31 símbolos: 12 deles dão ~59 bits por código
const LEN = 12;
// aceita como a pessoa digitar: minúsculas, espaços, hífens
export const normCode = (s) => String(s ?? '').toUpperCase().replace(/[\s-]/g, '');
const validCode = (c) => c.length === LEN && [...c].every(ch => ALPHA.includes(ch));
const codeHash = (uid, c) => hashToken(uid + ':' + c);
const fmt = (c) => c.match(/.{4}/g).join('-');

/** Gera os códigos da conta (apaga os antigos) e devolve os textos para mostrar uma vez. */
export function createRecoveryCodes(run, uid) {
  const now = Date.now(), codes = [];
  run('DELETE FROM recovery_codes WHERE user_id=?', uid);
  for (let i = 0; i < RC_COUNT; i++) {
    let c = ''; for (let j = 0; j < LEN; j++) c += ALPHA[crypto.randomInt(ALPHA.length)];
    run('INSERT INTO recovery_codes(hash,user_id,created_at) VALUES(?,?,?)', codeHash(uid, c), uid, now);
    codes.push(fmt(c));
  }
  return codes;
}

export function mountRecovery(app, d) {
  const { auth, wrap, bad, get, run, clean, sessions, banned, ipLimited, waitRes, tx } = d;
  const status = (uid) => {
    const r = get('SELECT COUNT(*) total, SUM(used_at IS NULL) left_, MIN(created_at) created, MAX(used_at) used FROM recovery_codes WHERE user_id=?', uid);
    return { total: r?.total || 0, left: r?.left_ || 0, created_at: r?.created || null, last_used_at: r?.used || null };
  };
  app.get('/api/me/recovery-codes', auth, wrap((req, res) => res.json(status(req.uid))));
  app.post('/api/me/recovery-codes', auth, wrap((req, res) => {
    const u = get('SELECT * FROM users WHERE id=?', req.uid);
    if (!u || !ownerOk(u, req, pwMatches)) return bad(res, u ? ownerError(u) : 'Senha incorreta', 403); // sem senha (Discord/Google): confirmar pelo provedor
    res.json({ codes: createRecoveryCodes(run, req.uid), ...status(req.uid) });
  }));
  app.post('/api/recover', wrap((req, res) => {
    { const w = ipLimited(req, 'recover', 10, 600e3); if (w) return waitRes(res, w); }
    const name = clean(req.body?.username, 32), ip = clientIp(req);
    { const wait = loginBlocked(ip, name, null); if (wait) return bad(res, wait, 429); }
    const u = get('SELECT * FROM users WHERE username=?', name), c = normCode(req.body?.code);
    const row = u && validCode(c) ? get('SELECT hash FROM recovery_codes WHERE hash=? AND user_id=? AND used_at IS NULL', codeHash(u.id, c), u.id) : null;
    if (!row) { loginFailed(ip, name, null); return bad(res, 'Usuário ou código de recuperação inválido (cada código vale uma vez só)', 401); }
    if (banned?.has(u.id)) return bad(res, 'Esta conta foi suspensa pelo administrador', 403);
    const pw = String(req.body?.password ?? '');
    { const why = passwordProblem(pw, u.username); if (why) return bad(res, why); } // senha nova ruim: o código continua valendo
    const salt = crypto.randomBytes(16).toString('hex'), hash = hashPw(pw, salt);
    let done = false;
    tx(() => {
      // dois pedidos com o mesmo código: só o primeiro passa
      if (!run('UPDATE recovery_codes SET used_at=? WHERE hash=? AND used_at IS NULL', Date.now(), row.hash).changes) return;
      run('UPDATE users SET pass_hash=?,salt=? WHERE id=?', hash, salt, u.id);
      // os códigos de aparelho conhecido também deixam de valer (como na troca de senha, server/routes/account.js)
      run('DELETE FROM login_devices WHERE user_id=?', u.id);
      done = true;
    });
    if (!done) return bad(res, 'Esse código acabou de ser usado', 409);
    sessions.revoke(u.id); // todos os aparelhos saem: se alguém estava com a senha velha, perde o acesso
    loginOk(ip, name, null);
    res.json({ token: sessions.create(u.id, clean(req.headers['user-agent'], 200)), left: status(u.id).left });
  }));
}
