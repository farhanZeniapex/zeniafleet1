"use strict";
/**
 * PLATFORM (infrastructure) MODULE of the ZeniaFleets Control Center.
 * Mounted at /infra by routes/platform-control.js, so every path here is
 * /admin/v1/platform/infra/... and sits behind the platform realm gate.
 *
 *   Map        GET  /overview
 *   Addresses  GET  /addresses, POST /addresses/check, POST /addresses/preflight,
 *              POST /addresses/repoint, POST /addresses/undo
 *   Servers    GET  /servers
 *   Apps       GET  /apps, POST /apps/check
 *   Databases  GET  /databases, POST /databases/test, POST /databases,
 *              PATCH /databases/:id, DELETE /databases/:id
 *
 * One write exists: repoint (and its undo) UPSERTs one A record in Route 53
 * after a preflight proves the target already serves that hostname over
 * HTTPS. Pulpit's live website and booking stack are locked. Everything else
 * is a read or a probe. Nothing here starts, stops or resizes a server, and
 * nothing switches the running API's own database.
 *
 * Probes only ever go to our own things: check probes the A records of the
 * managed zones, preflight and repoint accept only a public IP of one of this
 * account's servers for a repointable record, and unsaved database tests
 * refuse this box's own addresses, answer one generic sentence on failure and
 * are audited. Clients get a whitelisted probe shape (publicProbe), never
 * headers, body text or certificate alt names. A refused AWS write is a 502.
 *
 * Docs: docs/control-center/PLATFORM-INFRA.md
 */
const router = require("express").Router();
const { sequelize, models } = require("../db");
const S = require("../services/subscription");
const aws = require("../services/infra/aws");
const probe = require("../services/infra/probe");
const registry = require("../services/infra/registry");
const dbstatus = require("../services/infra/dbstatus");
const secretbox = require("../services/notify/secretbox");

const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message, extra = {}) => res.status(code).json({ ok: false, message, ...extra });
const who = (req) => req.admin?.email || req.admin?.name || "platform_admin";
const PLAIN_500 = "Something went wrong. Try again, and tell the platform team if it keeps happening.";
const wrap = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch((e) => {
  const st = Number(e?.status);
  if (st >= 400 && st < 500) return fail(res, st, e.message);
  if (e instanceof aws.AwsUnavailable) {
    // a read without AWS is a calm "no access" answer; a write (repoint, undo, preflight) that AWS refused is a failure
    if (req.method === "GET") return ok(res, { aws: { ok: false, reason: e.reason, code: e.code } });
    return fail(res, 502, e.reason, { code: e.code });
  }
  console.error(`[platform-infra] ${req.method} ${req.originalUrl} failed:`, e?.stack || e?.message || e);
  if (res.headersSent) return undefined;
  return fail(res, 500, PLAIN_500);
});
const httpError = (status, message) => { const e = new Error(message); e.status = status; return e; };
const validId = (v) => /^[1-9]\d{0,9}$/.test(String(v)) && Number(v) <= 2147483647;
router.param("id", (req, res, next, v) => (validId(v) ? next() : fail(res, 404, "Not found. Check the address and try again.")));

const norm = aws.norm;
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

// ═══════════════════════════════════════════════════════════ protection
const DEFAULT_PROTECTED = [
  "pulpitcabs.com", "www.pulpitcabs.com", "customerapi.pulpitcabs.com", "driverapi.pulpitcabs.com", "driver.pulpitcabs.com",
  "customer.admin.pulpitcabs.com", "www.customer.admin.pulpitcabs.com", "zeniafleets.com", "www.zeniafleets.com",
];
const LOCK_TEXT = "Pulpit's live website and booking stack. Locked so a console click cannot take the website down.";
const ALWAYS_LOCKED_TYPES = new Set(["MX", "TXT", "NS", "SOA"]);
const list = (v) => String(v || "").split(",").map(norm).filter(Boolean);
/** Names locked right now: defaults plus INFRA_PROTECTED, minus INFRA_UNLOCK. Read on every call (cheap). */
function protectedNames() {
  const set = new Set([...DEFAULT_PROTECTED, ...list(process.env.INFRA_PROTECTED)]);
  for (const n of list(process.env.INFRA_UNLOCK)) set.delete(n);
  return set;
}
function protection(rec) {
  if (ALWAYS_LOCKED_TYPES.has(rec.type)) return { protected: true, reason: `${rec.type} records are never changed from here. Mail, verification and name-server records are edited in AWS.` };
  if (rec.alias) return { protected: true, reason: "Alias records (CloudFront and other AWS targets) are not changed from here." };
  if (protectedNames().has(rec.name)) return { protected: true, reason: LOCK_TEXT };
  return { protected: false, reason: null };
}

