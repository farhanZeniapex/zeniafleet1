# Control Center review 3 (13 Oct 2026)

Scope: the fix round for REVIEW-2 (H1, H2, M1, M2, L1 to L5). Read-only review. Only the changed hunks and what they call were reviewed.

- Lane C files, each diffed against its pre-change copy in `scratchpad/laneC-backup/`:
  - `api/src/routes/platform-control.js`
  - `api/src/services/pricebook.js`
  - `api/src/routes/admin.js` (M6 status cache)
  - `api/src/services/demo-data.js`
  - `admin/src/pages/control/Customer.jsx`
  - `admin/src/pages/control/CustomerTabs.jsx`
- Edits made after lane C:
  - `api/src/routes/platform.js:482-492` (the trial-to-paying invoice guard)
  - `admin/src/pages/control/Lead.jsx:486-508`
  - `deploy/control-center/preflight.js`
  - `deploy/control-center/RUNBOOK.md`

Line numbers are as of this review.

Checks the reviewer ran locally (read-only):

- **Quote math.** `pricebook.quote(DEFAULT_BOOK, ...)` on 8 requests.
  - Enterprise with Fleet Ops 60 gives basis `{unit: cab, units: 160, marginal_price: 79}` and ₹20,789 a month.
  - Assisted setup is ₹4,999 on a monthly quote and ₹0 on a yearly quote. Migration is ₹9,999 on either.
- **Invoice math.** `S.computeInvoice` with the rates convert writes for that quote (base 20,789, included 160, ₹79 a cab):
  - peak 60 gives 20,789 + GST 3,742 = ₹24,531, which equals the quote;
  - peak 160 gives ₹24,531;
  - peak 170 gives 21,579 + 3,884 = ₹25,463.
- **Platform tenant list.** `secretbox.platformEnvTenants()` and `credentialFor()` with several `PLATFORM_ENV_CRED_TENANTS` values. This check is the basis of M1.
- **Dashes.** I scanned every added line of the 8 diffed files, plus `preflight.js`, `RUNBOOK.md`, `platform.js:482-492` and `Lead.jsx:486-508`. None of them has an em or en dash.

## What was checked and found correct

### REVIEW-2 fixes

- **H2 (demo cabs billed).** Fixed.
  - Convert is refused while `demo_batches` has rows, before the transaction (`platform-control.js:804`) and again inside it (`:888`).
  - The current period's `cabs` meter is set to the live count (`:895-900`). This is the same `fleet_vehicles` `status: 1` count that `syncMetersFromMasters` uses (`subscription.js:224`).
  - A concurrent `recordUsage` cannot raise the peak back to a stale value. It writes `peak_value` only when the new count is above the peak it read, and Sequelize writes only the fields that changed.
- **M1 (setup fee).** Fixed.
  - The fee comes from `q.setup_fee`, so `assisted_free_on_annual` is respected.
  - It is returned (`setup_fee_to_invoice`, `setup_fee_note`), audited, and noted on the lead inside the transaction.
  - The confirm dialog shows the quote without the setup line. `withoutSetup` computes GST on the recurring amount only, the same way the server does.
- **M2 (bundle includes).** Fixed. `pricebook.js:402-408` adds the bundle `includes` for vehicle workspaces that have no item. Enterprise with 60 cabs gives 60 + 50 rental cars + 50 gov vehicles = 160.
- **L1 (stale claim).** Fixed.
  - A claim older than 10 minutes can be taken over.
  - `relinkLead` finds the tenant through `tenant_subscriptions.lead_id`. That row commits inside `createTenant`'s transaction (`tenant-onboard.js:227-254`), before storage and demo seeding run.
  - A lost link is repaired, and a second tenant is never made.
- **L2 (two converts at once).** Fixed. The subscription row is read `FOR UPDATE` and judged again (`:885-887`). The second convert waits, then gets the plain 409.
- **L3 (demo references outside the transaction).** Fixed.
  - Every query in `removeDemo` passes `transaction` (`demo-data.js:513-533`).
  - Only this tenant's `demo_batches` rows are locked. The reference counts are non-locking consistent reads: `db.js` sets no isolation level, so MySQL's default REPEATABLE READ applies.
