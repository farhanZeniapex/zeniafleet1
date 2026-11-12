# One Platform: Code mashup audit (Pulpit specifics inside the shared ZeniaFleets code)

1. 115 findings in 11 areas (section 3.1 to 3.11), plus 11 integration rows in 3.12 that cross-reference them and are not counted again.
2. A, correct Pulpit data but hard-coded (should come from tenant 1 settings): 13. Mostly the Pulpit-only rider portal, logo files picked by slug, SalesIQ and website tenant constants.
3. B, platform shows or favours Pulpit so other tenants see or hit it: 55. Login, client portal, customer e-mail design, slip links, logbook print, rider list, Zoho, `req.tenantId || 1`.
4. C, fine as is: 35. Platform identity (ZeniaFleets, ZeniaPex, ZeniaOne, zeniafleets hosts, S3), comments, tenant-1-scoped data migrations, dev seeds, ops scripts.
5. D, risky (can break Pulpit's live fares, website quotes, carousel or OTP): 12. Left alone, or moved only in a planned window with test sends on tenant 1.
6. Exploitable now: Pulpit's rider list (phones, e-mails, spend) opens for any tenant holding fleet.bookings, and tenants 2 and 5 hold fleet_ops (T1). Built into every tenant's path, biting as soon as a tenant goes live on the module or channel: slip.pulpitcabs.com duty-slip links (U1), Pulpit Cabs e-mail design, phone and support address (N1 to N3), Pulpit's address and phones on the gov logbook print (D1).
7. Latent but critical: Zoho Books push and sync have no tenant gate (T2, T3); they write into Pulpit's Zoho org the day ZOHO_* is set. Platform staff calls without ?tenant_id write into tenant 1 (T9).
8. Every proposed B fix keeps Pulpit identical on its own domains: tenant 1 either passes the new guard, or gets today's exact values back from tenant_settings through host-based branding.
9. Already in place: GET /branding resolves the tenant by host (api/src/index.js:67) and tenant_settings holds logo, product_name, support email and phone, colours and domains. Needed: a few new keys inside tenant_settings.extra (no migration), listed in section 2.
10. Snapshot 2026-10-13 ~01:30 IST, read only. admin.js, notify.js, core.js, platform-control.js and index.js were being edited by another agent while this was written, so their line numbers can drift by a few lines.

---

## 0. Scope and method

- Repo: `pulpit-fleet-ops` (not git). Read: `api/src`, `admin/src`, `portal/src`, `rider/src`, `user-app/src`, `vendor-web`, `marketplace`, `mobile/*/lib`, `deploy/`, `api/.env*.example`, `api/package.json`. Skipped: node_modules, dist, `test-*`, `_test-*`, `_reference/`, `api/qa-reports`, `api/uploads`.
- Searches: Pulpit, pulpitcabs, Pulpit Mobility, ZeniaPex, ZeniaOne, zeniafleets hosts, 65.2.146.64, phone numbers, WhatsApp ids, e-mail addresses, GSTIN/PAN/IFSC/account numbers, Zoho org id, Razorpay, S3, `WEBSITE_TENANT_ID`, `tenant_id: 1`, `|| 1`, `?? 1`, `=== 1`, `fareOwnerOnly`, every `process.env.*` read, model `defaultValue: 1`.
- Live facts used for classification come from the sibling read-only reports in this folder: `DATA-INVENTORY.md` (two production DBs, env var NAMES, notif_providers rows) and `CONNECTIONS.md` (hosts). Nothing was run against a server for this report.
- Two boxes run this code today: Box A (fleets.zeniafleets.com, client.zeniafleets.com, rider.pulpitcabs.com, DB `zenia_fleets`) and Box B (admin.pulpitcabs.com, api.pulpitcabs.com, DB `fleet_ops`). Tenants on both: 1 Pulpit Mobility, 2 Skyline Cabs (Demo), 5 Suvi (trial). Tenants 2 and 5 hold the fleet_ops workspace.
- 1206002589271404 (Pulpit 501 Meta id) does not appear in code; it lives in tenant 1's notif_providers row on Box B, which is the right place. 8052080501 appears in code only in the email brand file (N1) and comments.

Classes: **A** correct Pulpit data, hard-coded (should come from tenant 1 settings). **B** platform identity or platform behaviour showing or favouring Pulpit (other tenants see or hit it). **C** fine as is. **D** risky: changing it can break Pulpit's live fares, website quotes, carousel, OTP or messaging.

---

## 1. What already exists (no schema change)

| Store | Fields that can carry tenant identity today |
|---|---|
| `tenant_settings` (api/src/models/tenant_settings.js) | product_name, logo_path, primary_color, accent_color, login_tagline, powered_by, support_email, support_phone, maps_mode, maps_key_enc, primary_domain, domains (JSON), extra (JSON, already holds `theme`) |
| `tenants` (api/src/models/tenants.js) | name, slug, legal_name, address_line1/2, city, state, state_code, pincode, gstin, pan, billing_phone, billing_email, support_phone, support_email, bank_name, bank_account_name, bank_account_no, bank_branch, bank_ifsc, invoice_* |
| `notif_providers` | per tenant and channel: driver, mode, config (base_url, host, port, phone_number_id), from_identity, sealed secret, secret_env |
| `notif_carousels` | per tenant carousel: template, sender, cards, images |
| `GET /branding` (api/src/index.js:67-74) | resolves `?tenant_id`, else `tenantByHost(?host or Host header)` (services/tenant-config.js:83), returns `publicBranding` (tenant-config.js:56): product_name, logo, colours, theme, tagline, powered_by, support_email, support_phone. Unknown host returns ZeniaFleets defaults. |
| Env `WEBSITE_TENANT_ID` | exists, default 1, but read in only two places (services/access.js:35, models/partner_onboarding.js:13) |

Today (DATA-INVENTORY section 2): the only tenant_settings row is tenant 1 on Box A, with product_name empty, primary_domain NULL, domains NULL, support_email set, extra NULL. Box B has no rows. So host branding for admin.pulpitcabs.com needs a data step first.

## 2. Proposed new keys (inside `tenant_settings.extra`, no migration)

| Key | Used by | Tenant 1 value (keeps Pulpit identical) | Default for other tenants |
|---|---|---|---|
| `brand_name` | customer copy, emails, WhatsApp text, portal | Pulpit Cabs | tenants.name |
| `short_name` | login hero hub text | PULPIT | ZENIAFLEETS |
| `console_label` | login footer, login tab title | Pulpit Admin v2.0 (and title "Pulpit Admin Console") | ZeniaFleets Console |
| `login_theme` {primary, accent} | login page CSS only | #21A5A0 / #E05A49 | ZeniaFleets orange |
| `links` {website, privacy, terms} | login, emails, drip | website https://www.pulpitcabs.com; privacy and terms https://pulpitcabs.com (that is what the login opens today; the email footer uses /privacy and /terms) | ZeniaFleets legal pages (URLs to decide) |
| `slip_base_url` | driver duty-slip links | https://slip.pulpitcabs.com | https://primary_domain, else PUBLIC_CONSOLE_URL |
| `rider_portal_url` | rider journey emails | https://rider.pulpitcabs.com | none (no rider portal) |
| `email` {logo_url, vehicle_images} | premium emails | https://rider.pulpitcabs.com/email/logo.png and the four vehicle PNGs | none (plain body) |
| `logbook_phone` (optional) | gov logbook print | 9099881885, 7984961353 | tenants.billing_phone |

Plus existing fields for tenant 1: `primary_domain = admin.pulpitcabs.com`, `domains = [api.pulpitcabs.com, rider.pulpitcabs.com]`, `logo_path` = upload of admin/public/brand/pulpit.png, `support_email = yogesh@pulpitmobility.com`. Extend `publicBranding` to also return brand_name, short_name, console_label, login_theme and links (all public, no secrets). The SPA should call `/branding?host=${location.hostname}` so a proxy that rewrites Host cannot change the answer.

---

## 3. Findings by area

### 3.1 Admin console: sign-in page and shell

| # | File:line | What it is | Class | Proposed fix |
|---|---|---|---|---|
| L1 | admin/src/pages/Login.jsx:253 | Pulpit logo `/brand/pulpit.png` (alt "Pulpit") on the console sign-in for every host, including fleets.zeniafleets.com | B | On mount call `/branding?host=`; show `branding.logo`, else `/brand/zeniafleets.svg`; alt = product name. Pulpit: tenant_settings.logo_path (existing) + primary_domain admin.pulpitcabs.com (existing) |
| L2 | admin/src/pages/Login.jsx:57, 84 | Hero aria-label "The Pulpit ecosystem" and hub text "PULPIT / ONE PLATFORM" | B | Read `short_name` (new, extra); default ZENIAFLEETS |
| L3 | admin/src/pages/Login.jsx:322-323 | "Forgot Password" and "Need Help?" open mailto yogesh@pulpitmobility.com with "Pulpit admin" subjects | B | `branding.support_email` (existing tenant_settings.support_email, else tenants.support_email); when null use a platform support address (new env PLATFORM_SUPPORT_EMAIL) or hide the links |
| L4 | admin/src/pages/Login.jsx:346 | "Pulpit Admin v2.0" in the legal footer | B | `console_label` (new, extra). Not product_name: product_name also drives the console tab title (App.jsx:641) and the ETMS apps |
| L5 | admin/src/pages/Login.jsx:346 | "Powered by ZeniaPex India Pvt Ltd" | C | Platform company; keep |
| L6 | admin/src/pages/Login.jsx:347-349 | Privacy and Terms link to https://pulpitcabs.com, Support mailto yogesh@pulpitmobility.com | B | `links.privacy`, `links.terms` (new, extra) and support_email (existing) |
| L7 | admin/src/pages/Login.jsx:254 | Tagline "Fleet & Ride Management Platform" | C | Generic; may use login_tagline (existing) when set |
| L8 | admin/src/pages/login.css:1-2 and the rules below | Login palette hard-coded to Pulpit teal #21a5a0 and coral #e05a49 | B | Two CSS variables fed from `login_theme` (new, extra). Do not reuse the console theme: Pulpit's console colours are held and must not move |
| L9 | admin/index.html:7, 12 | Favicon zeniafleets.svg, title "ZeniaFleets Console" | C | Correct default. After the one-build merge, admin.pulpitcabs.com (today "Pulpit Admin Console" on Box B) would show this title, so Login should set document.title from `console_label` |
| L10 | admin/src/App.jsx:292-310 | TenantBrand falls back to `/brand/<slug>.png`, a Pulpit file shipped inside the shared bundle (admin/public/brand/pulpit*.png) | A | Upload the logo to tenant_settings.logo_path (existing; App already prefers branding.logo). Keep the slug fallback until verified |
| L11 | admin/src/App.jsx:298, 641, 714-718 | "ZeniaFleets" fallbacks and sidebar "Powered by ZeniaPex" (honours powered_by) | C | Correct platform identity |
| L12 | admin/src/pages/SettingsWhiteLabel.jsx:64; deploy/nocolour/files/src/pages/SettingsWhiteLabel.jsx:60 | Placeholder "e.g. Pulpit Commute" shown to every tenant | B | "e.g. Acme Commute" |
| L13 | api/src/models/tenant_settings.js:4, 17, 29 | Comments naming Pulpit as the example operator | C | Comments only |

### 3.2 Admin console: screens, copy, exports

| # | File:line | What it is | Class | Proposed fix |
|---|---|---|---|---|
| S1 | admin/src/pages/Visitors.jsx:259 | wa.me follow-up text "this is Pulpit Cabs about your enquiry" | B | ShellContext (App.jsx:105) tenant; `brand_name` (new) so Pulpit's text stays word for word; fallback tenants.name |
| S2 | admin/src/pages/Visitors.jsx:669 | Phone-enquiry WhatsApp text "thanks for calling Pulpit Cabs" | B | Same as S1 |
| S3 | admin/src/pages/Visitors.jsx:728 | "same rate cards as pulpitcabs.com" | B | "same rate cards as your website" |
| S4 | admin/src/pages/Riders.jsx:56 | "pulpitcabs.com portal members" | B | Show the page only to the website tenant (see T1); text "Rider portal members" |
| S5 | admin/src/pages/corporate/CorporateStateRates.jsx:30; admin/src/workspaces.js:302 | "Pulpit's own list rates" | B | "Your own list rates" |
| S6 | admin/src/pages/DutySlip.jsx:390, 654 | Public driver slip: "starts the trip in the Pulpit office", "Synced to Pulpit office", for every tenant's drivers | B | Use `brand.name`, already returned by api/src/routes/duty.js:90-91 |
| S7 | admin/src/pages/gov/GovLogbook.jsx:470 | Printed logbook shows "PULPIT" as the logo block | B | Tenant logo or `data.company.name` |
| S8 | admin/src/pages/corporate/CorporateBookings.jsx:188, 209 | Export/print title "· Pulpit Mobility", sub-header "Pulpit Mobility Pvt Ltd" | B | `ctx.tenant.legal_name` or name |
| S9 | admin/src/pages/corporate/CorporateBookings.jsx:206 | "Generated ... · ZeniaFleets" | C | Platform stamp |
| S10 | admin/src/pages/corporate/CorporateBookings.jsx:602; admin/src/pages/corporate/tripActions.jsx:471 | Slip link shown as `slip.pulpitcabs.com/d/<code>` | B | Show `slip_display` from the API after U1 |
| S11 | admin/src/pages/ZohoInvoices.jsx:296-297 | Zoho invoice viewer header "PULPIT MOBILITY / Gujarat, India" | B | Tenant legal_name and state; screen only meaningful for the Zoho tenant (T3) |
| S12 | admin/src/pages/core/Notifications.jsx:1193 | Placeholder "pulpit_cab_carousel_v2" | B | Generic placeholder |
| S13 | api/src/services/notify/drivers/twofactor.js:50 | Provider form label "Sender ID (DLT header, e.g. PULPIT)" for every tenant | B | "e.g. ABCDEF" |
| S14 | admin/src/pages/control/docs-content.js:215 | Staff guide "e.g. PULPIT" | C | Staff-only host; align with S13 when convenient |
| S15 | api/src/routes/core.js:1083, 1095, 1179 | Enterprise Core preview tables show Pulpit's real client "Patel Infrastructure", "INV-PIL-...", UPI "pulpit@icici" to every tenant | B | Neutral sample rows |
| S16 | api/src/routes/core.js:398; admin/src/pages/core/EnterpriseCore.jsx:25, 697, 809-812, 873-887, 914; admin/src/pages/gov/GovVehicles.jsx:110; admin/src/pages/gov/GovDrivers.jsx:101 | New driver, vehicle, vendor and fleet forms default to Ahmedabad / Gujarat (Pulpit's base) | B | Default from tenants.city and tenants.state (existing); blank when unset |
| S17 | api/src/routes/corporate.js:2708 | GSTIN error message uses Pulpit's own GSTIN as the example | B | Dummy example |
| S18 | api/src/routes/admin.js:81, 85, 623; api/src/routes/core.js:1419-1449 | "ZeniaFleets support", "request sent to ZeniaFleets" | C | Correct platform identity |
| S19 | api/src/routes/platform-control.js:1010 | Control Center health shows "Razorpay live (ZeniaFleets account)" for every tenant; the env Razorpay key only serves tenant 1's website checkout | B | Show payments live only for the website tenant, label it "website checkout (server key)"; others "not set up" |

### 3.3 Client portal (client.zeniafleets.com, every tenant's corporate clients)

| # | File:line | What it is | Class | Proposed fix |
|---|---|---|---|---|
| P1 | portal/index.html:6 | Title "Corporate Portal · Powered by Pulpit Cabs" (live, CONNECTIONS.md) | B | Static "Corporate Portal"; set document.title from the operator after sign-in |
| P2 | portal/src/App.jsx:89 | Step 1 logo `/brand/pulpit.png` | B | `/branding?host=`; client.zeniafleets.com resolves to no tenant, so ZeniaFleets. Decision: Pulpit's clients see Pulpit here today; to keep that, bind a Pulpit client host (e.g. client.pulpitcabs.com) in tenant_settings.domains (existing) |
| P3 | portal/src/App.jsx:96, 114, 1077 | "Powered by Pulpit · Zenia Fleets" and Pulpit logo on both sign-in steps and in the sidebar | B | Add `operator` (publicBranding of user.tenant_id) to /client/v1/auth/identify, /auth/login, /me (api/src/routes/client.js:57, 77, 120); render "Powered by {operator.name} · ZeniaFleets" |
| P4 | portal/src/App.jsx:63 | "ask your transport desk at Pulpit" (tenant unknown at that point) | B | "ask your transport provider" |
| P5 | portal/src/App.jsx:135, 264, 298, 616, 737, 895 | "Pulpit ops desk / team / pipeline / compliance desk" | B | `{operator.name}` |
| P6 | api/src/routes/corporate.js:480 | Ops replies saved with sender "Pulpit Ops (email)" and shown to any tenant's clients | B | `${tenant.name} Ops (...)`; old rows keep their text |
| P7 | api/src/routes/client.js:796 | Support contact name fallback "Pulpit Cabs" | B | "Your transport provider" |
| P8 | api/src/routes/client.js:285 | Invoice fallback tenant name "Zenia Fleets" | C | Platform fallback |
| P9 | rider/src/pages/Auth.jsx:6 | Corporate hand-off default https://client.zeniafleets.com | C | Platform host of the client portal |

### 3.4 Rider portal (Pulpit only, rider.pulpitcabs.com on Box A)

| # | File:line | What it is | Class | Proposed fix |
|---|---|---|---|---|
| R1 | rider/index.html:7-8; rider/src/App.jsx:41-42; rider/src/app.css:1 | Title "Pulpit Cabs · My Account", favicon, header logo | A | Pulpit-only bundle; read /branding by host only when a second tenant gets a rider portal. No change now |
| R2 | rider/src/pages/Auth.jsx:181, 205, 360 | Pulpit wordmark; "agree to Pulpit Cabs' Terms / Privacy" (pulpitcabs.com/terms, /privacy) | A | Same; later from `links` |
| R3 | rider/src/pages/Book.jsx:209, 336, 345; Dashboard.jsx:78, 146; Trips.jsx:113; Invoices.jsx:5, 24, 34 | "Pulpit Cabs fares", "Pulpit credit" | A | `brand_name` later |
| R4 | rider/src/api.js:11 | Fare quotes default to https://customerapi.pulpitcabs.com (legacy engine) | D | Changing it changes the prices riders see. Leave until fleets /website quotes are proven equal |
| R5 | rider/src/api.js:13-14; rider/src/App.jsx:17, 21 | localStorage keys `pulpit_rider_*` | C | Renaming signs every rider out |
| R6 | api/src/routes/rider.js:30; api/src/services/rider-otp.js:10; api/src/services/rider-notify.js:20 | `const TENANT = 1` | A | One shared WEBSITE_TENANT (env WEBSITE_TENANT_ID, default 1). Same value, no behaviour change |
| R7 | api/src/routes/rider.js:523, 561 | Rider invoice PDF fallback "Pulpit Mobility", footer "from the Pulpit Rider Portal" | A | `${brand_name} Rider Portal` from tenant 1 data |
| R8 | api/src/services/rider-notify.js:21; deploy/deploy.sh:106-115 | RIDER_PORTAL_URL env, default https://rider.pulpitcabs.com, forced into the box .env every deploy | A | `rider_portal_url` (new, extra) on tenant 1, env as fallback; drop the sed after the data step |
| R9 | api/src/services/sms-2factor.js:17-18 | Rider mobile OTP: env TWOFACTOR_API_KEY (set on Box A), template default "Pulpit Partner Final" (Pulpit's DLT template) | D | A wrong key or template stops rider OTP SMS. Move only in the credentials batch (I4) |

### 3.5 Notifications: e-mail design, WhatsApp, carousel, scheduler, credentials

| # | File:line | What it is | Class | Proposed fix |
|---|---|---|---|---|
| N1 | api/src/services/premium-email/brand.js:9-38 | Email brand: "Pulpit Cabs", "Pulpit Mobility Private Limited", +91 80520 80501, support@pulpitcabs.com, https://pulpitcabs.com, logo and vehicle photos on rider.pulpitcabs.com, teal/coral. premium-bridge (services/notify/premium-bridge.js:19-49, used at services/notify/index.js:416) renders it for EVERY tenant's customer emails: fleet.enquiry_created, fleet.quote_sent, corp.quotation_sent, fleet.booking_confirmed, fleet.driver_assigned, fleet.pickup_reminder, fleet.invoice_generated, fleet.payment_received, fleet.refund_processed, fleet.booking_cancelled. Tenants 2 and 5 send nothing yet (email in dry_run), so this bites the first tenant that goes live | B | Step 1 (tiny, safe): `renderPremium` returns null unless tenantId is the website tenant, so other tenants get the plain {{tenant_name}} body and Pulpit is unchanged. Step 2: `brandFor(tenant)` from tenants (name, legal_name, support_*) + tenant_settings (logo, colours) + new `brand_name`, `links.website`, `email.*` |
| N2 | api/src/services/premium-email/templates.js:35-288 | 15 subjects and lead lines say "Pulpit Cabs" literally | B | Same path as N1; read the name from the brand object |
| N3 | api/src/services/premium-email/components.js:255, 328-355 | "Secure payment powered by Pulpit Cabs"; support block and footer from brand.js | B | Same as N1 |
| N4 | api/src/services/premium-email/whatsapp.js:38-56 | Pulpit-branded WhatsApp copy | C | Not required by any module (dead code); delete or brand later |
| N5 | api/src/services/notify/index.js:140-142 | tenant_name fallback "Zenia"; support_phone / support_email fall back to server env SUPPORT_PHONE / SUPPORT_EMAIL | B | Latent: neither box sets these today. One env value would sign every tenant's messages. Use tenants.support_* then tenant_settings.support_*; env only for platform tenant 0 |
| N6 | api/src/services/notify/templates-default.js:986 | Default template name "Welcome to Pulpit" seeded for every tenant (rider.welcome) | B | "Welcome to the rider portal"; rename existing rows of tenants 2 and 5 (data) |
| N7 | api/src/services/notify/templates-default.js:972 | Subject "...added to {{tenant_name}} on Zenia" | C | Platform name; may read ZeniaFleets |
| N8 | api/src/services/notify/carousel.js:23-41 | DEFAULT_CONFIG: Pulpit's Meta template pulpit_cab_carousel_v2, images on rider.pulpitcabs.com, Pulpit vehicle_type ids 49/50/51 | D | Box A has 0 notif_carousels rows, so Pulpit's website carousel on A runs on this default. Editing it breaks Pulpit's carousel. Keep it, but return it only for the website tenant; others get a disabled empty config |
| N9 | api/src/services/notify/carousel.js:53, 125, 181 | `tenantId = 1` default parameters | B | Remove the defaults; a missing tenant must not send from Pulpit's WhatsApp |
| N10 | api/src/migrate-carousel.js:27-48; api/src/routes/notify.js:662-676 (called at 708) | Seeds Pulpit's carousel row into every tenant. Live on Box B: tenants 2 and 5 hold a `cab_search` row with Pulpit's template (DATA-INVENTORY section 5) | B | Seed only for the website tenant; others get no row or a disabled blank draft; clean the two rows (data) |
| N11 | api/src/routes/notify.js:788 | Carousel test-send body param "PULPIT10" | B | Neutral sample code |
| N12 | api/src/routes/notify.js:331, 347 | Preview samples: ops@pulpitcabs.com, tenant_name "Pulpit Mobility" | B | Caller's tenant name and an example.com address |
| N13 | api/src/services/notify/scheduler.js:224 (loop over all active tenants at 455-459) | Abandoned-quote drip links to https://www.pulpitcabs.com/<link> for any tenant with priced enquiries | B | `links.website` (new, extra; tenant 1 = https://www.pulpitcabs.com); skip the drip when a tenant has none |
| N14 | api/src/services/notify/drivers/zeniachat.js:28, 32 | DEFAULT_BASE http://65.2.146.64 (ZeniaOne box, plain HTTP to an IP), CAROUSEL_BASE https://zeniaone.com | C | Platform's own WhatsApp service. Tenant 1's live rows set base_url https://zeniaone.com explicitly, so Pulpit does not use the HTTP default. Security fix: make the default https://zeniaone.com |
| N15 | api/src/services/tenant-onboard.js:116 | New tenants' WhatsApp base_url = ZENIACHAT_URL or http://65.2.146.64 | C | Platform default; same HTTPS fix as N14 |
| N16 | api/src/services/notify/secretbox.js:56-90, 132-138; api/src/services/tenant-onboard.js:105-118 | PLATFORM_ENV_CRED_TENANTS defaults to "1": the server keys ZENIACHAT_API_KEY, SMTP_PASSWORD, TWOFACTOR_API_KEY are called "platform" keys and only Pulpit may use them; the real platform tenant 0 (auth.js:62 login OTP) may not | B | Pulpit is treated as the platform. Per DATA-INVENTORY, tenant 1's live email and WhatsApp keys are sealed in notif_providers (not secret_env) and neither box has ZENIACHAT_API_KEY or SMTP_PASSWORD in env, so changing the default to "0" does not touch Pulpit. Re-check that before the change |
| N17 | api/src/services/notify/drivers/http_template.js:5 | Comment: Pulpit's number still on 11za / Interakt | C | Comment |

### 3.6 Documents and PDFs

| # | File:line | What it is | Class | Proposed fix |
|---|---|---|---|---|
| D1 | api/src/routes/gov.js:1399-1401 | Logbook print company block falls back to "Pulpit Mobility Private Limited", Pulpit's Gandhinagar address and two Pulpit phones. It reads `tenant.address` and `tenant.phone`, which are not columns on tenants, so the address and phones are Pulpit's for EVERY tenant | B | name = legal_name or name; address from address_line1/2, city, state, pincode; phone from billing_phone or support_phone (all existing). Pulpit's printed phones differ from tenants.billing_phone (migrate-invoice-identity.js:99), so set `logbook_phone` (new, extra) or accept the change |
| D2 | api/src/services/letterhead.js:47-57 | Letterhead logo read from admin/public/brand/<slug>.png in the admin bundle | A | Prefer tenant_settings.logo_path (existing); slug file as fallback |
| D3 | api/src/routes/duty.js:90-91; admin/src/pages/DutySlip.jsx:170 | Duty slip logo by slug file | A | Same as D2 |
| D4 | api/src/services/letterhead.js:187; api/src/routes/corporate.js:2102, 2188, 2210, 2538 | Fallback name "Zenia Fleets" | C | Platform fallback |
| D5 | api/src/services/pdf.js:5; api/src/services/trip-docs.js:6 | Comments mentioning Pulpit file names | C | Comments |

### 3.7 Domains, URLs, env fallbacks

| # | File:line | What it is | Class | Proposed fix |
|---|---|---|---|---|
| U1 | api/src/routes/corporate.js:1090, 1157; api/.env.example (SLIP_BASE_URL) | Driver duty-slip link = SLIP_BASE_URL or https://slip.pulpitcabs.com, sent by WhatsApp/SMS for every tenant; slip_display hard-codes slip.pulpitcabs.com. Neither box sets SLIP_BASE_URL, and slip.pulpitcabs.com is not in the CONNECTIONS.md host table, so the link may not resolve for anyone | B | `slipBase(tenant)` = `slip_base_url` (new, extra) or https://primary_domain or PUBLIC_CONSOLE_URL. The admin bundle serves /d/:code on every host. Confirm the slip host DNS before choosing tenant 1's value |
| U2 | api/src/routes/corporate.js:223, 2483; api/src/routes/core.js:645, 734; api/src/services/rental-vendor.js:122; api/src/services/notify/scheduler.js:445 | One server-wide ADMIN_URL for every tenant's portal, invoice and renewal links | B | Latent: unset on both boxes, so the links have no host today. `consoleUrl(tenant)` = https://primary_domain or PUBLIC_CONSOLE_URL |
| U3 | api/src/routes/website.js:58 | WEBSITE_CMS_UPSTREAM default https://customerapi.pulpitcabs.com (blog and city page proxy) | D | Pulpit's SEO pages read content through it. Keep; tenant-1-only route |
| U4 | api/src/services/geocode.js:41 | Nominatim User-Agent "ZeniaFleets/1.0 (... contact ops@pulpitcabs.com)" | B | A platform contact address |
| U5 | api/src/index.js:44 | Public /health answers service "pulpit-fleet-ops-api" on fleets.zeniafleets.com too | B | "zeniafleets-api"; check uptime monitors that match the string first |
| U6 | api/src/routes/platform-control.js:628; admin/src/pages/control/model.js:77; admin/src/pages/control/host.js; mobile/etms_driver/lib/api.dart:12; mobile/etms_employee/lib/api.dart:13; deploy/control-center/*.conf | fleets / control.zeniafleets.com defaults | C | Correct platform hosts |
| U7 | api/src/routes/settings.js:136 | RESERVED_HOST zeniafleets.com, zeniapex.com | C | Correct |
| U8 | marketplace/index.html:130, 136, 141 | Rental storefront tenant = window.RENTAL_TENANT or 1 | B | No silent default: resolve the tenant from the host (add tenant_id to the /branding host answer) or refuse to load |
| U9 | api/src/db.js:10; docker-compose.yml:4, 7; api/package.json:2; admin/package.json:2; portal/package.json:2 | pulpit_fleet_ops DB, container and package names | C | Internal identifiers |
| U10 | deploy/deploy.sh:150-190 | Box A writes the rider.pulpitcabs.com nginx vhost | C | Correct: a tenant domain on the shared box |
| U11 | api/src/services/fare.js:56-62; api/src/routes/admin.js:2543 | HOME_STATE_CODE env, default "GJ" (Pulpit's home), prices pickups the map cannot place | D | Pulpit's website quotes for un-placeable pickups use this card. Later per tenant from tenants.state_code, tenant 1 = GJ |
| U12 | api/src/services/distance.js:41; api/src/services/state-resolver.js:80 | Fare distance and pricing-state lookup read env GOOGLE_MAPS_KEY directly | D | Pulpit's website fares (customerapi bridges to fleets /website pricing, CONNECTIONS.md) depend on these distances. Keep |
| U13 | user-app/src/screens/Login.jsx:57, 95; user-app/index.html:7; vendor-web/index.html:6, 34, 171-172; marketplace/index.html:6, 117; mobile/*/lib/main.dart | ZeniaFleets / ZeniaPex brand, overridden by /branding where wired | C | Correct platform identity |

### 3.8 Contact data, ids, financial identifiers

| # | File:line | What it is | Class | Proposed fix |
|---|---|---|---|---|
| K1 | api/src/routes/finance.js:616 | Bank statement import defaults account_no to "016505006005" (Pulpit's ICICI account) for every tenant | B | Default to the caller tenant's tenants.bank_account_no (existing); 400 when neither is given |
| K2 | api/src/migrate-invoice-identity.js:92-104 | Seeds Pulpit's GSTIN, ICICI account, IFSC and billing phone into the tenants row with slug "pulpit" when empty (runs every deploy) | C | Writes into the right row (tenant 1). Financial identifiers sit in the repo |
| K3 | api/src/import-zoho.js:25-27 | ZOHO_IMPORT_TENANT_ID default 1, ZOHO_ORG_ID default "60032384610" (Pulpit Mobility org) | A | No org fallback; tenant from env only. Reachable at runtime through /zoho/sync (T3) |
| K4 | api/src/services/zoho.js:11 | Comment naming Pulpit's Zoho org | C | Comment |
| K5 | api/src/migrate-notify-fleet-bind.js:19-40; api/src/migrate-whatsapp-rider.js:24-82 | Pulpit's ZeniaOne phone-number ids (501, 502), template ids and Pulpit template bodies, tenant 1 only (run every deploy) | C | Tenant-1-scoped data migrations; correct target |
| K6 | deploy/whatsapp/send_cab_carousel.js:19-44 | Pulpit phone_number_id, a test recipient, template, image URLs | C | Ops runbook, not loaded by the API |
| K7 | deploy/deploy.sh:99-101 | A literal 2Factor API key (Pulpit's account) is appended to the server .env | D | Secret in the repo. Remove the literal (Box A already has the key) and rotate it in Pulpit's 2Factor account; rotating without updating Box A's .env stops rider OTP |
| K8 | deploy/razorpay-live.sh:32 | A known-exposed Razorpay key id used as a refusal guard | C | Public id; the guard is intentional |
| K9 | api/src/migrate-client-portal3.js:27 (runs every deploy) | Installs Patel Infrastructure's logo on any customer named like "Patel Infra" in any tenant | B | Add a tenant filter (tenant 1) |
| K10 | api/data/zoho-contacts.json, api/data/zoho-invoices.json | Pulpit's real Zoho snapshot in the repo | C | Not shipped (deploy.sh packs api/src only); move out of the platform repo when convenient |
| K11 | api/src/seed.js:12, 116-187, 427, 914-927; api/src/qa/suite.js:20; api/src/qa/rbac.js:20; api/src/services/notify/index.js:197; deploy/import-settlement-book.py:8 | Local seed and QA fixtures: tenant "Pulpit Mobility", admin@pulpitcabs.local, PULPIT10/20, Pulpit vendors and clients | C | Dev and QA only |

### 3.9 Tenant 1 assumptions in code

| # | File:line | What it is | Class | Proposed fix |
|---|---|---|---|---|
| T1 | api/src/routes/admin-riders.js:19 (gate api/src/modules.js:161) | /admin/v1/riders is pinned to tenant 1 but gated only by the fleet.bookings module, so any tenant with fleet.bookings (tenants 2 and 5 hold fleet_ops) can list Pulpit's riders with phones, e-mails and spend, open them, resend invoices, send e-mails and switch accounts off | B | Mount behind a website-tenant guard (same shape as access.js fareOwnerOnly). Tenant 1 passes, Pulpit unchanged |
| T2 | api/src/services/zoho-push.js:55-57; api/src/routes/corporate.js:2465-2468, 2497-2501 | Finalizing or "Push to Zoho" on ANY tenant's corporate invoice creates a contact and a draft invoice in Pulpit's Zoho Books org (one env account) | B | Latent (no ZOHO_* on either box today). `pushInvoice` returns not_configured unless invoice.tenant_id equals the Zoho tenant (ZOHO_IMPORT_TENANT_ID, default 1) |
| T3 | api/src/routes/zoho.js:54-60, 81-107 | /zoho/status reports "connected" and Pulpit's org id to every tenant; POST /zoho/sync (any tenant admin) runs Pulpit's import | B | Same gate as T2 |
| T4 | api/src/services/access.js:35-43; api/src/routes/admin.js:336; api/src/routes/core.js:23 | fareOwnerOnly: the retail fare tables (no tenant column) are editable only by WEBSITE_TENANT_ID (default 1) or platform_admin | D | This guard protects Pulpit's live prices. Keep. Note platform_admin can still edit them |
| T5 | api/src/routes/website.js:262, 274, 329, 423, 428, 443, 820, 1073 (`\|\| 1`) and 513, 1207 (`tenant_id: 1`) | The public /website API (Pulpit's live quotes, enquiries, payment, carousel, promo) is tenant 1 | D | Pulpit's live booking flow. Only swap the literal for the WEBSITE_TENANT constant (same value) |
| T6 | api/src/routes/website.js:220, 224, 338 | Promo prefix "PULPIT", COUPON_SALT default "pulpit-cab-2026", carousel promo fallback "PULPIT10" | D | Changing prefix or salt re-derives every rider's personal code; codes already sent on WhatsApp stop matching. Keep |
| T7 | api/src/routes/website.js:1048, 1133 | Razorpay order description "Pulpit Cab Booking" | A | `brand_name` of the website tenant |
| T8 | api/src/routes/salesiq.js:106, 123, 155 | SalesIQ bot bridge reads and writes tenant_id 1 | A | WEBSITE_TENANT constant (or SALESIQ_TENANT_ID) |
| T9 | api/src/routes/money.js:20; api/src/routes/finance.js:16; api/src/routes/settlement.js:20; api/src/routes/gov.js:400, 478, 491, 815, 931, 1223, 1318, 1366, 1508, 1686, 1790; api/src/routes/corporate.js (34 sites, 572 to 3558); api/src/routes/admin.js:563, 2264; api/src/routes/docs.js:217 | `req.tenantId \|\| 1`: a platform_admin token has tid null (admin.js:280-282), so a staff call without ?tenant_id writes invoices, receipts, ledger postings, vendors and documents into Pulpit's books | B | One helper `requireTenant(req, res)` that answers 400 "Pick a company first" when req.tenantId is null; replace each fallback. Tenant users always carry tid, so Pulpit is unchanged |
| T10 | api/src/routes/admin.js:1870; api/src/services/cancellation.js:88-90 | `?? 1` cancellation-slab fallback | B | Same as T9 |
| T11 | api/src/routes/partner_onboarding.js:51-54, 73 | Website vendor-onboarding OTP reads env TWO_FACTOR_API_KEY / TWO_FACTOR_TEMPLATE, a different name from TWOFACTOR_API_KEY used elsewhere; Pulpit's pulpitcabs.com form only | A | Merge into the tenant 1 SMS provider in the credentials batch; one variable name meanwhile |
| T12 | api/src/migrate-finance.js:21, 40 | Workspace defaults picked by slug "pulpit" | C | One-time data migration |

### 3.10 Tenant 1 defaults in the schema

| # | File:line | What it is | Class | Proposed fix |
|---|---|---|---|---|
| SD1 | api/src/models/trip_bookings_offline.js:11, trip_bookings_offline_visitor.js:11, trip_bookings_offline_payment_settlement.js:8, booking_history.js:7, booking_refunds.js:24, coupon_code.js:6, promo_issuance.js:11, business_inquiries.js:5, partner_onboarding.js:13 | Website and retail tables default tenant_id to 1 | D | Pulpit's website inserts rely on these defaults in places. Point them at WEBSITE_TENANT (same value) and nothing more |
| SD2 | api/src/models/drivers.js:6, fleets.js:7, fleet_vehicles.js:6, fare_state_cards.js:19, cancellation_policies.js:23, money_ledger.js:21, sb_txns.js:22, bank_txns.js:15, bank_payouts.js:16, corporate_trip_payments.js:10, corporate_vendor_bills.js:21, corporate_vendor_payments.js:21, corporate_tds_challans.js:11, gov_day_options.js:17, gov_contract_vendors.js:16, gov_payment_lines.js:18, gov_logbook_media.js:16, zoho_invoices.js:20 | Shared master and money tables default tenant_id to 1, so an insert that forgets tenant_id silently lands in Pulpit | B | Remove `defaultValue: 1` (allowNull false then fails loudly); run the QA suite; the MySQL column DEFAULT created by sync needs a separate ALTER later |

### 3.11 Scripts, migrations, deploy

| # | File:line | What it is | Class | Proposed fix |
|---|---|---|---|---|
| X1 | api/src/consolidate-money.js, fix-orphan-contracts.js, fix-tds-split.js, import-gov-drivers.js, import-gov-real.js:34, import-tender.js:33-38, upload-gov-docs.js:31, verify-money-tb.js | Pulpit one-off data jobs: tenant 1, Pulpit's bank account, local file paths | C | Not on any request path. Move under api/src/tenants/pulpit/ so they are not mistaken for platform migrations |
| X2 | api/src/migrate-state-rates.js:95, 131 (in `npm run migrate`, every deploy) | Seeds Pulpit's state fare cards from the website fare tables | D | Touches Pulpit's live fare tables. Leave |
| X3 | deploy/control-center/preflight.js:12-13, 52; api/.env.example; api/.env.production.example | Docs say "platform tenants (Pulpit = 1)" | C | Update wording together with N16 |
| X4 | deploy/patel-annexure-a-ingest.py, import-trip-register.py, import-fy-book.py, import-settlement-book.py | Pulpit data importers | C | Ops scripts |
| X5 | mobile/etms_*/ios/Flutter/Generated.xcconfig and siblings | Generated files contain the local drive path | C | Generated |

### 3.12 Integrations: where config is read and whose account it is

Cross-reference only; these rows are not counted again in the summary.

| Integration | Config read from | Hard-coded in code | Whose account (evidence) | Class | Note / fix |
|---|---|---|---|---|---|
| I1 ZeniaChat WhatsApp (ZeniaOne) | notif_providers per tenant (driver zeniachat, config.base_url, phone_number_id, sealed key) or secret_env ZENIACHAT_API_KEY for PLATFORM_ENV_CRED_TENANTS; carousel from notif_carousels per tenant | zeniachat.js:28, 32; tenant-onboard.js:116; carousel.js DEFAULT_CONFIG | Service: Zenia's ZeniaOne (65.2.146.64, zeniaone.com). Key and numbers: Pulpit's ZeniaOne workspace (+91 80520 80501 / 80502, Meta id 1206002589271404 in tenant 1's Box B row) | C for config location; D for the carousel default (N8) | Tenant 1 keys already sealed per tenant. Fix N9, N10, N14 |
| I2 Interakt / 11za | No dedicated code; generic http_template driver configured per tenant in notif_providers | none | Pulpit (http_template.js:5); no Interakt rows on either box (DATA-INVENTORY) | C | Nothing to change in this repo |
| I3 SMTP / Zoho Mail | notif_providers per tenant (smtp, host smtp.zoho.in, port 465, from yogesh@pulpitcabs.com, sealed) or env SMTP_PASSWORD + SMTP_HOST for PLATFORM_ENV_CRED_TENANTS | none | Pulpit's Zoho Mail (tenant 1 row on both boxes) | C | Correct place. Box B cannot decrypt A's sealed key (DATA-INVENTORY) |
| I4 2Factor SMS | (a) env TWOFACTOR_API_KEY + TWOFACTOR_OTP_TEMPLATE in sms-2factor.js (rider OTP); (b) env TWO_FACTOR_API_KEY + TWO_FACTOR_TEMPLATE in partner_onboarding.js (website vendor OTP); (c) notify driver twofactor via notif_providers | sms-2factor.js:18 template "Pulpit Partner Final"; deploy.sh:100 literal key | Pulpit (the driver app's DLT account and template) | D | One tenant 1 SMS provider, one variable name, rotate the leaked key (K7, R9, T11) |
| I5 Razorpay | env RAZORPAY_MODE, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET (services/razorpay.js:19-21; set on Box A only) | webhook path /website/razorpay_webhook on fleets.zeniafleets.com | Not provable from code. It collects Pulpit's retail booking money (website.js checkout, admin refunds), yet the Control Center calls it "ZeniaFleets account" (S19). Confirm the merchant owner | D | If the key is ZeniaPex's merchant account, Pulpit's customer payments settle into the platform company; if Pulpit's, it belongs in tenant 1 config |
| I6 Zoho Books | env ZOHO_ORG_ID, ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN, ZOHO_DC, ZOHO_PUSH_ENABLED, ZOHO_IMPORT_TENANT_ID (none set on either box) | import-zoho.js:27 org 60032384610 | Pulpit (org "PULPIT MOBILITY"; 718 tenant 1 rows imported from snapshot) | B | Tenant gate before any credential is added (T2, T3, K3) |
| I7 Google Maps | tenant_settings.maps_mode / maps_key_enc via tenant-config.mapsKey (admin.js:2915, etms.js:688), else env GOOGLE_MAPS_KEY; distance.js and state-resolver.js read env only; geocode.js GEOCODE_MAPS_KEY or GOOGLE_MAPS_KEY | none | Labelled "Shared ZeniaFleets Maps key"; owner not provable from code | C (D for the fare engine, U12) | Keep the shared key until fares are tenant-aware |
| I8 S3 documents | env DOC_STORAGE, DOC_S3_BUCKET (zenia-fleets), DOC_S3_PREFIX (ZENIA_DOCS), AWS_REGION; instance role ZeniaFleetsDocs (deploy/s3-role.sh) | docstore.js:28 prefix default | Platform (ZeniaFleets AWS); per-tenant folder from the slug (PULPIT) | C | Correct |
| I9 SalesIQ | env SALESIQ_BOT_TOKEN (Box A) | salesiq.js tenant_id 1 | Pulpit (pulpitcabs.com bot) | A | T8 |
| I10 GA4 | not referenced in this repo | none | n/a (pulpitcabs.com site lives elsewhere) | C | Nothing to change |
| I11 OpenStreetMap Nominatim | geocode.js:38-43 | User-Agent contact ops@pulpitcabs.com | Public service; contact is Pulpit's | B | U4 |

---

## 4. Fix order (small, safe batches)

**Batch 0. Confirm before touching anything (read only).**
- Whose merchant account the Razorpay key on Box A belongs to; whose GCP project GOOGLE_MAPS_KEY belongs to.
- Whether slip.pulpitcabs.com resolves; whether any uptime check matches "pulpit-fleet-ops-api".
- Role grants of tenants 2 and 5: confirm they hold fleet.bookings (T1 exposure).
- Re-check DATA-INVENTORY facts used here: no SUPPORT_*, ADMIN_URL, SLIP_BASE_URL, ZOHO_*, ZENIACHAT_API_KEY, SMTP_PASSWORD in either env; tenant 1 providers sealed.

**Batch 1. Close cross-tenant exposure (Pulpit unchanged because tenant 1 passes every guard).**
- T1 website-tenant guard on /admin/v1/riders, S4 page visibility.
- T2, T3 Zoho tenant gate (before anyone adds ZOHO_* credentials).
- K1 bank import default account from the caller's tenant.
- N1 step 1: premium HTML only for the website tenant.
- N10 carousel seeding only for the website tenant; N9 remove `tenantId = 1` defaults.

**Batch 2. One WEBSITE_TENANT constant (pure refactor, value stays 1).**
- New tiny module reading WEBSITE_TENANT_ID (default 1). Use it in R6, T5, T7, T8, SD1, carousel default (N8 gate), access.js. No behaviour change; run the QA suite and one website quote.

**Batch 3. Tenant 1 data step (no code, on the box that serves admin.pulpitcabs.com and on Box A).**
- tenant_settings(1): primary_domain admin.pulpitcabs.com, domains, logo_path, support_email, and the `extra` keys from section 2 with the values listed there.

**Batch 4. Host-based sign-in (the known example).**
- Extend publicBranding with the public `extra` keys; Login.jsx reads `/branding?host=` (L1 to L4, L6, L8, L9).
- Check: admin.pulpitcabs.com renders exactly as today (screenshot compare), fleets.zeniafleets.com shows ZeniaFleets with no Pulpit logo, e-mail or links.

**Batch 5. Links per tenant.**
- U1 slip base per tenant (and S10), U2 console URL per tenant, N13 drip link from `links.website` and skip without one, R8 rider portal URL from tenant 1 data, N5 drop the env support fallback.

**Batch 6. Client portal shows its operator.**
- P3 add `operator` to identify, login and me; P1, P4, P5, P6, P7 copy. Decide P2 (Pulpit client host or ZeniaFleets on step 1).

**Batch 7. Copy, documents and samples (each a one-file change).**
- S1 to S3, S5 to S8, S11 to S13, S15 to S17, S19, L12, D1 (with `logbook_phone`), D2, D3, N6, N11, N12, U4, U5, U8, K9, R7.

**Batch 8. Platform staff without a tenant, and schema defaults.**
- T9, T10 `requireTenant` helper; SD2 remove `defaultValue: 1`; run the full QA suite.

**Batch 9. Credentials ownership (planned window, test sends on tenant 1 first).**
- N16 default PLATFORM_ENV_CRED_TENANTS to the platform tenant, after re-checking that tenant 1 uses sealed keys only.
- K7 remove the literal 2Factor key from deploy.sh and rotate it; R9, T11 move rider and vendor OTP onto tenant 1's SMS provider with one variable name.
- N14, N15 HTTPS ZeniaOne default.
- N1 step 2: full `brandFor(tenant)` for premium emails.

**Leave alone (D).** R4 rider fare base, U3 CMS upstream, U11 home state, U12 Maps key in the fare engine, T4 fareOwnerOnly, T5 website tenant logic, T6 promo prefix and salt, N8 carousel default for tenant 1, SD1 website table defaults, X2 state fare seed. Revisit only when a second tenant needs a retail website.
