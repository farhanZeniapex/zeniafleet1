# ZeniaFleets Employee Transportation Management System (ETMS)
## Software Requirements Specification (SRS)

**Document status:** DRAFT v0.1 (first draft for review)
**Date:** 2026-08-19
**Owner:** Yogesh Sharma, ZeniaPex India Pvt Ltd
**Product:** ZeniaFleets, Employee Transport workspace (`corporate_live`)
**Base platform:** pulpit-fleet-ops (multi-tenant, Node/Express + Sequelize + MySQL 8, React/Vite consoles)

> House rule: this document uses no em or en dashes anywhere.

---

## 0. How to read this document

Every functional requirement carries two tags so we can plan the build:

- **Build status** against the current codebase:
  - **HAVE**: already implemented and reusable as-is or with light glue.
  - **PARTIAL**: a related capability exists (usually in the `corporate` or `gov_contracts` workspace) but needs rework for employee transport.
  - **NEW**: not in the codebase; must be built.
- **Priority**: **P0** (Phase 1 MVP), **P1** (Phase 2), **P2** (Phase 3 / enterprise).

The ETMS workspace already exists in the module registry as `corporate_live` with 8 stub modules (`etms.tower`, `etms.employees`, `etms.roster`, `etms.routes`, `etms.allocation`, `etms.dispatcher`, `etms.billing`, `etms.sos`) and 13 pre-catalogued notification events (all `live:false`). This SRS turns that scaffold into a real product.

---

## 1. Introduction

### 1.1 Purpose
Define the requirements for a full Employee Transportation Management System inside ZeniaFleets, so a corporate customer (IT/ITES, GCC, BPO, manufacturing) can run rostered employee commute: plan shifts, form and optimise routes, track trips live, enforce India women-safety compliance, manage attendance and no-shows, handle exceptions, and bill both the client and the transport vendors.

### 1.2 Scope
In scope: the employee-commute product spanning admin console, control tower, employee app, driver app, and vendor portal, plus the safety and compliance layer that Indian corporates treat as mandatory. Out of scope for now: consumer ride-hailing, self-drive rental (separate ZeniaFleets module), and intercity outstation duty (covered by the existing `corporate` workspace).

### 1.3 Definitions
- **ETMS**: Employee Transportation Management System.
- **Roster**: the plan of which employees travel on which shift on which day.
- **Trip**: one vehicle run serving one or more employees for a shift (login or logout).
- **Login trip / logout trip**: home-to-office (login) and office-to-home (logout).
- **Nodal pickup**: employees gather at a fixed common point instead of door pickup.
- **Escort / marshal / guard**: a security person riding along under night-shift women-safety rules.
- **First-pick / last-drop**: the first pickup and last drop position in a trip sequence, the safety-critical seats.
- **No-show**: an employee rostered but not travelling.
- **SPOC**: the client's single point of contact / transport admin.
- **VLTD / AIS-140**: the mandated hardware vehicle-location-tracking device with a physical panic button.
- **Control tower / command center**: the live operations monitoring surface.

### 1.4 References
- Codebase inventory: `pulpit-fleet-ops` (this repo), notification catalogue `api/src/services/notify/catalogue.js`, module registry `api/src/modules.js`, `admin/src/workspaces.js`, `docs/NOTIFICATIONS_BUILT.md`.
- Competitor benchmark: MoveInSync (ION Commute, MoveInSync ONE, Safe Reach), Routematic (Transport SuperApp, escort/back-to-back optimisation, 150+ metrics, predictive dispatch), Safetrax (Raptor command center, First-Pick/Last-Drop, E-Safe, Replay), Track My Tour (last-female-drop IVR, tiered SOS), Smart24x7 (RFID/QR access, IVR masking), Shuttl for Business (shared-bus pooling, home-check).
- Compliance: OSHWC Code 2020 Section 43, state IT/ITES night-shift rules (Karnataka, Telangana, Tamil Nadu, Maharashtra), AIS-140/VLTD (MoRTH), Motor Vehicles Act / CMVR, POSH Act 2013, NCW/NASSCOM women-safety guidance.

---

## 2. Product context

### 2.1 System surfaces
| Surface | Audience | Status | Notes |
|---|---|---|---|
| Admin console (`admin/`) | Transport admin, ops, security, finance | HAVE (shell + RBAC) | Workspace switcher already lists `corporate_live` and its 8 modules as stubs. |
| Control tower | Ops / security / command center | NEW | Live map + exception + SOS board. |
| Employee app | Employees | NEW | Mobile app or PWA: book, track, board, SOS. |
| Driver app | Drivers | NEW | Trip queue, OTP, navigation, panic. Today drivers only get a tokenized duty-slip web page. |
| Client / travel-desk portal (`portal/`) | Client SPOC | HAVE (corporate) | Reuse for roster upload, reports, invoices. |
| Vendor / transporter portal | Transport vendors | PARTIAL | Vendor recon exists in finance; needs a daily-availability + payout surface. |

