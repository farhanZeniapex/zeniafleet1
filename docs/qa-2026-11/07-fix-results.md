# ZeniaFleets QA fixes: results (10 Nov 2026)

All 12 P0 and all 18 P1 findings are fixed and re-tested on the local copy. Nearly all P2 and P3 items are fixed; the few that are partial or need a person are listed at the end. Production is unchanged until the staged release in `deploy/qa-fixes-2026-11/` is run (see 06-deploy-plan.md).

## How it was done
- Source backed up first: Drive E `_backups/pulpit-fleet-ops-pre-qa-fixes-2026-11-10.tgz`, plus an extracted baseline used for every before/after comparison.
- Shared fixes first (async error capture so no request can hang, JSON error mapping, security headers, two permission-map corrections), then six parallel fix passes that each owned separate files and ran their own local API.
- Integration pass: cross-file requests applied, audit hook for workspace money routes, rider portal per-request tenant, migration re-run safety, then everything re-tested together on one combined build.

## Re-test results on the combined build

| Check | Result |
|---|---|
| Repo suite (website, admin) | 44 of 44 pass (was 43 of 44) |
| Repo masters (data links) | 61 pass, 0 fail, 1 informational warning (was 59 pass, 1 fail) |
| Repo RBAC | 8 of 8 |
| Route guard | all 687 admin routes mapped |
| Corporate, duty slip, client portal retests | 49 of 49 |
| Retail and website retests | 53 of 53 |
| Government retests and data checks | all pass; reports equal SQL |
| ETMS retests | 43 of 43 |
| Rental retests | 16 of 16 |
| Field app (OTP) retests | 15 of 15 |
| Notification retests and regression | 34 of 34 and 21 of 21, identical to the fix pass |
| Other in-repo test scripts | 31 of 36 pass; the 5 that do not are explained below |
| Live payment path (Razorpay faked, dummy keys) | 17 of 17, same as the original code |
| Admin console and client portal builds | both build cleanly |

The five other test scripts that do not pass:
- `test-notify`: 5 checks fail identically on the original code (old fixture data), so not a regression.
- `test-control-center`: today's QA and demo tenants sit in the id range this test reserves for itself; it passes on a clean database.
- `test-website-payment`: passes 17 of 17 once given dummy Razorpay keys; without keys it cannot reach the live path on either version.
- `test-tenancy`, `test-platform-infra`: not run, because they create databases.

## Headline before and after

| Problem | Before | After |
|---|---|---|
| Three parallel driver payouts | paid three times | paid once, two refused |
| 2-day outstation trip through the public slip | billed 14,100 | billed 9,300 |
| Rental 12h package at assign and bill | priced as 8h (3,080) | 3,200 |
| Consolidated invoice GST, mixed rates | 1,026 | 477 (each line at its own rate) |
| Rental settlement | crashed every time, no invoice ever | invoice with CGST/SGST, retry-safe |
| ETMS boarding with OTP "null" | boarded | refused |
| App OTP brute force | 25 tries allowed | 6 digits, locked after 5 tries, rate limited |
| Cross-tenant coupon | 50% off | refused |
| Mock payment with no money | PAID booking | refused unless explicitly enabled |
| Government invoice gross -5,000 | accepted | refused |
| Government TDS deducted vs sheet | 1,644,885.03 vs 2,067,677.03 | equal |
| Bad date anywhere | request hung | clear 400 message |
| Audit trail for money and access changes | none | every change recorded, Audit Logs screen reads it |
| Customer messages | held, none ever sent; SMS impossible from Settings | automatic (hold kept on production by default), DLT fields, MSG91 driver, templates for every live event |
| Public duty slip | phone numbers exposed, bill could be inflated | phones masked, extra days need office approval, driver can decline |
| Enterprise Core modules | 16 showed invented numbers | 13 read real data, 5 clearly labelled Preview |
| Demo | only Pulpit's real customers | "Zenia Demo Fleets" tenant with fictional data, demo hosts mapped (local) |

## Partial or needs a person
1. **App tokens** last 30 days; a removed user is now blocked on the next request, but refresh tokens were not built.
2. **Preview areas**: Inventory, Procurement, Workflow, BI and AI modules, Corporate Leasing and automatic route planning are labelled Preview, not built.
3. **Slip photos** are capped at 2 MB and type-checked, but still stored in the database rather than document storage (PDF readers need changing first).
4. **No vendor portal** for retail and corporate vendors (a feature, not a bug); the ETMS transporter page now works with 6-digit OTP.
5. **Government data**: payout types for migrated rows cannot be recovered from the sheet; invoice 517 has a negative net after the TDS attach; 27 invoices have payouts above gross. Accountant review.
6. **Two zero-GST tax invoices** to GST clients (INV2627C005 and a QA row) need a credit note and re-issue. Invoice serial 25 is a gap from the old rental crash.
7. **Duplicate phones**: 5 duplicate driver phone groups on tenant 1 need a person to merge them.
8. **Website repo change** for pulpitcabs.com (enquiry token, no "paid" stage) must ship with the deploy.
9. **Visual check**: the console login needs a CAPTCHA, so screens were verified by build and API tests, not by eye.
10. **Not deployed**: production still runs the old code until the staged release is run on Box B.

## Detailed reports
`fix-reports/F1` to `F6` (one per fix pass, every finding with status, file and evidence), plus `agent-reports/A5c-notification-matrix-after-fix.md`.