// ═══════════════════════════════════════════════════════════ in-memory state
/** Last probe per hostname: { [host]: { at, ...result } }. Lost on restart, which is fine: it is a cache of checks. */
const lastChecks = {};
let lastCheckAt = null;
/** Last probe per app endpoint URL. */
const lastAppChecks = {};
let lastAppCheckAt = null;
/** Sliding-window counter per process: `limited()` before the action, `tick()` only after it succeeded. */
function limiter(max, windowMs) {
  let times = [];
  return {
    max,
    limited() { const now = Date.now(); times = times.filter((t) => now - t < windowMs); return times.length >= max; },
    tick() { times.push(Date.now()); },
    reset() { times = []; },
  };
}
const HOUR_MS = 3600e3;
/** Repoint and undo share one limit: 5 DNS changes an hour. */
const REPOINT_LIMIT = 5, repointLimit = limiter(REPOINT_LIMIT, HOUR_MS);
/** Preflights are probes of a named server, so they have their own, looser limit. */
const PREFLIGHT_LIMIT = 30, preflightLimit = limiter(PREFLIGHT_LIMIT, HOUR_MS);
/** Unsaved (ad hoc) database tests open a socket to an address the caller typed. */
const DBTEST_LIMIT = 20, dbTestLimit = limiter(DBTEST_LIMIT, HOUR_MS);

// ═══════════════════════════════════════════════════════════ probe answers for the client
/** A certificate subject is reported only when it is a host name (or a wildcard one). */
function hostOnly(s) {
  const v = String(s || "").trim().toLowerCase();
  return v.length <= 253 && /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(v) ? v : null;
}
/**
 * The only probe fields a client ever sees. Headers (server, location),
 * body text, certificate alt names and issuer stay on the server.
 */
function publicProbe(r) {
  if (!r) return null;
  return {
    host: r.host ? String(r.host).slice(0, 253) : null,
    ip: r.ip ? String(r.ip).slice(0, 45) : null,
    status: Number(r.status) || 0,
    latency_ms: r.latency_ms == null ? null : Number(r.latency_ms),
    tls_ok: r.tls_ok == null ? null : !!r.tls_ok,
    tls_error: r.tls_error ? String(r.tls_error).slice(0, 200) : null,
    cert_subject: hostOnly(r.cert?.subject ?? r.cert_subject),
    cert_days_left: (r.cert?.days_left ?? r.cert_days_left) == null ? null : Number(r.cert?.days_left ?? r.cert_days_left),
    service: typeof r.service === "string" ? r.service.slice(0, 80) : null,
    error: r.error ? String(r.error).slice(0, 200) : null,
  };
}

// ═══════════════════════════════════════════════════════════ repoint targets
/** Public IPs of this account's instances (EC2 list, 60 s cache in aws.js). Throws AwsUnavailable when AWS cannot be read. */
async function accountPublicIps() {
  const { instances } = await aws.instances();
  return new Set(instances.map((i) => i.public_ip).filter(Boolean));
}
/** Syntax and range, no AWS call: a plain, public IPv4. Throws 400. */
function checkIpShape(ip) {
  if (!IPV4.test(ip)) throw httpError(400, "Enter a valid IPv4 address");
  if (!probe.isPublicIp(ip)) throw httpError(400, "Enter a public IPv4 address. Private, loopback and link-local addresses cannot be the target of a repoint.");
}
/** The address must belong to a server in this AWS account (the dialog offers only those). Throws 400. */
async function requireAccountIp(ip) {
  if (!(await accountPublicIps()).has(ip)) throw httpError(400, `${ip} is not the public address of a server in this AWS account. Only this account's servers can be the target of a repoint.`);
}

// ═══════════════════════════════════════════════════════════ audit value of a repoint
/** old_value of a repoint audit: "ip1,ip2|ttl". Rows written before the TTL was kept carry only the IPs. */
function packPrev(values, ttl) {
  const ips = (values || []).join(",");
  const out = ttl != null && Number.isInteger(Number(ttl)) ? `${ips}|${Number(ttl)}` : ips;
  return out.length <= 255 ? out : ips.slice(0, 255);
}
/** → { ips: [...], ttl: number|null } */
function parsePrev(s) {
  const [ipPart = "", ttlPart] = String(s || "").split("|");
  const ips = ipPart.split(",").map((x) => x.trim()).filter(Boolean);
  const t = ttlPart == null ? "" : ttlPart.trim();
  return { ips, ttl: /^\d{1,7}$/.test(t) ? Number(t) : null };
}

// ═══════════════════════════════════════════════════════════ AWS reads with a graceful "no access"
/** Runs fn; a missing or refused AWS answers { aws: {ok:false, reason} } instead of throwing. */
async function withAws(fn) {
  try { return { aws: { ok: true }, ...(await fn()) }; }
  catch (e) {
    const x = e instanceof aws.AwsUnavailable ? e : aws.explain(e);
    if (!(e instanceof aws.AwsUnavailable) && !/AccessDenied|NoCredentials|ExpiredToken|BadCredentials|Network/.test(x.code || "")) throw e;
    return { aws: { ok: false, reason: x.reason, code: x.code } };
  }
}
async function loadRecords({ refresh } = {}) {
  const zones = await aws.listZones({ refresh });
  const perZone = await Promise.all(zones.map((z) => aws.listRecords(z, { refresh })));
  return { zones, records: perZone.flat() };
}
const loadServers = async ({ refresh } = {}) => aws.instances({ refresh });

