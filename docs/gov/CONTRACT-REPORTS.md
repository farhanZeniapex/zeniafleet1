# Contract Reports and vendor statement links

A **Reports** section on every government contract page (Government Contracts, Contract Management, open a contract). Pick a report on the left, a period on top, and the filters that fit that report. Every report can be downloaded as CSV or printed. A vendor's statement can be shared with that vendor as a read-only link.

## Where the code lives

| Piece | File |
|---|---|
| Report maths (shared by the console and the public link) | `api/src/services/gov-contract-reports.js` |
| Admin routes | `api/src/routes/gov.js` (section "CONTRACT REPORTS") |
| Public link route | `api/src/routes/share.js`, mounted at `/duty/share` in `api/src/index.js` |
| Link table | `api/src/models/gov_report_shares.js`, migration `api/src/migrate-gov-report-shares.js` |
| Permission rule | `api/src/modules.js` ROUTE_MAP (`/gov/contracts/:id/reports` and `/shares` follow Contract Management) |
| Console section | `admin/src/pages/gov/ContractReports.jsx` and `contract-reports.css` |
| Public page | `admin/src/pages/gov/SharedStatement.jsx` and `shared-statement.css`, route `/s/:token` in `admin/src/App.jsx` |
| Test | `api/src/test-gov-reports.js` (`npm run test:gov-reports` from `api/`) |

## The reports

All read the money spine of one contract: `gov_cycles`, `gov_invoices`, `gov_payouts`, plus `gov_contract_vendors` for agreed amounts. Every report answers `{ headers, types, rows, totals, totals_row, summary, kpis, notes }`; totals are computed from the rows, so they always agree with the table and the CSV.

| Report | Shows | Period means |
|---|---|---|
| Invoiced (sales) | Invoice no, date, cycle, gross. Basic and GST appear only when the linked Zoho invoice carries the split. | Invoice date |
| Collections | Invoice no, invoice date, received on, gross, IT TDS, GST TDS, received, days to collect | Received-on date |
| Pending | Invoices not fully received: gross, expected net, received, pending, age, a note (not received, or short paid) | "As on" the end of the period (or today) |
| Overdue | Pending invoices older than 30, 45 (default), 60 or 90 days, plus ageing of everything pending in 0 to 30, 31 to 60, 61 to 90 and over 90 days | "As on" the end of the period |
| Invoiced vs received | By month of invoice: invoices, invoiced, expected net, received so far, gap | Invoice date |
| Vendor payouts | Paid on, driver or vendor, type, amount, TDS, net paid, UTR, invoice or cycle. Filters: vendor, payment type | Paid-on date |
| Vendor statement | One vendor, cycle by cycle: agreed, paid, TDS withheld, net paid, penalty (only when one is stored), balance; then each payment with its UTR | The cycle's month |
| Margin by cycle | Received, paid out, margin, margin % per cycle (same rule as the Cycles and money card: received less every payout amount) | The cycle's month |
| TDS register | IN: IT TDS (194C) and GST TDS (Sec 51) the department deducted, per invoice. OUT: the TDS we withheld, per payout. Each with totals | IN by received-on date, OUT by paid-on date |

Rules worth knowing:

- **Expected net** = gross less IT TDS, GST TDS and any other deduction. An invoice shows as pending when what was received (as on the date) is more than one rupee short of that.
- **Missing dates are never invented.** Most imported payouts have no paid-on date and some invoices no invoice date. For period filtering they are placed in their billing cycle's month; the date cell stays "Not recorded" and the report says how many rows were placed that way. A receipt with no received-on date shows only under All time.
- **Missing TDS stays "Not recorded"**, never a confident zero, on the vendor statement and payouts.
- **Agreed and balance** come from the vendor's stint (`gov_contract_vendors`) when its dates cover the cycle. Balance = agreed less paid less penalty, over the cycles with an agreed amount.
- **Vendor matching is exact** (case and spacing ignored) on the payout's party name. A stint belongs to the vendor only when its name equals the payout name or the master name the payout points at, or the same vendor master id. Near-miss names never pull in another vendor.

## Admin API (signed in, Contract Management permission)

```
GET    /admin/v1/gov/contracts/:id/reports                 pickers: vendors (with phone when a master knows it), pay types
GET    /admin/v1/gov/contracts/:id/reports/:type           ?from=&to= (YYYY-MM-DD, optional), vendor, pay_type, days
GET    /admin/v1/gov/contracts/:id/reports/:type?format=csv
GET    /admin/v1/gov/contracts/:id/shares                  active links and the last 90 days of others (?vendor= to filter)
POST   /admin/v1/gov/contracts/:id/shares                  { vendor, from, to, days }  days default 30, capped at 90
DELETE /admin/v1/gov/contracts/:id/shares/:shareId         stop a link
```

The contract is looked up with the same `sc(req)` tenant scope as every gov route; a contract of another company answers 404.

## The share flow

1. On the contract page, open **Reports**, pick **Vendor statement**, pick the vendor and the period.
2. Press **Share with vendor**, choose how long the link works (7 to 90 days, 30 by default) and **Create link**.
3. The dialog shows the full link with **Copy** and **Send on WhatsApp**. WhatsApp opens a chat with the vendor when the driver or vendor master has a valid Indian mobile, otherwise it lets you pick the chat. The message carries the contract, the period, the link and the valid-until date.
4. The vendor opens `https://<console host>/s/<token>` on the phone: operator name, logo and support contact, vendor, vehicles, contract, department, period, summary tiles, cycle-by-cycle table, payments with UTR, totals, "Generated on" and "Valid until", and a Print or save as PDF button.
5. Earlier links are listed in the same dialog with views and status. **Stop sharing** ends a link at once.

## Security rules

- The token is 32 hex characters from `crypto.randomBytes(16)`, unique-indexed. The link carries nothing else.
- `GET /duty/share/:token` is public and read-only. It answers 404 in plain words for an unknown, malformed, stopped or expired token, and also when the link's tenant does not own the contract.
- The statement is computed live for exactly the stored tenant, contract, vendor and period. It never contains another vendor's rows or UTRs, margins, department receipts or contract rates (the test checks this).
- A simple in-memory limit allows 60 requests per IP per 10 minutes, then answers 429. Each successful open adds one to `view_count` and stamps `last_viewed_at`.
- Responses carry `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer`; the page adds a `robots noindex` meta tag.
- Creating a link needs a company (`requireTenant`), the Contract Management permission, and a vendor who is paid on, or has a stint on, this contract.

## Deploy steps

1. Ship the API and console as usual.
2. Run the migration (it is already appended to `npm run migrate`, which `deploy.sh` runs before restarting the API):
   ```
   cd api && node src/migrate-gov-report-shares.js
   ```
   It is idempotent: it creates `gov_report_shares` with its unique token index, or adds anything missing.
3. Restart the API so the new routes and model load.
4. **No nginx change is needed** on hosts that already proxy `/duty` to the API: the public endpoint lives at `/duty/share/:token`, and the page `/s/:token` is served by the console SPA fallback like `/d/:code`.
5. Check: `npm run test:guard` and `npm run test:gov-reports` from `api/`.
