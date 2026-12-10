// Cópia do banco fora do servidor, todo dia, cifrada antes de sair (server/backup.js faz a cópia local; esta manda).
// - Destino: um armazenamento compatível com S3 (Cloudflare R2, Backblaze B2, Wasabi, AWS S3…), configurado em
//   DATA_DIR/offsite.json: { "endpoint": "https://<conta>.r2.cloudflarestorage.com", "region": "auto", "bucket": "…",
//   "accessKeyId": "…", "secretAccessKey": "…", "prefix": "resenha/" }. Sem o arquivo, nada é enviado (só avisa no log
//   uma vez). O arquivo fica no servidor, fora do repositório; nunca vai para o log.
// - Cifra: AES-256-GCM com a chave de DATA_DIR/offsite.key (32 bytes aleatórios, criada na 1ª vez, só o dono lê). Quem
//   guarda o armazenamento não abre nada. GUARDE UMA CÓPIA DA CHAVE FORA DO SERVIDOR: sem ela a cópia não abre.
// - Formato: "RSNHBK1" + IV (12) + banco compactado (gzip) cifrado + etiqueta (16).
// - Nomes que se repetem (o espaço não cresce): diario-<0..6>.enc (dia da semana) e, no dia 1, mensal-<01..12>.enc.
// - Só o banco (contas, servidores, mensagens): os anexos (uploads/, vários GB) não vão.
// Linha de comando (dentro do container: docker exec resenha node server/offsite.js …):
//   node server/offsite.js enviar [pasta-de-dados]                  faz a cópia agora e manda
//   node server/offsite.js abrir <arquivo.enc> <saida.db> [chave]   decifra uma cópia baixada (chave: offsite.key)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const MAGIC = Buffer.from('RSNHBK1');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

