// Fumaça das telas principais (~40 s, navegador sem janela): entra no app com dados de exemplo e abre cada tela principal
// (início, conversa direta, canal de texto, sala de voz sem entrar, fórum, arquivos, eventos, clipes, wishlist, jogos,
// descobrir, conquistas, radar), as configurações da conta e do servidor, no computador (tema escuro) e no celular (tema
// claro). Em cada tela confere: abriu com conteúdo, nenhum erro de JS, nenhuma resposta 5xx da API e a página não rola
// para o lado. Roda no `npm run test:fast` (nome termina em smoke-test), antes de cada publicação.
// Uso: node scripts/telas-smoke-test.mjs   (BROWSER=<caminho do Chrome>)
// tempo-ci: 60
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('telas', 3463, 41463);
const api = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (name) => { const r = await api('', 'POST', '/register', { username: name, password: 'Teste.senha-123' }); const me = await api(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id }; };

// dados de exemplo: Alice (dona) e Bruno (amigo e membro), canal com mensagens, fórum com post, sala de voz, conversa direta
const a = await reg('alice'), b = await reg('bruno');
await api(a.tok, 'POST', '/relationships', { username: 'bruno' }); await api(b.tok, 'PUT', `/relationships/${a.id}`, {});
const g = await api(a.tok, 'POST', '/guilds', { name: 'Servidor de exemplo' });
await api(b.tok, 'POST', '/invites/' + (await api(a.tok, 'POST', `/guilds/${g.id}/invites`, {})).code);
const chans = (await api(a.tok, 'GET', `/guilds/${g.id}/channels`)).channels;
const text = chans.find(c => c.type === 0), voice = chans.find(c => c.type === 2);
const forum = await api(a.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'forum', type: 15 });
await api(a.tok, 'POST', `/forums/${forum.id}/posts`, { title: 'Qual jogo hoje?', content: 'Bora decidir o jogo da noite.' });
for (const m of ['oi, tudo bem?', '**negrito** e `código`', `<@${b.id}> chega aí`]) await api(a.tok, 'POST', `/channels/${text.id}/messages`, { content: m });
await api(b.tok, 'POST', `/channels/${text.id}/messages`, { content: 'bora jogar mais tarde' });
const dm = await api(a.tok, 'POST', '/dms', { user_id: b.id });
await api(a.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'oi, Bruno' });

const ROUTES = [['Início (amigos)', '#/@me'], ['Conversa direta', `#/@me/${dm.id}`], ['Canal de texto', `#/${g.id}/${text.id}`], ['Sala de voz', `#/${g.id}/${voice.id}`],
  ['Fórum', `#/${g.id}/${forum.id}`], ['Arquivos', `#/${g.id}/files`], ['Eventos', `#/${g.id}/events`], ['Clipes', `#/${g.id}/clips`], ['Wishlist', `#/${g.id}/wishlist`],
  ['Jogos', '#/@me/lfg'], ['Descobrir', '#/@me/discover'], ['Conquistas', '#/@me/trophies'], ['Radar', '#/@me/radar']];
const USER = ['account', 'profile', 'privacy', 'connections', 'appearance', 'accessibility', 'voice', 'stream', 'clips', 'sounds', 'notifications', 'storage', 'keys', 'advanced'];
const SERVER = ['overview', 'channels', 'roles', 'emojis', 'members', 'automod', 'audit', 'invites', 'onboarding'];

const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--mute-audio'] });
async function sweep(label, viewport, theme, withSettings) {
  const p = await browser.newPage(); await p.setViewport(viewport);
  let errs = [], bad = [];
  p.on('pageerror', e => errs.push(e.message.slice(0, 160)));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text().slice(0, 160)); });
  // 502: o serviço de fora (torneios, Steam) não respondeu; o servidor avisa e a tela segue. Só conta erro do próprio servidor
  p.on('response', r => { if (r.url().includes('/api/') && r.status() >= 500 && r.status() !== 502) bad.push(r.status() + ' ' + r.request().method() + ' ' + r.url().replace(BASE + '/api', '').replace(/\d{6,}/g, ':id').slice(0, 70)); });
  await p.evaluateOnNewDocument((t, theme) => { localStorage.lc_token = t; localStorage.lc_prefs = JSON.stringify({ ...JSON.parse(localStorage.lc_prefs || '{}'), theme }); }, a.tok, theme);
  await p.goto(BASE + '/#/@me'); await p.waitForFunction(() => window.__lc?.S?.synced && !document.querySelector('#app.hidden'), { timeout: 60000 }); await sleep(800);
  const screens = [...ROUTES.map(([n, r]) => ({ n, r })), ...(withSettings ? [...USER.map(k => ({ n: 'Config: ' + k, u: k })), ...SERVER.map(k => ({ n: 'Servidor: ' + k, s: k }))] : [])];
  const falhas = [];
  for (const s of screens) {
    errs = []; bad = [];
    try {
      if (s.r) await p.evaluate((r) => { location.hash = r; }, s.r);
      else await p.evaluate(async (u, sv, gid) => { if (u) return window.__lc.openSettings(u); (await window.__lc.import('settings.js')).openSettings('server', { gid, page: sv, go: window.__lc.go, voice: window.__lc.voice }); }, s.u, s.s, g.id);
      await sleep(s.r ? 600 : 350);
      const st = await p.evaluate((isRoute) => {
        const box = isRoute ? document.querySelector('#main') : document.querySelector('#settings .pane');
        const txt = (box?.innerText || '').trim().length, kids = box?.querySelectorAll('*').length || 0;
        return { conteudo: txt > 10 && kids > 5, rolagem_lateral: document.scrollingElement.scrollWidth > innerWidth + 1 };
      }, !!s.r);
      if (!st.conteudo || st.rolagem_lateral || errs.length || bad.length) falhas.push({ tela: s.n, vazia: !st.conteudo || undefined, rolagem_lateral: st.rolagem_lateral || undefined, erros: errs.length ? [...new Set(errs)] : undefined, api: bad.length ? [...new Set(bad)] : undefined });
      if (!s.r) await p.evaluate(() => { const x = document.getElementById('settings'); if (x?._close) x._close(); else x?.remove(); });
    } catch (e) { falhas.push({ tela: s.n, falha: e.message.slice(0, 160) }); }
  }
  ok(!falhas.length, `${label}: ${screens.length} telas abrem com conteúdo, sem erro de JS, sem 5xx e sem rolagem lateral`, falhas);
  await p.close();
}
try {
  await sweep('computador, tema escuro', { width: 1366, height: 768 }, 'dark', true);
  await sweep('celular, tema claro', { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, 'light', false);
} catch (e) { ok(false, 'exceção', e.message); }
finally { await browser.close(); }
console.log(fails ? `\n${fails} FALHA(S)` : '\nTELAS PRINCIPAIS OK'); process.exit(fails ? 1 : 0);
