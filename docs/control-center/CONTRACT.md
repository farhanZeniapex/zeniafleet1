# ZeniaFleets Control Center: build contract

Internal back office for ZeniaFleets staff (the SaaS company). Pulpit and every other
customer are tenants. Served at `control.zeniafleets.com` (same admin SPA bundle; the
host lands on `/zenia`). Blueprint: https://claude.ai/artifact/KEc7rd2NWYr6tVJ3Dbsonj

## Hard rules (every agent)

1. **Nothing changes for existing tenants.** No data migration that alters existing rows'
   values, no change to fares, rate cards, quotes, website.js, carousel, notification sends,
   or billing amounts. New columns get defaults that reproduce today's behaviour
   (existing tenants = `account_type: "paying"`, never auto-suspended, never downgraded).
2. **Additive only.** New tables via `src/schema-sync.js` `ensureSchema` style or plain
   `Model.sync()` (create-if-missing). NEVER `sync({ alter: true })`.
3. **No em dashes or en dashes** anywhere (code comments, copy, docs). Use commas, colons
   or full stops.
4. Every new admin route must pass `npm run test:guard` (api). `/platform/*` is already
   `@open` in `modules.js` ROUTE_MAP and gated in `routes/platform.js` lines 25-30.
5. Money is integer rupees in the DB (existing billing engine convention). GST 18%.
6. Plain-language UI copy, written for staff: verbs on buttons ("Start trial", "Add lead"),
   errors say what to do.
7. Do not touch the colour/theme work (theme/brand.js, tokens.css, ledger.css,
   SettingsWhiteLabel theme card). The Control Center has its own scoped CSS.

## File ownership (parallel agents must stay inside their lane)

| Lane | Owns (create/edit) | May read |
|---|---|---|
| Backend | `api/src/models/platform_*.js`, `api/src/models/tenant_site_keys.js`, `api/src/models/demo_batches.js`, `api/src/routes/platform-control.js` (new), `api/src/services/pricebook.js` (new), `api/src/services/demo-data.js` (new), `api/src/services/tenant-onboard.js` (new), `api/src/migrate-control-center.js` (new), `api/src/test-control-center.js` (new); targeted edits to `routes/platform.js`, `db.js`, `routes/intake.js`, `routes/core.js` (subscription self-grant), `routes/notify.js` + `services/notify/secretbox.js` (secret_env allowlist), `routes/admin.js` (realm check, suspended-tenant login), `package.json` migrate chain, `index.js` (widget mount) | everything |
| Frontend | `admin/src/pages/control/**` (new), `admin/src/pages/platform/ZeniaShell.jsx`, minimal route lines in `admin/src/App.jsx` | everything |
| Docs | `admin/src/pages/control/docs-content.js` only | everything |
| Security audit | nothing (read-only report) | AWS account (read-only CLI), repo |

## API (all under `/admin/v1/platform`, platform sign-in only)

Auth: `POST /admin/v1/auth/platform_login` gives a token with `realm:"platform"`.
Backend must make `/platform/*` refuse tokens whose `realm !== "platform"`.

### Home
`GET /home` returns
```json
{ "kpis": { "mrr": 0, "arr": 0, "paying": 0, "trials_active": 0, "trials_ending_7d": 0,
            "pipeline_value": 0, "won_this_month": 0, "won_mrr_this_month": 0,
            "leads_this_month": 0, "conversion_pct": 0 },
  "funnel": [ { "stage": "new", "label": "New", "count": 0 } ],
  "follow_ups_due": [ { "lead_id": 1, "company": "", "next_action_at": "", "owner": "" } ],
  "trials_ending": [ { "tenant_id": 1, "name": "", "trial_ends_at": "", "days_left": 0 } ],
  "onboarding_stuck": [ { "tenant_id": 1, "name": "", "progress": 40, "days_since_start": 9 } ],
  "unpaid_invoices": [ { "id": 1, "tenant": "", "number": "", "total": 0, "days_overdue": 0 } ] }
```

