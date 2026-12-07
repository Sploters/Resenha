// App Link verificado do app Android (mobile/): GET /.well-known/assetlinks.json diz ao Android que o app io.resenha.app,
// assinado com a chave de impressão SHA-256 abaixo, pode abrir os links deste site (os /qr/ do login por QR Code,
// mobile/android/.../AndroidManifest.xml com autoVerify). Com isso o link abre direto no app, sem perguntar.
// A impressão vem da configuração do servidor, nunca do código: a variável ANDROID_CERT_SHA256 ou o arquivo
// <pasta de dados>/android-cert-sha256.txt (lido de novo a cada minuto: dá para pôr sem reiniciar). Aceita mais de uma,
// separadas por vírgula, espaço ou linha, no formato AA:BB:…:FF (32 bytes) ou 64 letras hexadecimais. Sem nenhuma
// válida: 404 (o Android só não verifica; o app continua abrindo pelo "Abrir no app Resenha").
// A impressão é pública (é o certificado do APK); a chave e as senhas ficam só nos segredos do GitHub.
import fs from 'node:fs';
import path from 'node:path';

const PKG = 'io.resenha.app';
const norm = (s) => {
  const hex = String(s || '').replace(/:/g, '').trim().toUpperCase();
  return /^[0-9A-F]{64}$/.test(hex) ? hex.match(/../g).join(':') : null;
};
export const parseFingerprints = (txt) => [...new Set(String(txt || '').split(/[\s,;]+/).map(norm).filter(Boolean))];

export function mountAssetLinks(app, { dataDir, env = process.env }) {
  let cache = null, at = 0;
  const prints = () => {
    if (cache && Date.now() - at < 60e3) return cache;
    let file = ''; try { file = fs.readFileSync(path.join(dataDir, 'android-cert-sha256.txt'), 'utf8'); } catch { /* sem o arquivo */ }
    cache = parseFingerprints(`${env.ANDROID_CERT_SHA256 || ''}\n${file}`); at = Date.now();
    return cache;
  };
  app.get('/.well-known/assetlinks.json', (req, res) => {
    const fp = prints();
    res.set('Cache-Control', 'public, max-age=300');
    if (!fp.length) return res.status(404).json([]);
    res.type('application/json').send(JSON.stringify([{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: PKG, sha256_cert_fingerprints: fp } }]));
  });
}
