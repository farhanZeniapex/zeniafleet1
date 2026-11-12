"use strict";
/**
 * Platform (infrastructure) module test. In process: express on a random port,
 * the real admin router (auth + realm gate), fake AWS clients injected through
 * services/infra/aws.setClients() and a stubbed HTTPS probe, so nothing here
 * touches AWS or the internet. The database tests use the local MySQL the API
 * itself is configured for. Everything written is removed in finally.
 *
 *   0. probe guards: public-address classifier, a private ip or a host that
 *      resolves to one is refused before any socket opens, the overall
 *      deadline ends a slow drip, client-safe probe shape, audit value with
 *      TTL, AWS errors never pass provider text through
 *   1. addresses: protection, dangling and server-match flags, zone filter
 *   2. overview shape
 *   3. check stores stripped results, ignores names outside the zones
 *   4. repoint refusals: locked name, wrong confirm, failed preflight, bad
 *      input, private ip, ip outside the account, alias, unknown name,
 *      foreign zone (DNS never changed); the preflight has the same gates
 *   5. repoint happy path: UPSERT TTL 60 + audit row with the old TTL; undo
 *      restores value and TTL + audits
 *   6. rate limits: the sixth change in an hour is refused; preflights have
 *      their own counter (30)
 *   7. AWS unavailable: reads answer { aws: {ok:false} }; a refused Route 53
 *      write answers 502 with no audit row and no counter tick
 *   8. realm: a token without realm "platform" is refused
 *   9. databases: unsaved tests refuse this box's own addresses, give one
 *      generic failure, are audited and limited; saved tests keep the detail;
 *      LOCAL_FILES is off; save (no password in any answer), list, edit, delete
 *  10. apps registry and an app check with a stubbed GET (no body text)
 *
 *   node src/test-platform-infra.js
 */
process.env.DOC_STORAGE = "local";
require("./env");
const os = require("os");
const http = require("http");
const express = require("express");
const jwt = require("jsonwebtoken");
const { Op } = require("sequelize");
const { sequelize, models } = require("./db");
const aws = require("./services/infra/aws");
const probe = require("./services/infra/probe");
const dbstatus = require("./services/infra/dbstatus");
const infra = require("./routes/platform-infra");

const SECRET = process.env.JWT_SECRET || "change-me-local-only";
const STAFF = "infra.test@zeniafleets.test";
const RUN = Date.now().toString(36);
const CONN_NAME = `Infra test DB ${RUN}`;

let passed = 0;
const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); passed++; };
// probe fields that must never reach a client ("server" the header is proven absent by the exact-keys check on publicProbe; "server" the matched EC2 box is a legitimate route field)
const STRIPPED = ["body_hint", "location", "alt_names", "content_type", "issuer", "valid_to"];
const hasNone = (obj, keys = STRIPPED) => { const t = JSON.stringify(obj); return keys.every((k) => !t.includes(`"${k}"`)); };

// ── fake AWS ────────────────────────────────────────────────────────────────
// Public documentation ranges stand in for real addresses: the account owns 203.0.113.x, 198.51.100.9 is a stranger.
const ZF = "ZTESTZF", PC = "ZTESTPC";
const A_HOST = "infratest-a.zeniafleets.com", DANGLING = "infratest-dangling.zeniafleets.com", B_HOST = "infratest-b.pulpitcabs.com";
const IP1 = "203.0.113.1", IP2 = "203.0.113.2", DANGLING_IP = "203.0.113.99", FREE_EIP = "203.0.113.77", STRANGER = "198.51.100.9";
const rr = (Name, Type, values, TTL = 300) => ({ Name: Name + ".", Type, TTL, ResourceRecords: values.map((Value) => ({ Value })) });
function makeFake() {
  const records = {
    [ZF]: [
      { Name: "zeniafleets.com.", Type: "A", AliasTarget: { DNSName: "dtest.cloudfront.net.", HostedZoneId: "Z2FDTNDATAQYW2" } },
      rr("zeniafleets.com", "NS", ["ns-1.awsdns.test."], 172800),
      rr("zeniafleets.com", "SOA", ["ns-1.awsdns.test. hostmaster. 1 7200 900 1209600 86400"], 900),
      rr("zeniafleets.com", "TXT", ['"v=spf1 -all"']),
      rr(A_HOST, "A", [IP1]),
      rr(DANGLING, "A", [DANGLING_IP]),
      rr("_acme.zeniafleets.com", "CNAME", ["_x.acm-validations.aws."]),
    ],
    [PC]: [
      rr("pulpitcabs.com", "A", [IP2]),
      rr(B_HOST, "A", [IP2]),
      rr("support.pulpitcabs.com", "CNAME", ["desk.cs.zohohost.in."]),
    ],
  };
  const fake = { changes: [], fail: null, failWrite: null };
  const throwAs = (f) => { const e = new Error(f.message); e.name = f.name; throw e; };
  const send = async (cmd) => {
    if (fake.fail) throwAs(fake.fail);
    const n = cmd.constructor.name, i = cmd.input || {};
    if (n === "ListHostedZonesCommand") return { HostedZones: [
      { Id: `/hostedzone/${ZF}`, Name: "zeniafleets.com.", ResourceRecordSetCount: records[ZF].length },
      { Id: "/hostedzone/ZOTHER", Name: "other.test.", ResourceRecordSetCount: 2 },
      { Id: `/hostedzone/${PC}`, Name: "pulpitcabs.com.", ResourceRecordSetCount: records[PC].length },
    ], IsTruncated: false };
    if (n === "ListResourceRecordSetsCommand") return { ResourceRecordSets: records[i.HostedZoneId] || [], IsTruncated: false };
    if (n === "ChangeResourceRecordSetsCommand") {
      if (fake.failWrite) throwAs(fake.failWrite);
      fake.changes.push(i);
      for (const c of i.ChangeBatch.Changes) {
        const set = c.ResourceRecordSet;
        const list = records[i.HostedZoneId];
        const idx = list.findIndex((r) => r.Name === set.Name && r.Type === set.Type);
        if (idx >= 0) list[idx] = set; else list.push(set);
      }
      return { ChangeInfo: { Id: `/change/CTEST${fake.changes.length}`, Status: "PENDING", SubmittedAt: new Date() } };
    }
    if (n === "DescribeInstancesCommand") return { Reservations: [{ OwnerId: "000000000000", Instances: [
      { InstanceId: "i-test1", InstanceType: "t3.micro", State: { Name: "running" }, PublicIpAddress: IP1, PrivateIpAddress: "172.31.0.1", Placement: { AvailabilityZone: "ap-south-1a" }, RootDeviceName: "/dev/sda1", BlockDeviceMappings: [{ DeviceName: "/dev/sda1", Ebs: { VolumeId: "vol-t1" } }], Tags: [{ Key: "Name", Value: "Test Box A" }], LaunchTime: new Date("2026-01-01") },
      { InstanceId: "i-test2", InstanceType: "t3.medium", State: { Name: "running" }, PublicIpAddress: IP2, PrivateIpAddress: "172.31.0.2", Placement: { AvailabilityZone: "ap-south-1b" }, RootDeviceName: "/dev/sda1", BlockDeviceMappings: [{ DeviceName: "/dev/sda1", Ebs: { VolumeId: "vol-t2" } }], Tags: [{ Key: "Name", Value: "Test Box B" }], LaunchTime: new Date("2026-01-02") },
      { InstanceId: "i-test3", InstanceType: "t2.micro", State: { Name: "stopped" }, PrivateIpAddress: "172.31.0.3", Placement: { AvailabilityZone: "ap-south-1a" }, Tags: [] },
    ] }] };
    if (n === "DescribeAddressesCommand") return { Addresses: [{ PublicIp: IP2, InstanceId: "i-test2" }, { PublicIp: FREE_EIP }] };
    if (n === "DescribeVolumesCommand") return { Volumes: [{ VolumeId: "vol-t1", Size: 8 }, { VolumeId: "vol-t2", Size: 20 }] };
    throw new Error("fake AWS: unknown command " + n);
  };
  fake.clients = { route53: { send }, ec2: { send } };
  return fake;
}

