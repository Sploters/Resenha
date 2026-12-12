// Clipes como arquivos normais em Vídeos\Resenha\<Jogo>\<título>.webm (app do Windows). A página (public/clipfolder.js)
// manda os pedaços do vídeo; aqui o arquivo é gravado, conferido e só então dado como guardado.
//
// A página NUNCA manda um caminho: ela manda o nome do jogo e do clipe (limpos aqui) e recebe um número (id). O registro
// clipes-arquivos.json, na pasta de dados do app, liga cada id ao arquivo e ao endereço do servidor que o criou: a página
// de outro servidor não lê, não apaga e nem sabe que o arquivo existe. Antes de cada uso o caminho de verdade (sem atalhos
// de pasta) é conferido: fora de Vídeos\Resenha, nada acontece.
// Gravação: vai para um arquivo provisório (~<id>.parcial), é fechada no disco, relida e comparada (tamanho e SHA-256) com
// o que a página mandou; só depois ganha o nome final. Se o app fechar no meio, o provisório é apagado na próxima abertura.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');

const RESERVE = 300 * 1048576; // sempre sobra isto no disco
const MAX_SIZE = 4 * 1024 ** 3, CHUNK = 8 * 1048576, ID_RE = /^[0-9a-f]{24}$/, PART_RE = /^~[0-9a-f]{24}\.parcial$/;
const EBML = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]); // começo de todo WebM

