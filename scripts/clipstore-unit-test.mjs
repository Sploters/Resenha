// Clipes como arquivos em Vídeos\Resenha\<Jogo> (desktop/clipstore.js), sem Electron: nomes, conferência do arquivo
// gravado, fechamento no meio, disco cheio, caminhos fora da pasta, servidor diferente, renomear e apagar.
// Uso: node scripts/clipstore-unit-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const { createClipStore, cleanName } = createRequire(import.meta.url)('../desktop/clipstore.js');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m, { a, b });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clips-')), root = path.join(tmp, 'Vídeos', 'Resenha'), index = path.join(tmp, 'dados', 'clipes-arquivos.json'), lixo = path.join(tmp, 'lixeira');
fs.mkdirSync(lixo);
const O = 'https://a.exemplo', P = 'https://b.exemplo'; let space = 1e12, trashFail = false;
const mk = () => createClipStore({ root: () => root, index: () => index, freeBytes: async () => space, trash: async (p) => { if (trashFail) throw Object.assign(new Error('em uso'), { code: 'EBUSY' }); fs.renameSync(p, path.join(lixo, crypto.randomUUID() + '-' + path.basename(p))); } });
let s = mk();
const webm = (n) => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), crypto.randomBytes(n)]), sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const tree = () => (fs.existsSync(root) ? fs.readdirSync(root, { recursive: true }).map(String).filter(f => fs.statSync(path.join(root, f)).isFile()).map(f => f.replace(/\//g, '\\')).sort() : []);
async function put(data, o = {}, org = O) { const b = await s.begin(org, { key: 'k' + crypto.randomUUID(), folder: 'VALORANT', title: 'Ace', size: data.length, ...o }); if (!b.ok || b.done) return b; for (let i = 0; i < data.length; i += 70000) { const r = await s.write(org, b.id, new Uint8Array(data.subarray(i, i + 70000))); if (!r.ok) return r; } return s.finish(org, b.id); }

// ---------- nomes ----------
for (const [a, b] of [['Ace na B', 'Ace na B'], ['beto — 12/12 01:30', 'beto — 12-12 01-30'], ['a<b>c:"d"?*|e', 'abc-d-e'], ['../../Windows', '-..-Windows'], ['..\\..\\x', '-..-x'], ['CON', '_CON'], ['con.txt', '_con.txt'], ['Nul .x', '_Nul .x'], ['COM1', '_COM1'], ['LPT²', '_LPT²'], ['CONIN$', '_CONIN$'], ['COMBO', 'COMBO'], ['fim...  ', 'fim'], ['  .oculto', 'oculto'], ['', 'Clipe'], ['???', 'Clipe'], [null, 'Clipe'], ['a‮gnp.exe', 'agnp.exe'], ['tab\tlinha\n', 'tablinha'], ['~$x', '$x'], ['é', 'é']]) eq(cleanName(a, 'Clipe'), b, `nome ${JSON.stringify(a)}`);
ok([...cleanName('😀'.repeat(300), 'x')].length === 80 && !/�/.test(Buffer.from(cleanName('😀'.repeat(300), 'x')).toString()), 'nome comprido corta sem partir emoji');

// ---------- gravar, conferir e ler ----------
const A = webm(200000), a = await put(A, { title: 'Ace: na/B' });
ok(a.ok && a.rel === 'VALORANT\\Ace- na-B.webm' && a.sha === sha(A), 'grava em <Jogo>\\<título>.webm', a); ok(fs.readFileSync(path.join(root, 'VALORANT', 'Ace- na-B.webm')).equals(A), 'o arquivo é igual ao clipe'); eq(tree(), ['VALORANT\\Ace- na-B.webm'], 'não sobra provisório');
const back = Buffer.concat([await s.read(O, a.id, 0, 150000), await s.read(O, a.id, 150000, 150000)]); ok(back.equals(A), 'lê de volta em pedaços'); ok((await s.read(O, a.id, 999999, 10)).length === 0 && await s.read(O, a.id, -1, 10) === null && await s.read(O, a.id, 0, 1e9) === null, 'leitura fora do arquivo ou grande demais');
const a2 = await put(webm(50), { title: 'Ace: na/B' }); eq(a2.rel, 'VALORANT\\Ace- na-B (2).webm', 'nome repetido ganha (2), sem passar por cima');
const r1 = await put(webm(50), { folder: '..\\..\\fora', title: '..\\..\\..\\x' }); ok(r1.ok && tree().includes(r1.rel) && !fs.existsSync(path.join(tmp, 'fora')), 'nome de jogo com ..\\ fica dentro da pasta', r1.rel);
const r2 = await put(webm(50), { folder: 'NUL', title: 'aux' }); eq(r2.rel, '_NUL\\_aux.webm', 'nomes reservados do Windows'); const r3 = await put(webm(50), { folder: '', title: '' }); eq(r3.rel, 'Outros\\Clipe.webm', 'sem jogo e sem título');

// ---------- recusas: nada fica gravado ----------
const before = tree();
ok(!(await put(Buffer.from('MZ isto não é vídeo'))).ok, 'recusa o que não é WebM'); ok(!(await s.begin(O, { key: 'x', size: 0 })).ok && !(await s.begin(O, { key: 'x', size: 5e12 })).ok && !(await s.begin(O, { size: 100 })).ok && !(await s.begin(O)).ok, 'recusa pedidos malformados');
let b = await s.begin(O, { key: 'curto', folder: 'J', title: 't', size: 1000 }); await s.write(O, b.id, new Uint8Array(webm(96))); ok(!(await s.finish(O, b.id)).ok, 'faltou um pedaço: não grava');
b = await s.begin(O, { key: 'longo', folder: 'J', title: 't', size: 50 }); ok(!(await s.write(O, b.id, new Uint8Array(webm(96)))).ok, 'pedaço a mais: não grava');
space = 1000; eq((await put(webm(50))).why, 'espaco', 'disco cheio avisa'); space = 1e12;
// o disco gravou errado: a releitura percebe
b = await s.begin(O, { key: 'ruim', folder: 'J', title: 't', size: 104 }); await s.write(O, b.id, new Uint8Array(webm(100))); { const f = path.join(root, `~${b.id}.parcial`), x = fs.readFileSync(f); x[50] ^= 1; fs.writeFileSync(f, x); } ok(!(await s.finish(O, b.id)).ok, 'arquivo gravado diferente do clipe: não vale');
eq(tree(), before, 'nenhuma recusa deixou arquivo');

// ---------- fechou no meio ----------
const K = webm(300), k1 = await put(K, { key: 'clipe1:0', title: 'Meio' }); s = mk(); const k2 = await s.begin(O, { key: 'clipe1:0', folder: 'VALORANT', title: 'Meio', size: K.length }); ok(k2.ok && k2.done?.id === k1.id && k2.done.sha === sha(K), 'gravou e fechou antes de a página anotar: acha o mesmo arquivo', k2);
b = await s.begin(O, { key: 'z', folder: 'J', title: 't', size: 5000 }); await s.write(O, b.id, new Uint8Array(webm(96))); fs.writeFileSync(path.join(root, 'meu.parcial'), 'x'); fs.writeFileSync(path.join(root, 'VALORANT', 'da pessoa.webm'), 'x');
s = mk(); await s.sweep(); ok(!tree().some(f => f.startsWith('~')) && tree().includes('meu.parcial') && tree().includes('VALORANT\\da pessoa.webm'), 'na abertura: apaga só os provisórios do app', tree());
fs.renameSync(path.join(root, 'VALORANT', 'Meio.webm'), path.join(root, `~${k1.id}.parcial`)); s = mk(); await s.sweep(); ok(fs.readFileSync(path.join(root, 'VALORANT', 'Meio.webm')).equals(K), 'queda de luz na troca de nome: termina a troca');

// ---------- outro servidor, caminhos de fora, registro perdido ----------
ok(await s.read(P, a.id, 0, 10) === null && await s.pathOf(P, a.id) === null && (await s.rename(P, a.id, 'x')).why === 'sumiu' && (await s.remove(P, a.id)).gone && tree().includes(a.rel), 'a página de outro servidor não lê, não renomeia e não apaga');
const lst = (id, r, d) => ({ id, rel: r, size: d.length, sha: sha(d) });
ok(!(await s.stat(P, [lst(a.id, a.rel, A)]))[a.id], 'nem toma o arquivo para si'); ok((await s.stat(O, [lst(a.id, a.rel, A)]))[a.id]?.size === A.length, 'o dono vê o arquivo');
const sec = Buffer.from('segredo'); fs.writeFileSync(path.join(tmp, 'Vídeos', 'fora.webm'), sec); const F = 'f'.repeat(24);
eq(await s.stat(O, ['..\\fora.webm', 'VALORANT\\..\\..\\fora.webm', path.join(tmp, 'Vídeos', 'fora.webm'), '../fora.webm', 'x:..\\fora.webm'].map(r => lst(F, r, sec))), {}, 'caminho fora da pasta não é aceito');
try { fs.symlinkSync(path.join(tmp, 'Vídeos'), path.join(root, 'Atalho'), 'junction'); eq(await s.stat(O, [lst(F, 'Atalho\\fora.webm', sec)]), {}, 'atalho de pasta para fora não é aceito (leitura)'); ok(!(await put(webm(50), { folder: 'Atalho' })).ok && fs.readdirSync(path.join(tmp, 'Vídeos')).length === 2, 'nem para gravar'); fs.rmSync(path.join(root, 'Atalho')); } catch (e) { ok(false, 'teste do atalho', e.message); }
fs.writeFileSync(index, '{quebrado'); s = mk(); ok(await s.read(O, a.id, 0, 10) === null, 'registro ilegível não derruba'); ok(!(await s.stat(O, [{ ...lst(a.id, a.rel, A), sha: '0'.repeat(64) }]))[a.id], 'conteúdo diferente não volta'); ok((await s.stat(O, [lst(a.id, a.rel, A)]))[a.id] && (await s.read(O, a.id, 0, 4)).length === 4, 'registro perdido: reencontra o arquivo pelo conteúdo');
fs.rmSync(index); s = mk(); await s.stat(O, [lst(a.id, a.rel, A), lst(a2.id, a2.rel, fs.readFileSync(path.join(root, a2.rel.replace('\\', path.sep))))]);

// ---------- renomear e apagar ----------
eq((await s.rename(O, a2.id, 'Novo nome?')).rel, 'VALORANT\\Novo nome.webm', 'renomear muda o arquivo'); eq((await s.rename(O, a2.id, 'Novo nome')).rel, 'VALORANT\\Novo nome.webm', 'mesmo nome: fica'); eq((await s.rename(O, a2.id, 'NOVO nome')).rel, 'VALORANT\\NOVO nome.webm', 'só maiúsculas');
eq((await s.rename(O, a2.id, 'Ace- na-B')).rel, 'VALORANT\\Ace- na-B (2).webm', 'nome já usado ganha (2)'); eq((await s.rename(O, a2.id, 'Ace- na-B')).rel, 'VALORANT\\Ace- na-B (2).webm', 'de novo: continua (2)'); ok(fs.readFileSync(path.join(root, 'VALORANT', 'Ace- na-B.webm')).equals(A), 'o outro ficou intacto');
trashFail = true; const rm = await s.remove(O, a.id); ok(!rm.ok && rm.msg && tree().includes(a.rel) && (await s.read(O, a.id, 0, 4)).length === 4, 'arquivo em uso: avisa e o clipe continua'); trashFail = false;
ok((await s.remove(O, a.id)).ok && !tree().includes(a.rel) && fs.readdirSync(lixo).some(f => f.endsWith('Ace- na-B.webm')), 'apagar manda para a Lixeira'); eq((await s.rename(O, a2.id, 'Ace- na-B')).rel, 'VALORANT\\Ace- na-B.webm', 'com o nome livre, perde o (2)');
fs.rmSync(path.join(root, 'VALORANT', 'Ace- na-B.webm')); ok(!(await s.stat(O, [lst(a2.id, a2.rel, A)]))[a2.id] && await s.read(O, a2.id, 0, 4) === null && await s.pathOf(O, a2.id) === null && (await s.remove(O, a2.id)).ok, 'arquivo apagado pela pessoa: some sem erro');
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok'); process.exit(fails ? 1 : 0);