function matchServer(ip, instances) {
  if (!ip) return null;
  return instances.find((i) => i.public_ip === ip) || instances.find((i) => i.private_ip === ip) || null;
}
const serverOut = (s) => (s ? { id: s.id, name: s.name, type: s.type, state: s.state, public_ip: s.public_ip, elastic: s.elastic } : null);

/** A record that names a web host worth probing: an A record (plain or alias) that is not a wildcard or a verification label. */
const isWebHost = (r) => r.type === "A" && !r.name.startsWith("_") && !r.name.includes("*") && !r.set_id;

/** Latest "a_record" infra audit row per hostname → { [name]: { id, old_value, new_value, created_at, changed_by } } */
async function undoMap() {
  const rows = await models.billing_audit.findAll({ where: { scope: "infra", field: "a_record" }, order: [["created_at", "DESC"], ["id", "DESC"]], limit: 500 }).catch(() => []);
  const out = {};
  for (const r of rows) {
    if (!r.entity || out[r.entity]) continue;
    const prev = parsePrev(r.old_value);
    out[r.entity] = { id: r.id, old_value: prev.ips.join(","), old_ttl: prev.ttl, new_value: r.new_value, created_at: r.created_at, changed_by: r.changed_by, reason: r.reason || null };
  }
  return out;
}

function decorateRecords(records, instances, undo) {
  return records.map((r) => {
    const p = protection(r);
    let server = null, serverLabel = null, dangling = false;
    if (r.alias) {
      serverLabel = /cloudfront/.test(r.alias.dns) ? "CloudFront" : /elb\.amazonaws|awsglobalaccelerator/.test(r.alias.dns) ? "AWS load balancer" : /s3-website/.test(r.alias.dns) ? "S3 website" : `alias to ${r.alias.dns}`;
    } else if (r.type === "A") {
      const matches = r.values.map((v) => matchServer(v, instances));
      server = matches.find(Boolean) || null;
      dangling = instances.length > 0 && matches.some((m) => !m);
      serverLabel = server ? server.name : (instances.length ? "outside this account" : null);
    } else if (r.type === "CNAME") {
      const target = r.values[0] || "";
      serverLabel = /zoho/i.test(target) ? "Zoho" : /acm-validations\.aws/.test(target) ? "ACM certificate check" : `points at ${target}`;
    }
    const check = lastChecks[r.name] || null;
    const u = undo[r.name] || null;
    return {
      ...r,
      value: r.alias ? r.alias.dns : r.values.join(", "),
      server: serverOut(server), server_label: serverLabel,
      protected: p.protected, protected_reason: p.reason,
      dangling, web_host: isWebHost(r),
      check,
      can_undo: !!(u && u.old_value && !p.protected && r.type === "A" && !r.alias),
      undo_to: u ? u.old_value : null, undo_ttl: u ? (u.old_ttl ?? 60) : null, last_change: u,
    };
  });
}

/** Probe a list of hostnames (8 at a time) and remember the client-safe results. */
async function checkHosts(names) {
  const uniq = [...new Set(names.map(norm).filter((n) => HOSTNAME.test(n)))];
  const results = await probe.pmap(uniq, 8, async (h) => {
    const r = publicProbe(await probe.httpsCheck(h));
    const entry = { ...r, at: new Date().toISOString() };
    lastChecks[h] = entry;
    return entry;
  });
  lastCheckAt = new Date().toISOString();
  return Object.fromEntries(uniq.map((h, i) => [h, results[i]]));
}

// ═══════════════════════════════════════════════════════════ MAP
router.get("/overview", wrap(async (req, res) => {
  const refresh = req.query.refresh === "1";
  const [awsPart, undo, platformDb, conns, apps] = await Promise.all([
    withAws(async () => {
      const [{ zones, records }, inst] = await Promise.all([loadRecords({ refresh }), loadServers({ refresh })]);
      return { zones, records, instances: inst.instances, unattached_eips: inst.unattached_eips, account: inst.account };
    }),
    undoMap(),
    dbstatus.platformStatus(sequelize),
    models.platform_db_connections.findAll({ order: [["id", "ASC"]] }).catch(() => []),
    registry.all(models),
  ]);
  const instances = awsPart.instances || [];
  const records = decorateRecords(awsPart.records || [], instances, undo);
  const hostsByServer = {};
  for (const r of records) if (r.server) (hostsByServer[r.server.id] = hostsByServer[r.server.id] || []).push(r.name);
  const servers = instances.map((s) => ({ ...s, hostnames: hostsByServer[s.id] || [], health: healthOf(hostsByServer[s.id] || []) }));
  const status = awsPart.aws.ok ? { ...awsPart.aws, source: aws.credentialSource(), region: aws.region(), account: awsPart.account || null, zones: (awsPart.zones || []).map((z) => z.name) } : { ...awsPart.aws, source: aws.credentialSource(), region: aws.region() };
  return ok(res, {
    aws: status,
    zones: (awsPart.zones || []).map((z) => ({ ...z, records: records.filter((r) => r.zone === z.name) })),
    addresses: records,
    servers,
    unattached_eips: awsPart.unattached_eips || [],
    databases: { platform: platformDb, connections: conns.map(connOut) },
    apps: apps.map((a) => appOut(a)),
    checks: { at: lastCheckAt, results: lastChecks, apps_at: lastAppCheckAt },
    protected_names: [...protectedNames()],
    lock_text: LOCK_TEXT,
  });
}));

