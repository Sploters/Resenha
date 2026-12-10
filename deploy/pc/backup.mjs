// Backup fora da máquina: um computador (Windows ou Linux) puxa pela VPN, com o SSH que já entra no servidor, uma cópia
// do banco e dos anexos. Não abre porta nova, não usa credencial nova, não apaga nada (nem lá, nem aqui) e não copia
// segredos (chave TLS, token, sal: ficam só no servidor). Cada vez que roda:
//  1) banco: os backups diários que o próprio servidor já gera (~/resenha-data/backups/resenha-AAAAMMDD-HHMMSS.db,
//     server/backup.js) e que ainda não estão aqui vêm comprimidos para <destino>/banco/;
//  2) anexos e relatórios: só os arquivos novos ou de tamanho diferente (por nome e tamanho) vêm para <destino>/anexos e
//     <destino>/relatorios (os anexos não mudam depois de enviados; o que o servidor apagar continua aqui);
//  3) teste de restauração: abre a cópia do banco (integridade + contagens). Com --completo (ou a cada 7 dias), também
//     sobe um servidor do Resenha local, só para teste, com a cópia, confere o /healthz e desliga;
//  4) grava <destino>/estado.json (quando, tamanhos, contagens, resultado) e devolve 0 (ok) ou 1 (falhou).
// O backup tem dados das contas: <destino> fica fora de pastas compartilhadas e do Git (o script restringe a pasta ao
// usuário do Windows na 1ª vez). Configuração: arquivo JSON fora do repositório (ver config.exemplo.json), em
// RESENHA_PC_CONFIG ou --config <arquivo>. Uso: node deploy/pc/backup.mjs [--config arq] [--completo | --sem-servidor]
// Restaurar de verdade: descomprima o banco mais novo de <destino>/banco para <dados>/resenha.db e copie <destino>/anexos
// para <dados>/uploads (com o servidor parado), depois suba o servidor com DATA_DIR=<dados>.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const argOf = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const CFG_FILE = argOf('--config') || process.env.RESENHA_PC_CONFIG;
if (!CFG_FILE || !fs.existsSync(CFG_FILE)) { console.error('falta a configuração (--config ou RESENHA_PC_CONFIG); veja deploy/pc/config.exemplo.json'); process.exit(2); }
const cfg = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'));
const SSH = cfg.ssh; // ex.: usuario@ip-da-vpn (a chave do SSH que já existe neste computador)
const REMOTE = cfg.dadosNoServidor || '~/resenha-data';
const DEST = cfg.destino;
const REPO = cfg.repositorio || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
if (!SSH || !DEST) { console.error('configuração sem "ssh" ou "destino"'); process.exit(2); }
const NAME = /^resenha-\d{8}-\d{6}(-\d+)?\.db$/; // mesmo padrão de server/backup.js
const SAFE = /^[\w.-]{1,200}$/; // nomes de anexo (código hex + extensão): nada de caminho nem aspas
const SSH_OPTS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15'];
// Windows: o tar do próprio sistema (o do Git Bash, se vier antes no PATH, confunde "D:\..." com outra máquina)
const TAR = process.platform === 'win32' && fs.existsSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'))
  ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

const [SSH_BIN, ...SSH_PRE] = [].concat(cfg.programaSsh || 'ssh'); // troca só nos testes (scripts/pc-backup-unit-test.mjs)
const ssh = (cmd, opts = {}) => spawnSync(SSH_BIN, [...SSH_PRE, ...SSH_OPTS, SSH, cmd], { windowsHide: true, encoding: 'utf8', maxBuffer: 64 << 20, timeout: 120e3, ...opts });
const t0 = Date.now(), now = () => new Date().toISOString();
const estFile = path.join(DEST, 'estado.json');
const est = (() => { try { return JSON.parse(fs.readFileSync(estFile, 'utf8')); } catch { return {}; } })();
const out = { quando: now(), ok: false, banco: null, anexos: null, relatorios: null, restauracao: null, erro: null };

function prepararDestino() {
  const novo = !fs.existsSync(DEST);
  for (const d of ['banco', 'anexos', 'relatorios']) fs.mkdirSync(path.join(DEST, d), { recursive: true });
  // Windows: só o usuário atual (e o sistema) acessa a pasta do backup, que tem dados das contas
  if (novo && process.platform === 'win32') spawnSync('icacls', [DEST, '/inheritance:r', '/grant:r', `${os.userInfo().username}:(OI)(CI)F`, '/grant:r', 'SYSTEM:(OI)(CI)F'], { windowsHide: true, stdio: 'ignore' });
  if (novo && process.platform !== 'win32') fs.chmodSync(DEST, 0o700);
}

