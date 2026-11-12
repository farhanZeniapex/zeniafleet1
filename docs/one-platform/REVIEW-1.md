# One Platform: Review 1 of the code fixes (lanes G1, G2, B, N and the lead's follow-ups)

Reviewed 13 Oct 2026. Read only: `diff -u` of every backed-up file against the current tree, full reads of the new files (`website-tenant.js`, `tenant-links.js`, `require-tenant.js`, `migrate-tenant-brand.js`) and the lead's later edits (`corporate.js` portal and invoice links and `slip_display`, `duty.js` `slipBrand()`, the abandoned-quote rule in `test-control-center-notify.js`). Checks run: `node --check` on all 41 changed API files (all pass), read-only queries on the local DB, a read-only `publicBranding` and `tenant-links` evaluation for tenants 1, 2, 5 and no tenant, an in-memory dry run of every `make-nocolour.py` edit and assertion, and a decode test of Pulpit's letterhead logo. No source file was edited, no server was started or touched.

Scope: 86 files with backups, plus the 4 new files and the 3 lead-only changes.

## What was checked and is fine

- **The new 400 (`requireTenant` / `needTenant`) never reaches a tenant user.** `admin.js:283-286`: a non-platform token sets `req.tenantId = req.admin.tid` and answers 403 when it is empty, so every tenant-1 console user arrives with `tenantId = 1`. Only platform staff without `tenant_id` get the 400. corporate, gov, finance, docs (and money and settlement, mounted inside finance) are reachable only through `admin.js` after that middleware. No `|| 1` or `?? 1` tenant fallback remains in `api/src/routes` or `services` apart from `rental.js:1059` (LOW-9).
- **`cancellation.quote` with no tenant** returns no slab and no automatic refund; both callers (`admin.js:1521, 1551`) pass `req.tenantId ?? booking.tenant_id`, so tenant 1 is unchanged.
- **Carousel for the website tenant:** `loadConfig(1)` returns `DEFAULT_CONFIG` when no row exists (Box A) and the row with `DEFAULT_CONFIG` fill-ins when one does (Box B), exactly as before. `website.js` passes `visitor.tenant_id || WEBSITE_TENANT_ID`. The new `no_template` skip cannot trigger for tenant 1.
- **`renderPremium` gating:** it has one call site (`notify/index.js:439`) and it passes `row.tenant_id`. There is no other premium send path.
- **`supportContact`:** tenant 1 keeps `tenants.support_*`. The only lost input is the env `SUPPORT_PHONE` / `SUPPORT_EMAIL` fallback, and neither box sets those (DATA-INVENTORY section 1).
- **Scheduler `websiteUrl` gate:** tenant 1 gets `extra.links.website` (set by the migration to `https://www.pulpitcabs.com`), else the same literal. The link text is unchanged.
- **Letterhead layout:** `d.image()` returns a box or null, and `admin/public/brand/pulpit.png` decodes, so the 118pt offset is unchanged for Pulpit. `logo({slug})` returns the same bytes as `logo("pulpit")`.
- **`/health`:** nothing in `deploy/`, `e2e/` or the API code compares the `service` string. `api-smoke.mjs:166-169` checks only `ok` and `doc_storage`. See LOW-7 for the docs and external monitors.
- **Login for tenant 1:** with the migrated values, `publicBranding(1)` gives logo `/brand/pulpit.png`, alt `Pulpit`, hub `PULPIT` at 15px, the same mailto subjects (`Pulpit%20admin%20password%20reset`), the footer `... Pulpit Admin v2.0 ·Privacy Policy|Terms|Support` with the same targets, the title `Pulpit Admin Console`, and every login.css colour reproduced exactly by `themeStyle()` (buttons, rings, panel shadow, canvas gradient). An unknown host gets ZeniaFleets with no Pulpit email, logo or link.
- **No flash of the wrong brand:** both the console and the portal render an empty skeleton until `/branding` answers. A failed fetch falls back to ZeniaFleets, never to Pulpit.
- **`?brand_host=`** sits behind `import.meta.env.DEV`. Vite replaces that with `false` in `vite build`, and neither vite config overrides `define` or `mode`.
- **`/branding` and `/client/v1/branding` return only public fields:** names, logo, colours, tagline, support email and phone (already public before), links, and `tenant_id`. `tenantByHost` runs only on these public branding routes and in `settings.js` PUT domains, never per authenticated request.
- **Zoho gate:** it lives inside `pushInvoice`, so every push path is covered. Status, sync and refresh refuse other companies. The import refuses the snapshot for a non-website tenant.
- **Riders:** `router.use(websiteTenantOnly)` covers every `/admin/v1/riders` route, and the nav and page are hidden as well.
- **Migration `migrate-tenant-brand.js`:** it requires `./env` first, refuses unless tenant `WEBSITE_TENANT_ID` has slug `pulpit`, fills only empty fields (key by key inside `extra.brand` and `extra.links`, and leaves `extra.theme` alone), skips any host that `tenantByHost` gives to another tenant, and a second run changes nothing. On Box B (no row) `findOrCreate` makes a row whose defaults (`#F94F10`, `powered_by 1`, `maps_mode shared`) produce the same `themeOf`, `mapsKey` and `powered_by` answers as no row. The table and the `extra` column exist on both boxes.
- **No-colour build:** the stored `files/` copies carry the lane B edits (`index.html` title, `SettingsWhiteLabel` placeholder, the `EnterpriseCore` S16 change). The remaining differences from `admin/` are colour only. All 5 reverse edits still find their text, and none of the final assertions trip (no `ledger.css`, no `THEME_PRESETS`, no `applyTheme`, no `zf_theme`).
- **Await hygiene:** every new async helper (`slipUrl`, `slipBaseUrl`, `consoleUrl`, `clientPortalUrl`, `websiteUrl`, `opsName`, `withLogo`, `operatorOf`, `portalLink`, `portalBrand`, `supportContact`, `slipBrand`) is awaited at every call site. None of them throws. No floating promise was added.
- **Hot paths:** GET `/corporate/trips` adds 1 query per request (not per row). `deliver()` adds none. `emit()` adds 1 per event, and only for non-website tenants.
- **Dashes:** the only added lines with an em dash are three existing Pulpit strings carried over byte for byte (`rider.js:581` footer, `core.js:648` `pay_day`, the `rider.welcome` subject). The new files contain none.

