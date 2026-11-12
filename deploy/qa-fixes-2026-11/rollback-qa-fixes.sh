#!/bin/bash
# Undo the QA-2026-11 deploy on Box B: restore API source, .env, console and portal.
# New database columns and tables are additive and ignored by the old code, so
# they stay. If data repairs were applied and must be undone too, restore
# $B/fleet_ops-before-repairs.sql.gz by hand (see the README).
set -euo pipefail
B=$(cat /home/ubuntu/backups/LATEST_QA_FIXES)
R=/home/ubuntu/pulpit-newbox-final/backend/api
cd "$R"
rm -rf src && tar xzf "$B/api-src.tgz" -C "$R"
cp "$B/env.bak" "$R/.env" && chmod 600 "$R/.env"
pm2 restart pulpit-api --update-env
sleep 5
curl -s http://127.0.0.1:5055/health; echo
sudo rm -rf /var/www/admin && sudo tar xzf "$B/admin-www.tgz" -C /var/www
if [ -f "$B/portal-www.tgz" ]; then
  PORTAL_WWW=$(sudo nginx -T 2>/dev/null | awk '/server_name[^;]*client\.zeniafleets\.com/{f=1} f&&/^\s*root /{gsub(/;/,"",$2); print $2; exit}')
  [ -n "$PORTAL_WWW" ] && sudo rm -rf "$PORTAL_WWW" && sudo tar xzf "$B/portal-www.tgz" -C "$(dirname "$PORTAL_WWW")"
fi
echo "rolled back to $B"
