# ZeniaFleets — Self-Drive Rental Workspace
## Architecture, Product & Implementation Specification

**Status:** DRAFT v0.1 (architect package, pre-build)
**Date:** 2026-08-24
**Owner:** Yogesh Sharma, ZeniaPex India Pvt Ltd
**Workspace:** `vehicle_rental` (already scaffolded in the platform)
**Base platform:** pulpit-fleet-ops (Node/Express + Sequelize + MySQL 8, React/Vite consoles, Flutter apps)

> House rule: no em or en dashes anywhere. This is the deliverable required by the master prompt sections 66, 72 and 74: inspect first, then Assessment, Gap Analysis, Proposed Architecture, ERD, Screen Map, API Map, Phased Plan, and only then build. Every requirement is tagged **REUSE** (exists, use as-is), **EXTEND** (exists, add to it) or **NEW** (build).

---

## 0. Executive summary

This is not "a rental booking page". It is a complete Self-Drive Rental Operating System that lives as a native ZeniaFleets workspace and is sellable as its own SaaS product. The headline finding from inspecting the codebase: the platform is already ~50 percent of the way there because self-drive rental shares its entire spine with the fleet product we already run.

Two decisive facts from the inspection:
1. The `vehicle_rental` workspace **already exists** in the module registry with 7 module stubs (`rental.reservations, rental.availability, rental.agreements, rental.handover, rental.returns, rental.claims, rental.leasing`), exactly as ETMS was pre-scaffolded.
2. **11 rental notification events are already catalogued** in the notification engine: `rental.booking_confirmed, rental.pickup_reminder, rental.agreement_ready, rental.handover_done, rental.return_reminder, rental.return_charges, rental.deposit_refunded, rental.claim_raised, rental.challan_received, rental.lease_invoice, rental.lease_expiring` (all `live:false`, waiting for producers).

So the workspace shell, navigation, RBAC keys and the communications event set are done. The build is: the rental data layer, the availability engine (the one genuinely hard part), the booking lifecycle, the inspection and settlement engines, and the customer-facing marketplace and SaaS product layer.

---

## A. Existing Architecture Assessment (what we reuse)

Inspected: `api/src/db.js` (96 models), `api/src/modules.js`, `api/src/routes/*`, `api/src/services/*`, the ETMS build (`etms_*`, `services/etms-ops.js`).

### A.1 Reuse map
| Rental capability | Existing asset (file) | Verdict | Note |
|---|---|---|---|
| Workspace, nav, RBAC keys | `modules.js` `vehicle_rental` + 7 module stubs | REUSE | Already present; swap stubs for real pages |
| Comms events (11) | `services/notify/catalogue.js` rental.* | REUSE | Wire producers, flip `live` at go-live |
| Notification delivery (WA/SMS/email/push) | `services/notify/` (149-event engine, dry_run) | REUSE | Same drivers: ZeniaChat, 2Factor, SMTP, http_template |
| Vehicle master | `models/fleet_vehicles.js` (ownership, vendor_id, seats, class, RC/insurance/PUC/permit/fitness expiry, fuel_type) | EXTEND | Add rental config + operational current-km/fuel/location |
| Owner / host / vendor party | `models/vendors.js` (code, GSTIN, PAN, bank, TDS defaults, `vendor_type`, `pay_day`, status) | REUSE | `vendor_type` gains `owner`/`host`; co-ownership % is NEW |
| B2C retail customer identity | `models/rider_users.js` + `rider_otps` + `routes/rider.js` portal | REUSE | Phone-OTP + portal already exist |
| B2B leasing customer | `models/customers.js` (`service_types` already includes "Rental", GSTIN, rate cards, credit days, RCM flag) | REUSE | Corporate leasing path |
| Documents + KYC + agreements + inspection photos | `models/documents.js` (polymorphic `owner_type/owner_id`, `slot`, S3 `storage`, `doc_no`, `issued_on`, `expires_on`, verify workflow, sha256) + `services/docstore.js` + `services/s3.js` | REUSE | One system for every file type incl. photos |
| Inspection with photos + GPS + signature + OTP | `routes/duty.js` + `models/trip_slip_media.js` (duty-slip pattern) | REUSE PATTERN | Handover/return mirror this |
| Finance ledger + invoices + settlement + Zoho | `fin_accounts/journals/journal_lines`, `corporate_invoices*`, `vendor_recons`, `money_ledger`, `services/billing.js`, `invoice-no.js`, `invoice-doc.js`, `zoho*` | REUSE | Do not build a second finance system |
| Payments / gateway | `services/razorpay.js`, `corporate_receipts`, `corporate_trip_payments` | REUSE | Provider-abstracted; add deposit lifecycle |
| Inquiries -> quote -> booking | `crm_leads`, `crm_lead_activities`, `crm_quotations`, `crm_quotation_lines`, `business_inquiries` | REUSE | Rental inquiry funnel |
| Document-expiry engine + schedulers | `services/notify/scheduler.js` (doc expiry, reminders) | REUSE | Add rental doc + DL expiry |
| Customer / owner / vendor portals | `routes/rider.js`, `routes/client.js`, ETMS `routes/emp.js` `drv.js` `vendor.js` + `services/etms-ops.js appAuth` phone-OTP | REUSE PATTERN | Same aud-scoped JWT + wall discipline |
| Audit trail | ETMS `audit_log` + service `audit()` pattern | REUSE PATTERN | One `rental_audit_log` on the same shape |
| RBAC + entitlements + plans | `roles`, `role_grants`, `entitlements`, `plans`, `tenant_subscriptions`, `usage_meters` | REUSE | Rental roles + plan gating |
| Maps / distance / geocode | `services/distance.js`, `services/geocode.js` | REUSE | Delivery distance, location |
| Multi-tenant isolation | `tenant_id` on every row, JWT `tid`, `scoped()`/`cc()` wall | REUSE | Non-negotiable, already enforced |

