#!/bin/bash
# Phase 2 (invoices + payments) deploy on Box B 13.234.122.151.
# Prereqs already done 27 Oct 2026: backup at $(cat ~/backups/LATEST_P2),
# /tmp/p2-api.tgz and /tmp/p2-admin.tgz uploaded, smoke-pre-p2.tsv + gov-before-p2 taken.
# Run on the box:  bash deploy-p2.sh
set -e
R=/home/ubuntu/pulpit-newbox-final/backend/api
cd $R
tar xzf /tmp/p2-api.tgz -C $R
for f in src/routes/invoices.js src/services/invoice-engine.js src/routes/gov.js src/routes/corporate.js src/services/invoice-doc.js; do
  node -e "require('./$f')" >/dev/null 2>&1 && echo "loads $f" || { echo "LOAD FAIL $f: run rollback-p2.sh"; exit 1; }
done
node src/migrate-invoice-workspace.js          # additive columns + indexes only
npm run -s test:guard 2>&1 | tail -6
pm2 restart pulpit-api --update-env
sleep 4
curl -s -H "Host: api.pulpitcabs.com" http://127.0.0.1:5055/health; echo
sudo mkdir -p /tmp/p2-admin && sudo tar xzf /tmp/p2-admin.tgz -C /tmp/p2-admin
sudo cp -r /tmp/p2-admin/. /var/www/admin/ && sudo chown -R www-data:www-data /var/www/admin
cd /home/ubuntu/ops
node smoke-hosts.js > smoke-post-p2.tsv 2>&1 || true
node gov-snap.js /home/ubuntu/ops/gov-after-p2 > /dev/null 2>&1 || true
diff smoke-pre-p2.tsv smoke-post-p2.tsv | head -40
echo "DONE. Compare gov-before-p2 vs gov-after-p2: only billed/received/outstanding/collectedPct should move."
