// Bloco 1 (ideias do Discord, 09/12): pasta lida, banner GIF, fórum (tag obrigatória, posts antigos, lista/galeria, tags
// pelo clique direito), servidor privado (@everyone, "Limpar permissões do cargo", "Deixar servidor privado") e
// transformar canal de texto em anúncios. Pela API (permissões, quem pode, o que muda) e na tela a 1280 e a 360 px.
// Uso: node scripts/bloco1-test.mjs
// tempo-ci: 90
import puppeteer from 'puppeteer-core';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const DATA = './.testdata-bloco1';
fs.mkdirSync('.testshots', { recursive: true });
const BASE = await ownServer('bloco1', 3743, 41943, { DISCOVER_OFF: '1' });
const raw = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined });
const api = (tok, m, p, b) => raw(tok, m, p, b).then(r => r.json());
const st = (tok, m, p, b) => raw(tok, m, p, b).then(r => r.status);
const reg = async (n) => { const r = await api('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await api(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
// mensagem pela API; o limite de ritmo (5 seguidas) volta 429: espera e tenta de novo, não é o que se testa aqui
const say = async (u, cid, t = 'oi') => { for (let i = 0; ; i++) { const s = await st(u.tok, 'POST', `/channels/${cid}/messages`, { content: t }); if (s !== 429 || i > 4) return s; await sleep(900); } };
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--window-size=1280,800'] });
try {
  const [dono, mod, bia, caio] = [await reg('dono'), await reg('modera'), await reg('bia'), await reg('caio')];
  const g = await api(dono.tok, 'POST', '/guilds', { name: 'Turma' });
  const join = async (u) => { const code = (await api(dono.tok, 'POST', `/guilds/${g.id}/invites`, { new: true })).code; await api(u.tok, 'POST', '/invites/' + code); };
  for (const u of [mod, bia, caio]) await join(u);
  const ch = async (name, type, parent_id) => (await api(dono.tok, 'POST', `/guilds/${g.id}/channels`, { name, type, parent_id })).id;
  const geral = await ch('geral', 0), cat = await ch('Avisos', 4), annCat = await ch('novidades', 5, cat), aberto = await ch('mural', 5), sala = await ch('Sala', 2), forum = await ch('ideias', 15);
  const roleMod = await api(dono.tok, 'POST', `/guilds/${g.id}/roles`, { name: 'Moderação', perms: 64 }); // só Gerenciar cargos
  await raw(dono.tok, 'PATCH', `/guilds/${g.id}/members/${mod.id}`, { roles: [roleMod.id] });

  // ---------- (e) texto <-> anúncios ----------
  console.log('Anúncios');
  ok(await st(bia.tok, 'PATCH', `/channels/${geral}`, { type: 5 }) === 403, 'membro sem Gerenciar canais não troca o tipo');
  ok(await st(dono.tok, 'PATCH', `/channels/${sala}`, { type: 5 }) === 400 && await st(dono.tok, 'PATCH', `/channels/${forum}`, { type: 0 }) === 400, 'só texto <-> anúncios (sala e fórum recusam)');
  ok(await say(bia, geral, 'antes') === 200, 'texto: bia escreve');
  ok(await st(dono.tok, 'PATCH', `/channels/${geral}`, { type: 5 }) === 200, 'dono transforma #geral em anúncios');
  const geralRow = (await api(dono.tok, 'GET', `/channels/${geral}/messages`)).length;
  ok(await say(bia, geral, 'depois') === 403 && await say(dono, geral, 'aviso') === 200, 'anúncios: bia só lê, o dono escreve');
  ok(geralRow >= 1, 'as mensagens de antes ficam no canal', geralRow);
  ok(await st(dono.tok, 'PATCH', `/channels/${geral}`, { type: 0 }) === 200 && await say(bia, geral, 'voltou') === 200, 'volta a canal de texto: bia escreve de novo');

  // ---------- (c) fórum ----------
  console.log('Fórum');
  ok(await st(bia.tok, 'PATCH', `/forums/${forum}`, { archiveAfter: 3600e3 }) === 403, 'membro não muda os ajustes do fórum');
  ok(await st(dono.tok, 'PATCH', `/forums/${forum}`, { archiveAfter: 5 }) === 400 && await st(dono.tok, 'PATCH', `/forums/${forum}`, { layout: 'mural' }) === 400, 'tempo e visual inválidos recusados');
  ok(await st(dono.tok, 'PATCH', `/forums/${forum}`, { archiveAfter: 3600e3, layout: 'gallery', requireTag: true }) === 200, 'dono: 1 hora, galeria e tag obrigatória');
  ok(await st(bia.tok, 'POST', `/forums/${forum}/posts`, { title: 'Sem tag' }) === 400, 'tag obrigatória: post sem tag recusado');
  const pNovo = await api(bia.tok, 'POST', `/forums/${forum}/posts`, { title: 'Post novo', tags: ['t1'] });
  const pVelho = await api(bia.tok, 'POST', `/forums/${forum}/posts`, { title: 'Post parado', tags: ['t2'] });
  const pFix = await api(dono.tok, 'POST', `/forums/${forum}/posts`, { title: 'Post fixado parado', tags: ['t1'] });
  ok(await st(bia.tok, 'PATCH', `/posts/${pNovo.id}`, { tags: [] }) === 400, 'tag obrigatória: editar tirando todas é recusado');
  ok(await st(bia.tok, 'PATCH', `/posts/${pNovo.id}`, { tags: ['t3', 't1'] }) === 200, 'editar as tags (autor) funciona');
  await raw(dono.tok, 'PATCH', `/posts/${pFix.id}`, { pinned: true });
  { const db = new DatabaseSync(DATA + '/resenha.db'); db.prepare('UPDATE forum_posts SET created_at=? WHERE id IN (?,?)').run(Date.now() - 2 * 3600e3, pVelho.id, pFix.id); db.close(); }
  const main = await api(bia.tok, 'GET', `/forums/${forum}/posts?sort=new`), old = await api(bia.tok, 'GET', `/forums/${forum}/posts?sort=new&old=1`);
  ok(!main.posts.some(p => p.id === pVelho.id) && main.posts.some(p => p.id === pNovo.id) && main.posts.some(p => p.id === pFix.id), 'parado há 2 h sai da lista (o fixado fica)', main.posts.map(p => p.title));
  ok(main.old_count === 1 && old.posts.length === 1 && old.posts[0].id === pVelho.id, '"Posts antigos": 1, só o parado', { n: main.old_count, old: old.posts.map(p => p.title) });
  ok((await api(bia.tok, 'GET', `/forums/${forum}/posts?q=parado`)).posts.some(p => p.id === pVelho.id), 'a busca acha o post antigo');
  ok(main.forum.layout === 'gallery' && main.forum.archiveAfter === 3600e3, 'o fórum devolve o visual e o tempo', main.forum);

  // ---------- (d) servidor privado ----------
  console.log('Servidor privado');
  // mural (anúncios fora de categoria) liberado para todos escreverem: o "permitir" do @everyone tem de ir para o Membro
  ok(await st(dono.tok, 'PUT', `/channels/${aberto}/perms`, { overwrites: [{ target: 'everyone', allow: 1 | 2, deny: 0 }] }) === 200, 'mural: @everyone pode escrever (permitir)');
  ok(await say(caio, aberto) === 200 && await say(caio, annCat) === 403, 'antes: caio escreve no mural e não nos anúncios da categoria');
  ok(await st(bia.tok, 'PATCH', `/guilds/${g.id}/everyone`, { perms: 0 }) === 403, 'membro comum não mexe no @everyone');
  ok(await st(mod.tok, 'PATCH', `/guilds/${g.id}/everyone`, { invite: false }) === 403, 'Gerenciar cargos sem Gerenciar servidor não muda o convite');
  ok(await st(mod.tok, 'POST', `/guilds/${g.id}/private`) === 403 && await st(bia.tok, 'POST', `/guilds/${g.id}/private`) === 403, 'assistente: precisa de Gerenciar servidor e Gerenciar cargos');
  const pv = await api(dono.tok, 'POST', `/guilds/${g.id}/private`);
  ok(pv.role_id && pv.members === 4 && pv.channels === 1, 'dono deixa privado: Membro para os 4, 1 canal com "permitir" movido', pv);
  const dbq = (sql, ...a) => { const db = new DatabaseSync(DATA + '/resenha.db'); try { return db.prepare(sql).all(...a); } finally { db.close(); } };
  const full = dbq('SELECT everyone_perms, invite_all, everyone_view FROM guilds WHERE id=?', g.id)[0], membro = dbq('SELECT * FROM roles WHERE id=?', pv.role_id)[0];
  ok(full.everyone_perms === 0 && full.invite_all === 0 && full.everyone_view === 0 && membro?.name === 'Membro' && membro.ch_allow === 127 && (membro.perms & 32), '@everyone zerado (nem vê os canais); Membro com tudo nos canais, ver os canais e Criar convite', { full, membro });
  { const a = await say(bia, geral), b = await say(caio, aberto); ok(a === 200 && b === 200, 'quem já estava (com Membro): escreve no #geral e no mural', [a, b]); }
  ok(await say(caio, annCat) === 403, 'anúncios da categoria continuam só para a moderação (o Membro não libera)');
  ok(await st(bia.tok, 'POST', `/guilds/${g.id}/invites`, { new: true }) === 200, 'Membro ainda convida');
  const dan = await reg('dan'); await join(dan);
  const msg = (await api(dono.tok, 'GET', `/channels/${geral}/messages`))[0];
  const no = (s) => s === 403 || s === 404; // sem cargo o canal nem aparece (404) ou não deixa (403)
  ok(no(await say(dan, geral)) && no(await say(dan, aberto)), 'quem entrou depois, sem cargo: não escreve (nem no mural)');
  ok(no(await st(dan.tok, 'PUT', `/channels/${geral}/messages/${msg.id}/reactions/${encodeURIComponent('🔥')}`)), 'sem cargo: não reage');
  ok(await st(dan.tok, 'POST', `/guilds/${g.id}/invites`, { new: true }) === 403, 'sem cargo: não convida');
  // sem cargo não lê nada (pedido do CMO): mensagens, fórum, clipes, eventos e arquivos do servidor
  { const r = [await st(dan.tok, 'GET', `/channels/${geral}/messages`), await st(dan.tok, 'GET', `/forums/${forum}/posts`), await st(dan.tok, 'GET', `/guilds/${g.id}/clips`), await st(dan.tok, 'GET', `/guilds/${g.id}/events`), await st(dan.tok, 'GET', `/media?guild=${g.id}`)];
    ok(r.every(s => s === 403 || s === 404), 'sem cargo: não lê o #geral, o fórum, os clipes, os eventos nem os arquivos', r); }
  ok(await st(bia.tok, 'GET', `/channels/${geral}/messages`) === 200 && await st(bia.tok, 'GET', `/forums/${forum}/posts`) === 200, 'com Membro: lê o #geral e o fórum');
  // busca, caixa de entrada e Bora? também não mostram nada (QA, #135)
  await say(dono, geral, `palavrachave <@${dan.id}>`);
  { const s1 = await api(dan.tok, 'GET', `/search?q=palavrachave&guild=${g.id}`), s2 = await api(dan.tok, 'GET', '/search?q=palavrachave&all=1'), s3 = await api(dan.tok, 'GET', '/search/groups?q=palavrachave'), s4 = await api(dan.tok, 'GET', `/search/groups?q=palavrachave&scope=${g.id}`), ib = await api(dan.tok, 'GET', '/inbox');
    ok(s1.length === 0 && s2.length === 0 && s3.length === 0 && s4.length === 0, 'sem cargo: a busca (no servidor e em tudo) não acha nada', [s1.length, s2.length, s3.length, s4.length]);
    ok(!ib.some(m => /palavrachave/.test(m.content || '')), 'sem cargo: a menção não vai para a caixa de entrada', ib.length); }
  ok((await api(bia.tok, 'GET', `/search?q=palavrachave&guild=${g.id}`)).length === 1, 'com Membro: a busca acha');
  await raw(dono.tok, 'PATCH', `/guilds/${g.id}/members/${dan.id}`, { roles: [pv.role_id] });
  ok(await say(dan, geral) === 200 && await st(dan.tok, 'GET', `/channels/${geral}/messages`) === 200, 'ganhou Membro: lê e escreve');
  ok(await st(dono.tok, 'PATCH', `/roles/${pv.role_id}`, { ch_allow: 65 }) === 200, 'moderação reduz o Membro a ver e escrever');
  const pv2 = await api(dono.tok, 'POST', `/guilds/${g.id}/private`);
  ok(dbq('SELECT ch_allow FROM roles WHERE id=?', pv.role_id)[0].ch_allow === 65, 'rodar de novo (já privado) não devolve tudo ao Membro', dbq('SELECT ch_allow FROM roles WHERE id=?', pv.role_id)[0]);
  await raw(dono.tok, 'PATCH', `/roles/${pv.role_id}`, { ch_allow: 127 });
  ok(await st(dono.tok, 'PATCH', `/guilds/${g.id}/everyone`, { perms: 'tudo' }) === 400 && await st(dono.tok, 'PATCH', `/roles/${pv.role_id}`, { ch_allow: 'x' }) === 400 && dbq('SELECT everyone_perms e FROM guilds WHERE id=?', g.id)[0].e === 0 && dbq('SELECT ch_allow FROM roles WHERE id=?', pv.role_id)[0].ch_allow === 127, 'permissões em texto são recusadas (não viram 0)');
  ok(pv2.role_id === pv.role_id && dbq("SELECT COUNT(*) n FROM roles WHERE guild_id=? AND name='Membro'", g.id)[0].n === 1, 'rodar de novo usa o mesmo Membro (não duplica)', pv2);
  // desfazer e "Limpar permissões do cargo" (@everyone)
  const eva = await reg('eva'); await join(eva);
  ok(await say(eva, geral) !== 200, 'entrou com o servidor privado: não escreve');
  ok(await st(mod.tok, 'PATCH', `/guilds/${g.id}/everyone`, { perms: 63, view: true }) === 200 && await say(eva, geral) === 200, 'desfazer: @everyone com tudo e vendo de novo, quem não tem cargo escreve');
  ok(await st(dono.tok, 'PATCH', `/guilds/${g.id}/everyone`, { perms: 0, invite: false }) === 200 && await say(eva, geral) === 403 && await st(eva.tok, 'GET', `/channels/${geral}/messages`) === 200, 'Limpar permissões do @everyone: sem cargo não escreve, mas lê (ver os canais fica)');
  // "Limpar permissões do cargo" num cargo comum: zera ch_allow e as permissões
  ok(await st(dono.tok, 'PATCH', `/roles/${pv.role_id}`, { perms: 0, ch_allow: 0 }) === 200 && await say(bia, geral) === 403, 'Membro limpo: bia deixa de escrever');
  { const a = await st(dono.tok, 'PATCH', `/roles/${pv.role_id}`, { ch_allow: 127, perms: 32 }), b = await say(bia, geral); ok(a === 200 && b === 200, 'Membro com tudo de novo: bia escreve', [a, b]); }
  ok(await st(mod.tok, 'PATCH', `/roles/${roleMod.id}`, { ch_allow: 63 }) === 403, 'cargo do próprio nível não muda (hierarquia)');

  // ---------- tela ----------
  const page = async (u, w, hgt) => {
    const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: w, height: hgt });
    p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, u.tok);
    await p.goto(BASE + '/'); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 30000 });
    return p;
  };
  const pick = (p, re) => p.evaluate((s) => { const it = [...document.querySelectorAll('.menu .it')].reverse().find(x => new RegExp(s).test(x.textContent)); if (!it) return false; it.dispatchEvent(new MouseEvent('mouseenter')); it.click(); return true; }, re.source);
  const menuText = (p) => p.evaluate(() => [...document.querySelectorAll('.menu .it')].map(x => x.textContent.trim()));
  const overflowX = (p) => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  const modalBtn = (p, re) => p.evaluate((s) => { const b = [...document.querySelectorAll('.modal .btn, .modal button')].find(x => new RegExp(s).test(x.textContent)); if (!b) return false; b.click(); return true; }, re.source);

  // (a) pasta lida
  console.log('Pasta lida');
  const g2 = await api(dono.tok, 'POST', '/guilds', { name: 'Jogos' }), g2ch = await (async () => (await api(dono.tok, 'POST', `/guilds/${g2.id}/channels`, { name: 'papo', type: 0 })).id)();
  { const code = (await api(dono.tok, 'POST', `/guilds/${g2.id}/invites`, { new: true })).code; await api(bia.tok, 'POST', '/invites/' + code); }
  for (const [w, hgt] of [[1280, 800], [360, 780]]) {
    const p = await page(bia, w, hgt);
    await p.evaluate(async (ids) => { const { S } = window.__lc; S.prefs.gfolders = [{ id: 'fx', name: 'Tudo', color: '#5865f2', parent: null, items: ids.map(i => 'g:' + i) }]; S.prefs.guildOrder = ['f:fx']; window.__lc.savePrefs(); (await window.__lc.import('rail.js')).renderRail(); }, [g.id, g2.id]);
    await say(dono, geral, 'novidade ' + w); await say(dono, g2ch, 'outra ' + w); await sleep(900);
    const before = await p.evaluate((ids) => ids.filter(c => window.__lc.S.unread[c]).length, [geral, g2ch]);
    if (w < 700) await p.evaluate(() => document.getElementById('app')?.classList.add('nav-open'));
    // clique direito (no celular, segurar o dedo vira o mesmo contextmenu)
    await p.evaluate(() => { const el = document.querySelector('#rail .railfolder .fold-item'), r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); }); await sleep(300);
    ok((await menuText(p))[0]?.includes('Marcar pasta como lida'), `${w} px: "Marcar pasta como lida" é o 1º item do clique direito na pasta`, await menuText(p));
    await pick(p, /Marcar pasta como lida/); await sleep(700);
    const after = await p.evaluate((ids) => ids.filter(c => window.__lc.S.unread[c]).length, [geral, g2ch]);
    ok(before === 2 && after === 0, `${w} px: os 2 servidores da pasta ficam lidos`, { before, after });
    await p.screenshot({ path: `.testshots/bloco1-pasta-${w}.png` });
    await p.close();
  }
  { const p = await page(bia, 1280, 800); ok(await p.evaluate((ids) => ids.filter(c => window.__lc.S.unread[c]).length, [geral, g2ch]) === 0, 'recarregou: continua lido (foi para o servidor)'); await p.close(); }

  // (b) banner GIF: 2 quadros (vermelho, azul) de 1x1
  console.log('Banner GIF');
  const gif = Buffer.from('474946383961010001008000' + '00ff00000000ff' + '21ff0b4e45545343415045322e300301000000' + '21f90400 0a000000'.replace(' ', '') + '2c00000000010001000002024401' + '00' + '21f904000a000000' + '2c000000000100010000' + '02024c0100' + '3b', 'hex');
  const up = await (await fetch(BASE + '/api/upload?name=capa.gif', { method: 'POST', headers: { authorization: 'Bearer ' + dono.tok, 'content-type': 'image/gif' }, body: gif })).json();
  ok(/\.gif$/.test(up.url || ''), 'GIF enviado', up);
  ok(await st(dono.tok, 'PATCH', `/guilds/${g2.id}`, { banner: up.url }) === 200, 'o servidor aceita GIF como banner');
  {
    const p = await page(bia, 1280, 800);
    const cls = () => p.evaluate(() => { const e = document.querySelector('#side-head .srv-banner'); return e ? { gif: e.classList.contains('ban-gif'), anim: e.classList.contains('ban-anim'), still: e.classList.contains('ban-still'), v: e.style.getPropertyValue('--ban-still') } : null; });
    await p.evaluate((id) => window.__lc.go(id), g2.id); await sleep(600);
    const c0 = await cls();
    ok(c0?.gif && c0.anim && !c0.still, 'abriu o servidor: o GIF anima', c0);
    await sleep(5200);
    const c1 = await cls();
    ok(c1?.still && !c1.anim && /blob:/.test(c1.v), 'depois de 5 s: parado no primeiro quadro', c1);
    const px = await p.evaluate(async () => { const u = /url\("([^"]+)"\)/.exec(document.querySelector('#side-head .srv-banner').style.getPropertyValue('--ban-still'))?.[1]; const im = new Image(); im.src = u; await im.decode(); const c = document.createElement('canvas'); c.width = 1; c.height = 1; const x = c.getContext('2d'); x.drawImage(im, 0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); });
    ok(px[0] > 200 && px[2] < 60, 'o quadro parado é o primeiro (vermelho)', px);
    const bb = await (await p.$('#side-head .srv-banner')).boundingBox();
    await p.mouse.move(bb.x + bb.width / 2, bb.y + 20); await sleep(200);
    ok((await cls())?.anim, 'mouse em cima: anima de novo');
    await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height + 200); await sleep(200);
    ok((await cls())?.still, 'mouse saiu: para');
    // "Reduzir animações": nem ao abrir, nem com o mouse
    await p.evaluate((id) => { window.__lc.S.prefs.reduceMotion = true; window.__lc.go('@me'); }, g2.id); await sleep(400);
    await p.evaluate((id) => window.__lc.go(id), g2.id); await sleep(400);
    const c2 = await cls();
    await p.mouse.move(bb.x + bb.width / 2, bb.y + 20); await sleep(200);
    const c3 = await cls();
    ok(c2?.still && !c2.anim && c3?.still && !c3.anim, 'reduzir animações: não anima ao abrir nem com o mouse', { c2, c3 });
    await p.close();
  }

  // (c) fórum na tela
  console.log('Fórum na tela');
  for (const [w, hgt] of [[1280, 800], [360, 780]]) {
    const p = await page(bia, w, hgt);
    await p.evaluate((g1, f) => window.__lc.go(g1, f), g.id, forum); await p.waitForSelector('.fo-feed .fo-gcard', { timeout: 8000 }).catch(() => { });
    const gal = await p.evaluate(() => ({ grid: document.querySelector('.fo-feed')?.classList.contains('fo-gallery'), n: document.querySelectorAll('.fo-gcard').length, cols: getComputedStyle(document.querySelector('.fo-feed')).gridTemplateColumns.split(' ').length }));
    ok(gal.grid && gal.n === 2, `${w} px: visual padrão do fórum = galeria (2 posts com atividade)`, gal);
    ok(!(await overflowX(p)), `${w} px: galeria sem rolagem para o lado`, gal.cols);
    const oldBtn = await p.evaluate(() => document.querySelector('.fo-oldbtn')?.textContent);
    ok(/Posts antigos \(1\)/.test(oldBtn || ''), `${w} px: botão "Posts antigos (1)"`, oldBtn);
    await p.screenshot({ path: `.testshots/bloco1-forum-galeria-${w}.png` });
    await p.evaluate(() => document.querySelector('.fo-oldbtn').click()); await sleep(700);
    const oldv = await p.evaluate(() => ({ bar: !!document.querySelector('.fo-oldbar'), titles: [...document.querySelectorAll('.fo-gcard .fo-title, .fo-post .fo-title')].map(t => t.textContent) }));
    ok(oldv.bar && oldv.titles.length === 1 && oldv.titles[0] === 'Post parado', `${w} px: "Posts antigos" mostra só o parado`, oldv);
    await p.evaluate(() => [...document.querySelectorAll('.fo-oldbar button')][0].click()); await sleep(600);
    await p.evaluate(() => document.querySelector('.fo-lay[data-layout="list"]').click()); await sleep(200);
    ok(await p.evaluate(() => !document.querySelector('.fo-feed').classList.contains('fo-gallery') && document.querySelectorAll('.fo-feed .fo-post').length === 2), `${w} px: trocar para lista`);
    if (w === 1280) {
      // clique direito no post: Editar tags → marca "Mídia" (t3 já está; tira t3)
      const card = await p.$(`.fo-post[data-pid="${pNovo.id}"]`); const cb = await card.boundingBox();
      await p.mouse.click(cb.x + cb.width / 2, cb.y + 30, { button: 'right' }); await sleep(250);
      ok(await pick(p, /Editar tags/), 'clique direito no post: "Editar tags"');
      await sleep(250);
      const subs = await menuText(p);
      ok(subs.some(t => /Jogatina/.test(t)), 'submenu com as tags do fórum', subs);
      await pick(p, /Jogatina/); await sleep(700);
      const tags = (await api(bia.tok, 'GET', `/posts/${pNovo.id}`)).tags;
      ok(tags.includes('t4') && tags.includes('t1'), 'tag marcada pelo clique direito foi salva', tags);
    }
    await p.close();
  }

  // (e) e (d) na tela: menu do canal e Cargos
  console.log('Anúncios e cargos na tela');
  for (const [w, hgt] of [[1280, 800], [360, 780]]) {
    const p = await page(dono, w, hgt); await sleep(800);
    // no celular, o servidor sem canal abre a lista de canais
    await p.evaluate((id, c) => window.__lc.go(id, c), g.id, w < 700 ? undefined : geral); await sleep(700);
    const found = await p.waitForFunction(() => [...document.querySelectorAll('#side-list .ch')].some(x => x.textContent.includes('geral')), { timeout: 6000 }).then(() => true, () => false);
    ok(found, `${w} px: #geral na lista de canais`, found || await p.evaluate(() => ({ gid: window.__lc.S.view, list: document.querySelector('#side-list')?.textContent.slice(0, 200) })));
    await p.evaluate(() => { const el = [...document.querySelectorAll('#side-list .ch')].find(x => x.textContent.includes('geral')), r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + r.height / 2 })); }); await sleep(250);
    // "Transformar em canal de anúncios" saiu do menu do canal (pedido do dono: só os itens da lista dele)
    await p.waitForSelector('.menu .it', { timeout: 3000 }).catch(() => { });
    const mt = await menuText(p);
    ok(mt.length > 0 && !mt.some(t => /Transformar em canal de anúncios/.test(t)), `${w} px: o menu do canal não tem mais "Transformar em canal de anúncios"`, mt);
    await p.keyboard.press('Escape'); await sleep(200);
    await raw(dono.tok, 'PATCH', `/channels/${geral}`, { type: 5 });
    ok(await p.waitForFunction((id) => window.__lc.S.guilds.get(window.__lc.S.view.gid).channels.find(c => c.id === id)?.type === 5, { timeout: 4000 }, geral).then(() => true, () => false), `${w} px: virou anúncios na hora`);
    await raw(dono.tok, 'PATCH', `/channels/${geral}`, { type: 0 });
    await p.keyboard.press('Escape');
    await p.evaluate(async (gid) => { const m = await window.__lc.import('nav.js'); m.openSettings('server', { gid }); }, g.id); await sleep(800);
    await p.evaluate(() => document.querySelector('#settings .ni[data-k="roles"]').click()); await sleep(500);
    ok(await p.evaluate(() => !!document.querySelector('[data-k="everyone"]') && !!document.querySelector('[data-k="make-private"]')), `${w} px: Cargos mostra @everyone e "Deixar servidor privado"`);
    await p.evaluate(() => document.querySelector('[data-k="everyone"]').click()); await sleep(300);
    ok(await p.evaluate(() => !!document.querySelector('[data-k="ev-clear"]') && /Enviar mensagens/.test(document.querySelector('[data-k="ev-clear"]').closest('.card2')?.textContent || '')), `${w} px: @everyone com as permissões dos canais e "Limpar permissões do cargo"`);
    await p.evaluate(() => document.querySelector('[data-k="make-private"]').click()); await sleep(400);
    const conf = await p.evaluate(() => document.querySelector('.modal')?.textContent || '');
    ok(/@everyone perde tudo, até ver os canais/.test(conf) && /Membro/.test(conf) && /quem entrar depois não vê nenhum canal/i.test(conf) && /não é dado sozinho a quem entra/.test(conf) && /desfazer/i.test(conf), `${w} px: assistente avisa que quem entrar não vê nada e que o Membro não é automático`, conf.slice(0, 300));
    ok(await p.evaluate(() => { const e = document.querySelector('.modal [data-k="priv-warn"]'); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth + 1; }), `${w} px: aviso visível na confirmação`);
    ok(!(await overflowX(p)), `${w} px: confirmação sem rolagem para o lado`);
    await p.screenshot({ path: `.testshots/bloco1-privado-${w}.png` });
    await modalBtn(p, /^Cancelar$/); await sleep(200);
    await p.close();
  }
  // quem entra no servidor privado sem cargo: não vê canal nenhum, só o aviso; ganhou o Membro, os canais aparecem na hora
  console.log('Tela: sem cargo no servidor privado');
  await raw(dono.tok, 'PATCH', `/guilds/${g.id}/everyone`, { perms: 0, view: false });
  const fe = await reg('fe'); await join(fe);
  // #152: sem cargo, o app nem recebe os nomes dos canais (abertura, canal criado ou alterado)
  {
    const p = await (await browser.createBrowserContext()).newPage(), frames = [];
    const cdp = await p.createCDPSession(); await cdp.send('Network.enable'); cdp.on('Network.webSocketFrameReceived', e => frames.push(e.response.payloadData));
    await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, fe.tok);
    await p.goto(BASE + '/'); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 30000 });
    const nc = await api(dono.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'canal-secreto', type: 0 });
    await raw(dono.tok, 'PATCH', `/channels/${nc.id}`, { name: 'canal-secreto-2' }); await sleep(1000);
    const all = frames.join('\n'), mine = await p.evaluate((id) => window.__lc.S.guilds.get(id)?.channels.length, g.id);
    ok(/"READY"/.test(all) && !/canal-secreto|"name":"geral"/.test(all) && mine === 0, 'sem cargo: nenhum nome de canal chega ao app (abertura, canal criado e renomeado)', { mine, frames: frames.length, leak: (all.match(/.{40}(canal-secreto|"name":"geral").{20}/) || [])[0] });
    ok(await st(fe.tok, 'GET', `/guilds/${g.id}/channels`) === 403 && await st(bia.tok, 'GET', `/guilds/${g.id}/channels`) === 200, 'lista de canais: sem cargo 403, com o Membro 200');
    await raw(dono.tok, 'DELETE', `/channels/${nc.id}`); await p.close();
  }
  for (const [w, hgt] of [[1280, 800], [360, 780]]) {
    const p = await page(fe, w, hgt);
    await p.evaluate((id) => window.__lc.go(id), g.id); await sleep(800); // no celular a tela do servidor fica por cima; a lista (gaveta) já está desenhada
    const st0 = await p.evaluate(() => ({ view: window.__lc.S.view, side: document.querySelector('#side-list')?.textContent.slice(0, 120), chs: [...document.querySelectorAll('#side-list .ch, #side-list .cat')].filter(x => /geral|mural|ideias|Sala|Avisos/.test(x.textContent)).length, note: !!document.querySelector('#side-list .side-noview'), main: document.querySelector('#main .no-view')?.textContent || '', tools: !!document.querySelector('#side-list .side-tools') }));
    ok(st0.chs === 0 && st0.note && !st0.tools && /ainda não vê os canais/.test(st0.main), `${w} px: sem cargo não vê canal nenhum, só o aviso`, st0);
    ok(!(await overflowX(p)), `${w} px: aviso sem rolagem para o lado`);
    await p.screenshot({ path: `.testshots/bloco1-semcargo-${w}.png` });
    if (w > 700) { // a Boas-vindas abre sem avisos de erro (jogos, eventos e clipes ficam de fora)
      await p.evaluate((id) => window.__lc.go(id, 'welcome'), g.id); await sleep(1500);
      const wv = await p.evaluate(() => ({ hub: !!document.querySelector('#onbview .onb-hero'), toast: document.getElementById('toast')?.textContent || '' }));
      ok(wv.hub && !/permiss/i.test(wv.toast), `${w} px: Boas-vindas abre sem aviso de erro`, wv);
      await p.evaluate((id) => window.__lc.go(id), g.id); await sleep(600);
    }
    await raw(dono.tok, 'PATCH', `/guilds/${g.id}/members/${fe.id}`, { roles: [pv.role_id] });
    const shown = await p.waitForFunction(() => [...document.querySelectorAll('#side-list .ch')].some(x => x.textContent.includes('geral')) && !document.querySelector('#side-list .side-noview'), { timeout: 6000 }).then(() => true, () => false);
    ok(shown, `${w} px: ganhou o Membro, os canais aparecem sem recarregar`);
    await raw(dono.tok, 'PATCH', `/guilds/${g.id}/members/${fe.id}`, { roles: [] });
    const hid = await p.waitForFunction(() => ![...document.querySelectorAll('#side-list .ch')].some(x => x.textContent.includes('geral')) && !!document.querySelector('#side-list .side-noview'), { timeout: 6000 }).then(() => true, () => false);
    ok(hid, `${w} px: perdeu o cargo, os canais somem`);
    await p.close();
  }
} finally {
  await browser.close();
}
console.log(fails ? `\n${fails} FALHA(S)` : '\nbloco1-test: tudo ok');
process.exit(fails ? 1 : 0);
