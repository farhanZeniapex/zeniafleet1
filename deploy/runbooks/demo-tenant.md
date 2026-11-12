# Runbook: the Zenia demo tenant (QA-2026-11 P1-18, A7 DM1)

Goal: prospects see a populated console and client portal with fictional data only, on
their own hosts, so fleets.zeniafleets.com and client.zeniafleets.com never have to show
Pulpit's real customers, drivers or GSTINs in a demo.

| What | Value |
|---|---|
| Tenant | slug `zenia-demo`, name "Zenia Demo Fleets", plan `enterprise`, account type `demo` |
| Console host | `demo.zeniafleets.com` (tenant_settings.primary_domain) |
| Client portal host | `client-demo.zeniafleets.com` (tenant_settings.domains, links.client_portal) |
| Console admin | `demo-admin@zeniafleets.com` (override with `--admin-email` or `DEMO_ADMIN_EMAIL`) |
| Portal users | `desk@narmada-demo.example.com` (desk), `viewer@narmada-demo.example.com` (viewer) |
| Script | `api/src/repair/qa-2026-11-demo-tenant.js` (dry run by default, idempotent) |

Data seeded (services/demo-data.js, workspaces `fleet_ops` + `zenia_demo`, one demo batch,
removable from Control Center > Customers > Demo data): 3 vendors, 8 vehicles, 8 drivers,
Narmada Textiles Pvt Ltd (GSTIN, 6 Gujarat rate cards, 2 portal users), 12 corporate trips
(assign_pending, 2 assigned, on_trip, awaiting_slip, 2 completed, 3 billed on one issued tax
invoice with its PDF under Invoices, settled, cancelled), 10 website bookings + 2 enquiries,
2 vendor bills + 1 reconciliation, a government contract (Gujarat Water Board (Demo)) with
3 monthly cycles and invoices, an ETMS site with a shift, 4 employees and tomorrow's roster,
2 self-drive rental bookings. Every phone is from the reserved demo block 55500xxxxx, which
the notification normaliser refuses, so nobody is ever messaged.

## 1. Local (done 10 Nov 2026)

```
cd api
node src/repair/qa-2026-11-demo-tenant.js           # dry run
node src/repair/qa-2026-11-demo-tenant.js --apply   # creates tenant #999990 locally
node src/repair/qa-2026-11-demo-tenant.js           # prints "already" for all three steps
```

The one-time passwords are printed once by `--apply`. Put them in the team password manager.
To reset the console admin later, use Control Center > Customers > zenia-demo > Users, or
Roles & Access inside the tenant.

## 2. Production (not run; needs sign-off)

1. Back up: `mysqldump --single-transaction pulpit_fleet_ops > pre-demo-tenant.sql`.
2. Copy the API code that contains this script and services/demo-data.js (`zenia_demo`
   seeder) to the box with the normal release, not by hand.
3. On the box, as the API user, with the production `.env`:
   `node src/repair/qa-2026-11-demo-tenant.js` (dry run, read the three lines), then
   `node src/repair/qa-2026-11-demo-tenant.js --apply --admin-email <real ops mailbox>`.
   Record the printed passwords in the password manager immediately.
4. DNS (GoDaddy, zone zeniafleets.com): add
   - `A demo.zeniafleets.com -> <ZeniaFleets box public IP>` (same IP as fleets.zeniafleets.com)
   - `A client-demo.zeniafleets.com -> <same IP>` (same IP as client.zeniafleets.com)
5. nginx (config files in this repo; apply by hand on the box):
   - console vhost that serves fleets.zeniafleets.com: add `demo.zeniafleets.com` to its
     `server_name` line, e.g. `server_name fleets.zeniafleets.com demo.zeniafleets.com;`
   - client portal vhost (`/etc/nginx/sites-available/zenia-client-portal`): 
     `server_name client.zeniafleets.com client-demo.zeniafleets.com;` (already in deploy.sh for new installs)
   - `nginx -t && systemctl reload nginx`
   - TLS: `certbot --nginx -d demo.zeniafleets.com -d client-demo.zeniafleets.com`
