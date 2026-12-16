// Jogos que a pessoa costuma jogar (aba Atividade do perfil completo): GET /users/:id/played pelo resumo diário
// (activity_daily), ordem por tempo pesado pela distância, regra do histórico (amigo vê, estranho não), o tempo aberto de uma
// partida de verdade (ACTIVITY_LOCAL), a aba no perfil, sem Conquistas e Rivalidades, e o modo claro/escuro do perfil.
// Uso: BROWSER=... node scripts/perfil-jogos-test.mjs
import puppeteer from 'puppeteer-core';
import { DatabaseSync } from 'node:sqlite';
import { ownServer } from './test-server.mjs';
import { gameKey } from '../server/gamekey.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const getComputedStyleOk = (v) => /rgba?\(/.test(String(v || ''));
const BASE = await ownServer('perfiljogos', 3398, 41398, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ _status: r.status, ...(await r.json().catch(() => ({}))) }));
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
const ana = await reg('ana'), bia = await reg('bia'), carla = await reg('carla');
await call(ana.tok, 'POST', '/relationships', { username: 'bia' }); await call(bia.tok, 'PUT', `/relationships/${ana.id}`, {});
const day = (back) => new Date(Date.now() - back * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const db = new DatabaseSync('./.testdata-perfiljogos/resenha.db');
const ins = db.prepare('INSERT INTO activity_daily(day,user_id,platform,game_id,title,secs_call,sessions,secs_open) VALUES(?,?,?,?,?,?,?,?)');
ins.run(day(3), ana.id, 'pc', 'deadlock', 'Deadlock', 0, 2, 7200); // 2 h há 3 dias
ins.run(day(300), ana.id, 'pc', 'velho', 'Jogo Velho', 36000, 20, 0); // 10 h em call, há 300 dias (antes do secs_open)
ins.run(day(0), ana.id, 'pc', 'novo', 'Jogo Novo', 0, 1, 1800); // 30 min hoje
// o mesmo Deadlock por outros processos: o launcher aberto junto no mesmo dia (não soma de novo) e o executável noutro dia
ins.run(day(3), ana.id, 'pc', 'deadlocklauncher', 'Deadlock Launcher', 0, 1, 7000);
ins.run(day(5), ana.id, 'pc', 'deadlock-win64-shipping', 'Deadlock™', 0, 1, 600);
db.close();

const seen = await call(bia.tok, 'GET', `/users/${ana.id}/played`);
ok(seen.games?.map(g => g.game.title).join(',') === 'Deadlock,Jogo Velho,Jogo Novo', 'amiga vê os jogos: mais jogados e mais recentes primeiro', seen.games?.map(g => [g.game.title, g.secs, g.last]));
const noDup = (games) => { const k = (games || []).map(g => gameKey(g.game.title, g.game.id)); return k.length > 0 && new Set(k).size === k.length; };
ok(noDup(seen.games) && seen.games.length === 3, 'a lista não repete jogo (Deadlock em 3 processos vira 1)', seen.games?.map(g => g.game.title));
ok(seen.games?.[0].secs === 7800 && seen.games?.[1].secs === 36000 && seen.games?.[0].last === day(3), 'tempo do grupo: maior trecho no mesmo dia + os outros dias; no histórico antigo, o tempo em call; último dia');
ok((await call(carla.tok, 'GET', `/users/${ana.id}/played`)).games?.length === 0, 'quem não é amigo nem divide servidor não vê nada');
ok((await call(ana.tok, 'GET', `/users/${ana.id}/played`)).games?.length === 3, 'a própria pessoa vê os seus');
ok((await call(bia.tok, 'GET', '/users/naoexiste/played'))._status === 404, 'usuário que não existe: 404');

// partida de verdade pelo app do PC: abre, fica 4 s, fecha; o tempo aberto entra no resumo
const ws = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + ana.tok);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.send(JSON.stringify({ t: 'ACTIVITY_LOCAL', d: { game: { id: 'aovivo', title: 'Jogo ao Vivo' } } })); await sleep(4000);
ws.send(JSON.stringify({ t: 'ACTIVITY_LOCAL', d: { game: null } })); await sleep(1500); ws.close();
const live = (await call(bia.tok, 'GET', `/users/${ana.id}/played`)).games?.find(g => g.game.id === 'aovivo');
ok(live && live.secs >= 3 && live.last === day(0) && live.sessions === 1, 'partida do PC entra com o tempo aberto', live);
// o mesmo jogo por outro processo e com "™": grava no id que ela já tem (na origem)
const ws2 = new WebSocket(BASE.replace('http', 'ws') + '/gateway?token=' + ana.tok); await new Promise((res, rej) => { ws2.onopen = res; ws2.onerror = rej; });
ws2.send(JSON.stringify({ t: 'ACTIVITY_LOCAL', d: { game: { id: 'aovivo-win64-shipping', title: 'Jogo ao Vivo™' } } })); await sleep(4000);
ws2.send(JSON.stringify({ t: 'ACTIVITY_LOCAL', d: { game: null } })); await sleep(1500); ws2.close();
const after = (await call(bia.tok, 'GET', `/users/${ana.id}/played`)).games, db2 = new DatabaseSync('./.testdata-perfiljogos/resenha.db', { readOnly: true });
const ids = db2.prepare('SELECT game_id, sessions FROM activity_daily WHERE user_id=? AND game_id LIKE ?').all(ana.id, 'aovivo%'); db2.close();
ok(noDup(after) && ids.length === 1 && ids[0].game_id === 'aovivo' && ids[0].sessions === 2, 'outro processo do mesmo jogo cai na mesma linha do banco', ids);

