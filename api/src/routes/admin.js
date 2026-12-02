"use strict";
/**
 * Fleet Ops admin API: /admin/v1
 * EXACT flow of the live admin (customer.admin.pulpitcabs.com, Laravel
 * CustomerAdmin) with a new UI on top:
 *
 *   Visitors  = trip_bookings_offline_visitor  (enquiries; contact status 1/2)
 *   Bookings  = trip_bookings_offline          (order_id set when money confirmed;
 *                                               status 1 unassigned / 2 assigned /
 *                                               3 completed / 4 cancelled)
 *   Settlement = trip_bookings_offline_payment_settlement (mode+amount, and the
 *                booking's payment_amount is incremented: live behaviour)
 */
const router = require("express").Router();
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { Op } = require("sequelize");
const { nanoid } = require("nanoid");
const { sequelize, models } = require("../db");
const { MODULE_KEYS, BY_KEY, moduleForPath, modulesForWorkspaces } = require("../modules");
const { callerIsAdmin } = require("../services/access");
const {
  outstationFare, localFare, rentalFare,
  routeOverrideFare, fixedCityFare, defaultOutstationFare,
} = require("../services/fare");
const cancellation = require("../services/cancellation");
const { requireTenant } = require("../services/require-tenant");
const fareExplain = require("../services/fare-explain");
const tenantCfg = require("../services/tenant-config");
const { getDistanceKm } = require("../services/distance");
const rzp = require("../services/razorpay");
const paymentSettings = require("../services/payment-settings");
const { isWebsiteTenant } = require("../services/website-tenant");
const notify = require("../services/notify");
const riderNotify = require("../services/rider-notify");
const { applyPhones } = require("../phone");
const payref = require("../services/payment-ref");
const stateResolver = require("../services/state-resolver");
const geo = require("../data/india-geo");

const SECRET = process.env.JWT_SECRET || "change-me-local-only";
const ok = (res, data) => res.json({ ok: true, ...data });
const fail = (res, code, message) => res.status(code).json({ ok: false, message });

/**
 * A Fleet Ops booking's customer is a person on a form, not a row in Customer
 * Master: website bookings need no account. So the contact comes off the
 * booking itself and is handed to the engine as a `direct` recipient, which is
 * exactly the case that exists for.
 */
const fullName = (b) => `${b.first_name || ""} ${b.last_name || ""}`.trim();
const customerOf = (b) => ({ name: fullName(b), phone: b.phone_number, email: b.email });
const bookingRef = (b) => b.order_id || `#${b.id}`;
const inr = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });

// Junk-phone filter used by the live visitors grid
const NOT_JUNK_PHONE = {
  [Op.and]: [
    { phone_number: { [Op.notLike]: "%999999%" } },
    { phone_number: { [Op.notLike]: "%000000%" } },
  ],
};

// ---------- auth ----------
// JWT carries `tid` (tenant) per conventions §5: tenant resolved from the token,
// never from the URL. platform_admin has tid=null and may switch tenant.
// Sign-in lockout (ported from Yug P0, 853f695; services/login-guard.js): five
// failed attempts for one email in 30 minutes lock that account, admins are
// alerted, and Settings > Sign-in security shows the log and unlocks.
const loginGuard = require("../services/login-guard");
const badLogin = (email, password) => typeof email !== "string" || !email.trim() || typeof password !== "string";

/**
 * A suspended or cancelled company is refused at sign-in AND on every later
 * request: a 12-hour token issued before the suspension stops working within
 * a minute (at once on this server, where the Control Center clears the entry).
 * The status is cached per tenant for TENANT_STATUS_TTL, so the cost is one
 * indexed lookup (tenant_subscriptions.tenant_id is unique) per tenant per
 * minute. No subscription row, or any other status, is let through as before.
 */
const TENANT_BLOCKED = {
  suspended: {
    ok: false, code: "TENANT_SUSPENDED",
    message: "Your company's ZeniaFleets account is paused. Ask your account owner to contact ZeniaFleets support to restore access.",
  },
  cancelled: {
    ok: false, code: "TENANT_CANCELLED",
    message: "Your company's ZeniaFleets account has been closed. Contact ZeniaFleets support if this is a mistake.",
  },
};
const blockedBody = (status) => (status === "suspended" || status === "cancelled" ? TENANT_BLOCKED[status] : null);
const TENANT_STATUS_TTL = 60e3;
const TENANT_STATUS_LOG_EVERY = 60e3;
const TENANT_STATUS_TIMEOUT = 2000;
const tenantStatusCache = new Map(); // tenant_id -> { status, at }
const tenantStatusInFlight = new Map(); // tenant_id -> Promise of the status
let tenantStatusEpoch = 0; // bumped by forgetTenantStatus: a lookup started before it is not cached
let tenantStatusLoggedAt = 0;

/**
 * A failed lookup never refuses anyone (fail open), and is logged at most
 * once a minute per process, so a database incident does not flood the log
 * with one line per request.
 */
