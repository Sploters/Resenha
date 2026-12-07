// Monitor de queda: roda num computador de fora do servidor (o mesmo do backup, deploy/pc/backup.mjs) e olha o /healthz de
// cada endereço (ex.: o site público e o IP da VPN) a cada minuto. Leve: 2 pedidos por minuto, sem dependências.
//  - "caiu" depois de 3 falhas seguidas (3 min) e "voltou" depois de 2 respostas boas seguidas; quando os dois endereços
//    mudam juntos, um aviso só (alvo "ambos");
//  - grava o estado, a disponibilidade (por hora, 7 dias) e os últimos avisos num JSON (config "status"), para quem
//    quiser ler; as horas em que este computador ficou desligado (ou o monitor parado) entram como "lacunas", não como queda;
//  - aviso de fora (opcional): com "webhook.url" preenchido, faz um POST só quando cai ou volta, com o corpo
//    {"evento":"caiu|voltou","alvo":"<nome>|ambos","desde":"ISO","fora_por_s":N,"erro":"..."} e, se houver segredo,
//    o cabeçalho "Authorization: Bearer <segredo>". Vazio: só grava no JSON;
//  - de hora em hora, se a última cópia do backup (estado.json no destino) tem mais de 24 h, roda o backup.mjs.
// Configuração: o mesmo arquivo JSON do backup (fora do repositório; ver config.exemplo.json), em --config ou
// RESENHA_PC_CONFIG. Uso: node deploy/pc/monitor.mjs [--config arq]          (fica rodando)
//                         node deploy/pc/monitor.mjs [--config arq] --garantir (liga em segundo plano se não estiver)
//                         node deploy/pc/monitor.mjs [--config arq] --uma-vez  (uma checagem, para teste)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const argOf = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const CFG_FILE = path.resolve(argOf('--config') || process.env.RESENHA_PC_CONFIG || '');
if (!fs.existsSync(CFG_FILE) || !fs.statSync(CFG_FILE).isFile()) { console.error('falta a configuração (--config ou RESENHA_PC_CONFIG); veja deploy/pc/config.exemplo.json'); process.exit(2); }
const cfg = () => JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')); // relida a cada aviso: o webhook pode ser preenchido com o monitor rodando
const C = cfg();
const ALVOS = (C.alvos || []).filter(a => a?.nome && a?.url);
if (!ALVOS.length || !C.status) { console.error('configuração sem "alvos" ou "status"'); process.exit(2); }
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PID_FILE = path.join(path.dirname(CFG_FILE), 'monitor.pid');
const STATUS = C.status;
const MIN = +process.env.MONITOR_MS || 60e3; // intervalo entre checagens (menor só nos testes)
const CAI = 3, VOLTA = 2, HORAS = 7 * 24, MAX_EVENTOS = 200, MAX_LACUNAS = 100;
const SO_OLHAR = args.includes('--uma-vez'); // teste manual: não grava nada nem avisa
const iso = (t = Date.now()) => new Date(t).toISOString();

// --- vivo? (pid gravado e status atualizado há menos de 3 min)
function vivo() {
  try {
    const pid = +fs.readFileSync(PID_FILE, 'utf8');
    process.kill(pid, 0);
    const st = JSON.parse(fs.readFileSync(STATUS, 'utf8'));
    return Date.now() - Date.parse(st.atualizado) < 3 * MIN ? pid : 0;
  } catch { return 0; }
}

if (args.includes('--garantir')) {
  const pid = vivo();
  if (pid) { console.log(`monitor já está rodando (pid ${pid})`); process.exit(0); }
  const p = spawn(process.execPath, [fileURLToPath(import.meta.url), '--config', CFG_FILE], { detached: true, stdio: 'ignore', windowsHide: true });
  p.unref();
  console.log(`monitor ligado (pid ${p.pid})`);
  process.exit(0);
}

