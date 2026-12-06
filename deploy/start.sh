#!/usr/bin/env bash
# Sobe um PostgreSQL descartável dentro do contêiner e entrega o controle a deploy/start.ts.
set -euo pipefail

if [ "${#DEMO_PASSWORD}" -lt 12 ]; then
  echo "DEMO_PASSWORD obrigatória (mínimo 12 caracteres)." >&2
  exit 1
fi

PGDATA=/tmp/orion-pgdata
ORION_OWNER_PW="$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')"
pwfile="$(mktemp)"
printf '%s\n' "$ORION_OWNER_PW" > "$pwfile"
chown postgres "$pwfile"

rm -rf "$PGDATA"
install -d -o postgres -g postgres -m 700 "$PGDATA"
gosu postgres initdb -D "$PGDATA" --username=juridico --pwfile="$pwfile" --auth-host=scram-sha-256 --auth-local=trust -E UTF8 > /dev/null
rm -f "$pwfile"
gosu postgres pg_ctl -D "$PGDATA" -w -l /tmp/orion-postgres.log \
  -o "-c listen_addresses=127.0.0.1 -c shared_buffers=24MB -c max_connections=30 -c unix_socket_directories=/tmp" start > /dev/null
gosu postgres createdb -h /tmp -U juridico juridico_ia

export ORION_OWNER_PW
exec gosu orion node --import tsx /app/deploy/start.ts
