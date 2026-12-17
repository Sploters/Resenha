// Testes e medições sem janela na tela no Windows (desktop/testhide.js), sem Electron: com um app e janelas de mentira.
// Também confere que todo arquivo do desktop/ que o app carrega (require('./x')) está na lista do instalador
// (desktop/package.json build.files): faltando um, o app instalado nem abre.
// Uso: node scripts/testhide-unit-test.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let fails = 0;
const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const PATH = require.resolve('../desktop/testhide.js'), realPlat = process.platform;
const load = (plat, env) => {
  delete require.cache[PATH]; Object.defineProperty(process, 'platform', { value: plat });
  const keep = { ...process.env }; delete process.env.LC_TEST_APPDATA; delete process.env.LC_TEST_SHOW; Object.assign(process.env, env);
  try { return require(PATH); } finally { process.env = keep; Object.defineProperty(process, 'platform', { value: realPlat }); }
};

console.log('— quando liga');
ok(load('win32', { LC_TEST_APPDATA: 'x' }).on === true, 'Windows com LC_TEST_APPDATA (testes e medições): esconde');
ok(load('win32', {}).on === false, 'Windows sem LC_TEST_APPDATA (o app de verdade): normal');
ok(load('win32', { LC_TEST_APPDATA: 'x', LC_TEST_SHOW: '1' }).on === false, 'LC_TEST_SHOW=1: mostra (depurar à mão)');
ok(load('linux', { LC_TEST_APPDATA: 'x' }).on === false, 'Linux (CI com xvfb): normal');

console.log('— janela');
const th = load('win32', { LC_TEST_APPDATA: 'x' });
const handlers = {}, timers = [];
const app = { on: (ev, fn) => { handlers[ev] = fn; }, exit: () => { app.exited = true; } };
const realSI = globalThis.setInterval; globalThis.setInterval = (fn) => { timers.push(fn); return { unref() { } }; };
try { th.install(app); } finally { globalThis.setInterval = realSI; }
ok(typeof handlers['browser-window-created'] === 'function', 'vigia toda janela criada');
const mkWin = () => {
  const w = { b: { x: 100, y: 50, width: 1200, height: 800 }, calls: [], ev: {} };
  w.isDestroyed = () => false; w.getBounds = () => ({ ...w.b });
  w.setBounds = (b) => { w.b = { ...w.b, ...b }; }; w.setSkipTaskbar = (v) => w.calls.push('skip:' + v);
  w.showInactive = () => w.calls.push('showInactive'); w.on = (e, fn) => { w.ev[e] = fn; };
  for (const m of ['focus', 'moveTop', 'flashFrame', 'center', 'maximize', 'setFullScreen', 'setPosition']) w[m] = () => w.calls.push(m);
  return w;
};
const w = mkWin(); handlers['browser-window-created']({}, w);
ok(w.b.x === th.OFF && w.b.y === th.OFF && w.b.width === 1200, 'nasce fora da tela, com o mesmo tamanho', w.b);
ok(w.calls.includes('skip:true'), 'sem ícone na barra de tarefas');
w.calls.length = 0; w.show(); w.focus(); w.moveTop(); w.flashFrame(true); w.center(); w.maximize(); w.setFullScreen(true); w.setPosition(0, 0);
ok(w.calls.join() === 'showInactive,skip:true', 'mostrar não pega o foco; focar, trazer para frente, piscar, centralizar, maximizar e mover não fazem nada', w.calls);
w.setBounds({ x: 10, y: 10, width: 900, height: 600 });
ok(w.b.x === th.OFF && w.b.y === th.OFF && w.b.width === 900, 'mudar o tamanho vale, a posição continua fora da tela', w.b);
w.b.x = 300; w.ev.move();
ok(w.b.x === th.OFF, 'se o Windows mover para dentro da tela, volta para fora');
let sets = 0; const w2 = mkWin(); handlers['browser-window-created']({}, w2); const set2 = w2.setBounds; w2.setBounds = (b) => { sets++; set2(b); };
w2.b.x = th.OFF - 7; w2.ev.move();
ok(sets === 0, 'posição arredondada pela escala do Windows (-16007) não vira laço de movimentos');

