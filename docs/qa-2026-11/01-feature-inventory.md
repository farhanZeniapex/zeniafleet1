# ZeniaFleets 1.0.0-rc1: Feature inventory (what exists today)

Source of truth: repo `pulpit-fleet-ops` on Drive E (api/src/modules.js registry, routes, admin pages), verified by hitting every route group on the local build on 10 Nov 2026. Live platform: Box B 13.234.122.151 serves fleets.zeniafleets.com, client.zeniafleets.com, control.zeniafleets.com, admin.pulpitcabs.com, api.pulpitcabs.com. The retail website pulpitcabs.com books through api.pulpitcabs.com (ZeniaFleets API), confirmed from the live JS bundle.

Status key: REAL = wired end to end and exercised. PARTIAL = screen exists but part of the flow is missing. MOCK = screen shows hard-coded numbers. STUB = placeholder page.

## Platform numbers
| Item | Count |
|---|---|
| Workspaces | 8 |
| Entitled modules | 94 |
| Admin screens | about 115 |
| API endpoints | 827 |
| Notification events declared / emitted / templated | 158 / 65 / 63 |
| Surfaces | Ops console, Client portal, Control Center, Public duty slip, Rider portal, Website funnel, ETMS driver + employee apps, ETMS vendor page (not deployed) |

## 1. Fleet Ops (retail bookings from pulpitcabs.com) - 11 modules
| Module | Status | What it does |
|---|---|---|
| Dashboard | REAL | Dispatch counts by status, revenue today (settlement rows only), enquiry funnel |
| Enquiries (visitors) | REAL | Every website quote becomes an enquiry with a v2 fare snapshot; active/past by travel date; junk-phone filter |
| Booking Management | REAL | Bookings list/filters/detail, PATCH, assign driver + cab, re-assign, un-assign, complete, cancel with slab refund, refunds approve/settle/reject, payment settlement, pay driver, history |
| Drivers & Vehicles (legacy) | REAL | Legacy CRUD plus availability |
| Rate Cards (36 states) | REAL | Per-km, local base km, allowances, GST; GJ base, RJ reviewed; cloned cards flagged provisional |
| Fare Simulator | REAL | Same engine as website (verified identical on 7 combos) |
| Invoices & Settlements | REAL | Settlement ledger, driver payouts |
| Commission Rules | STUB | Placeholder page |
| Promo Codes | REAL | Builder with validation (dup, 150 percent, expiry, length), usage limit, cap, disable |
| Business Inquiries | REAL | Website business form into CRM lead with dedupe note |
| Vendor Registrations | REAL | Partner (add_partner) leads |

Public website funnel: get_trip_fare, quote_only (local / rental / outstation one way and round trip, route override, fixed city, default card), apply_coupon, book_now, mirror_stage, createOrder, verify_payment (Razorpay HMAC), razorpay_webhook, add_partner, business_inquiry, visitors_trip_fare.

## 2. Corporate (B2B cab contracts) - 12 modules
| Module | Status | What it does |
|---|---|---|
| Dashboard, Profit Analytics, Margin, Receivables | REAL | KPIs, margin per trip, receivables ageing, client statement |
| Bookings Pipeline (TRP codes) | REAL | Stages assign_pending, assigned, on_trip, awaiting_slip, completed, billed, settled, cancelled; duty types airport / rental (local packages 8h/80km, 12h/120km) / outstation (300 km per day floor, allowance per day, night halt); multi-day legs |
| Assign | REAL | Driver (existing or new by phone), vehicle, driver amount; creates random duty slip code; notifies driver, guest, desk |
| Duty slip (public, no login) | REAL | Open with GPS, start/end odometer per day, add day, charges (toll/parking/other with receipt photo), guest signature, rating; locks after sign-off; "no receipt, no charge" at bill time; PDF |
| Close and Bill | REAL | Close recomputes final billing; per-trip bill allots PF (proforma) number, posts trip cost journal, strikes unreceipted charges |
| Invoicing | REAL | Consolidated tax invoice (CGST/SGST split, IRN-ready fields), proforma, lock, cancel, receive, PDF; billable list by client |
| Clients & Contracts, Rate Cards (per client per state) | REAL | Client master, contracted rate cards, copy rate cards |
| Guests 360 | REAL | Guest history |
| Leads Pipeline, Quotations, Calls & Visits, State Rate Master | REAL | Sales engine: kanban, quotations, convert to client |
| Vendor Reconciliation | REAL | Vendor bills, recon, vendor statement public link |
| Pay driver / receive payment | REAL | Payments against trips, settled status |

## 3. Employee Transport (ETMS) - 8 modules
| Module | Status | What it does |
|---|---|---|
| Employee Master | REAL | Sites, employees, CSV import |
| Roster & Shifts | REAL | Shifts, roster lines, generate, publish, leaves |
| Route Planning | PARTIAL | Nav entry reuses Cab Allocation page; no routing API |
| Cab Allocation | REAL | Trips, assign (driver/vehicle eligibility checks: blocked, expired DL/PSV/insurance/PUC), night escort rule for women first/last, dispatch |
| Dispatcher Tower | REAL | Start, OTP boarding, no-show with wait window, drop, end, GPS ingest |
| Transport Control Tower | REAL | Live map, alerts (overspeed, halt), ack, night board, replay |
| SOS & OTP Boarding | REAL | SOS raise/ack/resolve, escorts |
| Transport Billing | PARTIAL | Monthly run per client with per-trip + per-km + GST and cost-centre split; rate card typed on page; vendor payouts computed but not saved |
Apps: ETMS driver app and employee app APIs (OTP login, duty today, start/end, board, no-show, GPS, panic, not-coming). ETMS vendor page exists in repo but is not deployed.

