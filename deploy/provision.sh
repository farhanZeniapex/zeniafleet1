#!/usr/bin/env bash
# One-time provisioning for the Zenia Fleets EC2 box (Ubuntu 26.04, t3.micro).
# Run ON the server:  sudo bash provision.sh
#
# Installs Node 20, MySQL, nginx; creates the app user, database and swap;
# generates every secret locally with openssl so no credential ever travels
# from a developer machine or sits in the repository.
set -euo pipefail

APP_USER=zenia
APP_DIR=/opt/zenia-fleets
DB_NAME=zenia_fleets
DB_USER=zenia

log() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }

# ---------------------------------------------------------------- swap
# t3.micro has 1 GB of RAM. MySQL's buffer pool plus Node will exhaust it under
# load, and the OOM killer takes the database first. 2 GB of swap makes the box
# survive a burst instead of dying.
if ! swapon --show | grep -q /swapfile; then
  log "Creating 2 GB swap"
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10
  grep -q 'vm.swappiness' /etc/sysctl.conf || echo 'vm.swappiness=10' >> /etc/sysctl.conf
fi

# ---------------------------------------------------------------- packages
log "Installing packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates gnupg nginx mysql-server rsync ufw

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -c2-3)" -lt 20 ]; then
  log "Installing Node.js 20"
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
node -v

# ---------------------------------------------------------------- mysql tuning
# Default InnoDB buffer pool is 128 MB which is already most of this box's RAM
# once the rest of MySQL is counted. Pin it low and cap connections.
log "Tuning MySQL for a 1 GB host"
cat > /etc/mysql/mysql.conf.d/zenia.cnf <<'CNF'
[mysqld]
bind-address            = 127.0.0.1
innodb_buffer_pool_size = 128M
max_connections         = 40
performance_schema      = OFF
CNF
systemctl restart mysql
systemctl enable mysql

# ---------------------------------------------------------------- app user
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin "$APP_USER"
mkdir -p "$APP_DIR" "$APP_DIR/api/uploads"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
# nginx runs as www-data and must be able to TRAVERSE to the built SPA. The
# system user's umask makes fresh dirs 0700, which yields a 500 on every page.
chmod 755 "$APP_DIR"
chmod 700 "$APP_DIR/api/uploads"

# ---------------------------------------------------------------- secrets
# Generated here, once. If the env file already exists we keep it, so re-running
# provisioning never rotates the JWT secret out from under live sessions.
ENV_FILE="$APP_DIR/api/.env"
if [ ! -f "$ENV_FILE" ]; then
  log "Generating secrets"
  DB_PASS="$(openssl rand -base64 30 | tr -d '/+=' | head -c 28)"
  JWT_SECRET="$(openssl rand -hex 32)"
  PUBLIC_ORIGIN="${PUBLIC_ORIGIN:-http://$(curl -s --max-time 3 ifconfig.me || echo localhost)}"

  mysql <<SQL
CREATE DATABASE IF NOT EXISTS \`$DB_NAME\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$DB_USER'@'localhost' IDENTIFIED BY '$DB_PASS';
ALTER USER '$DB_USER'@'localhost' IDENTIFIED BY '$DB_PASS';
GRANT ALL PRIVILEGES ON \`$DB_NAME\`.* TO '$DB_USER'@'localhost';
FLUSH PRIVILEGES;
SQL

  mkdir -p "$APP_DIR/api"
  cat > "$ENV_FILE" <<ENV
PORT=5055
NODE_ENV=production
DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=$DB_NAME
DB_USER=$DB_USER
DB_PASS=$DB_PASS
JWT_SECRET=$JWT_SECRET
CORS_ORIGIN=$PUBLIC_ORIGIN
GOOGLE_MAPS_KEY=
RAZORPAY_MODE=mock
ENV
  chown "$APP_USER:$APP_USER" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  echo "   secrets written to $ENV_FILE (0600, owner $APP_USER)"
else
  echo "   $ENV_FILE already exists — leaving secrets untouched"
fi

# ---------------------------------------------------------------- systemd
log "Installing systemd unit"
cat > /etc/systemd/system/zenia-fleets-api.service <<UNIT
[Unit]
Description=Zenia Fleets API
After=network.target mysql.service
Requires=mysql.service

[Service]
Type=simple
User=$APP_USER
WorkingDirectory=$APP_DIR/api
EnvironmentFile=$APP_DIR/api/.env
ExecStart=/usr/bin/node src/index.js
Restart=always
RestartSec=3
StandardOutput=journal
StandardError=journal

# hardening — the API needs nothing outside its own directory
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$APP_DIR/api/uploads

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable zenia-fleets-api

# ---------------------------------------------------------------- nginx
log "Configuring nginx"
cat > /etc/nginx/sites-available/zenia-fleets <<'NGINX'
server {
    listen 80 default_server;
    server_name _;

    root /opt/zenia-fleets/admin;
    index index.html;

    client_max_body_size 15m;

    # QA-2026-11 SEC5: one header set (HSTS, nosniff, framing, referrer, CSP),
    # deploy/nginx-security-headers.conf installed as /etc/nginx/zenia-security-headers.conf
    include /etc/nginx/zenia-security-headers.conf;
    # QA-2026-11 SEC9: real robots.txt + 404 for missing files (deploy/nginx-spa-hygiene.conf)
    include /etc/nginx/zenia-spa-hygiene.conf;

    # hashed Vite assets are immutable
    location /assets/ {
        include /etc/nginx/zenia-security-headers.conf;
        expires 1y;
        add_header Cache-Control "public, immutable";
        try_files $uri =404;
    }

    location /admin/v1/ { proxy_pass http://127.0.0.1:5055; include /etc/nginx/zenia-proxy.conf; }
    location /website/  { proxy_pass http://127.0.0.1:5055; include /etc/nginx/zenia-proxy.conf; }
    location /duty/     { proxy_pass http://127.0.0.1:5055; include /etc/nginx/zenia-proxy.conf; }
    location /health    { proxy_pass http://127.0.0.1:5055; include /etc/nginx/zenia-proxy.conf; }

    # SPA: every other path is a client-side route. no-cache on the HTML so a
    # deploy is picked up on the next load (an add_header here drops the
    # server-level ones, so the security set is restated).
    location / {
        include /etc/nginx/zenia-security-headers.conf;
        add_header Cache-Control "no-cache" always;
        try_files $uri $uri/ /index.html;
    }
}
NGINX

# QA-2026-11 SEC5/SEC9: the two snippets the vhosts include (config only)
install -m 0644 "$(dirname "$0")/nginx-security-headers.conf" /etc/nginx/zenia-security-headers.conf
install -m 0644 "$(dirname "$0")/nginx-security-headers-control.conf" /etc/nginx/zenia-security-headers-control.conf
install -m 0644 "$(dirname "$0")/nginx-spa-hygiene.conf" /etc/nginx/zenia-spa-hygiene.conf

cat > /etc/nginx/zenia-proxy.conf <<'PROXY'
proxy_http_version 1.1;
proxy_set_header Host              $host;
proxy_set_header X-Real-IP         $remote_addr;
proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_read_timeout 60s;
PROXY

rm -f /etc/nginx/sites-enabled/default
ln -sf /etc/nginx/sites-available/zenia-fleets /etc/nginx/sites-enabled/zenia-fleets
mkdir -p "$APP_DIR/admin"
chown -R "$APP_USER:$APP_USER" "$APP_DIR/admin"
nginx -t
systemctl reload nginx
systemctl enable nginx

log "Provisioning complete"
echo "   app dir : $APP_DIR"
echo "   next    : run deploy.sh from the developer machine to ship the code"