- **L4 (site keys without `PUBLIC_API_URL`).** Fixed. GET lists the keys with `embed: null` and `embed_note`. `CustomerTabs.jsx` stops guessing a snippet.
- **L5 (status lookups).** Fixed, apart from one gap (M2 below).
  - Logging is throttled to once a minute per process.
  - On error the last known status is kept.
  - One in-flight promise per tenant: it is cleared in `finally` only if it is still the current one.
  - `forgetTenantStatus` bumps an epoch, so a lookup that started before a status change never caches the old status.
  - The cache is capped at 10,000 entries, and the in-flight map empties as lookups settle.
  - `tenantStatus` never rejects.

### Focus areas

**Convert transaction.**
- Every statement inside it passes `transaction`: the locked read, both updates, the vehicle count, the meter update, the lead update, and `moveStage` and `logActivity` (both forward it).
- Rows are locked in this order: `tenant_subscriptions(id)`, `tenants(id)`, `usage_meters` (unique key), `platform_leads(id)`, then the activity insert.
- No other transaction takes these rows in the reverse order. Only three transactions exist in these services (lead PATCH, `createTenant`, demo seed and remove), and none of them locks a subscription.
- Normal tenant writes (`recordUsage`, vehicle edits) take no lock that convert waits on, so no deadlock cycle exists.
- Convert only runs on a trial account, so tenant 1 can never enter this transaction.

**Tenant 1.**
- Convert refuses any account that is not a trial.
- Demo removal reads other tables with tenant-scoped, non-locking counts.
- The invoice guard can never refuse the current period: the conversion month is never later than now. The console issues only the current period (`PlatformTenant.jsx:64`, empty body).
- The pricebook change affects SaaS quotes only, not Pulpit fares.
- The site-key change is platform-only.

**preflight.js.**
- It is read-only. `env.js`, `db.js`, `secretbox.js` and the drivers have no write, `sync` or timer side effects. The script only runs `authenticate` and two SELECTs.
- It prints only:
  - variable names, or "set" / "NOT SET";
  - the credential source (`stored`, `env:NAME`, `blocked`, `missing`, `unreadable`);
  - `reason` sentences, which contain no values (`secretbox.js:162-178`).
- It exits 2 when a live row of a platform tenant is `blocked`, `missing` or `unreadable`, and when a platform tenant is suspended or cancelled. See M1 for the gap in what it treats as a platform tenant.

## CRITICAL

None.

## HIGH

None.

## MEDIUM

### M1. preflight passes, with "OK to restart", when `PLATFORM_ENV_CRED_TENANTS` does not parse to include tenant 1
Files: `deploy/control-center/preflight.js:40, 80, 84-93`, `api/src/services/notify/secretbox.js:133-137`, `api/src/env.js:14-15`.

Cause:
- `env.js` does not strip quotes.
- `platformEnvTenants()` silently drops any part that is not digits.

So `PLATFORM_ENV_CRED_TENANTS="1"` (or `'1'`, or `1;2`) gives an empty set. I verified this by running the function: `"\"1\""` gives `[]`, and tenant 1's zeniachat row then resolves to `blocked`.

preflight takes its idea of "platform tenant" from that same set (`mine = platform.has(...)`). Tenant 1's rows therefore land in the `WARN` branch, not `STOP`.

Failure scenario:
1. RUNBOOK step 2 tells the operator to add `PLATFORM_ENV_CRED_TENANTS=1` to `api/.env`. They write it with quotes.
2. preflight prints an empty "Platform tenants allowed" list and `WARN Tenant 1 whatsapp ... must paste its own key`. It ends with `RESULT: OK to restart` and exit 0.
3. After the restart, every Pulpit message that uses a server key fails permanently (`status failed`, `next_attempt_at null`, `notify/index.js:403-409`). This covers WhatsApp, email and 2Factor SMS.

This is the exact case the gate exists to catch.

Smallest fix, in preflight:
- Treat tenant 1 as a platform tenant for the check: `const mine = platform.has(Number(p.tenant_id)) || Number(p.tenant_id) === 1;`.
- Add one blocker when `!platform.has(1)`, and print the raw value so the quoting mistake is visible.
- Optionally, strip one pair of surrounding quotes in `platformEnvTenants()` and `normHost()`.