### 2.2 Reusable foundations already in the platform (do not rebuild)
- Multi-tenant core: `tenant_id` on every row, JWT `tid` claim, `scoped()` / `cc()` isolation wall.
- Driver and vehicle masters with compliance expiries: `models/drivers.js` (DL, PSV badge, expiry, rating, vendor link, availability), `models/fleet_vehicles.js` (RC, insurance, PUC, permit, fitness expiry, status).
- Corporate duty-slip lifecycle: `models/corporate_trips.js` status machine plus digital slip (`slip_code`, start/end km, GPS, OTP or signature, photos, ratings), public tokenized slip in `routes/duty.js`.
- Corporate GST billing and reconciliation: `corporate_invoices` (SAC 9964, GSTIN, CGST/SGST/IGST, GSTR-1 lock), receipts, TDS challans, vendor recon, Zoho push.
- Distance / geocode services: `services/distance.js`, `services/geocode.js` (Google Distance Matrix + reverse geocode).
- Notification engine: `services/notify/` with 149 catalogued events, channels WhatsApp / SMS / email / in-app push, drivers for ZeniaChat, SMTP, HTTP template, plus 2Factor SMS. Ships `dry_run` by default.
- Cost centres and client users: `client_cost_centres`, `client_users` (roles admin/desk/finance/viewer).
- Document store with S3: `services/docstore.js`, `services/s3.js`.

### 2.3 Personas
1. **Transport Admin (client SPOC)**: builds rosters, approves ad-hoc, watches SLA, signs off billing.
2. **Ops Coordinator (ZeniaFleets or vendor)**: allocates cabs, handles exceptions live.
3. **Security / Control-Room Officer**: monitors SOS, escort compliance, night-window safety.
4. **Employee (rider)**: marks roster, books, tracks, boards, raises SOS.
5. **Driver**: receives trips, navigates, verifies boarding, marks no-show, raises panic.
6. **Transport Vendor / Transporter**: declares daily capacity, receives trip allocation, reconciles payout.
7. **Finance**: invoices client, computes vendor payouts, applies penalties.

---

## 3. Scope summary (module by module)

| # | ETMS module (registry id) | Build status | Priority | One-line scope |
|---|---|---|---|---|
| 1 | Employee master (`etms.employees`) | NEW (nearest: `corporate_guests`, `rider_addresses`) | P0 | Employee records with home geo, shift, gender, department, emergency contact. |
| 2 | Roster and shifts / calendar (`etms.roster`) | NEW | P0 | Shift masters, recurring + ad-hoc rosters, cutoffs, week/day calendar. |
| 3 | Route planning and allocation (`etms.routes`, `etms.allocation`) | NEW (distance/geocode HAVE) | P0 basic, P1 optimiser | Cab-to-employee allocation, pooling, pickup sequencing, ETA. |
| 4 | Dispatcher and trip lifecycle (`etms.dispatcher`) | PARTIAL (duty-slip HAVE) | P0 | Trip create, assign, start, OTP board, complete. |
| 5 | Live tracking and control tower (`etms.tower`) | NEW (point GPS HAVE) | P1 | Live map, geofence, deviation, overspeed, replay, command board. |
| 6 | Safety and SOS (`etms.sos`) | NEW (events catalogued) | P0 SOS capture, P1 rules engine | Panic, escort auto-assign, First-Pick/Last-Drop, safe-reach. |
| 7 | Attendance and no-show | NEW (events catalogued) | P0 | Boarding proof, no-show with wait-timer and geo. |
| 8 | Non-availability and leave | PARTIAL (fleet side HAVE) | P0 | Employee leave, driver/vehicle unavailability, auto-suppression. |
| 9 | Exceptions and SLA | NEW | P1 | Driver-late, employee-late, ETA breach, escalation matrix. |
| 10 | Transport billing (`etms.billing`) | PARTIAL (corporate invoicing HAVE) | P0 | Trip costing, monthly invoice, GST, vendor payout, recon. |
| 11 | Admin, analytics, compliance reports | PARTIAL | P1 | Dashboards, utilisation, cost, safety and audit MIS. |
| 12 | Notifications (13 ETMS events) | PARTIAL (engine HAVE, producers absent) | P0 | Wire each catalogued event to an `emit()`. |
| 13 | Employee app | NEW | P1 | Book, track, board, SOS, feedback. |
| 14 | Driver app | NEW | P1 | Queue, navigate, OTP, no-show, panic. |
| 15 | Integrations (HRMS, SSO, VLTD) | PARTIAL / NEW | P2 | HRMS shift+leave sync, SSO/SAML, AIS-140 VLTD. |

