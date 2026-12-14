// Monitor de queda (deploy/pc/monitor.mjs): roda o monitor de verdade, com checagem a cada 150 ms, contra um /healthz falso
// que cai e volta. Confere:
//  - "caiu" só depois de 3 falhas e "voltou" depois de 2 respostas boas;
//  - {"ok":false} conta como falha;
//  - os dois endereços juntos geram um aviso só ("ambos");
//  - o webhook recebe o corpo combinado com o segredo, e sem URL não há POST (a config é relida com o monitor rodando);
//  - a disponibilidade é calculada;
//  - o tempo parado vira "lacuna", não queda;
//  - o --garantir não liga um segundo monitor e religa o que parou;
//  - o status mostra só a data e o resultado da última cópia do backup.
// Uso: node scripts/pc-monitor-unit-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x).slice(0, 600) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'resenha-mon-'));
const CFG = path.join(TMP, 'config.json'), STATUS = path.join(TMP, 'shared', 'status.json'), DEST = path.join(TMP, 'destino');
const modo = { a: 'ok', b: 'ok' }, hooks = [];
const srv = http.createServer((req, res) => {
  if (req.url === '/hook') { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => { hooks.push({ auth: req.headers.authorization, body: JSON.parse(b) }); res.end('ok'); }); return; }
  const m = modo[req.url.split('/')[1]];
  if (m === 'erro') { res.writeHead(500); return res.end('erro'); }
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: m === 'ok' }));
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const config = (webhook) => fs.writeFileSync(CFG, JSON.stringify({ alvos: [{ nome: 'a', url: base + '/a/healthz' }, { nome: 'b', url: base + '/b/healthz' }], status: STATUS, destino: DEST, webhook }));
const env = { ...process.env, MONITOR_MS: '150' };
const st = () => { try { return JSON.parse(fs.readFileSync(STATUS, 'utf8')); } catch { return {}; } };
const ate = async (f, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (f(st())) return true; } catch { } await sleep(100); } return false; };
const ev = (s, evento, alvo) => (s.eventos || []).find(e => e.evento === evento && e.alvo === alvo);
const garantir = () => spawnSync(process.execPath, ['deploy/pc/monitor.mjs', '--config', CFG, '--garantir'], { windowsHide: true, cwd: ROOT, encoding: 'utf8', env, timeout: 20000 }).stdout || '';
const pids = [];
try {
  config({ url: base + '/hook', segredo: 's3cr3t' });
  fs.mkdirSync(DEST, { recursive: true });
  const bk = new Date(Date.now() - 3600e3).toISOString();
  fs.writeFileSync(path.join(DEST, 'estado.json'), JSON.stringify({ ultimoOk: bk, ultimo: { quando: bk, ok: true, restauracao: { contas: 25 } } }));
  const mon = spawn(process.execPath, ['deploy/pc/monitor.mjs', '--config', CFG], { windowsHide: true, cwd: ROOT, env, stdio: 'ignore' });
  pids.push(mon.pid);

  ok(await ate(s => s.alvos.a.estado === 'no ar' && s.alvos.b.estado === 'no ar'), 'os dois endereços no ar', st());
  await ate(s => s.backup); // o monitor lê o backup logo depois da 1ª checagem dos endereços
  let s = st();
  ok(s.backup?.ultimoOk === bk && s.backup.ok === true && !JSON.stringify(s).includes('contas'), 'status mostra a última cópia do backup, sem o conteúdo dela', s.backup);
  ok(!JSON.stringify(s).includes('s3cr3t'), 'o segredo do webhook não vai para o status');

  modo.a = 'erro';
  ok(await ate(s => ev(s, 'caiu', 'a')), '"a" fora: aviso "caiu" depois das falhas', st().alvos?.a);
  s = st();
  ok(s.alvos.a.estado === 'fora' && s.alvos.b.estado === 'no ar', 'só "a" fica fora', s.alvos);
  ok(/HTTP 500/.test(ev(s, 'caiu', 'a').erro), 'o aviso diz o erro', ev(s, 'caiu', 'a'));
  await sleep(300);
  const h1 = hooks.find(h => h.body.evento === 'caiu' && h.body.alvo === 'a');
  ok(h1 && h1.auth === 'Bearer s3cr3t' && h1.body.desde && 'erro' in h1.body, 'webhook recebe {evento, alvo, desde, erro} com o segredo', hooks);
  ok(hooks.filter(h => h.body.evento === 'caiu').length === 1, 'um aviso só por queda (não repete a cada minuto)', hooks);

  modo.a = 'ok';
  ok(await ate(s => ev(s, 'voltou', 'a')), '"a" de volta: aviso "voltou"', st().alvos?.a);
  s = st();
  ok(typeof ev(s, 'voltou', 'a').fora_por_s === 'number' && s.alvos.a.estado === 'no ar', 'com o tempo fora', ev(s, 'voltou', 'a'));
  ok(s.alvos.a.disponibilidade24h < 100 && s.alvos.a.disponibilidade24h > 0 && s.alvos.b.disponibilidade24h === 100, 'disponibilidade por endereço', [s.alvos.a.disponibilidade24h, s.alvos.b.disponibilidade24h]);

  modo.a = modo.b = 'falso';
  ok(await ate(s => ev(s, 'caiu', 'ambos')), 'os dois fora juntos ({"ok":false}): um aviso "ambos"', st().eventos);
  modo.a = modo.b = 'ok';
  ok(await ate(s => ev(s, 'voltou', 'ambos')), 'os dois de volta: "voltou" "ambos"', st().eventos);
  s = st();
  ok(!s.eventos.some(e => e.alvo !== 'a' && e.alvo !== 'ambos'), 'sem aviso separado de "b" quando caíram juntos', s.eventos);

  ok(/já está rodando/.test(garantir()), '--garantir com o monitor rodando: não liga outro');

  // monitor parado 10 min (computador desligado): ao voltar, é lacuna, não queda
  mon.kill(); await new Promise(r => mon.once('exit', r));
  const parado = new Date(Date.now() - 600e3).toISOString();
  fs.writeFileSync(STATUS, JSON.stringify({ ...st(), atualizado: parado }));
  config({ url: '', segredo: '' });
  const g = garantir();
  ok(/monitor ligado \(pid \d+\)/.test(g), '--garantir com o monitor parado: liga em segundo plano', g);
  const pid2 = +(/pid (\d+)/.exec(g) || [])[1]; if (pid2) pids.push(pid2);
  ok(await ate(s => s.lacunas?.some(l => l.de === parado && l.s >= 590)), 'tempo parado registrado como lacuna', st().lacunas);
  const n = hooks.length;
  modo.b = 'erro';
  ok(await ate(s => ev(s, 'caiu', 'b')), 'segue avisando no status depois de religado', st().eventos);
  await sleep(300);
  ok(hooks.length === n, 'sem URL de webhook: só grava no status, nenhum POST', hooks.slice(n));
} finally {
  for (const p of pids) { try { process.kill(p); } catch { } }
  srv.close();
  await sleep(300);
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
