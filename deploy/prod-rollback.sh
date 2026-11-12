#!/bin/bash
# Undo the most recent GitHub deploy on Box B: restores API source, .env,
# console and portal from the backup prod-deploy.sh took. Database columns
# added by migrations are additive and stay. Run on the box:
#   bash /home/ubuntu/actions-runner-zeniafleets/_work/zeniafleets/zeniafleets/deploy/prod-rollback.sh
# then revert the bad commit on main so the next push does not redeploy it.
set -euo pipefail
B=$(cat /home/ubuntu/backups/LATEST_ZF_DEPLOY)
APP=/home/ubuntu/pulpit-newbox-final/backend/api
cd "$APP"
rm -rf src && tar xzf "$B/api-src.tgz" -C "$APP"
cp "$B/env.bak" "$APP/.env" && chmod 600 "$APP/.env"
npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 || true
pm2 restart pulpit-api --update-env
sleep 5; curl -s http://127.0.0.1:5055/health; echo
sudo rm -rf /var/www/admin && sudo tar xzf "$B/admin-www.tgz" -C /var/www
if [ -f "$B/portal-www.tgz" ]; then
  PORTAL_WWW=$(sudo nginx -T 2>/dev/null | awk '/server_name[^;]*client\.zeniafleets\.com/{f=1} f&&/^[[:space:]]*root /{gsub(/;/,"",$2); print $2; exit}')
  [ -n "$PORTAL_WWW" ] && sudo rm -rf "$PORTAL_WWW" && sudo tar xzf "$B/portal-www.tgz" -C "$(dirname "$PORTAL_WWW")"
fi
echo "rolled back to $B"
