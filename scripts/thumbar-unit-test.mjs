// Botões na miniatura da barra de tarefas do Windows (desktop/thumbar.js), sem a barra de verdade: estado da chamada →
// lista de botões (ícone e dica), clique → comando certo, só em chamada, só no Windows, e de volta da bandeja.
// Uso: node scripts/thumbar-unit-test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { spec, create, ICON_DIR } = require('../desktop/thumbar.js');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const brief = (l) => l.map(b => `${b.key}:${b.icon}:${b.tooltip}`);

ok(spec(null).length === 0, 'fora de chamada: nenhum botão');
ok(JSON.stringify(brief(spec({ muted: false, deafened: false }))) === JSON.stringify(['mute:thumb-mic:Silenciar microfone', 'deafen:thumb-headset:Ensurdecer', 'leave:thumb-phoneoff:Sair da chamada']), 'em chamada: silenciar, ensurdecer e sair', brief(spec({})));
ok(JSON.stringify(brief(spec({ muted: true, deafened: false })).slice(0, 2)) === JSON.stringify(['mute:thumb-micoff:Ativar microfone', 'deafen:thumb-headset:Ensurdecer']), 'mutado: microfone riscado, dica "Ativar microfone"');
ok(JSON.stringify(brief(spec({ muted: true, deafened: true })).slice(0, 2)) === JSON.stringify(['mute:thumb-micoff:Ativar microfone', 'deafen:thumb-headoff:Ativar áudio']), 'ensurdecido: fone riscado, dica "Ativar áudio"');

// ícones: os 5 desenhos existem em 16 px e @2x (32 px), e entram no instalador (build.files)
const icons = [...new Set([{}, { muted: true, deafened: true }].flatMap(s => spec(s).map(b => b.icon)))];
const missing = icons.flatMap(n => [n + '.png', n + '@2x.png']).filter(f => !fs.existsSync(path.join(ICON_DIR, f)));
ok(icons.length === 5 && !missing.length, 'os 5 ícones existem em 16 e 32 px', missing);
const files = JSON.parse(fs.readFileSync(new URL('../desktop/package.json', import.meta.url), 'utf8')).build.files;
ok(files.includes('thumbar.js') && files.includes('build/thumb-*.png'), 'thumbar.js e os ícones estão no build.files do instalador', files);

// janela de mentira: guarda o que foi posto na miniatura; o comando vai para a página pelo send
const mk = (platform, { noWin = false } = {}) => {
  const calls = [], sent = [], loaded = [];
  const win = { setThumbarButtons: (l) => { calls.push(l); return true; } };
  const t = create({ getWin: () => (noWin ? null : win), send: (k) => sent.push(k), nativeImage: { createFromPath: (p) => { loaded.push(p); return { p }; } }, platform });
  return { t, calls, sent, loaded };
};
{
  const { t, calls, sent, loaded } = mk('win32');
  t.set({ muted: false, deafened: false });
  ok(calls.length === 1 && calls[0].length === 3 && calls[0].map(b => b.tooltip).join('|') === 'Silenciar microfone|Ensurdecer|Sair da chamada', 'entrou na chamada: 3 botões na miniatura', calls.map(l => l.map(b => b.tooltip)));
  ok(calls[0].every(b => b.icon?.p && b.icon.p.startsWith(ICON_DIR)), 'cada botão com o seu ícone de desktop/build');
  for (const b of calls[0]) b.click();
  ok(JSON.stringify(sent) === JSON.stringify(['mute', 'deafen', 'leave']), 'clique → o mesmo comando do atalho global (mute, deafen) e leave', sent);
  t.set({ muted: false, deafened: false });
  ok(calls.length === 1, 'mesmo estado de novo: não redesenha os botões');
  t.set({ muted: true, deafened: false });
  ok(calls.length === 2 && calls[1][0].tooltip === 'Ativar microfone', 'mutou (pelo app, atalho ou botão): o botão troca de ícone e de dica', calls[1]?.map(b => b.tooltip));
  t.set({ muted: true, deafened: true, extra: 'x' });
  ok(calls.length === 3 && calls[2][1].tooltip === 'Ativar áudio' && JSON.stringify(t.state) === '{"muted":true,"deafened":true}', 'ensurdeceu: o segundo botão troca; o estado guarda só o que importa', t.state);
  ok(t.apply() && calls.length === 4 && calls[3][1].tooltip === 'Ativar áudio', 'janela voltou da bandeja (show): os botões são postos de novo');
  t.set(null);
  ok(calls.length === 5 && calls[4].length === 0, 'saiu da chamada: a miniatura fica sem botões');
  ok(new Set(loaded).size === loaded.length, 'cada ícone é lido do disco uma vez só', loaded.length);
}
{
  const { t, calls } = mk('linux');
  ok(t.set({ muted: false, deafened: false }) === false && calls.length === 0, 'fora do Windows: nada muda');
}
{
  const { t, calls } = mk('win32', { noWin: true });
  ok(t.set({ muted: false }) === false && calls.length === 0, 'sem janela (fechada ou destruída): não quebra');
}
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
