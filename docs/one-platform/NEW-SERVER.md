# New platform server (built 26 Oct 2026)

One fresh server for the whole ZeniaFleets platform. When every address has moved here, all the older servers are deleted.

## The server

| | |
|---|---|
| Name | ZeniaFleets_Platform |
| Instance | i-0280e75868af167ae, t3.large (2 CPUs, 8 GB RAM), ap-south-1a |
| Disk | vol-0c44be984101556a6, 50 GB gp3, encrypted, kept if the instance is terminated |
| Address | 13.201.86.32 (temporary, changes on stop/start). Needs an Elastic IP before the switch. |
| Private IP | 172.31.39.41 |
| SSH | `ssh -i ~/.ssh/ZeniaFleets_Platform ubuntu@13.201.86.32`. Copy of the key: Drive E `PemKeys/ZeniaFleets_Platform.pem`. |
| Firewall | sg-0e068046305c55e94: 80 and 443 open; 22 only from 43.241.193.86 (the owner's Mac). Add another IP there to SSH from elsewhere. |
| Protection | Termination protection on; IMDSv2 required; EC2 automatic recovery on (default). |
| Software | Same versions as the admin server: Node 20.20.2 (NodeSource, held), npm 10.8.2, pm2 7.0.4, MySQL 8.0.46, nginx 1.24, certbot 2.9.0, Ubuntu 24.04, UTC, 4 GB swap. |
| App | `/home/ubuntu/pulpit-newbox-final/backend/api`, pm2 `pulpit-api` (starts on boot via pm2-ubuntu). Same paths as the admin server. |
| Database | `fleet_ops` (utf8mb4_unicode_ci, same as the admin server), user `fleet_app`@localhost, MySQL on 127.0.0.1 only. |
| Websites | `/var/www/{admin,html,portal,rider,user-app,vendor-portal}`; nginx sites copied from the admin server; certificates in `/etc/letsencrypt` copied too. |

## Checked on 26 Oct, before any switch

- **Code:** the API code checksum is identical to the admin server's.
- **Database:** 178 tables and 28,591 rows, identical table by table.
- **Addresses:** all six serve the same bundles and status codes through the new server, and the staff paths are hidden on Pulpit's addresses.
- **Prices:** six Pulpit quotes are identical to the paisa, including the state card used: one-way Vadodara, Rajkot and Mumbai to Pune; round trip Udaipur; local; rental.
- **Backups:** the nightly backup ran and was restored into a scratch database; every table matched.
- **Snapshot:** snap-0c7dad12fb025612e (the built server, before the switch).

## Speed for large data (26 Oct)

Goal: no lag in the apps or the web as the data grows (Pulpit Mobility's history, then more companies).

**Where the slow queries came from.** Three sources:
- the live admin server's own query statistics: 204 of 602 query shapes read whole tables;
- the full local test run with MySQL's "queries not using indexes" log: 98 shapes;
- a scan of the code's filters.

**The changes:**
1. **`api/src/migrate-indexes.js`** (in the migrate chain):
   - 71 indexes on the tables that grow: messages, website enquiries, bookings, drivers, vehicles, corporate trips and invoices, government contracts, rental alerts, and more.
   - Each index is added online, so the table stays usable while it builds.
   - It skips anything that already exists and is idempotent.
   - It also adds `phone_last10`, a virtual "last 10 digits of the phone" column on bookings and enquiries.
2. **`api/src/services/phone-match.js`:**
   - The rider portal and the admin Riders page match a rider's bookings on `phone_last10` (indexed) instead of `LIKE '%digits'` (a scan of every booking).
   - They fall back to the old match if the column is missing.
   - **Bug fixed:**
     - A rider with a blank phone matched every booking (`LIKE '%'`).
     - The email branch matched every blank-email booking.
     - No live rider has a blank phone or email today; checked on both servers.
   - Test: `node src/test-phone-match.js`, 11 checks.
3. **`api/src/db.js`:** connection pool of 20 (was the library default of 5). Override with `DB_POOL_MAX`.
4. **MySQL, `deploy/one-platform/new-server/zz-zeniafleets.cnf`:**
   - 4 GB buffer pool (was 128 MB) and 1 GB redo log.
   - 300 connections.
   - Slow-query log for anything over 0.5 s in `/var/log/mysql/mysql-slow.log`.
5. **nginx:**
   - `deploy/one-platform/new-server/zf-performance.conf` in `conf.d` compresses JavaScript, CSS and JSON. The console's main file goes from 1.69 MB to 445 KB, and the client portal's from 219 KB to 67 KB.
   - The admin, client and rider sites cache the hashed `/assets/` files for a year.
   - The admin start page is `no-cache`, so a new build shows at once.

**Measured locally at production scale** (1 million messages, 500,000 enquiries, 200,000 bookings, 100,000 drivers, 200,000 corporate trips), median of 5 runs:

| Query | Before | After |
|---|---|---|
| Delivery receipts check (every minute) | 191 ms | 0.4 ms |
| Notification Center 7-day overview | 621 ms | 12 ms |
| Rider portal: my enquiries | 178 ms | 0.2 ms |
| Abandoned-quote follow-up (every 10 min) | 150 ms | 3 ms |
| Enquiries page count | 90 ms | 18.5 ms |
| Corporate trips for a month | 80 ms | 1 ms |
| Rider portal: my bookings | 51 ms | 0.2 ms |
| Pickup reminders | 36 ms | 0.3 ms |
| Drivers of one vendor | 15 ms | 0.2 ms |
| Sign-in: find driver by phone | 11.5 ms | 0.2 ms |

**After the change:**
- 31 of 33 local test suites pass, the same as before. The other two need a local admin password and the ZeniaChat server.
- On the new server, all six Pulpit quotes are still identical to the paisa.

## Test mode: on until the switch

While the new server holds a copy of the live database it must not message, charge or sync anyone.

- **`NOTIFY_SCHEDULER=off`** is in `api/.env`, marked `ZF-TEST-MODE`. Remove it at the switch.
- **`sudo zf-test-mode on|off|status`** blackholes these services in `/etc/hosts` (IPv4 and IPv6) and with an iptables rule for 65.2.146.64:
  - WhatsApp: zeniaone.com and its server IP
  - SMS: 2factor.in
  - Razorpay
  - Zoho mail, Books, Desk and SalesIQ
  - the old customerapi and driverapi

  A boot unit re-applies it after a reboot. Google Maps stays open, because quotes need it.

## Backups

- **Nightly copy:** `/usr/local/sbin/zf-backup` runs at 20:30 UTC (02:00 IST) from `/etc/cron.d/zf-backup`. It copies the database and `uploads/` into `/var/backups/zeniafleets`, keeps 14 days, and logs to `backup.log`.
- **Restore:** `gunzip -c <file>.sql.gz | sudo mysql fleet_ops`.
- **Owner step, daily disk snapshots:** this AWS login cannot create them. Set them up in AWS Console, EC2, Lifecycle Manager:
  - Create an EBS snapshot policy targeting the tag `zf-backup = daily`, which is already on the disk.
  - Schedule it daily at 21:00 UTC and keep 7.

## The switch (on the owner's word)

Pick a quiet hour; Pulpit gets a few enquiries a day. Writes pause for about two minutes.

1. **Elastic IP.**
   - The account is at its Elastic IP limit, and the four "spare" ones belong to RDS databases.
   - Raise the limit in AWS Console, Service Quotas, Amazon EC2, "EC2-VPC Elastic IPs", for example to 15.
   - Then allocate one and attach it to i-0280e75868af167ae. Use that address below instead of 13.201.86.32.
2. **Freeze writes on the admin server:** `pm2 stop pulpit-api` on 13.234.122.151. Visitors get a short error, and nothing new is written.
3. **Final copy.**
   - Drop and recreate `fleet_ops` on the new server.
   - Stream `mysqldump --single-transaction --routines --triggers --events --hex-blob --set-gtid-purged=OFF fleet_ops` from the admin server into it.
   - Copy `api/uploads` again.
   - Row counts must match table by table.
   **Then re-add the speed indexes.** The dump carries the admin server's table definitions, which lack them:
   - Run `node src/migrate-indexes.js` in the app folder. It takes seconds at today's size and must end with "73 added".
   - Run it again; the second run must end with "0 added, 73 already there".
4. **Go live on the new server.**
   - Remove the `ZF-TEST-MODE` lines from `api/.env`.
   - Run `sudo zf-test-mode off`.
   - Run `pm2 restart pulpit-api`.
   - Check that the log shows the scheduler on.
5. **Forward the old admin server to the new one:** an nginx proxy for all its hosts, as was done from the fleets server on 17 Oct, so stale DNS still lands on the new server.
6. **DNS (Route 53).**
   - Zone pulpitcabs.com (Z04783941DR0DJF1LZJ53): admin, api.
   - Zone zeniafleets.com (Z02944392R4HC6RG6H45C): control, fleets, client.
   - Point all five at the new address, TTL 300.
7. **Old fleets server:** repoint its `zenia-forward-to-admin` proxy from 13.234.122.151 to the new address. rider.pulpitcabs.com stays there until Razorpay is live on the platform.
8. **Verify publicly:**
   - pages and bundles
   - `/health`
   - the six quotes
   - one website enquiry arriving
   - certificate renewal dry runs

**Rollback.**
1. Point the five records back to 13.234.122.151.
2. Remove the forward on the admin server and run `pm2 start pulpit-api` there.
3. Anything written on the new server in between is still on its disk and in its backups.

## After the switch

- The admin server (i-0f8e81c2e832c191a) stays stopped but kept for 30 days, then it is deleted together with the other old servers. The cleanup list is in the migration plan.
- Delete the copied `.env.bak` and `.env.bak-gmapsfix` files in the app folder once nothing needs them.
