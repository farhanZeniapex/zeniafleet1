"use strict";
/**
 * Self-Drive Rental R4 - Finance 360.
 *
 * Most of this release is a READ over data the earlier phases already write:
 * the customer ledger, per-rental and per-vehicle profitability, and the
 * Rental File 360 are all derived at request time, so they are always current
 * and need no backfill. The only stored addition is the cancellation-fee policy.
 */
const { Op } = require("sequelize");
const { models } = require("../db");
const ops = require("./rental-ops");

const r2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
const ms = (d) => (d ? new Date(d).getTime() : 0);
const daysBetween = (a, b) => Math.max(0, (ms(b) - ms(a)) / 86400000);

// ---------------------------------------------------------------- customer ledger
/** A derived running statement for one customer across all their bookings. */
async function customerLedger({ tenantId, customerRef }) {
  const bookings = await models.rental_bookings.findAll({ where: { tenant_id: tenantId, customer_ref: customerRef }, order: [["pickup_at", "ASC"]] });
  const ids = bookings.map((b) => b.id);
  const [invoices, payments, deposits, settlements] = await Promise.all([
    ids.length ? models.rental_invoices.findAll({ where: { tenant_id: tenantId, booking_id: { [Op.in]: ids } } }) : [],
    ids.length ? models.rental_payments.findAll({ where: { tenant_id: tenantId, booking_id: { [Op.in]: ids } } }) : [],
    ids.length ? models.rental_deposits.findAll({ where: { tenant_id: tenantId, booking_id: { [Op.in]: ids } } }) : [],
    ids.length ? models.rental_settlements.findAll({ where: { tenant_id: tenantId, booking_id: { [Op.in]: ids } } }) : [],
  ]);
  const invBy = {}; for (const i of invoices) (invBy[i.booking_id] ||= i);
  const setBy = {}; for (const s of settlements) (setBy[s.booking_id] ||= s);
  const events = [];
  for (const b of bookings) {
    const inv = invBy[b.id], set = setBy[b.id];
    // QA-2026-11 R36: a cancelled or no-show booking owes no rental (a stray
    // settlement row on it is ignored); its cancellation fee is its own line below.
    const voided = ["cancelled", "no_show"].includes(b.status);
    const charge = inv ? Number(inv.total) : voided ? 0 : (set ? Number(set.gross) + Number(set.tax || 0) : Number(b.total || 0));
    if (charge) events.push({ at: b.pickup_at || b.created_at, booking_id: b.id, booking_no: b.booking_no, type: "charge", direction: "debit", counted: true, amount: r2(charge), description: `Rental ${b.booking_no || "#" + b.id}` });
  }
  // Only CONFIRMED money moves the balance (ported from Yug P0, dfb2311). A
  // submitted UPI reference is a claim the office has not checked yet, and a
  // rejected one is not money; neither counts as paid (the old ledger counted
  // both). The security deposit is a separate HOLD, not a payment toward the
  // rental, so it and its refund are shown for context but do not move the
  // balance (a held-then-refunded deposit used to double-credit the renter).
  // The confirmed set matches bookingFile's "received" (rental-apps.js);
  // "success" is what payment-gateway callbacks write.
  const CONFIRMED = ["received", "captured", "paid", "success"];
  for (const p of payments) {
    const st = (p.pay_status || "").toLowerCase();
    if (["failed", "cancelled", "void"].includes(st)) continue;
    if (p.is_deposit) {
      events.push({ at: p.created_at, booking_id: p.booking_id, type: "deposit_hold", direction: "info", counted: false, amount: r2(p.amount), description: "Security deposit (held)" });
    } else if (p.method === "cancel_fee") {
      events.push({ at: p.created_at, booking_id: p.booking_id, type: "cancel_fee", direction: "debit", counted: true, amount: r2(p.amount), description: "Cancellation fee" });
    } else if (CONFIRMED.includes(st)) {
      events.push({ at: p.created_at, booking_id: p.booking_id, type: "payment", direction: "credit", counted: true, amount: r2(p.amount), description: `Payment ${p.method || ""}`.trim() });
    } else {
      events.push({ at: p.created_at, booking_id: p.booking_id, type: "payment_" + (st || "pending"), direction: "info", counted: false, amount: r2(p.amount), description: `Payment ${p.method || ""} (${st || "pending"}, not counted)`.trim() });
    }
  }
  for (const d of deposits) {
    if (d.refunded_amount && Number(d.refunded_amount) > 0) events.push({ at: d.refund_at || d.updated_at, booking_id: d.booking_id, type: "deposit_refund", direction: "info", counted: false, amount: r2(d.refunded_amount), description: "Security deposit refunded" });
  }
  events.sort((a, b) => ms(a.at) - ms(b.at));
  let bal = 0; let charged = 0, paid = 0;
  const entries = events.map((e) => {
    if (e.counted) {
      if (e.direction === "debit") { bal += e.amount; charged += e.amount; } else { bal -= e.amount; paid += e.amount; }
    }
    return { ...e, balance_after: r2(bal) };
  });
  return { customer_ref: customerRef, entries, charged: r2(charged), paid: r2(paid), balance: r2(bal) };
}

