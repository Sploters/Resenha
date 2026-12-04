// Passagem de sessão para o endereço oficial (T4): quem está logado num endereço antigo deste mesmo servidor (VPN, túnel
// provisório) e clica em "Ir para resenha.io" continua logado lá, sem digitar a senha. Cada endereço tem o próprio
// armazenamento no navegador, então a chave da sessão não vai junto sozinha; e ela nunca vai na URL.
//   POST /api/session-handoff          -> { code, expires_at }   (logado, no endereço antigo)
//   POST /api/session-handoff/peek     { code } -> { username, display_name }  (sem gastar o código)
//   POST /api/session-handoff/redeem   { code } -> { token }      (sem conta, no endereço oficial)
//   POST /api/session-handoff/discard  { code } -> 204            (a pessoa recusou: o código morre)
// A página antiga leva o código no fragmento da URL (#handoff=…, que o navegador não manda a servidor nenhum) e a página
// oficial apaga o fragmento na hora, pergunta "Entrar como <conta>?" (peek) e só então troca o código por uma sessão
// nova (public/official.js). Assim, um link com o código de OUTRA conta não loga ninguém nela sem a pessoa ver o nome.
// Segurança: o código é aleatório (192 bits), vale 60 s e uma vez só, e só este servidor o conhece. Se o endereço oficial
// configurado fosse de outro servidor, ele receberia um código que não vale nada lá. A sessão do endereço antigo continua
// valendo (acesso de reserva).
import crypto from 'node:crypto';

export const HANDOFF_TTL = 60 * 1000;

export function createHandoff({ now = () => Date.now(), ttl = HANDOFF_TTL } = {}) {
  const codes = new Map(); // code -> { uid, expires }
  const sweep = () => { const t = now(); for (const [k, c] of codes) if (t > c.expires) codes.delete(k); };
  return {
    issue(uid) { sweep(); const code = crypto.randomBytes(24).toString('base64url'); const expires = now() + ttl; codes.set(code, { uid, expires }); return { code, expires_at: expires }; },
    // uid dono do código (e o código morre), ou null: desconhecido, vencido ou já usado
    take(code) { const c = typeof code === 'string' ? codes.get(code) : null; if (!c) return null; codes.delete(code); return now() <= c.expires ? c.uid : null; },
    // uid dono do código sem gastá-lo, ou null
    peek(code) { const c = typeof code === 'string' ? codes.get(code) : null; if (!c) return null; if (now() > c.expires) { codes.delete(code); return null; } return c.uid; },
    size: () => codes.size,
  };
}

// whoIs(uid) -> { username, display_name } da conta (para a pergunta "Entrar como …?"), ou null
export function mountHandoff(app, { auth, wrap, bad, ipLimited, clean, createSession, whoIs = () => null, handoff = createHandoff() }) {
  const codeOf = (req, res) => {
    if (ipLimited(req, 'handoff-redeem', 30, 60e3)) { bad(res, 'Muitas tentativas. Espere um minuto.', 429); return null; }
    const code = req.body?.code;
    if (typeof code !== 'string' || !/^[\w-]{20,64}$/.test(code)) { bad(res, 'Código inválido.', 400); return null; }
    return code;
  };
  const gone = (res) => bad(res, 'Este link expirou. Entre com a sua conta.', 410);
  app.use('/api/session-handoff', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.post('/api/session-handoff', auth, wrap((req, res) => {
    if (ipLimited(req, 'handoff', 20, 60e3)) return bad(res, 'Muitas tentativas. Espere um minuto.', 429);
    res.json(handoff.issue(req.uid));
  }));
  app.post('/api/session-handoff/peek', wrap((req, res) => {
    const code = codeOf(req, res); if (!code) return;
    const uid = handoff.peek(code), who = uid ? whoIs(uid) : null;
    if (!who || typeof who.username !== 'string') return gone(res);
    res.json({ username: who.username, display_name: typeof who.display_name === 'string' && who.display_name ? who.display_name : null });
  }));
  app.post('/api/session-handoff/redeem', wrap((req, res) => {
    const code = codeOf(req, res); if (!code) return;
    const uid = handoff.take(code);
    if (!uid) return gone(res);
    res.json({ token: createSession(uid, clean(req.headers['user-agent'], 200)) });
  }));
  app.post('/api/session-handoff/discard', wrap((req, res) => {
    const code = codeOf(req, res); if (!code) return;
    handoff.take(code); res.status(204).end();
  }));
  return handoff;
}
