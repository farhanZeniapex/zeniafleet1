# Stage 2: Pulpit Mobility data into ZeniaFleets (map)

**Source.** The old database `pulpit_mobility` lives on the EC2 MySQL box 172.31.8.151, reached through the driver-backend server.
- It has 155 tables, 1,787 columns and 122 MB.
- It was read on 26 Oct 2026, structure only. The row counts are MySQL's estimates.

**Target.** ZeniaFleets `fleet_ops` (178 tables), with everything going to **company 1 (Pulpit)**.

**Rules:**
1. **Insert only.** Nothing already in ZeniaFleets is overwritten.
2. **An old-ID to new-ID map** for every entity (`legacy_id_map`: entity, old_id, new_id), so history, documents and trips stay linked.
3. **People are matched by phone.** The last 10 digits are the identity key, as in the platform's phone sign-in. Someone already in ZeniaFleets (205 drivers, 7 riders, vendors) is linked, not duplicated.
4. **Rehearse first.** Every run is rehearsed on a copy. It must report matching counts, and matching money totals where money is involved, and it must be repeatable for a final top-up on switch night.

## 1. People and accounts

| Old table | Rows | Goes to | Notes |
|---|---:|---|---|
| `users` | 18,200 | identity by phone. The role decides the target below | Central account: phone, gender, device token, wallet, status, user type. `user_work_profile` (20,935) says which roles a user has. |
| `drivers` | 7,416 | `drivers` (Driver Master) | ZeniaFleets keeps name, phone, licence no., licence expiry, city, state, status, vendor, rating. Not kept today: father's name, date of birth, gender, address, years of experience, online/busy/location flags. Those either get columns or stay with the marketplace module. |
| driver KYC files | (in `drivers`) | `documents` (owner_type driver) | Aadhaar front/back, licence front/back, PAN, police verification. Each has a URL and a verification status, which map to `documents.status` and `verified_at`. **Many old S3 URLs are dead**: 91.4% at the last audit, with the originals in the old AWS account. They migrate as references and are flagged. |
| `agent_users` | 12,448 | `vendors` | Travel agents: travel name, owner, office number, PAN, Aadhaar, registration document, logo (to `documents`). |
| `customers` | 429 | `rider_users` | App riders, who sign in by phone. **`rider_users.email` is required today but app riders often have no email**, so the column must allow empty. Note that ZeniaFleets `customers` means corporate clients, a different thing. |
| `bank_account` + `user_bank_mapping` | 7,072 + 5,646 | `vendors` bank fields | ZeniaFleets already models "driver as vendor" (`vendors.is_driver`, `driver_id`). A driver who is paid out gets a vendor row holding the bank details. Old statement files go to `documents`. |
| `referrals`, `referral_masters` | 444 | new (small) | Only if referral rewards stay. |
| `fraud_lists` | 204 | new (small) or a blocked flag | Blocked phones and devices. |

## 2. Fleet

| Old table | Rows | Goes to | Notes |
|---|---:|---|---|
| `vehicles` | 10,201 | `fleet_vehicles` | Registration no.; type mapped to ZeniaFleets' type by name (Hatch Back, Sedan, SUV and others); brand and model text from `vehicle_brands` and `vehicle_brand_models`; fuel; owner (a driver or an agent, so `vendor_id`). The RC, insurance, permit, fitness and PUC expiry dates fill the `*_expiry` columns. |
| vehicle files | (in `vehicles`) | `documents` (owner_type vehicle) | RC front/back, insurance, permit, fitness, PUC and agreement, each with its status. Same dead-URL caveat. |
| `vehicle_photo_mapping` | 28,776 | `documents` (photo slots) | |
| `vehicle_driving_mapping` | 7,177 | `fleet_vehicles.assigned_driver_id` | In the old system one driver can drive several vehicles; ZeniaFleets keeps one assigned driver per vehicle. Pick the primary, or add a mapping table. |
| `vehicle_service_mapping` | 1,013 | new or vehicle notes | Extras such as carrier or AC. |

## 3. Marketplace: no home in ZeniaFleets yet (Stage 3 builds it)

