// Ícones em três arquivos (public/icones.js, iconesapp.js, iconesmais.js): cada tela baixa só os que desenha.
// 1) todo icon('nome') do código existe em um só dos três; 2) a tela de entrar não baixa os do app; 3) a 1ª tela do app
// (amigos, canal, conversa, sala; computador e celular) não precisa dos grandes: com o arquivo deles preso na rede,
// nenhum ícone fica em branco; o menu da conversa espera os desenhos dele e abre já completo; 4) ícone pedido antes de o arquivo chegar (e a cópia dele) é desenhado quando ele chega.
// Uso: node scripts/icones-test.mjs (BROWSER=<caminho do Chrome>)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x).slice(0, 600) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---- 1) nomes
const { I } = await import('../public/icones.js'); const base = Object.keys(I); await import('../public/iconesapp.js');
const app = Object.keys(I).slice(base.length), mais = Object.keys((await import('../public/iconesmais.js')).default), all = new Set([...base, ...app, ...mais]);
ok(all.size === base.length + app.length + mais.length, 'nenhum ícone repetido entre os arquivos');
const used = new Set(); for (const f of fs.readdirSync('public')) if (f.endsWith('.js') && !/^icones/.test(f)) for (const m of fs.readFileSync('public/' + f, 'utf8').matchAll(/[^\w.]icon\('([a-zA-Z0-9]+)'/g)) used.add(m[1]);
ok([...used].every(n => all.has(n)), 'todo ícone pedido no código existe', [...used].filter(n => !all.has(n)));
const MARK = JSON.stringify((await import('../public/iconesmais.js')).default.clipsparkle).match(/M[^"']{30}/)[0], MARKAPP = JSON.stringify(I.clip).match(/M[^"']{30}/)[0];

const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  // ---- 2) tela de entrar, com os pacotes (como em produção)
  {
    const B = await ownServer('icones-entrar', 3471, 41471), p = await browser.newPage(); let js = 0, hit = [];
    p.on('response', async (r) => { if (!/\.js/.test(r.url())) return; const t = await r.text().catch(() => ''); js += t.length; if (t.includes(MARK) || t.includes(MARKAPP)) hit.push(r.url()); });
    await p.goto(B + '/', { waitUntil: 'networkidle0' }); await sleep(2500);
    ok(!hit.length, 'tela de entrar: não baixa os ícones do app', hit);
    ok(await p.evaluate(() => document.querySelectorAll('svg.icon').length > 0 && !document.querySelector('svg[data-ic]')), 'tela de entrar: nenhum ícone em branco');
    console.log(`       (JS da tela de entrar: ${Math.round(js / 1024)} KB descomprimidos)`); await p.close();
  }
  // ---- 3) primeiras telas do app, com o arquivo dos grandes preso
  const B = await ownServer('icones', 3472, 41472, { STATIC_BUNDLE: '0' });
  const api = (tok, m, p, b) => fetch(B + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
  const reg = async (name) => { const r = await api('', 'POST', '/register', { username: name, password: 'Teste.senha-123' }); const me = await api(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };
  const a = await reg('alice'), b = await reg('bruno');
  await api(a.tok, 'POST', '/relationships', { username: 'bruno' }); await api(b.tok, 'PUT', `/relationships/${a.id}`, {});
  const g = await api(a.tok, 'POST', '/guilds', { name: 'Servidor' });
  const ch = (await api(a.tok, 'GET', `/guilds/${g.id}/channels`)).channels, text = ch.find(c => c.type === 0), voice = ch.find(c => c.type === 2);
  await api(a.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'forum', type: 15 });
  const dm = await api(a.tok, 'POST', '/dms', { user_id: b.id });
  for (const c of [text.id, dm.id]) for (const m of ['oi', '**n** https://example.com/x']) { await api(a.tok, 'POST', `/channels/${c}/messages`, { content: m }); await sleep(250); }
  let last = null, free = [];
  for (const [vn, vp] of [['computador', { width: 1366, height: 768 }], ['celular', { width: 390, height: 844, isMobile: true, hasTouch: true }]])
    for (const [n, h] of [['amigos', '#/@me'], ['canal de texto', `#/${g.id}/${text.id}`], ['conversa direta', `#/@me/${dm.id}`], ['sala de voz', `#/${g.id}/${voice.id}`]]) {
      const p = await browser.newPage(); await p.setViewport(vp); p.on('pageerror', e => { console.log('  PAGEERROR', e.message); fails++; });
      await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, a.tok);
      let held = false; await p.setBypassServiceWorker(true); /* a cópia guardada pelo app responderia sem passar pela rede, e nada ficava preso */ await p.setRequestInterception(true); p.on('request', (r) => { if (/iconesmais\.js/.test(r.url())) { held = true; free.push(() => r.continue()); } else r.continue(); });
      await p.goto(B + '/' + h); await p.waitForFunction(() => window.__lc?.S?.synced, { timeout: 60000 }); await sleep(900);
      const miss = await p.evaluate(() => [...document.querySelectorAll('svg[data-ic]')].map(x => x.dataset.ic));
      ok(!miss.length && await p.evaluate(() => document.querySelectorAll('svg.icon').length > 5), `${n} (${vn}): nenhum ícone em branco com os grandes ainda na rede`, miss);
      if (n === 'conversa direta' && vn === 'computador') {
        const abre = () => p.evaluate(() => { const r = document.querySelector('#side-list .dmrow'), b = r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: b.left + 60, clientY: b.top + 10 })); });
        await p.evaluate(() => { window.__m = []; new MutationObserver(() => { const m = document.querySelector('.menu'); if (m && !window.__m.length) window.__m = [...m.querySelectorAll('.it')].map(i => i.querySelectorAll('.mic svg path').length); }).observe(document.body, { childList: true, subtree: true }); });
        await abre(); await sleep(300); const cedo = await p.evaluate(() => !!document.querySelector('.menu'));
        for (let i = 0; i < 50 && !held; i++) await sleep(50); free.forEach(f => f()); await p.waitForSelector('.menu', { timeout: 3000 }).catch(() => { });
        const m = await p.evaluate(() => window.__m); ok(!cedo && m.length > 5 && m.every(x => x > 0), 'menu da conversa com os desenhos ainda na rede: espera e abre com todos, sem piscar', { cedo, m });
      }
      if (last) await last.close(); last = p; if (vn !== 'celular' || n !== 'sala de voz') free = [];
      else {
        // ---- 4) pedido antes da hora
        const before = await p.evaluate(async () => { const { icon } = await window.__lc.import('util.js'); const s = icon('cliptrash', 20), c = s.cloneNode(true); s.id = 'ic-a'; c.id = 'ic-b'; document.body.append(s, c); window.__det = icon('serverleave'); return [s, c].map(x => [x.dataset.ic, x.childNodes.length, x.style.width]); });
        ok(before.every(x => x[0] === 'cliptrash' && x[1] === 0 && x[2] === '20px'), 'pedido antes de o arquivo chegar: sai em branco, no tamanho certo', before);
        for (let i = 0; i < 50 && !held; i++) await sleep(100); free.forEach(f => f()); await p.waitForFunction(() => !document.querySelector('svg[data-ic]'), { timeout: 8000 }).catch(() => { });
        const after = await p.evaluate(() => ['ic-a', 'ic-b'].map(i => document.getElementById(i)).concat(window.__det).map(x => [x.dataset.ic || null, x.querySelectorAll('path').length]));
        ok(after.every(x => x[0] === null && x[1] > 0), 'o arquivo chegou: o ícone, a cópia e o que estava fora da página são desenhados', after);
      }
    }
} catch (e) { console.log('  EXCEÇÃO', e.message); fails++; }
finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nÍCONES SOB DEMANDA OK'); process.exit(fails ? 1 : 0);