// 1) banco: os backups diários do servidor que ainda não estão aqui (o servidor guarda 7 dias; aqui ficam todos, ~3 MB
//    cada comprimido), comprimidos no caminho (gzip lá, arquivo .gz aqui)
async function banco() {
  const ls = ssh(`ls -1 ${REMOTE}/backups`);
  if (ls.status !== 0) throw new Error('não listou os backups do servidor: ' + (ls.stderr || '').trim().slice(0, 200));
  const nomes = ls.stdout.split('\n').map(s => s.trim()).filter(n => NAME.test(n)).sort();
  if (!nomes.length) throw new Error('o servidor não tem backup diário do banco');
  const alvoDe = (n) => path.join(DEST, 'banco', n + '.gz');
  const faltam = nomes.filter(n => { try { return !fs.statSync(alvoDe(n)).size; } catch { return true; } });
  for (const n of faltam) {
    const alvo = alvoDe(n), tmp = alvo + '.parcial';
    const p = spawn(SSH_BIN, [...SSH_PRE, ...SSH_OPTS, SSH, `gzip -c ${REMOTE}/backups/${n}`], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = ''; p.stderr.on('data', d => { err += d; });
    const fim = new Promise((res) => p.on('close', res));
    await pipeline(p.stdout, fs.createWriteStream(tmp));
    const code = await fim;
    if (code !== 0) { try { fs.rmSync(tmp); } catch { } throw new Error('cópia do banco falhou: ' + err.trim().slice(0, 200)); }
    fs.renameSync(tmp, alvo);
  }
  const mais = nomes[nomes.length - 1];
  return { arquivo: mais, novo: faltam.includes(mais), copiados: faltam.length, bytes: fs.statSync(alvoDe(mais)).size, noServidor: nomes.length, aqui: fs.readdirSync(path.join(DEST, 'banco')).filter(f => f.endsWith('.db.gz')).length };
}

// 2) arquivos novos de uma pasta (por nome e tamanho), em lotes por tar pelo SSH
async function pasta(remota, local) {
  const ls = ssh(`cd ${REMOTE}/${remota} 2>/dev/null && find . -maxdepth 1 -type f -printf '%f %s\\n'`);
  if (ls.status !== 0) throw new Error(`não listou ${remota}: ` + (ls.stderr || '').trim().slice(0, 200));
  const lista = ls.stdout.split('\n').map(l => l.trim().split(' ')).filter(([n, s]) => n && SAFE.test(n) && /^\d+$/.test(s));
  const dir = path.join(DEST, local), chegando = path.join(DEST, '.chegando', local);
  // nada aqui é sobrescrito: um arquivo que mudou de tamanho no servidor (anexo truncado lá, por exemplo) chega ao lado,
  // como <nome>.servidor-<tamanho>, e o que já estava aqui fica como está (nota do QA no #73)
  const lado = (n, s) => path.join(dir, `${n}.servidor-${s}`);
  const tem = (f, s) => { try { return fs.statSync(f).size === +s; } catch { return false; } };
  const falta = lista.filter(([n, s]) => !tem(path.join(dir, n), s) && !tem(lado(n, s), s));
  let bytes = 0, divergentes = 0;
  fs.mkdirSync(chegando, { recursive: true });
  for (let i = 0; i < falta.length; i += 200) {
    const lote = falta.slice(i, i + 200);
    // chega numa pasta à parte e só entra no lugar inteiro: uma cópia interrompida não deixa arquivo pela metade
    const tar = spawn(SSH_BIN, [...SSH_PRE, ...SSH_OPTS, SSH, `cd ${REMOTE}/${remota} && tar cf - -T -`], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const x = spawn(TAR, ['-xf', '-', '-C', chegando], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    tar.stdin.end(lote.map(([n]) => n).join('\n') + '\n');
    let err = ''; tar.stderr.on('data', d => { err += d; }); x.stderr.on('data', d => { err += d; });
    tar.stdout.pipe(x.stdin);
    const [a, b] = await Promise.all([new Promise(r => tar.on('close', r)), new Promise(r => x.on('close', r))]);
    if (a !== 0 || b !== 0) throw new Error(`cópia de ${remota} falhou: ` + err.trim().slice(0, 200));
    for (const [n, s] of lote) {
      const src = path.join(chegando, n);
      if (!tem(src, s)) continue; // conferido no fim
      if (!fs.existsSync(path.join(dir, n))) fs.renameSync(src, path.join(dir, n));
      else { fs.renameSync(src, lado(n, s)); divergentes++; }
    }
    bytes += lote.reduce((s, [, t]) => s + +t, 0);
  }
  const confere = falta.filter(([n, s]) => !tem(path.join(dir, n), s) && !tem(lado(n, s), s)).length;
  if (confere) throw new Error(`${confere} arquivo(s) de ${remota} não chegaram inteiros`);
  return { noServidor: lista.length, novos: falta.length, divergentes, bytesNovos: bytes, aqui: fs.readdirSync(dir).length };
}

// 3) restauração: abre a cópia e confere; com "completo", sobe um servidor local com ela e confere o /healthz
async function restauracao(arquivoGz, completo) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'resenha-restaura-'));
  try {
    const db = path.join(tmp, 'resenha.db');
    await pipeline(fs.createReadStream(arquivoGz), zlib.createGunzip(), fs.createWriteStream(db));
    const { DatabaseSync } = await import('node:sqlite');
    const d = new DatabaseSync(db, { readOnly: true });
    let r;
    try {
      const n = (t) => { try { return d.prepare(`SELECT count(*) n FROM ${t}`).get().n; } catch { return null; } };
      r = { integridade: d.prepare('PRAGMA integrity_check').get().integrity_check, contas: n('users'), servidores: n('guilds'), mensagens: n('messages') };
    } catch (e) {
      r = { integridade: 'não abriu: ' + String(e.message).slice(0, 100), contas: null };
    } finally { d.close(); } // fechado antes de apagar a pasta temporária (no Windows o arquivo aberto não sai)
    if (r.integridade !== 'ok' || !(r.contas > 0)) return { ...r, ok: false };
    if (!completo) return { ...r, ok: true, completo: false };
    // servidor do Resenha só para teste, ouvindo só neste computador (127.0.0.1, nada exposto na rede), dados na pasta
    // temporária, sem HTTPS, sem cópias automáticas e sem buscar notícias; desligado logo depois do /healthz
    const port = 39000 + Math.floor(Math.random() * 900);
    const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port), HTTPS: '0', DATA_DIR: tmp, RTC_PORT: String(port + 1000), RTC_IPS: '127.0.0.1', RTC_PUNCH: '0', DISCOVER_OFF: '1', BACKUP_HOURS: '0', TUNNEL_PORT: '0', VPN_PROXY_PORT: '0' };
    const srv = spawn(process.execPath, ['server/index.js'], { windowsHide: true, cwd: REPO, stdio: 'ignore', env });
    let health = null;
    for (let i = 0; i < 60 && health == null; i++) {
      await new Promise(res => setTimeout(res, 500));
      try { const res = await fetch(`http://127.0.0.1:${port}/healthz`); if (res.ok) health = res.status; } catch { }
    }
    srv.kill();
    await new Promise(res => setTimeout(res, 800));
    return { ...r, ok: health === 200, completo: true, healthz: health };
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { } // antivírus pode segurar o arquivo um instante
  }
}

