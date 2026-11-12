# Functional Requirements Document — Zenia Fleet SaaS

| | |
|---|---|
| **Product** | Zenia — multi-tenant fleet & mobility SaaS |
| **Launch tenant** | Pulpit Mobility (`tenant_id = 1`) |
| **Document version** | 1.0 |
| **Date** | 23 July 2026 |
| **Status** | Baseline — describes the system as built and verified in the local environment |
| **Codebase** | `~/Desktop/pulpit-fleet-ops` (local only) |

**Status legend used throughout**

| Mark | Meaning |
|---|---|
| ✅ | Implemented and verified end-to-end |
| 🟡 | Implemented, with a stated limitation |
| ⬜ | Specified, not yet built |

> This FRD documents behaviour that exists in code. Where a capability is simulated
> (payments, messaging), it is marked 🟡 with the exact limitation, rather than
> being described as complete.

---

## 1. Purpose & Scope

### 1.1 Purpose
Zenia is a multi-tenant SaaS platform that runs a fleet operator's entire commercial
lifecycle — retail bookings, corporate contracts, government (GeM) contracts and
self-drive rental — on one shared master-data spine, sold per workspace and per cab.

### 1.2 Scope of this document
Functional requirements for the six workspaces, the shared platform services
(tenancy, auth, documents, pricing), and the public-facing website and driver
surfaces that feed them.

### 1.3 Out of scope
Mobile apps, the customer-facing marketing website's content/SEO, payment-gateway
production credentials, and infrastructure/deployment topology.

---

## 2. Product Overview

Zenia presents **one shell** with a workspace switcher. A tenant sees only the
workspaces it has purchased.

| # | Workspace | Purpose | Status |
|---|---|---|---|
| 1 | **Fleet Ops** | Retail bookings, dispatch, drivers & vehicles, settlements | ✅ |
| 2 | **Corporate** | B2B clients, contracts, rate cards, invoicing, sales pipeline | ✅ |
| 3 | **Government Contracts** | GeM tender-to-payment, digital logbook, BG/FD register | ✅ |
| 4 | **Enterprise Core** | Master data, pricing, finance/ops/platform modules, subscription | ✅ |
| 5 | **Employee Transport (ETMS)** | Roster, routes, cab allocation, transport billing | ⬜ |
| 6 | **Vehicle Rental** | Self-drive reservations, agreements, returns, claims | ⬜ |

**Governing principle — one master, every module.** Enterprise Core owns Vehicles,
Drivers, Fleets and Customers. Every other workspace *reads* those masters live; no
workspace keeps a private copy.

---

## 3. Architecture & Technology

| Layer | Technology | Local port |
|---|---|---|
| Database | MySQL 8 (Docker, `pulpit_fleet_mysql`) | 3307 |
| API | Node.js + Express 4 + Sequelize 6 | 5055 |
| Admin UI | React 18 + Vite + React Router 6 | 3016 |
| Auth | JWT (12 h), bcrypt password hashes | — |
| File storage | Local disk (`api/uploads/`), metadata in MySQL | — |

**Scale as built:** 46 Sequelize models · 7 routers · 132 REST endpoints · 41 UI pages.

Table and column names deliberately mirror the production `pulpit_rider_backend`
schema so a live `mysqldump` can be imported without code changes.

---

## 4. Actors, Roles & Entitlements

### 4.1 Actors

| Actor | Access | Notes |
|---|---|---|
| **Platform admin** (Zenia staff) | Cross-tenant | `role = platform_admin`, `tenant_id = NULL` |
| **Org owner** (tenant admin) | Single tenant, all purchased workspaces | `role = org_owner` |
| **Fleet admin / Dispatcher / Accountant** | *Not yet enforced* | Selectable in the UI's "Viewing as" control; see FR-AUTH-06 |
| **Driver** | Public duty-slip link only | No login |
| **Guest / passenger** | Duty-slip rating & sign-off | No login |
| **Website visitor** | Quote and book | No account required |

### 4.2 Requirements

