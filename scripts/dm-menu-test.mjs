// Menu da linha da conversa direta (public/usermenu.js dmMenu): ordem exata dos itens e divisórias, marcar como lido, fixar,
// um desenho em cada item (rosa só em Remover Amigo e Bloquear/Desbloquear, no claro e no escuro, com e sem o mouse),
// Bloquear e Remover sempre perguntam antes (aqui, na lista de amigos, nos pedidos e no menu da pessoa), nota (menu, perfil, outro aparelho, nunca para
// outra pessoa), estados da amizade, deixar de ignorar pelo perfil (o menu da conversa não tem mais "Ignorar"), silenciar (som, aviso, número, título e
// ao reabrir), o mesmo menu dentro de chamada, o menu da pessoa dos outros lugares sem mudança, teclado e toque.
// Lista de amigos (friendMenu): os mesmos itens sem Marcar como Lido e Fixar e com Mensagem; silenciar quem não tem conversa.
// Menu da mensagem (msgactions.js msgMenu): reações no topo, um desenho em cada item na ordem pedida, Apagar só na minha e Reportar na dos
// outros, também na conversa direta (rosa, como Bloquear), o mesmo brilho; pelo clique direito, pelo botão Mais e na folha do celular.
// Perfil completo: desenhos do usuário em Mensagem e Amigos; o avatar grande ganha a borda de "falando" e perde ao parar, sem sair do lugar.
// FOTOS=<pasta>: salva o menu no claro, no escuro e no celular. V=1: mostra os valores. Uso: node scripts/dm-menu-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
import { createPushAlerts } from '../server/pushalerts.js';
const BASE = await ownServer('dmmenu', 3476, 41960);
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium', FOTOS = process.env.FOTOS;
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && (!c || process.env.V) ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const call = (u, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(u ? { authorization: 'Bearer ' + u.tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().catch(() => ({})));
const reg = async (n) => { const r = await call(null, 'POST', '/register', { username: n, password: 'Teste.senha-123' }); return { n, tok: r.token, id: (await call({ tok: r.token }, 'PATCH', '/me', {})).id }; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const until = (p, fn, ...a) => p.waitForFunction(fn, { timeout: 8000, polling: 50 }, ...a).then(() => true, () => false);

// celular: silenciada, a mensagem e a ligação não viram aviso (o mesmo código do servidor, sem rede)
{
  const sent = [], prefs = { b: {} };
  const al = createPushAlerts({ push: { has: () => true, send: (u, k) => sent.push(k) }, prefsOf: (u) => prefs[u], all: () => [{ user_id: 'a' }, { user_id: 'b' }], get: () => null, userPub: () => ({ display_name: 'Ana' }),
    looking: () => false, lookingGuild: () => false, inCall: () => null, canJoin: () => true, presenceVisible: () => true, isInvisible: () => false });
  const both = (id) => { sent.length = 0; al.onDm({ author_id: 'a', content: 'oi' }, { id }); al.onVoiceJoin({ id }, 'a', 0); return sent.join(); };
  ok(both('d1') === 'dm,call', 'aviso no celular: sem silenciar, mensagem e ligação avisam', sent);
  prefs.b = { notifyCfg: { channels: { d2: true, d3: Date.now() + 6e4, d4: Date.now() - 1 } } };
  ok(both('d2') === '' && both('d3') === '' && both('d4') === 'dm,call', 'aviso no celular: silenciada (sempre ou por um tempo) não avisa; passado o tempo, avisa');
}
try {
  const [ana, beto, caio, duda, edu, fabi, gil] = await Promise.all(['ana', 'beto', 'caio', 'duda', 'edu', 'fabi', 'gil'].map(reg));
  // beto: amigo; caio: ninguém; duda pediu amizade para a ana; a ana pediu para o edu; fabi: bloqueada mais adiante
  await call(beto, 'POST', '/relationships', { username: 'ana' }); await call(ana, 'PUT', '/relationships/' + beto.id, {});
  await call(gil, 'POST', '/relationships', { username: 'ana' }); await call(ana, 'PUT', '/relationships/' + gil.id, {}); // gil: amigo sem conversa nenhuma
  await call(duda, 'POST', '/relationships', { username: 'ana' }); await call(ana, 'POST', '/relationships', { username: 'edu' });
  const g1 = await call(ana, 'POST', '/guilds', { name: 'Turma' }); await call(ana, 'POST', '/guilds', { name: 'Outra' });
  for (const u of [beto, caio, duda, edu, fabi]) await call(u, 'POST', '/invites/' + (await call(ana, 'POST', `/guilds/${g1.id}/invites`, {})).code);
  const dm = {}; for (const u of [beto, caio, duda, edu, fabi]) dm[u.n] = (await call(ana, 'POST', '/dms', { user_id: u.id })).id;
  const say = (u, text) => call(u, 'POST', `/channels/${dm[u.n]}/messages`, { content: text });

  const open = async (u, opt = {}) => {
    const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); p.ctx = ctx;
    p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    if (opt.frames) { const c = await p.createCDPSession(); await c.send('Network.enable'); c.on('Network.webSocketFrameReceived', f => opt.frames.push(f.response.payloadData)); }
    if (opt.phone) await p.emulate({ viewport: { width: 390, height: 780, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/143 Mobile Safari/537.36' });
    else await p.setViewport({ width: 1280, height: 860 });
    await p.evaluateOnNewDocument(() => { // conta sons e avisos
      window.__sons = 0; window.__avisos = []; window.__rel = []; // __rel: pedidos que mexem em amizade e bloqueio
      const f0 = window.fetch; window.fetch = function (u, o) { if (/\/relationships/.test(String(u?.url || u)) && o?.method && o.method !== 'GET') window.__rel.push(o.method + (o.body || '')); return f0.apply(this, arguments); };
      window.__rosa = () => { const i = document.createElement('i'); i.style.color = 'var(--red-txt)'; document.body.append(i); const c = getComputedStyle(i).color; i.remove(); return c; };
      const st = OscillatorNode.prototype.start; OscillatorNode.prototype.start = function (...a) { window.__sons++; return st.apply(this, a); };
      window.Notification = class { static permission = 'granted'; static requestPermission = async () => 'granted'; constructor(t) { window.__avisos.push(t); } close() { } };
    });
    await p.goto(BASE); await p.evaluate((t) => { localStorage.lc_token = t; }, u.tok); await p.reload(); await p.waitForSelector('#rail .rail-wrap');
    await until(p, () => window.__lc?.S.synced);
    await p.evaluate(() => { window.__lc.S.prefs.chPreview = 'off'; window.__lc.go('@me'); });
    await p.waitForSelector('#side-list .dmrow'); await sleep(400);
    await p.evaluate(() => document.querySelectorAll('.backdrop').forEach(b => b.remove()));
    return p;
  };
  const row = (n) => `#side-list .dmrow[data-cid="${dm[n]}"]`;
  // itens do menu de cima: texto, "---" na divisória, "[x]" no apagado e " >" no que tem submenu
  const items = (p) => p.evaluate(() => {
    const m = [...document.querySelectorAll('.menu:not(.leaving)')].at(-1); if (!m) return null;
    return [...m.children].filter(c => !c.classList.contains('sh-grip')).map(c => c.classList.contains('sp') ? '---' : (c.getAttribute('aria-disabled') ? '[x] ' : '') + (c.querySelector('.itl span') || c.querySelector('.mlab') || c).textContent.trim() + (c.classList.contains('it') && c.querySelector('.car') ? ' >' : ''));
  });
  const fechado = (p) => until(p, () => !document.querySelector('.menu:not(.leaving)'));
  const close = async (p) => { await p.keyboard.press('Escape'); await fechado(p); await sleep(140); };
  const rclick = async (p, n) => { if (await p.$('.menu:not(.leaving)')) await close(p); await p.click(row(n), { button: 'right' }); await p.waitForSelector('.menu:not(.leaving)'); return items(p); };
  const pick = async (p, label) => {
    const did = await p.evaluate((l) => { const i = [...document.querySelectorAll('.menu:not(.leaving) .it')].find(x => (x.querySelector('.itl span') || x.querySelector('.mlab') || x).textContent.trim() === l); i?.click(); return !!i; }, label);
    if (!did) throw new Error('sem o item ' + label); await sleep(120);
  };
  const ultimo = async (p) => { await p.evaluate(() => [...document.querySelectorAll('.menu:not(.leaving) .it')].at(-1).click()); await sleep(80); };
  const modalBtn = async (p, label) => { await p.waitForSelector('.modal'); await p.evaluate((l) => [...document.querySelectorAll('.backdrop:not(.leaving) .mf .btn')].find(b => b.textContent === l).click(), label); await until(p, () => !document.querySelector('.backdrop')); };
  const foto = async (p, n) => { if (FOTOS) { await sleep(250); await p.screenshot({ path: `${FOTOS}/${n}.png` }); } };
  const rel = (p, u, t) => until(p, (u, t) => (window.__lc.S.rels.get(u)?.type || 0) === t, u.id, t);
  const pref = (p) => p.evaluate((c) => window.__lc.S.prefs.notifyCfg?.channels?.[c] ?? null, dm.beto);
  // o: { read: há não lida, pin, note, rel: texto no lugar de Remover Amigo (null = bloqueada), muted, n: nome }
  const ESPERADO = (o = {}) => [(o.read ? '' : '[x] ') + 'Marcar como Lido', '---', o.pin ? 'Desafixar' : 'Fixar', '---', 'Perfil', 'Iniciar Ligação', (o.note ? 'Editar' : 'Adicionar') + ' Nota', '---', 'Convidar para Servidor >',
    ...(o.rel === null ? [] : [o.rel || 'Remover Amigo']), o.rel === null ? 'Desbloquear' : 'Bloquear', '---', o.muted ? `Reativar @${o.n || 'beto'}` : `Silenciar @${o.n || 'beto'} >`];

  const A = await open(ana);
  let got = await rclick(A, 'beto');
  ok(same(got, ESPERADO()), 'amigo: itens e divisórias na ordem pedida, "Marcar como Lido" apagado', got);
  const look = await A.evaluate(() => {
    const m = document.querySelector('.menu:not(.leaving)'), its = [...m.querySelectorAll('.it')], it = (t) => its.find(i => i.textContent.trim().startsWith(t)), cs = getComputedStyle;
    return { sp: cs(m.querySelector('.sp')).margin, icons: its.filter(i => i.firstElementChild.matches('.mic') && i.firstElementChild.querySelector('svg path')).length, n: its.length, boxes: new Set(its.map(i => { const r = i.firstElementChild; return [r.offsetLeft, r.offsetWidth, r.offsetHeight].join(); })).size,
      reds: its.filter(i => cs(i.querySelector('.mic svg')).fill === window.__rosa()).map(i => i.textContent), lixo: document.querySelectorAll('.menu [id], .menu style, .menu clipPath, .s0, #cp1, #Clip-Path, [id^="clip0_"]').length, cars: m.querySelectorAll('.car svg').length, strong: it('Silenciar').querySelector('strong')?.textContent,
      sub: it('Adicionar Nota').querySelector('small')?.textContent, red: cs(it('Bloquear')).color, rm: cs(it('Remover')).color, perfil: cs(it('Perfil')).color, role: m.getAttribute('role'), roles: its.every(i => i.getAttribute('role') === 'menuitem'), seps: [...m.querySelectorAll('.sp')].every(i => i.getAttribute('role') === 'separator'), label: m.getAttribute('aria-label') };
  });
  ok(look.n === 9 && look.icons === 9 && look.boxes === 1, 'um desenho em cada item já na abertura, todos do mesmo tamanho e alinhados', look);
  ok(same(look.reds, ['Remover Amigo', 'Bloquear']) && !look.lixo, 'desenho rosa só em Remover Amigo e Bloquear; nenhum id nem classe dos SVGs na página', look);
  ok(look.sp === '8px 0px' && look.cars === 2 && look.strong === '@beto' && look.sub === 'Só você vê', 'visual: divisória de 8 px, seta nos dois submenus, nome em negrito, "Só você vê"', look);
  ok(look.red !== look.perfil && look.rm === look.red, 'texto em rosa em Remover Amigo e Bloquear', look);
  ok(look.role === 'menu' && look.roles && look.seps && look.label === 'Ações da conversa', 'papéis para leitor de tela: menu, menuitem e separator', look);
  // cores de Bloquear e Remover Amigo: paradas, com o mouse em cima e com o foco do teclado
  const tema = (t) => A.evaluate((t) => { const l = window.__lc; l.S.prefs.theme = t; return l.import('state.js').then(m => m.applyTheme()); }, t);
  const cor = (l) => A.evaluate((l) => { const b = [...document.querySelectorAll('.menu:not(.leaving) .it')].find(i => i.textContent === l), c = getComputedStyle; return { ic: c(b.querySelector('.mic svg')).fill, txt: c(b).color, bg: c(b).backgroundColor, foco: b === document.activeElement, rosa: window.__rosa() }; }, l);
  // passa o mouse em cada item do menu aberto (ou do submenu) e compara com "Convidar para Servidor": mesmo fundo, texto e desenho, um aceso por vez.
  // Remover Amigo e Bloquear: rosa cheio com texto e desenho pretos. Apagado: sem destaque. Desbloquear: o desenho continua rosa
  const PRETO = 'rgb(0, 0, 0)', brilho = async (p, onde, nivel = 0, perigoRe = /^(Remover Amigo|Bloquear)$/, perigoNome = 'Remover Amigo e Bloquear') => {
    const ler = () => p.evaluate((nivel) => {
      const cs = getComputedStyle, cor = (v) => { const i = document.createElement('i'); i.style.color = v; document.body.append(i); const c = cs(i).color; i.remove(); return c; };
      return { red: cor('var(--red)'), rosa: cor('var(--red-txt)'), its: [...[...document.querySelectorAll('.menu:not(.leaving)')][nivel].querySelectorAll('.it')].map(b => { const r = b.getBoundingClientRect(), s = b.querySelector('.mic svg'); return { t: b.textContent, x: r.left + 50, y: r.top + r.height / 2, off: b.classList.contains('off'), bg: cs(b).backgroundColor, txt: cs(b).color, ic: s && cs(s).fill }; }) };
    }, nivel);
    const ini = (await ler()).its, ruins = [], vai = async (i) => { await p.mouse.move(ini[i].x + 3, ini[i].y); await p.mouse.move(ini[i].x, ini[i].y); await sleep(40); const l = await ler(); return { ...l, v: l.its[i], acesos: l.its.filter(x => x.bg !== ini[0].bg).map(x => x.t) }; };
    const c = ini.findIndex(x => x.t === 'Convidar para Servidor'), ref = (await vai(c < 0 ? 0 : c)).v;
    for (let i = 0; i < ini.length; i++) {
      const { v, acesos, red, rosa } = await vai(i), perigo = perigoRe.test(v.t);
      const certo = v.off ? !acesos.length && v.txt === ini[i].txt : same(acesos, [v.t]) && (perigo ? v.bg === red && v.txt === PRETO && v.ic === PRETO && ini[i].txt === rosa && ini[i].ic === rosa : v.bg === ref.bg && v.txt === ref.txt && (v.t === 'Desbloquear' ? v.ic === rosa : v.ic === ref.ic || !v.ic));
      if (!certo) ruins.push({ v, acesos });
    }
    ok(!ruins.length && ref.bg !== ini[0].bg, `${onde}: cada opção acende com o mouse igual a Convidar para Servidor, uma por vez; ${perigoNome} em rosa cheio com letra e desenho pretos`, { ref, ruins }); return vai;
  };
  for (const t of ['dark', 'light']) {
    await close(A); await tema(t); await rclick(A, 'beto'); await sleep(250); const n = t === 'dark' ? 'escuro' : 'claro';
    const vai = await brilho(A, n); await vai(2); await foto(A, n + '-perfil'); await vai(6); await foto(A, n + '-remover');
    // janela do app sem foco: o :focus não vale e só o item com submenu aberto acendia
    const semFoco = async (i) => { await vai(i); await A.evaluate(() => document.activeElement.blur()); await sleep(40); return (await cor(i === 2 ? 'Perfil' : 'Bloquear')); };
    const p0 = await cor('Fixar'), p1 = await semFoco(2), b2 = await semFoco(7);
    ok(!p1.foco && p1.bg !== p0.bg && !b2.foco && b2.txt === PRETO && b2.ic === PRETO && b2.bg !== p1.bg, `${n}: sem o foco, o item debaixo do mouse continua aceso`, { p0, p1, b2 });
    await vai(5); await A.waitForFunction(() => document.querySelectorAll('.menu:not(.leaving)').length === 2, { timeout: 3000 }); await sleep(250); await brilho(A, n + ', servidores do submenu', 1);
    await vai(8); await sleep(300); await brilho(A, n + ', tempos de silenciar', 1);
    const b1 = await cor('Perfil'); await vai(7);
    await A.keyboard.press('ArrowUp'); await A.keyboard.press('ArrowDown'); await sleep(300); const k = await cor('Bloquear');
    ok(k.foco && k.ic === PRETO && k.txt === PRETO && k.bg !== b1.bg, `${n}: no foco do teclado, o mesmo rosa cheio com letra e desenho pretos`, k); await foto(A, n + '-teclado');
    await A.keyboard.press('Enter'); await A.waitForSelector('.modal .btn.red'); await sleep(300); await A.mouse.move(6, 6); await sleep(250);
    const q = await A.evaluate(() => { const i = document.createElement('i'); i.style.color = 'var(--red)'; document.body.append(i); const r = getComputedStyle(i).color, b = getComputedStyle(document.querySelector('.modal .btn.red')); i.remove(); return { bg: b.backgroundColor, txt: b.color, r }; });
    ok(q.bg === q.r && q.txt !== q.bg, `${n}: o botão de confirmar sai no rosa da paleta`, q); await foto(A, n + '-confirma'); await modalBtn(A, 'Cancelar'); await sleep(250);
  }
  await close(A); await tema('dark');
  await A.evaluate((c) => window.__lc.go('@me', c), dm.beto); await A.waitForSelector('#composer textarea'); await A.focus('#composer textarea'); await rclick(A, 'beto'); await sleep(250); await brilho(A, 'conversa aberta, cursor no campo de mensagem');
  await close(A); await A.evaluate(() => window.__lc.go('@me')); await sleep(300); await rclick(A, 'beto'); await A.evaluate(() => document.querySelector('.menu').focus());
  await foto(A, 'escuro');
  await A.evaluate(() => document.querySelector('.menu .it').click()); await sleep(80);
  ok(!!await A.$('.menu:not(.leaving)'), 'clicar em "Marcar como Lido" apagado não faz nada e o menu fica');

  // lido
  await say(beto, 'oi'); await say(beto, 'tudo bem?'); await until(A, (c) => window.__lc.S.mentions[c] === 2, dm.beto);
  got = await rclick(A, 'beto'); ok(same(got, ESPERADO({ read: 1 })), 'com mensagem nova, "Marcar como Lido" fica ativo', got); await sleep(250); await brilho(A, 'com mensagem nova');
  await pick(A, 'Marcar como Lido');
  ok(await until(A, (c) => !window.__lc.S.unread[c] && !window.__lc.S.mentions[c] && document.title === 'Resenha', dm.beto), 'marcou como lido: sai o número da lista e do título');

  // fixar
  await rclick(A, 'beto'); await pick(A, 'Fixar');
  ok(await until(A, (c) => document.querySelector('#side-list .cat')?.textContent === 'Fixadas' && !!document.querySelector(`#side-list .dmrow[data-cid="${c}"] .dmpin`), dm.beto), 'Fixar leva a conversa para o topo');
  got = await rclick(A, 'beto'); ok(same(got, ESPERADO({ pin: 1 })), 'fixada: o item vira Desafixar', got); await sleep(250); await brilho(A, 'fixada');
  await pick(A, 'Desafixar'); ok(await until(A, () => !document.querySelector('#side-list .dmpin')), 'Desafixar tira do topo');

  // nota
  const SEGREDO = 'nota-so-da-ana-7788', nota = (p) => p.evaluate((u) => window.__lc.S.prefs.notes?.[u] || '', beto.id);
  await rclick(A, 'beto'); await pick(A, 'Adicionar Nota'); await A.waitForSelector('.modal textarea');
  ok(await A.evaluate(() => document.activeElement.tagName === 'TEXTAREA' && document.activeElement.maxLength === 256), 'Adicionar Nota abre o campo já com o cursor, até 256 letras');
  await foto(A, 'nota'); await A.keyboard.type(SEGREDO); await modalBtn(A, 'Salvar');
  ok(await nota(A) === SEGREDO, 'nota guardada nas preferências');
  got = await rclick(A, 'beto'); ok(same(got, ESPERADO({ note: 1 })), 'com nota escrita: Editar Nota', got); await sleep(250); await brilho(A, 'com nota'); await close(A);
  await sleep(1400);
  const frames = [], [A2, B] = await Promise.all([open(ana), open(beto, { frames })]); // A2: aparelho novo, começa sem nada e recebe da conta
  got = await rclick(A2, 'beto'); ok(same(got, ESPERADO({ note: 1 })), 'a nota aparece em outro aparelho (entrando agora)', got);
  await pick(A2, 'Editar Nota'); await A2.waitForSelector('.modal textarea');
  ok(await A2.evaluate(() => document.querySelector('.modal textarea').value) === SEGREDO, 'Editar Nota traz o texto');
  await A2.evaluate(() => { document.querySelector('.modal textarea').value = ''; }); await A2.keyboard.type(SEGREDO + ' v2'); await modalBtn(A2, 'Salvar');
  ok(await until(A, (u, v) => window.__lc.S.prefs.notes[u] === v, beto.id, SEGREDO + ' v2'), 'editada no aparelho novo, muda sozinha no outro (o ajuste vai mesmo para a conta)', await nota(A));
  await A.evaluate((u) => window.__lc.import('usermenu.js').then(m => m.openUserProfile(u)), beto.id); await A.waitForSelector('.upnote');
  ok(await A.evaluate(() => document.querySelector('.upnote').value) === SEGREDO + ' v2', 'a mesma nota no perfil completo');
  const perfil = JSON.stringify(await Promise.all([call(beto, 'GET', '/users/' + ana.id), call(beto, 'GET', '/users/' + beto.id), call(beto, 'GET', '/me/settings'), call(caio, 'GET', '/users/' + beto.id)]));
  await B.reload(); await B.waitForSelector('#side-list .dmrow'); await sleep(500);
  ok(frames.length > 3 && !frames.some(f => f.includes('nota-so-da-ana')) && perfil.includes(beto.id) && !perfil.includes('nota-so-da-ana'), 'a nota nunca vai para outra pessoa: nem no perfil (GET /users/:id) nem pela conexão dela', { frames: frames.length });
  await A.evaluate(() => { const t = document.querySelector('.upnote'); t.value = ''; t.dispatchEvent(new Event('change')); document.querySelector('.upclose').click(); });
  got = await rclick(A, 'beto'); ok(same(got, ESPERADO()), 'nota apagada no perfil: volta a Adicionar Nota', got); await close(A);
  await A2.ctx.close();

  // Bloquear e Remover perguntam antes: Cancelar, Esc e clicar fora não chamam nada; só o botão da janela chama
  const pedidos = (p = A) => p.evaluate(() => window.__rel.splice(0));
  const confirma = async (onde, abre, btn, texto, espera) => {
    const r = {}; await pedidos();
    for (const como of ['Cancelar', 'Esc', 'fora', btn]) {
      await abre(); await A.waitForSelector('.modal', { timeout: 4000 }); await sleep(250);
      if (como === 'Cancelar') { r.texto = await A.evaluate(() => [document.querySelector('.modal h2').textContent, document.querySelector('.modal .mh p').textContent].join(' | ')); if (r.texto.startsWith('Bloquear')) await foto(A, 'confirma'); }
      if (como === 'Esc') await A.keyboard.press('Escape'); else if (como === 'fora') await A.mouse.click(6, 6); else await A.evaluate((l) => [...document.querySelectorAll('.backdrop:not(.leaving) .mf .btn')].find(b => b.textContent === l).click(), como);
      await until(A, () => !document.querySelector('.backdrop')); await sleep(250); r[como] = await pedidos();
    }
    ok(!r.Cancelar.length && !r.Esc.length && !r.fora.length && same(r[btn], espera) && r.texto === texto, `${onde}: pergunta antes; Cancelar, Esc e clicar fora não fazem nada`, r);
  };
  const BLOQ = (n, amigo) => `Bloquear usuário | Bloquear ${n}? Essa pessoa não vai poder mandar mensagem direta, pedido de amizade nem convite de chamada para você.${amigo ? ' A amizade de vocês também é desfeita.' : ''}`, REM = (n) => `Remover amizade | Remover ${n} dos seus amigos?`;
  const PUT2 = ['PUT{"type":2}'];
  // só abre a pergunta e cancela
  const pergunta = async (texto) => { await pedidos(); await A.waitForSelector('.modal', { timeout: 4000 }); const t = await A.evaluate(() => [document.querySelector('.modal h2').textContent, document.querySelector('.modal .mh p').textContent].join(' | ')); await modalBtn(A, 'Cancelar'); return t === texto && !(await pedidos()).length; };

  // estados da amizade
  const desenhos = () => A.evaluate(() => { const its = [...document.querySelectorAll('.menu:not(.leaving) .it')]; return { todos: its.every(i => i.querySelector('.mic svg path')), reds: its.filter(i => getComputedStyle(i.querySelector('.mic svg')).fill === window.__rosa()).map(i => i.textContent) }; });
  for (const [n, l] of [['caio', 'Adicionar Amigo'], ['duda', 'Aceitar Amizade'], ['edu', 'Cancelar Pedido']]) { got = await rclick(A, n); const d = await desenhos(); ok(same(got, ESPERADO({ rel: l, n })) && d.todos && same(d.reds, ['Bloquear']), `no lugar de Remover Amigo: ${l}, com desenho e sem rosa`, [got, d]); await sleep(250); await brilho(A, l); }
  await rclick(A, 'duda'); await pick(A, 'Aceitar Amizade'); await rel(A, duda, 1);
  got = await rclick(A, 'duda'); ok(got.includes('Remover Amigo'), 'Aceitar Amizade aceita e vira Remover Amigo', got);
  await confirma('Remover Amigo', async () => { await rclick(A, 'duda'); await pick(A, 'Remover Amigo'); }, 'Remover', REM('duda'), ['DELETE']); ok(await rel(A, duda, 0), 'confirmou: removeu');
  // de novo amiga: a mesma pergunta no X da lista de amigos; Ignorar e Cancelar pedido seguem sem perguntar
  await call(duda, 'POST', '/relationships', { username: 'ana' }); await rel(A, duda, 3); await rclick(A, 'duda'); await pick(A, 'Aceitar Amizade'); await rel(A, duda, 1);
  await rclick(A, 'duda'); await pick(A, 'Bloquear'); ok(await pergunta(BLOQ('duda', true)), 'Bloquear uma amiga avisa que a amizade também é desfeita');
  const lista = async () => { await A.evaluate(() => window.__lc.go('@me')); await sleep(250); await A.evaluate(() => [...document.querySelectorAll('#topbar .tab, #home .tab')].find(t => /Todos/.test(t.textContent))?.click()); await A.waitForSelector('.frow'); await sleep(250); };
  await lista(); await confirma('X da lista de amigos', () => A.evaluate(() => [...document.querySelectorAll('.frow')].find(r => /duda/.test(r.textContent)).querySelector('.circle.no').click()), 'Remover', REM('duda'), ['DELETE']);
  ok(await rel(A, duda, 0), 'X da lista de amigos: confirmou, removeu');
  await rclick(A, 'edu'); await pick(A, 'Cancelar Pedido'); ok(await rel(A, edu, 0), 'Cancelar Pedido cancela');
  await rclick(A, 'caio'); await pick(A, 'Adicionar Amigo'); ok(await rel(A, caio, 4), 'Adicionar Amigo manda o pedido');
  await confirma('Bloquear', async () => { await rclick(A, 'fabi'); await pick(A, 'Bloquear'); }, 'Bloquear', BLOQ('fabi'), PUT2); ok(await rel(A, fabi, 2), 'confirmou: bloqueou');
  got = await rclick(A, 'fabi'); let ds = await desenhos(); ok(same(got, ESPERADO({ rel: null, n: 'fabi' })) && ds.todos && same(ds.reds, ['Desbloquear']), 'bloqueada: Desbloquear com o mesmo desenho rosa, sem amizade', [got, ds]); await sleep(250); await brilho(A, 'bloqueada');
  await pick(A, 'Desbloquear'); ok(await rel(A, fabi, 0) && !await A.$('.modal'), 'Desbloquear desbloqueia sem perguntar');
  // caixa de entrada > Pedidos > Mais > Bloquear
  await call(fabi, 'POST', '/relationships', { username: 'ana' }); await rel(A, fabi, 3);
  await confirma('Bloquear nos pedidos', async () => {
    await A.evaluate(() => { if (!document.querySelector('.inboxpop:not(.leaving)')) document.querySelector('.inbox-btn').click(); }); await A.waitForSelector('.inboxpop .ib-tabs button'); await sleep(300);
    await A.evaluate(() => [...document.querySelectorAll('.inboxpop .ib-tabs button')].find(b => /Pedidos/.test(b.textContent)).click()); await A.waitForSelector(`.ib-req[data-uid="${fabi.id}"] .ib-btn`);
    await A.evaluate((u) => document.querySelector(`.ib-req[data-uid="${u}"] .ib-btn`).click(), fabi.id); await A.waitForSelector('.menu:not(.leaving)'); await pick(A, 'Bloquear');
  }, 'Bloquear', BLOQ('fabi'), PUT2); ok(await rel(A, fabi, 2), 'pedidos: confirmou, bloqueou');
  await A.evaluate(() => document.body.click()); await rclick(A, 'fabi'); await pick(A, 'Desbloquear'); await rel(A, fabi, 0);
  // ignorar saiu deste menu: sem amizade, sem servidor em comum e sem nenhuma mensagem dela, ainda dá pelo perfil > Mais
  await call(fabi, 'DELETE', `/guilds/${g1.id}/members/${fabi.id}`); await until(A, (u) => ![...window.__lc.S.guilds.values()].some(g => g.members?.has(u)), fabi.id);
  const pelaConversa = async () => { await rclick(A, 'fabi'); await pick(A, 'Perfil'); await A.waitForSelector('.popout'); await sleep(300); await A.evaluate(() => (document.querySelector('.popout .pav, .popout .avatar') || document.querySelector('.popout')).click()); await A.waitForSelector('.upico'); await A.evaluate(() => document.querySelector('.upico').click()); await A.waitForSelector('.menu:not(.leaving)'); return items(A); };
  const ign = () => A.evaluate((u) => !!window.__lc.S.prefs.ignored?.[u], fabi.id), fecha = async () => { await A.evaluate(() => document.querySelector('.upclose')?.click()); await sleep(200); };
  got = await pelaConversa(); ok(got.includes('Ignorar'), 'Ignorar continua no menu da pessoa', got); await pick(A, 'Ignorar'); ok(await ign(), 'ignorou'); await fecha();
  got = await rclick(A, 'fabi'); ok(same(got, ESPERADO({ rel: 'Adicionar Amigo', n: 'fabi' })), 'ignorada: o menu da conversa não mostra nada de ignorar', got); await close(A);
  got = await pelaConversa(); ok(got.includes('Deixar de ignorar'), 'sem amizade, servidor nem mensagem: Deixar de ignorar em Perfil > Mais', got); await pick(A, 'Deixar de ignorar'); ok(!await ign(), 'deixou de ignorar'); await fecha();

  // convidar: só servidores em que a pessoa ainda não está (na Turma o beto já está)
  await rclick(A, 'beto'); await pick(A, 'Convidar para Servidor'); got = await items(A);
  ok(same(got, ['Outra']), 'Convidar para Servidor: só os servidores em que a pessoa não está', got);
  await pick(A, 'Outra'); ok(await until(B, () => [...window.__lc.S.dms.values()].some(d => /\/invite\//.test(d.last_message?.content || ''))), 'o convite chega pela conversa');
  await B.ctx.close();

  // silenciar: som, aviso, número, título e ao reabrir
  const zera = () => A.evaluate(() => { window.__sons = 0; window.__avisos.length = 0; });
  const lido = () => A.evaluate((c) => window.__lc.import('unread.js').then(m => m.ack(c, true)), dm.beto);
  const state = (p) => p.evaluate((c) => { const r = document.querySelector(`#side-list .dmrow[data-cid="${c}"]`); return { sons: window.__sons, avisos: window.__avisos.length, un: window.__lc.S.unread[c]?.count || 0, num: window.__lc.S.mentions[c] || 0, pill: r.querySelector('.pill')?.textContent || '', bold: r.classList.contains('unread'), rail: !!document.querySelector('#rail .dmnew'), title: document.title }; }, dm.beto);
  await lido(); await zera(); await say(beto, 'sem silenciar'); await until(A, (c) => window.__lc.S.mentions[c], dm.beto); await sleep(250);
  let st = await state(A); ok(st.sons > 0 && st.avisos === 1 && st.num === 1 && st.pill === '1' && st.title === '(1) Resenha', 'sem silenciar: som, aviso e número', st);
  await rclick(A, 'beto'); await ultimo(A); got = await items(A);
  ok(same(got, ['Por 15 minutos', 'Por 1 hora', 'Por 3 horas', 'Por 8 horas', 'Por 24 horas', 'Até eu reativar']), 'Silenciar: os mesmos tempos do canal', got);
  await pick(A, 'Por 1 hora'); await sleep(150);
  st = await state(A); ok(st.num === 0 && st.pill === '' && st.bold && st.title === 'Resenha', 'silenciou: o número que estava lá some, continua marcada como não lida', st);
  await zera(); await say(beto, 'silenciada'); await say(beto, `ei <@${ana.id}>`); await until(A, (c) => window.__lc.S.unread[c]?.count >= 3, dm.beto); await sleep(250);
  st = await state(A); ok(st.sons === 0 && st.avisos === 0 && st.num === 0 && st.pill === '' && st.bold && !st.rail && st.title === 'Resenha', 'silenciada: sem som, aviso, número nem título, e continua como não lida', st);
  got = await rclick(A, 'beto'); const hint = await A.evaluate(() => { const i = [...document.querySelectorAll('.menu:not(.leaving) .it')].at(-1); return [i.querySelector('small')?.textContent, i.querySelector('strong')?.textContent]; });
  ok(same(got, ESPERADO({ read: 1, muted: 1 })) && /^Silenciado até (amanhã )?\d\d:\d\d$/.test(hint[0]) && hint[1] === '@beto', 'silenciada: o item vira Reativar, com a hora em que acaba', { got, hint }); await sleep(250); await brilho(A, 'silenciada'); await close(A);
  ok(await A.evaluate((u) => !window.__lc.S.prefs.mutedUsers?.[u], beto.id), 'não mexe no "Silenciar para mim" (a voz da pessoa)');
  await sleep(1300);
  const A3 = await open(ana); st = await state(A3); // o servidor manda a menção contada; o ajuste vem da conta
  ok(st.un >= 3 && st.num === 0 && st.pill === '' && st.bold && st.title === 'Resenha', 'entrando em outro aparelho: não lida, sem número (nem o da menção)', st);
  await A3.reload(); await A3.waitForSelector('#side-list .dmrow'); await sleep(500); st = await state(A3);
  ok(st.un >= 3 && st.num === 0 && st.pill === '' && st.title === 'Resenha', 'recarregando: continua sem número', st);
  await rclick(A, 'beto'); await pick(A, 'Reativar @beto'); await sleep(150); st = await state(A);
  ok(st.num === st.un && st.num >= 3 && st.pill === String(st.num) && await pref(A) === null, 'Reativar: o número volta', st);
  await zera(); await say(beto, 'voltou'); await sleep(400); st = await state(A); ok(st.sons > 0 && st.avisos === 1, 'reativada: som e aviso de novo', st);
  await sleep(1200); await rclick(A3, 'beto'); await ultimo(A3); await pick(A3, 'Até eu reativar');
  ok(await until(A, (c) => window.__lc.S.prefs.notifyCfg.channels[c] === true && !window.__lc.S.mentions[c] && document.title === 'Resenha', dm.beto), 'silenciada num aparelho, o número some no outro na hora');
  await rclick(A, 'beto'); await pick(A, 'Reativar @beto'); await A3.ctx.close(); await lido();

  // teclado
  const foco = () => A.evaluate(() => { const a = document.activeElement; return a.classList.contains('it') ? (a.querySelector('.itl span') || a.querySelector('.mlab')).textContent.trim() : a.matches('.dmrow') ? 'linha ' + a.dataset.cid : a.tagName + '.' + a.className; });
  const tecla = async (...ks) => { for (const k of ks) { await A.keyboard.press(k); await sleep(60); } return foco(); };
  const abre = async (shift) => { await A.focus(row('beto')); if (shift) { await A.keyboard.down('Shift'); await A.keyboard.press('F10'); await A.keyboard.up('Shift'); } else await A.keyboard.press('ContextMenu'); return until(A, () => document.querySelector('.menu:not(.leaving)')); };
  ok(await A.evaluate(() => document.querySelectorAll('#side-list .dmrow[tabindex="0"]').length === 1), 'a lista de conversas é uma parada só do Tab');
  ok(await abre(false) && await foco() === 'Fixar', 'tecla Menu na linha: abre e já marca o 1º item que dá para usar', await foco());
  ok(await tecla('ArrowUp') === 'Marcar como Lido' && await tecla('Enter') === 'Marcar como Lido', '↑ passa pelo item apagado e o Enter nele não faz nada');
  ok(await tecla('ArrowUp') === 'Silenciar @beto' && await tecla('ArrowDown') === 'Marcar como Lido' && await tecla('End') === 'Silenciar @beto' && await tecla('Home') === 'Marcar como Lido', '↑ e ↓ dão a volta; Home e End vão às pontas');
  ok(await tecla('End', 'ArrowRight') === 'Por 15 minutos' && await A.evaluate(() => document.querySelectorAll('.menu .it[aria-expanded="true"]').length === 1), '→ abre o submenu e entra nele');
  ok(await tecla('ArrowLeft') === 'Silenciar @beto' && await until(A, () => document.querySelectorAll('.menu:not(.leaving)').length === 1), '← volta para o item de antes e fecha o submenu');
  ok(await tecla('Escape') === 'linha ' + dm.beto && await fechado(A), 'Esc fecha tudo e o foco volta para a conversa', await foco());
  ok(await abre(true), 'Shift+F10 também abre'); await tecla('End', 'Enter', 'ArrowDown', 'Enter');
  ok(await pref(A) > Date.now() + 59 * 6e4 && await foco() === 'linha ' + dm.beto, 'Enter no submenu escolhe (Por 1 hora) e o foco volta para a conversa', [await pref(A), await foco()]);
  await abre(); await tecla('End', 'Enter'); ok(await pref(A) === null, 'Enter em Reativar reativa');
  await fechado(A); await A.focus(row('beto')); const ordem = await A.evaluate(() => [...document.querySelectorAll('#side-list .dmrow')].map(r => r.dataset.cid)), ib = ordem.indexOf(dm.beto), viz = ordem[ib + 1] || ordem[ib - 1];
  ok(await tecla(ordem[ib + 1] ? 'ArrowDown' : 'ArrowUp') === 'linha ' + viz, 'as setas andam entre as conversas');
  await tecla('Enter'); ok(await until(A, (c) => window.__lc.S.view.cid === c, viz), 'Enter na linha abre a conversa');
  // mouse: o destaque segue o foco e o submenu abre ao passar
  await rclick(A, 'beto'); const bx = await A.evaluate(() => { const r = [...document.querySelectorAll('.menu .it')].at(-1).getBoundingClientRect(); return [r.left + 30, r.top + 10]; });
  await A.mouse.move(bx[0], bx[1] - 60); await A.mouse.move(...bx); await sleep(200);
  ok((await items(A))[0] === 'Por 15 minutos' && await foco() === 'Silenciar @beto', 'passar o mouse abre o submenu, com um destaque só', [await items(A), await foco()]); await foto(A, 'escuro-submenu'); await close(A);

  // lista de amigos: o menu do usuário para a linha da pessoa, com os mesmos itens do menu da conversa
  const AMIGO = (o = {}) => ['Perfil', 'Mensagem', 'Iniciar Ligação', (o.note ? 'Editar' : 'Adicionar') + ' Nota', '---', 'Convidar para Servidor >', ...(o.rel === null ? [] : [o.rel || 'Remover Amigo']), o.rel === null ? 'Desbloquear' : 'Bloquear', '---', o.muted ? `Reativar @${o.n || 'beto'}` : `Silenciar @${o.n || 'beto'} >`];
  const frow = (u) => `#home .frow[data-uid="${u.id}"]`, amigos = async () => { await A.evaluate(() => { window.__lc.go('@me'); }); await A.waitForSelector(frow(beto)); await sleep(250); };
  const noAmigo = async (u = beto) => { if (await A.$('.menu:not(.leaving)')) await close(A); await A.click(frow(u) + ' .fn', { button: 'right' }); await A.waitForSelector('.menu:not(.leaving)'); await sleep(250); return items(A); };
  const certos = (nomes) => A.evaluate(async (nomes) => { const { icon } = await window.__lc.import('util.js'), d = (x) => [...x.querySelectorAll('path, circle, rect')].map(p => p.getAttribute('d') || p.outerHTML).join(); return [...document.querySelectorAll('.menu:not(.leaving) .it')].map((it, k) => { const n = document.createElement('i'); n.append(icon(nomes[k], 18)); return d(it.querySelector('.mic')) === d(n) && !!d(n) ? null : it.textContent; }).filter(Boolean); }, nomes);
  await amigos(); got = await noAmigo(); ok(same(got, AMIGO()), 'lista de amigos: os itens na ordem pedida', got);
  let ic = await certos(['dmprofile', 'circlebalao', 'dmligar', 'dmnota', 'invite', 'dmremover', 'dmbloquear', 'dmsilenciar']); ok(!ic.length, 'lista de amigos: o desenho certo em cada item', ic);
  for (const t of ['dark', 'light']) { await close(A); await tema(t); await noAmigo(); await brilho(A, 'lista de amigos, ' + (t === 'dark' ? 'escuro' : 'claro')); await foto(A, 'amigos-' + (t === 'dark' ? 'escuro' : 'claro')); }
  await close(A); await tema('dark'); await noAmigo(); await pick(A, 'Bloquear'); ok(await pergunta(BLOQ('beto', true)), 'lista de amigos: Bloquear pergunta antes'); await noAmigo(); await pick(A, 'Remover Amigo'); ok(await pergunta(REM('beto')), 'lista de amigos: Remover Amigo pergunta antes');
  await noAmigo(); await pick(A, 'Perfil'); ok(await until(A, () => /beto/.test(document.querySelector('.popout')?.textContent || '')), 'Perfil abre o cartão'); await close(A).catch(() => { });
  await noAmigo(); await pick(A, 'Mensagem'); ok(await until(A, (c) => window.__lc.S.view.cid === c, dm.beto), 'Mensagem abre a conversa'); await amigos();

  // pedidos, bloqueada (não aparece na lista) e bot
  await call(duda, 'POST', '/relationships', { username: 'ana' }); await rel(A, duda, 3); await A.waitForSelector(frow(duda));
  got = await noAmigo(duda); ok(same(got, AMIGO({ rel: 'Aceitar Amizade', n: 'duda' })), 'lista de amigos: pedido recebido', got);
  got = await noAmigo(caio); ok(same(got, AMIGO({ rel: 'Cancelar Pedido', n: 'caio' })), 'lista de amigos: pedido enviado', got); await close(A);
  const direto = (uid) => A.evaluate((uid) => window.__lc.import('usermenu.js').then(m => m.friendMenu({ preventDefault() { }, button: 0, clientX: 500, clientY: 200, target: document.body, currentTarget: document.body }, uid)), uid).then(() => sleep(250)).then(() => items(A));
  await call(ana, 'PUT', '/relationships/' + fabi.id, { type: 2 }); await rel(A, fabi, 2); got = await direto(fabi.id); ok(same(got, AMIGO({ rel: null, n: 'fabi' })) && !await A.$(frow(fabi)), 'bloqueada: fora da lista; o menu traria Desbloquear', got); await close(A); await call(ana, 'DELETE', '/relationships/' + fabi.id); await rel(A, fabi, 0);
  await A.evaluate(() => window.__lc.S.voice.set('999', { user_id: '999', channel_id: '1', bot: { name: 'Música' } })); got = await direto('999'); ok(got.includes('Abrir o painel de música') && !got.includes('Bloquear'), 'bot: o menu de bot', got); await close(A); await A.evaluate(() => window.__lc.S.voice.delete('999'));

  // silenciar quem não tem conversa: abrir o menu não cria nada; recusado mostra o erro; depois silencia sem trocar de tela nem encher a coluna
  const temDm = (p = A) => p.evaluate((u) => { const d = [...window.__lc.S.dms.values()].find(d => d.recipients.some(r => r.id === u)); return d ? { id: d.id, mudo: window.__lc.S.prefs.notifyCfg?.channels?.[d.id] || null, linha: !!document.querySelector(`#side-list .dmrow[data-cid="${d.id}"]`) } : null; }, gil.id);
  const avisos = () => A.evaluate(() => document.getElementById('toast')?.textContent || ''), umaHora = async () => { await pick(A, 'Silenciar @gil'); await pick(A, 'Por 1 hora'); await sleep(500); };
  got = await noAmigo(gil); await sleep(400); ok(same(got, AMIGO({ n: 'gil' })) && !await temDm(), 'amigo sem conversa: o mesmo menu, e abrir não cria conversa', got);
  await A.evaluate(() => { const f = window.fetch; window.fetch = function (u, o) { if (o?.method === 'POST' && /\/api\/dms$/.test(String(u))) { window.fetch = f; return Promise.resolve(new Response('{"error":"recusado no teste"}', { status: 403, headers: { 'content-type': 'application/json' } })); } return f.apply(this, arguments); }; });
  await umaHora(); let av = await avisos(); ok(/recusado no teste/.test(av) && !/silenciados/.test(av) && !await temDm() && !await A.evaluate((u) => window.__lc.S.prefs.quietDMs?.[u], gil.id), 'servidor recusou a conversa: mostra o erro e não diz que silenciou', av);
  await noAmigo(gil); await umaHora(); av = await avisos(); let td = await temDm();
  ok(td?.mudo > Date.now() + 59 * 6e4 && !td.linha && /Avisos de @gil silenciados/.test(av) && await A.evaluate(() => window.__lc.S.view.kind === 'home'), 'silenciou sem conversa: cria, silencia, não troca de tela nem mostra conversa vazia na coluna', [td, av]);
  got = await noAmigo(gil); ok(same(got, AMIGO({ n: 'gil', muted: 1 })), 'depois de silenciar: Reativar', got); await close(A); await sleep(1300);
  const A4 = await open(ana); td = await temDm(A4); ok(td?.mudo && !td.linha, 'em outro aparelho: silenciada e também fora da coluna', td); await A4.ctx.close();
  await call(gil, 'POST', `/channels/${td.id}/messages`, { content: 'oi' }); ok(await until(A, (c) => !!document.querySelector(`#side-list .dmrow[data-cid="${c}"]`), td.id) && !await A.evaluate((c) => window.__lc.S.mentions[c], td.id), 'chegou mensagem: a conversa aparece na coluna, sem número');
  await noAmigo(gil); await pick(A, 'Reativar @gil'); await sleep(150); ok(!(await temDm()).mudo, 'Reativar reativa');

  // teclado na lista de amigos
  const fl = (u) => A.evaluate((u) => document.activeElement?.matches('#home .frow') && document.activeElement.dataset.uid === u, u.id), redesenha = () => A.evaluate(() => window.__lc.S.redrawHome());
  ok(await A.evaluate(() => document.querySelectorAll('#home .frow[tabindex="0"]').length === 1), 'lista de amigos: uma parada só do Tab');
  await A.focus(frow(beto)); await redesenha(); ok(await fl(beto), 'a lista se redesenha e a linha continua com o foco');
  await A.keyboard.press('ContextMenu'); await A.waitForSelector('.menu:not(.leaving)'); ok(await foco() === 'Perfil' && same(await items(A), AMIGO()), 'tecla Menu abre já no 1º item', await foco());
  await redesenha(); await A.keyboard.press('Escape'); ok(await fechado(A) && await fl(beto), 'Esc fecha e o foco volta para a linha, mesmo com a lista redesenhada');
  await A.keyboard.down('Shift'); await A.keyboard.press('F10'); await A.keyboard.up('Shift'); ok(await until(A, () => document.querySelector('.menu:not(.leaving)')) && await tecla('End', 'ArrowRight') === 'Por 15 minutos' && await tecla('ArrowLeft') === 'Silenciar @beto', 'Shift+F10 abre; → e ← no submenu'); await close(A);
  const fs0 = await A.evaluate(() => [...document.querySelectorAll('#home .frow')].map(r => r.dataset.uid)), fi = fs0.indexOf(beto.id), fv = fs0[fi + 1] || fs0[fi - 1];
  await A.focus(frow(beto)); await A.keyboard.press(fs0[fi + 1] ? 'ArrowDown' : 'ArrowUp'); ok(await fl({ id: fv }), 'as setas andam entre os amigos');
  await A.focus(frow(beto)); await A.keyboard.press('Enter'); ok(await until(A, (c) => window.__lc.S.view.cid === c, dm.beto), 'Enter na linha abre a conversa'); await amigos();

  // o que saiu da lista de amigos continua em Perfil > perfil completo > Mais, com o menu de antes
  const outro = ['Fixar', 'Perfil', 'Iniciar Ligação', 'Avisar quando entrar numa call', 'Convidar para Servidor', 'Jogos e wishlist', 'Apelido para você…', 'Remover Amizade', 'Ignorar', 'Bloquear', 'Silenciar para mim', 'Apagar minhas mensagens na conversa…'];
  const fechaPerfil = async () => { await A.evaluate(() => document.querySelector('.upclose')?.click()); await sleep(200); };
  const mais = async () => { await A.evaluate((u) => window.__lc.import('usermenu.js').then(m => m.openUserProfile(u)), beto.id); await A.waitForSelector('.upico[title="Mais"]'); await A.evaluate(() => document.querySelector('.upico[title="Mais"]').click()); await A.waitForSelector('.menu:not(.leaving)'); return (await items(A)).filter(x => x !== '---'); };
  got = await mais(); ok(same(got, outro), 'perfil completo > Mais: o menu da pessoa sem mudança', got);
  ok(await A.evaluate(() => document.querySelector('.menu:not(.leaving)').getAttribute('role') === 'menu' && !document.querySelector('.menu.ctx:not(.leaving)') && !document.activeElement.closest('.menu')), 'os outros menus não pegam o foco');
  await pick(A, 'Bloquear'); await fechaPerfil(); ok(await pergunta(BLOQ('beto', true)), 'menu da pessoa: Bloquear pergunta antes'); await mais(); await pick(A, 'Remover Amizade'); await fechaPerfil(); ok(await pergunta(REM('beto')), 'menu da pessoa: Remover Amizade pergunta antes');

  // menu da mensagem: ana é dona do servidor (moderadora); beto, membro e amigo
  const MSG = (o = {}) => ['---', ...(o.minha ? ['Editar Mensagem'] : []), 'Responder', 'Encaminhar', '---', 'Copiar Texto', 'Fixar Mensagem', 'Marcar Como Não Lida', ...(o.minha ? ['---', 'Apagar Mensagem'] : ['---', 'Reportar Mensagem'])];
  const DES = (o = {}) => [...(o.minha ? ['msgeditar'] : []), 'msgresponder', 'msgencaminhar', 'msgcopiar', 'fixardm', 'msgnaolida', ...(o.minha ? ['msgapagar'] : ['msgreportar'])];
  const leMsg = (p) => p.evaluate(async () => {
    const u = await window.__lc.import('util.js'), nomes = ['msgeditar', 'msgresponder', 'msgencaminhar', 'msgcopiar', 'fixardm', 'msgnaolida', 'msgapagar', 'msgreportar', 'react'];
    const d = (s) => s?.querySelector('path')?.getAttribute('d'), nome = (s) => nomes.find(n => d(u.icon(n)) === d(s)) || null;
    const m = [...document.querySelectorAll('.menu:not(.leaving)')].at(-1); if (!m) return null; const its = [...m.querySelectorAll('.it')];
    return { itens: [...m.children].filter(c => !c.matches('.sh-grip, .mnode')).map(c => c.matches('.sp') ? '---' : c.querySelector('.mlab')?.textContent.trim()), topo: !!m.querySelector('.mnode .mq') && m.querySelectorAll('.mnode .mq-r').length,
      desenhos: its.map(i => nome(i.querySelector('.mic svg'))), reds: its.filter(i => i.querySelector('.mic.red')).map(i => i.textContent), perigo: its.filter(i => i.matches('.danger')).map(i => i.textContent),
      outra: nome(m.querySelector('.mq-more svg')), label: m.getAttribute('aria-label'), folha: m.matches('.as-sheet') };
  });
  const naMsg = async (p, id, mais) => {
    if (await p.$('.menu:not(.leaving)')) await close(p);
    await p.waitForSelector(`[data-mid="${id}"]`, { visible: true }); await sleep(150);
    if (mais) { await p.hover(`[data-mid="${id}"]`); await p.click(`[data-mid="${id}"] .toolbar button[title="Mais"]`); } else await p.click(`[data-mid="${id}"]`, { button: 'right' });
    await p.waitForSelector('.menu:not(.leaving) .it'); await sleep(150); return leMsg(p);
  };
  const certoMsg = (x, o, perigo) => x && same(x.itens, MSG(o)) && same(x.desenhos, DES(o)) && same(x.reds, perigo) && same(x.perigo, perigo) && x.topo === 4 && x.outra === 'react' && x.label === 'Ações da mensagem';
  const geral = await A.evaluate((g) => window.__lc.S.guilds.get(g).channels.find(c => c.type === 0)?.id, g1.id), em = {};
  for (const [k, u, c] of [['sMinha', ana, geral], ['sDele', beto, geral], ['dMinha', ana, dm.beto], ['dDele', beto, dm.beto]]) em[k] = (await call(u, 'POST', `/channels/${c}/messages`, { content: 'mensagem ' + k })).id;
  await close(A); await A.evaluate((g, c) => window.__lc.go(g, c), g1.id, geral);
  got = await naMsg(A, em.sMinha); ok(certoMsg(got, { minha: true }, ['Apagar Mensagem']), 'mensagem minha: reações no topo, Editar, Responder, Encaminhar | Copiar, Fixar, Não Lida | Apagar, cada um com o seu desenho; Apagar em rosa', got);
  await foto(A, 'mensagem-minha');
  got = await naMsg(A, em.sDele); ok(certoMsg(got, {}, ['Reportar Mensagem']), 'mensagem dos outros (mesmo sendo moderadora): sem Editar, Reportar no lugar de Apagar, em rosa', got);
  await foto(A, 'mensagem-dele'); await brilho(A, 'menu da mensagem', 0, /^(Apagar|Reportar) Mensagem$/, 'Reportar Mensagem');
  got = await naMsg(A, em.sDele, true); ok(certoMsg(got, {}, ['Reportar Mensagem']), 'botão Mais da barra da mensagem: o mesmo menu', got);
  await A.evaluate((c) => window.__lc.go('@me', c), dm.beto);
  got = await naMsg(A, em.dDele); ok(certoMsg(got, { dm: true }, ['Reportar Mensagem']), 'conversa direta, mensagem do amigo: Reportar em rosa (vai para o administrador da instalação)', got);
  got = await naMsg(A, em.dMinha); ok(certoMsg(got, { minha: true }, ['Apagar Mensagem']), 'conversa direta, mensagem minha: com Apagar', got);
  await pick(A, 'Apagar Mensagem'); await A.waitForSelector('.modal .btn.red'); await modalBtn(A, 'Cancelar'); await sleep(300);
  ok(await A.evaluate((id) => !!document.querySelector(`[data-mid="${id}"]`), em.dMinha), 'Apagar Mensagem pergunta antes e Cancelar não apaga');

  // menu do canal (clique direito na barra lateral): Marcar Como Lido | Favoritos, Convidar Pessoas, Silenciar | Editar, Duplicar,
  // Apagar Minhas Mensagens, Importar do Discord | Excluir Canal em rosa. Como dona (ana em g1) vê tudo; como membro comum
  // (ana no servidor do beto) os de administração somem, e a divisória que ficaria vazia some junto
  const CANAL = (adm) => ['Marcar Como Lido', '---', 'Adicionar aos Favoritos', 'Convidar Pessoas', 'Silenciar Canal', '---', ...(adm ? ['Editar Canal', 'Duplicar Canal'] : []), 'Apagar Minhas Mensagens', ...(adm ? ['Importar do Discord', '---', 'Excluir Canal'] : [])];
  const DCANAL = (adm) => ['dmlido', 'favorito', 'chconvidar', 'dmsilenciar', ...(adm ? ['msgeditar', 'chduplicar'] : []), 'msgapagar', ...(adm ? ['chimportar', 'msgapagar'] : [])];
  const leCanal = (p) => p.evaluate(async () => {
    const u = await window.__lc.import('util.js'), nomes = ['dmlido', 'favorito', 'chconvidar', 'dmsilenciar', 'msgeditar', 'chduplicar', 'msgapagar', 'chimportar', 'upamigo', 'msgcopiar', 'dl'];
    const d = (s) => s?.querySelector('path')?.getAttribute('d'), nome = (s) => nomes.find(n => d(u.icon(n)) === d(s)) || null;
    const m = [...document.querySelectorAll('.menu:not(.leaving)')].at(-1); if (!m) return null; const its = [...m.querySelectorAll('.it')];
    return { itens: [...m.children].filter(c => !c.matches('.sh-grip, .mnode')).map(c => c.matches('.sp') ? '---' : c.querySelector('.mlab')?.textContent.trim()),
      desenhos: its.map(i => nome(i.querySelector('.mic svg'))), reds: its.filter(i => i.querySelector('.mic.red')).map(i => i.textContent), perigo: its.filter(i => i.matches('.danger')).map(i => i.textContent), label: m.getAttribute('aria-label') };
  });
  const noCanal = async (p, nome) => {
    if (await p.$('.menu:not(.leaving)')) await close(p);
    const el = await p.waitForFunction((n) => [...document.querySelectorAll('.ch')].find(x => x.querySelector('.name')?.textContent === n), { timeout: 10000 }, nome);
    await el.asElement().click({ button: 'right' }); await p.waitForSelector('.menu:not(.leaving) .it'); await sleep(150); return leCanal(p);
  };
  const certoCanal = (x, adm) => x && same(x.itens, CANAL(adm)) && same(x.desenhos, DCANAL(adm)) && same(x.reds, adm ? ['Excluir Canal'] : []) && same(x.perigo, adm ? ['Excluir Canal'] : []) && x.label === 'Ações do canal';
  const cm = await call(ana, 'POST', `/guilds/${g1.id}/channels`, { name: 'canal-menu', type: 0 }); await call(beto, 'POST', `/channels/${cm.id}/messages`, { content: 'novidade' });
  await close(A); await A.evaluate((g, c) => window.__lc.go(g, c), g1.id, geral); await until(A, (c) => !!window.__lc.S.unread[c], cm.id);
  got = await noCanal(A, 'canal-menu'); ok(certoCanal(got, true), 'menu do canal como dona: a ordem pedida, cada item com o seu desenho, Excluir Canal em rosa', got);
  await foto(A, 'canal-dona'); await brilho(A, 'menu do canal', 0, /^Excluir Canal$/, 'Excluir Canal');
  await pick(A, 'Excluir Canal'); await A.waitForSelector('.modal .btn.red'); await modalBtn(A, 'Cancelar'); await sleep(300);
  ok(await A.evaluate((g, c) => !!window.__lc.S.guilds.get(g)?.channels.some(x => x.id === c), g1.id, cm.id), 'Excluir Canal pergunta antes e Cancelar não exclui');
  await noCanal(A, 'canal-menu'); await pick(A, 'Convidar Pessoas'); ok(!!await A.waitForSelector('.inv-chlink', { timeout: 8000 }).catch(() => null), 'Convidar Pessoas abre o convite, com o link do canal junto');
  await A.keyboard.press('Escape'); await sleep(300);
  const gb = await call(beto, 'POST', '/guilds', { name: 'Do Beto' }), conv = await call(beto, 'POST', `/guilds/${gb.id}/invites`, {}); await call(ana, 'POST', `/invites/${conv.code}`);
  const cb = await call(beto, 'POST', `/guilds/${gb.id}/channels`, { name: 'canal-beto', type: 0 }); await call(beto, 'POST', `/channels/${cb.id}/messages`, { content: 'oi' });
  await until(A, (g) => !!window.__lc.S.guilds.get(g)?.channels?.length, gb.id);
  await A.evaluate((g) => window.__lc.go(g, window.__lc.S.guilds.get(g).channels.find(c => c.type === 0 && c.name !== 'canal-beto').id), gb.id); await until(A, (c) => !!window.__lc.S.unread[c], cb.id);
  got = await noCanal(A, 'canal-beto'); ok(certoCanal(got, false), 'menu do canal como membro comum: sem os de administração e sem a divisória vazia', got);
  await foto(A, 'canal-membro'); await brilho(A, 'menu do canal (membro)', 0, /^$/, 'nenhum');
  await close(A);

  // dentro de chamada: os mesmos menus
  const sala = await A.evaluate((g) => window.__lc.S.guilds.get(g).channels.find(c => c.type === 2)?.id, g1.id);
  await A.evaluate((c) => { window.__lc.joinVoice(c); }, sala); await until(A, () => window.__lc.voice?.channelId); await amigos();
  got = await rclick(A, 'beto'); ok(same(got, ESPERADO()), 'em chamada, o mesmo menu na conversa', got); await close(A);
  got = await noAmigo(); ok(same(got, AMIGO()), 'em chamada, o mesmo menu na lista de amigos', got); await close(A);
  got = await mais(); ok(['Avisar quando entrar numa call', 'Ignorar', 'Silenciar para mim', 'Silenciar Soundboard', 'Desativar Vídeo'].every(x => got.includes(x)), 'em chamada, perfil completo > Mais é o menu de chamada', got);
  await pick(A, 'Bloquear'); await fechaPerfil(); ok(await pergunta(BLOQ('beto', true)), 'menu da pessoa em chamada: Bloquear pergunta antes');
  // perfil completo: Mensagem e Amigos com os desenhos do usuário (Mais como antes); o avatar grande acende como os outros quando a
  // pessoa fala (o mesmo caminho de stage.js renderVoiceUI) e apaga quando ela para, sem mudar de lugar nem sair do anel
  await A.evaluate((u) => window.__lc.import('usermenu.js').then(m => m.openUserProfile(u)), beto.id); await A.waitForSelector('.upav .avatar'); await sleep(300);
  const upPerfil = (fala) => A.evaluate(async (u, fala) => {
    const ut = await window.__lc.import('util.js'), st = await window.__lc.import('stage.js'), v = window.__lc.voice;
    if (fala !== null) { if (fala) v.speaking.add(u); else v.speaking.delete(u); st.renderVoiceUI(true); }
    const d = (s) => s?.querySelector('path')?.getAttribute('d'), av = document.querySelector('.upav .avatar'), r = av.getBoundingClientRect(), o = av.parentElement.getBoundingClientRect();
    const azul = (() => { const i = document.createElement('i'); i.style.color = 'var(--pop-blue)'; document.body.append(i); const c = getComputedStyle(i).color; i.remove(); return c; })();
    return { msg: d(document.querySelector('.upbtns .btn:not(.grey) svg')) === d(ut.icon('upmensagem')), amigo: d(document.querySelector('.upbtns .upico[title="Amigos"] svg')) === d(ut.icon('upamigo')),
      mais: d(document.querySelector('.upbtns .upico[title="Mais"] svg')) === d(ut.icon('more')), fala: av.classList.contains('speaking'), sombra: getComputedStyle(av).boxShadow, azul,
      pos: [r.left, r.top, r.width, r.height].map(Math.round).join(), folga: Math.round(r.left - o.left) };
  }, beto.id, fala);
  const p0 = await upPerfil(null), p1 = await upPerfil(true), p2 = await upPerfil(false);
  ok(p0.msg && p0.amigo && p0.mais, 'perfil completo: Mensagem e Amigos com os desenhos do usuário, Mais como antes', p0);
  ok(!p0.fala && p1.fala && p1.sombra.includes(p1.azul) && /0px 0px 0px 2px/.test(p1.sombra) && p1.pos === p0.pos && p1.folga >= 2 && !p2.fala && p2.sombra === p0.sombra,
    'perfil completo: o avatar grande ganha a borda azul de "falando" dentro do anel, sem mudar de lugar, e perde quando a pessoa para', { p0, p1, p2 });
  await foto(A, 'perfil'); await fechaPerfil();
  if (FOTOS) { await A.evaluate(() => { const l = window.__lc; l.S.prefs.theme = 'light'; return l.import('state.js').then(m => m.applyTheme()); }); await sleep(300); await rclick(A, 'beto'); await A.mouse.move(300, 300); await foto(A, 'claro'); await close(A); }
  await A.ctx.close();

  // celular: segurar abre a folha; o submenu troca, com "‹ voltar"
  const P = await open(ana, { phone: true });
  await P.waitForSelector(frow(beto), { visible: true }); await sleep(600);
  { const r = await P.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return [b.left + 90, b.top + 24]; }, frow(beto)), t = await P.touchscreen.touchStart(...r); await sleep(650); await t.end(); await sleep(500); }
  got = await items(P); ok(same(got, AMIGO()) && !!await P.$('.menu.as-sheet'), 'celular: segurar o amigo abre a folha com o mesmo menu', got); await foto(P, 'celular-amigos');
  await P.keyboard.press('Escape'); await fechado(P); await sleep(400);
  if (!await P.evaluate(() => document.getElementById('app').classList.contains('nav-open'))) { await P.evaluate(() => history.back()); await sleep(900); } // a tela de Amigos abre por cima da lista
  const segura = async (n) => { const r = await P.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return [b.left + 60, b.top + 20]; }, row(n)); const t = await P.touchscreen.touchStart(...r); await sleep(650); await t.end(); await sleep(500); };
  const toca = async (l) => { const r = await P.evaluate((l) => { const b = [...document.querySelectorAll('.menu:not(.leaving) .it')].find(i => i.textContent.trim().startsWith(l)).getBoundingClientRect(); return [b.left + 40, b.top + b.height / 2]; }, l); await P.touchscreen.tap(...r); await sleep(500); };
  await segura('beto'); got = await items(P);
  ok(same(got, ESPERADO()) && !!await P.$('.menu.as-sheet'), 'celular: segurar abre a folha com os mesmos itens', got); await foto(P, 'celular');
  const perigo = await P.evaluate(() => { const cs = getComputedStyle, its = [...document.querySelectorAll('.menu.as-sheet .it')], le = () => its.filter(i => /^(Remover Amigo|Bloquear)$/.test(i.textContent)).map(i => [cs(i).color === window.__rosa(), cs(i.querySelector('.mic svg')).fill === window.__rosa(), cs(i).backgroundColor]); const r = le(); its.find(i => i.textContent === 'Bloquear').focus(); return [...r, ...le()]; });
  ok(perigo.length === 4 && perigo.every(x => x[0] && x[1] && x[2] === 'rgba(0, 0, 0, 0)'), 'celular: Remover Amigo e Bloquear com texto rosa, sem fundo', perigo);
  const vao = await P.evaluate(() => { const m = document.querySelector('.menu .it .mic'); return Math.round(m.nextElementSibling.getBoundingClientRect().left - m.getBoundingClientRect().right); }); ok(vao <= 16, 'celular: "Fixar" fica junto do alfinete', vao);
  await toca('Silenciar @beto'); got = await items(P); ok(got && same(got.slice(0, 3), ['‹ Silenciar @beto', '---', 'Por 15 minutos']), 'celular: o submenu troca, com "‹ Silenciar @beto" para voltar', got); await foto(P, 'celular-submenu');
  await toca('‹'); got = await items(P); ok(same(got, ESPERADO()), 'celular: voltar mostra o menu de antes', got);
  await toca('Marcar como Lido'); ok(!!await P.$('.menu.as-sheet:not(.leaving)'), 'celular: tocar no item apagado não faz nada');
  await toca('Fixar'); ok(await until(P, () => document.querySelector('#side-list .dmpin')), 'celular: tocar em Fixar fixa');
  await P.keyboard.press('Escape'); await sleep(300); await P.evaluate((c) => window.__lc.go('@me', c), dm.beto); await P.waitForSelector(`[data-mid="${em.dDele}"]`, { visible: true }); await sleep(500);
  { const r = await P.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return [b.left + 120, b.top + b.height / 2]; }, `[data-mid="${em.dDele}"]`), t = await P.touchscreen.touchStart(...r); await sleep(650); await t.end(); await sleep(500); }
  got = await leMsg(P); ok(certoMsg(got, { dm: true }, ['Reportar Mensagem']) && got.folha, 'celular: segurar a mensagem abre a folha com o mesmo menu da mensagem', got); await foto(P, 'celular-mensagem');
} catch (e) { console.log('  ERRO', e); fails++; } finally { await browser.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo'); process.exit(fails ? 1 : 0);
