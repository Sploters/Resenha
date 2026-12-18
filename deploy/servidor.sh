#!/bin/sh
# Lado do servidor do deploy (chamado por deploy/umbrel.sh depois de copiar o código para ~/resenha).
# Uso: sh servidor.sh instalar <ip> <forcar 0|1>                (monta a imagem e atualiza)
#      sh servidor.sh esperar  <ip> <tipo> <hash-voz> <hash-app>  (espera em segundo plano; quem chama é o "instalar")
#
# Como o Discord: ninguém precisa sair da chamada para atualizar. Dois containers, cada um com a própria imagem:
# - resenha-voz (Dockerfile.voz): o processo da voz (server/voz.js, mediasoup: as chamadas, as portas 40000-40050);
# - resenha (Dockerfile): o app (server/index.js: site, chat, banco), que conecta à voz por um socket Unix no volume de
#   dados (~/resenha-data/voz/voz.sock, server/vozcanal.js) e manda o RTP do bot de música e o túnel da voz pela rede
#   interna resenha-int.
# Quatro níveis:
# 1. Só a interface mudou (public/): troca os arquivos dentro do container do app e manda SIGHUP. Nada reinicia; as
#    páginas recebem a versão nova e recarregam quando não atrapalha (public/uiupdate.js).
# 2. O app mudou (server/): troca o código dentro do container do app e troca o app sem queda (server/supervisor.js: o
#    novo sobe ao lado e o velho só sai quando ele está pronto; container sem o supervisor: reinicia, ~2 s). As chamadas continuam no
#    container da voz e cada app retoma a sessão; bot de música e "assistir junto" passam para o app novo e continuam do
#    mesmo ponto (sessoes-retomar.json, server/music.js e server/watch.js). Não espera nada.
# 3. A imagem do app mudou (Dockerfile, package.json, túnel, domínio, chaves): troca só o container do app (~3 s), igual
#    ao nível 2 para quem está em chamada. Não espera nada.
# 4. A voz mudou (arquivos do Dockerfile.voz, voz/package*.json, ~/resenha-voz.env): troca azul-verde (trocar_voz). O
#    app é atualizado antes; a voz nova sobe ao lado (resenha-voz / resenha-voz-b, portas +100) e o app passa cada sala
#    para ela ligando a mídia nova antes de soltar a velha (voz, câmera, tela e som da tela; o programa nativo reinicia
#    mandando para a nova). A velha sai quando esvaziar. Até a primeira troca azul-verde dar certo neste servidor
#    (~/.resenha-deploy/azulverde-ok), ela ainda espera ninguém em chamada (regra do dono). Primeira vez com dois
#    containers (um container só antes): troca tudo, as chamadas caem ~6 s; espera ninguém em chamada.
# Com espera: fica em segundo plano no servidor (pode fechar o terminal). FORCAR=1 troca o container na hora, sempre
# (regra do dono: não usar).
# Estado em ~/.resenha-deploy: rodando-voz, rodando-imagem e rodando-app (hash do que está no ar), pendente (desde quando espera),
# espera.pid (o processo que espera) e espera.log.
set -e
MODO=$1; IP=$2
EST=$HOME/.resenha-deploy; mkdir -p "$EST"
F=$HOME/resenha-data/em-chamada.json
# Cloudflare Tunnel (cloudflared, contêiner resenha-tunnel) numa rede Docker só dele com o Resenha (resenha-tunel): chega
# pela porta interna TUNEL_PORTA, que não é publicada no servidor nem alcançável pela VPN, e só nela o servidor aceita o
# IP de quem acessa mandado pelo Cloudflare (server/clientip.js). Antes o túnel entrava pela porta 3000 publicada, do
# mesmo endereço que a VPN, e quem estava na VPN escapava do limite de senhas erradas (pentest ARTEX, achado 2).
# TUNEL=1 (padrão): só ajusta um túnel rápido (cloudflared --url) que já existe; não cria túnel novo e não toca num túnel
# nomeado. TUNEL=criar: cria o túnel rápido se não houver (deixa o Resenha público na internet). TUNEL=0: não mexe em túnel
# nem na porta interna.
TUNEL=${TUNEL:-1}; TUNEL_PORTA=3001
# VPN e rede de casa com o IP de quem acessa (server/vpnproxy.js): VPN_IP=1 (padrão) põe a 3443 no contêiner resenha-vpn,
# na rede do servidor, que vê o IP de verdade e o passa ao Resenha pela porta interna VPN_PORTA (publicada só em
# 127.0.0.1). Antes a 3443 era publicada direto no Resenha e o docker-proxy entregava a VPN inteira com o endereço da
# entrada do Docker (um IP só nos limites de tentativa). VPN_IP=0 volta ao jeito antigo (-p 3443:3443, sem resenha-vpn).
VPN_IP=${VPN_IP:-1}; VPN_PORTA=3444

