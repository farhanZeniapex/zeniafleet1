# Control Center review 2 (13 Oct 2026)

Scope: the Lane N and Lane B fix pass against REVIEW-1.md. Read-only review. Line numbers are as of this review.

Local checks run by the reviewer:
- `node --check` on all 19 changed API files: clean.
- `node src/test-control-center-notify.js`: 269 assertions passed.
- `node src/test-control-center.js`: 256 assertions passed.
- Em and en dash scan of every changed file: none in lines written in this pass. The remaining dashes are in older comments and strings (for example `notify/index.js:9`, `zeniachat.js:3`).

## REVIEW-1 findings: status in code

| Finding | Status | Where |
|---|---|---|
| C1 | Fixed | `secretbox.js:76-178`, `credentialFor` at 186-199, used at `notify/index.js:394,505`, `carousel.js:136`, `routes/notify.js:448,463,488`; seeding at `tenant-onboard.js:108-119` |
| H1 | Fixed | `intake.js:87` (`source:"widget"`), `scheduler.js:61-74` |
| H2 | Fixed | `platform-control.js:664-683, 724-753` |
| M1 | Fixed | `platform-control.js:700-703` |
| M2 a-d | Fixed | `platform-control.js:730-740`, `pricebook.js:363-415`; client totals ignored (test 613-616) |
| M3 | Fixed | `pricebook.js:80-89, 210, 379-396` |
| M4 | Fixed | `recipients.js:38, 50-52`, `demo-data.js:56-59, 342-356`, `notify/index.js:120-126`, `carousel.js:128` |
| M5 | Fixed | `widget.js:47-64, 206-213`, `platform-control.js:893-925` |
| M6 | Fixed | `admin.js:70-106, 226-238` |
| LOW 1 | Fixed, with a caveat (see L1) | `platform-control.js:510-539` |
| LOW 3 | Fixed | `widget.js:39-45`, `intake.js:104` |
| LOW 4, 5 | Fixed | `pricebook.js:107, 117-126, 183, 203-212, 323-334` |
| LOW 6 | Fixed | `platform-control.js:38-53`, `platform.js:34-35` |
| LOW 7 | Fixed | `platform-control.js:425-445` |
| LOW 8 | Fixed | `platform-control.js:873-889` |
| LOW 9 | Fixed, with a caveat (see L3) | `demo-data.js:466-532` |
| LOW 10 | Fixed | `secretbox.js` has no dashes |
| LOW 11 | Fixed | `platform.js:205-212`, `platform-control.js:73-212` |
| LOW 13 | Fixed | `core.js:1431-1450` |

### C1 bypass analysis (no bypass found)
- **Tenant gate.** The gate reads `provider.tenant_id` from the database row. In `PUT /providers`, `after = {...before, ...patch}`, and `patch` never contains `tenant_id`. So a tenant other than tenant 1 cannot get a server credential through any driver, address or save sequence.
- **Every read goes through `credentialFor`.** That covers send, retry, test-send, check, `zenia_templates`, the receipt poller, the scheduler and the carousel. It re-judges driver, tenant and destination on each call.
- **Drivers that can carry tenant headers or bodies.** `http_template` and `mock` are not in `PLATFORM_ENV`, so they never receive a server value.
- **Webhook secret.** `ZENIACHAT_WEBHOOK_SECRET` cannot be named at all.
- **URL forms.** These are rejected or fail closed: userinfo, query and fragment (`normBase` returns null); uppercase (normalised); trailing-dot hosts (no match); explicit ports (part of `host`); backslash and `//` path tricks (they change the path, so no match). Alternate IPv4 notations normalise to the same address, so the key still only reaches the same machine.
- **Save-time check is UX only.** It can be stepped around: switch the driver to `mock`, then to `http_template`. The row then holds a stale `secret_env` that resolves to `blocked`. That is harmless, and the send-time check is the real gate.

