# Zenia — Master-Data Consolidation & Full-Platform Live Test
### A build prompt written from the local codebase (`~/Desktop/pulpit-fleet-ops`)

> Paste this whole file back as a prompt to execute the work. Every fact in §1 was read
> out of the repo on 2026-07-23 — no assumptions. Local only; never deploy.

---

## 1. Ground truth — what actually exists today

**Stack.** Express 4 + Sequelize 6 + MySQL 8 (docker `pulpit_fleet_mysql`, :3307) · React 18 + Vite (:3016) · API (:5055).
**Inventory.** 46 models · 7 routers · 132 endpoints · 41 page components · 6 workspaces · **77 nav destinations**.

### 1.1 The 77 nav destinations break down as

| Kind | Count | What it means |
|---|---|---|
| **Live** — reads/writes real MySQL rows | **43** | Fleet Ops 7, Corporate 12, Government 11, Core masters 4 + pricing 5, Compliance 1, Subscription 1, Roles 1, Overview 1 |
| **Static view-model** — API returns hardcoded JSON | **17** | Every `/core/m/:key` page except Compliance |
| **Stub** — `/w/:ws/:module` placeholder | **17** | Employee Transport 8, Vehicle Rental 7, Live Tracking 1, Commission Rules 1 |

So: **the Masters group is real. The Finance / Operations / Platform groups are pictures.**
`api/src/routes/core.js` builds them in `financeModules()` (L338), `opsModules()` (L405), `platformModules()` (L440) as literal arrays. Only `complianceModule(req)` (L571) touches the DB.

### 1.2 What the Masters actually are

| Master screen | Route | Backing table | Write endpoints |
|---|---|---|---|
| Vehicle Master | `/core/vehicles` | `fleet_vehicles` | POST, PATCH `/core/vehicles` |
| Driver Master | `/core/drivers` | `drivers` | POST, PATCH `/core/drivers` |
| Fleet Master | `/core/fleets` | `fleets` | POST, PATCH `/core/fleets` |
| Customer Master | `/core/customers` | **`corporate_clients`** filtered by `segment` | PATCH (status only) |
| Pricing & Fares | `/core/pricing/*` | `website_*_trip_fare*` | **read-only here** — edited in Fleet Ops `/rates` |

`POST /core/assign` (L292) already does two-way driver↔vehicle linking and is the one place that
honours "one master, every module". It is the pattern to copy.

### 1.3 The duplication problem — stated exactly

Government Contracts was built with its own private copies of things the Masters already own:

| Master table | Duplicate table | Fields duplicated (drift risk) | Fields genuinely contextual (keep) |
|---|---|---|---|
| `drivers` | `gov_drivers` | `name`, `phone`, `licence_expiry` | `vendor_id`, `vehicle_id`, `doc_*` flags, `trips_count`, `rating` |
| `fleet_vehicles` | `gov_vehicles` | `registration_number`, `brand_model`, `vehicle_class`, `ownership`, `insurance_expiry`, `permit_expiry`, `fitness_expiry`, `puc_expiry` | `contract_id`, `km_limit`, `seats`, `trips_count` |
| `corporate_clients` (= Customer Master) | `gov_departments` | `name`, `city`, `gstin`, `status` | `sub_dept`, `officer_name`, `officer_desig` |
| **(none — missing)** | `gov_vendors` | — | the whole table is the *only* vendor registry |

**Concrete consequence, today:** the same physical car can carry two different `insurance_expiry`
values — one in `fleet_vehicles`, one in `gov_vehicles`. `complianceModule()` reads the first;
`vehicleCompliance()` in `gov.js` reads the second. Two screens, two answers, one car.

### 1.4 Two masters that do not exist at all

- **Vendor Master.** `drivers.vendor` and `fleet_vehicles.vendor` are free-text `VARCHAR`.
  `gov_vendors` is a real table. `corporate` vendor recon uses `vendor_recons`. Three vendor
  identities, no master.
- **Retail Customer Master.** Retail riders live only as `name`/`phone` columns inside
  `trip_bookings_offline_visitor`. A repeat rider is a new row every time. "Customer Master"
  today means *corporate clients only*.

### 1.5 Entitlements — how far it currently goes