function logTenantStatusFailure(e) {
  const now = Date.now();
  if (now - tenantStatusLoggedAt < TENANT_STATUS_LOG_EVERY) return;
  tenantStatusLoggedAt = now;
  console.error("[auth] tenant status check failed, requests are let through (logged at most once a minute):", e?.message || e);
}
function cacheTenantStatus(tid, status) {
  tenantStatusCache.delete(tid); // re-insert so the oldest entry is first
  tenantStatusCache.set(tid, { status, at: Date.now() });
  if (tenantStatusCache.size > 10000) tenantStatusCache.delete(tenantStatusCache.keys().next().value);
}
async function lookupTenantStatus(tid, last) {
  const epoch = tenantStatusEpoch;
  let timer;
  try {
    // Every request of this tenant waits on this one lookup, so it must not
    // hang: after TENANT_STATUS_TIMEOUT it is treated like a failed lookup.
    const query = models.tenant_subscriptions.findOne({ where: { tenant_id: tid }, attributes: ["status"], raw: true });
    query.catch(() => {}); // a late failure after the timeout must not go unhandled
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer within ${TENANT_STATUS_TIMEOUT} ms`)), TENANT_STATUS_TIMEOUT);
    });
    const sub = await Promise.race([query, timeout]);
    const status = sub ? sub.status : null;
    if (epoch === tenantStatusEpoch) cacheTenantStatus(tid, status);
    return status;
  } catch (e) {
    logTenantStatusFailure(e);
    // Keep the last known status for another TTL (a suspended tenant stays
    // out, everyone else stays in). With nothing known, let the request through.
    if (last && epoch === tenantStatusEpoch) { cacheTenantStatus(tid, last.status); return last.status; }
    return null;
  } finally {
    clearTimeout(timer);
  }
}
/**
 * The tenant's subscription status, cached for TENANT_STATUS_TTL. When an
 * entry expires, every request for that tenant arriving together shares one
 * lookup (one in-flight promise per tenant) instead of each querying. Never
 * throws.
 */
function tenantStatus(tenantId) {
  const tid = Number(tenantId);
  const hit = tenantStatusCache.get(tid);
  if (hit && Date.now() - hit.at < TENANT_STATUS_TTL) return Promise.resolve(hit.status);
  let p = tenantStatusInFlight.get(tid);
  if (!p) {
    p = lookupTenantStatus(tid, hit).finally(() => { if (tenantStatusInFlight.get(tid) === p) tenantStatusInFlight.delete(tid); });
    tenantStatusInFlight.set(tid, p);
  }
  return p;
}
/** Drop one tenant's cached status (or all, with no id). Called by the Control Center. */
function forgetTenantStatus(tenantId) {
  tenantStatusEpoch++;
  if (tenantId == null) { tenantStatusCache.clear(); tenantStatusInFlight.clear(); }
  else { tenantStatusCache.delete(Number(tenantId)); tenantStatusInFlight.delete(Number(tenantId)); }
}
const LOCKED_MSG = "Too many failed attempts. This account is locked for 30 minutes. Ask your admin to unlock it.";

router.post("/auth/login", async (req, res) => {
  const { email, password } = req.body || {};
  if (badLogin(email, password)) return fail(res, 400, "Email and password are required");
  const key = loginGuard.emailKey(email);
  try {
  const fails = await loginGuard.recentFails(key);
  if (fails >= loginGuard.LOGIN_MAX_FAILS) {
    // tag the refused attempt with the account's company so its admins see it in the log
    const lockedUser = await models.admin_users.findOne({ where: { email: key }, attributes: ["tenant_id"] }).catch(() => null);
    await loginGuard.log(key, req, { ok: false, reason: "locked", tenantId: lockedUser?.tenant_id ?? null });
    return res.status(423).json({ ok: false, code: "ACCOUNT_LOCKED", message: LOCKED_MSG });
  }
  const user = await models.admin_users.findOne({
    where: { email: key, status: 1 },
    include: [{ model: models.tenants }],
  });
  if (!user || !bcrypt.compareSync(String(password || ""), user.password_hash)) {
    await loginGuard.log(key, req, { ok: false, reason: user ? "bad_password" : "unknown_email", tenantId: user?.tenant_id });
    if (user && fails + 1 >= loginGuard.LOGIN_MAX_FAILS) await loginGuard.alertLocked(user.tenant_id, key, req);
    return fail(res, 401, "Invalid email or password");
  }
  // QA-2026-11 P2-6 (CC2): this is the TENANT door. Platform staff sign in at
  // /auth/platform_login only, and a console token must always carry a company
  // (a tid of null reads every tenant unscoped). Refused with the same text as a
  // wrong password, so the door does not confirm which accounts are staff. The
  // reason is logged but is not one of the lockout-counting failures.
  if (user.role === "platform_admin" || !user.tenant_id) {
    await loginGuard.log(key, req, { ok: false, reason: user.role === "platform_admin" ? "wrong_door" : "no_tenant", tenantId: user.tenant_id ?? null });
    return fail(res, 401, "Invalid email or password");
  }
  // A suspended or cancelled company cannot sign in. Only those two statuses
  // refuse; active and trial tenants (and accounts with no subscription row,
  // like the local seed tenants) sign in exactly as before.
  if (user.tenant_id) {
    const sub = await models.tenant_subscriptions.findOne({ where: { tenant_id: user.tenant_id }, attributes: ["status"] });
    if (sub && blockedBody(sub.status)) {
      await loginGuard.log(key, req, { ok: false, reason: `tenant_${sub.status}`, tenantId: user.tenant_id });
      return res.status(403).json(blockedBody(sub.status));
    }
  }
  await loginGuard.log(key, req, { ok: true, reason: "ok", tenantId: user.tenant_id });
  const tid = user.tenant_id;
  const token = jwt.sign(
    { id: user.id, email: user.email, role: user.role, name: user.name, tid },
    SECRET,
    { expiresIn: "12h" }
  );
  // The stored user is what every screen's "am I the master admin" check
  // reads. Shipping only the internal `org_admin` flag left a Super Admin
  // looking like a restricted user to the UI: send the role's real identity.
  const roleRow = user.role_key
    ? await models.roles.findOne({ where: { tenant_id: tid, key: user.role_key } })
    : null;
  return ok(res, {
    token,
    user: {
      id: user.id, name: user.name, email: user.email, phone: user.phone, avatar: user.avatar,
      role: user.role, role_key: user.role_key || null,
      roleLabel: roleRow?.label || null, is_admin_role: !!roleRow?.is_admin,
      tenant_id: tid, member_since: user.created_at,
    },
    tenant: user.tenant || null,
  });
  } catch (e) { return fail(res, 500, "Sign-in is unavailable right now. Please try again."); }
});

/**
 * Zenia staff sign-in: a SEPARATE door to the platform console.
 *
 * Why not reuse /auth/login and check the role in the UI: a token minted here is
 * the one the browser stores under the platform session key, so if this endpoint
 * accepted a tenant account, a tenant credential could populate the platform
 * realm and every later check would be a client-side one. Refusing at the point
 * of issue means a non-platform account can never hold a platform token at all.
 *
 * The failure message is deliberately identical to a wrong password: telling an
 * attacker "correct password, wrong role" confirms both the account and the
 * credential, and hands them a list of which accounts are worth attacking.
 */
router.post("/auth/platform_login", async (req, res) => {
  const { email, password } = req.body || {};
  if (badLogin(email, password)) return fail(res, 400, "Email and password are required");
  const key = loginGuard.emailKey(email);
  const fails = await loginGuard.recentFails(key).catch(() => 0);
  if (fails >= loginGuard.LOGIN_MAX_FAILS) {
    await loginGuard.log(key, req, { ok: false, reason: "locked", door: "platform" });
    return res.status(423).json({ ok: false, code: "ACCOUNT_LOCKED", message: LOCKED_MSG });
  }
  const user = await models.admin_users.findOne({ where: { email: key, status: 1 } });
  const good = user && bcrypt.compareSync(String(password || ""), user.password_hash);
  if (!good || user.role !== "platform_admin") {
    await loginGuard.log(key, req, { ok: false, reason: user ? "bad_password" : "unknown_email", door: "platform" });
    return fail(res, 401, "Invalid email or password");
  }
  await loginGuard.log(key, req, { ok: true, reason: "ok", door: "platform" });
  const token = jwt.sign(
    { id: user.id, email: user.email, role: user.role, name: user.name, tid: null, realm: "platform" },
    SECRET,
    { expiresIn: "8h" } // shorter than a tenant session: this one sees every customer's terms
  );
  return ok(res, {
    token,
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
  });
});

router.use(async (req, res, next) => {
  // Public ETMS Driver PWA Run Sheet & Device GPS telemetry (Zero-auth for mobile driver link)
  const isDriverPublic = req.path.startsWith("/etms/driver") || req.path.startsWith("/etms/gps");

  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token && isDriverPublic) {
    req.tenantId = null;
    return next();
  }
  if (!token) return fail(res, 401, "Missing token");
  try {
    req.admin = jwt.verify(token, SECRET);
  } catch {
    return fail(res, 401, "Invalid or expired token");
  }
  /**
   * Same signing secret, two doors: so the SHAPE of the token is the wall.
   * A client-portal token carries aud:"client" and no admin id; without this
   * check it walked straight through here, and because this middleware pins
   * the tenant from decoded.tid, a customer's travel desk held a token that
   * the whole fleet console accepted. Found by the CP1 wall test, not in
   * review: keep that test.
   */
  if (req.admin.aud || !Number.isInteger(req.admin.id)) {
    return fail(res, 401, "This sign-in does not work on the fleet console");
  }
  // platform_admin may act on any tenant via ?tenant_id=; others are pinned to their tid.
  if (req.admin.role === "platform_admin") {
    req.tenantId = req.query.tenant_id ? Number(req.query.tenant_id) : req.admin.tid || null;
  } else {
    req.tenantId = req.admin.tid;
    if (!req.tenantId) return fail(res, 403, "No tenant bound to this account");
    // QA-2026-11 P2-13: with host routing on, the host names the company. A token
    // issued for another company is refused here instead of being served that
    // company's data on this host.
    if (process.env.TENANCY_ROUTING === "on" && req.tenant && req.tenant.id != null && Number(req.tenant.id) !== Number(req.tenantId)) {
      return fail(res, 401, "This sign-in belongs to a different company's address. Sign in again here.");
    }
    try {
      const blocked = blockedBody(await tenantStatus(req.tenantId));
      if (blocked) return res.status(403).json(blocked);
    } catch (e) {
      // tenantStatus does not throw; this is a last guard. A failed check must
      // not lock every tenant out, and is logged at most once a minute.
      logTenantStatusFailure(e);
    }
  }
  next();
});

/**
 * The guard. Registered immediately after sign-in so it runs before EVERY admin
 * route; anything registered above this line skips it, so only the public
 * login routes belong there.
 *
 * Fail closed: a route with no rule in modules.js ROUTE_MAP is refused. Rules
 * are a module key (the caller's role must hold it and the tenant must have
 * bought it), "@open" (any signed-in console user), "@admin" (DB-checked admin
 * role) or "@any:a,b" (any one of those modules).
 */
router.use(async (req, res, next) => {
  try {
    if (req.path.startsWith("/etms/driver") || req.path.startsWith("/etms/gps")) {
      return next();
    }
    const rule = moduleForPath(req.path, req.method);
    if (!rule) {
      console.warn(`[guard] refused unmapped ${req.method} ${req.path}`);
      return res.status(403).json({ ok: false, code: "ROUTE_NOT_MAPPED", message: "Your role does not have access to this action." });
    }
    if (rule === "@open") return next();
    if (rule === "@admin") {
      if (await callerIsAdmin(req)) return next();
      return res.status(403).json({ ok: false, code: "ADMIN_ONLY", message: "Only an admin can do this." });
    }
    const keys = rule.startsWith("@any:") ? rule.slice(5).split(",") : [rule];
    const mods = await effectiveModules(req);
    if (keys.some((k) => mods.has(k))) return next();
    return res.status(403).json({
      ok: false,
      code: "MODULE_NOT_ENTITLED",
      module: keys[0],
      message: `Not included in your plan or role: ${BY_KEY[keys[0]]?.label || keys[0]}`,
    });
  } catch (e) {
    return next(e);
  }
});

// Retail fare tables are the website tenant's live prices (no tenant column
// yet); quoting and editing against them is limited to that tenant (SEC-4).
router.use(["/rates", "/fare_simulator", "/manual_quote"], require("../services/access").fareOwnerOnly);

// scope helper: fold tenant_id into any where-clause (skipped for platform_admin acting globally)
function scoped(req, where = {}) {
  if (req.tenantId == null) return where; // platform_admin, all tenants
  return { ...where, tenant_id: req.tenantId };
}

/**
 * Communications timeline: every WhatsApp/email/SMS we sent for a trip (or to a
 * customer), read straight from the notif_outbox ledger. Powers the per-trip
 * "Communications" panel on rider bookings + corporate trips, and the Customer
 * 360 view. Filter by entity (type+id) and/or by contact (phone/email, comma-
 * separated for a customer's multiple identifiers).
 *   GET /communications?entity_type=booking&entity_id=42
 *   GET /communications?contact=9876543210,rahul@x.com
 */
router.get("/communications", async (req, res) => {
  try {
    const tid = req.tenantId;
    const { entity_type, entity_id, contact } = req.query;
    const or = [];
    if (entity_type && entity_id) or.push({ entity_type, entity_id: Number(entity_id) });
    if (contact) {
      for (const c of String(contact).split(",").map((s) => s.trim()).filter(Boolean)) {
        if (c.includes("@")) or.push({ recipient_contact: c.toLowerCase() });
        else { const p = c.replace(/\D/g, "").slice(-10); if (p.length === 10) or.push({ recipient_contact: { [Op.like]: `%${p}` } }); }
      }
    }
    if (!or.length) return ok(res, { items: [], counts: { total: 0, whatsapp: 0, email: 0, delivered: 0 } });

    const rows = await models.notif_outbox.findAll({
      where: { tenant_id: tid, [Op.or]: or },
      order: [["created_at", "DESC"]],
      limit: Math.min(Number(req.query.limit) || 200, 500),
      raw: true,
    });

    const tplIds = [...new Set(rows.map((r) => r.template_id).filter(Boolean))];
    const tpls = tplIds.length
      ? await models.notif_templates.findAll({ where: { id: tplIds }, attributes: ["id", "name"], raw: true })
      : [];
    const tplName = Object.fromEntries(tpls.map((t) => [t.id, t.name]));

    const items = rows.map((r) => ({
      id: r.id, channel: r.channel, event_key: r.event_key,
      template: tplName[r.template_id] || null,
      recipient_role: r.recipient_role, recipient_name: r.recipient_name, recipient_contact: r.recipient_contact,
      status: r.status, provider: r.provider, provider_status: r.provider_status,
      subject: r.subject, is_test: !!r.is_test, error: r.error || null,
      created_at: r.created_at, scheduled_at: r.scheduled_at, sent_at: r.sent_at,
      delivered_at: r.delivered_at, read_at: r.read_at,
    }));
    const done = ["sent", "delivered", "read"];
    const counts = {
      total: items.length,
      whatsapp: items.filter((i) => i.channel === "whatsapp").length,
      email: items.filter((i) => i.channel === "email").length,
      delivered: items.filter((i) => done.includes(i.status) || i.delivered_at).length,
    };
    return ok(res, { items, counts });
  } catch (e) {
    return fail(res, 500, e.message || "Could not load communications");
  }
});

/**
 * Manual send: release a HELD (operator-gated) message and deliver it now.
 * Customer/rider/driver messages are held by default at this phase; the operator
 * decides when to actually send from the trip's Communications panel.
 */
router.post("/communications/:id/send", async (req, res) => {
  try {
    const row = await models.notif_outbox.findOne({ where: { id: Number(req.params.id), tenant_id: req.tenantId } });
    if (!row) return fail(res, 404, "Message not found");
    if (!["held", "failed", "cancelled"].includes(row.status)) return fail(res, 400, `This message is already ${row.status}`);
    await row.update({ status: "queued", scheduled_at: new Date(), updated_at: new Date() });
    const notify = require("../services/notify");
    const sent = await notify.deliver(row);
    return ok(res, { id: sent.id, status: sent.status, error: sent.error || null });
  } catch (e) {
    return fail(res, 500, e.message || "Could not send");
  }
});

// POST /communications/send-all { entity_type, entity_id }: send every held message for a trip.
router.post("/communications/send-all", async (req, res) => {
  try {
    const { entity_type, entity_id } = req.body || {};
    if (!entity_type || !entity_id) return fail(res, 400, "A trip (entity) is required");
    const held = await models.notif_outbox.findAll({
      where: { tenant_id: req.tenantId, entity_type, entity_id: Number(entity_id), status: "held" },
    });
    const notify = require("../services/notify");
    let sent = 0, failed = 0;
    for (const row of held) {
      await row.update({ status: "queued", scheduled_at: new Date(), updated_at: new Date() });
      const r = await notify.deliver(row);
      if (["sent", "delivered", "dry_run"].includes(r.status)) sent++; else failed++;
    }
    return ok(res, { sent, failed, total: held.length });
  } catch (e) {
    return fail(res, 500, e.message || "Could not send");
  }
});

/**
 * Edit your own profile: name, and the password only with the current one.
 * The token keeps working (it carries the old name until it expires); the
 * client updates its stored copy on success.
 */
router.patch("/auth/profile", async (req, res) => {
  const u = await models.admin_users.findOne({ where: { id: req.admin.id, status: 1 } });
  if (!u) return fail(res, 404, "Account not found");
  const pfErr = applyPhones(req.body || {}, "phone");
  if (pfErr) return fail(res, 400, pfErr);
  const { name, email, phone, avatar, current_password, new_password } = req.body || {};
  const patch = {};
  if (name != null && String(name).trim() !== u.name) {
    const n = String(name).trim();
    if (n.length < 2) return fail(res, 400, "Name is too short.");
    patch.name = n.slice(0, 120);
  }
  if (phone !== undefined && String(phone || "").trim() !== (u.phone || "")) {
    const p = String(phone || "").trim();
    if (p && !/^[+\d][\d\s-]{6,20}$/.test(p)) return fail(res, 400, "That phone number doesn't look right.");
    patch.phone = p || null;
  }
  // avatar: small data-URL only. null clears it; the client resizes to ~160px
  // so anything above the cap is a raw file that skipped the resize step.
  if (avatar !== undefined) {
    if (avatar === null || avatar === "") patch.avatar = null;
    else {
      const a = String(avatar);
      if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(a)) {
        return fail(res, 400, "The photo must be an image.");
      }
      if (a.length > 300 * 1024) return fail(res, 400, "The photo is too large: pick a smaller image.");
      patch.avatar = a;
    }
  }
  // identity-grade changes prove the current password first
  if (email != null && String(email).trim().toLowerCase() !== u.email) {
    const e = String(email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return fail(res, 400, "That email doesn't look right.");
    if (!bcrypt.compareSync(String(current_password || ""), u.password_hash)) {
      return fail(res, 401, "Changing the sign-in email needs your current password.");
    }
    const clash = await models.admin_users.findOne({ where: { email: e } });
    if (clash && clash.id !== u.id) return fail(res, 400, "Another user already signs in with that email.");
    patch.email = e;
  }
  if (new_password) {
    if (!bcrypt.compareSync(String(current_password || ""), u.password_hash)) {
      return fail(res, 401, "Current password is wrong.");
    }
    if (String(new_password).length < 8) return fail(res, 400, "New password needs at least 8 characters.");
    patch.password_hash = bcrypt.hashSync(String(new_password), 10);
  }
  if (!Object.keys(patch).length) return fail(res, 400, "Nothing to change.");
  await u.update({ ...patch, updated_at: new Date() });
  return ok(res, { user: { id: u.id, name: u.name, email: u.email, phone: u.phone, avatar: u.avatar, role: u.role, member_since: u.created_at } });
});

// ---------------------------------------------------------------- entitlements
/**
 * Effective modules = what the TENANT bought ∩ what the USER's role is granted.
 *
 * Resolved once per request and cached on `req` so the guard and any handler
 * that wants to shape a response can both use it without a second round trip.
 *
 * Fallback matters: a tenant with no `entitlements` rows yet falls back to the
 * modules implied by `tenants.workspaces`, so an existing deployment keeps
 * working the moment this ships rather than locking everyone out.
 */
async function effectiveModules(req) {
  if (req._modules) return req._modules;

  if (req.admin.role === "platform_admin") {
    req._modules = new Set(MODULE_KEYS);
    req._roleLabel = "Platform Admin";
    return req._modules;
  }

  const tenant = await models.tenants.findByPk(req.tenantId);
  const rows = await models.entitlements.findAll({ where: { tenant_id: req.tenantId, enabled: 1 } });
  const bought = rows.length
    ? new Set(rows.map((r) => r.module_key))
    : new Set(modulesForWorkspaces(tenant?.workspaces || []));
  // kept separately so the UI can say "your plan lacks it" vs "your role lacks it"
  req._bought = bought;

  // Role comes from the DB, not the JWT: revoking someone's access must take
  // effect on their next request, not whenever their 12-hour token expires.
  // Fail closed: an admin role sees everything the tenant bought; any other role
  // sees bought ∩ its grants; NO role (unset, removed, or a key with no role
  // row) sees nothing. migrate-admin-roles.js makes sure real users hold a role.
  const user = await models.admin_users.findByPk(req.admin.id, { attributes: ["id", "role_key", "status"] });
  const roleKey = user && user.status === 1 ? user.role_key : null;
  const role = roleKey
    ? await models.roles.findOne({ where: { tenant_id: req.tenantId, key: roleKey, status: 1 } })
    : null;
  if (!role) {
    req._roleLabel = "No role";
    req._modules = new Set();
    return req._modules;
  }
  req._roleLabel = role.label || roleKey;
  if (role.is_admin) {
    req._modules = bought;
    return req._modules;
  }
  const g = await models.role_grants.findAll({ where: { tenant_id: req.tenantId, role_id: role.id } });
  const granted = new Set(g.map((x) => x.module_key));
  req._modules = new Set([...bought].filter((k) => granted.has(k)));
  return req._modules;
}

// The permission guard is registered right after sign-in (see "The guard"
// near the top of this file), so it runs before every admin route.

/**
 * Onboarding status for the Fleet Ops workspace: a live checklist for setting
 * up a new SaaS tenant. Every step's `done` is computed from real data, so the
 * page reflects the actual account, not a static tick list.
 */
router.get("/fleet/onboarding", async (req, res) => {
  if (!requireTenant(req, res)) return;
  const t = await models.tenants.findByPk(req.tenantId);
  const [vehicles, drvrs, fareCards, bookings, settlements, enquiries] = await Promise.all([
    models.fleet_vehicles.count({ where: scoped(req, {}) }).catch(() => 0),
    models.drivers.count({ where: scoped(req, {}) }).catch(() => 0),
    models.fare_state_cards.count({ where: scoped(req, {}) }).catch(() => 0),
    models.trip_bookings_offline.count({ where: scoped(req, {}) }).catch(() => 0),
    models.trip_bookings_offline_payment_settlement.count({ where: scoped(req, {}) }).catch(() => 0),
    models.trip_bookings_offline_visitor.count({ where: scoped(req, {}) }).catch(() => 0),
  ]);
  const companyDone = !!(t?.legal_name && t?.address_line1 && t?.state && t?.gstin);
  const steps = [
    { key: "company", label: "Company & legal details", done: companyDone, link: "/core/company",
      detail: companyDone ? `${t.legal_name}` : "Legal name, registered address, state, PAN - printed on every invoice." },
    { key: "gstin", label: "GSTIN (your registration)", done: !!t?.gstin, link: "/core/company",
      detail: t?.gstin ? t.gstin : "Your supplier GSTIN - printed on every fare invoice." },
    { key: "vehicles", label: "Vehicle master", done: vehicles > 0, link: "/core/vehicles", count: vehicles,
      detail: vehicles > 0 ? `${vehicles} vehicle(s) on file` : "Load the fleet with statutory docs; allotment draws from the master." },
    { key: "drivers", label: "Driver master", done: drvrs > 0, link: "/core/drivers", count: drvrs,
      detail: drvrs > 0 ? `${drvrs} driver(s) on file` : "Load drivers with licence & documents; allotment draws from the master." },
    { key: "fare_cards", label: "State fare cards", done: fareCards > 0, link: "/rates", count: fareCards,
      detail: fareCards > 0 ? `${fareCards} state card(s)` : "Set airport / local / outstation rates per state so bookings self-price." },
    { key: "first_enquiry", label: "First enquiry", done: enquiries > 0, link: "/visitors", count: enquiries,
      detail: enquiries > 0 ? `${enquiries} enquiry(ies) captured` : "Website / phone enquiries land here with the quoted fare." },
    { key: "first_booking", label: "First booking", done: bookings > 0, link: "/bookings", count: bookings,
      detail: bookings > 0 ? `${bookings} booking(s)` : "Confirm a booking to see the enquiry → allot → close flow." },
    { key: "first_settlement", label: "First settlement", done: settlements > 0, link: "/settlements", count: settlements,
      detail: settlements > 0 ? `${settlements} settlement(s)` : "Reconcile what the customer paid against what the trip earned." },
  ];
  const done = steps.filter((s) => s.done).length;
  return ok(res, {
    steps, progress: { done, total: steps.length, pct: Math.round((done / steps.length) * 100) },
    tenant: { name: t?.name, legal_name: t?.legal_name, gstin: t?.gstin, gst_pct: t?.gst_pct ?? 5 },
  });
});

// Corporate workspace: mounted after auth so req.admin/req.tenantId are set.
router.use("/corporate", require("./corporate"));
// Employee Transport (ETMS, corporate_live): masters, roster, allocation, SOS.
router.use("/etms", require("./etms"));
// Tenant white-label + integration settings (SaaS control panel).
router.use("/settings", require("./settings"));
router.use("/rental", require("./rental")); // Self-Drive Rental (vehicle_rental)
router.use("/riders", require("./admin-riders")); // RP4: rider portal members
// Enterprise Core: the master-data source of truth every workspace reads.
router.use("/core", require("./core"));
router.use("/apps", require("./apps")); // Apps workspace: Partner + Rider app console
router.use("/finance", require("./finance"));
router.use("/gov", require("./gov"));
// One invoice workspace for every client (corporate, government, manual).
router.use("/invoices", require("./invoices"));
// One allotment board over website / phone bookings and corporate trips.
router.use("/dispatch", require("./dispatch"));
router.use("/docs", require("./docs"));
// Zoho Books mirror: the real invoicing, read-only, feeding both customer lists.
router.use("/zoho", require("./zoho"));
// Notification Center: the messaging system every workspace emits into.
router.use("/notify", require("./notify"));
// Zenia's own console: plan catalogue, every tenant's terms, platform billing.
// Guards itself to platform_admin; unmapped in modules.js so no tenant
// entitlement can ever grant reach into it.
// Only a token minted by /auth/platform_login (realm "platform") opens it: a
// platform_admin who signed in through the tenant door holds a tenant-realm
// token and is sent to the ZeniaFleets console sign-in instead.
router.use("/platform", (req, res, next) => (req.admin?.realm === "platform"
  ? next()
  : res.status(403).json({ ok: false, code: "PLATFORM_REALM_REQUIRED", message: "Sign in to the ZeniaFleets console" })
), require("./platform"));

// current session context: tenant + entitled workspaces for the shell
router.get("/me", async (req, res) => {
  const tenants = req.admin.role === "platform_admin"
    ? await models.tenants.findAll({ where: { status: 1 }, order: [["name", "ASC"]] })
    : await models.tenants.findAll({ where: { id: req.tenantId } });
  const active = tenants.find((t) => t.id === req.tenantId) || tenants[0] || null;
  // The shell hides what the caller cannot open. This list is advisory for the
  // UI only: the middleware above is what actually enforces it.
  const mods = await effectiveModules(req);
  const modules = [...mods];
  // a workspace shows in the switcher only if at least one of its modules
  // survived. The column is JSON but has held stringified values in the past:
  // normalise instead of trusting, because a .filter on a string here threw an
  // unhandled rejection and HUNG /me, which killed workspace switching.
  let wsList = active?.workspaces;
  for (let i = 0; i < 3 && typeof wsList === "string"; i++) {
    try { wsList = JSON.parse(wsList); } catch { wsList = []; }
  }
  if (!Array.isArray(wsList)) wsList = [];
  const workspaces = wsList.filter((w) =>
    modules.some((k) => BY_KEY[k]?.workspace === w));
  // profile extras live only on the row, not in the JWT
  const me = await models.admin_users.findByPk(req.admin.id, { attributes: ["avatar", "phone", "created_at"], raw: true });
  const profileBits = { avatar: me?.avatar || null, phone: me?.phone || null, member_since: me?.created_at || null };
  return ok(res, {
    user: { id: req.admin.id, name: req.admin.name, email: req.admin.email, role: req.admin.role, roleLabel: req._roleLabel || null, ...profileBits },
    tenant: active,
    workspaces,
    modules,
    entitledModules: [...(req._bought || mods)],
    tenants: req.admin.role === "platform_admin" ? tenants : undefined,
  });
});

// QA-2026-11 T50: a money transaction that loses a deadlock is retried (up to 3
// tries in all) instead of failing the second click.
async function withDeadlockRetry(fn, tries = 3) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) {
      const code = e?.parent?.code || e?.original?.code || e?.code;
      const deadlock = code === "ER_LOCK_DEADLOCK" || e?.parent?.errno === 1213 || /Deadlock found/i.test(String(e?.message || ""));
      if (!deadlock || i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 25 * i + Math.floor(Math.random() * 25)));
    }
  }
}

async function logHistory(tripId, message, adminName, tenantId) {
  await models.booking_history.create({
    tenant_id: tenantId,
    trip_id: tripId,
    message,
    login_user: adminName || "admin",
    type: 1,
  });
}

// ---------- Operations dashboard ----------
// Every number here is computed from real rows. Panels the schema can't back with
// real data (source split, state-wise, FY revenue history) are intentionally absent
// rather than fabricated.
router.get("/dashboard", async (req, res) => {
  const V = models.trip_bookings_offline_visitor;
  const B = models.trip_bookings_offline;
  const S = models.trip_bookings_offline_payment_settlement;

  const now = new Date();
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const yest = new Date(today); yest.setDate(yest.getDate() - 1);
  const weekStart = new Date(today); weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7)); // Mon
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);

  // period buckets over a table (combined across trip types)
  const buckets = (model, base = {}) =>
    Promise.all([
      model.count({ where: { ...base, created_at: { [Op.gte]: today } } }),
      model.count({ where: { ...base, created_at: { [Op.gte]: yest, [Op.lt]: today } } }),
      model.count({ where: { ...base, created_at: { [Op.gte]: weekStart } } }),
      model.count({ where: { ...base, created_at: { [Op.gte]: monthStart } } }),
    ]).then(([today_, yesterday, weekly, monthly]) => ({ today: today_, yesterday, weekly, monthly }));

  const [inquiry, booked, manualCount, totalBooked] = await Promise.all([
    buckets(V, scoped(req, { is_deleted: 0, ...NOT_JUNK_PHONE })),
    buckets(B, scoped(req, { order_id: { [Op.ne]: null } })),
    B.count({ where: scoped(req, { source: "Manual" }) }),
    B.count({ where: scoped(req, { order_id: { [Op.ne]: null } }) }),
  ]);

  // KPIs: money actually received, over the same four windows as the counts
  // above, so a reader can compare "20 trips this week" with "what came in".
  const sumAmount = (where) => S.sum("amount", { where: scoped(req, where) }).then((v) => v || 0);
  const [revenueToday, revenueYesterday, revenueWeek, revenueMonth] = await Promise.all([
    sumAmount({ created_at: { [Op.gte]: today } }),
    sumAmount({ created_at: { [Op.gte]: yest, [Op.lt]: today } }),
    sumAmount({ created_at: { [Op.gte]: weekStart } }),
    sumAmount({ created_at: { [Op.gte]: monthStart } }),
  ]);
  const revenueDeltaPct = revenueYesterday > 0
    ? Math.round(((revenueToday - revenueYesterday) / revenueYesterday) * 100)
    : null;

  const [bookingsToday, activeTrips, completedTrips, cancelledToday] = await Promise.all([
    B.count({ where: scoped(req, { created_at: { [Op.gte]: today } }) }),
    B.count({ where: scoped(req, { status: { [Op.in]: [1, 2] } }) }),
    B.count({ where: scoped(req, { status: 3 }) }),
    B.count({ where: scoped(req, { status: 4, updated_at: { [Op.gte]: today } }) }),
  ]);

  // ---- dispatch board: where every live trip actually is right now ----
  // Counted over the whole book rather than "today", because a trip booked last
  // week that still has no driver is exactly the one that needs chasing.
  const [awaitingDriver, driverAllotted, completedAll, cancelledAll] = await Promise.all([
    B.count({ where: scoped(req, { status: 1 }) }),
    B.count({ where: scoped(req, { status: 2 }) }),
    B.count({ where: scoped(req, { status: 3 }) }),
    B.count({ where: scoped(req, { status: 4 }) }),
  ]);

  // ---- driver money ----
  // Two different questions: what have we committed to drivers on trips that are
  // still open, and how much of that has already gone out as advances. The gap
  // between them is the payout run waiting to happen.
  const openForDriver = await B.findAll({
    where: scoped(req, { status: { [Op.in]: [2, 3] }, assign_driver_id: { [Op.ne]: null } }),
    attributes: ["driver_amount", "driver_advance", "status"],
  });
  let driverCommitted = 0, driverAdvanced = 0, driverOpenTrips = 0;
  for (const r of openForDriver) {
    const amt = Number(r.driver_amount) || 0;
    if (amt <= 0) continue;
    driverCommitted += amt;
    driverAdvanced += Number(r.driver_advance) || 0;
    driverOpenTrips += 1;
  }
  const driverOutstanding = Math.max(0, driverCommitted - driverAdvanced);

  // ---- refunds awaiting a master admin ----
  const pendingRefunds = await models.booking_refunds.findAll({
    where: scoped(req, { state: "pending_approval" }), attributes: ["amount"],
  });

  // pending payment: PAID, not cancelled, balance outstanding
  const openBookings = await B.findAll({
    where: scoped(req, { payment_status: "PAID", status: { [Op.ne]: 4 } }),
    attributes: ["grand_total", "payment_amount"],
  });
  let pendingAmount = 0, pendingCount = 0;
  for (const b of openBookings) {
    const bal = (b.grand_total || 0) - (b.payment_amount || 0);
    if (bal > 0.5) { pendingAmount += bal; pendingCount += 1; }
  }

  // daily bookings: last 12 days (real rows; empty days show as 0)
  const twelveAgo = new Date(today); twelveAgo.setDate(twelveAgo.getDate() - 11);
  const recentBookings = await B.findAll({
    where: scoped(req, { created_at: { [Op.gte]: twelveAgo } }),
    attributes: ["id", "created_at", "pickup_city", "pickup_address"],
  });
  const dayKey = (d) => new Date(d).toISOString().slice(0, 10);
  const dayCounts = {};
  for (let i = 0; i < 12; i++) {
    const d = new Date(twelveAgo); d.setDate(d.getDate() + i);
    dayCounts[dayKey(d)] = 0;
  }
  for (const b of recentBookings) {
    const k = dayKey(b.created_at);
    if (k in dayCounts) dayCounts[k] += 1;
  }
  const dailyBookings = Object.entries(dayCounts).map(([date, count]) => ({ date, count }));

  // city-wise: from pickup_city (real free-text; top 5)
  const allBooked = await B.findAll({ where: scoped(req, {}), attributes: ["pickup_city", "pickup_address"] });
  const cityCounts = {};
  for (const b of allBooked) {
    const city = (b.pickup_city || (b.pickup_address || "").split(",")[0] || "").trim();
    if (!city) continue;
    cityCounts[city] = (cityCounts[city] || 0) + 1;
  }
  const cityWise = Object.entries(cityCounts)
    .map(([city, count]) => ({ city, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  // returning website visitors: REAL: same ip_address, repeat enquiries
  const visitorRows = await V.findAll({
    where: scoped(req, { is_deleted: 0, ip_address: { [Op.ne]: null }, ...NOT_JUNK_PHONE }),
    attributes: ["ip_address", "first_name", "last_name", "phone_number", "pickup_city", "payment_status", "created_at"],
    order: [["created_at", "DESC"]],
    limit: 2000,
  });
  const byIp = {};
  for (const v of visitorRows) {
    const ip = v.ip_address;
    if (!byIp[ip]) byIp[ip] = { ip_address: ip, visits: 0, booked: 0, name: null, phone: null, city: null, last_seen: v.created_at };
    const g = byIp[ip];
    g.visits += 1;
    if (v.payment_status === "PAID") g.booked += 1;
    if (!g.name && (v.first_name || v.last_name)) g.name = `${v.first_name || ""} ${v.last_name || ""}`.trim();
    if (!g.phone && v.phone_number) g.phone = v.phone_number;
    if (!g.city && v.pickup_city) g.city = v.pickup_city;
    if (new Date(v.created_at) > new Date(g.last_seen)) g.last_seen = v.created_at;
  }
  const returningVisitors = Object.values(byIp)
    .filter((g) => g.visits > 1)
    .sort((a, b) => b.visits - a.visits)
    .slice(0, 8);

  const unassigned = await B.count({ where: scoped(req, { payment_status: "PAID", status: 1 }) });

  return ok(res, {
    inquiry,
    booked: { ...booked, manual: manualCount, total: totalBooked },
    kpis: {
      revenueToday, revenueYesterday, revenueWeek, revenueMonth, revenueDeltaPct,
      bookingsToday, activeTrips, completedTrips,
      pendingAmount, pendingCount, cancelledToday,
    },
    dispatch: {
      awaitingDriver, driverAllotted, completed: completedAll, cancelled: cancelledAll,
    },
    driverMoney: {
      committed: Math.round(driverCommitted * 100) / 100,
      advanced: Math.round(driverAdvanced * 100) / 100,
      outstanding: Math.round(driverOutstanding * 100) / 100,
      trips: driverOpenTrips,
    },
    refunds: {
      pending: pendingRefunds.length,
      pendingAmount: Math.round(pendingRefunds.reduce((s, r) => s + (r.amount || 0), 0) * 100) / 100,
    },
    dailyBookings,
    cityWise,
    returningVisitors,
    unassigned,
  });
});

// ---------- visitors (live: TripBookingForVisitorsController) ----------
/**
 * How far the customer actually got, and where they walked away.
 *
 * Nothing here is tracked separately: each step is already implied by a column
 * the booking flow writes, so the funnel is derived rather than stored and can
 * never drift out of sync with the booking itself:
 *   get_trip_fare  → the row exists at all, and quoted_fares holds the prices
 *   book_now       → vehicle_id + grand_total (they reached Review Booking)
 *   the form       → first_name / email
 *   apply_coupon   → coupon_code
 *   createOrder    → razorpay_order_id
 *   payment        → payment_status = PAID
 */
const JOURNEY = [
  { key: "searched", label: "Fare search", page: "Search results", done: () => true },
  // Always true: the row only exists because get_trip_fare priced the trip and
  // returned cards. quoted_fares says WHAT they were shown, not WHETHER: so
  // enquiries taken before the snapshot existed must not read as "never quoted".
  { key: "quoted", label: "Quote shown", page: "Cab list", done: () => true },
  { key: "selected", label: "Cab selected", page: "Review Booking", done: (v) => !!v.vehicle_id },
  { key: "details", label: "Traveller details", page: "Review Booking · form", done: (v) => !!(v.first_name || v.email) },
  { key: "coupon", label: "Coupon applied", page: "Payment card", done: (v) => !!v.coupon_code, optional: true },
  { key: "payment", label: "Payment started", page: "Razorpay checkout", done: (v) => !!v.razorpay_order_id },
  { key: "paid", label: "Paid", page: "Booking confirmed", done: (v) => String(v.payment_status || "").toUpperCase() === "PAID" },
];

function journeyOf(v) {
  const steps = JOURNEY.map((s) => ({ key: s.key, label: s.label, page: s.page, optional: !!s.optional, done: !!s.done(v) }));
  const required = steps.filter((s) => !s.optional);
  const nextMissing = required.find((s) => !s.done) || null;
  // reverse-find, not "last index", so a skipped optional step or an old row
  // with no quote snapshot still reports the furthest point actually reached
  const lastDone = [...steps].reverse().find((s) => s.done) || steps[0];
  return {
    steps,
    reached: required.filter((s) => s.done).length,
    total: required.length,
    complete: !nextMissing,
    left_at: nextMissing ? lastDone.page : null,
    left_step: nextMissing ? lastDone.label : null,
    dropped_before: nextMissing ? nextMissing.label : null,
  };
}

/**
 * Sweep the QA suite's own enquiry rows.
 *
 * A live QA run exercises the real website flow, and every fare probe mints a
 * visitor row with a 99990000xx phone: which then reads as "fake entries" in
 * the enquiry queue. The prefix is HARDCODED so this can only ever remove the
 * suite's numbers, never a customer's, and the suite calls it as its last step
 * so live runs clean up behind themselves.
 */
router.delete("/visitors/qa-rows", async (req, res) => {
  if (!["org_owner", "platform_admin"].includes(req.admin.role))
    return res.status(403).json({ ok: false, message: "Only the master admin can sweep QA rows" });
  const removed = await models.trip_bookings_offline_visitor.destroy({
    where: scoped(req, { phone_number: { [Op.like]: "99990000%" } }),
  });
  return res.json({ ok: true, removed });
});

router.get("/visitors", async (req, res) => {
  const where = scoped(req, { is_deleted: 0, ...NOT_JUNK_PHONE });
  if (req.query.trip_type && req.query.trip_type !== "0") where.trip_type = req.query.trip_type;
  if (req.query.round_trip === "1") where.is_round_trip = 1;
  // "Did they pay?" is the first cut on a follow-up queue, and PENDING/NULL both
  // mean the same thing to the person calling back: money never arrived.
  if (req.query.payment === "paid") where.payment_status = "PAID";
  if (req.query.payment === "unpaid") {
    where[Op.and] = [...(where[Op.and] || []), {
      [Op.or]: [{ payment_status: null }, { payment_status: { [Op.ne]: "PAID" } }],
    }];
  }
  if (req.query.contact === "pending") where.status = 1;
  if (req.query.contact === "done") where.status = 2;

  // WHEN THE ENQUIRY CAME IN vs WHEN THEY WANT TO TRAVEL: two different
  // questions the desk asks at different times of day, so two separate filters.
  const created = periodRange(req.query.created);
  if (created) where.created_at = { [Op.gte]: created.from, [Op.lt]: created.to };

  // "Today" is an IST question. On a UTC server the day rolls over at 05:30 IST,
  // so an enquiry travelling this morning would look expired for five hours.
  const IST = 5.5 * 3600000;
  const ist = new Date(Date.now() + IST);
  const iso = (offset) => new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + offset))
    .toISOString().slice(0, 10);
  const TODAY = iso(0);

  // ACTIVE vs PAST is derived from the travel date, never stored. An enquiry
  // whose travel date has gone by is a lead you can no longer sell: it should
  // fall out of the follow-up queue on its own the day the date passes, with no
  // cron to run and no flag to set. A missing travel date is NOT past: you can
  // still call someone who never told you when they want to go.
  const scope = String(req.query.scope || "active");
  const travel = String(req.query.travel || "");
  if (travel === "today") where.booked_date = TODAY;
  else if (travel === "tomorrow") where.booked_date = iso(1);
  else if (travel === "week") where.booked_date = { [Op.gte]: TODAY, [Op.lt]: iso(7) };
  else if (scope === "past") where.booked_date = { [Op.ne]: null, [Op.lt]: TODAY };
  else if (scope === "active") {
    where[Op.and] = [...(where[Op.and] || []), {
      [Op.or]: [{ booked_date: null }, { booked_date: { [Op.gte]: TODAY } }],
    }];
  }
  // scope === "all" applies no travel-date constraint.

  if (req.query.q) {
    const term = String(req.query.q);
    // Text columns only. booked_date (DATEONLY) and grand_total (numeric) were in
    // here too, but LIKE-ing a phone number against a date column makes Sequelize
    // parse "%9876543210%" as a date and throw: so searching by phone 500'd.
    // Dates/amounts have their own filters; keep this to real text fields.
    where[Op.or] = [
      { first_name: { [Op.like]: `%${term}%` } },
      { last_name: { [Op.like]: `%${term}%` } },
      { phone_number: { [Op.like]: `%${term}%` } },
      { pickup_address: { [Op.like]: `%${term}%` } },
      { drop_address: { [Op.like]: `%${term}%` } },
      { reason: { [Op.like]: `%${term}%` } },
    ];
  }
  // Attribution filter. "whatsapp" deliberately matches BOTH touches: an
  // enquiry the automation created and one it merely brought back are both
  // WhatsApp's to claim, and the column shows which of the two it was.
  if (req.query.source) {
    const s = String(req.query.source).toLowerCase();
    // APPEND to Op.and, never replace it: the scope and payment filters have
    // already put their own conditions there, and overwriting silently dropped
    // them whenever a source filter was also on.
    const and = (...conds) => { where[Op.and] = [...(where[Op.and] || []), ...conds]; };
    if (s === "paid_ads") where.click_id = { [Op.ne]: null };
    else if (s === "admin") where.booked_by = "Admin";
    else if (s === "web") and({ [Op.or]: [{ source: "web" }, { source: null }] }, { reengaged_via: null });
    else and({ [Op.or]: [{ source: s }, { reengaged_via: s }] });
  }
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, parseInt(req.query.limit, 10) || 25);
  const { rows, count } = await models.trip_bookings_offline_visitor.findAndCountAll({
    where,
    order: [["id", "DESC"]],
    limit,
    offset: (page - 1) * limit,
    include: [{ model: models.vehicle_types }],
  });
  // live computes total_visit per phone number
  const phones = [...new Set(rows.map((r) => r.phone_number).filter(Boolean))];
  const visitCounts = {};
  await Promise.all(
    phones.map(async (p) => {
      visitCounts[p] = await models.trip_bookings_offline_visitor.count({ where: { phone_number: p } });
    })
  );
  const visitors = rows.map((r) => {
    const v = r.toJSON();
    // Corporate leads are not a website trip flow: a fare-search journey would
    // read as a misleading "left at pickup", so they carry none.
    return { ...v, total_visit: visitCounts[r.phone_number] || 1, journey: v.source === "corporate" ? null : journeyOf(v) };
  });

  // How many expired leads are waiting, so the desk knows the Past bucket exists
  // even while looking at the active queue. Counted against the SAME filters
  // (trip type, source, payment…) minus the scope, so the badge answers "how
  // many of what I'm looking at have already passed", not a misleading global.
  const pastWhere = { ...where };
  delete pastWhere.booked_date;
  pastWhere[Op.and] = (pastWhere[Op.and] || []).filter((c) => !(c[Op.or] && c[Op.or].some((o) => "booked_date" in o)));
  pastWhere.booked_date = { [Op.ne]: null, [Op.lt]: TODAY };
  const past_count = await models.trip_bookings_offline_visitor.count({ where: pastWhere });

  return ok(res, { visitors, total: count, page, limit, scope, today: TODAY, past_count });
});

router.get("/visitors/:id", async (req, res) => {
  const visitor = await models.trip_bookings_offline_visitor.findOne({
    where: scoped(req, { id: req.params.id }),
    include: [{ model: models.vehicle_types }, { model: models.trip_bookings_offline }],
  });
  if (!visitor) return fail(res, 404, "Visitor not found");
  const v = visitor.toJSON();
  const sibling = await models.trip_bookings_offline_visitor.count({ where: { phone_number: v.phone_number || "" } });
  return ok(res, { visitor: { ...v, journey: journeyOf(v), total_visit: v.phone_number ? sibling : 1 } });
});

// all visits by one phone (live: show_visitors_details)
router.get("/visitors_by_phone/:phone", async (req, res) => {
  const visits = await models.trip_bookings_offline_visitor.findAll({
    where: scoped(req, { phone_number: req.params.phone }),
    order: [["id", "DESC"]],
    include: [{ model: models.vehicle_types }],
  });
  return ok(res, { visits });
});

// live: team_contact, status 1/2 + reason, exact messages
router.post("/visitors/:id/team_contact", async (req, res) => {
  const { status, reason } = req.body || {};
  const visitor = await models.trip_bookings_offline_visitor.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!visitor) return fail(res, 404, "Visitor not found");
  await visitor.update({ status: Number(status), reason: reason ?? visitor.reason, updated_at: new Date() });
  const message =
    Number(status) === 1 ? "Contact to customer In-Complete!"
    : Number(status) === 2 ? "Our Team has been reach out"
    : "Updated";
  return ok(res, { message, visitor });
});

// live: action_save, admin creates/edits a quote manually (booked_by Admin).
// is_sent: 0 save only | 1 send payment link (mock locally) | 2 mark paid -> create booking
router.post("/visitors/action_save", async (req, res) => {
  const b = req.body || {};
  const adminName = req.admin.name || req.admin.email;
  try {
    // QA-2026-11: an enquiry is read inside the caller's own company only.
    let visitor = b.id ? await models.trip_bookings_offline_visitor.findOne({ where: scoped(req, { id: b.id }) }) : null;
    if (b.id && !visitor) return fail(res, 404, "Visitor not found");
    if (!visitor) {
      visitor = models.trip_bookings_offline_visitor.build({
        tenant_id: req.tenantId, pickup_address: "", phone_number: "", trip_type: b.trip_type || 3, status: 1,
      });
    }

    if (!visitor.short_link) visitor.short_link = nanoid(20);
    if (b.web_trip_unique_id) visitor.estimate_fare_link = b.web_trip_unique_id;
    else if (!visitor.estimate_fare_link) visitor.estimate_fare_link = visitor.short_link;
    if (!visitor.web_trip_unique_id) visitor.web_trip_unique_id = nanoid(12);

    const estimated_fare = parseFloat(b.grand_total) || 0;
    // QA-2026-11 T32: a fare is never negative, and a payment link or a booking
    // marked paid needs a fare above zero.
    if (estimated_fare < 0) return fail(res, 400, "The fare cannot be negative");
    if ([1, 2].includes(Number(b.is_sent)) && !(estimated_fare > 0)) return fail(res, 400, "Enter the fare before sending a payment link or marking the booking paid");

    // QA-2026-11 P1-4 (T31): mark-paid is idempotent per enquiry. A second click
    // (or a second tab) returns the booking already made from it instead of a
    // second PAID booking. Checked before anything is changed.
    if (Number(b.is_sent) === 2 && visitor && visitor.id) {
      const made = await models.trip_bookings_offline.findOne({ where: scoped(req, { visitor_id: visitor.id }), order: [["id", "DESC"]] });
      if (made) return ok(res, { id: visitor.id, booking_id: made.id, order_id: made.order_id, already: true, message: "This enquiry is already a booking" });
    }

    Object.assign(visitor, {
      trip_type: b.trip_type,
      is_round_trip: b.is_round_trip ?? 0,
      booked_date: b.booked_date || null,
      return_date: b.return_date || null,
      booked_time: b.booked_time || null,
      return_time: b.return_time || null,
      phone_number: b.phone_number || "",
      pickup_address: b.pickup_address || "",
      drop_address: b.drop_address || null,
      pickup_latitude: b.pickup_latitude || null,
      pickup_longitude: b.pickup_longitude || null,
      drop_latitude: b.drop_latitude || null,
      drop_longitude: b.drop_longitude || null,
      reason: b.reason ?? visitor.reason,
      vehicle_id: b.vehicle_id || null,
      grand_total: estimated_fare,
      KM: b.KM ?? visitor.KM,
      first_name: b.first_name ?? visitor.first_name,
      last_name: b.last_name ?? visitor.last_name,
      is_full_payment: b.is_full_payment ?? 0,
      booked_by: "Admin",
      ip_address: req.ip,
      updated_at: new Date(),
    });
    if (!b.id) visitor.estimate_fare = estimated_fare;

    // rental package snapshot (live keeps the chosen slab as JSON)
    if (Number(b.trip_type) === 2 && b.package) {
      const [hours, km] = String(b.package).split("-").map((v) => parseInt(v, 10));
      const slab = await models.website_rental_trip_fare_ranges.findOne({ where: { hours } });
      visitor.website_rental_trip_fare_ranges_data = JSON.stringify({
        id: slab?.id ?? null,
        website_rental_trip_fare_id: slab?.website_rental_trip_fare_id ?? null,
        hours, km: km || slab?.km_included || null,
        prices: estimated_fare,
      });
    }

    // live: GST 5, advance 20, computed exactly the same way
    const GST = 5;
    const gst_amount = (estimated_fare * GST) / 100;
    if (Number(b.is_full_payment) === 0) {
      visitor.advance_booking = 20;
      visitor.advance_booking_amount = (estimated_fare * 20) / 100;
      visitor.payment_amount = visitor.advance_booking_amount;
    } else {
      visitor.advance_booking = 0;
      visitor.advance_booking_amount = 0;
      visitor.payment_amount = estimated_fare;
    }
    visitor.GST = GST;
    visitor.GSTCalculate = gst_amount;

    await visitor.save();

    // is_sent=1 (live: Cashfree link + WATI WhatsApp), mocked locally
    if (Number(b.is_sent) === 1) {
      const amount = parseFloat(b.sent_payment_amount) || visitor.payment_amount;
      const baseUrl = process.env.PUBLIC_API_URL || `${req.protocol}://${req.get("host")}`;
      const payment_link = `${baseUrl}/mock-pay/${visitor.short_link}?amount=${amount}`;
      return ok(res, {
        id: visitor.id,
        payment_link,
        message: "MOCK payment link generated (live uses Cashfree + WhatsApp)",
      });
    }

    // is_sent=2 (live: mark paid -> copy into trip_bookings_offline)
    // QA-2026-11 P1-4: the booking AND its settlement row (payment_mode
    // "Manual") are written in one transaction, under a lock on the enquiry row,
    // so a double submit cannot make two bookings and the money ledger (and the
    // dashboard revenue that reads it) always agrees with payment_amount.
    if (Number(b.is_sent) === 2) {
      const order_id = "ORD" + Date.now();
      const made = await sequelize.transaction(async (t) => {
        await models.trip_bookings_offline_visitor.findOne({ where: { id: visitor.id }, transaction: t, lock: t.LOCK.UPDATE });
        const prior = await models.trip_bookings_offline.findOne({ where: { visitor_id: visitor.id }, order: [["id", "DESC"]], transaction: t });
        if (prior) return { booking: prior, already: true };
        const booking = await models.trip_bookings_offline.create({
          tenant_id: req.tenantId,
          order_id,
          visitor_id: visitor.id,
          trip_type: visitor.trip_type,
          is_round_trip: visitor.is_round_trip,
          first_name: visitor.first_name,
          last_name: visitor.last_name,
          email: visitor.email,
          phone_number: visitor.phone_number,
          booked_date: visitor.booked_date,
          booked_time: visitor.booked_time,
          return_date: visitor.return_date,
          return_time: visitor.return_time,
          pickup_address: visitor.pickup_address,
          drop_address: visitor.drop_address,
          pickup_city: visitor.pickup_city,
          drop_city: visitor.drop_city,
          pickup_latitude: visitor.pickup_latitude,
          pickup_longitude: visitor.pickup_longitude,
          drop_latitude: visitor.drop_latitude,
          drop_longitude: visitor.drop_longitude,
          KM: visitor.KM,
          vehicle_id: visitor.vehicle_id,
          website_rental_trip_fare_ranges_data: visitor.website_rental_trip_fare_ranges_data,
          grand_total: visitor.grand_total,
          GST: visitor.GST,
          GSTCalculate: visitor.GSTCalculate,
          advance_booking: visitor.advance_booking,
          advance_booking_amount: Math.round(visitor.advance_booking_amount),
          payment_amount: visitor.payment_amount,
          is_full_payment: b.is_full_payment ?? 0,
          payment_status: "PAID",
          coupon_id: visitor.coupon_id,
          coupon_code: visitor.coupon_code,
          coupon_discount: visitor.coupon_discount,
          source: "Manual",
          status: 1,
        }, { transaction: t });
        if (Number(visitor.payment_amount) > 0) {
          await models.trip_bookings_offline_payment_settlement.create({
            tenant_id: req.tenantId,
            trip_bookings_offline_id: booking.id,
            payment_mode: "Manual",
            amount: Number(visitor.payment_amount),
            paymemt_response: JSON.stringify({ method: "manual", method_label: "Manual", source: "mark_paid", recorded_by: adminName, visitor_id: visitor.id }),
          }, { transaction: t });
        }
        return { booking, already: false };
      });
      if (made.already) {
        return ok(res, { id: visitor.id, booking_id: made.booking.id, order_id: made.booking.order_id, already: true, message: "This enquiry is already a booking" });
      }
      await logHistory(made.booking.id, `Booking created from visitor #${visitor.id} (marked paid, ₹${Number(visitor.payment_amount) || 0} recorded as Manual) by ${adminName}`, adminName, req.tenantId);
      return ok(res, { id: visitor.id, booking_id: made.booking.id, order_id: made.booking.order_id, message: "Record saved successfully!" });
    }

    return ok(res, { id: visitor.id, message: "Record saved successfully!" });
  } catch (err) {
    console.error("[action_save]", err);
    return fail(res, 500, err.message);
  }
});

