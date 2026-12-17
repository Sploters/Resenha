// Quando pedir menos vídeo porque a voz está falhando (public/voiceguard.js): falta de banda sim; perda comum, gente que
// muta no meio da fala e silêncio, não. Uso: node scripts/voiceguard-unit-test.mjs
import { newGuard, guardStep, guardBudget, GUARD_MS } from '../public/voiceguard.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const play = (l, g = newGuard(), t0 = 1000) => l.map((m, i) => (guardStep(g, m && { gap: m[0], lost: m[1] }, t0 + i * GUARD_MS) ? i : -1)).filter(i => i >= 0);
ok(play([[0, 0], [.3, .4], [.66, .8]]).join() === '2', 'banda acabou: pede na segunda medida ruim');
ok(play([[0, 0], [.7, .8]]).join() === '1', 'voz quase toda perdida: pede já na primeira');
ok(!play(Array.from({ length: 60 }, (_, i) => [[.1, .16, .22, .12][i % 4], .15])).length, 'perda de 15% que a correção de erros segura: não mexe no vídeo');
ok(!play([[0, 0], [.6, 0], [.5, 0], null, null]).length, 'alguém mutou no meio da fala (buraco sem pacote perdido): nada');
ok(!play([null, null, null]).length, 'ninguém falando: nada');
const l = play(Array(40).fill([.8, .7])); ok(l.length === 3 && l[1] - l[0] >= 3, 'não adiantou (não é banda): para no terceiro pedido e descansa 1 min', l);
{ const g = newGuard(); play(Array(40).fill([.8, .7]), g); ok(play([[.8, .7]], g, 1000 + 70e3).length === 1, 'depois do descanso volta a cuidar'); }
ok(guardBudget(125, 1) === 52 && guardBudget(500, 2) === 304 && guardBudget(40, 3) === 30, 'sobra para o vídeo: tira a voz e uma folga', [guardBudget(125, 1), guardBudget(500, 2), guardBudget(40, 3)]);
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
