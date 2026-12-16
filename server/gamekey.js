// Mesmo jogo, nomes ou ids diferentes: o app do PC grava o processo (leagueclientux, destiny2launcher, warframe.x64,
// maneater-win64-shipping), a Steam grava o appid, e o nome vem com ™, aspas tortas, versão ou "(C) 2020 by…".
// gameKey(title, id) dá uma chave só para todos esses; groupGames junta linhas pela chave do nome e pelo mesmo id (menos
// ids genéricos, que servem a vários jogos: emuladores, "game", "updater"…).

const SUFFIX = /[-_. ]+(win64|win32|x64|x86|shipping|dx11|dx12|vulkan|launcher|launch)\b/g;
export function gameKey(title, id = '') {
  const raw = String(title || '').trim() || String(id || '');
  let t = raw.replace(/[\u2122\u00ae]/g, ' ').replace(/(\([cC]\)|\u00a9).*$/, ' ') // "DARK SOULS™", "(C) 2020 by CD Projekt RED" (antes do NFKD, que vira ™ em "TM")
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  t = t
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ') // "(64-bit)", "[Beta]"
    .replace(/\.(exe|app)\b/g, ' ').replace(SUFFIX, ' ').replace(SUFFIX, ' ') // nome do processo: "maneater-win64-shipping"
    .replace(/\b(v|ver|version|versao)\s*\d+(\.\d+)*\b/g, ' ').replace(/\b\d+(\.\d+){1,3}[a-z]?\b/g, ' '); // versão: "v1.2", "1.0.3"
  t = t.replace(/[^a-z0-9]+/g, '');
  return t || raw.toLowerCase().replace(/\s+/g, '');
}

// id que vários jogos diferentes usam (emulador, motor, atualizador): juntar por ele misturaria jogos
const GENERIC = new Set(['game', 'games', 'updater', 'update', 'launcher', 'setup', 'install', 'installer', 'client', 'main', 'app', 'start', 'play',
  'java', 'javaw', 'python', 'pythonw', 'electron', 'nw', 'love', 'unitycrashhandler64', 'unitycrashhandler32', 'crashreporter']);
const EMU = /pcsx2|rpcs3|yuzu|ryujinx|suyu|sudachi|citron|dolphin|ppsspp|retroarch|duckstation|cemu|citra|lime3ds|xenia|mame|snes9x|mgba|melonds|vita3k|shadps4|redream|flycast|project64|bsnes|mesen|azahar|eden/;
export const genericId = (id) => { const x = String(id || '').toLowerCase().replace(/\.exe$/, '').trim(); return x.length < 3 || GENERIC.has(x) || EMU.test(x); };

// rows: [{ platform, game_id, title }] → grupos (listas de índices) do mesmo jogo
export function groupGames(rows) {
  const parent = rows.map((_, i) => i), find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const seen = new Map(), link = (k, i) => { if (seen.has(k)) parent[find(i)] = find(seen.get(k)); else seen.set(k, i); };
  rows.forEach((r, i) => {
    link('t:' + gameKey(r.title, r.game_id), i);
    if (!genericId(r.game_id)) link('i:' + r.platform + ':' + r.game_id, i);
  });
  const out = new Map(); rows.forEach((_, i) => { const p = find(i); (out.get(p) || out.set(p, []).get(p)).push(i); });
  return [...out.values()];
}
