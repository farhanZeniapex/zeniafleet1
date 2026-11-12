# Zenia — Notification & WhatsApp Integration: the deep flow

**Status:** BUILT — N1 through N5 shipped 2026-07-23. See `NOTIFICATIONS_BUILT.md`
for what exists, how to switch a channel live, and where it differs from this plan.
**Owner module:** `core_notif` — Enterprise Core › Platform › Notification Center.
**Written:** 2026-07-23. **Provider decision:** ZeniaChat (Zenia's own WhatsApp Cloud
platform), not Interakt or 11za — see §1.

---

## 0. The one rule

**Modules do not send messages. Modules emit events.**

Today `corporate.js` builds message rows by hand inside the route handler — five
`push(...)` calls with the subject string baked into the code. That is fine for one
module and unmaintainable for seventy-four. Every new channel, every template tweak,
every "can we also WhatsApp the vendor" becomes a code change and a deploy.

So the flow inverts:

```
  module route handler
        │
        │  emit(req, "corp.trip_assigned", { trip, client, driver })
        ▼
  ┌─────────────────────────────────────────────────────────────┐
  │ NOTIFICATION CENTER  (core_notif)                           │
  │                                                             │
  │  1. event catalogue   → is this a known event? what vars?   │
  │  2. tenant rules      → which channels, which recipients,   │
  │                          delay, quiet hours, on/off         │
  │  3. recipient resolve → roles → real contacts FROM MASTERS  │
  │  4. template render   → {{merge}} fields → subject + body   │
  │  5. outbox write      → one row per (recipient × channel)   │
  │  6. provider driver   → whatsapp | email | sms | mock       │
  └─────────────────────────────────────────────────────────────┘
        │
        ▼
   delivery receipts → outbox.status → console + analytics
```

Four consequences worth stating, because they are the reason for the design:

1. **Recipients come from the masters, never from the emitting module.** A driver's
   phone lives in Driver Master. If Government Contracts wants to WhatsApp a driver it
   resolves `driver_id → master → phone`. This is Phase B's law applied to messaging:
   change the number once, every channel follows.
2. **The outbox is the ledger.** "Did the customer get the invoice?" is answered by a
   row, not by a log line. Analytics, retries and the audit trail all read the same table.
3. **Rules are data, not code.** Turning off "SMS on trip start" for one tenant is a
   toggle, not a deploy.
4. **Dry-run is the default.** A new tenant's providers start in `dry_run`: everything
   renders, everything is written to the outbox, nothing leaves the building. You flip
   to live per channel when the templates are approved.

---

## 1. WhatsApp reality check (this shapes the schema)

Business-initiated WhatsApp is not email. The constraints are not ours, they are Meta's,
and a template designer that ignores them produces templates that can never be sent.

| Constraint | Consequence for the schema |
|---|---|
| Business-initiated messages **must use a pre-approved template** | `notif_templates.provider_template_name` + `approval_status` |
| Templates have a **category**: utility / marketing / authentication | `category` column; marketing needs opt-in, utility does not |
| **24-hour service window** — free-form replies only within 24h of a customer message | `notif_outbox.window_state`; outside it, template-only |
| Variables are **positional** (`{{1}}`, `{{2}}`) at the provider, named for humans | store named body + an ordered `variable_map` |
| **Opt-out is legally binding** | `notif_optouts` per (tenant, contact, category) — checked before every send |
| Per-number **quality rating & throughput tiers** | outbox needs `attempts`, `scheduled_at`, backoff |
| Delivery is asynchronous | provider webhook → `sent → delivered → read → failed` |

Email has none of these, which is exactly why the same event must be able to take
different shapes per channel rather than one shared body.

**Provider decision (2026-07-23): ZeniaChat.**

Zenia Fleets sends its WhatsApp through **Zenia's own WhatsApp Cloud platform**, not
through Interakt or 11za. Three reasons, in order of weight:

1. **One inbox.** A customer's reply to "your driver is Suresh, GJ01AB1234" lands in the
   same ZeniaChat conversation the notification created. With a third-party sender the
   reply goes somewhere nobody is watching.