// a aba no perfil completo
const browser = await puppeteer.launch({ executablePath: process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: 'new', args: ['--no-sandbox'] });
try {
  const p = await (await browser.createBrowserContext()).newPage(); p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
  await p.setViewport({ width: 1280, height: 900 });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, bia.tok); await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap');
  await p.evaluate(async (uid) => (await window.__lc.import('usermenu.js')).openUserProfile(uid), ana.id);
  await p.waitForSelector('.upmodal .uprot-list li', { timeout: 8000 }).catch(() => null);
  const r = await p.evaluate(() => ({ tabs: [...document.querySelectorAll('.upmodal .uptabs button')].map(b => b.textContent), h3: document.querySelector('.uprot-head h3')?.textContent,
    menu: document.querySelector('.uprot-menu')?.getAttribute('aria-label'), rows: [...document.querySelectorAll('.uprot-list > li')].map(x => [x.querySelector('.uprot-name')?.textContent, x.querySelector('.uprot-cover')?.title, x.querySelector('.uprot-cover')?.getAttribute('role'), !!x.querySelector('.uprot-cover img, .uprot-ph')]),
    lines: document.querySelectorAll('.uprot small:not(.uprot-credit), .uprot .uprow').length }));
  ok(!r.tabs.some(t => /Conquistas|Rivalidades/.test(t)) && r.tabs[0] === 'Atividade', 'perfil sem Conquistas e Rivalidades', r.tabs);
  ok(r.h3 === 'Jogos em rotação' && r.menu === 'Ações do bloco' && r.rows.length === 4 && r.rows[0][0] === 'Deadlock' && r.rows.every(x => x[2] === 'button' && x[3]), 'aba Atividade: "Jogos em rotação" com "..." e capas clicáveis', r.rows);
  ok(r.rows[0][1] === 'Deadlock — 2,2 h jogadas · última vez há 3 dias' && r.lines === 0, 'tempo e última vez só na dica (fora da grade)', r.rows[0][1]);
  await p.click('.uprot-menu'); await sleep(300);
  const items = await p.evaluate(() => [...document.querySelectorAll('.menu .it')].map(x => x.textContent));
  ok(items.length === 4 && /Deadlock.*2,2 h jogadas · última vez há 3 dias/.test(items[0]), 'o "..." lista os jogos com tempo e última vez', items);
  await p.keyboard.press('Escape'); await sleep(200);
  // modo do perfil: sem tema segue o app (escuro/claro); com tema, as cores da pessoa
  const mode = async (light) => { await p.keyboard.press('Escape'); await sleep(300); await p.evaluate((l) => l ? document.documentElement.setAttribute('data-theme', 'light') : document.documentElement.removeAttribute('data-theme'), light);
    await p.evaluate(async (uid) => (await window.__lc.import('usermenu.js')).openUserProfile(uid), ana.id); await p.waitForSelector('.upmodal'); return p.evaluate(() => [...document.querySelectorAll('.upmodal')].map(x => x.className).join(' | ')); };
  ok(/\btdark\b/.test(r.cls = await mode(false)) && !/pcard/.test(r.cls), 'sem tema, app escuro: modo escuro', r.cls);
  ok(/\btlight\b/.test(r.cls = await mode(true)) && getComputedStyleOk(await p.evaluate(() => getComputedStyle(document.querySelector('.upmodal')).getPropertyValue('--up-tile'))), 'sem tema, app claro: modo claro com as variáveis do perfil', r.cls);
  await call(ana.tok, 'PATCH', '/me', { theme_primary: '#f5e6ff', theme_accent: '#ffe9c7' }); await sleep(10500); // o cliente guarda GET /users/:id por 10 s (state.js)
  ok(/pcard themed tlight/.test(r.cls = await mode(false)), 'tema de cores claras: modo claro mesmo com o app escuro', r.cls);
} finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nPERFIL JOGOS OK'); process.exit(fails ? 1 : 0);
