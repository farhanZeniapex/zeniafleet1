# ZeniaFleets ETMS, Phase 1 Build Plan

**Status:** DRAFT v0.2 (night-safety committed, week-1 inputs resolved)
**Date:** 2026-08-19
**Companion to:** `docs/ETMS_SRS.md`
**Base:** pulpit-fleet-ops (Node/Express + Sequelize + MySQL 8), Flutter apps, React/Vite consoles

> House rule: no em or en dashes anywhere in this document.

---

## 0. Decisions this plan is built on

**Locked (your calls):**
1. **Pilot: both in parallel.** Run ZeniaFleets' own operated fleet and onboard one external client at the same time.
2. **Apps: Flutter.** Native cross-platform employee app and driver app (matches your existing mobile stack).
3. **Model: hybrid.** Support both owned cabs and client-vendor cabs from the start.

**Confirmed 2026-08-19:**
4. **Night shifts: YES.** The pilot client runs women on night shifts, so the Night-Safety epic (WS-F2) is a **committed part of Phase 1**, not a conditional branch. First-Pick/Last-Drop, escort auto-assign, and safe-reach are in scope.

**Defaulted (working assumptions, override later):**
5. **VLTD:** rely on driver-app GPS in Phase 1; AIS-140 hardware panic deferred to Phase 3.
6. **HRMS / client roster:** build the importer **HRMS-agnostic** (a defined CSV column spec) so it works for any client/HRMS; live HRMS sync (INT-3) deferred to Phase 2. Confirm the specific client + HRMS when known.
7. **Providers:** reuse the wired stack, **2Factor** (SMS) + **ZeniaChat** (WhatsApp), kept in `dry_run` until M4; **Maps** reuses the existing `GOOGLE_MAPS_KEY`. Owner switches to live creds + confirms Maps billing headroom before M4.
8. **Night-window rule pack:** **Karnataka first** (First-Pick/Last-Drop + escort + window), other states in Phase 3.

**What the locked answers changed vs the SRS "reuse-heavy MVP":** hybrid pulls the **vendor portal, vendor availability, and vendor payout** into Phase 1; both-in-parallel pulls **client roster onboarding** in alongside internal ops; Flutter means **two real mobile apps** with background GPS, which pulls **live GPS ingestion and a live map** forward from Phase 2; and night-shift = yes makes the **women-safety rules engine (WS-F2)** mandatory in Phase 1. This is a deliberately larger Phase 1. It is called out honestly so we size it right.

---

## 1. Phase 1 objective

Run real employee-commute trips end to end, on both an owned fleet and one client's contract, through the ZeniaFleets platform: plan a roster, allocate cabs from either an owned pool or a vendor pool, dispatch, track live, verify boarding by OTP, capture no-shows, raise and handle an SOS, and produce a GST invoice to the client plus a payout to the vendor.

### 1.1 Definition of done
- A rostered employee receives a WhatsApp/SMS with cab and driver details plus ETA, tracks the cab live in the Flutter app, boards by OTP, and is dropped, all recorded.
- A driver runs an assigned trip in the Flutter driver app: sees the manifest, navigates, verifies boarding OTP, marks a no-show with evidence, and streams GPS.
- The control tower shows all live trips on a map and a live exception + SOS queue.
- An SOS from either app lands on the tower with an audit trail.
- A month of trips produces a correct GST client invoice and a correct vendor payout, reconciled against actual trips.
- Driver assignment is blocked when licence, badge, or vehicle documents are expired.

### 1.2 Success metrics for the pilot
- 2 sites live (1 owned-fleet site, 1 client site).
- 95 percent of trips with a clean digital trip record (GPS + boarding + close).
- 100 percent of night-shift trips (if in scope) compliant with First-Pick/Last-Drop and escort rules.
- Invoice and payout produced within 2 working days of month close, zero manual re-keying.

---

## 2. Scope

