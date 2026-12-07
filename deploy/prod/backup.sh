#!/usr/bin/env bash
# Backup do banco (pg_dump comprimido). Uso: ./backup.sh   → backups/orion-AAAA-MM-DD-HHMM.sql.gz (mantém 14).
# Copie a pasta backups/ para FORA da VM (a conta gratuita pode ser suspensa): ver RUNBOOK.md.
set -euo pipefail
# O dump tem hashes de senha e dados de clientes: só o dono lê (arquivos 600, pasta 700), seja quem for que rode o script.
umask 077
cd "$(dirname "$0")"
mkdir -p backups
chmod 700 backups
f="backups/orion-$(date +%F-%H%M).sql.gz"
trap 'rm -f -- "$f.tmp"' EXIT
# Grava em arquivo temporário: se o pg_dump falhar, nenhum backup vazio entra na rotação.
docker compose exec -T postgres pg_dump -U juridico -d juridico_ia | gzip > "$f.tmp"
mv "$f.tmp" "$f"
ls -1t backups/orion-*.sql.gz | tail -n +15 | xargs -r rm --
echo "backup: $f"
