"use strict";
/**
 * Rental identity layer: identity + vehicle verification, and customer 360.
 *
 * ONE adapter interface, many providers. The `mock` provider returns plausible
 * verified results for development; a real Aadhaar/DigiLocker, DL (Parivahan),
 * PAN or RC (VAHAN) provider is a drop-in that returns the same normalized
 * shape. Raw Aadhaar is never stored: only a masked value and a reference. Set
 * IDENTITY_PROVIDER in config to switch; keys come from env, never hardcoded.
 */
const { Op } = require("sequelize");
const { models } = require("../db");
const ops = require("./rental-ops");

const maskAadhaar = (n) => { const s = String(n || "").replace(/\s/g, ""); return s.length >= 4 ? "XXXX XXXX " + s.slice(-4) : "XXXX"; };
const ref = (p) => p.toUpperCase() + "-" + Date.now().toString(36).toUpperCase();

// ---------------------------------------------------------------- adapters
const ADAPTERS = {
  mock: {
    async aadhaar({ number, name }) { return { ok: true, masked_id: maskAadhaar(number), ref_no: ref("aad"), result: { name_match: !!name, source: "mock-digilocker" } }; },
    async dl({ number, dob }) { return { ok: true, masked_id: number ? String(number).slice(-6) : null, ref_no: ref("dl"), result: { valid: true, class: "LMV", expiry: "2031-05-20", source: "mock-parivahan" } }; },
    async pan({ number, name }) { return { ok: true, masked_id: number ? String(number).slice(0, 5) + "XXXXX" : null, ref_no: ref("pan"), result: { name_match: !!name, source: "mock-pan" } }; },
    async rc({ number }) { return { ok: true, masked_id: number || null, ref_no: ref("rc"), result: { owner: "on record", fuel: "Petrol", rc_valid: true, insurance: "2030-06-30", puc: "2027-06-30", fitness: "2030-09-30", source: "mock-vahan" } }; },
  },
};
function provider() { return process.env.IDENTITY_PROVIDER || "mock"; }
function adapter() { return ADAPTERS[provider()] || ADAPTERS.mock; }

async function runCheck({ tenantId, subjectType, subjectId, kind, input, actor }) {
  const fn = adapter()[kind];
  if (!fn) throw new ops.OpError(400, "BAD_KIND", "unknown check kind");
  let out;
  try { out = await fn(input || {}); }
  catch (e) { out = { ok: false, result: { error: e.message } }; }
  const row = await models.rental_identity_checks.create({
    tenant_id: tenantId, subject_type: subjectType, subject_id: subjectId, kind, provider: provider(),
    status: out.ok ? "verified" : "failed", ref_no: out.ref_no || null, masked_id: out.masked_id || null, result: out.result || null,
  });
  // Reflect into the customer's KYC ONLY for a real provider (ported from Yug P0,
  // 5c5120b). The mock provider returns a plausible "verified" with a fixed
  // future expiry; writing that would mark an unchecked licence as verified and
  // defeat the expiry gate at handover. A mock check is still recorded above for
  // the audit trail. Real providers (DigiLocker / Parivahan / VAHAN) reflect.
  if (out.ok && subjectType === "customer" && provider() !== "mock") {
    const kyc = await models.rental_customer_kyc.findOne({ where: { tenant_id: tenantId, customer_ref: subjectId } });
    if (kyc) {
      if (kind === "dl") { kyc.dl_verified = 1; if (out.result?.class) kyc.dl_class = out.result.class; if (out.result?.expiry) kyc.dl_expiry = out.result.expiry; }
      if (kind === "pan" && input?.number) kyc.pan = input.number;
      await kyc.save();
    }
  }
  await ops.audit(tenantId, actor, "rental_identity_check", row.id, kind, null, { status: row.status, provider: provider() });
  return row;
}

async function checksFor({ tenantId, subjectType, subjectId }) {
  return models.rental_identity_checks.findAll({ where: { tenant_id: tenantId, subject_type: subjectType, subject_id: subjectId }, order: [["id", "DESC"]] });
}

