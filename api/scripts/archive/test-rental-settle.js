"use strict";

// [QA harness patch] the OTP table no longer stores plaintext: mint a known code instead of reading one
const __OPS = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/services/etms-ops");
async function __otpRow(q) { const M = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db").models; const w = (q && q.where) || {}; const real = await M.etms_app_otps.findOne(q); const tid = real ? real.tenant_id : (w.tenant_id != null ? w.tenant_id : (typeof TID !== "undefined" ? TID : 1)); const phone = real ? real.phone : (w.phone || "9999999999"); if (!real) return null; const code = await __OPS.issueAppOtp({ tenantId: tid, role: real.role, phone, identityId: real.identity_id }); return { code, phone, tenant_id: tid, identity_id: real.identity_id, role: real.role, used: 0 }; }
/**
 * P10 test: final settlement + finance. Full handover + return, then settle:
 * worksheet math, deposit adjustment, GST invoice, a BALANCED double-entry into
 * fin_journals, owner revenue-share payout, booking completed + vehicle freed.
 *
 *   node src/test-rental-settle.js
 */
process.env.DOC_STORAGE = "local"; // photos go to api/uploads, never the live bucket
require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/env");
const express = require("express");
const { sequelize, models } = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db");
const ev = require("./_test-evidence");

const TID = 999917;
const F = "2030-01-01";

async function main() {
  await sequelize.authenticate();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test" }; next(); });
  app.use("/rental", require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/routes/rental"));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/rental`;

  const raw = async (m, p, b) => { const r = await fetch(base + p, { method: m, headers: { "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, json: await r.json() }; };
  const call = async (m, p, b) => { const r = await raw(m, p, b); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${r.json.message}`); return r.json; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  try {
    // chart of accounts so the ledger posting has somewhere to go
    await models.fin_accounts.bulkCreate([
      { tenant_id: TID, code: "4000", name: "Rental Revenue", type: "income", grp: "revenue" },
      { tenant_id: TID, code: "2200", name: "Output GST", type: "liability", grp: "gst" },
      { tenant_id: TID, code: "1200", name: "Accounts Receivable", type: "asset", grp: "receivable" },
    ]);
    const vt = await models.vehicle_types.findOne();
    const veh = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "KA51SD0006", vehicle_type_id: vt ? vt.id : 1, veh_status: "active", availability: "available", insurance_expiry: F, seats: 5 });
    await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: veh.id, listed: 1, permit_expiry: F, fuel_policy: "full_to_full" });
    await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: veh.id, rental_status: "available" });
    const V = veh.id;
    // host owner with a 70% revenue share
    const owner = await models.vendors.create({ tenant_id: TID, name: "Host Owner", vendor_type: "owner" });
    await models.rental_vehicle_ownership.create({ tenant_id: TID, vehicle_id: V, owner_id: owner.id, payout_type: "revenue_share", share_pct: 70, active: 1 });

    const plan = (await call("POST", "/rate-plans", { name: "Std", vehicle_id: V, daily_rate: 2000, extra_km_rate: 12, km_allowance_day: 100, gst_pct: 18, deposit: 5000 })).rate_plan;
    const cust = (await call("POST", "/customers", { name: "Vik", phone: "9814445555" })).customer;
    await call("POST", `/customers/${cust.id}/kyc`, { dob: "1993-03-03", dl_number: "KA0120200004", dl_class: "LMV", dl_expiry: F });
    await call("POST", `/customers/${cust.id}/kyc/verify`);

    const bk = (await raw("POST", "/bookings", { vehicle_id: V, rate_plan_id: plan.id, customer_ref: cust.id, pickup_at: "2028-09-01T10:00:00Z", return_at: "2028-09-04T10:00:00Z" })).json.booking;
    await call("POST", `/bookings/${bk.id}/transition`, { to: "ready" });
    await ev.signViaOtp(base, TID, bk.id);
    await ev.addTripPhotos(base, bk.id, "handover");
    await call("POST", `/bookings/${bk.id}/deposit`, { amount: 5000, method: "upi" });
    await call("POST", `/bookings/${bk.id}/handover`, { odo_km: 20000, fuel_level: 100, conditions: [{ part: "front_bumper", damage_type: "scratch", est_cost: 500 }] });
    await ev.addTripPhotos(base, bk.id, "return");
    await call("POST", `/bookings/${bk.id}/return`, { odo_km: 20600, fuel_level: 60, fuel_capacity_l: 40, fuel_price_per_litre: 100, conditions: [{ part: "left_door", damage_type: "dent", est_cost: 3000 }] });
    out.push("handover + return done (base 6000, extra-km 3600, fuel 1600, damage 3000)");

    // ---- settle ----
    const s = await call("POST", `/bookings/${bk.id}/settle`, {});
    // taxable = 6000 base + 5200 return-services = 11200; GST 18% = 2016; damage 3000; final 16216
    assert(Number(s.settlement.gross) === 11200 && Number(s.settlement.tax) === 2016, `worksheet base+GST (gross ${s.settlement.gross}, tax ${s.settlement.tax})`);
    assert(Number(s.invoice.total) === 16216, `invoice total 16216 (got ${s.invoice.total})`);
    assert(Math.abs((Number(s.invoice.cgst) + Number(s.invoice.sgst) + Number(s.invoice.igst)) - 2016) < 1, "GST split sums to 2016");
    out.push("settlement worksheet: taxable 11200 + GST 2016 + damage 3000 = final 16216");

    // deposit: 5000 held, fully adjusted, refund 0, customer still owes 11216
    assert(Number(s.deposit.adjusted) === 5000 && Number(s.deposit.refunded) === 0, "deposit fully adjusted");
    assert(Number(s.balance_due) === 11216, `balance due after deposit = 11216 (got ${s.balance_due})`);
    out.push("deposit 5000 adjusted, balance due from customer 11216");

    // ledger posted + balanced
    assert(s.ledger.posted === true, `ledger posted (${s.ledger.reason || "ok"})`);
    const lines = await models.fin_journal_lines.findAll({ where: { tenant_id: TID, journal_id: s.ledger.journal_id } });
    const dr = lines.reduce((a, l) => a + Number(l.debit), 0), cr = lines.reduce((a, l) => a + Number(l.credit), 0);
    assert(Math.abs(dr - cr) < 1 && Math.abs(dr - 16216) < 1, `journal balanced (Dr ${dr} = Cr ${cr})`);
    out.push(`finance: balanced double-entry posted (Dr = Cr = 16216)`);

    // owner payout: 70% of 11200 = 7840
    assert(s.owner_settlements.length === 1 && Number(s.owner_settlements[0].owner_share) === 7840 && Number(s.owner_settlements[0].platform_fee) === 3360, `owner payout 7840 / platform 3360`);
    out.push("owner revenue-share: 70% of 11200 = 7840 payable, 3360 platform");

    // booking completed + vehicle freed
    const bAfter = (await call("GET", `/bookings/${bk.id}`)).booking;
    assert(bAfter.status === "completed", "booking completed");
    const st = await models.rental_vehicle_state.findOne({ where: { tenant_id: TID, vehicle_id: V } });
    assert(st.rental_status === "available", "vehicle back to available");
    out.push("booking COMPLETED; vehicle released to available");

    console.log("\nP10 settlement test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    await ev.cleanupEvidence(TID);
    for (const m of ["rental_settlements", "rental_owner_settlements", "rental_invoices", "rental_damages", "rental_km_logs", "rental_fuel_txns", "rental_vehicle_conditions", "rental_inspections", "rental_deposits", "rental_agreements", "rental_booking_items", "rental_bookings", "rental_vehicle_ownership", "rental_customer_kyc", "rental_rate_plans", "rental_vehicle_state", "rental_vehicle_config", "rental_audit_log", "fin_journal_lines", "fin_journals", "fin_accounts"]) {
      await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await models.vendors.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await models.rider_users.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await models.fleet_vehicles.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nP10 settlement test FAILED:", e.message); process.exit(1); });
