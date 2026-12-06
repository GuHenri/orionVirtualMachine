#!/usr/bin/env bash
# Instala o backup automático diário (systemd timer) do banco. Uso, na VM, com um usuário do grupo docker:
#   bash instalar-backup.sh            instala e ativa (todo dia às 03:30, horário da VM)
#   bash instalar-backup.sh --remover  desativa e remove
# Cada execução roda backup.sh (pg_dump comprimido em backups/, mantém os 14 mais recentes).
set -euo pipefail
cd "$(dirname "$0")"
DIR="$(pwd)"
USUARIO="$(id -un)"

if [ "${1:-}" = "--remover" ]; then
  sudo systemctl disable --now orion-backup.timer 2>/dev/null || true
  sudo rm -f /etc/systemd/system/orion-backup.service /etc/systemd/system/orion-backup.timer
  sudo systemctl daemon-reload
  echo "Backup automático removido (os arquivos em backups/ foram mantidos)."
  exit 0
fi

[ -f .env ] || { echo "Crie o .env antes (bash gerar-env.sh <dominio>)." >&2; exit 1; }
docker compose ps -q postgres >/dev/null 2>&1 || { echo "O usuário $USUARIO não consegue usar o Docker." >&2; exit 1; }

sudo tee /etc/systemd/system/orion-backup.service >/dev/null <<UNIT
[Unit]
Description=Backup do banco do Orion Juridico
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
User=$USUARIO
WorkingDirectory=$DIR
ExecStart=/usr/bin/bash $DIR/backup.sh
UNIT

sudo tee /etc/systemd/system/orion-backup.timer >/dev/null <<UNIT
[Unit]
Description=Backup diario do banco do Orion Juridico

[Timer]
OnCalendar=*-*-* 03:30:00
Persistent=true
RandomizedDelaySec=300

[Install]
WantedBy=timers.target
UNIT

sudo systemctl daemon-reload
sudo systemctl enable --now orion-backup.timer
echo
echo "Backup automático ativo. Próxima execução:"
systemctl list-timers orion-backup.timer --no-pager | sed -n 1,3p
echo
echo "Teste agora:  sudo systemctl start orion-backup.service && ls -l $DIR/backups"
echo "Lembrete: copie backups/ e o .env para FORA da VM (ver RUNBOOK.md, 'Cópia externa')."
