# Turning on multi-tenant routing in production

Goal: make the platform at `13.234.122.151` serve Pulpit as tenant 1 on the SaaS
router, so every other company can be created from the console with its own
database, and every trip is calculated on this one server.

## The key decision that removes the risk

Pulpit's tenant row points `db_name = fleet_ops`, the database it already uses.
It is NOT a copy. So turning routing on does not move Pulpit's data, does not
need a dump/restore, and cannot drift. The router simply resolves Pulpit's
domains to the same `fleet_ops` the app reads today. New tenants get their own
`zt_<slug>` database; Pulpit stays exactly where it is.

Rollback is one environment variable: `TENANCY_ROUTING=off` and restart returns
the app to the single shared connection, identical to today.

## Preconditions (decide/obtain first)

1. **Control-Center host split.** `fleets.zeniafleets.com` serves both Pulpit's
   admin and the Control Center. Pick one:
   - move the Control Center to its own host (e.g. `console.zeniafleets.com`) and
     map `fleets.zeniafleets.com` to Pulpit, or
   - keep Pulpit's admin on `admin.pulpitcabs.com` and leave
     `fleets.zeniafleets.com` unmapped (it keeps using the default connection).
   The second option is the zero-change choice and what this runbook assumes
   unless you say otherwise.
2. The app's MySQL user needs `SELECT` on `zenia_control` and, for provisioning
   new tenants, an admin user that can `CREATE DATABASE` (not the app user).

## Steps (each is reversible; the live service is only touched at step 6)

All commands run from the dev machine unless marked [server].

1. **Deploy this session's code** (the SaaS-core pipeline, gov UI, scale fix,
   onboarding). It is inert in production until step 6, because the tenant
   middleware is gated behind `TENANCY_ROUTING` which is unset. Ship `api/src`
   the project's normal way, then [server] `pm2 restart pulpit-api`. Nothing
   changes for users: routing is still off.

2. **Back up the live database** [server]:
   `mysqldump --single-transaction --no-tablespaces --routines --triggers fleet_ops | gzip > ~/db-backups/fleet_ops-$(date +%F-%H%M%S).sql.gz`

3. **Create the control database and grant the app user** [server], as the
   MySQL admin account:
   `CREATE DATABASE IF NOT EXISTS zenia_control CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`
   `GRANT SELECT, INSERT, UPDATE, DELETE ON zenia_control.* TO '<app_user>'@'<host>';`
   Then [server] from the api dir, with `CONTROL_DB_NAME=zenia_control` set:
   `node -e "require('./src/services/tenancy/control').ensureSchema().then(()=>process.exit(0))"`
   This creates the four control tables. No tenant exists yet.

4. **Register Pulpit as tenant 1, pointing at the live DB** [server], from the
   api dir with `CONTROL_DB_NAME=zenia_control`:
   a small node script using `control`:
   `Tenant.create({ slug:"pulpit", name:"Pulpit Cabs", db_name:"fleet_ops", industry:"cabs", status:"active" })`
   then `provision.addDomain(id, host, role, primary)` for:
   `admin.pulpitcabs.com:console:primary`, `api.pulpitcabs.com:api`,
   `rider.pulpitcabs.com:rider`, `client.zeniafleets.com:client`,
   `pulpitcabs.com:website`, `www.pulpitcabs.com:website`
   (and `fleets.zeniafleets.com` only if you chose to move the Control Center off it).

5. **Dry-run the routing with the gate still off** [server]: a one-off node
   script that calls `dbForHost("admin.pulpitcabs.com")` and reads
   `SELECT DATABASE()` inside `runWith` (as proven locally) and confirms it
   resolves to `fleet_ops`, and that `fleets.zeniafleets.com` (if unmapped)
   returns null. This touches nothing the live app serves.

6. **Flip the gate** [server]: add `TENANCY_ROUTING=on` and
   `CONTROL_DB_NAME=zenia_control` to the api `.env`, then
   `pm2 restart pulpit-api --update-env`. From this point each request resolves
   its host to a tenant; Pulpit's hosts resolve to `fleet_ops` (unchanged), an
   unmapped host uses the default connection (unchanged). Watch `pm2 logs` and
   `curl -s http://127.0.0.1:5055/health`.

7. **Smoke test over the real hosts**: load the admin on `admin.pulpitcabs.com`,
   a booking list, a website quote, a rider sign-in. Confirm numbers match
   pre-cutover.

8. **Rollback if anything is off**: remove `TENANCY_ROUTING=on` and
   `pm2 restart pulpit-api --update-env`. Instant return to the shared
   connection. The control DB and registry rows are harmless when the gate is
   off; the fleet_ops backup from step 2 is the data safety net.

## Consolidating the second fare source and the rider box

Separate from the gate, to end the "two fare sources" split:

- **`customer.admin.pulpitcabs.com` (13.234.29.135):** repoint its DNS A record
  to `13.234.122.151`, or put an nginx forward on the old box so stale DNS still
  lands here. Migrate any data it alone holds first (check what writes there).
- **`rider.pulpitcabs.com` (13.203.78.125):** stays until Razorpay is replaced by
  Cashfree on the platform, then repoint the same way.

Each DNS repoint is reversible by pointing the record back.

## After the gate is on: creating another company

From the Control Center (or the CLI), `createTenant({ slug, name, domains })`
builds that company a brand-new `zt_<slug>` database (178 tables, every index,
the healed vehicle guard), maps and whitelists its domains, and it is live. Its
data never touches Pulpit's. This is the SaaS the whole exercise was for.
