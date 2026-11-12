## A5 notifications fix report (port 5065, local only)

Every A5 section C problem (1-19), every FAIL row (T15, T16, T23, T24, T25, T27, T29), the BLOCKED row T26, the A5b coverage gaps and P1-17 are fixed. Each was re-run against the untouched baseline code (started from the backup on port 5066 with the repo's node_modules, same DB) and against the fix, using a local HTTP sink on 127.0.0.1:5199. No real provider was called and nothing left the machine. Tests ran on a new tenant, 999989 "QA-TEST Notify Co" (created through `createTenant`), so tenant 1's providers were never switched to live.

The corporate agent's event details from the coordinator are in: `corp.trip_reassigned` goes to driver, previous_driver (a `direct` key) and travel_desk, with variable `previous_vehicle`. `corp.trip_declined` goes to travel_desk and ops, with variable `reason`. `corp.client_password_reset` is new: email only, authentication category (never held, ignores quiet hours, code masked after sending). The producer scanner sees all three as emitted (corporate.js, duty.js, corp-client-otp.js).

### A) Findings

| ID | Status | Where | Change |
|---|---|---|---|
| C1 / P1-17 hold gate | FIXED | notify/index.js `manualApproval`, new notify/settings.js, routes/notify.js `/settings`, `/outbox/:id/release`, `/outbox/release-all`, retry; Notifications.jsx Outbox | Sending is automatic by default. The gate is on only with `NOTIF_MANUAL_APPROVAL=1` or the per-tenant setting (`notif_settings` table, created by raw SQL so no registry change). `=0` still forces it off. Outbox has a gate switch, an "Awaiting release (N)" filter, a Release button per row and Release all. Overview shows a held banner. Retry on a held row releases it. A fallback message is never held again. |
| C2 / T29 SMS go-live | FIXED | Notifications.jsx TemplateModal; routes/notify.js template POST/PATCH | For SMS templates the editor has "DLT template id" and "Sender header" fields, saved to `provider_template_id` and `provider_phone_id` (validated; also returned by the API). The 2Factor driver already reads them. |
| C3 MSG91 / http ctx | FIXED | new drivers/msg91.js, drivers/index.js, http_template.js | Real MSG91 Flow API driver: `authkey` header, `{template_id, short_url, sender, recipients:[{mobiles:"91…", var1..varN}]}`, optional named variables, `base_url` used only when set, own sealed authkey and sender. dry_run and the go-live guard are unchanged. `http_template` now also exposes `{{template_id}}` and `{{sender}}`. |
| C4 / C9 emitted with no template | FIXED | templates-default.js (EXTRA block merged into TEMPLATES) | Templates added for all 24 keys, plus fleet.trip_completed WhatsApp, rental.partner_rejected, rental.incident_logged (newly catalogued, it was already emitted), and every new contract key. In-app copies were added where in-app is a default channel. 242 default rows (35 SMS), all checked against the catalogue. |
| SMS DLT pack (A5 D) | FIXED | templates-default.js | All 20 rows are `sm()` templates. Each carries its ##var## DLT text in a comment, and variables are mapped by body order (var1..N). Corporate and government variants are noted where the events have fewer variables. Row 1 (auth.login_otp) stays on the existing 2Factor AUTOGEN path. |
| New contract keys | FIXED | catalogue.js | Added corp.trip_cancelled, trip_reassigned, trip_declined, client_password_reset; rental.booking_cancelled, rental.incident_logged; core.driver_onboarded, document_verified, driver_deactivated, vehicle_deactivated, driver_doc_expired, vehicle_doc_expired. core.document_uploaded and document_rejected now go to compliance and to driver/vendor; the old "uploader" role resolved to nobody. |
| Seeding | FIXED | scheduler.js `bootChecks`/`syncCatalogueAndDefaults`, tenant-onboard.js | On every boot (scheduler on or off) `notif_events` is refreshed and missing templates and rules are seeded for every tenant. Only missing rows are created; edits are never overwritten. `NOTIFY_BOOT_SEED=off` skips it. |
| C5 Events tab | FIXED | new notify/producers.js, catalogue.js `isEmitted/emittedIn`, routes/notify.js, Notifications.jsx | At boot api/src is scanned for emit/fire/journey/email calls (variable keys resolved; list-only files skipped). `/catalogue` returns `producer_wired` and `emitted_in`. The UI shows a "No sender wired yet" badge and disables the switch. The API refuses to enable such an event (409); switching off is always allowed. |
| C6 / T24 fallback | FIXED | index.js `fallback()`, settings.js, rules PATCH, Tune dialog | Rules have a `fallback_channel` (raw column, added at boot). On a permanent failure or after the last retry, one sibling row is created on the fallback channel, marked "(fallback of #id)" so it never chains. |
| C7 / T25 rate limit | FIXED | index.js `rateGate`; PUT providers accepts `rate_per_minute` | A 60-second window per provider. Messages over the limit are rescheduled for when the window has room. |
| C8 / T15 note | FIXED | routes/notify.js test-send | The test-send note now reports what actually happened to the row. |
| C10 / T27 in-app | FIXED | `GET /notify/inbox`, `/inbox/:id/read`, `/inbox/read-all`; new drivers/inapp.js; Inbox tab | Shows in-app rows for the signed-in user. In-app test-send works with an email address. |
| C11 expired docs | FIXED | scheduler.js | Day-0 and weekly (up to 26 weeks) expired notices for driver and vehicle documents, deduped per document per period through an outbox check. The expiring sweep also now dedupes per document (`p.dedupe_ref`). |
| C12 secret_env | FIXED | repair step 2; the seed already used null; new tenants verified | |
| C13 / T16 backoff | FIXED | index.js | Retry delay uses `attempts - 1`, so the first wait is 1 minute. |
| C14 error text | FIXED | index.js `errorText`, http_template, msg91, twofactor, zeniachat | Errors now include `err.cause.code`, e.g. "fetch failed: ECONNREFUSED". |
| C15 / T23 check | FIXED | http_template/msg91 `check` and the check route | A check that contacts nothing returns `ok:null` and stores `last_check_ok` NULL. The UI shows "configured, not verified". |
| C16 placeholder email | FIXED | getting-started.js | Optional step "Set a real operations email", shown while an admin or support email is a placeholder (.local and similar). |
| C17 NOTIFY_SECRET_KEY | FIXED | scheduler.js boot warning; secretbox.js comment | Derivation unchanged. |
| C18 buttons | FIXED | zeniachat.js `templateButtons` | A bound template now sends `buttons[]` with variables filled in, plus `buttonSuffix`. |
| C19 Tune roles | FIXED | EventModal; rules PATCH validates against `role_options` | |
| Orphan rows on tenant delete | FIXED (script) / PARTIAL (path) | repair script; `purgeTenantNotifications` in tenant-onboard.js | tenant-onboard.js has no delete path of its own, so the helper needs a caller (section D). |
| T26 | PASS | | Tested with a QA-TEST limited role and login token. |

### B) Before and after (baseline 5066 vs fix 5065)

- **T15:** before, the note said "Sent through http_template" while the row was failed. After: "Not sent: fetch failed: bad port (it will be retried)". On a closed port the error now reads "fetch failed: ECONNREFUSED".
- **T16:** before, waits were 5 then 15 minutes. After: 1 then 5.
- **T23:** before, `ok:true` and `last_check_ok:1`. After: `ok:null`, `last_check_ok:null`, "Configured, not verified".
- **T24:**
  - Before: the WhatsApp row was held and nothing was sent.
  - After: WhatsApp failed with "…; fell back to sms as #9090"; the SMS row was sent; the sink got /bad then /ok.
- **T25:** before, 4 of 4 sent at 2 per minute. After: sent, sent, scheduled, scheduled ("Waiting for the 2/minute sms rate limit").
- **T26:** before, provider PUT was 403 and `/settings` was 404 (not built). After: provider PUT 403, outbox GET 200, settings PUT 403 "Only a master admin…".
- **T27:** before, test-send was 400 and the inbox 404. After: in-app row sent through the in-app driver; inbox shows 1 unread; after read, 0.
- **T29:**
  - Before: `provider_phone_id` was ignored, `{{template_id}}` and `{{sender}}` were empty, and msg91 was rejected as an unknown driver (400).
  - After: the bind saves 1207161234567890123 and ZENIAF; the sink got `tid`/`from` filled in; MSG91 POST `/api/v5/flow` with authkey, `template_id`, `sender`, `recipients[{mobiles:"919000000001",var1..}]`; row sent with id qa-req-2.
- **Hold and release:**
  - Before: release and release-all were 404; retry on held was 400; a new customer's message was held by default.
  - After: held only with the setting on; release one, retry-releases and release-all all work; default is automatic.
- **Events:** before, no wired flag and enabling `core.panic` returned 200. After: 75 wired, 95 badged, enabling `core.panic` returns 409.
- **Expired:** before, 0 rows. After: 8 `core.driver_doc_expired` rows (2 documents × 2 channels × 2 roles); a second sweep added 0.
- **Getting started:** tenant 1 now shows "admin@pulpitcabs.local, qa-nonadmin@… and 2 more are placeholder addresses"; the QA tenant shows nothing.
- **T01-T14, T17-T22, T28:** pass on both baseline and fix (T28 found 30 UI calls, all mapped to routes). The repo scripts test-getting-started (63 checks) and test-control-center-notify (270 assertions) also pass.

Results are in `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/a5fix/` (result-before.json, result-after.json, regress-before.json, regress-after.json); the harnesses are a5-tests.js and a5-regress.js in the same folder.

### C) Repo suites on 5065
- **suite:** 44 cases, 42 pass, 1 fail, 1 skip. The skip is WEB-07, which needs mock checkout; FB-01 fails only because WEB-07 made no booking. With `RAZORPAY_ALLOW_MOCK=1`: 44 of 44 pass.
- **masters:** 61 pass, 0 fail, 1 warning (LNK-40, about crm_leads.converted_client_id, a column that is never filled; not my area).
- **rbac:** 8 of 8 pass.

### D) Requests for other owners
1. **Tenant delete paths** (services/tenancy/provision.js `dropTenant`, and the test scripts that destroy tenants): call `require("./services/tenant-onboard").purgeTenantNotifications(id)` first. It keeps opt-outs.
2. **rental-compliance.js:234:** pass `vars: { incident_type, severity, vehicle_number, detail }` to `rental.incident_logged`. Today the payload fields are dropped and the message renders thin.
3. **routes/auth.js:62:** emits `auth.login_otp`, which is not in the catalogue and is sent with tenantId 0, so it does nothing. The real code goes out through sms-2factor. Either drop the emit or ask me to catalogue it.
4. **etms-ops.js `fire`:** `direct` is passed without a role key (`{name, phone}`), so employee messages resolve to nobody. It should be `{ employee: {...} }`.
5. **App.jsx topbar bell:** wire it to `GET /admin/v1/notify/inbox` (it returns `unread`).
6. **Deploy and env:**
   - Prod tenant 1 currently relies on the old default hold gate. To keep holding there after deploy, set `NOTIF_MANUAL_APPROVAL=1`, or run the repair with `--preserve-manual-gate`. Otherwise customer messages start sending automatically on any live channel. This is a decision for the owner.
   - Set `NOTIFY_SECRET_KEY` to the current `JWT_SECRET` value.
   - Add both variables to the env example file (not my file).
   - No change is needed in index.js, modules.js, registry.js or migrate-notify.js: the schema and seeding happen at boot.

### E) Repair script
`api/src/repair/qa-2026-11-notify.js`: dry run by default; `--apply`, `--purge-orphans`, `--preserve-manual-gate`. Dry run found:
- 2,323 outbox rows belonging to deleted tenants;
- 8 non-platform providers still naming a server credential (tenants 2, 5, 999940, 999942);
- 6 in-app providers on the mock driver;
- 6 never-edited `rental.gps_alert` rules with no dedupe window (set to 60 minutes);
- 28 superseded seeded templates and 7 outdated seeded bodies, all from my own earlier names for the corporate events;
- held rows: tenant 1 143, tenant 999940 2, tenant 999989 1. Reported only, not changed; operators release them from the Outbox.

Applied locally; a second dry run shows 0 everywhere except the held report.

### F) Files changed
Modified:
- api/src/services/notify/{index,catalogue,templates-default,scheduler,secretbox}.js
- api/src/services/notify/drivers/{index,http_template,twofactor,zeniachat}.js
- api/src/routes/notify.js
- api/src/services/tenant-onboard.js
- api/src/services/getting-started.js
- admin/src/pages/core/Notifications.jsx (esbuild syntax check ok)

New:
- api/src/services/notify/settings.js
- api/src/services/notify/producers.js
- api/src/services/notify/drivers/msg91.js
- api/src/services/notify/drivers/inapp.js
- api/src/repair/qa-2026-11-notify.js

Matrix: /Users/yogeshsharma/Desktop/ZeniaFleets-Launch-QA/agent-reports/A5c-notification-matrix-after-fix.md (170 events: 75 emitted and fully templated, 28 templated with no sender, 67 declared only).

Full diff against the baseline: `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/a5fix/a5-diff.patch` (3,230 lines).

My API on 5065 is still running. The QA tenant 999989 was put back to mock/dry_run providers.

## Addendum: ETMS/rental agent's request is done

My main A5 report (already delivered) stands. This adds three changes and the evidence for them.

### 1. Rental sign-in code (`auth.login_otp`) now works for the rental customer and owner apps
- **Catalogue (`catalogue.js`):** `auth.login_otp` is now an event: recipient customer, channels SMS and WhatsApp, priority 1. It is an authentication event, so the hold gate never holds it, it ignores quiet hours, and the code is masked in the outbox once it has been sent.
- **Templates (`templates-default.js`):** an SMS template using DLT pack row 1 ("##otp## is your ##tenant## login code. Valid ##mins## min. Do not share.", values in that order), plus a WhatsApp template. The pack's fixed "10 min" is now a variable, so the approved text still matches if the code's lifetime changes.
- **Recipients fix (`recipients.js` `resolve`, and `index.js` passes `primary`):** the rental code is sent with `direct: { phone }`. That contact has no role name, so before this it reached nobody. A contact with no role (`{phone}` or `{name, phone}`) now goes to the event's first role. The same shape in etms-ops (my earlier request #4 to the ETMS owner) now works too.
- **Test (in-process, QA tenant 999989):** hold gate ON and quiet hours forced to all day on this rule. The code went out at once to 919000000031 on SMS and WhatsApp (dry run), was not held or scheduled, and the stored body shows "•••• is your QA-TEST Notify Co login code. Valid 10 min. Do not share."

### 2. `rental.booking_cancelled` matches what the producer sends
- **Variables (`catalogue.js`):** the booking variables rental-ops adds, plus `reason` and `cancelled_on`. I removed `cancel_reason`, `cancelled_by`, `refund_amount` and `refund_eta`, because nothing sends them.
- **Templates (`templates-default.js`):** WhatsApp and email for the customer, WhatsApp for ops, and an SMS (DLT) template, all rewritten to use these variables.
- **Repair script:** step 7 now also refreshes copies of these templates already seeded in the database that were never edited.
- **Test:** WhatsApp body rendered "Cancelled on 10 Nov 2026 / Reason: Plan changed". It was held because the gate was on, which is correct for a customer message.

### 3. Already-seeded tenants are updated
- **Boot seed:** +1 event, +16 templates, +8 rules across 8 tenants.
- **Repair script (`--apply`, local only):** refreshed 32 seeded bodies that still used the old variables. A second dry run shows 0.

### Re-checks
- `suite.js`: 44 cases, 42 pass, 0 fail, 2 skip. WEB-07 and FB-01 skip because mock checkout is off on this run; with `RAZORPAY_ALLOW_MOCK=1` the earlier run passed 44 of 44.
- `masters.js`: 61 pass, 1 warn (LNK-40, as before). `rbac.js`: 8 of 8 pass.
- `test-control-center-notify.js`: 270 of 270 pass.
- Matrix regenerated: 171 events, 76 emitted and fully templated, 28 templated with no sender, 67 declared only. Nothing is emitted that is not in the catalogue any more, so request D3 from my main report (`auth.login_otp` doing nothing) is cleared for the rental doors. `routes/auth.js` still emits it with tenant 0, so it does nothing there; that door sends its code through the 2Factor path.

Files touched in this addendum: `api/src/services/notify/{catalogue,templates-default,recipients,index}.js` and `api/src/repair/qa-2026-11-notify.js`.

Files are in `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/a5fix/`:
- a5-diff.patch (full diff against the baseline, now 3,285 lines, includes recipients.js)

The matrix is at /Users/yogeshsharma/Desktop/ZeniaFleets-Launch-QA/agent-reports/A5c-notification-matrix-after-fix.md.