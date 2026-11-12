# One Platform: Data Inventory of the two ZeniaFleets production databases

Taken 2026-10-12 19:48 to 19:55 UTC (2026-10-13 01:18 IST). Read only: SELECT and SHOW statements, plus `uptime`, `df`, `free`, `node -v`, `systemctl is-active`, `pm2 jlist` (name and status), nginx `server_name` lines, env var NAMES. No writes, no restarts, no files written on either box, no secret values read or printed. All timestamps are UTC (both MySQL servers run `time_zone=SYSTEM`, system zone UTC).

| | Box A | Box B |
|---|---|---|
| Host | ubuntu@13.203.78.125 | ubuntu@13.234.122.151 |
| Domains (nginx server_name) | fleets.zeniafleets.com, client.zeniafleets.com, rider.pulpitcabs.com | admin.pulpitcabs.com, api.pulpitcabs.com |
| App | /opt/zenia-fleets/api, systemd `zenia-fleets-api` | /home/ubuntu/pulpit-newbox-final/backend/api, pm2 `pulpit-api` |
| Database | `zenia_fleets` | `fleet_ops` |

Blocked reads: **none**. Every read in this inventory ran.

---

## 1. Server facts

| Fact | Box A | Box B |
|---|---|---|
| Uptime | 81 days 13:40, load 0.08 / 0.02 / 0.01 | 35 days 01:19, load 0.04 / 0.01 / 0.00 |
| Root disk | 6.7G total, 6.1G used, **569M free (92%)** | 19G total, 3.8G used, 15G free (21%) |
| Memory | 908 MB total, 396 MB available; swap 2047 MB, **397 MB in use** | 3832 MB total, 2623 MB available; no swap |
| Node | v20.20.2 | v20.20.2 |
| MySQL | 8.4.11 (Ubuntu 26.04 package) | 8.0.46 (Ubuntu 24.04 package) |
| Process manager | `systemctl is-active zenia-fleets-api` = active | `pm2` pulpit-api = online |
| DB size | 21.1 MB, 167 tables | 23.0 MB, 145 tables |

### Env var names (values not read)

| Box A `/opt/zenia-fleets/api/.env` | Box B `.../backend/api/.env` |
|---|---|
| PORT, NODE_ENV, DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASS, JWT_SECRET, CORS_ORIGIN, GOOGLE_MAPS_KEY, RAZORPAY_MODE, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, TWOFACTOR_API_KEY, RIDER_PORTAL_URL, SALESIQ_BOT_TOKEN, AUTH_OTP_DEBUG | PORT, NODE_ENV, DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASS, JWT_SECRET, CORS_ORIGIN, RAZORPAY_MODE, DOC_STORAGE, GOOGLE_MAPS_KEY |

Names only on A: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, TWOFACTOR_API_KEY, RIDER_PORTAL_URL, SALESIQ_BOT_TOKEN, AUTH_OTP_DEBUG. Name only on B: DOC_STORAGE. Neither box has NOTIFY_SECRET_KEY, so each box seals provider secrets with a key derived from its own JWT_SECRET (see section 5).

`AUTH_OTP_DEBUG` is present on A. Its value was not read. Confirm it is off before any env moves to B.

### Schema difference

- A has every table B has, plus 22 tables B lacks: `admin_login_attempts` and 21 rental tables (`rental_alerts`, `rental_cancellation_rules`, `rental_compliance_docs`, `rental_duty_offers`, `rental_duty_push`, `rental_geofences`, `rental_gps_devices`, `rental_gps_pings`, `rental_identity_checks`, `rental_incidents`, `rental_locations`, `rental_loyalty_codes`, `rental_onboarding`, `rental_partners`, `rental_referrals`, `rental_settings`, `rental_settlement_runs`, `rental_user_locations`, `rental_vendor_wallet`, `rental_verifications`, `rental_wallet_ledger`).
- Columns only on A: `rental_inquiries.booking_id`, `.contacted_at`, `.vehicle_id`; `rental_maintenance.completed_at`, `.cost`; `rental_vehicle_conditions.pos_x`, `.pos_y`; `rental_vehicle_config.transmission`; `partner_onboarding.tenant_id`.
- Every other column on the 145 shared tables is identical in name and type.
- This matches what memory says: the Sprint 0 and rental R6/R7 code went to A on 2026-10-08/09 and not to B.

### Clone boundary

The last row that is identical on both boxes is `notif_outbox` id 4308 (created 2026-09-07 14:10:25). The first post-clone row on each box is id 4309: A at 2026-09-07 22:37:06, B at 2026-09-08 02:22:02. So the clone was cut between **2026-09-07 14:10 and 22:37 UTC**. In this document, "post-clone" means after 2026-09-07 14:10:26.

---

## 2. Tenants

### tenants (identical row content on both boxes)

| id | name | slug | plan | status | created_at | workspaces |
|---|---|---|---|---|---|---|
| 1 | Pulpit Mobility | pulpit | growth | 1 | 2026-07-23 07:08 | fleet_ops, corporate, corporate_live, gov_contracts, vehicle_rental, enterprise_core, finance |
| 2 | Skyline Cabs (Demo) | skyline | starter | 1 | 2026-07-23 07:08 | fleet_ops, enterprise_core, finance |
| 5 | Suvi | suvi | trial | 1 | 2026-07-24 09:29 | fleet_ops, enterprise_core, finance |

The same 3 tenants exist on both boxes, with the same ids. A row hash over every non-secret column matches on all 3.

