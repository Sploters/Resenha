#!/bin/sh
# Envia o código para o Umbrel, reconstrói a imagem e recria o container com os mesmos dados.
# Uso: sh deploy/umbrel.sh [usuario@host] [ip-da-vpn]
# Requer chave SSH no servidor e o usuário no grupo docker. Antes de enviar o código, confere se o docker roda sem sudo; se
# não roda (no umbrelOS, o grupo se perde a cada reinício), para sem mudar nada e diz o que fazer (deploy/acesso-docker.sh).
# Ninguém precisa sair da chamada: a voz roda no container dela (resenha-voz, server/voz.js) e o app no dele (resenha).
# O deploy faz o menor reinício possível (detalhes em deploy/servidor.sh e docs/ATUALIZACOES-E-RELATORIOS.md):
# - só a interface mudou: nada reinicia;
# - o servidor ou a imagem do app mudaram: só o app reinicia, as chamadas, o bot de música e o assistir junto continuam;
# - a voz mudou: troca o container da voz sem conversa acontecendo (sozinho ou em silêncio não conta);
#   senão espera em segundo plano no servidor (pode fechar o terminal) e, pendente há mais de 24 h, entra de madrugada.
#   FORCAR=1 sh deploy/umbrel.sh   troca na hora mesmo com chamada ativa (todos voltam sozinhos em segundos)
#   TUNEL=0 sh deploy/umbrel.sh    não mexe no Cloudflare Tunnel (contêiner resenha-tunnel) nem na porta interna
#   TUNEL=criar sh deploy/umbrel.sh  cria o túnel rápido se não houver (o padrão só ajusta um túnel rápido existente)
#   VPN_IP=0 sh deploy/umbrel.sh   volta a 3443 (VPN e rede de casa) para o jeito antigo: publicada direto no Resenha, sem o resenha-vpn
# Depois da troca do container (1º deploy com o túnel na porta interna), de um aparelho na VPN: sh deploy/conferir-tunel.sh
# Link fixo com domínio próprio (túnel nomeado, ao lado do rápido): sh deploy/tunel-fixo.sh (docs/CONFIGURACAO.md). O deploy
# não mexe nele nem na pasta ~/resenha-tunnel; só mostra o endereço no fim.
set -e
# O endereço do servidor não fica no repositório: passe como argumento ou crie deploy/servidor.conf
# (ignorado pelo git) com a linha: SERVIDOR=usuario@ip-da-vpn
[ -f "$(dirname "$0")/servidor.conf" ] && . "$(dirname "$0")/servidor.conf"
TARGET=${1:-$SERVIDOR}
[ -n "$TARGET" ] || { echo "Informe o servidor: sh $0 usuario@ip-da-vpn  (ou crie deploy/servidor.conf com SERVIDOR=usuario@ip)"; exit 1; }
IP=${2:-${TARGET#*@}}
FORCAR=${FORCAR:-0}
. "$(dirname "$0")/acesso-docker.sh"
conferir_docker "$TARGET" || exit 1
cd "$(dirname "$0")/.."
tar czf - Dockerfile Dockerfile.voz voz/package.json voz/package-lock.json README.md PRIVACIDADE.md SECURITY.md package.json package-lock.json .gitignore deploy public server scripts | ssh "$TARGET" "
  set -e
  # troca de nome (LocalCord -> Resenha), só na primeira vez: para o container antigo e renomeia as pastas.
  # O banco localcord.db vira resenha.db sozinho quando o servidor novo abre.
  if [ -d ~/localcord-data ] && [ ! -e ~/resenha-data ]; then
    docker rm -f localcord >/dev/null 2>&1 || true
    mv ~/localcord-data ~/resenha-data
    echo 'pasta de dados renomeada: ~/localcord-data -> ~/resenha-data'
  fi
  if [ -d ~/localcord-backups ] && [ ! -e ~/resenha-backups ]; then mv ~/localcord-backups ~/resenha-backups; fi
  docker rm -f localcord >/dev/null 2>&1 || true
  rm -rf ~/localcord
  mkdir -p ~/resenha ~/resenha-backups ~/resenha-data
  # limpa o código antigo para não sobrar arquivo removido/renomeado (os dados ficam em ~/resenha-data)
  cd ~/resenha && rm -rf deploy public server scripts voz && tar xzf -
  # o resto (montar a imagem, trocar só a interface ou o servidor inteiro, esperar chamada ativa) fica em deploy/servidor.sh
  TUNEL=${TUNEL:-1} VPN_IP=${VPN_IP:-1} ESPERA_HORAS=${ESPERA_HORAS:-24} FUSO=${FUSO:-America/Sao_Paulo} sh deploy/servidor.sh instalar $IP $FORCAR
"
