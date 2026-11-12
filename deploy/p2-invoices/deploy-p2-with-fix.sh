#!/bin/bash
# Phase 2 (invoices + payments) WITH the outstanding fix (P2b) in one step.
# Uses only files already on the box: /tmp/p2-api.tgz, /tmp/p2-admin.tgz, /tmp/p2b-gov.js.
# Backup from 27 Oct still valid: $(cat ~/backups/LATEST_P2). Undo with rollback-p2.sh.
set -e
R=/home/ubuntu/pulpit-newbox-final/backend/api
cd $R
tar xzf /tmp/p2-api.tgz -C $R
cp /tmp/p2b-gov.js $R/src/routes/gov.js
for f in src/routes/invoices.js src/services/invoice-engine.js src/routes/gov.js src/routes/corporate.js src/services/invoice-doc.js; do
  node -e "require('./$f')" >/dev/null 2>&1 && echo "loads $f" || { echo "LOAD FAIL $f: run rollback-p2.sh"; exit 1; }
done
node src/migrate-invoice-workspace.js          # columns already there: prints starting/done only
npm run -s test:guard 2>&1 | tail -1
pm2 restart pulpit-api --update-env
sleep 4
curl -s http://127.0.0.1:5055/health; echo
sudo rm -rf /tmp/p2-admin && sudo mkdir -p /tmp/p2-admin && sudo tar xzf /tmp/p2-admin.tgz -C /tmp/p2-admin
sudo cp -r /tmp/p2-admin/. /var/www/admin/ && sudo chown -R www-data:www-data /var/www/admin
grep -o "index-[A-Za-z0-9_-]*\.js" /var/www/admin/index.html
echo "DONE: Phase 2 + outstanding fix live."
