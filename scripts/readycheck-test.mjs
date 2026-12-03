// "Todo mundo pronto?" no app, com 4 pessoas (server/readycheck.js + public/readycheck.js): o botão só aparece com 3 ou
// mais na chamada; a pergunta chega a todos com som (menos para quem perguntou e para quem está ensurdecido); Sim e Não
// aparecem ao vivo; com todos respondendo termina na hora; no tempo esgotado quem não respondeu fica "Não respondeu"
// (diferente de "Não"); quem sai no meio sai da lista; quem entra no meio só acompanha; o servidor recusa quem não está na
// chamada e menos de 3 pessoas. Também: quem cai ~1 s bem no fim recebe o resultado na volta; se o fim se perder, o cartão
// fecha sozinho depois do prazo; quem entra depois do fim não vê o resultado antigo. Capturas em .testshots/readycheck.
// Uso: node scripts/readycheck-test.mjs   (BROWSER=caminho do Chrome/Edge)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const OUT = '.testshots/readycheck';
const EXE = process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
fs.mkdirSync(OUT, { recursive: true });
const BASE = await ownServer('readycheck', 3271, 41071);
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id, name: n }; };
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
async function page(u, mobile = false) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport(mobile ? { width: 390, height: 800, isMobile: true, hasTouch: true } : { width: 1280, height: 860, deviceScaleFactor: 1 });
  p.on('pageerror', (e) => console.log('PAGEERR', u.name, e.message));
  await p.evaluateOnNewDocument((t) => {
    localStorage.lc_token = t;
    // sons tocados (os do app são sintetizados: conta os osciladores criados) e erros do "Todo mundo pronto?"
    window.__osc = 0; const AC = window.AudioContext; if (AC) { const co = AC.prototype.createOscillator; AC.prototype.createOscillator = function (...a) { window.__osc++; return co.apply(this, a); }; }
    // queda de rede simulada: __lost perde tudo o que chega (rede caiu sem fechar); __dropRC perde só os READY_CHECK
    const W = window.WebSocket; window.__ws = []; window.__lost = false; window.__dropRC = false;
    window.WebSocket = function (...x) {
      const s = new W(...x); window.__ws.push(s);
      s.addEventListener('message', (e) => { if (window.__lost || (window.__dropRC && /"t":"READY_CHECK"/.test(e.data))) e.stopImmediatePropagation(); });
      return s;
    };
    window.WebSocket.prototype = W.prototype; Object.assign(window.WebSocket, { OPEN: 1, CLOSED: 3, CONNECTING: 0, CLOSING: 2 });
  }, u.tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap', { timeout: 120000 });
  // avisos (toast) na tela: as recusas do servidor (READY_CHECK_ERR) aparecem como aviso
  await p.evaluate(() => { window.__rcErr = []; new MutationObserver(() => { const el = document.getElementById('toast'); if (el && el.textContent && el.dataset.seen !== el.textContent) { el.dataset.seen = el.textContent; window.__rcErr.push(el.textContent); } }).observe(document.body, { childList: true, subtree: true, characterData: true }); });
  return p;
}
const join = async (p, gid, cid) => {
  await p.evaluate((g, c) => window.__lc.go(g, c), gid, cid); await sleep(600);
  await p.evaluate(() => [...document.querySelectorAll('#stage .btn')].find((x) => /Entrar/.test(x.textContent))?.click());
  await p.waitForFunction(() => window.__lc.voice?.active && window.__lc.voice.sfu?.ready, { timeout: 30000 });
};
const btn = (p) => p.evaluate(() => !!document.querySelector('#stage .rc-btn'));
const panel = (p) => p.evaluate(() => { const b = document.querySelector('#stage .rcbox'); if (!b) return null; return { title: b.querySelector('.rc-head b')?.textContent, left: b.querySelector('.rc-left')?.textContent || null, items: [...b.querySelectorAll('.rc-list li')].map((li) => li.className.replace('rc-', '') + ':' + li.querySelector('span').textContent), canAnswer: !!b.querySelector('.rc-ans'), done: b.classList.contains('done') }; });
const answer = (p, yes) => p.evaluate((y) => document.querySelector(`#stage .rcbox .rc-ans .btn.${y ? 'green' : 'red'}`).click(), yes);
const wsSend = (p, d) => p.evaluate((x) => window.__lc.voice.send('READY_CHECK', x), d);
// texto do aviso de cada recusa (public/readycheck.js, ERR)
const ERRTXT = { few: /pelo menos 3 pessoas/, notin: /Só quem está na chamada/, closed: /já terminou/, notincluded: /entrou depois da pergunta/ };
const gotErr = async (p, code) => (await p.evaluate(() => window.__rcErr)).some((t) => ERRTXT[code].test(t));
const shot = (p, n) => p.screenshot({ path: `${OUT}/${n}.png` });
try {
  const A = await reg('ana'), B = await reg('beto'), C = await reg('caio'), D = await reg('duda');
  const g = await call(A.tok, 'POST', '/guilds', { name: 'Turma do CS' });
  const code = (await call(A.tok, 'POST', `/guilds/${g.id}/invites`)).code;
  for (const u of [B, C, D]) await call(u.tok, 'POST', '/invites/' + code);
  const pa = await page(A), pb = await page(B, true), pc = await page(C), pd = await page(D);
  const vch = await pa.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find((x) => x.type === 2), g.id);

  console.log('menos de 3 na chamada');
  await join(pa, g.id, vch.id); await join(pb, g.id, vch.id); await sleep(800);
  ok(!(await btn(pa)), '2 pessoas: sem o botão');
  await wsSend(pa, { start: true }); await sleep(500);
  ok(await gotErr(pa, 'few'), 'servidor recusa com 2 pessoas (few)');
  await join(pc, g.id, vch.id); await sleep(1000);
  ok(await btn(pa) && await btn(pc), '3 pessoas: botão aparece');
  await pd.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, vch.id); await sleep(500);
  await wsSend(pd, { start: true }); await sleep(500);
  ok(await gotErr(pd, 'notin'), 'servidor recusa quem não está na chamada (notin)');

  console.log('pergunta, respostas ao vivo e fim com todos respondendo');
  await pc.evaluate(() => window.__lc.voiceToggle('deafen')); await sleep(1500);
  const osc0 = await Promise.all([pa, pb, pc].map((p) => p.evaluate(() => window.__osc)));
  await pa.evaluate(() => document.querySelector('#stage .rc-btn').click()); await sleep(1200);
  const osc1 = await Promise.all([pa, pb, pc].map((p) => p.evaluate(() => window.__osc)));
  ok(osc1[1] > osc0[1], 'quem recebe a pergunta ouve o som', osc1[1] - osc0[1]);
  ok(osc1[0] === osc0[0], 'quem perguntou não ouve', osc1[0] - osc0[0]);
  ok(osc1[2] === osc0[2], 'quem está ensurdecido não ouve', osc1[2] - osc0[2]);
  await pc.evaluate(() => window.__lc.voiceToggle('deafen')); await sleep(300);
  let pb1 = await panel(pb), pa1 = await panel(pa);
  ok(pb1 && pb1.canAnswer && /^\d+ s$/.test(pb1.left || ''), 'chega a todos com Sim/Não e contagem', pb1);
  ok(pa1 && pa1.items.includes('yes:ana (você)') && pa1.items.filter((i) => i.startsWith('wait:')).length === 2, 'quem pergunta já conta como Sim; faltam 2', pa1?.items);
  await shot(pa, 'desktop-1-aberta'); await shot(pb, 'celular-1-aberta');
  await answer(pb, true); await sleep(700);
  pa1 = await panel(pa);
  ok(pa1.items.includes('yes:beto') && pa1.items.includes('wait:caio'), 'Sim do Beto aparece ao vivo para a Ana', pa1.items);
  await shot(pa, 'desktop-2-parcial'); await shot(pb, 'celular-2-parcial');
  // a conexão do Beto cai ~1 s e a verificação termina nesse meio-tempo: na volta (VOICE_RESUME) ele recebe o fim
  await pb.evaluate(() => { window.__lost = true; }); await sleep(300);
  await answer(pc, false); await sleep(700);
  pa1 = await panel(pa);
  ok(pa1.done && pa1.title === '2 de 3 prontos' && pa1.items.includes('no:caio'), 'todos responderam: termina na hora com o resultado', pa1);
  const nWs = await pb.evaluate(() => { window.__lost = false; window.__ws.at(-1).close(); return window.__ws.length; }); // o app percebe a queda e reconecta
  await pb.waitForFunction((n) => window.__ws.length > n && window.__ws.at(-1).readyState === 1, { timeout: 30000 }, nWs)
    .catch(async () => ok(false, 'Beto reconecta depois da queda', await pb.evaluate(() => ({ ws: window.__ws.map((s) => s.url.slice(-12) + ':' + s.readyState), voice: window.__lc.voice?.channelId }))));
  await sleep(1200);
  pb1 = await panel(pb);
  ok(pb1?.done && pb1.title === '2 de 3 prontos' && pb1.items.includes('no:caio'), 'Beto caiu ~1 s bem no fim: na volta vê o resultado (não fica preso esperando)', pb1);
  await shot(pa, 'desktop-3-resultado'); await shot(pb, 'celular-3-resultado');
  await wsSend(pc, { answer: 'yes' }); await sleep(400);
  ok(await gotErr(pc, 'closed'), 'responder depois do fim é recusado (closed)');

  console.log('tempo esgotado, saída no meio e entrada no meio');
  await sleep(500);
  await pb.evaluate(() => window.__lc.voice.send('READY_CHECK', { start: true })); await sleep(800);
  ok((await panel(pa))?.items.length === 3 && !(await panel(pa)).done, 'nova verificação (Beto perguntou)');
  // Ana olha um canal de texto por 4 s e volta: a contagem continua andando (antes congelava até alguém responder)
  const tch = await pa.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find((x) => x.type === 0)?.id, g.id);
  await pa.evaluate((gid, c) => window.__lc.go(gid, c), g.id, tch); await sleep(4000);
  await pa.evaluate((gid, c) => window.__lc.go(gid, c), g.id, vch.id); await sleep(600);
  const l1 = parseInt((await panel(pa))?.left); await sleep(3000); const l2 = parseInt((await panel(pa))?.left);
  ok(l1 > 0 && l2 <= l1 - 2, 'voltou de outro canal: a contagem continua andando', { antes: l1, depois3s: l2 });
  await pc.evaluate(() => window.__lc.voice.leave()); await sleep(1000);
  pa1 = await panel(pa);
  ok(pa1.items.length === 2 && !pa1.items.some((i) => i.includes('caio')), 'Caio saiu da chamada: saiu da lista', pa1.items);
  await join(pd, g.id, vch.id); await sleep(800);
  const pd1 = await panel(pd);
  ok(pd1 && !pd1.canAnswer && !pd1.items.some((i) => i.includes('duda')), 'Duda entrou no meio: vê, mas não entra nem responde', pd1);
  await wsSend(pd, { answer: 'yes' }); await sleep(400);
  ok(await gotErr(pd, 'notincluded'), 'servidor recusa a resposta de quem entrou no meio (notincluded)');
  await pd.evaluate(() => { window.__dropRC = true; }); // a Duda não recebe o fim (perdido): o cartão dela fecha sozinho
  await pa.waitForFunction(() => document.querySelector('#stage .rcbox.done'), { timeout: 35000 });
  pa1 = await panel(pa);
  ok(pa1.items.includes('none:ana (você)') && pa1.items.includes('yes:beto') && !pa1.items.some((i) => i.startsWith('no:')), 'tempo esgotado: quem não respondeu fica "Não respondeu" (não "Não")', pa1.items);
  ok(pa1.title === '1 de 2 prontos', 'resultado do tempo esgotado', pa1.title);
  await shot(pa, 'desktop-4-tempo-esgotado'); await shot(pb, 'celular-4-tempo-esgotado');
  ok(/^[01] s$/.test((await panel(pd))?.left || ''), 'Duda sem o fim: o cartão chega a "0 s"', await panel(pd));
  await sleep(3800);
  ok(!(await panel(pd)) && await pd.evaluate(() => { const b = document.querySelector('#stage .rc-btn'); return !!b && !b.disabled; }), 'o prazo passou sem resultado: o cartão da Duda fecha sozinho e o botão volta', await panel(pd));
  await pd.evaluate(() => { window.__dropRC = false; });
  // quem entra depois do fim não vê o resultado antigo
  await join(pc, g.id, vch.id); await sleep(800);
  ok(!(await panel(pc)), 'Caio entra depois do fim: não aparece o resultado antigo', await panel(pc));
  await sleep(4000);
  ok(!(await panel(pa)), 'o resultado some depois de alguns segundos');
  const errs = await Promise.all([pa, pb].map((p) => p.evaluate((re) => window.__rcErr.filter((t) => new RegExp(re).test(t)), 'pronto|pessoas|chamada|terminou|pergunta')));
  ok(errs[1].length === 0 && errs[0].every((t) => /pelo menos 3 pessoas/.test(t)), 'sem outras recusas para quem usou do jeito certo', errs);
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nreadycheck-test: tudo ok');
process.exit(fails ? 1 : 0);
