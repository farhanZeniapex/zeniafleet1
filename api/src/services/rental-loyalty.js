"use strict";
/**
 * Rental growth: loyalty and referral codes (default 5% and 10%, per-tenant
 * settings), abuse controls and the give-away
 * report, plus the two growth alerts (duplicate booking, vendor no-show).
 * Every code is single-purpose and every redemption becomes a bill line, so
 * finance always sees exactly what was given away and why.
 */
const { Op } = require("sequelize");
const { models } = require("../db");
const ops = require("./rental-ops");
const gps = require("./rental-gps");

const LOYALTY_PCT = 5, REFERRAL_PCT = 10, VALID_DAYS = 90; // defaults; a tenant overrides them in rental settings

/** This tenant's growth settings: flags.loyalty_pct / referral_pct / code_valid_days / code_prefix. */
async function growth(tenantId) {
  let f = {};
  try { const cfg = await require("./rental-config").getConfig(tenantId); f = cfg.flags || {}; } catch (_) { /* defaults */ }
  let prefix = String(f.code_prefix || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  if (!prefix) {
    const t = await models.tenants.findByPk(tenantId).catch(() => null);
    prefix = String((t && (t.slug || t.name)) || "RNT").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3) || "RNT";
  }
  const num = (v, d) => (Number(v) > 0 ? Number(v) : d);
  return { prefix, loyaltyPct: num(f.loyalty_pct, LOYALTY_PCT), referralPct: num(f.referral_pct, REFERRAL_PCT), validDays: num(f.code_valid_days, VALID_DAYS) };
}
const r2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
const rand = (n = 4) => { const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; let s = ""; for (let i = 0; i < n; i++) s += a[Math.floor(Math.random() * a.length)]; return s; };
const addDays = (d) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

async function uniqueCode(tenantId, prefix) { for (let i = 0; i < 8; i++) { const c = prefix + rand(4); if (!(await models.rental_loyalty_codes.findOne({ where: { tenant_id: tenantId, code: c } }))) return c; } return prefix + rand(6); }

// ---------------------------------------------------------------- referral identity
async function getOrCreateReferral({ tenantId, customerRef }) {
  let row = await models.rental_referrals.findOne({ where: { tenant_id: tenantId, customer_ref: customerRef } });
  if (!row) {
    const g = await growth(tenantId);
    let code; for (let i = 0; i < 8; i++) { code = g.prefix + rand(5); if (!(await models.rental_referrals.findOne({ where: { tenant_id: tenantId, referral_code: code } }))) break; }
    row = await models.rental_referrals.create({ tenant_id: tenantId, customer_ref: customerRef, referral_code: code });
  }
  return row;
}

async function applyReferralAtSignup({ tenantId, customerRef, code, actor }) {
  code = String(code || "").trim().toUpperCase();
  if (!code) throw new ops.OpError(400, "NO_CODE", "referral code required");
  const owner = await models.rental_referrals.findOne({ where: { tenant_id: tenantId, referral_code: code } });
  if (!owner) throw new ops.OpError(404, "BAD_CODE", "invalid referral code");
  if (owner.customer_ref === customerRef) throw new ops.OpError(400, "SELF", "you cannot refer yourself");
  const mine = await getOrCreateReferral({ tenantId, customerRef });
  if (mine.referred_by_code) throw new ops.OpError(409, "ALREADY", "a referral is already applied to this account");
  // referee has any booking already? no referral for existing customers
  const priorBookings = await models.rental_bookings.count({ where: { tenant_id: tenantId, customer_ref: customerRef, status: { [Op.notIn]: ["draft", "cancelled", "no_show"] } } });
  if (priorBookings > 0) throw new ops.OpError(409, "NOT_NEW", "referral applies only before the first booking");
  mine.referred_by_code = code; mine.referred_by_customer = owner.customer_ref; mine.reward_status = "pending"; await mine.save();
  // issue the referee a referral code for their first booking
  const g = await growth(tenantId);
  const c = await models.rental_loyalty_codes.create({ tenant_id: tenantId, code: await uniqueCode(tenantId, "REF"), kind: "referral", customer_ref: customerRef, pct: g.referralPct, status: "active", valid_till: addDays(g.validDays) });
  await ops.audit(tenantId, actor, "rental_referral", customerRef, "apply", null, { code, referrer: owner.customer_ref });
  return { applied: true, referral_discount_code: c.code, pct: g.referralPct };
}

