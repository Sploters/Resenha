// Horário de silêncio (public/quiet.js) e o celular (server/push.js): intervalo no mesmo dia, passando da meia-noite,
// fuso da pessoa, desligado; no horário, Bora e convite não vão para o celular, lembrete e sino vão.
// Uso: node scripts/quiet-unit-test.mjs
import { quietNow } from '../public/quiet.js';
import { createPush } from '../server/push.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const at = (h, m = 0) => { const d = new Date(2026, 10, 29, h, m); return d; };
const P = (from, to, extra = {}) => ({ quiet: { on: true, from, to, ...extra } });
ok(quietNow(P('23:00', '08:00'), at(23, 30)) && quietNow(P('23:00', '08:00'), at(3)) && quietNow(P('23:00', '08:00'), at(7, 59)), '23:00 → 08:00: vale às 23:30, 3:00 e 7:59');
ok(!quietNow(P('23:00', '08:00'), at(8)) && !quietNow(P('23:00', '08:00'), at(15)) && !quietNow(P('23:00', '08:00'), at(22, 59)), '23:00 → 08:00: não vale às 8:00, 15:00 e 22:59');
ok(quietNow(P('13:00', '14:30'), at(14, 10)) && !quietNow(P('13:00', '14:30'), at(14, 30)), 'no mesmo dia: 13:00 → 14:30');
ok(!quietNow({ quiet: { on: false, from: '00:00', to: '23:59' } }, at(12)) && !quietNow({}, at(12)) && !quietNow(P('10:00', '10:00'), at(10)), 'desligado, sem configuração ou início = fim: nunca');
// fuso: 03:00 UTC = 00:00 em São Paulo
const utc3 = new Date(Date.UTC(2026, 10, 29, 3, 0));
ok(quietNow(P('23:00', '08:00', { tz: 'America/Sao_Paulo' }), utc3) && !quietNow(P('01:00', '02:00', { tz: 'America/Sao_Paulo' }), utc3), 'usa o fuso da pessoa (00:00 em São Paulo)');
ok(quietNow(P('23:00', '08:00', { tz: 'Fuso/Invalido' }), at(2)), 'fuso inválido: usa o relógio local');
// celular
const sent = [];
const prefs = { pushTopic: 'resenha-teste-123456', quiet: { on: true, from: '00:00', to: '23:59' } };
const push = createPush({ prefsOf: () => prefs, isOnline: () => false, fetchFn: async (u, o) => { sent.push(JSON.parse(o.body)); return { ok: true }; }, log: () => { } });
ok(push.send('u', 'bora', { title: 'Bora' }) === false && push.send('u', 'invite', { title: 'Convite' }) === false, 'no horário de silêncio: Bora e convite não vão para o celular');
ok(push.send('u', 'reminder', { title: 'Lembrete' }) === true && push.send('u', 'watch', { title: 'Sino' }) === true, 'lembrete e sino (pedidos pela própria pessoa) vão');
prefs.quiet.on = false;
ok(push.send('u', 'bora', { title: 'Bora' }) === true, 'fora do horário: Bora vai');
console.log(fails ? `\n${fails} FALHA(S)` : '\nSILÊNCIO OK'); process.exit(fails ? 1 : 0);
