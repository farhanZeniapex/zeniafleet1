"use strict";
/**
 * P6 test: customer creation (reusing rider_users), KYC upsert + verify/reject,
 * and the handover eligibility gate (KYC status, DL on file + verified + not
 * expired, minimum age). Real DB, stub admin auth, throwaway tenant.
 *
 *   node src/test-rental-kyc.js
 */
require("./env");
const express = require("express");
const { sequelize, models } = require("./db");

const TID = 999913;

async function main() {
  await sequelize.authenticate();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test" }; next(); });
  app.use("/rental", require("./routes/rental"));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/rental`;

  const raw = async (m, p, b) => { const r = await fetch(base + p, { method: m, headers: { "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, json: await r.json() }; };
  const call = async (m, p, b) => { const r = await raw(m, p, b); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${r.json.message}`); return r.json; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  try {
    // 1) create customer (identity in rider_users, KYC shell pending)
    const c = (await call("POST", "/customers", { name: "Neha Rao", phone: "9811122233" })).customer;
    assert(c.kyc && c.kyc.kyc_status === "submitted", "customer created with a KYC record");
    const CID = c.id;
    out.push(`customer created #${CID} (rider_users identity + KYC record)`);

    // 2) not eligible before KYC (no DL, not verified)
    let e = (await call("GET", `/customers/${CID}/eligibility`)).blockers;
    assert(e.includes("KYC not verified") && e.includes("driving licence not on file"), `pre-KYC blockers (${e.join(", ")})`);
    out.push("eligibility before KYC: blocked (not verified, no DL)");

    // 3) duplicate phone -> 409
    const dup = await raw("POST", "/customers", { name: "Dup", phone: "9811122233" });
    assert(dup.status === 409, "duplicate phone rejected");
    out.push("duplicate customer rejected (409)");

    // 4) upsert KYC (adult, valid DL)
    await call("POST", `/customers/${CID}/kyc`, { dob: "1995-06-15", dl_number: "KA0120200001", dl_class: "LMV", dl_expiry: "2030-12-31" });
    e = (await call("GET", `/customers/${CID}/eligibility`)).blockers;
    assert(e.includes("KYC not verified") && e.includes("driving licence not verified"), "still blocked until verified");
    out.push("KYC submitted: still blocked until an officer verifies");

    // 5) verify -> eligible
    await call("POST", `/customers/${CID}/kyc/verify`);
    let el = await call("GET", `/customers/${CID}/eligibility`);
    assert(el.eligible === true && el.blockers.length === 0, `eligible after verify (${el.blockers.join(", ")})`);
    out.push("KYC verified: customer eligible for handover");

    // 6) minimum-age gate
    el = await call("GET", `/customers/${CID}/eligibility?min_age=50`);
    assert(el.eligible === false && el.blockers.some((b) => b.includes("below minimum age")), "below-min-age blocks");
    out.push("age gate: min_age 50 blocks a 30-year-old");

    // 7) expired DL blocks even when verified
    await call("POST", `/customers/${CID}/kyc`, { dl_expiry: "2020-01-01" });
    el = await call("GET", `/customers/${CID}/eligibility`);
    assert(el.blockers.includes("driving licence expired"), "expired DL blocks");
    out.push("expired DL blocks handover even for a verified customer");

    // 8) reject
    await call("POST", `/customers/${CID}/kyc/reject`, { reason: "DL mismatch" });
    const cc = (await call("GET", `/customers/${CID}`)).customer;
    assert(cc.kyc.kyc_status === "rejected", "KYC rejected");
    out.push("KYC reject works");

    console.log("\nP6 KYC test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    for (const m of ["rental_customer_kyc", "rental_audit_log"]) await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    await models.rider_users.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nP6 KYC test FAILED:", e.message); process.exit(1); });