### A.2 What this means
Roughly 15 of ~22 subsystems the master prompt asks for are already built and battle-tested in production adjacent workspaces. The rental workspace inherits authentication, tenancy, RBAC, finance, documents, notifications, payments, inquiries and the vehicle/vendor/customer masters for free.

---

## B. Gap Analysis (the genuinely net-new work)

Everything above is plumbing we own. The net-new build, in rough order of difficulty:

1. **Availability engine (hardest, highest risk).** Concurrency-safe: two users must never book the same vehicle for overlapping periods. Must consider existing bookings, buffer/prep time, maintenance, inspection holds, document expiry, vehicle status and location. Solved at the database layer, not the UI (see D.4).
2. **Rental data layer** (~20 `rental_*` tables, section D).
3. **Booking lifecycle state machine** (18 states, section I).
4. **Digital condition map + inspection engine** (tap-a-car-diagram damage capture, handover vs return comparison).
5. **Fuel, KM, damage, deposit engines** (policy-driven calculators feeding settlement).
6. **Final settlement engine** (the money math at return).
7. **Co-ownership + owner/host settlement** (ownership %, revenue share, fixed/min-guarantee payouts).
8. **Pricing engine** (base + duration slabs + weekend/holiday/season/demand rules).
9. **Cancellation engine** (time-tiered refund policy).
10. **Customer marketplace portal** (search by location+dates, filter, vehicle cards, booking flow, KYC, agreement, payment).
11. **SaaS product layer** (landing/intro page, self-serve onboarding wizard, per-role features, pricing tiers) — section H.

---

## C. Proposed Architecture

### C.1 Principle
Extend, do not fork. The rental workspace is a set of `rental_*` models, one `services/rental-ops.js` operations service (mirroring `etms-ops.js`), one admin sub-router `routes/rental.js` mounted at `/admin/v1/rental`, and app/portal mounts that reuse the phone-OTP `appAuth` pattern. Finance, documents, notifications and payments are called, never re-implemented.

### C.2 Surfaces
| Surface | Mount | Audience | Reuse |
|---|---|---|---|
| Admin + ops console | `/admin/v1/rental` (React/Vite `admin/`) | Rental manager, branch manager, ops, finance, inspector | Workspace shell, RBAC, nav (stubs -> pages) |
| Customer marketplace + account | `/cust/v1` + a public marketplace site | Retail self-drive customers | `rider_users` identity, rider portal pattern |
| Owner / host portal | `/owner/v1` (aud:"own") | Vehicle owners / hosts | ETMS `appAuth` phone-OTP pattern |
| Vendor portal | `/vendor/v1` (exists for ETMS, add rental scope) | Fleet-supplying vendors | Existing vendor portal |
| Inspector mobile | Flutter app (or mobile-web) | Field inspectors at handover/return | ETMS driver-app pattern; camera + offline outbox |

