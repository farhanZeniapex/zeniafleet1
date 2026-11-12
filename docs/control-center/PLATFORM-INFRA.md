# Platform module (Control Center > Platform)

The staff-only page at `/zenia/platform` that shows, from the ZeniaFleets backend, that ZeniaFleets, the apps, the app APIs and the databases work: what each public address points to, which server answers, whether the certificate is fine, and which database the API is reading. It can ping everything, repoint an unlocked A record to another server after a preflight, and store and test database connections.

Backend: `api/src/routes/platform-infra.js` (mounted at `/admin/v1/platform/infra` from `routes/platform-control.js`, behind the platform realm gate) and `api/src/services/infra/` (`aws.js`, `probe.js`, `registry.js`, `dbstatus.js`). Frontend: `admin/src/pages/control/Platform.jsx` and `platform.css`. Test: `api/src/test-platform-infra.js`.

Nothing in this module starts, stops or resizes a server, and nothing switches the running API's own database. Those stay in AWS and in the runbook.

## Tabs

| Tab | Shows | Source |
|---|---|---|
| Map | One picture: public addresses on the left, servers in the middle, databases on the right. Lines are coloured by the last probe (green up, amber slow or certificate under 30 days or no fixed IP, red down, dangling or outside the account, grey not checked yet). Each node carries its own label, so there is no legend to read. | `GET /infra/overview` |
| Addresses | Every record of the managed zones: address, type, what it points to (value plus the server name, "CloudFront", "Zoho" or "outside this account"), status from the last probe (dot, latency, the health `service`), certificate days left, and actions: Check, Repoint, Undo. Locked rows show a lock with the reason instead of Repoint. | `GET /infra/addresses`, `POST /infra/addresses/check`, `POST /infra/addresses/preflight`, `POST /infra/addresses/repoint`, `POST /infra/addresses/undo` |
| Servers | Every EC2 instance: name, type, state, public IP with "fixed" (Elastic IP) or "not fixed, changes on restart", private IP, zone, root disk GB, the addresses pointing at it and the API health found on them. Servers with an address come first; the rest fold away. | `GET /infra/servers` |
| Apps and APIs | The registry of apps and the API addresses each one calls, grouped by app: method GET, path, status dot, latency, resolved IP and matched server. Check all, or one row. Tenant custom domains from `tenant_settings` are added at runtime. | `GET /infra/apps`, `POST /infra/apps/check` |
| Databases | The platform database as the API sees it (host masked, database, MySQL version, size, tables, open connections, uptime, key row counts) and the saved connections with Test, Edit, Remove, plus Add connection with a Test button before Save. | `GET /infra/databases`, `POST /infra/databases/test`, `POST /infra/databases`, `PATCH /infra/databases/:id`, `DELETE /infra/databases/:id` |

### Connection tests

`POST /infra/databases/test` opens one short-lived mysql2 connection (5 second connect timeout, the `LOCAL_FILES` client flag removed so the process never advertises `LOAD DATA LOCAL`), runs `SELECT VERSION()` and a table count, and closes. A saved connection (`{ id }`) gets the detailed reason on failure (wrong password, unknown database, nothing listening) because its owner stored the address. Unsaved details typed in the dialog get one sentence for every failure ("Could not connect with these details. Check the host, port, user, password and database."), so open, closed and filtered ports read the same; `localhost`, `127.*`, `::1`, `0.0.0.0`, `169.254.*` and host names resolving to them are refused with a 400 (private VPC ranges such as 172.31.x stay allowed, the platform database lives there); at most 20 unsaved tests an hour per API process; and every unsaved test writes an `infra` audit row with field `db_test`, `host:port` and `ok` or `failed`, never the password or the reason.

"Check everything" at the top right probes every web address of the managed zones and every app endpoint, shows progress, then reloads the open tab. Results are kept in the API's memory with a timestamp (they are a cache of checks and are lost on restart).

## What a probe does

`httpsCheck(host, { ip })` makes an HTTPS GET of `/health`, then `/` when `/health` gives no JSON `service`, with a 6 second idle timeout and an 8 second overall deadline that closes the socket (so a server dripping one byte at a time cannot hold a worker; the body is capped at 64 KB and the socket closed at the cap). With `ip` it connects to that address with SNI and the Host header set to the hostname, so a server can be tested for a name before DNS points there. It reports status, latency, the certificate subject (host name only) and days left, whether a browser would trust the certificate (`tls_ok`, `tls_error`), the `service` from a JSON health answer and the error in plain words. Response headers, body text and certificate alt names never leave the server. Only GETs, never a POST, never a token.

Every probe goes to a public address only. A given `ip` is refused when it is loopback, private (10/8, 172.16/12, 192.168/16, 100.64/10), link-local (169.254/16), multicast or an IPv4-mapped form of those; a bare hostname is resolved first and refused when any of its addresses is non-public, then the request goes to the resolved address. So the API box cannot be used to map the VPC.