### Sales
Stages (ordered): `new, contacted, demo, trial, proposal, won, lost`.
Sources: `website, referral, whatsapp, inbound_call, outbound, event, partner, other`.

Lead object:
```json
{ "id": 1, "company": "ABC Travels", "contact_name": "", "phone": "", "email": "",
  "city": "", "state": "", "fleet_size": 25, "segment": "taxi|travel_agency|rental|etms|gov|corporate|other",
  "workspaces": ["fleet_ops","finance"], "source": "website", "stage": "new",
  "owner": "staff email", "value_monthly": 2934, "quote": null,
  "next_action_at": null, "next_action": "", "last_activity_at": null,
  "lost_reason": null, "tenant_id": null, "notes": "", "created_at": "", "updated_at": "" }
```
- `GET /sales/leads?stage=&q=&owner=&segment=` returns `{ leads: [Lead] }`
- `POST /sales/leads` (company required) returns `{ lead }`
- `GET /sales/leads/:id` returns `{ lead, activities: [Activity], tenant: {id,name,slug}|null }`
- `PATCH /sales/leads/:id` any lead field incl. `stage`; moving to `lost` requires `lost_reason`. Returns `{ lead }`
- `DELETE /sales/leads/:id` only when no tenant linked
- `POST /sales/leads/:id/activities` `{ kind: call|whatsapp|email|meeting|demo|note, summary, outcome?, next_action_at?, next_action? }` returns `{ activity, lead }`
  Activity: `{ id, lead_id, kind, summary, outcome, by, at }`. Stage changes are logged automatically as `kind:"stage"`.
- `POST /sales/leads/:id/quote` body = quote request (below); stores result on `lead.quote`, sets `value_monthly`. Returns `{ quote, lead }`
- `POST /sales/leads/:id/start-trial` `{ slug, tenant_name?, admin_name, admin_email, trial_days?: 14, demo_data?: true, workspaces?: [] }`
  creates tenant (trial) + first admin with a generated one-time password, seeds notify templates,
  optional demo data, links lead, moves lead to `trial`. Returns `{ tenant_id, slug, admin_email, temp_password, lead }`.
  `temp_password` is returned ONCE and never stored in plain text.
- `GET /sales/board` returns `{ stages: [ { key, label, count, value_monthly, leads: [Lead] } ] }`

### Pricing
Price book document:
```json
{ "currency": "INR", "gst_pct": 18,
  "free_tier": { "label": "Starter", "cabs": 5, "users": 2, "trips": 100, "workspaces": ["fleet_ops"] },
  "workspaces": [
    { "key": "fleet_ops", "label": "Fleet Ops", "base_monthly": 999, "included_units": 10,
      "unit": "cab", "unit_label": "cab", "included_note": "10 cabs, 3 users",
      "slabs": [ { "upto": 50, "price": 129 }, { "upto": 200, "price": 99 }, { "upto": null, "price": 79 } ],
      "extras": [], "active": true }
  ],
  "bundles": [ { "key": "operator", "label": "Operator", "workspaces": ["fleet_ops","finance"],
                 "base_monthly": 1999, "included_units": 10, "unit": "cab", "slab_from": "fleet_ops", "note": "" } ],
  "terms": { "annual_free_months": 2, "trial_days": 14,
             "setup": { "assisted": 4999, "migration": 9999, "onsite_from": 25000, "assisted_free_on_annual": true },
             "passthrough_note": "" },
  "updated_at": "", "updated_by": "" }
```
Seed values = the blueprint's temporary price list (section 02).
- `GET /pricing/book` returns `{ book }`
- `PUT /pricing/book` `{ book }` validated (non-negative ints, ascending slabs, last slab `upto:null`), audited. Returns `{ book }`
- `POST /pricing/quote` quote request:
  `{ "items": [ { "workspace": "fleet_ops", "units": 25 } ], "bundle": null, "cycle": "monthly|yearly", "setup": "none|assisted|migration" }`
  returns
  `{ "lines": [ { "label": "Fleet Ops base", "detail": "10 cabs included", "amount": 999 } ], "monthly": 2934, "yearly": 29340, "cycle": "monthly", "setup_fee": 0, "gst": 528, "first_invoice": 3462 }`
  Graduated slabs: units above `included_units` are priced slab by slab (upto is the cumulative unit count).

