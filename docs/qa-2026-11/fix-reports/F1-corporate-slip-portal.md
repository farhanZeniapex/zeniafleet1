## Corporate workspace, public duty slip and client portal: QA fixes (API on :5061)

All the findings in my scope are fixed and re-run. The 49 QA rows I re-ran all pass (0 failed), and the repo rbac suite passes. Two repo suite failures are left (FB-01 in suite.js, LNK-44 in masters.js), and neither is caused by my files (section C). Nothing was deployed and production was not touched.

### A) Findings in scope

All file:line refs are current. "corp" = `api/src/routes/corporate.js`.

| ID | Status | Where | What changed |
|---|---|---|---|
| P0-1 pay-driver | FIXED | corp:2013 | Runs in a transaction with a row lock. Refuses when: amount > (cost - paid) + 0.01, already settled, cancelled, cost <= 0, or no driver. A trip only settles when fully paid AND completed or billed. `driver_due` is no longer clamped (GET /payments too). |
| P0-2 status flow | FIXED | corp:1177, rules `transitionError` | One step at a time through the pipeline, and each step needs its facts (a driver, km, bill_no or invoice, full payout). Cancel needs a reason; it is refused once billed, invoiced or paid. Stores cancel_reason, cancelled_at, cancelled_by. Frees the driver, unposts `trip_cost`, emits `corp.trip_cancelled`. |
| P0-2 assign | FIXED | corp:1326 | Refused when there is an invoice, a bill_no, a signed slip, or status awaiting_slip/completed/billed/settled/cancelled (rechecked under a lock). |
| P0-2 mid-trip swap | FIXED | same | Needs `handover_km`. Closes the running leg at that reading and opens a continuation leg on the same date, so the km stay continuous and it is still one billed day. Status stays on_trip. |
| P0-2 swap side effects | FIXED | same | The slip code rotates, so the old driver's link returns 404. Swap is refused if the old driver was already paid. Emits `corp.trip_reassigned` (not a second trip_assigned). Old driver set available, new driver set on_trip. |
| P0-2 vehicle clash | FIXED | same | Checked with `dispatch.commitments`: 409 CLASH unless `allow_clash`. The UI sends it once the user acknowledges the clash. |
| P0-3 one quote input | FIXED | `services/corp-trip-rules.js` `tripQuoteInput` | Used at booking, assign, close, bill, the invoice lines, the PDFs, trip detail and the portal. The booked hours, night and toll are saved in `pricing_snapshot.input`. `/quote` and `/clients/:id/quote` now pass `rental_package`. |
| P0-4 public slip | FIXED | `duty.js:311`, `:248`, `:365`, `:395` | `/day` never extends trip_end_date; it sets `extra_day_requested`, and the office approves via new `POST /trips/:id/approve-extra-day` (corp:1225). `/day` before day 1 is started: 400. Bill and close count closed days only, one per date, capped at the booked span. `/submit` refused while any leg is open. `/start` refused while a day is running. Charges must be finite, 0..50,000. Rating must be 1..5. |
| P0-5 GST and override | FIXED | corp:2833 `buildDocument`, corp:1827 | GST is worked out per line at each trip's own rate. Per-trip bill GST comes from the tenant rule; the body's `gst_pct` only counts with `gst_override:true` from a master admin. `override_total` must be >= 0 (and is sanity-capped). Bill, PATCH (pricing fields) and close are refused on an invoiced or locked trip. |
| P1-3 receive-payment | FIXED | corp:1100 | Locked transaction. Capped at bill + GST. A trip that is not billed needs an explicit `advance` flag. Negative, NaN and cancelled trips refused. |
| P1-9 proforma document | FIXED | corp:1981 `upsertTripProforma` | Each per-trip bill creates or refreshes a `corporate_invoices` proforma row with lines, built by the same code as the consolidated invoice. Both use the same GST base (`chargeGstRules`/`tripReimbursement`), also in both per-trip PDFs. |
| P1-9 portal invoices | FIXED | `client.js:573`, `:283` | Portal /invoices and /dashboard read `corporate_invoices`: tax invoices are what is due, proformas are labelled (with "invoiced as X" once invoiced). New `GET /client/v1/invoices/:id/pdf`. |
| P1-10 slip host | FIXED | `tenant-links.js` | Default is now https://admin.pulpitcabs.com. A non-blocking `dns.lookup` warns at startup if the `SLIP_BASE_URL` host does not resolve. |
| P1-15 slip phones | FIXED | `duty.js:130` | GET masks phones to the last 4 digits. Full numbers only come from POST /open while the duty is live. DutySlip.jsx now loads through /open. |
| P2 validation | FIXED | corp:715, corp:827, `client.js:448` | Service whitelist, with "Rental" and "local" normalised to rental. End >= start. Past dates need `backdate` (new checkbox in the booking form). Km must be a number. |
| P2 validation (billing.js) | FIXED | `billing.js` | An unknown named service now matches no rate card, instead of pricing as airport. |
| P2 portal trip_code | FIXED | `rules.nextTripCode` | The portal draws from the desk's TRP series (MAX numeric). |
| P2 slip PATCH | FIXED | corp:1504 | Compares against the stored km when only one side is sent. Any edit after billing is refused. |
| P2 media | PARTIAL | `rules.mediaError` | Cap of 2 MB per image, JPEG/PNG/WebP only. Still stored as a data URL: every PDF reader (invoice-doc.js, not my file) reads data_url, so moving to docstore is a cross-file change. |
| P2 /duty rate limit | FIXED | `duty.js:35` | 240 requests and 30 misses per IP per 10 minutes, plus no-store and noindex headers. |
| P2 legacy slip codes | FIXED | repair script | Codes equal to lower(trip_code), shorter than 12 characters, or shared by two trips are rotated. |
| P2-15 driver decline | FIXED | `duty.js:442`, DutySlip.jsx | `POST /duty/:code/decline` before start only. Atomic: back to assign_pending, driver and cab cleared, code rotated, emits `corp.trip_declined`. Decline button added before start; "Remove day" for an added day that was never started (`/day/remove`). |
| Portal: no rate card | FIXED | client.js | Booking returns 200 with client_billing 0 and `estimate_pending:true`. |
| Portal: lockout | FIXED | client.js:123 | Reuses login-guard with key `client:<email>`: 5 failures gives 429. |
| Portal: password reset | FIXED | `/auth/forgot`, `/auth/reset`, new `services/corp-client-otp.js` | Email OTP on the rider-otp pattern: hashed, 10 minutes, 5 tries. Same answer whether or not the email exists. Portal UI added. |
| Portal: suspension wall | FIXED | client.js | `admin.tenantStatus` is checked at login and on every request (403 TENANT_SUSPENDED). |
| Portal: other checks | FIXED | client.js | Past date and 10-digit phone validation. With TENANCY_ROUTING on, a token whose tid differs from req.tenant.id gets 401 (checked by reading the code, not run). |
| Portal: cancel | FIXED | client.js:781 | Atomic, with the cancel trail and emit. Refused if money or a bill is recorded. |
| P2-13 data hygiene | FIXED | `api/src/repair/qa-2026-11-corporate.js` | See section E. |
| P-14 / TC80 portal security headers | NOT FIXED | nginx, not my file | See section D. |

