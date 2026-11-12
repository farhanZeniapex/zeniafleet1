"use strict";
/**
 * ROLE → CONTACT resolution.
 *
 * A role is not a contact; it is a question asked of the masters. `driver` means
 * "go and read Driver Master", not "use whatever phone number the caller had
 * lying around". Change a number once and every channel follows: Phase B's law
 * applied to messaging.
 *
 * Two rules that fall out of this and both matter:
 *   · a role that resolves to NOBODY produces a skipped_no_contact row, never
 *     silence, so "why didn't the vendor get it" always has an answer;
 *   · internal roles honour RBAC: notifying `ops` about an invoice means
 *     notifying users whose role can actually open Invoices.
 *
 * A producer may pass a direct contact for a role. That is not a loophole: a
 * website enquiry has a phone number and no customer master row yet, and
 * inventing a master row just to have somewhere to read the number from would be
 * worse than saying so.
 */
const { Op } = require("sequelize");
const { models } = require("../../db");

/* ------------------------------------------------------------------ phones */
/**
 * To an E.164 digits-only waId. Meta wants 919876543210: no plus, no spaces.
 * A number we cannot make sense of returns null and becomes skipped_no_contact,
 * which is far better than posting junk to the provider and reading the failure
 * back out of a delivery report three days later.
 */
