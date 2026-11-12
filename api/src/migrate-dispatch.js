"use strict";
/**
 * DISPATCH (allotment board, services/dispatch.js).
 *   corporate_trips: vehicle_id   the fleet vehicle allotted (was free text only)
 *                    assigned_at  when the driver was allotted
 *                    assigned_by  who allotted it
 *   indexes for "who is busy on this date" and "drivers / cabs based in this city"
 * Additive and idempotent: nothing is changed or removed.
 */
require("./env");
const { sequelize } = require("./db");

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-dispatch] starting");
  const q = sequelize.getQueryInterface();
  const S = sequelize.Sequelize;
  const cols = await q.describeTable("corporate_trips");
  for (const [name, spec] of [
    ["vehicle_id", { type: S.INTEGER, allowNull: true }],
    ["assigned_at", { type: S.DATE, allowNull: true }],
    ["assigned_by", { type: S.STRING(120), allowNull: true }],
  ]) {
    if (cols[name]) continue;
    await q.addColumn("corporate_trips", name, spec);
    console.log(`  + corporate_trips.${name}`);
  }
  const idx = async (table, fields, name) => {
    const have = await q.showIndex(table).catch(() => []);
    if (have.some((i) => i.name === name)) return;
    await q.addIndex(table, fields, { name });
    console.log(`  + index ${name}`);
  };
  await idx("corporate_trips", ["vehicle_id"], "ix_ct_vehicle");
  await idx("drivers", ["tenant_id", "home_city"], "ix_drivers_tenant_city");
  await idx("fleet_vehicles", ["tenant_id", "home_city"], "ix_fv_tenant_city");
  console.log("[migrate-dispatch] done");
  await sequelize.close();
}
run().catch((e) => { console.error("[migrate-dispatch] FAILED", e); process.exit(1); });
