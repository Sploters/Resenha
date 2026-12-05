// Sala de voz na interface: sino "Sempre que alguém entrar" (server/voicewatch.js, public/voicewatch.js) e "Chamar no
// WhatsApp" (public/whatsapp.js):
// 1) Ana liga o sino "sempre" pelo clique direito na sala; Beto entra → aviso "Beto entrou em…"; sai e entra de novo logo
//    → sem aviso (intervalo mínimo); passado o intervalo → aviso de novo; o pedido continua (sininho fica) até desligar.
// 2) Na sala, "Chamar no WhatsApp" abre wa.me com a mensagem pronta e o link /invite/<código>?sala=<id>, reaproveitando
//    o convite que a Ana já tinha (nenhum código novo).
// 3) Davi (com conta, fora do servidor) abre o link: entra no servidor pelo convite e cai na sala; Eva (sem conta) cai na
//    tela de criar conta (convidado sem conta não entra).
// 4) Fabi abre o link de uma sala em que @everyone não pode conectar: cai no servidor, com "Você entrou em…" e sem o
//    aviso "Clique em Entrar para falar na sala" (public/rail.js, joinInvite usa chVisible).
// Uso: node scripts/whatsapp-sino-ui-test.mjs  (capturas em .testshots/wa-*.png)
import puppeteer from 'puppeteer-core';
import WebSocket from 'ws';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const GAP = 2000;
const BASE = await ownServer('wasino', 3491, 41791, { DISCOVER_OFF: '1', VOICE_WATCH_ALWAYS_GAP_MS: String(GAP) });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana'), beto = await reg('beto'), davi = await reg('davi'), fabi = await reg('fabi');
const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma' }); const code = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).code;
await call(beto.tok, 'POST', '/invites/' + code);
// Beto pelo gateway: entra e sai da sala
const bw = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + beto.tok), bq = [];
bw.on('message', (raw) => bq.push(JSON.parse(raw)));
const bWait = async (f, ms = 4000) => { for (let i = 0; i < ms / 50; i++) { const k = bq.findIndex(f); if (k >= 0) return bq.splice(k, 1)[0]; await sleep(50); } return null; };
await bWait(m => m.t === 'READY');
const bJoin = async (cid) => { bw.send(JSON.stringify({ t: 'VOICE_JOIN', d: { channel_id: cid } })); await bWait(m => m.t === 'VOICE_STATE' && m.d.user_id === beto.id && m.d.channel_id === cid); };
const bLeave = async () => { bw.send(JSON.stringify({ t: 'VOICE_LEAVE', d: {} })); await bWait(m => m.t === 'VOICE_STATE' && m.d.user_id === beto.id && !m.d.channel_id); };

