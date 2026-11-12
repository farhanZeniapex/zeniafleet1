"use strict";
/**
 * Unified identity resolver.
 *
 * The one thing the "enter your mobile number and we recognise you" login needs
 * and did not exist before: take a bare phone number and fan out across EVERY
 * identity table, returning every {app, role, tenant, identity} the number owns.
 *
 * Today the platform has six separate sign-ins, each of which checks exactly one
 * table for one pre-declared role (see services/etms-ops, services/rental-ops,
 * routes/rider, routes/client). This module is the missing cross-role lookup.
 *
 * It also mints the app tokens - and it mints them in the EXACT claim shapes the
 * existing app walls already verify, so a token from here works unchanged
 * against /emp/v1, /drv/v1, /vendor/v1, /cust/v1, /owner/v1, /rider/v1 and
 * /client/v1. Nothing about those doors changes; this simply opens all of them
 * from one number.
 *
 *   drivers        -> drv                (partner app)
 *   vendors        -> ven, own           (partner app; one row serves both)
 *   etms_employees -> emp                (user app)
 *   rider_users    -> rider, cust        (user app; one row serves both)
 *   client_users   -> client             (user app)
 */
const jwt = require("jsonwebtoken");
const { Op } = require("sequelize");
const { models } = require("../db");
const { normalisePhone } = require("../phone");

const SECRET = process.env.JWT_SECRET || "change-me-local-only";

// last 10 digits of any stored phone, so a normalised 10-digit lookup still
// matches a legacy value that kept +91 / 0 / separators.
function tail10(raw) {
  const d = String(raw == null ? "" : raw).replace(/\D+/g, "");
  return d.length >= 10 ? d.slice(-10) : d;
}
// the shapes a clean 10-digit number is stored as across the masters
const candidates = (p) => [p, "91" + p, "+91" + p, "0" + p];

const isActive = (v) => v === 1 || v === true || v === "1";

// human labels for the switcher
const LABEL = {
  rider: "Rider", cust: "Self-drive rental", emp: "Employee shuttle",
  drv: "Driver", ven: "Vendor (transporter)", own: "Rental owner", client: "Corporate desk",
};

/** Mint a token in the exact claim shape each existing wall verifies. */
function mintToken(aud, identity) {
  const tid = identity.tenant_id;
  switch (aud) {
    case "rider":  return jwt.sign({ aud: "rider",  rid: identity.id, tid }, SECRET, { expiresIn: "30d" });
    case "cust":   return jwt.sign({ aud: "cust",   cid: identity.id, tid }, SECRET, { expiresIn: "30d" });
    case "emp":    return jwt.sign({ aud: "emp",    eid: identity.id, tid }, SECRET, { expiresIn: "30d" });
    case "drv":    return jwt.sign({ aud: "drv",    did: identity.id, tid }, SECRET, { expiresIn: "30d" });
    case "ven":    return jwt.sign({ aud: "ven",    vid: identity.id, tid }, SECRET, { expiresIn: "30d" });
    case "own":    return jwt.sign({ aud: "own",    oid: identity.id, tid }, SECRET, { expiresIn: "30d" });
    case "client": return jwt.sign({ aud: "client", cuid: identity.id, cid: identity.customer_id, tid }, SECRET, { expiresIn: "12h" });
    default: throw new Error("unknown aud " + aud);
  }
}

/**
 * Resolve a phone to the list of profiles it owns. One profile == one identity
 * row; a row that can act in more than one role (a vendor is both transporter
 * and rental owner; a rider is both cab-booker and renter) carries several
 * `grants`. Set `withTokens` to also mint an app token per grant (do this only
 * AFTER OTP verification - a bare resolve must never hand out tokens).
 */