### tenant_settings (columns checked first: domains, primary_domain, product_name, plus theme fields)

| Box | tenant | product_name | primary_domain | domains | maps_mode | maps key sealed | other | updated_at |
|---|---|---|---|---|---|---|---|---|
| A | 1 | (empty) | NULL | NULL | shared | no | primary_color #F94F10, powered_by 1, support_email set, extra NULL | 2026-10-09 05:09 |
| B | (no rows) | | | | | | | |

The only tenant_settings row is on A. It was created 2026-10-09, after the clone.

### tenant_subscriptions (identical on both; there is no `account_type` column)

| tenant_id | plan_key | status | payment_status | billing_cycle | updated_at |
|---|---|---|---|---|---|
| 1 | growth | active | paid | monthly | 2026-07-24 09:56 |
| 2 | starter | active | paid | monthly | 2026-07-23 10:49 |
| 5 | trial | trial | pending | monthly | 2026-07-24 09:29 |

---

## 3. Row counts per tenant (A and B side by side)

The `-` mark means the table has no tenant_id column. `n/a` means the table does not exist on that box. The `no tenant` columns hold the total for global tables, or rows whose tenant_id is NULL.

Notes on the requested table list:
- `rental_vehicles` does not exist on either box. The rental fleet lives in `rental_vehicle_config` and `rental_vehicle_state`, which are shown instead.
- The three `website_outstation_trip_fare*` tables have no tenant_id. They are global, so in practice they belong to Pulpit.

| Table | A t1 | B t1 | A t2 | B t2 | A t5 | B t5 | A no tenant | B no tenant |
|---|--:|--:|--:|--:|--:|--:|--:|--:|
| admin_users | 2 | 3 | 0 | 0 | 1 | 1 | 1 | 1 |
| roles | 5 | 5 | 5 | 5 | 1 | 0 | - | - |
| role_grants | 58 | 50 | 23 | 23 | 0 | 0 | - | - |
| entitlements | 88 | 88 | 50 | 50 | 62 | 62 | - | - |
| drivers | 206 | 205 | 0 | 0 | 0 | 0 | - | - |
| fleet_vehicles | 60 | 59 | 0 | 0 | 0 | 0 | - | - |
| fleets | 2 | 2 | 0 | 0 | 0 | 0 | - | - |
| vendors | 38 | 38 | 0 | 0 | 0 | 0 | - | - |
| customers | 57 | 57 | 0 | 0 | 0 | 0 | - | - |
| customer_contacts | 3 | 3 | 0 | 0 | 0 | 0 | - | - |
| corporate_trips | 40 | 0 | 0 | 0 | 0 | 0 | - | - |
| corporate_rate_cards | 297 | 0 | 0 | 0 | 0 | 0 | - | - |
| corporate_invoices | 4 | 0 | 0 | 0 | 0 | 0 | - | - |
| client_users | 4 | 0 | 0 | 0 | 0 | 0 | - | - |
| trip_bookings_offline | 6 | 8 | 0 | 0 | 0 | 0 | - | - |
| trip_bookings_offline_visitor | 335 | 671 | 0 | 0 | 0 | 0 | - | - |
| trip_bookings_offline_payment_settlement | 3 | 3 | 0 | 0 | 0 | 0 | - | - |
| fare_state_cards | 36 | 36 | 0 | 0 | 0 | 0 | - | - |
| coupon_code | 12 | 114 | 0 | 0 | 0 | 0 | - | - |
| business_inquiries | 5 | 5 | 0 | 0 | 0 | 0 | - | - |
| partner_onboarding | 0 | - | 0 | - | 0 | - | - | 0 |
| rider_users | 6 | 2 | 0 | 0 | 0 | 0 | - | - |
| rental_bookings | 0 | 0 | 0 | 0 | 0 | 0 | - | - |
| rental_vehicle_config | 0 | 0 | 0 | 0 | 0 | 0 | - | - |
| rental_vehicle_state | 0 | 0 | 0 | 0 | 0 | 0 | - | - |
| rental_rate_plans | 0 | 0 | 0 | 0 | 0 | 0 | - | - |
| rental_inquiries | 0 | 0 | 0 | 0 | 0 | 0 | - | - |
| rental_partners | 0 | n/a | 0 | n/a | 0 | n/a | - | n/a |
| gov_contracts | 68 | 0 | 0 | 0 | 0 | 0 | - | - |
| gov_tenders | 6 | 0 | 0 | 0 | 0 | 0 | - | - |
| etms_employees | 5 | 0 | 0 | 0 | 0 | 0 | - | - |
| etms_trips | 1 | 0 | 0 | 0 | 0 | 0 | - | - |
| crm_leads | 0 | 0 | 0 | 0 | 0 | 0 | - | - |
| money_ledger | 3379 | 3379 | 0 | 0 | 0 | 0 | - | - |
| fin_journals | 76 | 76 | 0 | 0 | 0 | 0 | - | - |
| zoho_invoices | 718 | 718 | 0 | 0 | 0 | 0 | - | - |
| platform_invoices | 1 | 0 | 0 | 0 | 0 | 0 | - | - |
| notif_templates | 133 | 129 | 113 | 109 | 113 | 109 | - | - |
| notif_rules | 158 | 149 | 158 | 149 | 158 | 149 | - | - |
| notif_outbox | 4725 | 6525 | 52 | 52 | 38 | 38 | - | - |
| notif_providers | 4 | 4 | 4 | 4 | 4 | 4 | - | - |
| notif_carousels | 0 | 1 | 0 | 1 | 0 | 1 | - | - |
| notif_events | 0 | 0 | 0 | 0 | 0 | 0 | 158 | 149 |
| documents | 289 | 289 | 0 | 0 | 0 | 0 | - | - |
| usage_meters | 12 | 9 | 3 | 3 | 3 | 3 | - | - |
| website_outstation_trip_fare | - | - | - | - | - | - | 111 | 111 |
| website_outstation_trip_fare_cities | - | - | - | - | - | - | 10 | 15 |
| website_outstation_trip_fare_fixed_cities | - | - | - | - | - | - | 7 | 7 |
| website_local_trip_fare | - | - | - | - | - | - | 39 | 38 |
| website_local_trip_fare_ranges | - | - | - | - | - | - | 39 | 38 |
| website_rental_trip_fare | - | - | - | - | - | - | 37 | 38 |
| website_rental_trip_fare_ranges | - | - | - | - | - | - | 110 | 108 |
| vehicle_types | - | - | - | - | - | - | 3 | 3 |
| plans | - | - | - | - | - | - | 7 | 7 |
| faqs_website | - | - | - | - | - | - | 2 | 2 |
| newsletter_subscribers | - | - | - | - | - | - | 12 | 12 |
| partner_leads | - | - | - | - | - | - | 71 | 71 |
| tenants | - | - | - | - | - | - | 3 | 3 |

