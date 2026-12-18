// Servidores públicos (Config. do servidor › Acesso › "Público"; server/routes/invites.js, public/publicsrv.js): busca por
// nome e descrição, com páginas; entrada direta só com conta de 3 dias ou mais (a nova ainda entra por convite); banido não
// entra; 10 entradas por hora por pessoa e 30 por servidor; "Denunciar servidor" vai para o painel de admin; deixou de ser
// público, sai da busca. Tela a 1280 e 360 px.
// Uso: node scripts/servidores-publicos-test.mjs   (capturas em .testshots/servidores-publicos; BROWSER=caminho do Chrome/Edge)
// tempo-ci: 45
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium';
const SH = '.testshots/servidores-publicos';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('servidores-publicos', 3641, 41941);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => { const j = await r.json().catch(() => ({})); return Array.isArray(j) ? Object.assign(j, { http: r.status }) : { ...j, http: r.status }; });
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { n, tok: r.token, id: me.id }; };
let browser;
try {
  fs.mkdirSync(SH, { recursive: true });
  const db = new DatabaseSync('./.testdata-servidores-publicos/resenha.db');
  const ana = await reg('ana'), beto = await reg('beto'), velha = await reg('velha'), nova = await reg('nova'), ban = await reg('banido'), cheia = await reg('cheia'), outra = await reg('outra');
  const old = Date.now() - 5 * 864e5;
  for (const u of [beto, velha, ban, cheia, outra]) db.prepare('UPDATE users SET created_at=? WHERE id=?').run(old, u.id);
  db.prepare('UPDATE users SET created_at=? WHERE id=?').run(old - 864e5, ana.id); // a primeira conta é o administrador do site
  const g = await call(ana.tok, 'POST', '/guilds', { name: 'Clube de Xadrez' }), priv = await call(ana.tok, 'POST', '/guilds', { name: 'Turma do CS' });
  ok((await call(ana.tok, 'PATCH', `/guilds/${g.id}`, { description: 'Partidas de tabuleiro toda semana', access_mode: 'public' })).http === 200, 'dono deixa o servidor público (com descrição)');
  ok((await call(beto.tok, 'PATCH', `/guilds/${priv.id}`, { access_mode: 'public' })).http === 403, 'quem não gerencia não muda o acesso (403)');
  // busca
  const byName = await call(velha.tok, 'GET', '/public-guilds?q=xadrez'), byDesc = await call(velha.tok, 'GET', '/public-guilds?q=tabuleiro'), all = await call(velha.tok, 'GET', '/public-guilds');
  const it = byName.items?.[0];
  ok(it?.id === g.id && it.name === 'Clube de Xadrez' && it.description === 'Partidas de tabuleiro toda semana' && it.members === 1 && byDesc.items?.[0]?.id === g.id, 'busca por nome e por descrição: nome, descrição e membros', { byName, byDesc });
  ok(!all.items.some(x => x.id === priv.id), 'servidor só por convite não aparece na busca');
  const ins = db.prepare("INSERT INTO guilds(id,name,owner_id,access_mode) VALUES(?,?,?,'public')");
  for (let i = 0; i < 25; i++) ins.run('77000000000000' + String(i).padStart(4, '0'), `Pagina ${i}`, ana.id);
  const p0 = await call(velha.tok, 'GET', '/public-guilds?q=Pagina'), p1 = await call(velha.tok, 'GET', '/public-guilds?q=Pagina&page=1');
  ok(p0.items.length === 20 && p0.more === true && p1.items.length === 5 && p1.more === false, 'paginação: 20 por página, "mais" na primeira', { p0: p0.items.length, p1: p1.items.length });
  // entrar direto
  const j1 = await call(velha.tok, 'POST', `/public-guilds/${g.id}/join`);
  ok(j1.http === 200 && j1.id === g.id && !!db.prepare('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?').get(g.id, velha.id), 'conta de 5 dias entra direto, sem aprovação');
  const young = await call(nova.tok, 'POST', `/public-guilds/${g.id}/join`);
  ok(young.http === 403 && young.code === 'young' && /3 dias/.test(young.error) && /convite/.test(young.error), 'conta nova (menos de 3 dias) barrada, com mensagem clara', young);
  const inv = await call(ana.tok, 'POST', `/guilds/${g.id}/invites`, {});
  ok((await call(nova.tok, 'POST', '/invites/' + inv.code)).http === 200, 'conta nova ainda entra por convite');
  db.prepare('INSERT INTO bans(guild_id,user_id,created_at) VALUES(?,?,?)').run(g.id, ban.id, Date.now());
  ok((await call(ban.tok, 'POST', `/public-guilds/${g.id}/join`)).http === 403, 'banido não entra (403)');
  // limites por hora
  const pj = db.prepare('INSERT INTO public_joins(guild_id,user_id,at) VALUES(?,?,?)');
  for (let i = 0; i < 10; i++) pj.run('x' + i, cheia.id, Date.now() - 60e3);
  const lu = await call(cheia.tok, 'POST', `/public-guilds/${g.id}/join`);
  ok(lu.http === 429 && /10 servidores/.test(lu.error), '10 entradas por hora por pessoa: a 11ª dá 429', lu);
  const g30 = '770000000000000020';
  for (let i = 0; i < 30; i++) pj.run(g30, 'u' + i, Date.now() - 60e3);
  const lg = await call(outra.tok, 'POST', `/public-guilds/${g30}/join`);
  ok(lg.http === 429 && /na última hora/.test(lg.error), '30 entradas por hora por servidor: a 31ª dá 429', lg);
  db.prepare('UPDATE public_joins SET at=? WHERE user_id=?').run(Date.now() - 2 * 3600e3, cheia.id);
  ok((await call(cheia.tok, 'POST', `/public-guilds/${g.id}/join`)).http === 200, 'passada a hora, entra');
  // denúncia
  ok((await call(beto.tok, 'POST', `/public-guilds/${g.id}/report`, { reason: 'Spam de links' })).http === 200, 'denunciar servidor');
  ok((await call(beto.tok, 'POST', `/public-guilds/${g.id}/report`, { reason: 'de novo' })).http === 429, 'a mesma pessoa não denuncia o mesmo servidor 2 vezes no dia');
  const reps = await call(ana.tok, 'GET', '/admin/guild-reports');
  ok(reps.http === 200 && reps[0]?.guild_id === g.id && reps[0].reason === 'Spam de links' && reps[0].reporter === 'beto', 'a denúncia aparece no painel de admin do site', reps);
  ok((await call(beto.tok, 'GET', '/admin/guild-reports')).http === 403, 'quem não é admin do site não vê as denúncias');

  // ---- tela (a hora do limite por servidor já passou para as entradas acima)
  db.prepare('UPDATE public_joins SET at=? WHERE guild_id=?').run(Date.now() - 2 * 3600e3, g.id);
  browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
  for (const [w, hh] of [[1280, 860], [360, 780]]) {
    const tag = (s) => `${w} px · ${s}`, view = { width: w, height: hh, deviceScaleFactor: 1, ...(w === 360 ? { isMobile: true, hasTouch: true } : {}) };
    const u = await reg('tela' + w); db.prepare('UPDATE users SET created_at=? WHERE id=?').run(old, u.id);
    const P = await (await browser.createBrowserContext()).newPage(); await P.setViewport(view); P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, u.tok);
    await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap');
    await P.evaluate(() => window.__lc.import('rail.js').then(m => m.addServerModal()));
    await P.waitForSelector('.addsrv-card.explore', { timeout: 5000 }); await P.evaluate(() => document.querySelector('.addsrv-card.explore').click());
    await P.waitForSelector('.pub-q', { timeout: 5000 }); await P.type('.pub-q', 'xadrez');
    await P.waitForFunction(() => document.querySelectorAll('.pub-row').length === 1, { timeout: 5000 }).catch(() => null);
    const res = await P.evaluate(() => ({ n: document.querySelectorAll('.pub-row').length, t: document.querySelector('.pub-row')?.textContent || '', wide: document.documentElement.scrollWidth <= innerWidth + 1 }));
    ok(res.n === 1 && /Clube de Xadrez/.test(res.t) && /tabuleiro/.test(res.t) && /membros/.test(res.t) && /Denunciar/.test(res.t) && res.wide, tag('busca na tela: o servidor com descrição, membros, Entrar e Denunciar'), res);
    await P.screenshot({ path: `${SH}/busca-${w}.png` });
    await P.evaluate(() => document.querySelector('.pub-row [data-k="join"]').click());
    await P.waitForFunction((gid) => window.__lc.S.guilds.has(gid) && !document.querySelector('.pub'), { timeout: 6000 }, g.id).catch(() => null);
    const jr = await P.evaluate((gid) => ({ in: !!window.__lc.S.guilds?.has?.(gid), open: !!document.querySelector('.pub'), toast: document.querySelector('.toast')?.textContent || '' }), g.id);
    ok(jr.in && !jr.open, tag('"Entrar": entra no servidor e a janela fecha'), jr);
    await P.close();
    // dono: Config. › Acesso com "Público" marcado
    const A = await (await browser.createBrowserContext()).newPage(); await A.setViewport(view); A.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await A.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
    await A.goto(BASE); await A.waitForSelector('#rail .rail-wrap');
    await A.evaluate(async (gid) => { const m = await window.__lc.import('nav.js'); m.openSettings('server', { gid, page: 'access' }); }, g.id);
    await A.waitForSelector('.acc-opt', { timeout: 5000 }).catch(() => null);
    const acc = await A.evaluate(() => ({ n: document.querySelectorAll('.acc-opt').length, on: document.querySelector('.acc-opt.on')?.textContent || '' }));
    ok(acc.n === 3 && /Público/.test(acc.on), tag('Config. › Acesso: "Público" marcado (3 opções)'), acc);
    await A.screenshot({ path: `${SH}/acesso-${w}.png` });
    if (w === 1280) { // painel de admin do site: denúncias
      await A.keyboard.press('Escape'); await sleep(300);
      await A.evaluate(async () => { const m = await window.__lc.import('nav.js'); m.openSettings('servers'); });
      await A.waitForSelector('.pub-reprow', { timeout: 6000 }).catch(() => null);
      ok(/Spam de links/.test(await A.evaluate(() => document.querySelector('.pub-reports:not(.dm-reports)')?.textContent || '')), tag('painel de admin: a denúncia aparece em Servidores'));
      await A.screenshot({ path: `${SH}/denuncias-admin-${w}.png` });
    }
    await A.close();
  }
  // deixou de ser público: sai da busca e não entra direto
  ok((await call(ana.tok, 'PATCH', `/guilds/${g.id}`, { access_mode: 'invite' })).http === 200, 'dono volta para "Só por convite"');
  ok(!(await call(beto.tok, 'GET', '/public-guilds?q=xadrez')).items.length && (await call(beto.tok, 'POST', `/public-guilds/${g.id}/join`)).http === 403, 'deixou de ser público: sai da busca e não entra mais direto');
  db.close();
} catch (e) { console.log('  FAIL', e.stack); fails++; }
await browser?.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
