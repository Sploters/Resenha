#!/bin/sh
# Cópia de segurança antes de um deploy, no servidor: imagem no ar (tag resenha:antes-<rótulo>), código e estado do
# deploy, config do container e o banco. Uso, do PC:  ssh usuario@servidor 'sh -s pr101' < deploy/backup-antes.sh
# O banco sai pela API de backup do SQLite (server/backup.js copiar: consistente com o servidor no ar, verificado e sem
# renumerar o rowid de messages) e vai para ~/resenha-backups/banco-antes-<rótulo>.db.gz. Prazo: as banco-antes-* de mais
# de 7 dias saem a cada deploy e, com o servidor no ar, de hora em hora (deploy/servidor.sh podar_backups e
# server/backup.js pruneDeployCopies); a mais nova fica sempre. É o prazo do PRIVACIDADE.md para uma conta excluída.
set -e
S=antes-${1:?uso: sh backup-antes.sh <rótulo>}; B=$HOME/resenha-backups
mkdir -p "$B"
IMG=$(docker inspect -f '{{.Image}}' resenha); docker tag "$IMG" "resenha:$S"
tar czf "$B/codigo-$S.tgz" -C "$HOME" resenha .resenha-deploy && gzip -t "$B/codigo-$S.tgz"
docker inspect resenha > "$B/container-$S.json"; chmod 600 "$B/container-$S.json"
F=$(docker exec resenha node server/backup.js copiar /data | sed -n 's/^cópia pronta e verificada: \([^ ]*\).*/\1/p')
[ -n "$F" ] || { echo "ERRO: a cópia do banco falhou"; exit 1; }
gzip -c "$HOME/resenha-data/backups/$(basename "$F")" > "$B/banco-$S.db.gz" && gzip -t "$B/banco-$S.db.gz"; chmod 600 "$B/banco-$S.db.gz"
echo "imagem: $(docker images "resenha:$S" --format '{{.ID}}')"; ls -la "$B"/*-"$S"* | awk '{print $1, $5, $9}'