Exact totals for the remaining A-only data (all tenant 1):

| Table | A | B |
|---|--:|--:|
| corporate_invoice_lines | 25 | 0 |
| corporate_trip_legs | 14 | 0 |
| corporate_trip_payments | 25 | 0 |
| client_messages | 1 | 0 |
| crm_state_rates | 72 | 0 |
| gov_payment_lines | 1722 | 0 |
| gov_driver_enrolments | 35 | 0 |
| gov_vehicle_deployments | 39 | 0 |
| gov_day_options | 10 | 0 |
| gov_contract_vendors | 1 | 0 |
| etms_rosters / gps_pings / audit_log / trip_stops | 10 / 18 / 5 / 3 | 0 |
| etms_alerts, escorts, shifts, sites, sos_events | 1 each | 0 |
| platform_invoice_lines | 1 | 0 |
| rental_cancellation_rules / rental_onboarding / rental_audit_log | 4 / 1 / 2 | table missing / missing / 0 |
| admin_login_attempts | 5 | table missing |

**Every other rental table is empty on A**: 0 rental bookings, 0 rental vehicles and 0 rate plans. Rental is schema plus settings only. There is no rental business data to move.

Identical totals on both boxes (matching row hashes): money_ledger 3379, sb_txns 3335, bank_payouts 3237, bank_txns 1472, zoho_invoices 718, documents 289, fin_journal_lines 185, fin_journals 76, customer_gst_registrations 37, fin_accounts 30, billing_audit 24, trip_slip_media 15, cancellation_policies 12, notif_optouts 6.

---

## 4. Freshness (tenant 1, or global for tables without tenant_id)

