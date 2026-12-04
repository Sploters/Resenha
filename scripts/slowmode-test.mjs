// Modo lento por canal (server/slowmode.js, public/slowmode.js, opção nas configurações do canal):
// - T1: só quem gerencia o canal muda; 0 (desligado, o padrão) ou de 5 s a 6 h; o resto é recusado sem mudar nada;
// - T2: o servidor recusa antes da hora por TODOS os caminhos (mensagem, resposta, encaminhada, anexo, agendada, enquete,
//   clipe, anúncio de evento, post de fórum e comentário no post), com o tempo restante; dois envios ao mesmo tempo não
//   passam juntos; recusada não reinicia o contador; apagar a mensagem não zera a espera;
// - T3: o campo mostra o modo lento e a contagem; antes da hora o Enter não envia e o texto fica; recusa do servidor
//   (outro aparelho mandou antes) devolve o texto ao campo;
// - T4: dono e quem modera não têm limite, no servidor e na tela.
// Uso: node scripts/slowmode-test.mjs
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('slowmode', 3463, 41263);
const raw = (tok, m, p, b, ct = 'application/json') => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': ct, ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b === undefined ? undefined : Buffer.isBuffer(b) ? b : JSON.stringify(b) });
const call = async (tok, m, p, b, ct) => { const r = await raw(tok, m, p, b, ct); let data = null; try { data = await r.json(); } catch { /* sem corpo */ } return { status: r.status, data }; };
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.data.token, 'PATCH', '/me', {}); return { tok: r.data.token, id: me.data.id, n }; };
const send = (u, cid, body) => call(u.tok, 'POST', `/channels/${cid}/messages`, typeof body === 'string' ? { content: body } : body);
const refused = (r, max) => r.status === 429 && r.data?.slowmode === true && r.data.retry_after >= 1 && r.data.retry_after <= max && /Modo lento/.test(r.data.error || '');

