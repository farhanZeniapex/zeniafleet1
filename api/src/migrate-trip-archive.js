"use strict";
/**
 * TRIAL DATA NEEDS A DOOR OUT.
 *
 * Testing the booking flow leaves dummy trips in the pipeline, and until now
 * the only way to remove one was SQL on the live box. This adds the master
 * admin's archive: `archived_at` parks a trip out of every operational query
 * (list, pipeline, KPIs, month money) while keeping it restorable; permanent
 * delete exists only as a second step from the archive, and never for a trip
 * that reached billing.
 *
 * Idempotent: safe on every deploy.
 */
require("./env");
const { sequelize } = require("./db");
const S = sequelize.Sequelize;

const q = sequelize.getQueryInterface();

async function addColumnIfMissing(table, column, spec) {
  const desc = await q.describeTable(table).catch(() => null);
  if (!desc || desc[column]) return false;
  await q.addColumn(table, column, spec);
  console.log(`  + ${table}.${column}`);
  return true;
}

(async () => {
  console.log("[migrate-trip-archive]");
  await addColumnIfMissing("corporate_trips", "archived_at", { type: S.DATE, allowNull: true });
  await addColumnIfMissing("corporate_trips", "archived_by", { type: S.STRING(120), allowNull: true });
  console.log("[migrate-trip-archive] done");
  await sequelize.close();
})().catch((e) => { console.error("[migrate-trip-archive] failed:", e.message); process.exit(1); });