/** Services found on a server's hostnames from the last checks. */
function healthOf(hostnames) {
  const out = [];
  for (const h of hostnames) {
    const c = lastChecks[h];
    if (!c) continue;
    out.push({ host: h, status: c.status, service: c.service || null, latency_ms: c.latency_ms, tls_ok: c.tls_ok, error: c.error || null, at: c.at });
  }
  return out;
}

// ═══════════════════════════════════════════════════════════ ADDRESSES
router.get("/addresses", wrap(async (req, res) => {
  const refresh = req.query.refresh === "1";
  const [awsPart, undo] = await Promise.all([
    withAws(async () => {
      const [{ zones, records }, inst] = await Promise.all([loadRecords({ refresh }), loadServers({ refresh })]);
      return { zones, records, instances: inst.instances };
    }),
    undoMap(),
  ]);
  if (!awsPart.aws.ok) return ok(res, { aws: awsPart.aws, addresses: [], zones: [], servers: [], checks: { at: lastCheckAt }, lock_text: LOCK_TEXT });
  const addresses = decorateRecords(awsPart.records, awsPart.instances, undo);
  return ok(res, {
    aws: awsPart.aws, zones: awsPart.zones.map((z) => z.name), addresses,
    servers: awsPart.instances.filter((i) => i.public_ip).map(serverOut),
    checks: { at: lastCheckAt }, lock_text: LOCK_TEXT,
  });
}));

/**
 * Probe the A and alias records of the managed zones. `names` narrows the
 * list; a name that is not such a record is ignored, never probed, so this
 * cannot be pointed at a host outside the zones.
 */
router.post("/addresses/check", wrap(async (req, res) => {
  const asked = Array.isArray(req.body?.names) ? req.body.names.map(norm).filter(Boolean) : [];
  if (asked.some((n) => !HOSTNAME.test(n))) return fail(res, 400, "One of the names is not a valid host name");
  if (asked.length > 200) return fail(res, 400, "Check at most 200 names at a time");
  const awsPart = await withAws(async () => ({ records: (await loadRecords()).records }));
  if (!awsPart.aws.ok) return ok(res, { aws: awsPart.aws, results: {}, at: lastCheckAt, count: 0, ignored: asked.length });
  const managed = new Set(awsPart.records.filter((r) => r.type === "A" && HOSTNAME.test(r.name)).map((r) => r.name));
  const names = asked.length ? [...new Set(asked.filter((n) => managed.has(n)))] : awsPart.records.filter(isWebHost).map((r) => r.name);
  const results = await checkHosts(names);
  return ok(res, { results, at: lastCheckAt, count: Object.keys(results).length, ignored: asked.length ? asked.length - names.length : 0 });
}));

/**
 * The preflight on its own, so the repoint dialog can show it live. Changes
 * nothing. Same gates as the repoint: the name must be a repointable record
 * of a managed zone and the address a public IP of one of this account's
 * servers, so the probe can only ever ask our own servers about our own names.
 */
router.post("/addresses/preflight", wrap(async (req, res) => {
  const name = norm(req.body?.name), ip = String(req.body?.ip || "").trim();
  checkIpShape(ip);
  await findRepointable(name);
  await requireAccountIp(ip);
  if (preflightLimit.limited()) return fail(res, 429, `Only ${PREFLIGHT_LIMIT} preflights an hour are allowed from one server. Wait a little before checking again.`);
  preflightLimit.tick();
  const r = publicProbe(await probe.httpsCheck(name, { ip }));
  const verdict = preflightVerdict(name, ip, r);
  return ok(res, { result: r, ready: verdict.ok, reason: verdict.reason });
}));

/** Is the target ready to receive this hostname? → { ok, reason }. `r` is a publicProbe() answer. */
function preflightVerdict(name, ip, r) {
  if (!r || r.status === 0) return { ok: false, reason: `The server at ${ip} does not answer for ${name} over HTTPS: ${r?.error || "no answer"}. Set up the nginx site and the certificate for ${name} on that server first.` };
  if (r.tls_ok === false) return { ok: false, reason: `The server at ${ip} answers for ${name}, but ${r.tls_error || "its certificate is not valid for that name"}. Issue a certificate for ${name} on that server first.` };
  if (r.status !== 200) return { ok: false, reason: `The server at ${ip} answered ${r.status} for ${name}, not 200. Its nginx site for ${name} is missing or points at the wrong app.` };
  if (!r.service) return { ok: false, reason: `The server at ${ip} answers for ${name}, but /health gives no JSON service name. Only an API server that reports its service can be the target of a repoint.` };
  const days = r.cert_days_left ?? r.cert?.days_left;
  return { ok: true, reason: `${ip} serves ${name}: ${r.service}, ${r.latency_ms} ms, certificate valid${days != null ? ` for ${days} more days` : ""}.` };
}