| Table (tenant 1 or global) | A max created | A max updated | B max created | B max updated | Latest write |
|---|---|---|---|---|---|
| admin_users | 2026-07-25 06:20 | 2026-08-25 12:16 | 2026-09-10 10:44 | 2026-09-10 10:44 | B |
| roles | 2026-07-23 07:08 | 2026-07-23 07:08 | 2026-07-23 07:08 | 2026-07-23 07:08 | same |
| role_grants | 2026-07-23 07:08 | 2026-07-23 07:08 | 2026-07-23 07:08 | 2026-07-23 07:08 | same |
| entitlements | 2026-08-24 20:36 | 2026-08-26 02:58 | 2026-08-24 20:36 | 2026-08-26 02:58 | same |
| drivers | 2026-10-08 11:55 | 2026-10-08 11:55 | 2026-09-03 09:06 | 2026-09-03 09:06 | A |
| fleet_vehicles | 2026-10-05 10:00 | 2026-10-05 10:00 | 2026-09-01 07:39 | 2026-09-01 07:39 | A |
| fleets | 2026-07-23 07:08 | 2026-07-23 07:08 | 2026-07-23 07:08 | 2026-07-23 07:08 | same |
| vendors | 2026-07-30 09:54 | 2026-07-30 09:54 | 2026-07-30 09:54 | 2026-07-30 09:54 | same |
| customers | 2026-08-26 03:02 | 2026-09-02 10:03 | 2026-08-26 03:02 | 2026-09-02 10:03 | same |
| customer_contacts | 2026-07-23 07:08 | 2026-07-23 07:08 | 2026-07-23 07:08 | 2026-07-23 07:08 | same |
| corporate_trips | 2026-09-03 09:05 | 2026-09-05 10:55 | - | - | A only |
| corporate_rate_cards | 2026-07-31 11:01 | 2026-07-31 11:01 | - | - | A only |
| corporate_invoices | 2026-09-02 10:03 | 2026-09-02 10:03 | - | - | A only |
| client_users | 2026-09-02 06:05 | 2026-09-02 06:05 | - | - | A only |
| trip_bookings_offline | 2026-09-01 08:09 | 2026-09-15 10:26 | 2026-10-08 07:27 | 2026-10-08 07:28 | B |
| trip_bookings_offline_visitor | 2026-10-10 08:32 | 2026-10-10 08:32 | 2026-10-12 18:28 | 2026-10-12 18:28 | B |
| trip_bookings_offline_payment_settlement | 2026-08-18 16:05 | 2026-08-18 16:05 | 2026-08-18 16:05 | 2026-08-18 16:05 | same |
| fare_state_cards | 2026-07-23 20:46 | 2026-09-10 12:02 | 2026-07-23 20:46 | 2026-09-19 08:30 | B |
| coupon_code | 2026-08-26 18:28 | 2026-08-26 18:28 | 2026-10-12 18:28 | 2026-10-12 18:28 | B |
| business_inquiries | 2026-08-24 03:07 | 2026-08-25 12:16 | 2026-08-24 03:07 | 2026-08-25 12:16 | same |
| partner_onboarding | - | - | - | - | empty on both |
| rider_users | 2026-10-05 09:27 | 2026-10-05 10:23 | 2026-08-19 09:16 | 2026-08-21 12:57 | A |
| gov_contracts | 2026-08-16 12:15 | 2026-08-16 12:15 | - | - | A only |
| gov_tenders | 2026-07-23 07:08 | 2026-07-23 07:08 | - | - | A only |
| etms_employees | 2026-08-26 03:02 | 2026-08-26 03:02 | - | - | A only |
| etms_trips | 2026-08-26 03:02 | 2026-08-26 03:02 | - | - | A only |
| money_ledger | 2026-08-16 12:16 | 2026-08-16 12:16 | 2026-08-16 12:16 | 2026-08-16 12:16 | same |
| fin_journals | 2026-09-05 10:55 | - | 2026-09-05 10:55 | - | same |
| zoho_invoices | 2026-07-23 16:05 | 2026-07-23 16:05 | 2026-07-23 16:05 | 2026-07-23 16:05 | same |
| platform_invoices | 2026-07-23 10:56 | 2026-07-23 10:56 | - | - | A only |
| notif_templates | 2026-10-08 20:11 | 2026-10-08 20:11 | 2026-08-23 18:31 | 2026-09-03 07:37 | A |
| notif_rules | 2026-10-08 20:11 | 2026-10-08 20:11 | 2026-08-05 16:18 | 2026-08-05 23:42 | A |
| notif_outbox | 2026-10-10 08:32 | 2026-10-10 08:32 | 2026-10-12 18:28 | 2026-10-12 18:28 | B |
| notif_providers | 2026-07-23 17:01 | 2026-08-22 19:16 | 2026-07-23 17:01 | 2026-09-08 19:02 | B |
| notif_carousels | - | - | 2026-09-08 04:10 | 2026-09-08 10:34 | B only |
| documents | 2026-08-07 10:48 | 2026-08-07 10:48 | 2026-08-07 10:48 | 2026-08-07 10:48 | same |
| usage_meters | 2026-10-05 07:55 | 2026-10-08 09:51 | 2026-09-01 08:26 | 2026-09-23 13:10 | A |
| website_outstation_trip_fare | 2026-07-23 20:46 | 2026-09-15 06:10 | 2026-07-23 20:46 | 2026-09-20 20:55 | B |
| website_outstation_trip_fare_cities | 2026-09-03 08:26 | 2026-09-10 12:06 | 2026-09-21 06:52 | 2026-09-21 06:54 | B |
| website_outstation_trip_fare_fixed_cities | 2026-09-01 11:11 | 2026-09-12 06:52 | 2026-09-01 11:11 | 2026-09-19 08:15 | B |
| website_local_trip_fare | 2026-09-12 07:15 | 2026-09-12 07:15 | 2026-09-01 08:53 | 2026-09-01 08:53 | A |
| website_local_trip_fare_ranges | 2026-09-12 07:15 | 2026-09-12 07:15 | 2026-09-01 08:53 | 2026-09-01 08:53 | A |
| website_rental_trip_fare | 2026-07-23 20:46 | 2026-09-10 11:43 | 2026-09-19 10:34 | 2026-09-19 10:39 | B |
| website_rental_trip_fare_ranges | 2026-07-23 20:46 | 2026-09-10 11:43 | 2026-07-23 20:46 | 2026-09-19 10:33 | B |
| vehicle_types | 2026-07-23 07:08 | 2026-09-01 08:44 | 2026-07-23 07:08 | 2026-09-01 08:44 | same |
| plans | 2026-07-23 10:49 | 2026-07-23 10:49 | 2026-07-23 10:49 | 2026-07-23 10:49 | same |
| faqs_website | 2026-07-23 07:08 | 2026-07-23 07:08 | 2026-07-23 07:08 | 2026-07-23 07:08 | same |
| newsletter_subscribers | 2026-08-23 05:08 | - | 2026-08-23 05:08 | - | same |
| partner_leads | 2026-08-23 07:51 | - | 2026-08-23 07:51 | - | same |
| tenants | 2026-07-24 09:29 | 2026-07-24 13:05 | 2026-07-24 09:29 | 2026-07-24 13:05 | same |

### Post-clone writes per box (rows created, or rows created before the clone and edited after it)

