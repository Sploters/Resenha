// Cópia do banco fora do servidor (server/offsite.js), sem rede: cifra que só abre com a chave, chave criada uma vez,
// nomes que se repetem (diário e mensal), assinatura S3 (SigV4, conferida com a biblioteca aws4 na criação), envio com
// um armazenamento de mentira, falha que vira alerta sem segredo na mensagem, e sem configuração nada sai.
// Uso: node scripts/offsite-unit-test.mjs
// tempo-ci: 2
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { seal, open, loadKey, namesFor, signV4, sendOffsite, offsiteJob } from '../server/offsite.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined && !c ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offsite-'));
const key = loadKey(dir);
ok(key.length === 32 && loadKey(dir).equals(key), 'chave de 32 bytes criada uma vez e reaproveitada');
const db = crypto.randomBytes(300000), box = seal(db, key);
ok(open(box, key).equals(db), 'a cópia cifrada abre com a chave');
ok(!box.includes(db.subarray(1000, 1032)), 'o conteúdo não aparece no arquivo cifrado');
let bad = ''; try { open(box, crypto.randomBytes(32)); } catch (e) { bad = e.message; }
ok(!!bad, 'chave errada não abre', bad);
let notOurs = ''; try { open(Buffer.from('qualquer coisa que não é cópia'), key); } catch (e) { notOurs = e.message; }
ok(/não é uma cópia/.test(notOurs), 'arquivo que não é cópia: avisa');

ok(namesFor(new Date('2026-12-10T12:00:00Z')).join() === 'diario-4.enc', 'dia comum: só o diário (dia da semana)');
ok(namesFor(new Date('2027-01-01T12:00:00Z')).join() === 'diario-5.enc,mensal-01.enc', 'dia 1: diário e mensal');

// vetor fixo (conferido com a biblioteca aws4 1.13.2 quando o módulo foi escrito)
const vb = Buffer.from('conteudo cifrado de teste'), vh = crypto.createHash('sha256').update(vb).digest('hex');
const v = signV4({ method: 'PUT', url: 'https://abc123.r2.cloudflarestorage.com/meu-balde/resenha/diario-3.enc', region: 'auto', accessKeyId: 'AKIDTESTE', secretAccessKey: 'segredoDeTeste/abc+123',
  payloadHash: vh, now: new Date('2026-12-10T15:04:05Z'), headers: { 'content-type': 'application/octet-stream', 'content-length': String(vb.length), 'x-amz-content-sha256': vh } });
ok(v.Authorization === 'AWS4-HMAC-SHA256 Credential=AKIDTESTE/20261210/auto/s3/aws4_request, SignedHeaders=content-length;content-type;host;x-amz-content-sha256;x-amz-date, Signature=a0f116c7c96a9a8bc4e791439ecb7c8685b449f009520518abadbb14902d36a4', 'assinatura S3 (SigV4) confere com o vetor', v.Authorization);

const file = path.join(dir, 'resenha-teste.db'); fs.writeFileSync(file, db);
ok((await sendOffsite(file, dir)).skipped === true, 'sem offsite.json: nada sai');
const cfg = { endpoint: 'https://abc123.r2.cloudflarestorage.com/', region: 'auto', bucket: 'balde', accessKeyId: 'AKIDTESTE', secretAccessKey: 'segredo-que-nao-pode-vazar' };
fs.writeFileSync(path.join(dir, 'offsite.json'), JSON.stringify(cfg));
const got = []; let status = 200;
const fetchFn = async (url, o) => { got.push({ url, o }); return { ok: status < 300, status }; };
const r = await sendOffsite(file, dir, { fetchFn, now: new Date('2027-01-01T03:00:00Z') });
ok(r.ok && r.sent.join() === 'diario-5.enc,mensal-01.enc' && got.length === 2, 'manda o diário e, no dia 1, o mensal', r);
const g = got[0];
ok(g?.url === 'https://abc123.r2.cloudflarestorage.com/balde/resenha/diario-5.enc' && g.o.method === 'PUT', 'PUT no balde, com o prefixo resenha/', g?.url);
ok(open(g.o.body, key).equals(db) && g.o.headers['x-amz-content-sha256'] === crypto.createHash('sha256').update(g.o.body).digest('hex') && /^AWS4-HMAC-SHA256 Credential=AKIDTESTE\//.test(g.o.headers.Authorization), 'corpo cifrado, com hash e assinatura');
ok(!JSON.stringify(g.o.headers).includes(cfg.secretAccessKey), 'a chave secreta não vai no pedido');

status = 403; const alerts = [], logs = [];
const job = offsiteJob(dir, { alert: (t) => alerts.push(t), log: (t) => logs.push(t), send: (f, d) => sendOffsite(f, d, { fetchFn }) });
const r2 = await job(file);
ok(!r2.ok && alerts.length === 1 && /403/.test(alerts[0]) && !alerts[0].includes(cfg.secretAccessKey), 'falha vira alerta para o administrador, sem segredo na mensagem', alerts);
status = 200; await job(file);
ok(logs.some(l => /Cópia fora do servidor: diario-/.test(l)), 'deu certo: registra no log', logs);
fs.rmSync(path.join(dir, 'offsite.json'));
const quiet = offsiteJob(dir, { alert: (t) => alerts.push(t), log: (t) => logs.push(t) });
await quiet(file); await quiet(file);
ok(logs.filter(l => /desligada/.test(l)).length === 1 && alerts.length === 1, 'sem configuração: avisa no log uma vez, sem alerta');

fs.rmSync(dir, { recursive: true, force: true });
console.log(fails ? `\n${fails} falha(s)` : '\noffsite: tudo ok');
process.exit(fails ? 1 : 0);
