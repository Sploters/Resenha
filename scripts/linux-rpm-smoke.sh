#!/usr/bin/env bash
# .rpm montado (desktop/dist) instalado num Fedora 41 de verdade (contêiner Docker na máquina do GitHub): o dnf resolve
# as dependências, o atalho do menu existe, nenhum arquivo fica gravável por outros usuários, o app abre a janela numa
# tela virtual e, ao desinstalar, não sobra nada em /opt/Resenha (o pacote é dono das pastas). Dentro do contêiner o
# Docker barra user namespaces, então aqui o app abre com --no-sandbox; a sandbox do Chromium
# é conferida no Ubuntu (scripts/linux-app-smoke.sh).
# Uso (no Linux com Docker, depois do electron-builder --linux rpm): bash scripts/linux-rpm-smoke.sh
set -u
cd "$(dirname "$0")/.."
RPM=$(ls desktop/dist/resenha-*.x86_64.rpm 2>/dev/null | head -1)
[ -n "$RPM" ] || { echo "  FAIL sem .rpm em desktop/dist"; exit 1; }
echo "  ok   rpm montado: $(basename "$RPM") ($(du -m "$RPM" | cut -f1) MB)"
docker run --rm -e RPM="$RPM" -v "$PWD:/w:ro" fedora:41 bash -c '
  f=0; ok() { echo "  ok   $*"; }; bad() { echo "  FAIL $*"; f=$((f + 1)); }
  if dnf -y -q install "/w/$RPM" xorg-x11-server-Xvfb procps-ng > /tmp/dnf.log 2>&1; then ok "rpm instalado pelo dnf, com as dependências (Fedora 41)"; else bad "o dnf não instalou"; tail -20 /tmp/dnf.log; fi
  [ -f /usr/share/applications/resenha.desktop ] && grep -q "^Exec=/opt/Resenha/resenha" /usr/share/applications/resenha.desktop && ok "atalho no menu (resenha.desktop)" || bad "sem atalho no menu"
  W=$(find /opt/Resenha -perm -o+w ! -type l 2>/dev/null | head -3); [ -z "$W" ] && ok "nenhum arquivo do app gravável por outros usuários" || bad "graváveis por todos: $W"
  useradd -m teste; Xvfb :99 -screen 0 1280x800x24 > /dev/null 2>&1 & sleep 1
  su teste -c "DISPLAY=:99 LC_TEST_APPDATA=/tmp/d LC_TEST_NO_UPDATE=1 resenha --no-sandbox --remote-debugging-port=9333 > /tmp/saida.txt 2>&1 &"
  for i in $(seq 1 60); do curl -s localhost:9333/json/list | grep -q "\"url\": *\"file://" && break; sleep 1; done
  if curl -s localhost:9333/json/list | grep -q "\"url\": *\"file://"; then ok "janela aberta com a página (Fedora 41)"; else bad "não abriu"; tail -20 /tmp/saida.txt; fi
  pkill -f "[r]esenha-bin"; sleep 1
  N=$(rpm -qp --qf "%{NAME}" "/w/$RPM")
  if dnf -y -q remove "$N" > /tmp/dnf-rm.log 2>&1; then ok "dnf remove $N"; else bad "o dnf não removeu"; tail -5 /tmp/dnf-rm.log; fi
  [ ! -e /opt/Resenha ] && [ ! -e /usr/share/applications/resenha.desktop ] && ok "desinstalado: nada sobra em /opt/Resenha nem no menu" || bad "sobrou: $(find /opt/Resenha 2>/dev/null | head -3) $(ls /usr/share/applications/resenha.desktop 2>/dev/null)"
  echo; [ $f = 0 ] && echo "tudo ok" || echo "$f falha(s)"; exit $f'
