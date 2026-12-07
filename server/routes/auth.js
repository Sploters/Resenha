// Entrar e criar conta: registro, login e logout, com limite de tentativas por IP (o scrypt da senha é caro).
// Devolve o ipLimited, usado também pelo login por QR Code (server/qrlogin.js).
import crypto from 'node:crypto';
import { hashPw, hashToken, pwMatches, passwordProblem, loginBlocked, loginFailed, loginOk } from '../accounts.js';
import { uxSignup } from '../ux.js';
import { createRecoveryCodes } from '../recovery.js';
import { clientIp } from '../clientip.js';

export function mountAuth(app, d) {
  const { auth, wrap, bad, clean, get, run, newId, sessions, COLORS, DEFAULT_AVATARS, signup, joinGuild } = d;
  // avatar padrão menos usado (empate: sorteio), para duas pessoas da turma não começarem com o mesmo rosto
  const pickAvatar = () => {
    if (!DEFAULT_AVATARS.length) return null;
    const used = (a) => get('SELECT COUNT(*) n FROM users WHERE avatar=?', a)?.n || 0;
    const counts = DEFAULT_AVATARS.map(a => [a, used(a)]), min = Math.min(...counts.map(c => c[1]));
    const free = counts.filter(c => c[1] === min);
    return free[Math.floor(Math.random() * free.length)][0];
  };
  // tentativas por IP: o scrypt da senha trava o servidor ~50 ms por chamada; sem limite, alguém podia testar senhas sem parar
  // (força bruta) ou derrubar a voz/chat de todos só mandando logins. Login: 10 por minuto por IP + conta (a turma atrás do
  // mesmo IP, ex.: proxy do Docker, não se bloqueia entre si). Registro: 20 contas por hora por IP.
  // passou do limite: devolve quantos segundos faltam para liberar (a tentativa mais antiga que ainda conta sair da janela)
  const ipHits = new Map(); // `${tipo}:${ip}` -> [tempos]
  function ipLimited(req, kind, max, ms, extra = '') {
    const k = kind + ':' + clientIp(req) + extra, now = Date.now(), a = (ipHits.get(k) || []).filter(t => now - t < ms);
    if (a.length >= max) { ipHits.set(k, a); return Math.max(1, Math.ceil((a[a.length - max] + ms - now) / 1e3)); }
    a.push(now); ipHits.set(k, a); return false;
  }
  setInterval(() => { const now = Date.now(); for (const [k, a] of ipHits) if (!a.length || now - a[a.length - 1] > 3600e3) ipHits.delete(k); }, 600e3).unref();
  // 429 com o tempo de espera (Retry-After e retry_after): a tela diz quanto falta e confere de novo sozinha (public/auth.js)
  const waitRes = (res, w) => { res.set('Retry-After', String(w)); return res.status(429).json({ error: `Muitas tentativas. Tente de novo em ${w >= 60 ? Math.ceil(w / 60) + ' min' : w + ' s'}.`, retry_after: w }); };
  app.post('/api/register', wrap((req, res) => {
    // tentativas (inclusive com código de convite errado): 30 em 10 min por IP. Antes o limite só contava depois do
    // código aceito, e dava para testar códigos sem parar (pentest ARTEX, achado 10)
    { const w = ipLimited(req, 'regtry', 30, 600e3); if (w) return waitRes(res, w); }
    // aberto, só com código de convite ou fechado (server/signup.js; o administrador escolhe no painel)
    { const why = signup.gate(req.body?.code); if (why) return bad(res, why, 403); }
    if (ipLimited(req, 'reg', 20, 3600e3)) return bad(res, 'Muitas contas criadas daqui. Tente mais tarde.', 429);
    const username = clean(req.body.username, 32), pw = String(req.body.password || '');
    if (!/^[\p{L}\p{N}_.-]{2,32}$/u.test(username)) return bad(res, 'Nome de usuário inválido (2-32 caracteres: letras, números, _ . -)');
    { const why = passwordProblem(pw, username); if (why) return bad(res, why); }
    if (get('SELECT 1 x FROM users WHERE username=?', username) || /^bot_music_/i.test(username)) return bad(res, 'Esse nome de usuário já existe', 409);
    const id = newId(), salt = crypto.randomBytes(16).toString('hex');
    const inv = signup.use(req.body?.code, id); // gasta o código agora: duas pessoas com o último uso, só uma passa
    if (!inv.ok) return bad(res, 'Código de convite inválido, expirado ou já usado', 403);
    run('INSERT INTO users(id,username,display_name,pass_hash,salt,color,avatar,created_at) VALUES(?,?,?,?,?,?,?,?)',
      id, username, clean(req.body.display_name, 32) || username, hashPw(pw, salt), salt, COLORS[Math.floor(Math.random() * COLORS.length)],
      pickAvatar(), Date.now());
    if (inv.guild_id) try { joinGuild(inv.guild_id, id); } catch { /* servidor apagado no meio: a conta fica criada */ } // o convite já põe a pessoa no servidor da turma
    const token = sessions.create(id, clean(req.headers['user-agent'], 200));
    uxSignup(id); // telemetria: começa a "turma" do dia (funil do usuário novo e retenção), sem guardar quem
    // códigos de recuperação (server/recovery.js): mostrados uma vez, logo depois de criar a conta (public/recovery.js)
    const recovery_codes = createRecoveryCodes(run, id);
    res.json({ token, recovery_codes, ...(inv.guild_id ? { guild_id: inv.guild_id } : {}) }); // guild_id: o app abre direto nesse servidor (public/gateway.js)
  }));
  // aparelho conhecido (server/accounts.js): depois de entrar, o navegador pede um código do aparelho (POST /api/login-device,
  // guardado no próprio navegador) e manda junto no login. No banco fica só o hash. Vale só para a conta de quem pediu e
  // até DEV_IDLE sem uso; cada conta guarda até DEV_MAX (o de uso mais antigo sai). Sozinho não entra em nada: só troca os
  // limites da conta e do IP pela espera daquele aparelho, para o dono não ficar travado por erros dos outros
  const DEV_IDLE = 180 * 864e5, DEV_MAX = 20;
  const knownDevice = (uid, code) => {
    if (!uid || typeof code !== 'string' || !/^[0-9a-f]{64}$/.test(code)) return null;
    const h = hashToken(code), r = get('SELECT user_id, last_used FROM login_devices WHERE hash=?', h);
    return r && r.user_id === uid && Date.now() - (r.last_used || 0) < DEV_IDLE ? h : null;
  };
  app.post('/api/login', wrap((req, res) => {
    const name = clean(req.body.username, 32), ip = clientIp(req); // atrás do Cloudflare: o IP de cada pessoa, não o do túnel (server/clientip.js)
    const u = get('SELECT * FROM users WHERE username=?', name), dev = knownDevice(u?.id, req.body.device);
    if (!dev && ipLimited(req, 'login', 10, 60e3, ':' + name.toLowerCase())) return bad(res, 'Muitas tentativas. Espere um minuto.', 429);
    // muitas erradas (nesta conta ou deste IP; com o aparelho conhecido, só as dele): espera, sem nem conferir a senha
    { const wait = loginBlocked(ip, name, dev); if (wait) return bad(res, wait, 429); }
    // conta que não existe também gasta o scrypt: o tempo da resposta não diz se o nome existe
    const ok = u ? pwMatches(u, String(req.body.password ?? '')) : (hashPw('x', 'resenha-nao-existe'), false);
    if (!ok) { loginFailed(ip, name, dev); return bad(res, 'Usuário ou senha inválidos', 401); }
    if (d.banned?.has(u.id)) return bad(res, 'Esta conta foi suspensa pelo administrador', 403); // server/admin.js
    loginOk(ip, name, dev);
    if (dev) run('UPDATE login_devices SET last_used=? WHERE hash=?', Date.now(), dev);
    res.json({ token: sessions.create(u.id, clean(req.headers['user-agent'], 200)) });
  }));
  // código do aparelho: o mesmo, renovado, se o navegador já tem um desta conta; senão um novo
  app.post('/api/login-device', auth, wrap((req, res) => {
    const now = Date.now(), old = knownDevice(req.uid, req.body?.device);
    if (old) { run('UPDATE login_devices SET last_used=? WHERE hash=?', now, old); return res.json({ device: req.body.device }); }
    const code = crypto.randomBytes(32).toString('hex');
    run('INSERT INTO login_devices(hash,user_id,created_at,last_used) VALUES(?,?,?,?)', hashToken(code), req.uid, now, now);
    run('DELETE FROM login_devices WHERE user_id=? AND (last_used<? OR hash NOT IN (SELECT hash FROM login_devices WHERE user_id=? ORDER BY last_used DESC LIMIT ?))', req.uid, now - DEV_IDLE, req.uid, DEV_MAX);
    res.json({ device: code });
  }));
  app.post('/api/logout', auth, wrap((req, res) => { run('DELETE FROM sessions WHERE token=?', req.tokenHash); res.json({}); }));
  return { ipLimited, waitRes, pickAvatar };
}
