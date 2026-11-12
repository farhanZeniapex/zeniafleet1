## Report: A2 Fleet Ops retail, website funnel and admin login door (API port 5062)

All findings in my scope are fixed. My before/after harness passes 53 of 53 after the fixes. Against the true pre-fix baseline it passed 3 of 53. The repo suites pass (`suite` 44/44, `rbac` 8/8). `masters` has one failure, LNK-44, which is not mine and was already failing in the A0 baseline log.

### A) Findings in scope

| Id | Status | Where (current lines) | What changed |
|---|---|---|---|
| P0-1 pay_driver | FIXED | admin.js ~2390-2460 | Inside a transaction the booking row is locked (`FOR UPDATE`) and re-checked. Then one conditional `UPDATE ... WHERE status<>4 AND driver_paid+v <= driver_amount+0.005` runs. If 0 rows change, the call gets a 400. Refused on cancelled trips. Deadlocks are retried. |
| P0-1 payment_settlement | FIXED | admin.js ~2300-2350 | Conditional `UPDATE payment_amount=payment_amount+v WHERE status<>4 AND (overpay OR prev+v <= grand_total+0.5)`. The booking row is updated first and the ledger row inserted second; the old insert-then-update order was the deadlock. `withDeadlockRetry` (admin.js ~684) makes up to 3 tries on ER_LOCK_DEADLOCK. `allow_overpay:true` needs a master admin (403 otherwise). Refused when grand_total is unset, unless overpay is allowed. |
| P0-10 createOrder mock | FIXED | website.js ~1204-1290 `mockOrder()`, ~1314 | The mock path is refused (503) unless `RAZORPAY_ALLOW_MOCK==="1"`, whatever NODE_ENV says. It runs inside `withVisitorLock`. A replay returns the existing booking. The amount comes from `quotedHeadline`, the coupon and the advance %, never from the body; with no snapshot it returns 409. The live path also stores the server amount on the visitor. Documented in api/.env.example. |
| P0-12 / P2 coupons | FIXED | website.js ~868-960, ~336 | Coupon lookup is scoped to the enquiry's tenant, and so is the `issueRiderPromo` lookup. A missing visitorEntryId or a non-string code returns 400. The canonical `coupon.code` is stored. The usage cap is an atomic UPDATE. Switching codes gives the old code its `used_count` back. The same visitor re-applying is exempt from the limit. The visitor row is locked during the change. The browser `grand_total` fallback is gone. |
| P1-2 state machine | FIXED, with one deliberate deviation | admin.js ~2085, 2131, 2154-2170, 1621, 1653 | assigned_driver refuses status 3 and 4. Re-assign frees the old driver and cab in the same transaction, under a booking row lock. Completion requires a driver. Cancel of a completed booking needs a master admin plus `completed_override_reason`. Cancel uses a conditional UPDATE, so a double click cannot open two refunds. **Deviation:** payment_settlement and pay_driver refuse only cancelled (status 4). Completed (status 3) stays allowed, under the caps above, because collecting the balance and paying the driver after completion is the designed flow (bookingSteps, the dashboard's driverCommitted). |
| P1-4 mark-paid | FIXED | admin.js ~1117-1260 | Fare below 0 returns 400. Fare must be above 0 for is_sent 1 and 2. The existing booking is returned (`already:true`). The booking and a settlement row (`payment_mode:"Manual"`) are created in one transaction, under a lock on the visitor row. The visitor lookup is now tenant-scoped (it was `findByPk`). Visitors.jsx shows "Already a booking". |
| P1-5 mirror_stage / book_now | FIXED (needs a website change, see D) | website.js ~73-95 `funnelEnquiry`, ~676-712, ~770-835 | mirror_stage: `stage=paid` is always refused (400). The token is required (a mismatch returns 404). It never takes payment_amount or advance_booking_amount. book_now: 404 for an unknown or other-tenant enquiry or 0 rows updated. With no server snapshot the token is required and grand_total is set to null for the desk to price. With a server snapshot it works without a token, as the website does today. GST and GSTCalculate now come from the server card. A token that does not match counts as "no token" rather than a 404, because the website mirror forwards the customerapi token. |
| P2 negative/zero fares | FIXED | admin.js ~1117, ~2089 | driver_amount and grand_total must be above 0. The advance must be 0 or more and no more than the driver amount. |
| P2 mark_settled | FIXED | admin.js ~1915 | Allowed only from `approved`, via a conditional UPDATE. A replay or a pending refund returns 400. |
| P2 add_partner / business_inquiry | FIXED | website.js ~1439-1470, ~1540-1560 | Name and a valid 10-digit mobile are required (via `normalisePhone`). The same phone within 24h returns the existing lead (`duplicate:true`). Per-IP limit uses the existing `limited()` helper: 10 per 10 minutes, tunable with WEBSITE_LEAD_LIMIT. Tenant comes from `funnelTenantId`. |
| P2 round trip return before travel | FIXED | fare.js ~300 | 400, flagged `invalidInput` so lead capture skips it. |
| P2 get_trip_fare past date | FIXED | website.js ~451 | 400 when the date is before today (IST). |
| P2 rental hours | FIXED | fare.js ~395 | 400 unless hours are above 0. Covers the website, quote_only, the simulator and salesiq. |
| P2 legacy /drivers /vehicles | FIXED | admin.js ~2764-2860 `CRUD_RULES` | Required-field messages. Duplicate driver phone (normalised, per tenant) returns 409 with a pointer. Duplicate registration (normalised) returns 409. Availability whitelist: drivers available/on_trip/inactive/deployed; vehicles available/on_trip/maintenance/inactive/deployed. A PATCH checks duplicates only when the phone or registration changes. |
| P2 visitors_trip_fare ip | FIXED | website.js ~753 | `ip_address` is stripped from visitor_details. |
| P3 pay_driver tolerance | FIXED | admin.js ~2403 | Tolerance is now 0.005, was 0.5. The UI button now shows when owed is above 0.005. |
| P3 payout notify driver name | FIXED | admin.js ~2395 | The booking is loaded with the driver include, so the name is filled. |
| P3 fare_simulator rental | FIXED | admin.js ~3309 | `rentalFare(hours, b)`. The response adds `rate_state`. |
| P3 expired insurance | FIXED | admin.js ~2136; BookingDetail.jsx | Assignment still succeeds but returns `warnings[]` for expired insurance, RC, PUC, permit, fitness and driving licence, and writes them to history. BookingDetail shows an "Allotted with lapsed papers" box. |
| P3 refund quote vs driver | FIXED (report only) | cancellation.js ~109 | Adds `driver_paid_out`, `company_net_after_refund` and `driver_note`. The policy amount is unchanged. |
| P2-6 CC2 | FIXED | admin.js ~187 | /auth/login refuses platform_admin, and any user with no tenant, with the same "Invalid email or password" 401. Logged as `wrong_door` or `no_tenant`, which do not count toward lockout. platform_login is unchanged. |
| P2-13 | FIXED in my files | admin.js ~298; website-tenant.js `funnelTenantId` | With TENANCY_ROUTING on and req.tenant set, the auth wall returns 401 for a token whose tid differs. All website enquiry creation and lookups use `funnelTenantId(req)`. |
| P3 book_now bogus id | FIXED | see P1-5 | Returns 404. |
| P3 suite fixture date | FIXED | suite.js ~50-60 | TRIP_DATE is 30 days ahead in IST. Book_now carries the token. WEB-07 skips cleanly on 503 when the mock is disabled. |
| T62 PATCH time | FIXED | admin.js ~2012-2036 | Real time 00:00-23:59 and a real calendar date (`validYmd`). |
| UI | FIXED | BookingDetail.jsx, Settlements.jsx | "Record driver payment" is hidden on cancelled trips. The settle modal offers a master-admin "record anyway" tick for overpayment. Settlements gets a "Manual" mode tone. |

**Not fixed (other owners):**
- **T65 via core:** the duplicate-phone check on core.js POST /drivers is not done.
- **T63 core PATCH:** `insurance_expiry:"not-a-date"` on the core vehicle PATCH is not done.
- **T70:** the dashboard junk-phone asymmetry is a design note and was not in my list.

### B) Before and after

The harness is `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/a2fix/rt.js`. The full side-by-side table is `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/a2fix/before-after.txt`.

The "before" run used an unmodified copy of the backup tree on port 5079. One earlier "before" run hit another agent's server on 5063 by mistake, and I threw that run away.

| Row | Before | After |
|---|---|---|
| T05 | 200 | 400 "return date cannot be before the travel date" |
| WF2 | 200, visitor created | 400 |
| WF3 | 200 | 400 |
| T12/WF6 | 200 "Trip booked" | 404 |
| T13 | 200, grand_total=1 from browser | 404, grand_total NULL |
| book_now with snapshot, no token (website today) | 200 | 200, server price 3490 (unchanged) |
| T17/WF11 | 500 | 400 |
| WF12 | 500 | 400 |
| T18/WF9 tenant-2 code on tenant-1 enquiry | 200, 50% off | 400 "Invalid coupon code" |
| T15/T20 | old code count burned; stored as typed | old count released; stored canonical |
| T19 same-visitor re-apply of a limit-1 code | 400 | 200 |
| T23 mirror_stage paid | 200, visitor PAID/1 | 400, visitor unchanged |
| T24/T25 mock createOrder | two PAID bookings, 5000 and 0.01 from body | one booking ORD..., 698 from the server quote, replay returns the same id |
| WF13 without RAZORPAY_ALLOW_MOCK | 200, PAID booking | 503, 0 bookings |
| T28 add_partner | `{}` 200; dupes created rows 8 and 9 | 400; dupe returns the same id |
| T29 business_inquiry | `{}` 200; 2 rows | 400; 1 row |
| T30 | 0 settlement rows | 1 row, 600, Manual |
| T31 | bookings 1451/1452 | same booking id twice, 1 row |
| T32 (-500 / 0) | 200 / 200 | 400 / 400 |
| T36 / T37 / T38 | 200 / 200 / 200 | 400 / 400 / 400 |
| T40 old driver/cab | on_trip/on_trip | available/available |
| T43 | 200 / 200 | 400 / 400 |
| T44 | 200 | 400 |
| T48 overpay | 200 | 400; with admin allow_overpay 200 |
| T50 (two concurrent) | 200/409 deadlock | 200/400, ledger consistent |
| T52 (three concurrent) | 200,200,200 | 200,400,400; driver_paid 1000 |
| T53 | 200 | 400 |
| T54 | 200, 3 to 1 | 400 |
| T56 | 200 | 400; with override 200 |
| T57 | no driver field | driver_paid_out 1000 plus note |
| T60 | 200 | 400 |
| T59 replay | 200, UTR overwritten | 400, UTR kept |
| T62 | hang (000) | 400 |
| T63 | three hangs | 400 / 400 / 409 with clear messages |
| T65 legacy | 200 | 409 |
| T66 | 200 | 400 |
| T67 | no warning | `warnings:["Insurance of cab ... expired on 2026-10-15"]` |
| T69 revenue after a mark-paid with 600 advance | +0 | +600 |
| T72 | ip_address returned | stripped |
| CC2 | 200, token with tid null | 401, same text as wrong password; platform_login still 200 |

The TENANCY_ROUTING check was run in-process with `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/a2fix/tenancy-check.js`:
- A tid-1 token on host tenant 1 gets 200, on host tenant 2 gets 401.
- book_now for a tenant-1 enquiry from host tenant 2 gets 404.

The new lead limiter was also seen working: a repeated harness run got a 429.

### C) Repo suites (port 5062, RAZORPAY_ALLOW_MOCK=1)
- `suite.js`: 44 cases, 44 pass. WEB-06 was failing before because of the stale date. WEB-07 creates a booking.
- `masters.js`: 62 cases, 60 pass, 1 fail, 1 warn.
  - FAIL LNK-44: 2,122 notif_outbox rows point at a tenant that no longer exists. This failure is in the A0 baseline too; it belongs to the notifications owner.
  - WARN LNK-40: crm_leads.converted_client_id is never populated. Corporate owner.
- `rbac.js`: 8 cases, 8 pass.
- JSX syntax checks (esbuild) pass for BookingDetail, Visitors and Settlements.

### D) Requests for other owners
1. **pulpitcabs.com website (separate repo, needs a change):** I checked the local Sept 12 bundle at `pulpit_cabs_2026/static/js/main.dc53e680.js`.
   - Its mirror helper `ri.step()` stores only the fleets id. `mirror_stage` calls therefore carry no `web_trip_unique_id` and are now refused (400 for a missing token, 400 for `stage:"paid"`).
   - The book_now mirror forwards the customerapi token; this is tolerated.
   - Change needed: save the fleets `web_trip_unique_id` from the mirrored get_trip_fare response and send it in every mirror_stage and book_now call.
   - Stop sending `stage:"paid"`; the webhook and verify_payment set PAID.
   - The newer live bundle (main.6688b507.js) is not available locally, so confirm it sends fleets' own token.
2. **Deploy and env:** any staging box that relies on the mock checkout now needs `RAZORPAY_ALLOW_MOCK=1`. Production must not set it. `api/src/test-website-payment.js` likely needs it set when run. I did not edit api/.env.
3. **core.js (core owner):**
   - POST and PATCH /core/drivers: return 409 on a duplicate phone, normalised per tenant (T65).
   - Validate `insurance_expiry` and other dates on the core vehicle PATCH (T63).
   - `sc()` is unscoped when tenantId is null; with platform_admin now refused at the tenant door this is only reachable with platform tokens.
4. **rider.js / rider-otp.js (rider owner):** use `funnelTenantId(req)` from website-tenant.js instead of `WEBSITE_TENANT_ID` (P2-13). client.js should add the same tid-vs-req.tenant check as the admin wall.
5. **index.js:** no change needed from me.

### E) Repair script
`api/src/repair/qa-2026-11-retail.js`. It is a dry run by default and writes only with `--apply`. It is idempotent: a second run found nothing left to add.

Dry run on local before apply:
1. 46 bookings where payment_amount differs from the sum of settlements: 31 mark-paid shortfalls that can be fixed, plus 15 report-only rows (Website and demo rows with no settlements, and negative QA rows).
2. One booking with NULL grand_total (#733, Rider Portal).
3. Vehicle #131 on_trip with no open retail, corporate or ETMS trip.
4. 20 fleet_vehicles in tenant 900001, which does not exist (ids 315..334).
5. 134 tenant-1 drivers with a blank phone, and 5 duplicate phone numbers, including 9373286208 on drivers 190 and 195.
6. Two QA drivers with availability "bogus_state" (report only).

`--apply` on local wrote 32 rows: 31 "Manual" settlement rows, each dated at its booking's creation and tagged `{"repair":"qa-2026-11-retail"}`, and vehicle #131 set to available. A re-run dry run shows 0 left to apply; only the 15 report-only rows remain.

### F) Files changed
- `api/src/routes/admin.js`
- `api/src/routes/website.js`
- `api/src/services/fare.js`
- `api/src/services/cancellation.js`
- `api/src/services/website-tenant.js`
- `api/src/qa/suite.js`
- `api/.env.example`
- `api/src/repair/qa-2026-11-retail.js` (new)
- `admin/src/pages/BookingDetail.jsx`
- `admin/src/pages/Visitors.jsx`
- `admin/src/pages/Settlements.jsx`

Not changed: partner_onboarding.js, widget.js, intake.js, razorpay.js and login-guard.js (none needed changes), and the other admin pages.

None of the added lines contain em or en dashes (checked by grep on every diff). Each file's diff can be shown with `diff -ru "<baseline>/<path>" "<repo>/<path>"`.

QA-TEST rows were created on local only:
- Visitors, bookings, settlements, drivers and vehicles named "QA-TEST ..." or "QA62 TS ...".
- Coupons QATESTSWA/SWB/ONE plus a run number, and QATESTT2B (tenant 2).
- Partner leads and corporate visitors for 96xxxxxxxx phones.

I also set a password on the QA platform user admin_users #225 (`qa-test.platform@qatest.local`) for the CC2 test. My API instance is still running on port 5062 with RAZORPAY_ALLOW_MOCK=1 and raised limits; the log is `/private/tmp/zf-api-5062.log`.
