## ETMS + Vehicle Rental + app OTP fixes (port 5064)

Every finding in my scope is fixed, except A7-12 (partly fixed) and A4-18 "Corporate Leasing" (only relabelled as a preview, as the brief allowed). Every FAIL row I re-ran now passes; X02 (RBAC) was already done by another agent and I confirmed it. The repo suites pass apart from one case that is blocked by another agent's mock-payment fix (details in C). Repo: `/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops` (paths below are relative to it). Unless stated otherwise, "before" in section B is the result recorded in the QA reports.

### A) Findings
| ID | Status | Where | What changed |
|---|---|---|---|
| P0-7 / R24 / R25 / R30 | FIXED | services/rental-ops.js:844 `settleBooking`, invoice-no.js `nextInvoiceNo(...,{transaction})` | The invoice number is now the `.invoice_no` string. One transaction covers booking, settlement, deposit, invoice number, invoice, ledger, owner payouts, booking status and vehicle state. A retry reuses the existing settlement; an already settled booking returns the same result with `idempotent:true`. The ledger and owner payouts are protected against being written twice. |
| P0-8 / E31 / E34 / E33 | FIXED | etms-ops.js:81-228 | Each step only runs from allowed earlier statuses, using an atomic conditional UPDATE: start needs dispatched or arriving, end needs on_trip, dispatch needs planned, allocated or dispatched. Billing locks the completed trips and flips them to billed with a conditional update. |
| P0-9 / E21 / E22 / P1-15 (OTP part) | FIXED | etms-ops.js:140 `boardStop`, etms.js GET /trips/:id, drv.js manifest | Boarding needs the trip dispatched or on_trip, the stop pending with a code issued, and an exact constant-time match. 10 tries per stop per 15 min. `otp_code` is removed from the admin trip read and from the driver manifest; an `otp_issued` flag replaces it. |
| P0-11 / VN2 / A7-1 / A7-14 | FIXED | etms-ops.js `issueAppOtp`/`checkAppOtp`/`otpRateGuard`; auth.js; rental-ops (cust/own); rental-vendor (rven); rental.js (agreement OTP) | Codes are 6 digits from `crypto.randomInt`, stored only as sha256(pepper\|role\|phone\|code), with a 5-attempt cap per code. Limits per IP and per phone on request (20/h, 3/15m) and on verify (30/15m, 10/15m). TTL stays 300 s and older codes are retired on a new request. Unified /auth/v1 stores the hash, uses 6 digits and gained a verify limiter. Columns `code_hash`/`attempts` are added lazily on first use and declared in the models. |
| VN3 / A7-9 | FIXED | etms-ops.js `tenantFromReq`, `identitiesFor`, `verifyOtp` | The tenant comes from the host, `tenant` slug, `tenant_id` or the X-Tenant header. With no tenant and the phone in several tenants, verify returns `{choose_tenant, choices[{tenant_id, tenant_name, token,...}]}`. |
| A6-12 / T39 | FIXED | identity-resolver.js; etms-ops `verifyOtp`; owner OTP | A phone on 2+ drivers, vendors, employees or riders in one tenant issues nothing for that group. The response is 409 DUPLICATE_PHONE, or the other profiles plus a `conflicts[]` list. |
| A6-16 | FIXED (ETMS part) | etms-ops `newSlipCode` | Slip codes are `ETRP-` plus 12 random characters; the old short codes are re-issued by the repair script. |
| A7-12 | PARTIAL | etms-ops `appAuth` | Every app request re-checks that the identity is active and belongs to the token's tenant, so deactivating someone ends their session at once. Short-lived tokens with refresh were not built. |
| P1-16 / E02 / E08 / E39 | FIXED | etms.js `assertCustomer`, `assertSite`, `assertShift`, `assertEmployee` | Customer, site, shift and employee are checked against the tenant on sites, shifts, employees, import, leaves, roster, generate, trips, billing run and billing summary. Billing uses the tenant-checked customer and its `home_state`. |
| E19 | FIXED | etms-ops `startTrip` | Start needs a driver and a dispatched trip, and re-runs the night escort rule (now also checked at dispatch). |
| R13 / R27 | FIXED | rental-ops:535 `holdDeposit` | Amount must be above 0; booking must be confirmed or ready; row-locked transaction. |
| R26 | FIXED | rental-ops:441 `cancelBooking` | Only from draft, pending_* , confirmed or ready; otherwise 409 telling the user to return and settle. Emits `rental.booking_cancelled` (also on a transition to cancelled). |
| E35 / E38 | FIXED | etms.js:987 billing/run | Without `create_invoice` the run is a preview and writes nothing. With it, one `corporate_vendor_bills` row is written per vendor per run (`bill_no ETMS-<period>-<invoice id>-V<vendor>`, findOrCreate, linked to `client_invoice_id`). |
| E03 / R35 / P2 ids | FIXED | `router.param` in etms, rental, emp, drv, cust, owner | Non-numeric ids return 400 BAD_ID. |
| E11 / E15 | FIXED | etms.js roster, generate, trips | One roster line and one open trip per employee, date and direction (409; generate counts these as `conflicts`). |
| E05 | FIXED | etms.js `legDate` | The logout leg of a shift crossing midnight is stored on the next day (roster, generate, trips via `shift_date`). |
| E06 / E36 | FIXED | etms.js | Times must be HH:MM; period must be YYYY-MM. |
| E09 | FIXED | etms.js import | 10-digit phone required; a repeated code in the same file is reported as an error. |
| E10 | FIXED | etms.js leaves, emp.js /leave | from must be on or before to; employee must exist in the tenant and client. |
| E13 | FIXED | etms.js PATCH roster | Status must be one of a fixed list; direction and shift are checked. |
| E14 | FIXED | etms.js POST /trips | Stores `vendor_id`; a vendor trip requires it. |
| E26 / E42 / E27 / E40 / E41 | FIXED | etms-ops, emp.js, etms.js | No-show only on a live trip with a pending passenger; "not coming" only before boarding; no re-board after drop; no re-allocation of running, completed or billed trips; a site with open trips cannot be deactivated. |
| E32 | FIXED | invoice-no.js `gstSplit` | Total tax is rounded once and then split, with the odd paisa on CGST. The return shape is unchanged for client.js, corporate.js, etms and rental callers. |
| R02 / R09 / R37 | FIXED | rental.js `ratePlanProblem`; rental-ops `confirmBooking` | Rates must be 0 or more (GST at most 28); booking money fields must be 0 or more; the idempotency-key lookup is tenant-scoped with a generic 409. |
| R29 | FIXED | rental-ops settle | An early return (inside the booked window) is re-priced with `priceBooking` and the difference credited (`early_return_credit`, stored as `other_amt` negative). |
| R33 | FIXED | rental.js `docTypeProblem` | Extension and MIME allowlist on compliance, vehicle and trip photo uploads. |
| R36 | FIXED | rental-finance.js | Ledger and profitability ignore cancelled and no-show bookings. |
| A4-18 Route Planning | FIXED (honest label) | EtmsAllocation.jsx | On /route-planning the page shows "Route planning: manual sequencing in Cab Allocation; automatic routing coming soon". |
| A4-18 Claims | FIXED | rental.js `POST /claims/damages/:id/action` (close, waive, recover), `/claims/challans/:id/action` (recover, waive); RentalClaims.jsx buttons | Atomic, audited. Waived damages are left out of settlement. |
| A4-18 Leasing | PREVIEW label | RentalLeasing.jsx | Titled "Leasing inquiries (preview)". |
| Mobile + vendor-web | FIXED | mobile/etms_*/lib/{api,main}.dart, vendor-web/index.html | 6-digit field, company chooser dialog; vendor-web sends `?tenant=` and shows the chooser. `dart analyze`: no issues. |

