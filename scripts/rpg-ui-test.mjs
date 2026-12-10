// Mesa de RPG no app: mestre e jogador na mesma chamada. Abre a mesa, cria ficha pela janela, rola dados pelos botões,
// inimigo em vida oculta (o jogador só vê o dano), combate pela aba e o campo da rolagem que não perde o foco.
// Uso: node scripts/rpg-ui-test.mjs   (capturas em .testshots/rpg; BROWSER=caminho do Chrome/Edge)
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3271, BASE = `http://localhost:${PORT}`, OUT = '.testshots/rpg', DIR = './.testdata-rpg';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DIR, RTC_PORT: '41070', RTC_IPS: '127.0.0.1' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id, name: n }; };
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const errs = [];
async function page(u) {
  const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  p.on('pageerror', e => { errs.push(u.name + ': ' + e.message); console.log('PAGEERR', u.name, e.message); });
  await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, u.tok);
  await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap', { timeout: 120000 }); return p;
}
const click = (p, sel, re) => p.evaluate((s, r) => { const b = [...document.querySelectorAll(s)].find(x => !r || new RegExp(r).test(x.textContent)); if (!b) return false; b.click(); return true; }, sel, re?.source);
const rpg = (p, d) => p.evaluate((x) => window.__lc.voice.send('RPG', x), d);
const st = (p) => p.evaluate(() => window.__lc.import('rpg.js').then(() => null)).then(() => p.evaluate(() => document.querySelector('.rpgtile')?.innerText || ''));
try {
  const A = await reg('mestra'), B = await reg('beto');
  const g = await call(A.tok, 'POST', '/guilds', { name: 'Taverna' });
  const code = (await call(A.tok, 'POST', `/guilds/${g.id}/invites`)).code;
  await call(B.tok, 'POST', '/invites/' + code);
  const pa = await page(A), pb = await page(B);
  const vch = await pa.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(x => x.type === 2), g.id);
  for (const p of [pa, pb]) {
    await p.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, vch.id); await sleep(400);
    await p.evaluate(() => [...document.querySelectorAll('#stage .btn')].find(x => /Entrar/.test(x.textContent))?.click());
    await p.waitForFunction(() => window.__lc.voice?.active, { timeout: 20000 }); await sleep(700);
  }

  // ---------- abrir pela lista de atividades ----------
  const entry = await pa.evaluate(() => window.__lc.import('userbar.js').then(m => m.activityEntries().find(e => e.id === 'rpg')));
  ok(entry?.title === 'Mesa de RPG', 'Mesa de RPG está nas atividades (foguete)', entry);
  await pa.evaluate(() => window.__lc.import('userbar.js').then(m => m.activityEntries().find(e => e.id === 'rpg').fn())); await sleep(900);
  for (const [p, n] of [[pa, 'mestra'], [pb, 'beto']]) ok(await p.$('#stage .spot .rpgtile') !== null, `quadro da mesa abre em destaque no palco (${n})`);
  ok(/Você é o mestre/.test(await st(pa)) && !/Você é o mestre/.test(await st(pb)) && /mestra/.test(await st(pb)), 'mestre identificado: "Você é o mestre" para a mestra, coroa com o nome para o jogador');
  ok(await pa.$$eval('.rpgtile .rpg-tab', b => b.map(x => x.textContent).join()) === 'Mesa,Diário,Mestre' && await pb.$$eval('.rpgtile .rpg-tab', b => b.map(x => x.textContent).join()) === 'Mesa,Diário', 'aba Mestre só existe para o mestre');
  ok(await pa.$eval('.rpg-togrow .rpg-tog:last-child', e => e.textContent) === 'Secreta' && await pb.$eval('.rpg-togrow .rpg-tog:last-child', e => e.textContent) === 'Privada', 'mestre rola em segredo; jogador rola em privado (só ele e o mestre)');

  // ---------- mesa nova: o mestre escolhe o sistema ----------
  ok(/Qual sistema vocês jogam/.test(await st(pa)) && /Ordem Paranormal/.test(await st(pa)) && !/Qual sistema/.test(await st(pb)), 'mesa nova: o mestre escolhe o sistema (o jogador não vê a pergunta)');
  await click(pa, '.rpg-setup .rpg-link', /Fica D&D/); await sleep(400);
  ok(!/Qual sistema/.test(await st(pa)), 'escolheu: a pergunta some');

  // ---------- rolando como: sem ficha sai o nome de quem rola; "Mestre" só o mestre, escolhendo ----------
  const asSel = (p) => p.$eval('.rpg-as', s => ({ v: s.value, opts: [...s.options].map(o => o.textContent), gm: s.classList.contains('gm') }));
  const lastRoll = (p) => p.evaluate(() => document.querySelector('.rpg-side .rpg-log .rpg-li.roll .rpg-li-row')?.innerText || '');
  const sb0 = await asSel(pb), sa0 = await asSel(pa);
  ok(sb0.v === 'me' && sb0.opts.join() === 'beto', 'jogador sem ficha: rola com o próprio nome (sem a opção "Mestre")', sb0);
  ok(sa0.v === 'me' && sa0.opts[0] === 'mestra' && sa0.opts.includes('Mestre (narrador)') && !sa0.gm, 'mestre: por padrão o próprio nome; "Mestre" é só uma opção', sa0);
  // a 1440 px (viewport deste teste) "Mestre (narrador)" cabe inteiro no seletor (antes cortava ao lado de "Rolando como")
  const fit = await pa.$eval('.rpg-as', s => { const cs = getComputedStyle(s), c = document.createElement('canvas').getContext('2d'); c.font = cs.font;
    const txt = Math.ceil(c.measureText('Mestre (narrador)').width), room = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 20; return { txt, room, w: s.clientWidth }; });
  ok(fit.room >= fit.txt, '"Mestre (narrador)" cabe no seletor a 1440 px', fit);
  await click(pb, '.rpg-dbtn', /^d20$/); await click(pb, '.rpg-go'); await sleep(700);
  ok(/beto/.test(await lastRoll(pa)) && !/Mestre/.test(await lastRoll(pa)), 'rolagem do jogador sem ficha sai com o nome dele', await lastRoll(pa));
  await click(pa, '.rpg-dbtn', /^d20$/); await click(pa, '.rpg-go'); await sleep(700);
  ok(/mestra/.test(await lastRoll(pb)), 'rolagem do mestre (padrão) sai com o nome dele', await lastRoll(pb));
  await pa.select('.rpg-as', 'gm'); await click(pa, '.rpg-dbtn', /^d20$/); await click(pa, '.rpg-go'); await sleep(700);
  ok(/Mestre/.test(await lastRoll(pb)) && (await asSel(pa)).gm && (await asSel(pb)).v === 'me', 'mestre escolhe "Mestre": sai como Mestre, o seletor fica destacado e o do jogador não muda', await lastRoll(pb));
  // saiu da chamada e voltou com a mesa aberta: "rolando como" volta ao padrão (não fica preso em "Mestre")
  await pa.evaluate(() => window.__lc.voice.leave({ silent: true })); await sleep(800);
  await pa.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, vch.id); await sleep(400);
  await pa.evaluate(() => [...document.querySelectorAll('#stage .btn')].find(x => /Entrar/.test(x.textContent))?.click());
  await pa.waitForFunction(() => window.__lc.voice?.active, { timeout: 20000 }); await pa.waitForSelector('#stage .rpgtile .rpg-as', { timeout: 10000 }); await sleep(700);
  const sa2 = await asSel(pa);
  ok(sa2.v === 'me' && !sa2.gm, 'mestre sai da chamada e volta: "rolando como" volta ao padrão', sa2);

  // ---------- ficha D&D pela janela ----------
  ok(await click(pb, '.rpgtile .rpg-player-h .btn', /Nova ficha/), 'botão "Nova ficha"');
  await sleep(300);
  const box = await pb.evaluate(() => { const m = [...document.querySelectorAll('.backdrop > .modal')].at(-1), f = m?.querySelector('.rpg-form'); if (!f) return null;
    const a = m.getBoundingClientRect(), b = f.getBoundingClientRect(); return { pos: getComputedStyle(f).position, dentro: b.left >= a.left - 1 && b.right <= a.right + 1 && b.top >= a.top - 1, titulo: !!m.querySelector('h2, .mh, .title')?.offsetHeight, w: Math.round(b.width), mw: Math.round(a.width) }; });
  ok(box && box.pos !== 'fixed' && box.dentro && box.mw < 1280, 'a ficha abre dentro da janela (não cobre a tela no computador)', box);
  await sleep(300);
  const pts0 = await pb.evaluate(() => document.querySelector('.modal .rpg-at-info')?.innerText || '');
  ok(/Pontos: 0 de 27/.test(pts0), 'começa na compra de pontos: tudo 8, 27 pontos para gastar', pts0);
  await pb.evaluate(() => {
    const m = [...document.querySelectorAll('.modal')].at(-1), fld = (re) => [...m.querySelectorAll('.rpg-field')].find(f => re.test(f.firstChild.textContent)).querySelector('input');
    const set = (i, v, ev = 'input') => { i.value = v; i.dispatchEvent(new Event(ev)); };
    set(fld(/^Nome$/), 'Bruk'); set(fld(/^Raça$/), 'Meio-orc', 'change'); set(fld(/^Classe$/), 'Bárbaro');
    set(fld(/^Tags/), 'faminto');
  });
  await sleep(100);
  ok(await click(pb, '.modal .rpg-link', /Distribuir pela classe/), 'botão "Distribuir pela classe" aparece para Bárbaro');
  const row = (k) => pb.evaluate((kk) => { const r = [...document.querySelectorAll('.modal .rpg-at-row')].find(x => x.querySelector('.rpg-at-k')?.firstChild?.textContent === kk); const b = r.querySelectorAll('b'); return { base: r.querySelector('.rpg-at-base input').value, bon: r.querySelector(':scope > input').value, tot: b[0].textContent, mod: b[1].textContent }; }, k);
  const rf = await row('FOR'), rc = await row('CON'), ri = await row('INT');
  ok(rf.base === '15' && rf.bon === '2' && rf.tot === '17' && rf.mod === '+3', 'FOR: 15 do conjunto padrão + 2 do meio-orc = 17, modificador +3 (não +17)', rf);
  ok(rc.tot === '15' && rc.mod === '+2' && ri.tot === '8' && ri.mod === '−1', 'CON 14+1 = 15 (+2); INT 8 (−1)', { rc, ri });
  const info = await pb.evaluate(() => document.querySelector('.modal .rpg-at-info').innerText);
  ok(/d12/.test(info) && /proficiência \+2/.test(info), 'dicas: dado de vida da classe e proficiência do nível', info);
  ok(await click(pb, '.modal .btn', /sugerida/), 'vida sugerida (d12 + CON)');
  await pb.screenshot({ path: `${OUT}/01-nova-ficha.png` });
  await click(pb, '.modal .mf .btn', /^Salvar$/); await sleep(700);
  const sa = await st(pa);
  ok(/Bruk/.test(sa) && /Meio-orc · Bárbaro · nível 1/.test(sa) && /Vida 14 \/ 14/.test(sa) && /faminto/.test(sa), 'mestra vê a ficha: raça, classe, vida 12+2', sa.slice(0, 300));
  const sb1 = await asSel(pb), sa1 = await asSel(pa);
  ok(sb1.opts.join() === 'Bruk' && sb1.v.startsWith('c:'), 'jogador com ficha: rola como o personagem', sb1);
  ok(sa1.v === 'me' && sa1.opts.includes('Bruk'), 'mestre continua no próprio nome e pode escolher a ficha do jogador', sa1);
  // a 1440 px, um nome de ficha longo cabe inteiro no seletor (o seletor desce para uma linha só dele; antes cortava). Opção de teste só no DOM, tirada em seguida
  const longo = await pa.$eval('.rpg-as', s => { const o = new Option('Bruk Destruidor de Mundos', 'x-teste'); s.add(o); s.value = 'x-teste';
    const cs = getComputedStyle(s), c = document.createElement('canvas').getContext('2d'); c.font = cs.font;
    const r = { txt: Math.ceil(c.measureText(o.text).width), room: s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 20, w: s.clientWidth };
    o.remove(); s.value = 'me'; return r; });
  ok(longo.room >= longo.txt, 'nome de ficha longo ("Bruk Destruidor de Mundos") cabe no seletor a 1440 px', longo);

  // ---------- dados ----------
  await click(pb, '.rpg-dbtn', /^d20$/); await click(pb, '.rpg-dbtn', /^d20$/); await click(pb, '.rpg-mbtn', /\+/); await click(pb, '.rpg-mbtn', /\+/);
  ok(await pb.$eval('.rpg-expr', e => e.value) === '2d20+2', 'clicar no d20 duas vezes e +2 monta 2d20+2');
  await pb.$eval('.rpg-expr', e => { e.value = '1d20+@FOR'; });
  await click(pb, '.rpg-togrow .rpg-tog', /^Vantagem$/);
  await click(pb, '.rpg-go'); await sleep(700);
  const resA = await pa.evaluate(() => document.querySelector('.rpg-result')?.innerText || '');
  ok(/Bruk/.test(resA) && /FOR \+3/.test(resA) && /vantagem|Crítico|Falha/.test(resA), 'rolagem com @FOR usa o modificador (+3) e a mestra vê', resA);
  const li = await pa.evaluate(() => { const x = document.querySelector('.rpg-side .rpg-log .rpg-li.roll'); return { txt: x?.querySelector('.rpg-li-row')?.innerText, det: x && getComputedStyle(x.querySelector('.rpg-li-det')).display }; });
  ok(/Bruk/.test(li.txt) && li.det === 'none', 'histórico compacto: uma linha (os dados só ao clicar)', li);
  await pb.screenshot({ path: `${OUT}/02-rolagem.png` });

  // ---------- inimigo em vida oculta ----------
  await rpg(pa, { op: 'foe.save', foe: { name: 'Dragão Ancião', boss: true, mode: 'hidden', hp: { max: 300 }, weak: 'gelo', ini: 2 } }); await sleep(400);
  ok(!/Dragão/.test(await st(pb)), 'inimigo preparado não aparece para o jogador');
  await click(pa, '.rpg-tab', /Mestre/); await sleep(300);
  await click(pa, '.rpg-card.foe .ibtn[title^="Pôr em cena"]'); await sleep(500);
  ok(/Dragão Ancião/.test(await st(pb)) && /Chefe/.test(await st(pb)), 'pôr em cena: o jogador vê o chefe');
  await pa.screenshot({ path: `${OUT}/03-mestre.png` });

  // ---------- combate na própria aba Mesa ----------
  await click(pa, '.rpg-tab', /^Mesa/); await sleep(200);
  ok(await click(pa, '.rpgtile .btn', /Começar combate/), 'mestra começa o combate na aba Mesa');
  await sleep(600);
  const tk = await pb.evaluate(() => [...document.querySelectorAll('.rpg-tk')].map(e => e.querySelector('.rpg-tk-init').textContent));
  ok(tk.length === 2 && tk.every(t => /^-?\d+$/.test(t)), 'faixa de turnos com a iniciativa de todos já rolada', tk);
  await click(pa, '.rpg-tk', /Dragão/); await sleep(200);
  // radar M2: a mestra digita o dano e o jogador rola um dado no meio: o número e o foco continuam no campo
  await pa.focus('.rpg-focus .rpg-amt'); await pa.keyboard.type('7');
  await rpg(pb, { op: 'roll', expr: '1d20' }); await sleep(500);
  const kept = await pa.evaluate(() => { const i = document.querySelector('.rpg-focus .rpg-amt'); return { v: i.value, f: document.activeElement === i }; });
  ok(kept.v === '7' && kept.f, 'o dano digitado e o foco continuam quando alguém rola', kept);
  await pa.evaluate(() => { const i = document.querySelector('.rpg-focus .rpg-amt'); i.value = '45'; });
  await click(pa, '.rpg-focus .btn', /^Dano$/); await sleep(500);
  await click(pa, '.rpg-focus .rpg-chip.tog', /^Envenenado/); await sleep(500);
  await click(pb, '.rpg-tk', /Dragão/); await sleep(200); // a iniciativa é aleatória: o jogador olha o dragão
  const sb = await st(pb);
  ok(/45 de dano/.test(sb) && !/255|300/.test(sb) && !/gelo/.test(sb), 'dano pelo painel; jogador vê só o dano (sem vida nem fraqueza)', sb.slice(0, 400));
  await click(pb, '.rpg-tk', /Dragão/); await sleep(200);
  ok(/Envenenado/.test(await pb.evaluate(() => document.querySelector('.rpg-focus')?.innerText || '')), 'condição marcada com um clique aparece para o jogador');
  const cur0 = await pa.evaluate(() => document.querySelector('.rpg-tk.cur')?.textContent);
  await click(pa, '.rpg-next'); await sleep(500);
  const cur1 = await pb.evaluate(() => document.querySelector('.rpg-tk.cur')?.textContent);
  ok(cur0 && cur1 && cur0 !== cur1, 'próximo turno muda a vez para todos', { cur0, cur1 });
  await pa.screenshot({ path: `${OUT}/04-combate-mestre.png` });
  await pb.screenshot({ path: `${OUT}/05-combate-jogador.png` });

  // ---------- teste pedido pelo mestre (CD escondida) ----------
  const modalSet = (p, pairs) => p.evaluate((pp) => { const m = [...document.querySelectorAll('.modal')].at(-1);
    for (const [re, v, ev] of pp) { const f = [...m.querySelectorAll('.rpg-field, .rpg-check')].find(x => new RegExp(re).test(x.textContent)); const i = f.querySelector('input,select,textarea');
      if (i.type === 'checkbox') i.checked = v; else i.value = v; i.dispatchEvent(new Event(ev || 'input')); } }, pairs);
  await click(pa, '.rpg-tab', /Mestre/); await sleep(200);
  ok(await click(pa, '.rpg-action', /Pedir teste/), 'mestre: "Pedir teste" no painel');
  await sleep(200);
  await modalSet(pa, [['^Perícia ou atributo', 'Furtividade', 'change'], ['^Dificuldade', '12'], ['Esconder a CD', true], ['^Se falhar', 'Os guardas ouvem.']]);
  await click(pa, '.modal .mf .btn', /^Pedir$/); await sleep(500);
  const pr = await pb.evaluate(() => document.querySelector('.rpg-prompt')?.innerText || '');
  ok(/Teste de Furtividade/.test(pr) && /CD escondida/.test(pr) && !/12/.test(pr) && !/guardas/.test(pr), 'jogador recebe o aviso do teste, sem a CD nem a consequência', pr);
  ok(await click(pb, '.rpg-prompt .btn', /Rolar Furtividade/), 'jogador rola o teste pelo aviso');
  await sleep(500);
  ok(/Bruk \d+ [✓✗]/.test(await pa.evaluate(() => document.querySelector('.rpg-prompt')?.innerText || '')), 'mestre vê o resultado (sucesso ou falha)');
  await pb.screenshot({ path: `${OUT}/06-teste-pedido.png` });
  await click(pa, '.rpg-prompt .btn', /Encerrar teste/); await sleep(500);
  ok(/Furtividade CD 12: Bruk \d+/.test(await pb.evaluate(() => document.querySelector('.rpg-side .rpg-log .rpg-li.note')?.innerText || '')) && !(await pb.$('.rpg-prompt')), 'encerrado: resultado e CD no histórico, aviso some');

  // ---------- inspiração e ficha completa ----------
  await click(pa, '.rpg-tab', /^Mesa/); await sleep(200);
  await click(pa, '.rpg-tk', /Bruk/); await sleep(200);
  ok(await click(pa, '.rpg-focus .btn', /Dar inspiração/), 'mestre dá inspiração pelo painel do combate');
  await sleep(400);
  await click(pb, '.rpg-tk', /Bruk/); await sleep(200);
  await click(pb, '.rpg-focus .rpg-open'); await sleep(400);
  const sh = await pb.evaluate(() => document.querySelector('.rpg-sheet')?.innerText || '');
  ok(/Inspiração 1\/4/.test(sh) && /Atletismo/.test(sh) && /Furtividade/.test(sh), 'ficha completa abre com inspiração e perícias', sh.slice(0, 200));
  await click(pb, '.rpg-sheet .rpg-link', /vantagem/); await sleep(400);
  ok(/vantagem guardada/.test(await pb.evaluate(() => document.querySelector('.rpg-sheet').innerText)), 'gastar inspiração: vantagem guardada (a ficha atualiza ao vivo)');
  await click(pb, '.rpg-sheet .rpg-prof'); await sleep(300);
  await click(pb, '.rpg-sheet .rpg-skill', /Acrobacia/); await sleep(600);
  const rs = await pa.evaluate(() => document.querySelector('.rpg-result')?.innerText || '');
  ok(/Acrobacia/.test(rs) && /Inspiração/.test(rs) && /vantagem|20 natural|1 natural|Crítico|Falha crítica/.test(rs) && /PROF \+2/.test(rs), 'teste de perícia pela ficha: treinada (+2) e com a vantagem da inspiração', rs);
  await pb.screenshot({ path: `${OUT}/07-ficha.png` });
  // inventário
  await click(pb, '.rpg-sheet .rpg-seg button', /Inventário/); await sleep(200);
  await click(pb, '.rpg-sheet .btn', /Adicionar item/); await sleep(200);
  await modalSet(pb, [['^Nome', 'Poção de cura'], ['^Tipo', 'pocao', 'change']]);
  await click(pb, '.modal .mf .btn', /^Salvar$/); await sleep(500);
  ok(/Poção de cura/.test(await pb.evaluate(() => document.querySelector('.rpg-sheet').innerText)), 'item entra no inventário');
  // ---------- exportar a ficha: Word (.docx baixado) e PDF (página de impressão num iframe) ----------
  const dl = await pb.evaluate(() => new Promise((res) => { const o = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (!this.download) return o.call(this); HTMLAnchorElement.prototype.click = o; const name = this.download; fetch(this.href).then(r => r.arrayBuffer()).then(b => res({ name, pk: new TextDecoder().decode(new Uint8Array(b).slice(0, 2)), size: b.byteLength })); };
    setTimeout(() => res(null), 8000);
    document.querySelector('.rpg-sheet .rpg-export')?.click(); setTimeout(() => [...document.querySelectorAll('.menu .it')].find(x => /Word/.test(x.textContent))?.click(), 200); }));
  ok(dl?.name === 'Bruk.docx' && dl.pk === 'PK' && dl.size > 1000, 'Exportar → Word: baixa Bruk.docx (um ZIP do Word)', dl);
  await pb.evaluate(() => { window.__printed = 0; document.querySelector('.rpg-sheet .rpg-export')?.click(); }); await sleep(200);
  await click(pb, '.menu .it', /PDF/);
  const pdf = await pb.waitForFunction(() => { const f = [...document.querySelectorAll('iframe')].find(x => /Bruk/.test(x.srcdoc || '')); return f ? { print: /@page/.test(f.srcdoc), hp: /Vida/.test(f.srcdoc), item: /Poção de cura/.test(f.srcdoc) } : null; }, { timeout: 5000 }).then(h => h.jsonValue(), () => null);
  ok(pdf?.print && pdf.hp && pdf.item, 'Exportar → PDF: página de impressão com CSS de impressão, vida e itens', pdf);
  // celular (390 e 360): o cabeçalho da ficha quebra a linha; nome/dono não somem, "Exportar" fica na tela, nada rola de lado
  for (const w of [390, 360]) {
    await pb.setViewport({ width: w, height: 844, deviceScaleFactor: 1 }); await sleep(400);
    const m = await pb.evaluate(() => { const s = document.querySelector('.rpg-sheet'), id = s?.querySelector('.rpg-sheet-head > .rpg-card-id'), ex = s?.querySelector('.rpg-export')?.getBoundingClientRect();
      const side = Math.max(...[s, s?.closest('.modal'), s?.closest('.backdrop'), document.documentElement].filter(Boolean).map(e => e.scrollWidth - e.clientWidth));
      return { id: Math.round(id?.getBoundingClientRect().width || 0), exRight: Math.round(ex?.right || 0), vw: innerWidth, side }; });
    ok(m.id > 100 && m.exRight > 0 && m.exRight <= m.vw && m.side <= 0, `celular ${w}: cabeçalho da ficha cabe (nome visível, Exportar na tela, sem rolar de lado)`, m);
  }
  await pb.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 }); await sleep(300);
  // celular (460, 390, 360): o rolador do mestre cabe na largura da tela mesmo com uma opção longa no seletor, como um inimigo de nome comprido
  // (antes a opção longa alargava a coluna e o painel passava da borda; nota do QA no #51). Opção de teste só no DOM, tirada em seguida
  await pa.$eval('.rpg-as', s => s.add(new Option('Goblin Arqueiro Veterano das Montanhas (inimigo)', 'x-teste')));
  for (const w of [460, 390, 360]) {
    await pa.setViewport({ width: w, height: 844, deviceScaleFactor: 1 }); await sleep(400);
    const r = await pa.evaluate(() => { const els = ['.rpg-roller', '.rpg-asrow .ibtn', '.rpg-as', '.rpg-dicerow', '.rpg-go'].map(q => document.querySelector(q)?.getBoundingClientRect());
      return { vw: document.documentElement.clientWidth, vis: els.every(b => b && b.width > 0), left: Math.round(Math.min(...els.map(b => b ? b.left : 0))), right: Math.round(Math.max(...els.map(b => b ? b.right : 0))),
        main: Math.round(document.querySelector('.rpg-main')?.getBoundingClientRect().width || 0), tile: Math.round(document.querySelector('.rpgtile')?.getBoundingClientRect().width || 0) }; });
    ok(r.vis && r.left >= 0 && r.right <= r.vw, `celular ${w}: o rolador cabe na tela (botão de animação, seletor, dados e "Rolar")`, r);
  }
  await pa.$eval('.rpg-as', s => s.querySelector('option[value="x-teste"]')?.remove());
  await pa.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 }); await sleep(300);
  await click(pb, '.rpg-sheet .btn', /^Usar$/); await sleep(500);
  ok(/Bruk usou Poção de cura/.test(await pa.evaluate(() => [...document.querySelectorAll('.rpg-side .rpg-log .rpg-li.note')].map(x => x.innerText).join('|'))) && !/Poção de cura/.test(await pb.evaluate(() => document.querySelector('.rpg-sheet .rpg-sheet-body').innerText)), 'usar a poção: some do inventário e todos veem');
  await pb.keyboard.press('Escape'); await sleep(300);

  // ---------- reação oferecida ----------
  await click(pa, '.rpg-tk', /Bruk/); await sleep(200);
  await click(pa, '.rpg-focus .btn', /Oferecer reação/); await sleep(200);
  await click(pa, '.menu .it', /Proteger aliado/); await sleep(500);
  ok(/Reação: Proteger aliado/.test(await pb.evaluate(() => document.querySelector('.rpg-prompt')?.innerText || '')), 'jogador vê a reação disponível');
  await click(pb, '.rpg-prompt .btn', /^Reagir$/); await sleep(500);
  ok(/Bruk reagiu: Proteger aliado/.test(await pa.evaluate(() => [...document.querySelectorAll('.rpg-side .rpg-log .rpg-li')].map(x => x.innerText).join('|'))), 'aceitou: registrado no histórico');

  // ---------- momento decisivo ----------
  await click(pa, '.rpg-tab', /Mestre/); await sleep(200);
  await click(pa, '.rpg-action', /Momento decisivo/); await sleep(200);
  await modalSet(pa, [['^Título', 'A ponte está caindo'], ['^Opções', 'Correr\nSegurar a corda']]);
  await click(pa, '.modal .mf .btn', /^Apresentar$/); await sleep(500);
  ok(await click(pb, '.rpg-opt', /Segurar a corda/), 'jogador vota numa opção');
  await sleep(400);
  await click(pa, '.rpg-prompt .btn', /^Decidir$/); await sleep(200);
  await modalSet(pa, [['^Consequência', 'Todos atravessam, mas a corda se rompe.']]);
  await click(pa, '.modal .mf .btn', /^Decidir$/); await sleep(500);
  await click(pb, '.rpg-tab', /Diário/); await sleep(300);
  const jr = await pb.evaluate(() => document.querySelector('.rpg-body').innerText);
  ok(/A ponte está caindo/.test(jr) && /Decisão: Segurar a corda/.test(jr) && /corda se rompe/.test(jr), 'decisão e consequência vão para o diário', jr.slice(0, 300));
  // diário: o jogador anota uma pista
  await click(pb, '.rpg-body .btn', /Escrever/); await sleep(200);
  const kinds = await pb.evaluate(() => [...document.querySelectorAll('.modal select option')].map(o => o.textContent).join());
  ok(kinds === 'Pista,NPC,Local,Anotação', 'jogador escreve pistas, NPCs, locais e anotações (missões são do mestre)', kinds);
  await modalSet(pb, [['^Tipo', 'pista', 'change'], ['^Título', 'Pegadas de lobo'], ['^Texto', 'Vão para o norte.']]);
  await click(pb, '.modal .mf .btn', /^Salvar$/); await sleep(400);
  await click(pa, '.rpg-tab', /Diário/); await sleep(300);
  ok(/Pegadas de lobo/.test(await pa.evaluate(() => document.querySelector('.rpg-body').innerText)), 'a pista aparece para o mestre');
  await pb.screenshot({ path: `${OUT}/08-diario.png` });
  await click(pa, '.rpg-tab', /Mestre/); await sleep(200);
  await pa.screenshot({ path: `${OUT}/09-painel-mestre.png` });
  await click(pa, '.rpg-tab', /^Mesa/); await click(pb, '.rpg-tab', /^Mesa/); await sleep(200);

  // ---------- foco no campo da rolagem enquanto a mesa muda ----------
  await pb.focus('.rpg-expr'); await pb.$eval('.rpg-expr', e => { e.value = ''; }); await pb.keyboard.type('3d6');
  await rpg(pa, { op: 'combat.next' }); await sleep(600);
  const foc = await pb.evaluate(() => ({ f: document.activeElement?.classList.contains('rpg-expr'), v: document.querySelector('.rpg-expr').value }));
  ok(foc.f && foc.v === '3d6', 'campo da rolagem mantém foco e texto quando a mesa atualiza', foc);

  // ---------- condições: benéficas e prejudiciais, com o efeito escrito antes de rolar ----------
  await rpg(pa, { op: 'combat.end' }); await sleep(400);
  ok(await click(pb, '.rpg-card .rpg-chip.add', /condição/), 'ficha: botão "+ condição"');
  await sleep(300);
  const pick = await pb.evaluate(() => { const m = [...document.querySelectorAll('.modal')].at(-1); return { groups: [...m.querySelectorAll('.rpg-cgroup .rpg-lab')].map(x => x.textContent), ab: m.querySelector('.rpg-cpick.good')?.innerText }; });
  ok(pick.groups.join() === 'Benéficas,Prejudiciais' && /Abençoado/.test(pick.ab) && /\+1d4 em ataques e testes/.test(pick.ab), 'escolher condição: benéficas e prejudiciais, cada uma com o efeito escrito', pick);
  await click(pb, '.modal .rpg-cpick', /^Abençoado/); await sleep(500);
  const card = await pb.evaluate(() => { const c = [...document.querySelectorAll('.rpg-card')].find(x => /Bruk/.test(x.innerText)); return { chip: !!c.querySelector('.rpg-chip.cond.good'), fx: c.querySelector('.rpg-fxbox')?.innerText, prev: document.querySelector('.rpg-fxprev')?.innerText }; });
  ok(card.chip && /Nas rolagens/.test(card.fx) && /\+1d4 em ataques e testes \(Abençoado\)/.test(card.fx), 'na ficha: condição verde e o quadro do que está valendo', card);
  ok(/Vale no d20 de Bruk/.test(card.prev) && /Abençoado/.test(card.prev), 'no rolador, antes de rolar: o que vai entrar no d20', card.prev);
  ok(/Bruk ficou abençoado — Soma 1d4/.test(await pa.evaluate(() => document.querySelector('.rpg-side .rpg-log .rpg-li.note.good')?.innerText || '')), 'histórico diz o efeito (em verde)');
  await pb.screenshot({ path: `${OUT}/11-condicoes.png` });

  // ---------- canais da campanha ----------
  await click(pa, '.rpg-tab', /Mestre/); await sleep(200);
  ok(/Canais da campanha/.test(await st(pa)) && /Cenas/.test(await st(pa)) && /Sistema e atributos/.test(await st(pa)), 'aba Mestre: cenas, sistema e atributos, condições e canais à vista');
  await click(pa, '.rpg-player-h .btn', /Configurar/); await sleep(300);
  await click(pa, '.modal .mf .btn', /Criar o que falta/); await sleep(2500);
  const chans = await pa.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.filter(c => c.parent_id && window.__lc.S.guilds.get(gid).channels.find(k => k.id === c.parent_id)?.name === 'Mesa de RPG').map(c => c.name + ':' + c.type), g.id);
  ok(['rolagens:0', 'cenas:16', 'personagens:16', 'anotações:17', 'música:0', 'memes:0'].every(x => chans.includes(x)), 'cria a categoria da mesa com rolagens, cenas, personagens, anotações, música e memes', chans);
  const bar = await pb.evaluate(() => [...document.querySelectorAll('.rpg-chans .rpg-chan')].map(x => x.innerText.trim()).filter(Boolean));
  ok(['Rolagens', 'Cenas', 'Personagens', 'Anotações', 'Música', 'Memes'].every(x => bar.includes(x)), 'atalhos dos canais no topo da mesa (para todos)', bar);
  await rpg(pb, { op: 'roll', expr: '1d20+5', label: 'Ataque com machado' }); await sleep(600);
  const rolCh = await pa.evaluate((gid) => window.__lc.S.guilds.get(gid).channels.find(c => c.name === 'rolagens').id, g.id);
  const msgs = await call(B.tok, 'GET', `/channels/${rolCh}/messages`);
  const mm = (Array.isArray(msgs) ? msgs : msgs.messages || []).map(m => m.content);
  ok(mm.some(t => /Bruk.*Ataque com machado: \*\*\d+\*\*/.test(t)), 'a rolagem pública cai sozinha no #rolagens', mm);
  await rpg(pb, { op: 'roll', expr: '1d20', priv: true }); await sleep(500);
  ok(((await call(B.tok, 'GET', `/channels/${rolCh}/messages`)).length ?? 99) === mm.length, 'a privada não vai para o canal');
  // radar M1: as travas do chat valem para o que a mesa posta (aqui, o "rápido demais"; o castigo derrubaria da chamada)
  for (let i = 0; i < 15; i++) await rpg(pb, { op: 'roll', expr: '1d20', label: 'Rajada ' + i });
  await sleep(800);
  const burst = ((await call(A.tok, 'GET', `/channels/${rolCh}/messages`)).length ?? 99) - mm.length;
  ok(burst >= 1 && burst <= 7, '15 rolagens em rajada: só umas poucas vão para o canal (limite do chat)', burst);
  await sleep(4500); // o limite enche de novo

  // ---------- cenas ----------
  await click(pa, '.rpg-player-h .btn', /^Nova$/); await sleep(300);
  await modalSet(pa, [['^Título', 'A taverna do Javali'], ['^Texto', 'Cheiro de cerveja velha e um bardo desafinado.']]);
  await click(pa, '.modal .mf .btn', /Mostrar agora/); await sleep(600);
  ok(/A taverna do Javali/.test(await pb.evaluate(() => document.querySelector('.rpg-scene')?.innerText || '')), 'cena mostrada aparece grande para o jogador');
  await pb.screenshot({ path: `${OUT}/12-cena.png` });
  await click(pb, '.rpg-scene .btn', /Recolher/); await sleep(200);
  ok(!(await pb.$('.rpg-scene')), 'o jogador recolhe a cena só para ele');

  // ---------- outro sistema e atributos do mestre ----------
  await click(pa, '.rpg-player-h .btn', /Trocar sistema/); await sleep(200);
  await click(pa, '.menu .it', /Ordem Paranormal/); await sleep(200);
  await click(pa, '.modal .mf .btn', /^Trocar$/); await sleep(600);
  const opCard = await pb.evaluate(() => [...document.querySelectorAll('.rpg-card')].find(x => /Bruk/.test(x.innerText))?.querySelector('.rpg-attrs')?.innerText.replace(/\s+/g, ' '));
  ok(/AGI/.test(opCard) && /PRE/.test(opCard) && !/CAR/.test(opCard), 'Ordem Paranormal: a ficha passa a ter AGI, FOR, INT, PRE, VIG', opCard);
  // espera a rolagem chegar à mestra (até 6 s) em vez de 600 ms fixos: no GitHub, às vezes ainda mostrava a anterior.
  // O cartão pode estar sendo redesenhado pela troca de sistema: clica de novo se o resultado não vier
  const preRoll = async () => { const c = await click(pb, '.rpg-card .rpg-attr', /PRE/); const got = await pa.waitForFunction(() => { const t = document.querySelector('.rpg-result')?.innerText || ''; return /PRE/.test(t) && /d20k[hl]1/.test(t); }, { timeout: 3000 }).then(() => true, () => false); return { c, got }; };
  let pre = await preRoll(); if (!pre.got) pre = await preRoll();
  ok(pre.got, 'teste de atributo do sistema: tantos d20 quanto o atributo', { clicou: pre.c, resultado: await pa.evaluate(() => document.querySelector('.rpg-result')?.innerText.replace(/\s+/g, ' ').slice(0, 160)) });
  await click(pa, '.rpg-player-h .btn', /Editar atributos/); await sleep(300);
  await pa.evaluate(() => { const m = [...document.querySelectorAll('.modal')].at(-1), r = m.querySelector('.rpg-aedit-row'), [k, n] = r.querySelectorAll('input'); k.value = 'DES'; n.value = 'Destreza'; });
  await click(pa, '.modal .btn', /Adicionar atributo/);
  await pa.evaluate(() => { const m = [...document.querySelectorAll('.modal')].at(-1), r = [...m.querySelectorAll('.rpg-aedit-row')].at(-1), [k, n] = r.querySelectorAll('input'); k.value = 'SAN'; n.value = 'Sanidade'; });
  await click(pa, '.modal .mf .btn', /^Salvar$/); await sleep(600);
  const ed = await pb.evaluate(() => [...document.querySelectorAll('.rpg-card')].find(x => /Bruk/.test(x.innerText))?.querySelector('.rpg-attrs')?.innerText.replace(/\s+/g, ' '));
  ok(/DES/.test(ed) && /SAN/.test(ed) && !/AGI/.test(ed), 'mestre renomeia e cria atributos; a ficha acompanha', ed);
  await pa.screenshot({ path: `${OUT}/13-mestre-sistema.png` });
  await click(pa, '.rpg-tab', /^Mesa/); await sleep(200);

  // ---------- fechar: só o mestre; reabrir traz tudo ----------
  await pb.evaluate(() => window.__lc.voice.send('ROOM_ACT', { act: 'rpg', on: false })); await sleep(500);
  ok(await pb.$('#stage .rpgtile') !== null, 'jogador não fecha a mesa');
  const side = (p) => p.evaluate(() => ({ bot: !!document.querySelector('#side .vrpg'), d20: document.querySelectorAll('#side .vuser .vu-rpg').length }));
  { const s = await side(pb); ok(s.bot && s.d20 === 2, 'lista da sala: linha "Mesa de RPG" (bot) e d20 ao lado dos dois nomes', s); }
  await pb.screenshot({ path: `${OUT}/10-lista-sala.png` });
  await pa.evaluate(() => window.__lc.voice.send('ROOM_ACT', { act: 'rpg', on: false })); await sleep(600);
  ok(await pb.$('#stage .rpgtile') === null, 'mestra fecha para todos');
  { const s = await side(pb); ok(!s.bot && s.d20 === 0, 'mesa fechada: some o bot e o d20 da lista', s); }
  await pa.evaluate(() => window.__lc.voice.send('ROOM_ACT', { act: 'rpg', on: true })); await sleep(800);
  ok(/Bruk/.test(await st(pb)), 'reabrir traz a campanha de volta');
  
  // ---------- "Anteriormente…" e a próxima sessão (I5) ----------
  await click(pa, '.rpg-tab', /Mestre/); await sleep(300);
  ok(await click(pa, '.rpg-action', /Anteriormente/), 'mestre tem o botão "Anteriormente…"');
  await pa.waitForSelector('.modal textarea.rpg-recap', { timeout: 5000 }).catch(() => { });
  ok(!!await pa.$('.modal textarea.rpg-recap'), 'abre o rascunho para revisar');
  await pa.evaluate(() => { const t = document.querySelector('.modal textarea.rpg-recap'); t.value = 'Anteriormente: a taverna pegou fogo.'; });
  if (process.env.SHOT) { await sleep(600); await pa.screenshot({ path: process.env.SHOT }); }
  await click(pa, '.modal button', /Mostrar para todos/); await sleep(800);
  ok(/a taverna pegou fogo/.test(await pb.evaluate(() => document.querySelector('.rpgtile')?.innerText || '')), 'o jogador vê o "Anteriormente…" na tela');
  await click(pa, '.rpg-tab', /Mestre/); await sleep(300);
  await click(pa, '.rpg-action', /Marcar a próxima/); await sleep(800);
  const ev = await pa.evaluate(() => { const m = [...document.querySelectorAll('.modal')].at(-1); const sel = [...m.querySelectorAll('select')].find(s => [...s.options].some(o => o.textContent === 'Nenhuma')); return { title: m.querySelector('input')?.value, room: sel?.selectedOptions[0]?.textContent, desc: m.querySelector('textarea')?.value }; });
  ok(/próxima sessão/.test(ev.title || '') && ev.room === vch.name && /Jogadores: beto/.test(ev.desc || ''), '"Marcar a próxima" abre o evento com a sala e quem jogou', ev);
  await click(pa, '.modal button', /^Criar|^Salvar|^Marcar|^Publicar/); await sleep(1000);
  await click(pa, '.rpg-tab', /^Mesa/); await sleep(800);
  ok(await pb.evaluate(() => /Próxima sessão/.test(document.querySelector('.rpgtile')?.innerText || '')) || await pa.evaluate(() => /Próxima sessão/.test(document.querySelector('.rpgtile')?.innerText || '')), 'a próxima sessão aparece no topo da mesa');
  // ---------- modelos de ficha: campos do modelo, "quem vê" e troca de modelo sem perder nada ----------
  const esc = async (p) => { for (let i = 0; i < 3 && await p.$('.backdrop'); i++) { await p.keyboard.press('Escape'); await sleep(250); } };
  const openBruk = async (p, tab) => { await esc(p); await click(p, '.rpg-tab', /^Mesa/); await sleep(300); await click(p, '.rpgtile .rpg-card-id.rpg-open', /Bruk/); await sleep(500);
    if (tab) { await click(p, '.rpg-sheet .rpg-seg button', tab); await sleep(300); } return p.evaluate(() => document.querySelector('.rpg-sheet')?.innerText || ''); };
  const setField = (p, re, v) => p.evaluate((r, val) => { const m = [...document.querySelectorAll('.modal')].at(-1), f = [...m.querySelectorAll('.rpg-field')].find(x => new RegExp(r).test(x.firstChild.textContent));
    const i = f?.querySelector('input, select, textarea'); if (!i) return false; i.value = val; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return true; }, re.source, v);
  await esc(pa); await click(pa, '.rpg-tab', /Mestre/); await sleep(300);
  const chips = await pa.evaluate(() => [...document.querySelectorAll('.rpgtile .rpg-chip')].map(x => x.textContent).join('|'));
  ok(/NEX/.test(chips) && /Sanidade/.test(chips) && /Trilha/.test(chips), 'aba Mestre: os campos do modelo (Ordem Paranormal, escolhido antes) aparecem', chips.slice(0, 200));
  ok(await click(pa, '.rpgtile .rpg-fields-btn'), 'botão "Campos da ficha"'); await sleep(400);
  await click(pa, '.modal .btn', /Adicionar campo/); await sleep(200);
  await pa.evaluate(() => { const rows = [...document.querySelectorAll('.modal .rpg-fedit-row')], r = rows.at(-1); const nm = r.querySelector('input'); nm.value = 'Marca secreta';
    const vis = [...r.querySelectorAll('select')].find(s => s.getAttribute('aria-label') === 'Quem vê'); vis.value = 'gm'; });
  await click(pa, '.modal .mf .btn', /^Salvar$/); await sleep(700);
  ok(/Marca secreta/.test(await pa.evaluate(() => document.querySelector('.rpgtile').innerText)) && !/Marca secreta/.test(await pb.evaluate(() => document.querySelector('.rpgtile').innerText)), 'mestre cria um campo só dele: o jogador nem vê o nome');
  // mestre preenche o campo secreto; o dono preenche a Trilha
  await openBruk(pa); await click(pa, '.rpg-sheet .btn', /^Editar$/); await sleep(400);
  ok(await setField(pa, /^Marca secreta/, 'Sigilo azul'), 'o mestre vê o campo secreto na janela da ficha');
  await click(pa, '.modal .mf .btn', /^Salvar$/); await sleep(700);
  ok(/Sigilo azul/.test(await openBruk(pa)), 'o mestre vê o valor na ficha');
  await openBruk(pb); await click(pb, '.rpg-sheet .btn', /^Editar$/); await sleep(400);
  ok(await setField(pb, /^Trilha/, 'Atirador de elite') && !(await setField(pb, /^Marca secreta/, 'x')), 'o dono preenche a Trilha e não tem o campo secreto');
  await click(pb, '.modal .mf .btn', /^Salvar$/); await sleep(700);
  const fb = await openBruk(pb);
  ok(/Trilha/.test(fb) && /Atirador de elite/.test(fb) && /NEX/.test(fb) && !/Marca secreta|Sigilo azul/.test(fb), 'ficha do dono: campos do modelo, sem o secreto', fb.slice(0, 300));
  ok(!(await pb.evaluate(() => document.documentElement.innerHTML.includes('Sigilo azul'))), 'o valor secreto não chega ao navegador do jogador');
  await pb.screenshot({ path: `${OUT}/11-campos-modelo.png` });
  // troca para Tormenta20: o que não existe lá vai para "Campos antigos"
  await esc(pa); await click(pa, '.rpg-tab', /Mestre/); await sleep(300);
  await click(pa, '.rpgtile .btn', /Trocar sistema/); await sleep(200); await click(pa, '.menu .it', /Tormenta20/); await sleep(300);
  ok(/Campos antigos/.test(await pa.evaluate(() => [...document.querySelectorAll('.modal')].at(-1)?.innerText || '')), 'o aviso da troca diz que nada some (Campos antigos)');
  await click(pa, '.modal .mf .btn', /^Trocar$/); await sleep(800);
  const tb = await openBruk(pb), hb = await openBruk(pb, /História/), ha = await openBruk(pa, /História/);
  ok(/Defesa/.test(tb) && /Deslocamento/.test(tb) && !/Trilha/.test(tb), 'Tormenta20: a ficha mostra os campos novos', tb.slice(0, 300));
  ok(/Campos antigos/i.test(hb) && /Trilha/.test(hb) && /Atirador de elite/.test(hb) && !/Sigilo azul/.test(hb), 'dono: a Trilha fica em "Campos antigos"; o secreto não aparece', hb.slice(0, 400));
  ok(/Marca secreta/.test(ha) && /Sigilo azul/.test(ha), 'mestre: o campo secreto também ficou guardado');
  await pb.screenshot({ path: `${OUT}/12-campos-antigos.png` });
  // exportar segue o modelo: seções e campos antigos, sem o que é só do mestre
  await openBruk(pb); await pb.evaluate(() => document.querySelector('.rpg-sheet .rpg-export')?.click()); await sleep(200); await click(pb, '.menu .it', /PDF/);
  const pm = await pb.waitForFunction(() => { const f = [...document.querySelectorAll('iframe')].find(x => /Campos antigos/.test(x.srcdoc || '')); return f ? { def: f.srcdoc.includes('<dt>Defesa</dt>'), trilha: /Atirador de elite/.test(f.srcdoc), segredo: /Sigilo azul|Marca secreta/.test(f.srcdoc) } : null; }, { timeout: 5000 }).then(h => h.jsonValue(), () => null);
  ok(pm?.def && pm.trilha && !pm.segredo, 'exportar (PDF) segue o modelo: campos do Tormenta20 e campos antigos, sem o campo só do mestre', pm);
  await esc(pa); await esc(pb);
  ok(!errs.length, 'sem erros de página', errs);
} catch (e) { console.log('ERRO', e); fails++; }
finally { await browser.close(); srv.kill(); }
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo');
process.exit(fails ? 1 : 0);