function normPhone(raw) {
  if (!raw) return null;
  let d = String(raw).replace(/[^\d+]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  d = d.replace(/\D/g, "");
  if (d.length === 10) d = "91" + d;                        // bare Indian mobile
  if (d.length === 11 && d.startsWith("0")) d = "91" + d.slice(1);
  if (DEMO_PHONE_RE.test(d)) return null;                   // demo data, never a person
  if (d.length === 12 && d.startsWith("91")) return d;
  if (d.length >= 11 && d.length <= 15) return d;           // other country codes
  return null;
}

/**
 * The reserved block demo data uses for every phone it invents:
 * 5550000000 to 5550000999. No Indian mobile starts with 5, so these can
 * never be a real person, and normPhone refuses them, so no message is ever
 * addressed to one (with or without the 91 prefix).
 */
const DEMO_PHONE_PREFIX = "5550000";
const DEMO_PHONE_RE = new RegExp(`^(?:91)?${DEMO_PHONE_PREFIX}\\d{3}$`);
const isDemoPhone = (raw) => DEMO_PHONE_RE.test(String(raw || "").replace(/\D/g, "").replace(/^0(?=\d{10}$)/, ""));

const normEmail = (raw) => {
  const s = String(raw || "").trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? s : null;
};

/** The contact string a given channel actually addresses. */
function contactFor(channel, person) {
  if (!person) return null;
  if (channel === "email") return normEmail(person.email);
  if (channel === "inapp") return person.email ? normEmail(person.email) : (person.ref || null);
  return normPhone(person.phone);                            // whatsapp | sms
}

/**
 * Email-channel last resort: the person has a phone but no email on file (a
 * website enquiry that only left a number). Look the number up across the
 * masters and the enquiry/booking history and reuse any email we have ever held
 * for it: most authoritative source first, then most recent. Returns a
 * validated address or null.
 *
 * Phones are stored with or without the +91 prefix, so the match is a LIKE on
 * the last ten digits, which catches "+919712992210" and "9712992210" alike.
 */
async function emailByPhone(tenantId, phone) {
  const norm = normPhone(phone);
  if (!norm) return null;
  const last10 = norm.slice(-10);
  if (last10.length < 10) return null;
  const like = { [Op.like]: `%${last10}` };
  const clean = (e) => {
    const n = normEmail(e);
    // never resolve to a placeholder inbox: that would only bounce
    return n && !/@[^@]*\.(local|internal|invalid|test|example)$/i.test(n) ? n : null;
  };

  // Try each source in turn. A model absent from some tenant build must not
  // break the lookup, so each query is guarded.
  const sources = [
    { model: "rider_users", col: "phone" },      // a real account: most authoritative
    { model: "customers", col: "phone" },        // the unified customer master
    { model: "trip_bookings_offline_visitor", col: "phone_number" }, // past enquiry
    { model: "trip_bookings_offline", col: "phone_number" },         // past booking
  ];
  for (const s of sources) {
    const model = models[s.model];
    if (!model) continue;
    try {
      const row = await model.findOne({
        where: { tenant_id: tenantId, [s.col]: like, email: { [Op.ne]: null } },
        order: [["id", "DESC"]],
      });
      const email = row && clean(row.email);
      if (email) return email;
    } catch { /* model shape differs in this build: skip it */ }
  }
  return null;
}

/* --------------------------------------------------------- internal roles */
// An internal role has a natural home (accounts → the accounts role) AND must
// still pass the grant matrix for the emitting module. Both, not either.
const INTERNAL = {
  ops:          { aliases: ["super", "fleetadmin", "clientadmin", "govdesk"] },
  compliance:   { aliases: ["super", "fleetadmin"] },
  accounts:     { aliases: ["super", "accounts"] },
  sales_owner:  { aliases: ["super", "clientadmin"] },
  approver:     { aliases: ["super"] },
  tenant_admin: { admin_only: true },
};
const IS_INTERNAL = (role) => Object.prototype.hasOwnProperty.call(INTERNAL, role);

/** admin_users for an internal role, filtered by what that role may open. */
async function internalUsers(tenantId, role, moduleKey) {
  const spec = INTERNAL[role];
  if (!spec) return [];
  const roles = await models.roles.findAll({ where: { tenant_id: tenantId, status: 1 } });
  let allowedKeys;
  if (spec.admin_only) {
    allowedKeys = roles.filter((r) => r.is_admin).map((r) => r.key);
  } else {
    const grants = moduleKey
      ? await models.role_grants.findAll({ where: { tenant_id: tenantId, module_key: moduleKey } })
      : [];
    const grantedRoleIds = new Set(grants.map((g) => g.role_id));
    allowedKeys = roles
      // is_admin bypasses the matrix by design: it is the way back in.
      .filter((r) => r.is_admin || grantedRoleIds.has(r.id))
      .filter((r) => spec.aliases.includes(r.key))
      .map((r) => r.key);
  }
  if (!allowedKeys.length) return [];
  const users = await models.admin_users.findAll({
    where: { tenant_id: tenantId, status: 1, role_key: { [Op.in]: allowedKeys } },
  });
  return users.map((u) => ({
    name: u.name, email: u.email, phone: u.phone || null, ref: `admin_user:${u.id}`,
  }));
}

/* ------------------------------------------------------------- the masters */
async function fromDriver(tenantId, id) {
  const d = await models.drivers.findOne({ where: { tenant_id: tenantId, id } });
  return d ? [{ name: d.name, phone: d.phone_number, email: null, ref: `driver:${d.id}` }] : [];
}
async function fromVendor(tenantId, id) {
  const v = await models.vendors.findOne({ where: { tenant_id: tenantId, id } });
  return v ? [{ name: v.name, phone: v.phone, email: v.email, ref: `vendor:${v.id}` }] : [];
}
async function fromCustomer(tenantId, id) {
  const c = await models.customers.findOne({ where: { tenant_id: tenantId, id } });
  return c ? [{ name: c.name, phone: c.phone, email: c.email, ref: `customer:${c.id}` }] : [];
}
/** Named contacts on a customer, by their role on the account. */
async function fromCustomerContacts(tenantId, customerId, roleName) {
  if (!customerId) return [];
  const where = { tenant_id: tenantId, customer_id: customerId, status: 1 };
  if (roleName) where.role = roleName;
  const rows = await models.customer_contacts.findAll({ where });
  return rows.map((r) => ({ name: r.name, phone: r.phone, email: r.email, ref: `customer_contact:${r.id}` }));
}

/**
 * Resolve one role to zero or more people.
 *
 * @param opts.hints  ids the producer already knows (driver_id, customer_id, …)
 * @param opts.direct { role: {name, phone, email} }: an explicit contact for a
 *                    role that has no master row yet (website enquiries)
 */
async function resolve(tenantId, role, opts = {}) {
  const hints = opts.hints || {};
  let direct = (opts.direct || {})[role];
  // QA-2026-11: some producers pass ONE role-less contact ({ phone } or
  // { name, phone }: the rental and ETMS OTP / boarding paths). It belongs to
  // the event's first (primary) role; before this it resolved to nobody.
  const d = opts.direct || {};
  if (!direct && opts.primary && (typeof d.phone === "string" || typeof d.email === "string")) {
    direct = { name: typeof d.name === "string" ? d.name : null, phone: d.phone || null, email: d.email || null, ref: d.ref || null };
  }
  if (typeof direct === "string") direct = direct.includes("@") ? { email: direct } : { phone: direct };
  if (direct) {
    const list = Array.isArray(direct) ? direct : [direct];
    return list.filter(Boolean).map((p) => ({
      name: p.name || null, phone: p.phone || null, email: p.email || null,
      ref: p.ref || `direct:${role}`,
    }));
  }

  if (IS_INTERNAL(role)) return internalUsers(tenantId, role, opts.module_key);

  switch (role) {
    case "driver":       return hints.driver_id ? fromDriver(tenantId, hints.driver_id) : [];
    case "vendor":       return hints.vendor_id ? fromVendor(tenantId, hints.vendor_id) : [];
    case "customer":     return hints.customer_id ? fromCustomer(tenantId, hints.customer_id) : [];
    case "guest":
    case "traveller":    return hints.customer_id ? fromCustomerContacts(tenantId, hints.customer_id, "guest") : [];
    case "travel_desk":  return fromCustomerContacts(tenantId, hints.customer_id, "travel_desk");
    case "dept_officer": return fromCustomerContacts(tenantId, hints.customer_id, "officer");
    case "claimant":
    case "requester":
    case "uploader":
    case "invited_user":
      // Person-of-the-moment roles: whoever the producer is acting on. Always a
      // direct contact: there is no master to ask.
      return [];
    case "employee":
    case "emergency_contact":
      // Employee Master lands in Phase D. Catalogued now so the templates and
      // rules exist; resolving to nobody today is recorded, not hidden.
      return [];
    default:
      return [];
  }
}

module.exports = {
  resolve, contactFor, emailByPhone, normPhone, normEmail, IS_INTERNAL, INTERNAL,
  DEMO_PHONE_PREFIX, isDemoPhone,
};
