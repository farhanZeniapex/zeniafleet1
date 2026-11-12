"use strict";
/**
 * Rental partner network (the vendor economy): partner onboarding, the running
 * wallet, the duty push (first accept wins) and the settlement run. The wallet
 * is the source of truth: every commission, share, deduction, top-up and payout
 * is one ledger line with the running balance, and duty eligibility reads that
 * balance.
 *
 * A partner is a row in the SHARED Vendor Master (`vendors`: name, phone,
 * GSTIN, PAN, bank, TDS) plus a `rental_partners` row (network approval, fleet
 * size, reliability). A business that already supplies corporate or ETMS cabs
 * joins the rental network as the SAME vendor, so it keeps one vendor code, one
 * bank account and one TDS profile across the platform. Every `vendor_id` in
 * this file (wallet, ledger, duty offers, fleet_vehicles.vendor_id) is a
 * vendors.id.
 */
const { Op } = require("sequelize");
const { models, sequelize } = require("../db");
const ops = require("./rental-ops");
const { normalisePhone } = require("../phone");

const r2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
const ACCEPT_WINDOW_MIN = 10;
const DEFAULT_COMMISSION_PCT = 20;
const DEFAULT_MIN_BALANCE = 1500;

// master fields a partner application may fill (blanks only on an existing vendor)
const MASTER_FIELDS = ["email", "city", "state", "address", "gstin", "pan", "bank_account", "bank_ifsc", "bank_name"];

/** One partner as the rental screens show it: master identity + network profile + wallet. */
function partnerView(v, p, w) {
  return {
    id: v.id, vendor_id: v.id, vendor_code: v.vendor_code, name: v.name, owner_name: p ? p.owner_name : null,
    phone: v.phone, email: v.email, city: v.city, state: v.state, address: v.address,
    gstin: v.gstin, pan: v.pan, bank_name: v.bank_name, bank_account: v.bank_account, bank_ifsc: v.bank_ifsc,
    vendor_type: v.vendor_type, vendor_status: v.vendor_status,
    status: p ? p.status : "not_joined", num_cabs: p ? p.num_cabs : null,
    reliability_score: p ? Number(p.reliability_score) : null, no_shows: p ? p.no_shows : 0,
    approved_at: p ? p.approved_at : null, notes: p ? p.notes : null, created_at: p ? p.created_at : v.created_at,
    wallet: w ? { balance: Number(w.balance), min_balance: Number(w.min_balance) } : { balance: 0, min_balance: DEFAULT_MIN_BALANCE },
  };
}

// ---------------------------------------------------------------- wallet
async function getWallet({ tenantId, vendorId, transaction }) {
  const [w] = await models.rental_vendor_wallet.findOrCreate({
    where: { tenant_id: tenantId, vendor_id: vendorId },
    defaults: { tenant_id: tenantId, vendor_id: vendorId, balance: 0, min_balance: DEFAULT_MIN_BALANCE }, transaction,
  });
  return w;
}

async function postLedger({ tenantId, vendorId, bookingId, entryType, direction, amount, ref, note, runId, actor }) {
  amount = r2(amount);
  return sequelize.transaction(async (t) => {
    const w = await models.rental_vendor_wallet.findOne({ where: { tenant_id: tenantId, vendor_id: vendorId }, transaction: t, lock: t.LOCK.UPDATE })
      || await getWallet({ tenantId, vendorId, transaction: t });
    const bal = r2(Number(w.balance) + (direction === "credit" ? amount : -amount));
    w.balance = bal; w.updated_at = new Date(); await w.save({ transaction: t });
    const row = await models.rental_wallet_ledger.create({
      tenant_id: tenantId, vendor_id: vendorId, booking_id: bookingId || null, entry_type: entryType, direction,
      amount, balance_after: bal, ref: ref || null, note: note || null, run_id: runId || null,
      created_by: actor?.id != null ? String(actor.id) : null,
    }, { transaction: t });
    return { ledger: row, balance: bal };
  });
}

