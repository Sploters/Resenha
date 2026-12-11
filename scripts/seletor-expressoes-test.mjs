// Seletor de expressões do campo de mensagem (como no Discord): um clique no botão de GIF/emoji abre direto o painel
// grande com as abas GIFs, Favoritos e Emoji (sem a janelinha intermediária de antes). Trocar de aba troca o conteúdo
// sem fechar; escolher um emoji do servidor põe :nome: no campo e fecha; outro clique no botão fecha.
// Vale no servidor e na DM, no computador e no celular (lá o painel é uma folha). A mensagem de voz foi para o menu do "+".
// Aba Emoji: emojis de 48 px numa grade alinhada (9 colunas no computador, 7 no celular) e o "Adicionar Emoji" ao lado da
// busca (só para quem gerencia algum servidor): o emoji enviado entra na grade na hora, com o painel aberto.
// Coluna à esquerda com um ícone por seção (cada servidor e as categorias padrão): o clique leva à seção e o destaque
// acompanha a rolagem; cada seção recolhe/expande pelo cabeçalho e o estado fica guardado; a busca acha em todos os servidores.
// Uso: node scripts/seletor-expressoes-test.mjs
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('exprpick', 3768, 41968, { DISCOVER_OFF: '1' });
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => (await api('', 'POST', '/register', { username: name, password: 'Teste.senha-123' })).token;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--window-size=1280,800'] });
const until = async (p, fn, arg, ms = 8000) => p.waitForFunction(fn, { timeout: ms }, arg).then(() => true, () => false);
// estado do painel: quantos abertos, abas, aba ativa, conteúdo e se é folha
const state = (p) => p.evaluate(() => {
  const all = [...document.querySelectorAll('#layer .expr-picker:not(.leaving)')], e = all[0];
  return { n: all.length, sheet: !!e?.classList.contains('as-sheet'), tabs: e ? [...e.querySelectorAll('.xp-tab')].map(b => b.textContent) : [],
    on: e?.querySelector('.xp-tab.on')?.dataset.tab, sel: e?.querySelector('.xp-tab[aria-selected="true"]')?.dataset.tab,
    gif: !!e?.querySelector('.xp-panel .gifpicker:not(.mfpicker)'), fav: !!e?.querySelector('.xp-panel .mfpicker'), emoji: !!e?.querySelector('.xp-panel .emoji-grid'),
    mini: !!document.querySelector('.cx-pop, .cx-popout'), w: e?.offsetWidth || 0, h: e?.offsetHeight || 0 }; // tamanho de layout (a entrada começa encolhida)
});
// grade da aba Emoji: tamanho da célula, colunas na 1ª linha e se a 2ª linha começa alinhada com a 1ª
const gridOf = (pg) => pg.evaluate(() => {
  const ch = [...document.querySelectorAll('.expr-picker .emoji-chunk')].find(c => c.children.length >= 20); if (!ch) return null;
  ch.scrollIntoView({ block: 'start' });
  const cs = [...ch.children].map(x => x.getBoundingClientRect()), cols = cs.filter(r => Math.abs(r.top - cs[0].top) < 1).length;
  return { w: Math.round(cs[0].width), h: Math.round(cs[0].height), cols, aligned: Math.abs(cs[cols].left - cs[0].left) < 1, font: parseFloat(getComputedStyle(ch.children[0]).fontSize) };
});
try {
  const ta = await reg('ana'), tb = await reg('beto');
  const g = await api(ta, 'POST', '/guilds', { name: 'Turma' });
  const cid = (g.channels?.find(c => c.type === 0) || await api(ta, 'POST', `/guilds/${g.id}/channels`, { name: 'geral', type: 0 })).id;
  const inv = await api(ta, 'POST', `/guilds/${g.id}/invites`); await api(tb, 'POST', `/invites/${inv.code}`);
  const up = await (await fetch(`${BASE}/api/upload?name=omega.png`, { method: 'POST', headers: { authorization: 'Bearer ' + ta, 'content-type': 'image/png' }, body: PNG })).json();
  const em = await api(ta, 'POST', `/guilds/${g.id}/emojis`, { name: 'OMEGALUL', url: up.url });
  const g2 = await api(ta, 'POST', '/guilds', { name: 'Outra' }); await api(ta, 'POST', `/guilds/${g2.id}/emojis`, { name: 'PEPEJAM', url: up.url }); // 2º servidor com emoji
  const me = await api(tb, 'PATCH', '/me', {}), dm = await api(ta, 'POST', '/dms', { user_id: me.id });

  // ---------- computador, canal do servidor ----------
  const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ta);
  await p.goto(`${BASE}/#/${g.id}/${cid}`); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 20000 });
  await p.waitForSelector('#composer .extras-btn');
  await p.hover('#composer .extras-btn'); await sleep(700);
  ok((await state(p)).n === 0, 'passar o mouse não abre nada (só o clique)');
  await p.click('#composer .extras-btn'); await until(p, () => document.querySelector('.expr-picker .emoji-grid'));
  let s = await state(p);
  ok(s.n === 1 && !s.mini, 'um clique abre direto o painel grande, sem a janelinha intermediária', s);
  ok(s.tabs.join('|') === 'GIFs|Favoritos|Emoji', 'abas no topo: GIFs, Favoritos e Emoji (sem Stickers: o Resenha não tem)', s.tabs);
  ok(s.on === 'emoji' && s.sel === 'emoji' && s.emoji, 'abre na aba Emoji, destacada', s);
  ok(s.w >= 460 && s.h >= 460, 'painel grande (≥ 460 px)', s);
  const node = await p.$('.expr-picker');
  await p.click('.expr-picker [data-tab="gif"]'); await until(p, () => document.querySelector('.expr-picker .xp-panel .gifpicker'));
  s = await state(p);
  ok(s.n === 1 && s.on === 'gif' && s.gif && !s.emoji, 'aba GIFs: troca o conteúdo sem fechar', s);
  ok(await p.evaluate((e) => e.isConnected && !e.classList.contains('leaving'), node), 'o painel é o mesmo (não fechou e reabriu)');
  ok(await p.evaluate(() => !!document.querySelector('.expr-picker .gtile[title="Favoritos"]')), 'GIFs: a tela inicial com o bloco Favoritos');
  await p.click('.expr-picker [data-tab="fav"]'); await until(p, () => document.querySelector('.expr-picker .xp-panel .mfpicker'));
  s = await state(p);
  ok(s.n === 1 && s.on === 'fav' && s.fav && !s.gif, 'aba Favoritos: a mídia favorita no mesmo painel', s);
  await p.click('.expr-picker [data-tab="emoji"]'); await until(p, () => document.querySelector('.expr-picker .emoji-grid'));
  ok((await state(p)).on === 'emoji', 'volta para a aba Emoji');
  // emoji do servidor (#212): o campo mostra :OMEGALUL: e o painel fecha
  const picked = await p.evaluate((id) => { const im = [...document.querySelectorAll('.expr-picker .emoji-grid img')].find(i => i.src.includes(id) || i.closest('span')?.title.startsWith(':OMEGALUL:')); im?.closest('span').click(); return !!im; }, String(em.id));
  await sleep(400);
  const field = await p.$eval('#composer textarea', t => t.value);
  ok(picked && field === ':OMEGALUL:', 'emoji do servidor: o campo mostra :OMEGALUL:', { picked, field });
  ok((await state(p)).n === 0, 'escolher fecha o painel');
  await p.keyboard.press('Enter'); await sleep(800);
  const last = (await api(ta, 'GET', `/channels/${cid}/messages?limit=1`))[0];
  ok(last?.content === `<:OMEGALUL:${em.id}>`, 'a mensagem sai com o código do emoji', last?.content);
  // abre na última aba usada; outro clique no botão fecha
  await p.click('#composer .extras-btn'); await sleep(500);
  await p.click('.expr-picker [data-tab="gif"]'); await sleep(400);
  await p.click('#composer .extras-btn'); await sleep(400);
  ok((await state(p)).n === 0, 'outro clique no botão fecha o painel');
  await p.click('#composer .extras-btn'); await until(p, () => document.querySelector('.expr-picker .gifpicker'));
  ok((await state(p)).on === 'gif', 'reabre na última aba usada (GIFs)');
  await p.keyboard.press('Escape'); await sleep(400);
  ok((await state(p)).n === 0, 'Esc fecha o painel');
  // aba Emoji: emojis maiores e "Adicionar Emoji" (ana gerencia o servidor: vai direto para ele)
  await p.click('#composer .extras-btn'); await sleep(300);
  await p.click('.expr-picker [data-tab="emoji"]'); await until(p, () => document.querySelector('.expr-picker .emo-add'));
  const head = await p.evaluate(() => { const i = document.querySelector('.expr-picker .emo-head input'), b = document.querySelector('.expr-picker .emo-add'); if (!i || !b) return null; const a = i.getBoundingClientRect(), c = b.getBoundingClientRect(); return { txt: b.textContent, row: Math.abs(a.top + a.height / 2 - c.top - c.height / 2) < 4, right: c.left >= a.right }; });
  ok(head?.txt === 'Adicionar Emoji' && head.row && head.right, 'botão "Adicionar Emoji" ao lado da busca', head);
  const gd = await gridOf(p);
  ok(gd && gd.w >= 48 && gd.h >= 48 && gd.font >= 32 && gd.cols === 9 && gd.aligned, 'emojis maiores (48 px) numa grade alinhada de 9 colunas', gd);
  // coluna à esquerda: um ícone por seção; o clique leva à seção e o destaque acompanha a rolagem
  const rail = await p.evaluate(() => [...document.querySelectorAll('.expr-picker .emo-rail .emo-rb')].map(b => b.dataset.k));
  ok(['fav', 'g' + `${g.id}`, 'g' + `${g2.id}`, 'uRostos', 'uObjetos'].every(k => rail.includes(k)), 'coluna com favoritos, cada servidor e as categorias padrão', rail);
  const secTop = (k) => p.evaluate((k) => { const gr = document.querySelector('.expr-picker .emoji-grid'), s = [...gr.querySelectorAll('.emo-sec')].find(x => x.dataset.sec === k); return s && Math.round(s.getBoundingClientRect().top - gr.getBoundingClientRect().top); }, k);
  const onK = () => p.evaluate(() => document.querySelector('.expr-picker .emo-rb.on')?.dataset.k);
  await p.click(`.expr-picker .emo-rb[data-k="g${g2.id}"]`); await sleep(900);
  ok(Math.abs(await secTop('g' + g2.id)) <= 2 && await onK() === 'g' + g2.id, 'clicar no ícone do servidor leva à seção dele (e marca o ícone)', { top: await secTop('g' + g2.id), on: await onK() });
  await p.evaluate(() => { const gr = document.querySelector('.expr-picker .emoji-grid'), s = [...gr.querySelectorAll('.emo-sec')].find(x => x.dataset.sec === 'uGestos'); gr.scrollTop += s.getBoundingClientRect().top - gr.getBoundingClientRect().top + 4; }); await sleep(300);
  ok(await onK() === 'uGestos', 'rolando a grade, o destaque acompanha a seção visível', await onK());
  // cabeçalho recolhe/expande; o estado fica guardado
  await p.evaluate((k) => [...document.querySelectorAll('.expr-picker .emo-sec')].find(x => x.dataset.sec === k).querySelector('.emo-sec-h').click(), 'g' + g.id); await sleep(300);
  const shut = () => p.evaluate((k) => { const s = [...document.querySelectorAll('.expr-picker .emo-sec')].find(x => x.dataset.sec === k); return s && { open: s.querySelector('.emo-sec-h').getAttribute('aria-expanded'), cells: s.querySelectorAll('.emoji-chunk > span').length }; }, 'g' + g.id);
  let sh = await shut();
  ok(sh?.open === 'false' && sh.cells === 0, 'o cabeçalho do servidor recolhe a seção', sh);
  await p.keyboard.press('Escape'); await sleep(300); await p.click('#composer .extras-btn'); await until(p, () => document.querySelector('.expr-picker .emo-sec'));
  sh = await shut();
  ok(sh?.open === 'false' && sh.cells === 0 && await p.evaluate((k) => window.__lc.S.prefs.emojiClosed?.[k] === true, 'g' + g.id), 'reabrindo o painel, a seção continua recolhida (guardado na conta)', sh);
  // busca acha emojis de todos os servidores, mesmo com a seção recolhida
  await p.type('.expr-picker .emo-head input', 'pepe'); await sleep(300);
  const busca1 = await p.evaluate(() => [...document.querySelectorAll('.expr-picker .emoji-grid [data-eid]')].map(x => x.title.split(' ')[0]));
  await p.evaluate(() => { const i = document.querySelector('.expr-picker .emo-head input'); i.value = ''; }); await p.type('.expr-picker .emo-head input', 'omega'); await sleep(300);
  const busca2 = await p.evaluate(() => [...document.querySelectorAll('.expr-picker .emoji-grid [data-eid]')].map(x => x.title.split(' ')[0]));
  ok(busca1.includes(':PEPEJAM:') && busca2.includes(':OMEGALUL:'), 'a busca acha emojis dos dois servidores (com a seção recolhida também)', { busca1, busca2 });
  await p.evaluate(() => { const i = document.querySelector('.expr-picker .emo-head input'); i.value = ''; i.dispatchEvent(new Event('input')); }); await sleep(200);
  // o "Adicionar Emoji" abaixo vai para o servidor recolhido: a seção abre e mostra o novo
  const png = path.join(os.tmpdir(), 'kekw_novo.png'); fs.writeFileSync(png, PNG);
  const [fc] = await Promise.all([p.waitForFileChooser({ timeout: 5000 }), p.click('.expr-picker .emo-add')]); await fc.accept([png]);
  await p.waitForSelector('.backdrop:not(.leaving) .modal input', { timeout: 8000 }); await sleep(300);
  await p.evaluate(() => { document.querySelector('.backdrop:not(.leaving) .modal input').value = 'kekw_novo'; });
  await p.click('.backdrop:not(.leaving) .modal .mf .btn:not(.link)'); // clique de verdade: a janela do nome fica por cima do painel
  const novo = await until(p, () => [...document.querySelectorAll('.expr-picker:not(.leaving) .emoji-grid [data-eid]')].some(x => x.title.startsWith(':kekw_novo:')));
  ok(novo, 'emoji novo aparece na grade na hora, com o painel aberto (sem recarregar)');
  ok((await api(ta, 'GET', `/guilds/${g.id}/emojis`)).some(x => x.name === 'kekw_novo'), 'o emoji foi salvo no servidor');
  await p.keyboard.press('Escape'); await sleep(400);
  ok((await state(p)).n === 0, 'depois de adicionar, o painel volta a fechar com Esc');
  // mensagem de voz: agora no menu do "+"
  await p.click('#composer > .ibtn'); await sleep(400);
  ok(await p.evaluate(() => [...document.querySelectorAll('.menu .it')].some(i => i.textContent.includes('Gravar mensagem de voz'))), 'menu do "+": Gravar mensagem de voz');
  await p.keyboard.press('Escape'); await sleep(300);

  // ---------- computador, DM ----------
  await p.evaluate((id) => { location.hash = '#/@me/' + id; }, dm.id); await sleep(1200);
  await p.waitForSelector('#composer .extras-btn');
  await p.click('#composer .extras-btn'); await until(p, () => document.querySelector('.expr-picker .xp-panel > *'));
  s = await state(p);
  ok(s.n === 1 && s.tabs.length === 3 && !s.mini, 'DM: o mesmo painel com as abas', s);
  await p.click('.expr-picker [data-tab="emoji"]'); await until(p, () => document.querySelector('.expr-picker .emoji-grid'));
  ok((await state(p)).emoji, 'DM: aba Emoji');
  ok(await p.evaluate(() => !!document.querySelector('.expr-picker .emo-add')), 'DM: "Adicionar Emoji" aparece para quem gerencia um servidor');
  await p.keyboard.press('Escape'); await sleep(300);
  // beto não gerencia nenhum servidor: sem o botão
  const pb = await (await browser.createBrowserContext()).newPage(); await pb.setViewport({ width: 1280, height: 800 });
  await pb.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tb);
  await pb.goto(`${BASE}/#/${g.id}/${cid}`); await pb.waitForSelector('#composer .extras-btn'); await sleep(800);
  await pb.click('#composer .extras-btn'); await until(pb, () => document.querySelector('.expr-picker .emoji-grid'));
  ok(await pb.evaluate(() => !document.querySelector('.expr-picker .emo-add') && !!document.querySelector('.expr-picker .emo-head, .expr-picker .xp-emoji > input')), 'sem permissão de gerenciar: o botão não aparece');
  await pb.close();

  // ---------- celular, DM e servidor ----------
  const m = await (await browser.createBrowserContext()).newPage();
  await m.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  m.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await m.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ta);
  for (const [label, hash] of [['DM', `#/@me/${dm.id}`], ['servidor', `#/${g.id}/${cid}`]]) {
    await m.goto(`${BASE}/${hash}`); await m.waitForSelector('#composer .extras-btn'); await sleep(1200);
    if (label === 'servidor') { // no celular o servidor abre na lista de canais: toca no canal
      await m.evaluate(() => [...document.querySelectorAll('#side .ch')].find(x => x.querySelector('.name')?.textContent === 'geral')?.setAttribute('data-t', '1'));
      await m.tap('#side .ch[data-t="1"]'); await sleep(900);
    }
    await m.tap('#composer .extras-btn'); await until(m, () => document.querySelector('.expr-picker.as-sheet .xp-panel > *')); await sleep(500); // a folha termina de subir
    s = await state(m);
    ok(s.n === 1 && s.sheet && s.tabs.length === 3 && !s.mini, `celular (${label}): um toque abre o painel com as abas, como folha`, s);
    if (label === 'DM') {
      const gm = await gridOf(m); ok(gm && gm.cols === 7 && gm.h >= 48 && gm.aligned, 'celular: emojis grandes numa grade alinhada de 7 colunas', gm);
      await m.tap(`.expr-picker .emo-rb[data-k="g${g2.id}"]`); await sleep(900);
      ok(await m.evaluate((k) => { const gr = document.querySelector('.expr-picker .emoji-grid'), s = [...gr.querySelectorAll('.emo-sec')].find(x => x.dataset.sec === k); return document.querySelector('.expr-picker .emo-rb.on')?.dataset.k === k && Math.abs(s.getBoundingClientRect().top - gr.getBoundingClientRect().top) <= 2; }, 'g' + g2.id), 'celular: tocar no ícone do servidor leva à seção dele');
    }
    await m.tap('.expr-picker [data-tab="gif"]'); await until(m, () => document.querySelector('.expr-picker .gifpicker'));
    s = await state(m);
    ok(s.n === 1 && s.on === 'gif' && s.gif, `celular (${label}): trocar de aba não fecha`, s);
    ok(await m.evaluate(() => document.activeElement?.tagName !== 'INPUT'), `celular (${label}): a busca não abre o teclado sozinha`);
    await m.touchscreen.tap(195, 40); await sleep(600); // acima da folha, no fundo escurecido
    ok((await state(m)).n === 0, `celular (${label}): tocar fora fecha`);
  }
} finally { await browser.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
