// Login e convites (pentest ARTEX, achados 7 e 10), só servidor:
// - o login responde igual para conta que existe e que não existe (mesmos status e mensagens, também na espera);
// - errar a senha de propósito trava só o IP de quem errou naquela conta: o dono entra de outro IP; o teto da conta
//   (de todos os IPs juntos) é bem mais alto;
// - POST /api/register e os convites (ver: GET /api/invites/<código>; entrar: POST) têm limite (antes, tentativas ilimitadas).
// IPs diferentes: CF-Connecting-IP vindo de um endereço confiável (TRUST_PROXY_FROM, server/clientip.js).
// Uso: node scripts/login-oracle-test.mjs
import { ownServer } from './test-server.mjs';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('loginoracle', 3281, 41081, { TRUST_PROXY_FROM: '127.0.0.1,::1' });
const call = async (m, p, body, ip, tok) => {
  const r = await fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(ip ? { 'cf-connecting-ip': ip } : {}), ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, e: (await r.json().catch(() => ({}))).error || '' };
};
const login = (u, pw, ip) => call('POST', '/login', { username: u, password: pw }, ip);
const PW = 'Teste.senha-123';
const dono = await call('POST', '/register', { username: 'dono', password: PW }, '198.51.100.1');
ok(dono.s === 200, 'conta do dono criada');
const newAcct = async (u, ip) => (await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify({ username: u, password: PW }) }).then((r) => r.json())).token;
const [atk1, atk2, amigo] = [await newAcct('atk1', '198.51.100.3'), await newAcct('atk2', '198.51.100.4'), await newAcct('amigo', '198.51.100.5')];
const tok = (await fetch(BASE + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.1' }, body: JSON.stringify({ username: 'dono', password: PW }) }).then((r) => r.json())).token;

console.log('conta que existe x que não existe');
const seq = async (u, ip) => { const out = []; for (let i = 0; i < 8; i++) { const r = await login(u, 'errada-' + i, ip); out.push(r.s + ' ' + r.e.replace(/\d+ (s|min)/, 'N')); } return out; };
const a = await seq('dono', '203.0.113.10'), b = await seq('ninguem-aqui', '203.0.113.11');
ok(JSON.stringify(a) === JSON.stringify(b), '8 erradas: mesma sequência de respostas para conta existente e inexistente', { existe: a, naoExiste: b });
ok(a.slice(0, 5).every((x) => x.startsWith('401')) && a.slice(5).every((x) => x.startsWith('429')), '5 erradas e depois espera', a);
ok(!/conta|daqui/.test(a.join()), 'a mensagem de espera não diz o motivo (conta/IP)', a[5]);

console.log('travar o dono de propósito');
ok((await login('dono', PW, '203.0.113.10')).s === 429, 'o IP que errou espera, mesmo com a senha certa');
const own = await login('dono', PW, '198.51.100.1');
ok(own.s === 200, 'o dono, de outro IP, entra normalmente', own);
for (let k = 0; k < 12; k++) for (let i = 0; i < 5; i++) await login('dono', 'x' + i, `192.0.2.${10 + k}`); // 60 erradas de 12 IPs
const all = await login('dono', PW, '198.51.100.2');
ok(all.s === 429, 'teto da conta: 60 erradas de 12 IPs em 1 h travam a conta para todos (exige muitos IPs)', all);

console.log('registro e convites');
// como na instalação do pentest: registro só com código de convite (o 1º usuário é o administrador)
ok((await call('POST', '/admin/signup/mode', { mode: 'invite' }, '198.51.100.1', tok)).s === 200, 'registro só com convite');
let reg = []; for (let i = 0; i < 31; i++) reg.push((await call('POST', '/register', { username: '!', password: 'x', code: 'NAOEXISTE' + i }, '203.0.113.50')).s);
ok(reg.slice(0, 30).every((s) => s !== 429) && reg[30] === 429, 'registro com código errado: 30 tentativas em 10 min por IP, a 31ª espera', { ultimas: reg.slice(-3) });
ok((await call('POST', '/register', { username: '!', password: 'x' }, '203.0.113.51')).s !== 429, 'registro: outro IP não é afetado');
const g = await fetch(BASE + '/api/guilds', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: JSON.stringify({ name: 'T' }) }).then((r) => r.json());
const code = (await fetch(`${BASE}/api/guilds/${g.id}/invites`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: '{}' }).then((r) => r.json())).code;
ok((await call('GET', `/invites/${code}?peek=1`, null, '203.0.113.60')).s === 200, 'convite válido: 200');
let pk = []; for (let i = 0; i < 31; i++) pk.push((await call('GET', `/invites/ZZ${1000 + i}?peek=1`, null, '203.0.113.60')).s);
ok(pk.slice(0, 30).every((s) => s === 200) && pk[30] === 429, 'convite: 30 códigos inexistentes em 10 min por IP, depois 429', { ultimas: pk.slice(-3) });
ok((await call('GET', `/invites/${code}?peek=1`, null, '203.0.113.60')).s === 429, 'passou do limite: até o convite válido espera (não vira oráculo)');
ok((await call('GET', `/invites/${code}?peek=1`, null, '203.0.113.60', tok)).s === 200, 'com login conta separado: quem usa o chat não é afetado');
// entrar (POST) conta junto com ver (GET): antes do 2º ajuste, o POST não tinha limite (150 códigos errados = 150× 404)
let jn = []; for (let i = 0; i < 101; i++) jn.push((await call('POST', `/invites/YY${1000 + i}`, null, '203.0.113.70', atk1)).s);
ok(jn.slice(0, 100).every((s) => s === 404) && jn[100] === 429, 'entrar com código errado: 100 em 10 min por pessoa, depois 429', { ultimas: jn.slice(-3) });
ok((await call('POST', `/invites/${code}`, null, '203.0.113.70', atk1)).s === 429, 'passou do limite: entrar com o convite válido também espera');
ok((await call('GET', `/invites/${code}?peek=1`, null, '203.0.113.71', atk1)).s === 429, 'ver e entrar contam juntos (mesma pessoa, outro IP)');
ok((await call('POST', `/invites/${code}`, null, '203.0.113.70', atk2)).s === 429, 'outra conta no mesmo IP: divide os 100 do IP');
const fr = await call('POST', `/invites/${code}`, null, '203.0.113.80', amigo);
ok(fr.s === 200, 'quem tem o convite, de outro IP, entra normalmente', fr);
console.log(fails ? `\n${fails} FALHA(S)` : '\nlogin-oracle-test: tudo ok');
process.exit(fails ? 1 : 0);
