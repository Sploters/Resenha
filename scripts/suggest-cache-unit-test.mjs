// Sugestões de jogos para a turma (server/discover.js): a conta completa vai à Steam 3 vezes seguidas; com a lista
// anterior da turma (guardada em disco), a resposta sai na hora, também depois de reiniciar o servidor, sem o que a
// turma passou a jogar, e a lista nova fica pronta por trás. Steam de mentira, local, com 250 ms por pedido.
// Uso: node scripts/suggest-cache-unit-test.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { mountDiscover } from '../server/discover.js';
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let calls = 0;
const steam = http.createServer((req, res) => {
  calls++;
  const u = new URL(req.url, 'http://x'), input = JSON.parse(u.searchParams.get('input_json') || '{}');
  let out = {};
  if (u.pathname.includes('GetTagList')) out = { response: { tags: [{ tagid: 1001, name: 'Tiro' }, { tagid: 1002, name: 'Tático' }, { tagid: 1003, name: 'Equipe' }] } };
  else if (u.pathname.includes('Query')) out = { response: { store_items: Array.from({ length: 10 }, (_, i) => ({ appid: 20 + i, name: 'Jogo ' + (20 + i), tagids: [1001, 1002, 1003], categories: { supported_player_categoryids: [1] } })) } };
  else if (input.data_request?.include_assets) out = { response: { store_items: input.ids.map(({ appid }) => ({ appid, success: 1, name: 'Jogo ' + appid, assets: {}, tagids: [], reviews: { summary_filtered: { review_count: 1000, percent_positive: 90, review_score_label: 'Muito positivas' } } })) } };
  else out = { response: { store_items: input.ids.map(({ appid }) => ({ appid, name: 'Semente', tags: [{ tagid: 1001, weight: 100 }, { tagid: 1002, weight: 90 }, { tagid: 1003, weight: 50 }], categories: { supported_player_categoryids: [1] } })) } };
  setTimeout(() => res.end(JSON.stringify(out)), 250);
}).listen(0, '127.0.0.1');
await new Promise(r => steam.once('listening', r));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sugestoes-'));
fs.writeFileSync(path.join(dir, 'discover.json'), JSON.stringify({ steamApi: `http://127.0.0.1:${steam.address().port}` }));
const fakeApp = { get() { }, post() { }, put() { }, delete() { }, use() { } };
const boot = () => mountDiscover(fakeApp, { auth: (q, s, n) => n(), dataDir: dir }); // cada boot = servidor reiniciado (memória vazia)
const seeds = [{ appid: '10', title: 'Jogo da turma', weight: 5 }];
const timed = async (p) => { const t = performance.now(), v = await p; return { v, ms: Math.round(performance.now() - t) }; };
try {
  let d = boot();
  const cold = await timed(d.suggest(seeds, new Set(), { limit: 8, slot: 'g1' }));
  ok(cold.v.length > 0 && cold.ms >= 500, 'primeira vez da turma: conta completa (espera a Steam)', { ms: cold.ms, itens: cold.v.length });
  const warm = await timed(d.suggest(seeds, new Set(), { limit: 8, slot: 'g1' }));
  ok(warm.ms < 50 && warm.v.length === cold.v.length, 'de novo, com o cache da memória: na hora', { ms: warm.ms });
  await sleep(2300);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'sugestoes.json'), 'utf8'));
  ok(saved.g1?.items?.length === cold.v.length && Object.keys(saved.g1).join() === 'at,items' && saved.g1.items.every(x => x.appid && !('user_id' in x)), 'a lista da turma fica em disco (só jogos)', Object.keys(saved));

  d = boot(); calls = 0;
  const first = cold.v[0].appid;
  const restart = await timed(d.suggest(seeds, new Set([String(first)]), { limit: 8, slot: 'g1' }));
  ok(restart.ms < 50 && restart.v.length === cold.v.length - 1, 'depois de reiniciar: sai na hora com a lista anterior', { ms: restart.ms, itens: restart.v.length });
  ok(!restart.v.some(x => String(x.appid) === String(first)), 'sem o jogo que a turma passou a jogar');
  await sleep(1500);
  ok(calls >= 3, 'a lista nova foi feita por trás', { pedidos: calls });
  const after = await timed(d.suggest(seeds, new Set([String(first)]), { limit: 8, slot: 'g1' }));
  ok(after.ms < 50 && !after.v.some(x => String(x.appid) === String(first)), 'a visita seguinte já usa a lista nova', { ms: after.ms });

  d = boot();
  const other = await timed(d.suggest(seeds, new Set(), { limit: 8, slot: 'g2' }));
  ok(other.ms >= 500 && other.v.length > 0, 'outra turma não recebe a lista desta', { ms: other.ms });
  const none = await timed(boot().suggest(seeds, new Set(), { limit: 8 }));
  ok(none.ms >= 500, 'sem turma (slot): como antes, espera a conta', { ms: none.ms });
} finally {
  steam.close(); await sleep(2300); fs.rmSync(dir, { recursive: true, force: true });
}
console.log(fails ? `\n${fails} FALHA(S)` : '\nSUGESTÕES OK');
process.exit(fails ? 1 : 0);
