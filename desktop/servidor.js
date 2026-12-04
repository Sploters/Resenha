// Servidor do app: o oficial (https://resenha.io), a migração dos endereços antigos do servidor oficial e a conferência do
// endereço digitado em "Outro host" na tela de escolha (desktop/connect.html). Só lógica, sem Electron (testada em
// scripts/servidor-padrao-unit-test.mjs); quem usa é o desktop/main.js.
//
// Migração (T3): quem tem salvo um endereço antigo do NOSSO servidor passa para o resenha.io. "Nosso" é decidido pelo
// próprio servidor: o /api/server-info dele declara o endereço oficial (public_url = https://resenha.io; PUBLIC_URL no
// deploy). Assim vale para qualquer endereço antigo (nome e IP da VPN, rede de casa, apelido, túnel), sem escrever o
// endereço do servidor no repositório (regra do projeto: docs/PROXIMOS-PASSOS.md).
//   - Na abertura, só para túnel provisório *.trycloudflare.com (o endereço muda a cada túnel novo e morre com o antigo):
//     o app lê o endereço antes de carregar (decide):
//       responde e se declara o resenha.io → migra e leva a sessão e as preferências;
//       não responde (e o resenha.io responde) → migra sem levar nada: a pessoa entra de novo;
//       responde e não se declara → é de outra pessoa (ou o nosso ainda sem a versão nova): fica;
//       nem o resenha.io responde (sem internet) → fica e tenta de novo na próxima abertura.
//   - Qualquer outro endereço: a página carrega normalmente e, se ela for do servidor oficial, pede a troca sozinha
//     (public/official.js → lcDesktop.useOfficial({ auto: true })). O app relê o endereço e só troca se ele confirmar
//     (decideRequest). Servidor de outra pessoa nunca se declara o resenha.io: fica como está.
// Nenhuma chave de sessão nem senha vai ao resenha.io sem o endereço antigo confirmar, por HTTPS, que é o mesmo servidor
// (os endereços do servidor oficial são todos HTTPS: túnel e VPN na 3443; a 3000 não é publicada).
const OFFICIAL = 'https://resenha.io';
const OLD_TUNNEL = /(^|\.)trycloudflare\.com$/i;

const originOf = (url) => { try { const u = new URL(String(url || '')); return /^https?:$/.test(u.protocol) ? u.origin : ''; } catch { return ''; } };
const hostOf = (url) => { try { return new URL(String(url || '')).hostname.toLowerCase().replace(/\.$/, ''); } catch { return ''; } };

// 'none' (nada salvo ou inválido) | 'official' | 'tunnel' (trycloudflare) | 'other'
function kind(url) {
  const o = originOf(url), h = hostOf(url);
  if (!o || !h) return 'none';
  if (o === OFFICIAL) return 'official';
  if (OLD_TUNNEL.test(h)) return 'tunnel';
  return 'other';
}
// migra na abertura, antes de carregar (os outros endereços: pela página, ver o topo)
const migratable = (url) => kind(url) === 'tunnel';
// o endereço lido (readOldScript) confirmou ser o servidor oficial? Só vale por HTTPS (certificado válido ou o autoassinado
// já confirmado na tela de escolha, cfg.certPins): por http qualquer um no caminho poderia responder "sou o oficial".
// Na dúvida, não confirma: a pessoa entra de novo no oficial
const secure = (url) => originOf(url).startsWith('https://');
const confirmed = (old, server) => secure(server) && !!old?.reachable && originOf(old.publicUrl) === OFFICIAL;

// na abertura. old: { reachable, publicUrl } lido do endereço salvo; officialUp: o resenha.io respondeu; keep: origem que a
// pessoa escolheu manter na tela de escolha (não migra de novo sozinho)
function decide(server, { old = {}, officialUp = false, keep = '' } = {}) {
  if (!migratable(server)) return { action: 'stay', session: false, why: 'não é um túnel provisório' };
  if (keep && keep === originOf(server)) return { action: 'stay', session: false, why: 'a pessoa escolheu manter este endereço' };
  if (confirmed(old, server)) return { action: 'migrate', session: true, why: 'o endereço antigo confirmou que é o servidor oficial' };
  if (old.reachable) return { action: 'stay', session: false, why: 'o endereço antigo responde e não é o servidor oficial' };
  if (!officialUp) return { action: 'stay', session: false, why: 'nem o servidor oficial respondeu (sem internet?)' };
  return { action: 'migrate', session: false, why: 'o túnel antigo não responde: entra de novo no oficial' };
}

