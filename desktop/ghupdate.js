// Atualização direto pelo GitHub (desktop/main.js, doCheckUpdate), quando o servidor salvo não oferece.
// 1º a API (api.github.com/.../releases/latest). Sem login, a API aceita 60 consultas por hora por IP: atrás de um IP
// compartilhado (CGNAT, comum no Brasil) ela responde 403 e, antes, o app achava que "não havia versão nova", sem registro.
// 2º, se a API falhar: a página github.com/<repo>/releases/latest, que não tem esse limite, redireciona para
// .../releases/tag/v<versão>; o instalador e a assinatura saem de .../releases/download/v<versão>/<arquivo>.
// A assinatura continua obrigatória e é conferida do mesmo jeito (desktop/updatekey.js): o caminho só muda de onde vem.
const VERSION = /^\d+\.\d+\.\d+$/;
const setupName = (v) => `Resenha-Setup-${v}.exe`;

// endereço para onde github.com/<repo>/releases/latest redirecionou -> versão (só a tag deste repositório, por HTTPS)
function tagFromLocation(loc, repo) {
  let u; try { u = new URL(String(loc || ''), 'https://github.com'); } catch { return null; }
  if (u.protocol !== 'https:' || u.hostname !== 'github.com' || u.search || u.hash) return null;
  const m = u.pathname.match(/^\/([^/]+\/[^/]+)\/releases\/tag\/v?([^/]+)$/);
  if (!m || m[1].toLowerCase() !== String(repo).toLowerCase()) return null;
  let v; try { v = decodeURIComponent(m[2]); } catch { return null; }
  return VERSION.test(v) ? v : null;
}

// instalador e assinatura de uma versão, direto (sem a API)
function directAsset(repo, version) {
  if (!VERSION.test(String(version))) return null;
  const base = `https://github.com/${repo}/releases/download/v${version}/`, name = setupName(version);
  return { version: String(version), url: base + name, name, sigUrl: base + name + '.sig', via: 'download direto' };
}

// procura a versão mais nova no GitHub. getJson(url) -> objeto | null (com o status em getJson.last, se houver);
// getLocation(url) -> o cabeçalho Location (sem seguir) | null. log(...) registra o que aconteceu.
// Devolve { version, url, name, sigUrl, via } ou null
async function findGithubUpdate({ repo, getJson, getLocation, log = () => { } }) {
  const api = `https://api.github.com/repos/${repo}/releases/latest`;
  const rel = await getJson(api);
  const asset = rel?.assets?.find?.((a) => /^Resenha-Setup-.*\.exe$/i.test(a.name)), sig = asset && rel.assets.find((a) => a.name === asset.name + '.sig');
  if (rel?.tag_name && asset) return { version: String(rel.tag_name).replace(/^v/i, ''), url: asset.browser_download_url, name: asset.name, sigUrl: sig?.browser_download_url || null, via: 'API do GitHub' };
  // a API não respondeu (403 do limite, outro erro, sem rede): página de releases, sem limite
  const loc = await getLocation(`https://github.com/${repo}/releases/latest`);
  const version = tagFromLocation(loc, repo);
  if (!version) { log('atualização: GitHub sem resposta útil (API e página de releases)', loc ? 'redirecionou para ' + String(loc).slice(0, 120) : ''); return null; }
  log('atualização: API do GitHub sem resposta; versão', version, 'achada pela página de releases (download direto)');
  return directAsset(repo, version);
}

module.exports = { tagFromLocation, directAsset, findGithubUpdate, setupName };
