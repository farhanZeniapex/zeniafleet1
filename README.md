# ZeniaFleets (pulpit-fleet-ops)

Multi-tenant fleet and mobility ERP: Fleet Ops, Corporate, Employee Transport,
Government Contracts, Vehicle Rental, Enterprise Core, Finance and Apps.
Repository: https://github.com/PULPIT221090/zeniafleets (private, PULPIT MOBILITY).

## How the team ships

1. Clone, create a branch, make the change, run the checks locally (below).
2. Push and open a pull request. CI runs on every push: API syntax check, route
   permission guard, secret scan, console and portal builds.
3. Merge to `main`. When CI passes on `main`, **Deploy production** runs on the
   live server (Box B, 13.234.122.151) by itself: backup, swap, migrations,
   health check, automatic rollback if the API does not come back.
4. Watch it under Actions. Nothing is copied to the server by hand any more.

Rules:
- Never commit `.env`, keys, customer documents or database dumps (CI fails on keys).
- New column or table: write an idempotent migration script and add its path to
  `deploy/prod-migrations.txt`.
- Data repairs on production are manual: Actions > **Data repairs (production)**,
  dry run first, then apply.
- Undo a bad deploy: revert the commit on `main` (the revert deploys), or run
  `deploy/prod-rollback.sh` on the box for an immediate restore.
- Check live data without changing it: Actions > **Production audit (read only)**.
- First-time server hookup (owner only): `bash deploy/github-runner/connect-box.sh`.
- Launch QA and fix reports: `docs/qa-2026-11/`.

## Local stack


A new admin + API for pulpitcabs.com website trip bookings, running entirely on this
machine. The API speaks the **same contract** as `customerapi.pulpitcabs.com`, so the
real website connects to it by changing one env var. Nothing here touches production.

## What's in the box

| Piece | Where | Port |
|---|---|---|
| MySQL 8 (Docker) | `docker-compose.yml` | 3307 |
| API  -  website-compatible + Fleet Ops admin | `api/` | 5055 |
| Admin UI (React + Vite, Pulpit theme) | `admin/` | 3016 |
| Website dev server wired to this stack | `pulpit-website` → `npm run start:fleetops` | 3018 |

## Run it

```bash
# 1. Database
cd ~/Desktop/pulpit-fleet-ops && docker compose up -d

# 2. API  (first time: also `npm install` + `npm run seed`)
cd api && npm start

# 3. Admin UI  (first time: `npm install`)
cd ../admin && npm run dev        # http://localhost:3016

# 4. Website against the local stack (optional, for end-to-end)
cd ~/Desktop/pulpit-website && npm run start:fleetops   # http://localhost:3018
```

**Admin login:** `admin@pulpitcabs.local` / `FleetOps@2026`
(seeded by `npm run seed`; change in `api/src/seed.js`)

## Fare algorithm

Same three-tier cascade as production, rebuilt from `pulpit_rider_backend` source and
verified against live quotes to the paisa (see `api/src/services/fare.js`):

1. **Route override**  -  exact from→to pair with hand-set prices (`website_outstation_trip_fare_cities`)
2. **Fixed city**  -  pickup/drop city match → km × class rate + base fare
3. **Default card**  -  `max(km, min_km) × ₹/km + driver allowance`, GST 5%
   - round trips: `km×2`, floored at `300 km × days`, round-trip driver allowance

Deliberate fixes over production (documented in the file header):
request-scoped distance (no stale `distance` leaking between requests), city matching
that actually matches, all vehicles returned instead of only the first.

Distances use Google Distance Matrix  -  `GOOGLE_MAPS_KEY` in `api/.env` is set to the
website's existing key (the one from pulpit-website/.env), so local quotes now match
production **to the paisa**, distances included. If the key is ever removed, the engine
falls back to haversine × 1.25 from the coordinates the website sends.

Note: that key is unrestricted (it accepts server-side calls). `api/.env` is local-only  - 
if this folder ever goes into git, keep `.env` out of it.

## Payments

`RAZORPAY_MODE=mock` (default): `createOrder` updates the booking, records a mock
settlement, and returns a fake order id  -  the Razorpay popup will not charge.
Live mode is intentionally not implemented on this local server.

## Admin modules

- **Enquiries**  -  every website fare search (status 1), the lead queue
- **Bookings**  -  booked → paid → driver assigned → completed/cancelled
- **Assignment**  -  pick an available driver + cab; availability flips automatically and
  frees on completion
- **Rate cards**  -  outstation / local bands / rental slabs / route overrides / fixed
  cities; edits apply to the next website quote immediately
- **Fare simulator**  -  dry-run the exact engine without creating an enquiry row
- **Settlements**  -  advance/balance/refund/payout ledger per booking

## Multi-tenant SaaS (Zenia)

This is now a multi-tenant platform (one master DB, `tenant_id` on every operational
row) adopting the **Zenia SaaS design** (`~/Desktop/zenia-saas`). The admin runs the
Zenia **unified shell**: a workspace switcher (Fleet Ops, Corporate, Employee Transport,
Government Contracts, Vehicle Rental, Enterprise Core), per-workspace nav, plan-usage
card and a "Viewing as" role selector.

- **Fleet Ops** is fully wired to real data + the real Pulpit algorithms.
- The other workspaces are present as **design-ready stubs** (`/w/:workspace/:module`),
  each describing its module from the blueprint's screen inventory. They get wired to the
  API in later slices, exactly as Fleet Ops is now.

**Tenancy:** JWT carries a `tid` claim (tenant resolved from the token, never the URL,
per the blueprint conventions). Every admin query is folded through `scoped(req, where)`
which adds `tenant_id`. `platform_admin` (Zenia staff) can act across tenants via
`?tenant_id=`; tenant staff are pinned to their own.

**Two seeded logins** (both password `FleetOps@2026`):
- `admin@pulpitcabs.local`  -  org_owner of **Pulpit Mobility** (all 6 workspaces, the seeded data)
- `platform@zenia.local`  -  platform_admin (cross-tenant); a second empty tenant *Skyline Cabs* proves isolation.

**Known simplifications vs the blueprint:** the blueprint specs Postgres + Row-Level-Security
+ Next.js/Lambda; this runs on the already-working Express + MySQL. Fare/rate tables are
still global (Pulpit's rates), not yet tenant-scoped  -  that's the next step.

## Importing production data later

Table and column names mirror production Sequelize models, so a
`mysqldump` from the live DB imports into `pulpit_fleet_ops` without code changes
(new columns used by Fleet Ops  -  `driver_id`, `fleet_vehicle_id`, `admin_notes`  -  are
additive and nullable).

`_reference/pulpit_rider_backend` is a read-only clone of the production API for
comparison; it is not part of the running stack.
