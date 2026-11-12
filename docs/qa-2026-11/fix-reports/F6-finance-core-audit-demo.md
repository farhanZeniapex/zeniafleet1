## Report: Finance, Enterprise Core, docs, audit, platform, demo tenant, deploy headers (API port 5066)

All three repo suites pass on 5066 (details in C). The audit trail, invoice register, demo tenant and nginx config are built. Nothing touched production. Two things need someone else: the audit calls in files I don't own (D), and the nginx changes, which are config only and must be applied by hand on each server (runbook steps).

### A) Findings in scope

| ID | Status | Where | What changed |
|---|---|---|---|
| P1-11 / T15 | FIXED | `invoice-engine.js` (`defaultGstPct`, `priceDoc`, `issueDraft`) | A line with no GST rate now takes the client rate, then the tenant rate, then 5%. An explicit 0% is still allowed. Issuing a tax invoice to a GSTIN client with zero GST and no RCM is refused (400). `invUtil.jsx` / `InvoiceEditor.jsx` preview uses the same default. |
| Rule 7 (invoices) | FIXED | `invoice-engine.js` | Issue re-reads the draft under a row lock and refuses a second issue (409). `recordPayment` re-checks the balance on the locked invoice row. |
| Gov extra (coordinator) | FIXED | `invoice-engine.js` (`govLabel`, `govCycleFor`, `assertGovLineAllowed`, `syncGovLine`) | Month label is normalised with `normaliseMonthLabel` (raw label still matched for older rows). A second invoice on a cycle needs `allow_second`. Gross must be above 0. The check runs before the invoice number is allotted. `InvoiceView` issue dialog has a "Second invoice for this month" tick box. `invoices.js` `nextPeriod()` checked: it sorts by `period_to DESC`, so it follows the latest cycle that has a `period_to`. No change needed. |
| P1-12 / T31 | FIXED | `docs.js` (`callerModules`, `holdsAny`, `mayRead`, `syncOwnerDate`) | Pushing a document's expiry onto the driver or vehicle master needs that master's module. If the caller lacks it, the document is saved, the master date is left alone, and the response carries `master_date.synced:false` with a message. A user with no document-manager module can only list, link or download documents of owner types their modules cover. The `/expiring` list is filtered the same way. |
| P1-13 / T37 | FIXED | new `services/audit.js`; calls added in `core.js`, `finance.js`, `invoices.js`, `docs.js`, `settlement.js`, `money.js`, `settings.js` | One append-only `audit_log` table, created on first use. It records before/after JSON, actor, role, IP and time, and redacts secrets. Covered: masters create/edit/deactivate/assign/merge/delete, users, roles, grants, every settings write, expenses, pay, cancel, recurring, wallet, journals, opening balances, chart of accounts, bank import/auto-match/match/unmatch/ignore, GST lock, ledger rebuild, invoice draft/edit/discard/issue/payment/note/advance, document upload/replace/edit/verify/reject/delete/date-sync, Settlement Book, money ledger. The Audit Logs module (`core_audit`) now reads this table, with filters for actor, record type, record id and dates. |
| P1-14 / T22 | FIXED | `finance.js` `PATCH /bank/:id` | Inside a transaction with row locks: the target must exist in the tenant for its type, otherwise 404. A second link to the same target gets 409 unless `force:true`. Linking a credit line to money-out (or the reverse) needs `force`. |
| P1-18 / DM1 | FIXED (local) | `demo-data.js` (new `zenia_demo` seeder), `repair/qa-2026-11-demo-tenant.js`, `deploy/runbooks/demo-tenant.md` | Tenant #999990 `zenia-demo` was created through `tenant-onboard.createTenant` (the Control Center path) and seeded with the full A7 section D set. Host `demo.zeniafleets.com` plus `client-demo.zeniafleets.com` map to it. |
| CC15 / A7 #4 / CC20 | FIXED | `core.js` `sc()` + router guard; `needTenant` on `invoices.js`, `docs.js`, `zoho.js`; `apps.js` | Platform staff with no tenant now get 400 TENANT_REQUIRED on every core read and write. `sc()` refuses instead of returning all tenants. |
| A7 #5 | FIXED (local) | as P1-18 | |
| SEC5 / A7 #7 | FIXED (config only) | new `deploy/nginx-security-headers.conf`, `-control.conf`; `provision.sh`, `deploy.sh`, both control confs | Adds HSTS, nosniff, X-Frame-Options, Referrer-Policy, Permissions-Policy, `server_tokens off` and a CSP. The CSP host list comes from grepping index.html, src and dist: Google Fonts, Razorpay checkout and API, customerapi.pulpitcabs.com, Google map frames, S3, Google sign-in form. The include is placed at server level and inside every location that has its own `add_header`. |
| SEC9 | FIXED (config only) | new `deploy/nginx-spa-hygiene.conf` | Real `robots.txt` (Disallow all). A missing file with an extension returns 404 instead of the SPA shell. API, widget and assets paths are excluded. |
| P3 isMaster (A6 #18) | FIXED | `finance.js` `isMaster` | Async, re-reads role, status and tenant from the DB. All 7 call sites now await it. Customer delete and merge in `core.js` use `callerIsAdmin` too. |
| A6 #18 Zoho lookup | FIXED | `settlement.js` | All 4 `zoho_invoices` lookups are now tenant scoped. |
| A6 #18 doc read by user with no modules | FIXED | as P1-12 | |
| A6 #18 DOC_STORAGE drift, 30-day partner tokens | NOT FIXED | env / auth.js | Not my files. |
| T32 / T33 / A6 #5 | FIXED | `core.js` `checkMaster` + `docstore.cleanDate` | Bad expiry dates on driver/vehicle create and PATCH get 400 with the field name. `cleanDate` moved into docstore and also rejects roll-over dates like 2026-02-31. |
| T34 / A6 #11 | FIXED | `core.js` `checkMaster`, `duplicatePhone` | Status whitelists for drivers, vehicles, vendors and fleets. Seats must be 1 to 100. Rate fields must be 0 or more. A past expiry date is saved but returned as a warning, which the edit modal shows. Duplicate driver phone gets 409 with `existing_driver_id` (compared on the 10-digit number; on PATCH only when the phone changes). Existing registration de-duplication kept. |
| T36 / A6 #13 | FIXED | `core.js` `vendorRow` | Bank account and IFSC show as `****1234` unless the caller is an admin (list, picker and detail). A masked or unchanged value sent back from the edit form is ignored. A non-admin changing bank details gets 403. |
| Deactivate + events | FIXED | `core.js` | New `POST /core/drivers/:id/deactivate` and `POST /core/vehicles/:id/deactivate` (unlink the pair, audit, emit `core.driver_deactivated` / `core.vehicle_deactivated`). The same events fire when PATCH moves a status away from active. Driver create emits `core.driver_onboarded`. Docs emit `core.document_uploaded`, `core.document_verified`, `core.document_rejected`. Status selects in `EnterpriseCore.jsx` gain "inactive". |
| A6 #10 / P2 mock modules | FIXED | `core.js` (`LIVE_MODULES`, `previewModules`), `CoreModule.jsx`, `coreui.jsx`, `workspaces.js`, `App.jsx` | 13 modules now read real data: Accounting & GL, Billing, Payments, Expense, Fuel, Maintenance, CRM, Compliance, Documents, Notifications, Reports, API Center, Audit. 5 have no data source and return `mock:true`: Inventory, Procurement, Workflow, BI, AI. Those show a "Preview: sample layout, not your data" banner with every action disabled and labelled "Coming soon", plus a "Preview" tag in the sidebar. Live module actions are working links. |
| core_comp literals | FIXED | `core.js` `complianceModule` | Vehicle and driver compliance % computed from real expiries; all 5 vehicle papers counted. GSTR-1 status read from the Finance GST lock marks. GSTR-3B and TDS show "Not tracked in Zenia". |
| T44 (P3) | FIXED | `core.js` | One expiry window (30 days) in Overview, Compliance and Documents. |
| T43 / A6 #14 | FIXED | `invoices.js` (`registerRows`, `GET /invoices/register`, `?register=1` or `segment=rental|retail|all` on `GET /invoices`), `InvoicesHome.jsx` | One list across corporate, government (engine invoices plus legacy `gov_invoices` lines with no `document_id`), rental and retail, normalised to: id, segment, number, date, client, taxable, gst, total, received, status, link. Segment tabs added on the Invoices screen. The existing `invoices` response shape is unchanged. |
| A6 #12 / T39 | PARTIAL | `apps.js`, `AppsConsole.jsx` | New duplicates are blocked. Existing phone collisions (driver/driver and driver/ETMS employee) show as a to-do card on the App Console. The identity resolver itself is not my file. |
| T35 (P3) | FIXED | as deactivate | |
| docstore extension rule (coordinator) | FIXED | `docstore.js` `validate` | Program and script extensions refused anywhere in the filename. Files starting with `MZ` bytes refused. Name/content mismatch refused (any image name with any image bytes is still fine). Unknown extensions refused. |
| ledger dates (coordinator) | FIXED | `ledger.js` | The 6 `toString().slice(0,10)` date calls now use `dOf()`. `dOf` passes YYYY-MM-DD through unchanged and converts timestamps to the India calendar day. |
| Topbar bell (coordinator) | FIXED | `App.jsx` `NotificationBell` | Reads `/notify/inbox` (accepts `messages` or `items`). Unread count adds to the badge. "Mark all read" and per-item read wired. Polls every 60 s only while the tab is visible. |
| Route Planning nav | FIXED | `workspaces.js` | Renamed "Route Planning (manual)" with the Preview tag. |
| Input validation extras | FIXED | `finance.js`, `money.js`, `core.js` | Expense GST/TDS cannot be negative and TDS cannot exceed the bill. Dates checked on pay and wallet. `recon_status` whitelist. Customer segment and credit-days validated. Driver must exist before `/core/assign`. |
| Rule 7 money (finance) | FIXED | `finance.js` | Expense pay and wallet each run in a transaction with a row lock, with the audit row written inside it. |

### B) Before / after (re-run on 5066)

| Test | Before (QA report) | After |
|---|---|---|
| T15 | Tax invoice issued at 0% GST, reported in GSTR-1 at 0% | Lines with no rate: INV2627C035 issued at subtotal 1000, GST 50 (CGST 25 + SGST 25), total 1050. Explicit 0% to the GSTIN client: 400 "QA-TEST Corp Pvt Ltd is GST registered…" Paying ₹1 more after full payment: 400 "only ₹0 is due". |
| T22 | Duplicate and dangling links all returned 200 | Link 7367 to expense_pay 2: 200. Link 7368 to the same: 409 "already matched to bank line #7367". Link to id 999999: 404. Same link with `force`: 200. |
| T31 | Limited user upload 200 moved driver 993's DL expiry to 2030; file download 200 | User with `corp.clients` only: upload 200 with `master_date.synced:false`, driver 993 `dl_expiry` unchanged (2030-01-01 before and after). User with no document module: download 403, list 403, PATCH 403. Admin download 200. |
| T32 | Hung (curl exit 28) | `dl_expiry` "soon" and "31/07/2026" both 400 with a specific message |
| T33 | Hung | `insurance_expiry` "31/07/2026": 400 |
| T34 | Bogus statuses, -3 seats and a duplicate phone all stored | Driver status bogus 400; vehicle status bogus 400; seats -3 400; duplicate phone 9000000014: 409 (points to driver #993); insurance 2020-01-01 saved (200) with a warning |
| T36 | Full bank account and IFSC shown to a limited role | Limited role: `****7389` / `****1234` in list and detail; changing bank: 403; admin sees `67047389` / `HDFC0001234` |
| T37 | 0 audit rows for about 40 mutations | `audit_log` filled (55 rows, 26 action types during these tests). Audit Logs screen shows real events. Filter `entity_type=bank_txn&actor=Admin`: 5 rows. |
| T43 | Invoices screen read `corporate_invoices` only | Register "all": corporate 11, government 500+ (the legacy ledger lines), rental 0, retail 16, with per-segment totals |
| CC15 | Platform token `POST /core/customers` hung 20 s | 400 TENANT_REQUIRED. Unscoped driver read: 400. With `?tenant_id=1`: 200. `/invoices` unscoped: 400. |
| Concurrency (extra) | n/a | 3 parallel pays of ₹1000 on a ₹1000 bill: 1 succeeds, 2 refused, paid 1000. 3 parallel ₹500 wallet recoveries on ₹500 owed: 1 succeeds. |
| Deactivate events (extra) | n/a | Rows queued in `notif_outbox` for `core.driver_deactivated` and `core.vehicle_deactivated`. `core.document_uploaded` and `core.driver_onboarded` also queued. |

### C) Repo suites (`QA_BASE=http://localhost:5066`)

| Suite | Result | Baseline |
|---|---|---|
| `suite.js` | 44 cases: 42 pass, 0 fail, 2 skip | 43 pass, 1 fail |
| `masters.js` | 62 cases: 61 pass, 0 fail, 1 warn (LNK-40, also in the baseline) | 59 pass, 1 fail, 2 warn |
| `rbac.js` | 8 / 8 pass | 8 / 8 |

- `test-route-guard.js`: ok, all 687 admin routes mapped.
- `test-control-center.js` fails with "tenant id counter at 999991, cannot move to 999980". QA tenants 999988 and 999989 already sat above that range before my work; the demo tenant 999990 adds one more. This is a test-fixture problem.

### D) Requests for other owners

1. **`audit.log` calls in files I don't own.** Add `const audit = require("../services/audit");` to each file, then call it after the change (pass `transaction: t` when inside one):
   - `corporate.js` pay-driver: `await audit.log(req, { action: "corp.pay_driver", entity_type: "corporate_trip", entity_id: trip.id, before: { vendor_paid: prevPaid, status: prevStatus }, after: { vendor_paid: trip.vendor_paid, status: trip.status, payment_id: pay.id, amount, reference }, transaction: t });`
   - `corporate.js` receive-payment: `await audit.log(req, { action: "corp.receive_payment", entity_type: "corporate_trip", entity_id: trip.id, before: { client_received: prev }, after: { client_received: trip.client_received, amount, reference }, transaction: t });`
   - `corporate.js` status PATCH: `await audit.log(req, { action: "corp.trip_status", entity_type: "corporate_trip", entity_id: trip.id, before: { status: from }, after: { status: to, reason } });` (same pattern for `/assign` as `corp.trip_assigned`)
   - `admin.js` pay_driver: `await audit.log(req, { action: "fleet.pay_driver", entity_type: "booking", entity_id: booking.id, before: { driver_paid: prev }, after: { driver_paid: booking.driver_paid, mode, ref }, transaction: t });`
   - `admin.js` settlement: `action: "fleet.settlement", entity_type: "booking"`, after `{ settlement_id, amount, mode }`
   - `admin.js` refunds: `action: "fleet.refund", entity_type: "booking"`, after `{ refund_id, amount, status }`
   - `gov.js` payouts and receipts: `action: "gov.payout"` / `"gov.receipt"`, `entity_type: "gov_contract"`, `entity_id: contract.id`, after `{ id, amount, tds, cycle_id }`
   - rental settle / deposit: `action: "rental.settle"` / `"rental.deposit"`, `entity_type: "rental_booking"`, after `{ settlement_id | deposit_id, amount }`
   - `etms.js` billing: `action: "etms.billing_run"`, `entity_type: "etms_invoice"`, after `{ trips, total }`
2. **`modules.js`:** please export `DOC_MANAGERS`; `docs.js` keeps a mirror copy until then. Rename the `core_docs` label to "Documents" (no OCR exists; the nav already says "Documents"). The new `/core/{drivers,vehicles}/:id/deactivate` routes are already covered by the existing core regex.
3. **`admin.js`:** please export `effectiveModules`; `docs.js` reimplements the same logic and reuses `req._modules` when the guard has already set it.
4. **ETMS identity resolver:** bind each phone to one identity. My part only blocks new duplicates and lists the existing ones.

### E) Repair scripts

- **`api/src/repair/qa-2026-11-core.js`** (dry run default, idempotent; applied on local). It found and fixed:
  - driver #994 status "bogus", set to pending
  - vehicle #1770 status "bogus", set to inactive; seats -3, set to NULL
  - the `audit_log` table, ensured
- It reports only, for a person to decide:
  - 5 duplicate driver phone groups (990/992, 993/995, 190/195, 1004/1006, 996/998)
  - 0 dangling or duplicate bank matches
  - 2 issued 0% tax invoices to GSTIN clients: INV2627C005 (Patel Infrastructure) and INV2627C026 (QA). These need a credit note and re-issue, never an edit.
- The second dry run shows nothing left to write.
- **`api/src/repair/qa-2026-11-demo-tenant.js`** (dry run default, idempotent). On local, `--apply` created tenant #999990 on the enterprise plan (6 workspaces, 77 modules). Batch #88 holds: 3 vendors, 8 vehicles, 8 drivers, 5 customers, 12 corporate trips (3 billed on one issued invoice; its PDF returns 200), 6 rate cards, 2 client users, 10 bookings, 2 vendor bills, 1 recon, 1 gov contract with 3 cycles and 3 invoices, 1 ETMS site with a shift, 4 employees and 4 roster rows, 2 rental bookings. Branding for both demo hosts returns "Zenia Demo Fleets". The re-run reports "already" for all three steps.
- **Local demo credentials:** the first run's printed password was overwritten in the output file, so I reset the console admin locally. Credentials are in `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/core5066/demo-apply.txt`.
- **Production steps** (DNS records, nginx `server_name` additions for `demo.zeniafleets.com` and `client-demo.zeniafleets.com`, certbot, header snippet install) are in `deploy/runbooks/demo-tenant.md`. Not run.

### F) Files changed

Paths are relative to `/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/`. Diff any file with `diff -ru <baseline>/<path> <repo>/<path>`.

- **Modified API:** `api/src/routes/{core,finance,invoices,settlement,money,docs,settings,zoho,apps}.js`, `api/src/services/{invoice-engine,docstore,ledger,demo-data}.js`
- **New API:** `api/src/services/audit.js`, `api/src/repair/qa-2026-11-core.js`, `api/src/repair/qa-2026-11-demo-tenant.js`
- **Admin:** `admin/src/App.jsx`, `admin/src/workspaces.js`, `admin/src/pages/core/{CoreModule,coreui,EnterpriseCore}.jsx`, `admin/src/pages/invoices/{InvoicesHome,InvoiceView,InvoiceEditor,invUtil}.jsx`, `admin/src/pages/apps/AppsConsole.jsx`
- **Deploy, modified:** `deploy/provision.sh`, `deploy/deploy.sh`, `deploy/one-platform/b/zenia-control.conf`, `deploy/control-center/nginx-control.conf`
- **Deploy, new:** `deploy/nginx-security-headers.conf`, `deploy/nginx-security-headers-control.conf`, `deploy/nginx-spa-hygiene.conf`, `deploy/runbooks/demo-tenant.md`

The JSX was syntax-checked with esbuild, not built. QA-TEST rows created: drivers 1013 (now deactivated), vehicle 1785 (now deactivated), document 801, invoice 95 plus receipt 38, expense 6 plus payment 3, wallet txn 7. Bank line 7367 is left matched to expense_pay 2. The API is still running on 5066.