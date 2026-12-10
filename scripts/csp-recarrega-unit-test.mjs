// CSP da página (server/security.js): o hash dos scripts inline acompanha o index.html. O deploy que só troca a interface
// (SIGHUP, sem reiniciar o servidor) traz um index.html novo; com o hash calculado só na subida, o script inline novo
// ficava bloqueado e a página abria sem a tela de entrar nem o esqueleto do app (deploy do #81, 07/12).
// Uso: node scripts/csp-recarrega-unit-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { mountSecurity } from '../server/security.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csp-'));
const sha = (s) => `'sha256-${crypto.createHash('sha256').update(s).digest('base64')}'`;
const page = (js) => fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><html><head><script>${js}</script></head><body></body></html>`);
try {
  page('velho()');
  let mw; mountSecurity({ use: (f) => { mw = f; } }, { publicDir: dir });
  const csp = (p = '/') => { const h = {}; mw({ method: 'GET', path: p }, { setHeader: (k, v) => { h[k] = v; } }, () => { }); return h['Content-Security-Policy'] || ''; };
  ok(csp().includes(sha('velho()')), 'na subida: libera o script inline do index.html');
  page('novo(); /* script inline novo do deploy */');
  const t = new Date(Date.now() + 5000); fs.utimesSync(path.join(dir, 'index.html'), t, t); // outra hora, como o deploy
  const c = csp();
  ok(c.includes(sha('novo(); /* script inline novo do deploy */')), 'index.html trocado sem reiniciar: libera o script novo');
  ok(!c.includes(sha('velho()')), 'index.html trocado sem reiniciar: o script antigo deixa de valer');
  ok(csp('/channels/1/2').includes(sha('novo(); /* script inline novo do deploy */')), 'rota que cai no index.html: mesma CSP nova');
  ok(csp('/app.js') === '', 'arquivo .js não leva a CSP de página (nem o stat)');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(fails ? `${fails} falha(s)` : 'tudo certo'); process.exit(fails ? 1 : 0);
