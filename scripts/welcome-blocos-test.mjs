// Boas-vindas por blocos (public/onboarding.js; server/onboarding.js PUT /api/guilds/:id/onboarding/welcome): "Editar capa"
// só para dono e admins; Pódio (largo, à esquerda) e Jogos populares fixos no topo, fora dos blocos, mesmo com um layout
// salvo antes com eles; embaixo dos Jogos, o cartão "Sobre nós" (banner opcional e o texto; sem nada salvo, a apresentação da
// central), com o banner trocado também em Config. do servidor › Boas-vindas; edição na própria página: arrastar pela alça (mouse e toque), teclado, subir/descer a 360 px,
// lápis (largura, imagem, texto), lixeira e adicionar de novo, Desfazer, Salvar; pergunta antes de sair com alterações;
// membro sem permissão: 403 ao salvar (com ou sem imagem) e sem o botão; imagem que não é PNG/JPG/WebP recusada; a página
// aberta de quem está vendo muda sozinha. Capturas antes/depois a 1280 e 360 px, com banner escuro, claro e sem banner.
// Uso: node scripts/welcome-blocos-test.mjs   (capturas em .testshots/welcome-blocos; BROWSER=caminho do Chrome/Edge)
// tempo-ci: 70
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium';
const SH = '.testshots/welcome-blocos';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('welcome-blocos', 3589, 41889);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { n, tok: r.token, id: me.id }; };
const up = async (tok, name, type, body) => (await (await fetch(`${BASE}/api/upload?name=${name}`, { method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': type }, body })).json()).url;
// PNG de uma cor só (w × h)
const png = (w, hh, rgb) => {
  const chunk = (t, d) => { const len = Buffer.alloc(4), crc = Buffer.alloc(4), td = Buffer.concat([Buffer.from(t), d]); len.writeUInt32BE(d.length); crc.writeUInt32BE(zlib.crc32(td) >>> 0); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(hh, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: hh }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
};
let browser;
try {
  fs.mkdirSync(SH, { recursive: true });
  const U = {}; for (const n of ['ana', 'beto', 'caio', 'duda']) U[n] = await reg(n);
  const g = await call(U.ana.tok, 'POST', '/guilds', { name: 'Turma' }), code = (await call(U.ana.tok, 'POST', `/guilds/${g.id}/invites`, {})).code;
  for (const n of ['beto', 'caio', 'duda']) await call(U[n].tok, 'POST', '/invites/' + code);
  const chat = (await call(U.ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'papo', type: 0 })).id;
  // jogos juntos nos últimos dias: pódio (3 pessoas ou mais) e jogos populares aparecem
  const db = new DatabaseSync('./.testdata-welcome-blocos/resenha.db'), DAY = 864e5; let k = 0;
  db.prepare('UPDATE members SET joined_at=? WHERE guild_id=?').run(Date.now() - 60 * DAY, g.id);
  const ins = db.prepare('INSERT INTO activities(id,user_id,platform,kind,game_id,title,data,created_at) VALUES(?,?,?,?,?,?,?,?)');
  const daily = db.prepare(`INSERT INTO activity_daily(day,user_id,platform,game_id,title,secs_call,sessions) VALUES(?,?,'pc',?,?,?,1)
    ON CONFLICT(day,user_id,platform,game_id) DO UPDATE SET secs_call=secs_call+excluded.secs_call`);
  const dayOf = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const played = (n, gameId, title, daysAgo, secs) => { const end = Date.now() - daysAgo * DAY; ins.run('p' + (++k), U[n].id, 'pc', 'game_start', gameId, title, null, end - secs * 1000); ins.run('p' + (++k), U[n].id, 'pc', 'game_stop', gameId, title, JSON.stringify({ seconds: secs, open: secs }), end); daily.run(dayOf(end), U[n].id, gameId, title, secs); };
  for (const d of [1, 2, 3]) for (const n of ['ana', 'beto', 'caio', 'duda']) played(n, 'alfa.exe', 'Alfa', d, 7200);
  for (const n of ['ana', 'beto']) played(n, 'beta.exe', 'Beta', 1, 3600);
  db.close();
  ok((await call(U.ana.tok, 'PUT', `/guilds/${g.id}/onboarding`, { enabled: true, intro: 'Bem-vindo à Turma!' })).status === 200, 'central ligada com a apresentação "Bem-vindo à Turma!"');
  ok((await call(U.ana.tok, 'GET', `/guilds/${g.id}/onboarding`)).welcome === null, 'sem nada salvo: welcome vazio (vale a página padrão)');

  // ---- API (num segundo servidor, para a página do primeiro continuar no padrão até a edição)
  const g2 = await call(U.ana.tok, 'POST', '/guilds', { name: 'Outro' }), code2 = (await call(U.ana.tok, 'POST', `/guilds/${g2.id}/invites`, {})).code;
  await call(U.beto.tok, 'POST', '/invites/' + code2);
  const W = (tok, blocks, gid = g2.id) => call(tok, 'PUT', `/guilds/${gid}/onboarding/welcome`, { blocks });
  const fake = await up(U.ana.tok, 'nota.png', 'image/png', Buffer.from('isto não é uma imagem')), gif = await up(U.ana.tok, 'a.gif', 'image/gif', Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;'));
  const betoImg = await up(U.beto.tok, 'b.png', 'image/png', png(8, 8, [1, 2, 3]));
  ok((await W(U.beto.tok, [{ type: 'games', w: 'full' }])).status === 403, 'membro sem Gerenciar servidor: 403 ao salvar os blocos');
  ok((await W(U.beto.tok, [{ type: 'banner', w: 'full', img: betoImg }])).status === 403, 'membro sem Gerenciar servidor: 403 ao mandar imagem para um bloco');
  const r1 = await W(U.ana.tok, [{ type: 'banner', w: 'full', img: fake }]);
  ok(r1.status === 400 && /PNG, JPG ou WebP/.test(r1.error || ''), 'texto com nome .png como imagem do bloco: recusado', r1);
  ok((await W(U.ana.tok, [{ type: 'about', w: 'full', img: gif }])).status === 400, 'GIF: recusado (só PNG, JPG ou WebP)');
  ok((await W(U.ana.tok, [{ type: 'about', w: 'full', img: 'https://exemplo.com/x.png' }])).status === 400, 'endereço de fora: recusado');
  const r2 = await W(U.ana.tok, [{ type: 'games', w: 'half' }, { type: 'games', w: 'full' }, { type: 'xx' }, { type: 'podium', w: 'enorme' }, { type: 'about', text: '  Oi  ', w: 'half' }]);
  ok(r2.status === 200 && JSON.stringify(r2.blocks) === JSON.stringify([{ type: 'games', w: 'half' }, { type: 'podium', w: 'full' }, { type: 'about', w: 'half', text: 'Oi' }]), 'um bloco de cada tipo; tipo desconhecido sai; largura inválida vira inteira', r2);
  ok(r2.onboarding?.v > 0, 'a resposta traz a versão nova (o app recarrega a página)', r2.onboarding);
  ok(JSON.stringify((await call(U.beto.tok, 'GET', `/guilds/${g2.id}/onboarding`)).welcome) === JSON.stringify(r2.blocks), 'todo mundo recebe a mesma versão');
  ok((await W(U.ana.tok, 'x')).status === 400, 'sem lista de blocos: 400');

  // ---- navegador
  const SHOT = path.resolve(SH);
  const dark = await up(U.ana.tok, 'escuro.png', 'image/png', png(1200, 300, [18, 20, 32])), light = await up(U.ana.tok, 'claro.png', 'image/png', png(1200, 300, [246, 246, 240]));
  fs.writeFileSync(path.join(SHOT, 'bloco.png'), png(900, 240, [190, 70, 100])); fs.writeFileSync(path.join(SHOT, 'nota.png'), 'isto não é uma imagem');
  browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
  const open = async (u, vp) => {
    const P = await (await browser.createBrowserContext()).newPage(); await P.setViewport(vp);
    P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, u.tok);
    await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap'); return P;
  };
  const goW = async (X) => {
    await X.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await X.waitForSelector('.onb-top2', { timeout: 8000 });
    await X.waitForSelector('.onb-podium .pod-row', { timeout: 6000 }).catch(() => null); await X.waitForSelector('.pg .pg-grid', { timeout: 6000 }).catch(() => null); await sleep(400);
  };
  const L = (X) => X.evaluate(() => {
    const r = (e) => e.getBoundingClientRect(), grid = document.querySelector('.wb-grid'), bl = [...document.querySelectorAll('.wb-grid > .wb-block')];
    const btn = document.querySelector('[data-k="edit-page"]'), cs = btn && getComputedStyle(btn);
    return { order: bl.map(b => b.dataset.type), half: bl.filter(b => b.classList.contains('half')).map(b => b.dataset.type), gridW: grid ? Math.round(r(grid).width) : 0,
      box: Object.fromEntries(bl.map(b => [b.dataset.type, { l: Math.round(r(b).left), t: Math.round(r(b).top), w: Math.round(r(b).width) }])),
      editBtn: !!btn, btnBg: cs?.backgroundColor, btnFg: cs?.color, btnIconFirst: btn?.firstElementChild?.tagName === 'svg', btnText: btn?.textContent.trim(),
      tools: document.querySelectorAll('.wb-tools').length, editing: !!document.querySelector('.wb-editing'),
      about: document.querySelector('.onb-about')?.textContent || '', bannerImg: !!document.querySelector('.wb-block[data-type="banner"] img'),
      wide: document.documentElement.scrollWidth <= innerWidth && (document.querySelector('#onbview .cbody')?.scrollWidth || 0) <= (document.querySelector('#onbview .cbody')?.clientWidth || 0) + 1,
      state: document.querySelector('.wb-state')?.textContent || '', save: document.querySelector('[data-k="save"]')?.disabled, undo: document.querySelector('[data-k="undo"]')?.disabled,
      rules: !!document.querySelector('#onb-rules'), add: [...document.querySelectorAll('.wb-addopt')].map(b => b.dataset.k), modal: document.querySelector('.backdrop:not(.leaving) .mh h2')?.textContent || '',
      coverW: Math.round(document.querySelector('.pg .pg-cover')?.getBoundingClientRect().width || 0),
      fixed: (() => { const t = document.querySelector('.onb-top2'), pd = t?.querySelector('.onb-podium'), gm = t?.querySelector('.pg'), gr = document.querySelector('.wb-grid'); if (!pd || !gm) return null;
        const a = r(pd), b = r(gm), ab = t.querySelector('.onb-col > .onb-about'); return { ab: ab && { below: r(ab).top >= b.bottom - 1, sameW: Math.abs(r(ab).width - b.width) <= 1, img: !!ab.querySelector('.onb-about-img img'), head: ab.querySelector('h2')?.textContent, heart: !!ab.querySelector('.pg-ic svg'), pen: !!ab.querySelector('[data-k="pen:about"]') }, podL: Math.round(a.left), podW: Math.round(a.width), podT: Math.round(a.top), podB: Math.round(a.bottom), gamesL: Math.round(b.left), gamesW: Math.round(b.width), gamesT: Math.round(b.top), above: !gr || r(t).bottom <= r(gr).top + 1, inBlocks: !!t.closest('.wb-block') }; })() };
  });
  const click = async (X, sel) => { await X.evaluate((s) => document.querySelector(s).scrollIntoView({ block: 'center' }), sel); await X.click(sel); await sleep(250); };
  const modalBtn = (X, label) => X.evaluate((t) => { const b = [...document.querySelectorAll('.backdrop:not(.leaving) .mf button')].find(x => x.textContent.trim() === t); b?.click(); return !!b; }, label);
  const A = await open(U.ana, { width: 1280, height: 900, deviceScaleFactor: 1 });
  const B = await open(U.beto, { width: 1280, height: 900, deviceScaleFactor: 1 });
  const M = await open(U.ana, { width: 360, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  // capturas com banner da capa escuro, claro e sem banner, a 1280 e 360 px (altas, para pegar a página toda)
  const shots = async (tag) => {
    for (const [name, url] of [['sem-banner', ''], ['banner-escuro', dark], ['banner-claro', light]]) {
      await call(U.ana.tok, 'PATCH', `/guilds/${g.id}`, { banner: url }); await sleep(500);
      for (const [X, w, hh] of [[B, 1280, 1500], [M, 360, 2000]]) {
        await X.setViewport({ width: w, height: hh, deviceScaleFactor: 1, ...(w === 360 ? { isMobile: true, hasTouch: true } : {}) });
        await goW(X); await X.evaluate(() => document.querySelector('#onbview .cbody').scrollTo({ top: 0 })); await sleep(250);
        await X.screenshot({ path: `${SH}/${tag}-${w}-${name}.png` });
      }
    }
    await B.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 }); await M.setViewport({ width: 360, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await call(U.ana.tok, 'PATCH', `/guilds/${g.id}`, { banner: '' }); await sleep(400);
  };

  // ---- padrão: Pódio à esquerda; à direita, Jogos populares e embaixo o "Sobre nós" com a apresentação de antes
  await goW(A); await goW(B);
  let a = await L(A), b = await L(B);
  const side = (x) => x.fixed && x.fixed.podL < x.fixed.gamesL && x.fixed.podW > x.fixed.gamesW && Math.abs(x.fixed.podT - x.fixed.gamesT) <= 1 && x.fixed.above && !x.fixed.inBlocks;
  const card = (x) => x.fixed?.ab && x.fixed.ab.below && x.fixed.ab.sameW && x.fixed.ab.head === 'Sobre nós' && x.fixed.ab.heart;
  ok(side(a) && card(a) && !a.fixed.ab.img && a.order.join() === '', 'sem nada salvo: Pódio (largo, à esquerda); à direita, Jogos populares e embaixo o cartão "Sobre nós" (coração), da mesma largura, sem banner', a.fixed);
  ok(/Bem-vindo à Turma!/.test(a.about), '"Sobre nós" mostra a apresentação que já existia (nada se perde)', a.about);
  ok(a.coverW >= 60, `capas dos jogos com ${a.coverW} px na coluna da direita (1280; 3 por linha)`, a.coverW);
  ok(a.editBtn && a.btnBg === 'rgb(88, 101, 242)' && a.btnFg === 'rgb(255, 255, 255)' && a.btnIconFirst && a.btnText === 'Editar capa', 'dona: "Editar capa" no topo da capa, fundo #5865F2, texto branco, lápis à esquerda', a);
  ok(!b.editBtn && b.tools === 0 && card(b) && !b.fixed.ab.pen && side(b), 'membro: sem "Editar capa" e a mesma página, sem lápis no "Sobre nós"', b);
  await shots('antes');

  // ---- edição na própria página (Pódio, Jogos e Sobre nós não se movem nem saem; o Sobre nós tem o lápis no cartão)
  await goW(A); await click(A, '[data-k="edit-page"]'); a = await L(A);
  ok(a.editing && a.tools === 0 && a.fixed?.ab?.pen && !a.editBtn && a.state === 'Tudo salvo' && a.save && a.undo && !a.rules && side(a) && !(await A.$('[data-k="drag:podium"], [data-k="del:games"], [data-k="del:about"]')), 'Editar capa: Pódio, Jogos e Sobre nós fixos (só o lápis no Sobre nós); regras e perguntas fora da edição', a);
  const editAbout = async (text, file) => {
    await click(A, '[data-k="pen:about"]'); await A.waitForSelector('.wb-ed-text', { timeout: 4000 });
    const pre = await A.evaluate(() => ({ v: document.querySelector('.wb-ed-text').value, w: !!document.querySelector('.wb-ed-w') }));
    await A.evaluate((t) => { const e = document.querySelector('.wb-ed-text'); e.value = t; e.dispatchEvent(new Event('input', { bubbles: true })); }, text);
    if (file) { const f = await A.$('.wb-ed input[type=file]'); await f.uploadFile(path.join(SHOT, file)); await A.waitForSelector('.wb-ed-img img', { timeout: 6000 }); }
    await modalBtn(A, 'Aplicar'); await sleep(350); return pre;
  };
  let pre = await editAbout('Somos a Turma. Chega mais!'); a = await L(A);
  ok(pre.v === 'Bem-vindo à Turma!' && !pre.w && /Somos a Turma\. Chega mais!/.test(a.about) && a.state === 'Alterações não salvas', 'lápis do Sobre nós: abre com o texto atual (sem largura) e o texto novo aparece no cartão', { pre, about: a.about });
  await click(A, '[data-k="undo"]'); a = await L(A);
  ok(/Bem-vindo à Turma!/.test(a.about) && a.state === 'Tudo salvo' && a.save, 'Desfazer volta para a última versão salva', a);
  pre = await editAbout('Somos a Turma. Chega mais!', 'bloco.png');
  await A.waitForFunction(() => document.querySelector('.onb-about-img img')?.complete, { timeout: 5000 }).catch(() => null); a = await L(A);
  ok(a.fixed?.ab?.img && card(a) && /Somos a Turma/.test(a.about), 'Sobre nós: banner em cima do texto, na mesma largura dos Jogos', a.fixed);
  // banner próprio: arquivo que não é imagem é recusado; PNG entra
  await click(A, '[data-k="add"]'); a = await L(A);
  ok(a.add.join() === 'add:banner', '"Adicionar bloco" lista só o que não está na página (sem Pódio, Jogos e Sobre nós)', a.add);
  await click(A, '[data-k="add:banner"]'); await A.waitForSelector('.wb-ed input[type=file]', { timeout: 4000 });
  let inp = await A.$('.wb-ed input[type=file]'); await inp.uploadFile(path.join(SHOT, 'nota.png')); await sleep(700);
  const refused = await A.evaluate(() => ({ img: !!document.querySelector('.wb-ed-img img'), toast: document.getElementById('toast')?.textContent || '' }));
  ok(!refused.img && /PNG, JPG ou WebP/.test(refused.toast), 'banner: texto com nome .png recusado no app', refused);
  inp = await A.$('.wb-ed input[type=file]'); await inp.uploadFile(path.join(SHOT, 'bloco.png'));
  await A.waitForSelector('.wb-ed-img img', { timeout: 6000 }); await modalBtn(A, 'Aplicar'); await sleep(400);
  await A.waitForFunction(() => document.querySelector('.wb-block[data-type="banner"] img')?.complete, { timeout: 5000 }).catch(() => null); a = await L(A);
  ok(a.order.join() === 'banner' && a.bannerImg && side(a), 'banner próprio entra embaixo do topo fixo, com a imagem', a);
  await A.evaluate(() => document.querySelector('#onbview .cbody').scrollTo({ top: 0 })); await A.screenshot({ path: `${SH}/edicao-1280.png` });
  // salvar: o servidor guarda e a página aberta do membro muda sozinha
  await click(A, '[data-k="save"]'); await A.waitForFunction(() => document.querySelector('.wb-state')?.textContent === 'Tudo salvo', { timeout: 6000 }).catch(() => null); a = await L(A);
  const sv = await call(U.ana.tok, 'GET', `/guilds/${g.id}/onboarding`), svA = sv.welcome?.find(x => x.type === 'about'), svB = sv.welcome?.find(x => x.type === 'banner');
  ok(a.state === 'Tudo salvo' && a.save && sv.welcome?.length === 2 && svA?.text === 'Somos a Turma. Chega mais!' && /^\/files\//.test(svA?.img || '') && /^\/files\//.test(svB?.img || ''), 'Salvar alterações guarda os blocos no servidor (banner e Sobre nós com banner e texto)', sv.welcome);
  const liveB = await B.waitForFunction(() => [...document.querySelectorAll('.wb-grid > .wb-block')].map(b => b.dataset.type).join() === 'banner' && !!document.querySelector('.wb-block[data-type="banner"] img') && !!document.querySelector('.onb-about-img img'), { timeout: 8000 }).then(() => true, () => false);
  b = await L(B);
  ok(liveB && /Somos a Turma/.test(b.about) && !b.editBtn && b.tools === 0 && side(b) && card(b), 'membro: a página aberta muda sozinha para a versão salva (sem ferramentas; topo fixo igual)', b);
  // sair com alterações não salvas: pergunta; Cancelar fica, "Sair sem salvar" segue
  await click(A, '[data-k="del:banner"]');
  await A.evaluate((gid, c) => window.__lc.go(gid, c), g.id, chat); await sleep(600); a = await L(A);
  const held = await A.evaluate(() => ({ hash: location.hash, kind: window.__lc.S.view.kind }));
  ok(a.modal === 'Sair sem salvar?' && /welcome/.test(held.hash) && held.kind === 'welcome', 'trocar de canal com mudança não salva: pergunta antes e fica na página', { modal: a.modal, ...held });
  await modalBtn(A, 'Cancelar'); await sleep(300); a = await L(A);
  ok(a.editing && a.order.join() === '' && a.state === 'Alterações não salvas', 'Cancelar: continua editando, com a mudança', a);
  await A.evaluate((gid, c) => window.__lc.go(gid, c), g.id, chat); await sleep(600); await modalBtn(A, 'Sair sem salvar'); await sleep(700);
  const went = await A.evaluate(() => ({ hash: location.hash, kind: window.__lc.S.view.kind }));
  ok(went.kind === 'guild' && !/welcome/.test(went.hash), '"Sair sem salvar" segue para o canal', went);
  await goW(A); a = await L(A);
  ok(!a.editing && a.order.join() === 'banner', 'de volta à página: sem edição aberta e a versão salva (a mudança foi descartada)', a);
  // "Sair da edição" com mudança: pergunta
  await click(A, '[data-k="edit-page"]'); await click(A, '[data-k="del:banner"]'); await click(A, '[data-k="exit"]'); a = await L(A);
  ok(a.modal === 'Descartar as alterações?', '"Sair da edição" com mudança: pergunta antes', a.modal);
  await modalBtn(A, 'Descartar'); await sleep(350); a = await L(A);
  ok(!a.editing && a.order.join() === 'banner', 'Descartar: sai da edição com a versão salva', a);
  // Config. do servidor › Boas-vindas: o banner do Sobre nós troca e sai dali (salva na hora)
  await A.evaluate((gid) => window.__lc.import('nav.js').then(m => m.openSettings('server', { gid, page: 'onboarding' })), g.id);
  await A.waitForSelector('[data-k="about-img-del"]', { timeout: 6000 }).catch(() => null);
  const cfg = await A.evaluate(() => ({ img: !!document.querySelector('.onbcfg-abimg img'), text: document.querySelector('.onbcfg-intro')?.value }));
  ok(cfg.img && cfg.text === 'Somos a Turma. Chega mais!', 'Config. › Boas-vindas: "Sobre nós" com o banner e o texto do cartão', cfg);
  await A.click('[data-k="about-img-del"]'); await A.waitForFunction(() => !document.querySelector('.onbcfg-abimg img'), { timeout: 5000 }).catch(() => null);
  const off = (await call(U.ana.tok, 'GET', `/guilds/${g.id}/onboarding`)).welcome;
  ok(!off?.find(x => x.type === 'about')?.img && !!off?.find(x => x.type === 'banner')?.img, 'Remover banner: o Sobre nós fica sem imagem (o banner próprio continua)', off);
  const fin = await A.$('[data-k="about-file"]'); await fin.uploadFile(path.join(SHOT, 'bloco.png'));
  await A.waitForSelector('.onbcfg-abimg img', { timeout: 6000 }).catch(() => null);
  ok(/^\/files\//.test((await call(U.ana.tok, 'GET', `/guilds/${g.id}/onboarding`)).welcome?.find(x => x.type === 'about')?.img || ''), 'Escolher banner: o Sobre nós volta a ter imagem');
  await A.keyboard.press('Escape'); await sleep(400);

  // ---- layout salvo antes com Pódio e Jogos como blocos: eles ficam no topo fixo; 360 px (toque): tudo empilhado
  await W(U.ana.tok, [{ type: 'games', w: 'half' }, { type: 'banner', w: 'half', img: svB.img }, { type: 'podium', w: 'half' }, { type: 'about', w: 'half', text: 'Somos a Turma. Chega mais!' }], g.id);
  await goW(A); a = await L(A);
  ok(a.order.join() === 'banner' && Math.abs(a.box.banner.w - a.gridW) <= 1 && side(a) && card(a) && !a.fixed.ab.img, '1280: layout antigo com Pódio e Jogos: eles ficam no topo fixo; o banner sem par ocupa a linha; Sobre nós sem imagem', a);
  await goW(M); let m = await L(M);
  ok(m.order.join() === 'banner' && Math.abs(m.box.banner.w - m.gridW) <= 1 && m.wide, '360 px: banner na largura toda, sem rolar para o lado', m);
  ok(m.fixed && m.fixed.gamesT >= m.fixed.podB && Math.abs(m.fixed.podW - m.fixed.gamesW) <= 1 && m.fixed.above && m.fixed.ab?.below && m.fixed.ab.sameW, '360 px: Pódio, Jogos e Sobre nós um embaixo do outro, acima dos blocos', m.fixed);
  const capOk = await M.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(), b = r('[data-k="edit-page"]'), i = r('.onb-gicon'), hh = r('.onb-hero'); return b.right <= hh.right && b.top >= hh.top && (b.bottom <= i.top || b.left >= i.right); });
  ok(m.editBtn && capOk, '360 px: "Editar capa" dentro da capa, sem cobrir o ícone');
  await M.evaluate(() => document.querySelector('[data-k="edit-page"]').scrollIntoView({ block: 'center' })); await M.tap('[data-k="edit-page"]'); await sleep(300);
  const ud = await M.evaluate(() => [...document.querySelectorAll('.wb-up, .wb-down')].filter(e => e.offsetParent && e.getBoundingClientRect().width >= 32).length);
  ok(ud === 2, '360 px: botões subir e descer no bloco (36 px)', ud);
  await M.evaluate(() => document.querySelector('#onbview .cbody').scrollTo({ top: 0 })); await M.screenshot({ path: `${SH}/edicao-360.png` });
  await M.evaluate(() => document.querySelector('[data-k="exit"]').click()); await sleep(250);
  const unnamed = await M.evaluate(() => [...document.querySelectorAll('.onb-hub button')].filter(x => !(x.getAttribute('aria-label') || x.title || x.textContent).trim()).length);
  ok(unnamed === 0, 'todo botão da página tem nome acessível', unnamed);
  await shots('depois');
} catch (e) { console.log('  FAIL', e.stack); fails++; }
await browser?.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