2. **Templates are already governed there.** ZeniaChat holds the Meta approval state, the
   24-hour window, the quality rating and the opt-out list. Duplicating any of that in
   Zenia Fleets would mean two systems disagreeing about whether a template may be sent.
3. **It is the product.** Pulpit runs on the platform Pulpit sells.

The adapter still has four drivers so this is a choice, not a cage: `zeniachat`
(WhatsApp), `smtp` (email), `http_template` (a generic poster that Interakt, 11za or an
SMS aggregator can be configured into), and `mock` (the default).

**What has NOT changed:** production pulpitcabs.com still uses **Interakt** for driver
payment flows and **11za** for the customer carousel, both fired outside this codebase.
Task #42 — bridging that automation — remains a prerequisite for the cutover, and this
engine does not touch either system.

---

## 2. Data model

```
notif_events        the catalogue — one row per emittable event (seeded, platform-wide)
notif_templates     tenant × event × channel × locale — the message itself
notif_rules         tenant × event — channels on/off, recipients, delay, quiet hours
notif_providers     tenant × channel — driver, credentials ref, from-identity, mode
notif_outbox        one row per message — the ledger (supersedes trip_notifications)
notif_optouts       tenant × contact × category — legally binding, checked every send
```

**`notif_events`** — `key`, `module_key` (joins the 74-module registry), `label`,
`description`, `trigger_kind` (`action` | `schedule` | `threshold`), `recipient_roles`
(JSON), `default_channels` (JSON), `variables` (JSON), `severity`.

**`notif_templates`** — `event_key`, `channel`, `locale`, `name`, `category`,
`subject` (email), `body` (with `{{named}}` merge fields), `header_media`, `buttons`
(JSON — WhatsApp CTA/quick-reply), `provider_template_name`, `approval_status`,
`variable_map` (JSON, named → positional), `status`, `version`.

**`notif_rules`** — `event_key`, `enabled`, `channels` (JSON), `recipient_roles` (JSON),
`delay_minutes`, `quiet_hours_start/end`, `dedupe_window_minutes`, `escalate_after_minutes`,
`escalate_to_role`.

**`notif_outbox`** — `event_key`, `template_id`, `channel`, `recipient_role`,
`recipient_name`, `recipient_contact`, `entity_type`, `entity_id` (what it's about —
trip, invoice, vehicle), `subject`, `body`, `status`, `provider`, `provider_message_id`,
`error`, `attempts`, `scheduled_at`, `sent_at`, `delivered_at`, `read_at`, `dedupe_key`.

`trip_notifications` migrates into `notif_outbox` — same shape plus event/entity/provider.

---

## 3. The inventory — every module, every trigger

`W` = WhatsApp · `E` = Email · `S` = SMS · `P` = in-app/push
**Pri**: 1 = ship first (revenue or safety), 2 = ship second, 3 = nice to have
**Now**: does the *emitting* module exist and run today?

### Fleet Ops (8 modules)

| Module | Event | Trigger | Recipients | Ch | Pri | Now |
|---|---|---|---|---|---|---|
| Enquiries | `fleet.enquiry_created` | website fare search | ops desk; customer | W E | 1 | ✅ |
| Enquiries | `fleet.quote_sent` | payment link generated | customer | W E S | 1 | ✅ |
| Enquiries | `fleet.enquiry_followup_due` | T+30m, still uncontacted | assigned ops | W P | 2 | ✅ |
| Bookings | `fleet.booking_confirmed` | payment captured | customer; ops | W E | 1 | ✅ |
| Bookings | `fleet.driver_assigned` | driver attached | customer; driver | W | 1 | ✅ |
| Bookings | `fleet.pickup_reminder` | T-2h | customer; driver | W S | 1 | ✅ |
| Bookings | `fleet.trip_started` / `fleet.trip_completed` | status change | customer | W | 2 | ✅ |
| Bookings | `fleet.booking_cancelled` | cancellation | customer; driver; ops | W E | 1 | ✅ |
| Drivers & Vehicles | `fleet.document_expiring` | T-30/15/7/1d on master expiry | driver/vendor; compliance | W E | 1 | ✅ |
| Drivers & Vehicles | `fleet.driver_blocked` | compliance state → bad | driver; ops | W | 1 | ✅ |
| Rate Cards | `fleet.rate_card_changed` | tariff edited | ops; accounts | E | 3 | ✅ |
| Settlements | `fleet.invoice_generated` | invoice raised | customer | E W | 1 | ✅ |
| Settlements | `fleet.payment_received` | payment posted | customer | W E | 1 | ✅ |
| Settlements | `fleet.payment_overdue` | T+3d past due | customer; accounts | W E | 1 | ✅ |
| Settlements | `fleet.driver_payout_made` | payout recorded | driver | W | 2 | ✅ |
| Commission Rules | `fleet.commission_posted` | commission booked | vendor/driver | W | 3 | ⬜ |
| Dashboard, Fare Simulator | — read-only, no events | | | | | |

