// Modo foco no cartão do avatar: clicar liga "até eu desligar" (e clicar de novo desliga) sem fechar o cartão; passar o
// mouse (ou clicar na seta) abre os horários ao lado, como o Status; "24 horas" no lugar de "Até amanhã".
// Uso: node scripts/focus-fly-test.mjs   (SHOT=arquivo.png salva a tela com os horários abertos)
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const BASE = await ownServer('focusfly', 3393, 41310);
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const ra = await api('', 'POST', '/register', { username: 'alice', password: 'Teste.senha-123' });
  const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 800 });
  p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ra.token);
  await p.goto(BASE); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
  // a barra do usuário se redesenha logo depois do READY: o avatar achado pode ser trocado antes do clique ("Node is
  // detached from document" no GitHub). Tenta de novo com o novo
  for (let i = 0; ; i++) { try { await p.click('.pb-av'); break; } catch (e) { if (i >= 5 || !/detached|not clickable|No element found/i.test(e.message)) throw e; await sleep(200); } }
  await sleep(300);
  if (!await p.$('.mepop .meitem')) { await p.click('#userbar .me').catch(() => { }); }
  await p.waitForSelector('.mepop .meitem', { timeout: 5000 });
  // cartão mais alto e mais estreito (300 px) e os ícones provisórios de Editar perfil (desenho do usuário) e Sair
  await p.waitForFunction(() => document.querySelector('.mepop .meitem .mei svg')?.getAttribute('viewBox') === '0 0 32 32', { timeout: 4000 }).catch(() => { });
  const card = await p.evaluate(() => { const its = [...document.querySelectorAll('.mepop .meitem')], sv = (t) => its.find(i => i.textContent.trim().startsWith(t))?.querySelector('.mei svg'), r = document.querySelector('.popout.mecard').getBoundingClientRect();
    return { w: Math.round(r.width), edit: sv('Editar perfil')?.getAttribute('viewBox'), editP: sv('Editar perfil')?.querySelectorAll('path').length, sair: sv('Sair')?.getAttribute('viewBox'), sairP: sv('Sair')?.querySelectorAll('path').length, trocar: its.some(i => /Trocar de Conta/.test(i.textContent)) }; });
  ok(card.w === 300 && card.edit === '0 0 32 32' && card.editP > 0 && card.sair === '0 0 32 32' && card.sairP === 2, 'cartão com 300 px e ícones em Editar perfil e Sair', card);
  const focusRow = () => p.evaluateHandle(() => [...document.querySelectorAll('.mepop .meitem')].find(e => e.textContent.includes('Modo foco')));
  // clique: liga até eu desligar, cartão continua aberto
  await (await focusRow()).click(); await sleep(300);
  const s1 = await p.evaluate(() => ({ f: window.__lc.S.prefs.focusUntil, card: !!document.querySelector('.mepop'), menu: !!document.querySelector('.menu') }));
  ok(s1.f === true && s1.card && !s1.menu, 'clique liga "até eu desligar" e o cartão não some', s1);
  // passar o mouse abre os horários ao lado
  await p.mouse.move(5, 5); await sleep(300);
  const r = await (await focusRow()).boundingBox(); await p.mouse.move(r.x + 40, r.y + r.height / 2); await sleep(300);
  const fly = await p.evaluate(() => ({ items: [...document.querySelectorAll('.mefly .stat')].map(e => e.textContent.trim()), on: document.querySelector('.mefly .stat.on')?.textContent, card: !!document.querySelector('.mepop') }));
  ok(fly.items.includes('24 horas') && !fly.items.some(t => t.includes('amanhã')) && fly.card, 'mouse em cima abre os horários ao lado, com "24 horas"', fly.items);
  ok(fly.on === 'Até eu desligar', '"Até eu desligar" aparece marcado', fly.on);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
  // escolhe 1 hora
  const t0 = Date.now();
  await (await p.evaluateHandle(() => [...document.querySelectorAll('.mefly .stat')].find(e => e.textContent.trim() === '1 hora'))).click(); await sleep(300); // com o mouse, como a pessoa
  const s2 = await p.evaluate(() => ({ f: window.__lc.S.prefs.focusUntil, card: !!document.querySelector('.mepop'), fly: !!document.querySelector('.mefly') }));
  ok(typeof s2.f === 'number' && Math.abs(s2.f - t0 - 3600e3) < 10e3 && s2.card && !s2.fly, '1 hora: liga por 1 h, horários fecham, cartão fica', s2);
  // clique de novo desliga
  await (await focusRow()).click(); await sleep(300);
  ok(await p.evaluate(() => !window.__lc.S.prefs.focusUntil), 'clicar de novo desliga');
  // seta abre os horários (celular), sem ligar
  await p.evaluate(() => [...document.querySelectorAll('.mepop .meitem')].find(e => e.textContent.includes('Modo foco')).querySelector('.mearrow').click()); await sleep(200);
  ok(await p.evaluate(() => !!document.querySelector('.mefly .mflyhead') && !window.__lc.S.prefs.focusUntil), 'clique na seta abre os horários sem ligar');
  // clicar na opção que já está: nada é salvo, enviado ou redesenhado (a tela piscava)
  const reqs = []; p.on('request', r => { if (/\/api\/me$/.test(r.url()) && r.method() === 'PATCH') reqs.push(r.method()); }); // PATCH /api/me = trocar o status
  const mark = () => p.evaluate(() => { document.querySelector('.pb-av').__mark = 1; window.__saved = 0; const o = localStorage.setItem.bind(localStorage); localStorage.setItem = (k, v) => { if (k === 'lc_prefs') window.__saved++; o(k, v); }; });
  const same = () => p.evaluate(() => ({ lateral_igual: !!document.querySelector('.pb-av')?.__mark, salvou: window.__saved }));
  await (await p.evaluateHandle(() => [...document.querySelectorAll('.mefly .stat')].find(e => e.textContent.trim() === 'Até eu desligar'))).click(); await sleep(300); // liga
  await mark();
  await p.mouse.move(5, 5); await sleep(200);
  await (await p.evaluateHandle(() => [...document.querySelectorAll('.mepop .meitem')].find(e => e.textContent.includes('Modo foco')).querySelector('.mearrow'))).click(); await sleep(300);
  await (await p.evaluateHandle(() => [...document.querySelectorAll('.mefly .stat')].find(e => e.textContent.trim() === 'Até eu desligar'))).click(); await sleep(400);
  const f1 = await same(); ok(f1.lateral_igual && f1.salvou === 0 && await p.$('.mepop .meitem') && !await p.$('.mefly'), 'clicar em "Até eu desligar" já ligado não salva nem redesenha', f1);
  const st = await p.evaluateHandle(() => [...document.querySelectorAll('.mepop .meitem')].find(e => e.textContent.includes('Status')));
  await p.mouse.move(5, 5); await sleep(200); await st.click(); await sleep(300); // clique na linha do Status abre a lista
  await (await p.evaluateHandle(() => document.querySelector('.mefly .stat.on'))).click(); await sleep(600);
  const f2 = await same(); ok(f2.lateral_igual && reqs.length === 0 && !!await p.$('.mepop .meitem'), 'clicar no status atual não vai ao servidor nem redesenha', { ...f2, reqs });
} finally { await browser.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