// ---------------------------------------------------------------- profitability
async function bookingProfitability({ tenantId, bookingId }) {
  const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId } });
  if (!b) throw new ops.OpError(404, "NOT_FOUND", "booking not found");
  const [set, ownerSet, incidents, maint] = await Promise.all([
    models.rental_settlements.findOne({ where: { tenant_id: tenantId, booking_id: bookingId } }),
    models.rental_owner_settlements.findAll({ where: { tenant_id: tenantId, booking_id: bookingId } }),
    models.rental_incidents.findAll({ where: { tenant_id: tenantId, booking_id: bookingId } }),
    models.rental_maintenance.findAll({ where: { tenant_id: tenantId, booking_id: bookingId } }),
  ]);
  const revenue = set ? Number(set.gross) : Number(b.subtotal || b.total || 0);
  const recovered = set ? Number(set.damage_amt || 0) + Number(set.challan_amt || 0) : 0;
  const ownerCost = ownerSet.reduce((s, o) => s + Number(o.owner_share || 0), 0);
  const incidentCost = incidents.reduce((s, i) => s + Number(i.cost || 0), 0);
  const maintCost = maint.reduce((s, m) => s + Number(m.cost || 0), 0);
  const gross = revenue + recovered;
  const cost = ownerCost + incidentCost + maintCost;
  const net = gross - cost;
  return {
    booking_id: bookingId, booking_no: b.booking_no,
    revenue: r2(revenue), recovered: r2(recovered), gross_revenue: r2(gross),
    owner_payout: r2(ownerCost), incident_cost: r2(incidentCost), maintenance_cost: r2(maintCost), total_cost: r2(cost),
    net_margin: r2(net), margin_pct: gross ? r2((net / gross) * 100) : 0,
  };
}

