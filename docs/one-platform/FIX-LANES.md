# One Platform: code fix lanes (13 Oct 2026)

Source of findings: `docs/one-platform/CODE-MASHUP.md` (ids like T1, N9, L1). Four lanes run at the same time. **Each file has exactly one owner.** If a fix needs a file you do not own, do not edit it: write it under "Needs another lane" in your report.

## Rules for every lane

1. Local code only. Do not touch any remote server. Do not start, stop or restart the dev servers (API on :5055, admin on :3016).
2. Pulpit is tenant 1, the website tenant. Every change must leave tenant 1 exactly as it behaves today: fares and website quotes, the cab carousel, OTP, its messages, and its look on its own domains. Do not change anything in the CODE-MASHUP "Leave alone (D)" list except swapping a literal `1` for `WEBSITE_TENANT_ID` (same value).
3. Shared helpers already exist. Import them and do not edit them:
   - `api/src/services/website-tenant.js`: `WEBSITE_TENANT_ID`, `isWebsiteTenant(tid)`, `websiteTenantOnly` (Express guard; platform staff pass).
   - `api/src/services/tenant-links.js`: `consoleUrl(tid)`, `slipBaseUrl(tid)`, `websiteUrl(tid)` (async, a base URL with no trailing slash; `websiteUrl` is null when the company has no website), `httpsUrl(raw)`, `platformConsole()`.
4. Before editing a file, copy it to `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/2600522c-c102-4193-9a26-37978f3b6d04/scratchpad/one-platform-backup/<lane>/<repo path>`.
5. Plain-language user messages. No em or en dashes in anything you write (code, comments, strings, report).
6. Tests:
   - Do NOT run the shared suites (`test-control-center*.js`, `test-rental-*.js`, `test-notify.js`, `test-auth-resolver.js`, `e2e/*`). The lead runs them after all lanes finish.
   - You may run `node --check`, `npm run test:guard` (from `api/`), read-only local DB queries, and ad hoc scripts that write rows only under your lane's tenant ids, deleting them afterwards:
     - G1: 999901 to 999909
     - G2: 999911 to 999919
     - B: 999921 to 999929
     - N: 999931 to 999939
   - Local MySQL: docker on 127.0.0.1:3307, via `require("./src/env")` and `require("./src/db")` from `api/`.
   - Admin and portal builds go to a scratch outDir, never `admin/dist`.
7. Report: files changed; each finding id fixed and how; findings skipped and why; decisions made; "Needs another lane"; and what the lead should verify.

## Ownership

| Lane | Files it owns |
|---|---|
| G1 tenant safety in money and ops routes | `api/src/routes/corporate.js`, `gov.js`, `money.js`, `finance.js`, `settlement.js`, `docs.js`, `api/src/routes/admin.js` (only the T9 and T10 lines: 563, 1870, 2264 and their helpers), `api/src/services/cancellation.js`, new `api/src/services/require-tenant.js` |
| G2 tenant gates and website constants | `api/src/routes/admin-riders.js`, `zoho.js`, `website.js`, `salesiq.js`, `rider.js`, `duty.js`, `platform-control.js`, `api/src/services/zoho-push.js`, `access.js`, `rider-otp.js`, `rider-notify.js`, `letterhead.js`, `geocode.js`, `api/src/migrate-client-portal3.js`, `api/src/import-zoho.js` |
| B branding by address | `admin/src/pages/Login.jsx`, `admin/src/pages/login.css`, `admin/index.html`, `admin/src/App.jsx`, `admin/src/pages/SettingsWhiteLabel.jsx`, `admin/src/pages/core/EnterpriseCore.jsx`, `deploy/nocolour/**`, `api/src/services/tenant-config.js`, `api/src/index.js`, `api/src/routes/client.js`, `portal/**`, new `api/src/migrate-tenant-brand.js`, `api/package.json` |
| N notifications and console copy | `api/src/services/premium-email/**`, `api/src/services/premium-bridge.js` (wherever renderPremium lives), `api/src/services/notify/index.js`, `templates-default.js`, `carousel.js`, `scheduler.js`, `drivers/twofactor.js`, `api/src/migrate-carousel.js`, `api/src/routes/notify.js`, `api/src/routes/core.js`, `api/src/services/rental-vendor.js`, admin pages `Visitors.jsx`, `Riders.jsx`, `corporate/CorporateStateRates.jsx`, `admin/src/workspaces.js`, `DutySlip.jsx`, `gov/GovLogbook.jsx`, `gov/GovVehicles.jsx`, `gov/GovDrivers.jsx`, `corporate/CorporateBookings.jsx`, `corporate/tripActions.jsx`, `ZohoInvoices.jsx`, `core/Notifications.jsx`, `marketplace/index.html` |

## Deferred, not in this pass

- Batch 9: credentials ownership (N16, K7, R9, T11, N14, N15, N1 step 2).
- SD2: model `defaultValue: 1`.
- R1 to R4: the rider portal app.
- Everything in the D list.
