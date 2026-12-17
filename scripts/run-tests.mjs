// Roda os testes (scripts/*-test.mjs) um por vez, cada um num processo próprio com tempo limite, e mostra um resumo.
// Usado pela verificação automática do GitHub (.github/workflows/testes.yml) e à mão:
//   node scripts/run-tests.mjs                 # todos (scripts/*-test.mjs, menos os "fora" de scripts/tests.json)
//   node scripts/run-tests.mjs ux privacy      # só os que têm esse pedaço no nome
//   node scripts/run-tests.mjs --shard 2/4     # a 2ª de 4 partes (para dividir entre máquinas)
//   node scripts/run-tests.mjs --all           # inclui os marcados como "fora" em tests.json (para descobrir o estado)
//   node scripts/run-tests.mjs --shard 2/4 --lista  # só mostra quais rodariam, com o tempo de cada um
// Um teste novo não precisa de linha em arquivo nenhum: o tempo vem de scripts/tests-tempos.json (medido no GitHub e
// atualizado à parte) ou de `// tempo-ci: N` no próprio teste, ou fica em 60 s (scripts/tempos-testes.mjs)
// Um por vez porque vários testes usam a mesma porta e o servidor de voz (RTC) na porta padrão.
// Sai com código 1 se algum falhar. No GitHub, o resumo vai para a página da execução ($GITHUB_STEP_SUMMARY).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lerTempos, tempoDe } from './tempos-testes.mjs';

const args = process.argv.slice(2), flag = (k) => args.includes(k), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const cfg = JSON.parse(fs.readFileSync(new URL('./tests.json', import.meta.url), 'utf8'));
const TIMEOUT = +(opt('--timeout') || cfg.timeoutSecs || 300) * 1000, RETRY = !flag('--no-retry');
const VALUED = ['--shard', '--timeout', '--json']; // opções que levam um valor logo depois
// no PC de quem usa o Resenha: os testes (e o servidor e o navegador que eles abrem, que herdam) só usam a CPU que sobra.
// Rodam sempre um por vez
if (process.platform === 'win32' && !process.env.GITHUB_ACTIONS) try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* sem permissão: segue na normal */ }
const words = args.filter((a, i) => !a.startsWith('--') && !VALUED.includes(args[i - 1]));
let files = fs.readdirSync('scripts').filter(f => /-test\.mjs$/.test(f)).sort();
const off = cfg.off || {};
if (!flag('--all')) files = files.filter(f => !off[f.replace(/\.mjs$/, '')]);
if (words.length) files = files.filter(f => words.some(w => f.includes(w)));
// Windows: os testes que abrem janela de verdade (tests.json "xvfb": Electron, navegador com tela) ficam de fora, para
// não pipocar janela na tela de quem usa o PC. TESTES_COM_JANELA=1 roda mesmo assim
if (process.platform === 'win32' && process.env.TESTES_COM_JANELA !== '1') {
  const comJanela = files.filter(f => (cfg.xvfb || []).includes(f.replace(/\.mjs$/, '')));
  if (comJanela.length) { console.error(`(Windows: ${comJanela.length} teste(s) com janela de fora: ${comJanela.join(', ')}. TESTES_COM_JANELA=1 roda.)`); files = files.filter(f => !comJanela.includes(f)); }
}
const shard = opt('--shard');
if (shard) {
  // divide pelo tempo de cada teste (scripts/tempos-testes.mjs: medido no GitHub, `// tempo-ci:` no teste ou 60 s), para
  // as partes terminarem juntas. O `secs` antigo do tests.json ainda vale, se algum PR velho trouxer
  const tempos = { ...lerTempos(), ...(cfg.secs || {}) }, t = Object.fromEntries(files.map(f => [f, tempoDe(f, tempos)]));
  const [i, n] = shard.split('/').map(Number), parts = Array.from({ length: n }, () => ({ t: 0, f: [] }));
  for (const f of [...files].sort((a, b) => t[b] - t[a])) {
    const p = parts.reduce((a, b) => (b.t < a.t ? b : a)); p.f.push(f); p.t += t[f];
  }
  files = parts[i - 1].f.sort();
}
// --lista: só mostra quais testes rodariam (com --shard, os desta parte) e sai, sem rodar nada
if (flag('--lista')) { const tempos = { ...lerTempos(), ...(cfg.secs || {}) }; for (const f of files) console.log(`${f} ${tempoDe(f, tempos)}`); process.exit(0); }