## 4. Government Contracts (GeM) - 11 modules
| Module | Status | What it does |
|---|---|---|
| Dashboard, Tender Pipeline | REAL | Overview, tenders with document pack and stages (conversion to contract not implemented) |
| Contract Management | REAL | GEMC contracts, tenure/EMD, billing day, document pack, Money card, Terms (penalty/SLA/deliverable/term/checklist) |
| Money spine | REAL | Contract > Cycle (END-month label from billing day) > Invoice (gross, IT-TDS, GST-TDS, net) > Payouts (salary advance / salary / PF / core / penalty with 1 percent TDS) > margin, invested open |
| Billing & Invoicing (gov bills) | REAL | Bill pack, submit, paid with UTR |
| Payments & Recon | REAL | Archive of the migrated flat sheet (735 invoices, 1,693 payouts), reconciles to the paisa |
| Reports | REAL | Collections, Payouts, P&L, Exposure, JSON and CSV with safe escaping |
| Clients & Departments, Vendor / Driver / Vehicle Management | REAL | Masters and deployments |
| Digital Logbook | REAL | Entries per deployment, attendance per cycle, sheet |
| Bank Guarantee / FD | REAL | BG register with expiry status |

## 5. Vehicle Rental - 7 modules
| Module | Status | What it does |
|---|---|---|
| Availability Calendar, Rate cards, Locations, Compliance, Team, Settings | REAL | Vehicles listed for rent, rate plans (daily/weekly/monthly, km caps, extra km/hour, deposit, GST) |
| Reservations | REAL | Quote (tiers verified exact), booking with idempotency, double-booking and customer-overlap checks, status machine, cancel, KYC, eligibility, desk, ops board |
| Rental Agreements | REAL | OTP e-sign by renter (office cannot sign) |
| Handover / Inspection | REAL | Gates: KYC verified, agreement, photos, odometer; deposit hold |
| Returns & Charges | REAL until settle | Return gates, extra km / fuel / damage reconciliation exact; extension with conflict check; settlement step crashes (see problems) |
| Claims & Recovery | PARTIAL | Read-only list |
| Corporate Leasing | PARTIAL | Relabelled inquiries, no lease entity |

## 6. Enterprise Core - 28 modules
REAL: Overview, Live Tracking, Vehicle / Driver / Fleet / Vendor / Customer masters (with documents and expiries), Pricing & Fares, Notification Center, Roles & Access (users, roles, grants; self-promotion blocked), Subscription & Billing, Company / White-label / Security settings, Documents (upload with sniffing, 10 MB cap, traversal neutralised).
PARTIAL: Compliance (expiry list live, KPIs are literals).
MOCK (16): Accounting & GL, Billing & Invoices, Payments, Expense Management, Fuel Management, Maintenance, Inventory, Procurement, CRM, Documents & OCR, Workflow Engine, Analytics & BI, Reports Engine, AI & Automation, API Center, Audit Logs. These show fixed numbers and their buttons do nothing.

## 7. Finance - 11 modules
REAL: Overview (trial balance, P&L, balance sheet tie), Invoices (reads corporate invoices only), Receivables, Expenses (with TDS, pay, recurring), Driver Wallet, Banking (import, auto-match, Settlement Book export), GST (GSTR-1 CSV, 3B, RCM register, lock period, 2B recon), Chart of Accounts, Journal (balanced only), Ledger, Statements, Zoho Books mirror (815 invoices; push gated).

## 8. Apps - 6 modules
REAL: App Console (live counts), Partner Registrations, Drivers, Vehicles, Riders, Rider Bookings (reuse of Fleet Ops / Core screens). Rider portal rider.pulpitcabs.com (email OTP, hashed, rate limited). Unified OTP login /auth/v1 for driver / employee / vendor identities.

## Cross-cutting
- Multi-tenancy: tenant from JWT; Control Center (separate platform realm, 8h token) creates tenants with plan entitlements (starter = 39 of 94 modules), suspends (immediate 403 even for old tokens), reactivates. Host-based routing exists but is switched off; website and rider funnel are hard-wired to tenant 1 (Pulpit).
- Branding by host (ZeniaFleets default vs Pulpit on pulpitcabs hosts).
- Notifications: 158 events, rules per tenant, templates per channel (WhatsApp via ZeniaChat, email via SMTP, SMS via 2Factor OTP-only plus generic HTTP adapter), opt-out with STOP webhook, dedupe, quiet hours (IST), retry with backoff, manual hold gate, delivery log, test send with dry run, encrypted provider secrets.
- Security verified: unauthenticated API 401, OTP debug leak closed, CORS refuses foreign origins, SQL parameterised, Razorpay HMAC with timing-safe compare, tenant scoping on admin/client/notification reads, login lockout on the admin door.