router.delete("/visitors/:id", async (req, res) => {
  await models.trip_bookings_offline_visitor.destroy({ where: scoped(req, { id: req.params.id }) });
  return ok(res, { message: "Record deleted successfully!" });
});

// ---------- bookings (live: TripBookingController) ----------
/**
 * Named date windows, all anchored to IST.
 *
 * Anchoring matters: on a UTC server "today" starts at 05:30 IST, so between
 * midnight and half five every morning the day's bookings would land in
 * yesterday's bucket and the desk's opening numbers would be wrong. Everything
 * here is built from an IST-shifted clock and converted back.
 *
 * `fy` is the Indian financial year (1 April to 31 March), which is the window
 * the accounts actually close on.
 */
function periodRange(period, now = new Date()) {
  if (!period || period === "all") return null;
  const IST = 5.5 * 3600000;
  const ist = new Date(now.getTime() + IST);
  const y = ist.getUTCFullYear(), m = ist.getUTCMonth(), d = ist.getUTCDate();
  const istDay = (yy, mm, dd) => new Date(Date.UTC(yy, mm, dd) - IST);

  switch (period) {
    case "today": return { from: istDay(y, m, d), to: istDay(y, m, d + 1), label: "Today" };
    case "yesterday": return { from: istDay(y, m, d - 1), to: istDay(y, m, d), label: "Yesterday" };
    case "week": {
      const dow = (ist.getUTCDay() + 6) % 7; // Monday = 0
      return { from: istDay(y, m, d - dow), to: istDay(y, m, d + 1), label: "This week" };
    }
    case "month": return { from: istDay(y, m, 1), to: istDay(y, m + 1, 1), label: "This month" };
    case "quarter": {
      const q = Math.floor(m / 3) * 3;
      return { from: istDay(y, q, 1), to: istDay(y, q + 3, 1), label: "This quarter" };
    }
    case "year": return { from: istDay(y, 0, 1), to: istDay(y + 1, 0, 1), label: "This calendar year" };
    case "fy": {
      const start = m >= 3 ? y : y - 1; // April is month index 3
      return { from: istDay(start, 3, 1), to: istDay(start + 1, 3, 1), label: `FY ${start}-${String(start + 1).slice(2)}` };
    }
    default: return null;
  }
}