### Corporate (12 modules)

| Module | Event | Trigger | Recipients | Ch | Pri | Now |
|---|---|---|---|---|---|---|
| Pipeline | `corp.trip_requested` | booking raised | travel desk (ack); ops | W E | 2 | ✅ |
| Pipeline | `corp.trip_assigned` | driver dispatched | driver; guest; travel desk | W E | 1 | ✅ **LIVE** |
| Pipeline | `corp.duty_slip_issued` | slip code minted | driver (slip link) | W | 1 | ✅ |
| Pipeline | `corp.trip_closed` | trip closed with KM | guest; travel desk | W E | 1 | ✅ **LIVE** |
| Pipeline | `corp.trip_awaiting_driver` | SLA breach, unassigned | ops; escalation | W P | 2 | ✅ |
| Clients & Contracts | `corp.client_onboarded` | **new customer created** | client admin; travel desk | W E | 1 | ✅ |
| Clients & Contracts | `corp.contract_expiring` | T-30d | account manager; client | E W | 1 | ✅ |
| Guests 360 | `corp.guest_first_trip` | first-ever trip | guest (welcome) | W | 3 | ✅ |
| Guests 360 | `corp.guest_feedback_request` | T+2h after drop | guest | W | 2 | ✅ |
| Invoicing | `corp.invoice_generated` | **invoice raised** | client accounts | E W | 1 | ✅ |
| Invoicing | `corp.invoice_overdue` | T+7/15/30d | client; accounts | W E | 1 | ✅ |
| Invoicing | `corp.payment_received` | receipt posted | client | W E | 1 | ✅ |
| Leads | `corp.lead_created` / `corp.lead_stage_changed` | pipeline move | owner | P W | 2 | ✅ |
| Leads | `corp.followup_due` | scheduled follow-up | owner | W P | 2 | ✅ |
| Quotations | `corp.quotation_sent` | quote issued | prospect | E W | 1 | ✅ |
| Quotations | `corp.quotation_accepted` | accepted | sales; ops | W P | 2 | ✅ |
| Quotations | `corp.quotation_expiring` | T-2d on validity | prospect; owner | W | 2 | ✅ |
| Calls & Visits | `corp.visit_scheduled` / `corp.visit_reminder` | schedule / T-1h | owner; client contact | W | 2 | ✅ |
| Vendor Recon | `corp.vendor_statement_ready` | statement generated | vendor | W E | 1 | ✅ |
| Vendor Recon | `corp.vendor_payment_made` | payout with UTR | vendor | W | 1 | ✅ |
| Rate Cards | `corp.rate_card_shared` | shared with client | client | E | 3 | ✅ |
| Dashboard, State Rates, Profit Analytics | — no events | | | | | |

### Government Contracts (11 modules)

