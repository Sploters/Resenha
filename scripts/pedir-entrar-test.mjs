// "Pedir para entrar" (Config. do servidor › Acesso; server/routes/invites.js, public/apply.js): o convite comum leva ao
// formulário (até 5 perguntas, respostas até 500); pendente não vê nada (403); revisam dono, Gerenciar servidor e Expulsar
// (os outros: 403); Aprovar, Recusar, Conversar; aviso do resultado; retirar e mandar outro; 24 h depois de recusa; 3 por
// dia; 1 pendente por servidor; teto de 100; banido não pede; convite de quem tem Expulsar pula o pedido; respostas apagadas
// 30 dias depois da decisão; pedidos antigos (I14) pendentes viram "expirado" com aviso. Tela a 1280 e 360 px.
// Uso: node scripts/pedir-entrar-test.mjs   (capturas em .testshots/pedir-entrar; BROWSER=caminho do Chrome/Edge)
// tempo-ci: 60
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium';
const SH = '.testshots/pedir-entrar';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const call = (BASE, tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => { const j = await r.json().catch(() => ({})); return Array.isArray(j) ? Object.assign(j, { status: r.status }) : { status: r.status, ...j }; });
let browser;
try {
  fs.mkdirSync(SH, { recursive: true });
  // ---- migração: pedido antigo pendente vira "expirado" e quem pediu recebe o aviso
  {
    const dir = './.testdata-pedir-mig'; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const boot = () => execFileSync(process.execPath, ['--input-type=module', '-e', "await import('./server/db.js'); process.exit(0)"], { env: { ...process.env, DATA_DIR: dir }, stdio: 'pipe', windowsHide: true });
    boot();
    const m = new DatabaseSync(dir + '/resenha.db'), now = Date.now();
    for (const [id, n] of [['u1', 'ped'], ['u2', 'amigo']]) m.prepare('INSERT INTO users(id,username,pass_hash,salt,created_at) VALUES(?,?,?,?,?)').run(id, n, 'x', 'x', now);
    m.prepare('INSERT INTO guilds(id,name,owner_id) VALUES(?,?,?)').run('g1', 'Antigo', 'u2');
    m.prepare("INSERT INTO join_requests(id,guild_id,from_id,to_id,state,created_at) VALUES('jr1','g1','u1','u2','pending',?)").run(now - 3600e3);
    m.close(); boot();
    const m2 = new DatabaseSync(dir + '/resenha.db');
    const st = m2.prepare("SELECT state FROM join_requests WHERE id='jr1'").get().state, nt = m2.prepare("SELECT * FROM notices WHERE user_id='u1'").all();
    m2.close(); fs.rmSync(dir, { recursive: true, force: true });
    ok(st === 'expired' && nt.length === 1 && nt[0].kind === 'join_mode_changed' && /Antigo/.test(nt[0].data), 'pedido antigo pendente vira "expirado" e quem pediu recebe um aviso (uma vez só)', { st, nt });
  }
  const BASE = await ownServer('pedir-entrar', 3611, 41911);
  const api = (...a) => call(BASE, ...a);
  const reg = async (n) => { const r = await api('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await api(r.token, 'PATCH', '/me', {}); return { n, tok: r.token, id: me.id }; };
  const db = new DatabaseSync('./.testdata-pedir-entrar/resenha.db');
  const ana = await reg('ana'), beto = await reg('beto'), mod = await reg('modi'), caio = await reg('caio'), dani = await reg('dani'), eva = await reg('eva');
  const g = await api(ana.tok, 'POST', '/guilds', { name: 'Clube' });
  const d = await api(ana.tok, 'POST', `/guilds/${g.id}/invites`, {});
  await api(beto.tok, 'POST', '/invites/' + d.code); await api(mod.tok, 'POST', '/invites/' + d.code);
  db.prepare("INSERT INTO roles(id,guild_id,name,perms,position) VALUES('rmod',?,'Mod',16,1)").run(g.id); // só Expulsar
  db.prepare("INSERT INTO member_roles(guild_id,user_id,role_id) VALUES(?,?,'rmod')").run(g.id, mod.id);
  const ch = db.prepare('SELECT id FROM channels WHERE guild_id=? AND type=0 ORDER BY position LIMIT 1').get(g.id).id;
  // ---- Acesso
  ok((await api(beto.tok, 'PATCH', `/guilds/${g.id}`, { access_mode: 'apply' })).status === 403, 'membro sem Gerenciar servidor não muda o acesso (403)');
  ok((await api(ana.tok, 'PATCH', `/guilds/${g.id}`, { apply_questions: ['1', '2', '3', '4', '5', '6'] })).status === 400, 'mais de 5 perguntas: 400');
  const QS = ['Como você conheceu o servidor?', 'Qual jogo você mais joga?'];
  ok((await api(ana.tok, 'PATCH', `/guilds/${g.id}`, { access_mode: 'apply', apply_questions: QS })).status === 200, 'dono liga "Pedir para entrar" com 2 perguntas');
  // ---- convite comum leva ao formulário, sem entrar
  const j = await api(caio.tok, 'POST', '/invites/' + d.code), peek = await api(caio.tok, 'GET', `/invites/${d.code}?peek=1`);
  ok(j.apply?.questions?.length === 2 && !j.id && peek.apply === true && !db.prepare('SELECT 1 x FROM members WHERE guild_id=? AND user_id=?').get(g.id, caio.id), 'convite comum: devolve o formulário (2 perguntas) e não põe no servidor', j);
  ok((await api(caio.tok, 'POST', `/guilds/${g.id}/applications`, { code: d.code, answers: ['oi'] })).status === 400, 'faltou resposta: 400');
  ok((await api(caio.tok, 'POST', `/guilds/${g.id}/applications`, { code: d.code, answers: ['oi', 'x'.repeat(501)] })).status === 400, 'resposta com 501 caracteres: 400');
  const usesBefore = db.prepare('SELECT uses FROM invites WHERE code=?').get(d.code).uses;
  const a1 = await api(caio.tok, 'POST', `/guilds/${g.id}/applications`, { code: d.code, answers: ['Pelo Beto', 'CS'] });
  ok(a1.application?.state === 'pending' && db.prepare('SELECT uses FROM invites WHERE code=?').get(d.code).uses === usesBefore + 1, 'pedido enviado (o uso do convite conta)', a1);
  ok((await api(caio.tok, 'POST', `/guilds/${g.id}/applications`, { code: d.code, answers: ['a', 'b'] })).status === 409, '1 pendente por servidor: o 2º dá 409');
  // ---- pendente não vê nada
  const pm = await api(caio.tok, 'GET', `/channels/${ch}/messages`), pmem = await api(caio.tok, 'GET', `/guilds/${g.id}/members`), pch = await api(caio.tok, 'POST', `/channels/${ch}/messages`, { content: 'oi' });
  ok(pm.status === 403 && pmem.status === 403 && pch.status === 403, 'pendente: 403 ao ler e mandar mensagens nos canais e na lista de membros', { pm: pm.status, pmem: pmem.status, pch: pch.status });
  const mine = await api(caio.tok, 'GET', '/applications');
  ok(mine.length === 1 && mine[0].answers?.[1]?.a === 'CS', 'pendente vê o próprio pedido (com as respostas)');
  // ---- quem revisa
  ok((await api(beto.tok, 'GET', `/guilds/${g.id}/applications`)).status === 403 && (await api(beto.tok, 'GET', `/applications/${a1.application.id}`)).status === 403, 'membro comum não vê os pedidos nem as respostas (403)');
  ok((await api(beto.tok, 'POST', `/applications/${a1.application.id}/approve`)).status === 403 && (await api(beto.tok, 'POST', `/applications/${a1.application.id}/dm`)).status === 403, 'membro comum não aprova nem abre a conversa (403)');
  const rv = await api(mod.tok, 'GET', `/guilds/${g.id}/applications`);
  ok(rv.count === 1 && rv.applications[0].answers[0].q === QS[0] && rv.applications[0].account_created_at > 0 && rv.applications[0].created_at > 0, 'quem tem Expulsar vê o pedido: respostas, data da conta e do pedido', rv);
  const dm = await api(mod.tok, 'POST', `/applications/${a1.application.id}/dm`);
  ok(dm.dm?.id && db.prepare('SELECT dm_id FROM applications WHERE id=?').get(a1.application.id).dm_id === dm.dm.id, 'Conversar abre a DM ligada ao pedido');
  // ---- recusa, aviso e 24 h
  ok((await api(ana.tok, 'POST', `/applications/${a1.application.id}/reject`)).application?.state === 'rejected', 'dono recusa');
  ok((await api(caio.tok, 'GET', '/notices')).some(n => n.kind === 'application_rejected'), 'quem pediu recebe o aviso da recusa');
  const again = await api(caio.tok, 'POST', `/guilds/${g.id}/applications`, { code: d.code, answers: ['a', 'b'] });
  ok(again.status === 429 && /24|hora/.test(again.error), 'depois da recusa: espera de 24 h', again);
  db.prepare('UPDATE applications SET decided_at=? WHERE id=?').run(Date.now() - 25 * 3600e3, a1.application.id);
  const a2 = await api(caio.tok, 'POST', `/guilds/${g.id}/applications`, { code: d.code, answers: ['de novo', 'CS'] });
  ok(a2.application?.state === 'pending', 'passadas 24 h, pede de novo', a2);
  ok((await api(caio.tok, 'DELETE', `/applications/${a2.application.id}`)).status === 200 && (await api(mod.tok, 'GET', `/guilds/${g.id}/applications?count=1`)).count === 0, 'quem pediu retira o pedido (a contagem volta a 0)');
  const a3 = await api(caio.tok, 'POST', `/guilds/${g.id}/applications`, { code: d.code, answers: ['3', 'CS'] });
  ok(a3.application?.state === 'pending', 'retirou e mandou outro (3º do dia)');
  await api(caio.tok, 'DELETE', `/applications/${a3.application.id}`);
  const a4 = await api(caio.tok, 'POST', `/guilds/${g.id}/applications`, { code: d.code, answers: ['4', 'CS'] });
  ok(a4.status === 429 && /3 pedidos/.test(a4.error), '4º pedido no mesmo dia: 429', a4);
  db.prepare('UPDATE applications SET created_at=? WHERE user_id=?').run(Date.now() - 25 * 3600e3, caio.id);
  const a5 = await api(caio.tok, 'POST', `/guilds/${g.id}/applications`, { code: d.code, answers: ['5', 'CS'] });
  ok((await api(mod.tok, 'POST', `/applications/${a5.application.id}/approve`)).application?.state === 'approved' && (await api(caio.tok, 'GET', `/guilds/${g.id}/members`)).status === 200, 'Expulsar aprova: a pessoa entra e passa a ver o servidor');
  ok((await api(caio.tok, 'GET', '/notices')).some(n => n.kind === 'application_approved'), 'quem pediu recebe o aviso da aprovação');
  ok(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE guild_id=? AND action IN ('application_approve','application_reject')").get(g.id)?.n === 2, 'aprovar e recusar ficam na auditoria');
  // ---- respostas apagadas 30 dias depois da decisão
  db.prepare('UPDATE applications SET decided_at=? WHERE id=?').run(Date.now() - 31 * 864e5, a1.application.id);
  const old = await api(ana.tok, 'GET', `/applications/${a1.application.id}`);
  ok(old.application?.answers_deleted === true && !old.application.answers.length && db.prepare('SELECT answers FROM applications WHERE id=?').get(a1.application.id).answers === null, 'respostas apagadas 30 dias depois da decisão', old);
  // ---- banido
  db.prepare('INSERT INTO bans(guild_id,user_id,created_at) VALUES(?,?,?)').run(g.id, dani.id, Date.now());
  ok((await api(dani.tok, 'POST', '/invites/' + d.code)).status === 403 && (await api(dani.tok, 'POST', `/guilds/${g.id}/applications`, { code: d.code, answers: ['a', 'b'] })).status === 403, 'banido não pede (403)');
  // ---- convite que pula o pedido
  ok((await api(beto.tok, 'POST', `/guilds/${g.id}/invites`, { new: true, skip_apply: true })).status === 403, 'sem Expulsar, não cria convite que pula o pedido (403)');
  const sk = await api(mod.tok, 'POST', `/guilds/${g.id}/invites`, { new: true, skip_apply: true });
  const je = await api(eva.tok, 'POST', '/invites/' + sk.code);
  ok(sk.skip_apply === 1 && je.id === g.id && !je.apply, 'convite de quem tem Expulsar com "Entra direto": entra sem pedido', { sk, je });
  // ---- teto de 100 pendentes
  const now = Date.now(), insU = db.prepare('INSERT INTO users(id,username,pass_hash,salt,created_at) VALUES(?,?,?,?,?)'), insA = db.prepare("INSERT INTO applications(id,guild_id,user_id,state,answers,created_at) VALUES(?,?,?,'pending','[]',?)");
  for (let i = 0; i < 100; i++) { insU.run('fx' + i, 'falso' + i, 'x', 'x', now); insA.run('ax' + i, g.id, 'fx' + i, now); }
  const fabi = await reg('fabi'), cap = await api(fabi.tok, 'POST', `/guilds/${g.id}/applications`, { code: d.code, answers: ['a', 'b'] });
  ok(cap.status === 409 && /pedidos demais/.test(cap.error), 'teto de 100 pendentes por servidor, com mensagem clara', cap);
  db.prepare("DELETE FROM applications WHERE id LIKE 'ax%'").run();

  // ---- tela
  browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
  for (const [w, hh] of [[1280, 860], [360, 780]]) {
    const ctx = await browser.createBrowserContext(), ctx2 = await browser.createBrowserContext();
    const tag = (s) => `${w} px · ${s}`, view = { width: w, height: hh, deviceScaleFactor: 1, ...(w === 360 ? { isMobile: true, hasTouch: true } : {}) };
    const who = await reg('novo' + w);
    // quem pede: abre o convite, responde e envia
    const P = await ctx.newPage(); await P.setViewport(view); P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, who.tok);
    await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap');
    await P.evaluate((c) => window.__lc.import('rail.js').then(m => m.joinInvite(c)), d.code);
    await P.waitForSelector('.apl-a', { timeout: 6000 }).catch(() => null);
    const form = await P.evaluate(() => ({ n: document.querySelectorAll('.apl-a').length, wide: document.documentElement.scrollWidth <= innerWidth + 1, q: document.querySelector('.apl-q b')?.textContent }));
    ok(form.n === 2 && form.q === QS[0] && form.wide, tag('o convite abre o formulário com as 2 perguntas'), form);
    await P.type('.apl-a[data-i="0"]', 'Vi no Discord da faculdade'); await P.type('.apl-a[data-i="1"]', 'Valorant');
    await P.screenshot({ path: `${SH}/formulario-${w}.png` });
    await P.evaluate(() => [...document.querySelectorAll('.modal .mf .btn')].find(b => b.textContent === 'Enviar pedido').click());
    await P.waitForFunction(() => /Seu pedido/.test(document.querySelector('.modal h2')?.textContent || ''), { timeout: 6000 }).catch(() => null);
    const sent = await P.evaluate(() => document.querySelector('.modal')?.textContent || '');
    ok(/Esperando resposta/.test(sent) && /Valorant/.test(sent) && /Retirar pedido/.test(sent), tag('enviado: "Seu pedido" com a situação, as respostas e "Retirar pedido"'), sent.slice(0, 200));
    await P.screenshot({ path: `${SH}/pedido-enviado-${w}.png` });
    // quem revisa: aviso na lista de membros (1280) e a revisão
    const A = await ctx2.newPage(); await A.setViewport(view); A.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await A.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
    await A.goto(BASE); await A.waitForSelector('#rail .rail-wrap');
    await A.evaluate((gid, c) => window.__lc.go(gid, c), g.id, ch);
    if (w === 1280) {
      await A.waitForSelector('.mem-apps', { timeout: 6000 }).catch(() => null);
      ok(/1 pedido para entrar/.test(await A.evaluate(() => document.querySelector('.mem-apps')?.textContent || '')), tag('aviso "1 pedido para entrar" na lista de membros'));
      await A.screenshot({ path: `${SH}/aviso-membros-${w}.png` });
      await A.evaluate(() => document.querySelector('.mem-apps').click());
    } else await A.evaluate((gid) => window.__lc.import('apply.js').then(m => m.reviewModal(gid)), g.id);
    await A.waitForSelector('.apl-card', { timeout: 6000 }).catch(() => null);
    const card = await A.evaluate(() => ({ t: document.querySelector('.apl-card')?.textContent || '', btns: [...document.querySelectorAll('.apl-card .btn')].map(b => b.textContent), wide: document.documentElement.scrollWidth <= innerWidth + 1 }));
    ok(/Valorant/.test(card.t) && /Conta criada em/.test(card.t) && /Pediu em/.test(card.t) && card.btns.join() === 'Aprovar,Recusar,Conversar' && card.wide, tag('revisão: respostas, datas e Aprovar/Recusar/Conversar'), card);
    await A.screenshot({ path: `${SH}/revisao-${w}.png` });
    await A.evaluate(() => document.querySelector('.apl-card [data-k="approve"]').click());
    await P.waitForFunction(() => /Pedido aprovado/.test(document.body.textContent), { timeout: 6000 }).catch(() => null);
    const inP = await P.evaluate((gid) => ({ notice: /Pedido aprovado/.test(document.body.textContent), member: window.__lc.S.guilds.has(gid) }), g.id);
    ok(inP.notice && inP.member, tag('aprovado: quem pediu recebe o aviso e o servidor aparece'), inP);
    await P.screenshot({ path: `${SH}/aviso-aprovado-${w}.png` });
    // Config. › Acesso
    await A.keyboard.press('Escape'); await sleep(300);
    await A.evaluate(async (gid) => { const m = await window.__lc.import('nav.js'); m.openSettings('server', { gid, page: 'access' }); }, g.id);
    await A.waitForSelector('.acc-q input', { timeout: 5000 }).catch(() => null);
    const acc = await A.evaluate(() => ({ n: document.querySelectorAll('.acc-opt').length, on: document.querySelector('.acc-opt.on')?.textContent || '', qs: [...document.querySelectorAll('.acc-q input')].map(i => i.value) }));
    ok(acc.n === 3 && /Pedir para entrar/.test(acc.on) && acc.qs.join('|') === QS.join('|'), tag('Config. › Acesso: "Pedir para entrar" marcado, com as perguntas'), acc);
    await A.screenshot({ path: `${SH}/acesso-${w}.png` });
    await ctx.close(); await ctx2.close();
  }
  db.close();
} catch (e) { console.log('  FAIL', e.stack); fails++; }
await browser?.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
