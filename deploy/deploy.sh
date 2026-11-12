#!/usr/bin/env bash
# Ship Zenia Fleets to the EC2 box. Run from the repo root on the dev machine:
#     bash deploy/deploy.sh
#
# The admin UI is built HERE, not on the server: a Vite build peaks well above
# what 1 GB of RAM leaves free once MySQL is running, and an OOM during build
# would take the database down with it.
set -euo pipefail

HOST="${ZENIA_HOST:-13.203.78.125}"
# The key lives on the external drive now (moved off ~/Downloads, 29 Jul 2026).
# ssh refuses a key on the exFAT mount's open permissions, so it is copied to a
# 600 temp file for the run and removed after.
PEM_SRC="${ZENIA_PEM:-/Volumes/Drive E - PULPIT MOBILIY/down/Zenia_Fleets.pem}"
PEM="$(mktemp /tmp/zenia-deploy-key.XXXXXX)"
cp "$PEM_SRC" "$PEM" && chmod 600 "$PEM"
trap 'rm -f "$PEM"' EXIT
SSH_USER="${ZENIA_USER:-ubuntu}"
APP_DIR=/opt/zenia-fleets
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

log() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
SSH="ssh -i $PEM -o StrictHostKeyChecking=accept-new $SSH_USER@$HOST"


# ---------------------------------------------------------------- build
log "Building admin UI locally"
cd "$REPO_ROOT/admin"
npm ci --no-audit --no-fund 2>/dev/null || npm install --no-audit --no-fund
npm run build
[ -d dist ] || { echo "Build produced no dist/"; exit 1; }

log "Building client portal locally"
cd "$REPO_ROOT/portal"
npm ci --no-audit --no-fund 2>/dev/null || npm install --no-audit --no-fund
npm run build
[ -d dist ] || { echo "Portal build produced no dist/"; exit 1; }

log "Building rider portal locally"
cd "$REPO_ROOT/rider"
npm ci --no-audit --no-fund 2>/dev/null || npm install --no-audit --no-fund
npm run build
[ -d dist ] || { echo "Rider portal build produced no dist/"; exit 1; }

# ---------------------------------------------------------------- package
log "Packaging"
cd "$REPO_ROOT"
STAGE="$(mktemp -d)"
mkdir -p "$STAGE/api" "$STAGE/admin" "$STAGE/portal" "$STAGE/rider"
# api source only — never .env, never uploads, never node_modules
rsync -a --exclude node_modules --exclude .env --exclude 'uploads' api/src api/package.json api/package-lock.json "$STAGE/api/" 2>/dev/null \
  || rsync -a --exclude node_modules --exclude .env --exclude 'uploads' api/src api/package.json "$STAGE/api/"
rsync -a admin/dist/ "$STAGE/admin/"
rsync -a portal/dist/ "$STAGE/portal/"
rsync -a rider/dist/ "$STAGE/rider/"
tar -czf "$REPO_ROOT/deploy/zenia-fleets.tar.gz" -C "$STAGE" .
rm -rf "$STAGE"
echo "   $(du -h "$REPO_ROOT/deploy/zenia-fleets.tar.gz" | cut -f1) package"

# ---------------------------------------------------------------- ship
log "Uploading to $HOST"
scp -i "$PEM" -o StrictHostKeyChecking=accept-new "$REPO_ROOT/deploy/zenia-fleets.tar.gz" "$SSH_USER@$HOST:/tmp/"

log "Installing on the server"
$SSH 'sudo bash -s' <<'REMOTE'
set -euo pipefail
APP_DIR=/opt/zenia-fleets
APP_USER=zenia

# unpack over the app dir, preserving .env and uploads/
sudo -u $APP_USER mkdir -p "$APP_DIR/api" "$APP_DIR/admin" "$APP_DIR/portal" "$APP_DIR/rider"
tar -xzf /tmp/zenia-fleets.tar.gz -C "$APP_DIR"
rm -f /tmp/zenia-fleets.tar.gz
chown -R $APP_USER:$APP_USER "$APP_DIR"
# tar + the system user's umask leave dirs 0700; nginx must traverse to the SPA
chmod 755 "$APP_DIR" "$APP_DIR/admin" "$APP_DIR/portal" "$APP_DIR/rider"
find "$APP_DIR/admin" "$APP_DIR/portal" "$APP_DIR/rider" -type d -exec chmod 755 {} \;
find "$APP_DIR/admin" "$APP_DIR/portal" "$APP_DIR/rider" -type f -exec chmod 644 {} \;
chmod 700 "$APP_DIR/api/uploads" 2>/dev/null || true
chmod 600 "$APP_DIR/api/.env" 2>/dev/null || true

cd "$APP_DIR/api"
sudo -u $APP_USER npm ci --omit=dev --no-audit --no-fund 2>/dev/null \
  || sudo -u $APP_USER npm install --omit=dev --no-audit --no-fund