---

## 4. Functional requirements

### 4.1 Employee master and onboarding (EMP)
| ID | Requirement | Status | Pri |
|---|---|---|---|
| EMP-1 | Store an employee record per tenant: name, employee code, phone, email, gender, department, cost centre, grade, shift eligibility, active flag. | NEW | P0 |
| EMP-2 | Store home address with geocoded lat/lng and an editable pickup point; support multiple saved addresses. Reuse `services/geocode.js`. | NEW (geo HAVE) | P0 |
| EMP-3 | Store at least one emergency contact (name, relation, phone) per employee. | NEW | P0 |
| EMP-4 | Store per-employee transport eligibility policy: door vs nodal, home-drop allowed, night-eligible, special-need flag. | NEW | P1 |
| EMP-5 | Bulk import employees by Excel/CSV and via HRMS feed; validate geo and dedupe by employee code. | NEW | P1 |
| EMP-6 | Map employee to one or more sites / facilities of the client. | NEW | P0 |

### 4.2 Rostering, shifts and calendar (ROS)
| ID | Requirement | Status | Pri |
|---|---|---|---|
| ROS-1 | Define shift masters per site: shift code, login time, logout time, week pattern, 24x7 rotational support. | NEW | P0 |
| ROS-2 | Create recurring rosters (weekly / fortnightly) and one-off ad-hoc trip requests. | NEW | P0 |
| ROS-3 | Employee self-roster: mark shifts, book cab, pick door or nodal, for upcoming days in the app or portal. | NEW | P1 |
| ROS-4 | Roster cutoff / booking-freeze window per shift; after cutoff only ad-hoc with approval. | NEW | P0 |
| ROS-5 | Week-off marking and auto-suppression of on-leave / week-off employees from routing. | NEW | P0 |
| ROS-6 | Admin override: force-add, force-remove, bulk edit a shift's roster. | NEW | P0 |
| ROS-7 | Calendar views: day view (all shifts on a date) and week view (per employee and per site). | NEW | P0 |
| ROS-8 | Approval workflow for ad-hoc, late-night, and home-drop requests (configurable, multi-level). | NEW | P1 |
| ROS-9 | Policy engine: eligibility by grade, distance, gender, shift (who gets cab vs shuttle vs home drop). | NEW | P2 |
| ROS-10 | Capacity / demand planning view: projected demand vs available vehicles per shift. | NEW | P2 |

### 4.3 Route planning, allocation and pooling (RTE)
| ID | Requirement | Status | Pri |
|---|---|---|---|
| RTE-1 | Geo-cluster rostered employees by locality / zone before routing. | NEW (geo HAVE) | P0 |
| RTE-2 | Auto-form trips from a roster: group employees into vehicles by capacity and zone (pooling). | NEW | P1 |
| RTE-3 | Optimise pickup and drop sequence per trip (shortest / fastest, traffic-aware). Reuse Distance Matrix. | NEW | P1 |
| RTE-4 | Compute and publish per-stop ETA; re-ETA on delay. | NEW | P1 |
| RTE-5 | Vehicle-type matching (hatch / sedan / SUV / tempo traveller / bus) to seat count and distance. | NEW | P1 |
| RTE-6 | Manual allocation fallback: coordinator assigns a cab and driver to a trip and edits the stop order. | PARTIAL (single assign HAVE) | P0 |
| RTE-7 | Escort / guard seat reservation baked into routing when night-safety rule triggers (see SOS-3). | NEW | P1 |
| RTE-8 | Max ride-time / max detour SLA constraints honoured by the optimiser. | NEW | P2 |
| RTE-9 | Cost-aware routing: optimise on rate-card cost, not only distance. | NEW | P2 |
| RTE-10 | Back-to-back trip chaining and buffer-vehicle recommendation on drop-out. | NEW | P2 |

### 4.4 Dispatcher and trip lifecycle (DSP)
| ID | Requirement | Status | Pri |
|---|---|---|---|
| DSP-1 | Trip state machine: planned, allocated, dispatched, arriving, on-trip, completed, billed. | PARTIAL (corporate machine HAVE) | P0 |
| DSP-2 | Driver starts trip and captures GPS + time at each pickup; reuse duty-slip open/start/end. | PARTIAL (duty-slip HAVE) | P0 |
| DSP-3 | Per-passenger boarding OTP (dual-OTP: driver and employee) with a geofence gate near the pickup. | NEW (demo OTP HAVE) | P0 |
| DSP-4 | Trip close with auto trip-sheet (distance, occupancy, start/end km) feeding billing. | PARTIAL | P0 |
| DSP-5 | Manifest for the driver: ordered stop list with employee name, pickup point, and co-rider count. | NEW | P1 |
| DSP-6 | Deny-entry / ad-hoc-rider control so only manifested employees board. | NEW | P2 |

