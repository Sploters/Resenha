// Discord e Google de mentira para os testes do login social (scripts/oauth-test.mjs e oauth-ui-test.mjs). O servidor de
// teste aponta para cá com OAUTH_TEST_BASE (server/oauth.js). /<p>/authorize volta direto para o redirect_uri com um
// código (ou access_denied); /<p>/token confere client_id, segredo, redirect_uri, código de uso único e o PKCE (S256);
// /<p>/me devolve o perfil escolhido com mock.next antes da ida. /avatar.png é a "foto do perfil".
import http from 'node:http';
import crypto from 'node:crypto';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
export async function oauthMock(port, creds) {
  const codes = new Map(), tokens = new Map(), m = { next: null, auths: [], tokenCalls: 0, base: `http://localhost:${port}` };
  const json = (res, s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, m.base), [, p, what] = u.pathname.split('/');
    if (u.pathname === '/avatar.png') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(Buffer.concat([PNG, Buffer.alloc(64)])); }
    if (what === 'authorize') {
      const q = Object.fromEntries(u.searchParams); m.auths.push({ p, q });
      const back = new URL(q.redirect_uri);
      if (m.next === 'deny') back.searchParams.set('error', 'access_denied');
      else { const code = crypto.randomBytes(8).toString('hex'); codes.set(code, { p, profile: m.next, challenge: q.code_challenge, redirect: q.redirect_uri }); back.searchParams.set('code', code); }
      back.searchParams.set('state', q.state);
      res.writeHead(302, { location: back.href }); return res.end();
    }
    if (what === 'token' && req.method === 'POST') {
      m.tokenCalls++;
      let body = ''; for await (const c of req) body += c;
      const f = new URLSearchParams(body), c = codes.get(f.get('code')); codes.delete(f.get('code'));
      const pkce = !c?.challenge || crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') === c.challenge;
      if (!c || c.p !== p || f.get('client_id') !== creds[p].id || f.get('client_secret') !== creds[p].secret || f.get('redirect_uri') !== c.redirect || !pkce) return json(res, 400, { error: 'invalid_grant' });
      const at = crypto.randomBytes(8).toString('hex'); tokens.set(at, c.profile);
      return json(res, 200, { access_token: at, token_type: 'Bearer' });
    }
    if (what === 'me') { const prof = tokens.get(String(req.headers.authorization || '').replace(/^Bearer /, '')); return json(res, prof ? 200 : 401, prof || {}); }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => srv.listen(port, r));
  process.on('exit', () => srv.close());
  m.close = () => srv.close();
  return m;
}
