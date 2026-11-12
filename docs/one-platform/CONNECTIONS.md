# ZeniaFleets + Pulpit Cabs: live connections seen from outside

Probed 2026-10-13. Read only: Route 53 and EC2 describe/list calls (account 396913716961, ap-south-1), public DNS, HTTPS GET/OPTIONS with `curl -sS -m 15`, public JS bundles, and TCP connect checks. No SSH, no sign ins, no POSTs, no bookings, nothing changed. Secrets seen in public bundles are described, never reproduced.

Boxes referred to below:

| Short name | Instance | Name tag | Type | Public IP | Private IP | Elastic IP? |
|---|---|---|---|---|---|---|
| Box A | i-03cd8113e850ac858 | Zenia_Fleets_Admin | t3.micro | 13.203.78.125 | 172.31.12.148 | No |
| Box B | i-0f8e81c2e832c191a | PULPIT_New_Backend | t3.medium | 13.234.122.151 | 172.31.36.74 | No |
| Website | i-0fa84abc927ac6d74 | PULPIT_website_FINAL_july | t2.medium | 13.235.77.231 | 172.31.3.112 | No |
| CustomerAPI | i-01d9e5c3fc7bd4e99 | Fleets_rider_pulpit (name is misleading) | t2.medium | 13.127.71.95 | 172.31.2.127 | No |
| DriverAPI | i-0fdb8e8e4199a9714 | Fleets_Driver_backend | t3.micro | 13.203.224.32 | 172.31.12.80 | No |
| Customer admin | i-07bc6b1b5eafb75e5 | Fleets_Rider_pulpit2 (name is misleading) | t3.micro | 13.234.29.135 | 172.31.4.22 | No |
| DB box (pulpit_mobility) | i-05a01a0864ac1bd7c | Fleets_Database_pulpit | t3.micro | 13.232.69.197 (no DNS) | 172.31.8.151 | No |
| ZeniaOne | i-0a355ee33e8d1e179 | Zenia_One.com | t3.medium | 65.2.146.64 | 172.31.41.9 | No |
| Pulpit One | i-03631b9d609c72753 | pulpit-one-command-tower | t3.small | 13.203.122.215 | 172.31.47.52 | Yes |

All instances above are `running`.

## 1. Host table

Cert days are counted from 2026-10-13. "Same origin" means the front end calls relative paths on its own host, which nginx proxies to the API on the same box.