| Table | A new | A edited | B new | B edited | Reading |
|---|--:|--:|--:|--:|---|
| trip_bookings_offline_visitor | 3 | 0 | 339 | 0 | Website enquiries go to **B** (`source=web`, 2 to 20 a day through 2026-10-12). A got 1 SalesIQ enquiry (2026-10-10) and 1 with no source (2026-10-08) |
| trip_bookings_offline | 0 | 1 | 2 | 1 | Bookings on **B** (ids 739, 740). Booking 738 was cancelled on both boxes (A 2026-09-15, B 2026-09-08) |
| booking_history / booking_refunds | 1 / 0 | 0 | 6 / 1 | 0 | B |
| coupon_code | 0 | 0 | 102 | 12 | **B** only. B bulk-edited all 12 original coupons on 2026-09-15 and added 102 |
| promo_issuance | 0 | 0 | 101 | 1 | B |
| admin_users | 0 | 0 | 1 | 0 | B added one tenant 1 super admin (2026-09-10) |
| website_outstation_trip_fare | 0 | 6 | 0 | 71 | Both edited. B is later on all 71 differing rows |
| website_outstation_trip_fare_cities (route overrides) | 0 | 7 | 5 | 10 | Both edited. B is later on all 10, and B added 5 |
| website_outstation_trip_fare_fixed_cities | 0 | 7 | 0 | 2 | Both. See conflict C6 |
| website_local_trip_fare (+ranges) | 1 | 1 | 0 | 0 | **A only**. See conflict C5 |
| website_rental_trip_fare (+ranges) | 0 | 1 (+2) | 1 | 4 (+9) | B is later. B also removed range ids 81 and 84 |
| fare_state_cards | 0 | 1 | 0 | 2 | B is later |
| notif_providers | 0 | 0 | 0 | 2 | B (WhatsApp sender id, SMS driver to 2Factor) |
| notif_carousels | 0 | 0 | 3 | 0 | B only (the table is empty on A) |
| notif_outbox | 621 | 5 | 2421 | 0 | Both run the notification engine |
| notif_events / notif_templates / notif_rules | 9 / 12 / 27 | 149 / 5 / 0 | 0 | 0 | A: Sprint 0 catalogue re-seed on 2026-10-08 and template edits on 2026-09-17 |
| drivers | 1 | 0 | 0 | 0 | A (id 392, 2026-10-08) |
| fleet_vehicles | 1 | 1 | 0 | 0 | A (new id 232; id 231 edited on 2026-10-05) |
| rider_users / rider_otps / rider_logins | 4 / 15 / 1 | 0 | 0 | 0 | A (rider.pulpitcabs.com sign-ups on 2026-10-05) |
| roles | 1 | 0 | 0 | 0 | A (tenant 5 Super Admin role, 2026-10-08) |
| usage_meters | 3 | 0 | 0 | 3 | Both |
| tenant_settings | 1 | 0 | 0 | 0 | A (2026-10-09) |
| rental_cancellation_rules / rental_onboarding | 4 / 1 | 0 | n/a | n/a | A (2026-09-17) |
| admin_login_attempts | 5 | 0 | n/a | n/a | A. Console logins still happen on fleets.zeniafleets.com (last 2026-10-12 04:53, tenant 1) |
| etms_sos_events | 0 | 1 | 0 | 0 | A (edited 2026-10-09) |
| corporate_*, gov_*, client_*, crm_*, platform_* | 0 | 0 | 0 | 0 | **Dormant on A since 2026-09-05** (last corporate_trips update) |

**Where Pulpit writes today:**
- **B** takes website enquiries, bookings, coupons, rate-card edits (last on 2026-09-21) and live WhatsApp.
- **A** takes:
  - rider portal sign-ups;
  - the occasional driver or vehicle added through fleets.zeniafleets.com;
  - code-driven catalogue seeds;
  - the scheduled reminder emails;
  - stale vertical data that nobody has touched since 2026-09-05.

---

## 5. Messaging and integrations

### notif_providers (config fields limited to base_url, host, port, from/from_email, phone_number_id; secrets shown only as sealed yes/no)

| Box | Tenant | Channel | Driver | Mode | secret_env | Sealed | Config | Sender identity | Updated |
|---|---|---|---|---|---|---|---|---|---|
| A | 1 | email | smtp | live | - | yes | host smtp.zoho.in, port 465 | yogesh@pulpitcabs.com | 2026-08-05 |
| A | 1 | whatsapp | zeniachat | live | - | yes | base_url https://zeniaone.com, phone_number_id = a ZeniaChat cuid (cmt16y...), **not** the Meta id | - | 2026-08-22 |
| A | 1 | sms | mock | dry_run | - | no | - | - | 2026-08-09 |
| A | 1 | inapp | mock | live | - | no | - | - | 2026-08-05 |
| B | 1 | email | smtp | live | - | yes | host smtp.zoho.in, port 465 | yogesh@pulpitcabs.com | 2026-08-05 |
| B | 1 | whatsapp | zeniachat | live | - | yes | base_url https://zeniaone.com, phone_number_id 1206002589271404 (Meta id, PULPIT 501), config also has channel_cuid | - | 2026-09-08 |
| B | 1 | sms | twofactor | dry_run | - | no | base_url https://2factor.in/API/V1 | - | 2026-09-08 |
| B | 1 | inapp | mock | live | - | no | - | - | 2026-08-05 |
| A and B (same) | 2, 5 | email | smtp | dry_run | SMTP_PASSWORD | no | - | - | July |
| A and B (same) | 2, 5 | whatsapp | zeniachat | dry_run | ZENIACHAT_API_KEY | no | base_url http://65.2.146.64 | - | July |
| A and B (same) | 2, 5 | sms / inapp | mock | dry_run / live | - | no | - | - | July |

### Outbox in the last 30 days (tenant, channel, status)