| Module | Event | Trigger | Recipients | Ch | Pri | Now |
|---|---|---|---|---|---|---|
| Tender Pipeline | `gov.tender_deadline_near` | T-3d / T-1d | bid owner; management | W E | 1 | ✅ |
| Tender Pipeline | `gov.bid_submitted` / `gov.bid_result` | submission / outcome | bid team | W E | 2 | ✅ |
| Contracts | `gov.contract_awarded` | award recorded | ops; finance; vendors | W E | 1 | ✅ |
| Contracts | `gov.contract_expiring` | T-60/30d | contract owner | E W | 1 | ✅ |
| Contracts | `gov.deployment_due` | vehicles due on site | vendor; ops | W | 2 | ✅ |
| Clients & Departments | `gov.dept_contact_added` | contact added | contact (intro) | E | 3 | ✅ |
| Vendor Management | `gov.vendor_enrolled` | enrolment approved | vendor | W E | 2 | ✅ |
| Vendor Management | `gov.vendor_doc_expiring` | T-30/7d | vendor; compliance | W E | 1 | ✅ |
| Driver Management | `gov.driver_enrolment_approved` | enrolled on contract | driver; vendor | W | 2 | ✅ |
| Driver Management | `gov.driver_verification_expiring` | police verification T-30d | driver; vendor; compliance | W E | 1 | ✅ |
| Vehicle Management | `gov.vehicle_deployed` | deployment created | vendor; dept officer | W E | 2 | ✅ |
| Vehicle Management | `gov.vehicle_doc_expiring` | **from Vehicle Master** | vendor; compliance | W E | 1 | ✅ |
| Digital Logbook | `gov.logbook_submitted` | monthly submission | dept officer | E | 1 | ✅ |
| Digital Logbook | `gov.km_over_limit` | KM > contract cap | ops; dept officer | W E | 1 | ✅ |
| Billing & Invoicing | `gov.invoice_generated` | invoice raised | dept accounts | E W | 1 | ✅ |
| Billing & Invoicing | `gov.invoice_overdue` | T+30d (govt terms) | dept; finance | E W | 1 | ✅ |
| Payments & Recon | `gov.payment_received` | receipt | finance | E P | 2 | ✅ |
| Payments & Recon | `gov.deduction_applied` | penalty/deduction | vendor; finance | W E | 1 | ✅ |
| Bank Guarantee / FD | `gov.bg_expiring` | T-45/15d | finance; management | W E | **1** | ✅ |
| Bank Guarantee / FD | `gov.fd_maturing` | T-15d | finance | E W | 1 | ✅ |
| Dashboard | — no events | | | | | |

> `gov.bg_expiring` is the highest-consequence event on the platform. A lapsed bank
> guarantee can forfeit a contract. It gets two channels and an escalation rule.

### Employee Transport (8 modules) — the heaviest WhatsApp workload

| Module | Event | Trigger | Recipients | Ch | Pri | Now |
|---|---|---|---|---|---|---|
| Control Tower | `etms.trip_delayed` | ETA slip | employee; transport desk | W | 1 | ⬜ |
| Employee Master | `etms.employee_onboarded` | employee added | employee (welcome + app link) | W E | 2 | ⬜ |
| Roster & Shifts | `etms.roster_published` | roster published | all rostered employees | W | 1 | ⬜ |
| Roster & Shifts | `etms.shift_changed` | shift edited | affected employee | W | 1 | ⬜ |
| Route Planning | `etms.route_changed` | route edited | affected employees | W | 2 | ⬜ |
| Cab Allocation | `etms.cab_allocated` | cab + driver assigned | employee | W | **1** | ⬜ |
| Cab Allocation | `etms.no_show` | employee absent at pickup | employee; desk | W | 2 | ⬜ |
| Dispatcher Tower | `etms.driver_arriving` | T-10m / geofence | employee | W S | 1 | ⬜ |
| Dispatcher Tower | `etms.boarded` / `etms.dropped` | OTP scan | employee; desk | W | 2 | ⬜ |
| Transport Billing | `etms.monthly_invoice` | cycle close | client accounts | E W | 1 | ⬜ |
| SOS & OTP Boarding | `etms.otp_boarding` | boarding OTP | employee | W S | **1** | ⬜ |
| SOS & OTP Boarding | `etms.sos_raised` | panic button | security; desk; emergency contact | W S P | **1** | ⬜ |

> `etms.sos_raised` is the only event that must ignore quiet hours, ignore dedupe,
> fan out to every channel at once, and escalate if unacknowledged.

### Vehicle Rental (7 modules)

