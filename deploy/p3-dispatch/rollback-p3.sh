#!/bin/bash
# Undo Phase 3 on Box B: restore the API files and the console from the backup.
# The 3 new corporate_trips columns and the indexes are additive and unused by the old code.
set -e
B=$(cat /home/ubuntu/backups/LATEST_P3)
R=/home/ubuntu/pulpit-newbox-final/backend/api
cd $R
tar xzf $B/api-files.tgz -C $R
rm -f src/services/dispatch.js src/routes/dispatch.js
pm2 restart pulpit-api --update-env
sudo rm -rf /var/www/admin && sudo tar xzf $B/admin-www.tgz -C /var/www
echo "rolled back to $B"