### 2.1 In scope for Phase 1 (P0 plus the hybrid/apps pull-ins)
Employee + site + shift masters, roster + calendar, leave suppression, hybrid manual allocation (owned + vendor), trip lifecycle on the duty-slip engine, dual-OTP boarding with geofence, no-show with evidence, attendance, live GPS ingestion + live map + tower-lite, SOS capture + audit trail + driver-compliance gate, P0 notifications + per-trip SMS, GST client invoicing + vendor payout + cost-centre chargeback, vendor availability portal, client SPOC portal, two Flutter apps.

### 2.2 Out of scope for Phase 1 (deferred to Phase 2/3)
Auto route optimisation and pooling engine, ETA re-computation, route-deviation / overspeed / halt / replay, escalation-matrix runner, predictive delay, HRMS live sync, SSO/SAML, AIS-140 VLTD + IR camera + RFID, incident-management CAPA workflow, multi-vendor cost-mix optimisation, demand forecasting, carbon/ESG reporting, number masking, open API.

### 2.3 Requirement coverage (from the SRS)
- **In Phase 1:** EMP-1,2,3,5,6 · ROS-1,2,3,4,5,6,7 · RTE-1,6,7 · DSP-1,2,3,4,5 · TRK-1,2,3,9 · SOS-1,2,3,4,5,6,12 · ATT-1,2,3 · NAV-1,2,3,6 · BIL-1,2,3,4,6 · ADM-1 · NOT-2,3,5,6,7,8,9,10,12,13,14 · EAPP-1..8 · DAPP-1,2,3,4,5,8 · INT-1,2,6 · CMP-2,9 (night-safety now committed)
- **Explicitly deferred:** everything tagged P2 in the SRS (except the night-safety items pulled in above), plus the P1 route-optimisation/pooling and full-tower (deviation/overspeed/replay) items.

---

## 3. Night-shift safety: CONFIRMED IN SCOPE

**Resolved 2026-08-19: the pilot client runs women on night shifts,** so the women-safety rules engine is mandatory-by-regulation and is a committed part of Phase 1. The Night-Safety epic **WS-F2** (First-Pick/Last-Drop SOS-3, escort auto-assign SOS-4, safe-reach SOS-5, night-window board TRK-9) is in scope, using the **Karnataka** rule pack first. This adds roughly 2 to 3 sprints, reflected in the milestone timeline (M3b is now a committed milestone).

The owned-fleet pilot can still start day-only if convenient, but the platform ships the night-safety engine regardless because the client needs it.

---

## 4. Architecture and surfaces

| Surface | Tech | Phase 1 work |
|---|---|---|
| Backend API | Node/Express + Sequelize, MySQL 8 | ~15 new models, ETMS route modules, RBAC roles, GPS ingestion, allocation, SOS, billing glue |
| Admin console | React/Vite (`admin/`) | Replace the 8 `corporate_live` stubs with real pages: employees, sites, shifts, roster/calendar, allocation, dispatcher, tower, SOS, billing |
| Control tower | React/Vite (in admin) | Live map + exception + SOS queue (tower-lite) |
| Client SPOC portal | React/Vite (`portal/`) | Roster upload, approvals, live reports, invoices |
| Vendor portal | React/Vite (new lane) | Daily availability declaration, allocated trips, payout view |
| Employee app | Flutter (new) | Roster, book, live track, OTP, no-show, SOS, feedback, safe-reach |
| Driver app | Flutter (new) | Queue, manifest, navigation, OTP start, no-show, panic, GPS stream, trip-sheet |
| Realtime | GPS ingestion endpoint + push | Sub-10-second pings, live map fan-out, FCM push |

---

## 5. Workstreams (epics)

Each epic lists its goal, the SRS requirement IDs, key tasks, and what it depends on.

### WS-A. Backend foundation and data model
**Goal:** the schema and platform primitives everything else builds on.
**Tasks:**
- Add models: `etms_employees`, `etms_sites`, `etms_shifts`, `etms_rosters`, `etms_trips`, `etms_trip_stops`, `etms_gps_pings`, `etms_geofences`, `etms_leaves`, `etms_vendor_availability`, `etms_sos_events`, `etms_escorts`, `etms_audit_log`. (Reuse `drivers`, `fleet_vehicles`, `documents`, `client_cost_centres`, `client_users`, `corporate_invoices`, `notif_*`.)
- Migrations, tenant scoping (`tenant_id`, `scoped()`/`cc()`), seed data.
- RBAC roles: transport_admin, ops, security, vendor, finance.
- Immutable `etms_audit_log` write path (SOS-12).
**Depends on:** nothing. This is the critical-path start.