/** Shared by repoint and undo: find the zone and the plain A record, refuse locked names. */
async function findRepointable(name) {
  if (!HOSTNAME.test(name)) throw httpError(400, "Enter a valid host name");
  const zones = await aws.listZones();
  const zone = aws.zoneFor(zones, name);
  if (!zone) throw httpError(400, `${name} is not in a zone this console manages (${zones.map((z) => z.name).join(", ") || "none"}).`);
  const records = await aws.listRecords(zone);
  const rec = records.find((r) => r.name === name && r.type === "A");
  const p = rec ? protection(rec) : (protectedNames().has(name) ? { protected: true, reason: LOCK_TEXT } : { protected: false });
  if (p.protected) throw httpError(403, `${name} is locked. ${p.reason}`);
  if (!rec) throw httpError(400, `${name} has no A record in ${zone.name}. Only an existing A record can be repointed; create new records in AWS.`);
  if (rec.alias) throw httpError(400, `${name} is an alias record (${rec.alias.dns}), not a plain A record, so it cannot be repointed from here.`);
  return { zone, rec };
}

router.post("/addresses/repoint", wrap(async (req, res) => {
  const b = req.body || {};
  const name = norm(b.name), ip = String(b.ip || "").trim(), confirm = String(b.confirm || "").trim().toLowerCase();
  if (!HOSTNAME.test(name)) return fail(res, 400, "Enter a valid host name");
  checkIpShape(ip);
  const { zone, rec } = await findRepointable(name);
  await requireAccountIp(ip);
  if (confirm !== name) return fail(res, 400, `Type the host name exactly (${name}) to confirm the change.`);
  if (rec.values.length === 1 && rec.values[0] === ip) return fail(res, 400, `${name} already points at ${ip}. Nothing to change.`);
  if (repointLimit.limited()) return fail(res, 429, `Only ${REPOINT_LIMIT} repoints an hour are allowed from one server. Wait a little, or make the change in AWS.`);
  // preflight: the target must already serve this hostname over HTTPS with a valid certificate and a JSON health
  const pre = publicProbe(await probe.httpsCheck(name, { ip }));
  const verdict = preflightVerdict(name, ip, pre);
  if (!verdict.ok) return fail(res, 409, verdict.reason, { preflight: pre });
  // a refused Route 53 write throws AwsUnavailable here: wrap answers 502, nothing below runs (no limiter tick, no audit)
  const change = await aws.changeA(zone, name, ip, 60);
  repointLimit.tick();
  await S.audit({
    tenant_id: null, tenant_name: null, scope: "infra", entity: name, field: "a_record",
    old_value: packPrev(rec.values, rec.ttl), new_value: ip, changed_by: who(req),
    reason: b.reason ? String(b.reason).slice(0, 2000) : `Repointed from the Control Center. Preflight: ${verdict.reason}`.slice(0, 2000),
  });
  lastChecks[name] = { ...pre, at: new Date().toISOString() };
  return ok(res, { name, ip, ttl: 60, previous: rec.values, previous_ttl: rec.ttl, change_id: change.change_id, change_status: change.status, preflight: pre, note: "DNS caches follow the old TTL; most resolvers see the new address within a few minutes." });
}));

router.post("/addresses/undo", wrap(async (req, res) => {
  const b = req.body || {};
  const name = norm(b.name), confirm = String(b.confirm || "").trim().toLowerCase();
  if (!HOSTNAME.test(name)) return fail(res, 400, "Enter a valid host name");
  const { zone, rec } = await findRepointable(name);
  if (confirm !== name) return fail(res, 400, `Type the host name exactly (${name}) to confirm the change.`);
  const last = await models.billing_audit.findOne({ where: { scope: "infra", field: "a_record", entity: name }, order: [["created_at", "DESC"], ["id", "DESC"]] });
  if (!last || !last.old_value) return fail(res, 404, `No repoint of ${name} has been made from here, so there is nothing to undo.`);
  const prev = parsePrev(last.old_value);
  const ips = prev.ips;
  if (!ips.length || ips.some((v) => !IPV4.test(v))) return fail(res, 409, `The saved previous value for ${name} (${ips.join(", ") || last.old_value}) is not a plain IPv4 address, so it cannot be restored from here.`);
  if (rec.values.length === ips.length && rec.values.every((v) => ips.includes(v))) return fail(res, 400, `${name} already points at ${ips.join(", ")}. Nothing to undo.`);
  if (repointLimit.limited()) return fail(res, 429, `Only ${REPOINT_LIMIT} repoints an hour are allowed from one server. Wait a little, or make the change in AWS.`);
  // the TTL the record had before the repoint comes back with it; rows from before the TTL was kept fall back to 60
  const ttl = prev.ttl != null && prev.ttl > 0 ? prev.ttl : 60;
  const change = await aws.changeA(zone, name, ips, ttl);
  repointLimit.tick();
  await S.audit({
    tenant_id: null, tenant_name: null, scope: "infra", entity: name, field: "a_record",
    old_value: packPrev(rec.values, rec.ttl), new_value: ips.join(",").slice(0, 255), changed_by: who(req),
    reason: `Undo of change #${last.id} (${last.changed_by || "unknown"}, ${new Date(last.created_at).toISOString()}), TTL ${ttl}`,
  });
  return ok(res, { name, restored: ips, previous: rec.values, ttl, change_id: change.change_id, change_status: change.status, undone_audit_id: last.id });
}));

