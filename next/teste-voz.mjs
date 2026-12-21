// Voz do Resenha Next contra um servidor LOCAL de verdade, com o SFU (mediasoup): duas contas do app na mesma sala, sem
// aparelho de som (o "microfone" é um tom e o "alto-falante" só mede o que chega). O roteiro está em
// next/app/src/voz.rs (teste voz_de_verdade). Roda no CI; no PC do dono, não (pesa).
//   node next/teste-voz.mjs        (da raiz do repositório, depois de npm ci)
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ownServer } from '../scripts/test-server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), PORT = 3799;
const BASE = await ownServer('next-voz', PORT, 41399);
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json());
const [ana, beto] = await Promise.all(['ana', 'beto'].map((n) => api('', 'POST', '/register', { username: n, password: 'Teste.senha-123' })));
if (!ana.token || !beto.token) { console.log('  FAIL contas de teste', ana, beto); process.exit(1); }
const g = await api(ana.token, 'POST', '/guilds', { name: 'Turma' });
const inv = await api(ana.token, 'POST', `/guilds/${g.id}/invites`);
await api(beto.token, 'POST', '/invites/' + inv.code);
const lista = await api(ana.token, 'GET', `/guilds/${g.id}/channels`);
const sala = (Array.isArray(lista) ? lista : lista.channels || []).find((c) => c.type === 2);
if (!sala) { console.log('  FAIL o servidor novo não tem sala de voz', lista); process.exit(1); }
const code = await new Promise((done) => {
  const p = spawn('cargo', ['test', '--release', '--', '--ignored', '--nocapture', '--test-threads=1', 'voz_de_verdade'], { cwd: here, stdio: 'inherit', windowsHide: true,
    env: { ...process.env, RESENHA_NEXT_SERVER: `http://127.0.0.1:${PORT}`, T_TOKEN_A: ana.token, T_TOKEN_B: beto.token, T_SALA: String(sala.id) } });
  p.on('exit', (c) => done(c ?? 1));
});
console.log(code ? '\nfalhou' : '\ntudo certo'); process.exit(code ? 1 : 0);
