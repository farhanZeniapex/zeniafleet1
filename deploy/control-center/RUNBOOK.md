# Control Center go-live runbook (control.zeniafleets.com)

Prerequisites: backend + front end merged and green locally (`node src/test-control-center.js`,
all `src/test-rental-*.js`, `npm run test:guard`, admin build). Owner approval for a production change.

The server is the ZeniaFleets platform server (decision pending: today's fleets box
13.203.78.125, enlarged, or the box behind admin.pulpitcabs.com). Steps are the same; replace HOST.

1. **Backup**: copy every api/src file being replaced + `mysqldump` of the database + the current
   admin build, exactly like the R6/R7 deploy (deploy-remote.sh pattern, backups under
   `/opt/zenia-fleets/backups/control-<TS>`).
2. **API**: install the changed api/src files, `node src/migrate-control-center.js`
   (create-if-missing tables, new columns with defaults that keep every existing tenant as
   "paying"). Do not restart yet.
   - **Env** in `api/.env`: `PLATFORM_ENV_CRED_TENANTS=1`, `PUBLIC_API_URL=https://<public api host>`,
     and `SMTP_HOST` / `ZENIACHAT_URL` when the check below asks for them.
   - **Pre-deploy check** (read-only, prints no secrets):
     `sudo API_DIR=<api dir> node deploy/control-center/preflight.js`.
     It must end with `RESULT: OK to restart`. A `STOP` line means Pulpit's WhatsApp, email or SMS
     would stop, or a platform tenant is marked suspended; fix exactly what it says and run it again.
     Review every `WARN` line (other tenants on server keys must paste their own key).
   - Restart, health check.
3. **Console build** (colours still held): `python3 deploy/nocolour/make-nocolour.py /tmp/zf-nc && cd /tmp/zf-nc && npx vite build`,
   ship `dist/` as the admin build (keep the previous one as `admin.prev-<TS>`).
4. **DNS** (new record, nothing existing changes): Route 53 zone zeniafleets.com,
   `control.zeniafleets.com A HOST` TTL 300.
5. **nginx**: install `nginx-control.conf` as `zenia-control`, `include nginx-deny-staff-paths.conf`
   in the fleets.zeniafleets.com server block, `nginx -t`, reload, then
   `certbot --nginx -d control.zeniafleets.com`.
6. **Staff logins**: `sudo API_DIR=/opt/zenia-fleets/api node create-staff.js "Name" name@zeniafleets.com`
   per person. Passwords land in `/root/zenia-control-credentials.txt` (600), never printed.
7. **Verify**: https://control.zeniafleets.com loads the sign-in; https://fleets.zeniafleets.com/zenia
   and `/admin/v1/auth/platform_login` there return 404; a tenant token gets 403 on `/admin/v1/platform/home`;
   Pulpit quotes on api.pulpitcabs.com unchanged (quote_only before/after diff); run `preflight.js`
   once more and confirm Pulpit's providers still show `env:...` or `stored`.
8. **Public widget**: on the public API host, nginx proxies `/widget/v1/` and `/intake/v1/` to the API.

Rollback: restore the backed-up files and admin build, reload nginx with the previous site files,
restart. New tables stay (unused).