### 4.5 Live tracking and control tower (TRK)
| ID | Requirement | Status | Pri |
|---|---|---|---|
| TRK-1 | Continuous GPS ingestion endpoint for driver-app location pings (target sub-10-second cadence). | NEW (point capture HAVE) | P1 |
| TRK-2 | Live map of all active trips and vehicles for the control tower. | NEW | P1 |
| TRK-3 | Geofences (office, pickup zones, city limits, safe zones) with entry/exit alerts. | NEW | P1 |
| TRK-4 | Route-deviation alerts vs planned route. | NEW | P1 |
| TRK-5 | Over-speeding alerts (threshold per city / vehicle class). | NEW | P1 |
| TRK-6 | Halt / idle / unscheduled-stop alerts beyond a configurable duration. | NEW | P1 |
| TRK-7 | Trip replay / historical playback for audit and incident investigation. | NEW | P1 |
| TRK-8 | Command-center board: live exception queue (delays, SOS, deviations) with acknowledge and assign. | NEW | P1 |
| TRK-9 | Night-window monitoring board with female-onboard and escort-onboard flags. | NEW | P1 |
| TRK-10 | Device-offline / VLTD-offline detection alert. | NEW | P2 |
| TRK-11 | Share-my-trip live link to the employee's emergency contact. | NEW | P1 |

### 4.6 Safety and SOS, women-safety compliance (SOS)
This is the highest-value, hardest-to-fake area and where the India competitors concentrate. Several items here are regulation-driven (see Section 5).

| ID | Requirement | Status | Pri |
|---|---|---|---|
| SOS-1 | Panic / SOS button in both employee and driver apps; raises an SOS event to the control tower. | NEW (event catalogued `etms.sos_raised`) | P0 |
| SOS-2 | SOS event record: who, trip, GPS, timestamp, status (raised, acknowledged, dispatched, resolved) with SLA timers. Bypasses opt-out (already special-cased in `notify/index.js`). | NEW | P0 |
| SOS-3 | Women-safety routing rule: no woman as first pickup and no woman as last drop within the night window; the optimiser auto-reorders the sequence. (Safetrax "First-Pick / Last-Drop".) | NEW | P1 |
| SOS-4 | Escort / marshal auto-assignment when a woman would be first pickup or last drop in the night window; reserve the escort seat. (Routematic escort optimisation, MoveInSync handbook.) | NEW | P1 |
| SOS-5 | Safe-reach / home-check: after logout drop, confirm safe arrival (app tap or IVR call); if not confirmed within SLA, raise a safety alert. (MoveInSync Safe Reach, Shuttl home-check.) | NEW | P1 |
| SOS-6 | Driver assignment blocked if DL / badge / police-verification / vehicle docs expired. Reuse compliance expiries on `drivers` and `fleet_vehicles`. | PARTIAL (data HAVE, gate NEW) | P0 |
| SOS-7 | Driver background-verification status field and enforcement (police verification, antecedent screening). Extend beyond gov-scoped `gov_driver_enrolments`. | PARTIAL | P1 |
| SOS-8 | Emergency response workflow with escalation call-tree and closure logging. | NEW | P1 |
| SOS-9 | Female-employee night-work consent capture and record. | NEW | P2 |
| SOS-10 | State-rule engine: per-state night window and escort / minimum-women-together rules (Karnataka, Telangana 8:30pm-6am, TN, Maharashtra). | NEW | P2 |
| SOS-11 | Number masking / call privacy between employee and driver. | NEW | P2 |
| SOS-12 | Immutable audit trail of route, driver, shift, escort, and SOS changes. | NEW | P1 |
| SOS-13 | Incident management register: log, categorise, investigate, corrective action, close; link to POSH process. | NEW | P2 |
| SOS-14 | Optional hardware layer: AIS-140 VLTD panic + IR camera + RFID boarding integration. | NEW | P2 |

### 4.7 Attendance and no-show (ATT)
| ID | Requirement | Status | Pri |
|---|---|---|---|
| ATT-1 | Boarding confirmation per employee (OTP / QR / app tap) as attendance proof. | NEW (event `etms.boarded`) | P0 |
| ATT-2 | No-show marking by driver with wait-timer and GPS-at-pickup evidence and a reason code. | NEW (event `etms.no_show`) | P0 |
| ATT-3 | Drop confirmation event per employee. | NEW (event `etms.dropped`) | P0 |
| ATT-4 | Booked vs boarded vs no-show adherence report. | NEW | P1 |
| ATT-5 | No-show penalty / credit policy and its billing treatment (billable vs non-billable seat). | NEW | P1 |
| ATT-6 | Auto-notify employee and manager on repeated no-shows. | NEW | P2 |
| ATT-7 | Optional attendance feed back to HRMS / payroll. | NEW | P2 |