const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const open = async (tok, url = BASE) => {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport({ width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  if (tok) await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok);
  await p.goto(url); return p;
};
try {
  console.log('1) sino "Sempre que alguém entrar"');
  const A = await open(ana.tok); await A.waitForSelector('#rail .rail-wrap');
  await A.evaluate((gid) => window.__lc.go(gid), g.id); await sleep(500);
  const room = await A.evaluate(() => { const c = [...window.__lc.S.guilds.values()][0].channels.find(c => c.type === 2); return { id: c.id, name: c.name }; });
  const rowBox = await A.evaluate((name) => { const el = [...document.querySelectorAll('#side-list .ch')].find(e => e.textContent.includes(name) && e.querySelector('.chic')); const r = el?.getBoundingClientRect(); return r && { x: r.x + 30, y: r.y + r.height / 2 }; }, room.name);
  await A.mouse.click(rowBox.x, rowBox.y, { button: 'right' }); await A.waitForSelector('.menu .it');
  await A.evaluate(() => [...document.querySelectorAll('.menu .it')].find(i => /Me avise quando/.test(i.textContent))?.dispatchEvent(new MouseEvent('mouseenter')));
  await sleep(250);
  const sempre = await A.evaluate(() => { const it = [...document.querySelectorAll('.menu[data-depth="1"] .it')].find(i => /Sempre que alguém entrar/.test(i.textContent)); it?.click(); return !!it; });
  ok(sempre, 'clique direito na sala → Me avise quando… → "Sempre que alguém entrar"');
  await A.waitForSelector('#side-list .vwatchmark', { timeout: 4000 }).catch(() => { });
  const w = await A.evaluate((id) => window.__lc.S.vwatch.get('room:' + id), room.id);
  ok(w?.always === true && await A.$('#side-list .vwatchmark') !== null, 'pedido "sempre" criado e o sininho aparece', w);
  const banner = async (ms = 4000) => { for (let i = 0; i < ms / 100; i++) { const t = await A.evaluate(() => document.querySelector('#vwatch-banner')?.textContent || ''); if (t) return t; await sleep(100); } return ''; };
  const dismiss = () => A.evaluate(() => document.querySelector('#vwatch-banner')?.remove());
  await bJoin(room.id);
  let b = await banner();
  ok(/beto entrou em/i.test(b) && /Entrar/.test(b), '1ª entrada do Beto: aviso "beto entrou em…" com Entrar', b.slice(0, 80));
  await sleep(200); await A.screenshot({ path: `${SH}/wa-sino-sempre.png` });
  await dismiss(); await bLeave(); await bJoin(room.id);
  b = await banner(1200);
  ok(!b, 'saiu e entrou de novo logo: sem aviso (intervalo mínimo)', b.slice(0, 80));
  await bLeave(); await sleep(GAP + 300); await bJoin(room.id);
  b = await banner();
  ok(/beto entrou em/i.test(b), 'passado o intervalo: avisa de novo', b.slice(0, 80));
  ok(await A.$('#side-list .vwatchmark') !== null && (await call(ana.tok, 'GET', '/voice-watches')).some(x => x.always), 'o pedido continua depois de avisar (até desligar)');
  await dismiss(); await bLeave();

  console.log('2) "Chamar no WhatsApp" na sala');
  await A.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, room.id);
  await A.waitForSelector('#topbar .wa-btn', { timeout: 5000 }).catch(() => { });
  ok(await A.$('#topbar .wa-btn') !== null, 'botão "Chamar no WhatsApp" na barra da sala');
  await A.screenshot({ path: `${SH}/wa-botao.png` });
  // a aba nova é de mentira: guarda o endereço que o app põe nela
  await A.evaluate(() => { window.__wa = null; window.open = () => ({ opener: 1, close() { }, location: { set href(v) { window.__wa = v; } } }); });
  await A.click('#topbar .wa-btn');
  let wa = null; for (let i = 0; i < 40 && !wa; i++) { wa = await A.evaluate(() => window.__wa); if (!wa) await sleep(100); }
  const text = wa && new URL(wa).searchParams.get('text');
  const link = text && (text.match(/https?:\/\/\S+/) || [])[0];
  ok(!!wa && wa.startsWith('https://wa.me/?text='), 'abre o WhatsApp (wa.me) com a mensagem pronta', wa);
  ok(!!link && link === `${BASE}/invite/${code}?sala=${room.id}` && text.includes(room.name) && text.includes('Turma'), 'mensagem com a sala, o servidor e o link do convite que já existia, com ?sala=', text);
  const invs = await call(ana.tok, 'GET', `/guilds/${g.id}/invites`);
  ok(Array.isArray(invs) && invs.length === 1, 'nenhum convite novo (reaproveita o da Ana)', invs);

  console.log('3) o link aberto por quem tem conta e por quem não tem');
  const D = await open(davi.tok, link);
  let at = null; for (let i = 0; i < 60; i++) { at = await D.evaluate(() => window.__lc?.S?.view?.cid || null).catch(() => null); if (at === room.id) break; await sleep(150); }
  ok(at === room.id, 'Davi (com conta, fora do servidor): entra no servidor e cai na sala', at);
  ok(await D.evaluate((gid) => !!window.__lc.S.guilds.get(gid)?.members?.has?.(window.__lc.S.me.id) || window.__lc.S.guilds.has(gid), g.id), 'Davi agora é membro do servidor');
  ok(await D.evaluate(() => !window.__lc.voice?.channelId), 'não entra na chamada sozinho (é com o botão Entrar)');
  await D.screenshot({ path: `${SH}/wa-davi-sala.png` });
  const E = await open(null, link); await sleep(1500);
  const auth = await E.evaluate(() => { const a = document.getElementById('auth'); return a && !a.classList.contains('hidden') ? a.textContent.slice(0, 200) : ''; });
  ok(/conta|Cadastr|Registr|senha/i.test(auth), 'Eva (sem conta): tela de criar conta, sem entrar na sala', auth.slice(0, 80));

  console.log('4) link de uma sala sem permissão de conectar');
  const shut = await call(ana.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'Restrita', type: 2 });
  const pr = await call(ana.tok, 'PUT', `/channels/${shut.id}/perms`, { overwrites: [{ target: 'everyone', allow: 0, deny: 8 }] });
  ok(!!shut.id && !pr.error, 'sala "Restrita" sem CONNECT para @everyone', pr);
  const F = await (await browser.createBrowserContext()).newPage(); await F.setViewport({ width: 1280, height: 800 });
  F.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await F.evaluateOnNewDocument((t) => { localStorage.lc_token = t; window.__toasts = []; addEventListener('DOMContentLoaded', () => new MutationObserver(() => { const el = document.getElementById('toast'); if (el && !window.__toasts.includes(el.textContent)) window.__toasts.push(el.textContent); }).observe(document.body, { childList: true })); }, fabi.tok);
  await F.goto(`${BASE}/invite/${code}?sala=${shut.id}`);
  let fv = null; for (let i = 0; i < 60; i++) { fv = await F.evaluate(() => window.__lc?.S?.view ? { gid: window.__lc.S.view.gid, cid: window.__lc.S.view.cid } : null).catch(() => null); if (fv?.gid === g.id) break; await sleep(150); }
  await sleep(400);
  const ts = await F.evaluate(() => window.__toasts);
  ok(fv?.gid === g.id && fv.cid !== shut.id, 'Fabi: entra no servidor e não cai na sala sem permissão', fv);
  ok(ts.some(t => /Você entrou em Turma/.test(t)) && !ts.some(t => /Clique em Entrar/.test(t)), 'aviso "Você entrou em Turma!", sem "Clique em Entrar para falar na sala"', ts);
  await F.screenshot({ path: `${SH}/wa-fabi-sem-permissao.png` });
} catch (e) { console.log('  EXCEÇÃO', e.message); fails++; }
finally { bw.close(); await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nWHATSAPP E SINO UI OK'); process.exit(fails ? 1 : 0);
