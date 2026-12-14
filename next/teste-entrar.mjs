// Entrar no Resenha Next contra um servidor LOCAL de verdade, vazio, com o Discord de mentira dos testes do site:
// senha certa e errada, sessão no cofre do Windows, reabrir já dentro, sair, sessão encerrada em outro aparelho, QR Code
// aprovado pelo celular e Discord pelo navegador. O roteiro está em next/app/src/conta.rs (teste servidor_de_verdade).
//   node next/teste-entrar.mjs        (da raiz do repositório, depois de npm ci)
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ownServer } from '../scripts/test-server.mjs';
import { oauthMock } from '../scripts/oauth-mock.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), PORT = 3797, DIR = './.testdata-next-entrar';
const CREDS = { discord: { id: 'teste-id', secret: 'teste-segredo' } };
const mock = await oauthMock(3798, CREDS); mock.next = { id: '80351110224678912', username: 'zeca_gamer', global_name: 'Zé Carlos', avatar: null };
const BASE = await ownServer('next-entrar', PORT, 41397, { DATA_DIR: DIR, OAUTH_TEST_BASE: mock.base, PUBLIC_URL: '', DISCORD_CLIENT_ID: CREDS.discord.id, DISCORD_CLIENT_SECRET: CREDS.discord.secret, GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' });
const r = await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'alice', password: 'Teste.senha-123' }) }).then((x) => x.json());
if (!r.token) { console.log('  FAIL conta de teste', r); process.exit(1); }
// assíncrono: o Discord de mentira roda neste processo e precisa responder enquanto o teste espera
const code = await new Promise((done) => {
  const p = spawn('cargo', ['test', '--release', '--', '--ignored', '--nocapture', '--test-threads=1', 'servidor_de_verdade'], { cwd: here, stdio: 'inherit', windowsHide: true,
    env: { ...process.env, RESENHA_NEXT_SERVER: `http://127.0.0.1:${PORT}`, T_USUARIO: 'alice', T_SENHA: 'Teste.senha-123', T_TOKEN: r.token } });
  p.on('exit', (c) => done(c ?? 1));
});
console.log(code ? '\nfalhou' : '\ntudo certo'); process.exit(code ? 1 : 0);
