// Segurança de contas e sessões:
// - Tokens guardados com hash (SHA-256) no banco: quem ler uma cópia do resenha.db (backup, disco da VPS) não consegue
//   entrar como ninguém. O app continua com o token de verdade; o servidor só compara o hash.
// - Expiração: sessão sem uso há SESSION_IDLE_DAYS dias (padrão 30) ou criada há mais de SESSION_MAX_DAYS dias (padrão
//   180) deixa de valer; a pessoa entra de novo. Limpeza de hora em hora (e a conexão aberta dela é fechada).
// - Trocar a senha encerra as outras sessões (o aparelho em que trocou continua).
// - Tentativas de login erradas: por conta (5 erradas → espera que dobra a cada erro, até 15 min) e por IP (30 erradas
//   em 15 min → 15 min sem tentar), além do limite de 10 por minuto que já existia. Na espera nem roda o scrypt.
// - Senha nova: 8 a 256 caracteres, diferente do nome de usuário e fora da lista das mais usadas. Senhas antigas
//   continuam valendo (a regra vale ao criar a conta e ao trocar a senha).
import crypto from 'node:crypto';

const DAY = 864e5;
export const IDLE_MS = Math.max(1, +(process.env.SESSION_IDLE_DAYS || 30)) * DAY;
export const MAX_MS = Math.max(1, +(process.env.SESSION_MAX_DAYS || 180)) * DAY;
export const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
export const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 64).toString('hex');
// comparação em tempo constante (o !== entregava, pelo tempo de resposta, quantos caracteres do hash batiam)
export function pwMatches(u, pw) {
  if (!u || typeof pw !== 'string' || pw.length > 256) return false;
  const a = Buffer.from(hashPw(pw, u.salt), 'hex'), b = Buffer.from(String(u.pass_hash), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---- política de senha ----
// as mais usadas (vazamentos públicos, inclusive as brasileiras); comparadas sem maiúsculas/acentos
const COMMON = new Set(`123456 12345678 123456789 1234567890 12345 1234567 password password1 password123 qwerty qwerty123
qwertyuiop 1q2w3e4r 1q2w3e4r5t 1qaz2wsx abc123 abcd1234 111111 000000 11111111 00000000 123123 123123123 112233
121212 654321 666666 696969 777777 987654321 88888888 senha senha123 senha1234 senha12345 minhasenha mudar123
mudar1234 trocar123 brasil brasil123 flamengo corinthians palmeiras saopaulo vasco gremio internacional cruzeiro
iloveyou princess admin admin123 administrador welcome welcome1 monkey dragon football baseball letmein master
sunshine shadow superman batman trustno1 starwars passw0rd p@ssw0rd p@ssword 1234abcd a1b2c3d4 asdfghjkl asdf1234
zxcvbnm zxcvbnm123 resenha resenha123 discord discord123 teste teste123 teste1234 gabriel123 lucas123 amor123
jesus123 deusefiel familia família 102030 10203040 147258369 159753 159357 741852963 963852741`.split(/\s+/));
const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export function passwordProblem(pw, username = '') {
  pw = String(pw ?? '');
  if (pw.length < 8) return 'Senha muito curta (mínimo 8 caracteres)';
  if (pw.length > 256) return 'Senha muito longa (máximo 256)';
  const n = norm(pw);
  if (username && (n === norm(username) || n.includes(norm(username)) && norm(username).length >= 4 && n.length - norm(username).length < 4)) return 'A senha não pode ser o seu nome de usuário';
  if (/^(.)\1+$/.test(n)) return 'A senha não pode ser um caractere repetido';
  if (COMMON.has(n)) return 'Essa senha é muito usada e fácil de adivinhar. Escolha outra';
  // sequência simples (12345678, abcdefgh, 87654321)
  const seq = (s) => [...s].every((c, i) => i === 0 || Math.abs(s.charCodeAt(i) - s.charCodeAt(i - 1)) === 1 && s.charCodeAt(i) - s.charCodeAt(i - 1) === s.charCodeAt(1) - s.charCodeAt(0));
  if (seq(n)) return 'A senha não pode ser uma sequência (como 12345678 ou abcdefgh)';
  return null;
}

// ---- tentativas de login erradas ----
// Conta + IP: 5 erradas e começa a espera crescente (30 s, 1 min, 2 min… até 15 min) só para ESTE IP nesta conta. Antes
// a espera era da conta inteira: qualquer um errava 5 vezes de propósito e o dono (o admin) não entrava mais de lugar
// nenhum (pentest ARTEX, achado 7). Por IP (qualquer conta): 30 em 15 min e o IP espera 15 min.
// Conta, de todos os IPs juntos: teto bem mais alto (ACCT_ALL em 1 h) para força bruta distribuída; travar o admin
// assim exige dezenas de IPs.
// A resposta não diz se a conta existe: o mesmo 401 e a mesma mensagem de espera para conta que existe e que não
// existe (contam igual) e o mesmo tempo (o scrypt roda mesmo sem conta, server/routes/auth.js).
// Aparelho conhecido (dev = hash do código que o navegador guardou depois de entrar, server/routes/auth.js): as erradas
// contam só para aquele aparelho (mesma espera crescente da conta + IP) e não valem os limites acima. Sem isso, quem
// errasse 60 vezes de IPs diferentes travava o dono por 15 min, e pela VPN (todo mundo com o mesmo IP, o do Docker)
// bastavam 30 erradas de qualquer pessoa para travar o login de todos.
// IP conhecido da conta (onde ela entrou com a senha certa nos últimos OKIP_TTL): ali também não valem o teto da conta
// inteira nem o limite do IP; fica a espera crescente de conta + IP (a mesma de qualquer um naquele IP). Cobre o aparelho
// ou navegador novo do dono num lugar onde ele já entrou, sem o código do aparelho. Em memória, como as esperas.
// O aviso de espera lembra o "Entrar com QR Code" (server/qrlogin.js), que não passa por estas esperas: o celular já logado aprova.
// Diz "no computador": em tela estreita (até 830 px, public/extra2.css) a tela de entrar não mostra o botão do QR Code.
const ACCT_FREE = 5, ACCT_BASE = 30e3, ACCT_MAX = 15 * 60e3, ACCT_WINDOW = 60 * 60e3;
const ACCT_ALL = 60, ACCT_ALL_LOCK = 15 * 60e3;
const IP_MAX = 30, IP_WINDOW = 15 * 60e3, IP_LOCK = 15 * 60e3;
const acct = new Map(); // `${nome}\n${ip}` -> { n, last, until }
const acctAll = new Map(); // nome -> { at: [tempos], until }
const ipf = new Map(); // ip -> { at: [tempos], until }
const devf = new Map(); // aparelho -> { n, last, until }
const OKIP_TTL = 30 * DAY;
const okIp = new Map(); // `${nome}\n${ip}` -> última entrada com a senha certa
const fmtWait = (ms) => ms >= 60e3 ? `${Math.ceil(ms / 60e3)} min` : `${Math.ceil(ms / 1e3)} s`;
const ak = (ip, username) => norm(username) + '\n' + ip;
// antes de conferir a senha: devolve a mensagem de espera ou null (a mesma para qualquer motivo)
export function loginBlocked(ip, username, dev) {
  const now = Date.now(), known = now - (okIp.get(ak(ip, username)) || 0) < OKIP_TTL;
  const until = dev ? devf.get(dev)?.until || 0 : Math.max(known ? 0 : ipf.get(ip)?.until || 0, acct.get(ak(ip, username))?.until || 0, known ? 0 : acctAll.get(norm(username))?.until || 0);
  return until > now ? `Muitas tentativas erradas. Tente de novo em ${fmtWait(until - now)}. Já entrou no celular? No computador, use "Entrar com QR Code".` : null;
}
const bump = (m, k, now, window, max, lock) => {
  const x = m.get(k) || { at: [], until: 0 }; x.at = x.at.filter(t => now - t < window); x.at.push(now);
  if (x.at.length >= max) { x.until = now + lock; x.at = []; }
  m.set(k, x);
};
const backoff = (m, k, now) => {
  let a = m.get(k); if (!a || now - a.last > ACCT_WINDOW) a = { n: 0, last: 0, until: 0 };
  a.n++; a.last = now; if (a.n >= ACCT_FREE) a.until = now + Math.min(ACCT_MAX, ACCT_BASE * 2 ** (a.n - ACCT_FREE));
  m.set(k, a);
};
export function loginFailed(ip, username, dev) {
  const now = Date.now();
  if (dev) return backoff(devf, dev, now);
  backoff(acct, ak(ip, username), now);
  bump(acctAll, norm(username), now, ACCT_WINDOW, ACCT_ALL, ACCT_ALL_LOCK);
  bump(ipf, ip, now, IP_WINDOW, IP_MAX, IP_LOCK);
}
export function loginOk(ip, username, dev) { if (dev) devf.delete(dev); else acct.delete(ak(ip, username)); okIp.set(ak(ip, username), Date.now()); }
setInterval(() => {
  const now = Date.now();
  for (const m of [acct, devf]) for (const [k, a] of m) if (now - a.last > ACCT_WINDOW && a.until < now) m.delete(k);
  for (const [k, i] of ipf) if (i.until < now && !i.at.some(t => now - t < IP_WINDOW)) ipf.delete(k);
  for (const [k, i] of acctAll) if (i.until < now && !i.at.some(t => now - t < ACCT_WINDOW)) acctAll.delete(k);
  for (const [k, t] of okIp) if (now - t > OKIP_TTL) okIp.delete(k);
}, 600e3).unref();
export const _loginState = { acct, acctAll, ipf, devf, okIp }; // para os testes

// ---- sessões ----
export function initSessions({ db, all, get, run, onRevoke }) {
  // migração única: tokens que estavam guardados como texto puro viram hash (os aparelhos continuam logados)
  if (!get("SELECT 1 x FROM meta WHERE k='sessions-hash-1'")) {
    const rows = all('SELECT token FROM sessions');
    db.exec('BEGIN');
    try {
      const up = db.prepare('UPDATE sessions SET token=? WHERE token=?');
      for (const r of rows) up.run(hashToken(r.token), r.token);
      db.prepare('INSERT INTO meta VALUES(?,?)').run('sessions-hash-1', String(Date.now()));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    if (rows.length) console.log(`  Sessões: ${rows.length} token(s) passaram a ser guardados com hash`);
  }
  run('UPDATE sessions SET last_seen=created_at WHERE last_seen IS NULL');

  const seen = new Map(); // hash -> último registro de uso gravado (grava no máximo a cada 10 min)
  const create = (uid, agent) => {
    const token = crypto.randomBytes(32).toString('hex'), now = Date.now();
    run('INSERT INTO sessions(token,user_id,created_at,agent,last_seen) VALUES(?,?,?,?,?)', hashToken(token), uid, now, agent || '', now);
    return token;
  };
  const expired = (s, now = Date.now()) => now - (s.last_seen || s.created_at || 0) > IDLE_MS || now - (s.created_at || 0) > MAX_MS;
  // token do app -> { user_id, hash } ou null (expirada = apagada na hora)
  const lookup = (token) => {
    if (!token || typeof token !== 'string' || token.length > 200) return null;
    const h = hashToken(token), s = get('SELECT user_id, created_at, last_seen FROM sessions WHERE token=?', h);
    if (!s) return null;
    const now = Date.now();
    if (expired(s, now)) { run('DELETE FROM sessions WHERE token=?', h); onRevoke?.(s.user_id, (x) => x === h); return null; }
    if (now - (seen.get(h) || s.last_seen || 0) > 10 * 60e3) { seen.set(h, now); run('UPDATE sessions SET last_seen=? WHERE token=?', now, h); }
    return { user_id: s.user_id, hash: h };
  };
  // encerra sessões da pessoa (todas, ou todas menos a keep) e fecha as conexões abertas delas
  const revoke = (uid, keepHash = null) => {
    const n = keepHash ? run('DELETE FROM sessions WHERE user_id=? AND token<>?', uid, keepHash).changes : run('DELETE FROM sessions WHERE user_id=?', uid).changes;
    onRevoke?.(uid, (h) => h !== keepHash);
    return n;
  };
  // encerra uma sessão que ninguém chegou a receber (login por QR ou Discord/Google cancelado em quem pediu)
  const end = (token) => run('DELETE FROM sessions WHERE token=?', hashToken(token)).changes;
  const sweep = () => {
    const now = Date.now(), gone = all('SELECT token, user_id FROM sessions WHERE COALESCE(last_seen, created_at, 0) < ? OR COALESCE(created_at, 0) < ?', now - IDLE_MS, now - MAX_MS);
    for (const s of gone) { run('DELETE FROM sessions WHERE token=?', s.token); seen.delete(s.token); onRevoke?.(s.user_id, (h) => h === s.token); }
    if (gone.length) console.log(`  Sessões: ${gone.length} expirada(s) encerrada(s)`);
    if (seen.size > 50000) seen.clear();
  };
  sweep(); setInterval(sweep, 3600e3).unref();
  return { create, end, lookup, revoke, sweep, expired };
}