### M2. One status lookup that never finishes stalls every request of that tenant in the process
Files: `api/src/routes/admin.js:112-126, 133-143, 276`, `api/src/db.js:9-19` (no query timeout, default pool).

Cause:
- All requests for a tenant whose cache entry has expired now await one shared promise.
- The lookup has no time limit, and neither does mysql2 or Sequelize as configured here.
- The fail-open path (`catch`) only runs on an error, never on a hang.
- The in-flight entry clears only when the promise settles, or when `forgetTenantStatus` runs for that tenant.

Failure scenario:
1. Tenant 1's entry expires, and the lookup is sent on a pooled connection that has silently died (a network blip, a half-open TCP connection to the DB host).
2. The query waits for the TCP retransmission timeout, about 15 minutes on Linux by default.
3. For that whole time, every Pulpit console request on that process joins the same promise and hangs until nginx answers 504.
4. Before this round, only the one request on the dead connection hung; the others used healthy connections.

The same stall happens in both the old and new code when a later migration's `ALTER TABLE tenant_subscriptions` waits on a metadata lock. A time limit fixes both cases.

Smallest fix, in `lookupTenantStatus`: race the query against a short timer, so a hang goes down the existing catch path (keep the last known status, or let the request through) and the in-flight entry clears:

```js
const timer = new Promise((_, rej) => setTimeout(() => rej(new Error("tenant status lookup timed out")), 2000).unref());
const sub = await Promise.race([models.tenant_subscriptions.findOne({ where: { tenant_id: tid }, attributes: ["status"], raw: true }), timer]);
```

## LOW

### L1. The invoice guard depends on an audit row whose write failure is silent
Files: `api/src/routes/platform.js:485-492`, `api/src/routes/platform-control.js:907`, `api/src/services/subscription.js:338-341`.

- `S.audit` catches and only logs errors.
- The `account_type trial -> paying` row is written after the convert commits.

Failure scenario:
1. A DB error hits at that moment, so the conversion is not recorded.
2. The guard never fires for that tenant.
3. An API call with an earlier `period` then bills a trial month (including any demo peak left in that month) at the new prices.

Fix: write the `account_type` audit row inside the convert transaction with `models.billing_audit.create(..., { transaction })`, without swallowing errors. Alternatively, store `converted_at` on the subscription and have the guard read that.

### L2. A paying account switched to trial and back cannot be invoiced, through the API, for earlier unbilled months
Files: `api/src/routes/platform.js:485-491`, `api/src/routes/platform-control.js:695-713`. The Account type control is at `Customer.jsx:206-217`.

PATCH `/account` writes the same `trial -> paying` audit row as a real conversion.

Failure scenario:
1. Staff mis-click tenant 1 to Trial and back to Paying on 3 Oct.
2. `POST /tenants/1/invoice {period: "2026-09"}` now returns 409 "Pulpit Cabs was on a free trial in 2026-09".
3. Nothing in the console undoes this.

The console's own Issue button sends only the current period, so the everyday flow is not affected.

