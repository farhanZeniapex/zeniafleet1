# ZENIA FINANCE — Financial ERP for the Transport Industry
*Mini Zoho Books + Tally + Fleet Accounting + GST + Transport Billing · captured 30 Jul 2026 from Yogesh's module list*

## The one architectural decision everything hangs on

**A double-entry journal with fleet dimensions.** Every journal line carries the account
PLUS the dimensions `vehicle_id · driver_id · client_id · vendor_id · contract_id ·
branch · state · service_type`. Cab-wise profit, driver-wise P&L, route-wise revenue,
cost-per-km, 250 reports — all become *queries over one table* instead of 250 features.
This is what makes the ERP buildable by a small team: the reports engine is a filter UI
over dimensioned journal lines, not 250 screens.

**The Zoho question (Yogesh must decide, before F2 ships):** Zoho Books is today's
statutory books (org 60032384610, ₹4.99 Cr invoiced, 99 customers). Recommended path:
**parallel run** — Zenia Finance generates and posts everything from trips automatically,
Zoho stays the books of record until Zenia closes one clean GST period end-to-end
(invoice → GSTR-1 working → payment → recon), then cut over at a quarter boundary.
Never run two sources of truth silently: during parallel run, Zenia marks itself "shadow".

## What ALREADY exists (do not rebuild)

| Vision item | Where it lives today |
|---|---|
| Bookings (corporate/airport/rental/outstation/gov, own+vendor cab) | Corporate Booking Management + Fleet Ops + Gov workspaces |
| Auto pricing (distance, night, min-km/day, driver bata, extra km/hr, state-wise) | fare engines + contracted rate cards (Patel Annexure-A live) |
| Digital duty slip (GPS, live photo, odometer, signatures, OTP, timestamps) | /d/:code driver page — live-photo-only since 30 Jul |
| Rate cards, contracts, credit limits, docs (PAN/GST/agreements) | Clients & Contracts + docstore (S3) |
| Quotations (state rates, wizard, convert-to-client) | Sales Engine |
| Vendor payout bifurcation (₹/km both sides, flat, save-to-master) | Assign confirm + Pay driver flow |
| Customer payments (mode, reference, receipts logic) | Receive payment + ledger modal |
| Zoho invoice pull + customer matching + PDF format parity | R6 + TM4 cross-matching |
| Bank statement import + credit matching | TM3 importer (govt contracts — generalize in F5) |
| Duty-slip/invoice PDFs, settlement sheets, logbook PDF | VE5/VE8 document generators |
| WhatsApp/Email engine + scheduler + opt-out | Notification Center (N1–N5) — automation spine |
| Profit analytics w/ filters, client/guest 360, aging seeds | Corporate workspace |
| Multi-tenant, roles, entitlements, portal | Platform layer + client.zeniafleets.com |
| Driver daily-km logbook | VE5 Digital Logbook |

## Build phases (each shippable alone, in order)

**F1 · Accounting spine** — chart of accounts (transport template: cab assets, FASTag,
driver advances, GST ledgers…), double-entry journal with dimensions, posting rules that
subscribe to EXISTING events (trip billed → Dr Receivable / Cr Revenue+GST; payment →
Dr Bank / Cr Receivable; payout → Dr Vendor cost / Cr Bank…), day/cash/bank book, ledger
views, trial balance, P&L, balance sheet. Opening balances via import.
*Everything else posts INTO this. Nothing ships after it that doesn't post.*

**F2 · GST invoice engine** — invoice document model: series & numbering per branch/GSTIN,
tax invoice / bill of supply / proforma / credit & debit notes / advance & final,
SAC 9964/9966, place-of-supply logic, **RCM (cab hire to body corporate = recipient
pays — decides whether YOUR invoices carry tax at all per client)**, round-off,
lock-after-filing, revision history, consolidated & monthly invoices auto-built from
trips/contracts, the cab-specific templates (airport, 8/80, 12/120, outstation, GeM,
monthly hiring, vehicle-wise statement). PDF matches the Zoho format already reverse-built.

**F3 · Receivables & collection** — receipts against invoices, advances, partials,
customer TDS (they deduct 194C — track certificate vs booked), aging buckets, customer
statements, auto reminders w/ escalation via Notification Center, WhatsApp/email delivery.

**F4 · Purchases & expenses** — vendor bills (fuel, tyres, repairs, insurance, FASTag,
permits, salary, office/AWS/ads…), recurring expenses, vendor TDS deducted by us,
payables aging, driver wallet (advance / earnings / penalty / settlement), input GST
capture per bill for ITC.

**F5 · Banking & reconciliation** — bank accounts, statement import (generalize TM3),
auto-match against receipts/payments/expenses, UPI & gateway feeds, cheque tracking,
unreconciled exceptions queue. FASTag & fuel-card recon = same matcher, different feed.

**F6 · GST returns** — GSTR-1 working (B2B/B2C/HSN-SAC summary) straight from F2 data,
GSTR-3B working (output vs ITC from F4), 2B JSON import + purchase recon + mismatch
report, RCM register, JSON/Excel export in portal-upload format, period lock on filing.

**F7 · Fleet costing & ledgers** — vehicle P&L (revenue per km, cost per km, EMI,
depreciation schedule), driver P&L, vendor ledger & performance — mostly dimension
REPORTS over F1 plus depreciation/EMI posting rules. Inventory-lite (tyres, batteries,
spares issue-to-vehicle) hangs off this.

**F8 · Reports & MIS engine** — one parameterized report framework (pick dimensions,
period, group-by → table/graph/PDF/Excel), the named report catalogue configured on top,
scheduled MIS delivery via the N4 scheduler (daily/weekly/monthly to WhatsApp/email).

**F9 · Automation chains** — wire the full loop: trip → duty slip → invoice → posting →
reminder → receipt → recon, auto vendor settlements from completed trips, auto payroll
from driver ledger, recurring invoices from contracts.

**F10 · E-invoice & e-way (external)** — IRN JSON per schema, e-way bill data export.
Live IRP integration needs a GSP account — export-file first, API later.

## Ground rules
- Every phase posts to F1 or it doesn't merge.
- Same stack (Express/MySQL/React in the Zenia shell) — new workspace "Finance".
- Statutory correctness beats feature count: F2+F6 reviewed against a real GSTR-1
  filed from Zoho for the same month before any cutover.
- The 250-report list is a CATALOGue for F8's framework, not 250 tickets.