async function topUp({ tenantId, vendorId, amount, ref, actor }) {
  if (!(Number(amount) > 0)) throw new ops.OpError(400, "BAD_AMOUNT", "top-up must be positive");
  const r = await postLedger({ tenantId, vendorId, entryType: "top_up", direction: "credit", amount, ref, note: "Wallet top-up", actor });
  await ops.audit(tenantId, actor, "rental_vendor_wallet", vendorId, "top_up", null, { amount, balance: r.balance });
  return r;
}
async function adjust({ tenantId, vendorId, amount, direction, note, actor }) {
  return postLedger({ tenantId, vendorId, entryType: "adjustment", direction, amount, note, actor });
}
async function walletLedger({ tenantId, vendorId, limit = 200 }) {
  const w = await getWallet({ tenantId, vendorId });
  const rows = await models.rental_wallet_ledger.findAll({ where: { tenant_id: tenantId, vendor_id: vendorId }, order: [["id", "DESC"]], limit: Math.min(500, limit) });
  return { wallet: w, entries: rows };
}

// ---------------------------------------------------------------- onboarding
/**
 * Join a business to the partner network. An existing Vendor Master row with
 * the same mobile number is REUSED (blank master fields are filled, nothing is
 * overwritten); otherwise a new master vendor is created, on hold until the
 * network approves it.
 */
async function onboardVendor({ tenantId, fields = {}, actor }) {
  if (!fields.name || !fields.phone) throw new ops.OpError(400, "BAD_REQUEST", "name and phone are required");
  const ph = normalisePhone(fields.phone);
  if (!ph.ok || !ph.value) throw new ops.OpError(400, "BAD_PHONE", ph.message || "a valid 10 digit mobile number is required");
  let v = await models.vendors.findOne({ where: { tenant_id: tenantId, phone: ph.value } });
  let created = false;
  if (v) {
    let touched = false;
    for (const f of MASTER_FIELDS) if (!v[f] && fields[f]) { v[f] = fields[f]; touched = true; }
    if (touched) { v.updated_at = new Date(); await v.save(); }
  } else {
    const count = await models.vendors.count({ where: { tenant_id: tenantId } });
    const data = { tenant_id: tenantId, name: String(fields.name).trim(), phone: ph.value, vendor_type: fields.vendor_type || "cab_supplier", vendor_status: "on_hold", status: 1, notes: "Joined through the rental partner network" };
    for (const f of MASTER_FIELDS) if (fields[f]) data[f] = fields[f];
    data.vendor_code = `VND-${String(count + 1).padStart(3, "0")}`;
    v = await models.vendors.create(data);
    created = true;
  }
  const dup = await models.rental_partners.findOne({ where: { tenant_id: tenantId, vendor_id: v.id } });
  if (dup) throw new ops.OpError(409, "DUPLICATE", `${v.name} is already in the partner network (${dup.status})`);
  const p = await models.rental_partners.create({
    tenant_id: tenantId, vendor_id: v.id, owner_name: fields.owner_name || null,
    num_cabs: fields.num_cabs != null && fields.num_cabs !== "" ? Number(fields.num_cabs) : null, status: "pending",
  });
  const w = await getWallet({ tenantId, vendorId: v.id });
  await ops.audit(tenantId, actor, "rental_partner", v.id, "onboard", null, { vendor_id: v.id, reused_master: !created });
  if (created) {
    // the same event the Vendor Master fires, so its templates reach rental partners too
    try {
      await require("./notify").emit({ tenantId }, "core.vendor_onboarded", {
        entity: { type: "vendor", id: v.id }, hints: { vendor_id: v.id },
        vars: { vendor_name: v.name, vendor_code: v.vendor_code, city: v.city || "", pay_day: v.pay_day || "-", portal_link: "" },
      });
    } catch (_) { /* messaging never blocks onboarding */ }
  }
  return { ...partnerView(v, p, w), reused_master: !created };
}

