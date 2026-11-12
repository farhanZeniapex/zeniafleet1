#!/bin/bash
# QA-2026-11 launch fixes: deploy on Box B 13.234.122.151 (api.pulpitcabs.com,
# admin.pulpitcabs.com, fleets/client/control.zeniafleets.com).
#
# Upload first (from the Mac, repo root):
#   scp -i <pem> deploy/qa-fixes-2026-11/{qa-api.tgz,qa-admin.tgz,qa-portal.tgz,baseline-sha256.txt,*.sh,*.conf} ubuntu@13.234.122.151:/tmp/qa-fixes/
# Then on the box:
#   bash /tmp/qa-fixes/deploy-qa-fixes.sh
#
# What it does: backs up the API source, .env, console and portal web roots and
# the database; checks the environment; unpacks the new API; refuses to go on if
# any route file fails to load; runs the additive migrations and the route
# guard; restarts; health-checks; installs the console and portal builds.
# Data repairs are NOT applied here: run run-repairs.sh (dry run) next.
# Undo: bash /tmp/qa-fixes/rollback-qa-fixes.sh
set -euo pipefail

K=/tmp/qa-fixes
R=/home/ubuntu/pulpit-newbox-final/backend/api
ENV=$R/.env
TS=$(date -u +%Y%m%d-%H%M%S)
B=/home/ubuntu/backups/qa-fixes-$TS
mkdir -p "$B"
echo "$B" > /home/ubuntu/backups/LATEST_QA_FIXES

for f in qa-api.tgz qa-admin.tgz qa-portal.tgz; do [ -s "$K/$f" ] || { echo "missing $K/$f: upload first"; exit 1; }; done

# Portal web root: read it from nginx so the script does not guess.
PORTAL_WWW=$(sudo nginx -T 2>/dev/null | awk '/server_name[^;]*client\.zeniafleets\.com/{f=1} f&&/^\s*root /{gsub(/;/,"",$2); print $2; exit}')
echo "portal web root: ${PORTAL_WWW:-not found (portal step will be skipped)}"

echo "== 0. drift check: is the box running the same code this release was built from?"
# baseline-sha256.txt = every src/*.js as it was on Drive E before the fixes.
# A file that differs here was changed on the box (or elsewhere) and would be
# overwritten by this release. Stop and review unless FORCE=1.
cd "$R"
DRIFT=$(sha256sum -c "$K/baseline-sha256.txt" 2>/dev/null | grep -v ': OK$' || true)
EXTRA=$(cd "$R" && find src -type f -name "*.js" | LC_ALL=C sort | while read f; do grep -q "  $f$" "$K/baseline-sha256.txt" || echo "only on box: $f"; done)
if [ -n "$DRIFT$EXTRA" ]; then
  echo "$DRIFT"; echo "$EXTRA"
  if [ "${FORCE:-0}" != "1" ]; then echo "STOP: the box has code this release does not know about. Copy those files back to Drive E and rebuild, or rerun with FORCE=1."; exit 1; fi
  echo "FORCE=1: continuing; the files above are in the backup."
else
  echo "   box matches the baseline"
fi

echo "== 1. backup to $B"
cd "$R"
tar czf "$B/api-src.tgz" src package.json $( [ -f package-lock.json ] && echo package-lock.json )
cp "$ENV" "$B/env.bak"
sudo tar czf "$B/admin-www.tgz" -C /var/www admin
[ -n "${PORTAL_WWW:-}" ] && sudo tar czf "$B/portal-www.tgz" -C "$(dirname "$PORTAL_WWW")" "$(basename "$PORTAL_WWW")"
sudo mysqldump --single-transaction --no-tablespaces --set-gtid-purged=OFF fleet_ops | gzip > "$B/fleet_ops.sql.gz"
ls -la "$B"
( cd /home/ubuntu/ops 2>/dev/null && node smoke-hosts.js > "$B/smoke-pre.tsv" 2>&1 ) || true

echo "== 2. environment checks"
if grep -qE '^RAZORPAY_ALLOW_MOCK=1' "$ENV"; then
  echo "STOP: RAZORPAY_ALLOW_MOCK=1 is set in $ENV. Production must not allow mock checkout. Remove it and rerun."; exit 1
fi
add_env() { grep -qE "^$1=" "$ENV" || { echo "$1=$2" >> "$ENV"; echo "   added $1"; }; }
JWT=$(grep -E '^JWT_SECRET=' "$ENV" | head -1 | cut -d= -f2-)
[ -n "$JWT" ] && add_env NOTIFY_SECRET_KEY "$JWT"                 # keeps stored provider keys readable after a JWT rotation
add_env SLIP_BASE_URL "https://admin.pulpitcabs.com"               # slip.pulpitcabs.com does not resolve
add_env NOTIF_MANUAL_APPROVAL "1"                                  # keep today's hold-for-release behaviour; owner switches it off in Settings
chmod 600 "$ENV"

echo "== 3. unpack API"
tar xzf "$K/qa-api.tgz" -C "$R"
fail=0
for f in src/index.js src/routes/*.js src/services/notify/index.js src/lib/async-errors.js src/lib/audit-routes.js; do
  [ "$f" = src/index.js ] && continue
  node -e "require('./$f')" >/dev/null 2>&1 || { echo "LOAD FAIL $f"; fail=1; }
done
if [ $fail = 1 ]; then
  echo "Restoring previous API source"; rm -rf src && tar xzf "$B/api-src.tgz" -C "$R"; cp "$B/env.bak" "$ENV"; exit 1
fi
echo "   all route files load"
npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 || true

echo "== 4. additive migrations + route guard"
node src/services/corp-schema.js
node src/migrate-etms.js 2>&1 | tail -2 || true
node src/migrate-auth.js 2>&1 | tail -2 || true
npm run -s test:guard 2>&1 | tail -1

echo "== 5. restart"
pm2 restart pulpit-api --update-env
sleep 6
curl -sf http://127.0.0.1:5055/health && echo || { echo "HEALTH FAILED: run rollback-qa-fixes.sh"; pm2 logs pulpit-api --lines 40 --nostream; exit 1; }
curl -s -o /dev/null -w "   bad-date probe (expect 400 or 401): %{http_code}\n" -X POST http://127.0.0.1:5055/admin/v1/core/drivers -H 'Content-Type: application/json' -d '{"dl_expiry":"soon"}'

echo "== 6. console + portal"
sudo rm -rf /tmp/qa-admin && sudo mkdir -p /tmp/qa-admin && sudo tar xzf "$K/qa-admin.tgz" -C /tmp/qa-admin
sudo cp -r /tmp/qa-admin/. /var/www/admin/ && sudo chown -R www-data:www-data /var/www/admin
grep -o "index-[A-Za-z0-9_-]*\.js" /var/www/admin/index.html
if [ -n "${PORTAL_WWW:-}" ]; then
  sudo rm -rf /tmp/qa-portal && sudo mkdir -p /tmp/qa-portal && sudo tar xzf "$K/qa-portal.tgz" -C /tmp/qa-portal
  sudo cp -r /tmp/qa-portal/. "$PORTAL_WWW/" && sudo chown -R www-data:www-data "$PORTAL_WWW"
fi

( cd /home/ubuntu/ops 2>/dev/null && node smoke-hosts.js > "$B/smoke-post.tsv" 2>&1 && diff "$B/smoke-pre.tsv" "$B/smoke-post.tsv" | head -40 ) || true
echo
echo "DONE. Backup: $B"
echo "Next: bash $K/run-repairs.sh   (dry run of every data repair; nothing is written)"