| Old table | Rows | What it is |
|---|---:|---|
| `trip_post_master` | 23,256 | A posted trip: type, cab type, pickup, date and time, fare, commission, poster, status, payment type and status. |
| `trip_post_outstation` / `_local` / `_rental` | 20,178 / 2,982 / 457 | Per-type details: drop, return, per-km and commission per km, allowances, extra km and time fares. |
| `trip_post_live`, `outstation_trip_post_live` | 144 / 376 | Trips currently open for bids. |
| `outstation_trip_bid` | 10,569 | Bids: amount, from whom, parent bid (counter-offers), last bid. |
| `bidding` | 2,992 | Negotiation: fixed price, km limit, negotiable, count, accepted, chat room. |
| `outstation_trip_drivers` | 10,040 | Drivers attached to posted trips. |
| `cab_post` + `cab_post_mid_cities` | 7,536 + 2,373 | Drivers posting availability (empty return legs) with stops on the way. |
| `payment_request` | 27 | The payment hold: sender, receiver, amount, status (requested, released, withdrawn), Cashfree link, expiry. |
| `payout`, `payments`, `transactions`, `earnings` | 24 / 3 / 0 / 0 | Cashfree payouts. ZeniaFleets has `driver_wallet_txns` and `money_ledger` to receive them. |
| `user_purchased_plans` | 4,735 | Driver and agent subscription purchases, with payment ids and invoices. |
| `subscription_plans`, `subscription_*`, `plan_premium_*` | 19 plans + benefits and coupons | Plan catalogue. ZeniaFleets' `plans` are for companies buying the software, a different thing. |
| `rating_live_trip`, `rating_star_main`, `review_*` | 209 + small | Trip ratings. ZeniaFleets has only a `drivers.rating` number. |

History can be imported read-only into the marketplace tables once they exist, so drivers keep their trip and bid history.

## 4. Website and bookings (same origin as ZeniaFleets)

| Old table | Rows | Goes to | Notes |
|---|---:|---|---|
| `trip_bookings_offline_visitor` | 749 | same table | Insert only, with new ids. ZeniaFleets already holds every website enquiry since 8 Sep through the mirror, so these are mostly older. |
| `trip_bookings_offline` + `_payment_settlement` | 55 + 44 | same tables | Paid bookings made through customerapi. |
| `coupon_code` | 3 to 5 | `coupon_code` | Only PULPIT10 is still valid (Stage 1 recreates it). |
| `customer_coupon`, `customer_coupon_logs` | 13 + 106 | `coupon_code` + `promo_issuance` | Per-customer special codes. |
| website fare tables | small | **not copied** | ZeniaFleets' rate cards are the live source (customerapi already prices from them). |
| `newsletter_subscribers`, `partner_inquery`, `partner_individual_fleet` | 98 / 101 / 45 | same or `partner_leads` | |
| `trip_bookings` | 32 | review | App bookings (not the website); check against the marketplace model. |

## 5. Website content (the CMS behind pulpitcabs.com)

`blogs` (12), `faqs` (11), `faq_media`, `cms_pages` (4), `city_pages` (241), `sitexml_only_city` (400), `cabs_json` (43), `offers` (4), and the `website_dynamic_*` tables.

These move together with the CMS endpoints. The website still reads content from customerapi (`REACT_APP_CMS_URL`); ZeniaFleets already proxies these paths upstream (`WEBSITE_CMS_UPSTREAM`), so they can move last.

## 6. Reference data

- `city_old` (48k), `city_48_old`, `pincodes` (39k), `city`, `city_1`, `states`, `rto_locations` (1.2k), `polygon_*`: ZeniaFleets has its own India geography data. Keep the old tables only if the apps use their ids.
- `vehicle_brands` (38), `vehicle_brand_models` (218), `vehicle_colour`, `vehicle_fuel_type`, `vehicle_types`: needed to turn old vehicle ids into names during the vehicle import.

## 7. Logs and runtime state: archive, do not migrate

- `api_logs` (14k), `active_users_log`, `otp_verification`, `notifications` (2k), `clear_notification`, `notification_trigger`, `customer_recent_search`, `portal_activities`, `ip_address`, `oauth_*`, `password_resets`, `migrations`, `tmp_table`: archive.
- `travelled_location` (100k GPS points) and `driver_last_location`: archive. Live tracking restarts on the new platform.
- `user_history` (34k): an audit trail of edits. Archive, or import as audit notes.

The archive is one compressed dump of the whole old database, kept 90 days after Stage 4 with the final server snapshots.

## Open points for the owner

1. **Riders without email** (`rider_users.email`): make it optional (recommended).
2. **One vehicle with several drivers:** keep a mapping table, or one primary driver.
3. **Dead document links:** import as references flagged "file missing", or recover originals from the old AWS account first.
4. **Referrals and fraud list:** keep or drop.
