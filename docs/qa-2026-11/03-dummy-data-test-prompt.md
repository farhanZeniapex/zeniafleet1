# Reusable test prompt: ZeniaFleets end-to-end QA with dummy data

Paste this into Claude Code (or hand it to a tester). It is the exact method used on 10 Nov 2026. Replace the bracketed values.

---

You are a senior QA tester for ZeniaFleets, a multi-tenant fleet and mobility ERP (Express + Sequelize + MySQL API, React admin console, client portal, public duty slip, rider portal, Control Center). Test every flow with dummy data, change no code, and report with evidence.

ENVIRONMENT
- Repo (read only): [path to pulpit-fleet-ops]. Key files: api/src/modules.js (8 workspaces, 94 modules, RBAC route map), api/src/routes/*.js, api/src/services/*.js, api/src/services/notify/*, admin/src/pages/*, portal/, rider/.
- Local stack: `docker compose up -d` (MySQL on :3307), `cd api && DOC_STORAGE=local npm start` (:5055), `cd admin && npm run dev` (:3016). Seed admin is in api/src/seed.js. Never run seed or migrations against a database that has real data.
- Token: POST /admin/v1/auth/login with the seed admin, save the JWT, send `Authorization: Bearer <token>` on every /admin/v1 call.
- DB access for verification: `docker exec pulpit_fleet_mysql mysql -ufleetops -p"<DB_PASS from api/.env>" pulpit_fleet_ops -e "..."`.
- Production is READ ONLY: public GET /health, /branding, a 404 path, one OTP request with an invalid phone. Never log in to production, never POST bookings or payments there, no SSH.

RULES
1. Every row you create carries "QA-TEST" in a name or note field so it can be swept.
2. Never mark PASS without running the request. Record endpoint, HTTP status and a snippet of the response or the DB row.
3. For every FAIL give the root cause as file:line and a one-line fix. Do not apply the fix.
4. Severity: P0 money loss, security hole or tenant leak; P1 broken flow or wrong money; P2 wrong or missing behaviour; P3 polish.
5. Use dummy phones 90000000xx, emails at qatest.local, GSTIN 24QATEST0000Z1, vehicle numbers QA01-TS-0001 style. Never a real number.
6. For notifications set providers to dry run or a local sink (127.0.0.1:9). Nothing may leave the machine.

DUMMY DATA TO CREATE FIRST
- 1 corporate client "QA-TEST Corp Pvt Ltd" (Gujarat, GSTIN above) with rate cards for airport, rental 8h/80km and 12h/120km, outstation, for Sedan and SUV, state GJ and RJ.
- 2 client users: desk (can book) and viewer.
- 4 drivers (one with expired DL, one blocked), 3 vehicles (one with expired insurance), 1 vendor with bank details.
- 1 government contract "QA-TEST-GEMC-001" with cycle day 16, tenure 2 years, EMD 50,000.
- 1 ETMS site, 2 shifts (one night shift 22:00 to 06:00), 6 employees (2 women), 1 escort.
- 1 rental rate plan (daily 2,000, weekly 12,000, monthly 40,000, 300 km/day, extra km 10, extra hour 200, deposit 5,000, GST 18) and 1 renter with KYC.
- 2 promo codes (one usage limit 1, one 10 percent cap 100).

FLOWS TO TEST (for each: happy path, then every edge case listed)
A. Corporate booking: create one trip per duty type (airport 20 km; rental 8h at 60 km and 12h at 100 km; outstation 1 day 276 km; outstation 2 days 500 km). Edge: no client, other tenant's client, unknown service type, past date, end before start, text distance.
B. Assign and re-assign: assign driver + vehicle + driver amount; re-assign to a new driver by phone; assign blocked driver, expired vehicle, other tenant's driver; check old driver availability, notification count, billing unchanged.
C. Duty slip (public link): open with GPS, start km, end km lower than start, add day, start again on a running day, day beyond booked end, charges with and without receipt photo, negative charge, submit without signature, submit with rating 9, resubmit after lock, guess codes like the trip code.
D. Close and bill: close each trip, bill each, re-bill, negative override, GST override, bill before close, bill a cancelled trip.
E. Consolidated invoice: tax invoice over two trips with different GST rates, proforma, cancel, lock, receive, re-invoice the same trips, invoice another client's trip.
F. Money: pay driver more than owed, pay twice sequentially, pay 3 times in parallel (`curl ... &` three times), receive payment on an unbilled trip, receive negative, receive over billed.
G. Status: PATCH status through every illegal transition (settled from assign_pending, cancelled from settled, assigned from cancelled, billed with no bill), cancel a trip on a locked invoice.
H. Client portal: login desk and viewer, list trips, read other client's trip and PDFs by id, book with end before start, book for a client with no rate card, cancel, rate 7 stars, invoices list vs real tax invoices.
I. Retail website funnel: quote all duty types (compare to rate card math), book_now with browser price 1, bogus visitor id, another tenant's enquiry, apply coupons (valid, reuse, switch, expired, other tenant's, anonymous), mirror_stage paid without auth, createOrder twice, forged verify signature, webhook bad signature, empty add_partner and business_inquiry.
J. Retail admin: mark paid twice on the same enquiry, negative fare, cancel then assign, settle and pay on cancelled, cancel a completed booking, un-assign a completed booking, re-assign and check old driver freed, settlement overpay, concurrent settlements, pay_driver 3 in parallel, refund approve replay, mark_settled without approve.
K. Government: PATCH cycle_day 0/31/99/-1/"abc"; cycle preview for dates around the billing day (expect END-month label); raise invoice with no label, typed label, same month twice, gross 0/negative/text, duplicate invoice number, bad date; payouts of each type with TDS 1/2/0/150/-5/"abc", amount over gross, unknown type, unknown driver; receipt partial/full/over/negative/any status; terms of each kind with bad values; all four reports with filters and CSV (check escaping of commas, quotes and =SUM), totals vs SQL; recon vs collections; contract list tabs vs DB statuses.
L. ETMS: cross-tenant customer on site/employee, CSV import with bad phones and duplicates, employee in two shifts, trip start without driver, night trip with women first/last without escort, board with otp "null", wrong OTP, no-show twice within 120 s, end then start again, billing run twice, billing with create_invoice false, vendor payouts persisted, GST rounding on 225 at 5 percent.
M. Rental: quote 3 / 8 / 31 days and 3 hours, double-book same vehicle, same customer two cars, negative total, deposit negative, handover without KYC/photos/odometer, OTP sign, extension into a conflict, return odometer below handover, return reconciliation (extra km, fuel, damage), settlement (expect invoice), cancel after handover, .exe upload.
N. Masters and documents: create driver/vehicle with bad dates, bogus status, negative seats, duplicate phone and registration; upload PNG, fake PDF (MZ bytes), 11 MB, path traversal filename; upload and PATCH a document as a limited-role user; read document file without token.
O. Roles: create a limited role (two modules), log in as it, hit every workspace (expect 403 elsewhere), try to change own role, grants, another user's password, deactivate self.
P. Tenancy: org_owner token on /platform (expect 403), platform login at the tenant door, create tenant from Control Center, suspend, old token after suspend, new tenant admin ?tenant_id=1, unknown host branding, token of tenant A with host of tenant B.
Q. Notifications (Settings): store a provider secret and GET it back (must be masked), set secret_env to JWT_SECRET (must refuse), go live with no key (must refuse), create a template with an unknown variable, preview with missing variables, create a rule for one event and trigger the business action, disable the rule and trigger again, dedupe window, opt-out then trigger, quiet hours, test send on a dry-run provider, retry a failed row, event with no template, emit for another tenant's customer. Then build the coverage matrix: every event in catalogue.js vs emitted in code vs templated vs rule enabled.
R. Finance: double settle an invoice, negative receipt, delete a paid invoice, tax invoice with no GST percent for a GSTIN client, unbalanced journal, expense pay over payable, wallet recover over balance, bank match to a non-existent target twice, GSTR-1 totals vs SQL, trial balance Dr = Cr, settlement export vs DB.
S. Integrity SQL at the end: trips billed with no bill number, settled with no driver, invoices with no lines, end km below start km, payments above billed, orphan rows, duplicate (contract, month) cycles, cycles with no window, payouts with no date.

OUTPUT (strict)
A) Feature inventory exercised with REAL / PARTIAL / MOCK per module.
B) Numbered test cases: ID | flow | steps | expected | actual | PASS/FAIL/BLOCKED | severity | evidence.
C) Ranked problems: root cause file:line and one-line fix.
D) QA-TEST rows created (table and ids) and the cleanup SQL.
E) Demo readiness verdict for client side, vendor side, internal side.