/**
 * Travel-date windows: the DISPATCH view, as opposed to `periodRange`, which
 * is the sales view.
 *
 * These are two genuinely different questions and conflating them is how a trip
 * goes out undriven: "booked this month" answers how business is doing, while
 * "travelling next week" answers who still needs a driver. `booked_date` is a
 * DATEONLY column, so these are plain YYYY-MM-DD bounds: `from` inclusive,
 * `to` exclusive, and either may be null for an open-ended window.
 */
function travelRange(travel, now = new Date()) {
  if (!travel || travel === "any") return null;
  const ist = new Date(now.getTime() + 5.5 * 3600000);
  const y = ist.getUTCFullYear(), m = ist.getUTCMonth(), d = ist.getUTCDate();
  const dow = (ist.getUTCDay() + 6) % 7; // Monday = 0, the week the desk rosters on
  const day = (dd, mm = m, yy = y) => new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10);

  switch (travel) {
    case "today": return { from: day(d), to: day(d + 1), label: "Travelling today" };
    case "tomorrow": return { from: day(d + 1), to: day(d + 2), label: "Travelling tomorrow" };
    case "upcoming": return { from: day(d), to: null, label: "All upcoming travel" };
    case "48h": return { from: day(d), to: day(d + 3), label: "Travelling in the next 48 hours" };
    case "week": return { from: day(d - dow), to: day(d - dow + 7), label: "Travelling this week" };
    case "next_week": return { from: day(d - dow + 7), to: day(d - dow + 14), label: "Travelling next week" };
    case "month": return { from: day(1), to: day(1, m + 1), label: "Travelling this month" };
    case "next_month": return { from: day(1, m + 1), to: day(1, m + 2), label: "Travelling next month" };
    case "past": return { from: null, to: day(d), label: "Travel date already passed" };
    default: return null;
  }
}

router.get("/bookings", async (req, res) => {
  const where = scoped(req, { order_id: { [Op.ne]: null } });
  if (req.query.trip_type && req.query.trip_type !== "0") where.trip_type = req.query.trip_type;
  if (req.query.payment_status) where.payment_status = req.query.payment_status;
  // "open" is the working set: booked and not yet finished or cancelled. It is
  // what the dashboard's money tiles link to, and it is not expressible as a
  // single status value.
  if (req.query.status === "open") where.status = { [Op.in]: [1, 2] };
  else if (req.query.status) where.status = req.query.status;
  if (req.query.source) where.source = req.query.source;
  if (req.query.round_trip === "1") where.is_round_trip = 1;
  if (req.query.round_trip === "0") where.is_round_trip = 0;
  if (req.query.corporate_interest === "1") where.corporate_interest = 1;
  const range = periodRange(req.query.period);
  if (range) where.created_at = { [Op.gte]: range.from, [Op.lt]: range.to };
  const travel = travelRange(req.query.travel);
  if (travel) {
    const bounds = {};
    if (travel.from) bounds[Op.gte] = travel.from;
    if (travel.to) bounds[Op.lt] = travel.to;
    where.booked_date = bounds; // NULL travel dates fall out, which is correct here
  }
  if (req.query.q) {
    where[Op.or] = [
      { order_id: { [Op.like]: `%${req.query.q}%` } },
      { first_name: { [Op.like]: `%${req.query.q}%` } },
      { phone_number: { [Op.like]: `%${req.query.q}%` } },
      { pickup_address: { [Op.like]: `%${req.query.q}%` } },
      { drop_address: { [Op.like]: `%${req.query.q}%` } },
    ];
  }
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, parseInt(req.query.limit, 10) || 25);
  // Newest-first is right for a ledger and wrong for a dispatch queue: once the
  // desk asks "what is travelling next week", the trip leaving soonest is the
  // one that needs a driver first, so the list is ordered by departure.
  const soonestFirst = !!travel && req.query.travel !== "past";
  const { rows, count } = await models.trip_bookings_offline.findAndCountAll({
    where,
    order: soonestFirst
      ? [["booked_date", "ASC"], ["booked_time", "ASC"], ["id", "DESC"]]
      : [["id", "DESC"]],
    limit,
    offset: (page - 1) * limit,
    include: [{ model: models.vehicle_types }, { model: models.drivers }, { model: models.fleet_vehicles }],
  });

  /**
   * The allotment board: how many trips sit at each stage, for the CURRENT
   * window and search but deliberately ignoring the stage filter itself:
   * otherwise selecting "Needs driver" would zero every other tab and the
   * dispatcher would lose sight of the work they have not got to yet.
   */
  const boardWhere = { ...where };
  delete boardWhere.status;
  const boardRows = await models.trip_bookings_offline.findAll({
    where: boardWhere,
    attributes: ["status", [sequelize.fn("COUNT", sequelize.col("id")), "n"]],
    group: ["status"],
    raw: true,
  });
  const byStatus = Object.fromEntries(boardRows.map((r) => [String(r.status), Number(r.n) || 0]));
  const board = {
    needs_driver: byStatus["1"] || 0,
    allotted: byStatus["2"] || 0,
    completed: byStatus["3"] || 0,
    cancelled: byStatus["4"] || 0,
  };
  board.open = board.needs_driver + board.allotted;
  board.all = board.open + board.completed + board.cancelled;

  /**
   * Header money follows the FILTER, not the whole book.
   *
   * It used to be a fixed "everything PAID and not cancelled" total, which meant
   * choosing a month changed the rows underneath but left the three big numbers
   * describing all time: the one thing guaranteed to make someone quote a wrong
   * figure. Now the same `where` drives both, with cancelled trips excluded
   * because money on a cancelled booking is a refund question, not revenue.
   */
  const statWhere = { ...where };
  delete statWhere[Op.or]; // the free-text search narrows the list, not the totals
  statWhere.status = where.status !== undefined && String(req.query.status) !== ""
    ? where.status
    : { [Op.ne]: 4 };

  const [total_grand_amount, total_paid_amount, cancelledCount] = await Promise.all([
    models.trip_bookings_offline.sum("grand_total", { where: statWhere }),
    models.trip_bookings_offline.sum("payment_amount", { where: statWhere }),
    models.trip_bookings_offline.count({ where: { ...statWhere, status: 4 } }),
  ]);
  const booked = total_grand_amount || 0;
  const received = total_paid_amount || 0;
  return ok(res, {
    bookings: rows,
    total: count,
    page,
    limit,
    period: range ? { key: req.query.period, label: range.label, from: range.from, to: range.to } : { key: "all", label: "All time" },
    travel: travel
      ? { key: req.query.travel, label: travel.label, from: travel.from, to: travel.to }
      : { key: "any", label: "Any travel date" },
    board,
    stats: {
      total_grand_amount: booked,
      total_paid_amount: received,
      // Clamped: an over-collection on one booking must not silently cancel out
      // a genuine shortfall on another and report "nothing pending".
      pending_amount: Math.max(0, booked - received),
      cancelled_count: cancelledCount,
    },
  });
});

/**
 * Dig the gateway reference out of a settlement row.
 *
 * The reference lives inside `paymemt_response` (live's typo, kept for dump
 * compatibility) as the JSON we stored at verification time. Reading it back
 * rather than adding a column keeps a single source for what the gateway said.
 */
function paymentRefsOf(settlements) {
  const out = [];
  for (const s of settlements || []) {
    const raw = s.paymemt_response || s.get?.("paymemt_response");
    if (!raw) continue;
    let j; try { j = JSON.parse(raw); } catch { continue; }
    if (!j?.razorpay_payment_id) continue;
    out.push({
      settlement_id: s.id,
      amount: s.amount,
      at: s.created_at,
      gateway: j.gateway || "razorpay",
      via: j.via || "checkout",
      razorpay_order_id: j.razorpay_order_id || null,
      razorpay_payment_id: j.razorpay_payment_id,
      verified_at: j.verified_at || null,
    });
  }
  return out;
}

router.get("/bookings/:id", async (req, res) => {
  const booking = await models.trip_bookings_offline.findOne({
    where: scoped(req, { id: req.params.id }),
    include: [
      { model: models.vehicle_types },
      { model: models.drivers },
      { model: models.fleet_vehicles },
      { model: models.trip_bookings_offline_payment_settlement },
      { model: models.booking_history },
      { model: models.trip_bookings_offline_visitor },
      { model: models.booking_refunds },
    ],
    order: [
      [models.trip_bookings_offline_payment_settlement, "id", "DESC"],
      [models.booking_history, "id", "DESC"],
      [models.booking_refunds, "id", "DESC"],
    ],
  });
  if (!booking) return fail(res, 404, "Booking not found");

  const b = booking.toJSON();
  // The fare breakdown travels with the booking rather than sitting behind its
  // own endpoint: the desk needs it the moment the customer asks "why so much",
  // and a second round trip is a second thing that can fail mid-call.
  const breakdown = await fareExplain.explain(b, b.trip_bookings_offline_visitor);

  // Each settlement's parsed reference, so the history can show "how paid" inline.
  const settlements = (b.trip_bookings_offline_payment_settlements || []).map((s) => {
    const ref = payref.parse(s.paymemt_response);
    return { ...s, reference: ref, reference_text: payref.summarise(ref) };
  });

  return ok(res, {
    booking: { ...b, trip_bookings_offline_payment_settlements: settlements },
    breakdown,
    payment_refs: paymentRefsOf(b.trip_bookings_offline_payment_settlements),
    driver_ledger: driverLedger(b),
    can_approve_refund: await isMasterAdmin(req),
  });
});

/**
 * The driver side of the money, computed rather than stored so it can never
 * drift from the columns it reads. Margin is customer money minus driver money;
 * when the grand total was never recorded it falls back to what was received, so
 * the number still means something on a booking the website shipped without one.
 */
function driverLedger(b) {
  const amount = Number(b.driver_amount) || 0;
  const advance = Number(b.driver_advance) || 0;
  const paid = Number(b.driver_paid) || 0;
  const owed = Math.max(0, amount - paid);
  const received = Number(b.payment_amount) || 0;
  const grand = b.grand_total != null && b.grand_total !== "" ? Number(b.grand_total) : null;
  // Margin is measured against the grand total, falling back to received.
  const basisValue = grand != null ? grand : received;
  const marginBasis = grand != null ? "grand_total" : "received";
  const margin = amount > 0 || basisValue > 0 ? Math.round((basisValue - amount) * 100) / 100 : null;
  const marginPct = basisValue > 0 && margin != null ? Math.round((margin / basisValue) * 1000) / 10 : null;

  let payouts = [];
  try { const p = JSON.parse(b.driver_payout_response || "[]"); payouts = Array.isArray(p) ? p : (p ? [p] : []); } catch { payouts = []; }

  return {
    has_driver: !!b.assign_driver_id,
    amount, advance, paid, owed,
    status: amount <= 0 ? "no_terms" : paid >= amount - 0.5 ? "paid" : paid > 0 ? "part_paid" : "unpaid",
    terms: b.driver_terms || null,
    last_mode: b.driver_payout_mode || null,
    last_ref: b.driver_payout_ref || null,
    last_at: b.driver_payout_at || null,
    payouts,
    margin, margin_pct: marginPct, margin_basis: marginBasis, margin_basis_value: basisValue,
    customer_received: received, customer_grand_total: grand,
  };
}

// ---------------------------------------------------------------- cancellation
/**
 * Who may hand money back.
 *
 * Deliberately narrower than "can cancel a trip": the dispatcher who cancels is
 * usually not the person carrying the P&L. Checked against the DB role row, not
 * the JWT, so revoking someone takes effect on their next request rather than
 * whenever their token happens to expire.
 */
async function isMasterAdmin(req) {
  if (req.admin.role === "platform_admin") return true;
  if (["org_owner", "org_admin"].includes(req.admin.role)) return true;
  const user = await models.admin_users.findByPk(req.admin.id, { attributes: ["role_key"] });
  if (!user?.role_key) return false;
  const role = await models.roles.findOne({
    where: { tenant_id: req.tenantId, key: user.role_key, status: 1 },
  });
  return !!role?.is_admin;
}

/** What the slab table says this booking is owed, without changing anything. */
router.get("/bookings/:id/cancellation_quote", async (req, res) => {
  const booking = await models.trip_bookings_offline.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!booking) return fail(res, 404, "Booking not found");
  const q = await cancellation.quote(booking, { tenantId: req.tenantId ?? booking.tenant_id });
  return ok(res, { quote: q, can_approve_refund: await isMasterAdmin(req) });
});

/**
 * Cancel a trip, and, if money was taken, open a refund for approval.
 *
 * Cancelling and refunding are one transaction on purpose. If they were two
 * calls, a cancelled booking with no refund row would be indistinguishable from
 * one that was deliberately refused a refund, and nobody could tell later which
 * customers are still owed money.
 *
 * A master admin cancelling can approve in the same step (`approve_now`); anyone
 * else leaves it in pending_approval. Nothing here talks to Razorpay: that only
 * happens on approve, so an accidental cancel never moves money.
 */
router.post("/bookings/:id/cancel", async (req, res) => {
  const b = req.body || {};
  const reason = String(b.reason || "").trim();
  if (reason.length < 3) return fail(res, 400, "A cancellation reason is required");

  const booking = await models.trip_bookings_offline.findOne({
    where: scoped(req, { id: req.params.id }),
    include: [{ model: models.drivers }, { model: models.fleet_vehicles }],
  });
  if (!booking) return fail(res, 404, "Booking not found");
  if (Number(booking.status) === 4) return fail(res, 400, "This booking is already cancelled");

  const adminName = req.admin.name || req.admin.email;
  const master = await isMasterAdmin(req);
  // QA-2026-11 P1-2 (T56): a COMPLETED trip is not cancelled by accident. It
  // needs a master admin and a written reason for undoing a finished trip.
  let completedOverride = null;
  if (Number(booking.status) === 3) {
    completedOverride = String(b.completed_override_reason || "").trim();
    if (!master) return fail(res, 403, "Only a master admin can cancel a trip that is already completed");
    if (completedOverride.length < 4) {
      return fail(res, 400, "This trip is already completed. To cancel it anyway, give a written override reason (completed_override_reason).");
    }
  }
  const q = await cancellation.quote(booking, { tenantId: req.tenantId ?? booking.tenant_id });

  // An amount other than the slab's has to be justified in writing, and only a
  // master admin may set one. This is the whole control: the slab is the default,
  // a deviation is an exception with a name attached to it.
  let amount = q.amount;
  let overrideReason = null;
  if (b.refund_amount !== undefined && b.refund_amount !== null && b.refund_amount !== "") {
    const asked = Math.round((parseFloat(b.refund_amount) || 0) * 100) / 100;
    if (!Number.isFinite(asked) || asked < 0) return fail(res, 400, "refund_amount must be zero or more");
    if (asked > q.received) return fail(res, 400, `Cannot refund more than the ₹${q.received.toFixed(2)} received`);
    if (Math.abs(asked - q.amount) > 0.005) {
      if (!master) return fail(res, 403, "Only a master admin can refund an amount other than the policy amount");
      overrideReason = String(b.override_reason || "").trim();
      if (overrideReason.length < 4) return fail(res, 400, "An override needs a written reason");
      amount = asked;
    }
  }

  let refund = null;
  let raced = false;
  await sequelize.transaction(async (t) => {
    // QA-2026-11: the status is changed by a conditional UPDATE so two clicks
    // cannot both cancel (and open two refunds); the loser changes nothing.
    const [moved] = await models.trip_bookings_offline.update(
      { status: 4, reason, updated_at: new Date() },
      { where: { id: booking.id, status: booking.status }, transaction: t }
    );
    if (!moved) { raced = true; return; }
    if (booking.driver) await booking.driver.update({ availability: "available" }, { transaction: t });
    if (booking.fleet_vehicle) await booking.fleet_vehicle.update({ availability: "available" }, { transaction: t });

    if (amount > 0) {
      refund = await models.booking_refunds.create({
        tenant_id: req.tenantId ?? booking.tenant_id,
        trip_bookings_offline_id: booking.id,
        received_amount: q.received,
        policy_label: q.slab?.label || null,
        policy_refund_pct: q.refund_pct,
        policy_amount: q.amount,
        hours_to_pickup: q.hours_to_pickup,
        amount,
        override_reason: overrideReason,
        cancel_reason: completedOverride ? `${reason} | completed trip cancelled by override: ${completedOverride}` : reason,
        state: master && b.approve_now ? "approved" : "pending_approval",
        requested_by: adminName,
        requested_at: new Date(),
        approved_by: master && b.approve_now ? adminName : null,
        approved_at: master && b.approve_now ? new Date() : null,
      }, { transaction: t });
    }
  });
  if (raced) return fail(res, 409, "This booking was changed by someone else just now. Reload it and try again.");

  await logHistory(
    booking.id,
    `Trip has been Cancel successfully! by ${adminName} | reason: ${reason}${completedOverride ? ` | COMPLETED trip cancelled by override: ${completedOverride}` : ""} | received: ₹${q.received.toFixed(2)}` +
      (refund
        ? ` | refund ₹${amount.toFixed(2)} (${q.slab?.label || "no slab"} · ${q.refund_pct}%) → ${refund.state}` +
          (overrideReason ? ` | override: ${overrideReason}` : "")
        : ` | no refund due (${q.reason})`),
    adminName, req.tenantId
  );

  // The cancellation message carries the POLICY, not just the number: a customer
  // told "₹0 refund" argues, a customer told "cancelled inside 24 hours, 0% per
  // the policy you accepted" usually does not.
  await notify.emit(req, "fleet.booking_cancelled", {
    entity: { type: "booking", id: booking.id },
    hints: { driver_id: booking.assign_driver_id },
    direct: { customer: customerOf(booking) },
    vars: {
      customer_name: fullName(booking) || "Customer", booking_id: bookingRef(booking),
      contact: booking.phone_number || "-",
      from_city: booking.pickup_city || booking.pickup_address || "As booked",
      to_city: booking.drop_city || booking.drop_address || "As booked",
      travel_date: booking.booked_date || "As booked", cancel_reason: reason || "Cancelled",
      policy_label: q.slab?.label || "No slab matched",
      refund_amount: inr(amount), refund_pct: q.refund_pct,
      received_amount: inr(q.received),
      refund_eta: amount > 0 ? "5-7 working days after approval" : "-",
    },
  });

  await riderNotify.journey("rider.booking_cancelled", booking, {
    travel_date: booking.booked_date, cancel_reason: reason,
    refund_amount: inr(amount),
    refund_eta: amount > 0 ? "5-7 working days after approval" : "no refund due",
  });

  return ok(res, {
    message: "Trip has been Cancel successfully!",
    quote: q,
    refund,
    needs_approval: !!refund && refund.state === "pending_approval",
  });
});

// ---------------------------------------------------------------- refunds
router.get("/refunds", async (req, res) => {
  const where = scoped(req, {});
  if (req.query.state) where.state = req.query.state;
  const rows = await models.booking_refunds.findAll({
    where, order: [["id", "DESC"]], limit: 300,
    include: [{
      model: models.trip_bookings_offline,
      attributes: ["order_id", "first_name", "last_name", "phone_number", "booked_date", "pickup_address", "drop_address"],
    }],
  });
  const pending = rows.filter((r) => r.state === "pending_approval");
  return ok(res, {
    refunds: rows,
    pending_count: pending.length,
    pending_amount: pending.reduce((s, r) => s + (r.amount || 0), 0),
    can_approve_refund: await isMasterAdmin(req),
  });
});

/**
 * Approve → actually send the money.
 *
 * The state flips to "processed" only after Razorpay accepts it, and the whole
 * gateway response is kept. A failure leaves the row in `approved` with the
 * error recorded, so it can be retried without a second approval: retrying a
 * failed send is not the same decision as deciding to refund.
 *
 * The UTR is usually absent here (the bank has not moved the money yet). That
 * is expected: /refresh fills it in later.
 */
