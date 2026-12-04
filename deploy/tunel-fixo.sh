#!/bin/sh
# Link fixo com domínio próprio: um túnel nomeado da Cloudflare (contêiner resenha-tunnel-fixo) ao lado do túnel rápido
# (resenha-tunnel, trycloudflare), que fica de reserva. Roda do seu PC, como o umbrel.sh; cada passo roda no servidor.
# Uso: sh deploy/tunel-fixo.sh <passo> [usuario@ip-da-vpn]
#   login            mostra o link de autorização da Cloudflare: quem abre entra na conta e escolhe o domínio. O
#                    certificado da conta (cert.pem) fica só no servidor, em ~/resenha-tunnel.
#   criar <domínio>  cria o túnel (nome "resenha"; NOME=outro), aponta o domínio para ele (registro no DNS da
#                    Cloudflare), grava a config e apaga o cert.pem (MANTER_CERT=1 guarda). Se o domínio já tem registro
#                    A, AAAA ou CNAME, para sem trocar nada; SOBRESCREVER=1 troca o registro pelo túnel.
#   subir            sobe (ou recria) o contêiner resenha-tunnel-fixo. Não mexe no resenha-tunnel.
# Tudo fica em ~/resenha-tunnel (pasta 700, arquivos 600): fora do git, da imagem e do que o deploy apaga.
# O contêiner roda com o usuário do servidor, não como root. Comandos à mão e detalhes: docs/CONFIGURACAO.md (Link fixo).
set -e
[ -f "$(dirname "$0")/servidor.conf" ] && . "$(dirname "$0")/servidor.conf"
PASSO=$1; DOMINIO=
case "$PASSO" in
  criar) DOMINIO=$(echo "$2" | tr 'A-Z' 'a-z'); TARGET=${3:-$SERVIDOR} ;;
  login|subir) TARGET=${2:-$SERVIDOR} ;;
  *) echo "Uso: sh $0 login|criar <domínio>|subir [usuario@ip-da-vpn]"; exit 1 ;;
esac
if [ "$PASSO" = criar ] && ! echo "$DOMINIO" | grep -Eq '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$'; then
  echo "Informe o domínio: sh $0 criar resenha.io"; exit 1
fi
NOME=${NOME:-resenha}; IMG=${IMG_TUNEL:-cloudflare/cloudflared:2026.12.0}
echo "$NOME" | grep -Eq '^[a-z0-9-]+$' || { echo "NOME só com letras minúsculas, números e hífen"; exit 1; }
echo "$IMG" | grep -Eq '^[a-z0-9./_-]+:[A-Za-z0-9._-]+$' || { echo "IMG_TUNEL inválida: $IMG"; exit 1; }
[ -n "$TARGET" ] || { echo "Informe o servidor: sh $0 $PASSO ${DOMINIO:+$DOMINIO }usuario@ip-da-vpn  (ou crie deploy/servidor.conf com SERVIDOR=usuario@ip)"; exit 1; }
. "$(dirname "$0")/acesso-docker.sh"
conferir_docker "$TARGET" || exit 1
ssh "$TARGET" "PASSO=$PASSO DOMINIO=$DOMINIO NOME=$NOME IMG=$IMG SOBRESCREVER=${SOBRESCREVER:-0} MANTER_CERT=${MANTER_CERT:-0} sh -s" <<'REMOTO'
set -e
D=$HOME/resenha-tunnel
mkdir -p "$D"; chmod 700 "$D"
# cloudflared de uma vez só, com o usuário do servidor. A HOME da imagem (/home/nonroot) é 0700 do usuário dela e não
# abre para outro: HOME=/cf, e a pasta entra como /cf/.cloudflared, onde o login grava o cert.pem
cf() { docker run --rm --user "$(id -u):$(id -g)" -e HOME=/cf -v "$D:/cf/.cloudflared" "$IMG" tunnel "$@"; }
case "$PASSO" in
login)
  if [ -f "$D/cert.pem" ]; then echo "O login já foi feito (há um cert.pem em ~/resenha-tunnel). Próximo passo: criar <domínio>"; exit 0; fi
  echo "Abra o link abaixo, entre na conta da Cloudflare e escolha o domínio. Fico esperando a autorização."
  cf login
  [ -f "$D/cert.pem" ] || { echo "A autorização não chegou: nada foi gravado. Rode o login de novo."; exit 1; }
  chmod 600 "$D/cert.pem"
  echo "Login ok: o cert.pem está só no servidor, em ~/resenha-tunnel. Próximo passo: criar <domínio>"
  ;;
