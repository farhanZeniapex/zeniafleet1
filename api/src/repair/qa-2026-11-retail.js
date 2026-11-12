"use strict";
/**
 * QA-2026-11 retail data hygiene (A2 T73 / master list "Retail data hygiene").
 *
 *   node src/repair/qa-2026-11-retail.js            DRY RUN: prints what it would do
 *   node src/repair/qa-2026-11-retail.js --apply    writes the safe repairs
 *
 * Checks (report always; the two marked APPLY are written with --apply):
 *   1. Bookings whose payment_amount differs from the sum of their settlement
 *      rows. APPLY: a mark-paid booking (source "Manual") that is short gets
 *      the missing "Manual" settlement row for the difference, dated at the
 *      booking's creation, tagged {"repair":"qa-2026-11-retail"}.
 *   2. Bookings with a NULL grand_total (report: the desk must price them).
 *   3. Vehicles marked on_trip with no open trip anywhere (retail status 2,
 *      corporate assigned/on_trip/awaiting_slip, ETMS live). APPLY: set available.
 *   4. fleet_vehicles in a tenant id that does not exist (report).
 *   5. Drivers with a blank phone, and duplicate phones inside one tenant (report).
 *   6. Drivers / vehicles with an availability outside the allowed list (report).
 *
 * Idempotent: a second --apply finds nothing left to write. Local only.
 */
require("../env");
const { sequelize } = require("../db");

const APPLY = process.argv.includes("--apply");
const TAG = "qa-2026-11-retail";
const q = (sql, replacements = {}, t) => sequelize.query(sql, { replacements, type: sequelize.QueryTypes.SELECT, transaction: t });
const line = (s = "") => console.log(s);
const DRIVER_AVAIL = ["available", "on_trip", "inactive", "deployed"];
const VEHICLE_AVAIL = ["available", "on_trip", "maintenance", "inactive", "deployed"];