async function decideVendor({ tenantId, vendorId, approve, reason, actor }) {
  const p = await models.rental_partners.findOne({ where: { tenant_id: tenantId, vendor_id: vendorId } });
  if (!p) throw new ops.OpError(404, "NOT_FOUND", "this vendor has not joined the partner network");
  const v = await models.vendors.findOne({ where: { tenant_id: tenantId, id: vendorId } });
  if (!v) throw new ops.OpError(404, "NOT_FOUND", "vendor not found in the Vendor Master");
  p.status = approve ? "approved" : "rejected"; p.approved_by = actor?.id != null ? String(actor.id) : null; p.approved_at = new Date();
  if (!approve && reason) p.notes = String(reason).slice(0, 300);
  p.updated_at = new Date(); await p.save();
  // an applicant is on hold in the master until the network approves it
  if (approve && v.vendor_status === "on_hold") { v.vendor_status = "active"; v.updated_at = new Date(); await v.save(); }
  await ops.audit(tenantId, actor, "rental_partner", v.id, approve ? "approve" : "reject", null, { status: p.status });
  await ops.fire(tenantId, approve ? "rental.partner_approved" : "rental.partner_rejected", { vars: { vendor_name: v.name, vendor_code: v.vendor_code || "" }, hints: { vendor_id: v.id } });
  const w = await getWallet({ tenantId, vendorId: v.id });
  return partnerView(v, p, w);
}

async function listVendors({ tenantId, status, city }) {
  const pWhere = { tenant_id: tenantId };
  if (status) pWhere.status = status;
  const partners = await models.rental_partners.findAll({ where: pWhere, order: [["id", "DESC"]] });
  const ids = partners.map((p) => p.vendor_id);
  if (!ids.length) return [];
  const vWhere = { tenant_id: tenantId, id: { [Op.in]: ids } };
  if (city) vWhere.city = city;
  const [vendors, wallets] = await Promise.all([
    models.vendors.findAll({ where: vWhere }),
    models.rental_vendor_wallet.findAll({ where: { tenant_id: tenantId, vendor_id: { [Op.in]: ids } } }),
  ]);
  const vBy = Object.fromEntries(vendors.map((v) => [v.id, v]));
  const wBy = Object.fromEntries(wallets.map((w) => [w.vendor_id, w]));
  return partners.filter((p) => vBy[p.vendor_id]).map((p) => partnerView(vBy[p.vendor_id], p, wBy[p.vendor_id]));
}

/** Master vendors that could join the network (not a partner yet), for a picker. */
async function joinableVendors({ tenantId, q }) {
  const members = await models.rental_partners.findAll({ where: { tenant_id: tenantId }, attributes: ["vendor_id"] });
  const taken = new Set(members.map((m) => m.vendor_id));
  const where = { tenant_id: tenantId, status: 1 };
  if (q) { const like = { [Op.like]: `%${String(q).trim()}%` }; where[Op.or] = [{ name: like }, { phone: like }, { vendor_code: like }, { city: like }]; }
  const rows = await models.vendors.findAll({ where, order: [["name", "ASC"]], limit: 50 });
  return rows.filter((v) => !taken.has(v.id)).map((v) => ({ id: v.id, vendor_code: v.vendor_code, name: v.name, phone: v.phone, city: v.city, vendor_type: v.vendor_type, vendor_status: v.vendor_status }));
}