console.log('— script do teste morreu');
ok(timers.length === 1, 'confere o processo pai');
const realKill = process.kill;
try {
  process.kill = () => { const e = new Error('x'); e.code = 'EPERM'; throw e; }; timers[0](); ok(!app.exited, 'pai vivo (sem permissão para sinalizar): segue');
  process.kill = () => { const e = new Error('x'); e.code = 'ESRCH'; throw e; }; timers[0](); ok(app.exited, 'pai morto: o app fecha sozinho');
} finally { process.kill = realKill; }

console.log('— instalador');
const files = JSON.parse(fs.readFileSync(new URL('../desktop/package.json', import.meta.url), 'utf8')).build.files;
const used = new Set();
for (const f of ['boot.js', 'main.js']) {
  const seen = [f];
  while (seen.length) {
    const cur = seen.pop(); if (used.has(cur)) continue; used.add(cur);
    const src = fs.readFileSync(new URL('../desktop/' + cur, import.meta.url), 'utf8');
    for (const m of src.matchAll(/require\(\s*'\.\/([\w.-]+?)(?:\.js)?'\s*\)/g)) { const n = m[1] + '.js'; if (fs.existsSync(new URL('../desktop/' + n, import.meta.url))) seen.push(n); }
  }
}
const missing = [...used].filter(f => !files.includes(f));
ok(used.has('testhide.js') && used.size > 10, 'achou os arquivos que o app carrega', [...used].length);
ok(!missing.length, 'todos estão no instalador (build.files)', missing);

// os scripts daqui e os experimentos em spikes/ (lá ficou um Edge em tela cheia, com som, sem a trava)
const SPIKES = new URL('../spikes/', import.meta.url);
const ALL = [...fs.readdirSync(new URL('.', import.meta.url)).filter(f => /\.mjs$/.test(f) && f !== 'testhide-unit-test.mjs' && f !== 'comjanela.mjs').map(f => [f, new URL(f, import.meta.url)]),
  ...(fs.existsSync(SPIKES) ? fs.readdirSync(SPIKES, { recursive: true }).filter(f => /\.mjs$/.test(f) && !/node_modules|target/.test(f)).map(f => ['spikes/' + f.replace(/\\/g, '/'), new URL(f.replace(/\\/g, '/'), SPIKES)]) : [])];
let loud = 0;
// janela escondida, som também: o navegador sem janela já nasce mudo (puppeteer), mas o app de PC e o navegador com janela
// tocavam a chamada do teste nas caixas de som de quem usa o PC (17/12: um zumbido de medição)
for (const [f, u] of ALL) {
  const L = fs.readFileSync(u, 'utf8').split('\n');
  const opens = L.filter((l, i) => /spawn\(\s*(electronPath|electron|APP)\b|spawn\(require\([^)]*electron'\)|headless: false/.test(l) && !/'--disable-audio-output'|\.\.\.MIC\b/.test(L.slice(i, i + 3).join(" ")));
  if (opens.length) { loud++; ok(false, f + ': abre o app ou um navegador com som (falta --disable-audio-output)', opens.map(l => l.trim().slice(0, 120))); }
}
ok(!loud, 'todo script que abre o app abre mudo');
// sem janela na tela: navegador com janela (headless: false) só com o comjanela.mjs, que recusa rodar no Windows (o PC de
// quem usa); o app de PC só escondido (LC_TEST_APPDATA, ver testhide.js) ou também com o comjanela.mjs
const visible = [];
for (const [f, u] of ALL) {
  const src = fs.readFileSync(u, 'utf8'), guard = /^import '(\.\/|\.\.\/\.\.\/scripts\/)comjanela\.mjs'/m.test(src);
  if (/headless:\s*false/.test(src) && !guard) visible.push(f + ': navegador com janela');
  if (/spawn\(\s*(electronPath|electron|APP)\b|spawn\(require\([^)]*electron'\)/.test(src) && !/LC_TEST_APPDATA/.test(src) && !guard) visible.push(f + ': app de PC sem LC_TEST_APPDATA');
}
ok(!visible.length, 'nenhum script abre janela na tela do Windows (headless, app escondido ou comjanela.mjs)', visible);

console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
