// Tarja de não lidas, linha "Novas" e "Ir para o presente", como no Discord: DM nova com 20 mensagens (a 1ª não lida é a
// 1ª da conversa e está à vista), canal com a 1ª não lida à vista, voltar de outra janela com o canal aberto, e rolar mais de
// 2 telas acima do fim com tudo carregado.
// Uso: node scripts/nao-lidas-tarja-test.mjs   (capturas em .testshots/nao-lidas; BROWSER=caminho do Chrome/Edge)
// tempo-ci: 40
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const PORT = 3279, BASE = `http://localhost:${PORT}`, OUT = '.testshots/nao-lidas', DIR = './.testdata-nao-lidas';
const EXE = process.env.BROWSER || '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const srv = spawn('node', ['server/index.js'], { windowsHide: true, env: { ...process.env, PORT, HTTPS: '0', DATA_DIR: DIR, RTC_PORT: '41080', RTC_IPS: '127.0.0.1' }, stdio: 'ignore' });
for (let i = 0; i < 150; i++) { try { await fetch(BASE + '/api/server-info'); break; } catch { await sleep(200); } }
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); const me = await call(r.token, 'PATCH', '/me', {}); return { tok: r.token, id: me.id, name: n }; };
// mensagens do Beto direto no banco (pela API o limite de envio segura em 5), depois da última de TODOS os canais: o id é
// único no banco inteiro (a 1ª versão partia da última do canal e repetia o id de outra conversa numa máquina rápida).
// Os ids (ms*1000, como o newId do servidor) ficam até n ms "no futuro": no fim, espera o relógio passar do último. Sem
// isso, a mensagem que o servidor cria logo depois (a da Ana) podia ganhar um id já usado e falhar com "Erro interno";
// sem ela, o "entrou no servidor." do Beto virava a 11ª não lida (falhava às vezes no CI, nas máquinas mais rápidas).
async function insert(cid, author, n, text) {
  const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(DIR + '/resenha.db');
  const last = BigInt(db.prepare('SELECT id FROM messages ORDER BY length(id) DESC, id DESC LIMIT 1').get()?.id || Date.now() * 1000), t0 = Date.now();
  const ins = db.prepare("INSERT INTO messages(id, channel_id, author_id, content, created_at, attachments) VALUES(?,?,?,?,?, '[]')");
  for (let i = 1; i <= n; i++) ins.run(String(last + BigInt(i * 1000)), cid, author, text(i), t0 + i);
  db.close();
  const ate = Number((last + BigInt(n * 1000)) / 1000n); // ms do último id gravado
  while (Date.now() <= ate) await sleep(ate - Date.now() + 1);
}
const browser = await puppeteer.launch({ executablePath: EXE, headless: 'new', args: ['--no-sandbox'] });
try {
  const A = await reg('ana'), B = await reg('beto');
  const g = await call(A.tok, 'POST', '/guilds', { name: 'Turma' }), code = (await call(A.tok, 'POST', `/guilds/${g.id}/invites`)).code;
  await call(B.tok, 'POST', '/invites/' + code);
  const longo = await call(A.tok, 'POST', `/guilds/${g.id}/channels`, { name: 'longo', type: 0 });
  const txt = await (async () => { const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(DIR + '/resenha.db'); const r = db.prepare('SELECT id FROM channels WHERE guild_id=? AND type=0 AND id<>? ORDER BY position LIMIT 1').get(g.id, longo.id); db.close(); return r.id; })();
  // DM nova: o Beto manda 20 mensagens curtas para a Ana (a 1ª pela API, para a conversa existir dos dois lados)
  const dm = await call(B.tok, 'POST', '/dms', { user_id: A.id });
  await call(B.tok, 'POST', `/channels/${dm.id}/messages`, { content: 'oi 1' });
  await insert(dm.id, B.id, 19, i => `oi ${i + 1}`);
  const vista = await call(A.tok, 'POST', `/channels/${txt}/messages`, { content: 'última que a Ana viu' });
  ok(!!vista.id, 'a mensagem da Ana entra (sem id repetido com as gravadas no banco)', vista.id ? undefined : vista);
  await insert(txt, B.id, 10, i => `canal ${i}`);
  await insert(longo.id, B.id, 150, i => `longa ${i}\nsegunda linha\nterceira linha`);
  await sleep(300);

  const ctx = await browser.createBrowserContext(), pa = await ctx.newPage(); await pa.setViewport({ width: 1280, height: 860, deviceScaleFactor: 1 });
  pa.on('pageerror', e => { console.log('PAGEERR', e.message); fails++; });
  await pa.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, A.tok);
  await pa.goto(BASE); await pa.waitForSelector('#rail .rail-wrap', { timeout: 120000 }); await sleep(800);
  const state = () => pa.evaluate(() => {
    const box = document.querySelector('#msgs'), sep = box?.querySelector(':scope > .newsep'), next = sep?.nextElementSibling;
    const r = next?.getBoundingClientRect(), br = box?.getBoundingClientRect();
    return { bar: document.querySelector('#resume-bar')?.textContent || null, sep: !!sep, next: next?.querySelector('.body')?.textContent?.trim() || null,
      inView: !!r && r.top >= br.top && r.top <= br.bottom, gap: box ? Math.round(box.scrollHeight - box.scrollTop - box.clientHeight) : null,
      far: document.querySelector('#detached-bar')?.textContent || null };
  });

  // ---------- 1) DM nova com 20 não lidas ----------
  ok((await pa.evaluate((c) => window.__lc.S.unread[c]?.count, dm.id)) === 20, 'READY traz as 20 não lidas da DM');
  await pa.evaluate((c) => window.__lc.go('@me', c), dm.id); await sleep(1200);
  let s = await state();
  ok(/20 mensagens novas/.test(s.bar || ''), 'DM: a tarja aparece mesmo com a 1ª não lida à vista', s);
  ok(s.sep && s.next === 'oi 1' && s.inView, 'DM: a linha "Novas" aparece antes da 1ª mensagem da conversa', s);
  await pa.screenshot({ path: `${OUT}/01-dm-tarja-e-linha.png` });
  await sleep(2000); s = await state();
  ok(!!s.bar, 'DM: a tarja continua lá (o chat abriu no fim e a pessoa ainda não rolou)', s);
  await pa.click('#resume-bar .ibtn'); await sleep(200);
  ok(!(await state()).bar, 'DM: o X fecha a tarja');

  // ---------- 2) canal com a 1ª não lida à vista ----------
  await pa.evaluate((gid, c) => window.__lc.go(gid, c), g.id, txt); await sleep(1200);
  s = await state();
  ok(/10 mensagens novas/.test(s.bar || '') && s.sep && s.next === 'canal 1' && s.inView, 'canal: tarja e linha "Novas" com a 1ª não lida à vista', s);  await pa.screenshot({ path: `${OUT}/02-canal-tarja-e-linha.png` });

  // ---------- 3) voltar de outra janela com o canal aberto ----------
  await pa.evaluate(() => { document.hasFocus = () => false; window.dispatchEvent(new Event('blur')); });
  for (let i = 1; i <= 3; i++) { await call(B.tok, 'POST', `/channels/${txt}/messages`, { content: `volta ${i}` }); await sleep(250); }
  await sleep(1000);
  const un = await pa.evaluate((c) => window.__lc.S.unread[c], txt);
  ok(un?.count === 3 && !!un.first_id, 'janela em segundo plano: as 3 que chegaram contam como não lidas', un);
  await pa.evaluate(() => { delete document.hasFocus; window.dispatchEvent(new Event('focus')); }); await sleep(600);
  s = await state();
  ok(/3 mensagens novas/.test(s.bar || '') && s.sep && s.next === 'volta 1', 'ao voltar para a janela: tarja e linha "Novas" antes da 1ª que chegou', s);
  ok(!(await pa.evaluate((c) => window.__lc.S.unread[c], txt)), 'e o canal é marcado como lido');
  await pa.screenshot({ path: `${OUT}/03-volta-da-janela.png` });

  // ---------- 4) canal longo: rolar mais de 2 telas acima do fim ----------
  await pa.evaluate((gid, c) => window.__lc.go(gid, c), g.id, longo.id); await sleep(1500);
  s = await state();
  ok(/99\+ mensagens novas/.test(s.bar || '') && s.gap < 8 && !s.far, 'canal longo abre no fim, com a tarja e sem a barra do presente', s);
  const box = await pa.$eval('#msgs', e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: e.clientHeight }; });
  await pa.mouse.move(box.x, box.y);
  const up = async () => { await pa.mouse.wheel({ deltaY: -Math.round(box.h * 3) }); await sleep(700); return state(); };
  s = await up();
  ok(s.gap > 2 * box.h && /antigas/.test(s.far || '') && /Ir para o presente/.test(s.far || ''), '3 telas acima do fim: aparece "Ir para o presente"', s);
  ok(!!s.bar, 'subir não tira a tarja', s);
  await pa.screenshot({ path: `${OUT}/04-rolou-3-telas.png` });
  await pa.mouse.wheel({ deltaY: Math.round(box.h * 8) }); await sleep(700); s = await state();
  ok(s.gap < 8 && !s.far && !s.bar, 'rolando de volta até o fim: a barra e a tarja somem', s);
  s = await up();
  ok(/Ir para o presente/.test(s.far || ''), 'subindo de novo, a barra volta', s);
  const before = await pa.evaluate((c) => { window.__lst = window.__lc.S.messages.get(c); return window.__lst.length; }, longo.id);
  await pa.evaluate(() => [...document.querySelectorAll('#detached-bar button')].find(b => /presente/.test(b.textContent)).click()); await sleep(700);
  s = await state();
  const same = await pa.evaluate((c) => window.__lc.S.messages.get(c) === window.__lst, longo.id);
  ok(s.gap < 8 && !s.far && same, 'o botão leva ao fim sem recarregar e a barra some', { ...s, before, same });
  await pa.screenshot({ path: `${OUT}/05-no-presente.png` });
} catch (e) { console.log('ERRO', e); fails++; }
finally { await browser.close(); srv.kill(); console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); setTimeout(() => process.exit(fails ? 1 : 0), 300); }