// ═══════════════════════════════════════════════════════════ SERVERS
router.get("/servers", wrap(async (req, res) => {
  const refresh = req.query.refresh === "1";
  const part = await withAws(async () => {
    const [{ records }, inst] = await Promise.all([loadRecords({ refresh }), loadServers({ refresh })]);
    return { records, instances: inst.instances, unattached_eips: inst.unattached_eips };
  });
  if (!part.aws.ok) return ok(res, { aws: part.aws, servers: [], unattached_eips: [] });
  const hostsByIp = {};
  for (const r of part.records) if (r.type === "A" && !r.alias) for (const v of r.values) (hostsByIp[v] = hostsByIp[v] || []).push(r.name);
  const servers = part.instances.map((s) => {
    const hostnames = [...new Set([...(hostsByIp[s.public_ip] || []), ...(hostsByIp[s.private_ip] || [])])].sort();
    return { ...s, hostnames, health: healthOf(hostnames) };
  });
  return ok(res, { aws: part.aws, servers, unattached_eips: part.unattached_eips, checks: { at: lastCheckAt }, note: "Resize and restart are done in AWS." });
}));

// ═══════════════════════════════════════════════════════════ APPS & APIS
function appOut(a) {
  return { ...a, endpoints: a.endpoints.map((e) => ({ ...e, check: lastAppChecks[e.url] || null })) };
}
router.get("/apps", wrap(async (_req, res) => {
  const apps = await registry.all(models);
  return ok(res, { apps: apps.map(appOut), checks: { at: lastAppCheckAt } });
}));

router.post("/apps/check", wrap(async (req, res) => {
  const apps = await registry.all(models);
  const keys = Array.isArray(req.body?.keys) ? req.body.keys.map(String) : null;
  const urls = Array.isArray(req.body?.urls) ? req.body.urls.map(String) : null;
  const targets = [];
  for (const a of apps) {
    if (keys && !keys.includes(a.key)) continue;
    for (const e of a.endpoints) if (!urls || urls.includes(e.url)) targets.push({ app: a.key, ...e });
  }
  if (!targets.length) return fail(res, 404, "No endpoint matches that request");
  // servers for the "matched server" column, when AWS is reachable
  const servers = await aws.instances().then((r) => r.instances).catch(() => []);
  // Hosts run in parallel, but one host's endpoints run one after another: a
  // burst of parallel connections to one nginx made it drop some of them.
  const byHost = {};
  for (const t of targets) { let h = t.url; try { h = new URL(t.url).hostname; } catch { /* keep the url as the key */ } (byHost[h] = byHost[h] || []).push(t); }
  const groups = await probe.pmap(Object.values(byHost), 8, async (list) => {
    const out = [];
    for (const t of list) out.push(await checkEndpoint(t, servers));
    return out;
  });
  const results = targets.map((t) => groups.flat().find((r) => r.url === t.url && r.app === t.app));
  lastAppCheckAt = new Date().toISOString();
  return ok(res, { results, at: lastAppCheckAt, count: results.length, up: results.filter((r) => r.up).length });
}));

async function checkEndpoint(t, servers) {
  {
    const r = await probe.httpGet(t.url);
    const up = r.status > 0 && (t.ok_status || [200]).includes(r.status) && r.tls_ok !== false && (!t.expect_service || !!r.service);
    const srv = matchServer(r.ip, servers);
    const entry = {
      url: t.url, app: t.app, status: r.status, latency_ms: r.latency_ms, ip: r.ip || null, service: r.service || null,
      tls_ok: r.tls_ok, tls_error: r.tls_error || null, cert_days_left: r.cert?.days_left ?? null, error: r.error || null,
      up, planned: !!t.planned, server: serverOut(srv), server_label: srv ? srv.name : (r.ip && servers.length ? "outside this account" : null),
      at: new Date().toISOString(),
    };
    lastAppChecks[t.url] = entry;
    return entry;
  }
}

// ═══════════════════════════════════════════════════════════ DATABASES
const PURPOSES = ["platform", "tenant", "archive", "other"];
const DB_NOTE = "Switching the platform's own database is a server-side change done through the runbook (DB_HOST and friends in the API's .env, then a restart). This page stores and tests connections; it does not switch the running API.";