## CRITICAL

None found.

## HIGH

**[HIGH] `api/src/routes/core.js:737`: the customer welcome now hands the customer the staff console address**
- Failure: Pulpit staff add a customer in Enterprise Core. The `core.customer_created` event (role `customer`, WhatsApp and email, live for tenant 1; the bodies at `templates-default.js:850-870` end with `{{portal_link}}`) now sends `https://admin.pulpitcabs.com`, Pulpit's staff sign-in. Before, the link was empty. A customer cannot sign in there.
- On Box A, where Pulpit's console users actually work (DATA-INVENTORY: logins on fleets.zeniafleets.com, last on 2026-10-12), that host is also a different server and database (see MEDIUM-1).
- This is a change to the content of a live tenant-1 customer message. It also breaks the rule the lead wrote in `tenant-links.js:66-69` ("Clients never get the staff console link"), which `corporate.js:230` follows but `core.js:737` does not.
- The vendor welcome (`core.js:648`, `rental-vendor.js:123`) has the same shape. No default vendor template uses `portal_link` today, so it bites only if a tenant template does.
- Smallest fix: at `core.js:737`, send `await clientPortalUrl(req.tenantId)` for corporate and government customers and keep `""` for retail, as before. At `core.js:648` and `rental-vendor.js:123`, keep `""` until a vendor portal exists. Then correct the "Known visible changes" line in DEPLOY-CHECKLIST.md.

## MEDIUM