// assinatura AWS SigV4 (S3 e compatíveis). headers: os que vão no pedido (o host e o x-amz-date entram aqui)
export function signV4({ method, url, region, service = 's3', accessKeyId, secretAccessKey, headers = {}, payloadHash, now = new Date() }) {
  const u = new URL(url), amz = now.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = amz.slice(0, 8);
  const all = { ...headers, host: u.host, 'x-amz-date': amz };
  const keys = Object.keys(all).map(k => k.toLowerCase()).sort(), val = (k) => String(all[Object.keys(all).find(x => x.toLowerCase() === k)]).trim().replace(/\s+/g, ' ');
  const canonPath = u.pathname.split('/').map(s => enc(decodeURIComponent(s))).join('/') || '/';
  const query = [...u.searchParams].map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&');
  const signed = keys.join(';');
  const canon = [method, canonPath, query, keys.map(k => `${k}:${val(k)}\n`).join(''), signed, payloadHash].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  let k = hmac('AWS4' + secretAccessKey, day); k = hmac(k, region); k = hmac(k, service); k = hmac(k, 'aws4_request');
  const sig = hmac(k, ['AWS4-HMAC-SHA256', amz, scope, sha(canon)].join('\n')).toString('hex');
  return { ...all, Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${sig}` };
}

export function loadKey(dataDir) {
  const f = path.join(dataDir, 'offsite.key');
  try { const k = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'base64'); if (k.length === 32) return k; } catch { /* ainda não existe */ }
  const k = crypto.randomBytes(32); fs.writeFileSync(f, k.toString('base64') + '\n', { mode: 0o600 }); return k;
}
export function seal(buf, key) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  return Buffer.concat([MAGIC, iv, c.update(zlib.gzipSync(buf)), c.final(), c.getAuthTag()]);
}
export function open(buf, key) {
  if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('não é uma cópia do Resenha');
  const iv = buf.subarray(MAGIC.length, MAGIC.length + 12), d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(buf.subarray(-16));
  return zlib.gunzipSync(Buffer.concat([d.update(buf.subarray(MAGIC.length + 12, -16)), d.final()]));
}
export function loadConfig(dataDir) {
  try { const c = JSON.parse(fs.readFileSync(path.join(dataDir, 'offsite.json'), 'utf8')); return c.endpoint && c.bucket && c.accessKeyId && c.secretAccessKey ? c : null; } catch { return null; }
}
export const namesFor = (d = new Date()) => [`diario-${d.getUTCDay()}.enc`, ...(d.getUTCDate() === 1 ? [`mensal-${String(d.getUTCMonth() + 1).padStart(2, '0')}.enc`] : [])];

// manda o arquivo de banco `file` (uma cópia já verificada). Devolve { ok, sent: [nomes], error? }
export async function sendOffsite(file, dataDir, { fetchFn = (...a) => fetch(...a), now = new Date() } = {}) {
  const c = loadConfig(dataDir); if (!c) return { ok: false, skipped: true, error: 'sem DATA_DIR/offsite.json' };
  const body = seal(fs.readFileSync(file), loadKey(dataDir)), hash = sha(body), sent = [];
  for (const name of namesFor(now)) {
    const url = `${String(c.endpoint).replace(/\/+$/, '')}/${c.bucket}/${String(c.prefix ?? 'resenha/').replace(/^\/+/, '')}${name}`;
    const headers = signV4({ method: 'PUT', url, region: c.region || 'auto', accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey, payloadHash: hash, now,
      headers: { 'content-type': 'application/octet-stream', 'content-length': String(body.length), 'x-amz-content-sha256': hash } });
    const r = await fetchFn(url, { method: 'PUT', headers, body, signal: AbortSignal.timeout(120e3) });
    if (!r.ok) return { ok: false, sent, error: `armazenamento respondeu ${r.status} em ${name}` };
    sent.push(name);
  }
  return { ok: true, sent, size: body.length };
}

// depois de cada cópia local automática (server/backup.js startBackups): manda e avisa o administrador se falhar
export function offsiteJob(dataDir, { alert = () => { }, log = console.log, send = sendOffsite } = {}) {
  let warned = false;
  return async (file) => {
    const r = await send(file, dataDir).catch(e => ({ ok: false, error: e.message }));
    if (r.ok) log(`  Cópia fora do servidor: ${r.sent.join(', ')} (${(r.size / 1048576).toFixed(1)} MB cifrados)`);
    else if (r.skipped) { if (!warned) { warned = true; log('  Cópia fora do servidor desligada: falta DATA_DIR/offsite.json (server/offsite.js)'); } }
    else alert(`A cópia do banco fora do servidor falhou: ${r.error}`);
    return r;
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [cmd, a, b, k] = process.argv.slice(2);
  if (cmd === 'abrir' && a && b) {
    const key = k ? Buffer.from(fs.readFileSync(k, 'utf8').trim(), 'base64') : loadKey(process.env.DATA_DIR || path.resolve('data'));
    fs.writeFileSync(b, open(fs.readFileSync(a), key)); console.log(`Pronto: ${b}. Confira com: node server/backup.js verificar ${b}`);
  } else if (cmd === 'enviar') {
    const dataDir = a || process.env.DATA_DIR || path.resolve('data');
    const { DatabaseSync } = await import('node:sqlite'), { makeBackup, backupDirOf } = await import('./backup.js');
    const db = new DatabaseSync(path.join(dataDir, 'resenha.db'), { readOnly: true });
    const r = await makeBackup(db, backupDirOf(dataDir)); db.close();
    if (!r.ok) { console.error('Cópia local falhou:', r.error); process.exit(1); }
    const s = await sendOffsite(r.file, dataDir); console.log(s.ok ? `Enviado: ${s.sent.join(', ')} (${(s.size / 1048576).toFixed(1)} MB cifrados)` : `Não enviado: ${s.error}`); process.exit(s.ok ? 0 : 1);
  } else { console.log('uso: node server/offsite.js enviar [pasta-de-dados] | abrir <arquivo.enc> <saida.db> [arquivo-da-chave]'); process.exit(1); }
}
