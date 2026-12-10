// Destaques na Boas-vindas (server/highlights.js, public/onboarding.js, #142): mais reagidas da semana, "Acontecendo agora"
// (canais com conversa, sem nomes) e o destaque da moderação por 24 h / 3 / 7 dias. Nada de canal que a pessoa não vê
// (sala sem "Conectar", servidor privado sem cargo), de quem ela ignorou ou com spoiler. Pela API e na tela a 1280 e 360 px.
// Uso: node scripts/destaques-test.mjs
// tempo-ci: 60
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const DATA = './.testdata-destaques';
fs.mkdirSync('.testshots', { recursive: true });
const BASE = await ownServer('destaques', 3751, 41951, { DISCOVER_OFF: '1' });
const raw = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined });
const api = (tok, m, p, b) => raw(tok, m, p, b).then(r => r.json());
const st = (tok, m, p, b) => raw(tok, m, p, b).then(r => r.status);
const reg = async (n) => { const r = await api('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await api(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const dbrun = (sql, ...a) => { const db = new DatabaseSync(DATA + '/resenha.db'); try { return db.prepare(sql).run(...a); } finally { db.close(); } };
const dbq = (sql, ...a) => { const db = new DatabaseSync(DATA + '/resenha.db'); try { return db.prepare(sql).all(...a); } finally { db.close(); } };
// mensagem pela API; o limite de ritmo volta 429: espera e tenta de novo
const say = async (u, cid, content) => { for (let i = 0; ; i++) { const r = await raw(u.tok, 'POST', `/channels/${cid}/messages`, { content }); if (r.status !== 429 || i > 4) return r.json(); await sleep(900); } };
const react = (u, cid, mid, em) => st(u.tok, 'PUT', `/channels/${cid}/messages/${mid}/reactions/${encodeURIComponent(em)}`);
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--window-size=1280,800'] });
try {
  const [dono, mod, bia, caio, dan, out] = [await reg('dono'), await reg('modera'), await reg('bia'), await reg('caio'), await reg('dan'), await reg('fora')];
  const g = await api(dono.tok, 'POST', '/guilds', { name: 'Turma' });
  for (const u of [mod, bia, caio, dan]) { const code = (await api(dono.tok, 'POST', `/guilds/${g.id}/invites`, { new: true })).code; await api(u.tok, 'POST', '/invites/' + code); }
  const rMod = await api(dono.tok, 'POST', `/guilds/${g.id}/roles`, { name: 'Moderação', perms: 8 }); // Gerenciar mensagens
  await raw(dono.tok, 'PATCH', `/guilds/${g.id}/members/${mod.id}`, { roles: [rMod.id] });
  const mk = async (name, type) => (await api(dono.tok, 'POST', `/guilds/${g.id}/channels`, { name, type })).id;
  const geral = await mk('geral', 0), papo = await mk('papo', 0), sala = await mk('Sala VIP', 2);
  // sala que só a moderação vê (sem "Conectar" para o @everyone): o chat dela não pode aparecer para a bia
  await raw(dono.tok, 'PUT', `/channels/${sala}/perms`, { overwrites: [{ target: 'everyone', allow: 0, deny: 8 }] });

  console.log('Mais reagidas e acontecendo agora');
  const m1 = await say(caio, geral, 'Partida épica ontem <@' + bia.id + '>'), m2 = await say(dan, geral, 'Quem topa hoje?');
  const old = await say(caio, papo, 'mensagem velha'), spoil = await say(caio, papo, 'final do jogo'), vip = await say(dono, sala, 'segredo da sala');
  for (const u of [bia, dan, mod]) await react(u, geral, m1.id, '🔥');
  await react(bia, geral, m2.id, '👍');
  for (const u of [bia, dan, mod, caio]) { await react(u, papo, old.id, '😂'); await react(u, papo, spoil.id, '😮'); }
  if (vip.id) for (const u of [mod, dono]) await react(u, sala, vip.id, '🔥');
  await raw(caio.tok, 'PUT', `/channels/${papo}/messages/${spoil.id}/spoiler`, {}); // spoiler marcado pelo autor
  dbrun('UPDATE messages SET created_at=? WHERE id=?', Date.now() - 8 * 864e5, old.id); // de 8 dias atrás: fora da semana
  const hb = await api(bia.tok, 'GET', `/guilds/${g.id}/highlights`);
  ok(hb.top.length === 2 && hb.top[0].id === m1.id && hb.top[0].score === 3 && hb.top[1].id === m2.id, 'mais reagidas: m1 (3) e m2 (1), nessa ordem', hb.top.map(m => [m.content, m.score]));
  ok(!hb.top.some(m => [old.id, spoil.id, vip.id].includes(m.id)), 'fora: a de 8 dias, a com spoiler e a da sala que a bia não vê');
  const hd = await api(dono.tok, 'GET', `/guilds/${g.id}/highlights`);
  ok(!vip.id || hd.top.some(m => m.id === vip.id), 'o dono (que vê a sala) vê a mensagem da sala', hd.top.map(m => m.content));
  ok(hb.live.length === 1 && hb.live[0].channel_id === geral && hb.live[0].messages === 2 && hb.live[0].people === 2, 'acontecendo agora: #geral, 2 mensagens de 2 pessoas', hb.live);
  ok(!JSON.stringify(hb.live).includes(caio.id) && !JSON.stringify(hb.live).includes(dan.id), 'acontecendo agora não diz quem');
  // #155: quem a pessoa ignorou não conta (o #geral fica só com 1 mensagem do caio: abaixo do mínimo, some)
  await raw(bia.tok, 'PUT', '/me/settings', { patch: { ignored: { [dan.id]: 1 } } });
  ok((await api(bia.tok, 'GET', `/guilds/${g.id}/highlights`)).live.length === 0, 'a bia ignorou o dan: o #geral sai do "Acontecendo agora" dela');
  ok((await api(mod.tok, 'GET', `/guilds/${g.id}/highlights`)).live[0]?.messages === 2, 'para quem não ignorou, continua com 2 mensagens');
  await raw(bia.tok, 'PUT', '/me/settings', { removed: ['ignored'] });
  ok(hb.can_feature === false && (await api(mod.tok, 'GET', `/guilds/${g.id}/highlights`)).can_feature === true, 'só a moderação pode destacar');
  ok(await st(out.tok, 'GET', `/guilds/${g.id}/highlights`) === 403, 'quem não é membro: 403');

  console.log('Destaque da moderação');
  const hl = (u, cid, mid, hours) => st(u.tok, 'PUT', `/channels/${cid}/messages/${mid}/highlight`, { hours });
  ok(await hl(bia, geral, m2.id, 24) === 403, 'membro comum não destaca');
  ok(await hl(mod, geral, m2.id, 5) === 400, 'prazo fora de 24 h / 3 dias / 7 dias: recusado');
  ok(await hl(mod, geral, m2.id, 24) === 200, 'moderação destaca por 24 horas');
  { const f = (await api(bia.tok, 'GET', `/guilds/${g.id}/highlights`)).featured; ok(f.length === 1 && f[0].id === m2.id && Math.abs(f[0].until - Date.now() - 24 * 3600e3) < 120e3, 'a bia vê o destaque, até daqui a 24 h', f.map(x => [x.content, x.until])); }
  ok(await hl(mod, geral, m2.id, 168) === 200 && Math.abs((await api(bia.tok, 'GET', `/guilds/${g.id}/highlights`)).featured[0].until - Date.now() - 168 * 3600e3) < 120e3, 'destacar de novo troca o prazo (7 dias)');
  ok(dbq("SELECT COUNT(*) n FROM audit_log WHERE guild_id=? AND action='message_highlight'", g.id)[0]?.n === 2, 'fica no registro de auditoria');
  if (vip.id) {
    ok(await hl(dono, sala, vip.id, 72) === 200, 'dono destaca a mensagem da sala fechada');
    ok(!(await api(bia.tok, 'GET', `/guilds/${g.id}/highlights`)).featured.some(m => m.id === vip.id), 'a bia não vê o destaque da sala que ela não vê');
    await raw(dono.tok, 'DELETE', `/channels/${sala}/messages/${vip.id}/highlight`);
  }
  ok(await hl(mod, papo, spoil.id, 24) === 200, 'destaca a com spoiler');
  { const f = (await api(bia.tok, 'GET', `/guilds/${g.id}/highlights`)).featured.find(m => m.id === spoil.id); ok(f?.hidden === true && f.content === '', 'com spoiler: o cartão não traz o texto', f); }
  ok(await hl(mod, geral, m1.id, 72) === 200, 'terceiro destaque');
  ok(await hl(mod, papo, old.id, 24) === 409, 'quarto destaque ao mesmo tempo: 409 (tire um antes)');
  ok(await st(mod.tok, 'DELETE', `/channels/${papo}/messages/${spoil.id}/highlight`) === 200 && await st(mod.tok, 'DELETE', `/channels/${papo}/messages/${spoil.id}/highlight`) === 404, 'tirar o destaque (e de novo: 404)');
  ok(await st(bia.tok, 'DELETE', `/channels/${geral}/messages/${m1.id}/highlight`) === 403, 'membro comum não tira');
  dbrun('UPDATE highlights SET expires_at=? WHERE message_id=?', Date.now() - 1000, m1.id);
  ok(!(await api(bia.tok, 'GET', `/guilds/${g.id}/highlights`)).featured.some(m => m.id === m1.id), 'passou do prazo: sai sozinho');
  ok(await hl(mod, papo, old.id, 24) === 200, 'o que venceu libera a vaga');
  await raw(caio.tok, 'DELETE', `/channels/${papo}/messages/${old.id}`);
  ok(!(await api(bia.tok, 'GET', `/guilds/${g.id}/highlights`)).featured.some(m => m.id === old.id) && dbq('SELECT COUNT(*) n FROM highlights WHERE message_id=?', old.id)[0].n === 0, 'mensagem apagada: o destaque some junto');
  // servidor privado: sem cargo, nada (server/index.js PRIV_PATHS)
  const ev = await reg('eva'); await raw(dono.tok, 'POST', `/guilds/${g.id}/private`);
  { const code = (await api(dono.tok, 'POST', `/guilds/${g.id}/invites`, { new: true })).code; await api(ev.tok, 'POST', '/invites/' + code); }
  ok(await st(ev.tok, 'GET', `/guilds/${g.id}/highlights`) === 403, 'servidor privado, sem cargo: 403');
  ok((await api(bia.tok, 'GET', `/guilds/${g.id}/highlights`)).featured.length === 1, 'quem tem o Membro continua vendo');

  // ---------- tela ----------
  const page = async (u, w, hgt) => {
    const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: w, height: hgt });
    p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
    await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, u.tok);
    await p.goto(BASE + '/'); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 30000 });
    return p;
  };
  const overflowX = (p) => p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  const m3 = await say(caio, geral, 'Mais uma partida hoje à noite, quem vem? ' + 'muito texto '.repeat(30)); await react(bia, geral, m3.id, '🎉');
  for (const [w, hgt] of [[1280, 800], [360, 780]]) {
    console.log(`Tela ${w} px`);
    const p = await page(bia, w, hgt);
    await p.evaluate((id) => window.__lc.go(id, 'welcome'), g.id);
    await p.waitForFunction(() => document.querySelector('#onb-feat-h') && document.querySelector('#onb-top-h'), { timeout: 8000 }).catch(() => { });
    const s = await p.evaluate(() => ({ feat: document.querySelector('#onb-feat-h')?.closest('section')?.textContent || '', top: document.querySelectorAll('#onb-top-h ~ .onb-hls .onb-hl, .onb-hls .onb-hl').length, now: document.querySelector('#onb-call-h')?.closest('section')?.textContent || '' }));
    ok(/Em destaque/.test(s.feat) && /Quem topa hoje/.test(s.feat) && /até/.test(s.feat), `${w} px: "Em destaque" com a mensagem e o prazo`, s.feat.slice(0, 160));
    ok(s.top >= 3, `${w} px: "Mais reagidas da semana" com as mensagens`, s.top);
    ok(/Acontecendo agora/.test(s.now) && /geral/.test(s.now) && /pessoas/.test(s.now), `${w} px: "Acontecendo agora" com o #geral`, s.now.slice(0, 160));
    ok(!(await overflowX(p)), `${w} px: sem rolagem para o lado`);
    ok(await p.evaluate(() => [...document.querySelectorAll('.onb-hl')].every(e => e.getBoundingClientRect().right <= innerWidth + 1)), `${w} px: cartões dentro da tela`);
    await p.screenshot({ path: `.testshots/destaques-${w}.png` });
    // a moderação destaca outra: a página aberta mostra sem recarregar (HIGHLIGHTS_UPDATE)
    await raw(mod.tok, 'PUT', `/channels/${geral}/messages/${m3.id}/highlight`, { hours: 24 });
    const live = await p.waitForFunction(() => /Mais uma partida/.test(document.querySelector('#onb-feat-h')?.closest('section')?.textContent || ''), { timeout: 6000 }).then(() => true, () => false);
    ok(live, `${w} px: destaque novo aparece sem recarregar`);
    await raw(mod.tok, 'DELETE', `/channels/${geral}/messages/${m3.id}/highlight`);
    // #154: destaque na sala que a bia não vê: o aviso chega a ela sem o id dessa mensagem
    if (vip.id && w === 1280) {
      await p.evaluate(() => { window.__hlIds = []; document.addEventListener('rs-highlights', (e) => window.__hlIds.push(e.detail.ids)); });
      await raw(dono.tok, 'PUT', `/channels/${sala}/messages/${vip.id}/highlight`, { hours: 24 });
      const got = await p.waitForFunction(() => window.__hlIds.length > 0, { timeout: 6000 }).then(() => p.evaluate(() => window.__hlIds), () => null);
      ok(got && got.every(ids => !ids.includes(vip.id)) && got.some(ids => ids.includes(m2.id)), 'o aviso de destaque não leva à bia o id da mensagem da sala que ela não vê', got);
      await raw(dono.tok, 'DELETE', `/channels/${sala}/messages/${vip.id}/highlight`);
    }
    // tocar no cartão abre a mensagem no canal
    await p.evaluate((mid) => document.querySelector(`.onb-hl[data-k="hl:${mid}"]`)?.click(), m2.id);
    const opened = await p.waitForFunction((cid) => window.__lc.S.view.cid === cid, { timeout: 6000 }, geral).then(() => true, () => false);
    ok(opened, `${w} px: tocar no cartão abre o #geral`);
    await p.close();
  }
  // menu da mensagem: "Destacar na Boas-vindas" só para a moderação
  for (const [u, want] of [[mod, true], [bia, false]]) {
    const p = await page(u, 1280, 800);
    await p.evaluate((id, c) => window.__lc.go(id, c), g.id, geral); await p.waitForSelector(`[data-mid="${m2.id}"]`, { timeout: 8000 }).catch(() => { });
    await sleep(400);
    await p.evaluate((mid) => { const el = document.querySelector(`[data-mid="${mid}"]`), r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 60, clientY: r.top + 10 })); }, m2.id); await sleep(300);
    const items = await p.evaluate(() => [...document.querySelectorAll('.menu .it')].map(x => x.textContent.trim()));
    ok(items.some(t => /Destaque na Boas-vindas|Destacar na Boas-vindas/.test(t)) === want, `menu da mensagem: ${want ? 'a moderação tem' : 'membro comum não tem'} o destaque`, items.slice(0, 20));
    if (want) {
      await p.evaluate(() => { const it = [...document.querySelectorAll('.menu .it')].find(x => /Boas-vindas/.test(x.textContent)); it.dispatchEvent(new MouseEvent('mouseenter')); it.click(); }); await sleep(300);
      const sub = await p.evaluate(() => [...document.querySelectorAll('.menu .it')].map(x => x.textContent.trim()));
      ok(sub.some(t => /24 horas/.test(t)) && sub.some(t => /3 dias/.test(t)) && sub.some(t => /7 dias/.test(t)) && sub.some(t => /Tirar o destaque/.test(t)), 'submenu: 24 horas, 3 dias, 7 dias e Tirar o destaque (m2 já está em destaque)', sub);
    }
    await p.close();
  }
} finally {
  await browser.close();
}
console.log(fails ? `\n${fails} FALHA(S)` : '\ndestaques-test: tudo ok');
process.exit(fails ? 1 : 0);
