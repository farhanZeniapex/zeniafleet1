"use strict";
/**
 * R3 test: Onboarding + Compliance. The gated 9-step onboarding (blocked until
 * every check passes, then lists), document-expiry policy (90/30/15/7) raising
 * control-tower alerts, police/background verification workflow + the handover
 * signal, incidents, and the visual damage body map (pos_x/pos_y). Real DB,
 * throwaway tenant.
 *
 *   node src/test-rental-r3.js
 */
require("./env");
const express = require("express");
const { sequelize, models } = require("./db");

const TID = 999933;

async function wipe() {
  for (const m of ["rental_alerts", "rental_incidents", "rental_verifications", "rental_compliance_docs", "rental_onboarding",
    "rental_vehicle_conditions", "rental_inspections", "documents", "rental_gps_devices", "rental_locations",
    "rental_rate_plans", "rental_vehicle_ownership", "rental_vehicle_state", "rental_vehicle_config", "rental_bookings", "fleet_vehicles", "vendors", "rider_users"])
    await models[m].destroy({ where: { tenant_id: TID } });
}

const future = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

async function main() {
  await sequelize.authenticate();
  await wipe();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test", role: "org_owner" }; next(); });
  app.use("/rental", require("./routes/rental"));
  const server = app.listen(0);
  const root = `http://127.0.0.1:${server.address().port}`;
  const req = async (m, p, body) => { const r = await fetch(root + p, { method: m, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
  const call = async (m, p, body) => { const r = await req(m, p, body); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  try {
    const vt = await models.vehicle_types.findOne(); const vtId = vt ? vt.id : 1;
    // masters: vehicle + config (unlisted) + ownership + location + gps device + rate plan
    const v = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "GJ01OB0001", vehicle_type_id: vtId, veh_status: "active", availability: "available", brand_model: "Hyundai Creta", vehicle_class: "SUV" });
    const city = await models.rental_locations.create({ tenant_id: TID, kind: "city", name: "Ahmedabad", code: "AMD3" });
    const hub = await models.rental_locations.create({ tenant_id: TID, kind: "hub", name: "Satellite Hub", code: "AMD3-SAT", parent_id: city.id });
    await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: v.id, branch_id: hub.id, listed: 0, status: 1, fuel_policy: "full_to_full", deposit_default: 5000 });
    await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: v.id, rental_status: "available" });
    const owner = await models.vendors.create({ tenant_id: TID, name: "Host Raj", phone: "9700033344", vendor_type: "owner" });
    await models.rental_vehicle_ownership.create({ tenant_id: TID, vehicle_id: v.id, owner_id: owner.id, payout_type: "revenue_share", share_pct: 30, active: 1 });
    await models.rental_rate_plans.create({ tenant_id: TID, name: "SUV daily", scope: "branch", branch_id: hub.id, daily_rate: 2600, deposit: 8000, gst_pct: 18, active: 1, status: 1 });
    await models.rental_gps_devices.create({ tenant_id: TID, vehicle_id: v.id, provider: "generic", device_uid: "OB-1", active: 1 });

    // ---- 1. onboarding computed: docs/photos/verification still missing -> NOT ready
    let chk = (await call("GET", `/rental/vehicle-onboarding/${v.id}`)).check;
    assert(chk.total === 9, "onboarding has 9 steps");
    const doneKeys = chk.steps.filter((s) => s.done).map((s) => s.key).sort();
    assert(doneKeys.includes("basics") && doneKeys.includes("config") && doneKeys.includes("owner") && doneKeys.includes("location") && doneKeys.includes("pricing") && doneKeys.includes("gps"), "R1/R2 steps already satisfied");
    assert(!chk.ready, "not ready while documents/photos/verification are missing");
    out.push(`onboarding computed live: ${chk.done}/9 done (docs, photos, verification pending)`);

    // list must be BLOCKED
    const blocked = await req("POST", `/rental/vehicle-onboarding/${v.id}/list`);
    assert(blocked.status === 409 && blocked.json.code === "NOT_READY", "listing blocked while not ready");
    out.push("list gate blocked the vehicle (409 NOT_READY)");

    // ---- 2. add + verify the five vehicle compliance documents
    for (const [type, exp] of [["rc", null], ["insurance", future(200)], ["permit", future(300)], ["fitness", future(150)], ["puc", future(120)]]) {
      const d = (await call("POST", "/rental/compliance/docs", { subject_type: "vehicle", subject_id: v.id, doc_type: type, doc_no: type.toUpperCase() + "-123", expires_on: exp })).doc;
      await call("POST", `/rental/compliance/docs/${d.id}/verify`, { verified: true });
    }
    const docs = (await call("GET", `/rental/compliance/docs?subject_type=vehicle&subject_id=${v.id}`)).docs;
    assert(docs.every((d) => d.ok), "all five vehicle documents verified and current");
    out.push("5 compliance documents recorded, verified and current");

    // ---- 3. mandatory stamped photo set (6 photos as documents rows)
    for (const cat of ["front", "back", "left", "right", "interior", "odometer"])
      await models.documents.create({ tenant_id: TID, owner_type: "rental_photo", owner_id: v.id, slot: cat, original_name: cat + ".jpg", stored_name: cat + ".jpg", rel_path: "x/" + cat + ".jpg", storage: "local", mime: "image/jpeg" });
    out.push("6-photo stamped set attached");

    // ---- 4. police/background verification -> clear it
    const ver = (await call("POST", "/rental/verifications", { subject_type: "vehicle", subject_id: v.id, kind: "background", ref_no: "BG-77" })).verification;
    await call("PATCH", `/rental/verifications/${ver.id}`, { status: "cleared" });
    out.push("vehicle background verification created and cleared");

    // ---- 5. now ready -> list succeeds and flips config.listed
    chk = (await call("GET", `/rental/vehicle-onboarding/${v.id}`)).check;
    assert(chk.ready, "all 9 steps done -> ready, got " + chk.done + "/9");
    const listed = await call("POST", `/rental/vehicle-onboarding/${v.id}/list`);
    assert(listed.onboarding.status === "listed", "onboarding status = listed");
    const cfg = await models.rental_vehicle_config.findOne({ where: { tenant_id: TID, vehicle_id: v.id } });
    assert(cfg.listed === 1, "config.listed flipped to 1 by the gate");
    out.push("all 9 steps passed -> vehicle listed (config.listed=1)");

    // ---- 6. document expiry policy: a doc expiring in exactly 7 days -> sweep raises alert
    const d7 = (await call("POST", "/rental/compliance/docs", { subject_type: "vehicle", subject_id: v.id, doc_type: "road_tax", doc_no: "RT-7", expires_on: future(7) })).doc;
    const expired = (await call("POST", "/rental/compliance/docs", { subject_type: "owner", subject_id: owner.id, doc_type: "agreement", doc_no: "AG-1", expires_on: future(-2) })).doc;
    const sweep = await call("POST", "/rental/compliance/sweep");
    assert(sweep.raised >= 2, "sweep raised alerts for the 7-day + expired docs, got " + sweep.raised);
    const alerts = (await call("GET", "/rental/alerts?open=1")).alerts;
    assert(alerts.some((a) => a.kind === "doc_expiring") && alerts.some((a) => a.kind === "doc_expired"), "both doc_expiring and doc_expired alerts present");
    const expiredRow = await models.rental_compliance_docs.findByPk(expired.id);
    assert(expiredRow.status === "expired", "past-dated doc marked expired");
    out.push("90/30/15/7 policy: 7-day + expired docs raised control-tower alerts");

    // ---- 7. customer police verification workflow + handover signal
    const cust = await models.rider_users.create({ tenant_id: TID, name: "Renter Amit", phone: "9811122233", email: "amit.r3@test.local", password_hash: "x" });
    const cv = (await call("POST", "/rental/verifications", { subject_type: "customer", subject_id: cust.id, kind: "police", ref_no: "PV-1" })).verification;
    const before = require("./services/rental-compliance");
    let sig = await before.customerVerified({ tenantId: TID, customerRef: cust.id });
    assert(sig.police_cleared === false, "customer police not yet cleared");
    await call("PATCH", `/rental/verifications/${cv.id}`, { status: "cleared" });
    sig = await before.customerVerified({ tenantId: TID, customerRef: cust.id });
    assert(sig.police_cleared === true, "customer police cleared -> handover signal true");
    out.push("customer police verification workflow drives the handover signal");

    // ---- 8. incidents: log + resolve
    const inc = (await call("POST", "/rental/incidents", { vehicle_id: v.id, type: "accident", severity: "major", title: "Rear-end on SG Highway", location: "SG Highway" })).incident;
    assert(inc.status === "open", "incident logged open");
    const resolved = (await call("PATCH", `/rental/incidents/${inc.id}`, { status: "resolved", resolution: "Repaired, insurance claim filed", cost: 24000 })).incident;
    assert(resolved.status === "resolved" && Number(resolved.cost) === 24000, "incident resolved with cost");
    out.push("incident logged and resolved with cost");

    // ---- 9. damage body map: inspection + two condition points with coordinates
    const insp = await models.rental_inspections.create({ tenant_id: TID, booking_id: 0, vehicle_id: v.id, kind: "return", odo_km: 15000 });
    await call("POST", `/rental/inspections/${insp.id}/conditions`, { part: "front_bumper", damage_type: "scratch", severity: "minor", pos_x: 0.5, pos_y: 0.08, est_cost: 1500, is_new: true });
    await call("POST", `/rental/inspections/${insp.id}/conditions`, { part: "left_door", damage_type: "dent", severity: "moderate", pos_x: 0.18, pos_y: 0.55, est_cost: 4000, is_new: true });
    // reuse the inspection's booking_id (0) to fetch the map
    const map = (await call("GET", `/rental/damage-map/0`));
    assert(map.points.length === 2 && map.points.every((p) => p.pos_x != null && p.pos_y != null), "damage map returns 2 positioned points");
    assert(map.points.some((p) => p.part === "left_door" && p.pos_x === 0.18), "coordinates round-trip on the body map");
    out.push("visual damage body map: 2 condition points with x/y coordinates");

    console.log("\nR3 OK");
    for (const l of out) console.log("  - " + l);
  } finally {
    await wipe(); server.close(); await sequelize.close();
  }
}
main().catch((e) => { console.error("\nR3 FAILED:", e.message); process.exit(1); });