router.post("/refunds/:id/approve", async (req, res) => {
  if (!(await isMasterAdmin(req))) return fail(res, 403, "Only a master admin can approve a refund");
  const refund = await models.booking_refunds.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!refund) return fail(res, 404, "Refund not found");
  if (["processed", "settled"].includes(refund.state)) return fail(res, 400, "This refund has already been sent");
  if (refund.state === "rejected") return fail(res, 400, "This refund was rejected: it cannot be approved");

  const adminName = req.admin.name || req.admin.email;
  const booking = await models.trip_bookings_offline.findByPk(refund.trip_bookings_offline_id, {
    include: [{ model: models.trip_bookings_offline_payment_settlement }],
  });
  const refs = paymentRefsOf(booking?.trip_bookings_offline_payment_settlements);
  const paymentId = refund.razorpay_payment_id || refs[refs.length - 1]?.razorpay_payment_id || null;

  await refund.update({
    state: "approved", approved_by: adminName, approved_at: refund.approved_at || new Date(),
    razorpay_payment_id: paymentId, updated_at: new Date(),
  });

  // Money that never came through a gateway (cash, UPI to a person, a bank
  // transfer) cannot be sent back through one. Say so plainly and let the desk
  // record it by hand rather than pretending an online refund happened.
  if (!paymentId) {
    return ok(res, {
      refund,
      message: "No online payment is attached to this booking: refund it by your usual offline route, then mark it settled.",
      manual_required: true,
    });
  }
  // refunds go back through the company's own Razorpay account
  const creds = await paymentSettings.credsFor(req.tenantId);
  if (!creds) {
    return ok(res, {
      refund,
      message: "Online payments are not set up for this company: approved, but nothing was sent.",
      manual_required: true,
    });
  }

  try {
    const out = await rzp.refundPayment({
      paymentId,
      amount: Math.round(refund.amount * 100),
      speed: req.body?.speed === "instant" ? "optimum" : "normal",
      receipt: `RFND-${refund.id}`,
      notes: { booking: booking?.order_id || "", refund_id: String(refund.id), reason: refund.cancel_reason || "" },
    }, creds);
    await refund.update({
      state: out.status === "processed" ? "processed" : "processed",
      gateway: "razorpay",
      razorpay_refund_id: out.id,
      gateway_status: out.status || null,
      speed: out.speed_processed || out.speed_requested || null,
      utr: rzp.utrOf(out),
      refunded_at: new Date(),
      settled_at: out.status === "processed" ? new Date() : null,
      gateway_response: JSON.stringify(out).slice(0, 60000),
      error_message: null,
      updated_at: new Date(),
    });
    await logHistory(
      refund.trip_bookings_offline_id,
      `Refund ₹${refund.amount.toFixed(2)} sent to Razorpay by ${adminName} | refund id: ${out.id} | status: ${out.status}${refund.utr ? ` | UTR ${refund.utr}` : ""}`,
      adminName, req.tenantId
    );
    return ok(res, { refund, gateway: out, message: "Refund sent to Razorpay" });
  } catch (err) {
    await refund.update({ error_message: err.message, gateway_status: "failed", updated_at: new Date() });
    await logHistory(
      refund.trip_bookings_offline_id,
      `Refund ₹${refund.amount.toFixed(2)} FAILED at Razorpay for ${adminName} | ${err.message}`,
      adminName, req.tenantId
    );
    return fail(res, err.statusCode || 502, `Razorpay refused the refund: ${err.message}`);
  }
});

router.post("/refunds/:id/reject", async (req, res) => {
  if (!(await isMasterAdmin(req))) return fail(res, 403, "Only a master admin can reject a refund");
  const why = String(req.body?.reason || "").trim();
  if (why.length < 4) return fail(res, 400, "Say why the refund is being refused");
  const refund = await models.booking_refunds.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!refund) return fail(res, 404, "Refund not found");
  if (["processed", "settled"].includes(refund.state)) return fail(res, 400, "The money has already gone out");
  const adminName = req.admin.name || req.admin.email;
  await refund.update({
    state: "rejected", rejected_reason: why, approved_by: adminName, approved_at: new Date(), updated_at: new Date(),
  });
  await logHistory(refund.trip_bookings_offline_id, `Refund of ₹${refund.amount.toFixed(2)} refused by ${adminName} | ${why}`, adminName, req.tenantId);
  return ok(res, { refund, message: "Refund refused" });
});

/** Re-read the refund at Razorpay: this is what finally produces the UTR. */
router.post("/refunds/:id/refresh", async (req, res) => {
  const refund = await models.booking_refunds.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!refund) return fail(res, 404, "Refund not found");
  if (!refund.razorpay_refund_id || !refund.razorpay_payment_id) {
    return fail(res, 400, "This refund was never sent to Razorpay: there is nothing to refresh");
  }
  const creds = await paymentSettings.credsFor(req.tenantId);
  if (!creds) return fail(res, 400, "Online payments are not set up for this company");
  // Captured before the update so a repeated /refresh does not re-announce a
  // refund the customer was already told about.
  const wasSettled = !!refund.utr;
  try {
    const out = await rzp.getRefund(refund.razorpay_payment_id, refund.razorpay_refund_id, creds);
    const utr = rzp.utrOf(out);
    await refund.update({
      gateway_status: out.status || refund.gateway_status,
      utr: utr || refund.utr,
      state: out.status === "processed" ? "settled" : refund.state,
      settled_at: out.status === "processed" ? (refund.settled_at || new Date()) : refund.settled_at,
      speed: out.speed_processed || refund.speed,
      gateway_response: JSON.stringify(out).slice(0, 60000),
      updated_at: new Date(),
    });
    // The UTR is the whole point of this message: it is what a customer quotes
    // to their bank. Sending it the moment it exists, and only then, is why
    // this is emitted from /refresh and not from /approve.
    if (utr && !wasSettled) {
      const booking = await models.trip_bookings_offline.findByPk(refund.trip_bookings_offline_id);
      if (booking) {
        await notify.emit(req, "fleet.refund_processed", {
          entity: { type: "booking", id: booking.id },
          direct: { customer: customerOf(booking) },
          vars: {
            customer_name: fullName(booking), booking_id: bookingRef(booking),
            refund_amount: inr(refund.amount), utr,
            refunded_on: new Date().toISOString().slice(0, 10),
            payment_method: refund.gateway === "razorpay" ? "original payment method" : (refund.gateway || "original payment method"),
          },
        });
        await riderNotify.journey("rider.refund_processed", booking, {
          refund_amount: inr(refund.amount), utr,
          refunded_on: new Date().toISOString().slice(0, 10),
        });
      }
    }
    return ok(res, { refund, gateway: out });
  } catch (err) {
    return fail(res, err.statusCode || 502, err.message);
  }
});

/**
 * Offline settlement: cash back over the counter, a bank transfer, a UPI push.
 * Recorded with whatever reference the operator has, so the customer's "where is
 * my money" call has an answer even when no gateway was involved.
 */
router.post("/refunds/:id/mark_settled", async (req, res) => {
  if (!(await isMasterAdmin(req))) return fail(res, 403, "Only a master admin can settle a refund");
  const refund = await models.booking_refunds.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!refund) return fail(res, 404, "Refund not found");
  const ref = String(req.body?.utr || "").trim();
  if (!ref) return fail(res, 400, "Enter the UTR / reference the money went out with");
  // QA-2026-11 T59/T60: only an APPROVED refund can be settled, and only once.
  // A pending one has to be approved first; a settled one keeps its UTR.
  if (refund.state === "settled") return fail(res, 400, `This refund is already settled (UTR ${refund.utr || "recorded"})`);
  if (refund.state !== "approved") return fail(res, 400, `Only an approved refund can be marked settled. This one is ${String(refund.state).replace(/_/g, " ")}.`);
  const adminName = req.admin.name || req.admin.email;
  const [moved] = await models.booking_refunds.update({
    state: "settled", gateway: refund.gateway || "manual", gateway_status: "processed",
    utr: ref.slice(0, 64), refunded_at: refund.refunded_at || new Date(), settled_at: new Date(), updated_at: new Date(),
  }, { where: { id: refund.id, state: "approved" } });
  if (!moved) return fail(res, 409, "This refund was changed by someone else just now. Reload it and try again.");
  await refund.reload();
  await logHistory(refund.trip_bookings_offline_id, `Refund ₹${refund.amount.toFixed(2)} settled offline by ${adminName} | UTR ${ref}`, adminName, req.tenantId);
  return ok(res, { refund, message: "Refund marked settled" });
});

/**
 * The payment as the gateway sees it: method, bank, card tail, RRN.
 *
 * Fetched on demand rather than cached, because the interesting fields (RRN,
 * amount_refunded) change after we stored our copy. Refuses politely when the
 * booking was never paid online.
 */
router.get("/bookings/:id/payment_reference", async (req, res) => {
  const booking = await models.trip_bookings_offline.findOne({
    where: scoped(req, { id: req.params.id }),
    include: [{ model: models.trip_bookings_offline_payment_settlement }],
  });
  if (!booking) return fail(res, 404, "Booking not found");
  const refs = paymentRefsOf(booking.trip_bookings_offline_payment_settlements);
  const paymentId = req.query.payment_id || refs[refs.length - 1]?.razorpay_payment_id;
  if (!paymentId) return ok(res, { online: false, message: "No online payment is attached to this booking." });
  const creds = await paymentSettings.credsFor(req.tenantId);
  if (!creds) return ok(res, { online: true, live: false, payment_id: paymentId, message: "Online payments are not set up for this company." });
  try {
    const p = await rzp.getPayment(paymentId, creds);
    return ok(res, {
      online: true, live: true,
      payment: {
        id: p.id, status: p.status, method: p.method,
        amount: (Number(p.amount) || 0) / 100,
        amount_refunded: (Number(p.amount_refunded) || 0) / 100,
        captured: !!p.captured,
        bank: p.bank || null, wallet: p.wallet || null, vpa: p.vpa || null,
        card_last4: p.card?.last4 || null, card_network: p.card?.network || null,
        utr: rzp.utrOf(p),
        created_at: p.created_at ? new Date(p.created_at * 1000).toISOString() : null,
      },
    });
  } catch (err) {
    return fail(res, err.statusCode || 502, err.message);
  }
});

// ---------------------------------------------------------------- policy slabs
router.get("/cancellation_policies", async (req, res) => {
  if (!requireTenant(req, res)) return;
  await cancellation.ensureSlabs(req.tenantId);
  const rows = await models.cancellation_policies.findAll({
    where: scoped(req, {}), order: [["position", "ASC"], ["id", "ASC"]],
  });
  return ok(res, { policies: rows, editable: await isMasterAdmin(req) });
});

router.patch("/cancellation_policies/:id", async (req, res) => {
  if (!(await isMasterAdmin(req))) return fail(res, 403, "Only a master admin can change the cancellation policy");
  const row = await models.cancellation_policies.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Policy not found");
  const data = { updated_at: new Date() };
  for (const f of ["label", "from_hours", "to_hours", "refund_pct", "deduct_flat", "note", "position", "status"]) {
    if (req.body?.[f] !== undefined) data[f] = req.body[f];
  }
  if (data.refund_pct !== undefined && (data.refund_pct < 0 || data.refund_pct > 100)) {
    return fail(res, 400, "refund_pct must be between 0 and 100");
  }
  await row.update(data);
  await models.billing_audit?.create?.({
    tenant_id: req.tenantId, actor: req.admin.name || req.admin.email,
    action: "cancellation_policy.update", detail: `#${row.id} ${row.label} → ${row.refund_pct}%`,
  }).catch(() => {});
  return ok(res, { policy: row });
});

// live: assigned_driver, one endpoint drives the whole lifecycle.
// status: 1 un-assign | 2 assign | 3 complete | 4 cancel. Exact live messages.
/**
 * Change a booking the customer has asked to change: travel date and time,
 * return, addresses, the traveller's name and contact. Not the fare: a new
 * fare is a new quote and a new payment, which is a different conversation.
 * Only while the booking is live (needs driver / allotted); every change is
 * written to the booking's history, and if a driver or cab is already allotted
 * the answer says whether they are now busy elsewhere on the new dates.
 */
const BOOKING_EDITABLE = {
  booked_date: "travel date", booked_time: "pickup time", return_date: "return date", return_time: "return time",
  pickup_address: "pickup", drop_address: "drop", pickup_city: "pickup city", drop_city: "drop city",
  first_name: "first name", last_name: "last name", phone_number: "mobile", email: "email",
};
// QA-2026-11: YYYY-MM-DD that is also a real calendar day (2026-02-30 is not)
function validYmd(v) {
  const t = String(v || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
  const d = new Date(`${t}T00:00:00Z`);
  return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === t;
}
router.patch("/bookings/:id", async (req, res) => {
  const b = { ...(req.body || {}) };
  const booking = await models.trip_bookings_offline.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!booking) return fail(res, 404, "Booking not found");
  if (![1, 2].includes(Number(booking.status))) return fail(res, 400, "Only a booking that is still open (needs a driver or allotted) can be changed");
  if (b.phone_number !== undefined) { const perr = applyPhones(b, "phone_number"); if (perr) return fail(res, 400, perr); }
  for (const k of ["booked_date", "return_date"]) {
    // QA-2026-11 T62: a real calendar date, not just the YYYY-MM-DD shape
    const dv = String(b[k] ?? "");
    if (b[k] != null && b[k] !== "" && !validYmd(dv)) {
      return fail(res, 400, `The ${BOOKING_EDITABLE[k]} must be a date (YYYY-MM-DD)`);
    }
  }
  for (const k of ["booked_time", "return_time"]) {
    // QA-2026-11 T62: 25:99 matched the old pattern and failed in the database
    if (b[k] != null && b[k] !== "" && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(String(b[k]))) return fail(res, 400, `The ${BOOKING_EDITABLE[k]} must be a time between 00:00 and 23:59 (HH:MM)`);
  }
  const next = {};
  const changes = [];
  const show = (v) => (v == null || v === "" ? "blank" : String(v).slice(0, 80));
  for (const [k, label] of Object.entries(BOOKING_EDITABLE)) {
    if (b[k] === undefined) continue;
    const v = b[k] === "" ? null : String(b[k]).trim();
    const was = booking[k] == null ? null : String(booking[k]).slice(0, k.endsWith("_time") ? 5 : undefined);
    const now = v == null ? null : (k.endsWith("_time") ? v.slice(0, 5) : v);
    if (was === now) continue;
    next[k] = v;
    changes.push(`${label} ${show(was)} to ${show(now)}`);
  }
  const travel = next.booked_date || String(booking.booked_date || "").slice(0, 10);
  const back = next.return_date !== undefined ? next.return_date : (booking.return_date ? String(booking.return_date).slice(0, 10) : null);
  if (back && travel && back < travel) return fail(res, 400, "The return date cannot be before the travel date");
  if (!changes.length) return ok(res, { booking, changed: [], clashes: [] });
  await booking.update({ ...next, updated_at: new Date() });
  const adminName = req.admin.name || req.admin.email;
  await logHistory(booking.id, `Booking changed by ${adminName}: ${changes.join("; ")}`, adminName, req.tenantId);
  // a moved date can land the allotted driver / cab on top of another trip
  let clashes = [];
  if ((next.booked_date || next.return_date !== undefined) && (booking.assign_driver_id || booking.assign_vehicle_id)) {
    const D = require("../services/dispatch");
    const busy = await D.commitments(req.tenantId, {
      driverIds: booking.assign_driver_id ? [booking.assign_driver_id] : [],
      vehicleIds: booking.assign_vehicle_id ? [booking.assign_vehicle_id] : [],
      from: travel, to: back && back > travel ? back : travel, exclude: { kind: "booking", id: booking.id },
    });
    clashes = [...(busy.drivers.get(booking.assign_driver_id) || []).map((c) => ({ who: "driver", ...c })),
      ...(busy.vehicles.get(booking.assign_vehicle_id) || []).map((c) => ({ who: "cab", ...c }))];
  }
  return ok(res, { booking, changed: changes, clashes });
});

router.post("/bookings/:id/assigned_driver", async (req, res) => {
  const b = req.body || {};
  const status = Number(b.status);
  if (![1, 2, 3, 4].includes(status)) return fail(res, 400, "Invalid status");
  // Cancelling has to decide a refund, so it cannot be a status flip here. Sending
  // it down this path would leave cancelled bookings with no refund record and no
  // way to tell later who was still owed money.
  if (status === 4) return fail(res, 400, "Use POST /bookings/:id/cancel to cancel: it records the refund decision");
  const adminName = req.admin.name || req.admin.email;

  const booking = await models.trip_bookings_offline.findOne({
    where: scoped(req, { id: req.params.id }),
    include: [{ model: models.drivers }, { model: models.fleet_vehicles }],
  });
  if (!booking) return fail(res, 404, "Booking not found");
  // QA-2026-11 P1-2 (T36, T54): a cancelled booking is closed and a completed
  // trip is final; neither can be assigned, un-assigned or completed again.
  if (Number(booking.status) === 4) return fail(res, 400, "This booking is cancelled: it cannot be assigned, un-assigned or completed. Make a new booking instead.");
  if (Number(booking.status) === 3) return fail(res, 400, "This trip is already completed: its driver and status can no longer be changed.");
  // QA-2026-11 T43: money figures are positive (an advance can be zero).
  const numIn = (v) => (v === undefined || v === null || v === "" ? undefined : Number(v));
  for (const [k, label] of [["driver_amount", "driver amount"], ["grand_total", "grand total"]]) {
    const v = numIn(b[k]);
    if (v !== undefined && !(Number.isFinite(v) && v > 0)) return fail(res, 400, `The ${label} must be more than zero`);
  }
  {
    const adv = numIn(b.driver_advance);
    if (adv !== undefined && !(Number.isFinite(adv) && adv >= 0)) return fail(res, 400, "The advance paid to the driver cannot be negative");
    const cap = numIn(b.driver_amount) ?? (booking.driver_amount == null ? undefined : Number(booking.driver_amount));
    if (adv !== undefined && cap !== undefined && adv > cap + 0.005) return fail(res, 400, "The advance paid to the driver cannot be more than the driver amount");
  }
  // Captured before the update: a fare appearing on a booking that had none is
  // the "your fare is confirmed" moment for the rider journey below.
  const hadFare = Number(booking.grand_total) > 0;

  // A driver the dispatcher just met on the phone is added to the master here
  // rather than in a separate screen: same shape as the corporate assign flow.
  let driver = b.driver_id ? await models.drivers.findOne({ where: scoped(req, { id: b.driver_id }) }) : null;
  if (b.driver_id && !driver) return fail(res, 404, "Driver not found");
  if (!driver && b.new_driver?.name && b.new_driver?.phone_number) {
    const nd = b.new_driver;
    // Reuse rather than duplicate: the same person phoning from the same number
    // is the same driver, and a second row would split their trip history.
    driver = await models.drivers.findOne({ where: scoped(req, { phone_number: String(nd.phone_number).trim() }) });
    if (!driver) {
      driver = await models.drivers.create({
        tenant_id: req.tenantId,
        name: String(nd.name).trim(),
        phone_number: String(nd.phone_number).trim(),
        licence_number: nd.licence_number || null,
        home_city: nd.home_city || null,
        home_state: nd.home_state || null,
        availability: "available",
        status: 1,
      });
    }
  }

  const vehicle = b.vehicle_id ? await models.fleet_vehicles.findOne({ where: scoped(req, { id: b.vehicle_id }) }) : null;
  if (b.vehicle_id && !vehicle) return fail(res, 404, "Vehicle not found");

  // QA-2026-11 T44: a trip is completed by somebody.
  if (status === 3 && !(driver || booking.assign_driver_id)) {
    return fail(res, 400, "Assign a driver before marking the trip completed");
  }

  // QA-2026-11 T67: lapsed papers do not block a dispatch (the desk may know the
  // renewal is done), but the response says so and the history records it.
  const warnings = [];
  if (status === 2) {
    const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
    const cab = vehicle || booking.fleet_vehicle;
    const lapsed = (d) => d && String(d).slice(0, 10) < today;
    if (cab) {
      for (const [k, label] of [["insurance_expiry", "Insurance"], ["rc_expiry", "RC"], ["puc_expiry", "PUC"], ["permit_expiry", "Permit"], ["fitness_expiry", "Fitness certificate"]]) {
        if (lapsed(cab[k])) warnings.push(`${label} of cab ${cab.registration_number} expired on ${String(cab[k]).slice(0, 10)}`);
      }
    }
    const drv = driver || booking.driver;
    if (drv && lapsed(drv.dl_expiry)) warnings.push(`Driving licence of ${drv.name} expired on ${String(drv.dl_expiry).slice(0, 10)}`);
  }

  let raced = false;
  await sequelize.transaction(async (t) => {
    // QA-2026-11: re-read the booking under a row lock so a cancel or a second
    // assign arriving at the same moment cannot interleave with this one.
    const live = await models.trip_bookings_offline.findOne({ where: { id: booking.id }, transaction: t, lock: t.LOCK.UPDATE });
    if (!live || [3, 4].includes(Number(live.status))) { raced = true; return; }
    // availability bookkeeping (local improvement; live tracks none)
    if (status === 2) {
      // QA-2026-11 T40: a RE-assign frees the driver and cab it replaces, in the
      // same transaction, before the new pair goes on trip.
      if (driver && booking.driver && booking.driver.id !== driver.id) {
        await booking.driver.update({ availability: "available" }, { transaction: t });
      }
      if (vehicle && booking.fleet_vehicle && booking.fleet_vehicle.id !== vehicle.id) {
        await booking.fleet_vehicle.update({ availability: "available" }, { transaction: t });
      }
      if (driver) await driver.update({ availability: "on_trip" }, { transaction: t });
      if (vehicle) await vehicle.update({ availability: "on_trip" }, { transaction: t });
    }
    if ([1, 3, 4].includes(status)) {
      if (booking.driver) await booking.driver.update({ availability: "available" }, { transaction: t });
      if (booking.fleet_vehicle) await booking.fleet_vehicle.update({ availability: "available" }, { transaction: t });
    }
    await booking.update(
      {
        status,
        reason: b.reason ?? booking.reason,
        assign_driver_id: status === 1 ? null : driver?.id ?? booking.assign_driver_id,
        assign_vehicle_id: status === 1 ? null : vehicle?.id ?? booking.assign_vehicle_id,
        assigned_mobile_number: b.mobile_number ?? booking.assigned_mobile_number,
        driver_amount: numIn(b.driver_amount) ?? booking.driver_amount,
        driver_advance: numIn(b.driver_advance) ?? booking.driver_advance,
        driver_terms: b.driver_terms ?? booking.driver_terms,
        driver_notes: b.driver_notes ?? booking.driver_notes,
        profit: b.profit ?? booking.profit,
        grand_total: numIn(b.grand_total) ?? booking.grand_total,
        assigned_at: status === 2 ? new Date() : booking.assigned_at,
        assigned_by: status === 2 ? adminName : booking.assigned_by,
        updated_at: new Date(),
      },
      { transaction: t }
    );
  });
  if (raced) return fail(res, 409, "This booking was cancelled or completed by someone else just now. Reload it.");

  const message =
    status === 1 ? "Driver has been un-assigned!"
    : status === 2 ? "Driver has been assigned!"
    : "Trip has been Completed!";

  await logHistory(
    booking.id,
    `${message} by ${adminName} | driver: ${driver?.name || "-"} | vehicle: ${vehicle?.registration_number || "-"} | mobile: ${b.mobile_number || "-"} | driver amount: ${b.driver_amount ?? "-"} | advance: ${b.driver_advance ?? "-"} | terms: ${b.driver_terms || "-"} | profit: ${b.profit ?? "-"} | reason: ${b.reason || "-"}${warnings.length ? ` | WARNING: ${warnings.join("; ")}` : ""}`,
    adminName,
    req.tenantId
  );

  const fresh = await models.trip_bookings_offline.findByPk(booking.id, {
    include: [{ model: models.drivers }, { model: models.fleet_vehicles }],
  });

  // Tell the customer and the driver. Emitted after the transaction commits so a
  // rolled-back assignment can never produce a message about a driver who is not
  // actually coming.
  if (status === 2 && driver) {
    await notify.emit(req, "fleet.driver_assigned", {
      entity: { type: "booking", id: booking.id },
      hints: { driver_id: driver.id },
      direct: { customer: customerOf(fresh) },
      vars: {
        // Fallbacks keep every value non-empty: a WhatsApp template send is
        // rejected by Meta if any {{n}} resolves to a blank string.
        customer_name: fullName(fresh) || "Customer", booking_id: bookingRef(fresh),
        driver_name: driver.name || "Your driver", driver_phone: driver.phone_number || "",
        vehicle_number: vehicle?.registration_number || "To be shared",
        vehicle_model: vehicle?.brand_model || driver.vehicle_label || "Cab",
        pickup_time: (fresh.booked_time || "").slice(0, 5) || "As scheduled",
        pickup_address: fresh.pickup_address || fresh.pickup_city || "As booked",
        drop_address: fresh.drop_address || fresh.drop_city || "As booked",
        travel_date: fresh.booked_date || "As booked",
        // For the ZeniaChat booking-confirmation template's "Payment Status" slot.
        payment_status: (Number(fresh.grand_total || 0) - Number(fresh.payment_amount || 0) > 0)
          ? "Advance received: balance to driver" : "Paid",
        // Extra slots the DRIVER template ("Website Trip Update", from the partner
        // number) needs: trip type, the customer's number to call, and the fare.
        trip_type: `${fresh.trip_type || "Trip"}${Number(fresh.is_round_trip) ? " · Round trip" : ""}`,
        customer_mobile: fresh.phone_number || "-",
        driver_action: "New trip allotted: please confirm",
        grand_total: inr(fresh.grand_total),
      },
    });
  }
  if (status === 3) {
    await notify.emit(req, "fleet.trip_completed", {
      entity: { type: "booking", id: booking.id },
      direct: { customer: customerOf(fresh) },
      vars: {
        customer_name: fullName(fresh) || "Customer", booking_id: bookingRef(fresh),
        distance_km: "", grand_total: inr(fresh.grand_total),
        balance_due: inr((fresh.grand_total || 0) - (fresh.payment_amount || 0)),
        feedback_link: "",
      },
    });
  }

  // Rider journey (RP3): the same moments, in portal-aware email, but only
  // when the booking belongs to a rider account. Guests got the fleet.* copy.
  if (!hadFare && Number(fresh.grand_total) > 0) {
    await riderNotify.journey("rider.booking_confirmed", fresh, {
      trip_type: `${fresh.trip_type || "Trip"}${Number(fresh.is_round_trip) ? " · Round trip" : ""}`,
      travel_date: fresh.booked_date, pickup_time: (fresh.booked_time || "").slice(0, 5) || "as agreed",
      pickup_address: fresh.pickup_address, drop_address: fresh.drop_address || "-",
      grand_total: inr(fresh.grand_total), gst_amount: inr(fresh.GSTCalculate || 0),
      amount_paid: inr(fresh.payment_amount || 0),
      balance_due: inr(Math.max(0, (fresh.grand_total || 0) - (fresh.payment_amount || 0))),
    });
  }
  if (status === 2 && driver) {
    await riderNotify.journey("rider.driver_assigned", fresh, {
      driver_name: driver.name, driver_phone: driver.phone_number,
      vehicle_number: vehicle?.registration_number || "to be shared",
      vehicle_model: vehicle?.brand_model || driver.vehicle_label || "Cab",
      travel_date: fresh.booked_date, pickup_time: (fresh.booked_time || "").slice(0, 5) || "as agreed",
      pickup_address: fresh.pickup_address,
    });
  }
  if (status === 3) {
    await riderNotify.journey("rider.trip_completed", fresh, {
      travel_date: fresh.booked_date,
      grand_total: inr(fresh.grand_total), amount_paid: inr(fresh.payment_amount || 0),
      balance_due: inr(Math.max(0, (fresh.grand_total || 0) - (fresh.payment_amount || 0))),
    });
  }
  return ok(res, { message, booking: fresh, warnings });
});

