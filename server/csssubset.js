// CSS só da tela de entrar (abertura sem conta logada, public/preauth.js): do CSS junto do app (ui.<hash>.css, ~720 KB,
// do qual essa tela usa ~1%), fica só a regra cujo seletor pode valer ali. Quem decide são as palavras do JavaScript
// dessa abertura e do index.html: uma classe (.x) ou id (#x) que não aparece em nenhum deles não tem como estar na tela.
// Folgado de propósito (sobra regra, nunca falta): basta UM seletor da lista passar; o que está dentro de :is(), :where(),
// :not() e :has() e entre [colchetes] não conta; "btn-" no JavaScript (classe montada, 'btn-' + tipo) libera toda
// classe que começa assim; @font-face, @keyframes e afins ficam inteiros; @media e @supports filtram o que têm dentro.
// Ao entrar, o preauth.js troca este CSS pelo do app inteiro antes de montar o app.

const PREFIX_MIN = 3; // prefixo muito curto ("a-") liberaria quase tudo

export function knownWords(texts) {
  const words = new Set(), prefixes = new Set();
  for (const t of texts) for (const m of t.matchAll(/[A-Za-z_][\w-]*/g)) {
    const w = m[0]; words.add(w);
    if (w.endsWith('-') && w.length > PREFIX_MIN) prefixes.add(w);
  }
  return { words, prefixes: [...prefixes] };
}

// fim do bloco que começa em s[i] === '{' (aspas, comentários e parênteses respeitados)
function blockEnd(s, i) {
  let depth = 0;
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'") { i = strEnd(s, i); continue; }
    if (c === '/' && s[i + 1] === '*') { const e = s.indexOf('*/', i + 2); i = e < 0 ? s.length : e + 1; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return s.length;
}
function strEnd(s, i) { const q = s[i]; for (i++; i < s.length; i++) { if (s[i] === '\\') i++; else if (s[i] === q) return i; } return s.length; }

// divide por vírgulas de fora de parênteses, colchetes e aspas
function splitTop(sel) {
  const out = []; let depth = 0, from = 0;
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (c === '"' || c === "'") i = strEnd(sel, i);
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) { out.push(sel.slice(from, i)); from = i + 1; }
  }
  out.push(sel.slice(from));
  return out;
}

// o seletor sem o que não conta: [atributos], aspas e o miolo de :is()/:where()/:not()/:has() (e de qualquer função)
function bare(sel) {
  let out = '', depth = 0;
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (c === '"' || c === "'") { i = strEnd(sel, i); continue; }
    if (c === '(' || c === '[') { depth++; continue; }
    if (c === ')' || c === ']') { depth--; continue; }
    if (depth === 0) out += c;
  }
  return out;
}

export function makeTest({ words, prefixes }) {
  const known = (w) => words.has(w) || prefixes.some(p => w.startsWith(p));
  return (sel) => {
    for (const m of bare(sel).matchAll(/[.#](-?[A-Za-z_][\w-]*)/g)) if (!known(m[1])) return false;
    return true;
  };
}

const KEEP_WHOLE = /^@(-[a-z]+-)?(font-face|keyframes|property|page|counter-style|font-feature-values|font-palette-values|charset|import|namespace)\b/i;
const NESTED = /^@(-[a-z]+-)?(media|supports|container|layer|document|scope|starting-style)\b/i;

export function cssSubset(css, test) {
  let out = '', i = 0;
  while (i < css.length) {
    // espaço e comentários entre regras: comentários saem (os legais, /*! */, ficam no CSS inteiro)
    const c = css[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && css[i + 1] === '*') { const e = css.indexOf('*/', i + 2); i = e < 0 ? css.length : e + 2; continue; }
    // prelúdio até "{" ou ";" (fora de aspas e parênteses)
    let j = i, depth = 0;
    for (; j < css.length; j++) {
      const d = css[j];
      if (d === '"' || d === "'") { j = strEnd(css, j); continue; }
      if (d === '(' || d === '[') depth++;
      else if (d === ')' || d === ']') depth--;
      else if (depth === 0 && (d === '{' || d === ';' || d === '}')) break;
    }
    const pre = css.slice(i, j).trim();
    if (j >= css.length) break;
    if (css[j] === ';') { if (KEEP_WHOLE.test(pre)) out += pre + ';'; i = j + 1; continue; }
    if (css[j] === '}') { i = j + 1; continue; } // chave sobrando: ignora
    const end = blockEnd(css, j), body = css.slice(j + 1, end);
    i = end + 1;
    if (pre.startsWith('@')) {
      if (KEEP_WHOLE.test(pre)) out += pre + '{' + body + '}';
      else if (NESTED.test(pre)) { const inner = cssSubset(body, test); if (inner) out += pre + '{' + inner + '}'; }
      continue; // outra regra @ desconhecida: fica de fora (a do app inteiro continua valendo depois de entrar)
    }
    const keep = splitTop(pre).filter(s => test(s.trim()));
    if (keep.length) out += keep.map(s => s.trim()).join(',') + '{' + body + '}';
  }
  return out;
}
