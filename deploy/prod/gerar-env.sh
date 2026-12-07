#!/usr/bin/env bash
# Gera o .env com segredos aleatórios. Uso: ./gerar-env.sh orionjuridico.duckdns.org [--homologacao]
# Sem --homologacao, todas as funções externas/sensíveis ficam desligadas (padrão seguro).
# Com --homologacao (ambiente de testes, SÓ dados sintéticos), liga as funções para paridade com o desenvolvimento.
# NÃO apague o .env depois: SESSION_SECRET e ADVOCATE_ID_KEYRING protegem sessões e inscrições OAB já cadastradas.
set -euo pipefail
cd "$(dirname "$0")"
[ -n "${1:-}" ] || { echo "Uso: ./gerar-env.sh <dominio>   (ex.: orionjuridico.duckdns.org)" >&2; exit 1; }
HOMOLOG=false
[ "${2:-}" = "--homologacao" ] && HOMOLOG=true
if $HOMOLOG; then F=true; OAB=djen; else F=false; OAB=off; fi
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

# Funções externas / LGPD. Padrão: desligadas. Com --homologacao: ligadas (usar SOMENTE dados sintéticos).
PRAZOS_ENABLED=$F
AUTH_OAB_LOOKUP=$OAB
LEGAL_LAB_ENABLED=$F
PRAZOS_LINKS_ENABLED=$F
PRAZOS_AUTOMATION_ENABLED=$F
PROCESS_MONITORING_ENABLED=$F
MONITOR_DJEN_INTERVAL_MIN=15
MONITOR_DATAJUD_INTERVAL_MIN=360

# Chaves de provedores externos (preencha; nunca versionar). Vazias = a função fica indisponível.
DATAJUD_API_KEY=

# Análise processual com IA (Gemini).
AI_ANALYSIS_ENABLED=$F
GEMINI_API_KEY=
# Exceção D-044: envia à IA processo com sigilo NÃO verificado. Em homologação, só com dados sintéticos; nunca em produção real.
AI_ANALYSIS_ALLOW_UNVERIFIED_SIGILO=$F
# Demais integrações opcionais (coleta, revisão humana, ajustes finos) podem ir em integracoes.env (ver RUNBOOK.md, 3.1).
ENV
$HOMOLOG && echo "Perfil HOMOLOGAÇÃO: funções ligadas. Preencha DATAJUD_API_KEY e GEMINI_API_KEY no .env e use apenas dados sintéticos."
echo ".env criado em $(pwd)/.env (permissão 600). Guarde uma cópia em local seguro, fora da VM."