// a página pediu a troca: auto = sozinha, ao abrir (só com confirmação e se a pessoa não escolheu manter este endereço);
// senão = a pessoa clicou em "Ir para resenha.io" (troca sempre; a sessão só vai com confirmação)
function decideRequest(server, { old = {}, officialUp = false, keep = '', auto = false } = {}) {
  if (kind(server) === 'official' || kind(server) === 'none') return { action: 'stay', session: false, why: 'official' };
  if (!officialUp) return { action: 'stay', session: false, why: 'offline' };
  const ok = confirmed(old, server);
  if (auto && keep && keep === originOf(server)) return { action: 'stay', session: false, why: 'keep' };
  if (auto && !ok) return { action: 'stay', session: false, why: 'unconfirmed' };
  return { action: 'migrate', session: ok, why: ok ? 'confirmed' : 'asked' };
}

// roda na página do endereço antigo (/api/server-info aberto numa janela escondida, sem script do servidor). Lê o
// endereço oficial que o servidor declara e, SÓ se ele for o resenha.io, o que o app guardou nessa origem (sessão e
// preferências, localStorage). Outro servidor: não lê nada.
function readOldScript(official = OFFICIAL) {
  return `(() => {
    let info = null; try { const pre = document.querySelector('pre'); info = JSON.parse(pre ? pre.textContent : document.body.textContent); } catch { }
    const ours = !!info && typeof info.public_url === 'string' && info.public_url.replace(/\\/+$/, '') === ${JSON.stringify(official)};
    let store = null;
    if (ours) { store = {}; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); store[k] = localStorage.getItem(k); } } catch { store = null; } }
    return { origin: location.origin, name: info && typeof info.name === 'string' ? info.name : null, publicUrl: info && typeof info.public_url === 'string' ? info.public_url : null, store };
  })()`;
}

// "Outro host" da tela de escolha: { ok: true, value } (o que vai para a busca do servidor) ou { ok: false, error }.
// Aceita nome, IP (com ou sem porta) ou endereço completo; um link copiado (…/convite/abc) vale pelo endereço.
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
function checkInput(input) {
  const raw = String(input ?? '').trim(), s = raw.replace(/\/+$/, '');
  if (!s) return { ok: false, error: 'Digite o endereço do servidor.' };
  if (/\s/.test(s)) return { ok: false, error: 'O endereço não pode ter espaços.' };
  const scheme = raw.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  if (scheme && !/^https?$/i.test(scheme[1])) return { ok: false, error: 'Use um endereço com https:// ou http://, ou só o nome (ex.: meu-servidor.com).' };
  let u; try { u = new URL(scheme ? s : 'https://' + s); } catch { u = null; }
  const bad = { ok: false, error: 'Endereço inválido. Exemplos: meu-servidor.com, 100.64.0.1 ou https://meu-servidor.com:3443.' };
  if (!u || !u.hostname) return bad;
  if (u.username || u.password) return { ok: false, error: 'Tire o usuário e a senha do endereço.' };
  const h = u.hostname;
  const ipv6 = /^\[[0-9a-f:.]+\]$/i.test(h);
  if (!ipv6 && (h.length > 253 || !h.split('.').every((l) => LABEL.test(l)))) return bad;
  // só o endereço (sem caminho): com esquema, a origem; sem, nome[:porta] (o app testa https e http, com e sem porta)
  return { ok: true, value: scheme ? u.origin : u.host };
}

// Hosts recentes (T7) na tela de escolha: acesso rápido para ninguém redigitar o endereço e cair num host falso ou
// parecido. O oficial fica sempre no topo (a tela o desenha à parte; o selo "Oficial" vale só para a origem exata
// https://resenha.io). Aqui ficam só os outros, mais recente primeiro, como origem completa (domínio com acento sai em
// punycode, como o new URL() normaliza). Endereços antigos já migrados para o oficial não entram.
const MAX_RECENT = 8;
function recentList({ recent = [], migrated = [], current = '' } = {}) {
  const out = [], skip = new Set((Array.isArray(migrated) ? migrated : []).map(originOf));
  for (const u of [...(Array.isArray(recent) ? recent : []), current]) {
    const o = originOf(u);
    if (!o || o === OFFICIAL || skip.has(o) || out.includes(o)) continue;
    out.push(o);
  }
  return out.slice(0, MAX_RECENT);
}
const addRecent = (recent, url) => { const o = originOf(url); const rest = recentList({ recent }).filter((x) => x !== o); return o && o !== OFFICIAL ? [o, ...rest].slice(0, MAX_RECENT) : rest; };
const removeRecent = (recent, url) => { const o = originOf(url); return recentList({ recent }).filter((x) => x !== o); };

module.exports = { OFFICIAL, OLD_TUNNEL, MAX_RECENT, originOf, hostOf, kind, migratable, confirmed, decide, decideRequest, readOldScript, checkInput, recentList, addRecent, removeRecent };
