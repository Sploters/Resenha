// Imagens só quando aparecem (polimento, etapa 3, item 1; benchmark, não é teste da suíte). Num servidor de teste local,
// um canal com 150 mensagens: 30 emojis do servidor diferentes, 20 vídeos (capa vinda do servidor) e 10 convites com
// banner, espalhados pelo histórico. Abre o canal (fica no fim, como sempre) e conta quantas imagens a página pediu de
// cada tipo e quantas estão de fato perto da tela. Antes da etapa, as capas dos vídeos, os emojis e os banners dos
// convites vinham todos, até os de centenas de mensagens acima.
// Uso: BROWSER=... node scripts/imagens-visiveis-bench.mjs
import puppeteer from 'puppeteer-core';
import zlib from 'node:zlib';
import { ownServer } from './test-server.mjs';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = await ownServer('imgvis', 3394, 41394, { DISCOVER_OFF: '1', RTC: '0' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json().catch(() => ({})));
const upload = (tok, name, type, body) => fetch(`${BASE}/api/upload?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': type }, body }).then(r => r.json());
// PNG 32×32 de uma cor só (cada emoji com uma cor: arquivos diferentes)
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const png = (r, g, b) => { const W = 32, raw = Buffer.alloc((W * 3 + 1) * W); for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) raw.set([r, g, b], y * (W * 3 + 1) + 1 + x * 3);
  const ih = Buffer.alloc(13); ih.writeUInt32BE(W, 0); ih.writeUInt32BE(W, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); };
const reg = async (n) => { const r = await call('', 'POST', '/register', { username: n, password: 'Teste.senha-123' }); await call(r.token, 'PATCH', '/me', {}); return r.token; };
const ana = await reg('ana'), bia = await reg('bia');
const g = await call(ana, 'POST', '/guilds', { name: 'Turma' });
const inv = (await call(ana, 'POST', `/guilds/${g.id}/invites`, {})).code; await call(bia, 'POST', `/invites/${inv}`);
// banner do servidor (aparece no cartão do convite)
const ban = await upload(ana, 'banner.png', 'image/png', png(200, 40, 40)); await call(ana, 'PATCH', `/guilds/${g.id}`, { banner: ban.url });
const emojis = [];
for (let i = 0; i < 30; i++) { const up = await upload(ana, `e${i}.png`, 'image/png', png(i * 8, 255 - i * 8, (i * 37) % 256)); const em = await call(ana, 'POST', `/guilds/${g.id}/emojis`, { name: 'em' + i, url: up.url }); if (em.id) emojis.push({ ...em, file: up.url }); }
const videos = [];
for (let i = 0; i < 20; i++) { const up = await upload(ana, `v${i}.mp4`, 'video/mp4', Buffer.concat([Buffer.from('fake-video-' + i), Buffer.alloc(2048, i)])); if (up.url) videos.push(up); }
const chs = (await call(ana, 'GET', `/guilds/${g.id}/channels`)), ch = (Array.isArray(chs) ? chs : chs.channels || []).find(c => c.type === 0).id;
for (let i = 0; i < 150; i++) {
  const body = { content: `mensagem ${i} com um pouco de texto` };
  if (i % 5 === 0 && emojis[i / 5]) body.content += ` <:${emojis[i / 5].name}:${emojis[i / 5].id}>`;
  if (i % 15 === 7) body.content += ` https://resenha.local/invite/${inv}`;
  if (i % 7 === 3 && videos[(i - 3) / 7]) body.attachments = [videos[(i - 3) / 7]];
  const r = await call(i % 2 ? ana : bia, 'POST', `/channels/${ch}/messages`, body); if (!r.id) { await sleep(1500); i--; }
}
console.log("  mensagens prontas", emojis.length, "emojis");
const b = await puppeteer.launch({ executablePath: process.env.BROWSER, headless: true, args: ['--no-sandbox', '--use-fake-device-for-media-stream'] });
try {
  const rows = [];
  for (let run = 0; run < 3; run++) {
    const ctx = await b.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: 1440, height: 900 });
    const errs = []; p.on('pageerror', e => errs.push(e.message)); const reqs = []; p.on('request', r => { const u = new URL(r.url()); if (u.origin === BASE) reqs.push(u.pathname + u.search); });
    await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana);
    await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap', { timeout: 60000 });
    await p.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, ch); await p.waitForSelector('#msgs .msg', { timeout: 60000 }); await sleep(4000);
    const vis = await p.evaluate(() => { const H = innerHeight, near = (e) => { const r = e.getBoundingClientRect(); return r.bottom > -100 && r.top < H + 100; };
      return { emoji: [...document.querySelectorAll('#msgs img.cemoji')].filter(near).length, emojiTotal: document.querySelectorAll('#msgs img.cemoji').length,
        video: [...document.querySelectorAll('#msgs video')].filter(near).length, videoTotal: document.querySelectorAll('#msgs video').length,
        convite: [...document.querySelectorAll('#msgs .ivbanner')].filter(near).length, conviteTotal: document.querySelectorAll('#msgs .ivbanner').length,
        msgs: document.querySelectorAll('#msgs .msg').length, comVideo: [...document.querySelectorAll('#msgs .msg')].filter(m => m.querySelector('.attach')).length };
    });
    const ids = new Set(emojis.map(e => e.file?.split('/')[2]).filter(Boolean));
    const emojiReq = new Set(reqs.filter(u => u.startsWith('/files/') && [...ids].some(id => u.includes(id))).map(u => u.split('?')[0])).size;
    const capaReq = reqs.filter(u => u.startsWith('/thumbs/')).length;
    const bannerReq = reqs.filter(u => u.includes(ban.url.split('/')[2])).length;
    rows.push({ erros: errs.length, emojiPedidos: emojiReq, capasPedidas: capaReq, bannersPedidos: bannerReq, ...vis });
    await ctx.close();
  }
  console.log(JSON.stringify({ rodadas: rows }));
  // rolando para cima: tudo o que passou pela tela carregou (capa no vídeo, emoji com imagem, banner no convite)
  { const ctx = await b.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: 1440, height: 900 });
    await p.evaluateOnNewDocument((t) => { localStorage.lc_token = t; }, ana);
    await p.goto(BASE); await p.waitForSelector('#rail .rail-wrap', { timeout: 60000 });
    await p.evaluate((gid, cid) => window.__lc.go(gid, cid), g.id, ch); await p.waitForSelector('#msgs .msg', { timeout: 60000 }); await sleep(1500);
    for (let k = 0, zero = 0; k < 150 && zero < 4; k++) { const top = await p.evaluate(() => { const m = document.querySelector('#msgs'); m.scrollTop = Math.max(0, m.scrollTop - 400); return m.scrollTop; }); await sleep(300); zero = top ? 0 : zero + 1; } // no topo, o chat busca as mais antigas: segue até parar
    await sleep(1500);
    // o que já passou pela tela (da posição atual para baixo) tem que estar carregado; o que está acima ainda não passou
    console.log(JSON.stringify({ jaPassaramPelaTela: await p.evaluate(() => { const seen = (e) => e.getBoundingClientRect().bottom > -100, cnt = (l, f) => { const a = [...document.querySelectorAll(l)].filter(seen); return a.filter(f).length + '/' + a.length; };
      return { capas: cnt('#msgs .attach video', v => v.getAttribute('poster')), emojis: cnt('#msgs img.cemoji', i => i.complete && i.naturalWidth > 0), banners: cnt('#msgs .ivbanner', e => e.style.backgroundImage) }; }) }));
    await ctx.close(); }
} catch (e) { console.log('ERRO', e.message); } finally { await b.close(); process.exit(0); }