hash_de() { (cd "$HOME/resenha" && find "$@" -type f 2>/dev/null | LC_ALL=C sort | xargs sha1sum | sha1sum | cut -c1-40); }
# endereço oficial (PUBLIC_URL, server/siteurl.js): o domínio do link fixo (deploy/tunel-fixo.sh, ~/resenha-tunnel/config.yml).
# Com ele, convites e links saem com https://<domínio> e quem abre um endereço antigo é convidado a ir para ele
# (public/official.js). Sem link fixo: vazio (os links usam o endereço da página, como antes). Só nome de domínio válido.
dominio_oficial() { sed -n 's/^ *- hostname: *//p' "$HOME/resenha-tunnel/config.yml" 2>/dev/null | head -n 1 | tr -d '\r' | grep -Ex '[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?' || true; }
# o container da voz: a imagem dela (Dockerfile.voz e o que ela copia) e as variáveis dela
# ~/resenha-voz.env (opcional, fora do repositório): variáveis da voz, como TURN_URL e TURN_SECRET (docs/TURN.md). Só valem
# com o container novo, então mudar o arquivo também conta como "a voz mudou" (sem o arquivo o hash fica igual ao de antes)
hash_voz() {
  H=$(hash_de Dockerfile.voz voz/package.json voz/package-lock.json server/voz.js server/sfu.js server/punch.js server/voztunnel.js server/vozcanal.js server/parentwatch.js)
  H=$(echo "$H separado=1 azulverde=1" | sha1sum | cut -c1-40)
  if [ -f "$HOME/resenha-voz.env" ]; then echo "$H $(sha1sum < "$HOME/resenha-voz.env")" | sha1sum | cut -c1-40; else echo "$H"; fi
}
# o container do app: a imagem (dependências, Dockerfile) e as variáveis e portas dele
hash_imagem() {
  H=$(hash_de server/ipv6watch.js server/vpnproxy.js package.json package-lock.json Dockerfile)
  # a 3443 pelo encaminhador (VPN_IP) muda as portas do container e o resenha-vpn: ligar ou desligar troca o container
  [ "$VPN_IP" != 0 ] && H=$(echo "$H vpn=$VPN_PORTA" | sha1sum | cut -c1-40)
  # a porta do túnel é variável do container: mudar (ou o 1º deploy com ela) também troca o container
  [ "$TUNEL" != 0 ] && H=$(echo "$H tunel=$TUNEL_PORTA" | sha1sum | cut -c1-40)
  # as portas publicadas também são do container: fechar a 3000 (achado 1 do pentest) troca o container
  H=$(echo "$H portas=sem-3000" | sha1sum | cut -c1-40)
  # o app pelo server/supervisor.js (troca sem queda): o comando é do container, então a 1ª vez troca o container. O
  # supervisor fica de pé entre as trocas: mudar o código dele também só vale com o container novo
  H=$(echo "$H supervisor=1 $(hash_de server/supervisor.js)" | sha1sum | cut -c1-40)
  # o endereço oficial também é variável do container: passar a ter (ou mudar de) domínio troca o container
  D=$(dominio_oficial); [ -n "$D" ] && H=$(echo "$H oficial=$D" | sha1sum | cut -c1-40)
  # chaves do IGDB (~/resenha-igdb.env, capas de jogos): também só valem com o container novo
  [ -f "$HOME/resenha-igdb.env" ] && H=$(echo "$H igdb=$(sha1sum < "$HOME/resenha-igdb.env")" | sha1sum | cut -c1-40)
  if [ -f "$HOME/resenha-voz.env" ]; then echo "$H $(sha1sum < "$HOME/resenha-voz.env")" | sha1sum | cut -c1-40; else echo "$H"; fi
}
# a voz já roda no container dela? (antes era um container só, com a voz e o app juntos). Qualquer das duas cores
voz_separada() { for c in resenha-voz resenha-voz-b; do [ "$(docker inspect -f '{{.State.Running}}' $c 2>/dev/null)" = true ] && return 0; done; return 1; }
# troca azul-verde: duas cores da voz, uma no ar e a outra para a próxima troca. a = resenha-voz (socket voz.sock, portas
# 40000, 40001-40010, 40030 e 40050), b = resenha-voz-b (voz-b.sock, as mesmas +100). A do ar é a do
# ~/resenha-data/voz/atual (sem o arquivo: a). A pasta é do root (os containers): escrever nela vai pelo container do app
VD="$HOME/resenha-data/voz"
cor_atual() { [ "$(cat "$VD/atual" 2>/dev/null)" = voz-b.sock ] && echo b || echo a; }
nome_voz() { if [ "$1" = b ]; then echo resenha-voz-b; else echo resenha-voz; fi; }
sock_voz() { if [ "$1" = b ]; then echo voz-b.sock; else echo voz.sock; fi; }
# o resto do servidor (o app reinicia sozinho dentro do container)
hash_app() { hash_de server PRIVACIDADE.md SECURITY.md scripts/reset-password.mjs; }

