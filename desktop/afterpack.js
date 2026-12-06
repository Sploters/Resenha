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
  if (ctx.electronPlatformName === 'linux') linuxLauncher(ctx);
};

// Linux: o executável "resenha" vira um script que abre o Electron (resenha-bin). Ubuntu 24.04 (e o Mint 22, base dele)
// barra os "user namespaces" para programas sem perfil do AppArmor, e a sandbox do Chromium cai no chrome-sandbox, que
// precisa ser setuid root. No .deb ele é (o pacote ajusta ao instalar); no AppImage não pode ser (o arquivo é montado
// sem setuid), e o Electron fecha na hora com "The SUID sandbox helper binary was found, but is not configured
// correctly". Só nesse caso o script abre com --no-sandbox; nos outros a sandbox fica ligada.
const LAUNCHER = `#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
SB="$HERE/chrome-sandbox"
userns_ok() {
  [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ] && return 1
  [ "$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null)" = 0 ] && return 1
  return 0
}
if ! userns_ok && ! { [ -u "$SB" ] && [ "$(stat -c %u "$SB" 2>/dev/null)" = 0 ] && [ -z "$APPIMAGE" ]; }; then
  set -- --no-sandbox "$@"
fi
exec "$HERE/resenha-bin" "$@"
`;
function linuxLauncher(ctx) {
  const name = ctx.packager.executableName || 'resenha', exe = path.join(ctx.appOutDir, name), bin = path.join(ctx.appOutDir, 'resenha-bin');
  if (!fs.existsSync(exe) || fs.existsSync(bin)) return;
  fs.renameSync(exe, bin);
  fs.writeFileSync(exe, LAUNCHER.replace(/\r/g, '').replace(/resenha-bin/g, path.basename(bin)), { mode: 0o755 });
  console.log(`afterPack: ${name} -> script que abre ${path.basename(bin)} (sandbox do Chromium no Ubuntu 24.04)`);
}
