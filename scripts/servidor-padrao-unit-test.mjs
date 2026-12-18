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
  d = srv.decideRequest('http://100.64.1.2:3000', { officialUp: true, auto: true, old: { reachable: true, publicUrl: 'https://resenha.io' } });
  ok(d.action === 'stay' && d.why === 'unconfirmed', 'página pediu sozinha sem confirmação (http): fica (nunca troca sozinho sem confirmar)', d);
  d = req({ auto: true, keep: 'https://100.64.1.2:3443', old: { reachable: true, publicUrl: 'https://resenha.io' } });
  ok(d.action === 'stay' && d.why === 'keep', 'escolhido à mão: a página não troca sozinha', d);
  d = req({ auto: false, keep: 'https://100.64.1.2:3443', old: { reachable: true, publicUrl: 'https://resenha.io' } });
  ok(d.action === 'migrate' && d.session === true, 'escolhido à mão + clique em "Ir para resenha.io" confirmado: troca levando a sessão', d);
  // instalação própria de outra pessoa (PUBLIC_URL dela): o clique em "Ir para chat.exemplo.com" nunca leva ao resenha.io
  for (const pub of ['https://chat.exemplo.com', 'https://resenha.io.evil.com', 'http://resenha.io', null]) for (const auto of [true, false]) {
    d = req({ auto, old: { reachable: true, publicUrl: pub } });
    ok(d.action === 'stay' && d.session === false && d.why === 'other', `servidor com endereço oficial ${pub || 'nenhum'} (${auto ? 'sozinha' : 'clique'}): fica, sem migrar nem tirar dos recentes`, d);
  }
  for (const auto of [true, false]) {
    d = req({ auto, old: { reachable: false } });
    ok(d.action === 'stay' && d.session === false && d.why === 'unread', `leitura do endereço falhou (${auto ? 'sozinha' : 'clique'}): fica (não dá para saber se é o oficial)`, d);
  }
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

  // o script roda na página do endereço antigo (/api/server-info). A chave antiga só é usada NELE (fetch relativo) para
  // pedir um código de uso único, e só se ele se declarar o oficial por HTTPS; a chave nunca sai no resultado
  const CODE = 'C'.repeat(32);
  const runOld = async (body, store, { protocol = 'https:', withCode, reply = { code: CODE } } = {}) => {
    const ls = { ...store }, keys = Object.keys(ls), fetches = [];
    const ctx = { location: { origin: `${protocol}//x.trycloudflare.com`, protocol }, document: { querySelector: () => ({ textContent: body }), body: { textContent: body } },
      localStorage: { get length() { return keys.length; }, key: (i) => keys[i], getItem: (k) => ls[k] ?? null },
      fetch: async (u, o) => { fetches.push({ u, o }); return { ok: !!reply, json: async () => reply }; } };
    const r = await vm.runInNewContext(srv.readOldScript(srv.OFFICIAL, withCode === undefined ? undefined : { withCode }), ctx);
    return { r, fetches };
  };
  const OFF = JSON.stringify({ name: 'Resenha', public_url: 'https://resenha.io' });
  let { r, fetches } = await runOld(OFF, { lc_token: 'SEGREDO', volume: '80' });
  ok(fetches.length === 1 && fetches[0].u === '/api/session-handoff' && fetches[0].o.method === 'POST' && fetches[0].o.headers.authorization === 'Bearer SEGREDO' && fetches[0].o.credentials === 'omit', 'oficial por HTTPS: a chave antiga só vai ao PRÓPRIO endereço antigo (caminho relativo), para pedir o código', fetches);
  ok(r.code === CODE && r.prefs?.volume === '80' && !('lc_token' in r.prefs) && !JSON.stringify(r).includes('SEGREDO'), 'o resultado tem o código e as preferências, nunca a chave antiga', r);
  ({ r, fetches } = await runOld(OFF, { lc_token: 'SEGREDO' }, { protocol: 'http:' }));
  ok(fetches.length === 0 && r.code === null && r.prefs === null && r.publicUrl === 'https://resenha.io', 'host por HTTP que declara o resenha.io: nem pede código (declaração por http não prova nada)', { r, fetches });
  ({ r, fetches } = await runOld(JSON.stringify({ name: 'Resenha', public_url: null }), { lc_token: 'SEGREDO' }));
  ok(fetches.length === 0 && r.code === null && r.prefs === null, 'servidor sem endereço oficial: a chave nem é lida', r);
  ({ r, fetches } = await runOld(JSON.stringify({ name: 'Resenha', public_url: 'https://outro.com' }), { lc_token: 'SEGREDO' }));
  ok(fetches.length === 0 && r.code === null, 'servidor com outro endereço oficial: nada', r);
  ({ r, fetches } = await runOld(OFF, { lc_token: 'SEGREDO' }, { withCode: false }));
  ok(fetches.length === 0 && r.code === null, 'sem pedir código (endereço que a pessoa escolheu manter): nada', r);
  ({ r, fetches } = await runOld(OFF, { lc_token: 'SEGREDO' }, { reply: { code: 'x"><script>' } }));
  ok(r.code === null && r.prefs === null, 'resposta estranha do endereço antigo: sem código, sem preferências', r);
  ({ r } = await runOld('<html>erro</html>', { lc_token: 'SEGREDO' }));
  ok(r.name === null && r.code === null, 'página que não é do Resenha: nada', r);

  // carrySession: a sessão só vai se o código valer no resenha.io (mesmo servidor); a chave antiga nunca entra
  const { createHandoff } = await import(pathToFileURL(path.join(ROOT, 'server/handoff.js')).href);
  const nosso = createHandoff(), NEW = 'n'.repeat(64), redeemed = [];
  const redeem = async (code) => { redeemed.push(code); return nosso.take(code) ? NEW : null; }; // o resenha.io de mentira: só conhece os códigos dele
  const sessOk = { action: 'migrate', session: true };
  let st = await srv.carrySession({ decision: sessOk, old: { code: nosso.issue('u1').code, prefs: { volume: '80', lc_token: 'SEGREDO' } }, redeem });
  ok(st?.lc_token === NEW && st.volume === '80' && !JSON.stringify(st).includes('SEGREDO'), 'mesmo servidor: o código vale no oficial e vai a sessão NOVA (nunca a antiga)', st);
  // host falso (de terceiros) que declara public_url=https://resenha.io: o código dele não existe no oficial
  ({ r } = await runOld(OFF, { lc_token: 'TOKEN-DO-HOST-FALSO', volume: '1' }, { reply: { code: 'F'.repeat(32) } }));
  redeemed.length = 0;
  st = await srv.carrySession({ decision: sessOk, old: r, redeem });
  ok(st === null && redeemed.join() === 'F'.repeat(32) && !JSON.stringify(redeemed).includes('TOKEN-DO-HOST-FALSO'), 'host falso que declara o resenha.io: ao oficial só chega um código que não vale; sem sessão, sem preferências, login de novo', { st, redeemed });
  redeemed.length = 0;
  st = await srv.carrySession({ decision: { action: 'migrate', session: false }, old: { code: CODE, prefs: {} }, redeem });
  ok(st === null && redeemed.length === 0, 'sem confirmação: nem tenta resgatar');
  st = await srv.carrySession({ decision: sessOk, old: { code: CODE, prefs: {} }, redeem: async () => { throw new Error('rede'); } });
  ok(st === null, 'resgate falhou (rede): login de novo');
  st = await srv.carrySession({ decision: sessOk, old: { code: CODE }, redeem: async () => 'curto' });
  ok(st === null, 'resposta estranha do oficial: login de novo');

  const good = (i, v) => { const c = srv.checkInput(i); ok(c.ok && c.value === v, `outro host "${i}" → ${v}`, c); };
  const badIn = (i, re) => { const c = srv.checkInput(i); ok(!c.ok && re.test(c.error), `outro host "${i}" recusado com explicação`, c); };
  good('meu-servidor.com', 'meu-servidor.com'); good('  100.64.0.1:3443/ ', '100.64.0.1:3443'); good('https://Meu.Exemplo.com:3443/convite/abc', 'https://meu.exemplo.com:3443');
  good('umbrel', 'umbrel'); good('http://[::1]:3000', 'http://[::1]:3000');
  badIn('', /Digite o endereço/); badIn('   ', /Digite o endereço/); badIn('meu servidor', /espaços/); badIn('ftp://x.com', /https:\/\//);
  badIn('https://user:senha@x.com', /usuário e a senha/); badIn('-x.com', /inválido/); badIn('a..b', /inválido/); badIn('x_y.com', /inválido/); badIn('https://', /inválido/);
  good('exämple.com', 'xn--exmple-cua.com');

  // hosts recentes (T7): sem o oficial (fica fixo à parte), sem os endereços antigos já migrados, origem completa
  const T7 = ['https://b.exemplo:3443', 'https://exämple.com', 'https://resenha.io', 'lixo', 'https://b.exemplo:3443/x', 'https://velho.trycloudflare.com'];
  let rl = srv.recentList({ recent: T7, migrated: ['https://velho.trycloudflare.com'], current: 'https://salvo.exemplo' });
  ok(JSON.stringify(rl) === JSON.stringify(['https://b.exemplo:3443', 'https://xn--exmple-cua.com', 'https://salvo.exemplo']), 'recentes: sem o oficial, sem repetição, sem lixo, sem o endereço já migrado; com o servidor salvo; em punycode', rl);
  rl = srv.recentList({ recent: [], current: 'https://resenha.io' });
  ok(rl.length === 0, 'só o oficial: nenhum recente (o oficial nunca entra na lista removível)');
  rl = srv.addRecent(['https://a.exemplo', 'https://b.exemplo'], 'https://b.exemplo/convite/x');
  ok(JSON.stringify(rl) === JSON.stringify(['https://b.exemplo', 'https://a.exemplo']), 'usar de novo um host: ele vai para o topo', rl);
  ok(JSON.stringify(srv.addRecent(['https://a.exemplo'], 'https://resenha.io')) === JSON.stringify(['https://a.exemplo']), 'o oficial não entra nos recentes');
  ok(srv.addRecent(Array.from({ length: 20 }, (_, i) => `https://h${i}.exemplo`), 'https://novo.exemplo').length === srv.MAX_RECENT, `no máximo ${srv.MAX_RECENT} recentes`);
  ok(JSON.stringify(srv.removeRecent(['https://a.exemplo', 'https://b.exemplo'], 'https://a.exemplo')) === JSON.stringify(['https://b.exemplo']), 'remover tira só aquele host');
}

