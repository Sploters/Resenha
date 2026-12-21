// Seguir canal de anúncios e Publicar (#143 e #144; server/follows.js, public/follows.js): a Ana liga "Canal de anúncios"
// nos ajustes do canal (o interruptor que saiu do menu do canal), segue esse canal pelo botão "Seguir" do topo num canal
// de outro servidor dela, e o post publicado pelo botão "Publicar" chega lá como cópia, sem @everyone (com o servidor e o
// canal de onde veio). Sem publicar, nada sai. Editar a original muda a cópia; apagar deixa "[mensagem original
// apagada]". Quem não gerencia canais no servidor que recebe não segue (403); quem não escreveu nem modera não publica
// (403); o mesmo servidor não vale; a cópia não é editável; deixar de seguir pelos ajustes do canal para a entrega.
// Uso: node scripts/anuncios-seguir-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('seguir', 3467, 41767, { DISCOVER_OFF: '1' });
const PW = 'Teste.senha-123';
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined });
const json = async (...a) => (await call(...a)).json();
const reg = async (u, dn) => { const r = await json('', 'POST', '/register', { username: u, password: PW, display_name: dn }); const me = await json(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana', 'Ana'), beto = await reg('beto', 'Beto');
const gA = await json(ana.tok, 'POST', '/guilds', { name: 'Notícias' }), gB = await json(ana.tok, 'POST', '/guilds', { name: 'Turma' });
const chans = async (g) => { const r = await json(ana.tok, 'GET', `/guilds/${g.id}/channels`); return Array.isArray(r) ? r : r.channels; };
const chA = (await chans(gA)).find(c => c.type === 0).id, chB = (await chans(gB)).find(c => c.type === 0).id;
for (const g of [gA, gB]) { const inv = await json(ana.tok, 'POST', `/guilds/${g.id}/invites`, {}); await call(beto.tok, 'POST', '/invites/' + inv.code); }
const msgs = async (cid) => { const r = await json(ana.tok, 'GET', `/channels/${cid}/messages?limit=20`); return Array.isArray(r) ? r : r.messages || []; };
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
try {
  const P = await browser.newPage(); await P.setViewport({ width: 1280, height: 800 });
  P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await P.goto(BASE); await P.evaluate((t) => localStorage.setItem('lc_token', t), ana.tok); await P.goto(BASE);
  await P.waitForFunction(() => window.__lc?.S?.synced && window.__lc.S.me, { timeout: 30000 }); await sleep(500);
  // 1. ajustes do canal: o interruptor "Canal de anúncios"
  await P.evaluate(async (g, c) => { const m = await window.__lc.import('chmenu.js'); const G = window.__lc.S.guilds.get(g); m.channelSettings(G, G.channels.find(x => x.id === c)); }, gA.id, chA);
  await P.waitForSelector('.modal .ann-opt .switch', { timeout: 5000 });
  await P.click('.modal .ann-opt .switch');
  await P.evaluate(() => [...document.querySelectorAll('.modal .btn, .modal button')].find(b => b.textContent.trim() === 'Salvar').click());
  const virou = await P.waitForFunction((g, c) => window.__lc.S.guilds.get(g).channels.find(x => x.id === c)?.type === 5, { timeout: 5000 }, gA.id, chA).then(() => true, () => false);
  ok(virou, 'ajustes do canal: "Canal de anúncios" transforma o canal');
  // 2. botão "Seguir" no topo do canal de anúncios
  await P.evaluate((g, c) => window.__lc.go(g, c), gA.id, chA);
  const btn = await P.waitForSelector('#topbar .follow-btn', { timeout: 5000 }).then(() => true, () => false);
  ok(btn, 'o canal de anúncios tem o botão "Seguir" no topo');
  await P.click('#topbar .follow-btn');
  await P.waitForSelector('.modal .follow-dlg select', { timeout: 5000 });
  const opts = await P.evaluate(() => [...document.querySelectorAll('.modal .follow-dlg select')].map(s => [...s.options].map(o => o.textContent)));
  ok(opts[0].length === 1 && opts[0][0] === 'Turma' && opts[1].some(o => o.startsWith('#')), 'escolhe entre os outros servidores dela e os canais de texto', opts);
  await P.evaluate(() => [...document.querySelectorAll('.modal button')].find(b => b.textContent.trim() === 'Seguir').click());
  await sleep(800);
  const fl = await json(ana.tok, 'GET', `/channels/${chB}/follows`);
  ok(fl.length === 1 && fl[0].source?.channel_id === chA && fl[0].source.guild_name === 'Notícias', 'seguiu: o canal da Turma segue #anúncios de Notícias', fl);
  // 3. regras do servidor
  ok((await call(ana.tok, 'POST', `/channels/${chA}/follow`, { channel_id: chB })).status === 409, 'seguir de novo no mesmo canal: 409');
  ok((await call(beto.tok, 'POST', `/channels/${chA}/follow`, { channel_id: chB })).status === 403, 'quem não gerencia canais no servidor que recebe: 403');
  const outroA = await json(ana.tok, 'POST', `/guilds/${gA.id}/channels`, { name: 'mesmo-servidor', type: 0 });
  ok((await call(ana.tok, 'POST', `/channels/${chA}/follow`, { channel_id: outroA.id })).status === 400, 'canal do mesmo servidor: recusado');
  ok((await call(ana.tok, 'POST', `/channels/${chB}/follow`, { channel_id: chA })).status === 404, 'canal que não é de anúncios: não dá para seguir');
  // 4. só o post publicado vai: botão "Publicar" na mensagem; a cópia chega sem @everyone
  const post = await json(ana.tok, 'POST', `/channels/${chA}/messages`, { content: '@everyone Patch novo hoje @here' });
  await sleep(400);
  ok(!(await msgs(chB)).some(m => m.crosspost), 'sem publicar, nada sai');
  await P.evaluate((g, c) => window.__lc.go(g, c), gA.id, chA);
  const pubBtn = await P.waitForFunction((id) => document.querySelector(`[data-mid="${id}"] .toolbar .tpub`), { timeout: 6000 }, post.id).then(() => true, () => false);
  ok(pubBtn, 'a mensagem do canal de anúncios tem o botão "Publicar"');
  ok((await call(beto.tok, 'POST', `/channels/${chA}/messages/${post.id}/publish`)).status === 403, 'quem não escreveu nem modera não publica: 403');
  await P.evaluate((id) => document.querySelector(`[data-mid="${id}"] .toolbar .tpub`).click(), post.id);
  const tagPub = await P.waitForFunction((id) => document.querySelector(`[data-mid="${id}"] .pub-tag`) && !document.querySelector(`[data-mid="${id}"] .toolbar .tpub`), { timeout: 6000 }, post.id).then(() => true, () => false);
  ok(tagPub, 'publicado: a mensagem ganha a etiqueta e o botão some');
  ok((await call(ana.tok, 'POST', `/channels/${chA}/messages/${post.id}/publish`)).status === 409, 'publicar de novo: 409');
  const cp = (await msgs(chB)).find(m => m.crosspost);
  ok(cp && cp.content === 'Patch novo hoje' && cp.crosspost.guild_name === 'Notícias' && cp.crosspost.channel_id === chA && cp.author_id === ana.id, 'a cópia chega sem @everyone/@here, com a origem', cp && { content: cp.content, x: cp.crosspost });
  ok((await call(ana.tok, 'PATCH', `/channels/${chB}/messages/${cp?.id}`, { content: 'mexi' })).status === 403, 'a cópia não se edita (edita-se a original)');
  await call(ana.tok, 'PATCH', `/channels/${chA}/messages/${post.id}`, { content: '@here Patch novo hoje, às 20h' });
  await sleep(300);
  const ed1 = (await msgs(chB)).find(m => m.id === cp?.id);
  ok(ed1?.content === 'Patch novo hoje, às 20h' && !!ed1.edited_at, 'editar a original muda a cópia', ed1?.content);
  await P.evaluate((g, c) => window.__lc.go(g, c), gB.id, chB);
  const tag = await P.waitForFunction(() => [...document.querySelectorAll('.msg .xpost-tag')].map(e => e.textContent).find(t => t.includes('Notícias')), { timeout: 6000 }).then(h => h.jsonValue(), () => null);
  ok(tag && tag.includes('#'), 'no chat, a cópia mostra de onde veio', tag);
  await call(ana.tok, 'DELETE', `/channels/${chA}/messages/${post.id}`);
  const gone = await P.waitForFunction((id) => document.querySelector(`[data-mid="${id}"]`)?.textContent.includes('[mensagem original apagada]'), { timeout: 6000 }, cp?.id).then(() => true, () => false);
  ok(gone && (await msgs(chB)).find(m => m.id === cp?.id)?.content === '[mensagem original apagada]', 'apagar a original deixa "[mensagem original apagada]" na cópia, na hora');
  // 5. deixar de seguir pelos ajustes do canal que recebe
  await P.evaluate(async (g, c) => { const m = await window.__lc.import('chmenu.js'); const G = window.__lc.S.guilds.get(g); m.channelSettings(G, G.channels.find(x => x.id === c)); }, gB.id, chB);
  const linha = await P.waitForSelector('.modal .follow-row button', { timeout: 5000 }).then(() => true, () => false);
  ok(linha, 'os ajustes do canal listam o que ele segue');
  if (linha) await P.click('.modal .follow-row button');
  await sleep(600);
  ok((await json(ana.tok, 'GET', `/channels/${chB}/follows`)).length === 0, 'deixou de seguir');
  const antes = (await msgs(chB)).filter(m => m.crosspost).length;
  const depois = await json(ana.tok, 'POST', `/channels/${chA}/messages`, { content: 'depois de deixar de seguir' });
  const pub2 = await json(ana.tok, 'POST', `/channels/${chA}/messages/${depois.id}/publish`);
  await sleep(400);
  ok(pub2.sent === 0, 'publicar sem ninguém seguindo: 0 cópias', pub2);
  ok((await msgs(chB)).filter(m => m.crosspost).length === antes && antes === 1, 'depois de deixar de seguir, nada novo chega; a cópia antiga fica', antes);
} catch (e) { console.log('  FAIL erro', e.stack || e.message); fails++; }
await browser.close();
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo');
process.exit(fails ? 1 : 0);