### 4.8 Non-availability and leave (NAV)
| ID | Requirement | Status | Pri |
|---|---|---|---|
| NAV-1 | Employee marks leave / non-travel; auto-suppress from roster and routing. | NEW | P0 |
| NAV-2 | Driver unavailability / off-duty marking; exclude from allocation. Reuse driver status `active/on_leave/blocked`. | PARTIAL | P0 |
| NAV-3 | Vehicle unavailability / maintenance / breakdown; take out of pool and reallocate. Reuse `veh_status` and availability. | PARTIAL | P0 |
| NAV-4 | HRMS leave sync: auto-pull approved leave and suppress roster. | NEW | P2 |
| NAV-5 | Backup vehicle / auto-reallocation on driver or vehicle drop-out. | NEW | P2 |
| NAV-6 | Vendor daily-availability declaration (transporter declares available cabs per day). | NEW | P1 |

### 4.9 Exceptions and SLA (SLA)
| ID | Requirement | Status | Pri |
|---|---|---|---|
| SLA-1 | Driver-late / vehicle-late detection and live alert. | NEW (event `etms.trip_delayed`) | P1 |
| SLA-2 | Employee-late / not-at-pickup handling with wait-timer, escalate or mark no-show. | NEW | P1 |
| SLA-3 | ETA-breach / trip-delay exception, ideally flagged predictively before the breach. (Routematic flags ~2 hours ahead.) | NEW | P1 |
| SLA-4 | Escalation matrix (L1 / L2 / L3, timers, auto-notify). Schema primitives reserved in `notif_rules.steps`; runner not written. | PARTIAL | P1 |
| SLA-5 | On-time-performance (OTA / OTD) reports and trends by route, vendor, site. | NEW | P1 |
| SLA-6 | SLA scorecards per transporter feeding billing penalties. | NEW | P2 |
| SLA-7 | Rider grievance / complaint ticket to resolution with SLA. | NEW | P2 |

### 4.10 Transport billing and vendor management (BIL)
| ID | Requirement | Status | Pri |
|---|---|---|---|
| BIL-1 | Trip costing engine: per-trip, per-km, per-hour, slab, and hybrid rate cards per city / vehicle / route. | PARTIAL (corporate rate card HAVE) | P0 |
| BIL-2 | Monthly client invoice generation with GST (SAC 9964, CGST/SGST/IGST), reuse `corporate_invoices` and `services/billing.js`. | HAVE | P0 |
| BIL-3 | Per-employee / per-trip-count billing model (event `etms.monthly_invoice`). | PARTIAL | P0 |
| BIL-4 | Vendor / transporter payout computation from trip data. Reuse `vendor_recons`. | PARTIAL | P1 |
| BIL-5 | Three-way reconciliation: system trips vs vendor claim vs actual. | PARTIAL | P1 |
| BIL-6 | Cost centre / department chargeback and budget vs actual. Reuse `client_cost_centres`. | PARTIAL | P1 |
| BIL-7 | Auto-apply SLA penalties and no-show credits into invoices and payouts. | NEW | P2 |
| BIL-8 | Multi-vendor allocation and cost-mix optimisation. | NEW | P2 |
| BIL-9 | Cost-per-trip / cost-per-employee / cost-per-km analytics. | NEW | P1 |

### 4.11 Admin, analytics and compliance reporting (ADM)
| ID | Requirement | Status | Pri |
|---|---|---|---|
| ADM-1 | Role-based admin console: transport admin, ops, security, vendor, finance roles. Reuse `admin/` RBAC. | HAVE | P0 |
| ADM-2 | Operational dashboard: trips, occupancy, delays, SOS, today's exceptions. | NEW | P1 |
| ADM-3 | Fleet utilisation / fill-rate / empty-km analytics. | NEW | P1 |
| ADM-4 | Cost dashboards: spend, cost-per-trip, trend. | NEW | P1 |
| ADM-5 | Adherence and OTP / SLA reports. | NEW | P1 |
| ADM-6 | Safety MIS: SOS log, escort compliance, night-window compliance, incidents. | NEW | P1 |
| ADM-7 | Compliance audit pack: state-rule adherence, consent, driver verification, escort records, one-click export. | NEW | P2 |
| ADM-8 | Carbon / EV-fleet reporting (CO2 saved, EV share). | NEW | P2 |
| ADM-9 | Configurable custom reports and scheduled email delivery. | PARTIAL (scheduler HAVE) | P2 |

### 4.12 Notifications (NOT)
The engine and the 13 ETMS events already exist as catalogue entries (`live:false`). Each requirement below is essentially wiring a producer `emit()` call.

