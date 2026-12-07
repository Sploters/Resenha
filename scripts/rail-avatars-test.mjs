// Barra da esquerda: quem mandou mensagem (pedido do usuário, 06/12; comportamento do CMO). Checa:
// 1) mensagens diretas não lidas: um avatar por pessoa, a mais recente em cima, com o número; até 3 e depois "+N";
// 2) clicar abre a conversa e o avatar some (lida);
// 3) canal: menção direta e resposta põem o avatar de quem mandou no canto do servidor; mensagem comum, não; clicar abre o canal e some;
// 4) recarregando a página, o avatar e o número da menção voltam (o servidor manda quem mencionou); @cargo e @everyone só
//    contam o número (ao vivo e recarregando) e @everyone desligado no servidor não conta;
// 5) Não perturbe: sem avatares (o número continua); canal silenciado: menção lá não põe avatar;
// 6) celular: avatares de quem mandou mensagem direta na aba Amigos.
// Capturas em .testshots/railavatars. Uso: node scripts/rail-avatars-test.mjs (BROWSER=<Chrome>)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
const OUT = '.testshots/railavatars'; fs.mkdirSync(OUT, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x).slice(0, 500) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('railav', 3538, 41838, { DISCOVER_OFF: '1' });
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
async function page(tok, phone) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport(phone ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap');
  return p;
}
const railDMs = (P) => P.evaluate(() => [...document.querySelectorAll('#rail .raildm.dmnew')].map(w => ({ tip: w.dataset.tip, n: w.querySelector('.badge')?.textContent })));
const more = (P) => P.evaluate(() => document.querySelector('#rail .dmmore .rail-item')?.textContent || null);
const ments = (P, gid) => P.evaluate((gid) => { const b = document.querySelector(`#rail .railg[data-id="${gid}"] .rail-ments`); return b ? { title: b.title, n: b.querySelectorAll('.avstack > *').length } : null; }, gid);
const waitFor = async (fn, s = 8) => { let v; for (let i = 0; i < s * 4; i++) { v = await fn(); if (v) return v; await sleep(250); } return v; };
try {
  const names = ['ana', 'beto', 'caio', 'duda', 'edu', 'fabi'];
  const U = {}; for (const n of names) { U[n] = await api('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); U[n].id = (await api(U[n].token, 'PATCH', '/me', {})).id; }
  const g = await api(U.ana.token, 'POST', '/guilds', { name: 'Turma' }); const inv = await api(U.ana.token, 'POST', `/guilds/${g.id}/invites`);
  for (const n of names.slice(1)) await api(U[n].token, 'POST', `/invites/${inv.code}`);
  const A = await page(U.ana.token);
  const geral = await A.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.type === 0), g.id);
  await A.evaluate((gid) => window.__lc.go(gid), g.id); await sleep(800); // ana olhando o servidor (não as conversas)
  // ---------- 1) DMs de 5 pessoas ----------
  const dm = {};
  for (const n of ['beto', 'caio', 'duda', 'edu', 'fabi']) {
    dm[n] = await api(U[n].token, 'POST', '/dms', { user_id: U.ana.id });
    await api(U[n].token, 'POST', `/channels/${dm[n].id}/messages`, { content: 'oi ana, aqui é ' + n });
    if (n === 'duda') await api(U[n].token, 'POST', `/channels/${dm[n].id}/messages`, { content: 'mais uma' });
    await sleep(150);
  }
  const l1 = await waitFor(async () => { const l = await railDMs(A); return l.length === 3 && l; });
  ok(Array.isArray(l1) && /^fabi/.test(l1[0].tip) && /^edu/.test(l1[1].tip) && /^duda/.test(l1[2].tip) && l1[2].n === '2', '1) três avatares, a mais recente em cima, com o número (duda: 2)', await railDMs(A));
  ok((await more(A)) === '+2', '1) depois de 3, "+2"', await more(A));
  await A.screenshot({ path: OUT + '/dms.png', clip: { x: 0, y: 0, width: 400, height: 520 } });
  // ---------- 2) clicar abre e some ----------
  await A.evaluate(() => document.querySelector('#rail .raildm.dmnew .rail-item').click());
  const opened = await waitFor(() => A.evaluate((c) => window.__lc.S.view.cid === c, dm.fabi.id));
  await A.waitForFunction((c) => !window.__lc.S.unread[c], { timeout: 8000 }, dm.fabi.id).catch(() => { }); // as mensagens carregam e a conversa fica lida
  await A.evaluate((gid) => window.__lc.go(gid), g.id); await sleep(800);
  const l2 = await railDMs(A);
  ok(opened && l2.length === 3 && !l2.some(x => /^fabi/.test(x.tip)) && /^edu/.test(l2[0].tip), '2) clicar abre a conversa e o avatar some', { opened, l2 });
  ok((await more(A)) === '+1', '2) "+1" depois de ler uma', await more(A));
  // ---------- 3) canal: menção, resposta, mensagem comum ----------
  const outro = await api(U.ana.token, 'POST', `/guilds/${g.id}/channels`, { name: 'outro', type: 0 });
  await A.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, outro.id); await sleep(600); // ana fora do #geral
  const mine = await api(U.ana.token, 'POST', `/channels/${geral.id}/messages`, { content: 'alguém joga hoje?' });
  await A.evaluate(() => window.__lc.go('@me')); await sleep(600); // fora do servidor
  await api(U.caio.token, 'POST', `/channels/${geral.id}/messages`, { content: 'mensagem comum' });
  await sleep(600);
  ok(!(await ments(A, g.id)), '3) mensagem comum no canal: sem avatar (só o marcador)', await ments(A, g.id));
  await api(U.beto.token, 'POST', `/channels/${geral.id}/messages`, { content: `<@${U.ana.id}> bora` });
  const m1 = await waitFor(() => ments(A, g.id));
  ok(m1?.n === 1 && /beto/.test(m1.title), '3) menção direta: avatar do beto no servidor', m1);
  await api(U.caio.token, 'POST', `/channels/${geral.id}/messages`, { content: 'eu jogo', reply_to: mine.id });
  const m2 = await waitFor(async () => { const m = await ments(A, g.id); return m?.n === 2 && m; });
  ok(m2 && /^caio, beto/.test(m2.title), '3) resposta: o caio entra, o mais recente primeiro', await ments(A, g.id));
  await A.screenshot({ path: OUT + '/mencao.png', clip: { x: 0, y: 0, width: 400, height: 520 } });
  // ---------- 4) recarregar ----------
  await A.reload(); await A.waitForSelector('#rail .rail-wrap'); await sleep(1200);
  const m3 = await ments(A, g.id), badge = await A.evaluate((gid) => document.querySelector(`#rail .railg[data-id="${gid}"] .badge`)?.textContent, g.id);
  ok(m3?.n === 2 && /^caio, beto/.test(m3.title) && badge === '2', '4) recarregando: avatares e número da menção voltam', { m3, badge });
  const l4 = await railDMs(A);
  ok(l4.length === 3 && /^edu/.test(l4[0].tip), '4) recarregando: as conversas não lidas também', l4);
  // clicar no avatar do servidor abre o canal e some
  await A.evaluate((gid) => document.querySelector(`#rail .railg[data-id="${gid}"] .rail-ments`).click(), g.id);
  const inGeral = await waitFor(() => A.evaluate((c) => window.__lc.S.view.cid === c, geral.id));
  await sleep(800); await A.evaluate(() => window.__lc.go('@me')); await sleep(600);
  ok(inGeral && !(await ments(A, g.id)), '3) clicar no avatar do servidor abre o canal e some', { inGeral, m: await ments(A, g.id) });
  // ---------- 4b) @cargo e @everyone: só o número, ao vivo e recarregando; @everyone desligado não conta (QA, #70) ----------
  const role = await api(U.ana.token, 'POST', `/guilds/${g.id}/roles`, { name: 'time' });
  await api(U.ana.token, 'PATCH', `/guilds/${g.id}/members/me`, { roles: [role.id] }); await sleep(600);
  await api(U.beto.token, 'POST', `/channels/${geral.id}/messages`, { content: `<@&${role.id}> treino hoje` });
  await api(U.edu.token, 'POST', `/channels/${geral.id}/messages`, { content: '@everyone reunião às 20h' });
  const gBadge = () => A.evaluate((gid) => document.querySelector(`#rail .railg[data-id="${gid}"] .badge`)?.textContent || null, g.id);
  await waitFor(async () => (await gBadge()) === '2');
  const live = { m: await ments(A, g.id), badge: await gBadge() };
  ok(!live.m && live.badge === '2', '4b) @cargo e @everyone ao vivo: o número conta, sem avatar', live);
  await A.reload(); await A.waitForSelector('#rail .rail-wrap'); await sleep(1200);
  const rl = { m: await ments(A, g.id), badge: await gBadge() };
  ok(!rl.m && rl.badge === '2', '4b) recarregando: o número volta, sem avatar de @cargo nem de @everyone', rl);
  await A.evaluate(async (gid) => { const st = await window.__lc.import('state.js'); (st.S.prefs.notifyCfg ||= {})[gid] = { level: 'all', muted: false, noEveryone: true }; st.savePrefs(); }, g.id);
  await A.reload(); await A.waitForSelector('#rail .rail-wrap'); await sleep(1200);
  const off = { m: await ments(A, g.id), badge: await gBadge() };
  ok(!off.m && off.badge === '1','4b) @everyone desligado no servidor: recarregando, só o @cargo conta', off);
  await A.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, geral.id); await sleep(800); await A.evaluate(() => window.__lc.go('@me')); await sleep(400); // lê o #geral
  // ---------- 5) Não perturbe e canal silenciado ----------
  await A.evaluate(async () => { window.__lc.S.me.status = 'dnd'; (await window.__lc.import('rail.js')).renderRail(); });
  await api(U.duda.token, 'POST', `/channels/${geral.id}/messages`, { content: `<@${U.ana.id}> ei` }); await sleep(1200);
  const dnd = { dms: (await railDMs(A)).length, m: await ments(A, g.id), badge: await A.evaluate((gid) => document.querySelector(`#rail .railg[data-id="${gid}"] .badge`)?.textContent, g.id) };
  ok(dnd.dms === 0 && !dnd.m && dnd.badge === '1', '5) Não perturbe: sem avatares, o número continua', dnd);
  await A.evaluate(() => { window.__lc.S.me.status = 'online'; });
  await A.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, geral.id); await sleep(800); await A.evaluate(() => window.__lc.go('@me')); await sleep(400); // lê o #geral
  await A.evaluate((cid) => { const n = (window.__lc.S.prefs.notifyCfg ||= {}); (n.channels ||= {})[cid] = true; }, outro.id);
  const muted = await A.evaluate(async (cid) => { const m = await window.__lc.import('state.js'); return !!m.notifPolicy(m.channelById(cid)).muted; }, outro.id);
  if (muted) {
    await api(U.edu.token, 'POST', `/channels/${outro.id}/messages`, { content: `<@${U.ana.id}> no silenciado` }); await sleep(1200);
    ok(!(await ments(A, g.id)), '5) canal silenciado: menção lá não põe avatar', await ments(A, g.id));
  } else ok(false, '5) não consegui silenciar o canal pelo estado');
  // ---------- 6) celular ----------
  const P = await page(U.ana.token, true); await sleep(1500);
  const mob = await P.evaluate(() => document.querySelectorAll('#mnav [data-tab=home] .mn-avs .avstack > *').length);
  ok(mob === 3, '6) celular: avatares de quem mandou mensagem direta na aba Amigos', mob);
  await P.screenshot({ path: OUT + '/celular.png' });
} catch (e) { ok(false, 'erro: ' + (e.stack || e.message)); }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
