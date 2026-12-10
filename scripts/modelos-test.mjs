// Modelos do Resenha (server/templates.js, public/templates.js): gerar o link (só Gerenciar servidor), "Sincronizar" quando
// o servidor muda, apagar, prévia e "Criar servidor a partir de um modelo". O servidor novo tem a mesma estrutura (cargos,
// categorias, canais, permissões, fórum, @everyone) e nada de dados: sem mensagens, membros, convites, posts, senha de sala.
// Pela API e na tela a 1280 e a 360 px. Uso: node scripts/modelos-test.mjs
// tempo-ci: 70
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const DATA = './.testdata-modelos';
fs.mkdirSync('.testshots', { recursive: true });
const BASE = await ownServer('modelos', 3747, 41947, { DISCOVER_OFF: '1' });
const raw = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined });
const api = (tok, m, p, b) => raw(tok, m, p, b).then(r => r.json());
const st = (tok, m, p, b) => raw(tok, m, p, b).then(r => r.status);
const reg = async (n) => { const r = await api('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await api(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const q = (sql, ...a) => { const db = new DatabaseSync(DATA + '/resenha.db'); try { return db.prepare(sql).all(...a); } finally { db.close(); } };
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--window-size=1280,800'] });
try {
  const [dono, mod, bia, eva] = [await reg('dono'), await reg('modera'), await reg('bia'), await reg('eva')];
  const g = await api(dono.tok, 'POST', '/guilds', { name: 'Time de CS' });
  for (const u of [mod, bia]) { const code = (await api(dono.tok, 'POST', `/guilds/${g.id}/invites`, { new: true })).code; await api(u.tok, 'POST', '/invites/' + code); }
  // estrutura de origem: cargos, categoria colorida, regras só leitura, sala com limite e senha, fórum, anúncios, modo lento
  const rMod = await api(dono.tok, 'POST', `/guilds/${g.id}/roles`, { name: 'Moderação', perms: 64, color: '#e67e22' });
  await raw(dono.tok, 'PATCH', `/guilds/${g.id}/members/${mod.id}`, { roles: [rMod.id] });
  const ch = async (name, type, parent_id, extra) => { const id = (await api(dono.tok, 'POST', `/guilds/${g.id}/channels`, { name, type, parent_id })).id; if (extra) await raw(dono.tok, 'PATCH', `/channels/${id}`, extra); return id; };
  const cat = await ch('Mapas', 4); await raw(dono.tok, 'PATCH', `/channels/${cat}`, { color: '#3ba55c', emoji: '🗺️' });
  const regras = await ch('regras', 0, null, { topic: 'Leia antes', slowmode: 30 });
  await raw(dono.tok, 'PUT', `/channels/${regras}/perms`, { overwrites: [{ target: 'everyone', allow: 0, deny: 1 }, { target: rMod.id, allow: 1, deny: 0 }] });
  const sala = await ch('Mirage', 2, cat, { user_limit: 5, password: 'segredo' });
  const forum = await ch('estrategias', 15, cat); await raw(dono.tok, 'PATCH', `/forums/${forum}`, { requireTag: true, archiveAfter: 864e5, layout: 'gallery' });
  await ch('avisos', 5);
  const pv = await api(dono.tok, 'POST', `/guilds/${g.id}/private`); // @everyone zerado + Membro
  await api(bia.tok, 'POST', `/channels/${regras}/messages`, { content: 'mensagem que não pode ir' }).catch(() => { });
  await api(dono.tok, 'POST', `/channels/${regras}/messages`, { content: 'regra 1' });
  await api(dono.tok, 'POST', `/forums/${forum}/posts`, { title: 'Post que não vai', tags: ['t1'] });
  ok(!!pv.role_id, 'origem montada (privada, com Membro)');

  console.log('Quem pode');
  for (const [u, n] of [[bia, 'membro'], [mod, 'Gerenciar cargos sem Gerenciar servidor'], [eva, 'quem não está no servidor']])
    ok(await st(u.tok, 'POST', `/guilds/${g.id}/template`, {}) === 403 && await st(u.tok, 'GET', `/guilds/${g.id}/template`) === 403, `${n}: não gera nem vê o modelo`);
  ok(await st('', 'GET', `/guilds/${g.id}/template`) === 401, 'sem login: 401');
  ok(await api(dono.tok, 'GET', `/guilds/${g.id}/template`) === null, 'sem modelo ainda');
  const t = await api(dono.tok, 'POST', `/guilds/${g.id}/template`, { name: 'Time de CS (modelo)', description: 'Salas por mapa' });
  ok(/^[A-Za-z0-9]{12}$/.test(t.code || '') && t.dirty === false && t.counts.roles === 2 && t.counts.categories === 3, 'dono gera: código de 12, em dia, contagens', t);
  ok(await st(dono.tok, 'POST', `/guilds/${g.id}/template`, {}) === 409, 'segundo modelo no mesmo servidor: 409');

  console.log('Sincronizar');
  await raw(dono.tok, 'PATCH', `/channels/${regras}`, { name: 'regras-do-time' });
  ok((await api(dono.tok, 'GET', `/guilds/${g.id}/template`)).dirty === true, 'mudou um canal: aparece "mudou"');
  ok((await api(dono.tok, 'GET', `/templates/${t.code}`)).channels.some(c => c.name === 'regras'), 'antes de sincronizar, o link ainda tem a estrutura antiga');
  const ts = await api(dono.tok, 'PUT', `/guilds/${g.id}/template`, { name: 'Time de CS (modelo)', description: 'Salas por mapa e regras' });
  ok(ts.dirty === false && ts.code === t.code && (await api(dono.tok, 'GET', `/templates/${t.code}`)).channels.some(c => c.name === 'regras-do-time'), 'Sincronizar: mesmo link, estrutura nova, em dia');
  await api(dono.tok, 'POST', `/channels/${regras}/messages`, { content: 'mensagem nova' });
  ok((await api(dono.tok, 'GET', `/guilds/${g.id}/template`)).dirty === false, 'mensagem nova não conta como mudança');

  console.log('Prévia e usar');
  ok(await st(eva.tok, 'GET', '/templates/naoexiste123') === 404 && await st(eva.tok, 'GET', '/templates/x') === 404, 'código que não existe: 404');
  ok(await st('', 'GET', `/templates/${t.code}`) === 401, 'prévia exige login');
  const prevRaw = await (await raw(eva.tok, 'GET', `/templates/${t.code}`)).text(), prev = JSON.parse(prevRaw);
  const ids = [g.id, regras, sala, forum, cat, rMod.id, pv.role_id, dono.id, bia.id, mod.id];
  ok(prev.private === true && prev.roles.length === 2 && prev.channels.length >= 5 && !ids.some(id => prevRaw.includes(id)) && !/mensagem|regra 1|Post que/.test(prevRaw), 'prévia: nomes de cargos e canais, servidor privado, sem ids nem conteúdo', { roles: prev.roles, n: prev.channels.length });
  const used = await api(eva.tok, 'POST', `/templates/${t.code}/use`, { name: 'Meu time' });
  ok(!!used.id, 'eva cria um servidor a partir do modelo', used);
  const ng = q('SELECT * FROM guilds WHERE id=?', used.id)[0];
  ok(ng.name === 'Meu time' && ng.owner_id === eva.id && ng.everyone_perms === 0 && ng.everyone_view === 0 && ng.invite_all === 0 && ng.access_mode === 'invite', 'servidor novo: nome, eva dona, @everyone como na origem (nem vê os canais), acesso padrão', ng);
  { const u2 = await api(eva.tok, 'POST', `/templates/${t.code}/use`, {}); ok(q('SELECT name FROM guilds WHERE id=?', u2.id)[0]?.name === 'Time de CS (modelo)', 'sem nome: o servidor novo leva o nome do modelo', u2); }
  ok(q('SELECT user_id FROM members WHERE guild_id=?', used.id).map(r => r.user_id).join() === eva.id, 'membros: só a eva');
  ok(q('SELECT COUNT(*) n FROM messages m JOIN channels c ON c.id=m.channel_id WHERE c.guild_id=?', used.id)[0].n === 0, 'nenhuma mensagem');
  ok(q('SELECT COUNT(*) n FROM forum_posts WHERE guild_id=?', used.id)[0].n === 0 && q('SELECT COUNT(*) n FROM invites WHERE guild_id=?', used.id)[0].n === 0 && q('SELECT COUNT(*) n FROM member_roles WHERE guild_id=?', used.id)[0].n === 0, 'nenhum post, convite nem cargo dado a alguém');
  const roles = q('SELECT name,color,perms,ch_allow FROM roles WHERE guild_id=? ORDER BY position DESC', used.id), oroles = q('SELECT name,color,perms,ch_allow FROM roles WHERE guild_id=? ORDER BY position DESC', g.id);
  ok(JSON.stringify(roles) === JSON.stringify(oroles), 'cargos iguais (nome, cor, permissões, nos canais, ordem)', { roles, oroles });
  const nch = q('SELECT * FROM channels WHERE guild_id=? AND type<>11 ORDER BY position', used.id), by = (n) => nch.find(c => c.name === n);
  ok(by('Mapas')?.type === 4 && by('Mapas').color === '#3ba55c' && by('Mirage')?.parent_id === by('Mapas').id && by('Mirage').user_limit === 5, 'categoria com cor; sala dentro dela com o limite');
  ok(!by('Mirage').voice_locked && q('SELECT COUNT(*) n FROM voice_pass WHERE channel_id=?', by('Mirage').id)[0].n === 0, 'a senha da sala não vem');
  ok(by('regras-do-time')?.topic === 'Leia antes' && by('regras-do-time').slowmode === 30, 'tópico e modo lento');
  const nrMod = q("SELECT id FROM roles WHERE guild_id=? AND name='Moderação'", used.id)[0].id;
  const ows = q('SELECT target,allow,deny FROM channel_perms WHERE channel_id=? ORDER BY target', by('regras-do-time').id);
  ok(ows.length === 2 && ows.some(o => o.target === 'everyone' && o.deny === 1) && ows.some(o => o.target === nrMod && o.allow === 1), 'permissões do canal com os cargos novos', ows);
  const fcfg = JSON.parse(by('estrategias').forum || '{}');
  ok(fcfg.requireTag === true && fcfg.archiveAfter === 864e5 && fcfg.layout === 'gallery' && fcfg.tags.length === 4, 'fórum com tags e ajustes', fcfg);
  ok(nch.some(c => c.name === 'avisos' && c.type === 5), 'canal de anúncios');
  ok((await api(dono.tok, 'GET', `/guilds/${g.id}/template`)).uses === 2, 'o modelo conta os 2 usos');
  ok(q('SELECT COUNT(*) n FROM messages m JOIN channels c ON c.id=m.channel_id WHERE c.guild_id=?', g.id)[0].n >= 2, 'a origem continua com as mensagens dela');

  console.log('Apagar');
  ok(await st(bia.tok, 'DELETE', `/guilds/${g.id}/template`) === 403, 'membro não apaga');
  ok(await st(dono.tok, 'DELETE', `/guilds/${g.id}/template`) === 200 && await st(eva.tok, 'GET', `/templates/${t.code}`) === 404 && await st(eva.tok, 'POST', `/templates/${t.code}/use`, {}) === 404, 'dono apaga: o link para de funcionar');
  ok(q('SELECT COUNT(*) n FROM guilds WHERE id IN (?,?)', g.id, used.id)[0].n === 2, 'origem e cópia continuam');

  // ---------- tela ----------
  const page = async (u, w, hgt) => {
    const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: w, height: hgt });
    p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await p.evaluateOnNewDocument((tk) => { localStorage.lc_token = tk; }, u.tok);
    await p.goto(BASE + '/'); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 30000 }); await sleep(500);
    return p;
  };
  const overflowX = (p) => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  console.log('Tela');
  for (const [w, hgt] of [[1280, 800], [360, 780]]) {
    const p = await page(dono, w, hgt);
    await p.evaluate(async (gid) => { const m = await window.__lc.import('nav.js'); m.openSettings('server', { gid }); }, g.id); await sleep(700);
    await p.evaluate(() => document.querySelector('#settings .ni[data-k="template"]').click());
    const hasBtn = await p.waitForSelector('[data-k="tpl-create"], [data-k="tpl-copy"]', { timeout: 6000 }).then(() => true, () => false);
    ok(hasBtn, `${w} px: Config. do servidor › Modelo do servidor`);
    if (await p.$('[data-k="tpl-create"]')) { await p.click('[data-k="tpl-create"]'); await p.waitForSelector('[data-k="tpl-copy"]', { timeout: 6000 }).catch(() => { }); }
    const link = await p.$eval('.tpl-link', i => i.value).catch(() => '');
    ok(/#\/modelo\/[A-Za-z0-9]{12}$/.test(link), `${w} px: link do modelo aparece`, link);
    await raw(dono.tok, 'PATCH', `/channels/${regras}`, { topic: 'mudou ' + w });
    await p.evaluate(() => document.querySelector('#settings .ni[data-k="template"]').click()); await p.waitForSelector('[data-k="tpl-state"]', { timeout: 6000 }).catch(() => { });
    const st1 = await p.evaluate(() => ({ dirty: document.querySelector('[data-k="tpl-state"]')?.classList.contains('dirty'), t: document.querySelector('[data-k="tpl-state"]')?.textContent }));
    ok(st1.dirty, `${w} px: servidor mudou → aviso e "Sincronizar" em destaque`, st1);
    await p.click('[data-k="tpl-sync"]'); await sleep(900);
    ok(await p.evaluate(() => !document.querySelector('[data-k="tpl-state"]')?.classList.contains('dirty')), `${w} px: sincronizou → em dia`);
    ok(!(await overflowX(p)), `${w} px: sem rolagem para o lado`);
    await p.screenshot({ path: `.testshots/modelos-config-${w}.png` });
    await p.close();

    // quem recebe: Adicionar um servidor → Criar a partir de um modelo
    const e = await page(eva, w, hgt);
    await e.evaluate(async () => { const m = await window.__lc.import('rail.js'); (m.addServerModal || m.addServer || m.openAddServer)?.(); });
    let opened = await e.waitForSelector('.addsrv-card', { timeout: 3000 }).then(() => true, () => false);
    if (!opened) { await e.evaluate(() => document.querySelector('#rail [aria-label*="Adicionar"], #rail .add-guild, #rail [title*="Adicionar"]')?.click()); opened = await e.waitForSelector('.addsrv-card', { timeout: 4000 }).then(() => true, () => false); }
    ok(opened, `${w} px: "Adicionar um servidor" aberto`);
    ok(await e.evaluate(() => { const c = [...document.querySelectorAll('.addsrv-card')].find(x => /a partir de um modelo/.test(x.textContent)); c?.click(); return !!c; }), `${w} px: opção "Criar a partir de um modelo"`);
    await e.waitForSelector('.addsrv-step input', { timeout: 4000 });
    await e.type('.addsrv-step input', link); await e.keyboard.press('Enter');
    const pv2 = await e.waitForSelector('[data-k="tpl-use"]', { timeout: 6000 }).then(() => true, () => false);
    const txt = await e.evaluate(() => document.querySelector('.tpl-step-out')?.textContent || '');
    ok(pv2 && /Mirage/.test(txt) && /Moderação/.test(txt) && /Servidor privado/.test(txt), `${w} px: prévia com canais, cargos e o aviso de privado`, txt.slice(0, 160));
    ok(!(await overflowX(e)), `${w} px: prévia sem rolagem para o lado`);
    await e.screenshot({ path: `.testshots/modelos-previa-${w}.png` });
    const before = await e.evaluate(() => window.__lc.S.guilds.size);
    await e.click('[data-k="tpl-use"]');
    const made = await e.waitForFunction((n) => window.__lc.S.guilds.size === n + 1 && window.__lc.S.view.gid !== '@me', { timeout: 8000 }, before).then(() => true, () => false);
    ok(made && await e.evaluate(() => window.__lc.S.guilds.get(window.__lc.S.view.gid)?.channels.some(c => c.name === 'Mirage')), `${w} px: criou e abriu o servidor novo com a estrutura`);
    // o link aberto direto (#/modelo/<código>): prévia num diálogo
    await e.evaluate((h) => { location.hash = h; }, '#/modelo/' + link.split('/modelo/')[1]);
    const dlg = await e.waitForFunction(() => /Criar um servidor com esta estrutura/.test(document.querySelector('.modal')?.textContent || ''), { timeout: 6000 }).then(() => true, () => false);
    ok(dlg, `${w} px: abrir o link mostra a prévia num diálogo`);
    await e.close();
  }
} finally {
  await browser.close();
}
console.log(fails ? `\n${fails} FALHA(S)` : '\nmodelos-test: tudo ok');
process.exit(fails ? 1 : 0);