| ID | Event (catalogue id) | Status | Pri |
|---|---|---|---|
| NOT-1 | `etms.employee_onboarded` | PARTIAL (defined) | P1 |
| NOT-2 | `etms.roster_published` | PARTIAL | P0 |
| NOT-3 | `etms.shift_changed` | PARTIAL | P0 |
| NOT-4 | `etms.route_changed` | PARTIAL | P1 |
| NOT-5 | `etms.cab_allocated` | PARTIAL | P0 |
| NOT-6 | `etms.driver_arriving` | PARTIAL | P0 |
| NOT-7 | `etms.otp_boarding` | PARTIAL | P0 |
| NOT-8 | `etms.boarded` | PARTIAL | P0 |
| NOT-9 | `etms.dropped` | PARTIAL | P0 |
| NOT-10 | `etms.no_show` | PARTIAL | P0 |
| NOT-11 | `etms.trip_delayed` | PARTIAL | P1 |
| NOT-12 | `etms.sos_raised` (bypasses opt-out) | PARTIAL | P0 |
| NOT-13 | `etms.monthly_invoice` | PARTIAL | P0 |
| NOT-14 | Per-trip SMS with vehicle + driver details + ETA (compliance-driven). | NEW | P0 |

### 4.13 Employee app (EAPP)
| ID | Requirement | Status | Pri |
|---|---|---|---|
| EAPP-1 | Roster marking and cab booking / cancel. | NEW | P1 |
| EAPP-2 | Trip status with assigned cab, driver name, vehicle number, ETA. | NEW | P1 |
| EAPP-3 | Live GPS tracking of the assigned vehicle on a map. | NEW | P1 |
| EAPP-4 | OTP boarding display. | NEW | P1 |
| EAPP-5 | "I am not coming" / no-show self-service. | NEW | P1 |
| EAPP-6 | Post-trip feedback and driver rating. | NEW | P1 |
| EAPP-7 | SOS button and share-my-trip. | NEW | P1 |
| EAPP-8 | Safe-reach / home-check confirmation. | NEW | P1 |

### 4.14 Driver app (DAPP)
| ID | Requirement | Status | Pri |
|---|---|---|---|
| DAPP-1 | Trip queue and passenger manifest with ordered stops. | NEW | P1 |
| DAPP-2 | Turn-by-turn navigation (in-app or Maps handoff). | NEW | P1 |
| DAPP-3 | OTP start and per-passenger boarding confirmation, geofence-gated. | NEW | P1 |
| DAPP-4 | No-show marking with wait-timer and reason. | NEW | P1 |
| DAPP-5 | Panic / SOS. | NEW | P1 |
| DAPP-6 | Duty-on with selfie / face check (anti-impersonation). | NEW | P2 |
| DAPP-7 | Document wallet with expiry alerts. Reuse compliance expiries. | PARTIAL | P2 |
| DAPP-8 | Auto trip-sheet capture (odometer, start/end, km). | PARTIAL (duty-slip HAVE) | P1 |

### 4.15 Integrations (INT)
| ID | Requirement | Status | Pri |
|---|---|---|---|
| INT-1 | Maps: routing and ETA. Reuse Google Distance Matrix + geocode. | HAVE | P0 |
| INT-2 | SMS / WhatsApp: 2Factor + ZeniaChat + HTTP template drivers. Switch from dry-run to live. | HAVE (dry-run) | P0 |
| INT-3 | HRMS integration (Workday, SAP SuccessFactors, Darwinbox, Keka): employee master, shift, leave sync (sync + CSV). | NEW | P2 |
| INT-4 | SSO / SAML / OAuth and directory (AD / Okta / Azure AD). | NEW | P2 |
| INT-5 | AIS-140 VLTD device integration (GPS + hardware panic). | NEW | P2 |
| INT-6 | Accounting: Zoho Books push. Reuse `services/zoho.js`. | HAVE | P1 |
| INT-7 | Open API / webhooks for customer custom integration. | NEW | P2 |

---

## 5. India safety and compliance requirements

These are regulation-driven and are the reason the safety items above are near-mandatory, not optional. The product must let a customer running women on night shifts stay compliant.

