#!/bin/bash
# ZeniaFleets production deploy, run by GitHub Actions on Box B (13.234.122.151)
# through the self-hosted runner (see .github/workflows/deploy-prod.yml).
#
# Order: (first deploy only) drift check -> build console + portal -> backup
# (code, .env, web roots, database) -> env checks -> sync API -> every route file
# must load -> listed migrations -> route guard -> restart -> health check ->
# install console + portal. Any failure after the API swap rolls the API back
# automatically. Manual undo of the last deploy: bash deploy/prod-rollback.sh
set -euo pipefail

WS="${GITHUB_WORKSPACE:-$(cd "$(dirname "$0")/.." && pwd)}"
APP=/home/ubuntu/pulpit-newbox-final/backend/api
ENV="$APP/.env"
MARK=/home/ubuntu/.zeniafleets-deployed
BKROOT=/home/ubuntu/backups
TS=$(date -u +%Y%m%d-%H%M%S)
B="$BKROOT/zf-deploy-$TS"
SHA="${GITHUB_SHA:-$(git -C "$WS" rev-parse HEAD 2>/dev/null || echo unknown)}"
export PATH="$PATH:/usr/local/bin:/usr/bin:$HOME/.npm-global/bin"
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
command -v pm2 >/dev/null || PATH="$PATH:$(npm prefix -g 2>/dev/null)/bin"

log() { printf '\n==> %s\n' "$*"; }

# ---------------------------------------------------------------- 0. drift
if [ ! -f "$MARK" ]; then
  log "First deploy from GitHub: checking the box runs the code this repo was built from"
  MAN="$WS/deploy/qa-fixes-2026-11/baseline-sha256.txt"
  cd "$APP"
  DRIFT=$(sha256sum -c "$MAN" 2>/dev/null | grep -v ': OK$' || true)
  EXTRA=$(find src -type f -name "*.js" | LC_ALL=C sort | while read -r f; do grep -q "  $f$" "$MAN" || echo "only on box: $f"; done)
  if [ -n "$DRIFT$EXTRA" ]; then
    echo "$DRIFT"; echo "$EXTRA"
    if [ "${ZF_FORCE_FIRST_DEPLOY:-0}" != "1" ]; then
      echo "::error::The box has code this repo does not know about (listed above). Copy those files into the repo and push, or re-run the deploy manually with force_first_deploy (they are backed up first)."
      exit 1
    fi
    echo "force_first_deploy set: continuing; the files above are in the backup."
  else
    echo "   box matches the baseline"
  fi
fi

# ---------------------------------------------------------------- 1. build UIs
log "Building console and portal"
export NODE_OPTIONS="--max-old-space-size=1536"
( cd "$WS/admin" && npm ci --no-audit --no-fund && npm run build )
( cd "$WS/portal" && npm ci --no-audit --no-fund && npm run build )
unset NODE_OPTIONS
PORTAL_WWW=$(sudo nginx -T 2>/dev/null | awk '/server_name[^;]*client\.zeniafleets\.com/{f=1} f&&/^[[:space:]]*root /{gsub(/;/,"",$2); print $2; exit}')
echo "   portal web root: ${PORTAL_WWW:-not found, portal step skipped}"

# ---------------------------------------------------------------- 2. backup
log "Backup to $B"
mkdir -p "$B"
cd "$APP"
tar czf "$B/api-src.tgz" src package.json $( [ -f package-lock.json ] && echo package-lock.json )
cp "$ENV" "$B/env.bak"
sudo tar czf "$B/admin-www.tgz" -C /var/www admin
[ -n "${PORTAL_WWW:-}" ] && sudo tar czf "$B/portal-www.tgz" -C "$(dirname "$PORTAL_WWW")" "$(basename "$PORTAL_WWW")"
sudo mysqldump --single-transaction --no-tablespaces --set-gtid-purged=OFF fleet_ops | gzip > "$B/fleet_ops.sql.gz"
echo "$B" > "$BKROOT/LATEST_ZF_DEPLOY"
# keep the 8 newest deploy backups
ls -1dt "$BKROOT"/zf-deploy-* 2>/dev/null | tail -n +9 | xargs -r rm -rf