| ID | Requirement | Status |
|---|---|---|
| FR-AUTH-01 | Users authenticate with email + password; the API issues a JWT valid 12 h carrying `id`, `email`, `role`, `name` and `tid` (tenant). | ✅ |
| FR-AUTH-02 | Passwords are stored only as bcrypt hashes (cost 10); comparison is case-sensitive and untrimmed. | ✅ |
| FR-AUTH-03 | Every admin endpoint except `/auth/login` requires a bearer token; a missing or invalid token returns 401. | ✅ |
| FR-AUTH-04 | A 401 from any screen clears the local session and returns the user to login. | ✅ |
| FR-AUTH-05 | A tenant sees only the workspaces in `tenants.workspaces`; others are hidden from the switcher. | ✅ |
| FR-AUTH-06 | Per-role authorisation restricting which modules a user may reach. | ✅ *Phase C.* Effective access = **tenant entitlement ∩ role grants**, enforced by middleware on every request; a path that maps to a module the caller lacks returns `403 MODULE_NOT_ENTITLED`. Verified across five roles. |
| FR-AUTH-07 | The role is read from the database on each request, not from the JWT, so revoking access takes effect immediately rather than at token expiry. | ✅ |
| FR-AUTH-08 | A scoped role cannot grant itself access — the grant matrix and subscription toggles are themselves gated modules. | ✅ *Verified: a Government Desk user PATCHing the matrix gets 403.* |
| FR-AUTH-09 | One role per tenant is `is_admin` and bypasses the matrix, so a bad grant edit can always be undone. | ✅ *Super Admin; the API refuses to edit its grants.* |

---

## 5. Cross-Cutting Requirements

### 5.1 Multi-tenancy

| ID | Requirement | Status |
|---|---|---|
| FR-MT-01 | Every operational row carries `tenant_id`. | ✅ |
| FR-MT-02 | The tenant is resolved **from the JWT (`tid`)**, never from a client-supplied parameter. | ✅ |
| FR-MT-03 | All reads and writes pass through a `scoped()` / `sc()` helper that folds `tenant_id` into the query. | ✅ |
| FR-MT-04 | A `platform_admin` (`tid = NULL`) may read across tenants; that is the only cross-tenant path. | ✅ |
| FR-MT-05 | Attaching a child record (e.g. a document) to an owner in another tenant must be refused. | ✅ *Verified: returns "Owner record not found".* |
| FR-MT-06 | A tenant has a plan, a cab entitlement (`cabs_limit`) and a usage count (`cabs_used`). | ✅ |

### 5.2 Document management (shared by every module)

| ID | Requirement | Status |
|---|---|---|
| FR-DOC-01 | One upload pipeline serves all modules, addressed by `owner_type` + `owner_id`. | ✅ |
| FR-DOC-02 | File bytes are stored on disk under `uploads/t<tenant>/<owner_type>/<owner_id>/`; only metadata is stored in MySQL. | ✅ |
| FR-DOC-03 | Accepted types: PDF, DOC, DOCX, XLS, XLSX, JPG, PNG, WEBP. Anything else is rejected with a readable reason. | ✅ |
| FR-DOC-04 | Maximum file size is 10 MB. | ✅ |
| FR-DOC-05 | Re-uploading into an occupied slot supersedes the previous file, increments the version (v1.0 → v1.1 → …) and deletes the superseded file from disk. | ✅ |
| FR-DOC-06 | Stored files are served with `X-Content-Type-Options: nosniff` and a restrictive CSP; only PDFs and images render inline. | ✅ |
| FR-DOC-07 | A file path may not escape the uploads root. | ✅ |
| FR-DOC-08 | **Uploading into a named slot ticks that owner's requirement flag; deleting the file clears it.** Document gates are therefore driven by files that exist. | ✅ |
| FR-DOC-09 | Each document displays its real filename, size, version, uploader and upload date. | ✅ |

### 5.3 Reliability

| ID | Requirement | Status |
|---|---|---|
| FR-REL-01 | A malformed request must return a JSON error, never drop the socket or exit the process. | ✅ |
| FR-REL-02 | Unhandled rejections and uncaught exceptions are logged without terminating the API. | ✅ |