// live: payment_settlement, insert row AND increment booking.payment_amount.
// Now captures HOW the money arrived and its reference: a Razorpay id (verified
// against the gateway to pull the UTR), a UPI id with the payer's name/number, a
// cash hand-over with a name, or a bank/cheque UTR. The proof is stored on the
// settlement row so "which payment was that?" is answerable months later.
router.post("/bookings/:id/payment_settlement", async (req, res) => {
  const b = req.body || {};
  // `method` is the new field; `payment_mode` kept for the old two-field callers.
  const method = String(b.method || b.payment_mode || "").toLowerCase();
  const value = parseFloat(b.amount);
  if (!method || !Number.isFinite(value) || value <= 0) {
    return fail(res, 400, "A payment method and a positive amount are required");
  }
  if (!payref.METHODS[method]) return fail(res, 400, `Unknown method: one of ${Object.keys(payref.METHODS).join(", ")}`);

  let booking = await models.trip_bookings_offline.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!booking) return fail(res, 404, "Booking not found");
  // QA-2026-11 P1-2 (T37): money on a cancelled trip is a refund question.
  if (Number(booking.status) === 4) return fail(res, 400, "This booking is cancelled: record a refund, not a payment.");
  const adminName = req.admin.name || req.admin.email;
  // QA-2026-11 T48: received money is capped at the fare (+ ₹0.50 rounding). A
  // tip or an extra charged on the day needs a master admin and allow_overpay.
  const overpay = b.allow_overpay === true || b.allow_overpay === 1 || b.allow_overpay === "1";
  if (overpay && !(await isMasterAdmin(req))) return fail(res, 403, "Only a master admin can record more than the trip's total");
  const grand = Number(booking.grand_total) || 0;
  if (!overpay && !(grand > 0)) return fail(res, 400, "Set the trip's total fare before recording a payment");
  if (!overpay && (Number(booking.payment_amount) || 0) + value > grand + 0.5) {
    const left = Math.max(0, grand - (Number(booking.payment_amount) || 0));
    return fail(res, 400, `That is more than the ₹${left.toFixed(2)} still due on this trip`);
  }

  // Razorpay ids are verified against the gateway so the UTR and method come from
  // the source, not from what someone typed. A verification failure does not
  // block the record: a payment the desk watched happen must still be bookable.
  let ref = payref.build(b, adminName);
  ref = await payref.enrich(ref);

  // QA-2026-11 P0-1 / T50: one atomic conditional UPDATE decides the payment
  // (cap and status checked by the database, not read-then-written), then the
  // ledger row. Booking row first, ledger row second: the old order (insert,
  // then update) deadlocked on a double click. A deadlock is retried.
  let prev = 0;
  const applied = await withDeadlockRetry(() => sequelize.transaction(async (t) => {
    const [r] = await sequelize.query(
      `UPDATE trip_bookings_offline SET payment_amount = COALESCE(payment_amount, 0) + :v, payment_status = 'PAID', updated_at = NOW()
        WHERE id = :id AND status <> 4 AND (:over = 1 OR COALESCE(payment_amount, 0) + :v <= COALESCE(grand_total, 0) + 0.5)`,
      { replacements: { v: value, id: booking.id, over: overpay ? 1 : 0 }, transaction: t }
    );
    if (!r || !r.affectedRows) return false;
    const now = await models.trip_bookings_offline.findOne({ where: { id: booking.id }, attributes: ["payment_amount"], transaction: t });
    prev = Math.round(((Number(now.payment_amount) || 0) - value) * 100) / 100;
    await models.trip_bookings_offline_payment_settlement.create(
      {
        tenant_id: req.tenantId ?? booking.tenant_id, trip_bookings_offline_id: booking.id,
        payment_mode: ref.method_label || method, amount: value,
        paymemt_response: JSON.stringify(overpay ? { ...ref, allow_overpay: true } : ref),
      },
      { transaction: t }
    );
    return true;
  }));
  if (!applied) return fail(res, 400, "That is more than is still due on this trip (another payment was recorded just now). Reload and check the balance.");
  booking = await models.trip_bookings_offline.findByPk(booking.id);
  const summary = payref.summarise(ref);
  await logHistory(
    booking.id,
    `Payment settlement by ${adminName} | previous: ${prev} | received: ${value} (${ref.method_label}${summary ? ` · ${summary}` : ""}) | now: ${prev + value}${overpay ? " | above the fare, allowed by a master admin" : ""}`,
    adminName,
    req.tenantId
  );
  await notify.emit(req, "fleet.payment_received", {
    entity: { type: "booking", id: booking.id },
    direct: { customer: customerOf(booking) },
    vars: {
      customer_name: fullName(booking), booking_id: bookingRef(booking),
      amount: inr(value), payment_mode: ref.method_label, reference: summary || "",
      balance_due: inr((booking.grand_total || 0) - (prev + value)),
      received_on: new Date().toISOString().slice(0, 10),
    },
  });
  await riderNotify.journey("rider.payment_received", booking, {
    amount: inr(value), payment_mode: ref.method_label, reference: summary || "recorded at the desk",
    balance_due: inr(Math.max(0, (booking.grand_total || 0) - (prev + value))),
  });
  return ok(res, { booking, reference: ref });
});

/**
 * Record a payment TO the driver: the other half of the ledger.
 *
 * Same shape as the customer settlement: an amount, the method, and the proof
 * (a bank UTR, a UPI id, a cash hand-over with a name, or a RazorpayX payout).
 * driver_paid accumulates, so a partial "advance now, balance on completion"
 * flow is two entries against the same trip, and the payout box always shows
 * what is still owed.
 */
router.post("/bookings/:id/pay_driver", async (req, res) => {
  const b = req.body || {};
  const method = String(b.method || b.payment_mode || "").toLowerCase();
  const value = parseFloat(b.amount);
  if (!method || !Number.isFinite(value) || value <= 0) {
    return fail(res, 400, "A payout method and a positive amount are required");
  }
  if (!payref.METHODS[method]) return fail(res, 400, `Unknown method: one of ${Object.keys(payref.METHODS).join(", ")}`);

  let booking = await models.trip_bookings_offline.findOne({
    where: scoped(req, { id: req.params.id }),
    include: [{ model: models.drivers }], // QA-2026-11: the payout message names the driver
  });
  if (!booking) return fail(res, 404, "Booking not found");
  // QA-2026-11 P1-2 (T38): no payouts against a cancelled trip.
  if (Number(booking.status) === 4) return fail(res, 400, "This booking is cancelled: no driver payment can be recorded against it.");
  if (!booking.assign_driver_id) return fail(res, 400, "No driver is assigned to this booking");
  const adminName = req.admin.name || req.admin.email;

  // QA-2026-11 T53: ₹0.01 tolerance, not ₹0.50.
  const owed = (Number(booking.driver_amount) || 0) - (Number(booking.driver_paid) || 0);
  if (value > owed + 0.005) {
    return fail(res, 400, `That is more than the ₹${Math.max(0, owed).toFixed(2)} still owed to the driver`);
  }

  let ref = payref.build(b, adminName);
  ref = await payref.enrich(ref);

  // QA-2026-11 P0-1 (T52): the payout is decided by the database. The row is
  // locked, re-checked, then moved by an UPDATE whose WHERE carries the cap, so
  // three parallel clicks pay once and the other two get a clean 400.
  let paid = 0;
  const applied = await withDeadlockRetry(() => sequelize.transaction(async (t) => {
    const live = await models.trip_bookings_offline.findOne({ where: { id: booking.id }, transaction: t, lock: t.LOCK.UPDATE });
    if (!live || Number(live.status) === 4 || !live.assign_driver_id) return false;
    // Every payout is appended to a list in driver_payout_response, so the history
    // survives even though the flat columns only ever show the latest.
    let history = [];
    try { const p = JSON.parse(live.driver_payout_response || "[]"); history = Array.isArray(p) ? p : (p ? [p] : []); } catch { history = []; }
    history.push({ ...ref, amount: value });
    const [r] = await sequelize.query(
      `UPDATE trip_bookings_offline
          SET driver_paid = COALESCE(driver_paid, 0) + :v, driver_payout_mode = :mode, driver_payout_ref = :ref,
              driver_payout_at = NOW(), driver_payout_by = :by, driver_payout_response = :hist, updated_at = NOW()
        WHERE id = :id AND status <> 4 AND assign_driver_id IS NOT NULL
          AND COALESCE(driver_paid, 0) + :v <= COALESCE(driver_amount, 0) + 0.005`,
      {
        replacements: {
          v: value, id: booking.id, by: String(adminName || "").slice(0, 120),
          mode: String(ref.method_label || method).slice(0, 20), // short label, fits STRING(20)
          ref: (payref.summarise(ref) || "").slice(0, 120), hist: JSON.stringify(history),
        },
        transaction: t,
      }
    );
    if (!r || !r.affectedRows) return false;
    paid = Math.round(((Number(live.driver_paid) || 0) + value) * 100) / 100;
    return true;
  }));
  if (!applied) {
    const nowRow = await models.trip_bookings_offline.findByPk(booking.id, { attributes: ["driver_amount", "driver_paid"] });
    const left = Math.max(0, (Number(nowRow?.driver_amount) || 0) - (Number(nowRow?.driver_paid) || 0));
    return fail(res, 400, `That is more than the ₹${left.toFixed(2)} still owed to the driver`);
  }
  booking = await models.trip_bookings_offline.findOne({ where: { id: booking.id }, include: [{ model: models.drivers }] });

  await logHistory(
    booking.id,
    `Driver payout by ${adminName} | ₹${value} (${ref.method_label}${payref.summarise(ref) ? ` · ${payref.summarise(ref)}` : ""}) | paid so far ₹${paid} of ₹${booking.driver_amount || 0}`,
    adminName, req.tenantId
  );

  // Tell the driver their money moved, with the reference they'll be asked for.
  await notify.emit(req, "fleet.driver_payout_made", {
    entity: { type: "booking", id: booking.id },
    hints: { driver_id: booking.assign_driver_id },
    vars: {
      driver_name: booking.driver?.name || "",
      amount: inr(value), utr: ref.utr || ref.reference || "",
      paid_on: new Date().toISOString().slice(0, 10), trip_ref: booking.order_id || `#${booking.id}`,
    },
  });

  return ok(res, { booking, reference: ref, driver_paid: paid, driver_owed: Math.max(0, Math.round(((booking.driver_amount || 0) - paid) * 100) / 100) });
});

// ───────────────────────────────────────────────────────────── Promo Codes
// The Promo Code Builder. An operator creates named codes: a flat ₹ amount or a
// percentage capped at a rupee ceiling ("10% up to ₹200"): and shares them. The
// website's public /apply_coupon reads exactly these rows, so a code built here
// works on the live site the moment it is saved. The per-rider carousel codes
// (PULPIT<last4><hash>) live in the same table and show here too, carrying their
// issued→redeemed funnel from promo_issuance.
const PROMO_CATEGORIES = ["ALL", "OutStation", "Rental", "Local"];
const cleanCode = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 45);

router.get("/promos", async (req, res) => {
  try {
    const rows = await models.coupon_code.findAll({ where: scoped(req, {}), order: [["id", "DESC"]], limit: 500 });
    const codes = rows.map((r) => r.code);
    const iss = codes.length ? await models.promo_issuance.findAll({ where: { code: { [Op.in]: codes } } }) : [];
    const byCode = Object.fromEntries(iss.map((i) => [i.code, i]));
    const today = new Date().toISOString().slice(0, 10);
    const promos = rows.map((r) => {
      const i = byCode[r.code];
      const live = r.status === 1 && String(r.start_date) <= today && String(r.end_date) >= today;
      return {
        id: r.id, code: r.code, label: r.label, coupon_for: r.coupon_for,
        discount_type: r.discount_type, discount: r.discount, max_discount: r.max_discount,
        usage_limit: r.usage_limit, used_count: r.used_count || 0,
        start_date: r.start_date, end_date: r.end_date, status: r.status,
        auto: r.created_by_admin_id == null && !!i, // minted by the carousel, not hand-built
        live,
        issued: i ? i.send_count || 0 : null,
        redeemed: i ? i.redeemed_count || 0 : (r.used_count || 0),
        created_at: r.created_at,
      };
    });
    const summary = {
      total: promos.length,
      active: promos.filter((p) => p.live).length,
      auto: promos.filter((p) => p.auto).length,
      issued: iss.reduce((s, i) => s + (i.send_count || 0), 0),
      redeemed: iss.reduce((s, i) => s + (i.redeemed_count || 0), 0),
    };
    return ok(res, { promos, summary, categories: PROMO_CATEGORIES });
  } catch (err) { console.error("[promos GET]", err.message); return fail(res, 500, err.message); }
});

router.post("/promos", async (req, res) => {
  if (!requireTenant(req, res)) return;
  try {
    const b = req.body || {};
    const code = cleanCode(b.code);
    if (code.length < 3) return fail(res, 400, "Enter a code of at least 3 letters or numbers");
    const discount_type = b.discount_type === "percent" ? "percent" : "flat";
    const discount = Number(b.discount);
    if (!(discount > 0)) return fail(res, 400, "Enter a discount greater than 0");
    if (discount_type === "percent" && discount > 100) return fail(res, 400, "A percentage cannot be more than 100");
    const coupon_for = PROMO_CATEGORIES.includes(b.coupon_for) ? b.coupon_for : "ALL";
    const start_date = b.start_date || new Date().toISOString().slice(0, 10);
    const end_date = b.end_date;
    if (!end_date) return fail(res, 400, "Choose an expiry date");
    if (String(end_date) < String(start_date)) return fail(res, 400, "Expiry cannot be before the start date");
    const dup = await models.coupon_code.findOne({ where: scoped(req, { code }) });
    if (dup) return fail(res, 409, "A promo code with that name already exists");
    const row = await models.coupon_code.create({
      tenant_id: req.tenantId,
      code, label: b.label ? String(b.label).slice(0, 120) : null,
      coupon_for, discount_type, discount,
      max_discount: discount_type === "percent" && Number(b.max_discount) > 0 ? Number(b.max_discount) : null,
      usage_limit: Number(b.usage_limit) > 0 ? Number(b.usage_limit) : null,
      created_by_admin_id: req.admin.id,
      start_date, end_date, status: b.status === 0 ? 0 : 1,
      created_at: new Date(), updated_at: new Date(),
    });
    return ok(res, { promo: row });
  } catch (err) { console.error("[promos POST]", err.message); return fail(res, 500, err.message); }
});

router.patch("/promos/:id", async (req, res) => {
  try {
    const row = await models.coupon_code.findOne({ where: scoped(req, { id: Number(req.params.id) }) });
    if (!row) return fail(res, 404, "Promo code not found");
    const b = req.body || {};
    const data = { updated_at: new Date() };
    if (b.label !== undefined) data.label = b.label ? String(b.label).slice(0, 120) : null;
    if (b.coupon_for !== undefined && PROMO_CATEGORIES.includes(b.coupon_for)) data.coupon_for = b.coupon_for;
    if (b.discount_type !== undefined) data.discount_type = b.discount_type === "percent" ? "percent" : "flat";
    if (b.discount !== undefined && Number(b.discount) > 0) data.discount = Number(b.discount);
    if (b.max_discount !== undefined) data.max_discount = Number(b.max_discount) > 0 ? Number(b.max_discount) : null;
    if (b.usage_limit !== undefined) data.usage_limit = Number(b.usage_limit) > 0 ? Number(b.usage_limit) : null;
    if (b.start_date !== undefined) data.start_date = b.start_date;
    if (b.end_date !== undefined) data.end_date = b.end_date;
    if (b.status !== undefined) data.status = b.status ? 1 : 0;
    const dt = data.discount_type || row.discount_type;
    const dv = data.discount != null ? data.discount : row.discount;
    if (dt === "percent" && dv > 100) return fail(res, 400, "A percentage cannot be more than 100");
    await row.update(data);
    return ok(res, { promo: row });
  } catch (err) { console.error("[promos PATCH]", err.message); return fail(res, 500, err.message); }
});

