// Resenha Next: o app de PC novo, instalado ao lado do atual (Shared/resenha-next-plano.md, etapa 0).
// O Next não tem cópia do código: este script monta desktop-next/app a partir de desktop/ (o mesmo código do app atual)
// e troca só a identidade. Assim desktop/ não muda (mudar desktop/ solta versão nova do app atual) e cada correção do
// atual chega ao Next na versão seguinte dele.
// O que muda no Next:
// - nome "Resenha Next", appId br.resenha.next, instalador com GUID próprio (Resenha-Next-Setup-X.exe), pasta de dados
//   %APPDATA%\Resenha Next (trava de instância única separada, porque ela segue a pasta de dados);
// - update só por /api/desktop-next/update (pré-releases next-v*), com a chave pública própria (desktop-next/updatekey.pub):
//   um app recusa o instalador do outro (nome e chave diferentes). Sem a busca direta no GitHub, que olharia o atual;
// - lcDesktop.flavor = 'next' para o código da página que for só do Next;
// - a pasta dos clipes NÃO muda: os dois gravam em Vídeos\Resenha (decisão de 12/12).
// Cada troca precisa achar o texto exato no código do atual: se o desktop/ mudar e uma troca não achar, o script para
// (o CI do Next acusa) em vez de montar um app pela metade. Teste: scripts/desktop-next-unit-test.mjs.
//   node desktop-next/montar.mjs   (antes: npm ci e node build-native.mjs em desktop/)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SRC = path.join(HERE, '..', 'desktop'), OUT = path.join(HERE, 'app');
export const ID = { appId: 'br.resenha.next', name: 'Resenha Next', guid: '7b46069f-22e4-4307-9108-6787acc62589', setup: 'Resenha-Next-Setup', api: '/api/desktop-next/update' };
const PUB = () => fs.readFileSync(path.join(HERE, 'updatekey.pub'), 'utf8').trim();

// [arquivo, texto do atual, texto do Next, quantas vezes aparece]
export const PATCHES = () => [
  ['main.js', "dir = path.join(base, 'Resenha'), old = path.join(base, 'LocalCord')", `dir = path.join(base, '${ID.name}'), old = path.join(base, '.sem-pasta-antiga')`, 1],
  ['boot.js', "dir = path.join(base, 'Resenha'), old = path.join(base, 'LocalCord')", `dir = path.join(base, '${ID.name}'), old = path.join(base, '.sem-pasta-antiga')`, 1],
  ['main.js', "app.setAppUserModelId('br.resenha.app')", `app.setAppUserModelId('${ID.appId}')`, 1],
  ['main.js', "new URL('/api/desktop/update', cfg.server)", `new URL('${ID.api}', cfg.server)`, 1],
  ['main.js', '`Resenha-Setup-${', '`' + ID.setup + '-${', 2],
  ['main.js', 'if (!found) found = await ghUpd.findGithubUpdate(', 'if (false) found = await ghUpd.findGithubUpdate(', 1], // o GitHub direto acharia o atual
  ['main.js', "title: 'Resenha', icon: icon()", `title: '${ID.name}', icon: icon()`, 1],
  ['main.js', "if (s.name === 'Resenha' ||", `if (s.name === '${ID.name}' ||`, 1], // a própria janela fora da lista do que transmitir
  ['main.js', "tray.setToolTip('Resenha');", `tray.setToolTip('${ID.name}');`, 1],
  ['main.js', "{ label: 'Resenha', enabled: false }", `{ label: '${ID.name}', enabled: false }`, 1],
  ['main.js', ": 'Resenha');", `: '${ID.name}');`, 1],
  ['main.js', '`Resenha — ${badge}', '`' + ID.name + ' — ${badge}', 1],
  ['main.js', "'Resenha — mensagens não lidas'", `'${ID.name} — mensagens não lidas'`, 1],
  // a janela copia o título da página ("Resenha"): no Next, sempre "Resenha Next", para não confundir com o atual
  ['main.js', "win.on('page-title-updated', (e, t) => { win.setTitle(t); });", `win.on('page-title-updated', (e, t) => { e.preventDefault(); t = String(t || ''); win.setTitle(t.includes('${ID.name}') ? t : /\\bResenha\\b(?! Next)/.test(t) ? t.replace(/\\bResenha\\b(?! Next)/, '${ID.name}') : t ? \`\${t} — ${ID.name}\` : '${ID.name}'); });`, 1],
  ['connect.html', '<title>Resenha</title>', `<title>${ID.name}</title>`, 1],
  ['connect.html', '<h1>Resenha</h1>', `<h1>${ID.name}</h1>`, 1],
  ['updready.js', '/^Resenha-Setup-\\d+\\.\\d+\\.\\d+\\.exe$/i', `/^${ID.setup}-\\d+\\.\\d+\\.\\d+\\.exe$/i`, 1],
  ['preload.js', "  isDesktop: true,\n", "  isDesktop: true,\n  flavor: 'next',\n", 1],
  ['updatekey.js', /-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/, PUB(), 1],
];

const count = (s, f) => (typeof f === 'string' ? s.split(f).length - 1 : (s.match(new RegExp(f.source, 'g')) || []).length);
// aplica as trocas no texto dos arquivos (read(nome) -> texto, com \n) e devolve { nome: texto novo }; erro se não bater
export function patched(read) {
  const out = {};
  for (const [file, from, to, n] of PATCHES()) {
    const s = out[file] ?? read(file), got = count(s, from);
    if (got !== n) throw new Error(`${file}: esperava ${n}x "${String(from).slice(0, 70)}", achei ${got}x (o desktop/ mudou: ajuste desktop-next/montar.mjs)`);
    out[file] = typeof from === 'string' ? s.split(from).join(to) : s.replace(from, to);
  }
  return out;
}
// package.json do Next: identidade, só o instalador do Windows (sem portátil nem Linux por enquanto)
export function nextPackage(pkg) {
  const p = structuredClone(pkg), b = p.build;
  p.description = `${ID.name}: o app de PC novo do Resenha, instalado ao lado do atual`;
  b.appId = ID.appId; b.productName = ID.name;
  b.win.target = ['nsis']; b.nsis = { ...b.nsis, guid: ID.guid, artifactName: `${ID.setup}-\${version}.\${ext}` };
  for (const k of ['portable', 'linux', 'appImage', 'deb', 'rpm']) delete b[k];
  return p;
}

function build() {
  const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8').replace(/\r\n/g, '\n');
  const files = patched(read), pkg = nextPackage(JSON.parse(read('package.json')));
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.cpSync(SRC, OUT, { recursive: true, filter: (s) => !/[\\/](node_modules|dist)$/.test(s) });
  for (const [f, s] of Object.entries(files)) fs.writeFileSync(path.join(OUT, f), s);
  fs.writeFileSync(path.join(OUT, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  // as dependências (Electron e electron-builder) são as do desktop/: um link, sem instalar de novo
  if (fs.existsSync(path.join(SRC, 'node_modules'))) fs.symlinkSync(path.join(SRC, 'node_modules'), path.join(OUT, 'node_modules'), 'junction');
  console.log(`${ID.name} montado em desktop-next/app (${Object.keys(files).length} arquivos trocados)`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) build();