function connOut(c) {
  const j = c.toJSON ? c.toJSON() : c;
  let tids = j.tenant_ids;
  if (typeof tids === "string") { try { tids = JSON.parse(tids); } catch { tids = null; } }
  return {
    id: j.id, name: j.name, purpose: j.purpose, host: j.host, port: j.port, username: j.username, database_name: j.database_name,
    has_password: !!j.password_enc, tenant_ids: Array.isArray(tids) ? tids : [],
    last_test_at: j.last_test_at, last_test_ok: j.last_test_ok == null ? null : !!j.last_test_ok, last_test_note: j.last_test_note || null,
    created_by: j.created_by || null, created_at: j.created_at, updated_at: j.updated_at,
  };
}

/** Clean a connection patch. Throws 400 with a fixable message. Never logs the password. */
function cleanConn(b, { creating = false } = {}) {
  const out = {};
  const bad = (m) => { throw httpError(400, m); };
  if (creating || b.name !== undefined) { out.name = String(b.name || "").trim().slice(0, 120); if (!out.name) bad("Give the connection a name, like Pulpit mobility DB"); }
  if (creating || b.purpose !== undefined) { out.purpose = String(b.purpose || "other"); if (!PURPOSES.includes(out.purpose)) bad(`Purpose must be one of: ${PURPOSES.join(", ")}`); }
  if (creating || b.host !== undefined) { out.host = String(b.host || "").trim().toLowerCase().slice(0, 253); if (!out.host || !(HOSTNAME.test(out.host) || IPV4.test(out.host) || out.host === "localhost")) bad("Enter the database host as a host name or an IPv4 address"); }
  if (creating || b.port !== undefined) { const p = b.port === undefined || b.port === "" || b.port == null ? 3306 : Number(b.port); if (!Number.isInteger(p) || p < 1 || p > 65535) bad("Port must be a whole number from 1 to 65535 (MySQL uses 3306)"); out.port = p; }
  if (creating || b.user !== undefined || b.username !== undefined) { out.username = String(b.username ?? b.user ?? "").trim().slice(0, 120); if (!out.username) bad("Enter the database user name"); }
  if (creating || b.database !== undefined || b.database_name !== undefined) { out.database_name = String(b.database_name ?? b.database ?? "").trim().slice(0, 120); if (!out.database_name) bad("Enter the database name"); }
  if (b.password !== undefined) {
    if (b.password === null || b.password === "") out.password_enc = creating ? null : undefined; // empty on edit = keep
    else out.password_enc = secretbox.seal(String(b.password));
    if (out.password_enc === undefined) delete out.password_enc;
  }
  if (b.tenant_ids !== undefined) {
    if (b.tenant_ids == null) out.tenant_ids = [];
    else if (!Array.isArray(b.tenant_ids) || b.tenant_ids.some((x) => !Number.isInteger(Number(x)) || Number(x) <= 0)) bad("tenant_ids must be a list of tenant ids");
    else out.tenant_ids = b.tenant_ids.map(Number);
  }
  return out;
}

const connSummary = (c) => `${c.purpose}: ${c.username}@${c.host}:${c.port}/${c.database_name}`;

router.get("/databases", wrap(async (_req, res) => {
  const [platform, conns] = await Promise.all([
    dbstatus.platformStatus(sequelize),
    models.platform_db_connections.findAll({ order: [["id", "ASC"]] }),
  ]);
  return ok(res, { platform, connections: conns.map(connOut), purposes: PURPOSES, note: DB_NOTE });
}));

const ADHOC_LOCAL_REFUSED = "Enter the address of a database server. This server's own loopback and link-local addresses cannot be tested from here.";
/** localhost, 127.*, ::1, 0.0.0.0, 169.254.* in any spelling, or a host name that resolves to one of them. Private VPC ranges (172.31.x) stay allowed. */
async function isLocalDbHost(host) {
  const h = String(host || "").trim().toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (IPV4.test(h) || /:/.test(h)) return probe.isLoopbackOrLinkLocal(h);
  const addrs = await probe.dnsLookup(h);
  return addrs.some((a) => probe.isLoopbackOrLinkLocal(a));
}

/**
 * Test a connection. A saved connection ({ id }) gets the detailed reason: its
 * owner stored the address. Unsaved details (typed in the dialog) get one
 * generic sentence for every failure, are refused for this box's own
 * addresses, are limited per hour and are audited (host:port and ok/failed,
 * never the password or the reason), so the tester cannot be used as a port
 * scanner from the API box.
 */