### Worked example (25 Fleet Ops cabs, monthly)
- **Price book.** 999 base, plus (25 - 10) x 129 = 1,935, gives **₹2,934** a month. GST is 528, first invoice 3,462. Basis is 25 cabs, next cab ₹129.
- **Convert writes:** plan `custom` (per_cab or hybrid, 0% yearly), `billing_cycle` monthly, `base_price` 2934, `included_cabs` 25, `price_per_cab` 129, `price_per_trip_pack` 0, `included_trips` 0, `discount_percent` 0.
- **Invoice.** `S.computeInvoice` at a peak of 25 cabs gives 2,934 + GST 528 = 3,462. This equals the quote. At 30 cabs it gives 3,579, which also equals the price book.
- **Tests.** Asserted at `test-control-center.js:101-103, 589-616`, and passing.

### M6 check (auth middleware status)
- **Cost.** One indexed query per tenant per minute per process. `tenant_subscriptions.tenant_id` is unique (model line 17).
- **Who is blocked.** Only `suspended` and `cancelled`. A tenant with no subscription row, or with `active` or `trial`, passes as before.
- **Platform tokens.** Platform-realm tokens (role `platform_admin`) skip the check entirely.
- **Failure behaviour.** A failed lookup lets the request through (fail open) and logs it. That is the right direction for tenant 1's availability.

## CRITICAL

None.

## HIGH

### H1. Tenant 1 email is permanently blocked unless the new `SMTP_HOST` env var is set
File: `api/src/services/notify/secretbox.js:118-124`. Also `notify/index.js:404-410`, `tenant-onboard.js:118-119`, `routes/notify.js:438-441`.
- **Cause.** `smtpIsPlatform` only allows the server SMTP password when `config.host` equals `SMTP_HOST`. With `SMTP_HOST` unset, any provider with a host set is "not the platform's".
- **Nothing tells the deploy to set it.** `SMTP_HOST` is new. It is not in `api/.env.example`, not in `.env.production.example`, and not in `docs/NOTIFICATIONS_BUILT.md` section 6. That section lists only `SMTP_PASSWORD`, and the SMTP host has always lived in the provider row's `config.host`.
- **Tests confirm the behaviour.** `test-control-center-notify.js:205-206` asserts exactly this: with `SMTP_HOST` unset, tenant 1 + `SMTP_PASSWORD` + host `smtp.zoho.in` is `blocked`.

Failure scenario:
1. Production tenant 1 has `email` provider: driver `smtp`, `secret_env: SMTP_PASSWORD`, `config.host: smtp.zoho.in`, mode `live`.
2. After deploy, every Pulpit email outbox row goes to `failed`, with `next_attempt_at: null` (no retry) and the error "The server's shared SMTP password can only be sent to the platform's own mail server (SMTP_HOST)...".
3. Pulpit admins also cannot re-save the host (`notify.js:440` refuses it).

This breaks business rule 1.

Smallest fix:
- Before merge, add `SMTP_HOST=` to `api/.env.example` and `docs/NOTIFICATIONS_BUILT.md`.
- Add a pre-deploy check in `deploy/deploy.sh` (it already patches `.env` for `TWOFACTOR_API_KEY`). It should refuse to deploy when any `PLATFORM_ENV_CRED_TENANTS` tenant has an `smtp` row with `secret_env='SMTP_PASSWORD'` and a non-empty host while `SMTP_HOST` is unset. Set `SMTP_HOST` on the production box to tenant 1's current `config.host`.
- Optionally, log one startup warning from `secretbox` when that combination exists.

### H2. Demo cabs are billed after "Convert to paying" (bill does not match the quote)
Files: `api/src/routes/platform-control.js:696-790` (no demo check), `services/subscription.js:224`, `services/demo-data.js:107, 252`, `platform-control.js:541-542` (start-trial seeds demo by default).
- **Why demo cabs count.** Demo `fleet_vehicles` rows get `status` 1 (model default), and `syncMetersFromMasters` counts every `status: 1` vehicle of the tenant. The peak meter only rises within a period, and it is synced whenever staff open the tenant (`platform.js:299`) or an invoice is generated (`platform.js:482`).
- **Why the default flow hits it.** `start-trial` seeds demo data by default (8 Fleet Ops cabs, or 6 rental cars). Convert neither refuses nor warns while demo batches exist.