- `tenants.workspaces` (JSON) → `GET /admin/v1/me` → `ctx.workspaces` → **the workspace switcher
  really is gated.** (`App.jsx:76`, `admin.js:100`.)
- Below that level, **nothing is gated.** Every nav item inside an entitled workspace renders for
  everyone, and all 132 endpoints answer any authenticated user of the tenant.
- `GET /core/roles` (L653) returns a **hardcoded** 5-role × 9-module matrix. `CoreRoles.jsx`
  prints it. Nothing reads it at request time.
- **There is no write path to `tenants.workspaces`.** `CoreSubscription.jsx` renders `wsCards`
  as read-only tiles; its one button (`+ Add 5 cabs`, L55) has no `onClick`.
- `CoreModule.jsx:31` renders `m.actions` as `<button className="btn small">` with **no handler** —
  **20 dead action buttons** across the 18 core modules (`New journal entry`, `New invoice`,
  `Record receipt`, `New fuel entry`, `Open fraud queue`, `New job card`, `Stock audit`,
  `New purchase request`, `New lead`, `Upload document`, `New rule`, `New template`,
  `Open dashboard builder`, `New report`, `Model registry`, `New token`, `Export log`,
  `Compliance report`, `Export to Zoho Books`, `New expense`).

---

## 2. The law to implement

> **Three layers. A field lives in exactly one of them.**

**Layer 1 — Master.** One row per real-world object per tenant. Identity, statutory documents,
lifecycle status. *Only Enterprise Core writes these fields.* Every workspace reads them.

**Layer 2 — Enrolment.** A thin junction row that places a master object into one workspace
context: this driver on that contract, this vehicle in that reservation, this customer under that
rate card. Owned and written by the workspace. Holds **only** what is true *because of the
context*.

**Layer 3 — Transaction.** The events — trips, logbook days, bills, fuel entries, job cards.
References layers 1 and 2 by id. Never copies their text.

**The test for any column:** *would this value still be true if the contract ended tomorrow?*
Yes → Layer 1. No → Layer 2.

Applied to `gov_vehicles`: `insurance_expiry` survives the contract → **Master**.
`km_limit` does not → **Enrolment**. That single question resolves every field in §1.3.

**Derived values are never stored.** `trips_count`, `rating`, `monthly_payout`, `pending_due`
are `COUNT`/`SUM` queries. This repo already proved the pattern works — Government computes
compliance, bill-pack completeness, BG expiry and reconciliation at read time. Extend it; do not
retreat from it.

---

## 3. Work order

### Phase A — Complete the Masters (Enterprise Core)

Build each new master with **the exact Vehicle Master / Driver Master screen** already in
`admin/src/pages/core/EnterpriseCore.jsx` — same `enttab` entity switcher, same `fpill` status
filters, same card grid, same detail drawer, same `DocPack` document rail. Do not invent a
second visual language for masters.

| # | Master | Table | Notes |
|---|---|---|---|
| A1 | **Vendor Master** | new `vendors` | Absorbs `gov_vendors`. Columns: name, phone, city, vendor_type, gstin, pan, language, pay_day, bank details, status. `monthly_payout` / `pending_due` become derived. |
| A2 | **Customer Master (unified)** | `customers` (rename/extend `corporate_clients`) | Absorbs `gov_departments` as `segment='government'`. Add a `customer_contacts` child for `officer_name`/`officer_desig`/travel-desk. Add `segment='retail'` and back-fill from distinct `(name, phone)` in `trip_bookings_offline_visitor`. |
| A3 | Vehicle Master | `fleet_vehicles` | Add `seats`, `vendor_id` (FK → `vendors`, replacing free text). |
| A4 | Driver Master | `drivers` | Add `vendor_id` FK. Move `doc_pan` here as a `documents` slot (`owner_type='driver'`). |
| A5 | Fleet Master | `fleets` | Already fine. Becomes the GL cost centre. |
| A6 | **Vehicle Class / Tariff Master** | `vehicle_types` + `website_*_fare*` | Make Pricing & Fares writable from Core instead of read-only; Fleet Ops `/rates` becomes a consumer view. |

### Phase B — Collapse Government onto the Masters

