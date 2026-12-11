// "Convidar" sempre à vista (auditoria de UX, item 9):
//  - topo do servidor: o convite fica no ícone da capa (os botões grandes "Convidar amigos" e "Entrar na call" saíram);
//  - sala de voz só com você: cartão "Só você aqui. Chame a turma:" com "Chamar no WhatsApp" e "Convidar"; some quando
//    mais alguém entra; quem não pode convidar não vê o cartão.
// Uso: node scripts/convidar-visivel-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('convidarvis', 3546, 41846, { DISCOVER_OFF: '1' });
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => (await api('', 'POST', '/register', { username: name, password: 'Teste.senha-123' })).token;
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--window-size=1280,800'] });
const open = async (tok, gid) => {
  const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 1280, height: 800 });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, tok);
  await p.goto(`${BASE}/#/${gid}`); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 20000 });
  return p;
};
const until = async (p, fn, arg, ms = 12000) => p.waitForFunction(fn, { timeout: ms }, arg).then(() => true, () => false);
try {
  const ta = await reg('ana'), tb = await reg('beto');
  const g = await api(ta, 'POST', '/guilds', { name: 'Turma' });
  const vc = g.channels?.find(c => c.type === 2) || await api(ta, 'POST', `/guilds/${g.id}/channels`, { name: 'Voz', type: 2 });
  const inv = await api(ta, 'POST', `/guilds/${g.id}/invites`); await api(tb, 'POST', `/invites/${inv.code}`);

  const pb = await open(tb, g.id);
  // os botões grandes do topo (Convidar amigos / Entrar na call) saíram: o convite fica no ícone da capa
  ok(await until(pb, () => !!document.querySelector('#side-head .srv-cbtn[aria-label="Convidar pessoas para o servidor"]') && !document.querySelector('#side-head .srv-cta, #side-head .srv-ctas')), 'topo do servidor: convite no ícone da capa, sem os botões grandes');

  const pa = await open(ta, g.id);
  await pa.evaluate((cid) => { window.__lc.go(window.__lc.S.view.gid, cid); window.__lc.joinVoice(cid); }, vc.id);
  ok(await until(pa, () => /Só você aqui/.test(document.querySelector('#stage .vc-alone')?.textContent || '')), 'sala só com você: cartão "Só você aqui. Chame a turma:"');
  const btns = await pa.$$eval('#stage .vc-alone button:not(.vc-alone-x)', l => l.map(b => b.textContent.trim()));
  ok(btns.join('|') === 'Chamar no WhatsApp|Convidar', 'com "Chamar no WhatsApp" e "Convidar"', btns);
  await pa.evaluate(() => [...document.querySelectorAll('#stage .vc-alone button')].find(b => b.textContent.includes('Convidar') && !b.textContent.includes('WhatsApp')).click());
  ok(await until(pa, () => !!document.querySelector('.modal.invmodal')), '"Convidar" do cartão abre o convite do servidor');
  await pa.keyboard.press('Escape'); await sleep(300);

  ok(await until(pb, () => !!document.querySelector('#side-list .vusers') && !document.querySelector('#side-head .srv-cta, #side-head .srv-ctas')), 'com gente em call: a sala mostra quem está, sem botão grande no topo');
  await pb.evaluate(() => document.querySelector('#side-head .srv-cbtn[aria-label="Convidar pessoas para o servidor"]').click());
  ok(await until(pb, () => !!document.querySelector('.modal.invmodal')), '"Convidar" da capa abre o convite');
  await pb.keyboard.press('Escape'); await sleep(300);

  await pb.evaluate((cid) => { window.__lc.go(window.__lc.S.view.gid, cid); window.__lc.joinVoice(cid); }, vc.id);
  ok(await until(pa, () => !document.querySelector('#stage .vc-alone'), null, 15000), 'quando mais alguém entra, o cartão some');
  await pb.evaluate(() => window.__lc.voice.leave()); await pa.evaluate(() => window.__lc.voice.leave()); await sleep(500);

  // quem não pode convidar (servidor só com convite do dono): sem cartão
  await api(ta, 'PATCH', `/guilds/${g.id}`, { invite_all: 0 });
  await pb.reload(); await pb.waitForFunction(() => window.__lc?.S?.synced, { timeout: 20000 });
  const canInv = await pb.evaluate((gid) => window.__lc.S.guilds.get(gid)?.invite_all, g.id);
  if (canInv === 0) {
    await pb.evaluate((cid) => { window.__lc.go(window.__lc.S.view.gid, cid); window.__lc.joinVoice(cid); }, vc.id);
    await until(pb, () => window.__lc.voice.active, null, 12000); await sleep(800);
    ok(!(await pb.$('#stage .vc-alone')), 'sem permissão de convidar: sem o cartão');
  } else console.log('  (servidor sem a opção invite_all: checagem de permissão pulada)');
} finally {
  await browser.close();
}
console.log(fails ? `\n${fails} FALHA(S)` : '\nconvidar-visivel-test: tudo ok');
process.exit(fails ? 1 : 0);
