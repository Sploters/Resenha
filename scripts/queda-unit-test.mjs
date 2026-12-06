// Servidor salvo fora do ar (desktop/queda.js) e atualização direto pelo GitHub sem a API (desktop/ghupdate.js), sem
// Electron e sem rede: o que conta como "o servidor respondeu", as tentativas antes de declarar queda, o texto de cada
// caso (sem culpar o servidor sem prova de internet), a trava de recargas e o caminho do download direto (403 da API).
// Rodar: node scripts/queda-unit-test.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const q = require('../desktop/queda.js'), gh = require('../desktop/ghupdate.js');

let fails = 0;
const ok = (c, m, x) => { if (c) console.log('  ok  ', m); else { fails++; console.log('  FAIL', m, x === undefined ? '' : JSON.stringify(x)); } };

console.log('o que conta como o servidor do Resenha respondendo (/api/server-info)');
const CF = '<!DOCTYPE html><html><head><title>nathan-lane.trycloudflare.com | 1016: Origin DNS error</title></head><body>Error 1016</body></html>';
ok(q.isResenhaInfo(200, JSON.stringify({ name: 'Resenha', public_url: 'https://resenha.io' })), '200 com o JSON do Resenha: sim');
ok(!q.isResenhaInfo(530, CF), 'erro 1016 da Cloudflare (530, HTML): não');
ok(!q.isResenhaInfo(200, CF), 'página de erro que chega com 200 (HTML): não');
ok(!q.isResenhaInfo(502, JSON.stringify({ name: 'x' })), '502 mesmo com JSON: não');
ok(!q.isResenhaInfo(200, '{"ok":true}') && !q.isResenhaInfo(200, '{"name":""}') && !q.isResenhaInfo(200, '["name"]') && !q.isResenhaInfo(200, 'null'), 'JSON sem "name" (outro serviço), vazio, lista ou null: não');
ok(!q.isResenhaInfo(200, '') && !q.isResenhaInfo(0, ''), 'resposta vazia ou sem resposta: não');

console.log('quando conferir a página principal');
ok(q.needsCheck({ failed: true }), 'não carregou (DNS, tempo esgotado, sem rede): confere');
ok(q.needsCheck({ status: 530 }) && q.needsCheck({ status: 502 }) && q.needsCheck({ status: 404 }), 'erro HTTP (530, 502, 404): confere');
ok(q.needsCheck({ status: 200, isApp: false }), '200 mas não é o app: confere');
ok(!q.needsCheck({ status: 200, isApp: true }) && !q.needsCheck({ isApp: true }), 'é o app: não mexe');

console.log('tentativas antes de declarar queda (relógio falso)');
const waits = [];
const sleep = async (ms) => { waits.push(ms); };
let n = 0;
let r = await q.checkHealth(async () => ++n >= 3, { sleep });
ok(r.up === true && r.tries === 3 && n === 3, 'falhou 2 vezes e voltou na 3ª: o servidor está no ar (tropeço)', r);
n = 0; waits.length = 0;
r = await q.checkHealth(async () => { n++; return false; }, { sleep });
ok(r.up === false && r.tries === q.TRIES.length && n === q.TRIES.length, `não respondeu nenhuma das ${q.TRIES.length} vezes: fora do ar`, r);
ok(waits.reduce((a, b) => a + b, 0) >= 8000 && waits.length === q.TRIES.length - 1, 'espera ~8 s ao todo antes de concluir (a 1ª é na hora)', waits);
n = 0;
r = await q.checkHealth(async () => { n++; throw new Error('rede'); }, { sleep });
ok(r.up === false && n === q.TRIES.length, 'erro na conferência conta como "não respondeu" (não derruba)');
let stopAt = 2; n = 0;
r = await q.checkHealth(async () => { n++; return false; }, { sleep, stop: () => n >= stopAt });
ok(r.up === null && n === 2, 'a pessoa trocou de servidor no meio: para sem concluir', r);
r = await q.checkHealth(async () => true, { sleep });
ok(r.up === true && r.tries === 1, 'servidor bom: 1 tentativa só');