### C.3 Backend services (modular)
`rental-ops.js` (canonical operations, like `etms-ops.js`): availability, pricing, booking lifecycle, inspection, fuel, km, damage, deposit, settlement, owner-settlement. Each is a pure tenant-scoped function throwing `OpError(status, code, message)`; routes translate to HTTP. Domain events (`BookingConfirmed`, `BookingReturned`, ...) trigger availability update, notification, invoice, ledger, calendar and audit as side effects (section I.3).

### C.4 Integration points (deep, native)
- **Finance:** every money movement writes a `fin_journals` entry via the existing ledger; rental invoices use `invoice-no.js` + `invoice-doc.js`; owner/vendor payouts flow through `money_ledger` + `vendor_recons`; Zoho push reused.
- **Documents:** vehicle docs, customer KYC, agreements and all inspection photos are `documents` rows (`owner_type` = `rental_vehicle | rental_customer | rental_booking | rental_inspection`), stored on S3 with signed URLs.
- **Notifications:** the 11 catalogued `rental.*` events plus any additions are fired from `rental-ops.js` via `notify.emit`.
- **Inquiries:** `crm_leads` with a `rental` source feed the funnel; `crm_quotations` become bookings.
- **Masters:** vehicles are `fleet_vehicles` + a `rental_vehicle_config`; owners/vendors are `vendors`; customers are `rider_users` (+ KYC) or `customers` (leasing).

---

## D. Data Model / ERD

### D.1 Design rules
Every `rental_*` table carries `id, tenant_id, created_at, updated_at, created_by, updated_by, status` and is tenant-scoped. FKs to shared masters use `constraints:false` in Sequelize (the house convention) with real indexes on `tenant_id, vehicle_id, customer_ref, booking_id, status, pickup_at, return_at`. Photos never live as blobs in MySQL; they are `documents` rows on S3.

