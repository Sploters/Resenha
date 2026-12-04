// Servidor salvo fora do ar (desktop/main.js + desktop/queda.html). Decide pelo que o servidor do Resenha responde DE
// FATO, não só pelo status HTTP: o túnel morto da Cloudflare (erro 1016/530/502) chega como uma página carregada, às
// vezes até com 200, e antes aparecia na janela como se fosse o site.
// - Saudável = /api/server-info responde 200 com o JSON do Resenha (tem "name"). Qualquer outra coisa não é o servidor.
// - Antes de declarar queda, tenta de novo algumas vezes (TRIES, ~8 s): um tropeço de um servidor saudável (reinício de
//   ~2 s na atualização, um 502 passageiro do túnel) não vira "saiu do ar".
// - Uma página do Resenha já aberta nunca é trocada pela tela de queda (quem está numa chamada não sai por um tropeço):
//   main.js só usa isto quando a página principal falhou, voltou com erro HTTP ou carregou algo que não é o app.
// - Só culpa o servidor com prova de que a internet funciona (o resenha.io respondeu). Sem isso: "sem internet" ou
//   "não foi possível falar com…", sem dizer que o servidor caiu.
// - Nada troca de servidor sozinho: a tela só oferece "Ir para resenha.io", "Outro host" e "Tentar de novo".
const { OFFICIAL, originOf, hostOf } = require('./servidor.js');

// esperas antes de cada tentativa (a 1ª é na hora): 4 tentativas em ~8,5 s, mais o tempo de cada pedido
const TRIES = [0, 1500, 3000, 4000];

// resposta de /api/server-info: é o servidor do Resenha?
function isResenhaInfo(status, body) {
  if (status !== 200) return false;
  try { const j = JSON.parse(String(body)); return !!j && typeof j === 'object' && !Array.isArray(j) && typeof j.name === 'string' && j.name.trim() !== ''; } catch { return false; }
}

// a página principal precisa de conferência? failed: não carregou (DNS, timeout, sem rede); status: código HTTP da
// página; isApp: a página carregada é o app do Resenha
function needsCheck({ failed = false, status = 0, isApp = null } = {}) {
  if (failed) return true;
  if (status >= 400) return true;
  return isApp === false;
}

// tenta até achar o servidor. check(): Promise<boolean>. stop(): a pessoa já trocou de servidor/fechou (para no meio)
// { up: true|false|null (parou), tries }
async function checkHealth(check, { waits = TRIES, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), stop = () => false } = {}) {
  for (let i = 0; i < waits.length; i++) {
    if (waits[i]) await sleep(waits[i]);
    if (stop()) return { up: null, tries: i };
    let ok = false; try { ok = !!(await check()); } catch { ok = false; }
    if (ok) return { up: true, tries: i + 1 };
  }
  return { up: false, tries: waits.length };
}

// o que a tela mostra. server: o salvo; serverUp: ele respondeu; officialUp: o resenha.io respondeu (prova de internet);
// online: o sistema diz que há rede (Electron net.isOnline)
// pageBroken: o servidor respondeu, mas a página principal falhou de novo depois das recargas (reloadGuard)
function outageView({ server, serverUp = false, officialUp = false, online = true, pageBroken = false, official = OFFICIAL } = {}) {
  const host = hostOf(server) || String(server || ''), isOfficial = originOf(server) === official, offHost = hostOf(official);
  if (serverUp && pageBroken) {
    return { kind: 'broken', title: `A página de ${host} não abriu`, goOfficial: false,
      text: 'O servidor está respondendo, mas a página dele falhou ao carregar. Tente de novo em instantes ou use outro host.' };
  }
  if (serverUp) return { kind: 'up', title: '', text: '', goOfficial: false };
  if (!online) {
    return { kind: 'offline', title: 'Sem conexão com a internet', goOfficial: false,
      text: 'O computador não está conectado a nenhuma rede. Confira o Wi-Fi ou o cabo; o Resenha tenta de novo quando você pedir.' };
  }
  if (isOfficial) {
    return { kind: 'official', title: `Não foi possível falar com ${offHost}`, goOfficial: false,
      text: 'O servidor oficial não respondeu agora. Confira a sua internet (e a VPN, se usar uma) e tente de novo em instantes.' };
  }
  if (!officialUp) {
    return { kind: 'unknown', title: `Não foi possível falar com ${host}`, goOfficial: false,
      text: `Nem ${host} nem o servidor oficial (${offHost}) responderam. Pode ser a sua internet: confira o Wi-Fi, o cabo ou a VPN e tente de novo.` };
  }
  return { kind: 'down', title: `O servidor ${host} saiu do ar`, goOfficial: true,
    text: `Ele não está respondendo, e a sua internet está funcionando. Se ele não voltar, use o servidor oficial (${offHost}) ou outro host. Cada servidor tem o seu próprio login: a sua conta de um não vale nos outros.` };
}

// trava de recarga: o server-info responde, mas a página principal falha de novo e de novo (ex.: só a página quebrada).
// Até `max` recargas por `windowMs`; depois disso a tela fica (com "Tentar de novo") em vez de recarregar sem fim
function reloadGuard({ max = 2, windowMs = 60e3, now = () => Date.now() } = {}) {
  let at = [];
  return {
    take() { const t = now(); at = at.filter((x) => t - x < windowMs); if (at.length >= max) return false; at.push(t); return true; },
    reset() { at = []; },
  };
}

module.exports = { TRIES, isResenhaInfo, needsCheck, checkHealth, outageView, reloadGuard };
