// Passada tela a tela (benchmark, não é teste da suíte): abre cada tela do app (rotas, configurações da conta e do
// servidor) no computador e no celular, nos temas escuro e claro, contra um servidor de teste local com dados de exemplo.
// Em cada tela anota: erros de JS, respostas de erro da API, conteúdo cortado na borda direita (ou rolagem lateral da
// página) e tarefas longas (> 200 ms). Depois, estabilidade: 4 voltas por todas as telas no computador, com a memória
// do JS e os contadores do DOM (nós e ouvintes) depois de limpar a memória, a cada volta. A pasta .testdata-passada
// fica (o servidor de teste ainda a usa ao sair); a próxima rodada a recria.
// SO_ESTABILIDADE=1: só as voltas de estabilidade; VOLTAS=6: quantas.
// AXE=1: roda o axe-core (npm i --no-save axe-core) em cada tela e soma os problemas de acessibilidade (contraste, nomes,
// teclado); SO_PC=1: só computador escuro e claro, sem as voltas de estabilidade; REDUZIR=1: com "reduzir movimento" ligado.
// Navegador sem janela (headless). Uso: node scripts/passada-telas.mjs   (saída também em .testshots/passada-telas.json)
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
import fs from 'node:fs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('passada', 3448, 41448);
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => { const r = await api('', 'POST', '/register', { username: name, password: 'Teste.senha-123' }); const me = await api(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const send = async (tok, cid, content) => { for (let k = 0; k < 30; k++) { if ((await api(tok, 'POST', `/channels/${cid}/messages`, { content })).id) return; await sleep(500); } };

// dados de exemplo: Alice (dona) e Bruno (amigo e membro), canal com mensagens, fórum com post, sala de voz, conversa direta
const a = await reg('alice'), b = await reg('bruno');
await api(a.tok, 'POST', '/relationships', { username: 'bruno' }); await api(b.tok, 'PUT', `/relationships/${a.id}`, {});
const g = await api(a.tok, 'POST', '/guilds', { name: 'Servidor de exemplo' });
await api(b.tok, 'POST', '/invites/' + (await api(a.tok, 'POST', `/guilds/${g.id}/invites`, {})).code);
const chans = (await api(a.tok, 'GET', `/guilds/${g.id}/channels`)).channels;
const text = chans.find(c => c.type === 0), voice = chans.find(c => c.type === 2);
const forum = await api(a.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'forum', type: 15 });
await api(a.tok, 'POST', `/forums/${forum.id}/posts`, { title: 'Qual jogo hoje?', content: 'Bora decidir o jogo da noite.' });
const msgs = ['oi, tudo bem?', 'bora jogar mais tarde', '**negrito**, _itálico_ e `código`', 'https://example.com/uma/pagina', `<@${b.id}> chega aí`, '> citação\nresposta', 'uma mensagem bem comprida ' + 'com bastante texto '.repeat(20)];
for (const m of msgs) await send(a.tok, text.id, m);
for (const m of msgs.slice(0, 3)) await send(b.tok, text.id, m);
const dm = await api(a.tok, 'POST', '/dms', { user_id: b.id });
for (const m of msgs.slice(0, 3)) await send(a.tok, dm.id, m);

const ROUTES = [['Amigos', '#/@me'], ['Conversa direta', `#/@me/${dm.id}`], ['Canal de texto', `#/${g.id}/${text.id}`], ['Sala de voz', `#/${g.id}/${voice.id}`], ['Fórum', `#/${g.id}/${forum.id}`],
  ['Arquivos', `#/${g.id}/files`], ['Eventos', `#/${g.id}/events`], ['Clipes', `#/${g.id}/clips`], ['Wishlist', `#/${g.id}/wishlist`], ['Jogos', '#/@me/lfg'], ['Descobrir', '#/@me/discover'], ['Conquistas', '#/@me/trophies'], ['Radar', '#/@me/radar']];
const USER = ['account', 'profile', 'privacy', 'connections', 'appearance', 'accessibility', 'lite', 'voice', 'stream', 'clips', 'sounds', 'soundboard', 'notifications', 'storage', 'perf', 'keys', 'extras', 'advanced', 'news', 'fromdiscord', 'report'];
const SERVER = ['overview', 'channels', 'roles', 'emojis', 'sounds', 'members', 'bans', 'reputation', 'automod', 'audit', 'invites', 'access', 'onboarding', 'template', 'storage'];
const screens = [...ROUTES.map(([n, r]) => ({ n, r })), ...USER.map(k => ({ n: 'Config: ' + k, u: k })), ...SERVER.map(k => ({ n: 'Servidor: ' + k, s: k }))];

// conteúdo cortado na borda direita: elemento visível com texto ou ícone que começa dentro da tela e passa da borda,
// sem um pai que o recorte dentro da tela (gaveta fora da tela de propósito fica de fora: começa fora)
const cutCheck = () => {
  const W = innerWidth, out = [];
  const pageScroll = document.scrollingElement.scrollWidth > W + 1;
  for (const el of document.querySelectorAll('body *')) {
    if (el.children.length && !el.matches('button, a, input, select, textarea, img, svg, video')) continue;
    const r = el.getBoundingClientRect(); if (r.width < 4 || r.height < 4 || r.left >= W - 2 || r.right <= W + 2 || r.bottom < 0 || r.top > innerHeight) continue;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || +cs.opacity === 0) continue;
    let p = el.parentElement, clip = false;
    for (; p && p !== document.body; p = p.parentElement) { const ps = getComputedStyle(p); if (ps.overflowX !== 'visible' && p.getBoundingClientRect().right <= W + 2) { clip = true; break; } if (+ps.opacity === 0 || ps.visibility === 'hidden') { clip = true; break; } }
    if (clip) continue;
    const id = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.classList.length ? '.' + [...e.classList].slice(0, 2).join('.') : '');
    out.push(`${id(el.parentElement || el)} > ${id(el)} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}" ${Math.round(r.left)}-${Math.round(r.right)}`);
  }
  return { pageScroll, cut: [...new Set(out)].slice(0, 6) };
};
const AXE = process.env.AXE ? fs.readFileSync('node_modules/axe-core/axe.min.js', 'utf8') : null, axeAgg = {};
const axeRun = async (src, det) => {
  if (!window.axe) (0, eval)(src);
  const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] });
  // teclado: controle (papel de botão, aba, chave…) que não é de formulário e não entra no Tab (sem tabindex): só o mouse chega
  const kb = [...document.querySelectorAll('[role=button],[role=tab],[role=switch],[role=link],[role=checkbox],[role=radio]')].filter(e => !/^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY|LABEL|OPTION)$/.test(e.tagName) && !e.hasAttribute('tabindex') && e.getAttribute('aria-disabled') !== 'true' && e.getClientRects().length);
  const tecl = kb.length ? [{ id: 'teclado-fora-do-tab', n: kb.length, ex: kb.slice(0, 3).map(e => e.tagName.toLowerCase() + '.' + [...e.classList].slice(0, 2).join('.') + ' | ' + (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 40)) }] : [];
  // "reduzir movimento" ligado (REDUZIR=1): nada pode estar animando
  const an = matchMedia('(prefers-reduced-motion: reduce)').matches ? document.getAnimations().filter(a => a.playState === 'running' && (a.effect?.getComputedTiming?.().duration || 0) > 0) : [];
  if (an.length) tecl.push({ id: 'movimento-com-reduzir-ligado', n: an.length, ex: an.slice(0, 3).map(a => (a.animationName || a.transitionProperty || a.constructor.name) + ' em ' + (a.effect?.target?.className || '').toString().slice(0, 40)) });
  return tecl.concat(r.violations.map(x => ({ id: x.id, n: x.nodes.length, ex: x.nodes.slice(0, x.id === det ? 400 : 3).map(n => n.target.join(' ').slice(0, 90) + ' | ' + (n.any[0]?.message || n.all[0]?.message || n.none[0]?.message || '').slice(0, 110)) })));
};
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const report = { problemas: [], estabilidade: null };
async function sweep(label, viewport, theme, cycles = 1) {
  const p = await browser.newPage(); await p.setViewport(viewport); if (AXE) await p.setBypassCSP(true);
  if (process.env.REDUZIR) await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  let errs = [], bad = [];
  p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text().slice(0, 160)); });
  p.on('response', r => { if (r.url().includes('/api/') && r.status() >= 400) bad.push(r.status() + ' ' + r.request().method() + ' ' + r.url().replace(BASE + '/api', '').replace(/\d{6,}/g, ':id').slice(0, 70)); });
  await p.evaluateOnNewDocument((t, theme) => {
    localStorage.lc_token = t; localStorage.lc_prefs = JSON.stringify({ ...JSON.parse(localStorage.lc_prefs || '{}'), theme });
    window.__long = []; try { new PerformanceObserver((l) => l.getEntries().forEach(e => window.__long.push(Math.round(e.duration)))).observe({ type: 'longtask', buffered: true }); } catch { }
  }, a.tok, theme);
  await p.goto(BASE + '/#/@me'); await p.waitForFunction(() => window.__lc?.S?.synced && !document.querySelector('#app.hidden'), { timeout: 60000 }); await sleep(1500);
  const cdp = await p.createCDPSession(), counters = [];
  for (let c = 0; c < cycles; c++) {
    for (const s of screens) {
      errs = []; bad = []; await p.evaluate(() => { window.__long = []; });
      try {
        if (s.r) await p.evaluate((r) => { location.hash = r; }, s.r);
        else await p.evaluate(async (u, sv, gid) => { if (u) return window.__lc.openSettings(u); (await window.__lc.import('settings.js')).openSettings('server', { gid, page: sv, go: window.__lc.go, voice: window.__lc.voice }); }, s.u, s.s, g.id);
        await sleep(900);
        const cut = c === 0 ? await p.evaluate(cutCheck) : { cut: [] }, long = await p.evaluate(() => window.__long.filter(x => x > 200));
        if (AXE && c === 0) for (const x of await p.evaluate(axeRun, AXE, process.env.AXE_DETALHE || '')) { const k = label + ' | ' + x.id; (axeAgg[k] ||= { telas: [], nos: 0, ex: [] }).telas.push(s.n); axeAgg[k].nos += x.n; axeAgg[k].ex = [...new Set([...axeAgg[k].ex, ...x.ex])].slice(0, x.id === process.env.AXE_DETALHE ? 400 : 3); }
        if (c === 0 && (errs.length || bad.length || cut.cut.length || cut.pageScroll || long.length)) report.problemas.push({ onde: label, tela: s.n, erros: errs.length ? [...new Set(errs)] : undefined, api: bad.length ? [...new Set(bad)] : undefined, cortado: cut.cut.length ? cut.cut : undefined, rolagem_lateral: cut.pageScroll || undefined, tarefas_longas_ms: long.length ? long : undefined });
        if (c > 0 && errs.length) report.problemas.push({ onde: label + ' volta ' + (c + 1), tela: s.n, erros: [...new Set(errs)] });
        if (!s.r) await p.evaluate(() => { const x = document.getElementById('settings'); if (x?._close) x._close(); else x?.remove(); });
      } catch (e) { report.problemas.push({ onde: label, tela: s.n, falha: e.message.slice(0, 160) }); }
    }
    if (cycles > 1) {
      await p.evaluate(() => { location.hash = '#/@me'; }); await sleep(1500);
      await cdp.send('HeapProfiler.collectGarbage'); await sleep(300); await cdp.send('HeapProfiler.collectGarbage');
      const dc = await cdp.send('Memory.getDOMCounters'), heap = await cdp.send('Runtime.getHeapUsage');
      counters.push({ volta: c + 1, heap_mb: +(heap.usedSize / 2 ** 20).toFixed(1), nos: dc.nodes, ouvintes: dc.jsEventListeners, documentos: dc.documents });
      console.log(JSON.stringify(counters.at(-1)));
    }
  }
  await p.close();
  return counters;
}
try {
  const PC = { width: 1366, height: 768 }, CEL = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
  const SWEEPS = [['computador, escuro', PC, 'dark'], ['computador, claro', PC, 'light'], ['celular, escuro', CEL, 'dark'], ['celular, claro', CEL, 'light']].slice(0, process.env.SO_PC ? 2 : 4);
  if (!process.env.SO_ESTABILIDADE) for (const [label, vp, theme] of SWEEPS) { await sweep(label, vp, theme); console.log('passou: ' + label); }
  if (!process.env.SO_PC) report.estabilidade = await sweep('computador, estabilidade', PC, 'dark', +process.env.VOLTAS || 4);
} catch (e) { console.log('erro: ' + e.message); }
await browser.close();
fs.mkdirSync('.testshots', { recursive: true }); fs.writeFileSync('.testshots/passada-telas.json', JSON.stringify(report, null, 1));
console.log(`${screens.length} telas x 4 (computador/celular, escuro/claro): ${report.problemas.length} com algo a ver`);
for (const x of report.problemas) console.log(JSON.stringify(x));
if (AXE) { const l = Object.entries(axeAgg).sort((x, y) => y[1].nos - x[1].nos); console.log(`acessibilidade (axe): ${l.reduce((t, [, v]) => t + v.nos, 0)} elementos com problema`); for (const [k, v] of l) console.log(`  ${k}: ${v.nos} em ${v.telas.length} telas | ${v.ex.join(' || ')}`); }
process.exit(0);