| Module | Event | Trigger | Recipients | Ch | Pri | Now |
|---|---|---|---|---|---|---|
| Reservations | `rental.booking_confirmed` | reservation confirmed | renter | W E | 1 | ⬜ |
| Reservations | `rental.pickup_reminder` | T-2h | renter | W | 1 | ⬜ |
| Agreements | `rental.agreement_ready` | e-sign link issued | renter | W E | 1 | ⬜ |
| Handover / Inspection | `rental.handover_done` | checklist + photos signed | renter | W E | 2 | ⬜ |
| Returns & Charges | `rental.return_reminder` | T-4h | renter | W S | 1 | ⬜ |
| Returns & Charges | `rental.return_charges` | extra km / fuel / damage | renter | W E | 1 | ⬜ |
| Returns & Charges | `rental.deposit_refunded` | refund processed | renter | W | 1 | ⬜ |
| Claims & Recovery | `rental.claim_raised` | damage claim | renter; insurer | E W | 2 | ⬜ |
| Claims & Recovery | `rental.challan_received` | traffic fine linked | renter | W | 1 | ⬜ |
| Corporate Leasing | `rental.lease_invoice` / `rental.lease_expiring` | cycle / T-30d | lessee | E W | 2 | ⬜ |
| Availability Calendar | — no events | | | | | |

### Enterprise Core (28 modules)

| Module | Event | Trigger | Recipients | Ch | Pri | Now |
|---|---|---|---|---|---|---|
| Live Tracking | `core.geofence_breach` / `core.overspeed` | telematics | ops; driver | W P | 2 | ⬜ |
| Live Tracking | `core.panic` | driver panic | ops; security | W S P | 1 | ⬜ |
| **Vehicle Master** | `core.vehicle_doc_expiring` | insurance/PUC/fitness/permit/tax | owner or vendor; compliance | W E | **1** | ✅ |
| **Driver Master** | `core.driver_doc_expiring` | licence / badge / police verification | driver; compliance | W E | **1** | ✅ |
| Fleet Master | `core.fleet_capacity_alert` | utilisation threshold | ops | P E | 3 | ✅ |
| Vendor Master | `core.vendor_onboarded` | vendor created | vendor (welcome + portal) | W E | 2 | ✅ |
| Vendor Master | `core.vendor_doc_expiring` | agreement / GST / PAN | vendor; compliance | W E | 1 | ✅ |
| **Customer Master** | `core.customer_created` | **new customer** | customer (welcome); sales owner | W E | **1** | ✅ |
| Customer Master | `core.customer_kyc_pending` | GSTIN / docs missing | customer; accounts | W E | 2 | ✅ |
| Pricing & Fares | `core.tariff_changed` | rate edited (changes live quotes) | ops; accounts | E W | 1 | ✅ |
| Accounting & GL | `core.period_closed` | month close | accounts | E | 3 | ⬜ |
| **Billing & Invoices** | `core.invoice_generated` | **invoice raised** | customer | E W | **1** | ⬜ |
| Billing & Invoices | `core.invoice_overdue` | ageing buckets | customer; accounts | W E | 1 | ⬜ |
| Billing & Invoices | `core.credit_note_issued` | credit note | customer | E W | 2 | ⬜ |
| Payments | `core.payment_received` | receipt posted | customer | W E | 1 | ⬜ |
| Payments | `core.payment_failed` | gateway failure | customer; accounts | W | 1 | ⬜ |
| Payments | `core.payout_released` | vendor/driver payout | vendor; driver | W | 1 | ⬜ |
| Expense Management | `core.expense_submitted` | claim raised | approver | W P | 2 | ⬜ |
| Expense Management | `core.expense_approved` / `_rejected` | decision | claimant | W | 2 | ⬜ |
| Fuel Management | `core.fuel_anomaly` | mileage drop / odd fill | ops; driver | W | 2 | ⬜ |
| Maintenance | `core.service_due` | km or date threshold | driver; workshop | W | 1 | ⬜ |
| Maintenance | `core.job_card_closed` | job done | ops; driver | W | 2 | ⬜ |
| Maintenance | `core.breakdown_reported` | breakdown | ops; driver; customer if on-trip | W S | 1 | ⬜ |
| Inventory | `core.stock_low` | reorder level | procurement | P E | 2 | ⬜ |
| Procurement | `core.po_raised` / `core.po_approved` | PO lifecycle | vendor | E W | 2 | ⬜ |
| Procurement | `core.grn_received` | goods received | vendor; accounts | E | 3 | ⬜ |
| CRM | `core.lead_assigned` / `core.followup_due` | assignment / schedule | owner | W P | 2 | ⬜ |
| Compliance | `core.compliance_breach` | vehicle or driver → blocked | ops; owner; vendor | W E | **1** | ✅ |
| Documents & OCR | `core.document_uploaded` / `_rejected` | OCR result | uploader | P W | 3 | ✅ |
| Workflow Engine | `core.approval_requested` | any approval step | approver | W P | 1 | ⬜ |
| Workflow Engine | `core.approval_granted` / `_denied` | decision | requester | W P | 1 | ⬜ |
| **Notification Center** | *owns this system* — templates, rules, outbox, providers, test-send | | | | | ⬜ |
| Analytics & BI | `core.report_ready` | async report done | requester | E P | 3 | ⬜ |
| Reports Engine | `core.scheduled_report` | daily / weekly digest | subscribed roles | E W | 2 | ⬜ |
| AI & Automation | `core.anomaly_detected` | model flag | ops | P W | 3 | ⬜ |
| API Center | `core.api_key_created` / `_revoked` | key lifecycle | tenant admin | E | 2 | ⬜ |
| API Center | `core.webhook_failing` | N consecutive failures | tenant admin | E W | 2 | ⬜ |
| Audit Logs | `core.security_event` | new-device login, role change | tenant admin | E W | 1 | ⬜ |
| Subscription & Billing | `core.plan_limit_near` | e.g. 45/50 cabs used | tenant admin | W E | 1 | ✅ |
| Subscription & Billing | `core.plan_invoice_due` / `core.plan_expiring` | billing cycle | tenant admin; billing contact | E W | 1 | ✅ |
| Roles & Access | `core.user_invited` | user created | new user (set password) | E W | 1 | ✅ |
| Roles & Access | `core.role_changed` | role reassigned | user; tenant admin | E | 2 | ✅ |
| Overview | — read-only | | | | | |