### B) Before / after evidence
Test scripts are in the scratchpad (`etms-test.js` 43/43 PASS, `rental-test.js` 18/18 PASS, `apps-test.js` 15/15 PASS).
- **VN2**: before, 6 requests all 200 and 25 wrong codes all 401. After, requests go 200, 200, 200, 429, 429, 429; wrong codes go 401 ×4 then 429 TOO_MANY_ATTEMPTS, and the right code is refused once the cap is hit. A 4-digit code gets 400. A code cannot be used twice.
- **VN3**: before, an unscoped vendor lookup. After, with no tenant the response is `choose_tenant` with Pulpit and Skyline choices; with a tenant it returns a single token.
- **WF19/22**: unified login gives 200 ×3 then 429; wrong codes give 401 ×5 then 429. The row now holds `code='#'` plus a 64-char hash.
- **T39**: before, two driver tokens plus an employee token. After, only the employee profile plus `conflicts:[drivers ×2]`; /drv verify gives 409 DUPLICATE_PHONE.
- **ETMS**:
  - E02 and E08 now 404 (were 200).
  - E03 now 400 (was 500); E06 and E36 now 400 (were 500); E10 now 400 and 404 (was 200).
  - E09: 5 errors reported (duplicate, bad phone, no phone, 2 missing fields).
  - E11, E15 and E41 now 409 (were 200); E13 now 400 (was 200).
  - E14 stores vendor_id 558 (was null).
  - E19: no driver gives 422; allocated gives 409; escort removed after dispatch gives 422 ESCORT_REQUIRED.
  - E21: OTP hidden, `otp_issued` true. E22 now 409 before dispatch and 422 after (was 200).
  - E26 and E31 now 409.
  - E32: subtotal 225, GST 11.25 (CGST 5.63 + SGST 5.62), total 236.25 (was 11.26 / 236.26).
  - E34: start/end on a billed trip now 409, and a re-run bills 0 trips.
  - E35: preview leaves trips completed; only the invoice run marks them billed.
  - E38: vendor bill row id 5 (`ETMS-2026-12-72-V558`). E39 now 404. E42 now 409.