**[MEDIUM-1] `api/src/migrate-tenant-brand.js:24-25, 75-84` with `api/src/services/tenant-links.js:52-55`: on Box A, tenant 1's console links point at Box B**
- The migration writes the same `primary_domain = admin.pulpitcabs.com` (plus `api.pulpitcabs.com`) on both boxes. On Box A `consoleUrl(1)` then answers `https://admin.pulpitcabs.com`, which is Box B with database `fleet_ops`.
- Failure: the `core.plan_expiring` renew link (`scheduler.js:452`) and every other console link from Box A send Pulpit's staff to a box that lacks Box A's corporate, gov and rider data (DATA-INVENTORY section 3). Before, these links were empty.
- Smallest fix: a deploy data step on Box A that sets tenant 1's `extra.links.console = "https://fleets.zeniafleets.com"` (`consoleUrl` reads it first). Or give the migration its host list from the box's env, so it claims only hosts that the box serves.

**[MEDIUM-2] `docs/one-platform/DEPLOY-CHECKLIST.md:7-10`: the template rename runs after the migrate chain, so the duplicate it is meant to prevent is created anyway**
- `seedNotifyDefaults` (`tenant-onboard.js:58-64`) keys on `event_key|channel|name`, and `migrate-notify.js` is early in the chain. Step 1 seeds a new active "Welcome to the rider portal" `rider.welcome` email row for tenants 1, 2 and 5. Step 2 then renames the old row to the same name.
- Failure: each tenant ends up with two active rows. `pickTemplate` (`notify/index.js:85-89`) takes the first match of an unordered `findAll` (`:169-171`). If tenant 1's row was edited (Box A has template edits from 2026-09-17), the rider welcome may switch to the default body.
- Smallest fix: put the rename before the migrate chain in the checklist, and add a post-step check that each tenant has exactly one active `rider.welcome` email row.

**[MEDIUM-3] Visible changes for Pulpit users that "Known visible changes" does not list**
- (a) `portal/src/App.jsx:164-168`: client.zeniafleets.com resolves to no tenant, so Pulpit's corporate clients now see the ZeniaFleets mark and the tab title "Corporate Portal" on step 1, where they used to see Pulpit's logo. This is CODE-MASHUP decision P2, still open.
- (b) `admin/src/pages/Login.jsx:346-376`: fleets.zeniafleets.com, where Pulpit staff sign in today on Box A, now shows ZeniaFleets, and "Forgot Password" becomes "Contact your administrator". This is the intended L1 fix, but it is a change for Pulpit's own staff.
- (c) `admin/src/pages/core/EnterpriseCore.jsx:829-912`: the Enterprise Core masters (vehicles, drivers, fleets, vendors, customers, quick-add) now default to Gandhinagar. The checklist mentions only the government forms.
- Failure: the owner signs off a list that does not match what Pulpit's clients and staff will see.
- Smallest fix: add (a), (b) and (c) to DEPLOY-CHECKLIST.md "Known visible changes" and get the go. For (a), alternatively bind a Pulpit client host in tenant 1's `domains`.

**[MEDIUM-4] PLAUSIBLE: `api/src/services/letterhead.js:91-101` and its callers: an uploaded logo would change Pulpit's PDFs, and only some of them**
- `withLogo` is applied to the console invoice PDFs (`corporate.js:2236, 2592`) and the rider invoice (`rider.js:542`). It is not applied to the client portal's copy of the same invoice (`client.js:306`), nor to the trip confirmation and duty slip PDFs (`corporate.js:2148, 2256`, `client.js:257`). `duty.js` `slipBrand` also swaps the slip header logo.
- Whether this bites depends on tenant 1's `tenant_settings.logo_path`. It is null locally. On Box A it is unknown: the row there was created from Settings on 2026-10-09, and DATA-INVENTORY did not record `logo_path`.
- Failure if it is set: Pulpit's console invoice shows the uploaded logo, while the same invoice from the client portal and that trip's confirmation and duty slip show pulpit.png. The trip-docs header comment exists precisely to prevent that.
- Smallest fix: run `SELECT tenant_id, logo_path FROM tenant_settings WHERE tenant_id=1` on both boxes before deploy. If it is set, either clear it, or apply `withLogo` at `client.js:306` and to the `tripDocs` tenant at the three trip-docs call sites so every document agrees.

