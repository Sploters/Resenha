// Servidor padrão https://resenha.io para todo mundo: tela de escolha do app (desktop/connect.html), migração do endereço
// salvo (desktop/servidor.js e main.js) sem mandar sessão a quem não confirmou ser o servidor oficial, passagem de sessão
// do endereço antigo para o oficial (server/handoff.js e public/official.js), convites com o endereço oficial e o
// PUBLIC_URL no deploy (deploy/servidor.sh, com docker falso). Sem Electron, navegador, rede nem Docker.
// Uso: node scripts/servidor-padrao-unit-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(ROOT, f));

// ---------- desktop/servidor.js: tipo do endereço, decisão da migração, leitura do endereço antigo, "Outro host" ----------
if (!exists('desktop/servidor.js')) { ok(false, 'desktop/servidor.js existe'); } else {
  const srv = require('../desktop/servidor.js');
  ok(srv.OFFICIAL === 'https://resenha.io', 'servidor oficial: https://resenha.io');
  ok(srv.kind('https://resenha.io') === 'official' && srv.kind('https://resenha.io/') === 'official', 'resenha.io é o oficial');
  ok(srv.kind('https://traditional-leaf-liberal-prerequisite.trycloudflare.com') === 'tunnel', 'trycloudflare = túnel provisório');
  ok(['https://100.64.1.2:3443', 'http://192.168.0.10:3000', 'https://meu.exemplo.com', 'https://outro.tailnet.ts.net:3443'].every((u) => srv.kind(u) === 'other'), 'IP privado, Tailscale e domínio próprio: outro host');
  ok(srv.kind('') === 'none' && srv.kind('lixo') === 'none' && srv.kind('ftp://x.com') === 'none', 'nada salvo ou inválido: none');
  ok(srv.kind('https://resenha.io.trycloudflare.com.evil.com') === 'other' && srv.kind('https://evil-trycloudflare.com') === 'other', 'nome parecido com trycloudflare não conta como túnel');
  // (100.64.0.1 é só o exemplo da mensagem de erro: o primeiro endereço da faixa da VPN)
  ok(!/\b100\.(?!64\.0\.1\b)\d+\.\d+\.\d+\b|ts\.net/.test(read('desktop/servidor.js').replace(/^\s*\/\/.*$/gm, '')), 'nenhum endereço do servidor escrito no código (regra do projeto)');

  const T = 'https://abc-def.trycloudflare.com';
  const mig = (old, officialUp = true, keep = '') => srv.decide(T, { old, officialUp, keep });
  let d = mig({ reachable: true, publicUrl: 'https://resenha.io' });
  ok(d.action === 'migrate' && d.session === true, 'túnel que responde e se declara o resenha.io: migra levando a sessão', d);
  d = mig({ reachable: true, publicUrl: 'https://resenha.io/' });
  ok(d.action === 'migrate' && d.session === true, 'public_url com barra no fim também vale', d);
  d = mig({ reachable: false });
  ok(d.action === 'migrate' && d.session === false, 'túnel morto e oficial no ar: migra SEM a sessão (entra de novo)', d);
  d = mig({ reachable: true, publicUrl: null });
  ok(d.action === 'stay' && d.session === false, 'túnel que responde sem endereço oficial (servidor de outra pessoa): fica, nada é enviado', d);
  d = mig({ reachable: true, publicUrl: 'https://outro-servidor.com' });
  ok(d.action === 'stay' && d.session === false, 'túnel de outro servidor com endereço oficial próprio: fica, nada é enviado', d);
  d = mig({ reachable: true, publicUrl: 'https://resenha.io.evil.com' });
  ok(d.action === 'stay' && d.session === false, 'endereço oficial parecido (resenha.io.evil.com): não confirma', d);
  d = mig({ reachable: false }, false);
  ok(d.action === 'stay', 'sem internet (nem o oficial responde): fica e tenta na próxima abertura', d);
  d = mig({ reachable: true, publicUrl: 'https://resenha.io' }, true, T);
  ok(d.action === 'stay', 'túnel que a pessoa escolheu manter na tela de escolha: fica', d);
  for (const u of ['https://100.64.1.2:3443', 'https://resenha.io', '']) ok(srv.decide(u, { old: { reachable: true, publicUrl: 'https://resenha.io' }, officialUp: true }).action === 'stay', `na abertura, só túnel provisório migra (${u || 'vazio'})`);

  const req = (o) => srv.decideRequest('https://100.64.1.2:3443', { officialUp: true, ...o });
  d = req({ auto: true, old: { reachable: true, publicUrl: 'https://resenha.io' } });
  ok(d.action === 'migrate' && d.session, 'página pediu sozinha e o endereço confirmou: migra com a sessão', d);
  d = req({ auto: true, old: { reachable: true, publicUrl: null } });
  ok(d.action === 'stay' && d.why === 'unconfirmed', 'página pediu sozinha sem confirmação: fica (nunca troca sozinho sem confirmar)', d);
  d = req({ auto: true, keep: 'https://100.64.1.2:3443', old: { reachable: true, publicUrl: 'https://resenha.io' } });
  ok(d.action === 'stay' && d.why === 'keep', 'escolhido à mão: a página não troca sozinha', d);
  d = req({ auto: false, keep: 'https://100.64.1.2:3443', old: { reachable: true, publicUrl: null } });
  ok(d.action === 'migrate' && d.session === false, 'clique em "Ir para": troca, mas sem confirmação não leva a sessão', d);
  d = req({ auto: false, officialUp: false, old: { reachable: true, publicUrl: 'https://resenha.io' } });
  ok(d.action === 'stay' && d.why === 'offline', 'oficial fora do ar: não troca (o endereço atual segue funcionando)', d);
  // a confirmação só vale por HTTPS: por http, qualquer um no caminho poderia responder "sou o oficial"
  const claims = { reachable: true, publicUrl: 'https://resenha.io' };
  d = srv.decideRequest('http://192.168.0.10:3000', { officialUp: true, auto: true, old: claims });
  ok(d.action === 'stay' && d.session === false, 'endereço http que se declara oficial: a página não troca sozinha', d);
  d = srv.decideRequest('http://192.168.0.10:3000', { officialUp: true, auto: false, old: claims });
  ok(d.action === 'migrate' && d.session === false, 'endereço http + clique em "Ir para": troca, mas a sessão NÃO vai (entra de novo)', d);
  d = srv.decide('http://abc.trycloudflare.com', { officialUp: true, old: claims });
  ok(d.session === false, 'túnel por http que se declara oficial: a sessão não vai', d);
  ok(srv.decideRequest('https://100.64.1.2:3443', { officialUp: true, auto: true, old: claims }).session === true, 'endereço HTTPS (certificado conferido pelo app) que se declara oficial: a sessão vai');

  // o script roda na página do endereço antigo (/api/server-info): só lê o armazenamento se o servidor se declarar oficial
  const runOld = (body, store) => {
    const ls = { ...store }; const keys = Object.keys(ls);
    const ctx = { location: { origin: 'https://x.trycloudflare.com' }, document: { querySelector: () => ({ textContent: body }), body: { textContent: body } },
      localStorage: { get length() { return keys.length; }, key: (i) => keys[i], getItem: (k) => ls[k] ?? null } };
    return vm.runInNewContext(srv.readOldScript(), ctx);
  };
  let r = runOld(JSON.stringify({ name: 'Resenha', public_url: 'https://resenha.io' }), { lc_token: 'SEGREDO', volume: '80' });
  ok(r.name === 'Resenha' && r.publicUrl === 'https://resenha.io' && r.store?.lc_token === 'SEGREDO' && r.store.volume === '80', 'endereço antigo do oficial: lê a sessão e as preferências', r);
  r = runOld(JSON.stringify({ name: 'Resenha', public_url: null }), { lc_token: 'SEGREDO' });
  ok(r.name === 'Resenha' && r.store === null, 'servidor sem endereço oficial: a sessão nem é lida', r);
  r = runOld(JSON.stringify({ name: 'Resenha', public_url: 'https://outro.com' }), { lc_token: 'SEGREDO' });
  ok(r.store === null, 'servidor de outra pessoa: a sessão nem é lida', r);
  r = runOld('<html>erro</html>', { lc_token: 'SEGREDO' });
  ok(r.name === null && r.store === null, 'página que não é do Resenha: nada', r);

  const good = (i, v) => { const c = srv.checkInput(i); ok(c.ok && c.value === v, `outro host "${i}" → ${v}`, c); };
  const badIn = (i, re) => { const c = srv.checkInput(i); ok(!c.ok && re.test(c.error), `outro host "${i}" recusado com explicação`, c); };
  good('meu-servidor.com', 'meu-servidor.com'); good('  100.64.0.1:3443/ ', '100.64.0.1:3443'); good('https://Meu.Exemplo.com:3443/convite/abc', 'https://meu.exemplo.com:3443');
  good('umbrel', 'umbrel'); good('http://[::1]:3000', 'http://[::1]:3000');
  badIn('', /Digite o endereço/); badIn('   ', /Digite o endereço/); badIn('meu servidor', /espaços/); badIn('ftp://x.com', /https:\/\//);
  badIn('https://user:senha@x.com', /usuário e a senha/); badIn('-x.com', /inválido/); badIn('a..b', /inválido/); badIn('x_y.com', /inválido/); badIn('https://', /inválido/);
}

// ---------- desktop/connect.html: tela de escolha (roda o script da página com um DOM falso) ----------
{
  const html = read('desktop/connect.html'), script = (html.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || '';
  const srv = exists('desktop/servidor.js') ? require('../desktop/servidor.js') : null;
  const page = (query, found) => {
    const els = {}, calls = { test: [], save: [] }; let focused = null;
    for (const id of [...html.matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1])) {
      els[id] = { id, textContent: '', value: '', className: '', disabled: false, hidden: /\bhidden\b/.test(html.match(new RegExp(`<[^>]*id="${id}"[^>]*>`))?.[0] || ''), on: {},
        addEventListener(t, f) { this.on[t] = f; }, focus() { focused = this.id; } };
    }
    const lcDesktop = {
      testServer: async (input) => { calls.test.push(input); if (srv) { const c = srv.checkInput(input); if (!c.ok) return { error: c.error }; } return found(input); },
      saveServer: async (url) => { calls.save.push(url); return true; },
    };
    vm.runInNewContext(script, { document: { getElementById: (id) => els[id] || null }, location: { search: '?' + new URLSearchParams(query) }, URLSearchParams, lcDesktop, console });
    return { els, calls, focused: () => focused };
  };
  const up = (u) => ({ url: /^https?:\/\//.test(u) ? u.replace(/\/+$/, '') : 'https://' + u, name: 'Resenha' });
  let p = page({ current: '', official: 'https://resenha.io' }, up);
  ok(p.els.official && /Servidor oficial \(resenha\.io\)/.test(p.els.official.textContent), 'primeira abertura: botão "Servidor oficial (resenha.io)"', p.els.official?.textContent);
  ok(p.focused() === 'official', 'primeira abertura: o servidor oficial já vem selecionado (Enter conecta)');
  ok(p.els.addr && /outro host/i.test(html) && p.els.prev?.hidden === true, 'campo "Outro host"; sem endereço anterior, sem o botão de voltar');
  await p.els.official?.on.click?.();
  ok(p.calls.test.join() === 'https://resenha.io' && p.calls.save.join() === 'https://resenha.io', 'um clique no oficial: testa e salva https://resenha.io', p.calls);
  p = page({ official: 'https://resenha.io' }, () => null);
  await p.els.official?.on.click?.();
  ok(p.calls.save.length === 0 && /servidor oficial \(resenha\.io\) não respondeu/i.test(p.els.msg?.textContent) && /err/.test(p.els.msg?.className) && !p.els.official.disabled, 'oficial fora do ar: erro claro, nada salvo, botões liberados', p.els.msg?.textContent);
  p = page({ official: 'https://resenha.io' }, up);
  p.els.addr.value = ''; await p.els.go?.on.click?.();
  ok(p.calls.save.length === 0 && /Digite o endereço/.test(p.els.msg?.textContent) && /err/.test(p.els.msg?.className), 'outro host vazio: erro claro', p.els.msg?.textContent);
  p.els.addr.value = 'ftp://x.com'; await p.els.go?.on.click?.();
  ok(p.calls.save.length === 0 && /https:\/\//.test(p.els.msg?.textContent), 'outro host inválido: erro claro', p.els.msg?.textContent);
  p.els.addr.value = 'meu.exemplo.com'; p.els.addr?.on.keydown?.({ key: 'Enter' }); await new Promise((r) => setTimeout(r, 20));
  ok(p.calls.save.join() === 'https://meu.exemplo.com', 'outro host válido (Enter): procura e salva o endereço encontrado', p.calls);
  p = page({ official: 'https://resenha.io' }, () => null);
  p.els.addr.value = 'meu.exemplo.com'; await p.els.go?.on.click?.();
  ok(p.calls.save.length === 0 && /Nenhum servidor Resenha encontrado/.test(p.els.msg?.textContent), 'outro host sem servidor: erro claro', p.els.msg?.textContent);
  p = page({ current: 'https://resenha.io', official: 'https://resenha.io', previous: 'https://x.trycloudflare.com' }, up);
  ok(p.els.prev?.hidden === false && /x\.trycloudflare\.com/.test(p.els.prev.textContent) && p.els.addr.value === '', 'trocar servidor depois da migração: botão para usar o endereço anterior', p.els.prev);
  p.els.prev?.on.click?.(); ok(p.els.addr.value === 'https://x.trycloudflare.com', 'o botão preenche o outro host com o endereço anterior');
  p = page({ current: 'https://100.64.1.2:3443', official: 'https://resenha.io' }, up);
  ok(p.els.addr.value === 'https://100.64.1.2:3443' && p.focused() === 'addr', 'trocar servidor com outro host salvo: o campo vem preenchido');
}

// ---------- desktop/main.js e preload.js: ligações (sem Electron, pelo código) ----------
{
  const main = read('desktop/main.js'), pre = read('desktop/preload.js'), pkg = JSON.parse(read('desktop/package.json'));
  ok(pkg.build.files.includes('servidor.js'), 'desktop/servidor.js vai no app (build.files)');
  ok(/srv\.checkInput\(input\)/.test(main) && /if \(!c\.ok\) return \{ error: c\.error \}/.test(main), 'test-server confere o "Outro host" antes de procurar');
  ok(/if \(srv\.migratable\(cfg\.server\)\) migrateOld\(\)[^\n]*\.finally\(loadServer\)/.test(main), 'abertura: decide a migração antes de carregar o servidor');
  ok(/srv\.decideRequest\(/.test(main) && /readOld\(srv\.originOf\(from\)\)/.test(main), 'pedido da página: o app relê o endereço e decide (não confia na página)');
  ok(/ipcMain\.on\('take-store'[\s\S]{0,200}e\.sender === liveWin\(\)\?\.webContents && origin === p\.origin\) \{ pendingStore = null;/.test(main), 'sessão trazida: só para a janela principal, só na origem do oficial e uma vez');
  ok(/pendingStore = store && Object\.keys\(store\)\.length \? \{ origin: srv\.OFFICIAL, store \}/.test(main), 'sessão trazida: só vai para o resenha.io');
  ok(/sendSync\('take-store', location\.origin\)/.test(pre) && /localStorage\.getItem\(k\) === null\) localStorage\.setItem\(k, v\)/.test(pre), 'preload grava só o que ainda não existe no oficial');
  ok(/useOfficial: \(o\) => ipcRenderer\.invoke\('use-official'/.test(pre), 'a página tem lcDesktop.useOfficial');
  ok(/cfg\.keepServer = srv\.originOf\(url\)/.test(main), 'outro host escolhido à mão fica guardado como escolha (não migra sozinho)');
}

// ---------- server/handoff.js: passagem de sessão com código de uso único ----------
if (!exists('server/handoff.js')) { ok(false, 'server/handoff.js existe'); } else {
  const { createHandoff, mountHandoff } = await import(pathToFileURL(path.join(ROOT, 'server/handoff.js')).href);
  let now = 1e12; const sessions = [];
  const routes = [], app = { use: (p, f) => routes.push({ use: true, p, fns: [f] }), post: (p, ...fns) => routes.push({ p, fns }) };
  const bad = (res, error, code = 400) => res.status(code).json({ error });
  const auth = (req, res, next) => (req.headers.authorization === 'Bearer T1' ? ((req.uid = 'u1'), next()) : bad(res, 'Não autenticado', 401));
  mountHandoff(app, { auth, wrap: (f) => f, bad, ipLimited: () => false, clean: (s) => String(s || '').slice(0, 200), createSession: (uid, agent) => { sessions.push({ uid, agent }); return 'nova-' + uid + '-' + sessions.length; }, handoff: createHandoff({ now: () => now }) });
  const call = async (p, { body, token } = {}) => {
    const req = { path: p, body, headers: { 'user-agent': 'Teste', ...(token ? { authorization: 'Bearer ' + token } : {}) } };
    const res = { code: 200, headers: {}, body: null, set(k, v) { this.headers[k] = v; return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    const chain = routes.filter((r) => (r.use ? p.startsWith(r.p) : r.p === p)).flatMap((r) => r.fns);
    const run = async (i) => { if (i < chain.length) await chain[i](req, res, () => run(i + 1)); };
    await run(0); return res;
  };
  let r = await call('/api/session-handoff');
  ok(r.code === 401 && sessions.length === 0, 'sem estar logado: não gera código', r);
  r = await call('/api/session-handoff', { token: 'T1' });
  const code = r.body?.code;
  ok(r.code === 200 && /^[\w-]{32}$/.test(code || '') && r.headers['Cache-Control'] === 'no-store', 'logado: código aleatório de uso único, sem cache', r);
  ok(!JSON.stringify(r.body).includes('T1'), 'o código não contém a chave da sessão');
  r = await call('/api/session-handoff/redeem', { body: { code } });
  ok(r.code === 200 && r.body?.token === 'nova-u1-1' && sessions[0]?.agent === 'Teste', 'no oficial: o código vira uma sessão NOVA da mesma conta', r);
  r = await call('/api/session-handoff/redeem', { body: { code } });
  ok(r.code === 410 && sessions.length === 1, 'o mesmo código não vale duas vezes', r);
  const c2 = (await call('/api/session-handoff', { token: 'T1' })).body.code; now += 61e3;
  r = await call('/api/session-handoff/redeem', { body: { code: c2 } });
  ok(r.code === 410 && sessions.length === 1, 'código vencido (60 s): recusado', r);
  for (const b of [{}, { code: 'curto' }, { code: 'x'.repeat(30) + '!' }, { code: 123 }]) ok((await call('/api/session-handoff/redeem', { body: b })).code === 400, `código malformado recusado (${JSON.stringify(b)})`);
  ok((await call('/api/session-handoff/redeem', { body: { code: 'a'.repeat(32) } })).code === 410, 'código desconhecido recusado');
  ok(/mountHandoff\(app, \{ auth, wrap, bad, ipLimited, clean, createSession: sessions\.create \}\)/.test(read('server/index.js')), 'o servidor monta a rota');
}

// ---------- public/official.js: convite no endereço antigo, destino, código no fragmento ----------
if (!exists('public/official.js')) { ok(false, 'public/official.js existe'); } else {
  const o = await import(pathToFileURL(path.join(ROOT, 'public/official.js')).href);
  const P = 'https://resenha.io';
  ok(!o.shouldInvite({ pub: P, origin: P }), 'no próprio oficial: nenhum convite (sem loop)');
  ok(!o.shouldInvite({ pub: null, origin: 'https://x.trycloudflare.com' }) && !o.shouldInvite({ pub: 'http://resenha.io', origin: 'https://x' }), 'sem endereço oficial (https): nada muda');
  ok(o.shouldInvite({ pub: P, origin: 'https://x.trycloudflare.com' }) && o.shouldInvite({ pub: P, origin: 'https://100.64.1.2:3443' }), 'endereço antigo (túnel ou VPN): convida');
  ok(!o.shouldInvite({ pub: P, origin: 'https://x', laterAt: 1000, now: 1000 + 864e5 }) && o.shouldInvite({ pub: P, origin: 'https://x', laterAt: 1000, now: 1000 + 8 * 864e5 }), '"Continuar neste endereço": pergunta de novo só depois de 7 dias');
  ok(o.officialTarget({ pub: P, pathname: '/invite/abc123' }) === 'https://resenha.io/invite/abc123', 'convite de servidor antigo leva ao mesmo convite no oficial');
  ok(o.officialTarget({ pub: P, pathname: '/', signup: 'ABCDE23456' }) === 'https://resenha.io/convite/ABCDE23456', 'convite de cadastro antigo (/convite/…) leva ao mesmo convite no oficial');
  ok(o.officialTarget({ pub: P, pathname: '/qualquer/coisa', hash: '#/123/456' }) === 'https://resenha.io/#/123/456', 'outra página: a mesma tela no oficial');
  const code = 'A'.repeat(32), t = o.officialTarget({ pub: P, pathname: '/', hash: '#/123/456', handoff: code });
  ok(t === `https://resenha.io/#handoff=${code}&to=${encodeURIComponent('#/123/456')}`, 'logado: o código vai no fragmento (nunca a chave da sessão)', t);
  ok(o.officialTarget({ pub: P, handoff: 'curto<script>' }) === 'https://resenha.io/' && o.officialTarget({ pub: P, hash: '#"><img>' }) === 'https://resenha.io/', 'código ou tela malformados ficam de fora');
  ok(JSON.stringify(o.readHandoff(`#handoff=${code}&to=${encodeURIComponent('#/1/2')}`)) === JSON.stringify({ code, to: '#/1/2' }) && o.readHandoff('#/1/2') === null, 'lê o código e a tela do fragmento');
  const take = async (S, ok2 = true) => {
    const seen = { fetch: [], replaced: null, stored: null };
    const r = await o.takeHandoff(S, { loc: { hash: `#handoff=${code}&to=${encodeURIComponent('#/1/2')}`, pathname: '/invite/abc123', search: '' }, hist: { replaceState: (_s, _t, u) => { seen.replaced = u; } },
      storage: { setItem: (k, v) => { seen.stored = [k, v]; } }, fetchFn: async (u, opt) => { seen.fetch.push([u, JSON.parse(opt.body)]); return { ok: ok2, json: async () => ({ token: 'nova' }) }; } });
    return { r, ...seen };
  };
  let S = { token: null }, x = await take(S);
  ok(x.r && S.token === 'nova' && x.stored?.join() === 'lc_token,nova' && x.fetch[0]?.[0] === '/api/session-handoff/redeem' && x.fetch[0][1].code === code, 'no oficial: troca o código por uma sessão e guarda', x);
  ok(x.replaced === '/invite/abc123#/1/2', 'o código sai da URL na hora (fica o convite e a tela)', x.replaced);
  S = { token: 'ja-logado' }; x = await take(S);
  ok(!x.r && x.fetch.length === 0 && S.token === 'ja-logado' && x.replaced === '/invite/abc123#/1/2', 'já logado no oficial: não usa o código e não muda a sessão', x);
  S = { token: null }; x = await take(S, false);
  ok(!x.r && S.token === null && x.stored === null, 'código recusado (vencido): fica sem sessão e pede login', x);

  // app desktop novo no endereço antigo: pede a troca sozinho; o convite só aparece se o app não trocou
  const fakeWin = (desk) => ({ location: { origin: 'https://x.trycloudflare.com', host: 'x.trycloudflare.com', pathname: '/', hash: '' }, localStorage: { getItem: () => null, setItem() { } }, sessionStorage: { getItem: () => null }, lcDesktop: desk });
  const asks = []; let shown = await o.inviteOfficial({ pub: P, S: {}, api: null, doc: null, win: fakeWin({ useOfficial: async (a) => { asks.push(a); return { ok: true }; } }), up: async () => true });
  ok(!shown && asks.length === 1 && asks[0]?.auto === true, 'app desktop: a página pede a troca sozinha (o app confirma e troca)', asks);
  shown = await o.inviteOfficial({ pub: P, S: {}, api: null, doc: null, win: fakeWin({ useOfficial: async () => ({ ok: false, why: 'keep' }) }), up: async () => true });
  ok(!shown, 'endereço escolhido à mão na tela de escolha: sem convite');
  let upCalls = 0; shown = await o.inviteOfficial({ pub: P, S: {}, api: null, doc: null, win: fakeWin(undefined), up: async () => { upCalls++; return false; } });
  ok(!shown && upCalls === 1, 'resenha.io fora do ar: sem convite, o endereço antigo segue como acesso de reserva');
  upCalls = 0; shown = await o.inviteOfficial({ pub: P, S: {}, api: null, doc: null, win: { ...fakeWin(undefined), location: { origin: P } }, up: async () => { upCalls++; return true; } });
  ok(!shown && upCalls === 0, 'no oficial: nem confere, nem convida');
  // sem redirecionamento aberto: nada do link aberto escolhe o destino (só o public_url do servidor)
  const evil = ['//evil.com', 'https://evil.com', 'javascript:alert(1)', '#//evil.com/x', '#/a/../../evil.com', '\\\\evil.com', '/%2F%2Fevil.com'];
  for (const to of evil) ok(o.readHandoff(`#handoff=${code}&to=${encodeURIComponent(to)}`)?.to === '', `fragmento com destino estranho ignorado (${to})`);
  for (const pathname of ['//evil.com/invite/abc123', '/invite/abc123/../../x', 'https://evil.com/invite/abc123', '/\\evil.com']) for (const hash of ['', ...evil]) {
    const u = o.officialTarget({ pub: P, pathname, hash, signup: 'evil.com/x', handoff: code });
    let origin = ''; try { origin = new URL(u).origin; } catch { }
    if (origin !== P) { ok(false, 'o destino é sempre o endereço oficial', { pathname, hash, u }); break; }
  }
  ok(true, 'o destino é sempre o endereço oficial, seja qual for o caminho, a tela ou o convite do link');
  {
    const seen = {}; await o.takeHandoff({ token: null }, { loc: { hash: `#handoff=${code}&to=${encodeURIComponent('//evil.com')}`, pathname: '/', search: '' }, hist: { replaceState: (_s, _t, u) => { seen.u = u; } }, storage: { setItem() { } }, fetchFn: async () => ({ ok: false }) });
    ok(seen.u === '/', 'na chegada, o código sai da URL sem ir a lugar nenhum', seen);
  }
  // o botão "Ir para" de verdade (DOM falso): HTTPS logado leva o código; http não gera código; destino sempre o oficial
  const fakeDoc = () => { const els = []; return { els, getElementById: () => null, body: { append() { } },
    createElement: (tag) => { const e = { tag, style: {}, textContent: '', disabled: false, setAttribute() { }, append() { }, remove() { e.removed = true; }, focus() { } }; els.push(e); return e; } }; };
  const clickGo = async (protocol, token) => {
    const doc = fakeDoc(), calls = [];
    const win = { location: { origin: `${protocol}//velho.exemplo`, host: 'velho.exemplo', protocol, pathname: '//evil.com/invite/abc123', hash: '#//evil.com', href: '' }, localStorage: { getItem: () => null, setItem() { } }, sessionStorage: { getItem: () => null } };
    const shown = await o.inviteOfficial({ pub: P, S: { token }, api: async (m, p) => { calls.push([m, p]); return { code }; }, doc, win, up: async () => true });
    const go = doc.els.find((e) => e.tag === 'button' && /^Ir para resenha\.io$/.test(e.textContent));
    await go?.onclick?.();
    return { shown, calls, href: win.location.href, text: doc.els.map((e) => e.textContent).join(' ') };
  };
  let g = await clickGo('https:', 'tok');
  ok(g.shown && g.calls.length === 1 && g.calls[0][1] === '/session-handoff' && g.href === `https://resenha.io/#handoff=${code}`, 'página HTTPS logada: gera o código e vai só para o oficial', g);
  ok(/O Resenha agora fica em resenha\.io/.test(g.text) && /Continuar neste endereço/.test(g.text), 'convite com destaque: título, "Ir para resenha.io" e "Continuar neste endereço"');
  g = await clickGo('http:', 'tok');
  ok(g.shown && g.calls.length === 0 && g.href === 'https://resenha.io/', 'página http: não gera código (a pessoa entra de novo no oficial)', g);
  g = await clickGo('https:', null);
  ok(g.calls.length === 0 && g.href === 'https://resenha.io/', 'sem estar logado: vai sem código', g);
  const app = read('public/app.js');
  ok(/await takeHandoff\(S\);[^\n]*\n\s*if \(!S\.token\) return showAuth/.test(app) && /inviteOfficial\(\{ pub, S, api \}\)/.test(app), 'a página usa o código antes do login e convida depois de saber o endereço oficial');
}

// ---------- convites: com PUBLIC_URL, os links saem com o endereço oficial ----------
{
  const { createSiteUrl } = await import(pathToFileURL(path.join(ROOT, 'server/siteurl.js')).href);
  const old = process.env.PUBLIC_URL; process.env.PUBLIC_URL = 'https://resenha.io';
  ok(createSiteUrl({ get: () => null, run: () => { } }).publicUrl() === 'https://resenha.io', 'PUBLIC_URL=https://resenha.io: endereço oficial dos links (server-info.public_url)');
  if (old === undefined) delete process.env.PUBLIC_URL; else process.env.PUBLIC_URL = old;
  for (const [f, re] of [['public/rail.js', /\$\{publicOrigin\(\)\}\/invite\//], ['public/settings.js', /\$\{publicOrigin\(\)\}\/invite\//], ['public/adminusers.js', /\$\{publicOrigin\(\)\}\/convite\//]]) ok(re.test(read(f)), `${f}: convite gerado com o endereço oficial`);
}

// ---------- deploy/servidor.sh: PUBLIC_URL a partir do link fixo (docker falso) ----------
{
  const BASH = process.platform === 'win32' ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'].find((p) => fs.existsSync(p)) : 'bash';
  if (!BASH) console.log('  (bash do Git não encontrado: parte do deploy pulada)');
  else {
    const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'resenha-oficial-')), BIN = path.join(TMP, 'bin'), HOME = path.join(TMP, 'home');
    try {
      fs.mkdirSync(BIN); fs.mkdirSync(path.join(HOME, 'resenha', 'server'), { recursive: true }); fs.mkdirSync(path.join(HOME, 'resenha-data'));
      for (const f of ['server/voz.js', 'server/sfu.js', 'server/index.js', 'package.json', 'Dockerfile']) fs.writeFileSync(path.join(HOME, 'resenha', f), f + '\n');
      const fake = (name, body) => fs.writeFileSync(path.join(BIN, name), '#!/bin/sh\n' + body + '\n', { mode: 0o755 });
      fake('docker', 'case "$1" in run) echo "$*" >>"$LOGF" ;; inspect) case "$*" in *Running*) echo true ;; esac ;; esac\nexit 0');
      fake('sleep', 'exit 0'); fake('ip', 'exit 0');
      const sh = (p) => p.replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_, dd) => '/' + dd.toLowerCase());
      const deploy = (cfgYml) => {
        fs.rmSync(path.join(TMP, 'docker.log'), { force: true }); fs.rmSync(path.join(HOME, '.resenha-deploy'), { recursive: true, force: true }); fs.rmSync(path.join(HOME, 'resenha-tunnel'), { recursive: true, force: true });
        if (cfgYml !== null) { fs.mkdirSync(path.join(HOME, 'resenha-tunnel')); fs.writeFileSync(path.join(HOME, 'resenha-tunnel', 'config.yml'), cfgYml); }
        const r = spawnSync(BASH, ['-c', 'PATH="$FAKEBIN:$PATH"; export PATH; exec sh "$@"', 'sh', 'deploy/servidor.sh', 'instalar', '192.0.2.1', '1'], { cwd: ROOT, encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: sh(HOME), FAKEBIN: sh(BIN), LOGF: sh(path.join(TMP, 'docker.log')), TUNEL: '0' } });
        let log = ''; try { log = fs.readFileSync(path.join(TMP, 'docker.log'), 'utf8'); } catch { }
        let voz = ''; try { voz = fs.readFileSync(path.join(HOME, '.resenha-deploy', 'rodando-voz'), 'utf8').trim(); } catch { }
        return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), main: log.split('\n').find((l) => / --name resenha /.test(l)) || '', voz };
      };
      const yml = (h) => `tunnel: 0000\ncredentials-file: /cf/.cloudflared/x.json\ningress:\n  - hostname: ${h}\n    service: http://resenha:3001\n  - service: http_status:404\n`;
      const com = deploy(yml('resenha.io')), sem = deploy(null), crlf = deploy(yml('resenha.io').replace(/\n/g, '\r\n')), mau = deploy(yml('resenha.io;touch /tmp/x'));
      ok(com.code === 0 && / -e PUBLIC_URL=https:\/\/resenha\.io /.test(com.main) && /Endereço oficial dos links: https:\/\/resenha\.io/.test(com.out), 'com o link fixo: o container sobe com PUBLIC_URL=https://resenha.io', com);
      ok(sem.code === 0 && sem.main && !/PUBLIC_URL/.test(sem.main), 'sem link fixo (servidor de outra pessoa): sem PUBLIC_URL, os convites usam o endereço da página', sem);
      ok(/ -e PUBLIC_URL=https:\/\/resenha\.io /.test(crlf.main), 'config.yml com CRLF: mesmo domínio', crlf.main);
      ok(mau.main && !/PUBLIC_URL/.test(mau.main), 'nome de domínio inválido na config: ignorado', mau.main);
      ok(/^[0-9a-f]{40}$/.test(com.voz) && /^[0-9a-f]{40}$/.test(sem.voz) && com.voz !== sem.voz, 'passar a ter o domínio troca o container (a variável só vale com o container novo)', { com: com.voz, sem: sem.voz });
    } finally { fs.rmSync(TMP, { recursive: true, force: true }); }
  }
}

console.log(fails ? `\n${fails} FALHA(S)` : '\nservidor-padrao-unit-test: tudo ok');
process.exit(fails ? 1 : 0);