---

## 6. Fleet Ops

Retail/B2C operations: website enquiries → paid bookings → dispatch → settlement.

### 6.1 Booking lifecycle (core business rule)

Bookings follow a **two-stage model**:

```
Website quote  →  trip_bookings_offline_visitor   (an ENQUIRY)
        ↓ advance payment
                  trip_bookings_offline           (a TRIP BOOKING)
```

| ID | Requirement | Status |
|---|---|---|
| FR-FO-01 | A website fare request creates a visitor/enquiry row with the quoted fare and a `visitorEntryId`. | ✅ |
| FR-FO-02 | An enquiry appears under **Enquiries**; it does **not** appear under Trip Bookings. | ✅ |
| FR-FO-03 | A trip becomes a Trip Booking only once the advance payment succeeds, which creates the booking with `source = "Website"`, `status = 1`, `payment_status = "PAID"`. | ✅ |
| FR-FO-04 | Booking status is one of: `1 Unassigned`, `2 Driver assigned`, `3 Completed`, `4 Cancelled`. | ✅ |
| FR-FO-05 | Payment status is one of `PAID`, `PENDING`, `FAILED`. | ✅ |
| FR-FO-06 | Every booking status change is written to a history log. | ✅ |

### 6.2 Screens

| ID | Requirement | Status |
|---|---|---|
| FR-FO-10 | **Dashboard** shows enquiry and booking counts by period (today/yesterday/weekly/monthly), revenue, pending payment, active trips, a 12-day bookings chart, top pickup cities and returning visitors (repeat enquiries from one IP). | ✅ |
| FR-FO-11 | **Enquiries** lists visitor rows with search and a per-phone repeat-visit count. | ✅ |
| FR-FO-12 | **Booking Management** lists confirmed bookings with filters (trip type, payment status, status), free-text search and pagination; header totals show booked value, received and pending. | ✅ |
| FR-FO-13 | **Drivers & Vehicles** manages the fleet, reading the Enterprise Core masters. | ✅ |
| FR-FO-14 | **Rate Cards** exposes outstation, local and rental fare tables plus route overrides and fixed cities. | ✅ |
| FR-FO-15 | **Fare Simulator** computes a quote for arbitrary inputs using the production fare engine. | ✅ |
| FR-FO-16 | **Invoices & Settlements** records payment settlements against bookings. | ✅ |
| FR-FO-17 | Dashboard KPI tiles should link through to the matching filtered list. | ⬜ *Open item — see §13.* |

---

## 7. Website Integration & Fare Engine

| ID | Requirement | Status |
|---|---|---|
| FR-FARE-01 | The public site can request a fare for outstation, local and rental trips and receive per-vehicle-class cards. | ✅ |
| FR-FARE-02 | Distances come from the Google Distance Matrix API; quotes match production to the paisa. | ✅ |
| FR-FARE-03 | Outstation pricing resolves in a fixed cascade: **route override → fixed-city rate → default per-km rate**, and the response states which source was used. | ✅ |
| FR-FARE-04 | Round trips, driver allowance, night charges and minimum-km-per-day rules are applied per trip type. | ✅ |
| FR-FARE-05 | GST is applied to the subtotal at the configured rate. | ✅ |
| FR-FARE-06 | The same engine serves the website, the Fare Simulator and Enterprise Core → Fare Logic, so a rate change propagates everywhere at once. | ✅ |
| FR-FARE-07 | Payment capture. | 🟡 *Razorpay runs in **mock** mode locally; live mode intentionally returns 501.* |

---

## 8. Corporate

B2B contracts, contracted pricing, invoicing and a sales pipeline.

