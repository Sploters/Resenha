# Conferência do acesso ao Docker no servidor, antes de qualquer mudança. Lido com "." por deploy/umbrel.sh,
# deploy/conferir-tunel.sh e deploy/conexoes.sh (não é para rodar sozinho).
# No umbrelOS, a raiz do sistema é recriada a cada reinício e só /home, /data e os dados do Docker continuam: o
# "sudo usermod -aG docker umbrel" se perde, e o usuário deixa de rodar docker sem sudo. Sem esta conferência, o deploy
# enviava o código e só falhava no meio, no servidor.

# $1 = usuário no servidor
instrucao_docker() {
  echo "Sem acesso ao Docker no servidor: o usuário ${1:-umbrel} não está no grupo docker (no umbrelOS, isso se perde a cada reinício)."
  echo "Para corrigir agora: no terminal do Umbrel, rode  sudo usermod -aG docker ${1:-umbrel}  e entre de novo por SSH (o grupo só vale num login novo)."
  echo "Para não perder no próximo reinício: ponha a linha  getent group docker | grep -qw ${1:-umbrel} || usermod -aG docker ${1:-umbrel}"
  echo "no gancho de boot ~/umbrel/custom-hooks/pre-start, que roda como root antes do umbrelOS subir (docs/INSTALACAO.md)."
  echo "Nada foi mudado no servidor."
}

# $1 = usuario@host; o resto são opções do ssh (ex.: -o BatchMode=yes)
# Saída: 0 = docker funciona sem sudo; 1 = sem acesso ao Docker (com a instrução); 2 = o ssh falhou
conferir_docker() {
  _alvo=$1; shift
  # 1ª linha: o usuário no servidor; depois, só o erro do docker (a saída normal vai para /dev/null)
  _saida=$(ssh "$@" "$_alvo" 'id -un; docker ps -q 2>&1 >/dev/null'); _r=$?
  [ "$_r" = 0 ] && return 0
  if [ "$_r" = 255 ]; then echo "Não consegui entrar no servidor por SSH ($_alvo). Nada foi mudado no servidor."; return 2; fi
  _usuario=$(printf '%s\n' "$_saida" | head -n 1); _erro=$(printf '%s\n' "$_saida" | sed 1d)
  if printf '%s' "$_erro" | grep -qi 'permission denied'; then instrucao_docker "$_usuario"; return 1; fi
  echo "O Docker não respondeu no servidor (usuário $_usuario): ${_erro:-sem mensagem}"
  echo "Nada foi mudado no servidor."
  return 1
}
