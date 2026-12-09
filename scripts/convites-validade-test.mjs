// Convites com validade e limite de usos (server/routes/invites.js, public/invopts.js) e Config. do servidor › Acesso:
// padrão 7 dias sem limite; opções válidas só as da lista; convite de antes sem validade nem limite; vencido e esgotado
// com mensagem clara (API, cartão no chat); contagem certa com várias entradas ao mesmo tempo; quem já é membro ainda vê o
// cartão; "Convidar" mostra a validade e gera outro link com a escolha; modo de acesso salvo (só "Só por convite").
// Uso: node scripts/convites-validade-test.mjs   (capturas em .testshots/convites-validade; BROWSER=caminho do Chrome/Edge)
// tempo-ci: 40
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium';
const SH = '.testshots/convites-validade';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('convites-validade', 3593, 41893);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { n, tok: r.token, id: me.id }; };
let browser;
try {
  fs.mkdirSync(SH, { recursive: true });
  const ana = await reg('ana'), beto = await reg('beto'), caio = await reg('caio');
  const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma' });
  // padrão: 7 dias, sem limite; "Convidar" de novo reaproveita o mesmo
  const t0 = Date.now(), d = await call(ana.tok, 'POST', `/guilds/${g.id}/invites`, {});
  ok(d.code && d.max_uses === 0 && Math.abs(d.expires_at - (t0 + 7 * 864e5)) < 60e3, 'convite padrão: 7 dias, sem limite de usos', d);
  ok((await call(ana.tok, 'POST', `/guilds/${g.id}/invites`, {})).code === d.code, '"Convidar" de novo reaproveita o convite que ainda vale');
  ok((await call(ana.tok, 'POST', `/guilds/${g.id}/invites`, { new: true, max_age: 999 })).status === 400 && (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`, { new: true, max_uses: 3 })).status === 400, 'validade e limite fora da lista: 400');
  // 1 uso: o 1º entra, o 2º recebe a mensagem clara
  const one = await call(ana.tok, 'POST', `/guilds/${g.id}/invites`, { new: true, max_age: 3600, max_uses: 1 });
  ok(one.max_uses === 1 && one.expires_at - Date.now() <= 3600e3 && one.expires_at - Date.now() > 3500e3, 'convite de 1 hora e 1 uso', one);
  ok((await call(ana.tok, 'POST', `/guilds/${g.id}/invites`, {})).code === d.code, 'convite com limite não é reaproveitado no "Convidar"');
  ok((await call(beto.tok, 'POST', '/invites/' + one.code)).status === 200, 'beto entra pelo convite de 1 uso');
  const used = await call(caio.tok, 'POST', '/invites/' + one.code), usedGet = await call(caio.tok, 'GET', '/invites/' + one.code), usedPeek = await call(caio.tok, 'GET', `/invites/${one.code}?peek=1`);
  ok(used.status === 410 && /usado o número máximo/.test(used.error) && usedGet.status === 410 && usedPeek.gone && usedPeek.reason === 'used', 'esgotado: 410 com "já foi usado o número máximo de vezes" (e o cartão sabe o motivo)', { used, usedPeek });
  ok((await call(beto.tok, 'GET', '/invites/' + one.code)).status === 200, 'quem já é membro ainda vê o convite esgotado (vai para o servidor)');
  // vencido
  const exp = await call(ana.tok, 'POST', `/guilds/${g.id}/invites`, { new: true, max_age: 1800 });
  const db = new DatabaseSync('./.testdata-convites-validade/resenha.db');
  db.prepare('UPDATE invites SET expires_at=? WHERE code=?').run(Date.now() - 1000, exp.code);
  // convite de antes da mudança: sem validade nem limite
  db.prepare('INSERT INTO invites(code,guild_id,creator_id,uses,created_at) VALUES(?,?,?,0,?)').run('antigo1', g.id, ana.id, Date.now() - 400 * 864e5);
  const ex = await call(caio.tok, 'POST', '/invites/' + exp.code), exPeek = await call(caio.tok, 'GET', `/invites/${exp.code}?peek=1`);
  ok(ex.status === 410 && /expirou/.test(ex.error) && exPeek.reason === 'expired', 'vencido: 410 com "Este convite expirou"', { ex, exPeek });
  // várias entradas ao mesmo tempo num convite de 5 usos: entram 5, nem mais nem menos
  const five = await call(ana.tok, 'POST', `/guilds/${g.id}/invites`, { new: true, max_uses: 5 });
  const many = []; for (let i = 0; i < 8; i++) many.push(await reg('p' + i));
  const rs = await Promise.all(many.map(u => call(u.tok, 'POST', '/invites/' + five.code)));
  const in5 = rs.filter(r => r.status === 200).length, row = db.prepare('SELECT uses FROM invites WHERE code=?').get(five.code);
  ok(in5 === 5 && row.uses === 5 && rs.filter(r => r.status === 410).length === 3, '8 pessoas ao mesmo tempo num convite de 5 usos: entram 5, as outras 3 recebem "já foi usado"', { in5, uses: row.uses, st: rs.map(r => r.status) });
  ok((await call(caio.tok, 'POST', '/invites/antigo1')).status === 200, 'convite de antes (sem validade nem limite) continua valendo');
  const list = Object.values(await call(ana.tok, 'GET', `/guilds/${g.id}/invites`)).filter(x => x && typeof x === 'object');
  ok(list.length >= 3 && list.every(i => 'max_uses' in i && 'expires_at' in i), 'a lista de convites traz validade e limite');
  // Acesso
  ok((await call(beto.tok, 'PATCH', `/guilds/${g.id}`, { access_mode: 'invite' })).status === 403, 'Acesso: membro sem Gerenciar servidor não muda (403)');
  ok((await call(ana.tok, 'PATCH', `/guilds/${g.id}`, { access_mode: 'publico' })).status === 400, 'Acesso: modo desconhecido recusado');
  ok((await call(ana.tok, 'PATCH', `/guilds/${g.id}`, { access_mode: 'invite' })).status === 200 && db.prepare('SELECT access_mode FROM guilds WHERE id=?').get(g.id).access_mode === 'invite', 'Acesso: "Só por convite" salvo no banco (o padrão)');
  db.close();

  // ---- tela
  browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
  for (const [w, hh] of [[1280, 860], [360, 780]]) {
    const P = await (await browser.createBrowserContext()).newPage(); await P.setViewport({ width: w, height: hh, deviceScaleFactor: 1, ...(w === 360 ? { isMobile: true, hasTouch: true } : {}) });
    P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
    await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap');
    await P.evaluate(async (gid) => { const m = await window.__lc.import('rail.js'); await m.inviteModal(window.__lc.S.guilds.get(gid)); }, g.id);
    await P.waitForSelector('.inv-desc', { timeout: 5000 });
    const before = await P.evaluate(() => document.querySelector('.inv-desc').textContent);
    ok(/expira em 7 dias/.test(before), `${w} px · "Convidar": o link mostra que expira em 7 dias`, before);
    await P.evaluate(() => document.querySelector('.inv-editbtn').click()); await sleep(150);
    await P.select('.inv-edit select[data-k="max_age"]', '1800'); await P.select('.inv-edit select[data-k="max_uses"]', '10');
    await P.evaluate(() => document.querySelector('[data-k="regen"]').click()); await sleep(600);
    const after = await P.evaluate(() => ({ t: document.querySelector('.inv-desc').textContent, link: document.querySelector('.inv-copy input').value, wide: document.querySelector('.modal').scrollWidth <= document.querySelector('.modal').clientWidth + 1 }));
    ok(/expira em 30 minutos/.test(after.t) && /10 pessoas/.test(after.t) && !after.link.endsWith(d.code) && after.wide, `${w} px · "Editar link de convite": novo link de 30 minutos e 10 usos`, after);
    await P.screenshot({ path: `${SH}/convidar-${w}.png` });
    await P.keyboard.press('Escape'); await sleep(300);
    await P.evaluate(async (gid) => { const m = await window.__lc.import('nav.js'); m.openSettings('server', { gid, page: 'access' }); }, g.id);
    await P.waitForSelector('.acc-opt', { timeout: 5000 }).catch(() => null);
    const acc = await P.evaluate(() => ({ on: document.querySelector('.acc-opt.on')?.textContent || '', n: document.querySelectorAll('.acc-opt').length }));
    ok(acc.n === 2 && /Só por convite/.test(acc.on), `${w} px · Config. › Acesso: "Só por convite" marcado`, acc);
    await P.screenshot({ path: `${SH}/acesso-${w}.png` });
    await P.keyboard.press('Escape'); await sleep(300);
    if (w === 1280) { // cartão no chat de um convite vencido e de um esgotado (vistos por quem não é membro: a Ana não é membro de outro servidor)
      const g2 = await call(beto.tok, 'POST', '/guilds', { name: 'Outro' }), e2 = await call(beto.tok, 'POST', `/guilds/${g2.id}/invites`, { new: true, max_uses: 1 });
      await call(caio.tok, 'POST', '/invites/' + e2.code);
      const ch = (await call(ana.tok, 'GET', `/guilds/${g.id}`)).channels?.find(c => c.type === 0) || (await P.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0), g.id));
      await call(ana.tok, 'POST', `/channels/${ch.id}/messages`, { content: `${BASE}/invite/${e2.code}` });
      await P.evaluate((gid, c) => window.__lc.go(gid, c), g.id, ch.id); await P.waitForSelector('.invcard.bad', { timeout: 6000 }).catch(() => null);
      const card = await P.evaluate(() => document.querySelector('.invcard.bad')?.textContent || '');
      ok(/Convite esgotado/.test(card) && /Peça um novo/.test(card), 'chat: cartão de convite esgotado diz o motivo', card);
    }
    await P.close();
  }
} catch (e) { console.log('  FAIL', e.stack); fails++; }
await browser?.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