# Schema BEFORE restart. Boot calls sequelize.sync(), which creates tables and
# indexes but never adds a column to an existing one — so shipping a model with
# a new column plus an index over it makes the API die at startup with
# "Key column '<x>' doesn't exist in table". That took the live API down for a
# minute on 23 Jul 2026. Migrations are idempotent, so running them every deploy
# costs a second and removes the ordering trap entirely.
echo "   running migrations"
sudo -u $APP_USER npm run --silent migrate

# ---- 2Factor OTP key (rider mobile OTP login) ------------------------------
# Same key + DLT template the driver app has used in production for years
# (source of truth: driver-backend/utilities/sendSms.js). Idempotent append;
# .env is preserved across deploys and loaded by systemd.
if ! grep -q '^TWOFACTOR_API_KEY=' "$APP_DIR/api/.env" 2>/dev/null; then
  echo 'TWOFACTOR_API_KEY=994ce3a8-83f9-11ec-b9b5-0200cd936042' >> "$APP_DIR/api/.env"
  echo "   env: TWOFACTOR_API_KEY added"
fi

# ---- rider portal URL (RP5) -----------------------------------------------
# Where journey emails send riders ("track everything at …"). The subdomain
# resolves once the rider.pulpitcabs.com A record exists; the link is correct in
# the email body from the first send regardless.
# Set (not just add): a prior deploy may have written a different subdomain, and
# a stale RIDER_PORTAL_URL would put the wrong link in every journey email.
if grep -q '^RIDER_PORTAL_URL=' "$APP_DIR/api/.env" 2>/dev/null; then
  sed -i 's#^RIDER_PORTAL_URL=.*#RIDER_PORTAL_URL=https://rider.pulpitcabs.com#' "$APP_DIR/api/.env"
else
  echo 'RIDER_PORTAL_URL=https://rider.pulpitcabs.com' >> "$APP_DIR/api/.env"
fi
echo "   env: RIDER_PORTAL_URL = https://rider.pulpitcabs.com"

systemctl restart zenia-fleets-api
sleep 2
systemctl is-active --quiet zenia-fleets-api && echo "   API: active" || { journalctl -u zenia-fleets-api -n 30 --no-pager; exit 1; }
# ---- client portal vhost -------------------------------------------------
# Same box, same node process — only a second static bundle and a second
# server_name. HTTP-only until the client.zeniafleets.com A record exists at
# GoDaddy; certbot is a separate, one-time step after that (see deploy/README).
if [ ! -f /etc/nginx/sites-available/zenia-client-portal ]; then
cat > /etc/nginx/sites-available/zenia-client-portal <<'NGINX'
server {
    listen 80;
    # QA-2026-11 P1-18: client-demo.zeniafleets.com is the demo tenant's portal
    server_name client.zeniafleets.com client-demo.zeniafleets.com;

    root /opt/zenia-fleets/portal;
    index index.html;

    # QA-2026-11 SEC5/SEC9
    include /etc/nginx/zenia-security-headers.conf;
    include /etc/nginx/zenia-spa-hygiene.conf;

    location /client/v1 {
        proxy_pass http://127.0.0.1:5055;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        client_max_body_size 16m;
    }

    location / {
        include /etc/nginx/zenia-security-headers.conf;
        add_header Cache-Control "no-cache" always;
        try_files $uri /index.html;
    }
}
NGINX
ln -sf /etc/nginx/sites-available/zenia-client-portal /etc/nginx/sites-enabled/zenia-client-portal
echo "   portal vhost installed (HTTP — run certbot once DNS points here)"
fi

# ---- rider portal vhost (RP5) --------------------------------------------
# The retail rider portal — pulpitcabs.com customers. Same box, same node
# process, a third static bundle behind its own server_name. HTTP-only until
# the rider.pulpitcabs.com A record exists at GoDaddy; certbot is the one-time
# step after that. The rider SPA calls /rider/v1 same-origin, so the proxy is
# on THIS vhost too (not only on the console's).
#
# Written EVERY deploy (not if-absent): the server_name changed once already
# (my → rider), and an if-absent guard would have kept serving the old name.
# The file is fully generated, so overwriting it is always safe — but only the
# HTTP block. Once certbot has added its 443 server + redirect to this file,
# re-stamping the bare HTTP block would wipe the TLS config; so once a cert
# exists we leave the file alone and only fix the server_name in place.
RIDER_VHOST=/etc/nginx/sites-available/pulpit-rider-portal
if [ -f "$RIDER_VHOST" ] && grep -q 'listen 443' "$RIDER_VHOST"; then
  # certbot already managed this file — don't clobber TLS, just correct the name
  sed -i 's/server_name  *my\.pulpitcabs\.com;/server_name rider.pulpitcabs.com;/' "$RIDER_VHOST"
  echo "   rider vhost kept (TLS present) — server_name ensured rider.pulpitcabs.com"