// Business Inquiries (B2B) were folded into the Enquiries queue (/visitors) on
// 2026-08-25: corporate "get a quote" leads now arrive as source=corporate
// visitor rows (see /website/business_inquiry + migrate-business-inquiries-to-
// visitors.js). The dedicated routes/page were removed; nothing consumes them.

// ───────────────────────────────────── Vendor Registrations (partner onboarding)
// The vendor/fleet applications submitted at pulpitcabs.com/cab-driver-registration
// land in partner_onboarding. This is the review inbox: list, open the full
// application (fleet / rates / documents / bank), and move it New → Approved.
router.get("/vendor-registrations", async (req, res) => {
  try {
    const where = {};
    const st = req.query.status;
    if (st === "new") where.status = { [Op.in]: ["submitted", "under_review"] };
    else if (["approved", "rejected", "draft"].includes(st)) where.status = st;
    if (req.query.q) {
      where[Op.or] = [
        { legal_name: { [Op.like]: `%${req.query.q}%` } },
        { contact_name: { [Op.like]: `%${req.query.q}%` } },
        { mobile_number: { [Op.like]: `%${req.query.q}%` } },
        { email: { [Op.like]: `%${req.query.q}%` } },
        { partner_ref: { [Op.like]: `%${req.query.q}%` } },
        { city: { [Op.like]: `%${req.query.q}%` } },
      ];
    }
    // an operator only ever sees applications made to it (SEC-4)
    const rows = await models.partner_onboarding.findAll({ where: scoped(req, where), order: [["id", "DESC"]], limit: 500 });
    const all = await models.partner_onboarding.findAll({ where: scoped(req, {}), attributes: ["status"] });
    const summary = {
      total: all.length,
      new: all.filter((r) => ["submitted", "under_review"].includes(r.status)).length,
      approved: all.filter((r) => r.status === "approved").length,
      draft: all.filter((r) => r.status === "draft").length,
    };
    return ok(res, { registrations: rows, summary });
  } catch (err) { console.error("[vendor-registrations GET]", err.message); return fail(res, 500, err.message); }
});

// RC auto-fetch for the review screen: fills owner / model / fuel / statutory
// dates from the registration number (pluggable provider, services/rc-lookup).
// Registered before /:id so "rc-lookup" is not parsed as an id.
router.get("/vendor-registrations/rc-lookup", async (req, res) => {
  try {
    const { lookupRc } = require("../services/rc-lookup");
    return ok(res, { rc: await lookupRc(req.query.reg) });
  } catch (err) { return fail(res, 400, err.message); }
});

// Quick partner enquiries from pulpitcabs.com (/website/add_partner): a name,
// a phone and a city, before (or instead of) the full application. The table
// predates tenants, so only the website company sees it.
router.get("/vendor-registrations/leads", async (req, res) => {
  try {
    if (!isWebsiteTenant(req.tenantId) && req.admin?.role !== "platform_admin") return ok(res, { leads: [] });
    const rows = await models.partner_leads.findAll({ order: [["id", "DESC"]], limit: 300 });
    const appliedBy = new Set((await models.partner_onboarding.findAll({ where: scoped(req, {}), attributes: ["mobile_number"] }))
      .map((r) => String(r.mobile_number || "").slice(-10)));
    return ok(res, {
      leads: rows.map((l) => ({
        id: l.id, name: l.name, phone: l.phone_number, email: l.email, city: l.city, state: l.state,
        partner_type: l.partner_type, created_at: l.created_at,
        applied: appliedBy.has(String(l.phone_number || "").replace(/\D/g, "").slice(-10)),
      })),
    });
  } catch (err) { console.error("[vendor-registrations leads]", err.message); return fail(res, 500, err.message); }
});

// Open a document a vendor uploaded with the application.
router.get("/vendor-registrations/:id/documents/:key/file", async (req, res) => {
  try {
    const row = await models.partner_onboarding.findOne({ where: scoped(req, { id: req.params.id }) });
    if (!row) return fail(res, 404, "Application not found");
    let docs = row.documents;
    if (typeof docs === "string") { try { docs = JSON.parse(docs); } catch { docs = {}; } }
    const d = docs && docs[req.params.key];
    const key = d && d.file_key;
    if (!key || !/^PARTNER_DOCS\//.test(key)) return fail(res, 404, "This document was not uploaded (the vendor's browser kept it)");
    let buf = null;
    if (process.env.DOC_S3_BUCKET) buf = await require("../services/s3").getObject(key).catch(() => null);
    if (!buf) {
      const abs = require("./partner_onboarding").partnerFilePath(key);
      if (abs && require("fs").existsSync(abs)) buf = require("fs").readFileSync(abs);
    }
    if (!buf) return fail(res, 404, "The file is not in storage");
    const kind = require("../services/docstore").sniff(buf, d.filename || key);
    res.setHeader("Content-Type", kind ? kind.mime : "application/octet-stream");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `inline; filename="${String(d.filename || key.split("/").pop()).replace(/[^A-Za-z0-9._-]/g, "_")}"`);
    return res.end(buf);
  } catch (err) { console.error("[vendor-registrations doc file]", err.message); return fail(res, 500, err.message); }
});

router.get("/vendor-registrations/:id", async (req, res) => {
  try {
    const row = await models.partner_onboarding.findOne({ where: scoped(req, { id: Number(req.params.id) }) });
    if (!row) return fail(res, 404, "Registration not found");
    return ok(res, { registration: row });
  } catch (err) { console.error("[vendor-registrations detail]", err.message); return fail(res, 500, err.message); }
});

router.patch("/vendor-registrations/:id", async (req, res) => {
  try {
    const row = await models.partner_onboarding.findOne({ where: scoped(req, { id: Number(req.params.id) }) });
    if (!row) return fail(res, 404, "Registration not found");
    const next = req.body && req.body.status;
    if (next && !["under_review", "approved", "rejected"].includes(next)) return fail(res, 400, "invalid status");

    // Approving provisions the real master records (vendor, its vehicles, and an
    // owner-driver) from the application, not just a status label. Idempotent, so
    // re-approving never duplicates; if provisioning throws the status is NOT
    // moved to approved and the operator sees the error.
    let provisioned = null;
    if (next === "approved" && row.status !== "approved") {
      const { provisionFromOnboarding } = require("../services/onboarding-provision");
      provisioned = await provisionFromOnboarding(row, { models, tenantId: row.tenant_id });
    }

    const data = { updated_at: new Date() };
    if (next) data.status = next;
    await row.update(data);
    return ok(res, { registration: row, provisioned });
  } catch (err) { console.error("[vendor-registrations PATCH]", err.message); return fail(res, 500, err.message); }
});

// Per-document verify / reject on an application (the legacy flow's per-document
// gate). The state is stored on the document entry, so the review screen and any
// all-documents-verified check read it off the same application row.
router.patch("/vendor-registrations/:id/documents/:key", async (req, res) => {
  try {
    const row = await models.partner_onboarding.findOne({ where: scoped(req, { id: Number(req.params.id) }) });
    if (!row) return fail(res, 404, "Registration not found");
    const st = req.body && req.body.status;
    if (!["verified", "rejected", "pending"].includes(st)) return fail(res, 400, "invalid status");
    const key = req.params.key;
    const docs = Object.assign({}, row.documents || {});
    if (!docs[key]) return fail(res, 404, "document not found");
    docs[key] = Object.assign({}, docs[key], { status: st, reviewed_at: new Date().toISOString() });
    row.set("documents", docs);
    row.changed("documents", true);
    await row.update({ documents: docs, updated_at: new Date() });
    return ok(res, { registration: row });
  } catch (err) { console.error("[vendor-registrations doc PATCH]", err.message); return fail(res, 500, err.message); }
});

// settlements ledger (tenant-scoped): reads trip_bookings_offline_payment_settlement.
// Every row now carries the parsed reference (payment id / UTR / UPI / cash), so
// the Received drill-down can prove each rupee, not just total them.
router.get("/settlements", async (req, res) => {
  const where = scoped(req, {});
  if (req.query.booking_id) where.trip_bookings_offline_id = req.query.booking_id;
  if (req.query.method) where.payment_mode = { [Op.like]: `%${req.query.method}%` };
  const rows = await models.trip_bookings_offline_payment_settlement.findAll({
    where,
    order: [["id", "DESC"]],
    limit: 500,
    include: [{ model: models.trip_bookings_offline, attributes: ["id", "order_id", "first_name", "last_name", "phone_number"] }],
  });
  const total = rows.reduce((sum, r) => sum + (r.amount || 0), 0);
  const byMode = {};
  const settlements = rows.map((r) => {
    const j = r.toJSON();
    const ref = payref.parse(j.paymemt_response);
    byMode[j.payment_mode] = (byMode[j.payment_mode] || 0) + (j.amount || 0);
    return { ...j, reference: ref, reference_text: payref.summarise(ref) };
  });
  return ok(res, { settlements, total, byMode });
});

// live: all_trips_combined, union of visitors + bookings with data_type
router.get("/all_trips", async (req, res) => {
  const tripType = req.query.trip_type && req.query.trip_type !== "0" ? req.query.trip_type : null;
  const payment = req.query.payment_status || null;
  const dataType = req.query.data_type || "";

  const vWhere = scoped(req, { is_deleted: 0, ...NOT_JUNK_PHONE });
  const bWhere = scoped(req, { order_id: { [Op.ne]: null } });
  if (tripType) { vWhere.trip_type = tripType; bWhere.trip_type = tripType; }
  if (payment) { vWhere.payment_status = payment; bWhere.payment_status = payment; }

  const [visitors, booked] = await Promise.all([
    dataType === "booked" ? [] : models.trip_bookings_offline_visitor.findAll({
      where: vWhere, order: [["id", "DESC"]], limit: 300, include: [{ model: models.vehicle_types }],
    }),
    dataType === "visitor" ? [] : models.trip_bookings_offline.findAll({
      where: bWhere, order: [["id", "DESC"]], limit: 300, include: [{ model: models.vehicle_types }],
    }),
  ]);

  const rows = [
    ...visitors.map((v) => ({ ...v.toJSON(), data_type: "visitor", order_id: null })),
    ...booked.map((b) => ({ ...b.toJSON(), data_type: "booked" })),
  ].sort((a, c) => new Date(c.created_at) - new Date(a.created_at));

  return ok(res, { trips: rows });
});

// ---------- masters: drivers & vehicles ----------
// QA-2026-11 T63/T65/T66: the legacy masters now say what is wrong in words
// (required fields, a duplicate mobile or registration, an unknown availability)
// instead of leaking a database message.
const digitsOf = (v) => String(v || "").replace(/\D/g, "").slice(-10);
const regNorm = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const CRUD_RULES = {
  drivers: {
    required: { name: "Enter the driver's name", phone_number: "Enter the driver's 10-digit mobile number" },
    availability: ["available", "on_trip", "inactive", "deployed"],
    async duplicate(req, data, selfId) {
      if (data.phone_number === undefined || !data.phone_number) return null;
      const d = digitsOf(data.phone_number);
      const hit = await models.drivers.findOne({
        where: {
          ...scoped(req, {}),
          ...(selfId ? { id: { [Op.ne]: selfId } } : {}),
          [Op.and]: [sequelize.where(sequelize.fn("RIGHT", sequelize.fn("REGEXP_REPLACE", sequelize.col("phone_number"), "[^0-9]", ""), 10), d)],
        },
        attributes: ["id", "name"],
      });
      return hit ? `Mobile ${d} is already used by driver #${hit.id} (${hit.name}). Open that driver instead of adding a second one.` : null;
    },
  },
  vehicles: {
    required: { registration_number: "Enter the registration number", vehicle_type_id: "Choose the vehicle type" },
    availability: ["available", "on_trip", "maintenance", "inactive", "deployed"],
    async duplicate(req, data, selfId) {
      if (data.registration_number === undefined || !data.registration_number) return null;
      const n = regNorm(data.registration_number);
      const hit = await models.fleet_vehicles.findOne({
        where: {
          ...scoped(req, {}),
          ...(selfId ? { id: { [Op.ne]: selfId } } : {}),
          [Op.and]: [sequelize.where(sequelize.fn("UPPER", sequelize.fn("REGEXP_REPLACE", sequelize.col("registration_number"), "[^A-Za-z0-9]", "")), n)],
        },
        attributes: ["id", "registration_number"],
      });
      return hit ? `Registration ${data.registration_number} is already on the fleet as #${hit.id} (${hit.registration_number}).` : null;
    },
  },
};
function crud(model, key, allowed) {
  const r = require("express").Router();
  const rules = CRUD_RULES[key] || {};
  // any generic CRUD carrying a mobile column obeys the platform-wide rule too
  const PHONE_COLS = ["phone_number", "phone"].filter((c) => allowed.includes(c));
  const blank = (v) => v === undefined || v === null || (typeof v === "string" && !v.trim());
  r.get("/", async (req, res) => {
    const where = scoped(req, {});
    if (req.query.availability) where.availability = req.query.availability;
    const rows = await model.findAll({ where, order: [["created_at", "DESC"]], limit: 500 });
    return ok(res, { [key]: rows });
  });
  r.post("/", async (req, res) => {
    const perr = applyPhones(req.body || {}, ...PHONE_COLS);
    if (perr) return fail(res, 400, perr);
    const data = { tenant_id: req.tenantId };
    for (const f of allowed) if (req.body?.[f] !== undefined) data[f] = req.body[f];
    for (const [f, message] of Object.entries(rules.required || {})) if (blank(data[f])) return fail(res, 400, message);
    if (req.body?.availability !== undefined) {
      if (rules.availability && !rules.availability.includes(req.body.availability)) return fail(res, 400, `Availability must be one of: ${rules.availability.join(", ")}`);
      data.availability = req.body.availability;
    }
    if (rules.duplicate) { const dup = await rules.duplicate(req, data, null); if (dup) return fail(res, 409, dup); }
    const row = await model.create(data);
    return ok(res, { [key.slice(0, -1)]: row });
  });
  r.patch("/:id", async (req, res) => {
    const row = await model.findOne({ where: scoped(req, { id: req.params.id }) });
    if (!row) return fail(res, 404, "Not found");
    const perr = applyPhones(req.body || {}, ...PHONE_COLS);
    if (perr) return fail(res, 400, perr);
    const data = { updated_at: new Date() };
    for (const f of allowed.concat("availability", "status")) if (req.body?.[f] !== undefined) data[f] = req.body[f];
    for (const [f, message] of Object.entries(rules.required || {})) if (data[f] !== undefined && blank(data[f])) return fail(res, 400, message);
    if (data.availability !== undefined && rules.availability && !rules.availability.includes(data.availability)) {
      return fail(res, 400, `Availability must be one of: ${rules.availability.join(", ")}`);
    }
    // only a CHANGED mobile / registration is checked, so an old duplicate pair
    // (see repair/qa-2026-11-retail.js) can still be edited for other fields
    const changed = { ...data };
    if (changed.phone_number !== undefined && digitsOf(changed.phone_number) === digitsOf(row.phone_number)) delete changed.phone_number;
    if (changed.registration_number !== undefined && regNorm(changed.registration_number) === regNorm(row.registration_number)) delete changed.registration_number;
    if (rules.duplicate) { const dup = await rules.duplicate(req, changed, row.id); if (dup) return fail(res, 409, dup); }
    await row.update(data);
    return ok(res, { [key.slice(0, -1)]: row });
  });
  return r;
}
/**
 * What this driver drove last, and what they were paid for it.
 *
 * Dispatch is repetitive: the same driver turns up in the same cab at roughly
 * the same rate: so the assign screen pre-fills from the last real trip rather
 * than making the dispatcher look it up. Answers 200 with nulls for a driver who
 * has never been assigned, because "no history" is the normal first case and not
 * a condition worth an error.
 */
router.get("/drivers/:id/last_assignment", async (req, res) => {
  const driver = await models.drivers.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!driver) return fail(res, 404, "Driver not found");
  // Two lookups, not one. The last trip overall is what tells you the rate; the
  // last trip that actually named a cab is what tells you the cab. Requiring both
  // from a single row means a driver whose most recent trip had no vehicle
  // recorded comes back with no rate either: which is the common case, since a
  // cab is optional at assignment and a rate is not.
  const [last, lastWithCab] = await Promise.all([
    models.trip_bookings_offline.findOne({
      where: scoped(req, { assign_driver_id: driver.id }),
      order: [["id", "DESC"]],
    }),
    models.trip_bookings_offline.findOne({
      where: scoped(req, { assign_driver_id: driver.id, assign_vehicle_id: { [Op.ne]: null } }),
      order: [["id", "DESC"]],
      include: [{ model: models.fleet_vehicles }],
    }),
  ]);
  return ok(res, {
    vehicle_id: lastWithCab?.assign_vehicle_id || driver.assigned_vehicle_id || null,
    registration_number: lastWithCab?.fleet_vehicle?.registration_number || null,
    driver_amount: last?.driver_amount ?? null,
    driver_terms: last?.driver_terms || null,
    last_order_id: last?.order_id || null,
    last_trip_at: last?.booked_date || null,
  });
});

router.use("/drivers", crud(models.drivers, "drivers", ["name", "phone_number", "licence_number", "home_city", "home_state", "vehicle_label"]));
router.use(
  "/vehicles",
  crud(models.fleet_vehicles, "vehicles", ["registration_number", "vehicle_type_id", "brand_model", "fuel_type", "home_city"])
);

router.get("/vehicle_types", async (_req, res) => {
  const rows = await models.vehicle_types.findAll({ order: [["id", "ASC"]] });
  return ok(res, { vehicle_types: rows });
});

/**
 * The India state/city directory, for every screen that asks where somebody is
 * based: driver master, vendor, customer, and the dispatch assign modal.
 *
 * Served whole and cached hard: it is ~40 states and a few hundred cities, it
 * never changes between requests, and a dependent city dropdown that has to
 * round-trip per keystroke is a dropdown the desk stops using. `?state=` is
 * there for callers that want one state's list without holding the rest.
 */
router.get("/geo", (req, res) => {
  const one = String(req.query.state || "").trim();
  res.set("Cache-Control", "public, max-age=86400");
  if (one) {
    const hit = geo.STATES.find((s) => s.state.toLowerCase() === one.toLowerCase());
    if (!hit) return fail(res, 404, `“${one}” is not a state or union territory we hold cities for`);
    return ok(res, { state: hit.state, code: hit.code, cities: hit.cities });
  }
  return ok(res, {
    states: geo.STATES.map((s) => ({ state: s.state, code: s.code, ut: !!s.ut, cities: s.cities })),
    state_count: geo.STATES.length,
    city_count: geo.CITY_COUNT,
  });
});

// ---------- rate cards (unchanged flow: these tables ARE the fare engine) ----------
/**
 * Every rate-card read and write is scoped to one state.
 *
 * `?state=XX` selects a state's card; no state selects the DEFAULT card (the
 * rows with a NULL state_code), which is what prices a pickup we cannot place.
 * There is no "all states at once" view on purpose: 36 cards on one screen is
 * a screen where somebody edits Kerala believing they are editing Gujarat.
 */
const stateScope = (req) => {
  const code = String(req.query.state || req.body?.state_code || "").trim().toUpperCase();
  if (!code || code === "DEFAULT") return null;
  const hit = geo.findState(code);
  return hit ? hit.code : null;
};

/**
 * The state cards, and, the point of this endpoint, which of them anybody has
 * actually agreed to. A card cloned from Gujarat prices real customers at
 * Gujarat's rates, so it is reported as provisional everywhere until reviewed.
 */
router.get("/rates/states", async (req, res) => {
  let cards = await models.fare_state_cards.findAll({
    where: scoped(req, {}),
    order: [["state", "ASC"]],
  });
  // Auto-seed all 36 state fare cards for any new tenant so it is never empty
  if (!cards.length && req.tenantId && req.tenantId !== 1) {
    const masterCards = await models.fare_state_cards.findAll({ where: { tenant_id: 1 } });
    if (masterCards.length) {
      const clones = masterCards.map((c) => {
        const j = c.toJSON(); delete j.id;
        return { ...j, tenant_id: req.tenantId, created_at: new Date(), updated_at: new Date() };
      });
      await models.fare_state_cards.bulkCreate(clones);

      for (const t of ["website_outstation_trip_fare", "website_local_trip_fare", "website_rental_trip_fare"]) {
        const src = await models[t].findAll({ where: { tenant_id: 1 } });
        if (src.length) {
          await models[t].bulkCreate(src.map((r) => {
            const j = r.toJSON(); delete j.id;
            return { ...j, tenant_id: req.tenantId, created_at: new Date(), updated_at: new Date() };
          }));
        }
      }

      cards = await models.fare_state_cards.findAll({
        where: scoped(req, {}),
        order: [["state", "ASC"]],
      });
    }
  }
  const rows = cards.map((c) => {
    const j = c.toJSON();
    return { ...j, reviewed: !!j.reviewed_at };
  });
  const home = String(process.env.HOME_STATE_CODE || "GJ").toUpperCase();
  return ok(res, {
    states: rows,
    // Pickups the map cannot place are priced on this card; the console opens on it.
    home_state_code: rows.some((r) => r.state_code === home) ? home : (rows[0]?.state_code || home),
    reviewed_count: rows.filter((r) => r.reviewed).length,
    provisional_count: rows.filter((r) => !r.reviewed).length,
  });
});

