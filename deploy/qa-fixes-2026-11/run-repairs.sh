#!/bin/bash
# QA-2026-11 data repairs on Box B.
#   bash run-repairs.sh            dry run of every repair (writes nothing), output saved
#   bash run-repairs.sh --apply    applies them in order (after the owner and accountant read the dry run)
# Each script is idempotent; a second --apply changes nothing.
set -euo pipefail
R=/home/ubuntu/pulpit-newbox-final/backend/api
B=$(cat /home/ubuntu/backups/LATEST_QA_FIXES)
MODE=${1:-}
cd "$R"
if [ "$MODE" = "--apply" ]; then
  sudo mysqldump --single-transaction --no-tablespaces --set-gtid-purged=OFF fleet_ops | gzip > "$B/fleet_ops-before-repairs.sql.gz"
  echo "database saved to $B/fleet_ops-before-repairs.sql.gz"
fi
run() {
  local name=$1; shift
  echo; echo "################ $name $MODE"
  node "src/repair/$name.js" $MODE "$@" 2>&1 | tee "$B/repair-$name${MODE:+-applied}.txt"
}
run qa-2026-11-gov                  # aborts by itself if gross, received or payout totals would move
run qa-2026-11-corporate
run qa-2026-11-retail
run qa-2026-11-etms-rental
run qa-2026-11-notify --preserve-manual-gate --purge-orphans
run qa-2026-11-core
echo
echo "Outputs saved in $B. The demo tenant is separate: see deploy/runbooks/demo-tenant.md."
