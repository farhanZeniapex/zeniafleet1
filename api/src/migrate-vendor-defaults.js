"use strict";
/**
 * A vendor is a person with a cab, not just a name on a payout row.
 *
 * The payment forms all ask "which vendor?" and then, separately, "which
 * vehicle?": but in this business the answer to the second is almost always
 * the same for a given vendor: Nileshbhai runs GJ18BT9767, and has for a year.
 * Leaving that unrecorded meant every payout line re-typed it, and a typo made
 * the line unmatchable against the bank.
 *
 * `default_vehicle_id` / `default_driver_id` record what he normally runs, so
 * picking the vendor fills the rest in: still editable, because a replacement
 * cab is exactly the case the operator needs to be able to type.
 *
 * `is_driver` is the other half of the same truth: most of these vendors drive
 * their own cab. "Vendor cum Driver" is what the operator calls them, and
 * without the flag the same person had to exist twice with no link between the
 * two rows.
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

async function run() {
  await sequelize.authenticate();
  console.log("[migrate-vendor-defaults] starting");

  await addColumnIfMissing("vendors", "default_vehicle_id", { type: S.INTEGER, allowNull: true });
  await addColumnIfMissing("vendors", "default_driver_id", { type: S.INTEGER, allowNull: true });
  await addColumnIfMissing("vendors", "is_driver", { type: S.BOOLEAN, allowNull: false, defaultValue: false });
  await addColumnIfMissing("vendors", "driver_id", { type: S.INTEGER, allowNull: true });

  // Backfill from what the fleet already says: a vendor supplying exactly ONE
  // vehicle has no ambiguity about which cab is his, so record it. Two or more
  // and the operator must choose: guessing there would be inventing data.
  const [singles] = await sequelize.query(`
    SELECT vendor_id, MIN(id) AS vehicle_id, COUNT(*) AS n
      FROM fleet_vehicles
     WHERE vendor_id IS NOT NULL
     GROUP BY vendor_id
    HAVING COUNT(*) = 1
  `);
  let filled = 0;
  for (const r of singles) {
    const [res] = await sequelize.query(
      "UPDATE vendors SET default_vehicle_id = ? WHERE id = ? AND default_vehicle_id IS NULL",
      { replacements: [r.vehicle_id, r.vendor_id] }
    );
    if (res?.affectedRows) filled += res.affectedRows;
  }
  if (filled) console.log(`  ~ default vehicle set for ${filled} single-cab vendors`);

  // Same for drivers, and where a vendor's only driver carries his own name he
  // IS the driver: that is the owner-operator the sheet calls "vendor cum driver".
  const [drvSingles] = await sequelize.query(`
    SELECT d.vendor_id, MIN(d.id) AS driver_id, COUNT(*) AS n
      FROM drivers d
     WHERE d.vendor_id IS NOT NULL
     GROUP BY d.vendor_id
    HAVING COUNT(*) = 1
  `);
  let drvFilled = 0, cum = 0;
  for (const r of drvSingles) {
    const [res] = await sequelize.query(
      "UPDATE vendors SET default_driver_id = ? WHERE id = ? AND default_driver_id IS NULL",
      { replacements: [r.driver_id, r.vendor_id] }
    );
    if (res?.affectedRows) drvFilled += res.affectedRows;
    const [same] = await sequelize.query(
      `UPDATE vendors v JOIN drivers d ON d.id = ?
          SET v.is_driver = 1, v.driver_id = d.id
        WHERE v.id = ? AND v.is_driver = 0
          AND UPPER(TRIM(v.name)) = UPPER(TRIM(d.name))`,
      { replacements: [r.driver_id, r.vendor_id] }
    );
    if (same?.affectedRows) cum += same.affectedRows;
  }
  if (drvFilled) console.log(`  ~ default driver set for ${drvFilled} single-driver vendors`);
  if (cum) console.log(`  ~ ${cum} vendors marked "vendor cum driver" (same name as their only driver)`);

  console.log("[migrate-vendor-defaults] done");
  await sequelize.close();
}

run().catch((err) => { console.error("[migrate-vendor-defaults] FAILED", err); process.exit(1); });