### D.2 New tables (relationships to existing in brackets)
| Table | Purpose | Key columns | References |
|---|---|---|---|
| `rental_vehicle_config` | 1:1 rental setup for a vehicle | vehicle_id, min/max_duration, allowed_km_day, unlimited_km, deposit_default, geo_restriction, min_age, dl_class, delivery/pickup/cleaning/late/cancellation charge, fuel_policy, active | [fleet_vehicles] |
| `rental_vehicle_state` | live operational state | vehicle_id, current_km, fuel_level, current_location, rental_status (available/booked/handover/on_rent/inspection/maintenance/blocked/overdue) | [fleet_vehicles] |
| `rental_rate_plans` | reusable price plans | scope (vehicle/class/branch), daily/weekend/weekly/monthly, extra_km_rate, extra_hour_rate, extra_day_rate, km_allowance, unlimited_km, deposit | [fleet_vehicles] |
| `rental_pricing_rules` | dynamic modifiers | type (weekend/holiday/season/demand), multiplier, date range, scope | [rental_rate_plans] |
| `rental_vehicle_ownership` | co-ownership + payout terms | vehicle_id, owner_id, ownership_pct, payout_type (revenue_share/fixed_monthly/min_guarantee), share_pct, fixed_amount, min_guarantee, expense_share_pct, responsibilities(JSON) | [fleet_vehicles],[vendors] |
| `rental_customer_kyc` | B2C KYC profile | customer_ref (rider_users.id), dob, address, city, state, dl_number, dl_expiry, dl_class, kyc_status (pending/submitted/review/verified/rejected/expired), risk_status | [rider_users] |
| `rental_inquiries` | lead funnel | customer_ref, vehicle_type, pickup/return loc + date, duration, budget, km_req, notes, lead_status | [crm_leads] |
| `rental_quotes` | quote before booking | inquiry_id, vehicle_id, rate_plan_id, amounts(JSON), valid_until, quote_status | [rental_inquiries] |
| `rental_bookings` | the core aggregate | booking_no, customer_ref, vehicle_id, branch_id, pickup_at, return_at, actual_return_at, buffer_min, rate_plan_id, km_included, deposit, source (instant/inquiry), status, totals(JSON), idempotency_key(unique) | [fleet_vehicles],[rider_users] |
| `rental_booking_items` | invoice line items | booking_id, kind (base/extra_day/extra_hr/extra_km/fuel/damage/cleaning/late/delivery/discount/tax), qty, rate, amount | [rental_bookings] |
| `rental_booking_addons` | booked add-ons | booking_id, addon_id, qty, price | [rental_bookings],[rental_addons] |
| `rental_addons` | configurable add-ons | name, price, tax, per (day/booking), active | tenant |
| `rental_inspections` | handover + return records | booking_id, kind (handover/return), odo_km, fuel_level, checklist(JSON), signed_by, signed_at, gps | [rental_bookings] |
| `rental_vehicle_conditions` | per-part damage on an inspection | inspection_id, part, damage_type, severity, description, est_cost, is_existing, is_new, photo_doc_id | [rental_inspections],[documents] |
| `rental_damages` | reconciled damage + charge | booking_id, part, type, severity, responsibility (customer/company/insurance/waived), charge_type, amount, claim_status | [rental_bookings] |
| `rental_fuel_txns` | fuel policy math + refuels | booking_id, vehicle_id, start_fuel, end_fuel, capacity, price_per_litre, difference_l, adjustment_amt, receipt_doc_id | [rental_bookings] |
| `rental_km_logs` | KM math (audit) | booking_id, start_km, end_km, total_km, included_km, extra_km, extra_charge | [rental_bookings] |
| `rental_extensions` | extension requests | booking_id, old_return_at, new_return_at, extra_amount, ext_status | [rental_bookings] |
| `rental_deposits` | deposit lifecycle | booking_id, amount, method, held/adjusted/refunded amounts, refund_ref, deposit_state (held/partial/adjusted/refunded) | [rental_bookings] |
| `rental_agreements` | digital agreement | booking_id, version, template_id, pdf_doc_id, signed_by, signed_at, accepted | [rental_bookings],[documents] |
| `rental_payments` | payments + gateway | booking_id, txn_id, gateway, amount, tax, method, pay_status, is_deposit, idempotency_key | [rental_bookings] |
| `rental_invoices` | rental GST invoice header | booking_id, invoice_no, sac (9966), gst_pct, cgst/sgst/igst, total, pdf_doc_id, locked | [rental_bookings] |
| `rental_settlements` | final money reconcile | booking_id, gross, extra_days, extra_km, fuel, damage, cleaning, late, delivery, discount, tax, advance, deposit_adj, net_balance | [rental_bookings] |
| `rental_owner_settlements` | owner/host payout | owner_id, period/booking_id, gross, platform_fee, maint_adj, damage_adj, other_adj, owner_share, already_paid, net_payable | [vendors],[rental_bookings] |
| `rental_maintenance` | service triggers | vehicle_id, trigger (km/cycles/damage/accident), due_km, maint_status (healthy/due/overdue/under) | [fleet_vehicles] |
| `rental_challans` | traffic e-challan recovery | vehicle_id, booking_id, challan_no, date, amount, source (VAHAN), recovery_status | [fleet_vehicles],[rental_bookings] |
| `rental_audit_log` | immutable change trail | entity, entity_id, action, actor_kind, actor_id, before/after(JSON) | tenant |

### D.3 Reuse instead of new
Customers = `rider_users` (+ `rental_customer_kyc`). Owners/vendors = `vendors` (+ `rental_vehicle_ownership`). Vehicle master = `fleet_vehicles` (+ `rental_vehicle_config` + `rental_vehicle_state`). Photos/docs/agreement PDFs = `documents`. Ledger = `fin_journals`. Inquiries = `crm_leads`/`crm_quotations`. Do not duplicate these.

