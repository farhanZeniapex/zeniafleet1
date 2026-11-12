## A3 Government Contracts: fix report (API port 5063)

All 22 problems in section C and P0-6, P1-6, P1-7 and P1-8 are fixed. Every FAIL row in section B was re-run and now passes, apart from two migration-data gaps and one latent case, listed below. All four reports still equal SQL after the repair. The CSV escaping and the report totals that passed before are unchanged. Two things in other owners' files need action, see D.

### A) Findings

Line numbers below are in `api/src/routes/gov.js` unless another file is named.

| ID | Status | Where | What changed |
|---|---|---|---|
| C1 / P0-6 (T2.8) | FIXED | :1485 | Gross is parsed strictly and must be > 0. The check runs before any cycle exists. |
| C2, C8 / P1-6 (T3.9, T3.10, T6.13) | FIXED | :1237 `loadSpine`, :1294 `spineMoney` | Each cycle now sums all its invoices. New fields (`invoices`, `invoice_count`, `gross`, `tds_in`, `net`, `received`, `invoice_status`, `invested_open`) are added; `invoice` is kept for compatibility. `invested_open` is decided per payout from `payout.invoice_id`, the same rule as /reports/exposure. Empty migrated cycles are hidden. |
| C3 / P1-7 (T7.4, T7.5) | FIXED (data) | repair script (a) | The 15 continuation lines' TDS (422,792.00) is added to their group invoice's it_tds. Where the migration had parked the same gap in other_ded, other_ded is reduced so it is not counted twice. net is recomputed on 278 invoices. TDS-in now equals 2,067,677.03. The sheet has no IT/GST split (tds_it and tds_gst are empty on all 1,735 lines), so gst_tds stays empty. |
| C4 (hangs) | Already done by the async-errors patch | | Every former hang now returns a specific 400 (dates through `dateIn`, numbers through `numIn`/`moneyIn`). |
| C5 (T3.3-T3.5) | FIXED | :1354 | tds_pct must be 0..100 and numeric; it defaults to 1 when left out. |
| C6, C7 / P1-8 (T2.6, T2.9, T2.12) | FIXED | :1485 | Invoice create runs in one transaction with a contract row lock. A second invoice on a cycle that has one is refused unless `allow_second`. A duplicate invoice_no per contract is refused (also on PATCH). |
| C9 (T4.4-T4.8) | FIXED | :1410 | Runs under a row lock. received must be 0..gross; more needs `allow_over_receipt`. Negatives refused, status whitelisted, deductions cannot exceed gross. net = gross - it_tds - gst_tds - other_ded is recomputed when any of them change, and status is re-derived. |
| C10 (T7.9-T7.12) | FIXED (data); pay_type NOT FIXED | repair script (b) to (e) | See section E. pay_type stays core: the sheet carries only "advance", so the real types cannot be recovered. |
| C11 (T1.8, T1.12-T1.15) | FIXED | :1616 | cycle_day must be an integer 1..28. Status and emd_status whitelisted (one list shared with POST: Running, Expiring, Pending Approval, Completed, Expired, Ended). Amounts >= 0, term_years 0 to 99, real dates. |
| C12 (T1.16) | FIXED | :710 | Tabs are built from the statuses actually present. Running always shows; Expiring, Expired and Ended now appear. |
| C13 (T6.14) | FIXED | :1768 | Collections Pending subtracts other_ded. 4,176,547.91 now equals recon Outstanding. |
| C14 (T6.15) | FIXED | contract detail | The `money` and `exposure` blocks now come from gov_invoices and gov_payouts (same shape, plus `source:"money spine"`). |
| C15 (T6.11) | FIXED | :1813 | P&L rows come from the union of contracts with invoices or payouts. |
| C16 (T9.7) | FIXED | :2543 | gst_pct defaults to 5 when left out and must be 0..28. The same `num(x) ?? y` mistake on `paid_amount` is fixed too. |
| C17 (T9.11) | FIXED | :293 `contractValue` | pct_of_contract = amount / (monthly_rate x 12 x term_years), falling back to the start and end dates. It is also derived on read. The contract detail now returns `contract_value` (the BG form already read it). |
| C18 (T9.4, T9.5) | FIXED | :535, :570; `GovTenders.jsx` | Stage whitelist. A Won tender accepts a validated `converted_contract_id`. New `POST /tenders/:id/convert` creates the contract and links the tender in one transaction. GovTenders gets a stage select, a Convert to contract modal and a contract link. |
| C19 (T5.2, T5.5, T5.8, T5.9) | FIXED | :1674 `termValue`, :1690 | POST and PATCH share the whitelists. Values are checked by basis (percent 0..100, amounts >= 0, basis none stores no value). A title cannot be emptied. |
| C20 (T3.7, T3.13) | FIXED | :1354 | driver_id and vendor_id must exist in the tenant (else 404). When payouts would exceed the invoice gross: 400, or 200 with a `warning` if `allow_over_gross` is sent. Runs under an invoice row lock. |
| C21 (T6.8) | FIXED | repair (e); :1786 | Undated payouts went from 1,262 to 3. Date-filtered payout reports now return `undated_excluded`. |
| C22 | FIXED | various | See below. |

