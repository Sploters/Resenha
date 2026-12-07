// Assinatura da release (scripts/update-sign.mjs) de ponta a ponta, do jeito que o .github/workflows/desktop-release.yml
// chama, com um par de chaves TEMPORÁRIO criado aqui. Nunca lê nem usa a chave de verdade (segredo DESKTOP_UPDATE_KEY).
// Para a chave temporária ser aceita sem mexer na conferência do par, o script roda numa cópia do repositório (pasta
// temporária) em que só a chave pública de desktop/updatekey.js é trocada pela temporária. No script de verdade, a mesma
// chave é recusada (não é o par da pública do app).
// Uso: node scripts/update-sign-unit-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ov = require('../desktop/overlay.js');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' }), PUB = publicKey.export({ type: 'spki', format: 'pem' }).trim();
const PRIV_BODY = PRIV.split('\n').filter(l => l && !l.startsWith('-----')).join('');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'updsign-'));
const T = (...p) => path.join(tmp, ...p), DESK = T('desktop'), V = '1.2.3', ELECTRON = '45.1.0';
const outputs = [];
// roda o script como o workflow (working-directory: desktop); a chave vem só daqui (a do ambiente é descartada)
function run(script, args, key = PRIV) {
  const env = { ...process.env }; delete env.DESKTOP_UPDATE_KEY;
  const r = spawnSync(process.execPath, [script, ...args], { windowsHide: true, cwd: DESK, env: { ...env, DESKTOP_UPDATE_KEY: key }, encoding: 'utf8' });
  outputs.push(r.stdout, r.stderr);
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
const readSig = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

try {
  // cópia mínima do repositório: o script, overlay.js e updatekey.js com a chave pública temporária
  fs.mkdirSync(T('scripts')); fs.mkdirSync(path.join(DESK, 'dist'), { recursive: true }); fs.mkdirSync(path.join(DESK, 'native'));
  fs.copyFileSync(path.join(ROOT, 'scripts', 'update-sign.mjs'), T('scripts', 'update-sign.mjs'));
  fs.copyFileSync(path.join(ROOT, 'desktop', 'overlay.js'), path.join(DESK, 'overlay.js'));
  const ukSrc = fs.readFileSync(path.join(ROOT, 'desktop', 'updatekey.js'), 'utf8'), KEY_RE = /const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----`;/g;
  ok((ukSrc.match(KEY_RE) || []).length === 1, 'desktop/updatekey.js tem uma chave pública para trocar na cópia');
  fs.writeFileSync(path.join(DESK, 'updatekey.js'), ukSrc.replace(KEY_RE, () => `const PUBLIC_KEY = \`${PUB}\`;`));
  fs.writeFileSync(path.join(DESK, 'package.json'), '{ "type": "commonjs" }\n');
  // o Electron de desktop/node_modules (o script usa a versão dele quando não vem na linha de comando)
  fs.mkdirSync(path.join(DESK, 'node_modules', 'electron'), { recursive: true });
  fs.writeFileSync(path.join(DESK, 'node_modules', 'electron', 'package.json'), JSON.stringify({ name: 'electron', version: ELECTRON }));
  // programas nativos do build (desktop/native) e a pasta resources de uma instalação, com as mesmas cópias (extraResources)
  fs.mkdirSync(T('res'));
  for (const n of ov.NATIVES) { fs.writeFileSync(path.join(DESK, 'native', n), 'binário de teste ' + n); fs.copyFileSync(path.join(DESK, 'native', n), T('res', n)); }
  const asar = `dist/Resenha-app-${V}.asar`, asarAbs = path.join(DESK, asar);
  fs.writeFileSync(asarAbs, 'conteúdo de um app.asar de teste ' + crypto.randomBytes(16).toString('hex'));
  const uk = require(path.join(DESK, 'updatekey.js'));
  ok(uk.PUBLIC_KEY.trim() === PUB, 'a cópia usa a chave pública temporária');
  const COPY = '../scripts/update-sign.mjs', REAL = path.join(ROOT, 'scripts', 'update-sign.mjs');
  // o que o app confere ao receber (boot.js → overlay.pick → updatekey.verifyAsar), para uma instalação com os mesmos nativos
  const expect = (electron = ELECTRON) => ({ name: path.basename(asar), version: V, size: fs.statSync(asarAbs).size, sha256: ov.sha256File(asarAbs), electron, natives: ov.nativesHash(T('res')) });

  // 1. exatamente a linha do workflow: sign-asar <asar> <versão> native
  let r = run(COPY, ['sign-asar', asar, V, 'native']), s = readSig(asarAbs + '.sig');
  ok(r.code === 0, 'sign-asar com os argumentos do workflow termina sem erro', r.out.trim());
  ok(s && s.v === 1 && s.name === `Resenha-app-${V}.asar` && s.version === V, 'gera o .sig com nome e versão', s);
  ok(s?.natives === ov.nativesHash(path.join(DESK, 'native')), 'a impressão dos nativos é a da pasta native (não a da versão)', s?.natives);
  ok(s?.electron === ELECTRON, 'sem o 4º argumento, usa o Electron de desktop/node_modules', s?.electron);
  ok(s && uk.verifyAsar(s, expect()) === null, 'o app aceita o .sig (verifyAsar: arquivo, Electron, nativos e assinatura conferem)', s && uk.verifyAsar(s, expect()));
  ok(s && crypto.verify(null, Buffer.from(uk.asarMessage(s)), publicKey, Buffer.from(s.sig, 'base64')), 'a assinatura confere com a chave pública temporária');
  ok(s && uk.verifyAsar(s, { ...expect(), natives: 'f'.repeat(64) }) === 'feita para outros programas nativos', 'instalação com outros nativos recusa o .sig');
  fs.rmSync(asarAbs + '.sig', { force: true });

  // 2. Electron na linha de comando
  r = run(COPY, ['sign-asar', asar, V, 'native', '46.0.1']); s = readSig(asarAbs + '.sig');
  ok(r.code === 0 && s?.electron === '46.0.1' && uk.verifyAsar(s, expect('46.0.1')) === null, 'Electron passado no 4º argumento entra na assinatura', r.out.trim());
  fs.rmSync(asarAbs + '.sig', { force: true });

  // 3. erros que param a release em vez de publicar um .sig que nenhum app aceitaria
  r = run(COPY, ['sign-asar', asar, V, 'nao-existe']);
  ok(r.code !== 0 && /pasta dos programas nativos não encontrada: nao-existe/.test(r.out) && !fs.existsSync(asarAbs + '.sig'), 'pasta dos nativos que não existe: falha, sem .sig', r.out.trim());
  fs.mkdirSync(path.join(DESK, 'native-incompleta')); fs.copyFileSync(path.join(DESK, 'native', ov.NATIVES[0]), path.join(DESK, 'native-incompleta', ov.NATIVES[0]));
  r = run(COPY, ['sign-asar', asar, V, 'native-incompleta']);
  ok(r.code !== 0 && /faltam programas nativos/.test(r.out) && !fs.existsSync(asarAbs + '.sig'), 'pasta dos nativos sem algum dos .exe: falha, sem .sig', r.out.trim());
  r = run(COPY, ['sign-asar', asar, '1.2.4', 'native']);
  ok(r.code !== 0 && /nome esperado: Resenha-app-1\.2\.4\.asar/.test(r.out) && !fs.existsSync(asarAbs + '.sig'), 'versão que não bate com o nome do arquivo: falha', r.out.trim());

  // 4. o instalador continua assinando e conferindo
  const setup = `dist/Resenha-Setup-${V}.exe`, setupAbs = path.join(DESK, setup);
  fs.writeFileSync(setupAbs, 'instalador de teste');
  r = run(COPY, ['sign', setup, V]); s = readSig(setupAbs + '.sig');
  ok(r.code === 0 && s && uk.verifyUpdate(s, { name: path.basename(setup), version: V, size: fs.statSync(setupAbs).size, sha256: ov.sha256File(setupAbs) }) === null, 'sign do instalador: o app aceita o .sig', r.out.trim());
  r = run(COPY, ['verify', setup]);
  ok(r.code === 0 && /OK/.test(r.out), 'verify do instalador confere', r.out.trim());

  // 5. a conferência do par continua valendo: chave que não é o par da pública do app não assina nada
  r = run(REAL, ['sign-asar', asar, V, 'native']);
  ok(r.code !== 0 && /não é o par da chave pública/.test(r.out) && !fs.existsSync(asarAbs + '.sig'), 'script de verdade (chave pública do app) recusa a chave temporária', r.out.trim());
  r = run(REAL, ['sign', setup, V]);
  ok(r.code !== 0 && /não é o par da chave pública/.test(r.out), 'idem para o instalador', r.out.trim());
  const other = crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
  r = run(COPY, ['sign-asar', asar, V, 'native'], other);
  ok(r.code !== 0 && /não é o par da chave pública/.test(r.out) && !fs.existsSync(asarAbs + '.sig'), 'na cópia, outra chave qualquer também é recusada', r.out.trim());
  r = run(COPY, ['sign-asar', asar, V, 'native'], '');
  ok(r.code !== 0 && /DESKTOP_UPDATE_KEY vazio/.test(r.out), 'sem chave: falha', r.out.trim());

  // 6. a chave privada nunca aparece na saída
  ok(!outputs.join('\n').includes(PRIV_BODY), 'a saída do script não mostra a chave privada');
} catch (e) {
  ok(false, 'erro no teste: ' + e.message);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} falha(s)` : '\ntudo certo');
process.exit(fails ? 1 : 0);
