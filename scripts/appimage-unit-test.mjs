// Troca do AppImage pela versão nova (desktop/appimage.js, usada pela atualização no Linux):
// - o arquivo do app passa a ter o conteúdo novo, executável (755), sem sobrar a cópia temporária;
// - um "programa aberto" com o arquivo antigo continua lendo o conteúdo antigo (troca por renomear, não por regravar);
// - pasta sem permissão de escrita: não troca, o app fica como estava e o motivo vai para o log (só no Linux/macOS);
// - só se acha AppImage quando o executável está na montagem dele (APPDIR): um .deb aberto de um AppImage herda APPIMAGE;
// - reabrir: um sh fora da montagem espera o app fechar e abre o AppImage de novo, com os mesmos argumentos (Linux);
// - o script que abre o app só põe --no-sandbox dentro da montagem do AppImage (Linux).
// Uso: node scripts/appimage-unit-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
const req = createRequire(import.meta.url);
const { swapAppImage, currentAppImage, relaunchAppImage, REOPEN } = req('../desktop/appimage.js');
const { LAUNCHER } = req('../desktop/afterpack.js');
let fails = 0; const ok = (c, m, x) => { console.log((c ? '  ok   ' : '  FAIL ') + m + (!c && x !== undefined ? '  ' + JSON.stringify(x) : '')); if (!c) fails++; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'appimage-')), app = path.join(dir, 'Resenha-1.0.64-x86_64.AppImage'), novo = path.join(dir, 'baixado.AppImage');
fs.writeFileSync(app, 'versao-antiga', { mode: 0o755 }); fs.writeFileSync(novo, 'versao-nova', { mode: 0o644 });
const aberto = process.platform !== 'win32' ? fs.openSync(app, 'r') : null; // o app rodando com o arquivo antigo (no Windows um arquivo aberto não pode ser trocado; o AppImage é só Linux)
const logs = [], log = (...a) => logs.push(a.join(' '));
ok(swapAppImage({ file: novo, target: app, log }) === true, 'troca feita');
ok(fs.readFileSync(app, 'utf8') === 'versao-nova', 'o arquivo do app tem a versão nova');
if (process.platform !== 'win32') ok((fs.statSync(app).mode & 0o777) === 0o755, 'executável (755)', (fs.statSync(app).mode & 0o777).toString(8));
ok(!fs.readdirSync(dir).some(n => n.endsWith('.novo')), 'sem cópia temporária sobrando', fs.readdirSync(dir));
if (process.platform !== 'win32') { const b = Buffer.alloc(13); fs.readSync(aberto, b, 0, 13, 0); ok(b.toString() === 'versao-antiga', 'o app aberto continua lendo o arquivo antigo (troca atômica por renomear)', b.toString()); }
if (aberto != null) fs.closeSync(aberto);
ok(swapAppImage({ file: path.join(dir, 'nao-existe'), target: app, log }) === false && fs.readFileSync(app, 'utf8') === 'versao-nova', 'download sumiu: não troca e o app fica como estava');
ok(swapAppImage({ file: novo, target: null, log }) === false, 'sem AppImage (ex.: .deb): não faz nada');
if (process.platform !== 'win32' && process.getuid?.() !== 0) {
  const ro = path.join(dir, 'somente-leitura'); fs.mkdirSync(ro); const app2 = path.join(ro, 'Resenha.AppImage'); fs.writeFileSync(app2, 'antiga', { mode: 0o755 }); fs.chmodSync(ro, 0o555);
  const n = logs.length;
  ok(swapAppImage({ file: novo, target: app2, log }) === false && fs.readFileSync(app2, 'utf8') === 'antiga', 'pasta sem permissão de escrita: não troca, app intacto');
  ok(logs.length > n && /não deu para trocar o AppImage/.test(logs.at(-1)), 'o motivo vai para o log', logs.at(-1));
  fs.chmodSync(ro, 0o755);
}
// quem é AppImage
const mnt = path.join(dir, 'montagem'); fs.mkdirSync(mnt);
const A = '/home/x/Resenha.AppImage', inMnt = path.join(mnt, 'resenha-bin');
ok(currentAppImage({ APPIMAGE: A, APPDIR: mnt }, inMnt) === A, 'executável dentro da montagem: é o AppImage');
ok(currentAppImage({ APPIMAGE: A, APPDIR: mnt }, path.join(dir, 'opt', 'resenha-bin')) === null, '.deb aberto de um AppImage (herdou APPIMAGE e APPDIR): não é AppImage');
ok(currentAppImage({ APPIMAGE: A }, inMnt) === null, 'APPIMAGE sem APPDIR: não é AppImage');
ok(currentAppImage({ APPIMAGE: A, APPDIR: mnt + '-outra' }, path.join(mnt + '-outra2', 'resenha-bin')) === null, 'pasta com nome parecido: não é AppImage');
ok(currentAppImage({}, inMnt) === null, 'sem nada no ambiente: não é AppImage');