| Box | Tenant 1 email | Tenant 1 WhatsApp |
|---|---|---|
| A | **sent 86** (last 2026-10-10), skipped_dedupe 100, skipped_no_contact 76, held 12 | **failed 64, sent 0**, skipped_no_contact 109, skipped_dedupe 80, held 8 |
| B | **failed 555** (last 2026-10-12), skipped_dedupe 81, skipped_no_contact 49, held 9, scheduled 3 | **delivered 289, read 39** (last 2026-10-12), failed 52, skipped_no_contact 225, skipped_dedupe 75, held 8, scheduled 2 |

Tenants 2 and 5 have no outbox rows in the last 30 days on either box.

What this means:
- **Email works only on A.** B's email secret is sealed with A's key and cannot be decrypted on B, so all 973 post-clone `fleet.enquiry_created` emails on B failed.
- **WhatsApp works only on B.** A's ZeniaChat key was rotated and A uses the cuid, not the Meta id.
- **Both boxes run the same scheduled reminders for tenant 1.** `core.vehicle_doc_expiring` and `core.driver_doc_expiring` fire on both. A also fires `corp.invoice_overdue` and `gov.contract_expiring`, because only A holds that data. Today the doc-expiry emails that reach anyone come from A.

### Other integrations stored in tables (metadata only)

| Integration | Box A | Box B |
|---|---|---|
| WhatsApp carousel (`notif_carousels`) | table exists, **0 rows** | 3 rows, one `cab_search` per tenant. Template `pulpit_cab_carousel_v2`, language en, 3 cards, fire_on_search on. Tenant 1 sender is 1206002589271404; tenants 2 and 5 have no sender. trigger_events: tenant 1 empty list, tenants 2 and 5 NULL |
| Zoho Books (`zoho_invoices`) | 718 rows, tenant 1, imported 2026-07-23 16:05 | the same 718 rows (identical) |
| Zoho / Razorpay / Interakt / SalesIQ config tables | none exist | none exist |
| Razorpay | env names only: RAZORPAY_MODE, KEY_ID, KEY_SECRET, WEBHOOK_SECRET | env name RAZORPAY_MODE only |
| 2Factor | env TWOFACTOR_API_KEY (OTP) | in the SMS notif_provider (twofactor, dry_run, not sealed). No env key |
| SalesIQ | env SALESIQ_BOT_TOKEN. 1 enquiry with `source=salesiq` (2026-10-10) | no env name |
| Maps | env GOOGLE_MAPS_KEY. tenant_settings maps_mode shared, no sealed tenant key | env GOOGLE_MAPS_KEY |
| Documents | 289 rows: 271 `s3`, 18 `local`. uploads dir 9.7 MB, 29 files | the same 289 rows. **The uploads directory is missing or empty (0 files)** |

---

## 6. A versus B comparison

### Row-level diff (row hash over all non-secret columns, joined on table and id)

Tables not listed match 100%.

| Table | Same | Differ | Only A | Only B |
|---|--:|--:|--:|--:|
| admin_users | 4 | 0 | 0 | 1 |
| booking_history | 12 | 1 | 0 | 5 |
| booking_refunds | 1 | 0 | 0 | 1 |
| coupon_code | 0 | 12 | 0 | 102 |
| drivers | 205 | 0 | 1 | 0 |
| entitlements | 193 | 7 | 0 | 0 |
| fare_state_cards | 34 | 2 | 0 | 0 |
| fleet_vehicles | 58 | 1 | 1 | 0 |
| notif_carousels | 0 | 0 | 0 | 3 |
| notif_events | 0 | 149 | 9 | 0 |
| notif_outbox | 4189 | 626 | 0 | 1800 |
| notif_providers | 10 | 2 | 0 | 0 |
| notif_rules | 447 | 0 | 27 | 0 |
| notif_templates | 342 | 5 | 12 | 0 |
| promo_issuance | 9 | 1 | 0 | 101 |
| rider_logins / rider_otps / rider_users | 4 / 155 / 2 | 0 / 1 / 0 | 1 / 15 / 4 | 0 |
| role_grants | 73 | 0 | 8 | 0 |
| roles | 10 | 0 | 1 | 0 |
| tenant_settings | 0 | 0 | 1 | 0 |
| trip_bookings_offline | 5 | 1 | 0 | 2 |
| trip_bookings_offline_visitor | 332 | 3 | 0 | 336 |
| usage_meters | 12 | 3 | 3 | 0 |
| website_local_trip_fare (+ranges) | 37 | 1 | 1 | 0 |
| website_outstation_trip_fare | 40 | 71 | 0 | 0 |
| website_outstation_trip_fare_cities | 0 | 10 | 0 | 5 |
| website_outstation_trip_fare_fixed_cities | 0 | 7 | 0 | 0 |
| website_rental_trip_fare | 33 | 4 | 0 | 1 |
| website_rental_trip_fare_ranges | 99 | 9 | 2 | 0 |
| all corporate_, gov_, etms_, client_, crm_state_rates, platform_ rows | 0 | 0 | all | 0 |

### Tenants on both

Tenants 1, 2 and 5 exist on both boxes with identical rows, subscriptions and workspaces. Neither box has any other tenant. Tenants 2 and 5 hold only config (roles, entitlements, notification seeds, usage meters, 52 and 38 old outbox rows). They have no operational data on either box.

### Tenant 1: newer on A