UI changes:
- **CorporateBookings.jsx:** the bill modal shows the GST rate as the company rule with an explicit override checkbox, and the override must be >= 0. Receive-payment has an Advance checkbox. The booking form has the Backdated entry checkbox. The row menu gains Cancel trip (asks for a reason) and Approve / Reject extra day.
- **tripActions.jsx:** sends `allow_clash` after the user acknowledges, asks for the handover odometer on a running trip, and passes rental_package to the quote.

### B) Before and after (before values from the QA reports)

| Row | Before | After |
|---|---|---|
| TC05 | 3080 | 3200 |
| TC19 | 9300 became 7300 at assign | 9300 kept |
| TC46 | bill 2940 | close 3240, bill 3240 |
| TC48 | 3080 | 3200 |
| TC08 | helicopter accepted | 400; "Rental" stored as "rental" |
| TC10 | end < start accepted | 400 |
| TC11 | request hung | 400 in 2 ms |
| TC14 | trip_assigned burst repeated, availability never touched | `reassigned:true`, trip_assigned rows 6 stay 6, old link 404, cab clash 409 until acknowledged |
| TC26 | start km overwritten | 400 |
| TC32 | rating 9 stored | 400 |
| TC35 | /day before start created day 1 | 400 |
| TC38 | trip_end_date grew to day 3 | stays on the booked end, `extra_day_requested` true |
| TC39 | submitted with leg 3 open | 400 |
| TC50 | 14,100 | 9300. An unapproved extra closed day bills 5900 (1 day) with a warning; after approval 9300 |
| TC43 | -100 accepted | 400 |
| TC44 | trip gst_pct became 18 | stays 5 |
| TC54 | all transitions 200 | 400 / 400 / 400 (cancel without reason) / 200 with reason stored / 400 |
| TC55 | GST 1026 (18% on every line) | INV2627C031 GST 477 = 1400 at 18% + 4500 at 5% |
| TC56 | trip that never ran was billable | excluded |
| TC60 | cancelled while on a locked invoice | 400 |
| TC62 | trip re-dated, re-billed to 1 | 400 and 400 |
| TC64 | 200 | 400 |
| TC65 | 200 | 400 |
| TC66 | vendor_paid 6000 on a 3000 cost | second payment 400 ("Only Rs.2,000 is due") |
| TC67 | 200, marked settled | 400, including a cost-0 trip with a driver |
| TC68 | 1e9 accepted | -500: 400; 1e9 unbilled: 400; over bill: 400; with advance flag: 200 |
| TC70 | "submarine" stored | 400 |
| TC74 | proformas shown as outstanding invoices, tax invoices invisible | tax_invoice + proforma rows, INV shown, outstanding_bills lists only INV numbers, PDF 200 |
| TC75 | cancel kept the 1e9 receipt | 400 |
| TC76 | end < start accepted, code TRP-1466 | 400; valid booking gets TRP-7622 |
| T01 | 2 payouts 200 | 3 parallel payouts: 200,400,400; paid 3000 of 3000 |
| T03 | toll -500 stored | -500 / "abc" / 1e9: 400 |
| T04 | 200 | 400 |
| T05 | 200 | 400 |
| T06 | 200, no leg reset, no notice | without handover km 400; with it 200, legs 5000-5100 then 5100-5300, total 300 km, old link 404 |
| T08 | phones exposed | GET shows ******0123, /open shows the full number |
| T09 | legacy codes 200 | 404 after the repair |
| T10 | 60 GETs all served | requests 30 onwards get 429 |
| T11 | 3 MB photo accepted | 400 |
| CP12 | hung | 200 in 4 ms, client_billing 0, `estimate_pending` |
| CP12b | 200 | past date 400, phone "abc" 400 |
| CP19 | no reset route | forgot gives a generic 200, a hashed code row and an outbox row. Wrong code 400, right code 200, replay 400, login with the new password 200 |
| CP32 | 8 x 401 | 401 x5, then 429 |
| CP33 | not checked | login 403 TENANT_SUSPENDED, and a pre-minted token on /me also 403 |