router.post("/databases/test", wrap(async (req, res) => {
  const b = req.body || {};
  let params, saved = null, adhoc = null;
  if (b.id !== undefined) {
    if (!validId(b.id)) return fail(res, 404, "Connection not found");
    saved = await models.platform_db_connections.findByPk(Number(b.id));
    if (!saved) return fail(res, 404, "Connection not found");
    const pw = saved.password_enc ? secretbox.open(saved.password_enc) : "";
    if (saved.password_enc && pw == null) return fail(res, 409, "The saved password cannot be read on this server (the sealing key changed). Edit the connection and enter the password again.");
    params = { host: saved.host, port: saved.port, user: saved.username, password: pw || "", database: saved.database_name };
  } else {
    const c = cleanConn({ name: "test", purpose: "other", ...b }, { creating: true });
    if (await isLocalDbHost(c.host)) return fail(res, 400, ADHOC_LOCAL_REFUSED);
    if (dbTestLimit.limited()) return fail(res, 429, `Only ${DBTEST_LIMIT} tests an hour of unsaved connection details are allowed from one server. Save the connection to keep testing it, or wait a little.`);
    dbTestLimit.tick();
    adhoc = c;
    params = { host: c.host, port: c.port, user: c.username, password: b.password == null ? "" : String(b.password), database: c.database_name };
  }
  const r = await dbstatus.testConnection(params, { detailed: !!saved });
  if (saved) {
    await saved.update({ last_test_at: new Date(), last_test_ok: r.ok ? 1 : 0, last_test_note: (r.ok ? `MySQL ${r.version}, ${r.tables} tables, ${r.latency_ms} ms` : r.error).slice(0, 255), updated_at: new Date() }).catch(() => {});
    if (!r.ok) return fail(res, 409, r.error, { result: r });
    return ok(res, { result: r, connection: connOut(saved) });
  }
  const target = `${adhoc.host}:${adhoc.port}`;
  await S.audit({
    tenant_id: null, tenant_name: null, scope: "infra", entity: "db:test", field: "db_test",
    old_value: null, new_value: `${target} ${r.ok ? "ok" : "failed"}`.slice(0, 255), changed_by: who(req),
    reason: `Unsaved connection test of ${adhoc.username}@${target}/${adhoc.database_name}`.slice(0, 2000),
  });
  if (!r.ok) {
    if (r.detail) console.warn(`[platform-infra] unsaved db test of ${target} by ${who(req)} failed: ${r.detail}`);
    return fail(res, 409, dbstatus.GENERIC_TEST_ERROR, { result: { ok: false } });
  }
  return ok(res, { result: { ok: true, version: r.version, tables: r.tables, latency_ms: r.latency_ms }, connection: null });
}));

router.post("/databases", wrap(async (req, res) => {
  const c = cleanConn(req.body || {}, { creating: true });
  const row = await models.platform_db_connections.create({ ...c, tenant_ids: c.tenant_ids || [], created_by: who(req), created_at: new Date(), updated_at: new Date() });
  await S.audit({ scope: "infra", entity: `db:${row.id}`, field: "connection", old_value: null, new_value: connSummary(row).slice(0, 255), changed_by: who(req), reason: `Saved connection "${row.name}"` });
  return ok(res, { connection: connOut(row) });
}));

router.patch("/databases/:id", wrap(async (req, res) => {
  const row = await models.platform_db_connections.findByPk(Number(req.params.id));
  if (!row) return fail(res, 404, "Connection not found");
  const c = cleanConn(req.body || {});
  if (!Object.keys(c).length) return fail(res, 400, "Nothing to update");
  const before = connSummary(row);
  // a changed address or user invalidates the last test
  const addrChanged = ["host", "port", "username", "database_name", "password_enc"].some((k) => c[k] !== undefined && String(c[k]) !== String(row[k]));
  await row.update({ ...c, ...(addrChanged ? { last_test_at: null, last_test_ok: null, last_test_note: null } : {}), updated_at: new Date() });
  const after = connSummary(row);
  if (before !== after || c.password_enc !== undefined) {
    await S.audit({ scope: "infra", entity: `db:${row.id}`, field: "connection", old_value: before.slice(0, 255), new_value: (c.password_enc !== undefined && before === after ? `${after} (password changed)` : after).slice(0, 255), changed_by: who(req), reason: `Edited connection "${row.name}"` });
  }
  return ok(res, { connection: connOut(row) });
}));

router.delete("/databases/:id", wrap(async (req, res) => {
  const row = await models.platform_db_connections.findByPk(Number(req.params.id));
  if (!row) return fail(res, 404, "Connection not found");
  const summary = connSummary(row);
  await row.destroy();
  await S.audit({ scope: "infra", entity: `db:${row.id}`, field: "connection", old_value: summary.slice(0, 255), new_value: null, changed_by: who(req), reason: `Removed connection "${row.name}"` });
  return ok(res, { deleted: row.id });
}));

module.exports = router;
// shared with the tests
module.exports.protectedNames = protectedNames;
module.exports.LOCK_TEXT = LOCK_TEXT;
module.exports.preflightVerdict = preflightVerdict;
module.exports.publicProbe = publicProbe;
module.exports.packPrev = packPrev;
module.exports.parsePrev = parsePrev;
module.exports.LIMITS = { repoint: REPOINT_LIMIT, preflight: PREFLIGHT_LIMIT, db_test: DBTEST_LIMIT };
module.exports._resetChecks = () => {
  for (const k of Object.keys(lastChecks)) delete lastChecks[k];
  for (const k of Object.keys(lastAppChecks)) delete lastAppChecks[k];
  repointLimit.reset(); preflightLimit.reset(); dbTestLimit.reset();
};
