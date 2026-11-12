# ZeniaFleets launch readiness verdict (10 Nov 2026)

## Verdict
Not ready to sell to outside fleet companies today. Ready for a controlled pilot after the 12 P0 fixes, the request-hang fix, the demo tenant and the SMS go-live path. The core engines (fares, money spine, ledgers, tenancy, notifications) are sound. The gaps are guards and glue: state machines, caps, validation, and a few one-line bugs with large consequences.

## Per-workspace readiness
| Workspace | Verdict | Why | Must fix before selling |
|---|---|---|---|
| Fleet Ops (retail) | Pulpit-only. Not multi-tenant yet | Fare engine and funnel are solid and live on pulpitcabs.com; booking state machine and payout race are weak; website funnel is hard-wired to tenant 1 | P0-1, P0-10, P0-12, P1-2 to P1-5; host routing for a second website |
| Corporate | Sellable after fixes. Best demo | Full flow works: booking, assign, duty slip, PDFs, invoices, portal isolation | P0-2, P0-3, P0-4, P0-5, P1-9, P1-10 |
| Government Contracts | Internal use now; sellable after P1 | Math and reports reconcile exactly; display and validation bugs | P0-6, P1-6 to P1-8, migration cleanup |
| Employee Transport | Beta | Operational flows work incl. safety rules; billing and OTP holes | P0-8, P0-9, P1-16 |
| Vehicle Rental | Not sellable | Everything up to return works; settlement crashes so no invoice can ever be issued | P0-7, then P2 rental items |
| Enterprise Core | Masters sellable; 16 modules must be hidden or labelled | Roles, masters, documents, notifications real; 16 modules are mock | Hide or label mock modules; P1-12, P1-13 |
| Finance | Sellable for ledger and GST; invoice register fragmented | Statements tie, GST reconciles | P1-11, P1-14, unify invoice registers |
| Apps | Driver duty slip sellable; ETMS apps beta; no driver cancel | Public slip works; no fleet/corporate driver app beyond the slip | P0-11, P1-15, driver decline endpoint |
| Multi-tenant platform | Control Center sellable | Realm separation, suspension, entitlements verified | P1-18 demo tenant; headers; platform login at tenant door |
| Notifications | Engine sellable; SMS blocked | Pipeline, isolation and secrets verified | P1-17 |

## Demo readiness
- Client side (client.zeniafleets.com): demo-able after the booking-hang fix (P1-1) and a demo tenant (P1-18). Script: login, see trips, download duty slip and invoice PDF, raise a booking, cancel, message the desk.
- Vendor side: there is no vendor portal for Fleet Ops or Corporate. Be honest in the demo: vendor master, vendor bills, reconciliation, payout register and the public vendor statement link. The ETMS transporter page exists in code but is not deployed and has the OTP hole (P0-11).
- Internal side (fleets.zeniafleets.com, control.zeniafleets.com): demo-able on a demo tenant. Do not demo on the Pulpit tenant (real customers and GSTINs).

## Production checks to do today (no code)
1. On Box B, confirm the API runs with NODE_ENV=production and RAZORPAY_ALLOW_MOCK unset (P0-10). If not, every website visitor can create PAID bookings for free.
2. Confirm SLIP_BASE_URL on Box B or create the DNS record for slip.pulpitcabs.com (P1-10).
3. Set NOTIFY_SECRET_KEY in the production env so provider keys do not depend on the JWT secret.
4. Rotate the seeded admin password and set a real ops email (ops emails currently skip as no contact).

## Suggested order of work
1. One-line fixes with big payoff (half a day total): P0-7 rental settle, P0-9 OTP null, P0-12 coupon tenant, P0-6 gross > 0, P1-1 express-async-errors, P1-11 GST default, P1-10 slip URL.
2. Money guards (2 days): P0-1 payout atomic update, P0-5 invoice GST per line and override >= 0, P1-3 caps, P1-4 mark-paid, P1-8 gov duplicates and TDS range.
3. State machines (3 days): P0-2 corporate transitions, P1-2 retail guards and re-assign release, P0-8 ETMS guards, P1-16 rental cancel/deposit guards.
4. Public slip hardening (1 day): P0-4, P1-15 phone masking, media size cap, rate limit.
5. Billing consistency (2 days): P0-3 one quote input, P1-9 proforma document and portal invoice list.
6. Go-to-market blockers (3 days): P1-17 SMS DLT fields and MSG91 driver, hold gate default, P1-18 demo tenant and demo hosts, hide 16 mock modules, security headers, platform login refused at tenant door.
7. Government data cleanup (2 days): P1-6, P1-7, migration normalisation.

## Version for launch
All packages are at 0.1.0 with no changelog. Proposed: ZeniaFleets 1.0.0-rc1 (build 10 Nov 2026) for the pilot, 1.0.0 when the P0 and P1 lists are closed.