// uma cópia por vez (o monitor dispara de hora em hora quando a última tem mais de 24 h): trava com validade de 6 h
const trava = path.join(DEST, '.rodando');
try {
  prepararDestino();
  try { fs.writeFileSync(trava, `${process.pid} ${now()}`, { flag: 'wx' }); } catch {
    if (Date.now() - fs.statSync(trava).mtimeMs < 6 * 3600e3) { console.log('outra cópia em andamento; nada a fazer'); process.exit(0); }
    fs.writeFileSync(trava, `${process.pid} ${now()}`);
  }
  process.on('exit', () => { try { if (fs.readFileSync(trava, 'utf8').startsWith(process.pid + ' ')) fs.rmSync(trava); } catch { } });
  out.banco = await banco();
  out.anexos = await pasta('uploads', 'anexos');
  out.relatorios = await pasta('reports', 'relatorios');
  const ultimoCompleto = Date.parse(est.ultimaRestauracaoCompleta || 0) || 0;
  const completo = !args.includes('--sem-servidor') && (args.includes('--completo') || Date.now() - ultimoCompleto > 7 * 86400e3);
  out.restauracao = await restauracao(path.join(DEST, 'banco', out.banco.arquivo + '.gz'), completo);
  out.ok = !!out.restauracao.ok;
  if (!out.ok) out.erro = 'teste de restauração falhou';
} catch (e) {
  out.erro = String(e.message || e).slice(0, 300);
}
out.segundos = Math.round((Date.now() - t0) / 1000);
const novo = { ...est, ultimo: out, ...(out.ok ? { ultimoOk: out.quando } : {}), ...(out.ok && out.restauracao?.completo ? { ultimaRestauracaoCompleta: out.quando } : {}) };
fs.writeFileSync(estFile, JSON.stringify(novo, null, 2));
const r = out.restauracao || {};
console.log(out.ok
  ? `backup ok em ${out.segundos} s · banco ${out.banco.arquivo}${out.banco.novo ? ' (novo)' : ''} · anexos +${out.anexos.novos} (${out.anexos.aqui} aqui) · restauração: ${r.integridade}, ${r.contas} contas${r.completo ? `, servidor local healthz ${r.healthz}` : ''}`
  : `backup FALHOU: ${out.erro}`);
process.exit(out.ok ? 0 : 1);