### WS-B. Master data and onboarding
**Goal:** get employees, sites, shifts, and the hybrid cab supply into the system.
**Requirements:** EMP-1,2,3,5,6 · ROS-1 · NAV-6
**Tasks:**
- Employee master CRUD + reverse-geocode home address (reuse `services/geocode.js`).
- Bulk CSV/Excel import with geo-validate + dedupe by employee code (needed for the client pilot).
- Sites/facilities with office geofence.
- Shift masters per site.
- Vendor master + link owned vs vendor drivers/vehicles; vendor daily-availability model.
**Depends on:** WS-A.

### WS-C. Roster and calendar
**Goal:** plan who travels when.
**Requirements:** ROS-2,3,4,5,6,7 · NAV-1
**Tasks:**
- Recurring + ad-hoc roster engine, direction (login/logout), cutoff windows.
- Week-off + leave marking and auto-suppression before allocation.
- Admin override (force add/remove, bulk edit).
- Calendar day view + week view in admin.
- Employee self-roster endpoints (consumed by the Flutter app).
- Emit `etms.roster_published`, `etms.shift_changed`.
**Depends on:** WS-B.

### WS-D. Allocation and dispatch (hybrid)
**Goal:** turn a roster into assigned trips from either cab pool, and run the trip.
**Requirements:** RTE-1,6 · DSP-1,2,3,4,5 · NAV-2,3
**Tasks:**
- Geo-cluster rostered employees by zone (assist for manual allocation).
- Hybrid allocation UI: coordinator assigns a trip to an owned cab or a vendor cab, sets driver + escort, edits stop order.
- Driver/vehicle availability exclusion (reuse driver status + `veh_status`).
- Trip state machine on the duty-slip engine (planned to billed).
- Dual-OTP boarding per passenger with a geofence gate near pickup.
- Driver manifest (ordered stops, names, co-rider count).
- Auto trip-sheet on close (distance, occupancy, km) feeding billing.
- Emit `etms.cab_allocated`, `etms.driver_arriving`, `etms.otp_boarding`.
**Depends on:** WS-B, WS-C.

### WS-E. Live tracking and control tower (lite)
**Goal:** see every live trip and stream driver location.
**Requirements:** TRK-1,2,3
**Tasks:**
- GPS ingestion endpoint (sub-10-second pings) from the driver app, with a durable write path.
- Live map of active trips + vehicles in the tower.
- Geofence entry/exit (office + pickup zones) feeding the boarding gate and arrival events.
- Live exception + SOS queue shell (populated by WS-F, WS-G).
**Depends on:** WS-A; consumes driver-app pings (WS-J).

### WS-F1. Safety and SOS capture (baseline, always in Phase 1)
**Goal:** capture and route SOS, and block unsafe assignments.
**Requirements:** SOS-1,2,6,12 · NOT-14
**Tasks:**
- SOS button in both apps to an `etms_sos_events` record with lifecycle + SLA timers; bypasses opt-out (already special-cased in `notify/index.js`).
- SOS lands on the tower queue with acknowledge/dispatch/resolve + audit log.
- Driver-compliance assignment gate: block assign when DL/badge/police-verification/vehicle docs expired (reuse expiries).
- Per-trip SMS with vehicle + driver + ETA.
- Emit `etms.sos_raised`.
**Depends on:** WS-D, WS-E.