C22 covers:
- **cycle-preview:** reports the clamped billing day it used (and `stored_cycle_day` when they differ). A bad date gives 400.
- **IST "today":** default invoice, payout and bill dates use the IST day (also in the public `logbook.js`).
- **Unknown values:** an unknown pay_type or clause kind is now a 400 instead of being silently coerced.
- **JSON 404:** a router-level JSON 404 is the last handler in gov.js.
- **BG KPI:** "Active" counts only BGs that are not released and not expired.
- **Logbook:** KM must be a whole number >= 0, end >= start on POST and PATCH, and day_status comes from gov_day_options (case-insensitive; an unchanged legacy value is kept). Office routes in gov.js, driver route in `logbook.js`.
- **requireTenant:** added on PATCH tenders, bills and payments. The bill-paid contract total now uses an atomic increment.

Other rows:
- **T7.8 (cycles with no invoice):** 1 left (cycle 564, a migrated advance with a payout). The QA orphan 765 is deleted.
- **T7.10 / T7.11:** 3 cycles keep no window and 2 keep a non-standard label: "Feb 1936" (sheet typo), cycle 564 with no label, and one QA cycle.
- **T7.12 tds_pct rounding:** NOT FIXED. DECIMAL(5,2) cannot hold the exact derived percent; tds_amount stays the source of truth.

UI changes in `admin/src/pages/gov/GovContracts.jsx`:
- **Money table:** sums per cycle and shows "+N more invoices".
- **Cycle detail:** lists every invoice with its own receipt form, and lets you pick which invoice a payout is against.
- **InvoiceForm:** the month is derived and read-only (from cycle-preview), with an override box and a "second invoice for this month" box.
- **PayoutForm:** TDS % checked 0..100, an "allow more than the invoice" box, and the API warning is shown.
- **ReceiptForm:** an over-receipt box.
- **Other forms:** the tenure / billing-day form now shows API errors and has number inputs; the term form checks values by basis.

Both JSX files pass the esbuild check. I did not view them in a browser.

### B) Before / after

"Before" is the QA report's actual result; "after" is from `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/retest-2.txt`.

| Test | Before | After |
|---|---|---|
| T1.8 cycle_day 0/31/99/-1 | 200, stored | 400 x4 "Billing day must be a whole number from 1 to 28" |
| T1.12, T1.13, T1.14 | 200, stored | 400 each with a specific message |
| T1.15 bad emd_paid_on | hang | 400 |
| T1.16 tabs | Running/Pending/Completed/All | Running 12, Expiring 3, Expired 5, Ended 49, All 69 |
| T2.2 date=garbage | 200 with no window | 400 |
| T2.6 second invoice same cycle | 200 | 400; 200 with allow_second |
| T2.7 typed label | free-text cycle | "QA-TEST Weird Label" gives 400; "Jan 2066" is stored as "January 2066" and then matches |
| T2.8 gross 0 / -5000 / "abc" | 200 | 400 x3 |
| T2.9 bad date | hang + orphan cycle | 400; cycle count 10 before and after |
| T2.12 duplicate invoice_no | 200 | 400 |
| T3.3 / T3.4 / T3.5 | net -5000 / +500 / 0% | 400 x3 |
| T3.7 payout over gross | 200 | 400; 200 with override |
| T3.8 pay_type "bribe" | stored as core | 400 |
| T3.13 unknown driver/vendor | 200 | 404 x2 |
| T3.9 contract 132 | 27,055.86 received hidden | sum of cycle received 521,511.91 = total; sum of cycle margins 20,221.91 = total |
| T3.10 / T6.13 | 606,533.33 vs 605,533.33 | equal for all 17 contracts in /reports/exposure (0 mismatches) |
| T4.4 / T4.5 / T4.6 / T4.8 | 200 or hang | 400 (over-receipt allowed only with the flag) |
| T4.7 PATCH gross alone | net stale | net recomputed to 58,000 |
| T5.2, T5.5, T5.8, T5.9 | 200 or hang | 400; basis none + value 99 stores value null |
| T6.8 undated payouts | 1,262 dropped by any date filter | 3 left; reported as `undated_excluded` |
| T6.11 P&L rows | latent: invoices only | rows = SQL union count (55) |
| T6.14 | 4,282,329.91 vs 4,497,306.56 | collections and recon equal (4,176,547.91 after repair) |
| T6.15 | detail money all zero | money.invoiced = /money billed (720,000) |
| T7.4 TDS-in | 1,644,885.03 vs 2,067,677.03 | 2,067,677.03 = 2,067,677.03 |
| T7.5 net mismatches | 197 (migrated, by the QA formula) | 0 (291 found by the full formula, all repaired) |
| T7.9 duplicate cycles | 106 groups / 256 cycles | 0 |
| T7.10 cycles with no window | 651 | 3 |
| T7.11 short labels | 586 | 2 |
| T8.2 bare paths | HTML 404 | JSON 404 x7 |
| T9.4 tender convert | not possible | convert gives 200 and contract 228; a second convert gives 400; linking to contract 999999 gives 404 |
| T9.5 / T9.6 | 200 / hang | 400 / 400 |
| T9.7 gst_pct | 0 | 5 |
| T9.11 BG % of contract | 0 | 3.00 |
| T9.13 Active BG count | included Expired | Expired excluded |
| T9.16 logbook | accepted | "abc", -5, unknown status, PATCH end < start all 400 (public driver route too) |

