# Notification engine — what was built, and how to switch it on

**Shipped 2026-07-23.** N1–N5 of `NOTIFICATIONS_FLOW.md`. Everything below is running
locally and verified by `npm run test:notify` (50 assertions, all passing).

**Nothing is being sent yet.** Every channel ships in `dry_run`: messages render, the
outbox fills, and nothing leaves the building. Turning that off is a deliberate act and
it needs one thing only you can provide — a ZeniaChat API key. See §5.

---

## 1. The shape

```
  module route handler
        │  emit(req, "fleet.driver_assigned", { entity, hints, direct, vars })
        ▼
  1. catalogue    known event? which variables may it publish?
  2. rules        channels, recipients, delay, quiet hours — tenant DATA, not code
  3. recipients   roles → real contacts FROM THE MASTERS
  4. render       {{named}} merge fields → subject + body
  5. outbox       one row per (recipient × channel) — the ledger
  6. driver       zeniachat | smtp | http_template | mock
```

`emit()` never throws into its caller. A booking must not fail because a template has a
typo in it — that failure belongs in the outbox, which is where someone would look.

## 2. What exists

| | |
|---|---|
| **Events** | **135** across **65 modules**, 73 priority-1, 78 with a live producer |
| **Default templates** | 91, seeded per tenant, every variable checked against the catalogue |
| **Tables** | `notif_events` `notif_templates` `notif_rules` `notif_providers` `notif_outbox` `notif_optouts` |
| **Drivers** | `zeniachat` (WhatsApp) · `smtp` (email, hand-rolled on node:net/tls, no new dependency) · `http_template` (Interakt / 11za / SMS gateway) · `mock` |
| **Sweeps** | 12, every 6 h — driver & vehicle documents, pickup reminders, enquiry follow-ups, corporate & government invoice ageing, bank guarantees, contract expiry, tender deadlines, unassigned trips, subscriptions |
| **Queue** | drains every 60 s; 5 retries at 1 m → 5 m → 15 m → 1 h → 4 h |
| **UI** | Enterprise Core › Platform › Notification Center — Overview · Events · Templates · Outbox · Providers · Team · Opt-outs |

The spec said 122 events; the catalogue holds 135. The difference is not scope creep —
the spec's tables combined rows like "trip_started / trip_completed" that are two
separate events, and a handful (refund processed, expense rejected, API key revoked,
bid result) needed splitting to carry different variables.

## 3. Producers wired

Emitting today, from the modules that actually run:

- **Website** — `fleet.enquiry_created` (every fare search), `fleet.booking_confirmed`
  (from `materialiseBooking`, so both the browser callback and the Razorpay webhook
  safety net are covered by one emit)
- **Fleet Ops** — `fleet.driver_assigned`, `fleet.trip_completed`,
  `fleet.payment_received`, `fleet.booking_cancelled` (carries the policy, not just the
  number), `fleet.refund_processed` (fired from `/refunds/:id/refresh` — the UTR is the
  point of the message and it does not exist until the bank moves the money)
- **Corporate** — `corp.trip_assigned` and `corp.trip_closed` **replace the two
  hardcoded automations**; plus `corp.client_onboarded`, `corp.invoice_generated`,
  `corp.vendor_payment_made`, `fleet.driver_payout_made`
- **Enterprise Core** — `core.customer_created`, `core.vendor_onboarded`

`trip_notifications` is folded into `notif_outbox`; the Pipeline's automation panel
still reads the same shape, so it did not need a rewrite.

## 4. Decisions worth knowing

**Time-critical vs quiet hours.** Quiet hours default to 21:30–08:00 IST, but 30 events
are marked time-critical and ignore them. A driver allotted at 22:00 for a 06:00 pickup
must be told at 22:00. Quiet hours exist to stop a document reminder waking someone at
2 a.m., not to withhold the phone number of the cab arriving at dawn. This was caught by
the test suite, not by review.

**Skips are rows, not silence.** `skipped_no_contact`, `skipped_optout`,
`skipped_dedupe`, `skipped_no_template` are all outbox rows with a plain-English reason.
"Why didn't the vendor get it" always has an answer.

**Recipients come from the masters.** A driver's phone is read from Driver Master, not
from whatever the emitting module had lying around. Producers may pass a `direct`
contact only where no master row exists — a website enquiry is a phone number and a form,
not a customer account, and inventing a master row to have somewhere to read from would
be worse than saying so.

**Internal roles honour RBAC.** Notifying `ops` about an invoice notifies users whose
role can actually open Invoices. The Team tab shows who that resolves to.

**Named in the editor, positional on the wire.** Templates use `{{driver_name}}`;
`variable_map` converts to Meta's `{{1}}`,`{{2}}` at send. A template referencing a
variable its event does not publish is **refused at save**, with the offending names.