### WS-F2. Night-safety rules [COMMITTED, night-shift client confirmed]
**Goal:** meet the India women-safety mandate for night shifts.
**Requirements:** SOS-3,4,5 · RTE-7 · TRK-9 · CMP-2,9
**Tasks:**
- First-Pick/Last-Drop rule: no woman first pickup or last drop in the night window; auto-reorder the sequence.
- Escort/marshal auto-assignment + reserved seat when a woman is first/last in the window.
- Safe-reach / home-check after logout drop (app tap or IVR); alert if unconfirmed.
- Night-window monitoring board with female-onboard + escort-onboard flags.
- Karnataka rule pack (window + escort rule) as the first config.
**Depends on:** WS-D, WS-F1. **Adds ~2 to 3 sprints.**

### WS-G. Attendance and no-show
**Goal:** prove who travelled.
**Requirements:** ATT-1,2,3
**Tasks:**
- Boarding + drop confirmation per employee (OTP/app tap).
- No-show marking by driver with wait-timer + GPS-at-pickup + reason.
- Emit `etms.boarded`, `etms.dropped`, `etms.no_show`.
**Depends on:** WS-D.

### WS-H. Notifications wiring and go-live
**Goal:** turn the catalogued events into live sends.
**Requirements:** NOT-2,3,5,6,7,8,9,10,12,13,14 · INT-2
**Tasks:**
- Wire each P0 producer `emit()` at its trigger point.
- Templates per event (WhatsApp/SMS/push).
- Switch the engine from `dry_run` to live (needs provider credentials).
**Depends on:** the emitting epics (WS-C, WS-D, WS-F1, WS-G, WS-I).

### WS-I. Billing and vendor payout (hybrid)
**Goal:** bill the client, pay the vendor, reconcile.
**Requirements:** BIL-1,2,3,4,6 · INT-6
**Tasks:**
- Trip costing rate cards (per-trip/per-km/per-hour/slab/hybrid) per city/vehicle/route.
- Monthly GST client invoice reusing `corporate_invoices` + `services/billing.js` (SAC 9964, GSTR-1 lock).
- Per-employee / per-trip-count billing model; emit `etms.monthly_invoice`.
- Vendor payout computation from trip data (reuse `vendor_recons`).
- Cost-centre chargeback (reuse `client_cost_centres`).
- Zoho Books push (reuse `services/zoho.js`).
**Depends on:** WS-D (trip data), WS-G (no-show billing treatment).

### WS-J. Flutter apps
**Goal:** the employee and driver mobile experiences.
**Requirements:** EAPP-1..8 · DAPP-1,2,3,4,5,8
**Tasks (employee app):** auth, roster mark + book/cancel, trip status (cab/driver/ETA), live map, OTP display, no-show self-service, feedback/rating, SOS + share-my-trip, safe-reach confirmation.
**Tasks (driver app):** auth, trip queue + manifest, navigation handoff, OTP start + per-passenger boarding, no-show with timer/reason, panic, background GPS streaming to WS-E, auto trip-sheet (odometer/km), a durable native outbox so pings/events survive connectivity gaps.
**Depends on:** WS-C/D/E/F/G APIs. Apps and backend build in parallel against an agreed API contract.

### WS-K. Portals and admin pages
**Goal:** the web surfaces for admin, client, and vendor.
**Requirements:** ADM-1 · plus client and vendor lanes
**Tasks:**
- Replace the 8 `corporate_live` admin stubs with real pages.
- Client SPOC portal (reuse `portal/`): roster upload, approvals, live reports, invoices.
- Vendor portal lane: daily availability declaration, allocated trips, payout view.
**Depends on:** the matching backend epics.

---

## 6. Milestone timeline

Assumes a small team (indicative: 2 backend, 2 Flutter, 1 web/admin, shared QA/PM). Sprints are 2 weeks. Adjust to your actual staffing. The conditional Night-Safety epic (WS-F2) is shown as a branch.

