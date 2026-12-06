# Perfil do AppArmor do .deb (Ubuntu 24.04+ e Mint 22): libera "user namespaces" para a sandbox do Chromium.
# O padrão do electron-builder prende só /opt/Resenha/resenha, que aqui é o script de abertura (desktop/afterpack.js):
# o Electron de verdade é o resenha-bin, então o perfil vale para os dois.
abi <abi/4.0>,
include <tunables/global>

profile "${executable}" "/opt/${sanitizedProductName}/{${executable},${executable}-bin}" flags=(unconfined) {
  userns,

  include if exists <local/${executable}>
}
