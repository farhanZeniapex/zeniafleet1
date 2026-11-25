# ZeniaFleets local QA audit — 13 Nov 2026

## Scope and safety

- Target: local stack only (`MySQL :3307`, `API :5055`, `Admin :3016`).
- Production was not logged into and no production write, payment, SSH or deploy was performed.
- Source code was not changed. Local `api/.env`, dependency folders and QA data are runtime setup only.
- The repository's QA harness was run with seeded credentials and local dummy/throwaway data.
- Notification providers remained non-live/dry-run; no real recipient was contacted.

## A. Feature inventory

| Area | Current evidence | Readiness |
|---|---|---|
| Auth/RBAC/route guard | 4/4 baseline auth cases passed; 687 admin routes mapped by guard; role and auth-resolver suites passed | REAL |
| Fleet Ops retail / website | Fare cards, local/rental quote, enquiry capture and admin screens passed; round-trip fixture and local payment-gated booking failed | PARTIAL |
| Corporate | Proforma/lead suite: 31/31 passed; core baseline booking createOrder did not create a booking in local mock configuration | PARTIAL |
| Government | Contract reports: 403/403 assertions passed; baseline government endpoints answered | REAL for tested reports; migration data still needs audit |
| Employee Transport | Current direct suites blocked by stale hard-coded absolute require path in test files; no fresh end-to-end verdict | BLOCKED |
| Vehicle Rental | Lifecycle, KYC, availability/race, analytics, locations/GPS, onboarding/compliance, finance, SaaS config, partner network and security R7 suites passed; handover/return/settle/customer/owner/security direct suites blocked by same stale path | PARTIAL |
| Enterprise Core | Company-details 72/72 and getting-started 63/63 passed | REAL |
| Finance | Baseline admin/ledger surfaces passed; proforma and government report checks passed | REAL for tested paths |
| Apps / tenancy | Auth resolver 24/24 passed; tenancy provisioning started but did not complete the full assertions before the local test process exited, with throwaway DBs cleaned | BLOCKED / PARTIAL |
| Notifications | Catalogue/sweep/validation portions passed; provider mode/driver, test-send and recipient resolution had failures in `test-notify.js`; control-center-notify 265/265 passed | PARTIAL |

## B. Executed test cases and evidence

### Baseline black-box suite

Command: `node src/qa/suite.js` after migrations and seed.

| Run | Total | PASS | FAIL | Evidence |
|---|---:|---:|---:|---|
| 13 Nov 2026 local baseline | 44 | 37 | 7 | [qa-2026-11-13-05-29-44.md](../../api/qa-reports/qa-2026-11-13-05-29-44.md) |

Reproducible baseline failures:

1. `WEB-02` — round-trip Delhi–Jaipur returned no `Sedan` card; assertion at `api/src/qa/suite.js:154-156`. Fix: ensure the seeded/default vehicle-rate card set includes the expected Sedan class for round-trip pricing, or make the fixture use an actually seeded class.
2. `WEB-07` / `FB-01` — local `createOrder` did not create a booking; flow at `api/src/qa/suite.js:246-258`. Fix: run the local QA server with an explicit mock-payment flag, or mark payment-gated booking as SKIP instead of FAIL when mock mode is disabled.
3. `ST-01` — state-card count was `0` instead of `36`; migration logged “no default rate card found” at `api/src/migrate-state-rates.js:71-85`. Fix: seed the default outstation card before cloning per-state cards.
4. `ST-02` — Gujarat review/provenance assertion failed because state cards were absent; assertion at `api/src/qa/suite.js:292-304`. Fix: run state-rate seeding first, then assert review metadata.
5. `ST-05` — rate isolation test could not read Sedan IDs because MH/GJ/RJ cards were absent; test at `api/src/qa/suite.js:339-357`. Fix: same prerequisite: seed state cards before exercising PATCH isolation.
6. `ST-07` — `PATCH`/review for KL returned `404 No rate card for KL`; route guard at `api/src/routes/admin.js:2960-2974`. Fix: create the missing KL card through the state-rate migration/seed path before review.
7. `WEB-07` cascaded into `FB-01`; no separate product failure was claimed beyond the payment configuration issue.

### Targeted suites

