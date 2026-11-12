# ZeniaFleets launch QA: test cases (index)

592 test cases were executed on 10 Nov 2026 against the local build (same code as production on Box B) with dummy data tagged QA-TEST. Each full test table lives in the matching report under agent-reports/. Every row there carries: ID, flow, steps, expected, actual, PASS/FAIL/BLOCKED, severity, evidence (endpoint + status or file:line). Nothing was marked PASS without running it.

| Area | Report | Cases | Pass | Fail | Blocked | Headline |
|---|---|---|---|---|---|---|
| Repo's own suites (website, admin, masters links, RBAC) | A0-repo-suite-44.log, A0-repo-masters-62.log, A0-repo-rbac-8.log | 114 | 110 | 2 | 0 (2 warn) | Both failures are stale fixtures, not product bugs |
| Corporate bookings, duty types, assign and re-assign, duty slip, bill, invoice, client portal | A1-corporate.md | 86 | 48 | 38 | 0 | Flow works; status machine, billing inputs, slip inflation, GST per line are P0 |
| Fleet Ops retail (website funnel, bookings, cancel, refunds, settlements, pay driver, promos, masters) | A2-fleet-ops-retail.md | 73 | 38 | 33 | 0 | Fare engine exact; payout race and mock payment path are P0; no state guards |
| Government contracts (contract, cycle, invoice, payouts, receipts, terms, reports, recon, RBAC, legacy, UI) | A3-government-contracts.md | 118 | 67 | 48 | 1 | Math and reports reconcile; validation and multi-invoice display are the gaps |
| Employee Transport + Vehicle Rental | A4-etms-vehicle-rental.md | 85 | 50 | 34 | 1 | Safety rules and pricing hold; rental settle crashes, ETMS rebilling and OTP bypass |
| Notifications, SMS, WhatsApp, email triggers and Settings | A5-notifications-sms.md, A5b-notification-event-matrix.md | 29 | 23 | 5 | 1 | Engine, secrets, isolation pass; SMS cannot go live from UI; 24 events emit with no template |
| Finance, Enterprise Core, Apps, masters, documents, roles | A6-finance-core-apps.md | 45 | 25 | 20 | 0 | Ledgers tie; payouts double, negative slip charges, no audit trail, open document writes |
| Client portal, vendor side, website funnel, tenancy, Control Center, auth hardening, demo readiness | A7-portals-tenancy-security.md | 42 | 37 | 21 | 0 | Isolation and realm separation pass; OTP brute force and cross-tenant coupon are P0 |
| Total | | 592 | 398 | 201 | 3 | |

Rows marked PASS/FAIL in both columns (partial) are counted on both sides, which is why pass plus fail exceeds the case count in some areas.

## Test case groups by the owner's checklist
| Owner asked for | Where tested | Result |
|---|---|---|
| Government contracts, billing, payouts, reports | A3 T1 to T10 | Works; 1 P0, 7 P1 |
| Corporate booking creation, duty types (airport / rental / outstation, multi-day) | A1 TC01 to TC12, TC35 to TC39, TC45 to TC50 | Priced correctly at booking; re-priced wrongly at assign and bill (P0-3) |
| Driver assignment and driver patching (re-assign) | A1 TC13 to TC19; A2 T39 to T41; A6 T05, T06 | Works; old driver not freed, billed trip re-assignable, slip handed to new driver with old odometer |
| Driver cancellation | A6 T41; A2 T36 to T38, T56 | No driver-side cancel exists; dispatcher status change is unguarded |
| Duty slip to customer (public link, PDF, signature) | A1 TC20 to TC34, TC52, TC73; A6 T07 to T11 | Works and locks after sign-off; link can inflate bill, leaks phones |
| Client side demo | A7 CP1 to CP33; A1 TC71 to TC77 | Isolation passes; booking hang for client with no rate card; no password reset |
| Vendor side | A7 VN1 to VN3 | No vendor portal for Fleet Ops / Corporate; ETMS vendor page not deployed, OTP brute-forceable |
| Internal / user side (roles, settings, masters) | A6 T25 to T37; A7 TN, CC, SEC | Role gating and self-promotion block hold; documents open to all roles; no audit rows |
| SMS / WhatsApp / email triggers in Settings (onboarding, uploading, completing, deleting) | A5 T01 to T29 and matrix | Pipeline works; onboarding partially covered, uploading not emitted, completing covered, deleting only for retail/rider cancel; SMS DLT path missing |
| pulpitcabs.com connection | A2 prod probes; A7 WF | Live site books through this API; all website findings are production-reachable |

## How to re-run
```bash
cd "/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api"
```
```bash
QA_BASE=http://localhost:5055 node src/qa/suite.js
```
```bash
QA_BASE=http://localhost:5055 node src/qa/masters.js
```
```bash
QA_BASE=http://localhost:5055 node src/qa/rbac.js
```
For the module audits, use the prompt in 03-dummy-data-test-prompt.md.
