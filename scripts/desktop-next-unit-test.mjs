// Resenha Next (desktop-next/montar.mjs e o canal /api/desktop-next/update de server/desktopupdate.js), sem rede nem Electron:
// - toda troca de identidade ainda acha o texto no desktop/ de hoje (se o desktop/ mudar, este teste acusa antes do CI do Next);
// - o Next fica com nome, pasta de dados, update, chave e instalador próprios, e com a MESMA pasta de clipes do atual;
// - o servidor só entrega ao Next a pré-release next-v* com o instalador do Next, nunca a release do atual.
//   node scripts/desktop-next-unit-test.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { patched, nextPackage, SRC, ID } from '../desktop-next/montar.mjs';
import { pickNext, NEXT_SETUP } from '../server/desktopupdate.js';

let fails = 0;
const ok = (cond, msg) => { console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) fails++; };
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8').replace(/\r\n/g, '\n');

let out = {};
try { out = patched(read); ok(true, 'todas as trocas acham o texto no desktop/ de hoje'); } catch (e) { ok(false, e.message); }
const main = out['main.js'] || '';
ok(main.includes(`app.setAppUserModelId('${ID.appId}')`) && !main.includes("setAppUserModelId('br.resenha.app')"), 'appId próprio (br.resenha.next)');
ok(main.includes(`path.join(base, '${ID.name}')`) && (out['boot.js'] || '').includes(`path.join(base, '${ID.name}')`), 'pasta de dados própria no main.js e no boot.js (trava de instância separada)');
ok(!main.includes("path.join(base, 'LocalCord')"), 'o Next não adota a pasta antiga do LocalCord');
ok(main.includes(`'${ID.api}'`) && !main.includes("'/api/desktop/update'"), 'update só pelo /api/desktop-next/update');
ok(main.includes('if (false) found = await ghUpd.findGithubUpdate('), 'sem a busca direta no GitHub (acharia o atual)');
ok(!main.includes('`Resenha-Setup-${') && main.split('`Resenha-Next-Setup-${').length === 3, 'só aceita o instalador Resenha-Next-Setup-X.exe');
ok(/\/\^Resenha-Next-Setup-/.test(out['updready.js'] || ''), 'instalação na saída também exige o nome do Next');
ok(main.includes("path.join(videos(), 'Resenha')"), 'clipes na MESMA pasta do atual (Vídeos\\Resenha)');
ok((out['preload.js'] || '').includes("flavor: 'next',"), "preload expõe lcDesktop.flavor = 'next'");
ok(!/['`]Resenha —/.test(main) && main.includes("'Resenha Next — mensagens não lidas'"), 'dica da bandeja diz "Resenha Next" também com menções e não lidas');
ok((out['connect.html'] || '').includes('<title>Resenha Next</title>'), 'tela de conectar com o título "Resenha Next"');
{ // o título da janela segue a página, mas sempre como "Resenha Next"
  const line = main.split('\n').find(l => l.includes("win.on('page-title-updated'")) || '';
  const handler = new Function('win', `return ${line.trim().replace(/^win\.on\('page-title-updated', /, '').replace(/\);$/, '')}`);
  const seen = []; let stopped = 0; const fn = handler({ setTitle: (s) => seen.push(s) });
  for (const t of ['Resenha', '(3) #geral · Resenha', 'Configurações', '', 'Resenha Next']) fn({ preventDefault: () => stopped++ }, t);
  ok(stopped === 5 && JSON.stringify(seen) === JSON.stringify(['Resenha Next', '(3) #geral · Resenha Next', 'Configurações — Resenha Next', 'Resenha Next', 'Resenha Next']), `título da janela sempre com "Resenha Next", sem repetir (${seen.join(' | ')})`);
}

// chave própria: a pública do Next, diferente da do atual, e o módulo continua carregando
const require = createRequire(import.meta.url);
const pub = fs.readFileSync(new URL('../desktop-next/updatekey.pub', import.meta.url), 'utf8').trim();
const tmp = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TEMP || process.env.TMPDIR || '/tmp'), 'next-key-'));
fs.writeFileSync(path.join(tmp, 'updatekey.js'), out['updatekey.js'] || '');
const nk = require(path.join(tmp, 'updatekey.js')), ck = require('../desktop/updatekey.js');
ok(nk.PUBLIC_KEY.trim() === pub && nk.PUBLIC_KEY.trim() !== ck.PUBLIC_KEY.trim(), 'chave pública própria do Next');
ok(crypto.createPublicKey(nk.PUBLIC_KEY).asymmetricKeyType === 'ed25519', 'a chave do Next é Ed25519 válida');
fs.rmSync(tmp, { recursive: true, force: true });

const pkg = nextPackage(JSON.parse(read('package.json'))), cur = JSON.parse(read('package.json'));
ok(pkg.build.appId === ID.appId && pkg.build.productName === ID.name, 'instalador com nome e appId próprios');
ok(pkg.build.nsis.guid !== cur.build.nsis.guid && /^[0-9a-f-]{36}$/.test(pkg.build.nsis.guid), 'GUID do instalador diferente do atual (os dois ficam instalados)');
ok(pkg.build.nsis.artifactName === 'Resenha-Next-Setup-${version}.${ext}' && NEXT_SETUP.test('Resenha-Next-Setup-0.1.0.exe'), 'arquivo Resenha-Next-Setup-X.exe');
ok(JSON.stringify(pkg.build.win.target) === '["nsis"]' && !pkg.build.portable && !pkg.build.linux, 'só o instalador do Windows');
ok(cur.build.appId === 'br.resenha.app', 'o package.json do atual não muda');

// servidor: escolhe a pré-release do Next mais nova com o instalador; ignora o atual, rascunhos e tags estranhas
const asset = (name) => ({ name, size: 1, id: 1 });
const list = [
  { tag_name: 'v1.0.80', prerelease: false, assets: [asset('Resenha-Setup-1.0.80.exe')] },
  { tag_name: 'next-v0.1.3', prerelease: true, draft: true, assets: [asset('Resenha-Next-Setup-0.1.3.exe')] },
  { tag_name: 'next-v0.1.2', prerelease: true, assets: [asset('Resenha-Setup-0.1.2.exe')] },
  { tag_name: 'next-v0.1.1', prerelease: true, assets: [asset('Resenha-Next-Setup-0.1.1.exe'), asset('Resenha-Next-Setup-0.1.1.exe.sig')] },
  { tag_name: 'next-v0.1.0', prerelease: true, assets: [asset('Resenha-Next-Setup-0.1.0.exe')] },
];
ok(pickNext(list)?.tag_name === 'next-v0.1.1', 'servidor entrega a pré-release next-v* mais nova com o instalador do Next');
ok(pickNext([list[0]]) === null && pickNext(null) === null, 'sem pré-release do Next: nada (nunca a release do atual)');
ok(pickNext([{ tag_name: 'next-v0.2.0', prerelease: false, assets: [asset('Resenha-Next-Setup-0.2.0.exe')] }]) === null, 'release do Next que não é pré-release é ignorada');
ok(!NEXT_SETUP.test('Resenha-Setup-1.0.80.exe'), 'o instalador do atual não passa como do Next');

console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
