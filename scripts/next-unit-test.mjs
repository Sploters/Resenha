// Resenha Next (app nativo em Rust, next/) e o canal /api/desktop-next/update de server/desktopupdate.js, sem rede:
// - o servidor só entrega ao Next a pré-release next-v* com o instalador do Next, nunca a release do app atual;
// - a chave do Next é Ed25519 e diferente da do atual; a assinatura do CI (next/assinar.mjs) confere e recusa arquivo
//   trocado (o mesmo texto que o app confere em next/app/src/update.rs, testado lá com uma assinatura feita pelo Node);
// - a identidade do app (nome, appId, GUID, instalador, pastas) é a combinada e não colide com a do atual.
//   node scripts/next-unit-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { pickNext, NEXT_SETUP } from '../server/desktopupdate.js';
import { sign, verify, PUB, readPrivateKey } from '../next/assinar.mjs';
import { deviceName } from '../server/qrlogin.js';

let fails = 0;
const ok = (cond, msg) => { console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) fails++; };

// servidor: escolhe a pré-release do Next mais nova com o instalador; ignora o atual, rascunhos e tags estranhas
const asset = (name) => ({ name, size: 1, id: 1 });
const list = [
  { tag_name: 'v1.0.80', prerelease: false, assets: [asset('Resenha-Setup-1.0.80.exe')] },
  { tag_name: 'next-v0.1.3', prerelease: true, draft: true, assets: [asset('Resenha-Next-Setup-0.1.3.exe')] },
  { tag_name: 'next-v0.1.2', prerelease: true, assets: [asset('Resenha-Setup-0.1.2.exe')] },
  { tag_name: 'next-v0.1.1', prerelease: true, assets: [asset('Resenha-Next-Setup-0.1.1.exe'), asset('Resenha-Next-Setup-0.1.1.exe.sig')] },
  { tag_name: 'next-v0.1.0', prerelease: true, assets: [asset('Resenha-Next-Setup-0.1.0.exe')] },
];
ok(pickNext(list)?.tag_name === 'next-v0.1.1', 'servidor entrega a pré-release next-v* mais nova com o instalador do Next');
ok(pickNext([list[0]]) === null && pickNext(null) === null, 'sem pré-release do Next: nada (nunca a release do atual)');
ok(pickNext([{ tag_name: 'next-v0.2.0', prerelease: false, assets: [asset('Resenha-Next-Setup-0.2.0.exe')] }]) === null, 'release do Next que não é pré-release é ignorada');
ok(!NEXT_SETUP.test('Resenha-Setup-1.0.80.exe') && NEXT_SETUP.test('Resenha-Next-Setup-0.1.0.exe'), 'só Resenha-Next-Setup-X.exe passa como instalador do Next');

// chave própria
const require = createRequire(import.meta.url);
ok(crypto.createPublicKey(PUB).asymmetricKeyType === 'ed25519', 'a chave pública do Next é Ed25519');
ok(PUB.trim() !== require('../desktop/updatekey.js').PUBLIC_KEY.trim(), 'chave do Next diferente da do app atual');

// assinatura do CI com uma chave de teste: confere, e recusa arquivo trocado, outra chave e nome fora do padrão
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'next-sig-'));
try {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const f = path.join(tmp, 'Resenha-Next-Setup-0.1.1.exe'); fs.writeFileSync(f, crypto.randomBytes(5000));
  const s = sign(f, '0.1.1', readPrivateKey(pem.replace(/\n/g, '\\n'))); // segredo colado com "\n" literal
  ok(verify(f, s, pub) && s.size === 5000 && /^[0-9a-f]{64}$/.test(s.sha256), 'assinatura confere (chave remontada do segredo)');
  ok(!verify(f, s), 'assinatura de outra chave não passa pela chave do Next');
  fs.appendFileSync(f, 'x'); ok(!verify(f, s, pub), 'arquivo alterado depois de assinado é recusado');
  let threw = false; try { sign(f, '0.1.2', privateKey); } catch { threw = true; }
  ok(threw, 'versão diferente da do nome do instalador não é assinada');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

// identidade no código do app (next/app/src/ident.rs): ao lado do atual, sem colidir
const ident = fs.readFileSync(new URL('../next/app/src/ident.rs', import.meta.url), 'utf8');
const val = (k) => (new RegExp(`pub const ${k}: &str = "([^"]*)"`).exec(ident) || [])[1];
ok(val('APP_ID') === 'br.resenha.next' && val('NAME') === 'Resenha Next', 'appId br.resenha.next e nome Resenha Next');
ok(val('GUID') === '7b46069f-22e4-4307-9108-6787acc62589' && val('GUID') !== JSON.parse(fs.readFileSync(new URL('../desktop/package.json', import.meta.url), 'utf8')).build?.nsis?.guid, 'GUID do desinstalador próprio (o atual fica instalado)');
ok(val('SETUP_PREFIX') === 'Resenha-Next-Setup-' && val('UPDATE_API') === '/api/desktop-next/update', 'instalador e canal de atualização do Next');
ok(ident.includes('join("Videos").join("Resenha")'), 'clipes na mesma pasta do app atual (Vídeos\\Resenha)');
const ver = (/^version = "([^"]+)"/m.exec(fs.readFileSync(new URL('../next/app/Cargo.toml', import.meta.url), 'utf8')) || [])[1];
ok(/^\d+\.\d+\.\d+$/.test(ver || ''), `versão do app no Cargo.toml (${ver})`);

// quem aprova o QR Code no celular vê qual aparelho pediu (o nome que o app manda: next/app/src/api.rs)
ok(deviceName('ResenhaNext/0.1.1 (Windows NT 10.0; Win64; x64)') === 'Resenha Next no Windows', 'aparelho: Resenha Next no Windows');
ok(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Electron/38.0') === 'App desktop no Windows', 'o app atual segue como App desktop no Windows');
ok(fs.readFileSync(new URL('../next/app/src/api.rs', import.meta.url), 'utf8').includes('"ResenhaNext/{} (Windows NT 10.0; Win64; x64)"'), 'o app manda esse nome');
// a sessão fica só no cofre do Windows: nenhum módulo da conta escreve arquivo
for (const f of ['conta', 'cofre', 'api', 'entrar']) ok(!/std::fs|File::create|OpenOptions/.test(fs.readFileSync(new URL(`../next/app/src/${f}.rs`, import.meta.url), 'utf8')), `${f}.rs não grava arquivo`);

console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