async function vehicleProfitability({ tenantId, vehicleId, from, to }) {
  const where = { tenant_id: tenantId, vehicle_id: vehicleId };
  if (from || to) where.pickup_at = {}; if (from) where.pickup_at[Op.gte] = new Date(from); if (to) where.pickup_at[Op.lte] = new Date(to);
  const bookings = await models.rental_bookings.findAll({ where });
  const ids = bookings.map((b) => b.id);
  const [sets, ownerSets, incidents, maint] = await Promise.all([
    ids.length ? models.rental_settlements.findAll({ where: { tenant_id: tenantId, booking_id: { [Op.in]: ids } } }) : [],
    models.rental_owner_settlements.findAll({ where: { tenant_id: tenantId, ...(ids.length ? { booking_id: { [Op.in]: ids } } : { booking_id: -1 }) } }),
    models.rental_incidents.findAll({ where: { tenant_id: tenantId, vehicle_id: vehicleId } }),
    models.rental_maintenance.findAll({ where: { tenant_id: tenantId, vehicle_id: vehicleId } }),
  ]);
  const setBy = {}; for (const s of sets) setBy[s.booking_id] = s;
  let revenue = 0, recovered = 0, daysOnRent = 0, completed = 0;
  for (const b of bookings) {
    if (["cancelled", "no_show"].includes(b.status)) continue; // QA-2026-11 R36: no revenue from a cancelled rental
    const s = setBy[b.id];
    revenue += s ? Number(s.gross) : Number(b.subtotal || b.total || 0);
    if (s) recovered += Number(s.damage_amt || 0) + Number(s.challan_amt || 0);
    daysOnRent += daysBetween(b.pickup_at, b.actual_return_at || b.return_at);
    if (["completed", "returned", "settlement"].includes(b.status)) completed++;
  }
  const ownerCost = ownerSets.reduce((s, o) => s + Number(o.owner_share || 0), 0);
  const incidentCost = incidents.reduce((s, i) => s + Number(i.cost || 0), 0);
  const maintCost = maint.reduce((s, m) => s + Number(m.cost || 0), 0);
  const gross = revenue + recovered;
  const net = gross - ownerCost - incidentCost - maintCost;
  const periodDays = from && to ? daysBetween(from, to) : 30;
  return {
    vehicle_id: vehicleId, bookings: bookings.length, completed,
    revenue: r2(revenue), recovered: r2(recovered), owner_payout: r2(ownerCost), incident_cost: r2(incidentCost), maintenance_cost: r2(maintCost),
    net_margin: r2(net), margin_pct: gross ? r2((net / gross) * 100) : 0,
    days_on_rent: r2(daysOnRent), utilization_pct: periodDays ? r2(Math.min(100, (daysOnRent / periodDays) * 100)) : 0,
  };
}

async function fleetProfitability({ tenantId, from, to }) {
  const cfgs = await models.rental_vehicle_config.findAll({ where: { tenant_id: tenantId } });
  const vehIds = cfgs.map((c) => c.vehicle_id);
  const vehs = vehIds.length ? await models.fleet_vehicles.findAll({ where: { tenant_id: tenantId, id: { [Op.in]: vehIds } } }) : [];
  const vBy = Object.fromEntries(vehs.map((v) => [v.id, v]));
  const rows = [];
  const totals = { revenue: 0, recovered: 0, owner_payout: 0, incident_cost: 0, maintenance_cost: 0, net_margin: 0, bookings: 0 };
  for (const c of cfgs) {
    const p = await vehicleProfitability({ tenantId, vehicleId: c.vehicle_id, from, to });
    const v = vBy[c.vehicle_id] || {};
    rows.push({ ...p, registration_number: v.registration_number || null, vehicle_class: v.vehicle_class || null });
    for (const k of ["revenue", "recovered", "owner_payout", "incident_cost", "maintenance_cost", "net_margin", "bookings"]) totals[k] += p[k] || 0;
  }
  for (const k of Object.keys(totals)) totals[k] = r2(totals[k]);
  const totalGross = totals.revenue + totals.recovered;
  totals.margin_pct = totalGross ? r2((totals.net_margin / totalGross) * 100) : 0;
  rows.sort((a, b) => b.net_margin - a.net_margin);
  return { from: from || null, to: to || null, vehicles: rows.length, totals, rows };
}

// ---------------------------------------------------------------- cancellation policy
const DEFAULT_RULES = [
  { name: "48h+ before pickup", within_hours: null, fee_type: "percent", fee_value: 0, sort: 1 },
  { name: "24 to 48h before", within_hours: 48, fee_type: "percent", fee_value: 25, sort: 2 },
  { name: "Under 24h before", within_hours: 24, fee_type: "percent", fee_value: 50, sort: 3 },
  { name: "No show", within_hours: null, fee_type: "percent", fee_value: 100, no_show: 1, sort: 4 },
];

