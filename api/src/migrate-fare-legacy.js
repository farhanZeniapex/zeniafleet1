"use strict";
/**
 * Activate the legacy outstation-fare fields (mirrored from production's
 * website_outstation_trip_fare but never populated or read until now):
 *
 *   round_per_km / round_extra_per_km  -> the Round Trip section's own rates
 *   one_way_extra_per_km               -> One Way "extra per km" display rate
 *   base_km_per_day                    -> Round Trip per-day km commitment
 *   min/max_bid_percentage             -> bid band (stored, admin-editable)
 *   display_on_trip_flag               -> "1"=show one-way, "2"=show round trip
 *
 * Backfills preserve today's quotes EXACTLY: round rates start equal to the
 * one-way per_km (which is what the engine has always billed round trips at),
 * and base_km_per_day is set to 300 because 300/day was hardcoded until now.
 */
require("./env");
const { sequelize } = require("./db");

async function main() {
  const q = async (sql) => (await sequelize.query(sql))[0];

  // Fill-only: a NULL or empty value gets the legacy default. A value an operator
  // set on purpose (a non-300 km floor, a card shown on round trips only, a zero
  // rate meaning "not offered") is never overwritten: on the admin server this
  // once turned a round-trip-only Hatch Back card into a one-way card at zero.
  const fixes = [
    ["round_per_km = per_km", "round_per_km IS NULL"],
    ["one_way_extra_per_km = per_km", "one_way_extra_per_km IS NULL"],
    ["round_extra_per_km = per_km", "round_extra_per_km IS NULL"],
    ["base_km_per_day = 300", "base_km_per_day IS NULL"],
    ["min_bid_percentage = 10", "min_bid_percentage IS NULL"],
    ["max_bid_percentage = 20", "max_bid_percentage IS NULL"],
    ["display_on_trip_flag = '1,2'", "display_on_trip_flag IS NULL OR display_on_trip_flag IN ('', '0')"],
  ];
  let touched = 0;
  for (const [set, where] of fixes) {
    const r = await sequelize.query(`UPDATE website_outstation_trip_fare SET ${set} WHERE ${where}`);
    const n = r[0]?.affectedRows ?? 0;
    if (n) console.log(`[migrate-fare-legacy] ${set}: ${n} rows`);
    touched += n;
  }
  if (!touched) console.log("[migrate-fare-legacy] nothing to do");
  await sequelize.close();
}

main().catch((err) => { console.error("[migrate-fare-legacy] FAILED", err); process.exit(1); });