`POST /infra/addresses/check` probes only A and alias records of the managed zones; a name in `names` that is not such a record is ignored (the answer carries `ignored`). `POST /infra/addresses/preflight` applies the same gates as the repoint (a repointable record, a public IP of one of this account's servers) and is limited to 30 an hour per API process.

App endpoints are GETs that need no sign-in: a `/health`, a public page, or a protected door where a 401 proves the API is up (`ok_status: [401]`).

## How repoint is protected

1. Only plain A records in a managed zone (`INFRA_ZONES`). Alias records, CNAMEs and everything MX, TXT, NS and SOA are never changed from here.
2. Locked names are refused with the message "Pulpit's live website and booking stack. Locked so a console click cannot take the website down." Default lock list: `pulpitcabs.com`, `www.pulpitcabs.com`, `customerapi.pulpitcabs.com`, `driverapi.pulpitcabs.com`, `driver.pulpitcabs.com`, `customer.admin.pulpitcabs.com`, `www.customer.admin.pulpitcabs.com`, `zeniafleets.com`, `www.zeniafleets.com`.
3. The target `ip` must be a public IPv4 address that is the public IP of an EC2 instance in this AWS account (the EC2 list, cached 60 seconds). Private, loopback, link-local and unknown addresses are refused with a 400 before anything is probed. The same rule applies to the preflight.
4. The caller must type the hostname exactly as `confirm`.
5. Preflight: `httpsCheck(name, { ip })` against the target must come back 200 with a trusted certificate for that hostname and a JSON `service` field. Otherwise the change is refused with the probe's error in plain words and DNS is not touched. The dialog shows this result live before the button is enabled.
6. At most 5 repoints (undo included) an hour per API process (429 after that). Preflights have their own limit of 30 an hour.
7. On success: one UPSERT with TTL 60, then an audit row in `billing_audit` with scope `infra`, entity the hostname, field `a_record`, old value `ip|ttl` (the previous address and its TTL), new value, who, and the reason. The answer carries the Route 53 change id and the previous value.
8. When Route 53 refuses the write (or AWS cannot be reached at all) the answer is HTTP 502 with `ok: false` and a plain message; the hourly counter is not touched and no audit row is written. Reads without AWS access still answer 200 with `aws: { ok: false, reason }`.
9. Undo restores the previous value and its previous TTL from the latest `infra` audit row for that hostname (no preflight), still refuses locked names, and writes its own audit row. Rows written before the TTL was kept restore with TTL 60.

## AWS access and the IAM role

Credentials come from the SDK default chain: environment keys, the shared credentials file on a developer Mac, or the EC2 instance role in production. The module never returns a key; it reports the credential source and the account id seen on the instances.

When access is missing (no credentials or AccessDenied) every AWS-backed read answers `aws: { ok: false, reason }` and the page shows "AWS access is not set up on this server" with the steps below. Apps and databases keep working without AWS; the address checks, preflight and repoint need the zone and server lists and so answer without results (reads) or with a 502 (writes) until access is set up. AWS error text is never passed through: known codes get their own sentence, everything else "AWS did not accept the request. Check the server's permissions and try again." with the raw message in the server log.

Steps for production (Box A, the API host):

1. In IAM create a policy from `deploy/control-center/iam-infra-policy.json`. It allows Route 53 `ListHostedZones` (account wide, to find the two zones by name), `ListResourceRecordSets` and `ChangeResourceRecordSets` only on the two hosted zones `Z02944392R4HC6RG6H45C` (zeniafleets.com) and `Z04783941DR0DJF1LZJ53` (pulpitcabs.com), plus EC2 `DescribeInstances`, `DescribeAddresses`, `DescribeVolumes`. Nothing else: these six actions are exactly the calls `services/infra/aws.js` makes.
2. Attach the policy to the instance role of the API server (the same role that `deploy/s3-role.sh` set up for documents, or a new role attached to the instance in the EC2 console).
3. Reload the Platform page. No restart is needed: the SDK picks the role up on the next call.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `INFRA_ZONES` | `zeniafleets.com,pulpitcabs.com` | Hosted zone names the module lists and may change. Other zones in the account are ignored. |
| `INFRA_PROTECTED` | empty | Comma list of extra hostnames to lock. |
| `INFRA_UNLOCK` | empty | Comma list of hostnames removed from the lock on this server, when the owner decided that. |
| `AWS_REGION` | `ap-south-1` | EC2 region. Route 53 is always signed in us-east-1. |

## New npm packages

`@aws-sdk/client-route-53` and `@aws-sdk/client-ec2` were added to `api/package.json` dependencies. `deploy/deploy.sh` ships source only and already runs `npm ci --omit=dev` (falling back to `npm install --omit=dev`) in `/opt/zenia-fleets/api` before the migrations and the restart, so the packages install on the server on the next deploy without any change to the script.

## Migration

`api/src/migrate-platform-infra.js` creates the `platform_db_connections` table (idempotent, additive, through `schema-sync.ensureSchema`). Append it to the `migrate` chain in `api/package.json`:

```
&& node src/migrate-platform-infra.js
```

The table: id, name, purpose (`platform` | `tenant` | `archive` | `other`), host, port, username, database_name, password_enc (sealed with `services/notify/secretbox`, never returned), tenant_ids (JSON), last_test_at, last_test_ok, last_test_note, created_by, created_at, updated_at.

## Tests

- `node src/test-platform-infra.js`: in process, fake AWS clients through `aws.setClients()`, stubbed probes through `probe.setHttpsCheck()` and `probe.setHttpGet()`; the database tests use the API's own local MySQL. Everything written is removed.
- `npm run test:guard`: `routes/platform-infra.js` is listed in `test-route-guard.js` at `/platform/infra`; every route resolves through the `/platform` rule.