# lê um número de em-chamada.json. O servidor grava a cada 10 s; arquivo velho (servidor parado) = 0.
campo() {
  [ -f "$F" ] || { echo 0; return; }
  T=$(sed -n 's/.*"t":\([0-9]*\).*/\1/p' "$F")
  { [ -n "$T" ] && [ $(( $(date +%s) - T / 1000 )) -lt 60 ]; } || { echo 0; return; }
  N=$(sed -n "s/.*\"$1\":\([0-9]*\).*/\1/p" "$F")
  # servidor antigo, sem "emAtivas": conta todo mundo em chamada, como antes
  [ -z "$N" ] && [ "$1" = emAtivas ] && N=$(sed -n 's/.*"inCalls":\([0-9]*\).*/\1/p' "$F")
  echo "${N:-0}"
}
# o que segura cada tipo de troca (vazio = pode trocar). Reinício só do app: nada (tudo continua no app novo)
# Troca da voz: azul-verde (trocar_voz) não derruba ninguém, então não espera; até a primeira troca azul-verde dar certo
# neste servidor (~/.resenha-deploy/azulverde-ok, gravado quando a velha esvazia no prazo) ela espera ninguém em chamada
segura() {
  [ "$1" = voz ] || return 0
  voz_separada && [ -f "$EST/azulverde-ok" ] && return 0
  S=$(campo sessoes)
  N=$(campo inCalls); [ "$N" -gt 0 ] && { echo "$N pessoa(s) em chamada"; return; }
  [ "$S" -gt 0 ] && echo "$S sala(s) com bot de música ou assistindo junto"
  return 0
}
# a espera roda com setsid (líder do próprio grupo): mata o grupo inteiro, senão o sleep em andamento a deixaria viva
parar_espera() {
  if [ -f "$EST/espera.pid" ]; then P=$(cat "$EST/espera.pid"); kill -- "-$P" 2>/dev/null || kill "$P" 2>/dev/null || true; fi
  rm -f "$EST/espera.pid"
}