console.log('texto da tela (sem culpar o servidor sem prova de internet)');
const T = 'https://nathan-lane-motorola-calculated.trycloudflare.com';
let v = q.outageView({ server: T, officialUp: true, online: true });
ok(v.kind === 'down' && v.goOfficial && /saiu do ar/.test(v.title) && v.title.includes('nathan-lane-motorola-calculated.trycloudflare.com'), 'internet ok (o resenha.io respondeu) e o servidor não: "saiu do ar" e oferece o resenha.io', v);
ok(/login/.test(v.text), 'avisa que a conta de um servidor não vale no outro');
v = q.outageView({ server: T, officialUp: false, online: false });
ok(v.kind === 'offline' && !v.goOfficial && !/saiu do ar/.test(v.title + v.text) && /internet/i.test(v.title), 'sem rede: "Sem conexão com a internet", sem culpar o servidor', v);
v = q.outageView({ server: T, officialUp: false, online: true });
ok(v.kind === 'unknown' && !v.goOfficial && !/saiu do ar/.test(v.title + v.text) && /internet/.test(v.text), 'nem o servidor nem o resenha.io responderam: pode ser a internet, sem culpar o servidor', v);
v = q.outageView({ server: 'https://resenha.io', officialUp: false, online: true });
ok(v.kind === 'official' && !v.goOfficial && /resenha\.io/.test(v.title), 'o salvo é o próprio resenha.io: não oferece "Ir para resenha.io"', v);
v = q.outageView({ server: 'https://resenha.io', officialUp: true, online: true });
ok(v.kind === 'official' && !v.goOfficial, 'resenha.io salvo (mesmo com outra resposta): nunca oferece ele mesmo');
v = q.outageView({ server: T, serverUp: true, pageBroken: true });
ok(v.kind === 'broken' && !v.goOfficial, 'servidor responde mas a página falha de novo: "a página não abriu", sem empurrar para outro servidor', v);
ok(q.outageView({ server: T, serverUp: true }).kind === 'up', 'servidor respondeu: nada a mostrar');
v = q.outageView({ server: 'https://xn--rsenha-bva.com', officialUp: true });
ok(v.title.includes('xn--rsenha-bva.com'), 'domínio com acento aparece em punycode (o que está salvo de fato)', v.title);

console.log('trava de recargas (servidor responde, página falha de novo)');
let now = 0; const g = q.reloadGuard({ max: 2, windowMs: 60e3, now: () => now });
ok(g.take() && g.take() && !g.take(), '2 recargas por minuto; a 3ª não (a tela fica, sem recarregar sem fim)');
now += 61e3; ok(g.take(), 'passou 1 min: pode recarregar de novo');
g.take(); g.reset(); ok(g.take() && g.take(), 'abriu o app ou a pessoa pediu "Tentar de novo": zera');

console.log('atualização pelo GitHub sem a API (download direto)');
const REPO = 'Sploters/Resenha';
ok(gh.tagFromLocation('https://github.com/Sploters/Resenha/releases/tag/v1.0.64', REPO) === '1.0.64', 'versão tirada do redirecionamento de releases/latest');
ok(gh.tagFromLocation('/Sploters/Resenha/releases/tag/v1.0.64', REPO) === '1.0.64', 'redirecionamento relativo');
for (const [loc, why] of [
  ['https://github.com/Outro/Repo/releases/tag/v9.9.9', 'outro repositório'], ['http://github.com/Sploters/Resenha/releases/tag/v1.0.64', 'http'],
  ['https://evil.com/Sploters/Resenha/releases/tag/v1.0.64', 'outro site'], ['https://github.com/Sploters/Resenha/releases/tag/v1.0.64-beta', 'versão fora do formato'],
  ['https://github.com/Sploters/Resenha/releases/tag/v1.0.64/../../x', 'caminho a mais'], ['https://github.com/Sploters/Resenha/releases', 'sem tag (nenhuma release)'],
  ['https://github.com/Sploters/Resenha/releases/tag/v1.0.64?x=1', 'com parâmetro'], [null, 'sem redirecionamento']]) ok(gh.tagFromLocation(loc, REPO) === null, `recusa: ${why}`);
const d = gh.directAsset(REPO, '1.0.64');
ok(d.url === 'https://github.com/Sploters/Resenha/releases/download/v1.0.64/Resenha-Setup-1.0.64.exe' && d.sigUrl === d.url + '.sig' && d.name === 'Resenha-Setup-1.0.64.exe', 'instalador e assinatura em releases/download/v<versão>/', d);
ok(gh.directAsset(REPO, '../1') === null, 'versão estranha: nada');