## LOW

**[LOW-1] `api/src/routes/rider.js:39-44`, `api/src/services/rider-notify.js:28-33`: these read the flat keys `extra.brand_name` and `extra.rider_portal_url`, but the migration writes `extra.brand.brand_name`**
- Today this keeps Pulpit's rider invoice footer ("...from the Pulpit Rider Portal...") byte-identical, but R7 is inert.
- Failure: a later "consistency fix" that reads `extra.brand.brand_name` silently changes Pulpit's footer to "Pulpit Cabs Rider Portal".
- Fix: add a comment at both readers stating the flat key on purpose, or a dedicated `extra.brand.rider_portal_label` key.

**[LOW-2] `api/src/routes/duty.js:36-58`: `slipBrand` is declared inside `loadTrip`, after `return trip;`, with its comment glued to the return**
- It is valid only because function declarations are hoisted, and it reads like a botched edit. It also runs a `tenant_settings` query and a synchronous logo file read on every duty route, including the odometer and photo POSTs that never use it.
- Fix: move `slipBrand` to module scope and call it only in the GET serializer.

**[LOW-3] `admin/src/pages/Visitors.jsx:78-79, 263, 673`: the brand stays `""` until `/branding` answers, and stays `""` if the call fails**
- Failure: a quick click, or a failed call, sends Pulpit's follow-up as "this is us about your ... enquiry" or "thanks for calling." instead of naming Pulpit Cabs.
- Fix: disable the two WhatsApp buttons until `branded` has loaded, or fall back to the tenant name from `/me`.