(async () => {
  line(`QA-2026-11 retail repair: ${APPLY ? "APPLY" : "DRY RUN (add --apply to write)"}`);
  line("=".repeat(70));
  let writes = 0;
  try {
    // 1 ─ payment_amount vs settlements
    const mism = await q(`
      SELECT b.id, b.tenant_id, b.order_id, b.source, b.payment_amount, b.created_at,
             COALESCE(s.total, 0) AS settled, COALESCE(s.n, 0) AS n_rows
        FROM trip_bookings_offline b
        LEFT JOIN (SELECT trip_bookings_offline_id AS bid, SUM(amount) AS total, COUNT(*) AS n
                     FROM trip_bookings_offline_payment_settlement GROUP BY trip_bookings_offline_id) s ON s.bid = b.id
       WHERE ABS(COALESCE(b.payment_amount, 0) - COALESCE(s.total, 0)) > 0.5
       ORDER BY b.id`);
    line(`\n1. Bookings whose payment_amount differs from their settlements: ${mism.length}`);
    for (const r of mism) {
      const diff = Math.round((Number(r.payment_amount) - Number(r.settled)) * 100) / 100;
      const fixable = r.source === "Manual" && diff > 0.5;
      line(`   #${r.id} ${r.order_id || "-"} tenant ${r.tenant_id} source ${r.source} paid ${r.payment_amount} settled ${r.settled} (${r.n_rows} rows) diff ${diff}${fixable ? "  -> add Manual settlement" : "  (report only)"}`);
      if (fixable && APPLY) {
        await sequelize.transaction(async (t) => {
          // re-check inside the transaction so a second run never doubles it
          const [chk] = await q(`SELECT COALESCE(SUM(amount),0) AS total FROM trip_bookings_offline_payment_settlement WHERE trip_bookings_offline_id = :id`, { id: r.id }, t);
          const left = Math.round((Number(r.payment_amount) - Number(chk.total)) * 100) / 100;
          if (left <= 0.5) return;
          await sequelize.query(
            `INSERT INTO trip_bookings_offline_payment_settlement (tenant_id, trip_bookings_offline_id, payment_mode, amount, paymemt_response, status, created_at, updated_at)
             VALUES (:tid, :id, 'Manual', :amt, :resp, 1, :at, NOW())`,
            { replacements: { tid: r.tenant_id, id: r.id, amt: left, at: r.created_at, resp: JSON.stringify({ repair: TAG, method: "manual", method_label: "Manual", note: "mark-paid booking had no settlement row" }) }, transaction: t }
          );
          writes++;
        });
      }
    }

    // 2 ─ NULL grand_total
    const noTotal = await q(`SELECT id, tenant_id, order_id, status, source, payment_amount FROM trip_bookings_offline WHERE grand_total IS NULL ORDER BY id`);
    line(`\n2. Bookings with no grand_total (desk must price them): ${noTotal.length}`);
    for (const r of noTotal) line(`   #${r.id} ${r.order_id || "-"} tenant ${r.tenant_id} status ${r.status} source ${r.source} paid ${r.payment_amount}`);

    // 3 ─ vehicles on_trip with no open trip
    const stuck = await q(`
      SELECT v.id, v.tenant_id, v.registration_number FROM fleet_vehicles v
       WHERE v.availability = 'on_trip'
         AND NOT EXISTS (SELECT 1 FROM trip_bookings_offline b WHERE b.assign_vehicle_id = v.id AND b.status = 2)
         AND NOT EXISTS (SELECT 1 FROM corporate_trips c WHERE c.vehicle_id = v.id AND c.status IN ('assigned','on_trip','awaiting_slip'))
         AND NOT EXISTS (SELECT 1 FROM etms_trips e WHERE e.vehicle_id = v.id AND e.status IN ('allocated','dispatched','arriving','on_trip'))
       ORDER BY v.id`);
    line(`\n3. Vehicles on_trip with no open trip: ${stuck.length}${stuck.length ? "  -> set available" : ""}`);
    for (const r of stuck) line(`   vehicle #${r.id} ${r.registration_number} tenant ${r.tenant_id}`);
    if (APPLY && stuck.length) {
      const [res] = await sequelize.query(
        `UPDATE fleet_vehicles v SET v.availability = 'available', v.updated_at = NOW()
          WHERE v.id IN (:ids) AND v.availability = 'on_trip'
            AND NOT EXISTS (SELECT 1 FROM trip_bookings_offline b WHERE b.assign_vehicle_id = v.id AND b.status = 2)`,
        { replacements: { ids: stuck.map((r) => r.id) } }
      );
      writes += res.affectedRows || 0;
    }

    // 4 ─ vehicles in a tenant that does not exist
    const orphan = await q(`SELECT v.tenant_id, COUNT(*) AS n, MIN(v.id) AS first_id, MAX(v.id) AS last_id
                              FROM fleet_vehicles v LEFT JOIN tenants t ON t.id = v.tenant_id
                             WHERE t.id IS NULL GROUP BY v.tenant_id`);
    line(`\n4. fleet_vehicles in a tenant id that does not exist: ${orphan.reduce((s, r) => s + Number(r.n), 0)}`);
    for (const r of orphan) line(`   tenant ${r.tenant_id}: ${r.n} vehicles (ids ${r.first_id}..${r.last_id})  (report only: decide re-home or delete)`);

    // 5 ─ driver phones
    const blank = await q(`SELECT tenant_id, COUNT(*) AS n FROM drivers WHERE phone_number IS NULL OR TRIM(phone_number) = '' GROUP BY tenant_id`);
    line(`\n5a. Drivers with a blank phone: ${blank.reduce((s, r) => s + Number(r.n), 0)}`);
    for (const r of blank) line(`   tenant ${r.tenant_id}: ${r.n}`);
    const dups = await q(`
      SELECT tenant_id, RIGHT(REGEXP_REPLACE(phone_number, '[^0-9]', ''), 10) AS phone, COUNT(*) AS n, GROUP_CONCAT(id ORDER BY id) AS ids
        FROM drivers WHERE phone_number IS NOT NULL AND TRIM(phone_number) <> ''
       GROUP BY tenant_id, phone HAVING n > 1 ORDER BY tenant_id, n DESC`);
    line(`5b. Duplicate driver phones inside one tenant: ${dups.length} numbers`);
    for (const r of dups) line(`   tenant ${r.tenant_id} phone ${r.phone}: ${r.n} drivers (ids ${r.ids})  (report only: merge in Core > Drivers)`);

    // 6 ─ availability outside the allowed list
    const badD = await q(`SELECT id, tenant_id, name, availability FROM drivers WHERE availability NOT IN (:ok)`, { ok: DRIVER_AVAIL });
    const badV = await q(`SELECT id, tenant_id, registration_number, availability FROM fleet_vehicles WHERE availability NOT IN (:ok)`, { ok: VEHICLE_AVAIL });
    line(`\n6. Availability outside the allowed list: ${badD.length} drivers, ${badV.length} vehicles (report only)`);
    for (const r of badD) line(`   driver #${r.id} ${r.name} tenant ${r.tenant_id}: "${r.availability}"`);
    for (const r of badV) line(`   vehicle #${r.id} ${r.registration_number} tenant ${r.tenant_id}: "${r.availability}"`);

    line(`\n${APPLY ? `Applied: ${writes} row(s) written.` : "Dry run: nothing written."}`);
  } catch (e) {
    console.error("repair failed:", e.message);
    process.exitCode = 1;
  } finally {
    await sequelize.close().catch(() => undefined);
  }
})();