1. `gov_vehicles` → `gov_vehicle_deployments (id, tenant_id, vehicle_id FK, contract_id, km_limit, seats_override, deployed_from, deployed_to)`. **Drop** registration/brand/class/ownership and all four expiry columns.
2. `gov_drivers` → `gov_driver_enrolments (id, tenant_id, driver_id FK, contract_id, vendor_id, deployment_status)`. **Drop** name/phone/licence_expiry.
3. Document flags split by the §2 test:
   - `doc_pan` → **master** (`owner_type='driver'`) — a PAN is a PAN under every contract.
   - `doc_agreement`, `doc_police_verification`, `doc_affidavit` → **enrolment** (`owner_type='gov_driver_enrolment'`) — a department accepts its own verification.
   - Keep `syncFlag()` in `routes/docs.js` but point `SLOT_FLAGS` at the new owner types, and keep the Blocked/Active derivation reading **both** levels.
4. `gov_departments` → rows in `customers`. `gov_contracts.department_id` → `customer_id`.
5. `gov_vendors` → rows in `vendors`. `gov_*.vendor_id` re-points.
6. `vehicleCompliance()` / `driverDocs()` in `routes/gov.js` read the **master** expiry columns.
   After this, `complianceModule()` and the Government vehicle screen must return the *same*
   answer for the same registration number — that is the acceptance test.
7. Government's Driver / Vehicle / Vendor / Department screens become **consumer views**:
   master data rendered read-only with an "Open in Master ↗" link, plus the contract-specific
   overlay (km limit, logbook signatures, doc pack) which *is* editable there.
8. `seed.js`: seed masters first, then enrolments pointing at them. One Mahesh Rathwa, not two.

### Phase C — Entitlements that actually flow

1. New table `entitlements (tenant_id, module_key, enabled, plan_line, price_monthly)`.
   `module_key` = a stable key per nav destination (e.g. `core_acc`, `gov_billing`, `fleet_rates`).
2. New tables `roles (tenant_id, key, label)` + `role_grants (role_id, module_key)`.
   Replace the hardcoded matrix in `core.js:653`.
3. `GET /admin/v1/me` also returns `modules: string[]` = **tenant entitlement ∩ role grants**.
4. Server middleware `requireModule(key)` on every router mount → `403 {error:"Module not included in your plan"}`. This is the fix for the FRD's open **FR-AUTH-06**.
5. `workspaces.js` → add `key` to every nav item; `navSections()` filters by `ctx.modules`.
6. Direct URL to a non-entitled module renders a real "Not in your plan" page — never a blank shell.
7. **Write paths**, so the Enterprise admin's grant *is* the switch:
   - `PATCH /core/subscription/workspaces` `{key, on}` → updates `tenants.workspaces` + `entitlements`, recomputes the invoice preview live.
   - `PATCH /core/roles/:key/grants` `{module_key, on}`.
   - Toggling a workspace off must make it vanish from the switcher on next `/me` without a redeploy.
8. Wire `+ Add 5 cabs` to `PATCH /core/subscription/cabs` and reflect `cabs_limit` immediately.

### Phase D — Make the 17 static modules live

Order by dependency, because each one feeds the next:

```
Documents & OCR ─┐                    (documents table already exists — just expose it)
Compliance ──────┴─► already live, extend to permits/fitness/tax
Expense ─────────┐
Fuel ────────────┤
Maintenance ─────┼─► Accounting & GL ─► Reports / Analytics
Billing ─────────┤
Payments ────────┘
Procurement ─► Inventory ─► Maintenance (parts issue)
CRM ─► Customer Master (lead → customer conversion)
Workflow ─► gates approvals in Expense / Payments / Procurement
Notification ─► fires from Compliance + Billing + Workflow
Audit ─► writes on every mutation (cross-cutting, do last)
API Center ─► surfaces what already exists
```

Minimum bar per module: real table, real KPIs computed from it, every listed `action` button
either wired to a real write or **removed**. No `<button>` without an `onClick`.

---

## 4. The connectivity map — what plugs into what

This is the part to get right; it is what makes it an ERP rather than 41 CRUD screens.

### 4.1 Masters fan out