### D.4 Availability + double-booking prevention (critical)
- A vehicle is available for [pickup_at, return_at] only if no `rental_bookings` row in a blocking status (`confirmed, ready, handover, on_rent, overdue, inspection`) overlaps [pickup_at, return_at + buffer_min], and no maintenance/inspection/block hold overlaps, and the vehicle status is available and its legally-required docs are not expired.
- Confirmation runs inside a **single DB transaction**: `SELECT ... FOR UPDATE` on the vehicle row (or a dedicated `rental_vehicle_locks` row), re-check overlap under the lock, insert the booking, commit. MySQL has no range-exclusion constraint, so the row lock plus in-transaction overlap check is the guarantee, not a UNIQUE index.
- Every confirm carries a client `idempotency_key` (unique) so a retried payment or double-tap cannot create two bookings.
- Acceptance test (from the master prompt): two concurrent confirms for the same vehicle and overlapping window, exactly one succeeds, the other gets `409 VEHICLE_UNAVAILABLE`.

---

## E. Screen Map

### E.1 Admin + Operations (React/Vite, reuse the ZeniaFleets design system)
Dashboard, Rental Calendar (day/week/month, vehicle rows, color states), Bookings (list + detail + create), Inquiries (list + detail, one-click to quote to booking), Vehicle Rental Profile, Availability, Rate Plans + Pricing Rules, Customers + KYC, Owners + Owner Settlement, Vendors + Vendor Settlement, Handover, Inspection, Vehicle Condition Map, Active Rental, Return, Damage, Fuel, KM, Payments, Security Deposits, Settlement, Invoices, Documents, Maintenance, Reports, Analytics (utilization, revenue/vehicle, ROI, profitability), Settings.

### E.2 Customer marketplace + account (mobile-first)
Landing/intro (see H.1), Search (pickup/return location + dates), Vehicle Listing (filters: type/price/transmission/fuel/seats/brand/KM policy/deposit), Vehicle Details, Booking flow (details -> KYC -> documents -> summary + add-ons -> payment -> agreement -> confirmation -> pickup instructions), My Bookings, Active Rental (status + track + extend + report), Extension, Report Damage/Accident, Return status, Invoices, Payment history, Rental history, Profile + KYC.

### E.3 Owner / host portal
Vehicles, Bookings on my vehicles, Revenue, Earnings, Expenses, Maintenance, Payouts, Statements, Documents, Settlement history.

### E.4 Vendor portal
Vehicles, Active vehicles, Rental revenue, Commission, Payable, Pending documents, Utilization.

### E.5 SaaS onboarding (see H.2)
Signup, Verify, Onboarding wizard (org -> branch -> vehicles -> rate plans -> KYC config -> agreement template -> go live), then the workspace.

---

## F. API Map (`/api/rental/*`, existing Zenia API standard: JWT + `{ok,...}` envelope + tenant from token)
```
GET   /api/rental/vehicles                 list rentable vehicles
GET   /api/rental/vehicles/:id             vehicle + config + live state
POST  /api/rental/availability             {vehicle|class, pickup_at, return_at} -> available?
GET   /api/rental/calendar                 day/week/month grid
POST  /api/rental/inquiries                create inquiry (+ /:id, PATCH)
POST  /api/rental/quotes                   inquiry -> quote
POST  /api/rental/bookings                 create/confirm booking (idempotent, txn-locked)
GET   /api/rental/bookings                 list/filter; /:id detail
POST  /api/rental/bookings/:id/extend      extension (revalidates availability)
POST  /api/rental/bookings/:id/handover    handover + starting inspection
POST  /api/rental/bookings/:id/return      return + ending inspection
POST  /api/rental/bookings/:id/inspection  inspection record + photos
POST  /api/rental/bookings/:id/damage      damage capture/reconcile
POST  /api/rental/bookings/:id/fuel        fuel record + policy math
POST  /api/rental/bookings/:id/settlement  compute final settlement + invoice
POST  /api/rental/bookings/:id/cancel      cancellation (policy-tiered refund)
GET   /api/rental/customers  /:id  + /kyc  customer + KYC
GET   /api/rental/owners  /:id  /settlement
GET   /api/rental/vendors /:id  /settlement
POST  /api/rental/payments                 payment + deposit (idempotent)
GET   /api/rental/invoices /:id
GET   /api/rental/documents                (delegates to docstore)
GET   /api/rental/reports  /analytics
POST  /api/rental/webhooks (outbound: booking.*, payment.*, inspection.completed, settlement.completed)
```
Standard on every endpoint: auth, RBAC, validation, pagination, filtering, sorting, search, rate limiting, idempotency for payments and booking confirm, audit logging.

---