**[LOW-4] PLAUSIBLE: `admin/src/workspaces.js:19-21`: `websiteTenantUser()` reads `tenant_id` from the localStorage user**
- A session stored by an older build that did not save `tenant_id` (possible for Box B's 2026-09-16 bundle) hides Riders from Pulpit staff until they sign in again, for up to 12 h.
- Fix: fall back to the JWT `tid` claim or to `/me` `tenant.id`.

**[LOW-5] `marketplace/index.html:435`: `boot()` fetches `/branding?host=`, a path that no deploy nginx block proxies**
- Only `/admin/v1`, `/client/v1`, `/website`, `/duty`, `/health`, `/rider/v1` and `/salesiq` are proxied. On a served host the call returns the SPA HTML, `r.json()` fails, and the store refuses unless `RENTAL_TENANT` or `?tenant=` is set. That is safe, but host binding can never work.
- Fix: call `/admin/v1/branding?host=` (already public and proxied).

**[LOW-6] `api/src/routes/corporate.js:525`: platform staff listing trips with no tenant get one slip base for every row**
- `slipBaseUrl(null)` returns fleets.zeniafleets.com, even for Pulpit's trips. This affects platform staff only.
- Fix: resolve the base per distinct `tenant_id` in `rows` (one query per tenant).

**[LOW-7] `/health` service name: nothing in the repo depends on it, but external uptime monitors are still unchecked (CODE-MASHUP Batch 0)**
- CONNECTIONS.md:30, 37 still shows `pulpit-fleet-ops-api`.
- Fix: confirm the monitors before restart and update the doc.

**[LOW-8] `admin/index.html:14`: the static title is now "Console", and routes that never set a title keep it**
- Drivers opening the public duty slip (`/d/:code`) see "Console" in the tab, as do visitors to `/zenia`.
- Fix: set `document.title` in `DutySlip.jsx` from `brand.name`.

**[LOW-9] `api/src/routes/rental.js:1059`: `rTenantSlug` still falls back to tenant 1 (`Number(tenantId) || 1`); this file is in no lane**
- Failure: a platform-staff rental upload with no tenant writes the file into Pulpit's folder before the `documents` insert fails, leaving an orphan file.
- Fix: the same guard as `docs.js:31-34`.

**[LOW-10] `api/src/routes/settings.js:136`: `RESERVED_HOST` covers only the zeniafleets and zeniapex domains**
- Any tenant admin can bind an unclaimed `*.pulpitcabs.com` host, and a host now chooses the sign-in brand. After the migration every host the boxes serve is claimed, so nothing is open today.
- Fix (hardening): refuse the website tenant's domain suffix for other tenants.

**[LOW-11] PLAUSIBLE: `api/src/routes/finance.js:625-631`: the bank import now defaults to `tenants.bank_account_no`, then to `016505006005`**
- The console never sends `account_no` (`FinanceBanking.jsx:36`), so Pulpit is unchanged only if that column holds `016505006005` on both boxes. `migrate-invoice-identity.js` seeds that value, but an edited row would split Pulpit's statement dedup across two account numbers.
- Fix: run `SELECT bank_account_no FROM tenants WHERE id=1` on both boxes before deploy.

**[LOW-12] `api/src/index.js:50-66`, `api/src/routes/client.js:56-63`: the public, uncached branding routes cost 4 to 5 queries plus a synchronous logo read per call**
- This is fine at today's traffic.
- Fix (optional): a 60 s in-process cache keyed by host and tenant.

**[LOW-13] Test gaps**
- No test asserts that the website tenant with no settings row still gets `https://www.pulpitcabs.com` resume links, or that `publicBranding(1)` after the migration returns today's login values.
- The abandoned-quote test uses tenant 999965, which is not `WEBSITE_TENANT_ID`, so the website fallback branch is never exercised.
- Fix: add both assertions to `test-control-center-notify.js`.

## What the lead should do before shipping

1. Fix HIGH (`core.js:737`; drop the console link from the vendor welcomes).
2. DEPLOY-CHECKLIST.md: move the `rider.welcome` rename ahead of the migrate chain (MEDIUM-2). Add the Box A `extra.links.console` data step (MEDIUM-1). Add the pre-deploy SQL checks for `logo_path` (MEDIUM-4) and `bank_account_no` (LOW-11). List the visible changes in MEDIUM-3 and get the owner's go on them.

> Review Summary: examined 93 files (86 with backups, 4 new, 3 lead-only changes), found 0 CRITICAL, 1 HIGH, 4 MEDIUM, 13 LOW findings. Top priority: the customer welcome now sends tenant 1's customers the staff console address. Merge recommendation: **BLOCK** until the HIGH fix and the MEDIUM-1 and MEDIUM-2 checklist changes are in; the rest can follow.

VERDICT: BLOCK

## Fixed after review 1 (13 Oct 2026)
- HIGH: welcome messages never carry the staff console. `core.customer_created` sends the client portal link (clientPortalUrl) to corporate and government customers and an empty link to retail; `core.vendor_onboarded` (core.js and rental-vendor.js) sends an empty link, as before.
- MEDIUM 1: accepted. Console links for tenant 1 point at https://admin.pulpitcabs.com, Pulpit's real console and the merge target; noted in DEPLOY-CHECKLIST.md.
- MEDIUM 2 and 3: DEPLOY-CHECKLIST.md rewritten. The template rename comes before the migrate chain, and all visible changes for Pulpit are listed.
- MEDIUM 4: checked read-only on both servers. Tenant 1 has no uploaded logo, and tenants.bank_account_no equals the old default, so PDFs and the bank import are unchanged.
- LOW 2: `slipBrand` is now a top-level function in duty.js (a botched splice had nested it inside loadTrip).
- LOW 5: the storefront calls `/admin/v1/branding?host=`, which nginx proxies.
- LOW 9: `rental.js` rTenantSlug no longer falls back to tenant 1.
- Not changed, noted: LOW 1, 3, 4, 6, 7 (monitor note added to the checklist), 8, 10, 11 (confirmed equal), 12, 13.
- Re-run on the final code: Pulpit quotes for 6 trips identical; test-control-center 311, test-control-center-notify 270, guard 601, auth-resolver 24, all 18 rental test files, e2e api-smoke 75/75, ui-walk 34/38 (the same 4 stored-data dash items as before).
