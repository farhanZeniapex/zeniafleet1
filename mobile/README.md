# ZeniaFleets ETMS — Flutter apps (WS-J)

Two Flutter apps for the Employee Transport module, built to the frozen API
contract (`docs/ETMS_API_CONTRACT.md`):

- **etms_employee** — book/mark roster, live trip, boarding OTP, SOS, safe-reach.
- **etms_driver** — today's duty, trip manifest, dual-OTP boarding, no-show, start/end, panic.

## Status
Phase 1 skeletons. They compile clean (`flutter analyze` → no issues) and are
wired to the frozen contract. The `/emp/v1` and `/drv/v1` backend mounts are
**built and tested** (`api/src/routes/emp.js`, `drv.js`): phone-OTP auth
(aud:"emp"/"drv"), and the trip / boarding / GPS / SOS operations delegate to
the shared `services/etms-ops.js` used by the admin console too, so the logic is
identical across all three surfaces. Point the apps at a running API and they
work end to end (see `api/src/test-etms-app.js` for the proven flow).

## Run
Both apps default to **production** (`https://fleets.zeniafleets.com/emp/v1`
and `/drv/v1`), so a plain run/build talks to the live API:
```bash
cd mobile/etms_employee   # or etms_driver
flutter pub get
flutter run
```
To point at a **local** API instead, override the base at compile time:
```bash
flutter run --dart-define=ETMS_BASE=http://10.0.2.2:5055/emp/v1   # driver: /drv/v1
```
- `10.0.2.2` is the Android emulator's route to the host machine. For an iOS
  simulator use `http://localhost:5055/...`; for a physical device use the LAN IP.
- `ETMS_BASE` is the only config.

## Remaining Phase 1 mobile tasks (tracked in the plan, WS-J)
- Device GPS via `geolocator` (boarding/no-show/SOS currently send `0,0`).
- A durable native outbox so GPS pings and boarding events survive connectivity
  gaps (the driver app streams location while a trip is live).
- FCM push registration (`/…/push/register`) once the notification engine goes
  live (M4).
- Real session persistence (secure token storage) and logout.

## Layout
```
mobile/
  etms_employee/lib/{main.dart, api.dart}
  etms_driver/lib/{main.dart, api.dart}
```
`api.dart` is the typed client for the contract; `main.dart` holds the app +
screens. Brand colour is ZeniaFleets orange (#F94F10).
