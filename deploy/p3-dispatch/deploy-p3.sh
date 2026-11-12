#!/bin/bash
# Phase 3 (bookings + allotment board) deploy on Box B 13.234.122.151.
# Uses only files already on the box: /tmp/p3-api.tgz, /tmp/p3-admin.tgz (uploaded 27 Oct 2026).
# Backs up first; undo with rollback-p3.sh.
set -e
TS=$(date -u +%Y%m%d-%H%M%S)
B=/home/ubuntu/backups/p3-dispatch-$TS; mkdir -p $B
R=/home/ubuntu/pulpit-newbox-final/backend/api
cd $R
tar czf $B/api-files.tgz src/routes/admin.js src/routes/corporate.js src/modules.js src/models/corporate_trips.js package.json src/test-route-guard.js
sudo mysqldump --single-transaction --no-tablespaces --set-gtid-purged=OFF fleet_ops corporate_trips > $B/corporate_trips.sql
sudo tar czf $B/admin-www.tgz -C /var/www admin
echo "$B" > /home/ubuntu/backups/LATEST_P3
cd /home/ubuntu/ops && node smoke-hosts.js > smoke-pre-p3.tsv 2>&1 || true
cd $R
tar xzf /tmp/p3-api.tgz -C $R
for f in src/services/dispatch.js src/routes/dispatch.js src/routes/admin.js src/routes/corporate.js; do
  node -e "require('./$f')" >/dev/null 2>&1 && echo "loads $f" || { echo "LOAD FAIL $f: restoring"; tar xzf $B/api-files.tgz -C $R; rm -f src/services/dispatch.js src/routes/dispatch.js; exit 1; }
done
node src/migrate-dispatch.js           # adds corporate_trips.vehicle_id/assigned_at/assigned_by + 3 indexes
npm run -s test:guard 2>&1 | tail -1
pm2 restart pulpit-api --update-env
sleep 4
curl -s http://127.0.0.1:5055/health; echo
sudo rm -rf /tmp/p3-admin && sudo mkdir -p /tmp/p3-admin && sudo tar xzf /tmp/p3-admin.tgz -C /tmp/p3-admin
sudo cp -r /tmp/p3-admin/. /var/www/admin/ && sudo chown -R www-data:www-data /var/www/admin
grep -o "index-[A-Za-z0-9_-]*\.js" /var/www/admin/index.html
cd /home/ubuntu/ops && node smoke-hosts.js > smoke-post-p3.tsv 2>&1 || true
echo "DONE: Phase 3 live. Backup $B"