// --- um pedido ao /healthz: ok só com 200 e {"ok":true}
function checar(a) {
  return new Promise((res) => {
    const t0 = Date.now(), u = new URL(a.url), lib = u.protocol === 'http:' ? http : https;
    // certificadoProprio: o servidor acessado pelo IP da VPN usa o próprio certificado (não o do site); só lemos o healthz
    const req = lib.get(u, { timeout: 10e3, rejectUnauthorized: !a.certificadoProprio, headers: { 'user-agent': 'resenha-monitor' } }, (r) => {
      let body = ''; r.setEncoding('utf8'); r.on('data', d => { if (body.length < 2000) body += d; });
      r.on('end', () => {
        let ok = r.statusCode === 200; try { ok = ok && JSON.parse(body).ok === true; } catch { ok = false; }
        res({ ok, ms: Date.now() - t0, erro: ok ? null : `HTTP ${r.statusCode}` });
      });
    });
    req.on('timeout', () => req.destroy(new Error('sem resposta em 10 s')));
    req.on('error', (e) => res({ ok: false, ms: Date.now() - t0, erro: String(e.code || e.message).slice(0, 120) }));
  });
}

// --- estado (continua do arquivo anterior: o monitor pode ser reiniciado sem perder o histórico)
const st = (() => { try { return JSON.parse(fs.readFileSync(STATUS, 'utf8')); } catch { return {}; } })();
st.alvos ||= {}; st.eventos ||= []; st.lacunas ||= [];
for (const a of ALVOS) {
  st.alvos[a.nome] ||= { estado: 'desconhecido', desde: iso(), horas: [] };
  st.alvos[a.nome].falhas = st.alvos[a.nome].seguidas = 0; // sequências recomeçam a cada partida
}
const salvar = () => {
  if (SO_OLHAR) return;
  st.atualizado = iso();
  fs.mkdirSync(path.dirname(STATUS), { recursive: true });
  const tmp = STATUS + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(st, null, 1));
  fs.renameSync(tmp, STATUS);
};
const lacuna = (de, ate) => {
  const s = Math.round((Date.parse(ate) - Date.parse(de)) / 1000);
  if (s >= 180) { st.lacunas.push({ de, ate, s }); st.lacunas = st.lacunas.slice(-MAX_LACUNAS); }
};
if (st.atualizado && !SO_OLHAR) lacuna(st.atualizado, iso()); // ficou parado (computador desligado, monitor fechado)
if (!SO_OLHAR) st.monitorDesde = iso();

// disponibilidade por hora: [hora ISO, checagens, ok]
function contar(s, ok) {
  const h = iso().slice(0, 13) + ':00Z', last = s.horas[s.horas.length - 1];
  if (last && last[0] === h) { last[1]++; if (ok) last[2]++; } else s.horas.push([h, 1, ok ? 1 : 0]);
  s.horas = s.horas.slice(-HORAS);
  const sum = (n) => { let t = 0, k = 0; for (const [, c, o] of s.horas.slice(-n)) { t += c; k += o; } return t ? Math.round(k / t * 10000) / 100 : null; };
  s.disponibilidade24h = sum(24); s.disponibilidade7d = sum(HORAS);
}

async function avisar(ev) {
  st.eventos.push(ev); st.eventos = st.eventos.slice(-MAX_EVENTOS);
  console.log(`${iso()} ${ev.evento} ${ev.alvo}${ev.fora_por_s != null ? ` (fora por ${ev.fora_por_s} s)` : ''}${ev.erro ? ': ' + ev.erro : ''}`);
  let w; try { w = cfg().webhook || {}; } catch { w = {}; }
  if (!w.url || SO_OLHAR) return;
  try {
    const r = await fetch(w.url, { method: 'POST', signal: AbortSignal.timeout(15e3),
      headers: { 'content-type': 'application/json', ...(w.segredo ? { authorization: `Bearer ${w.segredo}` } : {}) }, body: JSON.stringify(ev) });
    ev.avisado = r.ok ? 'ok' : `HTTP ${r.status}`;
  } catch (e) { ev.avisado = 'falhou: ' + String(e.message).slice(0, 80); }
}