async function listRules({ tenantId }) {
  let rows = await models.rental_cancellation_rules.findAll({ where: { tenant_id: tenantId }, order: [["sort", "ASC"], ["id", "ASC"]] });
  if (!rows.length) { // seed the sensible default on first read
    for (const r of DEFAULT_RULES) await models.rental_cancellation_rules.create({ tenant_id: tenantId, ...r, no_show: r.no_show || 0, active: 1 });
    rows = await models.rental_cancellation_rules.findAll({ where: { tenant_id: tenantId }, order: [["sort", "ASC"], ["id", "ASC"]] });
  }
  return rows;
}

async function upsertRule({ tenantId, id, fields, actor }) {
  let row = id ? await models.rental_cancellation_rules.findOne({ where: { tenant_id: tenantId, id } }) : null;
  if (row) { for (const f of ["name", "within_hours", "fee_type", "fee_value", "no_show", "active", "sort"]) if (fields[f] !== undefined) row[f] = fields[f]; row.updated_at = new Date(); await row.save(); }
  else row = await models.rental_cancellation_rules.create({ tenant_id: tenantId, name: fields.name || "Rule", within_hours: fields.within_hours ?? null, fee_type: fields.fee_type || "percent", fee_value: fields.fee_value || 0, no_show: fields.no_show ? 1 : 0, active: fields.active != null ? (fields.active ? 1 : 0) : 1, sort: fields.sort || 0 });
  await ops.audit(tenantId, actor, "rental_cancellation_rule", row.id, "upsert", null, row.toJSON());
  return row;
}

/** Which tier applies and what the fee is, for cancelling a booking now. */
async function quoteCancellation({ tenantId, bookingId, atTime, noShow = false }) {
  const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId } });
  if (!b) throw new ops.OpError(404, "NOT_FOUND", "booking not found");
  const rules = (await listRules({ tenantId })).filter((r) => r.active);
  const now = atTime ? new Date(atTime) : new Date();
  const hoursToPickup = (ms(b.pickup_at) - now.getTime()) / 3600000;
  let rule = null;
  if (noShow) rule = rules.find((r) => r.no_show);
  else {
    const tiers = rules.filter((r) => !r.no_show && r.within_hours != null && hoursToPickup <= Number(r.within_hours));
    rule = tiers.sort((a, b) => Number(a.within_hours) - Number(b.within_hours))[0] || null; // tightest band = highest fee
  }
  const base = Number(b.total || b.subtotal || 0);
  let fee = 0;
  if (rule) fee = rule.fee_type === "flat" ? Number(rule.fee_value) : r2(base * Number(rule.fee_value) / 100);
  return { booking_id: bookingId, booking_no: b.booking_no, hours_to_pickup: r2(hoursToPickup), no_show: !!noShow, base_amount: r2(base), rule: rule ? { id: rule.id, name: rule.name, fee_type: rule.fee_type, fee_value: Number(rule.fee_value) } : null, fee: r2(fee) };
}

/** Compute the fee, record it as a charge, then cancel the booking. */
async function applyCancellation({ tenantId, bookingId, noShow = false, reason, actor }) {
  const quote = await quoteCancellation({ tenantId, bookingId, noShow });
  if (quote.fee > 0) {
    await models.rental_payments.create({ tenant_id: tenantId, booking_id: bookingId, amount: quote.fee, method: "cancel_fee", pay_status: "charged", is_deposit: 0, ref: reason || (noShow ? "no-show" : "cancellation") });
  }
  const to = noShow ? "no_show" : "cancelled";
  try { await ops.transitionBooking({ tenantId, bookingId, to, actor }); }
  catch (_) { await ops.cancelBooking({ tenantId, bookingId, reason: reason || "cancelled", actor }); }
  await ops.audit(tenantId, actor, "rental_booking", bookingId, "cancel_fee", null, quote);
  return { ...quote, applied: true, status: to };
}