backup_parado() {
  DB=$(cd "$HOME/resenha-data" 2>/dev/null && ls resenha.db resenha.db-wal localcord.db localcord.db-wal 2>/dev/null || true)
  [ -n "$DB" ] || return 0
  mkdir -p "$BK"
  T="$BK/data-$(date +%Y%m%d-%H%M%S).tgz"
  # temporário + renomear: cópia pela metade (disco cheio) não fica com cara de cópia boa
  if tar czf "$T.tmp" -C "$HOME/resenha-data" $DB && gzip -t "$T.tmp"; then mv "$T.tmp" "$T"; else rm -f "$T.tmp"; echo "AVISO: cópia do banco falhou (disco cheio?)"; fi
  ls -1t "$BK"/data-*.tgz 2>/dev/null | tail -n +$(( ${BACKUPS_MANTER:-20} + 1 )) | xargs -r rm -f
  podar_backups
}
# Cópias com dados das pessoas (data-*.tgz e banco-antes-*) ficam em ~/resenha-backups/banco ($BK), a única pasta de
# cópias que entra no container (/deploy-backups); código, imagem e config do container (que tem segredos) ficam em
# ~/resenha-backups, fora do alcance do app. Prazo: as de mais de BACKUPS_DIAS (7) dias saem, menos a mais nova de cada
# tipo (sempre há uma para voltar). Roda a cada deploy; com o servidor no ar, de hora em hora (server/backup.js,
# DEPLOY_BACKUP_DIR). É o prazo do PRIVACIDADE.md para uma conta excluída. As de antes desta pasta vêm para cá (mv guarda
# a data), para entrarem na mesma regra.
BK="$HOME/resenha-backups/banco"
podar_backups() {
  mkdir -p "$BK"
  for F in "$HOME"/resenha-backups/data-*.tgz "$HOME"/resenha-backups/banco-antes-*; do [ -f "$F" ] && mv "$F" "$BK/"; done
  for PADRAO in 'data-*.tgz' 'banco-antes-*'; do
    NOVA=$(ls -1t "$BK"/$PADRAO 2>/dev/null | head -n 1)
    find "$BK" -maxdepth 1 -name "$PADRAO" -mmin +$(( ${BACKUPS_DIAS:-7} * 1440 )) 2>/dev/null | while read -r F; do [ "$F" = "$NOVA" ] || rm -f "$F"; done
  done
}
# variáveis e portas do container do app (usadas ao criar o container do app)
preparar_app() {
  # cookies do YouTube (opcional): ~/resenha-data/cookies.txt. Chave da Steam (opcional): ~/resenha-steam.env com a
  # linha STEAM_API_KEY=suachave (fora do repositório e da pasta de dados; crie em steamcommunity.com/dev/apikey).
  # O mesmo arquivo serve para OPENCRITIC_KEY=suachave (nota da crítica no popup do jogo)
  COOKIES=; [ -f "$HOME/resenha-data/cookies.txt" ] && COOKIES='-e YTDLP_COOKIES=/data/cookies.txt'
  STEAM=; [ -f "$HOME/resenha-steam.env" ] && STEAM="--env-file $HOME/resenha-steam.env"
  VOZ=; [ -f "$HOME/resenha-voz.env" ] && VOZ="--env-file $HOME/resenha-voz.env" # TURN etc. (docs/TURN.md)
  # capas de jogos fora da Steam (server/gameart.js): ~/resenha-igdb.env com TWITCH_CLIENT_ID=… e TWITCH_CLIENT_SECRET=… do app
  # criado em dev.twitch.tv/console (a mesma chave vale para o IGDB). Fora do repositório; chmod 600
  IGDB=; [ -f "$HOME/resenha-igdb.env" ] && IGDB="--env-file $HOME/resenha-igdb.env"
  # porta interna do túnel: só na rede resenha-tunel (sem -p, não fica aberta no servidor nem na VPN)
  TUN=; if [ "$TUNEL" != 0 ]; then TUN="-e TUNNEL_PORT=$TUNEL_PORTA"; docker network inspect resenha-tunel >/dev/null 2>&1 || docker network create resenha-tunel >/dev/null; fi
  PUB=; D=$(dominio_oficial); [ -n "$D" ] && PUB="-e PUBLIC_URL=https://$D" && echo "Endereço oficial dos links: https://$D"
  # a 3000 (HTTP, sem criptografia) não é publicada em nenhuma interface: só o healthcheck a usa, dentro do container.
  # Quem entra pela VPN ou pela rede de casa usa a 3443 (HTTPS); o túnel usa a porta interna
  # 3443: com VPN_IP, quem a abre no servidor é o resenha-vpn (abaixo); o Resenha recebe pela porta interna, só de
  # 127.0.0.1 do servidor, e só aceita a linha com o IP vinda da entrada do Docker (VPN_PROXY_FROM, server/clientip.js)
  if [ "$VPN_IP" != 0 ]; then
    GW=$(docker network inspect bridge -f '{{range .IPAM.Config}}{{.Gateway}}{{end}}' 2>/dev/null)
    P3443="-p 127.0.0.1:$VPN_PORTA:$VPN_PORTA -e VPN_PROXY_PORT=$VPN_PORTA -e VPN_PROXY_FROM=${GW:-172.17.0.1}"
  else P3443="-p 3443:3443"; fi
  docker network inspect resenha-int >/dev/null 2>&1 || docker network create resenha-int >/dev/null
}
# o container do app: na rede padrão (as portas publicadas e o IP da entrada do Docker continuam os de antes), mais a
# rede interna com a voz e a do túnel. --init: o app abre ffmpeg/yt-dlp e não é bom pai de processo órfão
iniciar_app() {
  docker run -d --name resenha --init --restart=always $P3443 \
    -v "$HOME/resenha-data:/data" -v "$BK:/deploy-backups" -e DEPLOY_BACKUP_DIR=/deploy-backups -e TLS_SAN=IP:$IP -e RTC_ANNOUNCED_IP=$IP \
    -e LC_VOZ_SOCK=/data/voz/voz.sock $COOKIES $STEAM $VOZ $IGDB $TUN $PUB resenha node server/supervisor.js >/dev/null
  docker network connect resenha-int resenha
  [ "$TUNEL" != 0 ] && docker network connect resenha-tunel resenha
  return 0
}
# o container da voz: as portas da mídia e as variáveis da voz; o socket do app em ~/resenha-data/voz
iniciar_voz() { # $1 = cor (a ou b)
  C=${1:-a}; O=0; [ "$C" = b ] && O=100; N=$(nome_voz "$C")
  LAN=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -1)
  echo "IP na rede de casa: ${LAN:-nenhum}"
  M=$((40000 + O)); NA=$((40001 + O))-$((40010 + O)); V6=$((40030 + O)); LP=$((40050 + O))
  docker run -d --name "$N" --init --restart=always --no-healthcheck \
    -p $LP:$LP/udp -p $LP:$LP/tcp -e RTC_LAN_IP="$LAN" -e RTC_LAN_PORT=$LP \
    -p $M:$M/udp -p $M:$M/tcp -p $NA:$NA/udp -p $V6:$V6/udp -p $V6:$V6/tcp \
    -e RTC_PORT=$M -e RTC_NATIVE_PORTS=$NA -e RTC_EXTRA_PORT=$((40011 + O)) -e RTC_IP6_PORT=$V6 \
    -v "$HOME/resenha-data:/data" -e RTC_ANNOUNCED_IP=$IP -e VOZ_SOCK=/data/voz/$(sock_voz "$C") -e VOZ_HOST="$N" $VOZ resenha-voz >/dev/null
  docker network connect resenha-int "$N"
}
# os ajudantes na rede do servidor, com a imagem do app: IPv6 público e a entrada da 3443 com o IP de quem acessa
ajudantes() {
  # IPv6 público (a internet de casa tem CGNAT no IPv4): o container do Resenha não enxerga o IPv6 do host, então um
  # container pequeno na rede do host grava o endereço em ~/resenha-data/ipv6 a cada minuto (server/ipv6watch.js) e a voz
  # o anuncia na porta 40030 (server/sfu.js). Sobe antes, para o arquivo já existir quando a voz abrir
  docker rm -f resenha-ipv6 >/dev/null 2>&1 || true
  docker run -d --name resenha-ipv6 --restart=always --network host --no-healthcheck \
    -v "$HOME/resenha-data:/data" resenha node server/ipv6watch.js >/dev/null
  sleep 2
  echo "IPv6 público: $(cat "$HOME/resenha-data/ipv6" 2>/dev/null || echo 'nenhum')"
  docker rm -f resenha-vpn >/dev/null 2>&1 || true # solta a 3443 (VPN_IP=0 a publica de novo no Resenha)
}
ajudante_vpn() {
  if [ "$VPN_IP" != 0 ]; then
    docker run -d --name resenha-vpn --restart=always --network host --no-healthcheck \
      -e VPN_LISTEN_PORT=3443 -e VPN_PROXY_PORT=$VPN_PORTA resenha node server/vpnproxy.js >/dev/null
    echo "3443 (VPN e rede de casa) pelo resenha-vpn, com o IP de quem acessa"
  fi
  return 0
}
# docker stop (não rm -f, que mata na hora): o app avisa as páginas que está atualizando e guarda o que continua no app
# novo. Depois, a cópia do banco com o app JÁ parado (fechou o banco com checkpoint: resenha.db inteiro, -wal vazio).
# Guarda as BACKUPS_MANTER (20) mais novas; as automáticas diárias ficam em ~/resenha-data/backups (server/backup.js)
parar_app() { docker stop -t 10 resenha >/dev/null 2>&1 || true; backup_parado; docker rm -f resenha >/dev/null 2>&1 || true; }
# o app subiu e conectou à voz? (as linhas do log sobre a voz desde a troca)
conferir_app() {
  for _ in $(seq 1 20); do docker logs --since 25s resenha 2>&1 | grep -q 'Resenha rodando' && break; sleep 1; done
  docker logs --since 25s resenha 2>&1 | grep -E 'Voz:|SFU|Resenha rodando' | head -5 || true
}
# nível 4 (ou a primeira vez com dois containers): troca o container da voz. Na primeira vez o container antigo (voz e
# app juntos) sai e entram os dois. Depois, azul-verde: o app é atualizado antes (ele é quem muda as salas), a voz nova
# sobe na outra cor (outras portas e outro socket), o deploy a marca como a atual e o app passa cada sala para ela sem
# derrubar ninguém (server/index.js migrateRoom). A velha sai quando o app disser que ela esvaziou
# (~/resenha-data/voz/estado.json) ou em VOZ_TROCA_MAX s (90): quem ainda estiver nela refaz a mídia na nova.
trocar_voz() { # $1 = hash da voz, $2 = hash do app, $3 = hash da imagem do app
  preparar_app
  if ! voz_separada; then
    parar_app
    docker rm -f resenha-voz resenha-voz-b >/dev/null 2>&1 || true
    ajudantes; iniciar_voz a; iniciar_app; ajudante_vpn
    echo "$3" > "$EST/rodando-imagem"; echo "$2" > "$EST/rodando-app"
    sleep 5
    docker logs resenha-voz 2>&1 | head -4
    docker logs --since 20s resenha 2>&1 | grep -E 'Voz:|SFU|Resenha rodando' | head -5 || true
  else
    if [ "$3" != "$(cat "$EST/rodando-imagem" 2>/dev/null)" ]; then trocar_imagem "$3" "$2"
    elif [ "$2" != "$(cat "$EST/rodando-app" 2>/dev/null)" ]; then reiniciar_app "$2"; fi
    VELHA=$(cor_atual); NOVA=b; [ "$VELHA" = b ] && NOVA=a
    docker rm -f "$(nome_voz $NOVA)" >/dev/null 2>&1 || true
    iniciar_voz $NOVA
    for _ in $(seq 1 30); do [ -S "$VD/$(sock_voz $NOVA)" ] && docker logs "$(nome_voz $NOVA)" 2>&1 | grep -q 'esperando o app' && break; sleep 1; done
    docker exec resenha sh -c "printf '%s\n' $(sock_voz $NOVA) > /data/voz/atual.tmp && mv /data/voz/atual.tmp /data/voz/atual"
    echo "Voz nova no ar ($(nome_voz $NOVA)); as salas passam para ela sem cair. Esperando a velha ($(nome_voz $VELHA)) esvaziar…"
    T0=$(date +%s); VAZIA=0
    while [ $(( $(date +%s) - T0 )) -lt "${VOZ_TROCA_MAX:-90}" ]; do
      E=$(cat "$VD/estado.json" 2>/dev/null || true)
      if echo "$E" | grep -q "\"atual\":\"$(sock_voz $NOVA)\"" && ! echo "$E" | grep -q "\"$(sock_voz $VELHA)\":{\"salas\":[1-9]"; then VAZIA=1; break; fi
      sleep 2
    done
    if [ $VAZIA = 1 ]; then echo "A velha esvaziou em $(( $(date +%s) - T0 )) s: saindo."; touch "$EST/azulverde-ok"
    else echo "AVISO: a velha não esvaziou em ${VOZ_TROCA_MAX:-90} s: saindo assim mesmo (quem ainda estava nela refaz a mídia na nova)."; fi
    docker stop -t 10 "$(nome_voz $VELHA)" >/dev/null 2>&1 || true; docker rm -f "$(nome_voz $VELHA)" >/dev/null 2>&1 || true
    docker exec resenha rm -f "/data/voz/$(sock_voz $VELHA)" 2>/dev/null || true
    docker logs --since 120s resenha 2>&1 | grep -E 'Voz:' | tail -6 || true
  fi
  echo "$1" > "$EST/rodando-voz"; rm -f "$EST/rodando" "$EST/pendente"
}
# nível 3: troca só o container do app (a voz e as chamadas ficam como estão)
trocar_imagem() { # $1 = hash da imagem do app, $2 = hash do app
  preparar_app; parar_app; ajudantes; iniciar_app; ajudante_vpn
  echo "$1" > "$EST/rodando-imagem"; echo "$2" > "$EST/rodando-app"
  conferir_app
}
# o contêiner do túnel (resenha-tunnel). Roda em todo deploy: se uma tentativa anterior falhou, tenta de novo.
# - o Resenha ainda não tem a porta interna (a troca do container pode estar esperando): não mexe;
# - não existe: só cria com TUNEL=criar (criar um túnel público é decisão do dono);
# - túnel nomeado (sem --url: token/config própria): não toca, só avisa o que configurar à mão;
# - túnel rápido já na porta interna e na rede resenha-tunel: mantém (o endereço público não muda);
# - senão: baixa a imagem, sobe o novo com outro nome e só tira o antigo depois que o novo ganhou endereço. Se algo falhar,
#   o antigo continua. Recriar um túnel rápido (trycloudflare) troca o endereço público: o novo aparece no fim do deploy.
# rápido = só --url, sem nada de túnel nomeado (run, token, hostname, nome, config ou credenciais; o nomeado também pode
# ter --url, e apagá-lo perderia o token)
tunel_rapido() { echo " $ARGS " | grep -q ' --url ' && ! echo " $ARGS " | grep -Eq ' (run|--token|--token-file|--hostname|--name|-n|--config|--credentials-file|--cred-file)[ =]'; }
tunel() {
  [ "$TUNEL" = 0 ] && return 0
  ALVO="http://resenha:$TUNEL_PORTA"; IMG=cloudflare/cloudflared:latest
  if ! docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' resenha 2>/dev/null | grep -qx "TUNNEL_PORT=$TUNEL_PORTA"     || ! docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' resenha 2>/dev/null | grep -q 'resenha-tunel '; then
    echo "Cloudflare Tunnel: o container do Resenha ainda não tem a porta interna; o túnel fica como está até a troca."; return 0
  fi
  if ! docker inspect resenha-tunnel >/dev/null 2>&1; then
    if [ "$TUNEL" != criar ] && docker inspect resenha-tunnel-fixo >/dev/null 2>&1; then
      echo "Cloudflare Tunnel: sem o túnel rápido de reserva (resenha-tunnel); o link fixo segue no resenha-tunnel-fixo."; return 0
    fi
    [ "$TUNEL" = criar ] || { echo "Cloudflare Tunnel: não há contêiner resenha-tunnel e nenhum túnel foi criado (para criar um túnel público: TUNEL=criar)."; return 0; }
  else
    ARGS=$(docker inspect -f '{{join .Args " "}}' resenha-tunnel)
    if ! tunel_rapido; then
      echo "Cloudflare Tunnel: resenha-tunnel é um túnel nomeado (não é um túnel rápido só com --url) e não foi mexido. Para o IP de quem acessa valer no limite de login, ligue-o à rede (docker network connect resenha-tunel resenha-tunnel) e aponte o destino dele para $ALVO. A porta 3000 não é mais publicada no servidor: um túnel que aponta para ela fica fora do ar até essa mudança."
      return 0
    fi
    REDES=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' resenha-tunnel)
    if [ "$(docker inspect -f '{{.State.Running}}' resenha-tunnel)" = true ] && [ "$REDES" = "resenha-tunel " ] && echo " $ARGS " | grep -q " --url $ALVO "; then
      echo "Cloudflare Tunnel: já aponta para a porta interna (endereço público mantido)."; return 0
    fi
  fi
  # sem baixar (registro fora do ar), a imagem que já está no servidor serve
  docker pull -q "$IMG" >/dev/null 2>&1 || docker image inspect "$IMG" >/dev/null 2>&1 || { echo "Cloudflare Tunnel: não consegui baixar a imagem; nada mudou no túnel (o próximo deploy tenta de novo)."; return 1; }
  docker rm -f resenha-tunnel-novo >/dev/null 2>&1 || true
  if ! docker run -d --name resenha-tunnel-novo --restart=always --network resenha-tunel "$IMG" tunnel --no-autoupdate --url "$ALVO" >/dev/null; then
    docker rm -f resenha-tunnel-novo >/dev/null 2>&1 || true
    echo "Cloudflare Tunnel: o novo não subiu; nada mudou no túnel (o próximo deploy tenta de novo)."; return 1
  fi
  U=; for _ in $(seq 1 30); do U=$(docker logs resenha-tunnel-novo 2>&1 | grep -o 'https://[a-z0-9-]*.trycloudflare.com' | tail -1); [ -n "$U" ] && break; sleep 1; done
  if [ -z "$U" ]; then
    docker rm -f resenha-tunnel-novo >/dev/null 2>&1 || true
    echo "Cloudflare Tunnel: o novo não ganhou endereço em 30 s; nada mudou no túnel (o próximo deploy tenta de novo)."; return 1
  fi
  docker rm -f resenha-tunnel >/dev/null 2>&1 || true
  docker rename resenha-tunnel-novo resenha-tunnel
  echo "Cloudflare Tunnel na porta interna. Endereço público NOVO: $U"
}
# depois da troca do container: avisa quando o túnel não chega mais ao Resenha (a 3000 não é publicada; com TUNEL=0 o
# container novo também sai sem a porta interna). Num túnel nomeado o destino pode estar no painel do Cloudflare ou numa
# config, que daqui não se vê: sempre manda conferir à mão (com TUNEL=1 o próprio tunel() já avisou)
aviso_3000() {
  docker inspect resenha-tunnel >/dev/null 2>&1 || return 0
  ARGS=$(docker inspect -f '{{join .Args " "}}' resenha-tunnel)
  if ! tunel_rapido; then
    [ "$TUNEL" = 0 ] && echo "AVISO: resenha-tunnel é um túnel nomeado. Confira à mão o destino dele: a porta 3000 não é mais publicada e, com TUNEL=0, o container também não tem a porta interna. Se o destino for uma delas, o endereço público está fora do ar."
    return 0
  fi
  if echo "$ARGS" | grep -q ':3000'; then
    echo "AVISO: o Cloudflare Tunnel ainda aponta para a porta 3000, que não é mais publicada: o endereço público fica fora do ar. Rode o deploy de novo (com TUNEL=1, o padrão) para ele passar para a porta interna."
  elif [ "$TUNEL" = 0 ] && echo "$ARGS" | grep -q ":$TUNEL_PORTA"; then
    echo "AVISO: o Cloudflare Tunnel usa a porta interna, e com TUNEL=0 o container novo sai sem ela: o endereço público fica fora do ar. Rode o deploy de novo com TUNEL=1 (o padrão)."
  fi
  return 0
}
# link fixo (túnel nomeado do deploy/tunel-fixo.sh, contêiner resenha-tunnel-fixo): o deploy não mexe nele. Ele chega
# ao Resenha pelo nome "resenha" na rede resenha-tunel, que vale também para o container novo. Só mostra o endereço e
# avisa se ele parou ou se o Resenha saiu da rede (container trocado com TUNEL=0).
tunel_fixo() {
  docker inspect resenha-tunnel-fixo >/dev/null 2>&1 || return 0
  H=$(sed -n 's/^ *- hostname: *//p' "$HOME/resenha-tunnel/config.yml" 2>/dev/null | head -n 1)
  if ! docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' resenha 2>/dev/null | grep -q 'resenha-tunel '; then
    echo "AVISO: o container do Resenha não está na rede resenha-tunel (TUNEL=0?): o link fixo https://${H:-?} não chega a ele. Rode o deploy de novo com TUNEL=1 (o padrão)."
  elif [ "$(docker inspect -f '{{.State.Running}}' resenha-tunnel-fixo)" = true ]; then
    echo "Link fixo: https://${H:-?} (resenha-tunnel-fixo; não foi mexido)."
  else
    echo "AVISO: o link fixo (resenha-tunnel-fixo) está parado: https://${H:-?} fica fora do ar. Para subir: sh deploy/tunel-fixo.sh subir"
  fi
  return 0
}
# troca pastas inteiras dentro do container (nada de arquivo velho sobrando): /app/<pasta> <- ~/resenha/<pasta>
copiar_para_container() {
  for d in "$@"; do docker cp "$HOME/resenha/$d" "resenha:/app/$d.new"; done
  docker exec resenha sh -c "for d in $*; do rm -rf /app/\$d.old && mv /app/\$d /app/\$d.old && mv /app/\$d.new /app/\$d && rm -rf /app/\$d.old; done"
}
reiniciar_app() { # $1 = hash do app
  copiar_para_container server public
  docker cp "$HOME/resenha/PRIVACIDADE.md" resenha:/app/PRIVACIDADE.md
  docker cp "$HOME/resenha/SECURITY.md" resenha:/app/SECURITY.md
  docker cp "$HOME/resenha/scripts/reset-password.mjs" resenha:/app/scripts/reset-password.mjs
  # app pelo server/supervisor.js: troca sem queda (SIGUSR2). O app novo sobe ao lado e o velho só sai quando ele está
  # pronto; se o novo não subir, o velho continua e o deploy avisa (fica sem gravar rodando-app: o próximo tenta de novo)
  if voz_separada && docker inspect -f '{{join .Config.Cmd " "}}' resenha 2>/dev/null | grep -q supervisor.js; then
    T0=$(date +%s); docker kill -s USR2 resenha >/dev/null
    R=; for _ in $(seq 1 100); do R=$(docker logs --since "$T0" resenha 2>&1 | grep -E 'troca (feita|falhou)' | tail -1); [ -n "$R" ] && break; sleep 1; done
    echo "${R:-troca: sem resposta do app em 100 s}" | sed 's/^ *//'
    if echo "$R" | grep -q 'troca feita'; then echo "$1" > "$EST/rodando-app"; else echo "AVISO: o app novo não entrou; o de antes continua no ar (veja docker logs resenha)."; fi
    return 0
  fi
  # voz no container dela: o app é o processo principal do container, reinicia o container (o código copiado acima fica
  # na camada dele). Container antigo (voz e app juntos, até a primeira troca): SIGUSR2 para o server/voz.js
  if voz_separada; then docker restart -t 10 resenha >/dev/null; else docker kill -s USR2 resenha >/dev/null; fi
  echo "$1" > "$EST/rodando-app"
  conferir_app
}
interface() {
  copiar_para_container public
  docker kill -s HUP resenha >/dev/null
  sleep 2
  docker logs --since 15s resenha 2>&1 | grep -E 'Interface|SIGHUP' || true
}
aplicar() { # $1 = tipo (voz|imagem|app), $2 = hash da voz, $3 = hash do app, $4 = hash da imagem do app
  case "$1" in voz) trocar_voz "$2" "$3" "$4" ;; imagem) trocar_imagem "$4" "$3" ;; *) reiniciar_app "$3" ;; esac
  tunel || true # depois da troca: o túnel passa para a porta interna
  aviso_3000
  if [ "$1" != app ]; then tunel_fixo; fi # o container do app foi trocado: confere de novo se o link fixo ainda chega a ele
}

