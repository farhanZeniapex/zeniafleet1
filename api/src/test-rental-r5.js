"use strict";
/**
 * R5 test: SaaS configuration. Tenant-tunable rules that actually change engine
 * behaviour (lower the overspeed threshold and a previously-fine ping now
 * alerts), the 11 role templates seeded into the real RBAC, and notification
 * channel config. Real DB, throwaway tenant.
 *
 *   node src/test-rental-r5.js
 */
require("./env");
const express = require("express");
const { sequelize, models } = require("./db");

const TID = 999935;

async function wipe() {
  for (const m of ["rental_alerts", "rental_gps_pings", "rental_gps_devices", "rental_settings", "role_grants", "roles",
    "rental_vehicle_state", "rental_vehicle_config", "fleet_vehicles"])
    await models[m].destroy({ where: { tenant_id: TID } });
}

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
  const out = [];

  try {
    const rgps = require("./services/rental-gps");
    const rcfg = require("./services/rental-config");
    const vt = await models.vehicle_types.findOne(); const vtId = vt ? vt.id : 1;
    const v = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "GJ01CF0001", vehicle_type_id: vtId, veh_status: "active", availability: "available", brand_model: "Creta", vehicle_class: "SUV" });
    await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: v.id, listed: 1, status: 1 });
    await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: v.id, rental_status: "active" });
    const dev = await models.rental_gps_devices.create({ tenant_id: TID, vehicle_id: v.id, provider: "generic", device_uid: "CF-1", active: 1 });

    // ---- 1. config returns shipped defaults
    const c0 = (await call("GET", "/rental/config")).config;
    assert(c0.overspeed_kmph === 120 && c0.offline_min === 30 && c0.overdue_grace_min === 30, "defaults returned (120/30/30)");
    assert(c0.default_gst_pct == null, "GST rate is not hardcoded (null by default, CA-set)");
    out.push("config resolver returns shipped defaults, GST rate left unset");

    // ---- 2. a 100 km/h ping at the DEFAULT 120 threshold does NOT alert
    rcfg.invalidate(TID);
    await rgps.ingest({ tenantId: TID, provider: "generic", payload: { device_uid: "CF-1", lat: 23.03, lng: 72.51, speed_kmph: 100 } });
    let over = await models.rental_alerts.count({ where: { tenant_id: TID, kind: "overspeed" } });
    assert(over === 0, "100 km/h under the default 120 limit raises no overspeed alert");

    // ---- 3. lower the limit to 90 via config -> the SAME speed now alerts
    await call("PATCH", "/rental/config", { overspeed_kmph: 90 });
    const c1 = (await call("GET", "/rental/config")).config;
    assert(c1.overspeed_kmph === 90, "overspeed threshold persisted as 90");
    rcfg.invalidate(TID);
    await rgps.ingest({ tenantId: TID, provider: "generic", payload: { device_uid: "CF-1", lat: 23.10, lng: 72.60, speed_kmph: 100 } });
    over = await models.rental_alerts.count({ where: { tenant_id: TID, kind: "overspeed" } });
    assert(over === 1, "after lowering to 90, the 100 km/h ping raises an overspeed alert (config drives the engine)");
    out.push("config change is REAL: lowering overspeed 120->90 makes a 100 km/h ping alert");

    // ---- 4. compliance gate toggle persists
    await call("PATCH", "/rental/config", { police_gate_handover: 1, min_driver_age: 25 });
    const c2 = (await call("GET", "/rental/config")).config;
    assert(c2.police_gate_handover === 1 && c2.min_driver_age === 25, "compliance gate + min age persisted");
    out.push("compliance gate (police at handover) + min driver age are tenant-configurable");

    // ---- 5. seed the 11 role templates into the real roles/role_grants
    const seed = await call("POST", "/rental/config/seed-roles");
    assert(seed.total === 11, "11 role templates, got " + seed.total);
    const roles = (await call("GET", "/rental/config/roles"));
    assert(roles.seeded === 11 && roles.templates.every((t) => t.present), "all 11 rental roles present in RBAC");
    const supervisor = roles.templates.find((t) => t.key === "rental_location_supervisor");
    assert(supervisor && supervisor.granted_modules.includes("rental.handover"), "location supervisor has real module grants");
    const dbRoles = await models.roles.count({ where: { tenant_id: TID } });
    const dbGrants = await models.role_grants.count({ where: { tenant_id: TID } });
    assert(dbRoles === 11 && dbGrants > 20, "roles + grants written to the real RBAC tables (" + dbRoles + " roles, " + dbGrants + " grants)");
    // idempotent second seed
    const seed2 = await call("POST", "/rental/config/seed-roles");
    assert(seed2.created.length === 0, "re-seeding creates no duplicates (idempotent)");
    out.push("11 role templates seeded into the real roles/role_grants RBAC, idempotent");

    // ---- 6. notification channels
    const n0 = (await call("GET", "/rental/config/notifications"));
    assert(n0.events.length >= 8 && n0.channels.includes("whatsapp"), "notification catalog present");
    const map = {}; for (const e of n0.events) map[e.key] = e.channels;
    map.overdue = { inapp: true, email: true, sms: true, whatsapp: true };
    map.doc_expiring = { inapp: true, email: true, sms: false, whatsapp: false };
    await call("PUT", "/rental/config/notifications", { notifications: map });
    const n1 = (await call("GET", "/rental/config/notifications"));
    const overdue = n1.events.find((e) => e.key === "overdue");
    assert(overdue.channels.whatsapp === true && overdue.channels.sms === true, "overdue routed to whatsapp + sms");
    out.push("notification channel matrix per rental event persists (overdue -> whatsapp+sms)");

    console.log("\nR5 OK");
    for (const l of out) console.log("  - " + l);
  } finally {
    await wipe(); server.close(); await sequelize.close();
  }
}
main().catch((e) => { console.error("\nR5 FAILED:", e.message); process.exit(1); });
