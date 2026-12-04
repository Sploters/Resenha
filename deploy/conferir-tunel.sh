#!/bin/sh
# Conferência depois do deploy que põe o Cloudflare Tunnel na porta interna (deploy/servidor.sh, TUNEL_PORTA).
# Rode de um aparelho NA VPN, depois que o container do Resenha foi trocado. Não muda nada no servidor.
# Uso: sh deploy/conferir-tunel.sh [usuario@ip-da-vpn]   (ou deploy/servidor.conf com SERVIDOR=usuario@ip, como o umbrel.sh)
# Confere:
# - a porta interna do túnel NÃO responde pela VPN: nem pelo IP do servidor nem pelo IP do container em cada rede do
#   Docker (se respondesse, quem está na VPN mandaria um IP inventado no CF-Connecting-IP e escaparia do limite de login);
# - a porta 3000 (HTTP, sem criptografia) NÃO é publicada no servidor e NÃO responde pela VPN;
# - a porta 3443 (HTTPS) responde pela VPN;
# - o Cloudflare Tunnel responde, e mostra o endereço público dele (num túnel rápido ele muda quando o túnel é recriado).
# Saída 0 = tudo certo; 1 = alguma conferência falhou.
[ -f "$(dirname "$0")/servidor.conf" ] && . "$(dirname "$0")/servidor.conf"
TARGET=${1:-$SERVIDOR}
[ -n "$TARGET" ] || { echo "Informe o servidor: sh $0 usuario@ip-da-vpn  (ou crie deploy/servidor.conf com SERVIDOR=usuario@ip)"; exit 1; }
. "$(dirname "$0")/acesso-docker.sh"
conferir_docker "$TARGET" -o BatchMode=yes || exit 1
IP=${TARGET#*@}; PORTA=3001; FALHOU=0
codigo() { curl -sk -o /dev/null -m "${2:-5}" -w '%{http_code}' "$1" 2>/dev/null; }
fechada() { # $1 = endereço, $2 = porta, $3 = descrição
  C=$(codigo "http://$1:$2/api/server-info")
  if [ "$C" = 000 ]; then echo "ok    porta $2 pela VPN, $3: não responde"
  else echo "FALHA porta $2 pela VPN, $3: RESPONDEU (http $C)"; FALHOU=1; fi
}
# IPs do container em cada rede do Docker e o endereço público do túnel, lidos no servidor (só leitura)
REDES=$(ssh -o BatchMode=yes "$TARGET" "docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' resenha") || { echo "FALHA não consegui ler o container pelo ssh"; exit 1; }
# TUNEL_URL=https://...: endereço do túnel nomeado (domínio próprio); sem ela, o trycloudflare dos logs do túnel
URL=${TUNEL_URL:-$(ssh -o BatchMode=yes "$TARGET" "docker logs resenha-tunnel 2>&1 | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tail -1")}
[ -n "$(ssh -o BatchMode=yes "$TARGET" "docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' resenha | grep '^TUNNEL_PORT=$PORTA\$'")" ] \
  || { echo "FALHA o container do Resenha não tem TUNNEL_PORT=$PORTA (o deploy novo já trocou o container?)"; FALHOU=1; }
# o que o Docker publica no servidor, em qualquer interface (VPN, rede de casa, IPv6)
PUB=$(ssh -o BatchMode=yes "$TARGET" "docker port resenha") || { echo "FALHA não consegui ler as portas publicadas"; FALHOU=1; }
for P in 3000 $PORTA; do
  if echo "$PUB" | grep -q "^$P/tcp"; then echo "FALHA porta $P: o Docker a publica no servidor"; FALHOU=1
  else echo "ok    porta $P: não publicada no servidor"; fi
  fechada "$IP" "$P" "IP do servidor"
  N=0; for R in $REDES; do N=$((N + 1)); fechada "$R" "$P" "IP do container na rede Docker $N"; done
done
[ "$N" -ge 2 ] || { echo "FALHA o container está em $N rede(s) do Docker; esperado: a padrão e a resenha-tunel"; FALHOU=1; }
C=$(codigo "https://$IP:3443/api/server-info")
if [ "$C" = 200 ]; then echo "ok    porta 3443 (HTTPS) pela VPN: responde"; else echo "FALHA porta 3443 (HTTPS) pela VPN: http $C"; FALHOU=1; fi
if [ -z "$URL" ]; then echo "FALHA não achei o endereço trycloudflare nos logs do resenha-tunnel (túnel nomeado? rode com TUNEL_URL=https://seu-dominio)"; FALHOU=1
else
  C=$(codigo "$URL/api/server-info" 20)
  if [ "$C" = 200 ]; then echo "ok    Cloudflare Tunnel responde: $URL"; else echo "FALHA Cloudflare Tunnel: http $C em $URL"; FALHOU=1; fi
fi
[ "$FALHOU" = 0 ] && echo "Conferência ok." || echo "Conferência com falha (acima)."
exit "$FALHOU"