### Customers (tenant ops; existing `/tenants`, `/tenants/:id` stay as they are)
`GET /tenants` rows gain: `account_type, trial_ends_at, trial_days_left, onboarding_progress, lead_id`.
- `PATCH /tenants/:id/account` `{ account_type: paying|trial|demo|internal, status?: active|suspended, trial_ends_at? }` audited
- `POST /tenants/:id/trial/extend` `{ days }`
- `POST /tenants/:id/trial/convert` `{ plan_key? , quote? }` sets account_type paying; if `quote` given, subscription overrides = base_price quote.monthly, included_cabs, price_per_cab = marginal slab
- `GET /tenants/:id/onboarding` returns `{ steps: [ { key, label, done, detail, where } ], progress, owner, go_live_target, notes, started_at }`
  Steps computed from real data: admin_signed_in, branding, whatsapp, email, sms, first_vehicle, first_driver, first_trip_or_booking, first_duty_slip, website_connected, team_invited, demo_cleared, live.
- `PATCH /tenants/:id/onboarding` `{ owner?, go_live_target?, notes?, live?: true }`
- `GET /tenants/:id/integrations` returns `{ items: [ { key, label, status: "ok"|"warn"|"off", detail } ] }` (whatsapp, sms, email, maps, gps, website, payments, accounting, storage)
- `GET /tenants/:id/site-keys` returns `{ keys: [ { id, label, public_key, allowed_origins: [], active, uses, last_used_at, created_at } ], embed: "<script ...>" }`
- `POST /tenants/:id/site-keys` `{ label, allowed_origins: ["https://abc.in"] }`, `PATCH /site-keys/:keyId` `{ label?, allowed_origins?, active? }`, `DELETE /site-keys/:keyId`
- `GET /tenants/:id/demo` returns `{ batches: [ { id, workspaces, counts, created_at, created_by } ] }`
- `POST /tenants/:id/demo` `{ workspaces: [] }` seeds demo rows tagged in `demo_batches`; refused for account_type paying unless `{ force: true }`
- `DELETE /tenants/:id/demo` removes every row recorded in that tenant's demo batches

### Public
- `POST /intake/v1/inquiry` accepts `X-Site-Key` header (or `site_key` body). With a key: key must be active, request `Origin` must be in `allowed_origins` (exact scheme+host), tenant comes from the key. Without a key: today's behaviour unchanged.
- `GET /widget/v1/enquiry.js?key=zf_pk_...` returns a small self-contained JS that renders an enquiry form into `<div id="zf-enquiry"></div>` and posts to `/intake/v1/inquiry` with the key.

## Front end
Route `/zenia` renders the Control Center shell (left sidebar: Home, Sales, Customers,
Pricing, Onboarding and docs, Billing and audit). On host `control.*`, `/` redirects to
`/zenia`. Reuse `PlatformTenant.jsx` / `PlatformPlans.jsx` inside the new pages where useful.
Design reference lock: Dock workspace console (primary: tables with saved filters, 3-column
customer page with tabs, right side sheet), Default "engineered control panel" (one accent
only), ZeniaFleets logo palette: accent `#F94F10` for primary buttons and active nav only,
text `#191922`, canvas `#FBF9F6`, band `#F4F1EC`, border `#E4E1DC`. Status = dot + word.
Pipeline = stage columns with count and rupee total in each header (Attio/Marathon pattern).
Onboarding = checklist with progress bar (Doppler getting-started pattern).