async function resolvePhone(rawPhone, { withTokens = false } = {}) {
  const norm = normalisePhone(rawPhone);
  if (!norm.ok) return { ok: false, message: norm.message };
  const phone = norm.value;
  if (!phone) return { ok: false, message: "Enter a mobile number" };

  const IN = candidates(phone);
  const profiles = [];
  // QA-2026-11: tokens are minted after the duplicate-phone filter below
  const push = (p) => { profiles.push(p); };

  // ---- partner app ---------------------------------------------------------
  // drivers (phone_number) -> drv
  const drivers = await models.drivers.findAll({ where: { phone_number: { [Op.in]: IN } } });
  for (const d of drivers) {
    if (!isActive(d.status)) continue;
    push({
      app: "partner", source: "drivers", tenant_id: d.tenant_id, identity_id: d.id,
      name: d.name, sub_status: d.driver_status,
      meta: { driver_code: d.driver_code, vehicle_label: d.vehicle_label },
      grants: [{ role: "drv", aud: "drv", label: LABEL.drv }],
      _identity: { id: d.id, tenant_id: d.tenant_id },
    });
  }
  // vendors (phone) -> ven + own (same row, two roles)
  const vendors = await models.vendors.findAll({ where: { phone: { [Op.in]: IN } } });
  for (const v of vendors) {
    if (!isActive(v.status)) continue;
    push({
      app: "partner", source: "vendors", tenant_id: v.tenant_id, identity_id: v.id,
      name: v.name, sub_status: v.vendor_status,
      meta: { vendor_code: v.vendor_code, vendor_type: v.vendor_type },
      grants: [
        { role: "ven", aud: "ven", label: LABEL.ven },
        { role: "own", aud: "own", label: LABEL.own },
      ],
      _identity: { id: v.id, tenant_id: v.tenant_id },
    });
  }

  // ---- user app ------------------------------------------------------------
  // etms_employees (phone) -> emp
  const emps = await models.etms_employees.findAll({ where: { phone: { [Op.in]: IN } } });
  for (const e of emps) {
    if (!isActive(e.active)) continue;
    push({
      app: "user", source: "etms_employees", tenant_id: e.tenant_id, identity_id: e.id,
      name: e.name, meta: { emp_code: e.emp_code, customer_id: e.customer_id, department: e.department },
      grants: [{ role: "emp", aud: "emp", label: LABEL.emp }],
      _identity: { id: e.id, tenant_id: e.tenant_id },
    });
  }
  // rider_users (phone) -> rider + cust (same row, two roles)
  const riders = await models.rider_users.findAll({ where: { phone: { [Op.in]: IN } } });
  for (const r of riders) {
    if (!isActive(r.status)) continue;
    push({
      app: "user", source: "rider_users", tenant_id: r.tenant_id, identity_id: r.id,
      name: r.name, meta: { company_name: r.company_name, email: r.email },
      grants: [
        { role: "rider", aud: "rider", label: LABEL.rider },
        { role: "cust", aud: "cust", label: LABEL.cust },
      ],
      _identity: { id: r.id, tenant_id: r.tenant_id },
    });
  }
  // client_users (phone is loose/optional) -> client. Matched tolerantly: the
  // column can hold "079-2685 1234 x204" style values, so compare by digit tail
  // rather than an exact IN. Bounded scan - corporate contacts are few.
  const clientRows = await models.client_users.findAll({
    where: { status: 1, phone: { [Op.ne]: null } },
    attributes: ["id", "tenant_id", "customer_id", "name", "phone", "role"],
    limit: 5000,
  });
  for (const c of clientRows) {
    if (tail10(c.phone) !== phone) continue;
    push({
      app: "user", source: "client_users", tenant_id: c.tenant_id, identity_id: c.id,
      name: c.name, meta: { customer_id: c.customer_id, role: c.role },
      grants: [{ role: "client", aud: "client", label: LABEL.client }],
      _identity: { id: c.id, tenant_id: c.tenant_id, customer_id: c.customer_id },
    });
  }

  // QA-2026-11 A6-12 / T39: the same phone on two or more rows of ONE identity
  // table inside ONE tenant (two drivers, two vendors, two employees) is a data
  // error, not two people. Issue nothing for that group and report it, so the
  // app can say "duplicate phone, contact your admin" instead of handing out
  // several identities for one number.
  // client_users is excluded: one travel-desk number can serve two client accounts.
  const STRICT = new Set(["drivers", "vendors", "etms_employees", "rider_users"]);
  const groups = new Map();
  for (const p of profiles) {
    if (!STRICT.has(p.source)) continue;
    const k = `${p.source}|${p.tenant_id}`;
    groups.set(k, (groups.get(k) || 0) + 1);
  }
  const conflicts = [];
  const kept = [];
  for (const p of profiles) {
    const k = `${p.source}|${p.tenant_id}`;
    if (STRICT.has(p.source) && groups.get(k) > 1) {
      if (!conflicts.find((c) => c.key === k)) {
        conflicts.push({ key: k, source: p.source, tenant_id: p.tenant_id, count: groups.get(k), message: "Duplicate phone on more than one record in this company. Contact your admin." });
      }
      continue;
    }
    if (withTokens) p.grants.forEach((g) => { g.token = mintToken(g.aud, p._identity); });
    kept.push(p);
  }
  profiles.forEach((p) => delete p._identity);
  conflicts.forEach((c) => delete c.key);
  return { ok: true, phone, count: kept.length, profiles: kept, conflicts };
}

/** Quick existence check (used by request-otp to decide whether to send). */
async function phoneHasIdentity(rawPhone) {
  const r = await resolvePhone(rawPhone);
  return r.ok && (r.count > 0 || (r.conflicts || []).length > 0);
}

module.exports = { resolvePhone, phoneHasIdentity, mintToken, tail10, normalisePhone, LABEL };
