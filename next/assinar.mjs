// Assinatura do instalador do Resenha Next (Ed25519, mesmo formato do app atual em scripts/update-sign.mjs, chave própria).
// O CI assina com a chave PRIVADA (segredo DESKTOP_NEXT_UPDATE_KEY) e publica <instalador>.sig ao lado; o app só instala o
// que confere com a chave PÚBLICA embutida nele (next/updatekey.pub, lida em next/app/src/update.rs).
//   node next/assinar.mjs <Resenha-Next-Setup-X.exe> <X>   (chave em DESKTOP_NEXT_UPDATE_KEY) -> <instalador>.sig
// Nunca imprime a chave.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PUB = fs.readFileSync(new URL('./updatekey.pub', import.meta.url), 'utf8');
export const message = ({ name, version, size, sha256 }) => `Resenha-update-v1\n${name}\n${version}\n${size}\n${String(sha256).toLowerCase()}`;

// o segredo colado no GitHub às vezes chega com as quebras de linha trocadas; remonta o PEM
export function readPrivateKey(raw) {
  const t = String(raw || '').replace(/\\n/g, '\n').replace(/\r/g, '').trim();
  const m = /-----BEGIN PRIVATE KEY-----([\s\S]*?)-----END PRIVATE KEY-----/.exec(t);
  const body = (m ? m[1] : t).replace(/\s+/g, '');
  if (!body || !/^[A-Za-z0-9+/]+=*$/.test(body)) throw new Error('o segredo não parece uma chave PEM');
  return crypto.createPrivateKey(`-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----\n`);
}

export function sign(file, version, key) {
  const name = path.basename(file);
  if (!/^Resenha-Next-Setup-\d+\.\d+\.\d+\.exe$/.test(name) || name !== `Resenha-Next-Setup-${version}.exe`) throw new Error(`nome do instalador inesperado: ${name}`);
  const buf = fs.readFileSync(file);
  const fields = { name, version, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
  return { ...fields, sig: crypto.sign(null, Buffer.from(message(fields)), key).toString('base64') };
}

export function verify(file, s, pub = PUB) {
  const buf = fs.readFileSync(file), sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  if (s.name !== path.basename(file) || s.size !== buf.length || s.sha256 !== sha256) return false;
  return crypto.verify(null, Buffer.from(message(s)), crypto.createPublicKey(pub), Buffer.from(s.sig, 'base64'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [file, version] = process.argv.slice(2);
  let key; try { key = readPrivateKey(process.env.DESKTOP_NEXT_UPDATE_KEY); } catch (e) { console.error('DESKTOP_NEXT_UPDATE_KEY com problema: ' + e.message); process.exit(1); }
  const s = sign(file, version, key);
  if (!verify(file, s)) { console.error('a chave do segredo não é o par da next/updatekey.pub: nada foi assinado'); process.exit(1); }
  fs.writeFileSync(file + '.sig', JSON.stringify(s));
  console.log(`assinado: ${s.name} ${s.version} (${s.size} bytes, sha256 ${s.sha256.slice(0, 12)}…)`);
}