| ID | Requirement | Status |
|---|---|---|
| FR-CO-01 | **Clients & Contracts** — registry with entity type, GSTIN/PAN, registered address, work order number, contract period, credit days, dispute window and travel-desk contact. | ✅ |
| FR-CO-02 | A client is `live` (work order + rate card attached) or `pending` (billed manually). | ✅ |
| FR-CO-03 | **Rate cards** are per client, per state, per service (Airport / Rental / Outstation) and per vehicle class, with distance/duration slabs. | ✅ |
| FR-CO-04 | A signed client's rate card can be **copied** to another client instead of being re-keyed. | ✅ |
| FR-CO-05 | Client billing is **computed** from the rate card (airport band by distance; rental package + extras; outstation `max(km, min_km) × rate + driver allowance + night charge`) — never hand-entered. | ✅ |
| FR-CO-06 | **Bookings Pipeline** — trip board across Assign pending → Assigned → On trip → Awaiting slip → Completed. | ✅ |
| FR-CO-07 | **Guests 360** — passenger profiles and trip history. | ✅ |
| FR-CO-08 | **Invoicing** — cycle invoices per client. | ✅ |
| FR-CO-09 | **Leads Pipeline** — 7-stage kanban with follow-ups and convert-to-client. | ✅ |
| FR-CO-10 | **Quotations** — register plus a 4-step wizard, with lifecycle states. | ✅ |
| FR-CO-11 | **State Rate Master** — the operator's own list rates by state, versioned. | ✅ |
| FR-CO-12 | **Calls & Visits** — CRM activity log. | ✅ |
| FR-CO-13 | **Vendor Reconciliation** — receipt vs sub-vendor payout, marked Matched / Unmatched / Disputed. | ✅ |
| FR-CO-14 | **Profit Analytics** — realised margin per client and per trip. | ✅ |
| FR-CO-15 | Contract documents (service agreement, work order, GST certificate, PAN + free-form) are really uploaded and versioned. | ✅ |
| FR-CO-16 | A new client is created before documents can attach; the onboarding modal stays open after save so documents can be added immediately. | ✅ |

---

## 9. Digital Duty Slip

Replaces the paper duty slip with a driver-phone web flow.

| ID | Requirement | Status |
|---|---|---|
| FR-DS-01 | Assignment is two-step: driver selection (search + region filter, with add-new-driver persisting to the fleet), then confirmation showing the rate-card billing and driver payout with live margin. | ✅ |
| FR-DS-02 | On dispatch, the system generates a slip code and a public link `/d/:code` reachable **without authentication**. | ✅ |
| FR-DS-03 | The driver flow is: open → start (odometer + live photo + GPS) → end → charges → guest hand-off → rating + signature or OTP → submit. | ✅ |
| FR-DS-04 | Captured photos are stamped with GPS coordinates and a date/time on the client canvas. | ✅ |
| FR-DS-05 | Guest sign-off supports on-screen signature or OTP. | 🟡 *OTP is a local demo code; no SMS gateway.* |
| FR-DS-06 | Trip close computes final billing from the rate card and records final KM and extra charges. | ✅ |
| FR-DS-07 | Driver payout is recorded with UTR and a payment screenshot. | ✅ |
| FR-DS-08 | Dispatch and close notify the driver, rider and travel desk. | 🟡 *A real notification ledger is written; WhatsApp/SMTP delivery is stubbed locally.* |

---

## 10. Government Contracts (GeM)

Tender-to-payment for government transport contracts.

### 10.1 Derived-state principle

Government status is **computed from source data**, never stored as prose:

| Derived value | Computed from |
|---|---|
| Vehicle compliance & operational status | insurance / permit / fitness / PUC expiry dates |
| Driver Active vs **Blocked** | the four mandatory document flags |
| Bank Guarantee Active / Expiring / Expired / Released | `expiry_date` vs today (90-day threshold), `released_on` |
| Bill submission eligibility | the four supporting-pack flags |
| Reconciliation | contracts + bills (there is no second ledger) |

### 10.2 Requirements