The harness is `corp-fix-tests.js` and its output `corp-fix-results.txt` (paths below).

### C) Repo suites

Node's fetch refuses port 5061, so I ran the suites through a small TCP proxy :5161 to :5061 (since stopped).
- **rbac:** 8/8 pass.
- **masters:** 60 pass, 1 fail, 1 warn. The fail is LNK-44 (2,122 orphan outbox rows), the same as the baseline.
- **suite:** 41 pass, 1 fail, 1 warn, 1 skip. FB-01 fails because WEB-07 is now skipped: mock checkout is off unless `RAZORPAY_ALLOW_MOCK=1`, which is the website agent's P0-10 change, not my files. The baseline failure WEB-06 now passes.

### D) Requests for other owners

1. **Model file I edited:** `api/src/models/corporate_trips.js` is not in my list, but you told me to add the columns via the model. I added `cancel_reason`, `cancelled_at`, `cancelled_by`, `extra_day_requested`. The columns are ensured by `services/corp-schema.js` when corporate.js loads, and were already added on local. Optionally add `node src/services/corp-schema.js` to the `migrate` chain in package.json.
2. **Notifications (`catalogue.js`):**
   - `corp.trip_cancelled`: roles guest, travel_desk, driver. Vars: client_name, trip_code, guest_name, driver_name, trip_date, pickup_address, cancel_reason, cancelled_by.
   - `corp.trip_reassigned`: roles driver, previous_driver (sent as a `direct` key), travel_desk. Vars: trip_code, guest_name, driver_name, driver_phone, previous_driver_name, previous_vehicle, vehicle_number, reporting_time, pickup_address, trip_date, slip_url.
   - `corp.trip_declined`: role travel_desk / ops. Vars: trip_code, guest_name, driver_name, driver_phone, vehicle_number, reason, trip_date, pickup_address.
   - New `corp.client_password_reset`: role customer, email, bypass. Vars: user_name, otp, valid_minutes. Until it exists the reset email falls back to `rider.password_reset`.