else
cat > "$RIDER_VHOST" <<'NGINX'
server {
    listen 80;
    server_name rider.pulpitcabs.com;

    root /opt/zenia-fleets/rider;
    index index.html;

    # QA-2026-11 SEC5/SEC9
    include /etc/nginx/zenia-security-headers.conf;
    include /etc/nginx/zenia-spa-hygiene.conf;

    location /rider/v1 {
        proxy_pass http://127.0.0.1:5055;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        client_max_body_size 16m;
    }

    location / {
        include /etc/nginx/zenia-security-headers.conf;
        add_header Cache-Control "no-cache" always;
        try_files $uri /index.html;
    }
}
NGINX
ln -sf "$RIDER_VHOST" /etc/nginx/sites-enabled/pulpit-rider-portal
echo "   rider vhost written — server_name rider.pulpitcabs.com (HTTP; run certbot once DNS points here)"
fi

# ---- stale-HTML fix (task #108) -------------------------------------------
# Hashed /assets/ are immutable, but index.html was served with NO cache
# header, so browsers kept yesterday's HTML pointing at yesterday's bundle —
# the "my click did nothing / Add user didn't save" class of bug. no-cache
# forces revalidation of the HTML only; assets stay cached for a year.
# NOTE: an add_header inside a location DROPS every server-level add_header,
# so the console's security headers must be restated alongside it.
if ! grep -q 'Cache-Control "no-cache"' /etc/nginx/sites-available/zenia-fleets; then
  sed -i 's|    location / { try_files $uri $uri/ /index.html; }|    location / {\n        include /etc/nginx/zenia-security-headers.conf;\n        add_header Cache-Control "no-cache" always;\n        try_files $uri $uri/ /index.html;\n    }|' /etc/nginx/sites-available/zenia-fleets
  echo "   nginx: no-cache HTML header added (console)"
fi
if ! grep -q 'Cache-Control "no-cache"' /etc/nginx/sites-available/zenia-client-portal; then
  sed -i 's|        try_files $uri /index.html;|        add_header Cache-Control "no-cache" always;\n        try_files $uri /index.html;|' /etc/nginx/sites-available/zenia-client-portal
  echo "   nginx: no-cache HTML header added (portal)"
fi

# ---- rider portal API path (RP1) ------------------------------------------
# /rider/v1 is a new door on the same API. Idempotent: added once, kept forever.
if ! grep -q 'location /rider/v1/' /etc/nginx/sites-available/zenia-fleets; then
  sed -i 's|    location /admin/v1/ { proxy_pass http://127.0.0.1:5055; include /etc/nginx/zenia-proxy.conf; }|    location /admin/v1/ { proxy_pass http://127.0.0.1:5055; include /etc/nginx/zenia-proxy.conf; }\n    location /rider/v1/ { proxy_pass http://127.0.0.1:5055; include /etc/nginx/zenia-proxy.conf; }|' /etc/nginx/sites-available/zenia-fleets
  echo "   nginx: /rider/v1 proxied (console vhost)"
fi

# ---- SalesIQ bot bridge path ----------------------------------------------
# /salesiq is a new door on the same API for the Zoho SalesIQ chat bot.
# Idempotent: added once, kept forever.
if ! grep -q 'location /salesiq/' /etc/nginx/sites-available/zenia-fleets; then
  sed -i 's|    location /website/  { proxy_pass http://127.0.0.1:5055; include /etc/nginx/zenia-proxy.conf; }|    location /website/  { proxy_pass http://127.0.0.1:5055; include /etc/nginx/zenia-proxy.conf; }\n    location /salesiq/  { proxy_pass http://127.0.0.1:5055; include /etc/nginx/zenia-proxy.conf; }|' /etc/nginx/sites-available/zenia-fleets
  echo "   nginx: /salesiq proxied (console vhost)"
fi

nginx -t && systemctl reload nginx
REMOTE

# ---------------------------------------------------------------- verify
# Verify over the DOMAIN, not the IP: since certbot the vhost redirects :80 to
# https, and hitting the bare IP over TLS fails the certificate name check —
# which looks exactly like a broken deploy when nothing is actually wrong.
BASE="${ZENIA_URL:-https://fleets.zeniafleets.com}"
log "Verifying $BASE"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/health" || echo 000)
echo "   GET /health        -> $code"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/" || echo 000)
echo "   GET /  (admin UI)  -> $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "Host: client.zeniafleets.com" "http://$HOST/" || echo 000)
echo "   GET /  (portal)    -> $code   (Host: client.zeniafleets.com)"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "Host: client.zeniafleets.com" -X POST "http://$HOST/client/v1/auth/login" -H 'Content-Type: application/json' -d '{}' || echo 000)
echo "   POST /client/v1/auth/login -> $code   (401 = mounted & guarded)"
# Rider portal — verified by Host header until the rider.pulpitcabs.com DNS exists.
code=$(curl -s -o /dev/null -w '%{http_code}' -H "Host: rider.pulpitcabs.com" "http://$HOST/" || echo 000)
echo "   GET /  (rider portal) -> $code   (Host: rider.pulpitcabs.com)"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "Host: rider.pulpitcabs.com" -X POST "http://$HOST/rider/v1/auth/login" -H 'Content-Type: application/json' -d '{}' || echo 000)
echo "   POST /rider/v1/auth/login -> $code   (401 = mounted & guarded)"
echo
echo "Deployed: $BASE"
echo "Rider portal: http://rider.pulpitcabs.com  (add the GoDaddy A record → $HOST, then run certbot)"