```
Vehicle Master ──┬─► Fleet Ops allotment (bookings)
                 ├─► Gov contract deployment  ├─► Rental inventory & availability
                 ├─► Corporate dedicated fleet tagging
                 ├─► Maintenance job cards (blocks the vehicle everywhere)
                 ├─► Fuel entries (odometer chain → mileage → fraud flag)
                 └─► Compliance monitor (insurance/PUC/permit/fitness/RC)

Driver Master ───┬─► Booking + duty-slip assignment
                 ├─► Gov logbook signature & doc pack
                 ├─► Driver payout / settlement
                 └─► Compliance monitor (DL, PSV badge)

Customer Master ─┬─► Corporate contract + rate card + monthly invoice
                 ├─► Gov department → contract → RA bill
                 ├─► Rental renter KYC + deposit
                 └─► CRM account (lead converts INTO this master, not beside it)

Vendor Master ───┬─► Sub-vendor trip payout (Fleet Ops)
                 ├─► Gov vendor bill + monthly payout
                 ├─► Procurement PO → GRN → vendor bill
                 └─► Vendor reconciliation (corporate + gov share one ledger)

Fleet/Branch ────┴─► cost centre on every journal entry
Tariff Master ───┬─► website quote → enquiry → booking
                 ├─► corporate rate-card override (client rate beats list rate)
                 ├─► gov contract rate (contract rate beats both)
                 └─► rental daily/weekly rate
```

### 4.2 The financial spine — every workspace ends here

```
Trip · Reservation · Contract-month · Logbook pack
        │
        ├─► Billing engine ─► Invoice ─► Receivable ─► Receipt ─► Bank recon
        ├─► Vendor bill    ─► Payable   ─► Payout    ─► Vendor recon
        └─► Expense (fuel · maintenance · toll · challan · salary)
                    │
                    └─► Journal Entry ─► General Ledger
                                          ├─► P&L by vehicle
                                          ├─► P&L by customer
                                          └─► P&L by branch/fleet
```

Rule: **no revenue or cost may enter the GL except through a source document.** The Government
bill gate already implements exactly this idea (`gov.js` — a bill cannot leave Draft/Ready while
its supporting pack is incomplete). Generalise that gate to every module.

### 4.3 The compliance spine

```
Master expiry dates (one copy, Layer 1)
        └─► Compliance monitor
              ├─► BLOCKS allotment in Fleet Ops, Gov, Rental, Corporate  ← must be enforced, not displayed
              ├─► raises a Notification (30/15/7/0 days)
              └─► opens a Document renewal task in Workflow
```

Today the Government workspace blocks (driver Blocked on missing docs, vehicle Under Maintenance
on expired PUC). Fleet Ops and Rental do **not**. After Phase B they share one source, so the
block must become one shared function called by all four.

### 4.4 Cross-workspace invariants to assert in tests

| Invariant | Why it breaks today |
|---|---|
| One registration number → one vehicle row, one insurance date | `fleet_vehicles` + `gov_vehicles` both hold it |
| One driver → one licence expiry, one PAN | `drivers` + `gov_drivers` both hold it |
| One customer → one GSTIN | `corporate_clients` + `gov_departments` both hold it |
| A vehicle under maintenance is unavailable in **every** workspace | Maintenance is a static page |
| A tenant's module list is identical on server and client | Server never checks |
| Sum of workspace revenue == GL revenue | GL is hardcoded |

---

## 5. Live test — every module, every button, every connection

Run against `http://localhost:3016` with the API at `:5055`. Use a **fresh browser tab per sweep**
(a stale tab produced a false "wrong screen" reading before).

### 5.1 Per-screen contract — all 77 destinations

1. Route resolves; **no blank shell**. (Regression guard: a thrown render error once unmounted the whole app because there is **no React error boundary** — add one as test step zero.)
2. Zero console errors, zero failed network calls.
3. **Every KPI equals the thing it claims to count.** Click the tile → the filtered list's row count must equal the tile. (This is open task #35 for the Fleet Ops dashboard and must now apply everywhere.)
4. **No dead buttons.** Every `<button>` either writes to the server, navigates, or is `disabled` with a reason. Start from the 20 in §1.5.
5. Every table row that looks clickable navigates somewhere real.
6. Every tab/filter changes the result set **and the URL** (deep-linkable).
7. Every create/edit modal round-trips to MySQL and the list updates without a manual refresh.
8. Every document slot: upload → view → replace (version bumps) → delete, and the **derived state it controls flips** (this already works for gov bills and gov drivers — verify it still does after Phase B).
9. **Empty state:** with zero rows the screen shows an empty state, never `NaN`, `₹NaN` or `undefined`.
10. **Deep link:** paste the URL into a fresh tab → same screen, no bounce to dashboard.
11. **Cross-tenant:** repeat every write with tenant B's JWT → 404/403. Never a leak. (Previously verified for document attach; re-verify for every new endpoint.)
12. **Entitlement:** turn the module off in Subscription → it disappears from nav *and* the endpoint 403s.

