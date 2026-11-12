# ZeniaFleets as a SaaS: database per tenant

Decided 26 Oct 2026. Every tenant (Pulpit, and every future company) gets its own separate database. Nothing is merged. Domains are mapped and whitelisted per tenant from the console. This is the foundation the rider app, driver app and marketplace are built on, so the same software serves Pulpit and every other customer.

## The shape

```
                         control database (zenia_control)
                         +-----------------------------------+
   a request on          |  tenants      : who exists, db    |
   acme.zeniafleets.com   |  tenant_domains: host -> tenant   |
        |                |  platform_staff: Control Center   |
        v                |  provisioning_log                 |
   router: host -> tenant +-----------------------------------+
        |                        |            |            |
        v                        v            v            v
   +-----------+          +-----------+ +-----------+ +-----------+
   | zt_pulpit |          | zt_acme   | | zt_bravo  | |   ...     |
   | own DB    |          | own DB    | | own DB    | |           |
   | 178 tables|          | 178 tables| | 178 tables| |           |
   | indexed   |          | indexed   | | indexed   | |           |
   +-----------+          +-----------+ +-----------+ +-----------+
```

- **Control database** (`zenia_control`): one small database that knows which tenants exist, which database each owns, and which domains belong to whom. The Control Center signs in here. No tenant's operational data lives here.
- **One database per tenant** (`zt_<slug>`): all of that tenant's data (drivers, vehicles, trips, bookings, money). Built new when the tenant is created. Never shared.
- **Router**: every request's domain is looked up in the registry and sent to that tenant's database. A domain not in the registry is refused.

## Built and proven (code, with a passing test)

- `api/src/registry.js`: the one ordered list of all 178 models and a `buildModels()` that builds them on any connection. The default connection and every tenant connection use it, so no schema drift.
- `api/src/db.js`: the default connection (control-plane tooling and the migrate chain). Unchanged behaviour.
- `api/src/services/tenancy/`
  - `admin.js`: create/drop a database, with a guard that refuses any name that is not the control database or a `zt_` tenant database.
  - `control.js`: the control database connection and its four tables.
  - `tenant-db.js`: build a connection + full models for one tenant's database.
  - `provision.js`: `createTenant` (new database, every table via `sync`, the full migrate chain, every index, then registered with its domains), `addDomain` (map/whitelist a domain, one tenant each), `dropTenant` (cancel: drop the database and registry rows).
  - `router.js`: `dbForHost` and a `tenantContext` middleware; a cached pool per tenant, a short-lived host lookup cache.
- `api/src/provision-tenant.js`: the ops command line (`--slug`, `--domain host:role:primary`, `--list`, `--drop`). The Control Center calls the same provision service.
- `api/src/test-tenancy.js`: **21 checks, all passing.** It provisions two real tenants and proves: each database is complete (178 tables) and indexed; data lands only in its own database; domains route correctly; a domain cannot be mapped to two tenants; a new domain routes at once; cancelling drops the database.

A tenant's row can also hold `db_host`/`db_port`, so a large tenant can be moved to its own MySQL server later without any code change.

## Provisioning needs a privileged database user

Creating a database needs more than the app's own login. Provisioning (the console action and the CLI) runs as a database user that can `CREATE DATABASE`, separate from the per-tenant app user. On the server that is the admin MySQL account; locally it is root.

## How Pulpit fits, and the remaining work

1. **Wire the request pipeline to the router** so each request uses `req.tdb.models` (its tenant's database) instead of the one global `models`. This is the large, careful step: the handlers are moved onto the router in groups, each group tested, with the global connection kept until the last group is moved.
2. **Give Pulpit its own database** `zt_pulpit`: copy today's `fleet_ops` (which is really Pulpit as company 1) into it, and point Pulpit's domains (admin/api/fleets/client/rider) at it in the registry. Pulpit becomes tenant 1 on the new model, with no change a customer can see.
3. **The two demo tenants** (Skyline, Suvi) each get their own database, or are dropped.
4. **The Control Center** gains "create tenant": name, industry, plan, domains, which calls `createTenant` and shows progress. Domain mapping and whitelisting are managed there.
5. Rides and the marketplace (Stage 3) are then built once, on the per-tenant model, so they work for Pulpit and every tenant.

Until step 1 is complete, the live platform keeps running on the single `fleet_ops` database exactly as today. The tenancy layer is additive and changes nothing a user sees until the pipeline is moved onto it, deliberately and in tested groups.
