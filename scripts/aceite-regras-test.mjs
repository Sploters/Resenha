// Aceite das regras antes de participar (R4; server/onboarding.js, server/index.js rulesBlock, public/onboarding.js): com a
// central ligada e regras obrigatórias, quem não aceitou recebe 403 (code 'rules') em mensagem, reação, enquete (criar e
// votar), fórum, evento (criar e "Vou"), sala de voz e DM para quem só conhece pelo servidor; DM para amigo ou conversa de
// antes segue livre; aceitar libera tudo; "Liberar sem aceite" (Gerenciar servidor) com auditoria; quem gerencia não trava;
// limite de 16 regras visíveis (servidor com 20: nada apagado, 4 ocultas até o admin escolher). Tela a 1280 e 360 px.
// Uso: node scripts/aceite-regras-test.mjs   (capturas em .testshots/aceite-regras; BROWSER=caminho do Chrome/Edge)
// tempo-ci: 60
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium';
const SH = '.testshots/aceite-regras';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('aceite-regras', 3627, 41927);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))), http: r.status }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { n, tok: r.token, id: me.id }; };
const rules = (r) => r.status === 403 && r.code === 'rules';
let browser;
try {
  fs.mkdirSync(SH, { recursive: true });
  const db = new DatabaseSync('./.testdata-aceite-regras/resenha.db');
  const ana = await reg('ana'), beto = await reg('beto'), gere = await reg('gere'), amigo = await reg('amigo'), velho = await reg('velho'), novo = await reg('novo'), novo2 = await reg('novo2');
  const g = await call(ana.tok, 'POST', '/guilds', { name: 'Arena' }), inv = await call(ana.tok, 'POST', `/guilds/${g.id}/invites`, {});
  for (const u of [beto, gere, amigo, velho]) await call(u.tok, 'POST', '/invites/' + inv.code);
  db.prepare("INSERT INTO roles(id,guild_id,name,perms,position) VALUES('rger',?,'Gerente',2,1)").run(g.id);
  db.prepare("INSERT INTO member_roles(guild_id,user_id,role_id) VALUES(?,?,'rger')").run(g.id, gere.id);
  const forum = await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'ideias', type: 15 });
  const ch = db.prepare('SELECT id FROM channels WHERE guild_id=? AND type=0 ORDER BY position LIMIT 1').get(g.id).id;
  const vc = db.prepare('SELECT id FROM channels WHERE guild_id=? AND type=2 ORDER BY position LIMIT 1').get(g.id)?.id;
  const RULES = ['Respeite todo mundo.', 'Sem spam.', 'Use cada canal para o assunto dele.'];
  const put = await call(ana.tok, 'PUT', `/guilds/${g.id}/onboarding`, { enabled: true, intro: 'Oi', rules: RULES, require_rules: true });
  ok(put.status === 200, 'central ligada com 3 regras obrigatórias', put);
  // amizade e DM de antes (com quem a pessoa já conversava antes de entrar)
  for (const [a, b] of [[novo, amigo], [amigo, novo]]) db.prepare('INSERT INTO relationships(user_id,other_id,type) VALUES(?,?,1)').run(a.id, b.id);
  const dmOld = await call(novo.tok, 'POST', '/dms', { user_id: velho.id });
  db.prepare('UPDATE channels SET created_at=? WHERE id=?').run(Date.now() - 864e5, dmOld.id);
  for (const u of [novo, novo2]) await call(u.tok, 'POST', '/invites/' + inv.code);
  const msg = await call(ana.tok, 'POST', `/channels/${ch}/messages`, { content: 'bem-vindos' });
  const poll = await call(ana.tok, 'POST', `/channels/${ch}/polls`, { question: 'Qual jogo?', options: ['CS', 'LoL'] });
  const pollId = poll.poll?.id || poll.id || db.prepare('SELECT id FROM polls ORDER BY rowid DESC LIMIT 1').get()?.id;
  const ev = await call(ana.tok, 'POST', `/guilds/${g.id}/events`, { title: 'Jogatina', starts_at: Date.now() + 864e5 });
  const evId = ev.id || ev.event?.id;
  const opt0 = JSON.parse(db.prepare('SELECT options FROM polls WHERE id=?').get(pollId)?.options || '[]')[0]?.id;
  // ---- bloqueios para quem não aceitou
  const B = {
    mensagem: await call(novo.tok, 'POST', `/channels/${ch}/messages`, { content: 'oi' }),
    reação: await call(novo.tok, 'PUT', `/channels/${ch}/messages/${msg.id}/reactions/${encodeURIComponent('👍')}`),
    'criar enquete': await call(novo.tok, 'POST', `/channels/${ch}/polls`, { question: 'E aí?', options: ['a', 'b'] }),
    'votar na enquete': await call(novo.tok, 'PUT', `/polls/${pollId}/vote`, { options: [opt0] }),
    'post no fórum': await call(novo.tok, 'POST', `/forums/${forum.id}/posts`, { title: 'Ideia', content: 'texto' }),
    'criar evento': await call(novo.tok, 'POST', `/guilds/${g.id}/events`, { title: 'Meu evento', starts_at: Date.now() + 864e5 }),
    '"Vou" no evento': await call(novo.tok, 'PUT', `/events/${evId}/rsvp`, { state: 'yes' }),
    'DM para quem só conhece pelo servidor': await call(novo.tok, 'POST', '/dms', { user_id: beto.id }),
  };
  for (const [k, r] of Object.entries(B)) ok(rules(r) && r.guild_id === g.id, `sem aceitar: ${k} recusada (403, code "rules")`, r);
  ok((await call(novo.tok, 'POST', '/dms', { user_id: amigo.id })).status === 200, 'DM para amigo de antes: liberada');
  ok((await call(novo.tok, 'POST', `/channels/${dmOld.id}/messages`, { content: 'e aí' })).status === 200, 'DM que já existia antes de entrar: liberada');
  ok((await call(gere.tok, 'POST', `/channels/${ch}/messages`, { content: 'sou gerente' })).status === 200, 'quem gerencia o servidor não passa pela trava');
  ok((await call(novo.tok, 'PUT', `/events/${evId}/rsvp`, { state: 'no' })).status !== 403, '"Não vou" não é bloqueado');
  // ---- aceitar libera tudo
  ok((await call(novo.tok, 'POST', `/guilds/${g.id}/onboarding/complete`, { rules: true, answers: {} })).status === 200, 'novo aceita as regras');
  const A = {
    mensagem: await call(novo.tok, 'POST', `/channels/${ch}/messages`, { content: 'aceitei' }),
    reação: await call(novo.tok, 'PUT', `/channels/${ch}/messages/${msg.id}/reactions/${encodeURIComponent('👍')}`),
    'votar na enquete': await call(novo.tok, 'PUT', `/polls/${pollId}/vote`, { options: [opt0] }),
    'post no fórum': await call(novo.tok, 'POST', `/forums/${forum.id}/posts`, { title: 'Ideia', content: 'texto' }),
    '"Vou" no evento': await call(novo.tok, 'PUT', `/events/${evId}/rsvp`, { state: 'yes' }),
    'DM para quem conheceu no servidor': await call(novo.tok, 'POST', '/dms', { user_id: beto.id }),
  };
  for (const [k, r] of Object.entries(A)) ok(r.http === 200, `depois do aceite: ${k} liberada`, r);
  // ---- liberação manual
  ok((await call(beto.tok, 'POST', `/guilds/${g.id}/members/${novo2.id}/rules-release`)).status === 403, 'membro comum não libera ninguém (403)');
  ok(rules(await call(novo2.tok, 'POST', `/channels/${ch}/messages`, { content: 'oi' })), 'novo2 ainda travado');
  ok((await call(ana.tok, 'POST', `/guilds/${g.id}/members/${novo2.id}/rules-release`)).status === 200 && (await call(novo2.tok, 'POST', `/channels/${ch}/messages`, { content: 'liberado' })).status === 200, '"Liberar sem aceite": a pessoa já participa');
  ok(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE guild_id=? AND action='rules_release' AND target_id=?").get(g.id, novo2.id)?.n === 1, 'liberação registrada na auditoria');
  // ---- 16 regras visíveis; servidor com 20: nada apagado, 4 ocultas até o admin escolher
  // servidor de antes da mudança, com 20 regras (criado direto no banco: o servidor ainda não guardou a configuração dele)
  const R20 = Array.from({ length: 20 }, (_, i) => `Regra ${i + 1}`);
  const seedOld = (id) => {
    const t = Date.now();
    db.prepare('INSERT INTO guilds(id,name,owner_id) VALUES(?,?,?)').run(id, 'Velho ' + id, ana.id);
    db.prepare('INSERT INTO channels(id,guild_id,type,name,position,created_at) VALUES(?,?,0,?,0,?)').run(id + 'c', id, 'geral', t);
    for (const u of [ana, beto, velho]) db.prepare('INSERT INTO members(guild_id,user_id,joined_at) VALUES(?,?,?)').run(id, u.id, t - 2 * 864e5);
    db.prepare('INSERT INTO guild_onboarding(guild_id,data,updated_at) VALUES(?,?,?)').run(id, JSON.stringify({ enabled: true, intro: 'Oi', rules: R20, require_rules: true, channels: [], questions: [], resources: [] }), t);
    return { id };
  };
  const g2 = seedOld('900000000000000001');
  db.prepare('INSERT INTO member_onboarding(guild_id,user_id,rules_at,answers) VALUES(?,?,?,?)').run(g2.id, velho.id, Date.now() - 864e5, '{}');
  const adm = await call(ana.tok, 'GET', `/guilds/${g2.id}/onboarding`), mem = await call(beto.tok, 'GET', `/guilds/${g2.id}/onboarding`);
  ok(adm.config.rules.length === 16 && adm.config.rules_hidden.length === 4 && adm.config.rules_pick === true, 'servidor com 20 regras: o admin vê 16 visíveis, 4 ocultas e o aviso', adm.config);
  ok(mem.config.rules.length === 16 && !('rules_hidden' in mem.config), 'o membro vê só as 16 (as ocultas não aparecem)');
  ok(JSON.parse(db.prepare('SELECT data FROM guild_onboarding WHERE guild_id=?').get(g2.id).data).rules.length === 20, 'nada foi apagado no banco');
  ok((await call(velho.tok, 'POST', `/channels/${g2.id}c/messages`, { content: 'oi' })).status === 200, 'aceite feito antes continua valendo');
  ok((await call(ana.tok, 'PUT', `/guilds/${g2.id}/onboarding`, { ...adm.config, rules: R20.slice(0, 17), rules_hidden: R20.slice(17) })).status === 400, 'salvar com 17 regras visíveis: 400');
  const pick = [...R20.slice(4)], hid = R20.slice(0, 4);
  const sv = await call(ana.tok, 'PUT', `/guilds/${g2.id}/onboarding`, { ...adm.config, rules: pick, rules_hidden: hid });
  const after = await call(ana.tok, 'GET', `/guilds/${g2.id}/onboarding`);
  ok(sv.status === 200 && after.config.rules[0] === 'Regra 5' && after.config.rules_hidden.join() === hid.join() && !after.config.rules_pick, 'admin escolhe as 16 (as 4 primeiras ficam ocultas, guardadas)', after.config);

  // ---- tela
  browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
  for (const [w, hh] of [[1280, 860], [360, 780]]) {
    const tag = (s) => `${w} px · ${s}`, view = { width: w, height: hh, deviceScaleFactor: 1, ...(w === 360 ? { isMobile: true, hasTouch: true } : {}) };
    const u = await reg('tela' + w); await call(u.tok, 'POST', '/invites/' + inv.code);
    const P = await (await browser.createBrowserContext()).newPage(); await P.setViewport(view); P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, u.tok);
    await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap');
    // a 1ª visita abre a Boas-vindas sozinha (a pessoa ainda não concluiu): volta ao canal
    await P.evaluate((gid, c) => window.__lc.go(gid, c), g.id, ch); await sleep(1200); await P.evaluate((gid, c) => window.__lc.go(gid, c), g.id, ch);
    await P.waitForSelector('[data-k="rules-open"]', { timeout: 8000 }).catch(() => null);
    const bar = await P.evaluate(() => ({ t: document.querySelector('.onb-lock')?.textContent || '', wide: document.documentElement.scrollWidth <= innerWidth + 1 }));
    ok(/Ler e aceitar as regras/.test(bar.t) && bar.wide, tag('canal de texto: barra "Ler e aceitar as regras" no lugar do campo'), bar);
    await P.screenshot({ path: `${SH}/barra-texto-${w}.png` });
    // sala de voz: a barra embaixo e, ao tentar entrar, as regras antes da sala
    if (vc) {
      await P.evaluate((gid, c) => window.__lc.go(gid, c), g.id, vc); await sleep(600);
      const vbar = await P.evaluate(() => !!document.querySelector('.rules-vbar [data-k="rules-open"]'));
      ok(vbar, tag('sala de voz: barra "Ler e aceitar as regras"'));
      await P.screenshot({ path: `${SH}/barra-voz-${w}.png` });
      await P.evaluate((c) => window.__lc.import('userbar.js').then(m => m.joinVoice(c)), vc);
      await P.waitForSelector('.rules-modal', { timeout: 5000 }).catch(() => null);
      ok(await P.evaluate(() => !!document.querySelector('.rules-modal') && document.querySelectorAll('.rules-modal .onb-rule').length === 3), tag('entrar na sala sem aceitar: as regras aparecem antes'));
      await P.screenshot({ path: `${SH}/regras-antes-da-sala-${w}.png` });
      await P.keyboard.press('Escape'); await sleep(300);
      await P.evaluate((gid, c) => window.__lc.go(gid, c), g.id, ch); await P.waitForSelector('[data-k="rules-open"]', { timeout: 5000 }).catch(() => null);
    }
    await P.evaluate(() => document.querySelector('[data-k="rules-open"]').click());
    await P.waitForSelector('.rules-modal', { timeout: 5000 }).catch(() => null);
    const dis = await P.evaluate(() => document.querySelector('[data-k="rules-accept"]')?.disabled);
    await P.evaluate(() => document.querySelector('[data-k="rules-check"]').click());
    await P.screenshot({ path: `${SH}/janela-aceite-${w}.png` });
    await P.evaluate(() => document.querySelector('[data-k="rules-accept"]').click());
    await P.waitForFunction(() => !document.querySelector('.rules-modal') && !!document.querySelector('#composer-wrap textarea'), { timeout: 6000 }).catch(() => null);
    const after2 = await P.evaluate(() => ({ ta: !!document.querySelector('#composer-wrap textarea'), lock: !!document.querySelector('.onb-lock') }));
    ok(dis === true && after2.ta && !after2.lock, tag('aceitar na janela: o campo de mensagem volta'), { dis, after2 });
    await P.screenshot({ path: `${SH}/depois-do-aceite-${w}.png` });
    await P.close();
    // admin: aviso das regras ocultas e as de exemplo
    const Q = await (await browser.createBrowserContext()).newPage(); await Q.setViewport(view); Q.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    const g3 = seedOld('90000000000000' + w);
    await Q.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
    await Q.goto(BASE); await Q.waitForSelector('#rail .rail-wrap');
    await Q.evaluate(async (gid) => { const m = await window.__lc.import('nav.js'); m.openSettings('server', { gid, page: 'onboarding' }); }, g3.id);
    await Q.waitForSelector('.onbcfg-pick', { timeout: 6000 }).catch(() => null);
    const pk = await Q.evaluate(() => ({ n: document.querySelectorAll('[data-k="pick-rule"]').length, on: document.querySelectorAll('[data-k="pick-rule"]:checked').length, t: document.querySelector('.onbcfg-over b')?.textContent, wide: document.documentElement.scrollWidth <= innerWidth + 1 }));
    ok(pk.n === 20 && pk.on === 16 && /Escolha/.test(pk.t || '') && pk.wide, tag('Config. › Boas-vindas: aviso com as 20 regras, 16 marcadas'), pk);
    await Q.evaluate(() => document.querySelector('.onbcfg-over').scrollIntoView()); await Q.screenshot({ path: `${SH}/escolha-16-${w}.png` });
    await Q.close();
  }
  db.close();
} catch (e) { console.log('  FAIL', e.stack); fails++; }
await browser?.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
