# ZeniaFleets QA fixes: production deploy plan (not yet run)

Everything below was built and tested on the local copy only. Production (Box B 13.234.122.151: fleets, client, control, admin.pulpitcabs.com, api.pulpitcabs.com) has not been touched. Rollback material: source backup at Drive E `_backups/pulpit-fleet-ops-pre-qa-fixes-2026-11-10.tgz` plus the database dump taken in step 2.

## 1. Decisions needed from the owner before deploy

| Decision | Recommendation | Why |
|---|---|---|
| Customer message hold gate | Keep it ON at first: run the notify repair with `--preserve-manual-gate`, switch it off later in Settings > Notifications > Outbox | The new default sends automatically. Production today holds every customer message for manual release. |
| pulpitcabs.com website change | Ship the website change in the same window (see section 6) | The API now refuses enquiry step updates without the enquiry token and never lets the website mark a booking paid. Booking with a server price keeps working without the change. |
| Accountant review | Review the four items in section 7 before applying the government repair on production | Two need a judgement call, two need credit notes. |

## 2. Before deploy (on Box B)

1. Take a database dump: `mysqldump --single-transaction` of `fleet_ops` (and `zenia_control`), store it off the box.
2. Check the environment file used by the API service:
   - `RAZORPAY_ALLOW_MOCK` must NOT be set (mock checkout is now refused unless it is exactly `1`).
   - Set `NOTIFY_SECRET_KEY` to the current `JWT_SECRET` value (keeps stored provider keys readable when JWT_SECRET is rotated).
   - Set `SLIP_BASE_URL=https://admin.pulpitcabs.com` (slip.pulpitcabs.com does not resolve; this is also the new code default).
   - Optional: `NOTIF_MANUAL_APPROVAL=1` if you prefer the env switch to the per-tenant setting.

## 3. Deploy the code

Do not use `deploy/deploy.sh` for this release: it still defaults to the old box 13.203.78.125. The release is staged in `deploy/qa-fixes-2026-11/` the same way Phase 2 and Phase 3 were (backup, swap, rollback), and you run it on Box B yourself.

From the Mac, in the repo root:

```bash
scp -i "/Volumes/Drive E - PULPIT MOBILIY/down/Zenia_Fleets.pem" deploy/qa-fixes-2026-11/{qa-api.tgz,qa-admin.tgz,qa-portal.tgz,baseline-sha256.txt,deploy-qa-fixes.sh,run-repairs.sh,rollback-qa-fixes.sh,nginx-security-headers.conf,nginx-security-headers-control.conf,nginx-spa-hygiene.conf} ubuntu@13.234.122.151:/tmp/qa-fixes/
```

On the box:

```bash
bash /tmp/qa-fixes/deploy-qa-fixes.sh
```

- Step 0 is a drift check: if any API file on the box differs from what this release was built from, it stops and lists the files (copy them back to Drive E first, or rerun with `FORCE=1`).
- It backs up the API source, `.env`, console, portal and a full database dump; refuses RAZORPAY_ALLOW_MOCK=1; adds NOTIFY_SECRET_KEY, SLIP_BASE_URL and NOTIF_MANUAL_APPROVAL=1 if missing; checks every route file loads; runs the additive migrations and the route guard; restarts and health-checks; installs the console and portal builds.
- Undo: `bash /tmp/qa-fixes/rollback-qa-fixes.sh`.
- Data repairs come next and are separate: `bash /tmp/qa-fixes/run-repairs.sh` prints every dry run and saves it; `bash /tmp/qa-fixes/run-repairs.sh --apply` applies them after a fresh database dump.
- The migrate chain now also runs `services/corp-schema.js` (adds cancel_reason, cancelled_at, cancelled_by, extra_day_requested to corporate_trips). OTP tables gain `code_hash` and `attempts` through `migrate-etms.js` / `migrate-auth.js` and on first use. Notification tables, events, templates and rules are seeded at boot (only missing rows; tenant edits are never overwritten).
- Rebuild and reinstall the ETMS driver and employee apps (6-digit OTP, company chooser) and the vendor page.

## 4. Data repairs (each is a dry run unless `--apply`)

Run each in dry-run mode first, read the output, then apply. All are idempotent.

| Order | Script | What it does |
|---|---|---|
| 1 | `node src/repair/qa-2026-11-gov.js` | Attaches 422,792 of continuation-line TDS, normalises month labels, derives cycle windows, merges duplicate month cycles, dates undated payouts. Aborts if gross, received or payout totals move. |
| 2 | `node src/repair/qa-2026-11-corporate.js` | Billed trips with no bill set back to completed, service type casing, weak slip codes rotated; reports the rest. |
| 3 | `node src/repair/qa-2026-11-retail.js` | Missing "Manual" settlement rows for mark-paid bookings, stuck on_trip vehicles; reports duplicate and blank phones. |
| 4 | `node src/repair/qa-2026-11-etms-rental.js` | Voids orphan rental settlements, completes stuck settles, rotates short codes, purges plaintext OTP rows. |
| 5 | `node src/repair/qa-2026-11-notify.js --preserve-manual-gate --purge-orphans` | Clears outbox rows of deleted tenants, removes server credentials from non-platform tenants, refreshes never-edited seeded templates. |
| 6 | `node src/repair/qa-2026-11-core.js` | Fixes invalid master statuses; reports duplicate driver phones and zero-GST tax invoices. |
| 7 | `node src/repair/qa-2026-11-demo-tenant.js` | Creates the "Zenia Demo Fleets" tenant with fictional data and maps the demo hosts. Do this only after DNS in step 5. |

## 5. nginx, DNS, certificates (config only, apply by hand)

- Install `deploy/nginx-security-headers.conf`, `deploy/nginx-security-headers-control.conf` and `deploy/nginx-spa-hygiene.conf`; include them as the updated vhost files show; `nginx -t`, then reload.
- DNS A records for `demo.zeniafleets.com` and `client-demo.zeniafleets.com` to Box B; add them to `server_name`; issue certificates with certbot. Full steps: `deploy/runbooks/demo-tenant.md`.

## 6. pulpitcabs.com website change (separate repo)

- Save the fleets `web_trip_unique_id` returned by `get_trip_fare` and send it in every `mirror_stage` and `book_now` call.
- Stop sending `stage: "paid"`; the payment check and the Razorpay webhook mark bookings paid.
- Confirm the live bundle (main.6688b507.js) is the one being changed; only the older Sept bundle was available locally.

## 7. Accountant items

1. Government invoice 517 (contract 151): after attaching the sheet's continuation TDS its net is -613.27; the sheet value looks mis-columned.
2. 27 government invoices have payouts above gross (largest real one: invoice 69, gross 10,749.97, payouts 81,180).
3. Two issued tax invoices carry 0% GST to GST-registered clients: INV2627C005 (Patel Infrastructure) and a QA row. Fix with a credit note and re-issue, never an edit.
4. Invoice serial 25 was consumed by the old rental-settle crash without an invoice: report it as a gap in GSTR-1.

## 8. After deploy: smoke checks

- `GET /health` on each host; sign in to the console; open one corporate trip, one government contract money card, Notification Center Outbox.
- `QA_BASE=https://fleets.zeniafleets.com node src/qa/rbac.js` (read-only checks).
- Website: one quote and one real low-value booking through Razorpay test or live, then confirm it lands once in Fleet Ops.
- Watch `/var/log` API output for `[api] request error` lines for the first hour.

## 9. Rollback

Restore the previous release directory from the deploy script's backup (or the source tarball above), restart the API, and restore the database dump only if a repair script was applied and must be undone.