// ---------------------------------------------------------------- trip push
async function eligibleVendors({ tenantId, city }) {
  const partners = await models.rental_partners.findAll({ where: { tenant_id: tenantId, status: "approved" } });
  const ids = partners.map((p) => p.vendor_id);
  if (!ids.length) return [];
  const vWhere = { tenant_id: tenantId, id: { [Op.in]: ids }, status: 1, vendor_status: { [Op.ne]: "on_hold" } };
  if (city) vWhere.city = city;
  const [vendors, wallets] = await Promise.all([
    models.vendors.findAll({ where: vWhere }),
    models.rental_vendor_wallet.findAll({ where: { tenant_id: tenantId, vendor_id: { [Op.in]: ids } } }),
  ]);
  const wBy = Object.fromEntries(wallets.map((w) => [w.vendor_id, w]));
  const pBy = Object.fromEntries(partners.map((p) => [p.vendor_id, p]));
  return vendors.map((v) => {
    const w = wBy[v.id]; const bal = w ? Number(w.balance) : 0; const min = w ? Number(w.min_balance) : DEFAULT_MIN_BALANCE;
    return { vendor: v, partner: pBy[v.id], balance: bal, min_balance: min, eligible: bal >= min };
  });
}

async function createPush({ tenantId, bookingId, locationId, city, vehicleClass, pickupAt, returnAt, vendorRate, actor }) {
  const cands = await eligibleVendors({ tenantId, city });
  const push = await models.rental_duty_push.create({
    tenant_id: tenantId, booking_id: bookingId || null, location_id: locationId || null, city: city || null,
    vehicle_class: vehicleClass || null, pickup_at: pickupAt || null, return_at: returnAt || null, vendor_rate: vendorRate || null,
    status: "open", accept_deadline: new Date(Date.now() + ACCEPT_WINDOW_MIN * 60000), notified_count: cands.length,
    created_by: actor?.id != null ? String(actor.id) : null,
  });
  for (const c of cands) {
    await models.rental_duty_offers.create({ tenant_id: tenantId, push_id: push.id, vendor_id: c.vendor.id, state: "notified", eligible: c.eligible ? 1 : 0 });
  }
  const when = (d) => (d ? new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
  for (const c of cands.filter((x) => x.eligible)) {
    await ops.fire(tenantId, "rental.duty_push", { hints: { vendor_id: c.vendor.id }, entity: { type: "rental_duty_push", id: push.id }, vars: { vendor_name: c.vendor.name, city: city || "", vehicle_class: vehicleClass || "", pickup_at: when(pickupAt), return_at: when(returnAt), vendor_rate: vendorRate != null ? Number(vendorRate).toLocaleString("en-IN") : "", accept_minutes: String(ACCEPT_WINDOW_MIN) } });
  }
  await ops.audit(tenantId, actor, "rental_duty_push", push.id, "create", null, { city, notified: cands.length });
  return { push, notified: cands.length, eligible: cands.filter((c) => c.eligible).length };
}

async function acceptPush({ tenantId, pushId, vendorId }) {
  return sequelize.transaction(async (t) => {
    const push = await models.rental_duty_push.findOne({ where: { tenant_id: tenantId, id: pushId }, transaction: t, lock: t.LOCK.UPDATE });
    if (!push) throw new ops.OpError(404, "NOT_FOUND", "duty not found");
    if (push.status !== "open") throw new ops.OpError(409, "TAKEN", "this duty is no longer open");
    if (push.accept_deadline && new Date(push.accept_deadline) < new Date()) { push.status = "expired"; await push.save({ transaction: t }); throw new ops.OpError(409, "EXPIRED", "the accept window has closed"); }
    const offer = await models.rental_duty_offers.findOne({ where: { tenant_id: tenantId, push_id: pushId, vendor_id: vendorId }, transaction: t });
    if (!offer) throw new ops.OpError(403, "NOT_INVITED", "this partner was not offered the duty");
    if (!offer.eligible) throw new ops.OpError(402, "INELIGIBLE", "top up the wallet to accept");
    push.status = "assigned"; push.assigned_vendor_id = vendorId; push.assigned_at = new Date(); await push.save({ transaction: t });
    offer.state = "accepted"; offer.responded_at = new Date(); await offer.save({ transaction: t });
    await models.rental_duty_offers.update({ state: "lost" }, { where: { tenant_id: tenantId, push_id: pushId, vendor_id: { [Op.ne]: vendorId }, state: "notified" }, transaction: t });
    if (push.booking_id) await models.rental_bookings.update({ notes: sequelize.literal("CONCAT(COALESCE(notes,''),' [partner#" + Number(vendorId) + "]')") }, { where: { tenant_id: tenantId, id: push.booking_id }, transaction: t }).catch(() => {});
    return { push, vendor_id: vendorId };
  });
}

async function expirePushes({ tenantId }) {
  const due = await models.rental_duty_push.findAll({ where: { tenant_id: tenantId, status: "open", accept_deadline: { [Op.lt]: new Date() } } });
  for (const p of due) { p.status = "expired"; await p.save(); await models.rental_duty_offers.update({ state: "expired" }, { where: { tenant_id: tenantId, push_id: p.id, state: "notified" } }); }
  return { expired: due.length };
}

// ---------------------------------------------------------------- close duty -> wallet
async function closeDutyWallet({ tenantId, bookingId, vendorId, collectedBy, customerBill, commissionPct, actor }) {
  const pct = commissionPct != null ? Number(commissionPct) : DEFAULT_COMMISSION_PCT;
  const bill = r2(customerBill);
  const commission = r2(bill * pct / 100);
  const vendorShare = r2(bill - commission);
  let out;
  if (collectedBy === "vendor") out = await postLedger({ tenantId, vendorId, bookingId, entryType: "commission", direction: "debit", amount: commission, note: `Commission ${pct}% on ${bill}`, actor });
  else out = await postLedger({ tenantId, vendorId, bookingId, entryType: "vendor_share", direction: "credit", amount: vendorShare, note: `Partner share on ${bill}`, actor });
  return { collected_by: collectedBy, bill, commission, vendor_share: vendorShare, balance: out.balance };
}

async function deductFromVendor({ tenantId, vendorId, bookingId, amount, note, actor }) {
  return postLedger({ tenantId, vendorId, bookingId, entryType: "deduction", direction: "debit", amount, note, actor });
}

// ---------------------------------------------------------------- settlement run
async function settlementRun({ tenantId, actor }) {
  const wallets = await models.rental_vendor_wallet.findAll({ where: { tenant_id: tenantId } });
  const run = await models.rental_settlement_runs.create({ tenant_id: tenantId, created_by: actor?.id != null ? String(actor.id) : null });
  let paid = 0, paidTot = 0, dem = 0, demTot = 0;
  for (const w of wallets) {
    const bal = Number(w.balance), min = Number(w.min_balance);
    if (bal > min) { const payout = r2(bal - min); await postLedger({ tenantId, vendorId: w.vendor_id, entryType: "payout", direction: "debit", amount: payout, note: "Settlement payout", runId: run.id, actor }); paid++; paidTot += payout; }
    else if (bal < 0) { dem++; demTot += -bal; }
  }
  run.vendors_paid = paid; run.total_paid = r2(paidTot); run.vendors_demand = dem; run.total_demand = r2(demTot); await run.save();
  await ops.audit(tenantId, actor, "rental_settlement_run", run.id, "run", null, { paid, paidTot, dem, demTot });
  return run;
}
async function listRuns({ tenantId }) { return models.rental_settlement_runs.findAll({ where: { tenant_id: tenantId }, order: [["id", "DESC"]], limit: 100 }); }
async function vendorStatement({ tenantId, vendorId }) { return walletLedger({ tenantId, vendorId }); }

// ---------------------------------------------------------------- partner app sign-in (door mounted later)
// Audience "rven" keeps a rental partner token apart from the ETMS vendor
// portal's "ven" tokens, which share the same signing secret.
const jwt = require("jsonwebtoken");
const SECRET = process.env.JWT_SECRET || "change-me-local-only";
const OTP_TTL = 300;

async function venRequestOtp({ tenantId, phone }) {
  const ph = normalisePhone(phone);
  if (!tenantId || !ph.ok || !ph.value) throw new ops.OpError(400, "BAD_REQUEST", "tenant and a valid mobile number are required");
  const v = await models.vendors.findOne({ where: { tenant_id: tenantId, phone: ph.value } });
  const p = v ? await models.rental_partners.findOne({ where: { tenant_id: tenantId, vendor_id: v.id } }) : null;
  const out = { ttl_secs: OTP_TTL };
  if (v && p) {
    // QA-2026-11 P0-11: shared 6-digit hashed, attempt-capped OTP
    const code = await require("./etms-ops").issueAppOtp({ tenantId, role: "rven", phone: ph.value, identityId: v.id, ttlSecs: OTP_TTL });
    if (process.env.RENTAL_DEV_OTP === "1") out.dev_otp = code;
  }
  return out;
}
async function venVerifyOtp({ tenantId, phone, otp }) {
  const ph = normalisePhone(phone);
  let row;
  try { row = await require("./etms-ops").checkAppOtp({ tenantId, role: "rven", phone: ph.value || String(phone), otp }); }
  catch (e) { throw new ops.OpError(e.status || 401, e.code || "BAD_OTP", e.message); }
  const v = await models.vendors.findOne({ where: { tenant_id: tenantId, id: row.identity_id } });
  const p = v ? await models.rental_partners.findOne({ where: { tenant_id: tenantId, vendor_id: v.id } }) : null;
  if (!v || !p) throw new ops.OpError(404, "NOT_FOUND", "No partner account for this number");
  if (p.status !== "approved") throw new ops.OpError(403, "NOT_APPROVED", "Your partner account is pending approval");
  const token = jwt.sign({ aud: "rven", vid: v.id, tid: tenantId }, SECRET, { expiresIn: "30d" });
  return { token, vendor: v, partner: p };
}
function venAuth(req, res, next) {
  const h = req.headers.authorization || "";
  const tok = h.startsWith("Bearer ") ? h.slice(7) : null;
  if (!tok) return res.status(401).json({ ok: false, message: "auth required" });
  try { const d = jwt.verify(tok, SECRET); if (d.aud !== "rven") throw new Error("bad aud"); req.venId = d.vid; req.tenantId = d.tid; next(); }
  catch (e) { return res.status(401).json({ ok: false, message: "invalid token" }); }
}
async function myDuties({ tenantId, vendorId }) {
  const offers = await models.rental_duty_offers.findAll({ where: { tenant_id: tenantId, vendor_id: vendorId }, order: [["id", "DESC"]], limit: 100 });
  const pids = offers.map((o) => o.push_id);
  const pushes = pids.length ? await models.rental_duty_push.findAll({ where: { tenant_id: tenantId, id: { [Op.in]: pids } } }) : [];
  const pBy = Object.fromEntries(pushes.map((p) => [p.id, p]));
  const now = Date.now();
  return offers.map((o) => {
    const p = pBy[o.push_id] || {};
    const open = p.status === "open" && o.state === "notified" && (!p.accept_deadline || new Date(p.accept_deadline).getTime() > now);
    return { push_id: o.push_id, state: o.state, eligible: !!o.eligible, open, city: p.city, vehicle_class: p.vehicle_class, vendor_rate: p.vendor_rate != null ? Number(p.vendor_rate) : null, pickup_at: p.pickup_at, return_at: p.return_at, push_status: p.status, accept_deadline: p.accept_deadline, mine: p.assigned_vendor_id === vendorId };
  });
}

module.exports = {
  ACCEPT_WINDOW_MIN, DEFAULT_COMMISSION_PCT, DEFAULT_MIN_BALANCE, partnerView,
  getWallet, postLedger, topUp, adjust, walletLedger,
  onboardVendor, decideVendor, listVendors, joinableVendors,
  eligibleVendors, createPush, acceptPush, expirePushes,
  closeDutyWallet, deductFromVendor, settlementRun, listRuns, vendorStatement,
  venRequestOtp, venVerifyOtp, venAuth, myDuties,
};
