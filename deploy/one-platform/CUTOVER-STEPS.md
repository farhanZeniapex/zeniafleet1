# Cutover to the admin box: the steps that need the owner

State on 17 Oct 2026: the admin box (13.234.122.151) runs the new code, has a scratch copy of the fleets database (`rh_a`), A's uploads, the portal, rider and user-app bundles, and nginx sites plus certificates for fleets.zeniafleets.com, client.zeniafleets.com and rider.pulpitcabs.com (all answer locally on the box). The practice merge passed: 5,479 rows to add, nothing changed or removed on the admin box, 15 rows kept as they are on the admin box.

## Step A: apply the merge (on the admin box, as ubuntu)

Replaces the 10 placeholder day-option rows seeded by a migration on 16 Oct with the real ones from the fleets server, then inserts every row the admin box lacks. Fare tables, coupons, enquiries and messaging providers are never touched (checked by checksum). Backup first: /home/ubuntu/backups/pre-merge-20261016-220016/fleet_ops.sql.gz.

```bash
cd /home/ubuntu/pulpit-newbox-final/backend/api && sudo mysql -e "CREATE TABLE IF NOT EXISTS zf_scratch.gov_day_options_seeded_b AS SELECT * FROM fleet_ops.gov_day_options; DELETE FROM fleet_ops.gov_day_options WHERE created_at >= '2026-10-16 21:00:00'" && sudo sh -c 'DB_HOST=127.0.0.1 DB_PORT=3306 DB_USER=$(awk "/^user/{print \$3; exit}" /etc/mysql/debian.cnf) DB_PASS=$(awk "/^password/{print \$3; exit}" /etc/mysql/debian.cnf) SRC_DB=rh_a DST_DB=fleet_ops MODE=apply API_DIR=/home/ubuntu/pulpit-newbox-final/backend/api REPORT=/home/ubuntu/backups/merge-apply.json node /home/ubuntu/deploy-kit/merge/merge-a-into-b.js'
```

Expected last line: `RESULT: committed`. If it says rolled back, nothing changed; send the output.

## Step B: copy six integration keys from the fleets server (values never shown)

Needed before rider.pulpitcabs.com moves (rider OTP SMS and payments). Run on your Mac:

```bash
ssh -i ~/.ssh/Zenia_Fleets.pem ubuntu@13.203.78.125 'sudo grep -E "^(RAZORPAY_KEY_ID|RAZORPAY_KEY_SECRET|RAZORPAY_WEBHOOK_SECRET|TWOFACTOR_API_KEY|RIDER_PORTAL_URL|SALESIQ_BOT_TOKEN)=" /opt/zenia-fleets/api/.env' | ssh -i ~/.ssh/PULPIT_New_Backend.pem ubuntu@13.234.122.151 'E=/home/ubuntu/pulpit-newbox-final/backend/api/.env; while IFS= read -r l; do k=${l%%=*}; grep -q "^$k=" $E || echo "$l" >> $E; done; chmod 600 $E; cd /home/ubuntu/pulpit-newbox-final/backend/api && pm2 restart pulpit-api --update-env && sleep 3 && curl -s http://127.0.0.1:5055/health'
```

## Step C: switch the three addresses to the admin box (Claude does this on your word)

Route 53: fleets.zeniafleets.com and client.zeniafleets.com (zone Z02944392R4HC6RG6H45C), rider.pulpitcabs.com (zone Z04783941DR0DJF1LZJ53) -> 13.234.122.151. Then on the fleets server set NOTIFY_SCHEDULER=off and restart its API so reminders are not sent twice while it stays as a fallback.

## Rollback
- Merge: `sudo mysql fleet_ops < <(gunzip -c /home/ubuntu/backups/pre-merge-20261016-220016/fleet_ops.sql.gz)` restores the admin box database to before the merge.
- Addresses: point the three records back at 13.203.78.125.