- Rider portal: 4 rider_users (ids 5 to 8, created 2026-10-05), 15 rider_otps, 1 rider_login.
- 1 driver (id 392, 2026-10-08) and 1 vehicle (id 232, 2026-10-05). Vehicle 231 was edited on A on 2026-10-05.
- Local fare: the Hatch card (id 24) has base_fare 600 on A (edited 2026-09-12) against 90 on B. A also has a Sedan local card (id 55, base 600, range 0 to 80 km) that B does not have.
- Notification catalogue: 9 new events, 12 new templates and 27 new rules (Sprint 0, 2026-10-08), plus 5 template edits (2026-09-17).
- tenant_settings row (2026-10-09), 4 rental cancellation rules and 1 rental onboarding row (2026-09-17).
- Scheduled reminder outbox rows (621 post-clone).

### Tenant 1: newer on B

- Website enquiries (336 new), bookings 739 and 740, booking_history 95 to 99, refund 8.
- Coupons (102 new, 12 edited) and promo_issuance (101 new).
- Rate cards: outstation default (71 rows), route overrides (10 edited, 5 new), fixed cities 46 and 52, rental fares and ranges, fare_state_cards 7 and 26.
- WhatsApp provider and SMS provider config, carousels, one admin user, and live WhatsApp outbox (2421 new rows).

### Data only on A (B has the tables but they are empty, unless noted)

- **Corporate:** trips 40, rate cards 297, invoices 4, invoice lines 25, trip legs 14, trip payments 25.
- **Client portal:** client_users 4, client_messages 1.
- **Gov:** contracts 68, payment lines 1722, driver enrolments 35, vehicle deployments 39, day options 10, tenders 6, contract vendors 1.
- **ETMS:** employees 5, rosters 10, gps pings 18, audit log 5, trip stops 3, and 1 each of trip, site, shift, escort, alert and sos event.
- **ETMS role grants:** 8 grants (ids 28 to 35) for tenant 1 "Client Admin" (etms.tower, employees, roster, routes, allocation, dispatcher, billing, sos). They were created 2026-07-23 and are missing on B.
- **Other A-only rows:** crm_state_rates 72, and platform_invoices 1 plus 1 line.
- **Rental:** 21 tables and 9 columns exist only on A. Data is limited to 4 cancellation rules, 1 onboarding row and 2 audit rows. There are no bookings or vehicles.
- **Tenants other than 1:** nothing extra beyond B, except role id 11 (tenant 5 "super", 2026-10-08) and the Sprint 0 notification seeds.
- **Files:** 18 local documents plus trip slip media, held on A's disk (29 files).

### Id collisions a merge would hit (same table and id, different content)

| Table | Ids | What |
|---|---|---|
| tenants | none | identical |
| admin_users | none | emails do not collide. B's extra id 10 (tenant 1, super, ke***@pulpitcabs.com, 2026-09-10) is free on A (A max id 8). Shared ids 1, 6, 7, 8 match: yo***@gmail.com, pl***@zenia.local, su***@gmail.com, ka***@pulpitcabs.com |
| vehicle_types | none | identical: 49 Hatch Back 10/km, 50 Sedan 13/km, 51 SUV 14/km, local base 90 |
| trip_bookings_offline_visitor | 1042, 1043, 1044 | A's 3 post-clone enquiries (2026-09-07 22:37, 2026-10-08 11:53, 2026-10-10 08:32 SalesIQ) against B's first 3 post-clone enquiries (2026-09-08). B continues to 1384 |
| notif_outbox | 4309 to 4929 (621 rows) | A's post-clone reminder rows against B's enquiry rows. B continues to 6729 |
| booking_history | 94 | A: 2026-09-15 cancel entry for booking 738. B: 2026-09-08 entry |
| rider_otps | 156 | the same row, edited differently (attempts or used) |
| trip_bookings_offline | 738 | the same booking, cancelled (status 4, PAID) on both boxes but on different dates. A updated it 2026-09-15, B 2026-09-08 |
| coupon_code 33 to 44, promo_issuance 1 | | same rows, B is later. Take B |
| website fare tables, fare_state_cards, notif_providers 1 and 3, usage_meters 13 to 15 | | same rows edited on both. B is later everywhere except local fare 24 (C5) and fixed cities 47 to 51 (C6) |
| entitlements 40 to 46 | | tenant 1 rental modules (rental.reservations, availability, agreements, handover, returns, claims, leasing): `enabled=1` on A, `enabled=0` on B. updated_at was not bumped on either side |
| notif_events 1 to 149, notif_templates 2, 10, 16, 93, 190 | | A re-seeded these from code (Sprint 0). Re-run the migration on B rather than copying rows |

---

## 7. Merge notes

The working assumption is that **B is the merge target**, because B holds the live pricing, enquiries, coupons and WhatsApp. The domains fleets.zeniafleets.com, client.zeniafleets.com and rider.pulpitcabs.com would then move to B. Section 7.4 asks the owner to confirm this.

### 7.1 What B should keep, B wins

- All rate tables:
  - website_outstation_trip_fare;
  - _cities (route overrides);
  - _fixed_cities ids 46 and 52;
  - website_rental_trip_fare and its ranges (including the removal of range ids 81 and 84);
  - fare_state_cards.

  The one exception is local fare, covered in C5.
- coupon_code (114) and promo_issuance (111).
- All trip_bookings_offline_visitor rows 1 to 1384, trip_bookings_offline 739 and 740, booking_history 95 to 99, and booking_refunds 8.
- notif_providers for tenant 1:
  - WhatsApp with Meta id 1206002589271404;
  - SMS on twofactor.
- notif_carousels (3 rows).
- admin_users id 10.
- B's notif_outbox history (ids up to 6729).

### 7.2 What to copy from A to B

