#!/usr/bin/env bash
# App de Linux montado (desktop/dist): abre numa tela virtual e confere que a janela sobe e carrega a página.
# 1) .deb instalado pelo apt: perfil do AppArmor instalado e a sandbox do Chromium LIGADA (sem --no-sandbox), mesmo com
#    o sistema barrando user namespaces;
# 2) AppImage rodado direto (sem FUSE na máquina do GitHub: APPIMAGE_EXTRACT_AND_RUN), com o sistema barrando "user
#    namespaces" como o Ubuntu 24.04 e o Mint 22 fazem (kernel.apparmor_restrict_unprivileged_userns=1): o script de
#    abertura (desktop/afterpack.js) precisa cair no --no-sandbox sozinho, senão o Electron fecha na hora.
# "Subiu" = o main.log diz "Electron pronto" e o Chromium tem uma página file:// aberta (porta de depuração local).
# Uso (no Linux, depois do electron-builder --linux): bash scripts/linux-app-smoke.sh
set -u
cd "$(dirname "$0")/.."
DIST=desktop/dist; fails=0; PORT=9333
ok() { echo "  ok   $*"; }
bad() { echo "  FAIL $*"; fails=$((fails + 1)); }
DEB=$(ls $DIST/resenha_*_amd64.deb 2>/dev/null | head -1); APP=$(ls $DIST/Resenha-*-x86_64.AppImage 2>/dev/null | head -1)
[ -n "$DEB" ] && ok "deb montado: $(basename "$DEB") ($(du -m "$DEB" | cut -f1) MB)" || bad "sem .deb em $DIST"
[ -n "$APP" ] && ok "AppImage montado: $(basename "$APP") ($(du -m "$APP" | cut -f1) MB)" || bad "sem AppImage em $DIST"

if [ -z "${DISPLAY:-}" ]; then Xvfb :99 -screen 0 1280x800x24 >/dev/null 2>&1 & export DISPLAY=:99; sleep 1; fi

# abre o app (comando nos argumentos) e espera a janela; $1 = nome no relatório, $2 = "sim"/"não" (--no-sandbox esperado)
abre() {
  local nome=$1 semsb=$2; shift 2
  local data; data=$(mktemp -d)
  LC_TEST_APPDATA=$data LC_TEST_NO_UPDATE=1 "$@" --remote-debugging-port=$PORT > "$data/saida.txt" 2>&1 &
  local pid=$! subiu=0
  for _ in $(seq 1 60); do
    if grep -q 'Electron pronto' "$data/Resenha/main.log" 2>/dev/null && curl -s "localhost:$PORT/json/list" | grep -q '"url": *"file://'; then subiu=1; break; fi
    kill -0 $pid 2>/dev/null || break
    sleep 1
  done
  local args; args=$(pgrep -af resenha-bin | grep -v -- '--type=' | head -1)
  if [ $subiu = 1 ]; then ok "$nome: janela aberta com a página ($(curl -s "localhost:$PORT/json/list" | grep -o '"url": *"file://[^"]*' | head -1 | sed 's/.*\///'))"
  else bad "$nome: não abriu"; tail -20 "$data/saida.txt"; tail -5 "$data/Resenha/main.log" 2>/dev/null; fi
  if [ "$semsb" = sim ]; then echo "$args" | grep -q -- '--no-sandbox' && ok "$nome: abriu com --no-sandbox (sistema barra user namespaces)" || bad "$nome: esperava --no-sandbox ($args)"
  else echo "$args" | grep -q -- '--no-sandbox' && bad "$nome: abriu sem a sandbox do Chromium ($args)" || ok "$nome: sandbox do Chromium ligada"; fi
  pkill -f resenha-bin 2>/dev/null; sleep 1; pkill -9 -f resenha-bin 2>/dev/null; wait $pid 2>/dev/null; rm -rf "$data"
}

if [ -n "$DEB" ]; then
  sudo apt-get install -y -qq "./$DEB" > /dev/null 2>&1 && ok "deb instalado pelo apt" || bad "apt não instalou o .deb"
  if sudo apparmor_status --enabled 2>/dev/null; then grep -q "resenha-bin" /etc/apparmor.d/resenha 2>/dev/null && ok "perfil do AppArmor instalado (libera a sandbox do Chromium no resenha-bin)" || bad "sem o perfil do AppArmor do Resenha"; else echo "  (AppArmor desligado nesta máquina)"; fi
  [ -f /usr/share/applications/resenha.desktop ] && grep -q '^Exec=/opt/Resenha/resenha' /usr/share/applications/resenha.desktop && ok "atalho no menu (resenha.desktop)" || bad "sem atalho no menu"
  W=$(find /opt/Resenha -perm -o+w ! -type l 2>/dev/null | head -3); [ -z "$W" ] && ok "nenhum arquivo do app gravável por outros usuários" || bad "arquivos graváveis por todos em /opt/Resenha: $W"
  sudo sysctl -qw kernel.apparmor_restrict_unprivileged_userns=1 2>/dev/null
  abre ".deb (user namespaces barrados)" não resenha
fi
if [ -n "$APP" ]; then
  chmod +x "$APP"
  if sudo sysctl -qw kernel.apparmor_restrict_unprivileged_userns=1 2>/dev/null; then
    abre "AppImage (user namespaces barrados, como no Ubuntu 24.04)" sim env APPIMAGE_EXTRACT_AND_RUN=1 "$APP"
  else echo "  (sem kernel.apparmor_restrict_unprivileged_userns nesta máquina)"; fi
  sudo sysctl -qw kernel.apparmor_restrict_unprivileged_userns=0 2>/dev/null
  abre "AppImage (user namespaces liberados, como no Fedora)" não env APPIMAGE_EXTRACT_AND_RUN=1 "$APP"
fi
echo; [ $fails = 0 ] && echo "tudo ok" || echo "$fails falha(s)"
exit $((fails > 0))
