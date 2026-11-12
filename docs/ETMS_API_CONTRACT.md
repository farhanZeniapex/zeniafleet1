# ZeniaFleets ETMS, Phase 1 API Contract (frozen v0.1)

**Status:** FROZEN v0.1 for parallel build (backend + Flutter)
**Date:** 2026-08-19
**Companion to:** `docs/ETMS_SRS.md`, `docs/ETMS_PHASE1_PLAN.md`

> House rule: no em or en dashes. This contract is the interface WS-B..K build to. Additive changes only until v1.0; breaking changes need a version bump and sign-off from both sides.

---

## 1. Conventions

- **Transport:** HTTPS JSON. `Content-Type: application/json`.
- **Response envelope:** every response is `{ "ok": true, ... }` on success or `{ "ok": false, "message": "..." }` on error, matching the existing platform (`ok()` / `fail()` in `routes/admin.js`).
- **Auth:** Bearer JWT in `Authorization: Bearer <token>`. The token carries the tenant (`tid`) and the identity. Tenant is never taken from the URL or body.
- **Tenancy:** the server folds `tid` into every query. Clients never send `tenant_id`.
- **Time:** ISO 8601 UTC (`2026-08-19T14:05:00Z`). Dates without time are `YYYY-MM-DD`. Display timezone is the site's (`Asia/Kolkata`).
- **IDs:** integers unless noted. `slip_code` is a short string.
- **Pagination:** `?page=1&limit=50`, response includes `{ "page", "limit", "total" }`.
- **Errors:** 400 validation, 401 unauthenticated, 403 not entitled / wrong scope, 404 not found, 409 conflict, 422 business-rule violation (for example a night-safety rule block).

### 1.1 Three surfaces, three mounts
| Surface | Mount | Identity | Auth |
|---|---|---|---|
| Admin console + control tower | `/admin/v1/etms/*` | admin_users (RBAC via module keys) | email + password login (existing) |
| Employee app (Flutter) | `/emp/v1/*` | etms_employees | phone + OTP |
| Driver app (Flutter) | `/drv/v1/*` | drivers | phone + OTP |

Admin paths resolve to module keys per `modules.js` ROUTE_MAP (already wired): `/etms/roster` to `etms.roster`, `/etms/trips` to `etms.allocation`, `/etms/sos` to `etms.sos`, and so on.

---

## 2. Shared object shapes

### Trip
```json
{
  "id": 101,
  "site_id": 4,
  "shift_id": 9,
  "ride_date": "2026-08-20",
  "direction": "logout",
  "cab_source": "owned",
  "vendor_id": null,
  "vehicle_id": 55,
  "vehicle_label": "KA01AB1234",
  "driver_id": 77,
  "escort_id": null,
  "seats_total": 6,
  "seats_filled": 4,
  "is_night": 1,
  "status": "on_trip",
  "planned_start": "2026-08-20T17:30:00Z",
  "actual_start": "2026-08-20T17:34:00Z",
  "actual_end": null,
  "distance_km": null,
  "slip_code": "ETRP-8KQ2",
  "stops": [ /* Stop[] ordered by seq */ ]
}
```
`status` in: `planned | allocated | dispatched | arriving | on_trip | completed | billed | cancelled`.

### Stop
```json
{
  "id": 5001,
  "trip_id": 101,
  "employee_id": 3020,
  "seq": 1,
  "kind": "drop",
  "point_addr": "Marathahalli, Bengaluru",
  "lat": 12.9560, "lng": 77.7010,
  "eta": "2026-08-20T18:10:00Z",
  "boarding_status": "pending",
  "is_first": 1, "is_last": 0, "is_female": 1
}
```
`boarding_status` in: `pending | boarded | no_show | dropped`.

### GpsPing (driver app to server)
```json
{ "trip_id": 101, "lat": 12.95, "lng": 77.70, "speed_kmph": 34.2, "heading": 210, "recorded_at": "2026-08-20T17:40:03Z" }
```

### SosEvent
```json
{
  "id": 900, "trip_id": 101, "raised_by_kind": "employee", "employee_id": 3020,
  "lat": 12.95, "lng": 77.70, "status": "raised",
  "raised_at": "2026-08-20T17:45:00Z", "ack_at": null, "ack_secs": null
}
```
`status` in: `raised | acknowledged | dispatched | resolved | false_alarm`.

---

## 3. Employee app `/emp/v1`

| Method | Path | Body / query | Returns |
|---|---|---|---|
| POST | `/auth/request-otp` | `{ phone }` | `{ ok, ttl_secs }` |
| POST | `/auth/verify-otp` | `{ phone, otp }` | `{ ok, token, employee }` |
| GET | `/me` | | `{ ok, employee }` |
| GET | `/roster?from&to` | date range | `{ ok, roster: RosterLine[] }` |
| POST | `/roster/book` | `{ ride_date, shift_id, direction, pickup_point? }` | `{ ok, roster_line }` |
| POST | `/roster/cancel` | `{ roster_id }` | `{ ok }` |
| POST | `/leave` | `{ from_date, to_date, kind, reason? }` | `{ ok, leave }` |
| GET | `/trips/active` | | `{ ok, trip: Trip | null }` |
| GET | `/trips/:id/track` | | `{ ok, vehicle:{lat,lng,heading}, eta, driver:{name,phone_masked,vehicle_label} }` |
| GET | `/trips/:id/otp` | | `{ ok, otp }` (boarding OTP to show the driver) |
| POST | `/trips/:id/not-coming` | `{ stop_id }` | `{ ok }` (self no-show) |
| POST | `/trips/:id/feedback` | `{ rating, tags?, comment? }` | `{ ok }` |
| POST | `/sos` | `{ trip_id?, lat, lng }` | `{ ok, sos_id }` |
| POST | `/trips/:id/share` | `{ contact_phone }` | `{ ok, share_url }` (share-my-trip) |
| POST | `/trips/:id/safe-reach` | `{ confirmed:true }` | `{ ok }` (home-check) |