## G. India compliance (self-drive, baked into the build)
Confirmed against domain research. The recurring principle: these are **tenant-and-branch-configurable settings, never national constants**, and tax rates are **never hardcoded**.

| Area | Requirement | Where it lands |
|---|---|---|
| Operating licence | Self-drive runs under the **Rent-a-Cab Scheme, 1989** (s.75 Motor Vehicles Act): the operator holds a rent-a-cab licence and vehicles are commercially registered for hire. | `documents` (licence + expiry) |
| Plate category | Self-drive rental cars carry a **BLACK plate with YELLOW lettering** (a distinct category from the yellow-plate driver-operated taxi and the private white plate). This is the plate Zoomcar/Revv/Myles fleet cars use. Store `registration_type` (private / commercial-taxi / self-drive-rental), `plate_category`, `permit_number`, `permit_state`, `permit_expiry`. **Block listing a vehicle for self-drive unless it is in the self-drive category with a valid permit.** State RTO adoption varies (Karnataka + Maharashtra most mature). | `rental_vehicle_config` + availability gate |
| GST on rental (do NOT hardcode) | **Self-drive, WITHOUT operator** is leasing/rental of goods: SAC **9973 / 997311** (leasing of transport equipment without operator), where renting attracts the **same rate as supply of the like goods** (a car is 28 percent), so pure without-operator rental can attract **28 percent**. **WITH operator** (driver) is SAC **9966** at **5 percent no-ITC or 12 percent with-ITC**, with **RCM** when a non-body-corporate supplies a body corporate (Notification 13/2017 as amended by 22/2019). The exact classification for our specific product must be **CA-confirmed** before go-live. Therefore: a **configurable GST rate table keyed by service type**, SAC stored **on the rate plan**, an **RCM flag**, an **ITC option**, and CGST/SGST vs IGST split by **place of supply** (renter state vs branch state). | `rental_rate_plans` (SAC), `rental_invoices` (rate/RCM/split) |
| Driving licence verification | Verify DL number, class (LMV for cars), and expiry before handover; validity check against **Parivahan/Sarathi**; block handover on expired/invalid DL. Per-tenant policy: **minimum age** and **minimum licence-held duration** (operators commonly require 1 year). ID + selfie/liveness; follow UIDAI norms for Aadhaar (DigiLocker/offline XML, never store raw Aadhaar images). | `rental_customer_kyc` + handover gate |
| Security deposit | Refundable, **per vehicle-class / per-plan** (configurable, support zero-deposit for verified users). A distinct financial object with lifecycle authorized/held to captured to partially-deducted to refunded, **separate from rental revenue**. Support both **card pre-auth hold** and **collect-and-refund**. | `rental_deposits` |
| Traffic e-challan | The **registered owner (the operator) is presumptively liable** for camera/e-challans (raised against the registration number). Look up on **echallan.parivahan.gov.in / VAHAN** by registration, map to the booking active at the offence datetime, recover from the renter per the agreement (deposit deduction + admin fee). First-class module + scheduled lookup job. | `rental_challans` (event `rental.challan_received` exists) |
| Insurance | Must be a **commercial/rental-use** policy (a private policy is voided if the car is commercially rented). Track insurer, policy no., coverage, expiry; block listing on expiry. Optional per-booking **damage-waiver / CDW add-on** (revenue + risk transfer, sets the renter deductible). | `documents` + availability gate + `rental_addons` |
| Audit + records | Immutable log of rate/booking/agreement/refund/settlement changes for dispute and audit. | `rental_audit_log` |

**RBAC note (from research):** role alone is insufficient. Enforce **row-level scoping**: Branch Manager sees one branch, Owner/Host and Customer see only their own rows. Owner/Host and Customer are **external self-service** roles; the rest are internal.

---

## H. SaaS product layer (sell it, not just build it)

### H.1 Landing / introduction page (the pitch)
A dedicated marketing/intro page (public), reusing the ZeniaFleets visual language:
- **Hero:** "Run your entire self-drive rental business from one screen." Sub: booking to handover to settlement to owner payout. Primary CTA "Start free" + secondary "Book a demo". A live availability-search widget as the hero interaction.
- **Value props (3-4):** Real-time availability with zero double-bookings · Photo + condition-map handover that ends deposit disputes · Automatic owner/host settlement · GST-ready invoicing and finance built in.
- **Feature sections:** Booking + calendar, Availability engine, Handover/return inspection, Fuel/KM/damage, Deposits + settlement, Owner/host payouts, Customer marketplace, Reports + ROI.
- **Who it is for:** self-drive operators, car-rental fleets, host/marketplace operators, corporate leasing.
- **Social proof / metrics** (honest, no fabrication), **transparent pricing** (H.4), **FAQ**, **final CTA**.

