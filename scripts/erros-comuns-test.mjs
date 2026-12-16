// Erros mais vistos pelas pessoas (polimento, etapa 3, item 5; telemetria error_shown e js_error de 14 dias):
// - sem rede, o aviso diz "Sem conexão com o servidor…" em vez de "Failed to fetch" (api() e qualquer aviso com a
//   mensagem crua do navegador, inclusive "Permission denied");
// - microfone negado ao entrar na sala: diz o porquê e o que fazer (micErrText), não "Permission denied";
// - soundboard em espera: um aviso a cada 4 s, não um por clique;
// - voz: microfone novo voltando para a malha não quebra com quem não tem conexão própria (p2pAdd sem pc);
// - o aviso "ResizeObserver loop" do navegador não conta como erro.
// Uso: node scripts/erros-comuns-test.mjs
import puppeteer from 'puppeteer-core';
import { ownServer } from './test-server.mjs';
const EXE = process.env.BROWSER || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASE = await ownServer('erroscomuns', 3558, 41858, { DISCOVER_OFF: '1', RTC: '0' });
const r = await (await fetch(BASE + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'erros', password: 'Teste.senha-123' }) })).json();
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const p = await browser.newPage(); await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, r.token);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap', { timeout: 60000 });
  // sem rede: a mensagem do api() e a de um aviso com o texto cru
  const cdp = await p.createCDPSession(); await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const net = await p.evaluate(async () => { const st = await window.__lc.import('state.js'); try { await st.api('PATCH', '/me', {}); return 'sem erro'; } catch (e) { return e.message; } });
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  ok(/^Sem conexão com o servidor/.test(net), 'sem rede: aviso em português e com o que fazer', net);
  const raw = await p.evaluate(async () => { const st = await window.__lc.import('state.js'); const out = []; for (const m of ['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Permission denied']) { st.toast(m, true); out.push(document.querySelector('#toast')?.textContent); } return out; });
  ok(/^Sem conexão/.test(raw[0]) && /^Sem conexão/.test(raw[1]) && /permissão/.test(raw[2]), 'aviso com a mensagem crua do navegador sai traduzido', raw);
  // microfone negado
  const mic = await p.evaluate(async () => { const v = await window.__lc.import('voice.js'); const e = (name, message) => Object.assign(new Error(message), { name });
    return [v.micErrText(e('NotAllowedError', 'Permission denied')), v.micErrText(e('NotAllowedError', 'Permission dismissed')), v.micErrText(e('NotFoundError', 'Requested device not found'))]; });
  ok(/bloqueado/.test(mic[0]) && /só ouvindo/.test(mic[0]) && /fechou o pedido/.test(mic[1]) && /Nenhum microfone/.test(mic[2]) && !mic.some(m => /Permission|Requested/.test(m)), 'microfone negado: diz o porquê e o que fazer', mic);
  // soundboard em espera: cliques seguidos, um aviso só
  const sb = await p.evaluate(async () => { const st = await window.__lc.import('state.js'), sbm = await window.__lc.import('soundboard.js'); let n = 0; const hook = (m) => { if (/Soundboard em espera|Calma aí/.test(String(m))) n++; }; st.toastHooks.push(hook);
    sbm.sbLimited({ secs: 10, strikes: 1 }); const voice = { active: true, send() { } };
    for (let i = 0; i < 8; i++) sbm.trigger({ id: 'x', url: '/x.mp3', name: 'x' }, voice);
    st.toastHooks.splice(st.toastHooks.indexOf(hook), 1); return n; });
  ok(sb === 1, 'soundboard em espera: um aviso para 8 cliques seguidos (o do limite)', sb);
  // voz: p2pAdd sem conexão própria
  const p2p = await p.evaluate(async () => { const v = await window.__lc.import('voice.js'); try { return v.Voice.prototype.p2pAdd.call({ e2ee: null, e2eeAttach: (t) => t }, undefined, null, null); } catch (e) { return 'quebrou: ' + e.message; } });
  ok(p2p === null, 'microfone voltando para a malha: quem não tem conexão própria é pulado', p2p);
  // "ResizeObserver loop" não vira js_error
  const ro = await p.evaluate(async () => { const ux = await window.__lc.import('ux.js'); const errs = () => ux.uxPending().filter(x => x.e === 'js_error').map(x => x.d);
    window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.', filename: location.href }));
    const afterRo = errs().filter(d => /ResizeObserver/.test(d)).length;
    window.dispatchEvent(new ErrorEvent('error', { message: 'Erro de teste do item cinco', filename: location.href, error: new Error('x') }));
    return { ro: afterRo, controle: errs().filter(d => /Erro de teste/.test(d)).length }; });
  ok(ro.ro === 0 && ro.controle === 1, 'o aviso "ResizeObserver loop" do navegador não conta como erro (um erro de verdade conta)', ro);
} catch (e) { ok(false, 'erro: ' + e.message); }
finally { await browser.close(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo');
process.exit(fails ? 1 : 0);