// nome de pasta ou de arquivo que o Windows aceita: sem caracteres proibidos nem invisíveis, sem ponto ou espaço nas
// pontas, sem os nomes reservados (CON, NUL, COM1…, com ou sem extensão) e com tamanho limitado
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\s*\..*|\s*)$/i;
function cleanName(s, fallback, max = 80) {
  let n = String(s ?? '').normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/gu, '').replace(/[/\\:|]/g, '-').replace(/[<>"?*]/g, '').replace(/\s+/g, ' ');
  n = [...n].slice(0, max).join('').replace(/^[\s.~]+|[\s.]+$/g, '');
  if (!n) return fallback;
  return RESERVED.test(n) ? '_' + n : n;
}

// dirs: { root: () => Vídeos\Resenha, index: () => caminho do registro }; trash(caminho): manda para a Lixeira
function createClipStore({ root, index, trash, log = () => { }, freeBytes }) {
  const free = freeBytes || (async (dir) => { const s = await fsp.statfs(dir); return s.bavail * s.bsize; });
  const open = new Map(); // gravações em andamento: id -> { fh, part, size, got, hash, origin, ... }
  let reg = null, chain = Promise.resolve();
  const one = (fn) => { const p = chain.then(fn); chain = p.catch(() => { }); return p; }; // uma operação de disco por vez

  // ---------- registro ----------
  function load() {
    if (reg) return reg;
    reg = new Map();
    try { for (const [id, c] of Object.entries(JSON.parse(fs.readFileSync(index(), 'utf8')).clips)) if (ID_RE.test(id) && typeof c?.rel === 'string' && typeof c.origin === 'string') reg.set(id, c); }
    catch (e) { if (e.code !== 'ENOENT') { log('clipes: registro ilegível, começa outro', e.message); try { fs.renameSync(index(), index() + '.ruim'); } catch { /* fica onde está */ } } }
    return reg;
  }
  async function save() {
    const f = index(), tmp = f + '.novo';
    await fsp.mkdir(path.dirname(f), { recursive: true });
    const fh = await fsp.open(tmp, 'w'); try { await fh.writeFile(JSON.stringify({ v: 1, clips: Object.fromEntries(load()) })); await fh.sync(); } finally { await fh.close(); }
    await retry(() => fsp.rename(tmp, f));
  }
  // antivírus e indexador seguram um arquivo recém-gravado por um instante
  async function retry(fn) { for (let i = 0; ; i++) try { return await fn(); } catch (e) { if (i >= 5 || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e; await new Promise(r => setTimeout(r, 150 * (i + 1))); } }

  // ---------- caminhos ----------
  const within = (base, p) => { const r = path.relative(base, p); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
  async function realRoot() { await fsp.mkdir(root(), { recursive: true }); return fsp.realpath(root()); }
  // pasta do jogo, criada se preciso; lança se for um atalho para fora
  async function gameDir(folder) {
    const base = await realRoot(), dir = path.join(base, folder); if (path.dirname(dir) !== base) throw new Error('pasta inválida');
    await fsp.mkdir(dir, { recursive: true }); const real = await fsp.realpath(dir); if (!within(base, real)) throw new Error('a pasta do jogo aponta para fora de Vídeos\\Resenha');
    return real;
  }
  // "Jogo\arquivo.webm" do registro → caminho conferido de um arquivo comum dentro da raiz; null se não existe ou saiu dela
  const splitRel = (rel) => { const p = String(rel).split('\\'); return p.length === 2 && /\.webm$/i.test(p[1]) && !p.some(x => !x || x === '.' || x === '..' || /[/\\:\0]/.test(x)) ? p : null; };
  async function fileOf(rel) {
    const parts = splitRel(rel); if (!parts) return null;
    try {
      const base = await fsp.realpath(root()), p = path.join(base, ...parts), real = await fsp.realpath(p), st = await fsp.lstat(p);
      return within(base, real) && st.isFile() ? { path: real, size: st.size } : null;
    } catch (e) { if (['ENOENT', 'ENOTDIR'].includes(e.code)) return null; throw e; }
  }
  async function shaOf(file) { const h = crypto.createHash('sha256'); for await (const b of fs.createReadStream(file, { highWaterMark: 1 << 20 })) h.update(b); return h.digest('hex'); }
  function baseName(dir, title) { const room = Math.min(80, 235 - dir.length); if (room < 12) throw new Error('o caminho da pasta Vídeos é longo demais'); return cleanName(title, 'Clipe', room); }
  // reserva um nome livre (cria vazio, sem nunca passar por cima de outro arquivo): título.webm, título (2).webm…
  async function reserve(dir, base) {
    for (let i = 1; i < 1000; i++) { const p = path.join(dir, base + (i > 1 ? ` (${i})` : '') + '.webm'); try { await (await fsp.open(p, 'wx')).close(); return p; } catch (e) { if (e.code !== 'EEXIST') throw e; } }
    throw new Error('nomes demais iguais');
  }
  const relOf = (p) => path.basename(path.dirname(p)) + '\\' + path.basename(p);
  const mine = (origin, id) => { const c = ID_RE.test(String(id)) ? load().get(String(id)) : null; return c && c.origin === origin ? c : null; };
  const fail = (e) => { log('clipes:', e.code || '', e.message); return { ok: false, why: e.code === 'ENOSPC' || e.why === 'espaco' ? 'espaco' : 'erro', msg: e.code ? 'o Windows não deixou usar a pasta (' + e.code + ')' : e.message }; };
  async function drop(id) { const w = open.get(id); if (!w) return; open.delete(id); try { await w.fh.close(); } catch { /* já fechado */ } await fsp.rm(w.part, { force: true }).catch(() => { }); }

  // ---------- o que a página pode pedir (origin = endereço da página, conferido no main.js) ----------
  return {
    cleanName,
    // key: identifica o clipe na página. Se ele já foi gravado (o app fechou antes de a página anotar), devolve o mesmo arquivo
    begin: (origin, o) => one(async () => {
      try {
        const size = Number(o?.size), key = String(o?.key || '').slice(0, 80); if (!(Number.isInteger(size) && size > 4 && size <= MAX_SIZE) || !key) throw new Error('clipe inválido');
        for (const [id, w] of open) if (w.origin === origin) await drop(id); // a página recarregou no meio de outra gravação
        for (const [id, c] of load()) if (c.origin === origin && c.key === key && c.size === size) { const f = await fileOf(c.rel); if (f && f.size === size && await shaOf(f.path) === c.sha) return { ok: true, done: { id, rel: c.rel, sha: c.sha } }; }
        const base = await realRoot(); if (await free(base) < size + RESERVE) throw Object.assign(new Error('sem espaço no disco'), { why: 'espaco' });
        const id = crypto.randomBytes(12).toString('hex'), part = path.join(base, `~${id}.parcial`), fh = await fsp.open(part, 'wx');
        open.set(id, { fh, part, size, got: 0, hash: crypto.createHash('sha256'), origin, key, folder: cleanName(o.folder, 'Outros', 60), title: String(o.title || '') });
        return { ok: true, id };
      } catch (e) { return fail(e); }
    }),
    write: (origin, id, bytes) => one(async () => {
      const w = open.get(String(id)); if (!w || w.origin !== origin) return { ok: false, why: 'erro', msg: 'gravação encerrada' };
      try {
        const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (!b.length || b.length > CHUNK || w.got + b.length > w.size) throw new Error('pedaço inválido');
        if (!w.got && (b.length < 4 || !b.subarray(0, 4).equals(EBML))) throw new Error('o clipe não é um WebM');
        let off = 0; while (off < b.length) off += (await w.fh.write(b, off, b.length - off, w.got + off)).bytesWritten;
        w.hash.update(b); w.got += b.length; return { ok: true };
      } catch (e) { await drop(String(id)); return fail(e); }
    }),
    // fecha no disco, relê, compara e só então dá o nome final e anota no registro
    finish: (origin, id) => one(async () => {
      id = String(id); const w = open.get(id); if (!w || w.origin !== origin) return { ok: false, why: 'erro', msg: 'gravação encerrada' };
      let final = null;
      try {
        if (w.got !== w.size) throw new Error('faltou um pedaço do clipe');
        await w.fh.sync(); await w.fh.close();
        const sha = w.hash.digest('hex'), st = await fsp.stat(w.part);
        if (st.size !== w.size || await shaOf(w.part) !== sha) throw new Error('o arquivo gravado não confere');
        const dir = await gameDir(w.folder); final = await reserve(dir, baseName(dir, w.title)); await retry(() => fsp.rename(w.part, final));
        load().set(id, { origin, rel: relOf(final), size: w.size, sha, key: w.key }); await save();
        open.delete(id); return { ok: true, id, rel: relOf(final), sha };
      } catch (e) { load().delete(id); if (final) await fsp.rm(final, { force: true }).catch(() => { }); await drop(id); return fail(e); }
    }),
    abort: (origin, id) => one(async () => { if (open.get(String(id))?.origin === origin) await drop(String(id)); return true; }),
    // lista: [{ id, rel, size, sha }] da página → { id: { size, rel } } dos que existem. Registro perdido: volta a valer o
    // arquivo cujo conteúdo é o que a página guardou
    stat: (origin, list) => one(async () => {
      const out = {}; let dirty = false;
      for (const x of (Array.isArray(list) ? list : []).slice(0, 5000)) {
        const id = String(x?.id); if (!ID_RE.test(id)) continue;
        let c = mine(origin, id); const f = await fileOf(c ? c.rel : x.rel).catch(() => null); if (!f) continue;
        if (!c && !load().has(id) && f.size === x.size && typeof x.sha === 'string' && await shaOf(f.path) === x.sha) { load().set(id, c = { origin, rel: String(x.rel), size: f.size, sha: x.sha, key: '' }); dirty = true; }
        if (c) out[id] = { size: f.size, rel: c.rel };
      }
      if (dirty) await save().catch((e) => log('clipes: registro não gravou', e.message));
      return out;
    }),
    read: async (origin, id, off, len) => {
      const c = mine(origin, id), f = c && await fileOf(c.rel).catch(() => null); off = Number(off); len = Number(len);
      if (!f || !Number.isInteger(off) || off < 0 || !(len > 0 && len <= CHUNK)) return null;
      const fh = await fsp.open(f.path, 'r').catch(() => null); if (!fh) return null;
      try { const b = Buffer.alloc(Math.min(len, Math.max(0, f.size - off))); let n = 0; while (n < b.length) { const r = await fh.read(b, n, b.length - n, off + n); if (!r.bytesRead) break; n += r.bytesRead; } return new Uint8Array(b.buffer, b.byteOffset, n); }
      catch { return null; } finally { await fh.close(); }
    },
    rename: (origin, id, title) => one(async () => {
      const c = mine(origin, id), f = c && await fileOf(c.rel).catch(() => null); if (!f) return { ok: false, why: 'sumiu' };
      let to = null;
      try {
        const dir = path.dirname(f.path), want = baseName(dir, title), cur = path.basename(f.path, '.webm'), low = (s) => s.toLowerCase(); if (cur === want) return { ok: true, rel: c.rel };
        // só maiúsculas mudaram: é o mesmo arquivo para o Windows. "Título (2)" volta a ser "Título" se o outro já saiu
        if (low(cur) === low(want)) { const p = path.join(dir, want + '.webm'); await retry(() => fsp.rename(f.path, p)); c.rel = relOf(p); await save(); return { ok: true, rel: c.rel }; }
        to = await reserve(dir, want); if (low(cur.replace(/ \(\d+\)$/, '')) === low(want) && path.basename(to, '.webm') !== want) { await fsp.rm(to, { force: true }); return { ok: true, rel: c.rel }; }
        await retry(() => fsp.rename(f.path, to)); c.rel = relOf(to); await save(); return { ok: true, rel: c.rel }; }
      catch (e) { if (to && c.rel !== relOf(to)) await fsp.rm(to, { force: true }).catch(() => { }); return fail(e); }
    }),
    // tira da lista e manda o arquivo para a Lixeira. Arquivo que a pessoa já apagou: só tira da lista
    remove: (origin, id) => one(async () => {
      const c = mine(origin, id); if (!c) return { ok: true, gone: true };
      try { const f = await fileOf(c.rel); if (f) await trash(f.path); load().delete(String(id)); await save(); return { ok: true }; } catch (e) { return { ...fail(e), msg: 'o arquivo está em uso ou o Windows não deixou apagar' }; }
    }),
    pathOf: async (origin, id) => { const c = mine(origin, id), f = c && await fileOf(c.rel).catch(() => null); return f ? f.path : null; },
    rootDir: () => realRoot(),
    // na abertura: apaga os provisórios que sobraram de um fechamento no meio (o clipe continua guardado no app). Se o
    // registro já dava o clipe como pronto e a troca de nome não chegou ao disco (queda de luz), termina a troca
    sweep: () => one(async () => {
      try {
        const base = await fsp.realpath(root());
        for (const n of await fsp.readdir(base)) {
          const id = n.slice(1, 25); if (!PART_RE.test(n) || open.has(id)) continue;
          const p = path.join(base, n), c = load().get(id);
          const f = c && await fileOf(c.rel), to = c && splitRel(c.rel);
          if (to && f?.size !== c.size) { if ((await fsp.stat(p)).size === c.size && await shaOf(p) === c.sha) { const dir = await gameDir(to[0]); await retry(() => fsp.rename(p, path.join(dir, to[1]))); } continue; }
          await fsp.rm(p, { force: true });
        }
      } catch (e) { if (e.code !== 'ENOENT') log('clipes: limpeza', e.message); }
    }),
  };
}

// liga os pedidos da página: só da janela principal, do quadro principal e na origem do servidor aberto
function wireClipStore({ ipcMain, shell, store, originOf }) {
  const on = (ch, fn) => ipcMain.handle('clips-' + ch, async (e, ...a) => { const o = originOf(e); return o ? fn(o, ...a) : null; });
  on('begin', (o, x) => store.begin(o, x));
  on('write', (o, id, b) => (ArrayBuffer.isView(b) ? store.write(o, id, b) : { ok: false, why: 'erro', msg: 'pedaço inválido' }));
  on('finish', (o, id) => store.finish(o, id)); on('abort', (o, id) => store.abort(o, id));
  on('stat', (o, l) => store.stat(o, l)); on('read', (o, id, off, len) => store.read(o, id, off, len));
  on('rename', (o, id, t) => store.rename(o, id, t)); on('remove', (o, id) => store.remove(o, id));
  // mostra o arquivo no Explorador; sem id (ou se ele sumiu), abre a pasta
  on('show', async (o, id) => { const p = id && await store.pathOf(o, id); if (p) { shell.showItemInFolder(p); return true; } try { return !(await shell.openPath(await store.rootDir())); } catch { return false; } });
  store.sweep();
}

module.exports = { createClipStore, wireClipStore, cleanName };