// ---------------------------------------------------------------- customer 360
async function searchCustomers({ tenantId, q }) {
  q = String(q || "").trim();
  if (!q) return [];
  const like = { [Op.like]: `%${q}%` };
  const users = await models.rider_users.findAll({ where: { tenant_id: tenantId, [Op.or]: [{ name: like }, { phone: like }, { email: like }] }, limit: 25 });
  const found = new Map(users.map((u) => [u.id, u]));
  // by PAN / DL in kyc
  const kycs = await models.rental_customer_kyc.findAll({ where: { tenant_id: tenantId, [Op.or]: [{ pan: like }, { dl_number: like }] }, limit: 25 });
  if (kycs.length) {
    const more = await models.rider_users.findAll({ where: { tenant_id: tenantId, id: { [Op.in]: kycs.map((k) => k.customer_ref) } } });
    for (const u of more) found.set(u.id, u);
  }
  const ids = [...found.keys()];
  const allKyc = ids.length ? await models.rental_customer_kyc.findAll({ where: { tenant_id: tenantId, customer_ref: { [Op.in]: ids } } }) : [];
  const kBy = Object.fromEntries(allKyc.map((k) => [k.customer_ref, k]));
  const counts = ids.length ? await models.rental_bookings.findAll({ where: { tenant_id: tenantId, customer_ref: { [Op.in]: ids } }, attributes: ["customer_ref"] }) : [];
  const cBy = {}; for (const b of counts) cBy[b.customer_ref] = (cBy[b.customer_ref] || 0) + 1;
  return [...found.values()].map((u) => ({ id: u.id, name: u.name, phone: u.phone, email: u.email, trips: cBy[u.id] || 0, kyc_status: kBy[u.id]?.kyc_status || "none", risk_status: kBy[u.id]?.risk_status || "normal", blacklisted: kBy[u.id]?.risk_status === "blocked" }));
}

async function customer360({ tenantId, customerRef }) {
  const u = await models.rider_users.findOne({ where: { tenant_id: tenantId, id: customerRef } });
  if (!u) throw new ops.OpError(404, "NOT_FOUND", "customer not found");
  const [kyc, bookings, verifications, checks] = await Promise.all([
    models.rental_customer_kyc.findOne({ where: { tenant_id: tenantId, customer_ref: customerRef } }),
    models.rental_bookings.findAll({ where: { tenant_id: tenantId, customer_ref: customerRef }, order: [["pickup_at", "DESC"]], limit: 100 }),
    models.rental_verifications.findAll({ where: { tenant_id: tenantId, subject_type: "customer", subject_id: customerRef } }),
    models.rental_identity_checks.findAll({ where: { tenant_id: tenantId, subject_type: "customer", subject_id: customerRef }, order: [["id", "DESC"]] }),
  ]);
  const vehIds = [...new Set(bookings.map((b) => b.vehicle_id))];
  const vehs = vehIds.length ? await models.fleet_vehicles.findAll({ where: { tenant_id: tenantId, id: { [Op.in]: vehIds } } }) : [];
  const vBy = Object.fromEntries(vehs.map((v) => [v.id, v.registration_number]));
  const trips = bookings.map((b) => ({ id: b.id, booking_no: b.booking_no, vehicle: vBy[b.vehicle_id] || ("#" + b.vehicle_id), pickup_at: b.pickup_at, return_at: b.return_at, status: b.status, total: b.total != null ? Number(b.total) : null }));
  const late = bookings.filter((b) => b.status === "overdue").length;
  return {
    customer: { id: u.id, name: u.name, phone: u.phone, email: u.email },
    kyc: kyc ? { dl_number: kyc.dl_number, dl_class: kyc.dl_class, dl_expiry: kyc.dl_expiry, dl_verified: !!kyc.dl_verified, pan: kyc.pan, kyc_status: kyc.kyc_status, risk_status: kyc.risk_status, city: kyc.city, state: kyc.state } : null,
    blacklisted: kyc?.risk_status === "blocked",
    stats: { trips: bookings.length, completed: bookings.filter((b) => b.status === "completed").length, overdue_history: late, spend: trips.reduce((s, t) => s + (t.total || 0), 0) },
    trips, verifications, identity_checks: checks,
  };
}

async function setBlacklist({ tenantId, customerRef, blocked, reason, actor }) {
  let kyc = await models.rental_customer_kyc.findOne({ where: { tenant_id: tenantId, customer_ref: customerRef } });
  if (!kyc) kyc = await models.rental_customer_kyc.create({ tenant_id: tenantId, customer_ref: customerRef });
  kyc.risk_status = blocked ? "blocked" : "normal"; if (blocked && reason) kyc.address = kyc.address; await kyc.save();
  await ops.audit(tenantId, actor, "rental_customer", customerRef, blocked ? "blacklist" : "unblacklist", null, { reason });
  return { customer_ref: customerRef, blacklisted: blocked };
}

module.exports = { provider, runCheck, checksFor, searchCustomers, customer360, setBlacklist, ADAPTERS };
