// Trocar de Conta (cartão do próprio usuário, public/quick.js; public/accounts.js e gateway.js), na web e no app de PC:
// Ana entra pela tela de entrar, abre o cartão (ícones, "Trocar de Conta" logo antes de "Sair"), adiciona a conta do Beto
// sem sair da dela, troca de volta para a Ana sem senha e remove o Beto da lista; no fim, Sair. Confere que nada de uma
// conta passa para a outra (servidores, mensagens, rascunhos e outros dados no navegador, cópia da última abertura,
// ajustes da conta; os do aparelho ficam), que o aviso do app da conta anterior é desligado na troca, que a senha não fica
// guardada e que a sessão removida e a encerrada em "Sair" deixam de valer (401).
// Uso: node scripts/troca-conta-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('trocaconta', 3465, 41765, { DISCOVER_OFF: '1' });
const PW = 'Teste.senha-123';
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined });
const json = async (...a) => (await call(...a)).json();
const check = async (tok) => (await call(tok, 'GET', '/auth/check')).status;
const reg = async (u, dn) => { const r = await json('', 'POST', '/register', { username: u, password: PW, display_name: dn }); const me = await json(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana', 'Ana'), beto = await reg('beto', 'Beto');
const gA = await json(ana.tok, 'POST', '/guilds', { name: 'Da Ana' }), gB = await json(beto.tok, 'POST', '/guilds', { name: 'Do Beto' });
const txt = async (tok, g) => { const r = await json(tok, 'GET', `/guilds/${g.id}/channels`); return (Array.isArray(r) ? r : r.channels).find(c => c.type === 0).id; };
const chA = await txt(ana.tok, gA), chB = await txt(beto.tok, gB);
await call(ana.tok, 'POST', `/channels/${chA}/messages`, { content: 'segredo da ana' });
await call(beto.tok, 'POST', `/channels/${chB}/messages`, { content: 'segredo do beto' });
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const synced = (P) => P.waitForFunction(() => window.__lc?.S?.synced && window.__lc.S.me, { timeout: 30000 });
const login = async (P, u) => {
  await P.waitForSelector('#auth form.auth-form input[autocomplete="username"]', { visible: true, timeout: 20000 });
  await P.type('#auth form.auth-form input[autocomplete="username"]', u); await P.type('#auth form.auth-form input[type="password"]', PW);
  await P.click('#auth .auth-go'); await synced(P); await sleep(600);
};
const openCard = async (P) => { await P.evaluate(() => document.querySelector('#userbar .me').click()); await P.waitForSelector('.mepop .meitem'); await sleep(300); };
const openAccounts = async (P) => { await P.evaluate(() => [...document.querySelectorAll('.mepop .meitem')].find(i => i.textContent.startsWith('Trocar de Conta')).click()); await P.waitForSelector('.mefly.meacc .acc'); await sleep(200); };
const accRows = (P) => P.evaluate(() => [...document.querySelectorAll('.mefly.meacc .acc')].map(r => ({ name: r.querySelector('.acc-t div')?.textContent, on: r.classList.contains('on'), img: !!r.querySelector('.avatar'), rm: !!r.querySelector('.acc-rm') })));
const view = (P) => P.evaluate(async () => {
  const S = window.__lc.S, snap = await new Promise((ok) => { const q = indexedDB.open('resenha-boot'); q.onsuccess = () => { try { const t = q.result.transaction('snap', 'readonly').objectStore('snap').get('ready'); t.onsuccess = () => ok(JSON.stringify(t.result || '')); t.onerror = () => ok(''); } catch { ok(''); } }; q.onerror = () => ok(''); });
  const stored = [...Object.keys(localStorage).map(k => k + '=' + localStorage.getItem(k)), ...Object.keys(sessionStorage).map(k => k + '=' + sessionStorage.getItem(k))].join('\n');
  return { me: S.me?.username, guilds: [...S.guilds.values()].map(g => g.name), text: document.body.innerText, stored, snap, compact: !!S.prefs.compact, inputId: S.prefs.inputId || '', accounts: JSON.parse(localStorage.lc_accounts || '[]') };
});
const openChannel = async (P, gid, cid, txt) => { await P.evaluate((g, c) => window.__lc.go(g, c), gid, cid); return P.waitForFunction((t) => document.body.innerText.includes(t), { timeout: 8000 }, txt).then(() => true, () => false); };
try {
  for (const [kind, ua] of [['web', ''], ['app de PC', ' Electron/39.0.0']]) {
    console.log(kind);
    const ctx = await browser.createBrowserContext(), P = await ctx.newPage(); await P.setViewport({ width: 1280, height: 800 });
    if (ua) await P.setUserAgent((await browser.userAgent()) + ua);
    P.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    const offs = []; P.on('request', (r) => { if (r.url().endsWith('/api/push/app/off') && r.method() === 'POST') offs.push({ auth: r.headers().authorization || '', body: r.postData() || '' }); });
    await P.goto(BASE); await login(P, 'ana');
    // dados que são só da Ana neste navegador: rascunho, recentes da busca, último canal; um ajuste da conta e um do aparelho
    ok(await openChannel(P, gA.id, chA, 'segredo da ana'), `${kind}: Ana vê a mensagem dela`);
    await P.evaluate(() => { localStorage.setItem('lc_drafts', JSON.stringify({ x: 'ANA-PRIVADO rascunho' })); localStorage.setItem('lc_qs_recent', '["ANA-PRIVADO"]'); sessionStorage.setItem('lc_tab', 'ANA-PRIVADO'); localStorage.setItem('lc_app_push', 'tok-app-ana'); const S = window.__lc.S; S.prefs.compact = true; S.prefs.inputId = 'mic-do-pc'; window.__lc.savePrefs(); });
    await sleep(1800); // o ajuste chega na conta da Ana (envio com 1,2 s de espera)
    const a0 = await view(P);
    ok(a0.accounts.length === 1 && a0.accounts[0].id === ana.id && !!a0.accounts[0].token && !/senha|password/i.test(JSON.stringify(a0.accounts)) && !a0.stored.includes(PW), `${kind}: a conta fica guardada só com a sessão (sem senha)`, a0.accounts.map(a => Object.keys(a)));
    // cartão: ícones, "Trocar de Conta" logo antes de "Sair", mais estreito
    await openCard(P);
    await P.waitForFunction(() => document.querySelector('.mepop .meitem .mei svg')?.getAttribute('viewBox') === '0 0 32 32', { timeout: 4000 }).catch(() => { });
    const card = await P.evaluate(() => { const its = [...document.querySelectorAll('.mepop .meitem')]; const vb = (t) => its.find(i => i.textContent.startsWith(t))?.querySelector('.mei svg'); return { labels: its.map(i => i.querySelector('.mel')?.textContent.trim().split(/\s{2,}|\n/)[0]), edit: vb('Editar perfil')?.getAttribute('viewBox'), editPaths: vb('Editar perfil')?.querySelectorAll('path').length, sair: vb('Sair')?.querySelectorAll('path').length, w: Math.round(document.querySelector('.popout.mecard').getBoundingClientRect().width), h: Math.round(document.querySelector('.popout.mecard').getBoundingClientRect().height) }; });
    const li = card.labels.indexOf('Trocar de Conta');
    ok(li >= 0 && card.labels[li + 1] === 'Sair' && li + 2 === card.labels.length, `${kind}: "Trocar de Conta" logo antes de "Sair"`, card.labels);
    ok(card.edit === '0 0 32 32' && card.editPaths > 0 && card.sair > 0, `${kind}: ícones em "Editar perfil" (desenho do usuário) e "Sair"`, card);
    ok(card.w === 300, `${kind}: cartão com 300 px de largura (era 340)`, card.w);
    await openAccounts(P);
    const r0 = await accRows(P);
    ok(r0.length === 1 && r0[0].on && r0[0].img && !r0[0].rm && await P.$('.mefly .acc-add') !== null, `${kind}: lista com a conta aberta (foto e nome) e "Adicionar conta"`, r0);
    // Adicionar conta: tela de entrar, sem encerrar a sessão da Ana
    await P.evaluate(() => document.querySelector('.mefly .acc-add').click());
    await P.waitForSelector('#auth .auth-accs .auth-acc', { visible: true, timeout: 20000 });
    ok(await check(a0.accounts[0].token) === 204, `${kind}: "Adicionar conta" não encerra a sessão da Ana`);
    ok(offs.some(o => o.auth === 'Bearer ' + a0.accounts[0].token && o.body.includes('tok-app-ana')), `${kind}: o aviso do app deste aparelho é desligado na conta da Ana`, offs.length);
    const pre = await P.evaluate(() => ({ stored: [...Object.keys(localStorage).map(k => k + '=' + localStorage.getItem(k)), ...Object.keys(sessionStorage).map(k => k + '=' + sessionStorage.getItem(k))].join('\n'), back: document.querySelector('#auth .auth-accs')?.textContent }));
    ok(!pre.stored.includes('ANA-PRIVADO') && /Ana/.test(pre.back || ''), `${kind}: tela de entrar sem os dados da Ana no navegador e com "volte para" Ana`, pre.back);
    await login(P, 'beto');
    const b1 = await view(P);
    ok(b1.me === 'beto' && b1.guilds.join() === 'Do Beto', `${kind}: Beto entrou e vê só o servidor dele`, { me: b1.me, guilds: b1.guilds });
    ok(!/Da Ana|segredo da ana/.test(b1.text) && !/Da Ana|segredo da ana/.test(b1.snap) && !b1.stored.includes('ANA-PRIVADO'), `${kind}: nada da Ana na tela, na cópia da abertura nem no navegador`);
    ok(!b1.compact && b1.inputId === 'mic-do-pc', `${kind}: ajuste da conta da Ana não passa; o do aparelho (microfone) fica`, { compact: b1.compact, inputId: b1.inputId });
    ok(b1.accounts.map(a => a.id).join() === [beto.id, ana.id].join(), `${kind}: duas contas guardadas (Beto aberta, Ana)`, b1.accounts.map(a => a.username));
    ok(await openChannel(P, gB.id, chB, 'segredo do beto'), `${kind}: Beto vê a mensagem dele`);
    // troca para a Ana sem senha
    await openCard(P); await openAccounts(P);
    const r1 = await accRows(P);
    ok(r1.length === 2 && r1[0].name === 'Beto' && r1[0].on && r1[1].name === 'Ana' && r1[1].rm, `${kind}: Trocar de Conta mostra Beto (aberta) e Ana com Remover`, r1);
    await P.evaluate(() => [...document.querySelectorAll('.mefly .acc')].find(r => r.textContent.includes('Ana')).click());
    await P.waitForNavigation({ timeout: 20000 }).catch(() => { }); await synced(P); await sleep(600);
    const a2 = await view(P);
    ok(a2.me === 'ana' && a2.guilds.join() === 'Da Ana' && !(await P.$('#auth:not(.hidden) form.auth-form')), `${kind}: voltou para a Ana sem pedir senha, só com o servidor dela`, { me: a2.me, guilds: a2.guilds });
    ok(!/Do Beto|segredo do beto/.test(a2.text) && !/Do Beto|segredo do beto/.test(a2.snap), `${kind}: nada do Beto na tela nem na cópia da abertura`);
    ok(a2.compact === true, `${kind}: o ajuste da Ana volta com a conta dela`);
    // Remover o Beto da lista: a sessão dele deixa de valer e a conta continua existindo
    const betoTok = a2.accounts.find(a => a.id === beto.id)?.token;
    await openCard(P); await openAccounts(P);
    await P.evaluate(() => [...document.querySelectorAll('.mefly .acc')].find(r => r.textContent.includes('Beto')).querySelector('.acc-rm').click()); await sleep(800);
    const r2 = await accRows(P);
    ok(r2.length === 1 && r2[0].name === 'Ana', `${kind}: Beto saiu da lista`, r2);
    ok(!!betoTok && await check(betoTok) === 401, `${kind}: a sessão removida deixa de valer (401)`);
    ok(await check(beto.tok) === 204, `${kind}: a conta do Beto continua existindo (outra sessão dele vale)`);
    // Sair: encerra a sessão da Ana; sem outra conta, volta à tela de entrar sem contas guardadas
    const anaTok = (await view(P)).accounts[0]?.token;
    await P.keyboard.press('Escape'); await openCard(P);
    await P.evaluate(() => [...document.querySelectorAll('.mepop .meitem')].find(i => i.textContent.trim() === 'Sair').click());
    await P.waitForSelector('#auth form.auth-form input[autocomplete="username"]', { visible: true, timeout: 20000 });
    ok(await check(anaTok) === 401, `${kind}: "Sair" encerra a sessão no servidor (401)`);
    ok(await P.evaluate(() => !document.querySelector('#auth .auth-accs') && !localStorage.lc_accounts && !localStorage.lc_token), `${kind}: depois de sair, nenhuma conta guardada neste aparelho`);
    await ctx.close();
  }
} finally { await browser.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
