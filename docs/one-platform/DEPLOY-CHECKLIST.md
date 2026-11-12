# One Platform: deploy checklist for the code fixes (lanes G1, G2, B, N)

This applies to every server that runs this code. Today that is the fleets server and the admin server.

- Every step needs the owner's go first.
- Back up the files, the admin build and the database, exactly as for R6/R7.
- Ship the API together with, or before, the admin and portal bundles. With an old API, both bundles fall back to the ZeniaFleets look.

## Before the restart, in this order

1. **Rename the welcome template rows.** Do this first.
   - Rename the existing `rider.welcome` email templates named "Welcome to Pulpit" to "Welcome to the rider portal". There are 3 rows on each server (tenants 1, 2 and 5).
   - It must happen before the migrate chain: the seeder matches on the name, so running migrate first would add a second active row next to each.
   - Only the console label changes. Subject and body stay the same.
2. **Switch off the other companies' carousels.** On the admin server, switch off the `notif_carousels` rows of tenants 2 and 5; they still carry Pulpit's template and images. Tenant 1's row stays as it is.
3. **Run the migrate chain.** It ends with `migrate-tenant-brand.js`, which fills tenant 1's `tenant_settings` only where values are empty:
   - domain;
   - domains: admin, api and rider.pulpitcabs.com;
   - support email;
   - brand and links.

   On the admin server it creates the row. Run it before the restart, because the sign-in page and the S1/S2 WhatsApp texts read these values.
4. **Check the env vars.**
   - PLATFORM_ENV_CRED_TENANTS, PUBLIC_API_URL and SMTP_HOST, as in `deploy/control-center/RUNBOOK.md`.
   - Optional: ZOHO_TENANT_ID (default: the website tenant), PUBLIC_CONSOLE_URL and PUBLIC_CLIENT_PORTAL_URL.
5. **Run the pre-deploy check.** `deploy/control-center/preflight.js` must end with `RESULT: OK to restart`.
6. **Update health monitors.** `/health` now answers `zeniafleets-api` instead of `pulpit-fleet-ops-api`. Update any external monitor that matches the old text.

## Facts checked on both servers (13 Oct, read-only)

- Tenant 1 has no uploaded logo, so invoice and letterhead PDFs keep today's logo.
- Tenant 1's `tenants.bank_account_no` equals the old default, so the bank statement import is unchanged.
- Tenant 1 has no support email, primary domain or uploaded logo in `tenant_settings`. The fleets server has an empty row; the admin server has no row.

## After the restart: check as Pulpit (tenant 1)

- [ ] The admin.pulpitcabs.com sign-in page looks exactly as before.
- [ ] Website quotes match the saved "before" quotes to the paisa.
- [ ] A website search still fires the cab carousel.
- [ ] One customer email still carries the premium design.
- [ ] Duty slip links still read slip.pulpitcabs.com.
- [ ] Riders, Zoho and the bank import work as before.

## After the restart: check as another company (tenant 2 or 5)

- [ ] fleets.zeniafleets.com sign-in shows ZeniaFleets, with no Pulpit logo, email or links.
- [ ] Riders is hidden, and its API answers 403.
- [ ] Zoho shows "connected for another company".
- [ ] Emails are plain, with the company's own name.
- [ ] Duty slip links point at its own console address.

## Visible changes for Pulpit (accepted as fixes)

- **Welcome messages:**
  - Corporate and government customers now get the client portal link. It was empty, because ADMIN_URL was never set.
  - Retail customers and vendors still get no link.
- **Client links:** "Book here" and invoice links to clients go to the client portal.
- **Renewal reminders and other staff console links:** these now carry https://admin.pulpitcabs.com, from both servers. That is Pulpit's real console and the merge target.
- **Client portal at client.zeniafleets.com:**
  - The first screen shows the ZeniaFleets look.
  - Pulpit's clients see Pulpit as today after entering their email.
  - A Pulpit client address (for example client.pulpitcabs.com) would show Pulpit from the first screen. It needs DNS, a certificate and a vhost, plus adding the host to tenant 1's `domains`.
- **Pulpit staff signing in at fleets.zeniafleets.com** now see the ZeniaFleets look. admin.pulpitcabs.com stays Pulpit.
- **Booking report:** the sub-header shows the stored legal name, "PULPIT MOBILITY PVT LTD".
- **New records** in Enterprise Core and in the government forms default to the company city, Gandhinagar, instead of Ahmedabad.

## Added 17 Oct 2026: contract reports, Getting started, Company details, Platform module, ledger form

Same rules as above: owner's go first, backup first, API before the admin bundle.

1. **Migrations.** The chain now ends with `migrate-gov-report-shares.js` (vendor share links) and `migrate-platform-infra.js` (saved database connections). Both are idempotent and additive.
2. **Dependencies.** `api/package.json` gained `@aws-sdk/client-route-53` and `@aws-sdk/client-ec2`. `deploy/deploy.sh` already runs `npm ci --omit=dev` on the server, so no extra step; confirm it ran in the deploy log.
3. **AWS access for the Platform module (optional at first).** Attach a policy made from `deploy/control-center/iam-infra-policy.json` to the platform server's instance role. Without it the Platform page shows "AWS access is not set up on this server" and its probes, apps and databases tabs still work. Env: `INFRA_ZONES` (default the two zones), `INFRA_PROTECTED`, `INFRA_UNLOCK`, `AWS_REGION`.
4. **No nginx change** for the vendor statement links: `/duty/share/:token` sits under `/duty`, which every console host already proxies. The share page is `/s/:token` in the console bundle.
5. **Local-only data to leave out:** two sample vendor stints on contract 120 in the LOCAL database (note "LOCAL PREVIEW SAMPLE") exist only on the Mac.