| Milestone | Sprints | Delivers | Exit criteria |
|---|---|---|---|
| **M0. Foundation** | 1 | WS-A schema + RBAC + audit log; API contract agreed with the Flutter team; app skeletons + auth | Migrations run; a trip row can be created via API; both apps log in |
| **M1. Masters + roster** | 2 to 3 | WS-B, WS-C; admin employee/site/shift pages; CSV import; calendar; employee self-roster in app | Client's employees imported; a week's roster built and published; leave suppresses correctly |
| **M2. Allocate, dispatch, board** | 2 to 3 | WS-D, WS-G; hybrid allocation; trip lifecycle; dual-OTP boarding; no-show; driver app manifest + OTP | A real trip runs owned and vendor: allocate to complete, with boarding + no-show recorded |
| **M3. Track + safety baseline** | 2 | WS-E, WS-F1; GPS ingestion; live map; SOS capture + tower queue; compliance gate; per-trip SMS | Live map shows a moving cab; SOS from app hits the tower; expired-doc driver is blocked |
| **M3b. Night-safety [committed]** | 2 to 3 | WS-F2 | First-Pick/Last-Drop enforced; escort auto-assigned; safe-reach closes the loop |
| **M4. Notifications live + billing** | 2 | WS-H, WS-I; P0 events live; GST invoice; vendor payout; chargeback; Zoho push | A month of trips produces a client invoice + vendor payout, reconciled |
| **M5. Pilot hardening** | 2 | End-to-end on both sites; bug-fix; ops runbook; app-store submission | Both pilots running on production; DoD (1.1) met |

**Indicative Phase 1 duration:** roughly 13 to 16 sprints (about 5 to 6 months), including the committed night-safety epic. This reflects the "both + hybrid + Flutter + night-safety" scope.

---

## 7. Data model build order (WS-A detail)
1. `etms_sites`, `etms_shifts` (reference data)
2. `etms_employees` (FK sites, cost centre)
3. `etms_rosters`, `etms_leaves`
4. `etms_vendor_availability` (+ vendor master fields on existing driver/vehicle links)
5. `etms_trips`, `etms_trip_stops`
6. `etms_geofences`
7. `etms_gps_pings` (time-series / partitioned)
8. `etms_sos_events`, `etms_escorts`
9. `etms_audit_log`

---

## 8. Cross-cutting and dependencies
- **API contract first:** freeze the trip/roster/GPS/SOS API shapes at M0 so backend and Flutter proceed in parallel.
- **Provider credentials:** live WhatsApp/SMS sends (WS-H) need real provider creds and moving off `dry_run`. Owner: you.
- **Maps quota:** live tracking + geocoding raises Google Maps usage; confirm the key + billing headroom.
- **Push:** FCM setup for both apps.
- **Two tenants from day one:** the owned fleet and the client are separate tenants; test the `scoped()` wall continuously.
- **Reuse discipline:** do not fork the duty-slip, invoicing, or notification code; extend it.

---

## 9. Risks
| Risk | Mitigation |
|---|---|
| "Both + hybrid" scope creep stretches Phase 1 | Hard-gate M-exit criteria; keep optimisation/pooling firmly in Phase 2 |
| Night-shift client forces WS-F2 mid-build | Decide section 3 now, before M2, so it is planned not bolted on |
| Background GPS reliability on Flutter | Durable native outbox + foreground service; test on low-end Android early |
| Vendor payout disputes | Auto trip-sheet + three-way recon from day one; no manual claim entry |
| Live sends misfire to real users | Keep `dry_run` until M4; enable per-event, per-tenant |

---

## 10. Immediate next actions (week 1)
Week-1 inputs are resolved (2026-08-19): night-shift = yes (WS-F2 in); roster importer built HRMS-agnostic; providers reuse 2Factor + ZeniaChat in dry_run; Maps reuses the existing key. Remaining owner-side confirmations (client name/HRMS, live provider creds, Maps billing) are needed only before M4, not to start.

1. **Me:** scaffold WS-A (models + migrations + RBAC + audit log) and register `corporate_live` real routes.
2. **Me:** draft the frozen API contract for the Flutter team (roster, trip, GPS, SOS shapes).
3. **Me:** stand up the two Flutter app skeletons with auth against the existing platform.
4. **You (before M4):** name the pilot client + HRMS; hand over live WhatsApp/SMS creds + confirm Maps billing headroom.

*End of DRAFT v0.2. Week-1 inputs resolved; WS-A starting.*