// ---------------------------------------------------------------- loyalty issue on completion
async function issueLoyalty({ tenantId, customerRef, bookingId, actor }) {
  if (!customerRef) return null;
  const g = await growth(tenantId);
  if (!(g.loyaltyPct > 0)) return null;
  // one code per completed booking: a replayed "completed" transition never issues twice
  if (bookingId) { const prior = await models.rental_loyalty_codes.findOne({ where: { tenant_id: tenantId, kind: "loyalty", issued_for_booking: bookingId } }); if (prior) return prior; }
  const c = await models.rental_loyalty_codes.create({ tenant_id: tenantId, code: await uniqueCode(tenantId, `${g.prefix}${g.loyaltyPct}-`), kind: "loyalty", customer_ref: customerRef, pct: g.loyaltyPct, status: "active", issued_for_booking: bookingId || null, valid_till: addDays(g.validDays) });
  // referral reward: if this customer was referred and this is their first completed booking, reward the referrer
  const mine = await models.rental_referrals.findOne({ where: { tenant_id: tenantId, customer_ref: customerRef } });
  if (mine && mine.referred_by_customer && mine.reward_status === "pending") {
    mine.reward_status = "earned"; mine.reward_pct = g.referralPct; await mine.save();
    await models.rental_loyalty_codes.create({ tenant_id: tenantId, code: await uniqueCode(tenantId, "REW"), kind: "loyalty", customer_ref: mine.referred_by_customer, pct: g.referralPct, status: "active", valid_till: addDays(g.validDays) });
  }
  await ops.audit(tenantId, actor, "rental_loyalty_code", c.id, "issue", null, { code: c.code });
  await ops.fire(tenantId, "rental.loyalty_issued", { customer_ref: customerRef, vars: { code: c.code, pct: String(Number(c.pct)), valid_till: c.valid_till || "" } });
  return c;
}

// ---------------------------------------------------------------- redeem
async function previewCode({ tenantId, code, customerRef, baseFare }) {
  code = String(code || "").trim().toUpperCase();
  const c = await models.rental_loyalty_codes.findOne({ where: { tenant_id: tenantId, code } });
  if (!c) throw new ops.OpError(404, "BAD_CODE", "code not found");
  if (c.status !== "active") throw new ops.OpError(409, "USED", `code is ${c.status}`);
  if (c.customer_ref && customerRef && c.customer_ref !== customerRef) throw new ops.OpError(403, "NOT_YOURS", "this code belongs to another customer");
  if (c.valid_till && new Date(c.valid_till) < new Date()) { c.status = "expired"; await c.save(); throw new ops.OpError(409, "EXPIRED", "code has expired"); }
  const discount = r2(Number(baseFare || 0) * Number(c.pct) / 100);
  return { code: c.code, kind: c.kind, pct: Number(c.pct), discount, base_fare: r2(baseFare) };
}
async function redeem({ tenantId, code, customerRef, bookingId, baseFare, actor }) {
  const pv = await previewCode({ tenantId, code, customerRef, baseFare });
  const c = await models.rental_loyalty_codes.findOne({ where: { tenant_id: tenantId, code: pv.code } });
  c.status = "used"; c.used_booking = bookingId || null; c.used_at = new Date(); await c.save();
  await ops.audit(tenantId, actor, "rental_loyalty_code", c.id, "redeem", null, { booking_id: bookingId, discount: pv.discount });
  return pv;
}
async function voidCode({ tenantId, code, actor }) {
  const c = await models.rental_loyalty_codes.findOne({ where: { tenant_id: tenantId, code: String(code).toUpperCase() } });
  if (!c) throw new ops.OpError(404, "NOT_FOUND", "code not found");
  c.status = "void"; await c.save(); return c;
}