case "$MODO" in
instalar)
  FORCAR=${3:-0}
  cd "$HOME/resenha"
  docker build -q --build-arg YTDLP_BUST=$(date +%Y%m%d) -t resenha . >/dev/null # yt-dlp novo a cada dia de deploy (o YouTube muda)
  docker build -q -f Dockerfile.voz -t resenha-voz . >/dev/null
  HV=$(hash_voz); HA=$(hash_app); HI=$(hash_imagem)
  RV=$(cat "$EST/rodando-voz" 2>/dev/null || true); RA=$(cat "$EST/rodando-app" 2>/dev/null || true); RI=$(cat "$EST/rodando-imagem" 2>/dev/null || true)
  ATIVO=$(docker inspect -f '{{.State.Running}}' resenha 2>/dev/null || echo false)
  parar_espera # deploy novo substitui qualquer espera anterior
  podar_backups # prazo das cópias com dados (fica sempre a mais nova de cada tipo)
  tunel || true # o container já tem a porta interna (deploys seguintes): confere o túnel e tenta de novo se falhou antes
  tunel_fixo

  if [ "$FORCAR" = 1 ] || ! voz_separada || [ -z "$RV" ] || [ "$HV" != "$RV" ]; then TIPO=voz
  elif [ "$ATIVO" != true ] || [ "$HI" != "$RI" ]; then TIPO=imagem
  elif [ "$HA" != "$RA" ]; then TIPO=app
  else TIPO=interface; fi

  if [ "$TIPO" = interface ]; then
    rm -f "$EST/pendente"
    interface
    echo "Só a interface mudou: atualizada sem reiniciar nada. Cada página recarrega quando não atrapalhar."
    exit 0
  fi

  MOTIVO=$(segura $TIPO)
  # troca da voz: confere de novo 15 s depois (logo depois de o app reiniciar o em-chamada.json some por alguns segundos)
  if [ "$TIPO" = voz ] && [ -z "$MOTIVO" ] && [ "$ATIVO" = true ] && [ "$FORCAR" != 1 ]; then sleep 15; MOTIVO=$(segura voz); fi
  if [ "$FORCAR" = 1 ] || [ "$ATIVO" != true ] || [ -z "$MOTIVO" ]; then
    [ "$FORCAR" = 1 ] && [ -n "$MOTIVO" ] && echo "FORCAR=1: trocando com $MOTIVO (as chamadas voltam sozinhas em segundos)."
    case "$TIPO" in
      app) echo "O servidor mudou (a voz não): reiniciando só o app. As chamadas continuam." ;;
      imagem) echo "A imagem do app mudou (a voz não): trocando só o container do app. As chamadas continuam." ;;
      *) echo "A voz mudou (ou é a primeira vez com a voz no container dela): trocando o container da voz." ;;
    esac
    aplicar $TIPO "$HV" "$HA" "$HI"
    exit 0
  fi
  # a troca da voz espera; o resto (app, imagem do app, interface) entra agora, sem esperar ninguém
  if voz_separada && [ "$HI" != "$RI" ]; then echo "Agora: trocando só o container do app (a imagem dele mudou). As chamadas continuam."; aplicar imagem "$HV" "$HA" "$HI"
  elif [ "$HA" != "$RA" ]; then echo "Agora: reiniciando só o app (o servidor mudou). As chamadas continuam."; aplicar app "$HV" "$HA" "$HI"
  else interface; fi
  [ -f "$EST/pendente" ] || date +%s > "$EST/pendente"
  cp "$HOME/resenha/deploy/servidor.sh" "$EST/servidor.sh" # cópia: um deploy novo pode trocar o arquivo original
  setsid nohup sh "$EST/servidor.sh" esperar "$IP" "$TIPO" "$HV" "$HA" "$HI" >> "$EST/espera.log" 2>&1 < /dev/null &
  echo $! > "$EST/espera.pid"
  echo "A troca da voz espera: $MOTIVO (até a primeira troca azul-verde dar certo neste servidor, ela espera ninguém em chamada)."
  echo "A imagem nova da voz está pronta e entra sozinha quando não houver ninguém em chamada."
  echo "Pode fechar o terminal. Acompanhar: ssh no servidor e tail -f ~/.resenha-deploy/espera.log  |  Trocar já: FORCAR=1"
  ;;
esperar)
  TIPO=$3; HV=$4; HA=$5; HI=$6
  echo "$(date '+%F %T') esperando para atualizar ($TIPO; voz $HV, app $HA)"
  AVISO=0; LIVRE=0
  while :; do
    MOTIVO=$(segura "$TIPO")
    # duas leituras seguidas sem ninguém (15 s): logo depois de o app reiniciar o em-chamada.json some por alguns segundos
    if [ -z "$MOTIVO" ]; then LIVRE=$((LIVRE + 1)); else LIVRE=0; fi
    if [ $LIVRE -ge 2 ]; then echo "$(date '+%F %T') liberado: atualizando"; aplicar "$TIPO" "$HV" "$HA" "$HI"; break; fi
    [ $(( $(date +%s) - AVISO )) -ge 1800 ] && { echo "$(date '+%F %T') $MOTIVO; esperando"; AVISO=$(date +%s); }
    sleep 15
  done
  rm -f "$EST/espera.pid"
  ;;
*) echo "uso: $0 instalar <ip> [forcar] | esperar <ip> <tipo> <hash-voz> <hash-app> <hash-imagem>"; exit 1 ;;
esac