### Totals

| Workspace | Modules | Modules emitting | Events |
|---|---|---|---|
| Fleet Ops | 8 | 6 | 16 |
| Corporate | 12 | 9 | 21 |
| Government Contracts | 11 | 10 | 20 |
| Employee Transport | 8 | 8 | 12 |
| Vehicle Rental | 7 | 6 | 11 |
| Enterprise Core | 28 | 25 | 42 |
| **Total** | **74** | **64** | **122** |

Ten modules emit nothing at all — every dashboard, the Fare Simulator, State Rate
Master, Profit Analytics, Availability Calendar and Core Overview. They are read
surfaces. Saying so explicitly is part of the inventory: it means 64 modules need a
producer, not 74.

**Priority 1 events: 48.** That is the shippable first cut — every one of them is
either revenue (invoice, payment, quote), safety (SOS, panic, breakdown), or
compliance (document expiry, bank guarantee).

---

## 4. Recipient roles → where the contact comes from

The resolver is the part that makes this honest. A role is not a contact; it is a
*question asked of the masters*.

| Role | Resolved from | Master |
|---|---|---|
| `customer` | `customers.phone` / `.email` | Customer Master |
| `guest` / `traveller` | trip.guest_phone → `customers` by phone | Customer Master |
| `employee` | `etms_employees.phone` | Employee Master |
| `driver` | `fleet_drivers.phone` | **Driver Master** |
| `vendor` | `vendors.contact_phone` | **Vendor Master** |
| `travel_desk` | `customer_contacts` where `role='travel_desk'` | Customer Master |
| `dept_officer` | `customer_contacts` where segment `government` | Customer Master |
| `accounts` (client side) | `customer_contacts` where `role='accounts'` | Customer Master |
| `ops` / `compliance` / `sales_owner` / `approver` | `admin_users` filtered by `role_key` | Roles & Access |
| `tenant_admin` | `admin_users` where role is_admin | Roles & Access |
| `emergency_contact` | `etms_employees.emergency_phone` | Employee Master |