criar)
  [ -f "$D/cert.pem" ] || { echo "Falta o login: rode antes  sh deploy/tunel-fixo.sh login"; exit 1; }
  if [ -f "$D/tunel.json" ]; then echo "O túnel já foi criado antes (~/resenha-tunnel/tunel.json): uso o mesmo."
  else cf create --credentials-file /cf/.cloudflared/tunel.json "$NOME"; fi
  chmod 600 "$D/tunel.json"
  ID=$(sed -n 's/.*"TunnelID" *: *"\([0-9a-f-]*\)".*/\1/p' "$D/tunel.json")
  [ -n "$ID" ] || { echo "Não achei o ID do túnel em ~/resenha-tunnel/tunel.json"; exit 1; }
  F=; [ "$SOBRESCREVER" = 1 ] && F=--overwrite-dns
  # na raiz do domínio, a Cloudflare guarda um CNAME para <ID>.cfargotunnel.com e responde com os IPs dela (CNAME flattening)
  if ! SAIDA=$(cf route dns $F "$ID" "$DOMINIO" 2>&1); then
    echo "$SAIDA"
    if echo "$SAIDA" | grep -qi 'already exists'; then
      echo "Já existe um registro A, AAAA ou CNAME em $DOMINIO no DNS da Cloudflare. Nada foi trocado."
      echo "Apague-o no painel (o domínio > DNS > Records) e rode de novo, ou rode com SOBRESCREVER=1 para trocá-lo pelo túnel."
    fi
    echo "O cert.pem continua em ~/resenha-tunnel para tentar de novo."; exit 1
  fi
  echo "$SAIDA"
  umask 077
  cat > "$D/config.yml" <<EOF
tunnel: $ID
credentials-file: /etc/cloudflared/tunel.json
ingress:
  - hostname: $DOMINIO
    service: http://resenha:3001
  - service: http_status:404
EOF
  chmod 600 "$D/config.yml"
  if [ "$MANTER_CERT" = 1 ]; then echo "cert.pem mantido (MANTER_CERT=1). Ele dá poder sobre todo o domínio: apague-o quando não precisar mais."
  else rm -f "$D/cert.pem"; echo "cert.pem apagado: para rodar, basta o tunel.json, que só serve para este túnel."; fi
  echo "Túnel pronto para $DOMINIO. Próximo passo: subir"
  ;;
subir)
  { [ -f "$D/config.yml" ] && [ -f "$D/tunel.json" ]; } || { echo "Falta criar o túnel: sh deploy/tunel-fixo.sh criar <domínio>"; exit 1; }
  docker network inspect resenha-tunel >/dev/null 2>&1 || { echo "A rede resenha-tunel não existe: rode o deploy (sh deploy/umbrel.sh) antes."; exit 1; }
  docker pull -q "$IMG" >/dev/null 2>&1 || docker image inspect "$IMG" >/dev/null 2>&1 || { echo "Não consegui baixar a imagem $IMG; nada mudou."; exit 1; }
  docker rm -f resenha-tunnel-fixo >/dev/null 2>&1 || true
  # HOME=/tmp: a da imagem não abre para o usuário do servidor (ver cf acima)
  docker run -d --name resenha-tunnel-fixo --restart=always --network resenha-tunel --user "$(id -u):$(id -g)" -e HOME=/tmp \
    -v "$D:/etc/cloudflared:ro" "$IMG" tunnel --no-autoupdate --config /etc/cloudflared/config.yml run >/dev/null
  H=$(sed -n 's/^ *- hostname: *//p' "$D/config.yml" | head -n 1)
  OK=; for _ in $(seq 1 30); do docker logs resenha-tunnel-fixo 2>&1 | grep -q 'Registered tunnel connection' && { OK=1; break; }; sleep 1; done
  if [ -n "$OK" ]; then echo "Link fixo no ar: https://$H (contêiner resenha-tunnel-fixo; o resenha-tunnel segue de reserva)."
  else echo "O contêiner subiu, mas não conectou à Cloudflare em 30 s. Veja: docker logs resenha-tunnel-fixo"; exit 1; fi
  ;;
esac
REMOTO
