"use strict";
/**
 * R4 test: Finance 360. Derived customer ledger, per-rental / per-vehicle /
 * fleet profitability, tiered cancellation fee policy (quote + apply), and the
 * Rental File 360 aggregate. Real DB, throwaway tenant.
 *
 *   node src/test-rental-r4.js
 */
require("./env");
const express = require("express");
const { sequelize, models } = require("./db");

const TID = 999934;

async function wipe() {
  for (const m of ["rental_cancellation_rules", "rental_owner_settlements", "rental_settlements", "rental_invoices", "rental_payments",
    "rental_deposits", "rental_incidents", "rental_maintenance", "rental_agreements", "rental_inspections", "rental_vehicle_conditions",
    "rental_vehicle_ownership", "rental_vehicle_state", "rental_vehicle_config", "rental_bookings", "rental_customer_kyc", "fleet_vehicles", "vendors", "rider_users"])
    await models[m].destroy({ where: { tenant_id: TID } });
}
const hoursFromNow = (h) => new Date(Date.now() + h * 3600000).toISOString();

async function main() {
  await sequelize.authenticate();
  await wipe();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test", role: "org_owner" }; next(); });
  app.use("/rental", require("./routes/rental"));
  const server = app.listen(0);
  const root = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, body) => { const r = await fetch(root + p, { method: m, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (!j.ok) throw new Error(`${m} ${p} -> ${r.status} ${JSON.stringify(j)}`); return j; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const near = (a, b, e = 0.5) => Math.abs(Number(a) - Number(b)) <= e;
  const out = [];

  try {
    const vt = await models.vehicle_types.findOne(); const vtId = vt ? vt.id : 1;
    const cust = await models.rider_users.create({ tenant_id: TID, name: "Renter Sara", phone: "9822200011", email: "sara.r4@test.local", password_hash: "x" });
    const owner = await models.vendors.create({ tenant_id: TID, name: "Host Meera", phone: "9700055566", vendor_type: "owner" });
    const cust2 = await models.rider_users.create({ tenant_id: TID, name: "Renter Dev", phone: "9822200099", email: "dev.r4@test.local", password_hash: "x" });
    const v = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "GJ01FN0001", vehicle_type_id: vtId, veh_status: "active", availability: "available", brand_model: "Hyundai Creta", vehicle_class: "SUV" });
    await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: v.id, listed: 1, status: 1 });
    await models.rental_vehicle_ownership.create({ tenant_id: TID, vehicle_id: v.id, owner_id: owner.id, payout_type: "revenue_share", share_pct: 30, active: 1 });

    // a COMPLETED booking with full money trail
    const b1 = await models.rental_bookings.create({ tenant_id: TID, booking_no: "REN-FN001", customer_ref: cust.id, vehicle_id: v.id, pickup_at: hoursFromNow(-120), return_at: hoursFromNow(-48), actual_return_at: hoursFromNow(-48), status: "completed", subtotal: 10000, tax: 1800, total: 11800 });
    await models.rental_settlements.create({ tenant_id: TID, booking_id: b1.id, gross: 10000, damage_amt: 2000, tax: 1800, net_balance: 3800, settle_status: "settled" });
    await models.rental_invoices.create({ tenant_id: TID, booking_id: b1.id, invoice_no: "INV-FN001", taxable: 10000, total: 11800, gst_pct: 18 });
    await models.rental_payments.create({ tenant_id: TID, booking_id: b1.id, amount: 8000, method: "upi", pay_status: "success", is_deposit: 0 });
    await models.rental_payments.create({ tenant_id: TID, booking_id: b1.id, amount: 3800, method: "card", pay_status: "success", is_deposit: 0 });
    await models.rental_deposits.create({ tenant_id: TID, booking_id: b1.id, amount: 8000, held_amount: 8000, refunded_amount: 6000, deposit_state: "refunded" });
    await models.rental_owner_settlements.create({ tenant_id: TID, booking_id: b1.id, owner_id: owner.id, gross: 10000, owner_share: 7000, platform_fee: 3000, net_payable: 7000, payout_status: "paid" });
    await models.rental_incidents.create({ tenant_id: TID, booking_id: b1.id, vehicle_id: v.id, type: "accident", severity: "moderate", title: "Minor scrape", status: "resolved", cost: 1500 });
    await models.rental_maintenance.create({ tenant_id: TID, vehicle_id: v.id, booking_id: b1.id, trigger_type: "km", maint_status: "done", cost: 800 });

    // ---- 1. customer ledger (derived, R7 rules): charge 11800, confirmed payments 8000+3800.
    // The deposit refund is shown for context but never credits the renter, and an
    // unconfirmed (submitted) payment is listed but not counted.
    await models.rental_payments.create({ tenant_id: TID, booking_id: b1.id, amount: 500, method: "upi", pay_status: "submitted", is_deposit: 0 });
    const led = await call("GET", `/rental/finance/customer-ledger/${cust.id}`);
    assert(near(led.charged, 11800), "ledger charged = invoice total 11800, got " + led.charged);
    assert(near(led.paid, 11800), "ledger credits = confirmed payments 11800 only, got " + led.paid);
    assert(near(led.balance, 0), "ledger balance settles to 0, got " + led.balance);
    const refund = led.entries.find((e) => e.type === "deposit_refund");
    assert(refund && refund.counted === false && refund.direction === "info", "deposit refund is info, not a credit");
    const pend = led.entries.find((e) => e.type === "payment_submitted");
    assert(pend && pend.counted === false, "submitted UPI ref is listed but not counted");
    assert(led.entries.length >= 5, "ledger has charge + 2 payments + pending + refund entries");
    out.push("customer ledger: only confirmed money moves the balance; deposit refund and pending UPI are info");

    // ---- 2. booking profitability: rev 10000 + recovered(damage 2000) = 12000; cost owner 7000 + incident 1500 + maint 800 = 9300; net 2700
    const bp = await call("GET", `/rental/finance/profitability/booking/${b1.id}`);
    assert(near(bp.gross_revenue, 12000), "gross revenue 12000, got " + bp.gross_revenue);
    assert(near(bp.total_cost, 9300), "total cost 9300 (owner+incident+maint), got " + bp.total_cost);
    assert(near(bp.net_margin, 2700), "net margin 2700, got " + bp.net_margin);
    out.push("per-rental profitability: revenue - owner payout - incident - maintenance = net margin");

    // ---- 3. vehicle profitability + utilization (3 days on rent)
    const vp = await call("GET", `/rental/finance/profitability/vehicle/${v.id}`);
    assert(near(vp.revenue, 10000), "vehicle revenue 10000, got " + vp.revenue);
    assert(near(vp.net_margin, 2700), "vehicle net 2700, got " + vp.net_margin);
    assert(vp.days_on_rent >= 2.9 && vp.days_on_rent <= 3.1, "3 days on rent, got " + vp.days_on_rent);
    out.push("per-vehicle profitability + utilization from booking windows");

    // ---- 4. fleet profitability totals
    const fp = await call("GET", "/rental/finance/profitability/fleet");
    assert(fp.vehicles === 1 && near(fp.totals.net_margin, 2700), "fleet totals aggregate to 2700, got " + fp.totals.net_margin);
    out.push("fleet profitability rolls up per-vehicle rows + totals");

    // ---- 5. cancellation policy: defaults seed, tiers by hours-to-pickup
    const rules = (await call("GET", "/rental/finance/cancellation-rules")).rules;
    assert(rules.length >= 4, "default cancellation tiers seeded, got " + rules.length);
    // a booking picking up in 12h -> under-24h tier = 50%
    const soon = await models.rental_bookings.create({ tenant_id: TID, booking_no: "REN-FN002", customer_ref: cust2.id, vehicle_id: v.id, pickup_at: hoursFromNow(12), return_at: hoursFromNow(60), status: "confirmed", total: 8000 });
    const q12 = await call("GET", `/rental/finance/cancellation-quote/${soon.id}`);
    assert(q12.rule && near(q12.fee, 4000), "12h-to-pickup -> 50% of 8000 = 4000, got " + q12.fee + " rule " + (q12.rule && q12.rule.name));
    // a booking picking up in 72h -> free
    const later = await models.rental_bookings.create({ tenant_id: TID, booking_no: "REN-FN003", customer_ref: cust2.id, vehicle_id: v.id, pickup_at: hoursFromNow(72), return_at: hoursFromNow(120), status: "confirmed", total: 8000 });
    const q72 = await call("GET", `/rental/finance/cancellation-quote/${later.id}`);
    assert(near(q72.fee, 0), "72h-to-pickup -> free cancellation, got " + q72.fee);
    // no-show -> 100%
    const qns = await call("GET", `/rental/finance/cancellation-quote/${soon.id}?no_show=1`);
    assert(near(qns.fee, 8000), "no-show -> 100% = 8000, got " + qns.fee);
    out.push("tiered cancellation policy: 50% under 24h, free at 72h, 100% no-show");

    // ---- 6. apply cancellation: records the fee + cancels the booking
    const applied = await call("POST", `/rental/finance/cancellation-apply/${soon.id}`, { reason: "customer request" });
    assert(applied.applied && near(applied.fee, 4000), "cancellation applied with 4000 fee");
    const soonR = await models.rental_bookings.findByPk(soon.id);
    assert(soonR.status === "cancelled", "booking cancelled, got " + soonR.status);
    const feeRow = await models.rental_payments.findOne({ where: { tenant_id: TID, booking_id: soon.id, method: "cancel_fee" } });
    assert(feeRow && near(feeRow.amount, 4000), "cancellation fee recorded as a charge");
    out.push("apply cancellation records the fee as a charge and cancels the booking");

    // ---- 7. Rental File 360 aggregate
    const f360 = await call("GET", `/rental/finance/file360/${b1.id}`);
    assert(f360.customer && f360.customer.name === "Renter Sara", "file360 has the customer");
    assert(f360.vehicle && f360.vehicle.registration_number === "GJ01FN0001", "file360 has the vehicle");
    assert(f360.profitability && near(f360.profitability.net_margin, 2700), "file360 embeds profitability");
    assert(f360.ledger_summary && near(f360.ledger_summary.balance, 0), "file360 embeds the ledger summary (settled to 0)");
    assert(Array.isArray(f360.incidents) && f360.incidents.length === 1, "file360 lists incidents");
    assert(f360.owner_settlements.length === 1 && f360.settlement, "file360 has owner settlement + settlement");
    out.push("Rental File 360 aggregates customer, vehicle, money trail, profitability, incidents in one read");

    console.log("\nR4 OK");
    for (const l of out) console.log("  - " + l);
  } finally {
    await wipe(); server.close(); await sequelize.close();
  }
}
main().catch((e) => { console.error("\nR4 FAILED:", e.message); process.exit(1); });