Two rules fall out of this and both matter:

- **A role that resolves to nobody is a silent failure.** The outbox records a
  `skipped_no_contact` row rather than nothing, so "why didn't the vendor get it"
  has an answer.
- **Internal roles honour RBAC.** Notifying `ops` means notifying users whose role
  grants that module — the same `role_grants` matrix Phase C enforces. A user who
  can't open Billing shouldn't be told about invoices.

---

## 5. Custom flows

A "flow" is a rule row plus optional follow-up steps — deliberately not a general
workflow engine, because 90% of what fleets need is: *send this, wait, if nothing
happened send that, then escalate.*

```
  event  →  [delay]  →  channel cascade  →  [wait for outcome]  →  escalate
```

Worked example — `corp.invoice_overdue`:

| Step | When | Channel | Recipient | Stop if |
|---|---|---|---|---|
| 1 | due + 1d | W | client accounts | invoice paid |
| 2 | due + 7d | W + E | client accounts + travel desk | invoice paid |
| 3 | due + 15d | E | client admin, cc account manager | invoice paid |
| 4 | due + 30d | P | internal: escalate to management | — |

Worked example — `etms.sos_raised` (the opposite shape):

| Step | When | Channel | Recipient | Notes |
|---|---|---|---|---|
| 1 | immediate | W + S + P | security, transport desk | ignores quiet hours |
| 2 | immediate | W + S | employee's emergency contact | ignores opt-out (safety) |
| 3 | +2 min unacknowledged | P + W | escalation role | repeats until acked |

The rule engine therefore needs exactly four primitives: **delay**, **channel set**,
**stop condition** (a predicate on the source entity), and **escalation**. Anything
more elaborate belongs in Workflow Engine (`core_flow`), which can emit its own events
into this system.

---

## 6. Templates

Stored per event × channel × locale, so the same event can be terse on WhatsApp and
full on email. Merge fields are named in the editor and mapped to positional at send.

```
Event:     corp.trip_assigned
Channel:   whatsapp        Category: utility        Locale: en
Provider template: trip_assigned_v3        Approval: approved

  Hi {{guest_name}}, your cab for {{trip_date}} is confirmed.
  {{vehicle_model}} · {{vehicle_number}}
  Driver {{driver_name}} · {{driver_phone}}
  Reporting {{reporting_time}} at {{pickup_address}}
  Duty slip: {{slip_url}}

  [ Track trip ]  [ Call driver ]
```

Variables come from the event catalogue, so the editor can offer them rather than
letting someone type `{{drivr_name}}` and discover it at send time. **Validation
refuses to save a template that references a variable the event doesn't publish** —
that single check is what stops a template library rotting.

Three tenant-level defaults keep it consistent: brand header media, footer/signature,
and locale fallback chain (e.g. `hi` → `en`).

---

## 7. Build phases

| Phase | Scope | Depends on |
|---|---|---|
| **N1** | Schema + event catalogue seed (122 events) + `emit()` dispatcher + `mock` driver + outbox | — |
| **N2** | Notification Center UI: catalogue browser, template editor with variable validation, rules matrix, outbox log with filters, **test-send** | N1 |
| **N3** | Wire priority-1 producers in **live** modules: Fleet Ops (16), Corporate (21 — migrating the 2 hardcoded ones), Government (20), Core masters + compliance + subscription | N1 |
| **N4** | Scheduler for `trigger_kind = schedule/threshold`: document expiry sweeps, invoice ageing, pickup reminders, BG expiry, contract expiry | N1, N3 |
| **N5** | Real providers: `smtp` driver, `http_template` driver (Interakt / 11za / Zenia configurable), delivery webhooks, opt-out handling, retry + backoff | N2 |
| **N6** | Producers for modules that don't exist yet — Employee Transport (12), Vehicle Rental (11), the static Core modules (Phase D) | Phase D |

N1–N4 are buildable today against live modules. N5 needs a provider decision. N6
follows Phase D.

**Everything ships in `dry_run`.** The outbox fills, the console shows exactly what
*would* have gone out, and no message reaches a real customer until a provider is
configured and switched to live — deliberately, per channel.