const logs = [], log = (...a) => logs.push(a.join(' '));
const API_OK = { tag_name: 'v1.0.64', assets: [{ name: 'Resenha-Setup-1.0.64.exe', browser_download_url: 'https://github.com/a.exe' }, { name: 'Resenha-Setup-1.0.64.exe.sig', browser_download_url: 'https://github.com/a.sig' }] };
let calls = [];
let f = await gh.findGithubUpdate({ repo: REPO, getJson: async (u) => (calls.push(u), API_OK), getLocation: async (u) => (calls.push(u), null), log });
ok(f?.version === '1.0.64' && f.via === 'API do GitHub' && f.sigUrl === 'https://github.com/a.sig' && calls.length === 1, 'API respondeu: usa a API (como antes) e nem abre a página', f);
calls = [];
f = await gh.findGithubUpdate({ repo: REPO, getJson: async (u) => (calls.push(u), null), getLocation: async (u) => (calls.push(u), 'https://github.com/Sploters/Resenha/releases/tag/v1.0.64'), log });
ok(f?.version === '1.0.64' && f.via === 'download direto' && f.url.endsWith('/releases/download/v1.0.64/Resenha-Setup-1.0.64.exe') && f.sigUrl.endsWith('.exe.sig'), 'API sem resposta (403 do limite): acha pela página e baixa direto, com a assinatura', f);
ok(calls[1] === 'https://github.com/Sploters/Resenha/releases/latest', 'a página consultada é a de releases (sem o limite da API)', calls);
ok(logs.some((l) => /página de releases/.test(l)), 'registra que usou o caminho direto', logs);
f = await gh.findGithubUpdate({ repo: REPO, getJson: async () => null, getLocation: async () => null, log });
ok(f === null && logs.some((l) => /sem resposta útil/.test(l)), 'API e página sem resposta: nenhuma atualização, e fica registrado');
f = await gh.findGithubUpdate({ repo: REPO, getJson: async () => ({ tag_name: 'v1.0.64', assets: [] }), getLocation: async () => 'https://github.com/Sploters/Resenha/releases/tag/v1.0.64', log });
ok(f?.via === 'download direto', 'API respondeu sem o instalador (release ainda subindo): tenta o caminho direto');
f = await gh.findGithubUpdate({ repo: REPO, getJson: async () => ({ message: 'API rate limit exceeded' }), getLocation: async () => 'https://evil.com/x/releases/tag/v9.9.9', log });
ok(f === null, 'redirecionamento para fora do repositório: recusado');
// Linux: o AppImage (o instalador do Windows nunca serve)
const LX = { tag_name: 'v1.0.65', assets: [...API_OK.assets, { name: 'Resenha-1.0.65-x86_64.AppImage', browser_download_url: 'https://github.com/a.AppImage' }, { name: 'Resenha-1.0.65-x86_64.AppImage.sig', browser_download_url: 'https://github.com/a.AppImage.sig' }] };
f = await gh.findGithubUpdate({ repo: REPO, getJson: async () => LX, getLocation: async () => null, log, kind: 'appimage' });
ok(f?.name === 'Resenha-1.0.65-x86_64.AppImage' && f.sigUrl === 'https://github.com/a.AppImage.sig' && f.version === '1.0.65', 'Linux: acha o AppImage e a assinatura dele', f);
f = await gh.findGithubUpdate({ repo: REPO, getJson: async () => API_OK, getLocation: async () => 'https://github.com/Sploters/Resenha/releases/tag/v1.0.64', log, kind: 'appimage' });
ok(f === null, 'Linux: release só com o instalador do Windows (o AppImage ainda subindo): nada, procura de novo depois', f);
f = await gh.findGithubUpdate({ repo: REPO, getJson: async () => null, getLocation: async () => 'https://github.com/Sploters/Resenha/releases/tag/v1.0.65', log, kind: 'appimage' });
ok(f?.url.endsWith('/releases/download/v1.0.65/Resenha-1.0.65-x86_64.AppImage') && f.sigUrl.endsWith('.AppImage.sig'), 'Linux, API sem resposta: AppImage direto pela página de releases', f);
ok(gh.appImageName('1.2.3') === 'Resenha-1.2.3-x86_64.AppImage', 'nome do AppImage');

console.log(fails ? `\n${fails} FALHA(S)` : '\nqueda-unit-test: tudo ok');
process.exit(fails ? 1 : 0);