Fix: refuse only periods inside the trial. Find the latest `paying -> trial` audit row (or the tenant's `created_at`) before the conversion, and refuse only when `trialFrom <= period < paidFrom`.

### L3. A trial-month invoice issued before convert makes the conversion month unbillable (PLAUSIBLE)
File: `api/src/routes/platform.js:476-480`.

The existing-invoice check runs before the guard, and it returns any invoice for the period.

Failure scenario:
1. During the trial, staff press Issue on Plan & billing in October. A ₹0 trial-plan invoice is created for 2026-10.
2. They convert in October.
3. October's invoice at the quote can never be issued, because the trial one is returned instead.

Not verified: whether Plan & billing hides Issue for trial accounts.

Fix: refuse to issue invoices while `account_type` is `trial`. Or, on convert, void an issued invoice for the current period whose total is ₹0.

### L4. A trial that used a demo cab for a real booking cannot be converted at all
Files: `api/src/routes/platform-control.js:797, 804, 888`, `api/src/services/demo-data.js:359-394, 520-525`.

`hasDemo` counts batches, and removal refuses while any real row points at a demo row (`trip_bookings_offline.assign_vehicle_id` and others). This fails closed: no wrong bill is produced.

Failure scenario: the customer completes three real trips on a demo cab during the trial. Remove demo returns 409, and so does convert. Staff can convert only after editing or deleting those trips.

Fix: block convert only while a demo `fleet_vehicles` row still has `status: 1`, since only active cabs are metered. Staff could then switch the referenced demo cabs off instead of deleting history.

### L5. `relinkLead` links the lead but leaves its stage and log behind
File: `api/src/routes/platform-control.js:212-222`.

After a lost link is repaired:
- the lead keeps its old stage (for example Proposal) although it now has a trial tenant;
- the "Trial started" note is never written;
- `workspaces` is not set.

Fix: after a successful relink, run `moveStage(req, lead, "trial")` when the stage is earlier than trial, and log one note naming the tenant.

### L6. preflight prints tenant-entered destination URLs and suggests trusting them (PLAUSIBLE)
File: `deploy/control-center/preflight.js:79, 82, 88-89`. Also `RUNBOOK.md:17-18`.

- **The URL is printed in full.** `dest` is the whole `config.base_url` for every row with a credential, every tenant included. A 2Factor-style URL with the key in the path (`.../API/V1/<key>`), or a URL with userinfo, would be printed.
- **The Fix line trusts it.** "Fix: set ZENIACHAT_URL=<base_url>" invites the operator to allow whatever address tenant 1's row holds, which would hand the platform key to it.
- **The RUNBOOK path assumes the repo.** It runs `node deploy/control-center/preflight.js`, but only api/src files are installed on the server.

Fix:
- Print only `new URL(x).host` (or the bare host for SMTP).
- Word the fix line as "only if this is the platform's own ZeniaChat or mail server".
- Add "copy preflight.js to the server" to RUNBOOK step 2.

### L7. Bundle includes are pooled into one cab allowance
Files: `api/src/services/pricebook.js:402-408`, `api/src/routes/platform-control.js:836`.

This is the intended result (160 for Enterprise with 60 cabs), but the 160 covers any vehicle type.
- A customer quoted Enterprise with 60 cabs who grows to 160 Fleet Ops cabs, and has no rental cars or gov vehicles, pays ₹20,789.
- The price book says ₹28,689 for that fleet: up to ₹7,900 a month below it.

Fix: none needed for merge. Say it in the confirm text and the pricing docs, or meter by workspace later.

### L8. The setup-fee toast shows as a success and disappears
Files: `admin/src/pages/control/Customer.jsx:166`, `admin/src/pages/control/control.css:357-358`.

- Tone `warn` has no `.zc-toast--warn` style, so it shows the green success dot.
- It disappears after 4.2 s.
- The lasting Alert at `Customer.jsx:201-205` covers the need.

Fix: add `.zc-toast--warn .zc-status__dot { color: #F5C26B; }`.

## Deploy gate additions (PLAUSIBLE; cannot be confirmed without production data)

1. Read the "Platform tenants allowed to use server keys" line in the preflight output. It must list `1` (see M1).
2. Run `SELECT tenant_id, created_at FROM billing_audit WHERE field='account_type' AND old_value='trial' AND new_value='paying'`. Every paying tenant listed, tenant 1 above all, will have API invoices for periods before that row's month refused.

VERDICT: MERGE

## Fixed after review 3 (13 Oct 2026)
- M1: `secretbox.platformEnvTenants()` strips quotes and spaces, so `PLATFORM_ENV_CRED_TENANTS="1"` gives tenant 1. `preflight.js` prints STOP (exit 2) when tenant 1 is not in the list and always treats tenant 1 rows as platform rows.
- M2: the per-tenant status lookup in `admin.js` gives up after 2 seconds and falls back like a failed lookup (last known status, else let through). A late failure of the abandoned query is caught.
- L1: the trial to paying `billing_audit` row is written inside the convert transaction.
- L6: preflight prints only the host of a provider address, and its advice asks to confirm the address is the real server before setting SMTP_HOST or ZENIACHAT_URL.
- Not changed, documented: L2, L3 (edge cases of re-trialing a paying account and a zero trial invoice in the conversion month), L4 (fails safe), L5, L7 (bundle allowance is shared across vehicle types by design), L8.
- Re-run: test-control-center 311, test-control-center-notify 269, guard 601, auth-resolver 24, all 18 rental test files, e2e api-smoke 75/75.