async function rodada() {
  const res = await Promise.all(ALVOS.map(checar));
  const mudou = [];
  ALVOS.forEach((a, i) => {
    const s = st.alvos[a.nome], r = res[i];
    s.ultima = { quando: iso(), ok: r.ok, ms: r.ms, ...(r.erro ? { erro: r.erro } : {}) };
    contar(s, r.ok);
    if (r.ok) { s.falhas = 0; s.seguidas = (s.estado === 'fora' ? (s.seguidas || 0) + 1 : 0); } else { s.falhas = (s.falhas || 0) + 1; s.seguidas = 0; s.ultimoErro = r.erro; }
    if (s.estado !== 'fora' && s.falhas >= CAI) {
      // caiu: conta desde a primeira falha da sequência
      const desde = iso(Date.now() - (CAI - 1) * MIN);
      mudou.push({ evento: 'caiu', nome: a.nome, desde, erro: r.erro }); // também se já estava fora quando o monitor ligou
      s.estado = 'fora'; s.desde = desde;
    } else if (s.estado === 'fora' && s.seguidas >= VOLTA) {
      mudou.push({ evento: 'voltou', nome: a.nome, desde: s.desde, fora_por_s: Math.round((Date.now() - Date.parse(s.desde)) / 1000) });
      s.estado = 'no ar'; s.desde = iso(); s.seguidas = 0;
    } else if (s.estado === 'desconhecido' && r.ok) { s.estado = 'no ar'; s.desde = iso(); }
  });
  for (const evento of ['caiu', 'voltou']) {
    const m = mudou.filter(x => x.evento === evento);
    if (!m.length) continue;
    const todos = m.length === ALVOS.length && ALVOS.length > 1;
    for (const x of todos ? [m[0]] : m) {
      const ev = { evento, alvo: todos ? 'ambos' : x.nome, desde: x.desde, quando: iso() };
      if (evento === 'voltou') ev.fora_por_s = Math.max(...(todos ? m : [x]).map(y => y.fora_por_s));
      if (evento === 'caiu') ev.erro = (todos ? m : [x]).map(y => `${y.nome}: ${y.erro}`).join('; ');
      await avisar(ev);
    }
  }
  salvar();
}

// backup diário: de hora em hora confere a idade da última cópia boa e roda o backup.mjs (que tem trava própria)
function backupEmDia() {
  const script = path.join(HERE, 'backup.mjs');
  let c; try { c = cfg(); } catch { return; }
  if (!c.destino) return;
  // no status vai só quando foi a última cópia e se deu certo (o conteúdo do backup não sai do destino)
  let ultimo = null;
  try { const e = JSON.parse(fs.readFileSync(path.join(c.destino, 'estado.json'), 'utf8')); ultimo = e.ultimoOk || null; st.backup = { ultimoOk: e.ultimoOk || null, ultimo: e.ultimo?.quando || null, ok: !!e.ultimo?.ok, erro: e.ultimo?.erro || null }; } catch { }
  if (!fs.existsSync(script) || (ultimo && Date.now() - Date.parse(ultimo) < 24 * 3600e3)) return;
  const p = spawn(process.execPath, [script, '--config', CFG_FILE], { detached: true, stdio: 'ignore', windowsHide: true });
  p.unref();
  st.backup = { ...(st.backup || {}), disparado: iso() };
}

if (args.includes('--uma-vez')) {
  await rodada();
  for (const a of ALVOS) { const s = st.alvos[a.nome]; console.log(`${a.nome}: ${s.estado} · ${s.ultima.ok ? 'ok' : s.ultima.erro} em ${s.ultima.ms} ms`); }
  process.exit(0);
}

const outro = vivo();
if (outro && outro !== process.pid) { console.log(`monitor já está rodando (pid ${outro})`); process.exit(0); }
fs.writeFileSync(PID_FILE, String(process.pid));
salvar();
let antes = Date.now(), proximaHora = 0;
for (;;) {
  try { await rodada(); } catch (e) { console.error('rodada falhou:', e.message); }
  if (Date.now() >= proximaHora) { proximaHora = Date.now() + 3600e3; try { backupEmDia(); salvar(); } catch (e) { console.error('backup:', e.message); } }
  await new Promise(r => setTimeout(r, MIN - (Date.now() % MIN) + (MIN >= 60e3 ? 1000 : 0))); // alinhado ao minuto
  // o computador dormiu ou hibernou no meio: o tempo parado é lacuna, não queda
  const agora = Date.now();
  if (agora - antes > Math.max(3 * MIN, 180e3)) lacuna(iso(antes), iso(agora));
  antes = agora;
}
