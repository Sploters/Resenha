// Início do Descobrir sem saltos: o esqueleto (carregando) e o aviso de erro ocupam o mesmo lugar e a mesma altura do
// conteúdo, seção por seção, e a troca entre eles não muda o layout (CLS 0). As respostas de /api/discover/* são seguradas,
// trocadas por erro ou por listas vazias no próprio navegador; as fontes de verdade são falsas e locais
// (scripts/discover-mock.mjs). Também confere a seção "Para a turma" (só reserva espaço quando já apareceu antes) e as
// imagens do 1º carrossel (sem lazy; a 1ª com prioridade alta). Desktop e celular; prints de cada estado em OUT.
// Uso: node scripts/discover-shift-test.mjs   [OUT=.testshots/discover-shift]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
import { startDiscoverMock, discoverAccount } from './discover-mock.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
const OUT = process.env.OUT || '.testshots/discover-shift';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const mock = startDiscoverMock(4597);
const BASE = await ownServer('dshift', 3396, 41196);
fs.writeFileSync('./.testdata-dshift/discover.json', mock.conf);
const token = await discoverAccount(BASE);
// 2º servidor (o seletor da turma) e uma conta sem interesses (caixa de interesses aberta, com as sugestões)
const g2 = await fetch(BASE + '/api/guilds', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ name: 'Outra turma' }) }).then(r => r.json());
const tokenNoInt = await discoverAccount(BASE, { name: 'bia', warm: false, interests: [] });
// sugestões sem motivo nem etiquetas (linhas mais curtas): as do 2º servidor, para a troca no seletor
const PLAIN = { items: Array.from({ length: 4 }, (_, i) => ({ appid: 950 + i, title: `Simples ${i + 1}`, image: '', price: '' })), seeds: [] };
const SUGS = { items: Array.from({ length: 4 }, (_, i) => ({ appid: 900 + i, title: `Sugestão ${i + 1}`, image: '', like: ['Jogo da Steam 1'], trending: i % 2 === 0, owners: 2, why_tags: ['RPG'], price: 'R$ 19,90' })), seeds: [{ title: 'Jogo da Steam 1' }] };
const PERFIS = { desktop: { width: 1350, height: 940, deviceScaleFactor: 1 }, celular: { width: 412, height: 823, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true } };
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  for (const [perfil, vp] of Object.entries(PERFIS)) {
    console.log(`  — ${perfil}`);
    const ctx = await browser.createBrowserContext();
    // mode: pass (rede), hold (segura até soltar), fail (502), empty (listas vazias); turma: sugestões falsas para a turma
    const mode = { kind: 'pass', turma: false }, held = [];
    const open = async (tok = token, c = ctx) => {
      const p = await c.newPage(); await p.setViewport(vp); p.setDefaultTimeout(20000);
      p.on('pageerror', (e) => { console.log('  PAGEERROR', e.message); fails++; });
      await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; window.__ls = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__ls.push(e.value); }).observe({ type: 'layout-shift', buffered: true }); }, tok);
      await p.setRequestInterception(true);
      p.on('request', (q) => {
        const u = q.url();
        if (/\/api\/discover\//.test(u)) {
          if (mode.kind === 'hold') return held.push(q);
          if (mode.kind === 'fail') return q.respond({ status: 502, contentType: 'application/json', body: JSON.stringify({ items: [], error: 'Não consegui buscar agora. Tente de novo em instantes.' }) });
          if (mode.kind === 'empty') return q.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [] }) });
        }
        if (mode.turma && /\/suggestions$/.test(u)) return setTimeout(() => q.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(u.includes(g2.id) ? PLAIN : SUGS) }).catch(() => { }), 2500);
        q.continue().catch(() => { });
      });
      return p;
    };
    const release = (as) => { mode.kind = as; for (const q of held.splice(0)) { if (as === 'fail') q.respond({ status: 502, contentType: 'application/json', body: JSON.stringify({ items: [], error: 'Não consegui buscar agora. Tente de novo em instantes.' }) }).catch(() => { }); else if (as === 'empty') q.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [] }) }).catch(() => { }); else q.continue().catch(() => { }); } };
    // posição (topo) e altura de cada filho da página do Início (seções pela data-sec)
    const rects = (p) => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#discoverview .dbodywrap > *')].map(e => [e.dataset.sec || e.classList[0], (r => [Math.round(r.top), Math.round(r.height)])(e.getBoundingClientRect())])));
    const same = (a, b) => Object.keys(a).filter(k => k in b).every(k => Math.abs(a[k][0] - b[k][0]) <= 1 && Math.abs(a[k][1] - b[k][1]) <= 1);
    const settle = async (p) => { await p.waitForFunction(() => !document.querySelector('#discoverview .dskel:not(.dmold *)'), { timeout: 20000 }).catch(() => { }); await p.waitForNetworkIdle({ idleTime: 800, timeout: 15000 }).catch(() => { }); await sleep(600); };
    const cls = (p) => p.evaluate(() => +window.__ls.reduce((a, b) => a + b, 0).toFixed(4));
    const shot = (p, name) => p.screenshot({ path: `${OUT}/${perfil}-${name}.png` });
    const open1 = async (as, tok, c) => { if (as) mode.kind = as; const p = await open(tok, c); await p.goto(`${BASE}/#/@me/discover`); await p.waitForSelector('#discoverview .dhsec'); await sleep(400); return p; };

    // 1. carregando → com dados: cada seção fica no mesmo lugar, com a mesma altura
    let p = await open1('hold');
    ok(await p.evaluate(() => document.querySelectorAll('#discoverview .drailwrap.dskel .drail').length >= 4 && !!document.querySelector('#discoverview .dpanels.dskel') && !document.querySelector('#discoverview .dgrid')), 'carregando: esqueletos no formato final (carrosséis e os painéis da Steam), sem a grade de 2 fileiras');
    await shot(p, '1-carregando'); const r1 = await rects(p);
    release('pass'); await settle(p);
    await shot(p, '2-com-dados'); const r2 = await rects(p);
    ok(['foryou', 'charts', 'deals', 'upcoming', 'tournaments', 'news'].every(k => k in r2), 'com dados: as seis seções', Object.keys(r2));
    ok(same(r1, r2), 'esqueleto → conteúdo: mesmas posições e alturas', { carregando: r1, dados: r2 });
    ok(await cls(p) === 0, 'esqueleto → conteúdo: nenhuma mudança de layout (CLS 0)', await cls(p));
    // imagens do 1º carrossel ("Para você"): 3 sem lazy, a 1ª com prioridade alta; as dos outros carrosséis continuam lazy
    const im = await p.evaluate(() => { const f = [...document.querySelectorAll('.dhsec[data-sec="foryou"] .drail img')], o = [...document.querySelectorAll('.dhsec[data-sec="news"] .drail img')]; return { eager: f.slice(0, 3).map(i => i.loading), high: f[0]?.fetchPriority, resto: f.slice(3).every(i => i.loading === 'lazy'), outros: o.every(i => i.loading === 'lazy' && i.fetchPriority !== 'high') }; });
    ok(im.eager.length === 3 && im.eager.every(x => x === 'eager') && im.high === 'high' && im.resto && im.outros, 'imagens: 3 primeiras do "Para você" sem lazy (a 1ª com fetchpriority=high); o resto lazy', im);
    // o molde fica fora do que procura cartões e de leitores de tela
    ok(await p.evaluate(() => [...document.querySelectorAll('.dmold')].every(m => m.inert && m.getAttribute('aria-hidden') === 'true' && getComputedStyle(m).visibility === 'hidden' && !m.querySelector('.dcard'))), 'molde invisível, inerte e sem .dcard');
    // as outras abas e o "Ver tudo" continuam como eram (grade)
    const tab = async (n) => { await (async (n) => { await p.evaluate((x) => { const b = [...document.querySelectorAll('#discoverview .dtab')].find(t => t.textContent.includes(x)); if (b && !b.classList.contains('dtab-more')) { b.click(); return; } document.querySelector('.gtabs .dtab-more')?.click(); }, n); await sleep(300); await p.evaluate((x) => [...document.querySelectorAll('.menu .it')].find(t => t.textContent.trim() === x)?.click(), n); })(n); await settle(p); };
    await tab('Notícias'); ok(await p.evaluate(() => document.querySelectorAll('#discoverview .dgrid .dcard').length === 12 && !document.querySelector('.dmold')), 'aba Notícias: grade de 12, sem molde'); await shot(p, '3-noticias');
    await tab('Torneios'); ok(await p.evaluate(() => document.querySelectorAll('#discoverview .dgrid .dcard').length > 0), 'aba Torneios: grade'); await shot(p, '4-torneios');
    await tab('Para você');
    await p.evaluate(() => { const s = document.querySelector('.dhsec[data-sec="deals"]'); s.querySelector('.dmore').click(); }); await sleep(500);
    await p.evaluate(() => document.querySelector('.dhsec[data-sec="deals"]').scrollIntoView()); await sleep(300);
    ok(await p.evaluate(() => document.querySelectorAll('.dhsec[data-sec="deals"] .dgrid .dcard').length === 14), '"Ver tudo" das promoções: grade com as 14'); await shot(p, '5-ver-tudo');
    await p.close();

    // 2. carregando → erro: o aviso fica na caixa da seção, na mesma altura (a seção não encolhe)
    p = await open1('hold'); const r3 = await rects(p);
    release('fail'); await p.waitForFunction(() => document.querySelectorAll('#discoverview .dfail').length >= 5, { timeout: 15000 }).catch(() => { }); await sleep(600);
    await shot(p, '6-erro'); const r4 = await rects(p);
    ok(await p.evaluate(() => document.querySelectorAll('#discoverview .dfail .dempty .btn').length >= 5 && !!document.querySelector('.dframe .dempty .btn')), 'erro: "Tentar de novo" em cada fonte (carrosséis e Steam)');
    ok(same(r3, r4), 'esqueleto → erro: mesmas posições e alturas', { carregando: r3, erro: r4 });
    ok(await cls(p) === 0, 'esqueleto → erro: CLS 0', await cls(p));
    await p.close();

    // 3. vazio na 1ª visita deste aparelho (navegador limpo: as seções estavam reservadas), com as fontes respondendo uma a
    //    uma, na ordem e ao contrário: as vazias somem juntas no fim, sem salto; na 2ª visita nada é reservado
    const ids = (q) => q.url().split('/api/discover/')[1].split('?')[0];
    // solta as fontes seguradas, uma a cada 250 ms; emp(fonte) diz quais vêm vazias
    const trickle = async (emp, rev) => { mode.kind = 'pass'; const qs = held.splice(0); if (rev) qs.reverse(); for (const q of qs) { if (emp(ids(q))) q.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [] }) }).catch(() => { }); else q.continue().catch(() => { }); await sleep(250); } };
    const fresh = async (emp, rev, name, tok) => { const c = await browser.createBrowserContext(); const q = await open1('hold', tok, c); await trickle(emp, rev); await settle(q); if (name) await shot(q, name); const r = { cls: await cls(q), secs: await q.evaluate(() => [...document.querySelectorAll('#discoverview .dhsec')].map(s => s.dataset.sec + (s.querySelector('.dempty') ? ':aviso' : ''))), skel: await q.evaluate(() => document.querySelectorAll('#discoverview .dskel:not(.dmold *)').length) }; await q.close(); await c.close(); return r; };
    for (const rev of [false, true]) { const r = await fresh(() => true, rev, rev ? null : '13-vazio-1a-visita'); ok(r.cls === 0 && !r.skel && r.secs.join() === 'foryou', `tudo vazio, 1ª visita${rev ? ' (ordem inversa)' : ''}: CLS 0 e só fica o aviso do "Para você"`, r); }
    // uma fonte vazia no meio: ela fica com o aviso na mesma altura (sumir puxaria as de baixo); a última vazia some
    for (const k of ['charts', 'deals', 'news']) { const r = await fresh(x => x === k, false, k === 'charts' ? '14-uma-fonte-vazia' : null); ok(r.cls === 0 && !r.skel && (k === 'news' ? !r.secs.some(x => /^news/.test(x)) : r.secs.includes(k + ':aviso')), `só ${k} vazia, 1ª visita: CLS 0 (${k === 'news' ? 'some, é a última' : 'fica o aviso'})`, r); }
    p = await open1('hold'); release('empty'); await settle(p); await shot(p, '7-vazio'); const c1 = await cls(p); await p.close();
    ok(c1 === 0, 'vazio depois de ter vindo com conteúdo: CLS 0', c1);
    p = await open1('empty'); await settle(p); const c2 = await cls(p);
    ok(c2 === 0 && await p.evaluate(() => !document.querySelector('#discoverview .dskel') && /Nada sobre seus interesses/.test(document.querySelector('.dhsec[data-sec="foryou"]')?.textContent || '')), 'vazio de novo: sem esqueleto e sem salto (o aparelho lembra que veio vazio)', { primeira: c1, segunda: c2 });
    await shot(p, '8-vazio-de-novo'); await p.close();
    mode.kind = 'pass'; p = await open1(); await settle(p); await p.close(); // volta a lembrar das seções com conteúdo

    // 4. "Para a turma": a 1ª vez neste aparelho não reserva e entra no fim da página, sem empurrar ninguém; da 2ª em diante,
    //    reserva as linhas no lugar dela (2ª seção)
    mode.turma = true;
    p = await open1('pass'); await settle(p); await p.waitForSelector('.dhsec[data-sec="turma"]', { timeout: 10000 }).catch(() => { }); await sleep(400); const t1 = await cls(p); const n1 = await p.evaluate(() => document.querySelectorAll('.dhsec[data-sec="turma"] .rt-sug').length);
    const ord1 = await p.evaluate(() => [...document.querySelectorAll('#discoverview .dhsec')].map(s => s.dataset.sec)); await p.close();
    ok(t1 === 0 && n1 === 4 && ord1.at(-1) === 'turma', 'turma, 1ª vez: entra no fim, com as 4 linhas e CLS 0', { cls: t1, ordem: ord1 });
    p = await open1('hold'); await sleep(300);
    ok(await p.evaluate(() => document.querySelectorAll('.dhsec[data-sec="turma"] .dskel .rt-sug').length === 4), 'turma, 2ª vez: carregando já reserva as 4 linhas');
    await shot(p, '9-turma-carregando'); const r5 = await rects(p);
    release('pass'); await settle(p); await sleep(800); const r6 = await rects(p);
    ok(n1 === 4 && same(r5, r6) && await cls(p) === 0, 'turma, 2ª vez: linhas no mesmo lugar e CLS 0', { primeiraVez: { linhas: n1, cls: t1 }, carregando: r5, dados: r6, cls: await cls(p) });
    await shot(p, '10-turma');
    // 5. troca de servidor no seletor para um ainda não visto neste aparelho: a seção e o seletor ficam, com as linhas que
    //    estavam na tela; as do outro servidor (sem motivo nem etiquetas) têm a mesma altura
    const r7 = await rects(p), c0 = await cls(p);
    const other = await p.evaluate(() => { const s = document.querySelector('.dhsec[data-sec="turma"] select.dturma-g'); if (!s) return null; const o = [...s.options].find(x => x.value !== s.value); s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); return o.value; });
    await sleep(500);
    const mid = await p.evaluate(() => ({ sel: !!document.querySelector('.dhsec[data-sec="turma"] select.dturma-g'), skel: document.querySelectorAll('.dhsec[data-sec="turma"] .dskel .rt-sug').length }));
    await shot(p, '11-turma-troca'); const r8 = await rects(p);
    await p.waitForFunction(() => !document.querySelector('.dhsec[data-sec="turma"] .dskel'), { timeout: 10000 }).catch(() => { }); await sleep(500); const r9 = await rects(p);
    ok(other === g2.id && mid.sel && mid.skel === 4, 'turma, troca de servidor: a seção e o seletor ficam, com 4 linhas reservadas', mid);
    ok(same(r7, r8) && same(r8, r9) && await cls(p) === c0, 'turma, troca de servidor: mesmas posições e alturas (linhas sem etiquetas também), sem salto', { antes: r7.turma, carregando: r8.turma, dados: r9.turma, cls: +(await cls(p) - c0).toFixed(4) });
    await p.close();
    mode.turma = false;
    // 6. conta sem interesses (outro navegador: as preferências ficam no aparelho): a caixa já abre com as sugestões, todas
    //    à vista (quebrando linha), e nada pula
    const ctx2 = await browser.createBrowserContext();
    p = await open1('pass', tokenNoInt, ctx2); await settle(p);
    const sg = await p.evaluate(() => { const b = document.querySelector('#discoverview .dsugg'); if (!b) return null; const r = b.getBoundingClientRect(), c = [...b.querySelectorAll('.dchip')]; return { n: c.length, visiveis: c.filter(x => { const q = x.getBoundingClientRect(); return q.right <= r.right + 1 && q.bottom <= r.bottom + 1; }).length, rola: b.scrollWidth > b.clientWidth + 1 }; });
    ok(sg && sg.n >= 7 && sg.visiveis === sg.n && !sg.rola, 'sem interesses: todas as sugestões à vista, quebrando linha', sg);
    ok(await cls(p) === 0, 'sem interesses: a caixa já abre com as sugestões (CLS 0)', await cls(p));
    await shot(p, '12-sem-interesses'); await p.close(); await ctx2.close();
    await ctx.close();
  }
} catch (e) { console.log('  ERRO', e.stack); fails++; }
await browser.close(); mock.close();
console.log(fails ? `\n${fails} FALHA(S)` : '\nTUDO OK');
process.exit(fails ? 1 : 0);