Failure scenario:
1. A lead is quoted 25 cabs (₹2,934) and the trial is started with the default demo data.
2. The customer adds 25 real cabs and staff convert at the quote.
3. Peak cabs is 33, so the invoice is 2,934 + 8 x 129 = ₹3,966 a month, ₹1,032 above the quote.

Removing the demo after the meter has synced does not lower that period's peak.

Smallest fix:
- In `trial/convert`, return 409 "Remove the demo data first (Customer > Demo data), then convert" when `demo_batches` has rows for the tenant.
- On a successful convert, reset the current period's `cabs` meter to the current real count with `usage_meters.update({ current_value: n, peak_value: n })`, not `recordUsage`, which only raises.

## MEDIUM

### M1. The quoted setup fee is never billed, but staff are shown it as part of the first invoice
Files: `api/src/routes/platform-control.js:724-740`, `admin/src/pages/control/Customer.jsx:239-245`, `QuoteBuilder.jsx:212-217`.
- `quote()` returns `setup_fee` (assisted 4,999 or migration 9,999) and `first_invoice` including it.
- Convert copies only the recurring price into the subscription. The billing engine has no one-time line, and the response does not mention the fee.
- The confirm dialog shows `QuoteSummary` with "First invoice includes GST and setup".

Failure scenario: a monthly quote with assisted setup shows a first invoice of ₹9,362 (2,934 + 4,999 + GST). The first real invoice is ₹3,462, and the ₹4,999 setup fee is silently lost.

Smallest fix:
- Return `setup_fee` in the convert response.
- In the confirm dialog, add a line: "The setup fee of ₹X is not on the subscription. Raise it as a one-time invoice."
- Alternatively, refuse convert at a quote with `setup_fee > 0` until a one-time invoice line exists.

### M2. Bundle `includes` for vehicle workspaces without a quote line are not carried into `included_cabs`
File: `api/src/services/pricebook.js:379-396`.
- The basis only counts vehicle workspaces that have an item in the request.
- Example: the Enterprise bundle "includes" 50 rental cars and 50 gov vehicles (`pricebook.js:87-88`). A quote listing only Fleet Ops 60 cabs gives `basis.units` 60.
- The cabs meter counts every `fleet_vehicles` row, rental cars included.

Failure scenario:
1. A customer quoted Enterprise with 60 cabs pays ₹20,789.
2. They add 40 rental cars, all inside the bundle's included 50.
3. The invoice adds 40 x 79 = ₹3,160 a month that the quote said was included.

Smallest fix: in the bundle branch, for every workspace in `bundle.workspaces` whose unit is a vehicle unit and that has a numeric `includes` entry but no item, call `countVehicles(w.unit, includes[w.key], null, false)`.

## LOW

### L1. A start-trial claim can stay stuck at `tenant_id = 0`
File: `api/src/routes/platform-control.js:510-539`.
- The claim is released only when `createTenant` throws.
- If the process restarts between the claim and the release, or if `lead.update({ tenant_id: result.tenant.id })` at line 539 fails after the tenant is created, the lead keeps `tenant_id: 0`.
- After that, every start-trial and delete returns "A trial is already being started" forever, with no way to recover in the UI. In the second case a real tenant exists with no lead link.

Fix:
- Wrap the line 539 link in a try block that logs the new tenant id.
- Treat a claim older than about 10 minutes as stale, using a `claimed_at` value or `updated_at`.

### L2. Convert is not guarded against two concurrent calls
File: `api/src/routes/platform-control.js:700-703, 775-782`.
- Two clicks, or two staff members, both read `account_type: trial` and both write.
- The second write wins, and `moveStage` logs "won" twice because it compares the in-memory stage.

