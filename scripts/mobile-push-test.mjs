// Avisos no celular (public/bora.js e public/inbox.js), em 390x844 com toque:
// 1) Caixa vazia sem ntfy configurado: botão "Receber avisos com o app fechado" (44 px), que abre Notificações.
// 2) Notificações: o ntfy em 3 passos numerados, botões de 44 px na largura toda, campo do tópico com 16 px.
// 3) "Gerar e copiar o tópico" salva um tópico válido; depois disso a Caixa não oferece mais.
// 4) Computador (1440x900): como antes (Gerar e copiar / Testar na mesma linha, sem passos, Caixa sem o botão).
// 5) Web Push (public/avisosweb.js): no computador, "Ativar neste aparelho"; iPhone sem o site instalado (sem PushManager),
//    o passo a passo da Tela de Início; o servidor entrega a chave pública (server/webpush.js).
// Não toca em "Testar" (mandaria um aviso de verdade para o ntfy).
// Uso: node scripts/mobile-push-test.mjs  (capturas em .testshots/mpush-*.png)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('mobpush', 3512, 41812, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana');
await call(ana.tok, 'POST', '/guilds', { name: 'Turma' });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
async function page(phone, iphone) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  if (iphone) { await p.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'); await p.evaluateOnNewDocument(() => { delete window.PushManager; }); }
  await p.setViewport(phone ? { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true } : { width: 1440, height: 900 });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana.tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); await sleep(800);
  return { ctx, p };
}
const openInbox = async (p, phone) => { await p.evaluate(async (ph) => { if (ph) document.querySelector('#mnav [data-tab=inbox]')?.click(); else (await window.__lc.import('inbox.js')).showInbox(document.body); }, phone); await sleep(800); };
try {
  const A = await page(true), p = A.p;
  // 0) configurações já abertas antes na sessão (Você → X), depois Caixa → botão: o voltar fecha as configurações e o
  //    seguinte fecha as configurações sem sair do app (antes o 1º fechava tudo e o 2º saía do app; QA no #37)
  await p.evaluate(() => document.querySelector('#mnav [data-tab=me]')?.click()); await sleep(1200);
  await p.evaluate(() => document.querySelector('#settings .close, #settings [aria-label=Fechar]')?.click()); await sleep(600);
  await openInbox(p, true);
  await p.evaluate(() => document.querySelector('.ib-empty .ib-push')?.click()); await sleep(1500);
  const c0 = { open: await p.evaluate(() => !!document.getElementById('settings')) };
  await p.evaluate(() => history.back()); await sleep(800);
  c0.list = await p.evaluate(() => !!document.getElementById('settings')); // 1º voltar: da seção para a lista (PR 4)
  await p.evaluate(() => history.back()); await sleep(800);
  Object.assign(c0, await p.evaluate(() => ({ closed: !document.getElementById('settings'), sheet: !!document.querySelector('.as-sheet:not(.leaving), .sheet:not(.leaving)'), lcOver: history.state?.lcOver ?? null })));
  c0.inApp = p.url().startsWith(BASE) && await p.evaluate(() => !!document.getElementById('app'));
  ok(c0.open && c0.list && c0.closed && !c0.sheet && c0.inApp, '0) Você → X → Caixa → botão: voltar vai à lista, o seguinte fecha as configurações e fica no app', c0);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); await sleep(800);
  // 1) Caixa vazia
  await openInbox(p, true); await p.screenshot({ path: `${SH}/mpush-1-caixa.png` });
  const c1 = await p.evaluate(() => { const b = document.querySelector('.ib-empty .ib-push'), r = b?.getBoundingClientRect(); return b && { txt: b.textContent, w: Math.round(r.width), h: Math.round(r.height) }; });
  ok(c1 && /avisos com o app fechado/.test(c1.txt) && c1.h >= 44, '1) Caixa vazia oferece ligar os avisos (44 px)', c1);
  await p.evaluate(() => document.querySelector('.ib-empty .ib-push')?.click()); await sleep(1500);
  // 2) passos
  await p.screenshot({ path: `${SH}/mpush-2-passos.png` });
  const c2 = await p.evaluate(() => { const st = document.querySelector('#settings .push-steps'), inp = document.querySelector('#settings .push-topic-l input'), sr = st?.getBoundingClientRect();
    return { open: !!document.getElementById('settings'), steps: st ? st.children.length : 0, inView: !!sr && sr.top < innerHeight && sr.bottom > 0, btns: [...(st?.querySelectorAll('.push-go') || [])].map(b => [b.textContent, Math.round(b.getBoundingClientRect().width), Math.round(b.getBoundingClientRect().height)]), font: inp && getComputedStyle(inp).fontSize, ih: inp && Math.round(inp.getBoundingClientRect().height), oldRow: !!document.querySelector('#settings .bora-topic') }; });
  ok(c2.open && c2.steps === 3 && c2.inView, '2) Notificações abre com os 3 passos à vista', c2);
  ok(c2.btns.length === 3 && c2.btns.every(([, w, hh]) => hh >= 44 && w >= 240), '2) botões de 44 px na largura do passo', c2.btns);
  ok(c2.font === '16px' && c2.ih >= 44 && !c2.oldRow, '2) campo do tópico com 16 px e 44 px', c2);
  // 3) gerar e copiar
  await p.evaluate(() => [...document.querySelectorAll('#settings .push-go')].find(b => /Gerar e copiar/.test(b.textContent))?.click()); await sleep(600);
  const c3 = await p.evaluate(() => ({ topic: window.__lc.S.prefs.pushTopic || '', inp: document.querySelector('#settings .push-topic-l input')?.value }));
  ok(/^resenha-[a-z0-9]{9}$/.test(c3.topic) && c3.inp === c3.topic, '3) gerar salva um tópico válido', c3);
  await p.keyboard.press('Escape'); await sleep(500);
  if (await p.evaluate(() => !!document.getElementById('settings'))) { await p.evaluate(() => document.querySelector('#settings .close, #settings [aria-label=Fechar]')?.click()); await sleep(500); }
  await openInbox(p, true);
  ok(await p.evaluate(() => !!document.querySelector('.ib-empty') && !document.querySelector('.ib-push')), '3) com o tópico, a Caixa não oferece mais');
  await A.ctx.close();
  // 4) computador
  await call(ana.tok, 'PATCH', '/me/prefs', { pushTopic: null }).catch(() => { });
  const D = await page(false), d = D.p;
  await d.evaluate(() => { delete window.__lc.S.prefs.pushTopic; });
  await openInbox(d, false);
  const c4a = await d.evaluate(() => ({ empty: !!document.querySelector('.ib-empty'), cta: !!document.querySelector('.ib-push') }));
  await d.keyboard.press('Escape'); await sleep(300);
  await d.evaluate(() => window.__lc.openSettings('notifications')); await sleep(1200);
  const c4b = await d.evaluate(() => ({ steps: !!document.querySelector('#settings .push-steps'), row: [...(document.querySelector('#settings .bora-topic')?.querySelectorAll('button') || [])].map(b => b.textContent) }));
  ok(c4a.empty && !c4a.cta && !c4b.steps && c4b.row.join() === 'Gerar e copiar,Testar', '4) computador: como antes', { ...c4a, ...c4b });
  const c5a = await d.evaluate(() => document.querySelector('#settings .bora-web')?.textContent || '');
  ok(/Ativar neste aparelho/.test(c5a), '5) computador: Web Push com "Ativar neste aparelho"', c5a);
  await D.ctx.close();
  const I = await page(true, true);
  await I.p.evaluate(() => window.__lc.openSettings('notifications')); await sleep(1500);
  const c5b = await I.p.evaluate(() => document.querySelector('#settings .bora-web')?.textContent || '');
  ok(/Adicionar à Tela de Início/.test(c5b) && !/Ativar neste aparelho/.test(c5b), '5) iPhone sem o site instalado: passo a passo da Tela de Início', c5b);
  await I.ctx.close();
  const k = await call(ana.tok, 'GET', '/push/web');
  ok(Buffer.from(k.key || '', 'base64url').length === 65 && k.devices === 0, '5) servidor entrega a chave pública do Web Push', k);
} catch (e) { console.log('ERRO', e); fails++; }
finally { await browser.close(); console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); setTimeout(() => process.exit(fails ? 1 : 0), 200); }
