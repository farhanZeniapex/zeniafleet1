# Pulpit / Zenia Fleets — Platform Map (30 Jul 2026)

## Live surfaces & where they run
| Surface | URL | Runs on |
|---|---|---|
| Ops console (Zenia Fleets) | https://fleets.zeniafleets.com | EC2 13.203.78.125 (ap-south-1, t3.micro) — nginx + systemd API + MySQL on-box |
| Client portal (Patel-branded) | https://client.zeniafleets.com | same EC2, same API, `/client/v1` walls |
| Customer website | https://pulpitcabs.com | its own EC2; quotes & bookings call this Fleet Ops API (cutover done) |
| Driver duty slip | public tokenized link from Assign | same API, no login |
| Marketing site | https://zeniafleets.com | S3 + CloudFront + GoDaddy |
| Zenia WhatsApp SaaS (separate product) | http://65.2.146.64 | EC2 ZeniaWhatsapp — pending domain + HTTPS |

## Console workspaces (one login, switcher bottom-left)
- **Fleet Ops** — pulpitcabs.com bookings: enquiries/visitors, trip bookings, assign driver+cab, payments ledger, settlements, legacy state fare cards (36 states; GJ base, RJ reviewed)
- **Corporate** — clients & contracts, contracted rate cards (Patel = real Annexure-A, 11 states, eff. 29-Jun-2026), booking management (TRP-…), duty slips, billing & invoices
- **Sales Engine** — leads kanban, state rate master, quotations, convert-to-client
- **Government / Tender Mgmt** — contracts, tender money ledger, bank txns, payouts, bank guarantees, Zoho bills, 308 docs on S3
- **Enterprise Core** — shared masters: customers, vendors, fleet vehicles, drivers, pricing
- **ETS / Rental** — locked (not sold)

## Admin & identities
- Console admin: **admin@pulpitcabs.local** (org_owner) — password is the repo-seeded FleetOps one (`api/src/seed.js`). **Rotate it and create personal users** via Roles & Access → Add user.
- Client portal: `client_users` table, per-client logins; API cannot cross tenants (RBAC suite 8/8).
- Zoho Books (real billing): org PULPIT MOBILITY 60032384610.

## Data & documents
- Live DB: MySQL on the fleets EC2 (multi-tenant, Pulpit = tenant 1).
- Documents: S3 bucket `zenia-fleets`, `ZENIA_DOCS/<TENANT>/…` — live box writes local disk until the IAM role is attached (D7).

## Local development (this Mac, repo `~/Desktop/pulpit-fleet-ops`)
- MySQL: Docker `pulpit_fleet_mysql` → localhost:3307, db `pulpit_fleet_ops`
- API: `cd api && DOC_STORAGE=local npm start` → :5055
- Admin UI: `cd admin && npm run dev` → :3016 · Portal: `cd portal && npm run dev`
- Website against local Fleet Ops: `npm run start:fleetops` → :3018

## Deploy & QA
- Ship everything: `bash deploy/deploy.sh` (builds admin+portal, rsync, idempotent migrations, restart, self-verify)
- QA: `node api/src/qa/suite.js` (43 cases) · `masters.js` (62) · `rbac.js` (8); add `QA_BASE=https://fleets.zeniafleets.com` for live
- 30-Jul run: local 43/43 · 59+3 warn (sandbox data) · 8/8; live 41 pass / 0 fail / 2 by-design skips
- Patel rate ingest (repeatable): `python3 deploy/patel-annexure-a-ingest.py <api> <email> <pass> 1`

## Open items
1. Run the Patel rate ingest on live (one command above) — then TRP-7101 auto-prices at assign
2. Rotate the seeded admin password
3. D7: attach S3 IAM role → flip docs to S3
4. nginx `Cache-Control: no-cache` for HTML (stale-app fix, #108)
5. HTTPS cert for client.zeniafleets.com (certbot)
6. Razorpay go-live keys + webhook (#49) · WhatsApp ZeniaChat switch (#71)
