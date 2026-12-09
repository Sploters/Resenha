// Página "Boas-vindas" como entrada do servidor (public/onboarding.js renderWelcome): existe com a central desligada (sem
// regras nem perguntas) e ligada; recursos escolhidos no editor (quem não vê o canal não recebe o cartão); quem está em call (ao vivo);
// próximo evento com Vou/Talvez/Não vou; servidor sem jogos; "Desde"; "Convidar" só para quem pode; teclado; uma coluna no
// celular e capa empilhada a 360 px; sem o botão da lousa.
// Uso: node scripts/boas-vindas-test.mjs   (capturas em .testshots/boas-vindas; BROWSER=caminho do Chrome/Edge)
// tempo-ci: 30
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium';
const SH = '.testshots/boas-vindas';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('boas-vindas', 3431, 41431);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
const reg = async (name) => { const r = await call('', 'POST', '/register', { username: name, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
let browser;
try {
  fs.mkdirSync(SH, { recursive: true });
  const ana = await reg('ana'), beto = await reg('beto');
  const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma' });
  const inv = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).code;
  await call(beto.tok, 'POST', '/invites/' + inv);
  const comece = await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'comece-aqui', type: 0 });
  const vip = await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'Sala VIP', type: 2 });
  ok((await call(ana.tok, 'PUT', `/channels/${vip.id}/perms`, { overwrites: [{ target: 'everyone', allow: 0, deny: 8 }] })).status === 200, 'Sala VIP trancada (sem Conectar para todos)');
  const resources = [{ channel_id: comece.id, title: 'Comece aqui', desc: 'Leia antes de tudo' }, { channel_id: vip.id, title: 'Sala VIP', desc: 'Só convidados' }];
  const put = await call(ana.tok, 'PUT', `/guilds/${g.id}/onboarding`, { enabled: false, resources });
  ok(put.status === 200 && put.config.resources.length === 2 && !put.config.enabled, 'admin salva recursos com a central desligada', put);
  const asBeto = await call(beto.tok, 'GET', `/guilds/${g.id}/onboarding`), asAna = await call(ana.tok, 'GET', `/guilds/${g.id}/onboarding`);
  ok(asBeto.config.resources.length === 1 && asBeto.config.resources[0].channel_id === comece.id, 'quem não vê a Sala VIP não recebe o cartão dela', asBeto.config.resources);
  ok(asAna.config.resources.length === 2, 'quem edita recebe todos os recursos');
  const games = await call(beto.tok, 'GET', `/guilds/${g.id}/games?limit=30`);
  ok(games.status === 200 && Array.isArray(games.games) && games.games.length === 0 && games.playing === 0, 'servidor sem jogos: lista vazia e ninguém jogando', games);
  const cw = await call(beto.tok, 'GET', `/guilds/${g.id}/clip-week`);
  ok(cw.status === 200 && cw.clip === null, 'clipe da semana: nenhum (o bloco some)', cw);
  ok((await call('', 'GET', `/guilds/${g.id}/clip-week`)).status === 401, 'clipe da semana pede login');
  const ev = await call(ana.tok, 'POST', `/guilds/${g.id}/events`, { title: 'Noite do CS', starts_at: Date.now() + 2 * 3600e3, duration_min: 120 });
  ok(!!ev.id && ev.title === 'Noite do CS', 'evento marcado', ev);

  browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
  const open = async (u, vp) => {
    const P = await (await browser.createBrowserContext()).newPage(); await P.setViewport(vp);
    P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await P.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, u.tok);
    await P.goto(BASE); await P.waitForSelector('#rail .rail-wrap'); return P;
  };
  const P = await open(beto, { width: 1280, height: 860, deviceScaleFactor: 1 });
  const geral = await P.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 2 && c.name !== 'Sala VIP').id, g.id);
  // gente em call: a Ana na sala Geral e na Sala VIP (estado de voz como o gateway guarda; a call de verdade não é o assunto aqui)
  await P.evaluate((a, gv, vp) => { window.__lc.S.voice.set(a, { user_id: a, channel_id: gv }); window.__lc.S.voice.set('x' + a, { user_id: a, channel_id: vp }); }, ana.id, geral, vip.id);
  await P.evaluate((gid) => window.__lc.go(gid), g.id); await sleep(300);
  ok(await P.evaluate(() => !!document.querySelector('#side-list .onb-row')), 'central desligada: a linha "Boas-vindas" continua no topo dos canais');
  ok(await P.evaluate(() => location.hash.indexOf('welcome') < 0 && window.__lc.S.view.kind !== 'welcome'), 'central desligada: a página não abre sozinha');
  await P.evaluate(() => document.querySelector('#side-list .onb-row').click());
  await P.waitForSelector('.onb-hub', { timeout: 5000 }); await sleep(900);
  const s1 = await P.evaluate(() => {
    const t = (q) => document.querySelector(q)?.textContent || '';
    return { hero: t('.onb-hero'), facts: t('.onb-facts'), inHero: !!document.querySelector('.onb-hero-in .onb-facts') && !document.querySelector('section.onb-facts, .wb-block .onb-facts'),
      factsH: Math.round(document.querySelector('.onb-facts')?.getBoundingClientRect().height || 0), games: t('.wb-block[data-type="games"]'), res: document.querySelectorAll('.onb-res, #onb-res-h').length, home: document.querySelector('#topbar .hash path')?.getAttribute('d')?.startsWith('M12.707 2.293') || false,
      rules: !!document.querySelector('#onb-rules'), foot: !!document.querySelector('.onb-foot'), opts: document.querySelectorAll('.onb-opt').length,
      call: t('.onb-calls'), ev: t('.evcard'), invite: !!document.querySelector('.onb-invite'), join: !!document.querySelector('.onb-join'), ic: (() => { const i = document.querySelector('.onb-gicon')?.getBoundingClientRect(), hh = document.querySelector('.onb-hero')?.getBoundingClientRect(); return i && hh && { w: Math.round(i.width), left: Math.round(i.left - hh.left), bottom: Math.round(hh.bottom - i.bottom) }; })(), board: !!document.querySelector('.onb-board, [data-k="board"]') };
  });
  ok(/Turma/.test(s1.hero) && !/Entra quem tem o convite|Entra só quem/.test(s1.hero) && !s1.join, 'capa: nome, sem o parágrafo de quem pode entrar (p.onb-join)', { hero: s1.hero, join: s1.join });
  // ícone do servidor maior e perto do canto de baixo à esquerda da capa
  ok(s1.ic && s1.ic.w >= 90 && s1.ic.left <= 14 && s1.ic.bottom <= 14, 'capa: ícone de 96 px, a até 14 px da esquerda e de baixo', s1.ic);
  ok(s1.invite, 'capa: "Convidar" para quem pode convidar');
  ok(/2\s*membros/.test(s1.facts) && /online/.test(s1.facts) && /[A-Z][a-zç]{2} 20\d\d$/.test(s1.facts) && !/Desde/.test(s1.facts) && s1.inHero && s1.factsH > 0 && s1.factsH <= 24,
    'capa: online, membros e "Out 2026" (mês curto) numa linha embaixo do nome (sem o bloco na coluna)', { facts: s1.facts, inHero: s1.inHero, h: s1.factsH });
  ok(!/Compartilhar atividade/.test(s1.games) && /2 ou mais pessoas daqui jogam por 20 min ou mais nos últimos 30 dias/.test(s1.games), 'servidor sem jogos: explica a regra (2 pessoas, 20 min, 30 dias), sem convite para compartilhar (atividade sempre ligada)', s1.games);
  ok(s1.res === 0, 'sem a seção "Recursos" (tirada a pedido do usuário; os cartões salvos ficam guardados)', s1.res);
  ok(s1.home, 'ícone de casa no topo de Boas-vindas');
  ok(!s1.rules && !s1.foot && !s1.opts, 'central desligada: sem regras, aceite nem perguntas', s1);
  ok(/Geral/.test(s1.call) && /ana/.test(s1.call) && !/Sala VIP/.test(s1.call), 'em call agora: a sala Geral com a Ana (a Sala VIP trancada não aparece)', s1.call);
  ok(/Noite do CS/.test(s1.ev) && /Vou/.test(s1.ev) && /Talvez/.test(s1.ev), 'próximo evento com Vou / Talvez', s1.ev.slice(0, 80));
  ok(!s1.board, 'sem o botão da lousa (volta quando a lousa do servidor existir)');
  // 'Em call agora' ao vivo (eventos do gateway), sem reabrir a página: a Ana sai (o bloco some), volta (aparece) e vai para a
  // Sala VIP trancada (o bloco some de novo: a sala que o Beto não vê não aparece)
  const callNow = () => P.evaluate(() => document.querySelector('.onb-calls')?.textContent || '');
  const vs = async (c) => { await P.evaluate((u, c, gid) => window.__lc.onEvent('VOICE_STATE', { user_id: u, guild_id: gid, channel_id: c }), ana.id, c, g.id); await sleep(300); };
  await P.evaluate(() => { document.querySelector('.onb-hub').dataset.mark = '1'; });
  await vs(null); const gone = await callNow(); await vs(geral); const back = await callNow(); await vs(vip.id); const inVip = await callNow(); await vs(geral);
  const same = await P.evaluate(() => document.querySelector('.onb-hub')?.dataset.mark === '1');
  ok(gone === '' && /Geral/.test(back) && /ana/.test(back) && inVip === '' && same, 'em call agora ao vivo: some quando a Ana sai, volta quando ela entra e não mostra a Sala VIP trancada, sem redesenhar a página', { gone, back, inVip, same });
  const unnamed = await P.evaluate(() => [...document.querySelectorAll('.onb-hub button, .onb-hub [role=button]')].filter(b => !(b.getAttribute('aria-label') || b.title || b.textContent).trim()).map(b => b.className));
  ok(unnamed.length === 0, 'todo botão da página tem nome acessível', unnamed);
  await P.screenshot({ path: `${SH}/01-central-desligada.png` });

  // central ligada: regras, aceite e perguntas aparecem, com as regras logo abaixo da apresentação
  const on = await call(ana.tok, 'PUT', `/guilds/${g.id}/onboarding`, { enabled: true, intro: 'Bem-vindo à Turma!', rules: ['Respeite todo mundo', 'Sem spam'], require_rules: true, resources,
    questions: [{ id: 'jogos', title: 'Do que você curte jogar?', multi: true, options: [{ id: 'fps', label: 'Tiro', emoji: '🎯' }, { id: 'rpg', label: 'RPG' }] }] });
  ok(on.status === 200 && on.config.enabled, 'admin liga a central', on);
  await sleep(1200);
  if (!(await P.$('#onb-rules'))) { await P.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await sleep(900); }
  const s2 = await P.evaluate(() => ({ rules: document.querySelectorAll('.onb-rule').length, opts: document.querySelectorAll('.onb-opt').length, foot: !!document.querySelector('.onb-foot'), afterIntro: /Bem-vindo à Turma!/.test(document.querySelector('.wb-block[data-type="about"] .onb-intro')?.textContent || '') && document.querySelector('.wb-grid')?.nextElementSibling?.id === 'onb-rules' }));
  ok(s2.rules === 2 && s2.opts === 2 && !s2.foot && s2.afterIntro, 'central ligada: a apresentação no bloco "Texto e imagem" e as regras logo abaixo dos blocos, e as perguntas, sem a barra do "Concluir" (salva sozinho)', s2);
  await P.evaluate(() => document.querySelector('#onbview .cbody').scrollTo({ top: 0 })); await sleep(200);
  await P.screenshot({ path: `${SH}/03-central-ligada.png` });
  await P.focus('.onb-opt'); await P.keyboard.press('Enter'); await sleep(200);
  ok(await P.evaluate(() => document.activeElement?.classList.contains('onb-opt') && document.activeElement.getAttribute('aria-pressed') === 'true'), 'teclado: escolher uma opção não perde o foco');

  // regras aceitas: cartão compacto logo abaixo da apresentação (não mais no topo, ao lado do pódio), que abre para reler, sem pedir aceite de novo
  const rulesState = (X) => X.evaluate(() => {
    const mini = document.querySelector('.onb-rules-mini'), btn = mini?.querySelector('[data-k="rules-toggle"]'), pod = document.querySelector('.wb-block[data-type="podium"]');
    return { mini: !!mini, top: !!pod, afterIntro: !!document.querySelector('.wb-block[data-type="about"] .onb-intro') && document.querySelector('.wb-grid')?.nextElementSibling === mini, rules: document.querySelectorAll('.onb-rule').length, accept: !!document.querySelector('.onb-accept'),
      text: mini?.textContent || '', btn: btn?.textContent || '', exp: btn?.getAttribute('aria-expanded'), slot: !!pod?.querySelector('.onb-podium'),
      slotShown: !!pod?.offsetParent, lock: !!document.querySelector('.onb-lock') };
  });
  // marcar o aceite já salva (sem "Concluir"); nesta página a lista continua, e ao voltar à página vira o cartão compacto
  await P.click('[data-k="accept"]'); await P.waitForFunction(() => document.querySelector('.onb-accept input')?.disabled, { timeout: 5000 }).catch(() => { });
  await P.evaluate((gid) => window.__lc.go(gid), g.id); await sleep(300); await P.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await P.waitForSelector('.onb-hub', { timeout: 5000 }); await sleep(600);
  let rs = await rulesState(P);
  ok(rs.mini && rs.afterIntro && rs.rules === 0 && !rs.accept && /2 regras/.test(rs.text) && /você aceitou em/.test(rs.text) && rs.exp === 'false', 'aceitou: as regras viram um cartão compacto logo abaixo dos blocos (a apresentação), sem a caixa de aceite', rs);
  ok(!rs.top && !rs.slot, 'sem pódio (menos de 3 pessoas): o bloco some para o membro, sem espaço vazio', rs);
  await P.click('[data-k="rules-toggle"]'); await sleep(250); rs = await rulesState(P);
  ok(rs.rules === 2 && !rs.accept && rs.exp === 'true' && /Fechar/.test(rs.btn) && await P.evaluate(() => document.activeElement?.dataset.k === 'rules-toggle'), 'o cartão abre para reler as 2 regras (sem pedir aceite) e o foco fica no botão', rs);
  await P.keyboard.press('Enter'); await sleep(250); rs = await rulesState(P);
  ok(rs.rules === 0 && rs.exp === 'false', 'Enter fecha o cartão de novo', rs);
  await P.evaluate(() => document.querySelector('#onbview .cbody').scrollTo({ top: 0 })); await sleep(150);
  await P.screenshot({ path: `${SH}/03b-regras-aceitas.png` });
  // recarregar: continua compacto (o aceite vem do servidor) e o campo de mensagem não pede o aceite
  await P.reload(); await P.waitForSelector('#rail .rail-wrap'); await P.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await P.waitForSelector('.onb-hub', { timeout: 5000 }); await sleep(900);
  rs = await rulesState(P);
  ok(rs.mini && rs.rules === 0 && !rs.accept, 'depois de recarregar: continua o cartão compacto', rs);
  await P.evaluate((gid, c) => window.__lc.go(gid, c), g.id, comece.id); await sleep(600);
  ok(await P.evaluate(() => !document.querySelector('.onb-lock') && !!document.querySelector('#composer textarea')), 'quem aceitou conversa sem novo aviso de aceite');
  // a admin muda as regras: quem já aceitou não precisa aceitar de novo
  ok((await call(ana.tok, 'PUT', `/guilds/${g.id}/onboarding`, { ...on.config, rules: ['Respeite todo mundo', 'Sem spam', 'Sem spoiler'] })).status === 200, 'admin acrescenta uma regra');
  const meB = await call(beto.tok, 'GET', `/guilds/${g.id}/onboarding`);
  ok(!!meB.me?.rules_at, 'o aceite salvo continua valendo depois de a regra mudar', meB.me);
  await P.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await sleep(900); rs = await rulesState(P);
  ok(rs.mini && /3 regras/.test(rs.text) && !rs.accept, 'a página mostra o cartão compacto com as 3 regras, sem pedir aceite', rs);
  // quem ainda não aceitou (Carla) vê as regras completas, com o aceite
  const carla = await reg('carla'); await call(carla.tok, 'POST', '/invites/' + inv);
  const C = await open(carla, { width: 1280, height: 860, deviceScaleFactor: 1 });
  await C.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await C.waitForSelector('.onb-hub', { timeout: 5000 }); await sleep(900);
  rs = await rulesState(C);
  ok(!rs.mini && !rs.top && rs.rules === 3 && rs.accept, 'quem não aceitou: regras completas, com o aceite', rs);
  await C.close();

  // "Convidar" some para quem não pode convidar
  ok((await call(ana.tok, 'PATCH', `/guilds/${g.id}`, { invite_all: false })).status === 200, 'só quem tem "Criar convite" convida');
  await sleep(800); await P.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await sleep(600);
  ok(await P.evaluate(() => !document.querySelector('.onb-invite')), 'sem permissão de convidar: sem o botão "Convidar"');

  // celular: uma coluna (todo bloco na largura toda)
  const M = await open(beto, { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await M.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await M.waitForSelector('.onb-hub', { timeout: 5000 }); await sleep(900);
  const col = await M.evaluate(() => { const a = document.querySelector('.wb-block[data-type="games"]').getBoundingClientRect(), b = document.querySelector('.wb-block[data-type="about"]').getBoundingClientRect(), gr = document.querySelector('.wb-grid').getBoundingClientRect(); return { gamesL: Math.round(a.left), aboutL: Math.round(b.left), gamesW: Math.round(a.width), gridW: Math.round(gr.width), aboutTop: Math.round(b.top), gamesBottom: Math.round(a.bottom), wide: document.documentElement.scrollWidth <= innerWidth }; });
  ok(Math.abs(col.gamesL - col.aboutL) < 2 && Math.abs(col.gamesW - col.gridW) < 2 && col.aboutTop >= col.gamesBottom && col.wide, 'celular: uma coluna só (blocos na largura toda), sem rolar para o lado', col);
  const rm = await rulesState(M);
  ok(rm.mini && rm.rules === 0 && !rm.accept, 'em outro aparelho (celular): o mesmo cartão compacto, sem pedir aceite', rm);
  await M.screenshot({ path: `${SH}/04-celular.png` });
  // capa a 360 px: ícone, nome e 'Convidar' um embaixo do outro, nada cortado
  ok((await call(ana.tok, 'PATCH', `/guilds/${g.id}`, { invite_all: true })).status === 200, 'convite liberado de novo para todos');
  await M.setViewport({ width: 360, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(300);
  await M.evaluate((gid) => window.__lc.go(gid, 'welcome'), g.id); await M.waitForSelector('.onb-invite', { timeout: 5000 }); await sleep(600);
  const cov = await M.evaluate(() => {
    const r = (q) => document.querySelector(q)?.getBoundingClientRect(), ic = r('.onb-hero-in > :first-child'), t = r('.onb-hero-t'), b = r('.onb-invite'), hero = r('.onb-hero'), h1 = document.querySelector('.onb-hero-t h1');
    return { stack: ic.bottom <= t.top + 1 && t.bottom <= b.top + 1, inside: [ic, t, b].every(x => x.left >= hero.left - 1 && x.right <= hero.right + 1), btnW: Math.round(b.width), heroW: Math.round(hero.width), nameFits: h1.scrollWidth <= h1.clientWidth + 1, wide: document.documentElement.scrollWidth <= innerWidth };
  });
  ok(cov.stack && cov.inside && cov.btnW >= cov.heroW - 40 && cov.nameFits && cov.wide, '360 px: capa empilhada (ícone, nome, "Convidar" na largura toda), sem cortar', cov);
  await M.evaluate(() => document.querySelector('#onbview .cbody')?.scrollTo({ top: 0 })); await M.screenshot({ path: `${SH}/05-capa-360.png` });
} catch (e) { console.log('  FAIL', e.stack); fails++; }
await browser?.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
