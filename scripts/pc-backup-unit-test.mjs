// Backup fora da máquina (deploy/pc/backup.mjs): roda o script de verdade com um ssh falso que executa o comando aqui
// mesmo, numa pasta que faz o papel de ~/resenha-data. Confere: copia todos os backups diários do banco e os anexos e
// relatórios, não copia segredos (chave TLS, token) nem a pasta .parts, é incremental (2ª vez não traz nada), não apaga
// aqui o que sumiu do servidor, o teste de restauração reprova um banco estragado (e não marca a cópia como boa), e a
// trava impede duas cópias ao mesmo tempo. A subida do servidor local com a cópia (--completo) fica fora: é lenta.
// Uso: node scripts/pc-backup-unit-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const BASH = process.platform === 'win32' ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe'].find((p) => fs.existsSync(p)) : 'bash';
if (!BASH) { console.log('bash do Git não encontrado: teste pulado'); process.exit(0); }
const sh = (p) => p.replaceAll('\\', '/').replace(/^([A-Za-z]):/, (_, d) => '/' + d.toLowerCase());

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'resenha-pcbk-'));
const SRV = path.join(TMP, 'srv'), DEST = path.join(TMP, 'destino'), CFG = path.join(TMP, 'config.json'), FAKE = path.join(TMP, 'ssh-falso');
const banco = (file, users) => {
  const d = new DatabaseSync(file);
  d.exec('CREATE TABLE users(id TEXT); CREATE TABLE guilds(id TEXT); CREATE TABLE messages(id TEXT)');
  for (let i = 0; i < users; i++) d.prepare('INSERT INTO users VALUES (?)').run('u' + i);
  d.prepare('INSERT INTO guilds VALUES (?)').run('g1'); d.prepare('INSERT INTO messages VALUES (?)').run('m1');
  d.close();
};
const run = (...a) => {
  const r = spawnSync(process.execPath, ['deploy/pc/backup.mjs', '--config', CFG, '--sem-servidor', ...a], { windowsHide: true, cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};
const estado = () => JSON.parse(fs.readFileSync(path.join(DEST, 'estado.json'), 'utf8'));
const ls = (d) => { try { return fs.readdirSync(path.join(DEST, d)).sort(); } catch { return []; } };
try {
  for (const d of ['backups', 'uploads/.parts', 'reports']) fs.mkdirSync(path.join(SRV, d), { recursive: true });
  banco(path.join(SRV, 'backups', 'resenha-20260101-030000.db'), 2);
  banco(path.join(SRV, 'backups', 'resenha-20260102-030000.db'), 3);
  fs.writeFileSync(path.join(SRV, 'resenha.db'), 'banco vivo: não é copiado direto');
  for (const s of ['cert.pem', 'key.pem', 'github-token.txt', 'ux-salt']) fs.writeFileSync(path.join(SRV, s), 'SEGREDO');
  fs.writeFileSync(path.join(SRV, 'uploads', 'a1b2.png'), 'x'.repeat(5000));
  fs.writeFileSync(path.join(SRV, 'uploads', 'c3d4.mp4'), 'y'.repeat(12345));
  fs.writeFileSync(path.join(SRV, 'uploads', '.parts', 'meio-envio'), 'z');
  fs.writeFileSync(path.join(SRV, 'reports', 'relatorio-1.json'), '{}');
  // ssh falso: pula as opções (-o x) e o host e roda o comando remoto aqui
  fs.writeFileSync(FAKE, '#!/bin/sh\nwhile [ "$1" = -o ]; do shift 2; done; shift\nexec sh -c "$1"\n', { mode: 0o755 });
  fs.writeFileSync(CFG, JSON.stringify({ ssh: 'servidor-de-teste', programaSsh: [BASH, sh(FAKE)], dadosNoServidor: sh(SRV), destino: DEST }));

  let r = run();
  ok(r.code === 0, '1ª cópia: termina bem', r.out);
  ok(ls('banco').join() === 'resenha-20260101-030000.db.gz,resenha-20260102-030000.db.gz', 'traz todos os backups diários do banco, comprimidos', ls('banco'));
  ok(ls('anexos').join() === 'a1b2.png,c3d4.mp4', 'traz os anexos, sem a pasta .parts (envios pela metade)', ls('anexos'));
  ok(fs.statSync(path.join(DEST, 'anexos', 'c3d4.mp4')).size === 12345, 'anexo chega inteiro');
  ok(ls('relatorios').join() === 'relatorio-1.json', 'traz os relatórios', ls('relatorios'));
  const tudo = fs.readdirSync(DEST, { recursive: true }).map(String);
  ok(!tudo.some(f => /cert\.pem|key\.pem|github-token|ux-salt/.test(f)) && !tudo.some(f => f.endsWith('resenha.db')), 'não copia segredos nem o banco vivo', tudo);
  let e = estado();
  ok(e.ultimo?.ok === true && e.ultimoOk === e.ultimo.quando, 'estado.json marca a cópia como boa', e.ultimo);
  ok(e.ultimo?.restauracao?.integridade === 'ok' && e.ultimo.restauracao.contas === 3 && e.ultimo.restauracao.mensagens === 1, 'restauração abre o banco mais novo e conta as contas', e.ultimo?.restauracao);
  if (process.platform !== 'win32') ok((fs.statSync(DEST).mode & 0o777) === 0o700, 'pasta do backup só do dono (dados das contas)');

  r = run();
  e = estado();
  ok(r.code === 0 && e.ultimo.anexos.novos === 0 && e.ultimo.banco.copiados === 0, '2ª cópia: incremental, não traz nada de novo', e.ultimo);

  fs.rmSync(path.join(SRV, 'uploads', 'a1b2.png'));
  fs.writeFileSync(path.join(SRV, 'uploads', 'e5f6.jpg'), 'w'.repeat(777));
  fs.rmSync(path.join(SRV, 'backups', 'resenha-20260101-030000.db'));
  banco(path.join(SRV, 'backups', 'resenha-20260103-030000.db'), 4);
  r = run();
  e = estado();
  ok(r.code === 0 && e.ultimo.anexos.novos === 1 && ls('anexos').includes('e5f6.jpg'), 'traz só o anexo novo', e.ultimo.anexos);
  ok(ls('anexos').includes('a1b2.png') && ls('banco').length === 3, 'o que sumiu do servidor continua aqui (nada é apagado)', [ls('anexos'), ls('banco')]);
  ok(e.ultimo.restauracao.contas === 4, 'restauração usa o banco mais novo', e.ultimo.restauracao);

  // anexo truncado no servidor: a cópia boa daqui não é sobrescrita; a versão do servidor chega ao lado (nota do QA no #73)
  fs.writeFileSync(path.join(SRV, 'uploads', 'c3d4.mp4'), 'y'.repeat(100));
  r = run();
  e = estado();
  ok(r.code === 0 && fs.statSync(path.join(DEST, 'anexos', 'c3d4.mp4')).size === 12345, 'anexo que mudou no servidor não sobrescreve a cópia daqui', ls('anexos'));
  ok(fs.statSync(path.join(DEST, 'anexos', 'c3d4.mp4.servidor-100')).size === 100 && e.ultimo.anexos.divergentes === 1, 'a versão do servidor fica ao lado (.servidor-<tamanho>)', e.ultimo.anexos);
  r = run();
  e = estado();
  ok(r.code === 0 && e.ultimo.anexos.novos === 0, 'e não é baixada de novo a cada cópia', e.ultimo.anexos);
  ok(fs.readdirSync(path.join(DEST, '.chegando', 'anexos')).length === 0, 'nada fica pela metade na pasta de chegada', fs.readdirSync(path.join(DEST, '.chegando', 'anexos')));

  const bom = e.ultimoOk;
  fs.writeFileSync(path.join(SRV, 'backups', 'resenha-20260104-030000.db'), 'isto não é um banco');
  r = run();
  e = estado();
  ok(r.code === 1 && /FALHOU/.test(r.out), 'banco estragado: a cópia falha (código 1)', r.out);
  ok(e.ultimo.ok === false && e.ultimoOk === bom, 'e não vira a "última cópia boa"', e);
  ok(/não abriu/.test(e.ultimo.restauracao?.integridade) && !fs.readdirSync(os.tmpdir()).some(f => f.startsWith('resenha-restaura-') && fs.statSync(path.join(os.tmpdir(), f)).mtimeMs > Date.now() - 30e3), 'diz que o banco não abriu e não deixa sobra na pasta temporária', e.ultimo.restauracao);

  fs.writeFileSync(path.join(DEST, '.rodando'), '999999 agora');
  r = run();
  ok(r.code === 0 && /outra cópia em andamento/.test(r.out) && estado().ultimo.quando === e.ultimo.quando, 'trava: não roda duas cópias ao mesmo tempo', r.out);
  ok(fs.existsSync(path.join(DEST, '.rodando')), 'e não mexe na trava da outra');
  fs.rmSync(path.join(DEST, '.rodando'));

  fs.writeFileSync(CFG, JSON.stringify({ ssh: 'servidor-de-teste', programaSsh: [BASH, '-c', 'echo "ssh: connect to host x port 22: Connection timed out" >&2; exit 255', 'ssh'], dadosNoServidor: sh(SRV), destino: DEST }));
  r = run();
  ok(r.code === 1 && /não listou os backups/.test(r.out) && estado().ultimo.erro?.includes('Connection timed out'), 'servidor fora do ar: falha com o motivo no estado.json', r.out);
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
