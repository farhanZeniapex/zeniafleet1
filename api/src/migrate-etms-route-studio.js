"use strict";
/**
 * Columns the ETMS suite (Farhan-work, 25 Nov 2026) needs. Idempotent: safe to
 * run on every deploy. The code also adds some of these lazily at runtime, but
 * the first requests after a boot can race that, and the status/notes widening
 * is never done lazily: "breakdown_halted" (16) and "rescue_dispatched" (17)
 * do not fit the old VARCHAR(12) status, and "transferred_to_rescue" (21) and
 * "relief_awaited" (14) do not fit the VARCHAR(10) boarding_status, so the
 * breakdown, rescue and early-close flows failed.
 */
require("./env");
const { sequelize } = require("./db");

async function cols(table) {
  const [rows] = await sequelize.query(
    "SELECT column_name AS c, column_type AS t, character_maximum_length AS len FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ?",
    { replacements: [table] });
  return Object.fromEntries(rows.map((r) => [r.c, r]));
}

(async () => {
  await sequelize.authenticate();
  const done = [];
  const t = await cols("etms_trips");
  if (t.status && Number(t.status.len) < 32) { await sequelize.query("ALTER TABLE etms_trips MODIFY status VARCHAR(32) NOT NULL DEFAULT 'planned'"); done.push("etms_trips.status VARCHAR(32)"); }
  if (t.notes && /varchar/i.test(t.notes.t)) { await sequelize.query("ALTER TABLE etms_trips MODIFY notes TEXT NULL"); done.push("etms_trips.notes TEXT"); }
  if (!t.planned_geometry) { await sequelize.query("ALTER TABLE etms_trips ADD COLUMN planned_geometry LONGTEXT NULL"); done.push("etms_trips.planned_geometry"); }
  const s = await cols("etms_trip_stops");
  if (s.boarding_status && Number(s.boarding_status.len) < 32) { await sequelize.query("ALTER TABLE etms_trip_stops MODIFY boarding_status VARCHAR(32) NOT NULL DEFAULT 'pending'"); done.push("etms_trip_stops.boarding_status VARCHAR(32)"); }
  if (!s.no_show_photo_url) { await sequelize.query("ALTER TABLE etms_trip_stops ADD COLUMN no_show_photo_url LONGTEXT NULL"); done.push("etms_trip_stops.no_show_photo_url"); }
  if (!s.safe_reach_confirmed_at) { await sequelize.query("ALTER TABLE etms_trip_stops ADD COLUMN safe_reach_confirmed_at DATETIME NULL"); done.push("etms_trip_stops.safe_reach_confirmed_at"); }
  console.log("[migrate-etms-route-studio]", done.length ? done.join(", ") : "already up to date");
  await sequelize.close();
})().catch((e) => { console.error("[migrate-etms-route-studio] FAILED", e.message); process.exitCode = 1; });