**Credentials are sealed.** A pasted API key is AES-256-GCM encrypted (`secretbox.js`)
and never returned by the API — a UI only ever learns `secret_set: true`. The sealing key
is `NOTIFY_SECRET_KEY`, falling back to `JWT_SECRET`; rotating `JWT_SECRET` makes stored
credentials unreadable and the provider has to be re-authorised, which is the safe
direction to fail in.

## 4a. Proven against a real ZeniaChat (2026-07-23)

The `zeniachat` driver was run end-to-end against a live ZeniaChat instance (the local
dev stack on :4000), not just written to the contract. `npm run test:zeniachat` — **18/18**
— mints an API key on ZeniaChat, wires the Fleet Ops provider to it, and confirms:

- `x-api-key` alone resolves the workspace (no `x-workspace-id` needed) — the driver's
  core assumption, verified;
- the connection check lists approved templates (auth + `templates:read` scope);
- Fleet Ops can list and **bind** to an approved ZeniaChat template;
- going live refuses without a credential and accepts with one;
- a real send leaves the driver and reaches ZeniaChat's `/messages` endpoint, and the
  outbox records `provider = zeniachat`;
- the provider is returned to `dry_run` so nothing is left armed.

**The one thing dry-run cannot catch, and this did:** Meta refuses a template send whose
positional value count differs from the bound template's `{{n}}` count. The proof send
came back *"This template needs 1 variable value(s), got 8"* — the Fleet Ops
`driver_assigned` template sends 8 values, the sample ZeniaChat template had 1 body
parameter. That error is correctly non-retryable, and it is now surfaced **at bind time**:
the Templates editor shows each ZeniaChat template's parameter count and warns on a
mismatch before you ever send. **Consequence for go-live:** the Meta-approved template you
bind to must have the same body-parameter count as the Fleet Ops template
(`driver_assigned` 8, `booking_confirmed` 13, `booking_cancelled` 8…), OR trim the Fleet
Ops template's variables to match a simpler approved template. The UI makes the number
you need impossible to miss.

## 5. Switching WhatsApp on — the only steps left

Everything else is done. These need you, because they involve credentials I do not
create or type.

1. **In ZeniaChat** (`http://65.2.146.64`), Settings › API keys → create a key with the
   `messages:send`, `messages:read` and `templates:read` scopes. It is shown once.
2. **In Zenia Fleets**, Enterprise Core › Notification Center › **Providers** → WhatsApp
   → Configure. Paste the key, confirm the ZeniaChat URL, **Save**, then **Test
   connection**. A healthy result reads *"Connected · N approved templates available"*.
3. **Bind the templates.** WhatsApp refuses free text outside the customer's 24-hour
   window, so each WhatsApp template needs an approved ZeniaChat template id. In
   Templates, open a WhatsApp template — the **WhatsApp template binding** section lists
   your approved ZeniaChat templates with their parameter counts and one-click Bind. Pick
   one whose parameter count **equals** the count shown for this template (a green pill
   means it matches; amber means it will be rejected). The positional order shown under
   the preview (`{{1}}=…`) is the order to give Meta when you author the template.
4. **Send a test** to your own number from any template. In dry-run it will say plainly
   that it did not send.
5. **Only then** switch WhatsApp to `live` on the Providers tab. It refuses to go live
   without a credential.

Email is the same flow with SMTP host/port/user/password.

Optional, for push delivery receipts instead of polling: in ZeniaChat, Webhooks → add
`https://fleets.zeniafleets.com/hooks/zeniachat` subscribed to `message.status` and
`message.received`, then set `ZENIACHAT_WEBHOOK_SECRET` on the Fleets server to the
endpoint secret ZeniaChat generates. Until then the poller does the same job on a timer.
`message.received` also catches STOP replies and records the opt-out.

## 6. Environment

```
ZENIACHAT_URL=http://65.2.146.64          # optional, this is the default
ZENIACHAT_API_KEY=zk_…                    # optional — the console can store it sealed instead
ZENIACHAT_WEBHOOK_SECRET=…                # only for push receipts
SMTP_PASSWORD=…                           # optional — same, the console can store it
NOTIFY_SECRET_KEY=…                       # optional; falls back to JWT_SECRET
NOTIFY_SCHEDULER=off                      # only to disable the sweeps/queue on a second box
SLIP_BASE_URL=https://slip.pulpitcabs.com
```

## 7. Not built

- **N6 producers** for Employee Transport (12 events) and Vehicle Rental (11) — those
  modules land in Phase D. Their events, templates and rules are already catalogued so
  wiring them is an `emit()` call each, not a design exercise.
- **Cascades.** `notif_rules.steps` holds the schema for the four primitives (delay,
  channel set, stop condition, escalation) and `flow_step` is on every outbox row, but
  the multi-step runner is not written. Single-step rules cover all 73 priority-1 events.
- **Interakt / 11za bridge** (task #42) — untouched by design. Production pulpitcabs.com
  still runs those, and this engine does not interfere with either.
