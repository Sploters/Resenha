// Busca rápida (Ctrl+K): janela por cima de qualquer tela, inclusive do campo de mensagem; setas, filtros (# ! @ *), sem
// acento, não lidas primeiro, membros dos servidores; Esc e Ctrl+K de novo devolvem o foco; só o que a pessoa vê (sala sem
// Conectar e servidor de outros ficam de fora); Ctrl+Shift+F leva à busca da coluna; início do canal com e sem mensagens;
// campo de mensagem: contador perto do limite e texto colado maior que 4000 caracteres vira anexo mensagem.txt
import { rmRetry } from './rmretry.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = +(process.env.PORT || 3487), BASE = `http://localhost:${PORT}`, DATA = process.env.DATA_DIR || './.testdata-qs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
rmRetry(DATA);
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA, RTC_PORT: process.env.RTC_PORT || '43487' }, stdio: 'ignore' });
for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const tA = (await api(null, 'POST', '/register', { username: 'alice', password: 'Teste.senha-123' })).token;
  const tB = (await api(null, 'POST', '/register', { username: 'bob', password: 'Teste.senha-123' })).token;
  const g = await api(tA, 'POST', '/guilds', { name: 'Servidor Teste' });
  await api(tB, 'POST', '/invites/' + (await api(tA, 'POST', `/guilds/${g.id}/invites`)).code);
  const memes = await api(tA, 'POST', `/guilds/${g.id}/channels`, { name: 'memes', type: 0 });
  await api(tA, 'POST', `/guilds/${g.id}/channels`, { name: 'clipes-da-galera', type: 0 });
  await api(tA, 'POST', `/guilds/${g.id}/channels`, { name: 'Jogatina', type: 2 });
  const avisos = await api(tA, 'POST', `/guilds/${g.id}/channels`, { name: 'avisos', type: 0 });
  await api(tA, 'POST', '/guilds', { name: 'Família' });
  // Carol: membro do servidor, sem conversa nem amizade com a Alice; Secreta: sala de voz sem Conectar para @everyone
  const tC = (await api(null, 'POST', '/register', { username: 'carol', password: 'Teste.senha-123' })).token;
  await api(tC, 'POST', '/invites/' + (await api(tA, 'POST', `/guilds/${g.id}/invites`)).code);
  const secreta = await api(tA, 'POST', `/guilds/${g.id}/channels`, { name: 'Secreta', type: 2 });
  await api(tA, 'PUT', `/channels/${secreta.id}/perms`, { overwrites: [{ target: 'everyone', allow: 0, deny: 8 }] });
  const ctx = browser.defaultBrowserContext(); await ctx.overridePermissions(BASE, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 800 });
  page.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await page.goto(BASE); await page.evaluate(t => localStorage.lc_token = t, tA); await page.goto(BASE);
  await page.waitForSelector('#rail .rail-wrap'); await sleep(800);
  await page.evaluate((g, c) => window.__lc.go(g, c), g.id, avisos.id); await sleep(800);
  ok(/Manda aí/.test(await page.$eval('#msgs .welcome p', e => e.textContent)), 'canal vazio: "Primeira mensagem do canal. Manda aí."');
  await page.type('#composer textarea', 'oi'); await page.keyboard.press('Enter'); await sleep(700);
  ok(await page.$eval('#msgs .welcome p', e => e.textContent) === 'Este é o começo do canal #avisos.', 'depois da 1ª mensagem: "Este é o começo do canal #avisos."');
  await api(tB, 'POST', `/channels/${memes.id}/messages`, { content: 'kkkk' }); await sleep(600);

  // ---- busca rápida (Ctrl+K): janela por cima de qualquer tela ----
  const ctrlK = async (p = page) => { await p.keyboard.down('Control'); await p.keyboard.press('k'); await p.keyboard.up('Control'); await sleep(350); };
  const rows = (p = page) => p.$$eval('.qs-bd:not(.leaving) .qs-it', els => els.map(e => ({ name: e.querySelector('.qs-name').textContent, hint: e.querySelector('.qs-hint')?.textContent, sel: e.classList.contains('sel'), unread: !!e.querySelector('.qs-dot, .pill') })));
  const typeQ = async (t, p = page) => { await p.$eval('.qs-bd:not(.leaving) .qs-in', i => { i.value = ''; }); await p.keyboard.type(t); await sleep(150); };
  const isOpen = (p = page) => p.evaluate(() => !!document.querySelector('.qs-bd:not(.leaving)'));
  // com o cursor no campo de mensagem e um texto começado
  await page.click('#composer textarea'); await page.keyboard.type('rascunho');
  await ctrlK();
  let r = await rows();
  ok(await isOpen() && await page.evaluate(() => document.activeElement?.classList.contains('qs-in')), 'Ctrl+K com o cursor no campo de mensagem: abre a janela e o foco vai para a busca');
  ok(r[0]?.unread && r[0].sel && r.slice(0, 2).some(x => x.name === 'memes' && x.unread), 'sem texto: canais com não lida primeiro, o 1º já escolhido ' + JSON.stringify(r.slice(0, 2)));
  ok(!r.some(x => x.name === 'avisos'), 'o canal aberto agora fica de fora da lista sem texto');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp');
  r = await rows(); ok(r.findIndex(x => x.sel) === 1, 'setas mudam a escolha');
  await page.keyboard.press('Escape'); await sleep(400);
  ok(!(await isOpen()) && await page.evaluate(() => document.activeElement === document.querySelector('#composer textarea') && document.activeElement.value === 'rascunho' && window.__lc.S.view.cid), 'Esc fecha e devolve o foco ao campo de mensagem, com o rascunho');
  await ctrlK(); await ctrlK(); await sleep(250);
  ok(!(await isOpen()) && await page.evaluate(() => document.activeElement === document.querySelector('#composer textarea')), 'Ctrl+K de novo fecha e devolve o foco');
  await ctrlK(); await page.keyboard.type('!'); await sleep(150); r = await rows();
  ok(r.length && r.every(x => ['Geral', 'Jogatina', 'Secreta'].includes(x.name)), '"!" mostra só salas de voz: ' + r.map(x => x.name).join(', '));
  await typeQ('*familia'); r = await rows();
  ok(r.length === 1 && r[0].name === 'Família', '"*familia" acha o servidor Família (sem acento)');
  await typeQ('@caro'); r = await rows();
  ok(r[0]?.name === 'carol' && /Membro de Servidor Teste/.test(r[0].hint), '"@caro" acha a Carol, membro do servidor (sem conversa nem amizade): ' + JSON.stringify(r[0]));
  await typeQ('cdg'); r = await rows();
  ok(r[0]?.name === 'clipes-da-galera', '"cdg" acha clipes-da-galera pelas letras na ordem');
  await page.keyboard.press('Enter'); await sleep(800);
  ok(await page.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.id === window.__lc.S.view.cid)?.name, g.id) === 'clipes-da-galera' && !(await isOpen()), 'Enter abre o escolhido e fecha a busca');
  await ctrlK(); await typeQ('nada-disso');
  ok(/Nada encontrado/.test(await page.$eval('.qs-bd:not(.leaving) .qs-list', e => e.textContent)), 'sem resultado: avisa');
  await page.keyboard.press('Escape'); await sleep(400);
  ok(!(await isOpen()), 'Esc fecha');
  await page.evaluate(() => window.__lc.openSettings('account')); await sleep(900);
  await ctrlK();
  ok(await isOpen() && await page.evaluate(() => !document.getElementById('settings')), 'Ctrl+K com as Configurações abertas: fecha as Configurações e abre a busca por cima');
  await page.keyboard.press('Escape'); await sleep(400);
  // com outra janela aberta (ex.: renomear): Ctrl+K abre a busca por cima e o Esc fecha só a busca, a outra continua
  // (o QA viu as duas fecharem: agora o próprio campo da busca trata o Esc e ele não chega às outras janelas)
  await page.evaluate(() => { window.__lc.import('state.js').then(m => { window.__pb = m.promptBox('Renomear', 'Nome', 'teste'); }); }); await sleep(500);
  await ctrlK();
  const two = await page.evaluate(() => document.querySelectorAll('.backdrop:not(.leaving)').length);
  await page.keyboard.press('Escape'); await sleep(500);
  const after = await page.evaluate(() => ({ qs: !!document.querySelector('.qs-bd:not(.leaving)'), other: [...document.querySelectorAll('.backdrop:not(.leaving)')].some(b => /Renomear/.test(b.textContent)), focus: document.activeElement?.closest('.backdrop')?.textContent.includes('Renomear') }));
  ok(two === 2 && !after.qs && after.other && after.focus, 'outra janela aberta: Esc fecha só a busca; a outra continua, com o foco nela', { two, after });
  await page.keyboard.press('Escape'); await sleep(400);
  ok(await page.evaluate(() => !document.querySelector('.backdrop:not(.leaving)')), 'o Esc seguinte fecha a outra janela');
  // Ctrl+Shift+F continua levando à busca no topo da coluna das conversas (acha mensagens)
  await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.press('F'); await page.keyboard.up('Shift'); await page.keyboard.up('Control'); await sleep(700);
  ok(await page.evaluate(() => window.__lc.S.view.gid === '@me' && document.activeElement?.id === 'dm-q' && !document.querySelector('.qs-bd:not(.leaving)')), 'Ctrl+Shift+F: vai para a tela Resenha e foca a busca da coluna');
  // só o que a pessoa já vê: o Bob não tem Conectar na sala Secreta e não está no servidor Família
  {
    const pb = await browser.newPage(); await pb.setViewport({ width: 1280, height: 800 });
    pb.on('pageerror', e => { console.log('  PAGEERROR(bob)', e.message); fails++; });
    await pb.evaluateOnNewDocument(t => { localStorage.lc_token = t; }, tB); await pb.goto(BASE); await pb.waitForSelector('#rail .rail-wrap'); await sleep(800);
    await ctrlK(pb); await pb.keyboard.type('!'); await sleep(150); let rb = await rows(pb);
    ok(rb.some(x => x.name === 'Jogatina') && !rb.some(x => x.name === 'Secreta'), 'Bob: sala de voz sem Conectar fica de fora: ' + rb.map(x => x.name).join(', '));
    await typeQ('secreta', pb); rb = await rows(pb);
    ok(!rb.length, 'Bob: nem pelo nome a sala Secreta aparece');
    await typeQ('*', pb); rb = await rows(pb);
    ok(rb.length && rb.every(x => x.name === 'Servidor Teste'), 'Bob: só os servidores dele (o Família da Alice fica de fora): ' + rb.map(x => x.name).join(', '));
    await pb.close();
  }
  await page.evaluate((g, c) => window.__lc.go(g, c), g.id, avisos.id); await sleep(800);
  await page.evaluate(() => { const ta = document.querySelector('#composer textarea'); ta.value = ''; ta.dispatchEvent(new Event('input')); });

  await page.evaluate(() => { const ta = document.querySelector('#composer textarea'); ta.focus(); ta.value = 'a'.repeat(3700); ta.dispatchEvent(new Event('input')); });
  ok(await page.$eval('.msg-count', e => !e.classList.contains('hidden') && e.textContent === '300'), 'contador mostra quanto falta perto do limite (300)');
  await page.evaluate(async () => { const ta = document.querySelector('#composer textarea'); ta.value = ''; ta.dispatchEvent(new Event('input')); ta.focus(); await navigator.clipboard.writeText('linha de log '.repeat(600)); });
  await page.keyboard.down('Control'); await page.keyboard.press('v'); await page.keyboard.up('Control'); await sleep(1500);
  const pasted = await page.evaluate(() => ({ len: document.querySelector('#composer textarea').value.length, att: document.querySelector('#attach-prev')?.innerText || '' }));
  ok(pasted.len === 0 && /mensagem\.txt/.test(pasted.att), 'colar 7800 caracteres: vai como mensagem.txt em vez de cortar calado ' + JSON.stringify(pasted));
  await page.evaluate(async () => { await navigator.clipboard.writeText('curto'); });
  await page.keyboard.down('Control'); await page.keyboard.press('v'); await page.keyboard.up('Control'); await sleep(200);
  ok(await page.$eval('#composer textarea', e => e.value) === 'curto', 'texto curto colado entra normal');
} catch (e) { console.log('  ERRO', e); fails++; }
await browser.close(); srv.kill();
rmRetry(DATA);
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
