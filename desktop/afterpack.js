// electron-builder (build.afterPack): tira do pacote o dxcompiler.dll (~26 MB), o compilador de shaders do WebGPU (Dawn
// no Direct3D 12). O Resenha não usa WebGPU e o desliga no main.js (disable-blink-features=WebGPU); o resto da GPU
// (Direct3D 11, ANGLE) não depende dele. Sem a DLL, o Dawn cai no compilador antigo (FXC, d3dcompiler_47.dll, que fica).
const fs = require('node:fs');
const path = require('node:path');
exports.default = async function afterPack(ctx) {
  for (const f of ['dxcompiler.dll']) {
    const p = path.join(ctx.appOutDir, f);
    if (fs.existsSync(p)) { const mb = (fs.statSync(p).size / 1048576).toFixed(1); fs.rmSync(p); console.log(`afterPack: ${f} removido (${mb} MB)`); }
  }
  if (ctx.electronPlatformName === 'linux') { fixModes(ctx.appOutDir); linuxLauncher(ctx); }
};

// Linux: o executável "resenha" vira um script que abre o Electron (resenha-bin). Ubuntu 24.04 (e o Mint 22, base dele)
// barra os "user namespaces" para programas sem perfil do AppArmor, e a sandbox do Chromium cai no chrome-sandbox, que
// precisa ser setuid root. O .deb instala um perfil do AppArmor que libera (desktop/build/apparmor-profile.tpl). O
// AppImage não tem como (não instala nada, e o arquivo é montado sem setuid): o Electron fechava na hora com "The SUID
// sandbox helper binary was found, but is not configured correctly". Só no AppImage, e só quando o sistema barra, o
// script abre com --no-sandbox; nos outros casos a sandbox fica ligada.
const LAUNCHER = `#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
AD="$(readlink -f "$APPDIR" 2>/dev/null)"
# só quando este script está dentro da montagem do AppImage (um .deb aberto a partir de um AppImage herda APPIMAGE)
if [ -n "$APPIMAGE" ] && [ -n "$APPDIR" ] && [ -n "$AD" ] && case "$HERE/" in "$AD"/*) true;; *) false;; esac && { [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ] || [ "$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null)" = 0 ]; }; then
  set -- --no-sandbox "$@"
fi
exec "$HERE/resenha-bin" "$@"
`;
exports.LAUNCHER = LAUNCHER; // scripts/appimage-unit-test.mjs
function linuxLauncher(ctx) {
  const name = ctx.packager.executableName || 'resenha', exe = path.join(ctx.appOutDir, name), bin = path.join(ctx.appOutDir, 'resenha-bin');
  if (!fs.existsSync(exe) || fs.existsSync(bin)) return;
  fs.renameSync(exe, bin);
  fs.writeFileSync(exe, LAUNCHER.replace(/\r/g, '').replace(/resenha-bin/g, path.basename(bin)), { mode: 0o755 });
  console.log(`afterPack: ${name} -> script que abre ${path.basename(bin)} (sandbox do Chromium no Ubuntu 24.04)`);
}

// Linux: o Electron baixado vem com arquivos graváveis por todos (0777/0666 na máquina do GitHub) e o .deb os instalava
// assim em /opt/Resenha: qualquer usuário do computador poderia trocar o programa que os outros abrem. Pastas e
// executáveis 755, o resto 644 (o chrome-sandbox o pacote ajusta ao instalar).
function fixModes(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) { fs.chmodSync(p, 0o755); fixModes(p); continue; }
    fs.chmodSync(p, fs.statSync(p).mode & 0o111 ? 0o755 : 0o644);
  }
}