Order matters. First deploy the A code line to B: Sprint 0, rental R6/R7, and the migrations that add the 21 rental tables, the 9 columns and the notification catalogue. Then copy the data:

1. The verticals, tenant 1. B's tables are empty, so A's ids drop in without collision:
   - corporate: corporate_* tables, crm_state_rates and client_*;
   - gov: gov_*;
   - ETMS: etms_*;
   - platform: platform_invoices and lines.

   Check foreign keys to drivers, vehicles and customers. Those core rows are identical on both boxes, except vehicle 231/232 and driver 392.
2. role_grants 28 to 35 (ETMS for Client Admin) and roles id 11 (tenant 5). These ids are free on B.
3. tenant_settings for tenant 1, and the rental settings rows (cancellation rules 4, onboarding 1, audit 2).
4. Rider portal rows: rider_users 5 to 8, rider_otps 157 to 171 and rider_logins 5. Their ids are free on B today (B has had no rider writes since 2026-08-21). Re-check at merge time.
5. Driver 392, vehicle 232 and the edit to vehicle 231, if the owner confirms they are real.
6. Usage_meters 16 to 18.
7. The 18 local document files and the slip media from `/opt/zenia-fleets/api/uploads` to B's uploads path. B has none today.
8. Do **not** copy A's notif_events, templates or rules rows. Re-run the catalogue migration on B so it is seeded from code.

### 7.3 Conflicts

- **C1. Visitor ids 1042 to 1044.** A's 3 post-clone enquiries collide with B's. If they are kept, insert them as new rows (new ids), not with their original ids.
- **C2. notif_outbox 4309 to 4929.** 621 A rows collide with B. They are almost all reminder noise: failed, skipped or dedupe. Recommendation: archive them in a side table or drop them, and do not merge them into the outbox.
- **C3. booking_history 94 and booking 738.** A recorded a second cancellation of booking 738 on 2026-09-15. B already shows it cancelled (2026-09-08). Keep B's, and append A's history row under a new id only if the owner wants the audit trail.
- **C4. Secrets are box-sealed.** Every sealed provider secret is encrypted with the box's own JWT-derived key, so neither box can read the other's. After the merge, B's email secret must be re-entered (it is broken today, with 555 failed). Do not copy any secret_enc between boxes. Set NOTIFY_SECRET_KEY on the target, so that a future move does not break secrets again.
- **C5. Local fare diverged.**
  - A (2026-09-12): Hatch local base_fare 600, plus a new Sedan local card (id 55, base 600, range 0 to 80, per_km 0).
  - B: Hatch base 90, and no Sedan card.

  pulpitcabs.com prices from B, so A's change never went live.
- **C6. Fixed cities.** A touched ids 47 to 51 on 2026-09-12, but status is the same (0) on both, so the difference is only updated_at. For ids 46 (Ahmedabad) and 52 (vadodara GJ), A has status 1 and B has status 0, and B is later. Take B unless the owner says otherwise.
- **C7. Duplicate schedulers.** Both boxes fire core.*_doc_expiring reminders for tenant 1. After cutover, A's API must stop, or its scheduler must be disabled, or reminders will double. Until B's email works, stopping A also stops the only working reminder emails.
- **C8. Entitlements 40 to 46.** The 7 tenant 1 rental modules are enabled on A and disabled on B. Neither side bumped updated_at, so timestamps cannot settle it. If rental goes live on the merged platform, take A's values.
- **C9. Env integrations exist only on A:** Razorpay key, secret and webhook, TWOFACTOR_API_KEY, SALESIQ_BOT_TOKEN, RIDER_PORTAL_URL and AUTH_OTP_DEBUG. The rider portal and client portal flows on B will need these names set, with values entered by the owner.
- **C10. Disk on A.** A is at 92% with 569 MB free and 397 MB swap in use. Take any dump from A as a stream (`mysqldump --single-transaction | gzip` piped to the Mac). Never write it on the box.

### 7.4 Questions the owner must answer

1. Is B (fleet_ops on 13.234.122.151) the single surviving platform, with fleets.zeniafleets.com, client.zeniafleets.com and rider.pulpitcabs.com repointed to it?
2. Local fare (C5): keep A's version (Hatch base 600 and a new Sedan card) or B's (Hatch base 90, no Sedan)?
3. Are the 4 rider accounts created on A on 2026-10-05 real customers or tests? Keep them?
4. Driver 392 (2026-10-08) and vehicle 232 (2026-10-05) on A: real or tests? Keep them?
5. A's 3 post-clone enquiries (C1) and the 2026-09-15 cancel history row (C3): import with new ids, or drop?
6. A's 621 post-clone outbox rows (C2): archive or drop?
7. Restore the 8 ETMS grants for the tenant 1 "Client Admin" role on B?
8. Keep the demo tenants 2 (Skyline Cabs Demo) and 5 (Suvi trial) on the merged platform?
9. Who re-enters the Zoho Mail app password on B, and when? It must happen before A's scheduler is switched off, or doc-expiry and enquiry emails stop entirely.
10. Which A env integrations should go live on B (Razorpay keys, 2Factor OTP key, SalesIQ bot token, rider portal URL)? Is AUTH_OTP_DEBUG off on A today?
11. Keep A's tenant_settings theme row (primary colour #F94F10, powered_by on) for tenant 1, or leave B unthemed?
12. Entitlements 40 to 46 (C8): should tenant 1's 7 rental modules be enabled (A) or disabled (B) on the merged platform?
