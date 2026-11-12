"use strict";
/**
 * P4 availability-engine test. The acceptance criterion from the brief:
 * two users booking the same vehicle for overlapping periods -> exactly one
 * succeeds. Real DB, stub admin auth, throwaway tenant, self-cleans.
 *
 *   node src/test-rental-avail.js
 */
require("./env");
const express = require("express");
const { sequelize, models } = require("./db");

const TID = 999911;
const F = "2030-01-01"; // future expiry

async function main() {
  await sequelize.authenticate();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenantId = TID; req.admin = { id: 1, email: "smoke@test" }; next(); });
  app.use("/rental", require("./routes/rental"));
  const server = app.listen(0);
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}/rental`;

  const raw = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json() };
  };
  const call = async (m, p, b) => { const r = await raw(m, p, b); if (!r.json.ok) throw new Error(`${m} ${p} -> ${r.status} ${r.json.message}`); return r.json; };
  const assert = (c, m) => { if (!c) throw new Error("ASSERT FAILED: " + m); };
  const out = [];

  try {
    // ---- seed one rentable vehicle ----
    const vt = await models.vehicle_types.findOne();
    const veh = await models.fleet_vehicles.create({ tenant_id: TID, registration_number: "KA51SD0001", vehicle_type_id: vt ? vt.id : 1, veh_status: "active", availability: "available", insurance_expiry: F, seats: 5 });
    await models.rental_vehicle_config.create({ tenant_id: TID, vehicle_id: veh.id, listed: 1, permit_expiry: F, registration_type: "self_drive_rental", fuel_policy: "full_to_full" });
    await models.rental_vehicle_state.create({ tenant_id: TID, vehicle_id: veh.id, rental_status: "available", current_km: 10000, fuel_level: 100 });
    const V = veh.id;

    const W1 = { pickup_at: "2027-03-01T10:00:00Z", return_at: "2027-03-03T10:00:00Z" };
    const W1o = { pickup_at: "2027-03-02T10:00:00Z", return_at: "2027-03-04T10:00:00Z" }; // overlaps W1
    const W2 = { pickup_at: "2027-03-10T10:00:00Z", return_at: "2027-03-12T10:00:00Z" }; // clear
    const W3 = { pickup_at: "2027-04-01T10:00:00Z", return_at: "2027-04-03T10:00:00Z" }; // race window
    const W4 = { pickup_at: "2027-05-01T10:00:00Z", return_at: "2027-05-03T10:00:00Z" }; // idempotency window

    // 1) available before any booking
    let a = await call("POST", "/availability", { vehicle_id: V, ...W1 });
    assert(a.available === true, "vehicle available before booking");

    // 2) confirm booking A
    const A = await raw("POST", "/bookings", { vehicle_id: V, ...W1 });
    assert(A.status === 201 && A.json.booking.status === "confirmed", "booking A confirmed");
    out.push(`booking A confirmed (${A.json.booking.booking_no})`);

    // 3) now unavailable for an overlapping window
    a = await call("POST", "/availability", { vehicle_id: V, ...W1o });
    assert(a.available === false && a.conflict_booking_id === A.json.booking.id, "overlapping window reports unavailable");
    out.push("overlapping availability check correctly reports unavailable");

    // 4) confirm B overlapping -> 409
    const B = await raw("POST", "/bookings", { vehicle_id: V, ...W1o });
    assert(B.status === 409 && B.json.code === "VEHICLE_UNAVAILABLE", `overlapping confirm rejected (got ${B.status} ${B.json.code})`);
    out.push("overlapping confirm rejected (409 VEHICLE_UNAVAILABLE)");

    // 5) a clear, non-overlapping window still books
    const C = await raw("POST", "/bookings", { vehicle_id: V, ...W2 });
    assert(C.status === 201, "non-overlapping window books fine");
    out.push("non-overlapping window books fine");

    // 6) THE RACE: two concurrent confirms, same vehicle, overlapping, different keys.
    const [r1, r2] = await Promise.all([
      raw("POST", "/bookings", { vehicle_id: V, ...W3, idempotency_key: "race-A" }),
      raw("POST", "/bookings", { vehicle_id: V, ...W3, idempotency_key: "race-B" }),
    ]);
    const wins = [r1, r2].filter((r) => r.status === 201).length;
    const losses = [r1, r2].filter((r) => r.status === 409 && r.json.code === "VEHICLE_UNAVAILABLE").length;
    assert(wins === 1 && losses === 1, `race: exactly one wins (got wins=${wins} losses=${losses} statuses=${r1.status}/${r2.status})`);
    out.push("RACE: two concurrent overlapping confirms -> exactly ONE wins, one 409");

    // 7) idempotency: same key twice returns the SAME booking, not two
    const i1 = await raw("POST", "/bookings", { vehicle_id: V, ...W4, idempotency_key: "idem-1" });
    const i2 = await raw("POST", "/bookings", { vehicle_id: V, ...W4, idempotency_key: "idem-1" });
    assert(i1.status === 201 && i2.json.booking.id === i1.json.booking.id && i2.json.idempotent === true, "idempotent replay returns same booking");
    const cnt = await models.rental_bookings.count({ where: { tenant_id: TID, idempotency_key: "idem-1" } });
    assert(cnt === 1, `only one booking exists for the idempotency key (got ${cnt})`);
    out.push("idempotency: same key twice -> one booking, second replay flagged idempotent");

    console.log("\nP4 availability-engine test PASSED:\n - " + out.join("\n - "));
  } finally {
    server.close();
    for (const m of ["rental_bookings", "rental_vehicle_state", "rental_vehicle_config", "rental_audit_log"]) {
      await models[m].destroy({ where: { tenant_id: TID } }).catch(() => {});
    }
    await models.fleet_vehicles.destroy({ where: { tenant_id: TID } }).catch(() => {});
    await sequelize.close();
  }
}
main().catch((e) => { console.error("\nP4 availability-engine test FAILED:", e.message); process.exit(1); });