6. Host routing: the console resolves the tenant from the sign-in token, and branding by host
   (`/admin/v1/branding?host=` and `/client/v1/branding?host=` read tenant_settings). Signing in
   on demo.zeniafleets.com with the demo admin therefore lands in the demo tenant. Do NOT turn
   on TENANCY_ROUTING for this; it is not needed.
7. Check: `curl -s https://demo.zeniafleets.com/admin/v1/branding?host=demo.zeniafleets.com`
   returns product_name "Zenia Demo Fleets"; sign in as the demo admin and confirm Enterprise
   Core shows 8 drivers, 8 vehicles and Narmada Textiles only.
8. Demo scripts and sales decks point at demo.zeniafleets.com and client-demo.zeniafleets.com,
   never at fleets.zeniafleets.com.

Undo: Control Center > Customers > zenia-demo > Demo data > Remove (deletes exactly the
seeded rows), then suspend or cancel the tenant; remove the two DNS records and server names.

## 3. Security headers on every SPA shell (QA-2026-11 SEC5, SEC9)

Config files in this repo (not deployed):

| File | Install as | Included by |
|---|---|---|
| `deploy/nginx-security-headers.conf` | `/etc/nginx/zenia-security-headers.conf` | console, client portal, rider, admin.pulpitcabs.com |
| `deploy/nginx-security-headers-control.conf` | `/etc/nginx/zenia-security-headers-control.conf` | control.zeniafleets.com |
| `deploy/nginx-spa-hygiene.conf` | `/etc/nginx/zenia-spa-hygiene.conf` | console, client portal, rider |

They set HSTS, nosniff, X-Frame-Options, Referrer-Policy, Permissions-Policy and a CSP that
allows only the app's own origin, Google Fonts, Razorpay checkout, Google map frames, S3 links
and the rider portal's website API (the hosts the bundles actually load). The hygiene file
serves a real `robots.txt` (Disallow all) and returns 404 for a missing file with an
extension instead of the SPA shell (API and widget paths are excluded).

`provision.sh` now installs the three files and includes them in the generated console vhost;
`deploy.sh` includes them in the client portal and rider vhosts it writes, and its stale-HTML
patch restates the include instead of three add_header lines. `one-platform/b/zenia-control.conf`
and `control-center/nginx-control.conf` include the control variant. Existing servers keep their
current vhost files (deploy.sh only writes them when absent), so on each box:

1. Copy the three files to `/etc/nginx/` under the names above.
2. In EVERY server block of fleets.zeniafleets.com, admin.pulpitcabs.com, client.zeniafleets.com,
   rider.pulpitcabs.com (both the :80 and the certbot :443 blocks): add
   `include /etc/nginx/zenia-security-headers.conf;` and `include /etc/nginx/zenia-spa-hygiene.conf;`
   at server level, remove the old server-level `add_header X-Content-Type-Options / X-Frame-Options /
   Referrer-Policy` lines, and add `include /etc/nginx/zenia-security-headers.conf;` inside every
   `location` that has its own `add_header` (nginx drops server-level headers there).
3. control.zeniafleets.com: same, with the `-control` file and no hygiene include (its robots
   location is inline).
4. `nginx -t && systemctl reload nginx`, then check with
   `curl -sI https://fleets.zeniafleets.com/ | grep -iE "strict|content-security|x-frame"` and
   `curl -s -o /dev/null -w "%{http_code}" https://fleets.zeniafleets.com/nope.js` (404) and
   `curl -s https://fleets.zeniafleets.com/robots.txt` (Disallow: /).
5. Open the console, client portal and rider portal in a browser with devtools: the console
   must show no CSP violations (fonts, Razorpay checkout on the rider/website flow, map frame on
   the ETMS tower). If one appears, add that exact host to the matching directive.