| ID | Requirement | Drives |
|---|---|---|
| CMP-1 | Women may work night shifts only with written consent and employer-provided safe, free transport with security. (OSHWC Code 2020, Section 43.) | SOS-9, EMP, consent capture |
| CMP-2 | No woman first pickup alone and no woman last drop alone in the night window; escort / guard (female-guard option) when a woman is first pickup or last drop. | SOS-3, SOS-4, RTE-7 |
| CMP-3 | GPS tracking on every vehicle with real-time monitoring accessible to security, plus panic / SOS. | TRK, SOS-1 |
| CMP-4 | AIS-140 / VLTD hardware: ARAI-certified device with GPS + NavIC and a hardwired physical panic button firing to the State Monitoring Centre. App buttons do not substitute. | INT-5, SOS-14 |
| CMP-5 | Speed governor / speed-limiting device compliance; surface overspeed. | TRK-5 |
| CMP-6 | Driver antecedent / police verification and valid DL + transport badge; block non-compliant drivers. | SOS-6, SOS-7 |
| CMP-7 | Route / driver / shift changes only with supervisor knowledge and fully logged. | SOS-12, audit trail |
| CMP-8 | State-specific night-window and safety conditions configurable (Karnataka, Telangana 8:30pm-6am and minimum five women together, TN, Maharashtra, Haryana). | SOS-10 |
| CMP-9 | Per-trip individual SMS with vehicle and driver details plus ETA; safe-arrival sign-off with investigation if absent. | NOT-14, SOS-5 |
| CMP-10 | POSH Act 2013 linkage: incident and grievance handling connects to the Internal Complaints Committee process. | SOS-13 |
| CMP-11 | Motor Vehicles Act / CMVR: valid permit, insurance, fitness, seating-capacity compliance tracked with expiry. | SOS-6, DAPP-7 |
| CMP-12 | Auditability and retention: immutable trip, escort, SOS, and change logs; CCTV retention where applicable (for example 90 days per Karnataka guidance). | SOS-12, ADM-7 |

---

## 6. Data model additions (indicative)

New Sequelize models to add under `api/src/models/` (reusing tenant scoping and existing driver / vehicle / cost-centre / invoice models):

- `etms_employees` (employee master; FK client, cost centre; geo; gender; shift eligibility; emergency contact JSON).
- `etms_sites` (client facility / office locations, geofence).
- `etms_shifts` (shift master per site).
- `etms_rosters` (employee x date x shift x direction, status, cutoff, source).
- `etms_trips` (vehicle run: shift, direction, vehicle, driver, escort, planned vs actual, distance, status). Can extend or parallel `corporate_trips`.
- `etms_trip_stops` (per-employee stop: sequence, pickup point, ETA, boarding status, board time, no-show reason, GPS).
- `etms_gps_pings` (continuous location stream; consider a time-series or partitioned table).
- `etms_geofences` (office, safe zone, pickup zone).
- `etms_sos_events` (SOS lifecycle with SLA timers).
- `etms_incidents` (incident register + CAPA).
- `etms_escorts` (escort / marshal roster and assignment).
- `etms_leaves` (employee leave / non-travel).
- `etms_vendor_availability` (transporter daily capacity declaration).
- `etms_consents` (night-work consent records).
- `etms_audit_log` (immutable change log for route / driver / shift / escort / SOS).

Reuse as-is: `drivers`, `fleet_vehicles`, `documents`, `client_cost_centres`, `client_users`, `corporate_invoices` family, `notif_*`.

---

## 7. Non-functional requirements

| Area | Requirement |
|---|---|
| Multi-tenancy | Every ETMS row carries `tenant_id`; enforce the existing `scoped()` / `cc()` isolation wall. No cross-tenant leakage. |
| Security | RBAC per persona; rider PII (home address, phone) protected; number masking; SOS path bypasses opt-out but is fully logged. |
| Availability | Control tower and SOS path are safety-critical: target high availability and alerting on the GPS ingestion and SOS pipeline. |
| Performance | GPS ingestion at sub-10-second cadence for hundreds of concurrent vehicles per tenant; live map should update in near real time. |
| Auditability | Immutable audit log for safety-relevant changes; retention aligned to state guidance. |
| Scalability | Roster and routing jobs run as background workers; large rosters (thousands of employees) must route within operational cutoffs. |
| Localisation | INR, IST, per-state rule packs; SMS / WhatsApp in local languages where needed. |
| Reliability of billing | Trip-sheet to invoice must be reproducible and reconcilable; GST lock after GSTR-1 (already enforced in corporate invoicing). |
| Compliance | Configurable to satisfy Section 5 for any customer running night shifts. |

---

## 8. Phased roadmap (proposed)

**Phase 1, P0, MVP (reuse-heavy, fastest to a sellable pilot):**
Employee master, sites, shift masters, recurring + ad-hoc roster, calendar day/week views, cutoffs, week-off and leave suppression, manual cab-to-employee allocation, trip lifecycle reusing the duty-slip engine, dual-OTP boarding with geofence, no-show with evidence, boarding / drop attendance, driver and vehicle unavailability, wire the P0 notification events plus per-trip SMS, SOS capture and control-tower-lite, driver-compliance assignment gate, monthly GST invoicing reusing corporate billing.

