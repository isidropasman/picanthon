#!/usr/bin/env bash
# Crea (o recrea) un Postgres local descartable con las migraciones aplicadas.
# Uso: scripts/prepare-test-db.sh [nombre_db]
set -euo pipefail
DB="${1:-picanthon_test}"
dropdb --if-exists "$DB"
createdb "$DB"
for f in src/db/migrations/*.sql; do
  sed 's/--> statement-breakpoint//g' "$f" | psql -q -v ON_ERROR_STOP=1 -d "$DB" >/dev/null
done
echo "postgres://localhost:5432/$DB"