### H.2 Self-serve onboarding wizard (new operator, first 10 minutes)
1. **Create account** (email + phone OTP) -> tenant provisioned, `vehicle_rental` workspace auto-enabled.
2. **Organization** (legal name, GSTIN, address, logo).
3. **First branch / location** (city, address, geofence).
4. **Add vehicles** (manual or bulk import using the master-data importer: registration, make/model, class, seats, fuel, photos, RC/insurance/permit + expiry).
5. **Rate plans** (daily/weekly/monthly, extra-KM, deposit, fuel policy, KM allowance).
6. **KYC config** (which documents required) + **agreement template** (pick/edit).
7. **Go live** checklist (at least 1 vehicle configured + 1 rate plan + agreement template + payment provider) -> dashboard.
A progress checklist on the dashboard (like the existing `fleet/onboarding` endpoint pattern) shows completion computed from real data.

### H.3 Per-role feature matrix
| Role | Can do |
|---|---|
| Super Admin (platform) | Everything, all tenants, plan catalogue |
| Tenant Admin | Full rental workspace, config, users, billing |
| Rental Manager | Bookings, availability, pricing, customers, reports |
| Branch Manager | Own-branch bookings, vehicles, ops |
| Operations / Inspector | Handover, return, inspection, photos, damage, fuel/KM (mobile) |
| Finance Manager | Payments, deposits, invoices, settlements, owner/vendor payouts, ledger |
| Owner / Host | Own vehicles, bookings, earnings, payouts, statements, documents (portal, read-mostly) |
| Vendor | Supplied vehicles, revenue, commission, payable, documents (portal) |
| Customer | Search, book, pay, KYC, agreement, extend, report, invoices, history (marketplace) |

### H.4 Pricing tiers (SaaS gating, reuses `plans` + `usage_meters` + `entitlements`)
| Tier | Gates | Target |
|---|---|---|
| **Starter** | up to ~25 vehicles, 1 branch, 3 users, core booking+availability+inspection+invoicing | solo/small operators |
| **Growth** | up to ~150 vehicles, multi-branch, owner/host settlement, customer marketplace, analytics, API | scaling operators |
| **Enterprise** | unlimited vehicles + branches, SSO, custom agreement templates, webhooks, dedicated support, white-label | fleets / marketplaces |

---

## I. Booking lifecycle + critical flows

### I.1 State machine
`inquiry -> draft -> pending_kyc -> pending_payment -> confirmed -> ready_for_pickup -> handover -> active -> extension_requested -> overdue -> returned -> inspection_pending -> settlement_pending -> completed`, plus `cancelled` and `no_show`. Each transition is guarded (for example, `handover` requires verified KYC + valid DL + signed agreement + deposit held) and audited.

### I.2 The four flows (from the master prompt)
- **Customer booking:** search -> select -> details -> KYC -> documents -> pricing -> payment -> agreement -> confirmation.
- **Admin booking:** inquiry -> customer -> availability -> quote -> booking -> payment -> agreement -> handover.
- **Handover:** verify customer + KYC -> starting inspection (KM, fuel, condition map, mandatory photos) -> existing damage recorded -> signature -> handover, vehicle -> `on_rent`.
- **Return:** ending KM + fuel -> inspection + photos -> damage comparison (handover vs return) -> extra KM + fuel difference + charges -> final settlement -> deposit adjust/refund -> invoice -> completed -> maintenance evaluation.

### I.3 Domain events -> side effects
`BookingConfirmed` -> availability hold + `rental.booking_confirmed` + invoice draft + calendar + audit. `HandoverDone` -> vehicle `on_rent` + `rental.handover_done` + agreement locked. `BookingReturned` -> inspection + settlement + `rental.return_charges` + deposit refund + ledger + owner settlement + `rental.deposit_refunded` + maintenance check.