// ---------- desktop/connect.html: tela de escolha e hosts recentes (roda o script da página com um DOM falso) ----------
{
  const html = read('desktop/connect.html'), script = (html.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || '';
  const srv = exists('desktop/servidor.js') ? require('../desktop/servidor.js') : null;
  const tick = () => new Promise((r) => setTimeout(r, 20));
  const textOf = (e) => (e ? (e.textContent || '') + (e.children || []).map(textOf).join(' ') : '');
  const page = (query, found, { removeHost } = {}) => {
    const els = {}, calls = { test: [], save: [], remove: [] }; let focused = null;
    const mk = (props) => ({ textContent: '', value: '', className: '', title: '', disabled: false, hidden: false, on: {}, children: [], ...props,
      addEventListener(t, f) { this.on[t] = f; }, focus() { focused = this.id || this.title || this.className; },
      append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; } });
    for (const id of [...html.matchAll(/\bid="([\w-]+)"/g)].map((m) => m[1])) {
      const tag = html.match(new RegExp(`<[^>]*id="${id}"[^>]*>`))?.[0] || '';
      els[id] = mk({ id, hidden: /\bhidden\b/.test(tag) });
    }
    const lcDesktop = {
      testServer: async (input) => { calls.test.push(input); if (srv) { const c = srv.checkInput(input); if (!c.ok) return { error: c.error }; } return found(input); },
      saveServer: async (url) => { calls.save.push(url); return true; },
      removeHost: async (url) => { calls.remove.push(url); return removeHost ? removeHost(url) : []; },
    };
    vm.runInNewContext(script, { document: { getElementById: (id) => els[id] || null, createElement: (tag) => mk({ tag }) }, location: { search: '?' + new URLSearchParams(query) }, URLSearchParams, lcDesktop, console });
    const rows = () => (els.hosts?.children || []).map((r) => ({ pick: r.children[0], del: r.children[1], text: textOf(r) }));
    return { els, calls, rows, focused: () => focused };
  };
  const up = (u) => ({ url: srv ? (srv.originOf(/^https?:\/\//.test(u) ? u : 'https://' + u)) : u, name: 'Resenha' });
  const O = 'https://resenha.io';
  let p = page({ current: '', official: O }, up);
  ok(p.els.offname?.textContent === 'resenha.io' && /id="official"[^>]*>[\s\S]{0,120}class="badge">Oficial</.test(html), 'oficial no topo: resenha.io com o selo "Oficial"', p.els.offname?.textContent);
  ok(p.focused() === 'official', 'primeira abertura: o servidor oficial já vem selecionado (Enter conecta)');
  ok(p.els.addr && /outro host/i.test(html) && p.els.recent?.hidden === true && p.rows().length === 0, 'primeira abertura: campo "Outro host" e nenhum host recente');
  await p.els.official?.on.click?.();
  ok(p.calls.test.join() === O && p.calls.save.join() === O, 'um clique no oficial: testa e salva https://resenha.io, sem pedir confirmação', p.calls);
  p = page({ official: O }, () => null);
  await p.els.official?.on.click?.();
  ok(p.calls.save.length === 0 && /servidor oficial \(resenha\.io\) não respondeu/i.test(p.els.msg?.textContent) && /err/.test(p.els.msg?.className) && !p.els.official.disabled, 'oficial fora do ar: erro claro, nada salvo, botões liberados', p.els.msg?.textContent);
  p = page({ official: O }, up);
  p.els.addr.value = ''; await p.els.go?.on.click?.();
  ok(p.calls.save.length === 0 && /Digite o endereço/.test(p.els.msg?.textContent) && /err/.test(p.els.msg?.className), 'outro host vazio: erro claro', p.els.msg?.textContent);
  p.els.addr.value = 'ftp://x.com'; await p.els.go?.on.click?.();
  ok(p.calls.save.length === 0 && /https:\/\//.test(p.els.msg?.textContent), 'outro host inválido: erro claro', p.els.msg?.textContent);
  p = page({ official: O }, () => null);
  p.els.addr.value = 'meu.exemplo.com'; await p.els.go?.on.click?.();
  ok(p.calls.save.length === 0 && /Nenhum servidor Resenha encontrado/.test(p.els.msg?.textContent), 'outro host sem servidor: erro claro', p.els.msg?.textContent);

  // T7.5: host novo só entra depois de confirmar o domínio mostrado
  p = page({ official: O }, up);
  p.els.addr.value = 'meu.exemplo.com'; p.els.addr?.on.keydown?.({ key: 'Enter' }); await tick();
  ok(p.calls.save.length === 0 && p.els.add?.hidden === false && /https:\/\/meu\.exemplo\.com/.test(p.els.add.textContent) && /https:\/\/meu\.exemplo\.com/.test(p.els.msg?.textContent) && /terceiros/.test(p.els.msg.textContent), 'host novo: não conecta direto; mostra o domínio e o aviso de terceiros para confirmar', { add: p.els.add, msg: p.els.msg?.textContent });
  await p.els.add?.on.click?.();
  ok(p.calls.save.join() === 'https://meu.exemplo.com' && p.els.add.hidden === true, 'confirmou: salva o host mostrado', p.calls);
  p = page({ official: O }, up);
  p.els.addr.value = 'meu.exemplo.com'; await p.els.go?.on.click?.(); p.els.addr.value = 'outro.exemplo.com'; p.els.addr.on.input?.(); await p.els.add?.on.click?.();
  ok(p.calls.save.length === 0 && p.els.add.hidden === true, 'mudou o endereço depois de achar: a confirmação anterior perde o valor', p.calls);
  p = page({ official: O }, up);
  p.els.addr.value = 'exämple.com'; await p.els.go?.on.click?.();
  ok(p.calls.test[0] === 'exämple.com' && /https:\/\/xn--exmple-cua\.com/.test(p.els.add?.textContent) && !/ä/.test(p.els.add?.textContent), 'domínio com caractere especial: confirmação em punycode', p.els.add?.textContent);
  p = page({ official: O }, up);
  p.els.addr.value = 'resenha.io'; await p.els.go?.on.click?.();
  ok(p.calls.save.join() === O && p.els.add?.hidden === true, 'digitou resenha.io: é o oficial, conecta sem a confirmação de terceiros', p.calls);

  // T7.1, T7.2, T7.4: lista com o oficial fixo e os hosts recentes
  const H = ['https://xn--exmple-cua.com', 'https://100.64.1.2:3443', 'https://resenha.io.evil.com'];
  p = page({ current: H[1], official: O, hosts: JSON.stringify([O, ...H]) }, up, { removeHost: (u) => H.filter((x) => x !== u) });
  let rows = p.rows();
  ok(p.els.recent?.hidden === false && rows.length === 3 && rows.map((r) => r.pick?.title).join() === H.join(), 'hosts recentes: só os de terceiros (o oficial fica fixo à parte, nunca duplicado)', rows.map((r) => r.text));
  ok(rows.every((r) => /servidor de terceiros/.test(r.text) && !/Oficial/.test(r.text)), 'cada host recente mostra "servidor de terceiros" e nunca o selo "Oficial" (nem resenha.io.evil.com)', rows.map((r) => r.text));
  ok(rows[0].text.includes('https://xn--exmple-cua.com') && rows[1].text.includes('https://100.64.1.2:3443'), 'endereço completo, com porta e em punycode', rows.map((r) => r.text));
  ok(p.els.addr.value === '', 'servidor salvo já está na lista: o campo não vem preenchido');
  await rows[1].pick.on.click();
  ok(p.calls.test.join() === H[1] && p.calls.save.join() === H[1], 'um clique num host recente: conecta sem redigitar e sem pedir confirmação de novo', p.calls);
  p = page({ official: O, hosts: JSON.stringify(H) }, up, { removeHost: (u) => H.filter((x) => x !== u) });
  rows = p.rows();
  await rows[0].del.on.click();
  ok(p.calls.remove.length === 0 && /Confirmar/.test(rows[0].del.textContent) && /login guardado/.test(p.els.msg?.textContent), 'remover: o primeiro clique só pede confirmação (avisa que apaga o login)', { del: rows[0].del.textContent, msg: p.els.msg?.textContent });
  await rows[0].del.on.click();
  ok(p.calls.remove.join() === H[0] && p.rows().length === 2 && !p.rows().some((r) => r.pick.title === H[0]) && /apagado/.test(p.els.msg?.textContent), 'remover confirmado: pede ao app para tirar e apagar o login, e a lista se redesenha', { calls: p.calls, msg: p.els.msg?.textContent });
  ok(!/id="official"[^>]*>[\s\S]{0,200}Remover/.test(html) && !/removeHost\(OFFICIAL\)/.test(script), 'o oficial não tem botão de remover');
  ok(!/lcDesktop\.(useOfficial|removeHost)\([^)]*\)[\s\S]{0,40}saveServer/.test(script) && !/token|localStorage/.test(script), 'a tela de escolha não lê nem passa sessão de um host para outro');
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
  ok((main.match(/const store = await srv\.carrySession\(\{ decision: d, old, redeem: redeemHandoff \}\)/g) || []).length === 2 && !/old\.store/.test(main), 'abertura e pedido da página: a sessão só vai pelo código resgatado no oficial (nunca a guardada no endereço antigo)');
  ok(/https\.request\(new URL\('\/api\/session-handoff\/redeem', srv\.OFFICIAL\)/.test(main), 'o resgate do código é feito no resenha.io, por HTTPS com certificado conferido'); 
  ok(/sendSync\('take-store', location\.origin\)/.test(pre) && /localStorage\.getItem\(k\) === null\) localStorage\.setItem\(k, v\)/.test(pre), 'preload grava só o que ainda não existe no oficial');
  ok(/useOfficial: \(o\) => ipcRenderer\.invoke\('use-official'/.test(pre), 'a página tem lcDesktop.useOfficial');
  ok(/cfg\.keepServer = srv\.originOf\(url\)/.test(main), 'outro host escolhido à mão fica guardado como escolha (não migra sozinho)');
  // T7: hosts recentes
  const rm = main.match(/ipcMain\.handle\('remove-host'[\s\S]*?\n\}\);/)?.[0] || '';
  ok(/e\.sender !== liveWin\(\)\?\.webContents \|\| !String\(e\.sender\.getURL\(\)\)\.startsWith\('file:'\)\) return null/.test(rm), 'remover host: só a tela de escolha (arquivo local) pode pedir, nunca a página de um servidor');
  ok(/if \(!o \|\| o === srv\.OFFICIAL\) return hostsList\(\)/.test(rm), 'remover host: o oficial nunca sai');
  ok(/session\.defaultSession\.clearStorageData\(\{ origin: o \}\)/.test(rm), 'remover host: apaga o login e os dados guardados daquela origem exata');
  ok(/srv\.originOf\(cfg\.server\) === o\) cfg\.server = ''/.test(rm), 'remover o host salvo: a próxima abertura volta à tela de escolha');
  ok(/removeHost: \(url\) => ipcRenderer\.invoke\('remove-host', url\)/.test(pre), 'a tela de escolha tem lcDesktop.removeHost');
  const sv = main.match(/ipcMain\.handle\('save-server'[\s\S]*?\n\}\);/)?.[0] || '';
  ok(/^\s*pendingStore = null;/m.test(sv) && /cfg\.recentHosts = srv\.addRecent\(cfg\.recentHosts, url\)/.test(sv), 'escolher um host: nada de outro host vem junto, e ele entra nos recentes');
  // a página de um servidor (lcDesktop.saveServer fora da tela de escolha local) só troca o host com a confirmação
  const ask = sv.indexOf('srv.switchPrompt(url)'), set = sv.indexOf('cfg.server = url;');
  ok(/if \(!w \|\| e\.sender !== w\.webContents\) return false;/.test(sv) && /if \(!String\(e\.sender\.getURL\(\)\)\.startsWith\('file:'\)\) \{/.test(sv) && ask > 0 && set > ask
    && /dialog\.showMessageBox\(w, \{[^}]*defaultId: 0, cancelId: 0/.test(sv) && /if \(response !== 1\) return false;\s*url = p\.origin;/.test(sv), 'página de um servidor pedindo a troca: pergunta antes (Cancelar é o padrão) e, sem confirmação, nada muda');
  const srv = exists('desktop/servidor.js') ? require('../desktop/servidor.js') : { switchPrompt: () => undefined };
  for (const u of ['https://exämple.com:8443/x?y', 'https://resenha.io.evil.com']) {
    const p = srv.switchPrompt(u);
    ok(p && !p.official && /servidor de terceiros/.test(p.detail) && p.message.includes(p.origin) && p.buttons[0] === 'Cancelar' && /^https:\/\/[\x21-\x7e]+$/.test(p.origin), `troca pedida pela página (${u}): endereço completo em punycode e aviso de terceiros`, p);
  }
  ok(srv.switchPrompt('https://exämple.com:8443/x')?.origin ==='https://xn--exmple-cua.com:8443', 'domínio com acento aparece em punycode');
  const offp = srv.switchPrompt('https://resenha.io/convite/abc');
  ok(offp?.official && offp.origin === 'https://resenha.io' && !/terceiros/.test(offp.detail), 'origem exata do oficial: sem aviso de terceiros (mas ainda pergunta)', offp);
  for (const u of ['javascript:alert(1)', 'file:///c:/x', '', 'nada']) ok(srv.switchPrompt(u) === null, `troca pedida pela página para endereço inválido (${u || 'vazio'}): nada muda`);
  ok(/cfg\.migratedOrigins = \[\.\.\.new Set\(\[\.\.\.\(cfg\.migratedOrigins \|\| \[\]\), srv\.originOf\(from\)\]\)\]/.test(main) && /cfg\.recentHosts = srv\.removeRecent\(cfg\.recentHosts, from\)/.test(main), 'migração: o endereço antigo sai dos recentes e não volta');
  ok(/hosts: JSON\.stringify\(hostsList\(\)\)/.test(main) && /srv\.recentList\(\{ recent: cfg\.recentHosts, migrated: cfg\.migratedOrigins, current: cfg\.server \}\)/.test(main), 'a tela de escolha recebe os recentes sem os migrados');
}

// ---------- server/handoff.js: passagem de sessão com código de uso único ----------
if (!exists('server/handoff.js')) { ok(false, 'server/handoff.js existe'); } else {
  const { createHandoff, mountHandoff } = await import(pathToFileURL(path.join(ROOT, 'server/handoff.js')).href);
  let now = 1e12; const sessions = [];
  const routes = [], app = { use: (p, f) => routes.push({ use: true, p, fns: [f] }), post: (p, ...fns) => routes.push({ p, fns }) };
  const bad = (res, error, code = 400) => res.status(code).json({ error });
  // chave longa: com "T1", o código aleatório de 32 caracteres às vezes continha "T1" por acaso e o teste falhava (~0,8%)
  const TOK = 'chave-da-sessao-do-teste-que-nao-cabe-no-codigo-0123456789';
  const auth = (req, res, next) => (req.headers.authorization === 'Bearer ' + TOK ? ((req.uid = 'u1'), next()) : bad(res, 'Não autenticado', 401));
  mountHandoff(app, { auth, wrap: (f) => f, bad, ipLimited: () => false, clean: (s) => String(s || '').slice(0, 200), createSession: (uid, agent) => { sessions.push({ uid, agent }); return 'nova-' + uid + '-' + sessions.length; },
    whoIs: (uid) => (uid === 'u1' ? { username: 'ana', display_name: 'Ana', password_hash: 'x' } : null), handoff: createHandoff({ now: () => now }) });
  const call = async (p, { body, token } = {}) => {
    const req = { path: p, body, headers: { 'user-agent': 'Teste', ...(token ? { authorization: 'Bearer ' + token } : {}) } };
    const res = { code: 200, headers: {}, body: null, set(k, v) { this.headers[k] = v; return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
    const chain = routes.filter((r) => (r.use ? p.startsWith(r.p) : r.p === p)).flatMap((r) => r.fns);
    const run = async (i) => { if (i < chain.length) await chain[i](req, res, () => run(i + 1)); };
    await run(0); return res;
  };
  let r = await call('/api/session-handoff');
  ok(r.code === 401 && sessions.length === 0, 'sem estar logado: não gera código', r);
  r = await call('/api/session-handoff', { token: TOK });
  const code = r.body?.code;
  ok(r.code === 200 && /^[\w-]{32}$/.test(code || '') && r.headers['Cache-Control'] === 'no-store', 'logado: código aleatório de uso único, sem cache', r);
  ok(!JSON.stringify(r.body).includes(TOK), 'o código não contém a chave da sessão');
  r = await call('/api/session-handoff/redeem', { body: { code } });
  ok(r.code === 200 && r.body?.token === 'nova-u1-1' && sessions[0]?.agent === 'Teste', 'no oficial: o código vira uma sessão NOVA da mesma conta', r);
  r = await call('/api/session-handoff/redeem', { body: { code } });
  ok(r.code === 410 && sessions.length === 1, 'o mesmo código não vale duas vezes', r);
  const c2 = (await call('/api/session-handoff', { token: TOK })).body.code; now += 61e3;
  r = await call('/api/session-handoff/redeem', { body: { code: c2 } });
  ok(r.code === 410 && sessions.length === 1, 'código vencido (60 s): recusado', r);
  for (const b of [{}, { code: 'curto' }, { code: 'x'.repeat(30) + '!' }, { code: 123 }]) ok((await call('/api/session-handoff/redeem', { body: b })).code === 400, `código malformado recusado (${JSON.stringify(b)})`);
  ok((await call('/api/session-handoff/redeem', { body: { code: 'a'.repeat(32) } })).code === 410, 'código desconhecido recusado');
  // "Entrar como …?": a página vê a conta do código sem gastá-lo; recusou, o código é descartado
  const c3 = (await call('/api/session-handoff', { token: TOK })).body.code;
  r = await call('/api/session-handoff/peek', { body: { code: c3 } });
  ok(r.code === 200 && r.body?.username === 'ana' && r.body.display_name === 'Ana' && Object.keys(r.body).length === 2 && sessions.length === 1, '"Entrar como …?": mostra só o nome da conta do código, sem criar sessão', r);
  ok((await call('/api/session-handoff/peek', { body: { code: c3 } })).code === 200, 'ver a conta não gasta o código');
  r = await call('/api/session-handoff/discard', { body: { code: c3 } });
  ok(r.code === 204, 'respondeu "Não": o código é descartado', r);
  r = await call('/api/session-handoff/redeem', { body: { code: c3 } });
  ok(r.code === 410 && sessions.length === 1, 'código descartado não vira sessão', r);
  ok((await call('/api/session-handoff/peek', { body: { code: c3 } })).code === 410, 'código descartado nem mostra mais a conta');
  const c4 = (await call('/api/session-handoff', { token: TOK })).body.code; now += 61e3;
  ok((await call('/api/session-handoff/peek', { body: { code: c4 } })).code === 410, 'código vencido: não mostra a conta');
  ok((await call('/api/session-handoff/peek', { body: { code: 'curto' } })).code === 400 && (await call('/api/session-handoff/discard', { body: { code: 123 } })).code === 400, 'peek e discard recusam código malformado');
  ok(/mountHandoff\(app, \{ auth, wrap, bad, ipLimited, clean, createSession: sessions\.create, whoIs: \(uid\) => \{ const u = getUser\(uid\); return u \? \{ username: u\.username, display_name: u\.display_name \} : null; \} \}\)/.test(read('server/index.js')), 'o servidor monta a rota (e o "Entrar como" mostra só usuário e nome)');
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
  const take = async (S, ok2 = true, answer = true) => {
    const seen = { fetch: [], replaced: null, stored: null, asked: [] };
    const r = await o.takeHandoff(S, { loc: { hash: `#handoff=${code}&to=${encodeURIComponent('#/1/2')}`, pathname: '/invite/abc123', search: '' }, hist: { replaceState: (_s, _t, u) => { seen.replaced = u; } },
      storage: { setItem: (k, v) => { seen.stored = [k, v]; } }, ask: async (who) => { seen.asked.push(who); return answer; },
      fetchFn: async (u, opt) => { seen.fetch.push([u, JSON.parse(opt.body)]); const what = u.split('/').pop(); return { ok: ok2, json: async () => (what === 'peek' ? { username: 'ana', display_name: 'Ana' } : { token: 'nova' }) }; } });
    return { r, ...seen, urls: seen.fetch.map((f) => f[0].replace('/api/session-handoff/', '')).join(',') };
  };
  let S = { token: null }, x = await take(S);
  ok(x.r && S.token === 'nova' && x.stored?.join() === 'lc_token,nova' && x.urls === 'peek,redeem' && x.fetch.every((f) => f[1].code === code), 'no oficial: mostra a conta, a pessoa confirma e só então o código vira sessão', x);
  ok(x.asked.length === 1 && x.asked[0].username === 'ana', 'pergunta "Entrar como …?" com a conta do código ANTES de criar a sessão', x.asked);
  ok(x.replaced === '/invite/abc123#/1/2', 'o código sai da URL na hora (fica o convite e a tela)', x.replaced);
  S = { token: null }; x = await take(S, true, false);
  ok(!x.r && S.token === null && x.stored === null && x.urls === 'peek,discard', 'respondeu "Não" (link de outra conta): nenhuma sessão, e o código é descartado', x);
  S = { token: 'ja-logado' }; x = await take(S);
  ok(!x.r && x.urls === 'discard' && x.asked.length === 0 && S.token === 'ja-logado' && x.stored === null && x.replaced === '/invite/abc123#/1/2', 'já logado no oficial: nunca troca de conta por um link (o código é descartado e a sessão fica)', x);
  S = { token: null }; x = await take(S, false);
  ok(!x.r && S.token === null && x.stored === null && x.asked.length === 0 && x.urls === 'peek', 'código recusado (vencido): nem pergunta, fica sem sessão e pede login', x);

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
  // a pergunta "Entrar como …?" de verdade (DOM falso): mostra o nome e o @usuário como texto; "Não" recusa, o outro aceita
  for (const [label, want] of [['Não', false], ['Entrar como @ana', true]]) {
    const doc = fakeDoc();
    const pr = o.askAccount({ username: 'ana', display_name: '<img src=x onerror=alert(1)>' }, { doc });
    const t = doc.els.find((e) => e.tag === 'h2'), b = doc.els.find((e) => e.tag === 'button' && e.textContent === label);
    b?.onclick?.();
    const got = await pr;
    ok(got === want && t?.textContent === 'Entrar como <img src=x onerror=alert(1)> (@ana)?' && !('innerHTML' in (t || {})), `"Entrar como …?": nome e @usuário como texto; "${label}" -> ${want}`, { got, title: t?.textContent });
  }
  // app desktop numa instalação com endereço oficial próprio: o app responde 'other'; o clique abre a troca de servidor e
  // nunca pede a troca para o resenha.io
  {
    const doc = fakeDoc(), asks = []; let changed = 0;
    const win = { ...fakeWin({ useOfficial: async (a) => { asks.push(a || {}); return { ok: false, why: 'other' }; }, changeServer: async () => { changed++; } }), location: { origin: 'https://velho.exemplo', host: 'velho.exemplo', protocol: 'https:', pathname: '/', hash: '', href: '' } };
    const shown = await o.inviteOfficial({ pub: 'https://chat.exemplo.com', S: { token: 'tok' }, api: async () => { throw new Error('não deveria gerar código'); }, doc, win, up: async () => true });
    const go = doc.els.find((e) => e.tag === 'button' && /^Ir para chat\.exemplo\.com$/.test(e.textContent));
    await go?.onclick?.();
    const text = doc.els.map((e) => e.textContent).join(' ');
    ok(shown && go && asks.length === 1 && asks[0].auto === true && changed === 1 && win.location.href === '', 'endereço oficial próprio (chat.exemplo.com) no app: o clique abre a troca de servidor, sem pedir o resenha.io', { asks, changed, href: win.location.href });
    ok(/digite chat\.exemplo\.com e clique em Conectar/.test(text), 'e o convite explica o que digitar na tela de escolha', text);
  }
  const app = read('public/app.js');
  ok(/await takeHandoff\(S\);[^\n]*\n\s*if \(!S\.token\) (return showAuth|\{[^\n]*return showAuth)/.test(app) && /inviteOfficial\(\{ pub, S, api \}\)/.test(app), 'a página usa o código antes do login e convida depois de saber o endereço oficial');
}

// ---------- convites: com PUBLIC_URL, os links saem com o endereço oficial ----------
{
  const { createSiteUrl } = await import(pathToFileURL(path.join(ROOT, 'server/siteurl.js')).href);
  const old = process.env.PUBLIC_URL; process.env.PUBLIC_URL = 'https://resenha.io';
  ok(createSiteUrl({ get: () => null, run: () => { } }).publicUrl() === 'https://resenha.io', 'PUBLIC_URL=https://resenha.io: endereço oficial dos links (server-info.public_url)');
  if (old === undefined) delete process.env.PUBLIC_URL; else process.env.PUBLIC_URL = old;
  for (const [f, re] of [['public/rail.js', /\$\{publicOrigin\(\)\}\/invite\//], ['public/serversettings.js', /\$\{publicOrigin\(\)\}\/invite\//], ['public/adminusers.js', /\$\{publicOrigin\(\)\}\/convite\//]]) ok(re.test(read(f)), `${f}: convite gerado com o endereço oficial`);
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
      fake('docker', 'case "$1" in run) echo "$*" >>"$LOGF" ;; inspect) case "$*" in *Running*resenha-voz*) ;; *Running*) echo true ;; esac ;; esac\nexit 0');
      fake('sleep', 'exit 0'); fake('ip', 'exit 0');
      const sh = (p) => p.replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_, dd) => '/' + dd.toLowerCase());
      const deploy = (cfgYml) => {
        fs.rmSync(path.join(TMP, 'docker.log'), { force: true }); fs.rmSync(path.join(HOME, '.resenha-deploy'), { recursive: true, force: true }); fs.rmSync(path.join(HOME, 'resenha-tunnel'), { recursive: true, force: true });
        if (cfgYml !== null) { fs.mkdirSync(path.join(HOME, 'resenha-tunnel')); fs.writeFileSync(path.join(HOME, 'resenha-tunnel', 'config.yml'), cfgYml); }
        const r = spawnSync(BASH, ['-c', 'PATH="$FAKEBIN:$PATH"; export PATH; exec sh "$@"', 'sh', 'deploy/servidor.sh', 'instalar', '192.0.2.1', '1'], { windowsHide: true, cwd: ROOT, encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: sh(HOME), FAKEBIN: sh(BIN), LOGF: sh(path.join(TMP, 'docker.log')), TUNEL: '0' } });
        let log = ''; try { log = fs.readFileSync(path.join(TMP, 'docker.log'), 'utf8'); } catch { }
        let voz = ''; try { voz = fs.readFileSync(path.join(HOME, '.resenha-deploy', 'rodando-imagem'), 'utf8').trim(); } catch { }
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