/** A stubbed probe answer that deliberately carries everything the real one used to, so the strip is tested. */
const UP = (over = {}) => async (host, { ip } = {}) => ({
  host, ip: ip || IP1, status: 200, latency_ms: 12, service: "zeniafleets-api", tls_ok: true, tls_error: null, error: null, path: "/health",
  cert: { subject: host, days_left: 80, issuer: "Test CA", valid_to: "2027-01-01T00:00:00.000Z", alt_names: [host, "secret-internal.example"] },
  server: "nginx/1.24", location: "https://elsewhere.example/", content_type: "application/json", body_hint: "<title>internal page</title>",
  ...over,
});

/** First non-internal IPv4 of this machine, for sockets that must not be loopback. */
const lanIp = () => Object.values(os.networkInterfaces()).flat().find((a) => a && (a.family === "IPv4" || a.family === 4) && !a.internal)?.address || null;

async function main() {
  await sequelize.authenticate();
  const fake = makeFake();
  aws.setClients(fake.clients);
  infra._resetChecks();
  const app = express();
  app.use(express.json());
  app.use("/admin/v1", require("./routes/admin")); // real auth + realm gate
  const server = app.listen(0);
  const root = `http://127.0.0.1:${server.address().port}`;
  const PTOKEN = jwt.sign({ id: 990002, email: STAFF, role: "platform_admin", name: "Infra Test", tid: null, realm: "platform" }, SECRET, { expiresIn: "1h" });
  const NOREALM = jwt.sign({ id: 990002, email: STAFF, role: "platform_admin", name: "Infra Test", tid: null }, SECRET, { expiresIn: "1h" });
  const raw = async (m, p, b, headers = {}) => {
    const r = await fetch(root + p, { method: m, headers: { "Content-Type": "application/json", ...headers }, body: b ? JSON.stringify(b) : undefined });
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { json = { text }; }
    return { status: r.status, json, text };
  };
  const P = (m, p, b) => raw(m, `/admin/v1/platform/infra${p}`, b, { Authorization: `Bearer ${PTOKEN}` });
  const okP = async (m, p, b) => { const r = await P(m, p, b); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${r.json.message}`); return r.json; };
  const audits = (entity) => models.billing_audit.findAll({ where: { scope: "infra", entity, changed_by: STAFF }, order: [["id", "ASC"]] });
  const connIds = [];
  let drip = null;
  const lan = lanIp();

  try {
    // ── 0. probe guards (no network: the real probe refuses before it would connect) ──
    for (const ip of ["127.0.0.1", "10.0.0.5", "172.16.0.1", "172.31.8.151", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "224.0.0.1", "240.0.0.1", "::1", "::", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::7f00:1", "0177.0.0.1", "", "garbage"]) {
      assert(probe.isPublicIp(ip) === false, `${ip || "(empty)"} is not public`);
    }
    for (const ip of ["8.8.8.8", IP1, STRANGER, "172.32.0.1", "100.128.0.1", "::ffff:8.8.8.8", "2606:4700::1111"]) assert(probe.isPublicIp(ip) === true, `${ip} is public`);
    assert(probe.isLoopbackOrLinkLocal("127.0.0.1") && probe.isLoopbackOrLinkLocal("169.254.169.254") && probe.isLoopbackOrLinkLocal("::1") && !probe.isLoopbackOrLinkLocal("172.31.8.151") && !probe.isLoopbackOrLinkLocal("10.0.0.1"), "loopback and link-local are local, private VPC ranges are not");
    let pr = await probe.httpsCheck("internal.example", { ip: "10.0.0.5" });
    assert(pr.status === 0 && pr.error === probe.NOT_PUBLIC && pr.latency_ms === 0, "the real probe refuses a private ip before connecting: " + pr.error);
    pr = await probe.httpsCheck("metadata.example", { ip: "169.254.169.254" });
    assert(pr.status === 0 && pr.error === probe.NOT_PUBLIC, "the real probe refuses the metadata address");
    pr = await probe.httpGet("https://127.0.0.1:8443/health");
    assert(pr.status === 0 && pr.error === probe.NOT_PUBLIC, "an ip literal in the URL is classified too");
    probe.setDnsLookup(async () => ["10.0.0.5"]);
    pr = await probe.httpsCheck("internal.example");
    assert(pr.status === 0 && /private or local address/.test(pr.error) && pr.ip === null, "a host that resolves to a private address is refused: " + pr.error);
    probe.setDnsLookup(async () => ["203.0.113.5", "192.168.1.9"]);
    pr = await probe.httpGet("https://mixed.example/");
    assert(pr.status === 0 && /private or local address/.test(pr.error), "one private answer among public ones refuses the whole host");
    probe.setDnsLookup(async () => []);
    pr = await probe.httpsCheck("nowhere.example");
    assert(pr.status === 0 && /does not resolve/.test(pr.error), "an unresolvable host is reported, not connected");
    probe.setDnsLookup(null);
    // overall deadline and body cap, on the connection layer itself (the guarded entry points refuse loopback, as tested above)
    let dripSockets = 0;
    drip = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      if (req.url === "/big") { res.end("{\"service\":\"big\"}" + "x".repeat(probe.MAX_BODY * 3)); return; }
      res.write("{\"service\":\"drip\"");
      const t = setInterval(() => { try { res.write("x"); } catch { clearInterval(t); } }, 250);
      res.on("close", () => { clearInterval(t); dripSockets++; });
    });
    await new Promise((r) => drip.listen(0, "127.0.0.1", r));
    const dripBase = `http://127.0.0.1:${drip.address().port}`;
    pr = await probe.httpGet(`${dripBase}/drip`);
    assert(pr.status === 0 && pr.error === probe.NOT_PUBLIC, "the guarded GET never reaches a loopback server");
    let t0 = Date.now();
    pr = await probe._unguardedGetForTests(`${dripBase}/drip`, { deadlineMs: 1200 });
    let took = Date.now() - t0;
    assert(pr.status === 200 && /No complete answer within 1 seconds/.test(pr.error) && took < 3000, `the overall deadline ends a slow drip (${took} ms, status ${pr.status}, ${pr.error})`);
    await new Promise((r) => setTimeout(r, 100));
    assert(dripSockets === 1, "the dripping socket was destroyed on the deadline");
    t0 = Date.now();
    pr = await probe._unguardedGetForTests(`${dripBase}/big`, { deadlineMs: 5000 });
    took = Date.now() - t0;
    assert(pr.status === 200 && pr.error === null && took < 2000, `a body over the cap is cut at the cap and the probe still answers (${took} ms)`);
    drip.close(); drip = null;
    // the client-safe shape
    const shaped = infra.publicProbe(await UP()(A_HOST, { ip: IP2 }));
    assert(hasNone(shaped) && shaped.cert_subject === A_HOST && shaped.cert_days_left === 80 && shaped.service === "zeniafleets-api" && shaped.status === 200 && shaped.tls_ok === true && shaped.ip === IP2, "publicProbe keeps status, latency, tls, service, cert subject and days; drops headers, body text and alt names");
    assert(infra.publicProbe({ status: 200, cert: { subject: "CN=Evil <script>", days_left: 3 } }).cert_subject === null, "a certificate subject that is not a host name is dropped");
    assert(Object.keys(shaped).sort().join(",") === "cert_days_left,cert_subject,error,host,ip,latency_ms,service,status,tls_error,tls_ok", "publicProbe has exactly the allowed keys");
    // audit value with TTL
    assert(infra.packPrev([IP1], 300) === `${IP1}|300` && infra.packPrev([IP1, IP2], null) === `${IP1},${IP2}`, "packPrev writes ip|ttl");
    let pp = infra.parsePrev(`${IP1},${IP2}|300`);
    assert(pp.ips.length === 2 && pp.ips[1] === IP2 && pp.ttl === 300, "parsePrev reads ips and ttl");
    pp = infra.parsePrev(IP1);
    assert(pp.ips[0] === IP1 && pp.ttl === null, "an old row without a ttl parses with ttl null");
    // AWS errors in plain words only
    let ex = aws.explain(Object.assign(new Error("Tried to create resource record set [name='x.zeniafleets.com.', type='A'] but it already exists"), { name: "InvalidChangeBatch" }));
    assert(ex instanceof aws.AwsUnavailable && ex.code === "InvalidChangeBatch" && /Route 53 did not accept/.test(ex.reason) && !/zeniafleets/.test(ex.reason), "a known AWS code gets its own sentence, never the raw text");
    ex = aws.explain(Object.assign(new Error("zone Z0123456789 request id 6f1e-abc"), { name: "SomethingOdd" }));
    assert(ex.reason === aws.GENERIC_AWS_ERROR && ex.code === "SomethingOdd" && !/Z0123456789|6f1e/.test(ex.reason), "an unknown AWS error gets the generic sentence");
    ex = aws.explain(Object.assign(new Error("x"), { name: "bad code with spaces and a very long text that is not an identifier at all" }));
    assert(ex.code === "Unknown", "a code that is not an identifier becomes Unknown");
    console.log("  ✓ probe guards: classifier, private ip refused, host resolving private refused, deadline, strip, audit ttl, plain AWS errors");

    // ── 1. addresses ────────────────────────────────────────────────────────
    let j = await okP("GET", "/addresses");
    assert(j.aws.ok === true, "aws reachable through the fake clients");
    assert(j.zones.length === 2 && j.zones.includes("zeniafleets.com") && j.zones.includes("pulpitcabs.com"), "only the two allowed zones are listed (other.test filtered out)");
    const byName = (name, type = "A") => j.addresses.find((r) => r.name === name && r.type === type);
    const a = byName(A_HOST);
    assert(a && a.values[0] === IP1 && a.server?.name === "Test Box A" && a.server_label === "Test Box A" && a.dangling === false && a.protected === false && a.web_host === true, "A record matched to its server, not dangling, not protected");
    assert(a.can_undo === false && a.check === null && a.undo_ttl === null, "no undo and no check before anything happened");
    const d = byName(DANGLING);
    assert(d && d.dangling === true && d.server === null && d.server_label === "outside this account", "A record pointing at no instance is dangling and outside this account");
    const pc = byName("pulpitcabs.com");
    assert(pc && pc.protected === true && pc.protected_reason === infra.LOCK_TEXT && pc.server?.name === "Test Box B", "pulpitcabs.com is locked with the plain explanation");
    const zfAlias = byName("zeniafleets.com");
    assert(zfAlias && zfAlias.alias && zfAlias.protected === true && zfAlias.server_label === "CloudFront" && zfAlias.dangling === false, "alias record reads as CloudFront and is locked");
    assert(byName("zeniafleets.com", "NS").protected && byName("zeniafleets.com", "SOA").protected && byName("zeniafleets.com", "TXT").protected, "NS, SOA and TXT are always locked");
    assert(byName("_acme.zeniafleets.com", "CNAME").web_host === false && byName("support.pulpitcabs.com", "CNAME").server_label === "Zoho", "CNAMEs are labelled and not probed as web hosts");
    assert(j.servers.length === 2 && j.lock_text === infra.LOCK_TEXT, "servers with a public IP offered for the repoint picker");
    console.log("  ✓ addresses: protection, dangling, server match, zone filter");

    // ── 2. overview ─────────────────────────────────────────────────────────
    j = await okP("GET", "/overview");
    assert(j.aws.ok && j.aws.account === "000000000000" && typeof j.aws.source === "string", "overview reports the account and the credential source, never a key");
    assert(JSON.stringify(j).indexOf("AKIA") === -1, "no access key text in the overview");
    assert(j.zones.length === 2 && j.zones[0].records.length > 0, "overview zones carry their records");
    assert(j.servers.length === 3 && j.servers.find((s) => s.id === "i-test2").elastic === true && j.servers.find((s) => s.id === "i-test1").elastic === false, "elastic flag from DescribeAddresses");
    assert(j.servers.find((s) => s.id === "i-test1").root_gb === 8 && j.servers.find((s) => s.id === "i-test2").root_gb === 20, "root disk size from DescribeVolumes");
    assert(j.servers.find((s) => s.id === "i-test1").hostnames.includes(A_HOST), "hostnames attached to the server they point at");
    assert(j.unattached_eips.length === 1 && j.unattached_eips[0] === FREE_EIP, "unattached elastic IPs listed");
    assert(j.databases.platform && typeof j.databases.platform.version === "string" && j.databases.platform.tables > 0, "platform database status read");
    assert(Array.isArray(j.apps) && j.apps.length >= 10 && j.apps.every((x) => x.endpoints.every((e) => e.method === "GET")), "apps registry present, every endpoint a GET");
    assert(j.protected_names.includes("customerapi.pulpitcabs.com") && j.protected_names.includes("www.zeniafleets.com"), "default protected names listed");
    console.log("  ✓ overview shape");

    // ── 3. check ────────────────────────────────────────────────────────────
    probe.setHttpsCheck(UP());
    j = await okP("POST", "/addresses/check", { names: [A_HOST] });
    assert(j.count === 1 && j.ignored === 0 && j.results[A_HOST].status === 200 && j.results[A_HOST].service === "zeniafleets-api" && j.at, "check returns the probe result with a timestamp");
    assert(hasNone(j.results[A_HOST]) && j.results[A_HOST].cert_days_left === 80 && j.results[A_HOST].cert_subject === A_HOST, "check results carry no headers, body text or alt names");
    j = await okP("POST", "/addresses/check", { names: [A_HOST, "internal.example", "evil.other.test", "support.pulpitcabs.com", "nope.zeniafleets.com"] });
    assert(j.count === 1 && j.ignored === 4 && Object.keys(j.results).join() === A_HOST, "names outside the zones, CNAMEs and unknown names are ignored, never probed");
    j = await okP("POST", "/addresses/check", { names: ["zeniafleets.com"] });
    assert(j.count === 1 && j.results["zeniafleets.com"], "an alias A record of a managed zone can be checked by name");
    j = await okP("GET", "/addresses");
    const checked = j.addresses.find((r) => r.name === A_HOST).check;
    assert(checked?.service === "zeniafleets-api" && j.checks.at && hasNone(checked), "the addresses list carries the last (stripped) check");
    assert(hasNone(j), "nothing in the addresses answer carries a stripped field");
    j = await okP("POST", "/addresses/check", {});
    assert(j.count === 5 && j.results[DANGLING] && !j.results["_acme.zeniafleets.com"] && !j.results["support.pulpitcabs.com"], "check with no names probes every A record that looks like a web host (5), not CNAMEs or ACME labels");
    j = await okP("GET", "/servers");
    const s1 = j.servers.find((s) => s.id === "i-test1");
    assert(s1.health.length === 1 && s1.health[0].service === "zeniafleets-api" && /AWS/.test(j.note), "servers show the API health found on their hostnames");
    j = await okP("GET", "/overview");
    assert(hasNone(j), "nothing in the overview carries a stripped field");
    let r = await P("POST", "/addresses/check", { names: ["not a host"] });
    assert(r.status === 400, "bad host name refused");
    console.log("  ✓ check everything");

    // ── 4. repoint and preflight refusals ───────────────────────────────────
    r = await P("POST", "/addresses/repoint", { name: "pulpitcabs.com", ip: IP1, confirm: "pulpitcabs.com" });
    assert(r.status === 403 && /locked/.test(r.json.message) && r.json.message.includes(infra.LOCK_TEXT), "locked name refused with the plain explanation: " + r.json.message);
    r = await P("POST", "/addresses/repoint", { name: A_HOST, ip: IP2, confirm: "something-else" });
    assert(r.status === 400 && /Type the host name exactly/.test(r.json.message), "wrong confirm refused");
    let probed = 0;
    probe.setHttpsCheck(async (host, { ip }) => { probed++; return { host, ip, status: 0, error: "Connection refused on port 443 (nothing is listening there)", tls_ok: false, service: null, cert: null }; });
    r = await P("POST", "/addresses/repoint", { name: A_HOST, ip: IP2, confirm: A_HOST });
    assert(r.status === 409 && /Connection refused/.test(r.json.message) && /nginx site/.test(r.json.message), "failed preflight refused in plain words: " + r.json.message);
    r = await P("POST", "/addresses/repoint", { name: A_HOST, ip: IP2, confirm: A_HOST.toUpperCase() });
    assert(r.status === 409, "confirm is compared case-insensitively on the host name (reaches the preflight, which fails)");
    // private, loopback, link-local and stranger addresses: refused before any probe
    probed = 0;
    for (const ip of ["10.0.0.5", "127.0.0.1", "169.254.169.254", "172.31.0.2", "192.168.1.1", "100.64.0.1"]) {
      r = await P("POST", "/addresses/repoint", { name: A_HOST, ip, confirm: A_HOST });
      assert(r.status === 400 && /public IPv4/.test(r.json.message), `repoint to ${ip} refused: ${r.json.message}`);
      r = await P("POST", "/addresses/preflight", { name: A_HOST, ip });
      assert(r.status === 400 && /public IPv4/.test(r.json.message), `preflight of ${ip} refused: ${r.json.message}`);
    }
    r = await P("POST", "/addresses/repoint", { name: A_HOST, ip: STRANGER, confirm: A_HOST });
    assert(r.status === 400 && /not the public address of a server in this AWS account/.test(r.json.message), "a public ip outside the account refused: " + r.json.message);
    r = await P("POST", "/addresses/preflight", { name: A_HOST, ip: STRANGER });
    assert(r.status === 400 && /not the public address of a server in this AWS account/.test(r.json.message), "preflight of an ip outside the account refused");
    r = await P("POST", "/addresses/preflight", { name: A_HOST, ip: FREE_EIP });
    assert(r.status === 400, "an unattached elastic ip is not a server and is refused");
    r = await P("POST", "/addresses/preflight", { name: "pulpitcabs.com", ip: IP1 });
    assert(r.status === 403 && /locked/.test(r.json.message), "preflight of a locked name refused");
    r = await P("POST", "/addresses/preflight", { name: "internal.example", ip: IP1 });
    assert(r.status === 400 && /not in a zone this console manages/.test(r.json.message), "preflight of a name outside the zones refused");
    r = await P("POST", "/addresses/preflight", { name: "nope.zeniafleets.com", ip: IP1 });
    assert(r.status === 400 && /no A record/.test(r.json.message), "preflight of an unknown name refused");
    r = await P("POST", "/addresses/preflight", { name: "zeniafleets.com", ip: IP1 });
    assert(r.status === 403, "preflight of the (locked) alias apex refused");
    assert(probed === 0, "none of the refused preflights or repoints opened a probe");
    probe.setHttpsCheck(UP({ tls_ok: false, tls_error: "the certificate is for another host name" }));
    r = await P("POST", "/addresses/repoint", { name: A_HOST, ip: IP2, confirm: A_HOST });
    assert(r.status === 409 && /certificate is for another host name/.test(r.json.message), "bad certificate refused");
    probe.setHttpsCheck(UP({ service: null }));
    r = await P("POST", "/addresses/repoint", { name: A_HOST, ip: IP2, confirm: A_HOST });
    assert(r.status === 409 && /no JSON service/.test(r.json.message), "200 without a JSON service refused");
    probe.setHttpsCheck(UP({ status: 404 }));
    r = await P("POST", "/addresses/repoint", { name: A_HOST, ip: IP2, confirm: A_HOST });
    assert(r.status === 409 && /answered 404/.test(r.json.message) && hasNone(r.json.preflight), "non-200 refused, the preflight echoed is stripped");
    assert(fake.changes.length === 0, "DNS was never changed by a refused repoint");
    j = await okP("POST", "/addresses/preflight", { name: A_HOST, ip: IP2 });
    assert(j.ready === false && /answered 404/.test(j.reason) && hasNone(j.result) && j.result.cert_subject === A_HOST, "preflight on its own reports the same verdict with a stripped result");
    r = await P("POST", "/addresses/repoint", { name: A_HOST, ip: "999.1.1.1", confirm: A_HOST });
    assert(r.status === 400 && /IPv4/.test(r.json.message), "bad IP refused");
    r = await P("POST", "/addresses/repoint", { name: "nope.zeniafleets.com", ip: IP2, confirm: "nope.zeniafleets.com" });
    assert(r.status === 400 && /no A record/.test(r.json.message), "unknown name refused");
    r = await P("POST", "/addresses/repoint", { name: "x.other.test", ip: IP2, confirm: "x.other.test" });
    assert(r.status === 400 && /not in a zone this console manages/.test(r.json.message), "name outside the managed zones refused");
    r = await P("POST", "/addresses/repoint", { name: A_HOST, ip: IP1, confirm: A_HOST });
    assert(r.status === 400 && /already points/.test(r.json.message), "same IP refused");
    r = await P("POST", "/addresses/undo", { name: A_HOST, confirm: A_HOST });
    assert(r.status === 404 && /nothing to undo/.test(r.json.message), "undo with no history refused");
    console.log("  ✓ repoint and preflight refusals");

    // ── 5. repoint happy path + undo (value and TTL) ────────────────────────
    probe.setHttpsCheck(UP());
    j = await okP("POST", "/addresses/repoint", { name: A_HOST, ip: IP2, confirm: A_HOST, reason: "test move" });
    assert(j.change_id === "CTEST1" && j.previous.length === 1 && j.previous[0] === IP1 && j.ttl === 60 && j.previous_ttl === 300, "repoint answers the change id, the previous value and its TTL");
    assert(hasNone(j) && j.preflight.cert_subject === A_HOST && j.preflight.cert_days_left === 80, "the repoint answer carries only the stripped preflight");
    assert(fake.changes.length === 1, "exactly one Route 53 change");
    const ch = fake.changes[0].ChangeBatch.Changes[0];
    assert(fake.changes[0].HostedZoneId === ZF && ch.Action === "UPSERT" && ch.ResourceRecordSet.Name === A_HOST + "." && ch.ResourceRecordSet.Type === "A" && ch.ResourceRecordSet.TTL === 60 && ch.ResourceRecordSet.ResourceRecords[0].Value === IP2, "UPSERT of one A record with TTL 60 in the right zone");
    let rows = await audits(A_HOST);
    assert(rows.length === 1 && rows[0].field === "a_record" && rows[0].old_value === `${IP1}|300` && rows[0].new_value === IP2 && rows[0].reason === "test move", "audit row written: scope infra, entity hostname, field a_record, old value with its TTL, new value");
    j = await okP("GET", "/addresses");
    let rec = j.addresses.find((x) => x.name === A_HOST);
    assert(rec.values[0] === IP2 && rec.server?.name === "Test Box B" && rec.can_undo === true && rec.undo_to === IP1 && rec.undo_ttl === 300 && rec.last_change?.changed_by === STAFF && rec.last_change.old_value === IP1 && rec.last_change.old_ttl === 300, "after repoint the list shows the new value, the new server, the undo target and the TTL it will get back");
    r = await P("POST", "/addresses/undo", { name: A_HOST, confirm: "nope" });
    assert(r.status === 400, "undo needs the exact confirm");
    r = await P("POST", "/addresses/undo", { name: "pulpitcabs.com", confirm: "pulpitcabs.com" });
    assert(r.status === 403, "undo never touches a locked name");
    probe.setHttpsCheck(async () => { throw new Error("undo must not preflight"); });
    j = await okP("POST", "/addresses/undo", { name: A_HOST, confirm: A_HOST });
    assert(j.restored[0] === IP1 && j.previous[0] === IP2 && j.ttl === 300 && j.change_id === "CTEST2" && j.undone_audit_id === rows[0].id, "undo restored the previous value and TTL without a preflight");
    assert(fake.changes[1].ChangeBatch.Changes[0].ResourceRecordSet.ResourceRecords[0].Value === IP1 && fake.changes[1].ChangeBatch.Changes[0].ResourceRecordSet.TTL === 300, "undo UPSERTs the old IP with the old TTL (300, not 60)");
    rows = await audits(A_HOST);
    assert(rows.length === 2 && rows[1].old_value === `${IP2}|60` && rows[1].new_value === IP1 && /Undo of change #/.test(rows[1].reason) && /TTL 300/.test(rows[1].reason), "undo audited with the TTL it replaced and the TTL it restored");
    j = await okP("GET", "/addresses");
    rec = j.addresses.find((x) => x.name === A_HOST);
    assert(rec.values[0] === IP1 && rec.ttl === 300 && rec.server?.name === "Test Box A" && rec.undo_ttl === 60, "list back to the original value and TTL");
    // an audit row from before the TTL was kept restores with 60
    await models.billing_audit.update({ old_value: IP2 }, { where: { id: rows[1].id } });
    j = await okP("GET", "/addresses");
    assert(j.addresses.find((x) => x.name === A_HOST).undo_ttl === 60, "an old row without a ttl offers 60");
    await models.billing_audit.update({ old_value: `${IP2}|60` }, { where: { id: rows[1].id } });
    console.log("  ✓ repoint happy path and undo with TTL");

    // ── 6. rate limits ──────────────────────────────────────────────────────
    probe.setHttpsCheck(UP());
    await okP("POST", "/addresses/repoint", { name: A_HOST, ip: IP2, confirm: A_HOST });
    await okP("POST", "/addresses/repoint", { name: A_HOST, ip: IP1, confirm: A_HOST });
    await okP("POST", "/addresses/repoint", { name: A_HOST, ip: IP2, confirm: A_HOST });
    r = await P("POST", "/addresses/repoint", { name: A_HOST, ip: IP1, confirm: A_HOST });
    assert(r.status === 429 && /5 repoints an hour/.test(r.json.message), "sixth change in an hour refused (5 made)");
    assert(fake.changes.length === 5, "five changes reached Route 53, the sixth did not");
    r = await P("POST", "/addresses/undo", { name: A_HOST, confirm: A_HOST });
    assert(r.status === 429, "undo shares the limit");
    j = await okP("POST", "/addresses/preflight", { name: A_HOST, ip: IP1 });
    assert(j.ready === true, "the preflight has its own counter: still allowed when repoints are exhausted");
    infra._resetChecks();
    let preflights = 0;
    for (let i = 0; i < infra.LIMITS.preflight; i++) { r = await P("POST", "/addresses/preflight", { name: A_HOST, ip: IP1 }); if (r.status === 200) preflights++; }
    r = await P("POST", "/addresses/preflight", { name: A_HOST, ip: IP1 });
    assert(preflights === infra.LIMITS.preflight && r.status === 429 && /30 preflights an hour/.test(r.json.message), `30 preflights allowed, the 31st refused (${preflights} ok, then ${r.status})`);
    infra._resetChecks();
    console.log("  ✓ rate limits");

    // ── 7. AWS unavailable ──────────────────────────────────────────────────
    fake.fail = { name: "AccessDenied", message: "User is not authorized to perform: route53:ListHostedZones" };
    aws.forget();
    j = await okP("GET", "/overview");
    assert(j.aws.ok === false && /access denied/i.test(j.aws.reason) && /iam-infra-policy/.test(j.aws.reason), "AccessDenied answers aws.ok false with the policy hint: " + j.aws.reason);
    assert(j.databases.platform.version && j.apps.length > 0, "databases and apps still answer without AWS");
    j = await okP("GET", "/addresses");
    assert(j.aws.ok === false && j.addresses.length === 0, "addresses answers calmly without AWS");
    j = await okP("GET", "/servers");
    assert(j.aws.ok === false && j.servers.length === 0, "servers answers calmly without AWS");
    j = await okP("POST", "/addresses/check", { names: [A_HOST] });
    assert(j.aws.ok === false && Object.keys(j.results).length === 0 && j.ignored === 1, "check without AWS probes nothing (the names cannot be verified)");
    r = await P("POST", "/addresses/repoint", { name: A_HOST, ip: IP2, confirm: A_HOST });
    assert(r.status === 502 && r.json.ok === false && /access denied/i.test(r.json.message), "a repoint without AWS is a 502 with ok:false, not a 200: " + r.json.message);
    r = await P("POST", "/addresses/preflight", { name: A_HOST, ip: IP2 });
    assert(r.status === 502 && r.json.ok === false, "a preflight without AWS is a 502 too");
    fake.fail = { name: "CredentialsProviderError", message: "Could not load credentials from any providers" };
    aws.forget();
    j = await okP("GET", "/overview");
    assert(j.aws.ok === false && /No AWS credentials/.test(j.aws.reason), "missing credentials explained in plain words");
    fake.fail = null;
    aws.forget();
    j = await okP("GET", "/overview");
    assert(j.aws.ok === true, "access back once AWS answers again");
    // a Route 53 write that AWS refuses: 502, no audit, no counter tick
    infra._resetChecks();
    const before = (await audits(A_HOST)).length, changesBefore = fake.changes.length;
    const cur = (await okP("GET", "/addresses")).addresses.find((x) => x.name === A_HOST).values[0];
    const other = cur === IP1 ? IP2 : IP1;
    fake.failWrite = { name: "InvalidChangeBatch", message: "[Tried to create resource record set [name='" + A_HOST + ".', type='A'] but it already exists]" };
    r = await P("POST", "/addresses/repoint", { name: A_HOST, ip: other, confirm: A_HOST });
    assert(r.status === 502 && r.json.ok === false && /Route 53 did not accept/.test(r.json.message) && !/Tried to create/.test(r.json.message), "a refused Route 53 write is a 502 with a plain message: " + r.json.message);
    assert(r.json.code === "InvalidChangeBatch" && hasNone(r.json), "the answer carries the code, no provider text, no stripped fields");
    fake.failWrite = { name: "WeirdFailure", message: "hosted zone Z0123456789 request id 6f1e-abc rejected" };
    r = await P("POST", "/addresses/repoint", { name: A_HOST, ip: other, confirm: A_HOST });
    assert(r.status === 502 && r.json.message === aws.GENERIC_AWS_ERROR && !/Z0123456789/.test(JSON.stringify(r.json)), "an unknown AWS failure gets the generic sentence, never the raw text");
    fake.failWrite = { name: "AccessDenied", message: "not authorized to perform route53:ChangeResourceRecordSets" };
    r = await P("POST", "/addresses/undo", { name: A_HOST, confirm: A_HOST });
    assert(r.status === 502 && r.json.ok === false && /access denied/i.test(r.json.message), "a refused write inside undo is a 502 as well");
    assert((await audits(A_HOST)).length === before && fake.changes.length === changesBefore, "no audit row and no DNS change for refused writes");
    fake.failWrite = null;
    for (let i = 0; i < 5; i++) await okP("POST", "/addresses/repoint", { name: A_HOST, ip: i % 2 === 0 ? other : cur, confirm: A_HOST });
    r = await P("POST", "/addresses/repoint", { name: A_HOST, ip: cur, confirm: A_HOST });
    assert(r.status === 429, "the three refused writes did not count: five real changes fit before the limit");
    infra._resetChecks();
    console.log("  ✓ AWS unavailable and refused writes");

    // ── 8. realm ────────────────────────────────────────────────────────────
    r = await raw("GET", "/admin/v1/platform/infra/overview", null, { Authorization: `Bearer ${NOREALM}` });
    assert(r.status === 403 && r.json.code === "PLATFORM_REALM_REQUIRED", "a token without realm platform is refused");
    r = await raw("GET", "/admin/v1/platform/infra/overview");
    assert(r.status === 401, "no token refused");
    console.log("  ✓ realm gate");

    // ── 9. databases ────────────────────────────────────────────────────────
    const env = { host: process.env.DB_HOST || "127.0.0.1", port: Number(process.env.DB_PORT || 3307), user: process.env.DB_USER || "fleetops", password: process.env.DB_PASS || "fleetops_local", database: process.env.DB_NAME || "pulpit_fleet_ops" };
    j = await okP("GET", "/databases");
    assert(j.platform.version && j.platform.tables > 0 && typeof j.platform.size_mb === "number" && j.platform.counts.tenants >= 0 && j.platform.host, "platform status: version, tables, size, counts");
    assert(j.platform.host === env.host || !/\d+\.\d+\.\d+\.\d+/.test(j.platform.host) || j.platform.host.startsWith("*."), "a non-local host is masked");
    assert(/runbook/.test(j.note) && j.purposes.includes("tenant"), "the switch-is-server-side note and the purposes are sent");
    // LOCAL_FILES is never advertised
    const mysql2Root = require("path").dirname(require.resolve("mysql2")); // the exports map hides lib/, absolute paths do not go through it
    const ConnectionConfig = require(require("path").join(mysql2Root, "lib/connection_config.js"));
    const LOCAL_FILES = require(require("path").join(mysql2Root, "lib/constants/client.js")).LOCAL_FILES;
    const opts = dbstatus.connectionOptions(env);
    assert(Array.isArray(opts.flags) && opts.flags.includes("-LOCAL_FILES") && !opts.infileStreamFactory && opts.connectTimeout === 5000, "test connections remove the LOCAL_FILES flag and set a 5 second connect timeout");
    assert((new ConnectionConfig(opts).clientFlags & LOCAL_FILES) === 0 && (new ConnectionConfig({ host: "x" }).clientFlags & LOCAL_FILES) !== 0, "mysql2 drops LOCAL_FILES from the client flags for the test connection (and sets it by default, so the check is real)");
    // this box's own addresses are refused for unsaved tests
    for (const host of ["127.0.0.1", "127.9.9.9", "localhost", "169.254.169.254", "0.0.0.0"]) {
      r = await P("POST", "/databases/test", { ...env, host });
      assert(r.status === 400 && /cannot be tested from here/.test(r.json.message), `unsaved test of ${host} refused: ${r.json.message}`);
    }
    const dbAuditsBefore = (await audits("db:test")).length;
    assert(dbAuditsBefore === 0, "refused local tests are not audited as tests");
    if (lan) {
      const lanEnv = { ...env, host: lan };
      j = await okP("POST", "/databases/test", lanEnv);
      assert(j.result.ok && j.result.version && j.result.tables > 0 && j.result.latency_ms >= 0 && j.connection === null, "unsaved test with the API's own values (via this machine's LAN address) works against the local MySQL");
      r = await P("POST", "/databases/test", { ...lanEnv, password: env.password + "x" });
      assert(r.status === 409 && r.json.message === dbstatus.GENERIC_TEST_ERROR && !/refused/.test(r.json.message), "wrong password on an unsaved test gives the generic sentence: " + r.json.message);
      const wrongPw = r.json;
      r = await P("POST", "/databases/test", { ...lanEnv, port: 1 });
      assert(r.status === 409 && r.json.message === dbstatus.GENERIC_TEST_ERROR, "closed port on an unsaved test gives the same generic sentence");
      assert(JSON.stringify(wrongPw) === JSON.stringify(r.json) && !("latency_ms" in (r.json.result || {})) && !("error" in (r.json.result || {})) && !("detail" in (r.json.result || {})), "open and closed ports are indistinguishable in the answer (no latency, no detail)");
      r = await P("POST", "/databases/test", { ...lanEnv, database: env.database + "_nope" });
      assert(r.status === 409 && r.json.message === dbstatus.GENERIC_TEST_ERROR, "unknown database on an unsaved test gives the same generic sentence");
      rows = await audits("db:test");
      assert(rows.length === 4 && rows.every((x) => x.field === "db_test" && x.scope === "infra"), "every unsaved test is audited (4 rows)");
      assert(rows[0].new_value === `${lan}:${env.port} ok` && rows[1].new_value === `${lan}:${env.port} failed` && rows[2].new_value === `${lan}:1 failed`, "the audit carries host:port and ok/failed only");
      const auditText = JSON.stringify(rows.map((x) => x.toJSON()));
      assert(!auditText.includes(env.password) && !auditText.includes(env.password + "x") && !/refused|listening|Timed out|Unknown database/.test(auditText), "the audit never carries the password or the detailed reason");
      // 20 an hour
      infra._resetChecks();
      let allowed = 0;
      for (let i = 0; i < infra.LIMITS.db_test; i++) { r = await P("POST", "/databases/test", { ...lanEnv, port: 1 }); if (r.status === 409) allowed++; }
      r = await P("POST", "/databases/test", { ...lanEnv, port: 1 });
      assert(allowed === infra.LIMITS.db_test && r.status === 429 && /20 tests an hour/.test(r.json.message), `20 unsaved tests allowed, the 21st refused (${allowed} ran, then ${r.status})`);
      infra._resetChecks();
    } else {
      console.log("  (no LAN address on this machine: unsaved happy-path, generic-message and limit tests were skipped)");
    }
    const unsavedAudits = (await audits("db:test")).length;
    assert(unsavedAudits === (lan ? 24 : 0), `every unsaved test so far is audited (${unsavedAudits} rows)`);
    r = await P("POST", "/databases/test", { ...env, host: "" });
    assert(r.status === 400, "missing host refused before any connection");
    r = await P("POST", "/databases", { name: "x", purpose: "platform", port: 3306, username: "u", database: "d" });
    assert(r.status === 400 && /host/.test(r.json.message), "save without a host refused");
    r = await P("POST", "/databases", { name: "x", purpose: "weird", host: "127.0.0.1", username: "u", database: "d" });
    assert(r.status === 400 && /Purpose/.test(r.json.message), "bad purpose refused");
    j = await okP("POST", "/databases", { name: CONN_NAME, purpose: "platform", host: env.host, port: env.port, username: env.user, password: env.password, database: env.database, tenant_ids: [1] });
    const conn = j.connection;
    connIds.push(conn.id);
    assert(conn.id && conn.has_password === true && conn.tenant_ids[0] === 1 && conn.created_by === STAFF, "connection saved with a sealed password");
    const text1 = JSON.stringify(j);
    assert(!text1.includes(env.password) && !/password_enc|"password"/.test(text1), "the save answer carries no password");
    const stored = await models.platform_db_connections.findByPk(conn.id);
    assert(stored.password_enc && stored.password_enc.startsWith("v1.") && stored.password_enc !== env.password, "password sealed at rest");
    j = await okP("GET", "/databases");
    const listed = j.connections.find((c) => c.id === conn.id);
    assert(listed && listed.has_password === true && !JSON.stringify(j).includes(env.password) && !/password_enc/.test(JSON.stringify(j)), "list shows has_password, never the password");
    j = await okP("POST", "/databases/test", { id: conn.id });
    assert(j.result.ok && j.connection.last_test_ok === true && /MySQL/.test(j.connection.last_test_note), "test by id unseals the password and records the result (a saved local host is fine)");
    j = await okP("PATCH", `/databases/${conn.id}`, { name: CONN_NAME + " renamed", password: "" });
    assert(j.connection.name === CONN_NAME + " renamed" && j.connection.has_password === true && j.connection.last_test_ok === true, "edit keeps the password when it is left empty and keeps the last test");
    j = await okP("PATCH", `/databases/${conn.id}`, { port: 1 });
    assert(j.connection.port === 1 && j.connection.last_test_ok === null, "a changed address clears the last test");
    r = await P("POST", "/databases/test", { id: conn.id });
    assert(r.status === 409 && /Nothing is listening|cannot be reached|Timed out/.test(r.json.message) && r.json.message !== dbstatus.GENERIC_TEST_ERROR, "a saved connection keeps the detailed reason: " + r.json.message);
    assert((await audits("db:test")).length === unsavedAudits, "saved-connection tests are not audited as unsaved tests");
    r = await P("POST", "/databases/test", { id: 999999999 });
    assert(r.status === 404, "test by unknown id is a 404");
    r = await P("PATCH", `/databases/abc`, { name: "x" });
    assert(r.status === 404, "bad id is a 404");
    j = await okP("DELETE", `/databases/${conn.id}`);
    assert(j.deleted === conn.id && !(await models.platform_db_connections.findByPk(conn.id)), "connection removed");
    rows = await audits(`db:${conn.id}`);
    assert(rows.length >= 3 && rows[0].new_value && !rows.some((x) => (x.new_value || "").includes(env.password) || (x.old_value || "").includes(env.password)), "save, edit and delete audited without the password");
    console.log("  ✓ databases");

    // ── 10. apps ────────────────────────────────────────────────────────────
    j = await okP("GET", "/apps");
    const fleet = j.apps.find((x) => x.key === "fleet_console");
    assert(fleet && fleet.endpoints.length >= 3 && j.apps.find((x) => x.key === "control_center").endpoints.some((e) => e.planned), "registry lists the fleet console and the planned control host");
    assert(j.apps.every((x) => x.endpoints.every((e) => e.method === "GET" && /^https:\/\//.test(e.url))), "every endpoint is an HTTPS GET");
    const url = fleet.endpoints[0].url;
    // a protected API door answers 401 without a token; everything else 200 with the service name
    probe.setHttpGet(async (u) => (/\/v1\/(me|duty)/.test(u)
      ? { url: u, status: 401, latency_ms: 15, ip: IP1, service: null, tls_ok: true, cert: { days_left: 60 }, error: null, body_hint: "Unauthorized", server: "nginx", location: null }
      : { url: u, status: 200, latency_ms: 20, ip: IP1, service: "zeniafleets-api", tls_ok: true, cert: { days_left: 60 }, error: null, body_hint: "<title>x</title>", server: "nginx", location: null }));
    j = await okP("POST", "/apps/check", { keys: ["fleet_console"], urls: [url] });
    assert(j.count === 1 && j.results[0].up === true && j.results[0].server?.name === "Test Box A" && j.results[0].ip === IP1, "app check: up, resolved IP matched to a server");
    assert(hasNone(j, ["body_hint", "location", "alt_names"]) && j.results[0].cert_days_left === 60, "app check results carry no body text or headers");
    j = await okP("POST", "/apps/check", { keys: ["etms_employee"] });
    assert(j.count === 2 && j.up === 2, "check all endpoints of one app");
    j = await okP("GET", "/apps");
    assert(j.apps.find((x) => x.key === "fleet_console").endpoints[0].check?.up === true && j.checks.at && hasNone(j, ["body_hint", "location", "alt_names"]), "apps list carries the last check, stripped");
    r = await P("POST", "/apps/check", { urls: ["https://nowhere.example/"] });
    assert(r.status === 404, "unknown endpoint refused");
    console.log("  ✓ apps and APIs");

    console.log(`\n[test-platform-infra] ok: ${passed} assertions passed`);
  } finally {
    server.close();
    if (drip) { try { drip.close(); } catch { /* already closed */ } }
    probe.setHttpsCheck(null);
    probe.setHttpGet(null);
    probe.setDnsLookup(null);
    aws.setClients(null);
    infra._resetChecks();
    if (connIds.length) await models.platform_db_connections.destroy({ where: { id: connIds } }).catch(() => {});
    await models.platform_db_connections.destroy({ where: { name: { [Op.like]: "Infra test DB %" } } }).catch(() => {});
    await models.billing_audit.destroy({ where: { changed_by: STAFF } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\n[test-platform-infra] FAILED:", e.message); process.exit(1); });
