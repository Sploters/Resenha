// Saída de áudio da chamada no app Android (#156: public/saidaaudio.js e o botão na barra do palco, public/stage.js), em
// 390x844 com toque e uma ponte do Capacitor de mentira no lugar do app (o lado nativo, SaidaAudioPlugin.java, é conferido
// em scripts/android-saida-audio-unit-test.mjs; o teste de verdade é num celular):
// 1) entrou na sala: a página pergunta ao app (listar) e só mostra o botão quando o app diz que a chamada começou (evento);
// 2) o botão fica na mesma linha da barra, com 44 px, ícone e nome da saída atual;
// 3) tocar abre a lista com as saídas ligadas (alto-falante, celular, fone com fio, Bluetooth com o nome do fone) e a atual
//    marcada; escolher "Celular" pede ao app (escolher) e o botão troca;
// 4) o app trocou sozinho (fone conectou): o botão acompanha; uma saída só (tablet sem fone): sem botão;
// 5) saiu da chamada: sem botão;
// 6) APK antigo (sem o plugin) e navegador comum: sem botão e sem aviso de erro.
// Uso: node scripts/saida-audio-test.mjs  (capturas em .testshots/saida-*.png)
// tempo-ci: 45
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', SH = '.testshots';
fs.mkdirSync(SH, { recursive: true });
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('saidaaudio', 3763, 41963, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana'), beto = await reg('beto'), caio = await reg('caio');
const g = await call(ana.tok, 'POST', '/guilds', { name: 'Turma' });
const code = (await call(ana.tok, 'POST', `/guilds/${g.id}/invites`)).code;
for (const u of [beto, caio]) await call(u.tok, 'POST', '/invites/' + code);
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
// ponte do Capacitor de mentira: 'app' com o plugin SaidaAudio, 'antigo' sem ele (pedidos ao plugin falham), null = navegador
const ponte = (modo) => {
  if (!modo) return;
  const st = { itens: [{ id: 'speaker' }, { id: 'earpiece' }, { id: 'wired' }, { id: 'bluetooth', nome: 'Fone X' }], emChamada: false };
  window.__sa = { pedidos: [], ouvinte: null, st };
  window.Capacitor = {
    isNativePlatform: () => true,
    nativeCallback: (p, m, o, cb) => { if (modo === 'app' && p === 'SaidaAudio' && m === 'addListener' && o?.eventName === 'mudou') window.__sa.ouvinte = cb; return 'cb'; },
    nativePromise: (p, m, o) => {
      window.__sa.pedidos.push([p, m, o]);
      if (modo !== 'app' || p !== 'SaidaAudio') return Promise.reject(new Error('"' + p + '" plugin is not implemented on android'));
      if (m === 'escolher') st.atual = o.id;
      return Promise.resolve(JSON.parse(JSON.stringify(st)));
    },
  };
};
async function page(u, modo) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage();
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, u.tok);
  await p.evaluateOnNewDocument(ponte, modo);
  await p.evaluateOnNewDocument(() => { delete MediaDevices.prototype.getDisplayMedia; }); // celular: sem transmitir tela
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap'); await sleep(800);
  return { ctx, p };
}
const btn = (p) => p.evaluate(() => {
  const b = document.querySelector('#stage > .bar > button.saida-audio'); if (!b) return null;
  const r = b.getBoundingClientRect(), sair = [...document.querySelectorAll('#stage > .bar > button')].find(x => /^Sair da chamada/.test(x.title))?.getBoundingClientRect();
  return { title: b.title, w: Math.round(r.width), h: Math.round(r.height), vis: getComputedStyle(b).display !== 'none', linha: !!sair && Math.abs(sair.top - r.top) < 4, svg: b.querySelector('svg path')?.getAttribute('d')?.slice(0, 12) };
});
const erros = (p) => p.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).filter(t => /saída|plugin|implemented/i.test(t)));
async function entra(p) {
  const v = await p.evaluate((gid) => window.__lc.S.guilds.get(gid)?.channels.find(c => c.type === 2)?.id, g.id);
  await p.evaluate(([gid, c]) => window.__lc.go(gid, c), [g.id, v]); await sleep(600);
  await p.evaluate((c) => window.__lc.joinVoice(c), v);
  await p.waitForFunction(() => window.__lc.voice?.active && document.querySelector('#stage > .bar > button'), { timeout: 15000 });
  await sleep(800);
}
try {
  const A = await page(ana, 'app'), p = A.p;
  await entra(p);
  // 1) pergunta ao app; sem a chamada começar no app, ainda sem botão
  const ped = await p.evaluate(() => window.__sa.pedidos.filter(x => x[0] === 'SaidaAudio').map(x => x[1]));
  ok(ped.includes('listar'), '1) a página pergunta ao app as saídas (listar)', ped);
  ok(await p.evaluate(() => typeof window.__sa.ouvinte === 'function'), '1) escuta o aviso "mudou" do app');
  ok(!(await btn(p)), '1) antes de o app dizer que a chamada começou: sem botão', await btn(p));
  // o app avisa: chamada começou no alto-falante
  await p.evaluate(() => { const s = window.__sa.st; s.emChamada = true; s.atual = 'speaker'; window.__sa.ouvinte(JSON.parse(JSON.stringify(s))); }); await sleep(400);
  const b2 = await btn(p);
  ok(b2 && b2.vis && b2.title === 'Saída de áudio: Alto-falante', '2) botão "Saída de áudio: Alto-falante" na barra', b2);
  ok(b2 && b2.w >= 44 && b2.h >= 44 && b2.linha, '2) com 44 px e na mesma linha do Sair', b2);
  await p.screenshot({ path: `${SH}/saida-1-barra.png` });
  // 3) lista
  await p.evaluate(() => document.querySelector('#stage > .bar > button.saida-audio').click()); await sleep(500);
  const itens = await p.evaluate(() => [...document.querySelectorAll('.menu .it')].map(r => ({ t: r.querySelector('.itl span, .mlab')?.textContent || r.textContent, on: !!r.querySelector('.radio.on') })));
  ok(JSON.stringify(itens.map(i => i.t)) === JSON.stringify(['Alto-falante', 'Celular (perto do ouvido)', 'Fone com fio', 'Bluetooth · Fone X']), '3) lista com as 4 saídas ligadas (Bluetooth com o nome do fone)', itens);
  ok(itens.filter(i => i.on).map(i => i.t).join() === 'Alto-falante', '3) a atual marcada', itens);
  await p.screenshot({ path: `${SH}/saida-2-lista.png` });
  await p.evaluate(() => [...document.querySelectorAll('.menu .it')].find(r => /Celular/.test(r.textContent)).click()); await sleep(500);
  const esc = await p.evaluate(() => window.__sa.pedidos.filter(x => x[1] === 'escolher').map(x => x[2]));
  ok(JSON.stringify(esc) === JSON.stringify([{ id: 'earpiece' }]), '3) escolher "Celular" pede ao app { id: earpiece }', esc);
  ok((await btn(p))?.title === 'Saída de áudio: Celular (perto do ouvido)', '3) o botão troca para o celular', await btn(p));
  ok(!(await p.$('.menu .it')), '3) a lista fecha depois de escolher');
  // 4) o app trocou sozinho
  await p.evaluate(() => { const s = window.__sa.st; s.atual = 'bluetooth'; window.__sa.ouvinte(JSON.parse(JSON.stringify(s))); }); await sleep(400);
  ok((await btn(p))?.title === 'Saída de áudio: Bluetooth', '4) fone conectou e o app trocou: o botão acompanha', await btn(p));
  await p.evaluate(() => { window.__sa.ouvinte({ itens: [{ id: 'speaker' }], atual: 'speaker', emChamada: true }); }); await sleep(400);
  ok(!(await btn(p)), '4) uma saída só: sem botão', await btn(p));
  await p.evaluate(() => { window.__sa.ouvinte(JSON.parse(JSON.stringify(window.__sa.st))); }); await sleep(300);
  // 5) saiu
  await p.evaluate(() => window.__lc.voice.leave()); await sleep(800);
  ok(!(await btn(p)), '5) saiu da chamada: sem botão');
  ok(!(await erros(p)).length, '1-5) sem aviso de erro', await erros(p));
  await A.ctx.close();

  // 6) APK antigo e navegador comum
  for (const [u, modo, nome] of [[beto, 'antigo', 'APK antigo (sem o plugin)'], [caio, null, 'navegador comum']]) {
    const X = await page(u, modo), q = X.p;
    await entra(q);
    ok(!(await btn(q)), `6) ${nome}: sem botão`, await btn(q));
    ok(!(await erros(q)).length, `6) ${nome}: sem aviso de erro`, await erros(q));
    await q.evaluate(() => window.__lc.voice.leave()); await sleep(300);
    await X.ctx.close();
  }
} catch (e) { console.error(e); fails++; }
await browser.close();
console.log(fails ? `\n${fails} FALHA(S)` : '\nsaida-audio-test: tudo ok');
process.exit(fails ? 1 : 0);
