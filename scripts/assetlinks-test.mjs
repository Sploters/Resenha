// App Link verificado do app Android (server/assetlinks.js): /.well-known/assetlinks.json traz sempre a impressão SHA-256
// da chave oficial do APK (OFICIAL, no código) e soma as da configuração do servidor (variável ANDROID_CERT_SHA256 ou
// <dados>/android-cert-sha256.txt). Confere: sem configuração, só a oficial; com a variável e com o arquivo, o JSON do
// Android (pacote io.resenha.app, impressões no formato AA:BB:…, sem repetir), entradas inválidas ignoradas, tipo
// application/json, sem redirecionar; e que a rota não é engolida pela página da interface.
// Uso: node scripts/assetlinks-test.mjs
import fs from 'node:fs';
import { ownServer } from './test-server.mjs';
import { parseFingerprints, OFICIAL } from '../server/assetlinks.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const A = 'AB:'.repeat(31) + 'CD', B = '0123456789abcdef'.repeat(4), Bc = B.toUpperCase().match(/../g).join(':');

console.log('leitura das impressões');
ok(JSON.stringify(parseFingerprints(`${A}, ${B}\n${A} lixo AB:CD`)) === JSON.stringify([A, Bc]), 'aceita AA:BB e hex puro, ignora inválidas e repetidas', parseFingerprints(`${A}, ${B}\n${A} lixo AB:CD`));
ok(parseFingerprints('').length === 0 && parseFingerprints(undefined).length === 0, 'vazio: nenhuma');
ok(JSON.stringify(parseFingerprints(OFICIAL)) === JSON.stringify([OFICIAL]), 'a impressão oficial do código é válida', OFICIAL);

const get = async (base, p = '/.well-known/assetlinks.json') => { const r = await fetch(base + p, { redirect: 'manual' }); return { s: r.status, t: r.headers.get('content-type') || '', b: await r.text() }; };
console.log('servidor sem configuração');
const S0 = await ownServer('assetlinks0', 3284, 41084);
let r = await get(S0);
let j = null; try { j = JSON.parse(r.b); } catch { }
ok(r.s === 200 && JSON.stringify(j?.[0]?.target?.sha256_cert_fingerprints) === JSON.stringify([OFICIAL]), 'sem configuração: só a impressão oficial', { s: r.s, fp: j?.[0]?.target?.sha256_cert_fingerprints });
ok(!/<html/i.test(r.b), 'e não cai na página da interface', r.b.slice(0, 40));

console.log('servidor com a variável e o arquivo');
const S1 = await ownServer('assetlinks1', 3285, 41085, { ANDROID_CERT_SHA256: A });
r = await get(S1);
j = null; try { j = JSON.parse(r.b); } catch { }
ok(r.s === 200 && /^application\/json/.test(r.t), '200 em application/json, sem redirecionar', { s: r.s, t: r.t });
ok(j?.[0]?.relation?.[0] === 'delegate_permission/common.handle_all_urls' && j[0].target?.namespace === 'android_app' && j[0].target.package_name === 'io.resenha.app', 'relação e pacote io.resenha.app', j?.[0]?.target?.package_name);
ok(JSON.stringify(j?.[0]?.target?.sha256_cert_fingerprints) === JSON.stringify([OFICIAL, A]), 'oficial mais a impressão da variável', j?.[0]?.target?.sha256_cert_fingerprints);
fs.writeFileSync('./.testdata-assetlinks1/android-cert-sha256.txt', B + '\n');
await new Promise((res) => setTimeout(res, 61000)); // o servidor relê a cada minuto
r = await get(S1); j = JSON.parse(r.b);
ok(JSON.stringify(j[0].target.sha256_cert_fingerprints) === JSON.stringify([OFICIAL, A, Bc]), 'arquivo na pasta de dados entra sem reiniciar (até 1 min)', j[0].target.sha256_cert_fingerprints);
console.log(fails ? `\n${fails} FALHA(S)` : '\nassetlinks-test: tudo ok');
process.exit(fails ? 1 : 0);
