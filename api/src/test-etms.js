"use strict";

// [QA harness patch] the OTP table no longer stores plaintext: mint a known code instead of reading one
const __OPS = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/services/etms-ops");
async function __otpRow(q) { const M = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db").models; const w = (q && q.where) || {}; const real = await M.etms_app_otps.findOne(q); const tid = real ? real.tenant_id : (w.tenant_id != null ? w.tenant_id : (typeof TID !== "undefined" ? TID : 1)); const phone = real ? real.phone : (w.phone || "9999999999"); if (!real) return null; const code = await __OPS.issueAppOtp({ tenantId: tid, role: real.role, phone, identityId: real.identity_id }); return { code, phone, tenant_id: tid, identity_id: real.identity_id, role: real.role, used: 0 }; }
/**
 * WS-B smoke test: exercises the ETMS masters + roster endpoints against the
 * real local DB, with a stub auth (the platform auth + RBAC gate are already
 * proven for other workspaces; this proves the new /etms handlers + DB writes).
 * Creates rows under a throwaway tenant_id, asserts, then cleans up.
 *
 *   node src/test-etms.js
 */
require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/env");
const express = require("express");
const { sequelize, models } = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db");

const TID = 999901; // throwaway tenant, cleaned up at the end
const CUST = 999901;

async function main() {
  await sequelize.authenticate();

  const app = express();
  app.use(express.json());
  // stub the parent admin auth: pin tenant + a fake admin identity
  app.use((req, _res, next) => { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test" }; next(); });
  app.use("/etms", require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/routes/etms"));
  const server = app.listen(0);
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}/etms`;

  const call = async (method, path, body) => {
    const r = await fetch(base + path, {
      method, headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json();
    if (!j.ok) throw new Error(`${method} ${path} -> ${r.status} ${j.message}`);
    return j;
  };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };

  const out = [];
  try {
    // sites
    await models.customers.findOrCreate({ where: { id: CUST }, defaults: { id: CUST, tenant_id: TID, name: "QA harness GCC" } }); // [QA harness patch] customer must exist in the tenant
    const site = (await call("POST", "/sites", { customer_id: CUST, name: "GCC Bengaluru", code: "BLR1", lat: 12.97, lng: 77.59 })).site;
    out.push(`site created #${site.id}`);

    // shift (night)
    const shift = (await call("POST", "/shifts", {
      customer_id: CUST, site_id: site.id, code: "N1", name: "Night Logout",
      direction: "logout", is_night: 1, rule_pack: "KA",
    })).shift;
    assert(shift.is_night === 1, "shift is_night");
    out.push(`shift created #${shift.id} (night, KA)`);

    // employees (one female for the night-safety flag later)
    const e1 = (await call("POST", "/employees", { customer_id: CUST, site_id: site.id, emp_code: "E001", name: "Asha R", gender: "f", department: "Ops" })).employee;
    assert(e1.gender === "F", "gender normalised to F");
    const e2 = (await call("POST", "/employees", { customer_id: CUST, site_id: site.id, emp_code: "E002", name: "Ravi K", gender: "M" })).employee;
    out.push(`employees created #${e1.id} (F), #${e2.id} (M)`);

    // duplicate emp_code rejected (409)
    let dup409 = false;
    try { await call("POST", "/employees", { customer_id: CUST, emp_code: "E001", name: "Dup" }); }
    catch (err) { dup409 = /already exists/.test(err.message); }
    assert(dup409, "duplicate emp_code returns 409");
    out.push("duplicate emp_code correctly rejected (409)");

    // bulk import (1 update E002 + 1 new E003 + 1 error)
    const imp = (await call("POST", "/employees/import", {
      customer_id: CUST, site_id: site.id, rows: [
        { emp_code: "E002", name: "Ravi Kumar", phone: "9800000002" },
        { emp_code: "E003", name: "Meena T", gender: "F", phone: "9800000003" }, // [QA harness patch] import now requires a 10-digit phone
        { name: "No Code" },
      ],
    }));
    assert(imp.created === 1 && imp.updated === 1 && imp.errors.length === 1, `import counts (${imp.created}/${imp.updated}/${imp.errors.length})`);
    out.push(`import: ${imp.created} created, ${imp.updated} updated, ${imp.errors.length} error`);

    // one employee on leave to prove suppression
    await call("POST", "/leaves", { customer_id: CUST, employee_id: e2.id, from_date: "2026-09-01", to_date: "2026-09-30", kind: "leave" });

    // roster generate across a week for e1+e2 (weekdays Mon-Fri)
    const emps = [e1.id, e2.id];
    const gen = await call("POST", "/roster/generate", {
      customer_id: CUST, site_id: site.id, shift_id: shift.id, direction: "logout",
      from: "2026-09-01", to: "2026-09-05", employee_ids: emps, weekdays: [1, 2, 3, 4, 5],
    });
    // 2026-09-01..05 = Tue..Sat -> weekdays 1-5 keep Tue,Wed,Thu,Fri (4 days); e2 suppressed all -> 4 lines (e1 only)
    assert(gen.created === 4, `generate created 4 (got ${gen.created})`);
    assert(gen.suppressed === 4, `generate suppressed 4 for e2 on leave (got ${gen.suppressed})`);
    out.push(`roster/generate: ${gen.created} created, ${gen.suppressed} suppressed (leave), ${gen.existing} existing`);

    // read calendar
    const ros = await call("GET", `/roster?site_id=${site.id}&from=2026-09-01&to=2026-09-05`);
    assert(ros.roster.length === 4, `roster read 4 (got ${ros.roster.length})`);
    assert(ros.roster[0].etms_employee && ros.roster[0].etms_shift, "roster includes employee+shift");
    out.push(`roster read back: ${ros.roster.length} lines with employee+shift joined`);

    // publish
    const pub = await call("POST", "/roster/publish", { site_id: site.id, ride_date: "2026-09-01" });
    out.push(`roster/publish: ${pub.published} line(s) frozen to booked`);

    // audit trail wrote rows
    const auditN = await models.etms_audit_log.count({ where: { tenant_id: TID } });
    assert(auditN > 0, "audit log has rows");
    out.push(`audit_log: ${auditN} rows written`);

    console.log("\nWS-B smoke test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    // cleanup throwaway tenant data
    for (const m of ["etms_rosters", "etms_leaves", "etms_employees", "etms_shifts", "etms_sites", "etms_audit_log"]) {
      await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await sequelize.close();
  }
}

main().catch((e) => { console.error("\nWS-B smoke test FAILED:", e.message); process.exit(1); });