### I.4 Settlement math (final)
`base + extra_days + extra_hours + extra_km + fuel_difference + damage + cleaning + late_fee + delivery/pickup + other + taxes - discount - advance_paid = final`, then `final - deposit_adjustment = balance_due_or_refund`. Owner settlement: `gross - platform_fee - maintenance_adj - damage_adj +/- other = owner_share`, distributed by `rental_vehicle_ownership` percentages.

---

## J. Non-functional (design for scale from day one)
- **Scale:** 100 to 10,000+ vehicles, multi-city, multi-branch, multi-owner, multi-tenant. Availability and calendar queries are indexed on `(tenant_id, vehicle_id, pickup_at, return_at, status)`; the fleet is never loaded whole into the browser (pagination + server-side search).
- **Concurrency:** transactional booking confirm with row locking (D.4).
- **Security:** JWT per existing architecture, RBAC, tenant isolation, encrypted sensitive fields, signed S3 URLs, PII masking (never expose full DL/Aadhaar), audit logs, rate limiting, input validation, payment idempotency.
- **Performance:** cached availability lookups, background jobs for settlements/challans/reminders, image compression + thumbnails on S3, CDN for marketplace.

---

## K. Phased implementation plan (mirrors the master prompt's 15 phases)
| Phase | Scope | Tag |
|---|---|---|
| P1 | Inspect existing (this document) | DONE |
| P2 | Architecture + DB impact + ERD sign-off | this doc |
| P3 | Rental data layer: `rental_*` models + `migrate-rental.js` + register in db.js | NEW |
| P4 | Availability engine + concurrency test (two-user race) | NEW (critical) |
| P5 | Booking lifecycle + pricing + quote/inquiry (`rental-ops.js` + `routes/rental.js`) | NEW |
| P6 | Customer + KYC (`rental_customer_kyc`, reuse rider identity) | EXTEND |
| P7 | Handover + inspection + condition map + photos | NEW (reuse duty-slip + documents) |
| P8 | Active rental + extension | NEW |
| P9 | Return + fuel + KM + damage | NEW |
| P10 | Settlement + finance integration + invoice + deposit | NEW (reuse finance) |
| P11 | Customer marketplace portal + landing + onboarding wizard | NEW |
| P12 | Owner/host + vendor settlement + portals | NEW (reuse vendor portal pattern) |
| P13 | Reports + analytics + profitability/ROI | NEW |
| P14 | Testing (concurrency, tenant isolation, payments, pricing, settlement), security, performance | NEW |
| P15 | Production deploy + seed/demo data (20 vehicles, 5 owners, 5 vendors, 50 customers, 30 bookings) | NEW |

Each phase ships with its own smoke test against the live DB, throwaway tenant, self-cleaning, exactly as the ETMS build was verified.

---

## L. Acceptance criteria (the workspace is "done" when)
Vehicle configurable for rental; customer can search; availability accurate and race-safe; booking created; payment + deposit collected; KYC completed; agreement generated + signed; handover with starting KM/fuel/photos; active rental tracked; extension works; return with ending KM/fuel/photos; damage comparison; extra KM + fuel difference + charges computed; deposit adjusted/refunded; final invoice generated; finance ledger updated; owner/vendor settlement computed; availability updated; documents tracked; notifications fired; reports work; audit exists; customer sees history; tenant isolation holds; and existing ZeniaFleets functionality is not broken.

---

## M. Open questions (to lock before P3)
1. **B2C vs B2B first:** launch the retail self-drive marketplace first, or corporate leasing (reuses `customers`) first?
2. **Owner/host model:** are we running a marketplace (individuals list cars, Zoomcar-style host payouts) from day one, or company/vendor-owned fleet first with co-ownership added later?
3. **Payment gateway:** Razorpay (already integrated) for deposits + rentals, or add another?
4. **Inspector app:** reuse the Flutter driver-app shell for a rental inspector app, or mobile-web first?
5. **DL verification:** integrate a KYC/DL-verification provider (Parivahan/third-party) or manual verify in Phase 1?
6. **Deposit hold:** true payment-gateway hold/pre-auth, or collect-and-refund?

*End of DRAFT v0.1. On your sign-off (and the two answers that matter most, M1 and M2), I start P3: the rental data layer, exactly as ETMS began with WS-A.*