| ID | Requirement | Status |
|---|---|---|
| FR-GC-01 | **Tender Pipeline** — GeM bids progress Found → Under Preparation → Submitted → Won / Lost / Dropped. | ✅ |
| FR-GC-02 | A bid carries a 4-document pack; completing the pack promotes it from Found to Under Preparation. | ✅ |
| FR-GC-03 | Pipeline KPIs (open bids, pipeline value, won this FY, win rate) are computed from bid rows. | ✅ |
| FR-GC-04 | **Contract Management** — register keyed by GEMC number, tabbed Running / Pending Approval / Completed / All, with billed vs received and collection %. | ✅ |
| FR-GC-05 | Contract detail shows particulars, the fleet on that contract with computed compliance, its bills, its security, and an 8-slot document pack. | ✅ |
| FR-GC-06 | A contract nearing expiry (≤ 60 days) raises an alert flagging extension eligibility. | ✅ |
| FR-GC-07 | **Clients & Departments** — department master with GSTIN and the officer who signs the logbook; contract counts, annual value and outstanding are computed. | ✅ |
| FR-GC-08 | **Vendor Management** — vendors and owner-drivers with payout, pay date and dues; fleet counts and served departments resolved from live rows; filterable to dues only. | ✅ |
| FR-GC-09 | **Driver Management** — a driver is **Blocked** while any of PAN / agreement / police verification / affidavit is missing, and becomes Active when the pack completes. | ✅ |
| FR-GC-10 | Licences expiring within 90 days are surfaced. | ✅ |
| FR-GC-11 | **Vehicle Management** — status derived from statutory dates (expired ⇒ Under Maintenance; ≤ 30 days ⇒ Expiring Documents); filter by status, city and free text. | ✅ |
| FR-GC-12 | **Digital Logbook** — per-vehicle daily log of start/end time, odometer, total KM, hours, KM photos and the officer's signature. | ✅ |
| FR-GC-13 | The logbook meters KM used against the contract's included KM and shows remaining KM. | ✅ |
| FR-GC-14 | The monthly logbook is **Ready** only when every day is officer-signed and every KM photo is present; otherwise it is Pending with the reason stated. | ✅ |
| FR-GC-15 | Signing a day or attaching a photo updates the aggregation and the billing gate immediately. | ✅ |
| FR-GC-16 | **Billing** — a bill moves Draft → Ready → Submitted → Under Process → Paid. | ✅ |
| FR-GC-17 | **A bill cannot leave Draft or Ready while its supporting pack is incomplete**; the response names the missing items. | ✅ |
| FR-GC-18 | Marking a bill Paid credits the contract's received amount. | ✅ |
| FR-GC-19 | **Payments & Reconciliation** — billed / received / balance / ageing per department, derived from contracts and bills. | ✅ |
| FR-GC-20 | **Bank Guarantee / FD register** — per-contract security with computed status and 90/60/30-day expiry alerts, and release tracking. | ✅ |
| FR-GC-21 | The Government dashboard raises alerts from live rows only: expiring/expired BGs, non-compliant vehicles, contracts ending, blocked bills and vendor dues. | ✅ |

---

## 11. Enterprise Core

The master-data and platform layer every other workspace reads.