3. **`ledger.js` postPaymentIn / postPayout:** they set the journal date with `(paid_at).toString().slice(0,10)`, which gives "Tue Nov 10" and a moment deprecation warning (seen in my log). They should use the existing `dOf()`.
4. **`invoice-doc.js` / `trip-docs.js` readers:** they read `trip_slip_media.data_url`. Moving slip media to docstore needs those readers changed first.
5. **nginx on client.zeniafleets.com (P-14 / TC80):** add HSTS, X-Frame-Options, X-Content-Type-Options and CSP headers.
6. **Production env:** confirm `SLIP_BASE_URL` on prod. The new default admin.pulpitcabs.com only applies when it is unset.

### E) Repair script

`api/src/repair/qa-2026-11-corporate.js` is a dry run by default and writes only with `--apply`. Dry-run findings on local:
- Fixable: 3 trips billed with no bill or invoice (452, 455, 462, set back to completed), 4 service_type values to normalise, 5 weak slip codes (400, 401 which is live, 402, 442, 473).
- Report only: 4 settled with no driver (470, 471, 720, 725), 2 settled with a short payout, 1 with billing <= 0 (473), 2 invoices with no lines (21, 23), 2 with end_km < start_km (402, 717), 1 over-received (722), 2 unknown services (719, 722).

I ran `--apply` locally (12 rows changed); a second dry run finds 0 left to fix.

### F) Files changed

- **Modified:**
  - `api/src/routes/corporate.js`
  - `api/src/routes/duty.js`
  - `api/src/routes/client.js`
  - `api/src/services/billing.js`
  - `api/src/services/tenant-links.js`
  - `api/src/models/corporate_trips.js`
  - `admin/src/pages/DutySlip.jsx`
  - `admin/src/pages/corporate/CorporateBookings.jsx`
  - `admin/src/pages/corporate/tripActions.jsx`
  - `portal/src/App.jsx`
- **New:**
  - `api/src/services/corp-trip-rules.js`
  - `api/src/services/corp-schema.js`
  - `api/src/services/corp-client-otp.js`
  - `api/src/repair/qa-2026-11-corporate.js`
- **Unchanged** (nothing needed): `share.js`, `trip-docs.js`.

All JSX passes the esbuild check. No em or en dashes in any added line.

QA-TEST rows I created: about 60 corporate_trips (guest "QA-TEST Fix Guest" or "QA-TEST portal", notes "QA-TEST fix rerun"), invoices INV2627C031 and later, plus their proformas. Also customer 1000290 and client_user 32 in the suspended tenant 999942, and the passwords of client_users 27 and 30 were reset. The API is still running on :5061.

Files are in the repo root `/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops` and in my scratchpad:
- `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/corp-fix.diff` (full `diff -ru` against the baseline, 2,944 lines)
- `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/corp-fix-tests.js`
- `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/corp-fix-results.txt`