### Visible changes for Pulpit (intended)
- The ledger form on a government contract shows the drivers set on the contract as one-click choices; search is behind "Someone not on this contract". Saved fields are unchanged.
- A Reports section appears on every government contract. The onboarding step "Raise a bill" now counts the money-spine invoices too, so it reads done for Pulpit.
- The three "Onboarding & Setup" menu items are gone; "Getting started" would appear only while setup is open, and Pulpit's is complete, so Pulpit sees no new item. "Setup guide" is in the account menu. The "Selling this as a new SaaS account" panel is gone from the customer console.
- New "Company details" page under Enterprise Core: Pulpit's values are shown as stored; nothing changes until an admin saves. GET returns the full bank account number to any signed-in user (it already prints on invoices).
- Phones: the sidebar no longer renders as a tall strip above every page; it is a slide-in drawer (the old rule in `admin/src/app.css` at 800px was removed).

### Data notes from the reports work (owner to decide, no code change needed)
- Contract 114's imported sheet is doubled (each invoice number under two cycles); contract 151 is clean. 32 duplicate invoice-number groups exist in the local copy; several invoice dates look day and month swapped against Zoho.
- A "penalty" payout counts as money out in the margin report but as an amount held back in the vendor statement. No penalty rows exist yet; pick one meaning.

## Incident during the 17 Oct update of admin.pulpitcabs.com (fixed)
- `migrate-fare-legacy.js` had never run on this server. Its blanket UPDATE set `display_on_trip_flag = '1,2'` on 24 Hatch Back state rows that were deliberately round-trip only (flag "2", one-way per_km 0), and set `base_km_per_day` from 0 to 300 on the 3 Himachal rows. Result: one-way website quotes gained a "Hatch Back" card at ₹0.00 for about 30 minutes.
- Fixed by restoring the 7 columns of the 26 changed rows from the pre-update dump (scratch database `zf_scratch` on the server, safe to drop), and by patching the migration to fill-only semantics (NULL or empty values only). Quotes re-checked against the pre-update snapshot.
- Lesson: before any migrate run on a server, diff the fare tables against the dump afterwards and compare the quote snapshot before restarting.

## 17 Oct 2026, 11:32 UTC: fleets and client moved to the admin server
- **DNS:** `fleets.zeniafleets.com` and `client.zeniafleets.com` A records now point to 13.234.122.151 (the admin server), TTL 300. They were 13.203.78.125, TTL 600. Route 53 change C04078922OQH2S412SA11.
- **Old server forwards both hosts:** `/etc/nginx/sites-enabled/zenia-forward-to-admin` on 13.203.78.125 proxies both hosts to the admin server, so a visitor with an old DNS answer still lands on the one platform. The old `zenia-fleets` and `zenia-client-portal` sites are disabled there. The nginx backup is at `/opt/zenia-fleets/backups/nginx-pre-switch-20261017-112847`.
- **Still on the old server:** `rider.pulpitcabs.com` stays there until Razorpay is done, because the old server has RAZORPAY_MODE=live.
- **Checked after the switch:**
  - Both hosts serve the admin server's bundles (fleets `index-DqY9POnY.js`, client `index-CQAu2X6G.js`).
  - fleets `/health` answers `zeniafleets-api`, `/zenia/login` answers 404, and `/admin/v1/me` and `/client/v1/me` answer 401.
  - The old database gained no business rows after the copy (taken 2026-10-16 21:26 UTC). Only `notif_outbox` grew (36 rows), and the merge never copies it.
- **Certificates:** the fleets and client certificates (copied from the old server, expiring 20 and 26 Dec) renew on the admin server through its certbot timer (nginx authenticator).
- **Rollback:**
  1. Point both A records back to 13.203.78.125.
  2. On the old server, re-link the `zenia-fleets` and `zenia-client-portal` sites from the backup and remove `zenia-forward-to-admin`.
  3. Run `nginx -t` and reload nginx.
  4. Rows written on the admin server in the meantime stay there.
- **Clean-up after a day:** remove `zenia-forward-to-admin` and the fleets and client certificate renewals from the old server. Its renewals fail harmlessly now that DNS points away from it.

### Reminder sweeps: one sender per piece of data (NOTIFY_SWEEPS)
- Both servers run the reminder sweeps over tenant 1. On 17 Oct, both swept the same 12 corporate overdue invoices. The old server's six emails went out; the admin server's attempts failed only because its Zoho mail password is unreadable. Once that password is re-entered, every client would get each reminder twice.
- **Fix:** `NOTIFY_SWEEPS` in `api/src/services/notify/scheduler.js`, a comma list of the sweeps a server runs. Unset means all, which is today's behaviour. The queue drain is not affected.
- **Old server:** set `NOTIFY_SWEEPS=pickup_reminders,abandoned_quotes,enquiry_followups`. Those three read `trip_bookings_offline` and `trip_bookings_offline_visitor`, which the merge never copies (B_WINS), so only the old server has that rider portal data.
- **Admin server:** leave it unset.
- **Timing:** do it together with the Zoho password re-entry. Doing it earlier stops the only overdue reminders that currently reach clients.
- **When the rider portal moves:** set `NOTIFY_SCHEDULER=off` on the old server.

### Merge tool
- `website_local_trip_fare_ranges` added to B_WINS (the admin server copy at `/home/ubuntu/deploy-kit/merge/` updated too), so a later delta merge cannot add A's unreleased local fare bands.
