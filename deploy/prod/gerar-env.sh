#!/usr/bin/env bash
# Gera o .env de produção com segredos aleatórios. Uso: ./gerar-env.sh orionjuridico.duckdns.org
# NÃO apague o .env depois: SESSION_SECRET e ADVOCATE_ID_KEYRING protegem sessões e inscrições OAB já cadastradas.
set -euo pipefail
cd "$(dirname "$0")"
[ -n "${1:-}" ] || { echo "Uso: ./gerar-env.sh <dominio>   (ex.: orionjuridico.duckdns.org)" >&2; exit 1; }
[ ! -e .env ] || { echo ".env já existe; não sobrescrevo (apagá-lo invalida segredos em uso)." >&2; exit 1; }
umask 077
OWNER_PW=$(openssl rand -hex 24); APP_PW=$(openssl rand -hex 24); WORKER_PW=$(openssl rand -hex 24)
P="@postgres:5432/juridico_ia"
cat > .env <<ENV
ORION_DOMINIO=$1
OWNER_PASSWORD=$OWNER_PW
APP_PASSWORD=$APP_PW
WORKER_PASSWORD=$WORKER_PW
DATABASE_URL=postgresql://juridico:$OWNER_PW$P
DATABASE_APP_URL=postgresql://juridico_app:$APP_PW$P
WORKER_DATABASE_URL=postgresql://juridico_worker:$WORKER_PW$P
SESSION_SECRET=$(openssl rand -hex 48)
ADVOCATE_ID_KEYRING='{"active":"k1","keys":{"k1":"$(openssl rand -base64 32)"}}'

# E-mail de confirmação de cadastro (Resend). Veja o RUNBOOK.md, passo "E-mail".
MAIL_PROVIDER=resend
MAIL_FROM=
RESEND_API_KEY=

# Funções ligadas só por decisão sua (consultas externas / LGPD): deixe false até decidir.
PRAZOS_ENABLED=false
AUTH_OAB_LOOKUP=off
ENV
echo ".env criado em $(pwd)/.env (permissão 600). Guarde uma cópia em local seguro, fora da VM."