rollback() {
  echo "::error::$1: rolling the API back to $B"
  cd "$APP"
  rm -rf src && tar xzf "$B/api-src.tgz" -C "$APP"
  cp "$B/env.bak" "$ENV" && chmod 600 "$ENV"
  if [ "${PKG_CHANGED:-0}" = 1 ]; then npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 || true; fi
  pm2 restart pulpit-api --update-env || true
  sleep 5; curl -s http://127.0.0.1:5055/health || true
  exit 1
}

# ---------------------------------------------------------------- 3. env checks
log "Environment checks"
if grep -qE '^RAZORPAY_ALLOW_MOCK=1' "$ENV"; then
  echo "::error::RAZORPAY_ALLOW_MOCK=1 is set on production. Remove it from $ENV first."; exit 1
fi
add_env() { grep -qE "^$1=" "$ENV" || { echo "$1=$2" >> "$ENV"; echo "   added $1"; }; }
JWT=$(grep -E '^JWT_SECRET=' "$ENV" | head -1 | cut -d= -f2-)
[ -n "$JWT" ] && add_env NOTIFY_SECRET_KEY "$JWT"
add_env SLIP_BASE_URL "https://admin.pulpitcabs.com"
add_env NOTIF_MANUAL_APPROVAL "1"
chmod 600 "$ENV"

# ---------------------------------------------------------------- 4. API swap
log "Syncing API source ($SHA)"
PKG_CHANGED=0
cmp -s "$WS/api/package.json" "$APP/package.json" || PKG_CHANGED=1
[ -f "$WS/api/package-lock.json" ] && { cmp -s "$WS/api/package-lock.json" "$APP/package-lock.json" 2>/dev/null || PKG_CHANGED=1; }
[ -d "$APP/node_modules" ] || PKG_CHANGED=1
rsync -a --delete "$WS/api/src/" "$APP/src/"
cp "$WS/api/package.json" "$APP/package.json"
[ -f "$WS/api/package-lock.json" ] && cp "$WS/api/package-lock.json" "$APP/package-lock.json"
if [ "$PKG_CHANGED" = 1 ]; then
  if [ -f package-lock.json ]; then npm ci --omit=dev --no-audit --no-fund || rollback "npm ci failed"; else npm install --omit=dev --no-audit --no-fund || rollback "npm install failed"; fi
fi
for f in src/routes/*.js src/services/notify/index.js src/lib/*.js; do
  node -e "require('./$f')" >/dev/null 2>&1 || rollback "$f does not load"
done
echo "   every route file loads"

log "Migrations (deploy/prod-migrations.txt)"
while IFS= read -r m; do
  case "$m" in ''|\#*) continue;; esac
  echo "   node $m"; node "$m" || rollback "migration $m failed"
done < "$WS/deploy/prod-migrations.txt"
npm run -s test:guard | tail -1 || rollback "route guard failed"

log "Restart"
pm2 restart pulpit-api --update-env
ok=0
for i in $(seq 1 20); do sleep 2; curl -sf http://127.0.0.1:5055/health >/dev/null && { ok=1; break; }; done
[ "$ok" = 1 ] || { pm2 logs pulpit-api --lines 40 --nostream || true; rollback "health check failed"; }
curl -s http://127.0.0.1:5055/health; echo

# ---------------------------------------------------------------- 5. UIs
log "Installing console and portal"
sudo cp -r "$WS/admin/dist/." /var/www/admin/ && sudo chown -R www-data:www-data /var/www/admin
grep -o "index-[A-Za-z0-9_-]*\.js" /var/www/admin/index.html | head -1
if [ -n "${PORTAL_WWW:-}" ]; then
  sudo cp -r "$WS/portal/dist/." "$PORTAL_WWW/" && sudo chown -R www-data:www-data "$PORTAL_WWW"
fi

echo "$SHA $TS" > "$MARK"
( cd /home/ubuntu/ops 2>/dev/null && node smoke-hosts.js > "$B/smoke-post.tsv" 2>&1 && echo "   smoke results saved" ) || true
log "DONE: $SHA is live. Backup: $B"
