#!/bin/bash
# Undo Phase 2 on Box B: restore the API files and the console from the backup.
# The new columns are additive and unused by the old code, so they can stay.
set -e
B=$(cat /home/ubuntu/backups/LATEST_P2)
R=/home/ubuntu/pulpit-newbox-final/backend/api
cd $R
tar xzf $B/api-files.tgz -C $R
rm -f src/routes/invoices.js src/services/invoice-engine.js
pm2 restart pulpit-api --update-env
sudo rm -rf /var/www/admin && sudo tar xzf $B/admin-www.tgz -C /var/www
echo "rolled back to $B"
