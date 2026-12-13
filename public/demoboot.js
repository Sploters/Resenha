// Modo demonstração (/demo, public/demo.js): este módulo é o PRIMEIRO que o app.js carrega. Antes de qualquer outro ler o
// armazenamento do navegador, troca localStorage e sessionStorage por uma memória só desta aba. Assim a demonstração não
// lê nem grava nada da conta de verdade aberta neste navegador (nem a sessão, nem os ajustes). Sem como trocar (navegador
// que não deixa), a demonstração não liga e a página abre normal.
const want = /^\/demo\/?$/.test(location.pathname);
let ok = false;
if (want) {
  const mem = () => {
    const m = new Map();
    return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null),
      setItem: (k, v) => { m.set(String(k), String(v)); }, removeItem: (k) => { m.delete(String(k)); }, clear: () => m.clear() };
  };
  try {
    const real = window.localStorage, fake = mem();
    Object.defineProperty(window, 'localStorage', { configurable: true, value: fake });
    Object.defineProperty(window, 'sessionStorage', { configurable: true, value: mem() });
    ok = window.localStorage === fake && window.localStorage !== real;
  } catch { ok = false; }
  if (ok) { const d = document.documentElement; d.classList.remove('preauth'); d.classList.add('boot', 'demo-mode'); }
}
export const DEMO = ok;
