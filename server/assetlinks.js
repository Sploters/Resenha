// App Link verificado do app Android (mobile/): GET /.well-known/assetlinks.json diz ao Android que o app io.resenha.app,
// assinado com a chave de impressão SHA-256 abaixo, pode abrir os links deste site (os /qr/ do login por QR Code,
// mobile/android/.../AndroidManifest.xml com autoVerify). Com isso o link abre direto no app, sem perguntar.
// A impressão da chave oficial do APK (release "android", .github/workflows/android-apk.yml) já vem no código (OFICIAL).
// Outras (ex.: uma chave nova durante uma troca) entram pela configuração do servidor: a variável ANDROID_CERT_SHA256 ou o
// arquivo <pasta de dados>/android-cert-sha256.txt (lido de novo a cada minuto: dá para pôr sem reiniciar). Aceita mais
// de uma, separadas por vírgula, espaço ou linha, no formato AA:BB:…:FF (32 bytes) ou 64 letras hexadecimais.
// A impressão é pública (é o certificado do APK); a chave e as senhas ficam só nos segredos do GitHub.
import fs from 'node:fs';
import path from 'node:path';

const PKG = 'io.resenha.app';
// certificado da chave de assinatura do app Android criada em 10/12/2026 (RSA 4096, válida até 2054): APK 1.0.23 em diante
export const OFICIAL = '73:1C:05:73:DC:72:D1:35:D9:CD:E3:7E:E0:36:33:77:06:68:BF:CC:D6:2D:8F:65:D0:C1:60:47:7B:19:EC:25';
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
    cache = parseFingerprints(`${OFICIAL}\n${env.ANDROID_CERT_SHA256 || ''}\n${file}`); at = Date.now();
    return cache;
  };
  app.get('/.well-known/assetlinks.json', (req, res) => {
    const fp = prints();
    res.set('Cache-Control', 'public, max-age=300');
    if (!fp.length) return res.status(404).json([]);
    res.type('application/json').send(JSON.stringify([{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: PKG, sha256_cert_fingerprints: fp } }]));
  });
}