// navegador: cada teste usa process.env.BROWSER (sem ela, uns procuram o Edge do Windows, outros o Chromium da nuvem).
// Aqui acha o desta máquina e passa para todos: Chromium do Playwright, Chrome/Chromium do sistema (o GitHub tem o Chrome) ou o Edge
if (!process.env.BROWSER) {
  const pw = (() => { try { return fs.readdirSync('/opt/pw-browsers').filter(d => /^chromium-\d+$/.test(d)).sort().reverse().map(d => `/opt/pw-browsers/${d}/chrome-linux64/chrome`); } catch { return []; } })();
  const cands = [...pw, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  const found = cands.find(p => fs.existsSync(p));
  if (found) process.env.BROWSER = found;
}
// pasta dos prints e resultados que vários testes gravam (antes dependia de outro teste ter criado na mesma máquina)
fs.mkdirSync('.testshots', { recursive: true });
console.log('Navegador: ' + (process.env.BROWSER || 'nenhum encontrado (defina BROWSER)'));

const HAS_XVFB = process.platform === 'linux' && ['/usr/bin/xvfb-run', '/usr/local/bin/xvfb-run'].some(p => fs.existsSync(p));
const tail = (s, n = 25) => s.split('\n').filter(Boolean).slice(-n).join('\n');
// resumo de uma falha: as linhas FAIL/erro da saída inteira (a verificação que falhou pode estar bem antes do fim) + o fim
const failView = (s, n = 25) => { const L = s.split('\n').filter(Boolean), last = L.slice(-n), bad = L.slice(0, -n).filter(l => /^\s*(FAIL|ERRO|EXCE|PAGEERROR)\b|\[tempo limite|--- 2ª tentativa/.test(l)); return (bad.length ? bad.join('\n') + '\n…\n' : '') + last.join('\n'); };
const WIN = process.platform === 'win32';
// motivo curto de uma falha: as primeiras linhas FAIL/erro (ou o fim da saída, se não houver nenhuma)
const why = (s) => { const L = s.split('\n').map(l => l.trim()).filter(l => /^(FAIL|ERRO|EXCE|PAGEERROR)\b|\[tempo limite/.test(l)).map(l => l.slice(0, 300)); return L.length ? L.slice(0, 5).join('\n') : tail(s, 5); };
const GH = !!process.env.GITHUB_ACTIONS;
const ghMsg = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const ghProp = (s) => ghMsg(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
function runOne(f) {
  return new Promise((resolve) => {
    const t0 = Date.now(); let out = '';
    // grupo de processos próprio: no tempo limite, derruba também o servidor e o navegador que o teste abriu.
    // EXIT_WITH_PARENT: o servidor que o teste abre se encerra sozinho se o teste morrer (server/parentwatch.js; no Windows
    // o kill do grupo não funciona)
    // Windows: sem "detached" (lá ele tira o console do teste, e cada node/git que o teste abre virava uma janela preta
    // piscando na tela) e com windowsHide; o servidor do teste sai junto pelo EXIT_WITH_PARENT
    // testes que abrem janela de verdade (Electron, navegador sem "headless"): no Linux sem tela, numa tela virtual (xvfb-run)
    const needX = (cfg.xvfb || []).includes(f.replace(/\.mjs$/, '')) && process.platform === 'linux' && !process.env.DISPLAY && HAS_XVFB;
    const [cmd, argv] = needX ? ['xvfb-run', ['-a', process.execPath, path.join('scripts', f)]] : [process.execPath, [path.join('scripts', f)]];
    // HEALTH_DISK_PCT=0: sem o alerta "Disco quase cheio" da máquina de teste (com menos de 10% livre, ele virava aviso
    // na tela do administrador no meio do teste e cobria menus e botões: gifs, community2, focus-fly). O limite de 2 GB fica.
    const p = spawn(cmd, argv, { windowsHide: true, env: { ...process.env, WS_URL_TOKEN: '1', NODE_NO_WARNINGS: '1', EXIT_WITH_PARENT: '1', STATIC_SQUEEZE: process.env.STATIC_SQUEEZE ?? '0', HEALTH_DISK_PCT: process.env.HEALTH_DISK_PCT ?? '0' }, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
    const kill = () => { try { if (WIN) p.kill('SIGKILL'); else process.kill(-p.pid, 'SIGKILL'); } catch { } };
    const timer = setTimeout(() => { out += `\n[tempo limite de ${TIMEOUT / 1000} s]`; kill(); }, TIMEOUT);
    p.on('close', (code) => {
      clearTimeout(timer); kill(); // sobra de processo (servidor filho) não segura o próximo teste
      const fails = (out.match(/^\s*FAIL\b/gm) || []).length;
      resolve({ f, ok: code === 0 && !/\[tempo limite/.test(out), code, secs: Math.round((Date.now() - t0) / 1000), fails, out });
    });
  });
}

console.log(`${files.length} teste(s)${shard ? ` (parte ${shard})` : ''}, um por vez, até ${TIMEOUT / 1000} s cada\n`);
const results = [];
for (const f of files) {
  process.stdout.write(`▶ ${f} … `);
  // preparo (tests.json → prepare): dados gerados (bancos grandes do scripts/load) ou programa compilado que o teste espera
  // achar pronto. Só roda se o arquivo `needs` não existe (numa máquina nova, como a do GitHub).
  const prep = cfg.prepare?.[f.replace(/\.mjs$/, '')];
  if (prep && !fs.existsSync(prep.needs)) {
    const t0 = Date.now(), [cmd, ...a] = prep.run;
    try { execFileSync(cmd === 'node' ? process.execPath : cmd, a, { windowsHide: true, cwd: prep.cwd || '.', env: { ...process.env, ...(prep.env || {}) }, stdio: 'pipe', timeout: TIMEOUT }); process.stdout.write(`(preparo ${Math.round((Date.now() - t0) / 1000)} s) `); }
    catch (e) { const r = { f, ok: false, code: 'preparo', secs: Math.round((Date.now() - t0) / 1000), fails: 0, out: `preparo falhou: ${prep.run.join(' ')}\n${String(e.stderr || e.message)}` }; results.push(r); console.log('FALHOU no preparo'); console.log(tail(r.out).replace(/^/gm, '    ')); continue; }
  }
  let r = await runOne(f);
  // falhou: roda de novo uma vez; se passar, fica marcado como instável (aparece no resumo, mas não reprova)
  if (!r.ok && RETRY) { const r2 = await runOne(f); r = r2.ok ? { ...r2, flaky: true, first: r } : { ...r2, out: r.out + '\n--- 2ª tentativa ---\n' + r2.out }; }
  results.push(r);
  console.log(r.ok ? `ok (${r.secs} s)${r.flaky ? ' — passou na 2ª tentativa' : ''}` : `FALHOU (${r.secs} s)`);
  // no GitHub: aviso (anotação) com o nome do teste e as linhas FAIL, no topo da página da execução e nos checks do PR
  if (GH && !r.ok) console.log(`::error title=${ghProp('Teste falhou: ' + r.f.replace(/\.mjs$/, ''))}::${ghMsg(why(r.out))}`);
  else if (GH && r.flaky) console.log(`::warning title=${ghProp('Teste instável (passou na 2ª): ' + r.f.replace(/\.mjs$/, ''))}::${ghMsg(why(r.first.out))}`);
  // medidas que o teste imprime (linhas "  medida …", ex.: som e imagem parada no deploy): ficam numa anotação mesmo quando passa
  const med = r.ok ? (r.out.match(/^ *medida .*$/gm) || []).map(x => x.trim()) : [];
  if (GH && med.length) console.log(`::notice title=${ghProp('Medidas: ' + r.f.replace(/\.mjs$/, ''))}::${ghMsg(med.join('\n'))}`);
  if (!r.ok) console.log(failView(r.out).replace(/^/gm, '    '));
  // instável: mostra por que a 1ª tentativa falhou (sem isso o motivo some e não dá para consertar pelo log do GitHub)
  else if (r.flaky) console.log(('--- 1ª tentativa (falhou) ---\n' + failView(r.first.out, 15)).replace(/^/gm, '    '));
}

const bad = results.filter(r => !r.ok), flaky = results.filter(r => r.flaky), total = results.reduce((a, r) => a + r.secs, 0);
console.log(`\n${results.length - bad.length} de ${results.length} passaram em ${Math.round(total / 60)} min` + (flaky.length ? `; instáveis: ${flaky.map(r => r.f).join(', ')}` : '') + (bad.length ? `\nFalharam: ${bad.map(r => r.f).join(', ')}` : ''));
if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(results.map(({ out, first, ...r }) => ({ ...r, tail: tail(out, 40), firstTail: first ? tail(first.out, 40) : undefined })), null, 2));
if (process.env.GITHUB_STEP_SUMMARY) {
  const row = (r) => `| ${r.ok ? (r.flaky ? '⚠️ instável' : '✅') : '❌'} | \`${r.f.replace(/\.mjs$/, '')}\` | ${r.secs} s | ${r.ok ? '' : (r.out.includes('[tempo limite') ? 'tempo limite' : why(r.out).split('\n')[0].slice(0, 160).replace(/\|/g, '\\|') || 'código ' + r.code)} |`; // a 1ª linha FAIL direto na tabela
  const md = [`### Testes${shard ? ` — parte ${shard}` : ''}: ${results.length - bad.length} de ${results.length} passaram`, '', '| | Teste | Tempo | |', '|---|---|---|---|', ...[...bad, ...flaky, ...results.filter(r => r.ok && !r.flaky)].map(row), '',
    ...bad.map(r => `<details><summary>❌ ${r.f}</summary>\n\n\`\`\`\n${failView(r.out, 40).replace(/```/g, "'''")}\n\`\`\`\n</details>`),
    ...flaky.map(r => `<details><summary>⚠️ ${r.f} (1ª tentativa)</summary>\n\n\`\`\`\n${failView(r.first.out, 40).replace(/```/g, "'''")}\n\`\`\`\n</details>`)].join('\n');
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
}
process.exit(bad.length ? 1 : 0);