// ---------------------------------------------------------------- Rental File 360
async function rentalFile360({ tenantId, bookingId }) {
  const b = await models.rental_bookings.findOne({ where: { tenant_id: tenantId, id: bookingId } });
  if (!b) throw new ops.OpError(404, "NOT_FOUND", "booking not found");
  const [veh, cfg, kyc, agreement, inspections, conditions, payments, deposit, invoice, settlement, ownerSet, incidents, alerts, device] = await Promise.all([
    models.fleet_vehicles.findOne({ where: { tenant_id: tenantId, id: b.vehicle_id } }),
    models.rental_vehicle_config.findOne({ where: { tenant_id: tenantId, vehicle_id: b.vehicle_id } }),
    b.customer_ref ? models.rental_customer_kyc.findOne({ where: { tenant_id: tenantId, customer_ref: b.customer_ref } }) : null,
    models.rental_agreements.findOne({ where: { tenant_id: tenantId, booking_id: bookingId } }),
    models.rental_inspections.findAll({ where: { tenant_id: tenantId, booking_id: bookingId } }),
    models.rental_vehicle_conditions.findAll({ where: { tenant_id: tenantId, booking_id: bookingId } }),
    models.rental_payments.findAll({ where: { tenant_id: tenantId, booking_id: bookingId } }),
    models.rental_deposits.findOne({ where: { tenant_id: tenantId, booking_id: bookingId } }),
    models.rental_invoices.findOne({ where: { tenant_id: tenantId, booking_id: bookingId } }),
    models.rental_settlements.findOne({ where: { tenant_id: tenantId, booking_id: bookingId } }),
    models.rental_owner_settlements.findAll({ where: { tenant_id: tenantId, booking_id: bookingId } }),
    models.rental_incidents.findAll({ where: { tenant_id: tenantId, booking_id: bookingId } }),
    models.rental_alerts.findAll({ where: { tenant_id: tenantId, booking_id: bookingId }, order: [["id", "DESC"]], limit: 20 }),
    models.rental_gps_devices.findOne({ where: { tenant_id: tenantId, vehicle_id: b.vehicle_id, active: 1 } }),
  ]);
  const customer = b.customer_ref ? await models.rider_users.findOne({ where: { tenant_id: tenantId, id: b.customer_ref } }) : null;
  const profitability = await bookingProfitability({ tenantId, bookingId });
  const ledger = b.customer_ref ? await customerLedger({ tenantId, customerRef: b.customer_ref }) : null;
  return {
    booking: b,
    customer: customer ? { id: customer.id, name: customer.name, phone: customer.phone, email: customer.email } : null,
    kyc: kyc ? { dl_number: kyc.dl_number, dl_expiry: kyc.dl_expiry, kyc_status: kyc.kyc_status, risk_status: kyc.risk_status } : null,
    vehicle: veh ? { id: veh.id, registration_number: veh.registration_number, brand_model: veh.brand_model, vehicle_class: veh.vehicle_class } : null,
    config: cfg ? { fuel_policy: cfg.fuel_policy, home_location_id: cfg.branch_id } : null,
    agreement, inspections,
    damage_points: conditions.map((c) => ({ id: c.id, part: c.part, damage_type: c.damage_type, severity: c.severity, pos_x: c.pos_x != null ? Number(c.pos_x) : null, pos_y: c.pos_y != null ? Number(c.pos_y) : null, is_new: !!c.is_new, is_existing: !!c.is_existing, est_cost: c.est_cost != null ? Number(c.est_cost) : null })),
    payments, deposit, invoice, settlement, owner_settlements: ownerSet, incidents, alerts,
    gps: device ? { provider: device.provider, last_ping_at: device.last_ping_at, last_lat: device.last_lat, last_lng: device.last_lng } : null,
    profitability,
    ledger_summary: ledger ? { charged: ledger.charged, paid: ledger.paid, balance: ledger.balance } : null,
  };
}

module.exports = {
  customerLedger, bookingProfitability, vehicleProfitability, fleetProfitability,
  listRules, upsertRule, quoteCancellation, applyCancellation, rentalFile360, DEFAULT_RULES,
};
