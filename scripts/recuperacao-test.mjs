// Códigos de recuperação da conta (server/recovery.js), só servidor:
//  - a conta nova recebe 8 códigos uma vez; no banco só há hash;
//  - com um código, troca a senha e entra; os outros aparelhos saem; a senha velha deixa de valer; o código não vale de novo;
//  - aceita minúsculas e sem hífen; código de outra conta, usuário errado ou inventado: mesma resposta;
//  - senha nova fraca não gasta o código;
//  - gerar novos pede a senha atual e invalida os antigos; o status diz quantos sobram;
//  - errar muito trava como o login (por IP + conta).
// Uso: node scripts/recuperacao-test.mjs
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('recuperacao', 3542, 41842, { TRUST_PROXY_FROM: '127.0.0.1,::1' });
const call = async (m, p, body, tok, ip = '198.51.100.7') => {
  const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
const PW = 'senha-boa-123', PW2 = 'outra-senha-456', PW3 = 'mais-uma-789';

const reg = await call('POST', '/register', { username: 'ana', password: PW });
const codes = reg.j.recovery_codes || [];
ok(reg.s === 200 && codes.length === 8 && codes.every(c => /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/.test(c)) && new Set(codes).size === 8, 'conta nova recebe 8 códigos diferentes (XXXX-XXXX-XXXX, sem 0/O/1/I/L)', reg.j);
const outro = await call('POST', '/register', { username: 'bia', password: PW });
const tokAna1 = reg.j.token, tokAna2 = (await call('POST', '/login', { username: 'ana', password: PW })).j.token;
ok((await call('GET', '/me/recovery-codes', null, tokAna1)).j.left === 8, 'status: 8 sem usar');

const db = new DatabaseSync('./.testdata-recuperacao/resenha.db', { readOnly: true });
const rows = db.prepare('SELECT hash FROM recovery_codes').all();
ok(rows.length === 16 && !rows.some(r => codes.some(c => r.hash.includes(c.replace(/-/g, '')))), 'no banco só há hash dos códigos', rows.length);
db.close();

let r = await call('POST', '/recover', { username: 'ana', code: codes[0], password: '123' });
ok(r.s === 400, 'senha nova fraca: recusa', r);
r = await call('POST', '/recover', { username: 'ana', code: outro.j.recovery_codes[0], password: PW2 });
const r2 = await call('POST', '/recover', { username: 'ninguem', code: codes[0], password: PW2 });
const r3 = await call('POST', '/recover', { username: 'ana', code: 'AAAA-BBBB-CCCC', password: PW2 });
ok(r.s === 401 && r2.s === 401 && r3.s === 401 && r.j.error === r2.j.error && r2.j.error === r3.j.error, 'código de outra conta, usuário que não existe e código inventado: mesma resposta', [r, r2, r3]);

r = await call('POST', '/recover', { username: 'ana', code: codes[0].toLowerCase().replace(/-/g, ' '), password: PW2 });
ok(r.s === 200 && r.j.token && r.j.left === 7, 'código certo (minúsculo, com espaço) troca a senha e entra; sobram 7 (a senha fraca antes não gastou)', r);
const tokNovo = r.j.token;
ok((await call('GET', '/me/settings', null, tokAna1)).s === 401 && (await call('GET', '/me/settings', null, tokAna2)).s === 401, 'os outros aparelhos saem da conta');
ok((await call('GET', '/me/settings', null, tokNovo)).s === 200, 'quem recuperou fica dentro');
ok((await call('POST', '/login', { username: 'ana', password: PW })).s === 401 && (await call('POST', '/login', { username: 'ana', password: PW2 })).s === 200, 'senha velha não entra; a nova entra');
r = await call('POST', '/recover', { username: 'ana', code: codes[0], password: PW3 });
ok(r.s === 401, 'o mesmo código não vale duas vezes', r);

ok((await call('POST', '/me/recovery-codes', { password: 'errada' }, tokNovo)).s === 403, 'gerar novos sem a senha certa: recusa');
const novos = await call('POST', '/me/recovery-codes', { password: PW2 }, tokNovo);
ok(novos.s === 200 && novos.j.codes?.length === 8 && novos.j.left === 8 && !novos.j.codes.some(c => codes.includes(c)), 'gerar novos com a senha: 8 códigos novos', novos.j);
r = await call('POST', '/recover', { username: 'ana', code: codes[1], password: PW3 });
ok(r.s === 401, 'os antigos deixam de valer', r);
r = await call('POST', '/recover', { username: 'ana', code: novos.j.codes[3], password: PW3 });
ok(r.s === 200, 'um dos novos vale', r);

// força bruta: o limite do login vale aqui (mesma conta e IP) e há um teto por IP
let last;
for (let i = 0; i < 12; i++) last = await call('POST', '/recover', { username: 'bia', code: `ZZZZ-ZZZZ-ZZ${String(i).padStart(2, '2').replace(/[01]/g, '2')}`, password: PW3 }, null, '203.0.113.9');
ok(last.s === 429, 'muitas tentativas erradas: espera (429)', last);
r = await call('POST', '/recover', { username: 'bia', code: outro.j.recovery_codes[0], password: PW3 }, null, '203.0.113.10');
ok(r.s === 200, 'a dona, de outro IP, ainda recupera', r);

console.log(fails ? `\n${fails} FALHA(S)` : '\nrecuperacao-test: tudo ok');
process.exit(fails ? 1 : 0);