// reabrir (spawn de mentira)
let call; const fake = (cmd, args, opts) => { call = { cmd, args, opts }; return { on() { }, unref() { call.unref = true; } }; };
ok(relaunchAppImage({ target: A, args: ['--hidden'], pid: 4242, shell: '/bin/sh', env: { APPIMAGE: A, APPDIR: mnt, ARGV0: 'x', OWD: '/w', HOME: '/home/x', LD_LIBRARY_PATH: mnt + '/usr/lib', LANG: 'pt_BR.UTF-8', PATH: [mnt + '/usr/bin', '/usr/bin', '/snap/bin'].join(path.delimiter), XDG_DATA_DIRS: [mnt + '/usr/share', '/usr/share'].join(path.delimiter) }, spawn: fake }) === true, 'reabrir: pedido feito');
ok(call.cmd === '/bin/sh' && call.args[3] === '4242' && call.args[4] === A && call.args[5] === '--hidden', 'reabrir: sh espera o processo e abre o AppImage com os mesmos argumentos', call.args.slice(2));
ok(call.opts.detached === true && call.unref === true && call.opts.stdio === 'ignore', 'reabrir: sh solto do app (sobrevive ao app fechar)');
ok(!('APPDIR' in call.opts.env) && !('APPIMAGE' in call.opts.env) && !('ARGV0' in call.opts.env) && !('OWD' in call.opts.env) && !('LD_LIBRARY_PATH' in call.opts.env) && call.opts.env.HOME === '/home/x' && call.opts.env.LANG === 'pt_BR.UTF-8', 'reabrir: ambiente sem o que aponta para a montagem antiga', call.opts.env);
ok(call.opts.env.PATH === ['/usr/bin', '/snap/bin'].join(path.delimiter) && call.opts.env.XDG_DATA_DIRS === '/usr/share', 'reabrir: PATH e XDG_DATA_DIRS ficam, só sem as pastas da montagem (links acham o navegador)', { PATH: call.opts.env.PATH, XDG_DATA_DIRS: call.opts.env.XDG_DATA_DIRS });
ok(relaunchAppImage({ target: null, spawn: fake }) === false, 'reabrir sem AppImage: não faz nada (fica o app.relaunch)');
ok(relaunchAppImage({ target: A, env: {}, spawn: () => { throw new Error('sem sh'); }, log }) === false && /reabrir o AppImage falhou/.test(logs.at(-1)), 'reabrir: falha vai para o log e cai no app.relaunch');

if (process.platform === 'linux') {
  // reabrir de verdade: o "AppImage" só abre depois que o processo do app fechou
  const out = path.join(dir, 'reaberto.txt'), fakeApp = path.join(dir, 'Fake.AppImage');
  fs.writeFileSync(fakeApp, `#!/bin/sh\necho "$*" > "${out}"\n`, { mode: 0o755 });
  const appProc = spawn('sleep', ['1.5'], { windowsHide: true }); const t0 = Date.now(); let closed = 0; appProc.on('exit', () => { closed = Date.now(); });
  relaunchAppImage({ target: fakeApp, args: ['--hidden', 'a b'], pid: appProc.pid, log });
  await new Promise(r => setTimeout(r, 700));
  ok(!fs.existsSync(out), 'reabrir: não abre enquanto o app não fechou');
  for (let i = 0; i < 60 && !fs.existsSync(out); i++) await new Promise(r => setTimeout(r, 100));
  ok(fs.existsSync(out) && closed && fs.readFileSync(out, 'utf8').trim() === '--hidden a b', 'reabrir: abre depois que o app fechou, com os argumentos', fs.existsSync(out) && fs.readFileSync(out, 'utf8'));
  // arquivos abertos herdados do app (descritores 3 e 12 aqui) não chegam ao app reaberto (prendiam a montagem antiga)
  if (fs.existsSync('/bin/bash')) {
    const out2 = path.join(dir, 'herdados.txt'), probe = path.join(dir, 'Probe.AppImage');
    fs.writeFileSync(probe, `#!/bin/sh
r=; for n in 3 12; do [ -e /proc/$$/fd/$n ] && r="$r $n"; done; echo "herdados:$r" > "${out2}"
`, { mode: 0o755 });
    spawn('/bin/bash', ['-c', REOPEN, 'x', '1', probe], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', ...Array(10).fill('pipe')] });
    for (let i = 0; i < 50 && !fs.existsSync(out2); i++) await new Promise(r => setTimeout(r, 100));
    ok(fs.existsSync(out2) && fs.readFileSync(out2, 'utf8').trim() === 'herdados:', 'reabrir: o app reaberto não herda arquivos abertos do app antigo', fs.existsSync(out2) && fs.readFileSync(out2, 'utf8'));
  }

  // script que abre o app: --no-sandbox só no AppImage (dentro da montagem) e só com o sistema barrando
  const rd = f => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
  const restrict = rd('/proc/sys/kernel/apparmor_restrict_unprivileged_userns') === '1' || rd('/proc/sys/kernel/unprivileged_userns_clone') === '0';
  const opt = path.join(dir, 'opt'); fs.mkdirSync(opt);
  for (const d of [mnt, opt]) { fs.writeFileSync(path.join(d, 'resenha'), LAUNCHER.replace(/\r/g, ''), { mode: 0o755 }); fs.writeFileSync(path.join(d, 'resenha-bin'), '#!/bin/sh\necho "$*"\n', { mode: 0o755 }); }
  const run = (d, env) => execFileSync(path.join(d, 'resenha'), ['--x'], { windowsHide: true, env: { PATH: process.env.PATH, ...env } }).toString().trim();
  ok(run(mnt, { APPIMAGE: A, APPDIR: mnt }) === (restrict ? '--no-sandbox --x' : '--x'), `AppImage: ${restrict ? 'sistema barra, abre com --no-sandbox' : 'sistema não barra, sandbox ligada'}`);
  ok(run(opt, { APPIMAGE: A, APPDIR: mnt }) === '--x', '.deb aberto de um AppImage: sandbox ligada (sem --no-sandbox)');
  ok(run(opt, {}) === '--x', '.deb: sandbox ligada');
  ok(run(mnt, { APPIMAGE: A, APPDIR: path.join(dir, 'nao-existe') }) === '--x', 'APPDIR que não existe: sandbox ligada');
}

fs.rmSync(dir, { recursive: true, force: true });
console.log(fails ? `\n${fails} falha(s)` : '\ntudo ok');
process.exit(fails ? 1 : 0);