**Phase 2, P1, safety and optimisation (the competitive core):**
Route optimisation and pooling, ETA and re-ETA, live GPS ingestion and full control tower (map, geofence, deviation, overspeed, halt, replay, exception board), women-safety rules engine (First-Pick / Last-Drop, escort auto-assign, safe-reach), share-my-trip, SLA and escalation, employee app and driver app, vendor payout and three-way reconciliation, adherence and cost analytics, safety MIS, audit trail.

**Phase 3, P2, enterprise and hardware:**
HRMS and SSO / SAML integration, AIS-140 VLTD and IR camera / RFID hardware, state-rule engine and consent capture, incident management with POSH linkage, multi-vendor allocation and cost-mix optimisation, demand forecasting and capacity planning, carbon / EV ESG reporting, compliance audit pack, open API and webhooks.

---

## 9. Assumptions, out of scope, and open questions

### 9.1 Assumptions
- The build extends `pulpit-fleet-ops` and its `corporate_live` workspace rather than a new codebase.
- The existing corporate duty-slip, GST invoicing, notification engine, and driver / vehicle masters are reused, not rebuilt.
- Live sends (WhatsApp / SMS) require switching the notification engine from `dry_run` and providing live provider credentials.

### 9.2 Out of scope (this SRS)
- Consumer ride-hailing and self-drive rental (separate ZeniaFleets modules).
- Intercity outstation duty (existing `corporate` workspace).
- Physical VLTD hardware manufacturing (integration only).

### 9.3 Open questions for you
1. **Target customer for the first pilot**: a specific IT/ITES client, or ZeniaFleets' own operated fleet first?
2. **App strategy**: native mobile apps (iOS + Android) for employee and driver, or PWAs first to move faster?
3. **VLTD**: integrate an existing AIS-140 device vendor, or rely on the driver-app GPS for Phase 1 and add hardware in Phase 3?
4. **HRMS priority**: which HRMS do the target clients use (Darwinbox, Keka, SuccessFactors), so we scope INT-3 correctly?
5. **Managed vs SaaS**: sell ETMS as pure software (client brings vendors) or as a managed service (ZeniaFleets sources cabs), which changes vendor-portal and allocation depth?
6. **Night-window default**: which state's rule pack to build first (Karnataka or Telangana are the usual GCC hubs)?

### 9.4 Note on the competitor list you gave
Two names in the brief did not resolve to Indian ETMS products: "WeGoWise / Wexoo" (WeGoWise is a US building-energy analytics firm; "Wexoo" does not resolve) and "Cordel" (a UK/Australia rail-track-inspection AI firm) and "eTS / Etrip" (a generic acronym / travel-agency software). The benchmark therefore uses the real India ETMS field: MoveInSync, Routematic, Safetrax, Track My Tour, Smart24x7, WTiCabs, and Shuttl for Business. If you had a specific product in mind behind those names, tell me and I will fold it in.

---

## Appendix A. Competitor feature cross-reference (what the leaders ship)

| Capability | Who leads / names it | ZeniaFleets plan |
|---|---|---|
| AI routing and pooling | MoveInSync ("90% routes AI-made"), Routematic (escort + back-to-back optimisation) | RTE-2..RTE-10 |
| First-Pick / Last-Drop women rule | Safetrax (explicit), MoveInSync handbook, Track My Tour (last-female-drop IVR) | SOS-3 |
| Escort / marshal auto-assign | Routematic, Safetrax | SOS-4 |
| Safe-reach / home-check | MoveInSync (Safe Reach, 4-step), Shuttl (home-check) | SOS-5 |
| Command center | Safetrax (Raptor, 1-sec GPS, E-Safe, Replay), MoveInSync (30-sec SOS ack), Routematic (24x7) | TRK-2, TRK-7, TRK-8 |
| Dual-OTP / QR boarding | MoveInSync (dual-OTP + dynamic QR), Safetrax, Track My Tour | DSP-3, ATT-1 |
| Geo-fenced no-show | MoveInSync (200m / 500m Mumbai, timer, reason) | ATT-2 |
| Predictive delay | Routematic (flags ~2 hours ahead) | SLA-3 |
| RFID / QR secure access | Smart24x7, Safetrax (RFID + IR camera) | SOS-14 |
| Shared-bus cross-company pooling | Shuttl for Business | RTE (future, P2) |
| GST hybrid rate-card invoicing | Track My Tour, Smart24x7 | BIL-1, BIL-2 |
| Vendor allocation + reconciliation | Routematic, MoveInSync (99% automated billing) | BIL-4, BIL-5, BIL-8 |
| 150+ operational metrics | Routematic | ADM-2..ADM-6 |
| HRMS / SSO / API | Safetrax (HRMS/GPS/SSO + open APIs), Track My Tour (HRMS sync + CSV) | INT-3, INT-4, INT-7 |

*End of DRAFT v0.1. Ready for your review and edits before we lock scope and start Phase 1.*