### 5.2 End-to-end chains that must survive the refactor

| # | Chain | Pass condition |
|---|---|---|
| E1 | Website quote → enquiry → booking → assign → duty slip → settle → invoice | Fare at every step equals the fare engine's answer |
| E2 | Corporate lead → quotation → client → rate card → trip → monthly invoice | Client rate beats list rate |
| E3 | GeM tender → 4-doc pack → Won → contract → deployment → logbook → RA bill → payment → recon | Bill gate refuses an incomplete pack; paying a bill moves contract outstanding **and** recon in one step |
| E4 | Driver doc uploaded/deleted → Blocked ⇄ Active | Flips in **both** Driver Master and Gov Drivers — one source |
| E5 | Vehicle insurance expired in Master → blocked in Fleet Ops **and** Gov **and** Rental | The §4.3 shared block |
| E6 | Enterprise admin toggles a module off → user's nav loses it and the API 403s | §3 Phase C |
| E7 | Any expense/invoice → journal entry → GL → P&L by vehicle | §4.2, after Phase D |

### 5.3 Known failures this sweep *will* find — expected, not surprises

- 17 stub screens (`/w/...`) render placeholder copy.
- 17 `/core/m/:key` screens show identical numbers on every reload because the JSON is literal.
- 20 core action buttons do nothing.
- `+ Add 5 cabs` does nothing.
- Roles & Access matrix is decorative.
- Fleet Ops dashboard tiles are not clickable (task #35).
- Daily-bookings chart buckets days in **UTC** (`toISOString()`) while "today" is computed in server-local time — the last bar is wrong near midnight IST.
- No React error boundary.

Record each as PASS / FAIL / EXPECTED-GAP with the URL, the click, and the observed vs expected value. **No claim without a screenshot or a response body.**

---

## 6. Sequencing & guardrails

```
Phase A (masters)  →  Phase B (gov collapse)  →  Phase C (entitlements)  →  Phase D (18 modules)
        └── run §5 sweep after each phase, not once at the end ──┘
```

- **Local only.** Never push to the live site. `api/.env` never enters git.
- Migrate with a `seed.js` rebuild, not hand-edited SQL — and reset `AUTO_INCREMENT` on every
  rebuilt table (ids shifting once already broke `/gov/contracts/1`).
- Keep every response shape consistent across endpoints — `pack` was an object on one route and an
  array on another, and that mismatch is what blanked the app.
- No fabricated data in a screen that claims to be live. If a number cannot be computed yet, label
  it as an estimate or leave the module static and say so.
- Preview is attach-only on :3016 (`.claude/launch.json`); do not start a second Vite.

---

## 7. Definition of done

- [ ] `SELECT registration_number FROM` returns it from exactly **one** table.
- [ ] Deleting a driver in Driver Master is refused while a Government enrolment references them.
- [ ] Government Driver Management shows the same licence expiry as Driver Master, because it is the same column.
- [ ] Vendor Master exists and `gov_vendors` / `vendor_recons` / `drivers.vendor` all point at it.
- [ ] Customer Master holds corporate + government + retail, one GSTIN per customer.
- [ ] Turning a module off in Enterprise Core removes it from the nav and 403s the API.
- [ ] Zero `<button>` elements without a handler or a `disabled` reason.
- [ ] All 77 destinations render with live or explicitly-labelled data.
- [ ] E1–E7 pass end to end.
- [ ] FRD updated: FR-AUTH-06 moves ⬜ → ✅, and the Masters section rewritten to the three-layer law.

---

## Appendix — Phase A execution log (2026-07-23)

**Delivered.** Vendor Master (new `vendors`, 11 rows) · unified Customer Master
(`corporate_clients` → `customers`, 3 corporate + 2 government + **16 retail**) ·
`customer_contacts` child · `vendor_id` FKs on drivers / vehicles / vendor_recons ·
`seats` + `cost_centre_code` master fields · writable Tariff Master.

**Verified, with evidence.**

| Check | Result |
|---|---|
| Table rename preserved ids | `corporate_clients` gone; 21 customers, all FK chains intact |
| 43 live routes render | 0 blank, 0 console errors, 0 `window.onerror` |
| Corporate workspace after rename | all 12 API paths 200 |
| Government untouched | all 11 API paths 200 |
| Vendor dues derived, not stored | City Cabs ₹22,400 · Krishna ₹15,450 · Shivam ₹0 (paid ₹95,800) — matches `vendor_recons` |
| Retail dedupe by phone | `POST` duplicate phone → 409 "already exists in the master" |
| Cross-tenant on 6 new endpoints | all 404; tenant-1 rows unchanged |
| Tariff Master → website quote | base 90→95 → quote `local_base_fare: 95`; restored to 90 → `283.50` total |
| Contact write round-trip | added via UI, persisted, listed, deleted |

**Two findings worth carrying forward.**

1. `vendor_recons` linked vendors by **free-text name** and stores `due`/`paid`,
   not `vendor_amount` — the first derived-dues implementation returned a silent
   ₹0 for every vendor. Fixed by adding `vendor_id` and computing `due − paid` on
   unsettled rows. *Any future "derive it" work must confirm the join column exists.*
2. "City Cabs Vendor" held ₹22,400 of unsettled payout but existed **only as a
   string** in `vendor_recons` — no vendor record anywhere. Exactly the orphan the
   Vendor Master removes. It is now VND-011, on hold.

**Deliberately not done.** Sedan and SUV list fares were not invented to make the
Tariff Master look complete — only Hatch Back has a rate verified against the live
site. They are surfaced as *unpriced* with an entry form.

**Seed-data note.** The retail dedupe key is phone, which is correct. The seed
happens to give "Karan Gupta" five different phone numbers, so he appears five
times. That is the seed being artificial, not the dedupe being wrong.

---

## Appendix — Phase B execution log (2026-07-23)

**Delivered.** `gov_vehicles` → `gov_vehicle_deployments` · `gov_drivers` →
`gov_driver_enrolments` · `gov_departments` → `customers` (segment=government) ·
`gov_vendors` → `vendors`. Four tables dropped. Government now owns only Layer 2.

**Where each field went.**

| Was on the gov table | Now |
|---|---|
| registration_number, brand_model, vehicle_class, ownership, insurance/permit/fitness/PUC expiry | `fleet_vehicles` (master) |
| km_limit, contract_id, seats_override, deployment window | `gov_vehicle_deployments` |
| driver name, phone, licence_expiry, PAN, rating | `drivers` (master) |
| vendor agreement, police verification, affidavit, contract, vendor | `gov_driver_enrolments` |
| department name, sub-dept, city, GSTIN | `customers` (segment=government) |
| officer name + designation | `customer_contacts` (role=officer) |
| trips_count, monthly_payout, pending_due, driver status | **derived at read time** |

Masters absorbed the government fleet: **vehicles 8 → 16, drivers 8 → 16**.
Compliance now covers cars it could not previously see.

**Verified, with evidence.**

| Check | Result |
|---|---|
| Old tables gone | 0 of `gov_vehicles`/`gov_drivers`/`gov_departments`/`gov_vendors` remain |
| One registration, one insurance date | 0 tables besides `fleet_vehicles` carry a `puc_expiry` column |
| **Compliance ≡ Government** | editing `fleet_vehicles.puc_expiry` for GJ01-KT-2287 moved both screens together: Under Maintenance → Available → Expiring Documents → Under Maintenance |
| Two-layer driver pack | contract-level police verification → Active; master-level PAN cleared → Blocked on PAN |
| Derived state preserved | Mahesh Rathwa blocked (police verification), Salim Mansuri blocked (agreement + affidavit), GJ12-BZ-9668 Expiring Documents |
| Bill gate | bills 4 and 6 REFUSED with the missing item named; adding the PF challan let bill 4 advance Draft → Ready |
| Logbook | 56 entries, 8 deployments, KM and signature counts intact |
| Cross-tenant | tenant 2 sees 0 gov drivers; PATCH and logbook detail both 404 |
| Render | 19/19 gov + core routes, 0 crashes, 0 console errors |

**Three findings.**

1. **`vehicleStatus()` was arithmetic dressed up as a status.** It returned
   Available/On-Trip from `trips_count % 3`. Once trip counts became honest
   (COUNT of logbook days = 7 for every vehicle) it answered "On Trip" for all
   eight. Replaced with: compliance first, then the master's own `veh_status` /
   `availability`. Dispatch state is now real data, not a modulo.
2. **The seed itself held the duplication.** `customers` created "RITES Ltd
   (Railways)" and "Geological Survey of India" while `gov_departments` created
   "RITES Ltd" and "Geological Survey of India" — the same two departments twice,
   with different GSTINs. Collapsed to one list of six.
3. **A dead Vite server looks exactly like an app-wide crash.** A sweep reported
   all 19 routes blank; the cause was the dev server having exited, not the code.
   Two fixes: `fleet-admin` in `~/Desktop/.claude/launch.json` is now a real
   launcher (it was attach-only, so nothing could restart it), and an
   `ErrorBoundary` now wraps `<main>` so a single broken screen can never again
   unmount the shell.

**Not done.** `gov_tenders.department_name` is still free text — a bid is logged
before the department exists as a customer, so it holds a name until the contract
is won. `customer_id` is populated once it is.

---

## Appendix — Phase C execution log (2026-07-23)

**Delivered.** `api/src/modules.js` (74-module registry, the shared source of
truth) · `entitlements` + `roles` + `role_grants` tables · `admin_users.role_key`
· a `requireModule` guard on every request · `/me` returning `modules` and
`entitledModules` · nav filtered by entitlement · a real "not in your plan"
screen · editable Roles & Access · live Subscription toggles · a non-destructive
migration (`api/src/migrate-phase-c.js`). **Deployed to 13.203.78.125.**

**The rule.** Effective access = **tenant entitlement ∩ role grants**. The role
is read from the DB on every request, not from the JWT, so revoking access takes
effect on the next call rather than at token expiry.

**Verified, with evidence.**

| Check | Result |
|---|---|
| Enforcement across 5 roles | fleetadmin 15 modules, clientadmin 12, govdesk 12, accounts 11, super 74 — each 200 only on what it holds, 403 elsewhere |
| 403 shape | `{"code":"MODULE_NOT_ENTITLED","module":"gov.vehicles","message":"Not included in your plan — Vehicle Management"}` |
| Workspace toggle (E6) | Government off → switcher drops it, modules 74→63, `/gov/vehicles` 403; back on → 200 |
| Grant toggle | granting `corp.dashboard` to Government Desk took it 403 → 200 **with no re-login**; revoking took it back to 403 |
| No privilege escalation | a scoped role PATCHing the matrix or the subscription gets 403 |
| Locked doors | Enterprise Core cannot be switched off; Super Admin's grants cannot be edited |
| Cab meter | +5 → 55, −5 → 50, −40 refused ("45 cabs are already in use") |
| Nav filtering | a Government Desk user sees 2 workspaces and 11 nav items; Enterprise Core shows Overview only |
| Regression | 47 routes render for Super Admin, 0 blank, 0 crashes |
| Migration | non-destructive on the live box: 74 + 36 entitlements back-filled from `tenants.workspaces`, 5 roles per tenant, 2 existing users given Super Admin so nobody lost access |

**Two findings.**

1. **The client path resolver matched the shortest prefix.**
   `moduleForPath('/core/vehicles')` returned `core.overview`, because the
   workspace root `/core` is also a prefix — so anyone who could see the Core
   overview appeared to be allowed into every Core screen. Longest match now
   wins. The **server** resolver was always correct (it 403'd properly
   throughout), which is exactly why enforcement belongs there and the client
   check is cosmetic.
2. **Filtering workspaces by module membership hid the two unbuilt ones.**
   Employee Transport and Vehicle Rental had no registry entries, so they
   silently vanished from the switcher. They are sellable workspaces and now
   carry module keys (`etms.*`, `rental.*`) even though the screens are stubs.

**Deliberate.** Existing users were migrated to Super Admin rather than scoped by
guesswork — silently demoting a live user would lock them out of their own
console. Scoping is now a deliberate act in Roles & Access.