Fix: inside the transaction, run `tenant_subscriptions.update(patch, { where: { tenant_id, account_type: "trial" } })` and return 409 when it affects 0 rows.

### L3. Demo removal checks references outside its transaction
File: `api/src/services/demo-data.js:507-514`.
- A booking created on a demo cab between the reference check and the delete becomes an orphan.

Fix: run `demoReferences` inside the same transaction, or re-check inside it before deleting.

### L4. `GET /tenants/:id/site-keys` returns 409 in production when `PUBLIC_API_URL` is unset
File: `api/src/routes/platform-control.js:912-916`.
- Staff then cannot even list existing keys to switch one off, although PATCH works without the variable (line 945).

Fix: list the keys with an empty `embed` and a `warning` field. Keep the 409 only on create.

### L5. Status-lookup failures log on every request, and cache expiry causes a query burst
File: `api/src/routes/admin.js:91-100, 232-238`.
- During a database incident, every tenant request logs `[auth] tenant status check failed`.
- When a tenant's cache entry expires, all of that tenant's concurrent requests query at once.
- Fail-open behaviour is correct.

Fix: on error, keep the last known status for another TTL, and log at most once a minute. Optionally share one in-flight promise per tenant.

### L6. Growth beyond the quote is billed at one flat rate, not on the slabs
Files: `pricebook.js:238-256`, `platform-control.js:737`.
- `price_per_cab` is the next-unit slab price, applied to every extra cab.
- Example: quoted at 25, the customer grows to 60. The bill is 2,934 + 35 x 129 = ₹7,449; the price book says ₹7,149 for 60 cabs.
- The rate is disclosed in the confirm text (`Customer.jsx:242`), so this is a known limit, not a hidden one.
- For yearly quotes billed monthly, growth is charged at the monthly slab price without the 2 free months.

Fix: none required for merge. Document it in `docs-content.js`, and re-quote when a customer crosses a slab boundary.

### L7. Suspension is enforced only on the admin console token (PLAUSIBLE)
- The status check runs only in `routes/admin.js`. Not verified: whether driver-app, rider and client-portal tokens for a suspended tenant keep working.

Fix: put the same `tenantStatus` check behind those token middlewares, or confirm and document that they are out of scope.

## Deploy gate (PLAUSIBLE; cannot be confirmed without production data)

Each of these can change tenant 1 behaviour at deploy time. All should be checked before deploy, extending REVIEW-1 LOW 12.

1. **ZeniaChat address.** Tenant 1's `whatsapp` row `config.base_url` must normalise to `http://65.2.146.64`, `https://zeniaone.com` or `ZENIACHAT_URL`. If it points at any other address (for example a new domain for the ZeniaChat box), Pulpit WhatsApp and the carousel are blocked (`secretbox.js:107-115`). Fix: set `ZENIACHAT_URL` to that address.
2. **Subscription status.** `SELECT tenant_id, status FROM tenant_subscriptions WHERE status IN ('suspended','cancelled')`. Before this build that status had no effect. After deploy, those tenants' staff are refused on their next request. Tenant 1 must not be in the list.
3. **Other env-key tenants.** `SELECT tenant_id, channel, driver, secret_env, mode FROM notif_providers WHERE secret_env IS NOT NULL`. Every tenant other than 1 in that list stops sending (intended by C1) and must be told to paste its own key. Any tenant 1 row naming `SMTP_PASS`, `INTERAKT_API_KEY` or any name other than the three allowed ones also stops sending.

## Other observations (pre-existing, outside this pass)
- `deploy/deploy.sh:99-100` writes a literal 2Factor API key into `.env`, so the key sits in the repository. Rotate it and source it from the server's secret store.
- `drivers/smtp.js` `check()` opens a TCP or TLS connection to any tenant-supplied host and port. Consider an allowlist or blocking private address ranges.

VERDICT: BLOCK
