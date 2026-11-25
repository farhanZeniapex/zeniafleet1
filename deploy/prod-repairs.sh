#!/bin/bash
# QA-2026-11 data repairs on production, run from the "Data repairs" workflow.
#   bash deploy/prod-repairs.sh dry-run   prints what each repair would change, writes nothing
#   bash deploy/prod-repairs.sh apply     saves a database dump, then applies them in order
# Uses the deployed copy of the scripts (deploy first), so they run with the
# server's .env and node_modules. Every repair is idempotent.
set -euo pipefail
APP=/home/ubuntu/pulpit-newbox-final/backend/api
BKROOT=/home/ubuntu/backups
MODE=${1:-dry-run}
TS=$(date -u +%Y%m%d-%H%M%S)
OUT="$BKROOT/zf-repairs-$TS-$MODE"
mkdir -p "$OUT"
FLAG=""
if [ "$MODE" = "apply" ]; then
  FLAG="--apply"
  sudo mysqldump --single-transaction --no-tablespaces --set-gtid-purged=OFF fleet_ops | gzip > "$OUT/fleet_ops-before-repairs.sql.gz"
  echo "database saved to $OUT/fleet_ops-before-repairs.sql.gz"
elif [ "$MODE" != "dry-run" ]; then
  echo "mode must be dry-run or apply"; exit 1
fi
cd "$APP"
run() {
  local name=$1; shift
  echo; echo "################ $name ($MODE)"
  node "src/repair/$name.js" $FLAG "$@" 2>&1 | tee "$OUT/$name.txt"
}
run qa-2026-11-gov
run qa-2026-11-corporate
run qa-2026-11-retail
run qa-2026-11-etms-rental
run qa-2026-11-notify --preserve-manual-gate --purge-orphans
run qa-2026-11-core
run qa-2026-11-gov-dedupe
# Money imported twice from the old workbook's second tab. Always shown as a dry run;
# removed only when the owner ticks "second tab" on an apply run.
if [ "${2:-no}" = "yes" ] && [ "$MODE" = "apply" ]; then run qa-2026-11-gov-second-tab; else FLAG="" run qa-2026-11-gov-second-tab; fi
echo; echo "Saved on the box in $OUT"
