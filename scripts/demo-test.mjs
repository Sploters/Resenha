// Modo demonstração (/demo) e Configurações → Desempenho (Edge headless, servidor local com a interface empacotada como
// na produção). Confere: abre sem conta com servidores, pessoas e conversas de mentira; mandar mensagem aparece só na
// tela; chamada de voz avisa; nada vai para o servidor (sem WebSocket, sem pedido à API); e a conta de verdade aberta no
// mesmo navegador fica intacta. Uso: node scripts/demo-test.mjs   (SHOT=arquivo.png salva uma imagem)
import { rmRetry } from './rmretry.mjs';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';
const PORT = 3791, BASE = `http://localhost:${PORT}`, DATA = '.testdata-demo-test';
const EXE = process.env.BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
rmRetry(DATA);
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DATA }, stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const page = await browser.newPage(); await page.setViewport({ width: 1400, height: 900 });
  const errors = [], net = []; page.on('pageerror', e => errors.push(e.message));
  // a conta "de verdade" deste navegador
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { localStorage.setItem('lc_token', 'CONTA-REAL'); localStorage.setItem('lc_prefs', '{"real":1}'); });
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/') || u.pathname.startsWith('/gateway')) net.push(r.method() + ' ' + u.pathname); });
  await page.goto(BASE + '/demo', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#rail .rail-wrap', { timeout: 20000 }); await sleep(1500);
  ok(await page.evaluate(() => !!document.querySelector('#demo-badge') && /Modo demonstração/i.test(document.querySelector('#demo-badge').textContent)), 'abre sem conta, com o selo "Modo demonstração"');
  const st = await page.evaluate(() => ({ guilds: [...window.__lc.S.guilds.values()].map(g => g.name), friends: [...window.__lc.S.rels.values()].filter(r => r.type === 1).length, acts: window.__lc.S.activities.size, voice: window.__lc.S.voice.size }));
  ok(st.guilds.includes('Resenha da Firma') && st.guilds.includes('Noite do CS'), 'servidores de mentira', st.guilds);
  ok(st.friends >= 5 && st.acts >= 2 && st.voice >= 3, 'amigos, jogos e gente em chamada', st);
  const g = await page.evaluate(() => { const g = [...window.__lc.S.guilds.values()].find(x => x.name === 'Resenha da Firma'); return { gid: g.id, cid: g.channels.find(c => c.type === 0 && c.name === 'geral').id }; });
  await page.evaluate((g) => window.__lc.go(g.gid, g.cid), g); await sleep(1200);
  ok(await page.evaluate(() => /quem perder paga a pizza/.test(document.querySelector('#messages')?.textContent || document.body.innerText)), 'conversa do canal aparece');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  // entradas seguidas viram uma linha só (public/joins.js): os 6 amigos que entraram no canal geral
  const jg = () => page.evaluate(() => [...document.querySelectorAll('#msgs .msg.system')].map(e => ({ alto: e.offsetHeight, resumo: e.querySelector('.jg-names')?.textContent.trim() || null, avs: e.querySelectorAll('.jg-avs .avatar').length, txt: e.textContent, ondas: [...e.querySelectorAll('.wave')].filter(b => b.offsetParent).length })));
  let j = await jg();
  ok(j.length === 6 && j.filter(x => x.alto > 0).length === 1 && /^\S.*, .* e mais 4 entraram$/.test(j[0].resumo || '') && j[0].avs === 3, 'entradas seguidas: uma linha com 3 avatares e "Fulano, Beltrano e mais 4 entraram"', j);
  ok(j.reduce((n, x) => n + x.ondas, 0) === 1, 'e um "Dar boas-vindas" só', j);
  await page.click('#msgs .jg-names'); await sleep(200); j = await jg();
  ok(j.every(x => x.alto > 0) && j.reduce((n, x) => n + x.ondas, 0) === 1 && await page.$eval('#msgs .jg-names', b => b.getAttribute('aria-expanded') === 'true'), 'clicar nos nomes abre a lista de quem entrou', j);
  await page.click('#msgs .jg-names'); await sleep(200); ok((await jg()).filter(x => x.alto > 0).length === 1, 'clicar de novo fecha');
  // uma entrada sozinha fica como era; a segunda, seguida, junta na hora; "platinou…" não entra na conta
  const entra = (content, i) => page.evaluate(async ({ cid, content, i }) => { const S = window.__lc.S, quem = [...S.rels.values()].filter(r => r.type === 1)[i].user.id, { appendMessage } = await window.__lc.import('chat.js');
    const m = { id: String(BigInt(S.messages.get(cid).at(-1).id) + 1n), channel_id: cid, author_id: quem, content, created_at: Date.now(), type: 1, attachments: [], reactions: [] }; S.messages.get(cid).push(m); appendMessage(m); }, { cid: g.cid, content, i });
  await entra('entrou no servidor.', 0); j = (await jg()).slice(6);
  ok(j.length === 1 && j[0].alto > 0 && !j[0].resumo && /entrou no servidor\./.test(j[0].txt) && j[0].ondas === 1, 'uma entrada sozinha fica como era', j);
  await entra('entrou no servidor.', 1); await entra('platinou Blocos.', 2); j = (await jg()).slice(6);
  ok(j.length === 3 && / e .* entraram$/.test(j[0].resumo || '') && j[1].alto === 0 && j[2].alto > 0 && !j[2].resumo, 'a seguinte junta na hora; outro aviso do sistema fica de fora', j);
  // mandar mensagem: aparece só nesta tela
  await page.evaluate(() => { const t = document.querySelector('#composer textarea, #msg-input, .composer textarea, [contenteditable="true"]'); t.focus(); });
  await page.keyboard.type('mensagem da demonstração'); await page.keyboard.press('Enter'); await sleep(800);
  ok(await page.evaluate(() => (document.body.innerText.match(/mensagem da demonstração/g) || []).length === 1), 'mensagem mandada aparece uma vez');
  // um azul só (pop.css): entrar na voz e os botões azuis do tema padrão; a cor que a pessoa escolheu manda
  const cor = (sel) => page.evaluate((s) => { const b = [...document.querySelectorAll(s)].find(x => x.offsetParent); return b && getComputedStyle(b).backgroundColor; }, sel), POP = 'rgb(61, 91, 255)';
  await page.evaluate(() => { location.hash = '#/@me'; }); await page.waitForSelector('#home .f-join', { timeout: 8000 }); await page.waitForSelector('#active-now .btn.join', { timeout: 8000 }); await sleep(500);
  const azul = { amigos: await cor('#home .f-join'), ativo: await cor('#active-now .btn.join'), comum: await cor('#active-now .btn:not(.join, .joingame, .link, .green, .grey)') };
  ok(Object.values(azul).every(c => c === POP), '"Entrar" na lista de amigos e no Ativo agora, "Assistir" e "Ver as salas" no azul da Pop', azul);
  const tema = (p) => page.evaluate(async (p) => { const { S } = window.__lc, { applyTheme } = await window.__lc.import('state.js'); Object.assign(S.prefs, p); applyTheme(); await new Promise(r => setTimeout(r, 300)); }, p);
  await tema({ accent: '#3ba55d' }); const c1 = await cor('#active-now .btn:not(.join, .joingame, .link, .green, .grey)');
  await tema({ accent: '', theme: 'midnight' }); const c2 = await cor('#active-now .btn:not(.join, .joingame, .link, .green, .grey)'); await tema({ accent: '', theme: 'dark' });
  ok(c1 === 'rgb(59, 165, 93)' && c2 === 'rgb(75, 139, 255)', 'cor de destaque escolhida e outros temas não mudam', [c1, c2]);
  // chamada de voz: avisa
  const vc = await page.evaluate(() => [...window.__lc.S.guilds.values()].find(x => x.name === 'Resenha da Firma').channels.find(c => c.type === 2).id);
  await page.evaluate((g, c) => window.__lc.go(g.gid, c), g, vc); await page.waitForSelector('#stage .btn.hero.join', { timeout: 8000 });
  const sala = await page.$eval('#stage .btn.hero.join', b => { const s = getComputedStyle(b); return [s.backgroundColor, s.color, s.borderTopWidth, s.boxShadow]; });
  ok(sala[0] === POP && sala[1] === 'rgb(255, 255, 255)' && sala[2] === '2px' && /rgb\(0, 0, 0\) 4px 4px 0px/.test(sala[3]), '"Entrar na sala de voz" azul, com contorno preto e sombra dura', sala);
  // mouse em cima da sala e clique: a demonstração não abre o áudio do computador (abrir segurava a página até ~1 s)
  await page.evaluate(() => { const A = window.AudioContext; window.__ac = 0; window.AudioContext = class extends A { constructor(...x) { super(...x); window.__ac++; } }; });
  const linhas = await page.evaluate(() => [...document.querySelectorAll('#side .ch')].filter(e => e.offsetParent).map(e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 3, r.y + r.height / 2]; }));
  for (const [x, y] of linhas) { await page.mouse.move(x, y); await sleep(60); }
  ok(linhas.length >= 4 && await page.evaluate(() => window.__ac) === 0, 'passar o mouse nas salas não abre o áudio', linhas.length);
  await page.evaluate((c) => window.__lc.joinVoice(c), vc); await sleep(500);
  ok(await page.evaluate(() => /não dá para entrar em chamada/.test(document.body.innerText)), 'entrar em chamada avisa que não dá');
  // a faixa tem o lugar dela (o app começa embaixo) e o aviso aparece nela, sem tampar a sala
  const lugar = () => page.evaluate(() => { const r = (q) => document.querySelector(q)?.getBoundingClientRect(), f = r('#demo-badge'), a = r('#app'), t = r('#toast'); return { faixa: [f.top, f.bottom], app: [a.top, a.bottom], aviso: t && t.bottom, tela: innerHeight, nav: r('#mnav')?.top ?? null }; });
  const l1 = await lugar(); ok(l1.faixa[0] === 0 && l1.app[0] === l1.faixa[1] && l1.app[1] === l1.tela && l1.aviso <= l1.app[0], 'a faixa empurra o app e o aviso fica no lugar dela', l1);
  const cel = await browser.newPage(); await cel.setViewport({ width: 360, height: 740, isMobile: true, hasTouch: true });
  await cel.goto(BASE + '/demo', { waitUntil: 'domcontentloaded' }); await cel.waitForSelector('#demo-badge', { timeout: 20000 }); await sleep(1000);
  await cel.evaluate((c) => window.__lc.joinVoice(c), vc); await sleep(300);
  const l2 = await cel.evaluate(() => { const r = (q) => document.querySelector(q)?.getBoundingClientRect(), f = r('#demo-badge'), a = r('#app'), t = r('#toast'); return { faixa: f.bottom, app: [a.top, a.bottom], aviso: t?.bottom, tela: innerHeight, sobra: document.documentElement.scrollWidth - innerWidth }; });
  ok(l2.app[0] === l2.faixa && l2.app[1] <= l2.tela && l2.aviso <= l2.app[0] && l2.sobra <= 0, 'no celular também', l2); await cel.close();
  // foto de perfil que não chega: a inicial no lugar do círculo vazio, e a foto volta sozinha
  await page.setRequestInterception(true); let corta = true; const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const corte = (r) => (!/\/thumbs\/a{24}/.test(r.url()) ? r.continue() : corta ? r.abort('connectionfailed') : r.respond({ status: 200, contentType: 'image/png', body: PNG })); page.on('request', corte);
  await page.evaluate(async () => { const { avatar } = await window.__lc.import('util.js'), el = avatar({ display_name: 'Zeca', avatar: '/files/' + 'a'.repeat(24) + '.png/x.png', color: '#123456' }, 200, { status: false }); el.id = 'av-t'; document.body.append(el); }); await page.waitForFunction(() => document.querySelector('#av-t').textContent === 'Z', { timeout: 5000 }).catch(() => { });
  const a0 = await page.$eval('#av-t', e => [e.textContent, getComputedStyle(e).backgroundColor, !!e.querySelector('img')]); corta = false; await sleep(1800);
  const aOk = await page.$eval('#av-t', e => { const i = e.querySelector('img'); return !!i && i.complete && i.naturalWidth > 0 && e.textContent === ''; });
  ok(a0[0] === 'Z' && a0[1] === 'rgb(18, 52, 86)' && !a0[2] && aOk, 'foto que falhou: inicial no lugar e a foto volta sozinha', [a0, aOk]); page.off('request', corte); await page.setRequestInterception(false);
  // Configurações → Aparência: Tema, Fonte e tamanho em cima; os temas prontos recolhidos, menos o grupo do tema em uso
  const ap = async () => { await page.evaluate(() => window.__lc.openSettings('account')); await sleep(400); await page.evaluate(() => window.__lc.openSettings('appearance')); await page.waitForSelector('#settings .ap-det', { timeout: 8000 }); await sleep(300);
    return page.evaluate(() => ({ ordem: [...document.querySelectorAll('#settings :is(.ncard.theme-dark, .ff-prev, .ap-det, .ncard.tnew)')].map(e => e.matches('.ap-det') ? e.dataset.grupo + (e.open ? '+' : '-') : e.matches('.ff-prev') ? 'fonte' : e.matches('.tnew') ? 'seus' : 'tema').filter((x, i, a) => x !== a[i - 1]).join(' '), temas: document.querySelectorAll('#settings .ncard.tgrad').length, fontes: document.querySelectorAll('#settings .ff-prev').length })); };
  const a1 = await ap(); ok(a1.ordem === 'tema fonte geral- valorant- seus' && a1.temas >= 40 && a1.fontes === 6, 'Aparência: Tema, Fonte, e os grupos de temas recolhidos (nenhum tema sumiu)', a1);
  await tema({ theme: 'g:aurora' }); const a2 = await ap(); await tema({ theme: 'g:v_jett' }); const a3 = await ap(); await tema({ theme: 'dark' });
  ok(/geral\+ valorant-/.test(a2.ordem) && /geral- valorant\+/.test(a3.ordem), 'o grupo do tema em uso já vem aberto', [a2.ordem, a3.ordem]);
  // Configurações → Desempenho
  await page.evaluate(() => window.__lc.openSettings('perf')); await sleep(900);
  ok(await page.evaluate(() => [...document.querySelectorAll('h2')].some(x => x.textContent === 'Desempenho') && !!document.querySelector('.usage')), 'Configurações → Desempenho com o consumo ao vivo');
  ok(await page.evaluate(() => !!document.querySelector('.ni[data-k="perf"]')), 'Desempenho aparece no menu das configurações');
  await page.keyboard.press('Escape');
  const sent = net.filter(x => x !== 'GET /api/desktop/update'); // versão mais nova do app de PC: pública, sem conta
  ok(sent.length === 0, 'nada foi pedido ao servidor com conta (API nem conexão)', sent.slice(0, 8));
  console.log('       gravações barradas:', JSON.stringify(await page.evaluate(() => window.__lc.S.demoWrites || [])));
  ok(errors.length === 0, 'nenhum erro de JavaScript', errors.slice(0, 5));
  // a conta de verdade ficou como estava
  const p2 = await browser.newPage(); await p2.goto(BASE, { waitUntil: 'domcontentloaded' });
  const real = await p2.evaluate(() => [localStorage.getItem('lc_token'), localStorage.getItem('lc_prefs')]);
  ok(real[0] === 'CONTA-REAL' && real[1] === '{"real":1}', 'a conta de verdade do navegador ficou intacta', real);
} catch (e) { console.log('ERRO', e); fails++; }
finally { await browser.close(); srv.kill(); await sleep(300); rmRetry(DATA); console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); setTimeout(() => process.exit(fails ? 1 : 0), 200); }