| ID | Requirement | Status |
|---|---|---|
| FR-EC-01 | **Overview** shows master counts, workspace-connectivity tiles with real cross-workspace usage counts, and documents expiring within 45 days. | ✅ |
| FR-EC-02 | **Vehicle / Driver / Fleet / Vendor / Customer masters** each support list → detail drill-down, add and edit. | ✅ |
| FR-EC-02a | **Vendor Master** is the single supply-side registry. `drivers.vendor_id`, `fleet_vehicles.vendor_id` and `vendor_recons.vendor_id` all point at it; the free-text `vendor` label is a mirror kept in sync on rename. | ✅ *Phase A.* |
| FR-EC-02b | **Customer Master** holds `corporate`, `government` and `retail` in one table (`customers`, renamed from `corporate_clients`), with contact people in a `customer_contacts` child. Retail riders are de-duplicated by phone, so a repeat rider is one row. | ✅ *Phase A. 3 corporate + 2 government + 16 retail from 30 website enquiries.* |
| FR-EC-02c | Vendor ledger figures (`pending_due`, `open_recons`, `paid_total`) and vendor supply counts are **computed at read time**, never stored. | ✅ *Phase A.* |
| FR-EC-03 | Master detail shows document expiry, "used across workspaces" links, and status actions. | ✅ |
| FR-EC-04 | **Driver ↔ vehicle assignment is two-way and exclusive**: assigning a driver clears any previous holder on both sides. | ✅ |
| FR-EC-05 | Master records carry real document files in addition to expiry dates. | ✅ |
| FR-EC-06 | **Pricing & Fares** exposes fare logic (the step-by-step formula with a worked example), fare management, outstation city pairs, fixed cities and bid requests, and names the workspaces that consume each. | ✅ |
| FR-EC-06a | Pricing is **writable from Enterprise Core** — base fare, GST, advance %, per-km slabs, outstation city pairs and fixed cities. Fleet Ops → Rate Cards becomes a consumer view. | ✅ *Phase A. Verified: base fare 90→95 changed the website quote to `local_base_fare: 95`, and back.* |
| FR-EC-06b | Vehicle classes with no list fare are surfaced as **unpriced** rather than back-filled with assumed rates; the website cannot quote them until a real rate is entered. | ✅ *Phase A. Sedan and SUV are currently unpriced — only Hatch Back has a live-verified fare.* |
| FR-EC-07 | **Compliance** is computed live from the masters (driver DL/PSV and vehicle insurance/PUC expiries), not from stored text. | ✅ |
| FR-EC-07a | Compliance covers **every** vehicle and driver the company operates, including those on government contracts. | ✅ *Phase B. Masters grew 8→16 vehicles and 8→16 drivers when Government's private copies were folded in.* |
| FR-EC-08 | Finance (Accounting & GL, Billing, Payments, Expenses), Operations (Fuel, Maintenance, Inventory, Procurement) and Platform (CRM, Documents & OCR, Workflow, Notifications, BI, Reports, AI, API Center, Audit Logs) modules are present. | 🟡 *Rendered from representative view-models; not yet wired to live ledgers.* |
| FR-EC-09 | **Subscription & Billing** shows the plan, per-module line items, cab metering with a near-limit warning, GST and the monthly total. | ✅ |
| FR-EC-09a | Workspace tiles are live switches: toggling one rewrites `tenants.workspaces` and every entitlement beneath it, and the API starts refusing it on the next call. Enterprise Core cannot be switched off. | ✅ *Phase C.* |
| FR-EC-09b | Cab metering is writable (`+ Add 5 cabs` / `− 5`) and refuses a limit below current usage. | ✅ *Phase C — the button previously had no handler.* |
| FR-EC-10 | **Roles & Access** presents the role × module grant matrix, and every cell is editable and enforced. | ✅ *Phase C.* |
| FR-EC-11 | **Live Tracking**. | ⬜ |

---

## 12. Planned Workspaces

| ID | Requirement | Status |
|---|---|---|
| FR-VR-01..07 | **Vehicle Rental** — reservations, availability calendar, agreements, handover/inspection, returns & charges, claims & recovery, corporate leasing. | ⬜ |
| FR-ET-01..08 | **Employee Transport** — control tower, employee master, roster & shifts, route planning, cab allocation, dispatcher tower, transport billing, SOS & OTP boarding. | ⬜ |

Navigation entries exist for both; screens are design-reference stubs.

---

## 13. Non-Functional Requirements

| ID | Requirement | Status |
|---|---|---|
| NFR-01 | Tenant data isolation must hold on every endpoint. | ✅ |
| NFR-02 | Any figure shown to a user must be traceable to a stored row — no fabricated or placeholder data in production surfaces. | ✅ |
| NFR-03 | UI is designed for desktop ≥ 1280 px; below ~860 px the layout stacks. | 🟡 *Mobile layout is not a target for the admin console; the driver duty slip is mobile-first.* |
| NFR-04 | Date/period boundaries must be consistent between a summary figure and the list it links to. | 🟡 *Known defect: the dashboard computes "today" in server-local time while the daily-bookings chart buckets by UTC. Open item.* |
| NFR-05 | Secrets (API keys, DB credentials) must never enter version control. | ✅ *`api/.gitignore` excludes `.env` and `uploads/`.* |
| NFR-06 | Schema names mirror production so a live dump imports without code changes. | ✅ |
| NFR-07 | A failure in one screen should not blank the whole application. | ⬜ *No React error boundary today — a page-level crash unmounts the shell.* |

