// Emoji do servidor (<:nome:id>) em todo lugar, nunca o código cru:
//  - no campo: escolher na sugestão mostra :OMEGALUL: e envia <:OMEGALUL:id>; digitar :OMEGALUL: inteiro também vira o emoji;
//  - na mensagem, na citação da resposta e no animado <a:nome:id>: a imagem;
//  - na edição: o campo mostra :OMEGALUL: e, ao salvar, o texto guardado volta a ter o código;
//  - lista velha no aparelho (emoji recém-criado): a mensagem pergunta ao servidor (GET /api/emojis/:id) e mostra a imagem
//    sem recarregar.
// Uso: node scripts/emoji-servidor-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('emojiserv', 3767, 41967, { DISCOVER_OFF: '1' });
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => (await api('', 'POST', '/register', { username: name, password: 'Teste.senha-123' })).token;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--window-size=1280,800'] });
const until = async (p, fn, arg, ms = 10000) => p.waitForFunction(fn, { timeout: ms }, arg).then(() => true, () => false);
try {
  const ta = await reg('ana'), tb = await reg('beto');
  const g = await api(ta, 'POST', '/guilds', { name: 'Turma' });
  const cid = (g.channels?.find(c => c.type === 0) || await api(ta, 'POST', `/guilds/${g.id}/channels`, { name: 'geral', type: 0 })).id;
  const inv = await api(ta, 'POST', `/guilds/${g.id}/invites`); await api(tb, 'POST', `/invites/${inv.code}`);
  const up = await (await fetch(`${BASE}/api/upload?name=omega.png`, { method: 'POST', headers: { authorization: 'Bearer ' + ta, 'content-type': 'image/png' }, body: PNG })).json();
  const em = await api(ta, 'POST', `/guilds/${g.id}/emojis`, { name: 'OMEGALUL', url: up.url });
  const code = `<:OMEGALUL:${em.id}>`;
  const last = async () => (await api(ta, 'GET', `/channels/${cid}/messages?limit=1`))[0];

  const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 1280, height: 800 });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ta);
  await p.goto(`${BASE}/#/${g.id}/${cid}`); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 20000 });
  await p.waitForSelector('#composer textarea');

  // 1) sugestão: o campo mostra :OMEGALUL: e a mensagem sai com o código
  await p.focus('#composer textarea'); await p.keyboard.type('kkk :OMEG'); await p.waitForSelector('.ac .it');
  await p.evaluate(() => document.querySelector('.ac .it.sel').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
  const field = await p.$eval('#composer textarea', t => t.value);
  ok(field === 'kkk :OMEGALUL: ', 'sugestão: o campo mostra :OMEGALUL:, não o código', field);
  await p.keyboard.press('Enter'); await sleep(800);
  let m = await last();
  ok(m?.content?.trim() === 'kkk ' + code,'enviada com o código <:OMEGALUL:id>', m?.content);
  ok(await until(p, (id) => !!document.querySelector(`[data-mid="${id}"] .body img.cemoji`), m.id), 'na mensagem: a imagem do emoji');

  // 2) digitado inteiro, sem a sugestão
  await p.evaluate(() => { const t = document.querySelector('#composer textarea'); t.value = ''; t._emo = null; });
  await p.focus('#composer textarea'); await p.keyboard.type('boa :OMEGALUL:'); await p.evaluate(() => document.querySelector('.ac')?.remove());
  await p.keyboard.press('Enter'); await sleep(800);
  m = await last();
  ok(m?.content === 'boa ' + code, ':OMEGALUL: digitado vira o emoji', m?.content);

  // 3) edição: o campo mostra :OMEGALUL: e o texto salvo volta com o código
  await p.evaluate((id) => { window.__lc.S.editing = id; window.__lc.renderMessages(true); }, m.id);
  await p.waitForSelector('.edit-box textarea');
  const ed = await p.$eval('.edit-box textarea', t => t.value);
  ok(ed === 'boa :OMEGALUL:', 'edição: o campo mostra :OMEGALUL:', ed);
  await p.focus('.edit-box textarea'); await p.keyboard.press('End'); await p.keyboard.type(' editada'); await p.keyboard.press('Enter'); await sleep(800);
  m = await last();
  ok(m?.content === `boa ${code} editada`, 'edição salva com o código do emoji', m?.content);

  // 4) resposta: a citação mostra a imagem
  const rep = await api(tb, 'POST', `/channels/${cid}/messages`, { content: 'kkkk', reply_to: m.id });
  ok(await until(p, (id) => !!document.querySelector(`[data-mid="${id}"] .reply-ref img.cemoji`), rep.id), 'citação da resposta: a imagem do emoji');

  // 5) animado <a:nome:id> e lista velha no aparelho (emoji "recém-criado" que a lista não tem)
  await p.evaluate((gid) => { window.__lc.S.guilds.get(gid).emojis = []; }, g.id);
  const an = await api(tb, 'POST', `/channels/${cid}/messages`, { content: `<a:OMEGALUL:${em.id}>` });
  ok(await until(p, (id) => !!document.querySelector(`[data-mid="${id}"] .body img.cemoji`), an.id), 'animado com a lista velha: pergunta ao servidor e mostra a imagem sem recarregar');
  ok(!(await p.evaluate(() => /&lt;a?:|<a?:\w+:\d+>/.test(document.getElementById('msgs').textContent))), 'nenhum código cru no chat');
  ok(await p.evaluate((gid) => window.__lc.S.guilds.get(gid).emojis.some(e => e.name === 'OMEGALUL'), g.id), 'e o emoji volta para a lista do servidor (o campo sugere)');
  const miss = await fetch(`${BASE}/api/emojis/123`, { headers: { authorization: 'Bearer ' + tb } });
  ok(miss.status === 404, 'id que não existe: 404', miss.status);
  const list = await api(tb, 'GET', `/guilds/${g.id}/emojis`);
  ok(Array.isArray(list) && list.some(e => e.id === em.id), 'lista do servidor para quem é membro');
  const tc = await reg('carla'); const fora = await fetch(`${BASE}/api/guilds/${g.id}/emojis`, { headers: { authorization: 'Bearer ' + tc } });
  ok(fora.status === 403, 'quem não é membro não vê a lista', fora.status);
} finally {
  await browser.close();
}
console.log(fails ? `\n${fails} FALHA(S)` : '\nemoji-servidor-test: tudo ok');
process.exit(fails ? 1 : 0);