---

## 4. Driver app `/drv/v1`

| Method | Path | Body / query | Returns |
|---|---|---|---|
| POST | `/auth/request-otp` | `{ phone }` | `{ ok, ttl_secs }` |
| POST | `/auth/verify-otp` | `{ phone, otp }` | `{ ok, token, driver }` |
| GET | `/duty/today` | | `{ ok, trips: Trip[] }` (assigned, ordered) |
| GET | `/trips/:id/manifest` | | `{ ok, trip, stops: Stop[] }` |
| POST | `/trips/:id/start` | `{ lat, lng, odo_km, photo_url? }` | `{ ok, trip }` (opens the duty slip) |
| POST | `/stops/:id/board` | `{ otp, lat, lng }` | `{ ok, stop }` (dual-OTP, geofence-gated; 422 if outside geofence or wrong OTP) |
| POST | `/stops/:id/no-show` | `{ reason, lat, lng }` | `{ ok, stop }` (wait-timer must have elapsed; 422 otherwise) |
| POST | `/trips/:id/end` | `{ lat, lng, odo_km, photo_url? }` | `{ ok, trip }` (closes slip, computes trip-sheet) |
| POST | `/gps` | `GpsPing[]` (batch, from native outbox) | `{ ok, accepted }` |
| POST | `/panic` | `{ trip_id?, lat, lng }` | `{ ok, sos_id }` |
| GET | `/documents` | | `{ ok, docs:[{type,expiry,status}] }` |

**Boarding gate (server-enforced):** `POST /stops/:id/board` rejects (422) when the driver GPS is outside the pickup geofence radius or the OTP does not match. This is DSP-3.

**Compliance gate (server-enforced at allocation, surfaced here):** a driver whose DL, badge, police-verification, or vehicle document is expired is never assigned a trip, so `/duty/today` will not show one. This is SOS-6.

---

## 5. Admin + control tower `/admin/v1/etms`

Masters and roster (WS-B, WS-C):
| Method | Path | Purpose |
|---|---|---|
| GET/POST/PATCH | `/etms/sites` | site master |
| GET/POST/PATCH | `/etms/shifts` | shift master (login/logout, night window, rule pack) |
| GET/POST/PATCH | `/etms/employees` | employee master |
| POST | `/etms/employees/import` | CSV/Excel bulk import (HRMS-agnostic column spec) |
| GET/POST/PATCH | `/etms/roster` | roster lines; `POST /etms/roster/generate` builds from recurring rules |
| POST | `/etms/roster/publish` | freeze + emit `etms.roster_published` |
| GET/POST | `/etms/leaves` | leave / week-off |

Allocation + dispatch (WS-D):
| Method | Path | Purpose |
|---|---|---|
| POST | `/etms/allocation/cluster` | geo-cluster a day's roster (assist) |
| POST | `/etms/trips` | create a trip from selected roster lines |
| PATCH | `/etms/trips/:id/assign` | set cab_source, vehicle/vendor, driver, escort; edit stop order |
| GET | `/etms/trips` | list/filter trips |
| GET | `/etms/trips/:id` | trip + stops |

Live tracking + tower (WS-E):
| Method | Path | Purpose |
|---|---|---|
| GET | `/etms/tower/live` | all active trips with last known position |
| GET | `/etms/tower/exceptions` | live exception + SOS queue |
| GET | `/etms/trips/:id/track` | live track for one trip |

Safety (WS-F):
| Method | Path | Purpose |
|---|---|---|
| GET | `/etms/sos` | SOS queue |
| POST | `/etms/sos/:id/ack` | acknowledge (records ack_secs) |
| POST | `/etms/sos/:id/resolve` | resolve / false alarm |
| GET | `/etms/sos/night-board` | night-window board: female-onboard + escort flags (TRK-9) |
| GET/POST | `/etms/escorts` | escort roster |
| GET/POST | `/etms/consents` | night-work consent records |

Vendor availability + billing (WS-D hybrid, WS-I):
| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/etms/vendor-availability` | transporter daily capacity |
| POST | `/etms/billing/run` | month close: client invoice + vendor payout, emit `etms.monthly_invoice` |
| GET | `/etms/billing/invoices` | list generated invoices |

Vendor portal (own lane, WS-K): `/vendor/v1/availability`, `/vendor/v1/trips`, `/vendor/v1/payouts` (mirrors client portal auth discipline).

---

## 6. Notification events (server-emitted, WS-H)
These fire from the endpoints above; the app receives them as push + WhatsApp/SMS, it does not call them:
`etms.roster_published`, `etms.shift_changed`, `etms.cab_allocated`, `etms.driver_arriving`, `etms.otp_boarding`, `etms.boarded`, `etms.dropped`, `etms.no_show`, `etms.trip_delayed`, `etms.sos_raised`, `etms.monthly_invoice`, plus the compliance per-trip SMS (vehicle + driver + ETA).

---

## 7. Open points to confirm before v1.0
- Push provider token registration endpoint shape (`POST /emp/v1/push/register`, `POST /drv/v1/push/register`) once FCM is set up.
- Exact CSV column spec for `/etms/employees/import` (drafted with WS-B).
- Geofence radius defaults per site (currently 200 m) and the board-gate tolerance.
- Whether "share-my-trip" links are tokenized public pages (reuse the duty-slip token pattern) or app-only.

*Frozen v0.1. WS-B onward implement to these shapes; the Flutter team builds against them in parallel.*
