#!/bin/sh
# Respaldo de la base de datos de ChessHub con pg_dump (formato personalizado).
#
# Uso:
#   backup.sh          una sola corrida
#   backup.sh loop     una corrida al iniciar y otra cada BACKUP_INTERVAL_HOURS
#
# La conexión sale de las variables estándar de PostgreSQL (PGHOST, PGUSER, PGPASSWORD, PGDATABASE);
# el script nunca las imprime. Otras variables:
#   BACKUP_DIR              carpeta de destino (por omisión /backups)
#   BACKUP_INTERVAL_HOURS   horas entre corridas en modo loop (por omisión 24)
#   BACKUP_RETENTION_DAYS   días que se conserva cada respaldo (por omisión 7)
#

set -eu

BACKUP_DIR="${BACKUP_DIR:-/backups}"
BACKUP_INTERVAL_HOURS="${BACKUP_INTERVAL_HOURS:-24}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-7}"

log() {
  printf '%s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"
}

require_number() {
  case "$2" in
    '' | *[!0-9]*)
      log "ERROR: $1 debe ser un número entero y vale «$2»"
      exit 2
      ;;
  esac
}

require_number BACKUP_INTERVAL_HOURS "$BACKUP_INTERVAL_HOURS"
require_number BACKUP_RETENTION_DAYS "$BACKUP_RETENTION_DAYS"
if [ "$BACKUP_INTERVAL_HOURS" -lt 1 ]; then
  log "ERROR: BACKUP_INTERVAL_HOURS debe ser al menos 1"
  exit 2
fi

apply_retention() {
  # Respaldos más viejos que la retención y restos .tmp de corridas interrumpidas
  find "$BACKUP_DIR" -maxdepth 1 -type f -name 'chesshub_*.dump' -mtime +"$BACKUP_RETENTION_DAYS" -print -exec rm -f {} \; |
    while read -r removed; do
      log "Retención: se eliminó $removed"
    done
  find "$BACKUP_DIR" -maxdepth 1 -type f -name 'chesshub_*.dump.tmp' -mtime +1 -exec rm -f {} \;
}

run_backup() {
  stamp="$(date -u '+%Y%m%d-%H%M%S')"
  final="$BACKUP_DIR/chesshub_${stamp}.dump"
  temporary="${final}.tmp"

  mkdir -p "$BACKUP_DIR"
  log "Inicia el respaldo de la base «${PGDATABASE:-}»"

  if pg_dump --format=custom --file="$temporary"; then
    mv "$temporary" "$final"
    size="$(wc -c <"$final" | tr -d ' ')"
    log "Respaldo creado: $final ($size bytes)"
    apply_retention
    return 0
  fi

  rm -f "$temporary"
  log "ERROR: el respaldo falló; se conservan los anteriores"
  return 1
}

if [ "${1:-}" = "loop" ]; then
  log "Modo continuo: una corrida cada $BACKUP_INTERVAL_HOURS h, retención de $BACKUP_RETENTION_DAYS días"
  while true; do
    run_backup || true
    sleep $((BACKUP_INTERVAL_HOURS * 3600))
  done
fi

run_backup
