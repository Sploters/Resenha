// Contraste das cores (WCAG 2.2 AA) em todos os temas, lido do próprio CSS: monta as variáveis de cada tema na ordem da
// cascata (style.css → extra.css → mobile.css → v2.css) e confere a razão de contraste:
//  - texto: botão verde e vermelho com texto, texto vermelho e verde, e texto apagado sobre os fundos, todos ≥ 4,5:1;
//  - borda dos campos e dos botões secundários sobre os fundos: ≥ 3:1.
// Confere também que os botões e selos com texto usam as variáveis de botão (e não o verde e o vermelho de bolinhas e ícones).
// Uso: node scripts/contraste-unit-test.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const css = (f) => fs.readFileSync(path.join(ROOT, 'public', f), 'utf8');

// variáveis declaradas no primeiro bloco com exatamente este seletor (texto do seletor até a chave)
function vars(file, selector) {
  const s = css(file), i = s.indexOf(selector + ' {');
  if (i < 0) throw new Error(`${file}: seletor não encontrado: ${selector}`);
  const body = s.slice(i + selector.length + 2, s.indexOf('}', i));
  const out = {};
  for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}
const resolve = (v, k, seen = 0) => {
  const x = v[k]; if (!x || seen > 10) return x;
  const m = /^var\((--[\w-]+)(?:,\s*([^)]+))?\)$/.exec(x);
  return m ? (resolve(v, m[1], seen + 1) || m[2]) : x;
};
const hex = (h) => { h = h.replace('#', ''); if (h.length === 3) h = [...h].map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
const lum = (c) => { const [r, g, b] = hex(c).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const base = vars('style.css', ':root');
const v2 = vars('v2.css', ':root[data-theme="dark"]:not(.classic):not(.grad)');
const mob = (() => { // paleta do celular no tema Escuro novo (dentro do @media de mobile.css)
  const s = css('mobile.css'), sel = ':root[data-theme="dark"]:not(.classic):not(.grad) {', i = s.indexOf(sel);
  const out = {}; for (const m of s.slice(i + sel.length, s.indexOf('}', i)).matchAll(/(--[\w-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
})();
const TEMAS = {
  'Escuro (visual clássico)': { ...base },
  'Escuro': { ...base, ...v2 },
  'Escuro no celular': { ...base, ...v2, ...mob },
  'Preto (AMOLED)': { ...base, ...vars('extra.css', ':root[data-theme="darker"]') },
  'Meia-noite': { ...base, ...vars('extra.css', ':root[data-theme="midnight"]') },
  'Claro': { ...base, ...vars('extra.css', ':root[data-theme="light"]') },
};

for (const [nome, v] of Object.entries(TEMAS)) {
  const c = (k) => resolve(v, k);
  const bad = [];
  const need = (fg, bg, min) => { const r = ratio(c(fg), c(bg)); if (r < min) bad.push(`${fg} ${c(fg)} sobre ${bg} ${c(bg)}: ${r.toFixed(2)}:1 (mínimo ${min})`); };
  need('--on-green', '--green-btn', 4.5); need('--on-red', '--red-btn', 4.5);
  for (const bg of ['--bg-pri', '--bg-sec']) { need('--red-text', bg, 4.5); need('--green-text', bg, 4.5); need('--control-border', bg, 3); }
  for (const bg of ['--bg-pri', '--bg-sec', '--bg-mod-sel', '--bg-input']) need('--text-muted', bg, 4.5);
  ok(!bad.length, `${nome}: botões, texto colorido, texto apagado e bordas dos campos passam no AA`, bad);
}

// uso: texto branco sobre o verde ou o vermelho "de bolinha" (sem as variáveis de botão) não volta
const all = fs.readdirSync(path.join(ROOT, 'public')).filter(f => f.endsWith('.css')).map(f => [f, css(f)]);
const volta = all.flatMap(([f, s]) => [...s.matchAll(/background: var\(--(?:green|red)(?:, #[0-9a-f]+)?\); color: #fff/g)].map(m => `${f}: ${m[0]}`));
ok(!volta.length, 'nenhum texto branco direto sobre --green/--red (usa --green-btn/--red-btn)', volta);
const st = css('style.css');
ok(/\.btn\.green \{ background: var\(--green-btn\); color: var\(--on-green\); \}/.test(st) && /\.btn\.red \{ background: var\(--red-btn\); color: var\(--on-red\); \}/.test(st), '.btn.green e .btn.red usam as cores de botão');
ok(/label\.f input, label\.f textarea, label\.f select \{[^}]*box-shadow: inset 0 0 0 1px var\(--control-border\)/.test(st) && /#composer \{[^}]*box-shadow: inset 0 0 0 1px var\(--control-border\)/.test(st) && /\.btn\.grey \{[^}]*var\(--control-border\)/.test(st), 'campos, caixa de mensagem e botão secundário com borda visível');
const texto = all.flatMap(([f, s]) => [...s.matchAll(/(?:^|[^-\w])color: var\(--(?:red|green)(?:, #[0-9a-f]+)?\)/g)].map(m => `${f}: ${m[0].trim()}`));
ok(!texto.length, 'texto vermelho e verde usa --red-text/--green-text', texto);

console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
