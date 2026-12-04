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
//       responde e se declara o resenha.io → migra; a sessão vai pelo código de uso único (ver abaixo);
//       não responde (e o resenha.io responde) → migra sem levar nada: a pessoa entra de novo;
//       responde e não se declara → é de outra pessoa (ou o nosso ainda sem a versão nova): fica;
//       nem o resenha.io responde (sem internet) → fica e tenta de novo na próxima abertura.
//   - Qualquer outro endereço: a página carrega normalmente e, se ela for do servidor oficial, pede a troca sozinha
//     (public/official.js → lcDesktop.useOfficial({ auto: true })). O app relê o endereço e só troca se ele confirmar
//     (decideRequest). Servidor de outra pessoa nunca se declara o resenha.io: fica como está.
// A chave de sessão antiga nunca vai ao resenha.io. Com o endereço antigo em HTTPS e se declarando o oficial, o app usa a
// chave só nele mesmo, para pedir um código de uso único, e resgata o código no resenha.io: só dá certo se for o mesmo
// servidor (readOldScript e carrySession). Senão, a pessoa entra de novo. Os endereços do servidor oficial são todos HTTPS
// (túnel e VPN na 3443; a 3000 não é publicada).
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
// senão = a pessoa clicou em "Ir para resenha.io" (troca; a sessão só vai com confirmação).
// Nos dois casos, só troca se o próprio endereço declarar que o oficial dele é o resenha.io: uma instalação com endereço
// oficial próprio (PUBLIC_URL de outra pessoa) fica ('other': a página abre a troca de servidor), e leitura que falhou
// também fica ('unread'), sem ir ao resenha.io nem tirar o endereço dos recentes
function decideRequest(server, { old = {}, officialUp = false, keep = '', auto = false } = {}) {
  if (kind(server) === 'official' || kind(server) === 'none') return { action: 'stay', session: false, why: 'official' };
  if (!old?.reachable) return { action: 'stay', session: false, why: 'unread' };
  if (originOf(old.publicUrl) !== OFFICIAL) return { action: 'stay', session: false, why: 'other' };
  if (!officialUp) return { action: 'stay', session: false, why: 'offline' };
  const ok = confirmed(old, server);
  if (auto && keep && keep === originOf(server)) return { action: 'stay', session: false, why: 'keep' };
  if (auto && !ok) return { action: 'stay', session: false, why: 'unconfirmed' };
  return { action: 'migrate', session: ok, why: ok ? 'confirmed' : 'asked' };
}

// roda na página do endereço antigo (/api/server-info aberto numa janela escondida, sem script do servidor). Lê o
// endereço oficial que o servidor declara. SÓ se ele for o resenha.io, por HTTPS e com withCode:
//   - pede ao PRÓPRIO endereço antigo (mesma origem, '/api/session-handoff') um código de uso único com a chave da sessão
//     guardada nele. A chave nunca sai dessa origem e nunca vai ao resenha.io;
//   - lê as preferências guardadas nessa origem, sem a chave.
// O código só vira sessão no resenha.io se os dois forem o mesmo servidor (carrySession). Declarar public_url não basta:
// um host de terceiros que declare o resenha.io entrega um código que o resenha.io não conhece.
// Outro servidor: não lê nada.
function readOldScript(official = OFFICIAL, { withCode = true } = {}) {
  return `(async () => {
    let info = null; try { const pre = document.querySelector('pre'); info = JSON.parse(pre ? pre.textContent : document.body.textContent); } catch { }
    const ours = !!info && typeof info.public_url === 'string' && info.public_url.replace(/\\/+$/, '') === ${JSON.stringify(official)};
    let code = null, prefs = null;
    if (ours && ${withCode ? 'true' : 'false'} && location.protocol === 'https:') {
      let token = null; try { token = localStorage.getItem('lc_token'); } catch { }
      if (token) {
        try {
          const r = await fetch('/api/session-handoff', { method: 'POST', headers: { authorization: 'Bearer ' + token }, credentials: 'omit', cache: 'no-store' });
          const j = r.ok ? await r.json() : null;
          if (j && typeof j.code === 'string' && /^[\\w-]{20,64}$/.test(j.code)) code = j.code;
        } catch { }
      }
      if (code) { prefs = {}; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k !== 'lc_token') prefs[k] = localStorage.getItem(k); } } catch { prefs = {}; } }
    }
    return { origin: location.origin, name: info && typeof info.name === 'string' ? info.name : null, publicUrl: info && typeof info.public_url === 'string' ? info.public_url : null, code, prefs };
  })()`;
}

// o que vai para o resenha.io numa migração: a sessão NOVA que o resenha.io cria ao resgatar o código do endereço antigo
// (redeem → POST /api/session-handoff/redeem no oficial), mais as preferências. O resgate é a prova de que é o mesmo
// servidor: se falhar (ou não houver código), nada vai, nem as preferências, e a pessoa entra de novo. A chave antiga
// nunca entra aqui.
async function carrySession({ decision, old, redeem }) {
  if (!decision?.session || typeof old?.code !== 'string' || !old.code) return null;
  let token = null; try { token = await redeem(old.code); } catch { token = null; }
  if (typeof token !== 'string' || !/^[\w-]{20,200}$/.test(token)) return null;
  const prefs = {};
  for (const [k, v] of Object.entries(old.prefs && typeof old.prefs === 'object' ? old.prefs : {})) if (k !== 'lc_token' && typeof v === 'string') prefs[k] = v;
  return { ...prefs, lc_token: token };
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

// Troca de servidor pedida pela PÁGINA de um servidor (lcDesktop.saveServer fora da tela de escolha local): só com a
// confirmação da pessoa, como o "Adicionar" da tela de escolha (T7): o endereço completo em punycode e, se não for a
// origem exata https://resenha.io, o aviso de servidor de terceiros. Devolve o texto da pergunta, ou null (endereço
// inválido: nada muda). A tela de escolha local (file:) troca sem esta pergunta: ela já confirmou o host novo.
function switchPrompt(url) {
  const o = originOf(url); if (!o) return null;
  const official = o === OFFICIAL;
  return {
    origin: o, official, buttons: ['Cancelar', official ? 'Trocar para o oficial' : `Trocar para ${o}`],
    message: official ? `Trocar para o servidor oficial (${o})?` : `Trocar para ${o}?`,
    detail: (official ? 'Este é o servidor oficial do Resenha.' : `É um servidor de terceiros, não o oficial (${OFFICIAL}). Confira o endereço letra por letra antes de entrar com a sua conta: um endereço parecido pode ser um servidor falso.`)
      + ' O pedido veio da página do servidor aberto agora. Se você não pediu esta troca, clique em Cancelar: nada muda.',
  };
}

module.exports = { OFFICIAL, OLD_TUNNEL, MAX_RECENT, originOf, hostOf, kind, migratable, confirmed, decide, decideRequest, readOldScript, carrySession, checkInput, recentList, addRecent, removeRecent, switchPrompt };
