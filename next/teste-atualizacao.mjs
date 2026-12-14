// Teste de ponta a ponta da atualização do Resenha Next (Windows), sem rede de fora e sem abrir janela:
// compila a 0.0.1 e a 0.0.2 com a chave de teste (feature chave-teste), instala a 0.0.1 numa pasta temporária (sem
// atalho nem registro: RESENHA_NEXT_TESTE=1), e um servidor local faz o papel do /api/desktop-next/update.
// - arquivo adulterado no caminho: a 0.0.1 recusa e continua instalada;
// - arquivo certo: a 0.0.1 (--update-now --no-launch) baixa, confere a assinatura e se troca pela 0.0.2;
// - já na mais nova: nada a fazer.
// Uso (da raiz do repositório): node next/teste-atualizacao.mjs
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sign } from './assinar.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// a mesma chave de teste de next/app/testkey.pub (semente fixa: não vale para nada além deste teste)
const KEY = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 0x42)]), format: 'der', type: 'pkcs8' });

const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'next-upd-'));
const dirs = { programa: path.join(tmp, 'programa'), dados: path.join(tmp, 'dados'), temp: path.join(tmp, 'temp') };
fs.mkdirSync(dirs.temp);
function build(v) {
  const r = spawnSync('cargo', ['build', '--release', '--features', 'chave-teste', '--target-dir', path.join(here, 'target', 'teste')], { cwd: here, encoding: 'utf8', windowsHide: true, env: { ...process.env, RESENHA_NEXT_VERSION: v } });
  if (r.status !== 0) throw new Error('cargo build ' + v + '\n' + r.stderr.slice(-2000));
  const out = path.join(tmp, `Resenha-Next-Setup-${v}.exe`);
  fs.copyFileSync(path.join(here, 'target', 'teste', 'release', 'resenha-next.exe'), out);
  return out;
}
let mode = 'good';
const srv = http.createServer((req, res) => {
  if (req.url === '/api/desktop-next/update') return res.end(JSON.stringify({ version: '0.0.2', name: S.name, size: S.size, url: '/desktop-next/download/' + S.name, signature: S }));
  if (req.url === '/desktop-next/download/' + S.name) { const b = Buffer.from(fs.readFileSync(setup2)); if (mode === 'bad') b[b.length - 100] ^= 0xff; return res.end(b); }
  res.statusCode = 404; res.end('{}');
});
let S, setup2;
const env = { ...process.env, RESENHA_NEXT_TESTE: '1', RESENHA_NEXT_INSTALL: dirs.programa, RESENHA_NEXT_DATA: dirs.dados, TEMP: dirs.temp, TMP: dirs.temp };
// assíncrono: o servidor de mentira roda neste mesmo processo e precisa responder enquanto o app espera
const run = (exe, args) => new Promise((r) => { const p = spawn(exe, args, { env, windowsHide: true }); const k = setTimeout(() => p.kill(), 120000); p.on('exit', (c) => { clearTimeout(k); r(c); }); });
const installed = path.join(dirs.programa, 'Resenha Next.exe');
const version = async () => { const f = path.join(tmp, 'st.json'); try { fs.rmSync(f, { force: true }); await run(installed, ['--selftest', f]); return JSON.parse(fs.readFileSync(f, 'utf8')).version; } catch { return null; } };
try {
  const t0 = Date.now();
  const setup1 = build('0.0.1'); setup2 = build('0.0.2');
  console.log(`  (compilado em ${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  S = sign(setup2, '0.0.2', KEY);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  env.RESENHA_NEXT_SERVER = `http://127.0.0.1:${srv.address().port}`;

  ok(await run(setup1, ['--install', '--quiet', '--no-launch']) === 0 && (await version()) === '0.0.1', 'a 0.0.1 se instala na pasta do programa');
  mode = 'bad';
  ok(await run(installed, ['--update-now', '--no-launch']) === 1, 'arquivo adulterado no caminho: a atualização é recusada');
  ok((await version()) === '0.0.1' && !(fs.existsSync(path.join(dirs.temp, 'ResenhaNext-update')) && fs.readdirSync(path.join(dirs.temp, 'ResenhaNext-update')).some(f => f.endsWith('.exe'))), 'continua na 0.0.1 e o arquivo recusado não fica guardado');
  mode = 'good';
  ok(await run(installed, ['--update-now', '--no-launch']) === 0, 'arquivo certo: baixado, conferido e entregue ao instalador');
  let v = null; for (let i = 0; i < 60 && v !== '0.0.2'; i++) { await sleep(500); v = (await version()); }
  ok(v === '0.0.2', 'o programa instalado virou a 0.0.2 (o instalador esperou a 0.0.1 sair)', v);
  ok(await run(installed, ['--update-now', '--no-launch']) === 2, 'na 0.0.2: nada a atualizar');
  const log = fs.readFileSync(path.join(dirs.dados, 'logs', 'app.log'), 'utf8');
  ok(/assinatura|não confere/.test(log) && /instalado \(teste\)/.test(log), 'o registro do app conta a recusa e a instalação');
} catch (e) { console.log('  FAIL exceção', e.message); fails++; }
if (fails) try { console.log(fs.readFileSync(path.join(dirs.dados, 'logs', 'app.log'), 'utf8').split('\n').slice(-8).join('\n')); } catch { }
srv.close(); await sleep(300);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo'); process.exit(fails ? 1 : 0);