| Suite | Result | Evidence |
|---|---|---|
| Route permission guard | PASS — all 687 routes resolved | `api/src/test-route-guard.js` output |
| Website payment | 10 PASS / 7 FAIL | `api/src/test-website-payment.js`; failures mainly payment configuration/provider setup and mock-production guard expectations |
| Corporate proforma/leads | PASS — 31/31 | `api/src/test-proforma-leads.js` |
| Government reports | PASS — 403 checks | `api/src/test-gov-reports.js` |
| Notifications | 33 PASS / 9 FAIL | `api/src/test-notify.js`; provider config, dry-run/test-send and contact setup failures |
| Control Center notify | PASS — 265 assertions | `api/src/test-control-center-notify.js` |
| Company details | PASS — 72 checks | `api/src/test-company-details.js` |
| Getting started | PASS — 63 checks | `api/src/test-getting-started.js` |
| Auth resolver | PASS — 24 checks | `api/src/test-auth-resolver.js` |
| Phone matching | 9 PASS / 2 FAIL | `api/src/test-phone-match.js`; spaced-phone matching assertions failed |
| Rental lifecycle | PASS | `api/src/test-rental-lifecycle.js` |
| Rental KYC | PASS | `api/src/test-rental-kyc.js` |
| Rental availability/race | PASS | `api/src/test-rental-avail.js` |
| Rental reports | PASS | `api/src/test-rental-reports.js` |
| Rental R1/R2/R3/R4/R5/R6/R7 | PASS | corresponding `api/src/test-rental-r*.js` output |
| ETMS, rental handover/return/settle/customer/owner/security | BLOCKED before assertions | test files contain stale `/Volumes/Drive E - PULPIT MOBILIY/.../etms-ops` require paths |
| Control Center core | BLOCKED at double start-trial assertion | `api/src/test-control-center.js:337-343`; test received `400 Choose a plan that exists` instead of expected plain `409` |
| Tenancy | BLOCKED/incomplete | alpha provisioned, process exited during bravo; `zenia_control_test` was left with 0 tenants and no `zt_qa_*` databases |

## C. Ranked problems

### P0/P1 product or release risks

The repository's launch audit remains the authoritative broader risk list: [04-problems-master-list.md](04-problems-master-list.md), [07-fix-results.md](07-fix-results.md). The current local run re-confirmed these high-level concerns or setup dependencies:

1. Payment booking flow is not executable in the current local configuration (`WEB-07`, website payment suite). Fix: explicit local mock mode for QA and fail-closed production configuration; never accept browser-supplied price.
2. Per-state rate cards are not seeded in a fresh migrated DB (`ST-01`, `ST-02`, `ST-05`, `ST-07`). Fix: make seed/migration order create the default card first and clone all 36 cards idempotently.
3. Notification provider state is not aligned with the dry-run contract in the seeded tenant (`test-notify.js`). Fix: seed tenant-1 WhatsApp as ZeniaChat + dry-run, populate QA contacts, and keep `test-send` response explicit about not sending.
4. Spaced phone matching has two failures in `api/src/test-phone-match.js`. Fix: normalize stored and lookup phone values consistently before `phone_last10` matching for bookings and enquiries.
5. Several current test files cannot run on this checkout because of hard-coded absolute paths (`api/src/test-etms*.js`, `api/src/test-rental-handover.js`, `test-rental-return.js`, `test-rental-settle.js`, `test-rental-cust.js`, `test-rental-owner.js`, `test-rental-security.js`). Fix: replace the absolute require with `require('./services/etms-ops')` or a repository-relative path.

### Test-harness/configuration issues (not claimed as product defects)

6. `test-control-center.js:337-343` expected a `409` during a concurrent trial start but received `400 Choose a plan that exists`; fix the fixture's plan setup or expected status after confirming the intended API contract.
7. `test-tenancy.js` did not complete the bravo provisioning assertions in this Windows run; rerun with captured stdout and an explicit timeout before classifying tenancy as failed.

## D. QA-TEST data and cleanup

The baseline suite and targeted throwaway suites clean their owned rows. A direct DB check after the run found zero matching rows for the reserved QA markers in visitors, retail bookings, corporate trips, rental KYC and notification outbox.

Recommended cleanup SQL for any future interrupted run (review IDs/tenant IDs before executing):

```sql
-- QA-only cleanup; never run against production.
DELETE FROM notif_outbox WHERE recipient_contact LIKE '90000000%' OR recipient_contact LIKE '%@qatest.local%';
DELETE FROM trip_bookings_offline WHERE phone_number LIKE '90000000%' OR email LIKE '%@qatest.local%';
DELETE FROM trip_bookings_offline_visitor WHERE phone_number LIKE '90000000%' OR email LIKE '%@qatest.local%';
DELETE FROM corporate_trips WHERE guest_phone LIKE '90000000%' OR guest_email LIKE '%@qatest.local%';
DELETE FROM rental_customer_kyc WHERE pan LIKE 'QA%' OR dl_number LIKE 'QA%';
-- Throwaway tenant cleanup is safer through the test suite's finally blocks.
```

## E. Demo readiness

- Client demo: Corporate is the strongest demonstrated path; proforma/leads and client/company setup checks passed. Keep payments and live notification channels disabled.
- Vendor demo: not fully ready to claim from this run; vendor/partner rental R6 passed, but the broader vendor and handover/settlement checks need the stale-path test harness repaired and rerun.
- Internal demo: Admin, RBAC, route guard, government reports, rental core, Control Center notify and onboarding checks are usable locally. Do not present the environment as production-ready until payment configuration, state-rate seeding, notification defaults, phone matching and the blocked ETMS/rental/tenancy suites are closed.

## Local runtime evidence

- MySQL container: `pulpit_fleet_mysql`, healthy, host port `3307`.
- API: `http://localhost:5055`.
- Admin: `http://localhost:3016/login`.
- Seed login used only on local stack: `admin@pulpitcabs.local` / `FleetOps@2026`.
- No source-code diff was introduced by this audit.