/**
 * Confirm a state's card is right. Deliberately a separate, explicit action
 * rather than something an edit does implicitly: opening a screen and changing
 * one number is not the same as having checked the whole tariff.
 */
router.post("/rates/states/:code/review", async (req, res) => {
  const code = String(req.params.code || "").toUpperCase();
  const card = await models.fare_state_cards.findOne({ where: scoped(req, { state_code: code }) });
  if (!card) return fail(res, 404, `No rate card for ${code}`);
  const who = req.admin?.name || req.admin?.email || "admin";
  const undo = req.body?.reviewed === false;
  await card.update({
    reviewed_at: undo ? null : new Date(),
    reviewed_by: undo ? null : who,
    notes: req.body?.notes !== undefined ? req.body.notes : card.notes,
    updated_at: new Date(),
  });
  // Who reviewed it and when is recorded on the card itself: booking_history
  // is a per-booking audit trail and a rate-card change has no booking.
  return ok(res, { state: { ...card.toJSON(), reviewed: !!card.reviewed_at } });
});

router.get("/rates/outstation", async (req, res) => {
  const rows = await models.website_outstation_trip_fare.findAll({
    where: scoped(req, { state_code: stateScope(req) }),
    include: [{ model: models.vehicle_types }],
    order: [["position", "ASC"]],
  });
  return ok(res, { rates: rows, state_code: stateScope(req) });
});
router.patch("/rates/outstation/:id", async (req, res) => {
  const row = await models.website_outstation_trip_fare.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Rate not found");
  const editable = [
    "per_km", "driver_allowances", "local_driver_allowances",
    "local_base_km_per_day", "base_km_per_day", "gst", "advance_booking", "status", "position",
    // legacy-admin fields, now live: round-trip rates, extra-km display rates,
    // bid band, per-kind display flags, descriptions
    "round_per_km", "round_extra_per_km", "one_way_extra_per_km",
    "min_bid_percentage", "max_bid_percentage", "display_on_trip_flag",
    "short_description", "description",
  ];
  const data = { updated_at: new Date() };
  for (const f of editable) if (req.body?.[f] !== undefined) data[f] = req.body[f];
  await row.update(data);
  return ok(res, { rate: row });
});

router.get("/rates/local", async (req, res) => {
  const rows = await models.website_local_trip_fare.findAll({
    where: scoped(req, { state_code: stateScope(req) }),
    include: [{ model: models.vehicle_types }, { model: models.website_local_trip_fare_ranges }],
  });
  return ok(res, { rates: rows, state_code: stateScope(req) });
});
// New fare for a vehicle class on this state's card (one fare per vehicle per card).
router.post("/rates/local", async (req, res) => {
  try {
  const b = req.body || {};
  const vehicle_type_id = Number(b.vehicle_type_id);
  if (!vehicle_type_id) return fail(res, 400, "vehicle_type_id is required");
  if (!(await models.vehicle_types.findByPk(vehicle_type_id))) return fail(res, 404, "Vehicle type not found");
  const state_code = stateScope(req);
  const dup = await models.website_local_trip_fare.findOne({ where: scoped(req, { vehicle_type_id, state_code }) });
  if (dup) return fail(res, 409, "This vehicle already has a local fare on this card: edit it instead");
  const row = await models.website_local_trip_fare.create({
    tenant_id: req.tenantId || 1, state_code, vehicle_type_id,
    base_fare: Number(b.base_fare) || 0,
    gst: b.gst !== undefined ? Number(b.gst) : 5,
    advance_booking: b.advance_booking !== undefined ? Number(b.advance_booking) : 20,
    status: 1,
  });
  const bands = Array.isArray(b.ranges) && b.ranges.length
    ? b.ranges
    : [{ from_km_range: 0, to_km_range: 80, per_km: 0 }]; // engine needs a band to quote at all
  for (const band of bands) {
    await models.website_local_trip_fare_ranges.create({
      website_local_trip_fare_id: row.id,
      from_km_range: Number(band.from_km_range) || 0,
      to_km_range: Number(band.to_km_range) || 0,
      per_km: Number(band.per_km) || 0,
      status: 1,
    });
  }
  return ok(res, { rate: row });
  } catch (err) { console.error("[rates/local POST]", err.message); return fail(res, 500, err.message); }
});
router.patch("/rates/local/:id", async (req, res) => {
  const row = await models.website_local_trip_fare.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Rate not found");
  const data = { updated_at: new Date() };
  for (const f of ["base_fare", "gst", "advance_booking", "status"]) if (req.body?.[f] !== undefined) data[f] = req.body[f];
  await row.update(data);
  if (Array.isArray(req.body?.ranges)) {
    for (const band of req.body.ranges) {
      if (band._delete && band.id) {
        await models.website_local_trip_fare_ranges.destroy({ where: { id: band.id, website_local_trip_fare_id: row.id } });
        continue;
      }
      if (!band.id) {
        // a band without an id is a NEW band: this is how "add km range" works
        await models.website_local_trip_fare_ranges.create({
          website_local_trip_fare_id: row.id,
          from_km_range: Number(band.from_km_range) || 0,
          to_km_range: Number(band.to_km_range) || 0,
          per_km: Number(band.per_km) || 0,
          status: 1,
        });
        continue;
      }
      await models.website_local_trip_fare_ranges.update(
        { from_km_range: band.from_km_range, to_km_range: band.to_km_range, per_km: band.per_km, updated_at: new Date() },
        { where: { id: band.id, website_local_trip_fare_id: row.id } }
      );
    }
  }
  return ok(res, { rate: row });
});

router.get("/rates/rental", async (req, res) => {
  const rows = await models.website_rental_trip_fare.findAll({
    where: scoped(req, { state_code: stateScope(req) }),
    include: [{ model: models.vehicle_types }, { model: models.website_rental_trip_fare_ranges }],
  });
  return ok(res, { rates: rows, state_code: stateScope(req) });
});
// New rental fare for a vehicle class on this state's card.
router.post("/rates/rental", async (req, res) => {
  try {
  const b = req.body || {};
  const vehicle_type_id = Number(b.vehicle_type_id);
  if (!vehicle_type_id) return fail(res, 400, "vehicle_type_id is required");
  if (!(await models.vehicle_types.findByPk(vehicle_type_id))) return fail(res, 404, "Vehicle type not found");
  const state_code = stateScope(req);
  const dup = await models.website_rental_trip_fare.findOne({ where: scoped(req, { vehicle_type_id, state_code }) });
  if (dup) return fail(res, 409, "This vehicle already has a rental fare on this card: edit it instead");
  const row = await models.website_rental_trip_fare.create({
    tenant_id: req.tenantId || 1, state_code, vehicle_type_id,
    gst: b.gst !== undefined ? Number(b.gst) : 5,
    advance_booking: b.advance_booking !== undefined ? Number(b.advance_booking) : 20,
    status: 1,
  });
  const slabs = Array.isArray(b.slabs) && b.slabs.length
    ? b.slabs
    : [{ hours: 8, prices: 0, km_included: 80 }];
  for (const slab of slabs) {
    await models.website_rental_trip_fare_ranges.create({
      website_rental_trip_fare_id: row.id,
      hours: Number(slab.hours) || 0,
      prices: Number(slab.prices) || 0,
      km_included: Number(slab.km_included) || 0,
      status: 1,
    });
  }
  return ok(res, { rate: row });
  } catch (err) { console.error("[rates/rental POST]", err.message); return fail(res, 500, err.message); }
});
router.patch("/rates/rental/:id", async (req, res) => {
  const row = await models.website_rental_trip_fare.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Rate not found");
  const data = { updated_at: new Date() };
  for (const f of ["gst", "advance_booking", "status"]) if (req.body?.[f] !== undefined) data[f] = req.body[f];
  await row.update(data);
  if (Array.isArray(req.body?.slabs)) {
    for (const slab of req.body.slabs) {
      if (slab._delete && slab.id) {
        await models.website_rental_trip_fare_ranges.destroy({ where: { id: slab.id, website_rental_trip_fare_id: row.id } });
        continue;
      }
      if (!slab.id) {
        // a slab without an id is a NEW hour package
        await models.website_rental_trip_fare_ranges.create({
          website_rental_trip_fare_id: row.id,
          hours: Number(slab.hours) || 0,
          prices: Number(slab.prices) || 0,
          km_included: Number(slab.km_included) || 0,
          status: 1,
        });
        continue;
      }
      await models.website_rental_trip_fare_ranges.update(
        { hours: slab.hours, prices: slab.prices, km_included: slab.km_included, updated_at: new Date() },
        { where: { id: slab.id, website_rental_trip_fare_id: row.id } }
      );
    }
  }
  return ok(res, { rate: row });
});

router.get("/rates/route_overrides", async (req, res) => {
  // A state's list shows its own pairs AND the pairs shared by all states
  // (state_code NULL), because that is exactly what the engine matches for a
  // pickup in that state. `shared` tells the console which is which.
  const sc = stateScope(req);
  const rows = await models.website_outstation_trip_fare_cities.findAll({
    where: { ...scoped(req, {}), ...(sc ? { [Op.or]: [{ state_code: sc }, { state_code: null }] } : { state_code: null }) },
    order: [["from_city", "ASC"]],
  });
  return ok(res, { overrides: rows.map((r) => ({ ...r.toJSON(), shared: r.state_code == null })), state_code: sc });
});
router.post("/rates/route_overrides", async (req, res) => {
  const { from_city, to_city, KM, vehicles_details } = req.body || {};
  if (!from_city || !to_city || !KM) return fail(res, 400, "from_city, to_city, KM are required");
  const row = await models.website_outstation_trip_fare_cities.create({
    tenant_id: req.tenantId || 1, state_code: stateScope(req),
    from_city, to_city, KM,
    vehicles_details: typeof vehicles_details === "string" ? vehicles_details : JSON.stringify(vehicles_details || []),
  });
  return ok(res, { override: row });
});
router.patch("/rates/route_overrides/:id", async (req, res) => {
  const row = await models.website_outstation_trip_fare_cities.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Not found");
  const data = { updated_at: new Date() };
  for (const f of ["from_city", "to_city", "KM", "status"]) if (req.body?.[f] !== undefined) data[f] = req.body[f];
  if (req.body?.vehicles_details !== undefined) {
    data.vehicles_details =
      typeof req.body.vehicles_details === "string" ? req.body.vehicles_details : JSON.stringify(req.body.vehicles_details);
  }
  await row.update(data);
  return ok(res, { override: row });
});

router.get("/rates/fixed_cities", async (req, res) => {
  const sc = stateScope(req);
  const rows = await models.website_outstation_trip_fare_fixed_cities.findAll({
    where: { ...scoped(req, {}), ...(sc ? { [Op.or]: [{ state_code: sc }, { state_code: null }] } : { state_code: null }) },
    order: [["city_name", "ASC"]],
  });
  return ok(res, { cities: rows.map((r) => ({ ...r.toJSON(), shared: r.state_code == null })), state_code: sc });
});
router.post("/rates/fixed_cities", async (req, res) => {
  if (!req.body?.city_name) return fail(res, 400, "city_name is required");
  const row = await models.website_outstation_trip_fare_fixed_cities.create({
    tenant_id: req.tenantId || 1, state_code: stateScope(req), city_name: req.body.city_name,
  });
  return ok(res, { city: row });
});
router.patch("/rates/fixed_cities/:id", async (req, res) => {
  const row = await models.website_outstation_trip_fare_fixed_cities.findOne({ where: scoped(req, { id: req.params.id }) });
  if (!row) return fail(res, 404, "Not found");
  await row.update({ city_name: req.body?.city_name ?? row.city_name, status: req.body?.status ?? row.status, updated_at: new Date() });
  return ok(res, { city: row });
});

/**
 * Price a phone booking from city names.
 *
 * Somebody rings up wanting Ahmedabad → Surat. The website's own endpoint is no
 * help: it starts from Google Places coordinates the desk does not have. So this
 * walks the SAME rate-card tiers in the SAME order the website does, and reports
 * which one priced it, so a quoted price can always be defended.
 *
 *   1. a fixed price stored for this exact city pair    (no distance needed)
 *   2. a fixed-city rate card                            (needs km)
 *   3. the standard outstation rate card                 (needs km)
 *
 * When the route is not in the fixed table and no km was given, it says exactly
 * that rather than guessing a distance: a made-up distance becomes a real
 * quote to a real customer.
 */
router.post("/manual_quote", async (req, res) => {
  try {
    const b = req.body || {};
    const tripType = Number(b.trip_type) || 3;

    // A phone booking is priced on the caller's own state, exactly as a web
    // booking is: otherwise the same trip costs two different amounts
    // depending on whether the customer typed it or rang up.
    const st = await stateResolver.resolve(b);
    const stateCode = st?.code || null;
    const stateInfo = { rate_state: st?.state || null, rate_state_code: stateCode, rate_state_via: st?.via || null };

    if (tripType === 2) {
      const hours = parseInt(b.package_type_in_hours, 10) || 8;
      const fare = await rentalFare(hours, { ...b, tenant_id: req.tenantId });
      return ok(res, { cards: fare.cards, distance: fare.distance, source: fare.source, source_label: "Rental package slab", ...stateInfo });
    }

    const from = b.pickup_city || b.pickup_address || "";
    const to = b.drop_city || b.drop_address || "";
    if (!from || !to) return fail(res, 400, "Pickup and drop are required to price a trip");

    const km = b.KM === "" || b.KM == null ? null : parseFloat(b.KM);
    const roundTrip = Number(b.is_round_trip) === 1;

    if (tripType === 3 && !roundTrip) {
      const override = await routeOverrideFare(from, to, stateCode, req.tenantId);
      if (override) {
        return ok(res, { cards: override.cards, distance: override.distance, source: override.source,
          source_label: "Fixed price for this exact route", ...stateInfo });
      }
    }

    if (!Number.isFinite(km) || km <= 0) {
      const known = await models.website_outstation_trip_fare_cities.findAll({
        where: scoped(req, { status: 1 }), attributes: ["from_city", "to_city"], limit: 400,
      });
      return fail(res, 400,
        `“${from} → ${to}” has no fixed price stored, so a distance is needed to price it. ` +
        `Enter the km, or add the route under Rate Cards (${known.length} routes are stored today).`);
    }

    if (tripType === 1) {
      // Local is band-priced on distance alone: no coordinates involved.
      const fare = await localFare({ ...b, known_km: km, tenant_id: req.tenantId });
      return ok(res, { cards: fare.cards, distance: fare.distance, source: fare.source, source_label: "Local distance slab", ...stateInfo });
    }

    // Round trips price on the doubled distance with a per-day minimum, exactly
    // as the website does, so a phone quote and a web quote agree.
    let chargeKm = km;
    if (roundTrip) {
      const days = b.booked_date && b.return_date
        ? Math.max(1, Math.ceil((new Date(b.return_date) - new Date(b.booked_date)) / 86400000) + 1)
        : 1;
      chargeKm = km * 2;
      if (days === 1 && chargeKm < 300) chargeKm = 300;
      else if (days > 1) chargeKm = Math.max(chargeKm, 300 * days);
    }

    const fixed = roundTrip ? null : await fixedCityFare(from, to, km, stateCode, req.tenantId);
    if (fixed) {
      return ok(res, { cards: fixed.cards, distance: fixed.distance, source: fixed.source, source_label: "Fixed-city rate card", ...stateInfo });
    }
    const std = await defaultOutstationFare(chargeKm, { roundTrip, stateCode, tenantId: req.tenantId });
    return ok(res, {
      cards: std.cards, distance: std.distance, source: std.source,
      source_label: roundTrip ? "Standard outstation rate card · round trip" : "Standard outstation rate card",
      chargeable_km: chargeKm, entered_km: km, ...stateInfo,
    });
  } catch (err) {
    return fail(res, err.statusCode || 500, err.message);
  }
});

// ---------- fare simulator (dry run: NO visitor row) ----------
router.post("/fare_simulator", async (req, res) => {
  try {
    const b = req.body || {};
    const trip_type = Number(b.trip_type);
    const fare =
      trip_type === 3 ? await outstationFare({ ...b, tenant_id: req.tenantId })
      : trip_type === 2 ? await rentalFare(parseInt(b.package_type_in_hours, 10) || 8, { ...b, tenant_id: req.tenantId }) // QA-2026-11: priced on the pickup's state
      : trip_type === 1 ? await localFare({ ...b, tenant_id: req.tenantId })
      : null;
    if (!fare) return fail(res, 400, "Invalid trip type");
    return ok(res, { quote: fare.cards, distance: fare.distance, fare_source: fare.source, rate_state: fare.state || null, rate_state_code: fare.state_code || null });
  } catch (err) {
    return fail(res, err.statusCode || 500, err.message);
  }
});

// ─── Places: Google-backed city lookup for the rate-card dialogs ─────────────
// The key never leaves the server (the same GOOGLE_MAPS_KEY the fare engine
// uses for distance). Suggestions are cities in India; the detail call returns
// the canonical locality name, state and coordinates, so a saved route carries
// exactly the name the website sends as pickup_city / drop_city (Google's
// locality long_name), which is what the fare engine matches on.
// The tenant's own key when one is configured (Onboarding & Setup), else the
// platform key from the environment. An empty GOOGLE_MAPS_KEY= counts as none.
const placesKey = async (req) => {
  try { const k = await tenantCfg.mapsKey(req.tenantId); if (k) return k; } catch (_) { /* fall through */ }
  return process.env.GOOGLE_MAPS_KEY || "";
};
const cityOf = (comps = []) => {
  const f = (t) => comps.find((c) => (c.types || []).includes(t));
  return (f("locality") || f("administrative_area_level_2") || f("administrative_area_level_3"))?.long_name || null;
};
router.get("/places/cities", async (req, res) => {
  const q = String(req.query.q || "").trim();
  if (q.length < 2) return ok(res, { cities: [] });
  const key = await placesKey(req);
  if (!key) return fail(res, 503, "No Google Maps key is configured for this workspace: add it under Onboarding & Setup, or set GOOGLE_MAPS_KEY on the server");
  try {
    const url = "https://maps.googleapis.com/maps/api/place/autocomplete/json?input=" + encodeURIComponent(q) +
      "&types=(cities)&components=country:in&language=en&key=" + key;
    const j = await (await fetch(url)).json();
    if (j.status === "OK" || j.status === "ZERO_RESULTS") {
      const cities = (j.predictions || []).slice(0, 8).map((p) => ({
        place_id: p.place_id,
        name: p.structured_formatting?.main_text || String(p.description || "").split(",")[0],
        sub: p.structured_formatting?.secondary_text || "",
      }));
      return ok(res, { cities });
    }
    // Places API not enabled on this key: Geocoding is on every Maps key.
    const g = await (await fetch("https://maps.googleapis.com/maps/api/geocode/json?address=" + encodeURIComponent(q) +
      "&components=country:IN&language=en&key=" + key)).json();
    const cities = (g.results || [])
      .filter((r) => (r.types || []).some((t) => ["locality", "administrative_area_level_2", "administrative_area_level_3", "sublocality"].includes(t)))
      .slice(0, 8)
      .map((r) => ({ place_id: r.place_id, name: cityOf(r.address_components) || r.formatted_address.split(",")[0], sub: r.formatted_address }));
    return ok(res, { cities, fallback: "geocode", places_status: j.status });
  } catch (e) { return fail(res, 502, "City lookup failed: " + e.message); }
});
router.get("/places/city", async (req, res) => {
  const id = String(req.query.place_id || "");
  if (!id) return fail(res, 400, "place_id is required");
  const key = await placesKey(req);
  if (!key) return fail(res, 503, "No Google Maps key is configured for this workspace: add it under Onboarding & Setup, or set GOOGLE_MAPS_KEY on the server");
  try {
    const j = await (await fetch("https://maps.googleapis.com/maps/api/geocode/json?place_id=" + encodeURIComponent(id) + "&language=en&key=" + key)).json();
    const r = j.results?.[0];
    if (!r) return fail(res, 404, "Place not found");
    const comps = r.address_components || [];
    const state = comps.find((c) => (c.types || []).includes("administrative_area_level_1"));
    return ok(res, { city: {
      place_id: id, name: cityOf(comps) || r.formatted_address.split(",")[0],
      state: state?.long_name || null, state_code: state?.short_name || null,
      lat: r.geometry?.location?.lat ?? null, lng: r.geometry?.location?.lng ?? null, formatted: r.formatted_address,
    } });
  } catch (e) { return fail(res, 502, "Place lookup failed: " + e.message); }
});
// Road distance between two picked cities, from the same service the quotes use.
router.get("/places/distance", async (req, res) => {
  const { from, to } = req.query;
  if (!from || !to) return fail(res, 400, "from and to are required");
  const n = (v) => (v === undefined || v === "" ? null : Number(v));
  try {
    const key = await placesKey(req);
    const km = await getDistanceKm({ pickup: String(from), drop: String(to),
      pickup_lat: n(req.query.from_lat), pickup_long: n(req.query.from_lng), drop_lat: n(req.query.to_lat), drop_long: n(req.query.to_lng) }, key || undefined);
    // Without a key the service estimates from coordinates (straight line x 1.25); say so.
    return ok(res, { km: Math.round(Number(km)), source: key ? "google" : "estimate" });
  } catch (e) { return fail(res, 502, "Distance lookup failed: " + e.message); }
});

module.exports = router;
module.exports.forgetTenantStatus = forgetTenantStatus;
module.exports.tenantStatus = tenantStatus; // for test-control-center.js
