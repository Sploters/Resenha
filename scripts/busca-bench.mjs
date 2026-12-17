// Busca enquanto digita num servidor grande: quanto o servidor leva para responder a cada letra (o app pede as duas listas
// juntas, /api/search e /api/search/groups, 300 ms depois da última tecla; public/gsearch.js).
// Uso: node scripts/busca-bench.mjs [mensagens=300000]
import { ownServer } from './test-server.mjs';
const N = +process.argv[2] || 300000, PORT = 3471, DIR = './.testdata-buscabench';
const BASE = await ownServer('buscabench', PORT, 41871, { DISCOVER_OFF: '1' });
const call = (tok, m, p, b) => fetch(BASE + '/api' + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: b ? JSON.stringify(b) : undefined }).then(r => r.json());
try {
  const u = await call('', 'POST', '/register', { username: 'ana', password: 'Teste.senha-123' }), tok = u.token;
  const g = await call(tok, 'POST', '/guilds', { name: 'Grande' }), chs = [(await call(tok, 'GET', `/guilds/${g.id}/channels`)).channels.find(c => c.type === 0)];
  for (let i = 0; i < 9; i++) chs.push(await call(tok, 'POST', `/guilds/${g.id}/channels`, { name: 'canal' + i, type: 0 }));
  const me = (await call(tok, 'PATCH', '/me', {})).id;
  // vocabulário fixo (mesma semente): palavras comuns + nomes de jogos; o que se digita aparece em muitas mensagens
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const W = 'a o e de que não um uma para com bora jogo jogar jogos joguei hoje amanhã noite partida ranked valorant minecraft cs fortnite lol rocket league call voz chama galera time vitória derrota mapa skin build patch servidor rapaziada beleza tranquilo massa top demais ruim lag ping fps mouse teclado headset monitor live stream clipe print link'.split(' ');
  const msg = () => Array.from({ length: 4 + Math.floor(rnd() * 10) }, () => W[Math.floor(rnd() * W.length)]).join(' ');
  const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(DIR + '/resenha.db');
  const t0 = Date.now(), base = BigInt(Date.now() * 1000), ins = db.prepare("INSERT INTO messages(id, channel_id, author_id, content, created_at, attachments) VALUES(?,?,?,?,?, '[]')");
  // em lotes curtos: uma gravação longa por fora segurava o banco e o servidor de teste caía esperando a vez
  for (let i = 1; i <= N;) { db.exec('BEGIN'); for (const end = Math.min(N, i + 4999); i <= end; i++) ins.run(String(base - BigInt((N - i) * 1000)), chs[i % chs.length].id, me, msg(), Date.now() - (N - i) * 1000); db.exec('COMMIT'); await new Promise(r => setTimeout(r, 20)); }
  db.close();
  console.log(`  ${N} mensagens em ${chs.length} canais (${((Date.now() - t0) / 1000).toFixed(0)} s para criar)`);
  const typed = ['j', 'jo', 'jog', 'jogo', 'jogo r', 'jogo ra', 'jogo ranked', 'v', 'va', 'valorant'];
  const time = async (p) => { const t = performance.now(); const r = await fetch(BASE + '/api' + p, { headers: { authorization: 'Bearer ' + tok } }); await r.text(); return performance.now() - t; };
  const med = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const out = {};
  for (const [nome, sc] of [['tudo', '&all=1'], ['servidor', `&guild=${g.id}`]]) {
    for (const q of typed) {
      const e = encodeURIComponent(q), a = [], b = [];
      for (let k = 0; k < 5; k++) { const [x, y] = await Promise.all([time(`/search?q=${e}${sc}&sort=new`), time(`/search/groups?q=${e}&scope=${nome === 'tudo' ? 'all' : g.id}&sort=new`)]); a.push(x); b.push(y); }
      out[`${nome} "${q}"`] = { lista_ms: Math.round(med(a)), grupos_ms: Math.round(med(b)) };
    }
  }
  for (const [k, v] of Object.entries(out)) console.log(`  ${k.padEnd(24)} lista ${String(v.lista_ms).padStart(5)} ms   grupos ${String(v.grupos_ms).padStart(5)} ms`);
  const all = Object.values(out).map(v => Math.max(v.lista_ms, v.grupos_ms));
  console.log(`  pior resposta por letra: ${Math.max(...all)} ms; mediana: ${med(all)} ms`);
} catch (e) { console.log('  ERRO', e); process.exitCode = 1; } finally { process.exit(); } // o servidor sai junto; a pasta de dados (grande) é apagada na próxima rodada