const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const names = ['dono', 'mod', 'bia', 'caio', 'davi', 'eva', 'fabi', 'gabi', 'hugo', 'ivo', 'juca'];
  const U = {}; for (const n of names) U[n] = await reg(n);
  const g = (await call(U.dono.tok, 'POST', '/guilds', { name: 'Praça' })).data;
  const inv = (await call(U.dono.tok, 'POST', `/guilds/${g.id}/invites`)).data.code;
  for (const n of names.slice(1)) await call(U[n].tok, 'POST', '/invites/' + inv);
  const role = (await call(U.dono.tok, 'POST', `/guilds/${g.id}/roles`, { name: 'Moderação', perms: 8 })).data; // gerenciar mensagens
  await raw(U.dono.tok, 'PATCH', `/guilds/${g.id}/members/${U.mod.id}`, { roles: [role.id] });
  const mk = async (name, type = 0) => (await call(U.dono.tok, 'POST', `/guilds/${g.id}/channels`, { name, type })).data.id;
  const A = await mk('lento'), B = await mk('livre'), C = await mk('seis-horas'), D = await mk('corrida'), F = await mk('forum', 15), K = await mk('cat', 4);
  const dbr = new DatabaseSync('./.testdata-slowmode/resenha.db', { readOnly: true }); // o banco do servidor de teste, só leitura
  const chanRow = async (cid) => dbr.prepare('SELECT id, slowmode FROM channels WHERE id=?').get(cid);
  const setSlow = (u, cid, v) => call(u.tok, 'PATCH', `/channels/${cid}`, { slowmode: v });

  // ---------- T1: configuração ----------
  ok((await chanRow(A))?.slowmode === 0, 'canal novo (e os que já existiam): modo lento desligado (0)', await chanRow(A));
  ok((await setSlow(U.bia, A, 10)).status === 403, 'quem não gerencia o canal não muda o modo lento');
  for (const v of [4, 21601, -5, 1.5, '10s', 'abc', null, true, [], {}, 1e9]) {
    const r = await setSlow(U.dono, A, v);
    ok(r.status === 400 && /Modo lento inválido/.test(r.data?.error || ''), `valor inválido recusado: ${JSON.stringify(v)}`, r);
  }
  ok((await chanRow(A))?.slowmode === 0, 'valor recusado não muda nada');
  ok((await setSlow(U.dono, K, 5)).status === 400, 'categoria não tem modo lento');
  for (const v of [5, 21600, 0, 30]) { const r = await setSlow(U.dono, A, v); ok(r.status === 200 && (await chanRow(A))?.slowmode === v, `valor aceito e salvo: ${v} s`, r.status); }
  ok((await setSlow(U.dono, A, '5')).status === 200 && (await chanRow(A))?.slowmode === 5, 'número em texto ("5") também vale');
  await setSlow(U.dono, C, 21600); await setSlow(U.dono, D, 60); await setSlow(U.dono, F, 5);

  // ---------- T2: caminhos de envio ----------
  // bia no canal A (5 s): a 1ª passa; o resto (todos os caminhos) é recusado com o tempo que falta
  const m1 = await send(U.bia, A, 'oi');
  const t0 = Date.now();
  ok(m1.status === 200, 'modo lento 5 s: a primeira mensagem passa', m1.status);
  let r = await send(U.bia, A, 'de novo');
  ok(refused(r, 5), 'mensagem antes da hora: 429 com retry_after (segundos que faltam) e o aviso', r.data);
  ok(refused(await send(U.bia, A, { content: 'respondendo', reply_to: m1.data.id }), 5), 'resposta antes da hora: recusada');
  const up = await call(U.bia.tok, 'POST', '/upload?name=foto.png', Buffer.from('89504e470d0a1a0a', 'hex'), 'image/png');
  ok(refused(await send(U.bia, A, { content: '', attachments: [{ url: up.data?.url, name: 'foto.png', size: 8, type: 'image/png' }] }), 5), 'anexo antes da hora: recusado', up.status);
  const src = await send(U.dono, B, 'olha isso');
  ok(refused(await send(U.bia, A, { content: 'olha isso', forward: { channel_id: B, message_id: src.data.id } }), 5), 'encaminhada antes da hora: recusada');
  ok(refused(await call(U.bia.tok, 'POST', `/channels/${A}/polls`, { question: 'Pizza?', options: ['sim', 'não'], duration_h: 0 }), 5), 'enquete antes da hora: recusada');
  await sleep(2600); // o balde geral de mensagens (5 seguidas) recarrega
  const sc = await call(U.bia.tok, 'POST', `/channels/${A}/scheduled`, { content: 'agendada', send_at: Date.now() + 3600e3 });
  ok(refused(await call(U.bia.tok, 'POST', `/scheduled/${sc.data?.id}/send`), 5), 'mensagem agendada antes da hora: recusada', sc.status);
  ok(refused(await call(U.bia.tok, 'POST', `/guilds/${g.id}/events`, { title: 'Jogatina', starts_at: Date.now() + 864e5, announce_id: A }), 5), 'evento com anúncio no canal antes da hora: recusado');
  const vid = await call(U.bia.tok, 'POST', '/upload?name=clipe.webm', Buffer.from('nao e video de verdade'), 'video/webm');
  ok(refused(await call(U.bia.tok, 'POST', `/channels/${A}/clips`, { url: vid.data?.url, secs: 5 }), 5), 'clipe antes da hora: recusado', vid.status);
  ok(!(await call(U.dono.tok, 'GET', `/channels/${A}/messages?limit=50`)).data.some(m => m.author_id === U.bia.id && m.id !== m1.data.id), 'nada recusado entrou no canal');
  // recusas não reiniciam: 5 s depois da 1ª, passa (mesmo com tantas recusas no meio)
  await sleep(Math.max(0, t0 + 5300 - Date.now()));
  r = await send(U.bia, A, 'agora sim');
  ok(r.status === 200, 'recusada não reinicia o contador: 5 s depois da primeira, passa', r.data);
  // apagar a mensagem não zera a espera
  await raw(U.bia.tok, 'DELETE', `/channels/${A}/messages/${r.data.id}`);
  ok(refused(await send(U.bia, A, 'apaguei e mandei'), 5), 'apagar a mensagem não zera a espera');

  // cada caminho aceito conta para a próxima mensagem
  const counts = async (u, what, res) => { ok(res.status === 200, `${what}: aceito com o canal liberado`, res.data?.error || res.status); ok(refused(await send(u, A, 'logo depois'), 5), `${what} conta: a mensagem logo depois é recusada`); };
  await counts(U.caio, 'enquete', await call(U.caio.tok, 'POST', `/channels/${A}/polls`, { question: 'Pizza?', options: ['sim', 'não'], duration_h: 0 }));
  await counts(U.davi, 'anúncio de evento', await call(U.davi.tok, 'POST', `/guilds/${g.id}/events`, { title: 'Jogatina', starts_at: Date.now() + 864e5, announce_id: A }));
  const vid2 = await call(U.fabi.tok, 'POST', '/upload?name=clipe.webm', Buffer.from('outro video qualquer'), 'video/webm');
  await counts(U.fabi, 'clipe', await call(U.fabi.tok, 'POST', `/channels/${A}/clips`, { url: vid2.data?.url, secs: 5 }));
  const sc2 = await call(U.gabi.tok, 'POST', `/channels/${A}/scheduled`, { content: 'agendada', send_at: Date.now() + 3600e3 });
  await counts(U.gabi, 'mensagem agendada', await call(U.gabi.tok, 'POST', `/scheduled/${sc2.data?.id}/send`));
  const att = await call(U.juca.tok, 'POST', '/upload?name=foto.png', Buffer.from('89504e470d0a1a0a', 'hex'), 'image/png');
  await counts(U.juca, 'anexo', await send(U.juca, A, { content: '', attachments: [{ url: att.data?.url, name: 'foto.png', size: 8, type: 'image/png' }] }));

  // fórum (5 s): post novo conta; comentário no post (canal 11) segue o fórum e conta junto
  const post = await call(U.eva.tok, 'POST', `/forums/${F}/posts`, { title: 'Bora jogar?', content: 'sexta' });
  ok(post.status === 200, 'fórum: o primeiro post passa', post.data?.error);
  ok(refused(await call(U.eva.tok, 'POST', `/forums/${F}/posts`, { title: 'Outro', content: 'x' }), 5), 'fórum: outro post antes da hora é recusado');
  ok(refused(await send(U.eva, post.data.id, 'comentário'), 5), 'comentário no post segue o modo lento do fórum (e conta junto com o post)');
  await sleep(5300);
  ok((await send(U.eva, post.data.id, 'comentário')).status === 200, 'fórum: depois do intervalo, o comentário passa');

  // limite de 6 h
  ok((await send(U.bia, C, 'oi')).status === 200, 'modo lento 6 h: a primeira passa');
  r = await send(U.bia, C, 'de novo');
  ok(refused(r, 21600) && r.data.retry_after > 21590 && /6 h|5 h 59 min/.test(r.data.error), 'modo lento 6 h: recusa com quase 6 h restantes', r.data);

  // desligado: várias seguidas passam
  await sleep(2500);
  const free = []; for (let i = 0; i < 3; i++) free.push((await send(U.hugo, B, 'livre ' + i)).status);
  ok(free.every(s => s === 200), 'desligado: mensagens seguidas passam', free);

  // corrida: 4 envios ao mesmo tempo, só 1 passa
  await sleep(3500);
  const race = await Promise.all([1, 2, 3, 4].map(i => send(U.hugo, D, 'corrida ' + i)));
  ok(race.filter(x => x.status === 200).length === 1 && race.filter(x => refused(x, 60)).length === 3, 'dois (ou mais) envios ao mesmo tempo: só um passa', race.map(x => x.status));

  // T4: dono e moderação sem limite
  const own = []; for (let i = 0; i < 3; i++) own.push((await send(U.dono, A, 'dono ' + i)).status);
  ok(own.every(s => s === 200), 'o dono não tem limite', own);
  const mod = []; for (let i = 0; i < 3; i++) mod.push((await send(U.mod, A, 'mod ' + i)).status);
  ok(mod.every(s => s === 200), 'quem tem "Gerenciar mensagens" não tem limite', mod);
  ok((await call(U.mod.tok, 'POST', `/channels/${A}/polls`, { question: 'Mod?', options: ['a', 'b'], duration_h: 0 })).status === 200, 'moderação: enquete logo depois também passa');

  // mesa de RPG: a rolagem que vai para o canal passa pela mesma trava (sem tela de voz neste teste)
  const idx = fs.readFileSync('server/index.js', 'utf8');
  ok(/reputation\.slowWait\(ch\.guild_id, p\.uid\) \|\| slow\.wait\(ch, p\.uid\)/.test(idx) && /JSON\.stringify\(atts\)\);\r?\n\s*slow\.mark\(ch, p\.uid\);/.test(idx), 'mesa de RPG: a rolagem no canal respeita o modo lento e conta');

  // ---------- T3/T4: a tela ----------
  await setSlow(U.dono, A, 5);
  const open = async (u) => {
    const ctx = await (browser.createBrowserContext || browser.createIncognitoBrowserContext).call(browser); // cada pessoa com o próprio armazenamento (rascunhos e sessão)
    const p = await ctx.newPage(); await p.setViewport({ width: 1280, height: 800 });
    p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, u.tok);
    await p.goto(BASE); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 });
    await p.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, A); await p.waitForSelector('#composer textarea', { timeout: 20000 }); await sleep(600);
    return p;
  };
  const bar = (p) => p.evaluate(() => { const b = document.querySelector('#slow-bar'); return b && !b.classList.contains('hidden') ? b.textContent : ''; });
  const typeEnter = async (p, text) => { await p.click('#composer textarea'); await p.keyboard.type(text); await p.keyboard.press('Enter'); await sleep(900); };
  const field = (p) => p.evaluate(() => document.querySelector('#composer textarea').value);
  const mine = async (u) => (await call(u.tok, 'GET', `/channels/${A}/messages?limit=100`)).data.filter(m => m.author_id === u.id).map(m => m.content);

  const pi = await open(U.ivo);
  ok(/Modo lento: 1 mensagem a cada 5 s por pessoa\. Você já pode mandar/.test(await bar(pi)), 'campo: mostra que o canal tem modo lento', await bar(pi));
  await typeEnter(pi, 'primeira');
  ok((await field(pi)) === '' && (await mine(U.ivo)).includes('primeira'), 'a primeira mensagem sai e o campo esvazia');
  ok(/Próxima em 0:0[1-5]\./.test(await bar(pi)), 'contagem regressiva no campo', await bar(pi));
  await typeEnter(pi, 'segunda');
  ok((await field(pi)) === 'segunda' && !(await mine(U.ivo)).includes('segunda'), 'antes da hora o Enter não envia e o texto fica no campo', await field(pi));
  await sleep(5000);
  ok(/Você já pode mandar/.test(await bar(pi)), 'a contagem acaba sozinha', await bar(pi));
  await pi.keyboard.press('Enter'); await sleep(900);
  ok((await field(pi)) === '' && (await mine(U.ivo)).includes('segunda'), 'depois da hora, o mesmo texto sai');
  // outro aparelho manda antes: a tela não sabe, o servidor recusa e o texto volta ao campo
  await sleep(5300);
  ok((await send(U.ivo, A, 'do celular')).status === 200, 'outro aparelho da mesma pessoa manda uma mensagem');
  await typeEnter(pi, 'do computador');
  ok((await field(pi)) === 'do computador' && !(await mine(U.ivo)).includes('do computador'), 'recusa do servidor: o texto volta ao campo (não se perde)', await field(pi));
  ok(/Próxima em 0:0[1-5]\./.test(await bar(pi)), 'e a contagem usa o tempo que o servidor informou', await bar(pi));

  const pd = await open(U.dono);
  ok(/sem limite para você/.test(await bar(pd)), 'dono: a faixa diz que não há limite para quem modera', await bar(pd));
  await typeEnter(pd, 'dono na tela 1'); await typeEnter(pd, 'dono na tela 2');
  ok((await field(pd)) === '', 'dono manda seguidas pela tela (o campo esvazia)');
  const dm = await mine(U.dono);
  ok(dm.includes('dono na tela 1') && dm.includes('dono na tela 2'), 'as duas do dono chegaram', dm.slice(-2));

  // opção nas configurações do canal: Desligado e de 5 s a 6 h, com o valor atual escolhido
  const opts = await pd.evaluate(async (gid, cid) => {
    const { channelSettings } = await window.__lc.import('chmenu.js');
    const g = window.__lc.S.guilds.get(gid); channelSettings(g, g.channels.find(c => c.id === cid));
    await new Promise(r => setTimeout(r, 300));
    const lab = [...document.querySelectorAll('.modal label.f')].find(l => /^Modo lento/.test(l.textContent));
    const sel = lab?.querySelector('select');
    return sel ? { texts: [...sel.options].map(o => o.textContent), value: sel.value } : null;
  }, g.id, A);
  ok(opts && opts.value === '5' && opts.texts[0] === 'Desligado' && opts.texts.includes('5 s') && opts.texts.includes('1 min') && opts.texts.at(-1) === '6 h' && opts.texts.length === 14, 'configurações do canal: "Modo lento" com Desligado e de 5 s a 6 h', opts);
} finally { await browser.close(); }
console.log(fails ? `\nslowmode-test: ${fails} falha(s)` : '\nslowmode-test: tudo ok');
process.exit(fails ? 1 : 0);