// ---------------------------------------------------------------- report
async function report({ tenantId }) {
  const codes = await models.rental_loyalty_codes.findAll({ where: { tenant_id: tenantId } });
  const by = (k) => codes.filter((c) => c.status === k).length;
  const used = codes.filter((c) => c.status === "used");
  const referrals = await models.rental_referrals.count({ where: { tenant_id: tenantId, referred_by_code: { [Op.ne]: null } } });
  const rewarded = await models.rental_referrals.count({ where: { tenant_id: tenantId, reward_status: { [Op.in]: ["earned", "paid"] } } });
  return {
    totals: { issued: codes.length, active: by("active"), used: used.length, void: by("void"), expired: by("expired") },
    by_kind: { loyalty: codes.filter((c) => c.kind === "loyalty").length, referral: codes.filter((c) => c.kind === "referral").length },
    referrals: { applied: referrals, rewarded },
    recent: codes.sort((a, b) => b.id - a.id).slice(0, 50).map((c) => ({ code: c.code, kind: c.kind, pct: Number(c.pct), status: c.status, customer_ref: c.customer_ref, valid_till: c.valid_till, used_at: c.used_at })),
  };
}

// ---------------------------------------------------------------- growth alerts
async function checkDuplicateBooking({ tenantId, customerRef, vehicleId, pickupAt, returnAt, actor }) {
  const ms = (d) => new Date(d).getTime();
  const p = ms(pickupAt), r = ms(returnAt);
  const active = ["confirmed", "ready", "handover", "active", "extension_requested", "overdue"];
  const rows = await models.rental_bookings.findAll({ where: { tenant_id: tenantId, status: { [Op.in]: active }, [Op.or]: [{ customer_ref: customerRef }, { vehicle_id: vehicleId }] } });
  const clash = rows.find((b) => ms(b.pickup_at) < r && p < ms(b.return_at));
  if (clash) { await gps.raiseAlert({ tenantId, vehicleId, bookingId: clash.id, kind: "duplicate_booking", severity: "high", detail: `overlaps booking ${clash.booking_no || "#" + clash.id}` }); return { duplicate: true, clash_booking_id: clash.id }; }
  return { duplicate: false };
}
async function vendorNoShow({ tenantId, pushId, actor }) {
  const push = await models.rental_duty_push.findOne({ where: { tenant_id: tenantId, id: pushId } });
  if (!push || !push.assigned_vendor_id) throw new ops.OpError(400, "NO_VENDOR", "no vendor assigned to this duty");
  const v = await models.vendors.findOne({ where: { tenant_id: tenantId, id: push.assigned_vendor_id } });
  const p = await models.rental_partners.findOne({ where: { tenant_id: tenantId, vendor_id: push.assigned_vendor_id } });
  if (p) { p.no_shows = (p.no_shows || 0) + 1; p.reliability_score = Math.max(0, Number(p.reliability_score) - 10); p.updated_at = new Date(); await p.save(); }
  await gps.raiseAlert({ tenantId, kind: "vendor_no_show", severity: "high", detail: `partner ${v?.name || push.assigned_vendor_id} no-show on duty #${pushId}` });
  await ops.audit(tenantId, actor, "rental_partner", push.assigned_vendor_id, "no_show", null, { push_id: pushId });
  return { vendor_id: push.assigned_vendor_id, reliability_score: p ? Number(p.reliability_score) : null };
}

module.exports = { LOYALTY_PCT, REFERRAL_PCT, growth, getOrCreateReferral, applyReferralAtSignup, issueLoyalty, previewCode, redeem, voidCode, report, checkDuplicateBooking, vendorNoShow };