| Hostname | DNS target | Box (name, type) | HTTPS status | Cert expiry | Build or title | Calls which API |
|---|---|---|---|---|---|---|
| pulpitcabs.com | A 13.235.77.231 | Website (PULPIT_website_FINAL_july, t2.medium) | 200, nginx/1.18.0 | 2027-01-08 (86 d), LE | CRA `main.beef10ad.js` (built 2026-09-22), "Your One-Stop Cab Booking Solution \| Pulpit Cab" | customerapi.pulpitcabs.com `/website/*` (booking, payment, coupons, leads, FAQs); api.pulpitcabs.com `/website` (quote mirror); Razorpay checkout; Google Maps Places; GTM |
| www.pulpitcabs.com | A 13.235.77.231 | Website | 301 to https://pulpitcabs.com/ | same cert | same | same |
| admin.pulpitcabs.com | A 13.234.122.151 | Box B (PULPIT_New_Backend, t3.medium) | 200, nginx/1.24.0 | 2026-12-07 (54 d), LE | "Pulpit Admin Console", `index-DCMF_cPO.js` (built 2026-09-16) | Same origin `/admin/v1`, `/zenia` (fleet-ops API on Box B, DB fleet_ops) |
| api.pulpitcabs.com | A 13.234.122.151 | Box B | `/` 404 (API only); `/health` 200 `pulpit-fleet-ops-api`, doc_storage local | 2026-12-06 (54 d), LE | Express | Serves `/website/*` (CORS: https://pulpitcabs.com), `/admin/v1`, `/rider/v1`, `/client/v1` |
| customerapi.pulpitcabs.com | A 13.127.71.95 | CustomerAPI (Fleets_rider_pulpit, t2.medium) | `/` 200 "Pulpit backend server is running", nginx/1.24.0; `/health` 404 | 2026-11-27 (44 d), LE | Express | DB pulpit_mobility on 172.31.8.151 (DB box SG allows 172.31.2.127); Razorpay server side; fleets pricing bridge per earlier records |
| customer.admin.pulpitcabs.com | A 13.234.29.135 | Customer admin (Fleets_Rider_pulpit2, t3.micro) | Timeout (SG: 80/443 only from 43.241.194.101 and .30) | Unknown (not reachable) | Unknown | pulpit_mobility (DB box SG allows 172.31.4.22) |
| www.customer.admin.pulpitcabs.com | A 13.200.130.43 | **NOT in this account.** Third party: cert CN=api.enetro.ai, server uvicorn | TLS name mismatch; HTTP 301 to https | n/a | n/a | **DANGLING** |
| driver.pulpitcabs.com | A 43.205.96.91 | **NOT in this account** (no ENI owns it) | Timeout on 80 and 443 | n/a | n/a | **DANGLING** |
| driverapi.pulpitcabs.com | A 13.203.224.32 | DriverAPI (Fleets_Driver_backend, t3.micro) | 200, nginx/1.24.0; also plain HTTP :8082 200 | 2026-12-13 (61 d), LE | "Pulpit-driver backend server is running" | pulpit_mobility (DB box SG allows 172.31.12.80) |
| rider.pulpitcabs.com | A 13.203.78.125 | Box A (Zenia_Fleets_Admin, t3.micro) | 200, nginx/1.28.3 | 2027-01-03 (81 d), LE | "Pulpit Cabs · My Account", `index-DReydfsv.js` (built 2026-09-17) | Same origin `/rider/v1` (Box A, zenia_fleets) for login, OTP, register, me, bookings; customerapi.pulpitcabs.com `/website/get_trip_fare`, `/apply_coupon`, `/book_now`; links to client.zeniafleets.com |
| fleets.zeniafleets.com | A 13.203.78.125 | Box A | 200, nginx/1.28.3; `/health` 200 `pulpit-fleet-ops-api`, doc_storage local | 2026-12-20 (67 d), LE | "ZeniaFleets Console", `index-BHnRLeNW.js` (built 2026-10-08) | Same origin `/admin/v1`, `/zenia` (Box A, zenia_fleets). Box A also serves `/website/*` (CORS: https://pulpitcabs.com) and `/rider/v1` |
| client.zeniafleets.com | A 13.203.78.125 | Box A | 200, nginx/1.28.3 | 2026-12-26 (73 d), LE | "Corporate Portal · Powered by Pulpit Cabs", `index-B4GMPkt-.js` (built 2026-09-17) | Same origin `/client/v1`, `/auth/identify`, `/auth/login` (Box A) |
| zeniafleets.com, www.zeniafleets.com | ALIAS (A + AAAA) d394f67e9vg30c.cloudfront.net | CloudFront E2919KR6XXPNP5, origin S3 website `zenia-fleets-site-396913716961` | 200, AmazonS3 | 2027-01-27 (105 d), ACM, renewal ELIGIBLE | "ZeniaFleets: Fleet, Cab, Corporate Transport and Rental Software" | None (static) |
| control.zeniafleets.com | No record (NXDOMAIN) | Planned | n/a | n/a | n/a | n/a |
| zeniaone.com, www.zeniaone.com | GoDaddy DNS (not Route 53), A 65.2.146.64 | ZeniaOne (Zenia_One.com, t3.medium) | 200 | 2026-12-31 (79 d), LE | "ZeniaOne: Run Your Entire Business From WhatsApp" (Next.js) | Own API |
| admin.zeniaone.com | A 65.2.146.64 | ZeniaOne | 200 after redirect to `/admin/login`, Caddy | 2027-01-03 (81 d), LE | "ZeniaChat Master Admin" | Own API |
| mcp.zeniaone.com | A 65.2.146.64 | ZeniaOne | `/` 404; `/health` 200 `zeniaone-mcp` | 2026-12-27 (74 d), LE | MCP server | https://zeniaone.com API |
| support.pulpitcabs.com | CNAME desk.cs.zohohost.in | Zoho Desk | 200 (to /portal/en/newticket) | Zoho shared SAN cert, valid | "PULPIT \| Submit A Tickets" | Zoho |
| forms.pulpitcabs.com | CNAME forms.cs.zohohost.in | Zoho Forms | 200 (root redirects to zoho.com/forms) | Zoho shared SAN cert, valid | n/a | Zoho |
| mail.pulpitcabs.com | CNAME mail.cs.zohohost.in | Zoho Mail | 200 | Zoho shared SAN cert, valid | n/a | Zoho |
| corporate.pulpitcabs.com | CNAME 60062107997.zcsend.in | Zoho Campaigns | TLS name mismatch (*.zoho.in) | 2026-12-09 | n/a | Zoho |
| pulpitcabs.com MX | mx/mx2/mx3.zoho.in | Zoho | n/a | n/a | n/a | n/a |

Related hosts in other zones of the same account that touch these boxes:

| Hostname | DNS target | Box | Status | Cert expiry | Note |
|---|---|---|---|---|---|
| pulpitmobility.com, www.pulpitmobility.com | A 13.235.77.231 | Website | HTTPS fails (serves pulpitcabs.com cert); HTTP 301 to pulpitcabs.com | n/a | Broken HTTPS |
| home.pulpitmobility.com | CNAME pulpitcabs.com | Website | HTTPS name mismatch; HTTP 200 (full site on another hostname) | n/a | Broken HTTPS, duplicate site |
| admin.zeniapex.com, one.zeniapex.com | A 13.203.122.215 (EIP) | Pulpit One (t3.small) | 200, Caddy, "Pulpit One" | 2026-11-24 (41 to 42 d), LE | Same origin `/app.js`, no external API hosts |

Console build comparison (admin.pulpitcabs.com vs fleets.zeniafleets.com): **not the same build.** Same codebase (every route in the admin build also exists in the fleets build), but the fleets build is 22 days newer and 255 KB bigger. It has 42 routes the admin build lacks: the whole rental R6/R7 set (`/rental/agreements`, `/rental/gps/live`, `/rental/settlements/run`, `/rental/vendors`, and more), `/settings/security`, `/core/security`, `/docs/expiring` and `/tv`.

## 2. Who talks to whom

Browser side (seen in the public JS bundles):

- pulpitcabs.com -> customerapi.pulpitcabs.com (booking, payment, coupons, leads): `/website/get_trip_fare`, `visitors_trip_fare`, `book_now`, `createOrder`, `verify_payment`, `apply_coupon`, `subscribe_newsletter`, `business_inquiry`, `corporate_interest`, `get_customer_faqs`
- pulpitcabs.com -> api.pulpitcabs.com/website (quote mirror into Box B fleet_ops): `get_trip_fare` with `mirror:1`, then `apply_coupon`, `book_now` and `mirror_stage` (stage "paid"), sent after the visitor has a fleets id. Fire and forget, 8 s timeout, errors swallowed.
- pulpitcabs.com -> checkout.razorpay.com (payment widget; order from customerapi `createOrder`, confirmed by customerapi `verify_payment` plus webhook)
- pulpitcabs.com -> maps.googleapis.com (Places autocomplete)
- pulpitcabs.com -> GTM-W76588KT -> GA4 G-WFD2FST3K9, Google Ads AW-18451527656 conversions (phone_click, whatsapp_click and others), conversion linker, Zoho SalesIQ (salesiq.zohopublic.in widget), Zoho PageSense (cdn-in.pagesense.io, project pulpitm)
- pulpitcabs.com -> gtag AW-18451527656 (also loaded directly in the HTML, outside GTM)
- pulpitcabs.com -> rider.pulpitcabs.com (Login link), support.pulpitcabs.com (Zoho Desk), wa.me (click to chat), Play Store
- rider.pulpitcabs.com -> rider.pulpitcabs.com/rider/v1 (Box A, zenia_fleets): auth/login, auth/otp, auth/register, me, bookings
- rider.pulpitcabs.com -> customerapi.pulpitcabs.com (quote, coupon, booking into pulpit_mobility): `/website/get_trip_fare`, `/apply_coupon`, `/book_now`
- rider.pulpitcabs.com -> client.zeniafleets.com (corporate link); Google sign in is a stub (empty client id, shows "being set up")
- client.zeniafleets.com -> client.zeniafleets.com/client/v1 and /auth (Box A, zenia_fleets)
- fleets.zeniafleets.com -> fleets.zeniafleets.com/admin/v1 and /zenia (Box A, zenia_fleets)
- admin.pulpitcabs.com -> admin.pulpitcabs.com/admin/v1 and /zenia (Box B, fleet_ops)
- fleets.zeniafleets.com and admin.pulpitcabs.com -> http://localhost:5055/log (dev leftover, see risks)

Server side (from security groups, the brief and earlier records; not observable over HTTP):

- customerapi.pulpitcabs.com (172.31.2.127) -> MySQL pulpit_mobility on 172.31.8.151:3306 (DB box SG allows it)
- driverapi.pulpitcabs.com (172.31.12.80) -> pulpit_mobility (allowed)
- customer.admin.pulpitcabs.com (172.31.4.22) -> pulpit_mobility (allowed)
- Box A -> local MySQL zenia_fleets; Box B -> local MySQL fleet_ops (3306 not open on either from outside)
- Box A and Box B are NOT in the DB box SG, so neither fleet-ops copy reads pulpit_mobility directly
- customerapi.pulpitcabs.com -> fleets.zeniafleets.com/website (per-quote pricing bridge, USE_FLEETS_PRICING, recorded 2026-09-03; Box A still answers the `/website` CORS preflight for https://pulpitcabs.com, which fits; not re-verified today)
- api.pulpitcabs.com -> WhatsApp carousel sends (per brief; provider call not visible from outside)
- ZeniaOne box -> Pulpit One 13.203.122.215:8080 (Pulpit One SG allows port 8080 from the ZeniaOne SG)
- mcp.zeniaone.com -> zeniaone.com API
- pulpitcabs.com mail -> Zoho (MX, SPF, DKIM); support, forms, mail -> Zoho; corporate -> Zoho Campaigns
- pulpitmobility.com -> Website box (HTTP 301 to pulpitcabs.com)

## 3. Broken, dangling or risky

High:

1. **www.customer.admin.pulpitcabs.com is a live subdomain takeover condition.** It points to 13.200.130.43, which is not in this account and now serves someone else's site (cert CN=api.enetro.ai, uvicorn). Whoever holds that IP can serve content and obtain a valid certificate for this Pulpit hostname. Fix: delete the record.
2. **driver.pulpitcabs.com is dangling.** It points to 43.205.96.91, which no ENI in this account owns, and nothing answers. If AWS hands that IP to another customer it becomes the same takeover risk. Fix: delete or repoint.
3. **Possible Razorpay key secret in the public website bundle.** The live key string baked into `REACT_APP_RAZORPAY_KEY` is 38 characters after the `rzp_live_` prefix. A normal key id is 14, and 14 + 24 is exactly key id + key secret joined together. It is only used as a fallback when `createOrder` does not return `key_id`. Check it against the Razorpay dashboard; if the tail is the secret, rotate it and rebuild. (Value deliberately not reproduced.)
4. **Old Pulpit admin login pages are open over plain HTTP by bare IP:** 13.203.97.189 (PULPIT_ADMIN_PHP_FRONT_OLD) and 13.127.141.152 (2025_Frontedend_Admin_OLD) both serve "Login \| Pulpit" with no TLS, port 80 open to the world. The 13.127.141.152 SG also allows 3306 from two outside IPs (13.235.80.223, 13.204.82.184).
5. **Plain HTTP API ports bypass TLS and nginx:** customerapi 13.127.71.95:8082 and driverapi 13.203.224.32:8082 answer 200 from the internet. Any client using them sends OTPs and tokens in clear text.
6. **Pulpit's data is split across two fleet-ops databases.** rider.pulpitcabs.com, client.zeniafleets.com and fleets.zeniafleets.com run on Box A (zenia_fleets). admin.pulpitcabs.com and the website quote mirror run on Box B (fleet_ops). Riders who sign up on the Pulpit rider portal and Pulpit's corporate clients on the client portal are not in the database the Pulpit admin console reads. Both boxes also expose the full API surface (Box A has `/website/*`, Box B has `/rider/v1` and `/client/v1`), so either can be written to by mistake. (DB names per brief.)
7. **No Elastic IPs on any core box** (Box A, Box B, Website, CustomerAPI, DriverAPI, Customer admin, DB box, ZeniaOne). A stop and start changes the public IP and leaves every A record dangling, which is the likely cause of items 1 and 2. Meanwhile 4 Elastic IPs sit unattached and billed: 13.233.1.23, 13.233.2.120, 13.234.167.157, 65.1.47.239.
8. **Box A is a t3.micro** carrying three public hosts (console, client portal, Pulpit rider portal) plus its MySQL. Single point of failure.

Medium:

9. **admin.pulpitcabs.com runs an older console build** (2026-09-16) than fleets.zeniafleets.com (2026-10-08), so it is missing 42 routes: rental R6/R7, security settings, expiring docs and the TV board. Two deploy targets drifting apart.
10. **The platform owner login is exposed on the tenant domain.** The `/zenia` UI loads (200) on admin.pulpitcabs.com and fleets.zeniafleets.com. `/admin/v1/auth/platform_login` answers (401 on GET; no login tried) on admin.pulpitcabs.com, api.pulpitcabs.com and fleets.zeniafleets.com. The SaaS owner's login should live only on control.zeniafleets.com (planned) behind an IP allow list.
11. **Both consoles post to `http://localhost:5055/log`** from a duty log sheet screen (log date, km, photos, signatures, GPS). In production this cannot work, and it would send that data to whatever listens on port 5055 on the viewer's own machine.
12. **customerapi CORS is `Access-Control-Allow-Origin: *`.** Any website can drive `book_now`, `apply_coupon` and `createOrder` from a visitor's browser. api.pulpitcabs.com and Box A correctly restrict it to https://pulpitcabs.com.
13. **SSH 22 is open to 0.0.0.0/0** on Box A, Box B, Website, CustomerAPI, DriverAPI, Customer admin, DB box and ZeniaOne. Only Pulpit One restricts it to the office /24.
14. **CustomerAPI SG also opens 3306 and 3000 to 0.0.0.0/0.** Nothing listens today, so the risk is latent. The Website SG opens 8081 and 8082 to the world (no answer today).
15. **Legacy boxes still run with no DNS:** PULPIT_CUSTOMER_BACKEND_OLD 13.201.129.108 (default nginx page; SG opens 8000, 8081, 8082); zenia-website-prod 13.203.228.154 (ZeniaPex page over HTTP; SG opens RDP 3389, 3000, 8502 to the world). They cost money and widen the attack surface.
16. **Both fleet-ops APIs report `doc_storage: local`.** Uploaded documents sit on each box's own disk, not S3, so there are two separate document stores and no off-box copy.

Low:

17. **Certificates expiring within 45 days:** customerapi.pulpitcabs.com 2026-11-27 (44 d); admin.zeniapex.com 2026-11-24 (42 d); one.zeniapex.com 2026-11-24 (41 d). All are Let's Encrypt and should auto-renew about 30 days out. Confirm the certbot timer on CustomerAPI and Caddy on Pulpit One. Nothing expires before 2026-11-24.
18. **HTTPS is broken on pulpitmobility.com, www.pulpitmobility.com and home.pulpitmobility.com.** They get the pulpitcabs.com certificate, so browsers show a name mismatch. home.pulpitmobility.com also serves the full site over plain HTTP (duplicate content).
19. **corporate.pulpitcabs.com (Zoho Campaigns) fails the HTTPS name check.** Fine if campaign links use http, broken if any use https.
20. **Junk record `support.pulpitcabs.com.pulpitcabs.com`** (CNAME desk.cs.zohohost.in): a typo duplicate of support.pulpitcabs.com.
21. **customer.admin.pulpitcabs.com cannot be reached from this probe** (SG allows only 43.241.194.101 and .30), so its certificate expiry is unknown. Locked down by design.
22. **Instance names do not match roles:** the CustomerAPI box is "Fleets_rider_pulpit" and the customer admin box is "Fleets_Rider_pulpit2". Easy to stop the wrong one.
23. **Browser keys in public JS:** the Google Maps key and the Razorpay key id sit in public JS, which is normal on the client side. Make sure the Maps key is HTTP referrer restricted.
24. **Box A and Box B run different nginx versions** (1.28.3 vs 1.24.0) for the same app, so they are configured differently.
25. **zeniaone.com DNS is on GoDaddy**, not Route 53, so it is managed outside this AWS account.
