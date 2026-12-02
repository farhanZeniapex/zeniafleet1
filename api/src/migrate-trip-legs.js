"use strict";
/**
 * MULTI-DAY DUTY SLIP LEGS.
 *
 * A corporate trip out for more than one day is ONE slip with one leg per day.
 * This creates `corporate_trip_legs` (the per-day capture), adds `leg_id` to
 * `trip_slip_media` (so each start/end photo ties to its day), and backfills
 * every slip that already has capture into exactly ONE leg (day 1) so nothing
 * already booked or billed changes value.
 *
 * Idempotent - safe on every deploy.
 */
require("./env");
const { sequelize, models } = require("./db");

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-trip-legs] starting");
  const q = sequelize.getQueryInterface();
  const S = sequelize.Sequelize;

  const tables = (await q.showAllTables()).map((t) => (typeof t === "string" ? t : t.tableName));
  if (!tables.includes("corporate_trip_legs")) {
    await models.corporate_trip_legs.sync();
    console.log("  + corporate_trip_legs created");
  } else {
    console.log("  = corporate_trip_legs present");
  }

  // leg_id on the media table (nullable, additive)
  const media = await q.describeTable("trip_slip_media").catch(() => ({}));
  if (!media.leg_id) {
    await q.addColumn("trip_slip_media", "leg_id", { type: S.INTEGER, allowNull: true });
    console.log("  + trip_slip_media.leg_id");
  } else {
    console.log("  = trip_slip_media.leg_id present");
  }

  // Backfill: every slip that has capture (a slip_opened_at OR any odometer/time)
  // but no leg yet becomes a single day-1 leg carrying its current readings.
  const trips = await models.corporate_trips.findAll({
    where: { tenant_id: { [S.Op.ne]: null } }, raw: true,
    attributes: ["id", "tenant_id", "trip_date", "start_km", "started_at", "start_lat", "start_lng",
      "end_km", "ended_at", "end_lat", "end_lng", "distance_km", "slip_opened_at", "status"],
  });
  let made = 0, linked = 0;
  for (const t of trips) {
    const hasCapture = t.slip_opened_at != null || t.start_km != null || t.started_at != null || t.end_km != null;
    if (!hasCapture) continue;
    const already = await models.corporate_trip_legs.count({ where: { tenant_id: t.tenant_id, trip_id: t.id } });
    if (already) continue;
    const closed = t.end_km != null;
    const leg = await models.corporate_trip_legs.create({
      tenant_id: t.tenant_id, trip_id: t.id, day_no: 1, leg_date: t.trip_date,
      start_km: t.start_km, started_at: t.started_at, start_lat: t.start_lat, start_lng: t.start_lng,
      end_km: t.end_km, ended_at: t.ended_at, end_lat: t.end_lat, end_lng: t.end_lng,
      distance_km: t.distance_km, status: closed ? "closed" : (t.start_km != null ? "running" : "open"),
    });
    made++;
    // tie the existing start/end photos of this slip to the day-1 leg
    const [r] = await sequelize.query(
      "UPDATE trip_slip_media SET leg_id = :leg WHERE tenant_id = :tid AND trip_id = :trip AND leg_id IS NULL AND kind IN ('start_odo','end_odo')",
      { replacements: { leg: leg.id, tid: t.tenant_id, trip: t.id } });
    linked += r?.affectedRows || 0;
  }
  console.log(`  ~ backfilled ${made} slip(s) to a day-1 leg; linked ${linked} odometer photo(s)`);
  console.log("[migrate-trip-legs] done");
  await sequelize.close();
}
run().catch((e) => { console.error("[migrate-trip-legs] FAILED", e); process.exit(1); });