After the repair, each report equals SQL:
- collections 51,593,160.96 / 45,965,946.01 / 4,284,467.91 (at the end of the run)
- payouts 40,114,477.33, count 1,711 (before the second test run)
- P&L billed, received and paid equal SQL
- exposure 2,874,609.33 / 17 = SQL

`node src/test-gov-reports.js`: 403 checks passed. `node src/test-route-guard.js`: ok.

### C) Repo suites (port 5063)

- **suite:** 44 cases, 41 pass, 1 fail (FB-01, booking line items), 1 warn (FB-03).
- **masters:** 62 cases, 60 pass, 1 fail (LNK-44 notif_outbox), 1 warn (LNK-40). The baseline log has the same LNK-44 fail.
- **rbac:** 8 of 8 pass.

None of these involve gov files.

### D) Changes needed in files I don't own

1. **`api/src/migrate-gov-money-spine.js`, `run()`:** it runs on every `npm run migrate` and uses findOrCreate on `source_group`. After the merge it would re-create the 150 deleted cycles as empty, short-label cycles. Before creating a cycle for a group, it should look up any existing gov_invoices or gov_payouts with `source='migrated'` and `source_ref` in that group's line ids, and reuse their `cycle_id`. Until then, /money and the margin report hide empty migrated cycles, and re-running the repair cleans them up.
2. **`api/src/services/invoice-engine.js`, `syncGovLine()`:** this is the "+ Raise invoice" path. It attaches a second invoice to an existing cycle with no allow-second check and matches `month_label` on the raw `doc.period_label`. It should run the label through `require("./gov-contract-reports").cycleHelpers.normaliseMonthLabel` and decide on a second invoice per cycle.
3. **Optional, `api/src/routes/invoices.js`, `nextPeriod()`:** migrated cycles now have `period_to`, so the next suggested period follows the latest migrated cycle, as it should. Worth a quick check.

### E) Repair script

`api/src/repair/qa-2026-11-gov.js`. It is a dry run by default: it executes inside a transaction, prints everything, then rolls back. `--apply` commits. It aborts if gross, received or payout totals move, or if TDS-in does not match the sheet. It is idempotent: a second run changes nothing. I applied it on LOCAL.

What the run did:
- **Totals:** gross 51,431,160.96, received 45,917,946.01 and payouts 40,114,477.33 are identical before and after. Pending went from 4,391,209.91 to 4,176,547.91 and other_ded from 214,976.65 to 141,841.65.
- **(a)** 15 lines attached, 422,792.00 in total.
- **(b)** 584 labels made long format; 2 skipped.
- **(d)** 106 duplicate groups merged: 164 invoices and 442 payouts moved, 150 cycles deleted, plus 1 orphan manual cycle.
- **(c)** 497 windows derived; 3 skipped.
- **(e)** 1,259 payouts dated from the sheet month (last day of that month) and noted on the payout; 3 have no month.

Two items need the accountant:
- **Invoice 517:** after the attach its net is -613.27. On contract 151 the sheet's continuation "TDS" equals the invoice net, which suggests a mis-columned sheet value.
- **(f) report only:** 27 invoices have payouts above gross, 2 of them QA rows (largest real one: invoice 69, gross 10,749.97, payouts 81,180).

### F) Files changed

- `api/src/routes/gov.js`
- `api/src/routes/logbook.js`
- `api/src/services/gov-contract-reports.js` (adds `cycleHelpers`; the margin report now sums all invoices per cycle)
- `admin/src/pages/gov/GovContracts.jsx`
- `admin/src/pages/gov/GovTenders.jsx`
- `api/src/repair/qa-2026-11-gov.js` (new)

No `gov_*` model changes were needed.

The full diff (`diff -ru` against the baseline for each file) is in `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/a3-gov-fixes.diff` (1,994 lines). The re-test script is `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/retest.sh`, and the repair dry-run output is in `/private/tmp/claude-501/-Users-yogeshsharma-Desktop/b2e77465-517c-425e-9e78-58d0a0edb467/scratchpad/repair-dry.txt`.

New QA-TEST rows:
- contracts 225, 228
- invoices 854-857, 863-866
- payouts 1932, 1933, 1941, 1942
- cycles 767-769, 775-777
- terms 13, 14
- bills 9, 10
- BGs 11, 12
- logbook entries 64, 65
- tenders 8, 9
- customer 1000288

Tender 7 is now linked to contract 224. The API on port 5063 is still running.