- **Rental**:
  - R02, R09 and R13 now 400 (were 200); R26 now 409 from inspection (was 200); R27 now 409; R33 `.exe` now 400.
  - R25: I forced the invoice insert to fail. Result: 0 settlement rows, deposit untouched, booking still in inspection, invoice counter unchanged.
  - R24/R30: settle returns 200 and writes rental_invoices `INV2627C029`: taxable 6500, CGST 585, SGST 585, total 7670. Before, rental_invoices had 0 rows ever.
  - Settle retry: 200 `idempotent`, 1 settlement, 1 invoice. Booking ends completed, vehicle available.
  - R29: early return credited 4000 taxable + 720 GST.
  - R36: before, the ledger charged 17818 for cancelled booking 1018; after, no charge for it.

### C) Repo suites (port 5064)
- **suite.js**: 42 pass, 1 fail, 1 skip. The fail (FB-01) happens because WEB-07 skips now that mock checkout is off by default (another agent's P0-10 fix). With RAZORPAY_ALLOW_MOCK=1 it is 44/44 pass.
- **masters.js**: 61 pass, 0 fail, 1 warn (LNK-40, existed before).
- **rbac.js**: 8/8 pass.

### D) Requests for other file owners
1. **Notifications catalogue**: `rental.booking_cancelled` vars are `reason` and `cancelled_on`. The cust/owner rental doors now emit `auth.login_otp` with the real tenant (before, these doors sent no code at all).
2. **Old in-repo tests** `api/src/_test-evidence.js`, `test-etms.js`, `test-etms-trips.js`, `test-etms-app.js`, `test-etms-wse-vendor.js`, `test-rental-{settle,return,handover,cust,owner,security}.js`. They read the plaintext OTP from the database, read `otp_code` from the API, or use a customer that does not exist. Fix: mint codes with `require("./services/etms-ops").issueAppOtp(...)` or use `dev_otp`, and read stop OTPs from the database. Patched copies in `scratchpad/legacy/` pass all 10.
3. **Deploy**: run `migrate-etms.js` and `migrate-auth.js`. They already call ensureSchema on `etms_app_otps` and `auth_otps`, which adds `code_hash`/`attempts`; the code also adds them lazily.
4. **docstore.js `validate`** (core agent): it should also refuse a mismatched declared extension. I worked around it in rental.js only.
5. **Corporate and legacy duty slip codes** (corporate.js, duty.js) are still short; only ETMS is fixed.
6. **Nav (workspaces.js / App.jsx)**: the Route Planning item still opens the Cab Allocation screen. It now shows the honest header; renaming the nav item is optional.
7. **A7-12 full fix**: needs a `token_version` column on drivers and vendors (core models) or refresh tokens.
8. **Rate limiter**: in memory and per process, as before (Redis later).

### E) Repair script
`api/src/repair/qa-2026-11-etms-rental.js` (dry run by default, `--apply`, `TENANT_ID=`, `--backfill-invoices`). Dry run on local:
- duplicate settlements: 0
- stuck in inspection: 0 (I made a stuck case, booking 1024, and `--apply` raised `INV2627C034` and completed it)
- orphan settlement: 152 on cancelled booking 1018, voided; its deposit set back to held 5000 (refund due)
- completed bookings with no invoice: 20 seeded bookings, report only
- re-billed ETMS trip suspects: trip 32 (3 starts, 4 ends), report only
- short slip codes: 3, re-issued
- plaintext OTP rows: 10, purged

I applied it locally; a second run is clean. Tenant serial 25, burnt by the old crash, cannot be recovered; it is a gap to note in GSTR-1.

### F) Files changed
- **API**: api/src/routes/{etms,vendor,emp,drv,auth,rental,cust,owner}.js, api/src/services/{etms-ops,rental-ops,rental-finance,rental-vendor,invoice-no,identity-resolver}.js, api/src/models/{etms_app_otps,auth_otps}.js, new api/src/repair/qa-2026-11-etms-rental.js.
- **Admin**: admin/src/pages/etms/{EtmsDispatcher,EtmsAllocation,EtmsBilling}.jsx and admin/src/pages/rental/{RentalClaims,RentalLeasing,_evidence}.jsx (esbuild ok).
- **Apps**: mobile/etms_driver/lib/{api,main}.dart, mobile/etms_employee/lib/{api,main}.dart (the backup has no mobile/ folder, so no diff for these), vendor-web/index.html.
- **Diff**: the full baseline diff is at `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/diff.txt`. No em or en dashes were added.

**QA-TEST rows (local)**: vendors 558, 559; ETMS sites 36, 39, 51, trips 34-39, 52-55, 58, employees 100-107, 131-134; vendor bills 5-7; ETMS invoices INV2627C027, 028, 036, 041; rental bookings 1021-1024, 1052-1057; rental invoices INV2627C029, 030, 034, 037-040. Damage 55 is marked recovered. Booking 1020 is cancelled (the cleanup QA asked for). I stopped the API on 5064.