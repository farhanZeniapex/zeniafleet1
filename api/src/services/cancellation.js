"use strict";
/**
 * "How much comes back?": resolved from the tenant's own slab table.
 *
 * The whole point is that nobody has to remember the rule. The operator sees the
 * slab that matched, the percentage, the money, and the reason it matched,
 * BEFORE they confirm; and the same three values are frozen onto the refund row
 * so the decision stays explainable a year later when the slabs have changed.
 */
const { models } = require("../db");

/** Ordinary industry defaults. Seeded once, then owned by the tenant. */
const DEFAULT_SLABS = [
  { label: "48 hours or more before pickup", from_hours: 48, to_hours: null, refund_pct: 100, deduct_flat: 0, position: 1,
    note: "Free cancellation window" },
  { label: "24-48 hours before pickup", from_hours: 24, to_hours: 48, refund_pct: 50, deduct_flat: 0, position: 2,
    note: "Half the amount received is retained" },
  { label: "Under 24 hours before pickup", from_hours: 0, to_hours: 24, refund_pct: 0, deduct_flat: 0, position: 3,
    note: "The cab is already committed: no refund" },
  { label: "Pickup time has passed / trip started", from_hours: null, to_hours: null, refund_pct: 0, deduct_flat: 0, position: 4,
    note: "No refund once the trip window opens" },
];

/** Idempotent: a tenant that already has slabs is left alone. */
async function ensureSlabs(tenantId) {
  const existing = await models.cancellation_policies.count({ where: { tenant_id: tenantId } });
  if (existing) return;
  await models.cancellation_policies.bulkCreate(
    DEFAULT_SLABS.map((s) => ({ ...s, tenant_id: tenantId }))
  );
}

/**
 * Hours between now and the moment the cab is due.
 *
 * booked_date is a DATEONLY and booked_time a TIME, both meant as IST: the
 * timezone the customer, the driver and the desk all live in. Composing them
 * with an explicit +05:30 keeps the answer identical whether the server runs in
 * Mumbai or in an ap-south-1 container set to UTC, which is the difference
 * between a 25-hour cancellation landing in the 50% slab or the 0% one.
 *
 * Returns null when there is no pickup time to measure against: the caller
 * treats that as "cannot place it on the timeline" rather than as zero.
 */
function hoursToPickup(booking, now = new Date()) {
  if (!booking.booked_date) return null;
  const date = String(booking.booked_date).slice(0, 10);
  const time = String(booking.booked_time || "00:00:00").slice(0, 8);
  const pickup = new Date(`${date}T${time.length === 5 ? `${time}:00` : time}+05:30`);
  if (Number.isNaN(+pickup)) return null;
  return (pickup - now) / 3600000;
}

/**
 * Pick the slab. Rows are read in `position` order and the first one whose
 * window contains `hours` wins, so overlapping slabs resolve predictably
 * instead of depending on insert order.
 *
 * A null from_hours row is the after-pickup catch-all and only matches when
 * hours <= 0 (or the pickup time is unknown).
 */
function matchSlab(slabs, hours) {
  const ordered = [...slabs].sort((a, b) => (a.position || 0) - (b.position || 0));
  const past = hours == null || hours <= 0;

  for (const s of ordered) {
    if (s.from_hours == null) {
      if (past) return s;
      continue;
    }
    if (past) continue;
    const lo = Number(s.from_hours);
    const hi = s.to_hours == null ? Infinity : Number(s.to_hours);
    if (hours >= lo && hours < hi) return s;
  }
  return ordered.find((s) => s.from_hours == null) || null;
}

/**
 * What this booking is entitled to right now.
 *
 * `received`, money that actually arrived, is the base, NOT grand_total. A
 * customer who paid a 20% advance and cancels under a 50% slab gets half of the
 * advance back, not half of the whole fare; basing it on grand_total would hand
 * out money that was never collected.
 */
async function quote(booking, { tenantId, now = new Date() } = {}) {
  // The slabs are the booking's own company's. A booking with no company has
  // no slabs to read, so nothing is refunded automatically and no slab rows
  // are seeded; it used to borrow tenant 1's slabs. Only the console calls
  // this, with the caller's company or else the booking's own.
  const tid = tenantId ?? booking.tenant_id ?? null;
  if (tid != null) await ensureSlabs(tid);
  const slabs = tid == null ? [] : await models.cancellation_policies.findAll({
    where: { tenant_id: tid, status: 1 },
  });

  const received = Math.max(0, parseFloat(booking.payment_amount) || 0);
  const hours = hoursToPickup(booking, now);
  const slab = matchSlab(slabs, hours);

  const pct = slab ? Number(slab.refund_pct) || 0 : 0;
  const flat = slab ? Number(slab.deduct_flat) || 0 : 0;
  // clamp at both ends: a flat fee must never invert the refund, and rounding
  // must never let it exceed what the customer actually paid
  const raw = (received * pct) / 100 - flat;
  const amount = Math.min(received, Math.max(0, Math.round(raw * 100) / 100));

  // QA-2026-11 T57: money already handed to the driver (advance or payout) does
  // not come back when the customer cancels. Reported beside the refund so the
  // approver sees what the company is left carrying; it does NOT change the
  // policy refund amount.
  const driverPaidOut = Math.max(Number(booking.driver_paid) || 0, Number(booking.driver_advance) || 0);
  const companyNet = Math.round((received - amount - driverPaidOut) * 100) / 100;

  return {
    driver_paid_out: driverPaidOut,
    company_net_after_refund: companyNet,
    driver_note: driverPaidOut > 0
      ? `₹${driverPaidOut.toFixed(2)} has already gone to the driver for this trip. After this refund the company is ${companyNet < 0 ? `₹${Math.abs(companyNet).toFixed(2)} out of pocket` : `left with ₹${companyNet.toFixed(2)}`}. Recover it from the driver if the trip did not run.`
      : null,
    received,
    hours_to_pickup: hours == null ? null : Math.round(hours * 10) / 10,
    pickup_passed: hours != null && hours <= 0,
    slab: slab
      ? { id: slab.id, label: slab.label, refund_pct: pct, deduct_flat: flat, note: slab.note || null }
      : null,
    refund_pct: pct,
    amount,
    // stated plainly so the UI never has to infer it from amount === 0
    refundable: amount > 0,
    reason: !slab
      ? "No cancellation slab is configured: nothing can be refunded automatically."
      : received <= 0
        ? "No money was received against this booking, so there is nothing to refund."
        : amount <= 0
          ? `${slab.label}: this slab refunds ${pct}%${flat ? ` after a ₹${flat} deduction` : ""}.`
          : `${slab.label}: ${pct}% of ₹${received.toFixed(2)}${flat ? ` less ₹${flat}` : ""}.`,
  };
}

module.exports = { quote, ensureSlabs, hoursToPickup, matchSlab, DEFAULT_SLABS };
