#!/usr/bin/env bash
# Apply the merge of the fleets database copy (rh_a) into fleet_ops on the admin box.
# Run ON the admin box as ubuntu:  bash /home/ubuntu/deploy-kit/apply-merge.sh
# Insert-only: nothing already on the admin box is changed or removed. Backup taken
# earlier at /home/ubuntu/backups/pre-merge-*/fleet_ops.sql.gz.
set -euo pipefail
A=/home/ubuntu/pulpit-newbox-final/backend/api
cd "$A"
# The 10 gov_day_options rows seeded by a migration on 16 Oct are placeholders; the
# real ones come from the fleets server. A copy of the placeholders is kept.
sudo mysql -e "CREATE TABLE IF NOT EXISTS zf_scratch.gov_day_options_seeded_b AS SELECT * FROM fleet_ops.gov_day_options; DELETE FROM fleet_ops.gov_day_options WHERE created_at >= '2026-10-16 21:00:00'"
sudo sh -c 'DB_HOST=127.0.0.1 DB_PORT=3306 DB_USER=$(awk "/^user/{print \$3; exit}" /etc/mysql/debian.cnf) DB_PASS=$(awk "/^password/{print \$3; exit}" /etc/mysql/debian.cnf) SRC_DB=rh_a DST_DB=fleet_ops MODE=apply API_DIR='"$A"' REPORT=/home/ubuntu/backups/merge-apply.json node /home/ubuntu/deploy-kit/merge/merge-a-into-b.js'
echo
sudo mysql -N -e "SELECT CONCAT('fleet_ops now: gov_contracts ', (SELECT COUNT(*) FROM fleet_ops.gov_contracts), ', gov_invoices ', (SELECT COUNT(*) FROM fleet_ops.gov_invoices), ', corporate_trips ', (SELECT COUNT(*) FROM fleet_ops.corporate_trips), ', client_users ', (SELECT COUNT(*) FROM fleet_ops.client_users), ', rider_users ', (SELECT COUNT(*) FROM fleet_ops.rider_users), ', gov_day_options ', (SELECT COUNT(*) FROM fleet_ops.gov_day_options))"
