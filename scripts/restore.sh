#!/bin/sh
# Restaura un respaldo de ChessHub en una base de comprobación y compara los conteos con el origen.
#
# Uso:
#   restore.sh <archivo.dump> [base-de-destino]
#
# La base de destino es chesshub_restore_check por omisión; se elimina y se vuelve a crear, así que nunca
# debe ser la base de trabajo (el script lo rechaza). La conexión sale de PGHOST, PGUSER, PGPASSWORD y PGDATABASE
# (esta última es la base de origen con la que se comparan los conteos); el script nunca las imprime.

set -eu

FILE="${1:-}"
TARGET="${2:-chesshub_restore_check}"
SOURCE="${PGDATABASE:-}"

log() {
  printf '%s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"
}

if [ -z "$FILE" ] || [ ! -f "$FILE" ]; then
  log "Uso: restore.sh <archivo.dump> [base-de-destino]"
  exit 2
fi

case "$TARGET" in
  '' | *[!A-Za-z0-9_]*)
    log "ERROR: el nombre de la base de destino solo admite letras, números y guion bajo"
    exit 2
    ;;
esac

if [ -z "$SOURCE" ]; then
  log "ERROR: falta PGDATABASE (la base de origen con la que se comparan los conteos)"
  exit 2
fi

if [ "$TARGET" = "$SOURCE" ]; then
  log "ERROR: la base de destino no puede ser la base de trabajo ($SOURCE)"
  exit 2
fi

log "Recreando la base de destino «$TARGET»"
psql --no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname postgres \
  --command "DROP DATABASE IF EXISTS \"$TARGET\" WITH (FORCE)" \
  --command "CREATE DATABASE \"$TARGET\""

log "Restaurando $FILE"
pg_restore --no-owner --dbname "$TARGET" "$FILE"

count() {
  psql --no-psqlrc --tuples-only --no-align --dbname "$1" --command "SELECT count(*) FROM $2"
}

log "Conteos de origen («$SOURCE») y destino («$TARGET»)"
printf '%-16s %10s %10s  %s\n' "tabla" "origen" "destino" "resultado"
differences=0
for table in users roles user_roles sessions tournaments players registrations games audit_logs; do
  from="$(count "$SOURCE" "$table")"
  to="$(count "$TARGET" "$table")"
  if [ "$from" = "$to" ]; then
    result="COINCIDE"
  else
    result="DIFIERE"
    differences=$((differences + 1))
  fi
  printf '%-16s %10s %10s  %s\n' "$table" "$from" "$to" "$result"
done

if [ "$differences" -gt 0 ]; then
  log "ERROR: $differences tabla(s) difieren"
  exit 1
fi
log "La restauración coincide con el origen"
