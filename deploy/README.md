# Zenia Fleets — deployment

**Live:** http://13.203.78.125
**Instance:** `i-03cd8113e850ac858` · ap-south-1 · t3.micro · Ubuntu 26.04 · key pair `Zenia_Fleets`
**Security group:** `sg-0c085a304867de3c3` — 22, 80, 443 open to `0.0.0.0/0`

## Layout on the server

```
/opt/zenia-fleets/
  api/          Express API (systemd: zenia-fleets-api, port 5055, localhost only)
    .env        secrets, 0600, owner `zenia` — generated on the box, never in git
    uploads/    real document files, 0700
  admin/        built Vite SPA, served directly by nginx
```

nginx serves the SPA and proxies `/admin/v1`, `/website`, `/duty`, `/health` to
127.0.0.1:5055 — one origin, so the browser makes no cross-origin request.
MySQL binds to 127.0.0.1 only and is not reachable from outside the box.

## Everyday commands

```bash
# ship code (build happens locally — a Vite build on 908 MB RAM can OOM MySQL)
bash deploy/deploy.sh

# logs
ssh -i ~/Downloads/Zenia_Fleets.pem ubuntu@13.203.78.125 'sudo journalctl -u zenia-fleets-api -n 100 -f'

# restart
ssh -i ~/Downloads/Zenia_Fleets.pem ubuntu@13.203.78.125 'sudo systemctl restart zenia-fleets-api'

# admin credentials (root-only file on the server)
ssh -i ~/Downloads/Zenia_Fleets.pem ubuntu@13.203.78.125 'sudo cat /root/zenia-admin-credentials.txt'
```

## Re-seeding (DESTRUCTIVE)

`npm run seed` deletes every operational row before inserting demo data. It
refuses to run when `NODE_ENV=production` unless you opt in explicitly:

```bash
ssh -i ~/Downloads/Zenia_Fleets.pem ubuntu@13.203.78.125 \
  'cd /opt/zenia-fleets/api && sudo -u zenia env $(sudo cat .env | grep -v "^#" | xargs) ALLOW_DESTRUCTIVE_SEED=yes node src/seed.js'
```

**When you switch to real data, do not run this again.** Take a dump first:
`sudo mysqldump zenia_fleets > backup.sql`.

## Adding HTTPS

1. At GoDaddy, add an **A record** on `zeniafleets.com`:
   `fleets` → `13.203.78.125` (TTL 600).
2. Wait for propagation (`dig +short fleets.zeniafleets.com` returns the IP).
3. On the server:
   ```bash
   sudo apt-get install -y certbot python3-certbot-nginx
   sudo certbot --nginx -d fleets.zeniafleets.com --agree-tos -m <your-email> --redirect
   ```
4. Update `CORS_ORIGIN` in `/opt/zenia-fleets/api/.env` to
   `https://fleets.zeniafleets.com` and restart the API.

Certbot installs a renewal timer automatically.

## Known gaps on this deployment

| Gap | Impact | Fix |
|---|---|---|
| **No role authorisation** (FR-AUTH-06) | every authenticated user of a tenant reaches every module | Phase C |
| **Plain HTTP** | login password and JWT travel in clear | the certbot steps above |
| **SSH open to 0.0.0.0/0** | inherited from the launch wizard | narrow `sg-0c085a304867de3c3` port 22 to your IP |
| **Payments are mock** | `RAZORPAY_MODE=mock`; `live` returns 501 | wire a real gateway before taking money |
| **WhatsApp/SMTP not delivering** | notifications write a ledger row only | wire real providers |
| Demo data present | 16 vehicles, 16 drivers, 25 customers etc. are fictional | wipe before real use |