---

## 14. Open Items

| # | Item | Type |
|---|---|---|
| 1 | Dashboard KPI tiles → filtered lists, with matching period definitions | Enhancement |
| 2 | UTC vs server-local day bucketing in the daily-bookings chart (NFR-04) | Defect |
| 3 | React error boundary so one page cannot blank the shell (NFR-07) | Hardening |
| 4 | Wire Enterprise Core finance/ops/platform modules to live ledgers (FR-EC-08) | Build |
| 5 | Vehicle Rental and Employee Transport workspaces (§12) | Build |
| 6 | Live Tracking (FR-EC-11) | Build |
| 7 | Production payment capture, WhatsApp and SMTP delivery | Integration |
| 8 | Fare/rate tables are currently global rather than tenant-scoped | Architecture |
| 9 | **Per-role authorisation is not enforced** (FR-AUTH-06) — every authenticated user of a tenant can reach every purchased module | Security |

---

## 15. Verification Summary

The following were exercised end-to-end against the running system:

- **Booking flow** — website quote → enquiry → payment → the booking appearing in Fleet Ops with correct source, tenant and payment status.
- **Fare engine** — quotes matching production to the paisa, including route-override resolution.
- **Government** — 13/13 endpoints returning 200; every screen rendering real data; the bill gate refusing incomplete packs and advancing a complete one; a paid bill updating the contract and flowing through to reconciliation; signing a logbook day recomputing the billing block.
- **Documents** — byte-exact round trip (md5), rejection of disallowed types and oversized files, refusal of cross-tenant attachment, version bumping with superseded files removed, and slot uploads flipping the bill and driver gates in both directions.
- **Tenancy** — cross-tenant attachment refused.
- **Regression** — all pre-existing routes re-checked after each change; zero console errors.

---

*Prepared for Pulpit Mobility. Behaviour described here reflects the local build at
the date above; items marked ⬜ or 🟡 are stated as such deliberately.*

---

## 16. Master-data layering (Phase B addendum)

| ID | Requirement | Status |
|---|---|---|
| FR-ML-01 | A field lives in exactly one layer: **Master** (true regardless of contract), **Enrolment** (true only because of a contract), **Transaction** (the event). | ✅ |
| FR-ML-02 | No workspace keeps a private copy of a master field. `gov_vehicles` and `gov_drivers` are gone; `gov_vehicle_deployments` and `gov_driver_enrolments` hold only contract-specific data. | ✅ |
| FR-ML-03 | One registration number resolves to one vehicle row and one insurance/permit/fitness/PUC date. | ✅ *Verified: zero tables other than `fleet_vehicles` carry a `puc_expiry` column.* |
| FR-ML-04 | Enterprise Core → Compliance and Government → Vehicle Management return the **same** answer for the same vehicle, because they read the same column. | ✅ *Verified: editing `fleet_vehicles.puc_expiry` moved both screens in lockstep — Under Maintenance → Available → Expiring Documents → Under Maintenance.* |
| FR-ML-05 | Government departments are `customers` with `segment='government'`; signing officers are `customer_contacts`. There is no separate department registry. | ✅ |
| FR-ML-06 | Government vendors are rows in the Vendor Master; monthly payout and pending dues are derived from the reconciliation ledger. | ✅ |
| FR-ML-07 | A driver's document pack spans both layers — PAN on the Driver Master, vendor agreement / police verification / affidavit on the enrolment — and Active/Blocked is derived from both. | ✅ *Verified: ticking the contract-level police verification flipped Active; clearing the master-level PAN flipped Blocked on PAN.* |
| FR-ML-08 | Derived values are never stored. Vehicle trip counts come from the logbook; vendor dues from reconciliation; driver status from the document pack. | ✅ |
| FR-ML-09 | Government screens are **consumer views**: master fields are shown read-only with an "Open in Master" link, and only contract-specific fields are editable there. | ✅ |
| FR-ML-10 | A render error in one screen must not unmount the console. | ✅ *`ErrorBoundary` added at the shell's `<main>`, reset on navigation.* |
